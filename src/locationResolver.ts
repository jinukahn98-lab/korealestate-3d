import type { AddressBook, OfficialAddress, IdentityProof } from './addressBook';
import type { DistrictIndex } from './districts';
import { distanceMeters } from './geoAnalysis';
import type { LocationStore } from './locationStore';

/**
 * 단지의 실제 위치 확정.
 * 단지 자료의 좌표는 동 중심 근처의 추정값이라 기준으로 쓰지 않는다(원래 좌표와의 거리로 거르지도 않는다).
 * 1) 공식 단지 자료에서 주소가 하나로 정해지면 그 주소의 좌표를 쓴다(지번 또는 도로명이 같고 경계 안일 때만).
 * 2) 공식 자료에 없는 단지만 이름으로 찾는다. 검색 결과 중 주거시설이면서 단지명·법정동·시군구 경계가 모두 맞는 것만 확정하고, 아니면 미확인으로 둔다.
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

/** 주소 → 좌표. 돌려준 주소가 물어본 주소와 같은지는 pickAddress 가 확인한다. */
export interface AddressHit {
  address: string;
  dongs: string[];
  /** '736', '산28-9'. 모르면 빈 값 */
  lot: string;
  /** '광평로47길 17'. 모르면 빈 값 */
  road: string;
  lng: number;
  lat: number;
}

export interface AddressGeocoder {
  source: 'kakao' | 'osm';
  queries(target: LocationTarget, address: OfficialAddress): string[];
  /** 결과 없음은 [], 통신 실패는 예외. */
  search(query: string, signal: AbortSignal): Promise<AddressHit[]>;
}

export interface OfficialSource {
  book(): Promise<AddressBook>;
  geocoders: AddressGeocoder[];
  store?: LocationStore;
}

export interface ConfirmedLocation {
  status: 'resolved';
  lng: number;
  lat: number;
  /** official: 공식 자료에 적힌 좌표 */
  source: LocationProvider['source'] | 'official';
  placeName: string;
  address: string;
  /** partial: 지도 쪽 이름 앞에 시공사 등이 더 붙은 경우 (은마 ↔ 한보은마아파트) */
  match: 'exact' | 'partial';
  /** official: 공식 주소를 좌표로 바꾼 것 / name: 지도 검색의 이름·동·경계가 맞은 것 */
  basis: 'official' | 'name';
  /** 공식 주소 자료의 이름과 기준일 */
  asOf?: string;
  /** source 가 official 일 때 좌표 자료의 이름과 기준일 */
  pointFrom?: string;
}

export interface CampusPoint {
  name: string;
  by: 'list' | 'city' | 'ledger';
  /** 한 단지로 묶어 적은 자료와 기준일 */
  asOf: string;
  /** 단지 전체의 대표 지점. 좌표를 못 찾았으면 없다 */
  point?: { lng: number; lat: number; from: string };
}

/** 확정하지 못한 이유. 화면에 그대로 설명한다. */
export type Unresolved = { status: 'unresolved' } & (
  | { reason: 'same-name'; count: number; mixed?: true }
  | { reason: 'no-coordinate'; address: string }
  /** 지번·도로명이 모두 같은 다른 단지가 있어 이 단지만의 위치를 모른다. campus 는 공식 자료가 한 단지로 묶은 경우의 대표 지점 */
  | { reason: 'shared-address'; address: string; names: string[]; campus?: CampusPoint }
  | { reason: 'not-found' | 'ambiguous'; approvedThrough?: string }
);

export type LocationResult =
  | (ConfirmedLocation & Proven)
  | (Unresolved & Proven)
  | { status: 'error' };

/** 어느 공식 단지에 이었는지. 없으면 한 곳으로 이어지지 않았다 */
export interface Proven {
  proof?: IdentityProof;
}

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

/** 주소 검색 결과 중 지번이나 도로명이 공식 주소와 똑같고 경계 안에 있는 것만 받는다. */
export function pickAddress(
  target: LocationTarget,
  address: OfficialAddress,
  hits: AddressHit[],
  districts: DistrictIndex
): AddressHit | null {
  const same = (a: string, b: string) => a !== '' && a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
  const valid = hits.filter(
    (h) =>
      // 지번은 동이 같아야 뜻이 있다. 도로명은 시군구 안에서 하나뿐이지만, 동을 알면 동도 맞아야 한다.
      // 지번 없는 주소는 원자료에 동이 안 적힌 경우가 있어, 동을 모르는 결과로는 확정하지 않는다.
      ((same(h.lot, address.lot) && dongMatches(target.dong, h.dongs)) ||
        (same(h.road, address.road) && (h.dongs.length ? dongMatches(target.dong, h.dongs) : address.lot !== ''))) &&
      districts.contains(target.region, h.lng, h.lat, BOUNDARY_TOLERANCE_M)
  );
  const [first] = valid;
  if (!first || valid.some((h) => distanceMeters(first.lat, first.lng, h.lat, h.lng) > SAME_PLACE_M)) return null;
  return first;
}

const keyOf = (t: LocationTarget) => `${t.region}|${t.dong}|${t.name}`;

export class LocationResolver {
  private cache = new Map<string, LocationResult>();

  constructor(
    private providers: LocationProvider[],
    private districts: DistrictIndex,
    private siblingsOf: (target: LocationTarget) => string[] | null | Promise<string[] | null> = () => [],
    private official: OfficialSource | null = null
  ) {}

  /** '다시 시도'를 눌렀을 때, 기억해 둔 미확인 결과를 지운다. */
  forget(target: LocationTarget): void {
    if (this.cache.get(keyOf(target))?.status === 'unresolved') this.cache.delete(keyOf(target));
  }

  private async fromAddress(target: LocationTarget, address: OfficialAddress, signal: AbortSignal): Promise<LocationResult> {
    const { geocoders, store } = this.official!;
    const label = address.lot ? `${target.region} ${target.dong} ${address.parcels?.join(', ') ?? address.lot}` : `${target.region} ${address.road}`;
    const cite = (s: { name: string; date: string }) => `${s.name} ${s.date}`;
    const asOf = cite(address.source);
    const at = address.point;
    if (at && this.districts.contains(target.region, at.lng, at.lat, BOUNDARY_TOLERANCE_M)) {
      return {
        status: 'resolved', lng: at.lng, lat: at.lat, source: 'official', placeName: address.officialName,
        address: label, match: 'exact', basis: 'official', asOf, pointFrom: cite(at.source),
      };
    }
    const ask = address.roadOnly ? { ...address, lot: '' } : address;
    // 지번으로 찾아 보관해 둔 예전 좌표를 다시 쓰지 않도록 열쇠를 달리한다.
    const storeKey = `${label}|${address.road}${address.roadOnly ? '|road' : ''}`;
    const saved = store?.get(keyOf(target), storeKey);
    if (saved) return { ...saved, asOf };
    let failed = false;
    for (const geocoder of geocoders) {
      try {
        for (const query of geocoder.queries(target, ask)) {
          const hit = pickAddress(target, ask, await geocoder.search(query, signal), this.districts);
          if (signal.aborted) return { status: 'error' };
          if (!hit) continue;
          const found: ConfirmedLocation = {
            status: 'resolved', lng: hit.lng, lat: hit.lat, source: geocoder.source,
            placeName: address.officialName, address: label, match: 'exact', basis: 'official', asOf,
          };
          // 앞 검색이 통신 실패라 대신 쓴 좌표는 보관하지 않고 다음에 다시 확인한다.
          if (!failed) store?.set(keyOf(target), storeKey, found);
          return found;
        }
      } catch {
        if (signal.aborted) return { status: 'error' };
        failed = true;
      }
    }
    return failed ? { status: 'error' } : { status: 'unresolved', reason: 'no-coordinate', address: label };
  }

  /** 같은 주소를 쓰는 단지: 근거가 있으면 단지 전체의 대표 지점만, 없으면 주소만 알려 준다. 어느 쪽도 이 단지의 위치로 확정하지 않는다. */
  private async fromShared(target: LocationTarget, address: OfficialAddress, signal: AbortSignal): Promise<LocationResult> {
    const { names, campus } = address.shared!;
    const why = { status: 'unresolved' as const, reason: 'shared-address' as const, address: `${target.region} ${target.dong} ${address.lot}`, names };
    if (!campus) return why;
    const found = await this.fromAddress(target, address, signal);
    if (found.status === 'error') return found;
    const point = found.status === 'resolved' ? { lng: found.lng, lat: found.lat, from: found.pointFrom ?? (found.source === 'kakao' ? '카카오 주소 검색' : 'OpenStreetMap') } : undefined;
    return { ...why, campus: { name: campus.name, by: campus.by, asOf: `${campus.source.name} ${campus.source.date}`, ...(point ? { point } : {}) } };
  }

  async resolve(target: LocationTarget, signal: AbortSignal): Promise<LocationResult> {
    const key = keyOf(target);
    const cached = this.cache.get(key);
    if (cached) return cached;

    let approvedThrough: string | undefined;
    if (this.official) {
      let done: LocationResult | null = null;
      try {
        const book = await this.official.book();
        const found = book.lookup(target);
        // 같은 동에 같은 이름이 여러 곳이면 이름 검색으로도 가려낼 수 없으므로 여기서 멈춘다.
        if (found.status === 'same-name') done = { status: 'unresolved', reason: 'same-name', count: found.count, ...(found.mixed ? { mixed: true } : {}) };
        else if (found.status === 'confirmed') done = await (found.address.shared ? this.fromShared(target, found.address, signal) : this.fromAddress(target, found.address, signal));
        else approvedThrough = book.approvedThrough;
        if (found.status === 'confirmed' && done && done.status !== 'error') done = { ...done, proof: found.address.proof };
      } catch (err) {
        console.warn('공식 주소 자료를 불러오지 못했습니다.', err);
        done = { status: 'error' };
      }
      if (signal.aborted) return { status: 'error' };
      if (done) {
        if (done.status !== 'error') this.cache.set(key, done);
        return done;
      }
    }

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
            status: 'resolved', lng: c.lng, lat: c.lat, source: provider.source, placeName: c.name, address: c.address, match, basis: 'name',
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
    const none: LocationResult = { status: 'unresolved', reason, ...(approvedThrough ? { approvedThrough } : {}) };
    this.cache.set(key, none);
    return none;
  }
}
