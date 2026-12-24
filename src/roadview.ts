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
  event?: { addListener(target: object, type: string, cb: () => void): void; removeListener(target: object, type: string, cb: () => void): void };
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

/** 단계마다 기다리는 시간과 시도 횟수. 넘으면 사용할 수 없다고 알린다. */
export const ROADVIEW = { settleMs: 250, sdkMs: 12_000, searchMs: 6_000, imageMs: 8_000, attempts: 2, retryMs: 800 };

export function loadKakaoMapsSdk(appKey: string): Promise<KakaoMapsNamespace> {
  if (window.kakao?.maps?.Roadview) return Promise.resolve(window.kakao.maps);
  sdkPromise ??= new Promise<KakaoMapsNamespace>((resolve, reject) => {
    const script = document.createElement('script');
    // 실패한 태그를 남기면 다음 시도가 오지 않을 load 를 기다린다. 지우고 처음부터 다시 받게 한다.
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      sdkPromise = null;
      reject(new Error('Kakao Maps SDK 를 불러오지 못함'));
    };
    const timer = setTimeout(fail, ROADVIEW.sdkMs);
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(appKey)}&libraries=services&autoload=false`;
    script.async = true;
    script.addEventListener('error', fail, { once: true });
    script.addEventListener('load', () => {
      const maps = window.kakao?.maps;
      if (!maps) return fail();
      maps.load(() => {
        clearTimeout(timer);
        resolve(maps);
      });
    }, { once: true });
    document.head.appendChild(script);
  });
  return sdkPromise;
}

export type RoadviewState = 'loading' | 'retrying' | 'ready' | 'no-pano' | 'sdk-failed' | 'search-failed' | 'image-failed';

const FACES = ['left', 'front', 'right', 'back', 'top', 'bottom'];
const FACE_URL = /^(.*\/map_roadview\/.*_cube\/)(left|front|right|back|top|bottom)_\d+\.\w+/;

/**
 * 여섯 면의 사진이 모두 들어온 촬영 지점의 주소. 하나라도 없으면 null.
 * 카카오 뷰어는 한 면만 실패해도 여섯 면을 모두 비워 두고 알려 주지 않으므로 직접 센다.
 */
export function loadedPano(stage: ParentNode): string | null {
  const got = new Map<string, Set<string>>();
  for (const img of stage.querySelectorAll('img')) {
    const m = FACE_URL.exec(img.src);
    if (!m || !img.complete || img.naturalWidth < 2) continue;
    got.set(m[1], (got.get(m[1]) ?? new Set()).add(m[2]));
  }
  for (const [pano, faces] of got) if (FACES.every((f) => faces.has(f))) return pano;
  return null;
}

/** 취소되면 끝나는 기다림 */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}

/**
 * 로드뷰 하나를 띄운다. 돌려주는 함수를 부르면 기다리던 일을 모두 멈추고 사진을 지운다.
 * 사진이 실제로 들어왔을 때만 'ready' 를 알리고, 멈춘 뒤에는 아무것도 알리지 않는다.
 */
export function mountRoadview(
  host: HTMLElement,
  at: { lat: number; lng: number },
  onState: (state: RoadviewState) => void,
  getMaps: () => Promise<KakaoMapsNamespace> = () => loadKakaoMapsSdk(getKakaoJsKey())
): () => void {
  const gen = new AbortController();
  const { signal } = gen;
  const tell = (s: RoadviewState) => { if (!signal.aborted) onState(s); };
  /** 한 번의 시도에서 만든 것들을 치운다 */
  let clear = () => {};

  /** 여섯 면이 들어올 때까지 기다린다. before 는 옮기기 전 지점이라 새 사진으로 치지 않는다. */
  const waitImages = async (stage: HTMLElement, turn: () => boolean, before: string | null = null): Promise<string | null> => {
    for (const end = performance.now() + ROADVIEW.imageMs; performance.now() < end; ) {
      const pano = turn() ? loadedPano(stage) : null;
      if (pano && pano !== before) return pano;
      await pause(120, signal);
      if (!turn()) return null;
    }
    return null;
  };

  const findPano = (maps: KakaoMapsNamespace, position: KakaoLatLng, radius: number): Promise<number | null> =>
    Promise.race([
      new Promise<number | null>((resolve) => new maps.RoadviewClient().getNearestPanoId(position, radius, (id) => resolve(id || null))),
      pause(ROADVIEW.searchMs, signal).then(() => { throw new Error('촬영 지점 검색 시간 초과'); }),
    ]);

  /** 뷰어를 새로 만든다. 시도마다 새 칸을 써서 앞 시도의 늦은 사진이 섞이지 않는다. */
  const show = async (maps: KakaoMapsNamespace, panoId: number, position: KakaoLatLng): Promise<boolean> => {
    clear();
    const stage = document.createElement('div');
    stage.className = 'rv-view';
    host.replaceChildren(stage);
    const viewer = new maps.Roadview(stage);
    // 접었다 펴면 크기가 0 에서 돌아오므로 다시 맞춘다
    const resize = new ResizeObserver(() => { if (stage.clientWidth && stage.clientHeight) viewer.relayout?.(); });
    resize.observe(stage);
    let turn = 0;
    let shown: string | null = null;
    // 뷰어 안에서 옆 지점으로 옮길 때도 사진이 없으면 알린다
    const moved = () => {
      if (!shown) return;
      const mine = ++turn;
      const before = shown;
      void waitImages(stage, () => mine === turn, before).then((pano) => {
        if (mine !== turn) return;
        if (pano) shown = pano;
        else if (loadedPano(stage) !== before) tell('image-failed');
      }, () => {});
    };
    maps.event?.addListener(viewer, 'panoid_changed', moved);
    clear = () => {
      turn++;
      shown = null;
      resize.disconnect();
      maps.event?.removeListener(viewer, 'panoid_changed', moved);
      host.replaceChildren();
      clear = () => {};
    };
    viewer.setPanoId(panoId, position);
    shown = await waitImages(stage, () => true);
    return shown !== null;
  };

  const run = async (): Promise<void> => {
    tell('loading');
    // 빠르게 넘기는 동안에는 요청하지 않는다
    await pause(ROADVIEW.settleMs, signal);
    let maps: KakaoMapsNamespace;
    try {
      maps = await getMaps();
    } catch {
      return tell('sdk-failed');
    }
    signal.throwIfAborted();
    const position = new maps.LatLng(at.lat, at.lng);
    let failed: RoadviewState = 'image-failed';
    for (let attempt = 1; attempt <= ROADVIEW.attempts; attempt++) {
      if (attempt > 1) {
        tell('retrying');
        await pause(ROADVIEW.retryMs, signal);
      }
      try {
        const panoId = (await findPano(maps, position, 100)) ?? (await findPano(maps, position, 250));
        signal.throwIfAborted();
        if (panoId === null) return tell('no-pano');
        failed = 'image-failed';
        if (await show(maps, panoId, position)) return tell('ready');
      } catch {
        signal.throwIfAborted();
        failed = 'search-failed';
      }
    }
    clear();
    tell(failed);
  };

  void run().catch((err) => {
    if (signal.aborted) return;
    console.warn('로드뷰', err);
    tell('image-failed');
  });
  return () => {
    gen.abort();
    clear();
    host.replaceChildren();
  };
}
