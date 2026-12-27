/**
 * 지금의 전세가율. 목록·지역 상세·지도 말풍선·단지 비교와 정렬이 모두 이 파일로만 값을 얻는다.
 * 원자료의 전세 비율은 2024년 이후 모든 면적을 섞은 평균끼리의 값이라 여기서 쓰지 않는다.
 * 값이 없는 단지는 0%로 보지 않고 순위 밖에 이름순으로 둔다.
 */

import { cohortBlock } from './cohort';
import { byRate, jeonseView, type JeonsePair, type JeonseView } from './jeonse';
import { direction, type Direction } from './rankSort';
import type { Benchmarks, RealAptComplex } from './types';

export type CurrentJeonse = { ok: true; pair: JeonsePair; view: JeonseView } | { ok: false; why: string; short: string };

/** marks 가 undefined 면 아직 받는 중, null 이면 받지 못한 것 */
export function currentJeonse(a: RealAptComplex, marks: Benchmarks | null | undefined, through?: string): CurrentJeonse {
  const why = cohortBlock(a, through);
  if (why) return { ok: false, why, short: a.mixedCount ? '여러 단지를 합친 값' : a.standing === 'unresolved' ? '단지 미확정' : a.standing === 'shared' ? '주소를 함께 씀' : '과거 집계' };
  if (!marks) return marks === undefined ? { ok: false, why: '면적별 거래 자료를 받는 중', short: '자료를 받는 중' } : { ok: false, why: '면적별 거래 자료를 받지 못함', short: '자료를 받지 못함' };
  const pair = marks.regions[a.region]?.[a.dong]?.[a.name]?.[1];
  return pair ? { ok: true, pair, view: jeonseView(pair) } : { ok: false, why: `최근 12개월에 면적이 똑같은 매매·전세가 ${marks.min}건씩 없음`, short: `같은 면적 매매·전세 ${marks.min}건 미만` };
}

const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a: RealAptComplex, b: RealAptComplex) => text(a.name, b.name) || text(a.region, b.region) || text(a.dong, b.dong) || text(a.id, b.id);

/** 반올림하지 않은 비율이 높은 순, 같으면 이름·지역·동 순. 받은 차례와 상관없이 늘 같다. */
export function orderByJeonse(list: RealAptComplex[], of: (a: RealAptComplex) => CurrentJeonse, d: Direction = 'desc'): { rated: RealAptComplex[]; unrated: RealAptComplex[] } {
  const rated: { a: RealAptComplex; pair: JeonsePair }[] = [], unrated: RealAptComplex[] = [];
  for (const a of list) { const j = of(a); if (j.ok) rated.push({ a, pair: j.pair }); else unrated.push(a); }
  return { rated: rated.sort((x, y) => direction(d) * byRate(x.pair, y.pair) || byName(x.a, y.a)).map((x) => x.a), unrated: unrated.sort(byName) };
}
