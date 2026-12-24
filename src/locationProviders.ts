import { splitDong, type AddressGeocoder, type AddressHit, type Candidate, type LocationProvider } from './locationResolver';
import { loadKakaoMapsSdk, type KakaoAddress, type KakaoPlace } from './roadview';

const TIMEOUT_MS = 6000;

function withoutProvince(region: string): string {
  return region.split(/\s+/).slice(1).join(' ') || region;
}

type Services = NonNullable<Awaited<ReturnType<typeof loadKakaoMapsSdk>>['services']>;

/** 카카오 검색 한 번. 통신 실패·시간 초과만 한 번 더 시도하고, '없음'은 그대로 받는다. */
async function askKakao<T>(
  appKey: string,
  ask: (services: Services, cb: (data: T[], status: string) => void) => void,
  signal: AbortSignal,
  retry = true
): Promise<T[]> {
  try {
    const maps = await Promise.race([
      loadKakaoMapsSdk(appKey),
      new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('카카오 SDK 시간 초과')), TIMEOUT_MS)),
    ]);
    const services = maps.services;
    if (!services) throw new Error('카카오 검색을 쓸 수 없습니다.');
    return await new Promise<T[]>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('카카오 검색 시간 초과')), TIMEOUT_MS);
      ask(services, (data, status) => {
        window.clearTimeout(timer);
        if (status === 'OK') resolve(data);
        else if (status === 'ZERO_RESULT') resolve([]);
        else reject(new Error(`카카오 검색 실패: ${status}`));
      });
    });
  } catch (err) {
    if (!retry || signal.aborted) throw err;
    await new Promise((r) => window.setTimeout(r, 500));
    signal.throwIfAborted();
    return askKakao(appKey, ask, signal, false);
  }
}

const dongWords = (address: string) => address.split(/\s+/).filter((w) => /(동|읍|면|리|가)$/.test(w));
const joinNo = (main: string, sub: string) => (sub && sub !== '0' ? `${main}-${sub}` : main);

/** 공식 지번·도로명을 좌표로. 시군구 이름이 바뀐 곳을 위해 시도+동+지번으로도 묻는다(경계로 다시 거른다). */
export function kakaoGeocoder(appKey: string): AddressGeocoder {
  return {
    source: 'kakao',
    queries: (t, a) => [
      ...(a.lot ? [`${t.region} ${splitDong(t.dong).join(' ')} ${a.lot}`] : []),
      ...(a.road ? [`${t.region} ${a.road}`] : []),
      a.lot ? `${t.region.split(' ')[0]} ${splitDong(t.dong).join(' ')} ${a.lot}` : `${t.region.split(' ')[0]} ${a.road}`,
    ],
    async search(query, signal) {
      const rows = await askKakao<KakaoAddress>(appKey, (s, cb) => new s.Geocoder().addressSearch(query, cb), signal);
      return rows.map((r): AddressHit => ({
        address: r.address_name,
        dongs: dongWords(r.address?.address_name ?? ''),
        lot: r.address ? (r.address.mountain_yn === 'Y' ? '산' : '') + joinNo(r.address.main_address_no, r.address.sub_address_no) : '',
        road: r.road_address ? `${r.road_address.road_name} ${joinNo(r.road_address.main_building_no, r.road_address.sub_building_no)}` : '',
        lng: Number(r.x),
        lat: Number(r.y),
      }));
    },
  };
}

/** 지번 주소가 함께 오므로 법정동까지 확인할 수 있는 1순위 검색. */
export function kakaoProvider(appKey: string): LocationProvider {
  return {
    source: 'kakao',
    queries: (t) => [
      `${withoutProvince(t.region)} ${t.dong} ${t.name}${t.name.endsWith('아파트') ? '' : '아파트'}`,
      `${withoutProvince(t.region)} ${t.dong} ${t.name}`,
    ],
    async search(query, signal) {
      const places = await askKakao<KakaoPlace>(appKey, (sv, cb) => new sv.Places().keywordSearch(query, cb), signal);
      return places.map(
        (p): Candidate => ({
          name: p.place_name,
          address: p.address_name,
          dongs: dongWords(p.address_name),
          isHousing: p.category_name.includes('주거시설'),
          lng: Number(p.x),
          lat: Number(p.y),
        })
      );
    },
  };
}

interface NominatimItem {
  name?: string;
  display_name?: string;
  category?: string;
  type?: string;
  lat: string;
  lon: string;
  address?: Record<string, string>;
}

const OSM_INTERVAL_MS = 1100; // Nominatim 이용 규칙: 초당 1회 이하
let osmNextAt = 0;

async function osmTurn(signal: AbortSignal): Promise<void> {
  const wait = Math.max(0, osmNextAt - Date.now());
  osmNextAt = Date.now() + wait + OSM_INTERVAL_MS;
  if (wait) await new Promise((r) => window.setTimeout(r, wait));
  signal.throwIfAborted();
}

async function askOsm(query: string, signal: AbortSignal): Promise<NominatimItem[]> {
  await osmTurn(signal);
  const params = new URLSearchParams({
    format: 'jsonv2', countrycodes: 'kr', limit: '10', addressdetails: '1', 'accept-language': 'ko', q: query,
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  });
  if (!res.ok) throw new Error(`위치 검색 실패: ${res.status}`);
  return (await res.json()) as NominatimItem[];
}

const legalDongs = (a: Record<string, string>) =>
  [a.quarter, a.neighbourhood, a.village, a.hamlet, a.town].filter((d) => d && /(동|리|가)$/.test(d));

/** 카카오를 쓸 수 없을 때. 건물 번호까지 같은 도로명주소만 쓴다. */
export function osmGeocoder(): AddressGeocoder {
  return {
    source: 'osm',
    queries: (t, a) => (a.road ? [`${a.road}, ${t.region}`] : []),
    async search(query, signal) {
      return (await askOsm(query, signal)).map((it): AddressHit => {
        const a = it.address ?? {};
        return {
          address: it.display_name || '',
          dongs: legalDongs(a),
          lot: '',
          road: a.road && a.house_number ? `${a.road} ${a.house_number}` : '',
          lng: Number(it.lon),
          lat: Number(it.lat),
        };
      });
    },
  };
}

export function osmProvider(): LocationProvider {
  return {
    source: 'osm',
    queries: (t) => [`${t.region} ${t.dong} ${t.name}`, `${t.region} ${t.name.replace(/아파트$/, '')}아파트`],
    async search(query, signal) {
      return (await askOsm(query, signal)).map((it): Candidate => {
        const a = it.address ?? {};
        // 법정동(quarter 등)이 있으면 그것만 믿고, 없을 때만 행정동(suburb)을 쓴다.
        const legal = [a.quarter, a.neighbourhood, a.village, a.hamlet, a.town].filter(Boolean);
        return {
          name: it.name || '',
          address: it.display_name || '',
          dongs: legal.some((d) => /(동|리|가)$/.test(d)) ? legal : [...legal, a.suburb].filter(Boolean),
          // 같은 이름의 정류장·놀이터·상가를 단지로 착각하지 않도록
          isHousing:
            (it.category === 'landuse' && it.type === 'residential') ||
            (it.category === 'building' && ['apartments', 'residential', 'yes'].includes(it.type || '')),
          lng: Number(it.lon),
          lat: Number(it.lat),
        };
      });
    },
  };
}
