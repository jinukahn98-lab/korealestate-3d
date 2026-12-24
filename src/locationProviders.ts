import type { Candidate, LocationProvider } from './locationResolver';
import { loadKakaoMapsSdk, type KakaoPlace } from './roadview';

const TIMEOUT_MS = 6000;

function withoutProvince(region: string): string {
  return region.split(/\s+/).slice(1).join(' ') || region;
}

/** 지번 주소가 함께 오므로 법정동까지 확인할 수 있는 1순위 검색. */
export function kakaoProvider(appKey: string): LocationProvider {
  return {
    source: 'kakao',
    queries: (t) => [
      `${withoutProvince(t.region)} ${t.dong} ${t.name}${t.name.endsWith('아파트') ? '' : '아파트'}`,
      `${withoutProvince(t.region)} ${t.dong} ${t.name}`,
    ],
    async search(query) {
      const maps = await Promise.race([
        loadKakaoMapsSdk(appKey),
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('카카오 SDK 시간 초과')), TIMEOUT_MS)),
      ]);
      const services = maps.services;
      if (!services) throw new Error('카카오 장소 검색을 쓸 수 없습니다.');
      const places = await new Promise<KakaoPlace[]>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('카카오 장소 검색 시간 초과')), TIMEOUT_MS);
        new services.Places().keywordSearch(query, (data, status) => {
          window.clearTimeout(timer);
          if (status === 'OK') resolve(data);
          else if (status === 'ZERO_RESULT') resolve([]);
          else reject(new Error(`카카오 장소 검색 실패: ${status}`));
        });
      });
      return places.map(
        (p): Candidate => ({
          name: p.place_name,
          address: p.address_name,
          dongs: p.address_name.split(/\s+/).filter((w) => /(동|읍|면|리|가)$/.test(w)),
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

export function osmProvider(): LocationProvider {
  return {
    source: 'osm',
    queries: (t) => [`${t.region} ${t.dong} ${t.name}`, `${t.region} ${t.name.replace(/아파트$/, '')}아파트`],
    async search(query, signal) {
      await osmTurn(signal);
      const params = new URLSearchParams({
        format: 'jsonv2', countrycodes: 'kr', limit: '10', addressdetails: '1', 'accept-language': 'ko', q: query,
      });
      const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
      if (!res.ok) throw new Error(`위치 검색 실패: ${res.status}`);
      return ((await res.json()) as NominatimItem[]).map((it): Candidate => {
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
