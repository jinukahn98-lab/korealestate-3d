/**
 * 전용면적(0.01㎡)이 똑같은 거래만 모은 최근 12개월 평균. 단지 상세 첫 화면이 쓴다.
 * 화면과 무관한 순수 계산이다. 비슷한 면적·다른 기간·마지막 거래 한 건으로 메우지 않고, 없으면 이유를 돌려준다.
 */

import { cohortBlock } from './cohort';
import { jeonseView, meanEok } from './jeonse';
import type { Benchmarks, RealAptComplex } from './types';

/** [전용㎡, 매매 건수, 전세 건수, 매매 합계(만원), 전세 합계(만원, 전세가 모자라면 0)] */
export type AreaDeal = [area: number, sales: number, rents: number, saleSum: number, rentSum: number];
export interface DealView { area: number; sales: number; price: number; rents: number; deposit: number | null; gap: number | null; rate: number | null }
export type AreaDeals =
  | { ok: true; rows: DealView[]; main: number; period: { from: string; to: string }; asof: string; min: number }
  | { ok: false; kind: 'blocked' | 'waiting' | 'failed' | 'none'; why: string };

export function areaDeals(apt: RealAptComplex | null, marks: Benchmarks | null | undefined, through?: string): AreaDeals {
  if (!apt) return { ok: false, kind: 'blocked', why: '실거래 자료의 단지 하나로 이어지지 않았습니다.' };
  const blocked = cohortBlock(apt, through);
  if (blocked) return { ok: false, kind: 'blocked', why: blocked };
  if (marks === undefined) return { ok: false, kind: 'waiting', why: '면적별 거래 자료를 받는 중입니다.' };
  if (marks === null) return { ok: false, kind: 'failed', why: '면적별 거래 자료를 받지 못했습니다.' };
  const mark = marks.regions[apt.region]?.[apt.dong]?.[apt.name], deals = (mark?.[2] ?? []).filter((d) => d[0] > 0 && d[1] >= marks.min && d[3] > 0);
  if (!deals.length) return { ok: false, kind: 'none', why: `전용면적이 똑같은 매매가 ${marks.min}건 이상인 면적이 없습니다.` };
  const rows = deals.map((d): DealView => {
    if (d[2] < marks.min || d[4] <= 0) return { area: d[0], sales: d[1], price: meanEok(d[3], d[1]), rents: d[2], deposit: null, gap: null, rate: null };
    const { area, sales, price, rents, deposit, gap, rate } = jeonseView(d);
    return { area, sales, price, rents, deposit, gap, rate };
  });
  // 처음 고르는 면적: 전세가율에 쓰는 면적, 없으면 매매가 가장 많은 면적
  const main = mark?.[1]?.[0] ?? [...deals].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  return { ok: true, rows, main, period: marks.period, asof: marks.asof, min: marks.min };
}
