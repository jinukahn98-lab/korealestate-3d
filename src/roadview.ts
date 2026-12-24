interface KakaoLatLng {
  getLat(): number;
  getLng(): number;
}

interface KakaoRoadviewInstance {
  setPanoId(panoId: number, position: KakaoLatLng): void;
  relayout?: () => void;
}

interface KakaoRoadviewClientInstance {
  getNearestPanoId(
    position: KakaoLatLng,
    radius: number,
    callback: (panoId: number | null) => void
  ): void;
}

export interface KakaoPlace {
  place_name: string;
  category_name: string;
  address_name: string;
  x: string;
  y: string;
}

export interface KakaoAddress {
  address_name: string;
  x: string;
  y: string;
  address: { address_name: string; mountain_yn: 'Y' | 'N'; main_address_no: string; sub_address_no: string } | null;
  road_address: { road_name: string; main_building_no: string; sub_building_no: string } | null;
}

interface KakaoServices {
  Geocoder: new () => {
    addressSearch(query: string, cb: (data: KakaoAddress[], status: string) => void, options?: { analyze_type?: string }): void;
  };
  Places: new () => {
    keywordSearch(query: string, cb: (data: KakaoPlace[], status: string) => void): void;
  };
}

interface KakaoMapsNamespace {
  services?: KakaoServices;
  load(cb: () => void): void;
  LatLng: new (lat: number, lng: number) => KakaoLatLng;
  Roadview: new (container: HTMLElement) => KakaoRoadviewInstance;
  RoadviewClient: new () => KakaoRoadviewClientInstance;
}

declare global {
  interface Window {
    kakao?: { maps?: KakaoMapsNamespace };
    __KAKAO_JS_KEY__?: string;
  }
}

export type RoadviewStatus = 'ok' | 'no-pano' | 'no-key' | 'error';

let sdkPromise: Promise<KakaoMapsNamespace> | null = null;

export function getKakaoJsKey(): string {
  const fromEnv = (import.meta.env?.VITE_KAKAO_JS_KEY || '').trim();
  if (fromEnv) return fromEnv;
  if (typeof window !== 'undefined' && typeof window.__KAKAO_JS_KEY__ === 'string') {
    return window.__KAKAO_JS_KEY__.trim();
  }
  return '';
}

export function isKakaoRoadviewConfigured(): boolean {
  return getKakaoJsKey().length > 0;
}

export function buildKakaoRoadviewUrl(lat: number, lng: number): string {
  return `https://map.kakao.com/link/roadview/${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function buildKakaoMapUrl(name: string, lat: number, lng: number): string {
  const safeName = encodeURIComponent(name.replace(/,/g, ' ').trim() || '단지 위치');
  return `https://map.kakao.com/link/map/${safeName},${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function buildKakaoSearchUrl(query: string): string {
  return `https://map.kakao.com/link/search/${encodeURIComponent(query.trim())}`;
}

export function buildNaverMapUrl(query: string): string {
  return `https://map.naver.com/p/search/${encodeURIComponent(query.trim())}`;
}

export function loadKakaoMapsSdk(appKey: string): Promise<KakaoMapsNamespace> {
  if (window.kakao?.maps?.Roadview) {
    return Promise.resolve(window.kakao.maps);
  }
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise<KakaoMapsNamespace>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-kakao-sdk="true"]');
    const onReady = () => {
      const maps = window.kakao?.maps;
      if (!maps) {
        sdkPromise = null;
        reject(new Error('Kakao Maps SDK namespace unavailable'));
        return;
      }
      maps.load(() => resolve(maps));
    };

    if (existing) {
      if (window.kakao?.maps) {
        onReady();
      } else {
        existing.addEventListener('load', onReady, { once: true });
        existing.addEventListener('error', () => {
          sdkPromise = null;
          reject(new Error('Failed to load Kakao Maps SDK'));
        }, { once: true });
      }
      return;
    }

    const script = document.createElement('script');
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(appKey)}&libraries=services&autoload=false`;
    script.async = true;
    script.dataset.kakaoSdk = 'true';
    script.addEventListener('load', onReady, { once: true });
    script.addEventListener('error', () => {
      sdkPromise = null;
      reject(new Error('Failed to load Kakao Maps SDK'));
    }, { once: true });
    document.head.appendChild(script);
  });

  return sdkPromise;
}

export async function mountKakaoRoadview(
  container: HTMLElement,
  statusEl: HTMLElement | null,
  lat: number,
  lng: number,
  mountToken: string
): Promise<RoadviewStatus> {
  const key = getKakaoJsKey();
  if (!key) return 'no-key';

  container.dataset.rvKey = mountToken;
  // 다른 단지로 바뀌었거나 상세 창이 다시 그려졌으면 늦게 온 결과를 버린다.
  const isStale = () => container.dataset.rvKey !== mountToken || !container.isConnected;
  if (statusEl) {
    statusEl.textContent = '주변 360° 로드뷰 불러오는 중…';
    statusEl.classList.remove('hidden');
  }

  try {
    const maps = await loadKakaoMapsSdk(key);
    if (isStale()) return 'error';

    const position = new maps.LatLng(lat, lng);
    const client = new maps.RoadviewClient();

    const tryFind = (radius: number) =>
      new Promise<number | null>((resolve) => {
        client.getNearestPanoId(position, radius, (panoId) => resolve(panoId));
      });

    let panoId = await tryFind(100);
    if (panoId === null) panoId = await tryFind(250);
    if (isStale()) return 'error';

    if (panoId === null) {
      if (statusEl) {
        statusEl.textContent = '반경 250m 내 로드뷰 촬영 지점이 없습니다. 외부 지도로 확인해 주세요.';
        statusEl.classList.remove('hidden');
      }
      return 'no-pano';
    }

    container.innerHTML = '';
    const rv = new maps.Roadview(container);
    rv.setPanoId(panoId, position);
    if (statusEl) statusEl.classList.add('hidden');
    window.setTimeout(() => rv.relayout?.(), 180);
    return 'ok';
  } catch {
    if (!isStale() && statusEl) {
      statusEl.textContent = '로드뷰 SDK를 불러오지 못했습니다. 도메인 등록 또는 키를 확인해 주세요.';
      statusEl.classList.remove('hidden');
    }
    return 'error';
  }
}
