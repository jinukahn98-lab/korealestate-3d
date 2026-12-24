import type { DistrictIndex } from './districts';
import { distanceMeters } from './geoAnalysis';

/**
 * 단지의 실제 위치 확정.
 * 단지 자료의 좌표는 동 중심 근처의 추정값이라 기준으로 쓰지 않는다(원래 좌표와의 거리로 거르지도 않는다).
 * 검색 결과 중 주거시설이면서 단지명·법정동·시군구 경계가 모두 맞는 것만 확정하고, 아니면 미확인으로 둔다.
 */
export interface LocationTarget {
  region: string;
  dong: string;
  name: string;
}

export interface Candidate {
  name: string;
  address: string;
  /** 결과 주소에 적힌 동·읍·면·리 */
  dongs: string[];
  isHousing: boolean;
  lng: number;
  lat: number;
}

export interface LocationProvider {
  source: 'kakao' | 'osm';
  queries(target: LocationTarget): string[];
  /** 결과 없음은 [], 통신 실패는 예외. */
  search(query: string, signal: AbortSignal): Promise<Candidate[]>;
}

export interface ConfirmedLocation {
  status: 'resolved';
  lng: number;
  lat: number;
  source: LocationProvider['source'];
  placeName: string;
  address: string;
  /** partial: 지도 쪽 이름 앞에 시공사 등이 더 붙은 경우 (은마 ↔ 한보은마아파트) */
  match: 'exact' | 'partial';
}

export type LocationResult =
  | ConfirmedLocation
  | { status: 'unresolved'; reason: 'not-found' | 'ambiguous' }
  | { status: 'error' };

const BOUNDARY_TOLERANCE_M = 200;
const SAME_PLACE_M = 400;

/** '화도읍묵현리' → ['화도읍','묵현리'] */
export function splitDong(dong: string): string[] {
  const m = dong.replace(/\s+/g, '').match(/^(.+?[읍면])(.+리)$/);
  return m ? [m[1], m[2]] : [dong.replace(/\s+/g, '')];
}

/** 법정동이 주소와 맞는지. 행정동은 숫자만 다른 경우(가락동 ↔ 가락1동)까지 같은 동으로 본다. */
export function dongMatches(dong: string, found: string[]): boolean {
  return splitDong(dong).every((part) =>
    found.some((f) => f === part || f.replace(/제?\d+동$/, '동') === part || (f.startsWith(part) && /^\d가$/.test(f.slice(part.length))))
  );
}

export function normalizeName(name: string, target?: Pick<LocationTarget, 'region' | 'dong'>): string {
  let s = name
    .normalize('NFC')
    .toLowerCase()
    // 동 목록·층 구분은 떼고, 그 밖의 괄호는 이름의 일부로 본다: 한가람(세경) → 한가람세경
    .replace(/\(([^)]*)\)/g, (_, inner: string) => (/^[\d,\-~\s]+$|동|고층|저층/.test(inner) ? '' : inner))
    .replace(/\d{3,}동$/, '')
    .replace(/이편한세상/g, 'e편한세상')
    .replace(/아파트|단지/g, '')
    .replace(/제(?=\d)/g, '')
    .replace(/(\d)차/g, '$1')
    .replace(/[^0-9a-z가-힣]/g, '');
  if (target) {
    const stems = [...splitDong(target.dong), ...target.region.split(/\s+/)]
      .map((t) => t.replace(/(특별시|광역시|특별자치시)$/, '').replace(/\d*[동읍면리시군구]\d*가?$/, ''))
      .filter((t) => t.length >= 2);
    for (let again = true; again; ) {
      const stem = stems.find((t) => s.startsWith(t) && s.length - t.length >= 2);
      if (stem) s = s.slice(stem.length);
      again = Boolean(stem);
    }
  }
  return s;
}

export function pickLocation(
  target: LocationTarget,
  candidates: Candidate[],
  districts: DistrictIndex,
  /** 같은 동의 다른 단지 이름. null 이면 모르는 상태라 부분 일치를 허용하지 않는다. */
  siblingNames: string[] | null = []
): { candidate: Candidate; match: 'exact' | 'partial' } | 'not-found' | 'ambiguous' {
  const want = normalizeName(target.name, target);
  const siblings = new Set((siblingNames ?? []).map((n) => normalizeName(n, target)).filter((n) => n !== want));
  const valid = candidates.filter(
    (c) =>
      c.isHousing &&
      dongMatches(target.dong, c.dongs) &&
      districts.contains(target.region, c.lng, c.lat, BOUNDARY_TOLERANCE_M)
  );
  const named = valid.map((candidate) => ({ candidate, got: normalizeName(candidate.name, target) }));
  const exact = named.filter((n) => want.length >= 2 && n.got === want);
  const hits = exact.length || !siblingNames
    ? exact
    : named.filter(
        // 앞에 짧은 말이 더 붙었고, 같은 동의 다른 단지 이름은 아닌 경우만
        (n) => want.length >= 2 && n.got.endsWith(want) && n.got.length - want.length <= 3 && !siblings.has(n.got)
      );
  if (!hits.length) return 'not-found';
  const first = hits[0].candidate;
  if (hits.some(({ candidate: c }) => distanceMeters(first.lat, first.lng, c.lat, c.lng) > SAME_PLACE_M)) return 'ambiguous';
  return { candidate: first, match: exact.length ? 'exact' : 'partial' };
}

export class LocationResolver {
  private cache = new Map<string, LocationResult>();

  constructor(
    private providers: LocationProvider[],
    private districts: DistrictIndex,
    private siblingsOf: (target: LocationTarget) => string[] | null | Promise<string[] | null> = () => []
  ) {}

  async resolve(target: LocationTarget, signal: AbortSignal): Promise<LocationResult> {
    const key = `${target.region}|${target.dong}|${target.name}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    let failed = false;
    let reason: 'not-found' | 'ambiguous' = 'not-found';
    const siblings = await this.siblingsOf(target);
    if (signal.aborted) return { status: 'error' };
    for (const provider of this.providers) {
      try {
        for (const query of provider.queries(target)) {
          const picked = pickLocation(target, await provider.search(query, signal), this.districts, siblings);
          if (signal.aborted) return { status: 'error' };
          if (picked === 'ambiguous') reason = picked;
          if (typeof picked === 'string') continue;
          const { candidate: c, match } = picked;
          const hit: ConfirmedLocation = {
            status: 'resolved', lng: c.lng, lat: c.lat, source: provider.source, placeName: c.name, address: c.address, match,
          };
          this.cache.set(key, hit);
          return hit;
        }
      } catch {
        if (signal.aborted) return { status: 'error' };
        failed = true;
      }
    }
    // 한 곳이라도 통신에 실패했으면 '없음'이 아니라 '실패'다. 기억하지 않고 다시 시도하게 한다.
    if (failed) return { status: 'error' };
    const none: LocationResult = { status: 'unresolved', reason };
    this.cache.set(key, none);
    return none;
  }
}
