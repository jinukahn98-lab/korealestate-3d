/**
 * 면적별 실거래. 신고된 매매의 평균과 건수만 보여 주고, 가격을 추정하지 않는다.
 *
 * 최근 12개월에 같은 면적(전용 1㎡ 단위)이 3건 이상 팔린, 하나로 확인된 단지만 값이 있다(benchmarks.json).
 * 다른 면적으로 환산하거나 동·구 평균으로 메우지 않는다. 조건에 맞지 않으면 숫자 대신 이유를 돌려준다.
 */

import { cohortBlock } from './complexAnalytics';
import type { Benchmarks, FlagshipComplex, RealAptComplex } from './types';

export type AreaPrices =
  | { ok: true; rows: { area: number; sales: number; price: number }[]; period: { from: string; to: string }; asof: string; min: number }
  | { ok: false; why: string };

/** marks: undefined 는 받는 중, null 은 받지 못함 */
export function areaPrices(apt: RealAptComplex | null, marks: Benchmarks | null | undefined, through?: string): AreaPrices {
  if (!apt) return { ok: false, why: '실거래 자료의 단지 하나로 이어지지 않았습니다.' };
  const blocked = cohortBlock(apt, through);
  if (blocked) return { ok: false, why: blocked };
  if (marks === undefined) return { ok: false, why: '면적별 거래 자료를 받는 중입니다.' };
  if (marks === null) return { ok: false, why: '면적별 거래 자료를 받지 못했습니다.' };
  const rows = (marks.regions[apt.region]?.[apt.dong]?.[apt.name]?.[0] ?? [])
    .filter(([area, sales, price]) => area > 0 && sales >= marks.min && price > 0)
    .map(([area, sales, price]) => ({ area, sales, price }))
    .sort((a, b) => a.area - b.area);
  if (!rows.length) return { ok: false, why: `${marks.period.from.slice(0, 7)} ~ ${marks.period.to.slice(0, 7)}에 같은 면적이 ${marks.min}건 이상 팔린 기록이 없습니다.` };
  return { ok: true, rows, period: marks.period, asof: marks.asof, min: marks.min };
}

const plain = (s: string) => s.replace(/\s+/g, '').toLowerCase().replace(/아파트$/, '');

/** 대표 단지와 이어지는 실거래 단지. 같은 동에서 이름이 똑같은 곳이 하나일 때만 잇는다. 앞에 붙은 지역 이름(잠실·분당)은 떼고도 본다. */
export function matchFlagship(c: Pick<FlagshipComplex, 'name' | 'region' | 'dong'>, all: RealAptComplex[]): RealAptComplex | null {
  const names = new Set([plain(c.name), plain(c.name.replace(/^(잠실|분당|송도|해운대)\s+/, ''))]);
  const inDong = (dong: string) => dong === c.dong || (dong.startsWith(c.dong) && /^\d+가$/.test(dong.slice(c.dong.length)));
  const found = all.filter((a) => a.region === c.region && inDong(a.dong) && names.has(plain(a.name)));
  return found.length === 1 ? found[0] : null;
}

/** 가정 계산. 넣은 숫자만 쓰고, 빠진 값은 0으로 보지 않는다. 단위는 억원, 금리는 % */
export function scenario(v: { price: number | null; deposit: number | null; loan: number | null; rate: number | null }) {
  const { price, deposit, loan, rate } = v;
  return {
    gap: price === null || deposit === null ? null : price - deposit,
    own: price === null || deposit === null || loan === null ? null : price - deposit - loan,
    yearInterestMan: loan === null || rate === null ? null : (loan * 10000 * rate) / 100,
  };
}
