/**
 * 단지 확인표. 점수·순위·등급을 매기지 않고 지도 자료에서 잰 거리와 개수, 자료에 적힌 사실만 돌려준다.
 *
 * found   지도나 자료에 있음
 * none    자료를 모두 받았는데 기록이 없음. 실제로 없다고 확인한 것은 아니다
 * unknown 자료가 비었거나 일부가 비어 왔거나 출처가 없어 알 수 없음
 */
import type { NearbyAmenity, NearbyAnalysis, SchoolLevel } from './geoAnalysis';
import type { FlagshipComplex, RealAptComplex } from './types';

export interface Fact { key: string; label: string; state: 'found' | 'none' | 'unknown'; value: string; detail: string }

const m = (v: number) => `${v.toLocaleString('ko-KR')}m`;
const within = (list: NearbyAmenity[], r: number) => list.filter((x) => x.distanceM <= r).length;

/** 가장 가까운 초등학교. 유치원과 다른 학교는 더 가까워도 보지 않는다 */
export const nearestSchool = (schools: NearbyAmenity[], level: SchoolLevel): NearbyAmenity | null =>
  schools.filter((s) => s.schoolLevel === level).reduce<NearbyAmenity | null>((a, b) => (a && a.distanceM <= b.distanceM ? a : b), null);

/** distanceM 은 올림한 값이라 300m 를 조금이라도 넘으면 301 이다 */
export const reach = (d: number): string => (d <= 300 ? '직선 300m 안' : d <= 500 ? '직선 300m 밖, 500m 안' : '직선 500m 밖');

export function locationFacts(a: NearbyAnalysis): Fact[] {
  const c = a.coverage;
  const row = (key: string, label: string, list: NearbyAmenity[], unnamed: number, extra?: (n: NearbyAmenity) => string): Fact => {
    if (!c || c.read === 0) return { key, label, state: 'unknown', value: '알 수 없음', detail: '이 둘레의 지도 자료가 비어 있음' };
    const skipped = unnamed ? `이름 없는 기록 ${unnamed}곳은 셈에서 뺌` : '';
    const holes = c.emptyTiles ? `둘레 지도 조각 ${c.tiles}장 중 ${c.emptyTiles}장이 비어 있음` : '';
    if (!list.length && holes) return { key, label, state: 'unknown', value: '알 수 없음', detail: holes };
    if (!list.length) return { key, label, state: 'none', value: '지도 기록 없음', detail: [skipped, '실제로 없다고 확인한 것은 아님'].filter(Boolean).join(' · ') };
    const near = list.reduce((x, y) => (y.distanceM < x.distanceM ? y : x));
    return { key, label, state: 'found', value: `${near.name} ${m(near.distanceM)}`, detail: [extra?.(near), `500m 안 ${within(list, 500)}곳 · 1.2km 안 ${list.length}곳`, skipped, holes && `${holes}, 더 가까운 곳이 빠졌을 수 있음`].filter(Boolean).join(' · ') };
  };
  const u = (k: keyof NonNullable<typeof c>['unnamed']) => c?.unnamed[k] ?? 0;
  const level = (l: SchoolLevel) => a.schools.filter((s) => s.schoolLevel === l);
  const vague = u('school') + level('other').length;
  const school = (key: string, label: string, l: SchoolLevel, extra?: (n: NearbyAmenity) => string) => {
    const f = row(key, label, level(l), 0, extra);
    return vague && f.state !== 'unknown' ? { ...f, detail: `${f.detail} · 급을 모르는 학교 ${vague}곳은 뺌` } : f;
  };
  const job = a.nearestJobs[0];
  return [
    row('rail', '지하철·철도역', a.stations, u('rail')),
    school('elementary', '초등학교', 'elementary', (n) => reach(n.distanceM)),
    school('middle', '중학교', 'middle'),
    school('high', '고등학교', 'high'),
    row('park', '공원', a.parks, u('park')),
    row('retail', '마트·백화점·시장', a.retail, u('retail')),
    row('hospital', '병원·의원', a.hospitals, u('hospital')),
    row('culture', '도서관·문화·체육', a.culture, u('culture')),
    job
      ? { key: 'job', label: '업무지구', state: 'found', value: `${job.hub.short} ${job.distanceKm.toFixed(1)}km`, detail: '이 앱이 정한 기준점까지의 직선거리. 통근 시간이 아님' }
      : { key: 'job', label: '업무지구', state: 'unknown', value: '알 수 없음', detail: '위치 미확인' },
  ];
}

/** 세대수·층수는 출처가 확인된 자료가 없다. 앱이나 앞 집계에 숫자가 있어도 사실로 쓰지 않고 그렇다고 적는다. */
export function complexFacts(apt: RealAptComplex | null, flagship: FlagshipComplex | null): Fact[] {
  const unknown = (key: string, label: string, noted: string | null): Fact => ({ key, label, state: 'unknown', value: '확인된 자료 없음', detail: noted ? `앱에 적힌 값(${noted})은 출처 기록이 없어 쓰지 않음` : '거래 자료에 없는 항목' });
  const n = (v: number | null | undefined, unit: string) => (v && v > 0 ? `${v.toLocaleString('ko-KR')}${unit}` : null);
  const built: Fact = apt?.mixedCount
    ? { key: 'built', label: '건축년도', state: 'unknown', value: '알 수 없음', detail: '여러 단지가 섞인 거래' }
    : apt && apt.buildYear > 1950
      ? { key: 'built', label: '건축년도', state: 'found', value: `${apt.buildYear}년`, detail: apt.fresh ? '실거래 신고에 적힌 값' : '실거래 신고에 적힌 값 · 과거 집계' }
      : unknown('built', '건축년도', n(flagship?.builtYear, '년')?.replace(',', '') ?? null);
  return [built, unknown('households', '세대수', n(flagship?.households ?? apt?.households, '세대')), unknown('floors', '층수', n(flagship?.maxFloors, '층'))];
}
