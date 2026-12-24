/**
 * 단지 비교. 순위·평균·최저·최고·유사 단지·거래 수를 모두 cohort() 하나에서만 뽑는다.
 *
 * 비교 집단: 같은 구에서 (1) 공식 단지 하나로 확인되고 주소를 혼자 쓰며 (2) 거래가 섞이지 않았고
 * (3) 서울시 공식 파일로 2024-01-01 부터 모두 새로 센 단지. 고른 단지도 이 조건을 지켜야 비교한다.
 *  - 가격 순위·평균·최저·최고: 그 가운데 매매 3건 이상. 모든 면적을 합친 평균이다.
 *  - 유사 단지·전세가율·매매와 전세의 차이: 최근 12개월의 같은 면적 거래(benchmarks.json)로만 견준다.
 * 조건에 맞지 않으면 숫자 대신 이유를 돌려준다.
 */

import type { NearbyAnalysis } from './geoAnalysis';
import type { Benchmarks, RealAptComplex } from './types';

export const MIN_SALES = 3;
/** 유사 단지로 볼 전용면적 차이(㎡) */
export const AREA_GAP = 3;

export interface PeerRow { apt: RealAptComplex; area: number; sales: number; price: number; diffPct: number }

export interface ComplexCheckpoint {
  kind: 'pro' | 'warn';
  label: string;
}

type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export interface GroupPrice { rank: number; n: number; avg: number; diffPct: number }

export interface ComplexBenchmark {
  /** 비교 집단에 들지 못하는 이유. 있으면 아래 비교 값은 하나도 없다 */
  blocked: string | null;
  /** 비교 집단의 단지 수(고른 단지 포함) */
  cohort: number;
  region: Result<GroupPrice & { topPct: number }>;
  dong: Result<GroupPrice & { min: number; max: number; positionPct: number | null }>;
  trades: Result<{ rank: number; n: number; topPct: number; tier: 'top' | 'high' | 'mid' | 'low'; label: string }>;
  jeonse: Result<{ area: number; sales: number; rents: number; price: number; deposit: number; rate: number; gap: number; band: string }>;
  peers: Result<{ area: number; sales: number; price: number; rows: PeerRow[] }>;
  checkpoints: ComplexCheckpoint[];
}

/** 비교 집단에 들지 못하는 이유. 들면 null. through 는 그 지역의 마지막 계약일 */
export function cohortBlock(a: RealAptComplex, through = '미상'): string | null {
  if (a.mixedCount) return `같은 이름의 단지 ${a.mixedCount}곳을 합친 값이라 다른 단지와 비교하지 않습니다.`;
  if (a.standing === 'unresolved') return a.sameName > 1 ? `같은 이름의 공식 단지가 ${a.sameName}곳이라 어느 단지의 거래인지 정해지지 않았습니다.` : '공식 자료에서 단지 하나로 확인되지 않았습니다.';
  if (a.standing === 'shared') return '다른 단지와 주소를 함께 써 개별 단지로 확인되지 않았습니다.';
  if (a.fresh) return null;
  return a.keptWhy ? `새 공식 파일로 다시 세지 못한 단지라 다른 단지와 집계 기간이 다릅니다 (${a.keptWhy}).` : `이 지역의 거래는 ${through}에 멈춘 과거 집계라 지금의 순위로 쓸 수 없습니다.`;
}

/** 고른 단지와 같은 구의 비교 집단. 모든 비교가 이 목록만 쓴다. */
export const cohort = (target: RealAptComplex, all: RealAptComplex[]): RealAptComplex[] => all.filter((a) => a.region === target.region && cohortBlock(a) === null);

const no = (why: string) => ({ ok: false as const, why });
const pct = (v: number, base: number) => Math.round((v / base - 1) * 1000) / 10;
const one = (v: number) => Math.round(v * 10) / 10;
const top = (rank: number, n: number) => Math.max(1, Math.round((rank / n) * 100));

/** 값이 같으면 같은 순위 */
function priced(target: RealAptComplex, group: RealAptComplex[]): GroupPrice {
  const sales = group.reduce((s, a) => s + a.tradeCount, 0), avg = group.reduce((s, a) => s + a.avgPrice * a.tradeCount, 0) / sales;
  return { rank: 1 + group.filter((a) => a.avgPrice > target.avgPrice).length, n: group.length, avg: one(avg), diffPct: pct(target.avgPrice, avg) };
}

export function analyzeComplexBenchmark(target: RealAptComplex, all: RealAptComplex[], marks: Benchmarks | null, analysis: NearbyAnalysis | null, through?: string): ComplexBenchmark {
  const blocked = cohortBlock(target, through);
  const checkpoints: ComplexCheckpoint[] = [];
  const out: ComplexBenchmark = { blocked, cohort: 0, region: no(blocked ?? ''), dong: no(blocked ?? ''), trades: no(blocked ?? ''), jeonse: no(blocked ?? ''), peers: no(blocked ?? ''), checkpoints };

  const group = blocked ? [] : cohort(target, all), n = group.length;
  // 목록에 없는 단지에 순위를 지어 주지 않는다
  if (!blocked && !group.some((a) => a.id === target.id)) out.region = out.dong = out.trades = out.jeonse = out.peers = no('비교 목록에서 이 단지를 찾지 못함');
  else if (!blocked) {
    out.cohort = n;
    const enough = group.filter((a) => a.avgPrice > 0 && a.tradeCount >= MIN_SALES), same = enough.filter((a) => a.dong === target.dong);
    const few = `매매가 ${target.tradeCount}건뿐이라 평균을 견주지 않음 (${MIN_SALES}건부터)`;
    if (!enough.some((a) => a.id === target.id)) out.region = out.dong = no(few);
    else {
      const g = priced(target, enough);
      out.region = g.n > 1 ? { ok: true, value: { ...g, topPct: top(g.rank, g.n) } } : no('견줄 단지 없음');
      const prices = same.map((a) => a.avgPrice), min = Math.min(...prices), max = Math.max(...prices);
      out.dong = same.length > 1
        ? { ok: true, value: { ...priced(target, same), min: one(min), max: one(max), positionPct: max > min ? Math.max(3, Math.min(97, Math.round(((target.avgPrice - min) / (max - min)) * 100))) : null } }
        : no(`${target.dong}에 견줄 단지 없음`);
    }

    const rank = 1 + group.filter((a) => a.tradeCount > target.tradeCount).length, share = top(rank, n);
    const tier = share <= 8 ? 'top' : share <= 25 ? 'high' : share >= 70 ? 'low' : 'mid';
    out.trades = n > 1 ? { ok: true, value: { rank, n, topPct: share, tier, label: { top: '매우 많음', high: '많음', mid: '보통', low: '적음' }[tier] } } : no('견줄 단지 없음');

    const markOf = (a: RealAptComplex) => marks?.regions[a.region]?.[a.dong]?.[a.name];
    const mine = markOf(target), span = '최근 12개월';
    if (!marks) out.jeonse = out.peers = no('면적별 거래 자료를 받지 못함');
    else {
      const j = mine?.[1];
      if (j) {
        const [area, sales, rents, price, deposit] = j, rate = one((deposit / price) * 100);
        // 가격이 안 떨어진다는 뜻으로 읽힐 말은 쓰지 않는다
        out.jeonse = { ok: true, value: { area, sales, rents, price, deposit, rate, gap: Math.round((price - deposit) * 100) / 100, band: rate >= 78 ? '78% 이상 · 보증금 주의' : rate >= 62 ? '62~78%' : rate >= 48 ? '48~62%' : '48% 미만' } };
      } else out.jeonse = no(`${span}에 면적이 똑같은 매매·전세가 ${marks.min}건씩 없음`);

      const main = mine?.[0][0];
      if (!main) out.peers = no(`${span}에 한 면적의 매매가 ${marks.min}건 이상 없음`);
      else {
        const [area, sales, price] = main, rows: (PeerRow & { score: number })[] = [];
        for (const a of group) {
          if (a.id === target.id) continue;
          const near = markOf(a)?.[0].filter((x) => Math.abs(x[0] - area) <= AREA_GAP).sort((x, y) => Math.abs(x[0] - area) - Math.abs(y[0] - area) || y[1] - x[1])[0];
          if (!near) continue;
          const years = a.buildYear > 1950 && target.buildYear > 1950 ? Math.abs(a.buildYear - target.buildYear) / 30 : 0.35;
          rows.push({ apt: a, area: near[0], sales: near[1], price: near[2], diffPct: pct(near[2], price), score: Math.abs(near[2] / price - 1) * 1.45 + years * 0.4 + (a.dong === target.dong ? 0 : 0.48) });
        }
        rows.sort((a, b) => a.score - b.score || a.apt.name.localeCompare(b.apt.name, 'ko'));
        out.peers = rows.length ? { ok: true, value: { area, sales, price, rows: rows.slice(0, 5).map(({ score, ...r }) => r) } } : no(`같은 기간에 전용 ${area}㎡와 ${AREA_GAP}㎡ 안으로 비슷한 면적을 ${marks.min}건 이상 판 단지가 없음`);
      }
    }

    if (out.trades.ok && tier === 'low') checkpoints.push({ kind: 'warn', label: `거래 적음 (${target.tradeCount}건)` });
    if (out.dong.ok && out.dong.value.diffPct >= 18) checkpoints.push({ kind: 'pro', label: `${target.dong} 비교 단지 평균보다 +${out.dong.value.diffPct.toFixed(1)}% (모든 면적)` });
    else if (out.dong.ok && out.dong.value.diffPct <= -12) checkpoints.push({ kind: 'warn', label: `${target.dong} 비교 단지 평균보다 ${out.dong.value.diffPct.toFixed(1)}% · 연식·면적·입지 차이 확인 필요` });
    if (out.jeonse.ok && out.jeonse.value.rate >= 78) checkpoints.push({ kind: 'warn', label: `전세가율 ${out.jeonse.value.rate.toFixed(1)}% · 보증금 반환 위험 주의` });
  }

  // 아래는 다른 단지와 견주지 않는 사실이라 비교 집단과 상관없다. 여러 단지가 섞인 줄은 건축년도도 하나가 아니다.
  const age = target.buildYear > 1950 && !target.mixedCount ? 2026 - target.buildYear : null;
  if (age !== null && age <= 8) checkpoints.push({ kind: 'pro', label: `신축·준신축 (${target.buildYear}년, ${age}년차)` });
  else if (age !== null && age >= 30) checkpoints.push({ kind: 'warn', label: `준공 ${age}년차 (${target.buildYear}년) · 수리비와 재건축 여부 확인 필요` });
  if (analysis?.hasElementary300m) checkpoints.push({ kind: 'pro', label: '초품아 (초등학교 직선 약 300m 안)' });
  if (analysis?.stations.length && analysis.stations[0].distanceM <= 450) checkpoints.push({ kind: 'pro', label: `역세권 (${analysis.stations[0].name} 직선 ${analysis.stations[0].distanceM}m)` });
  else if (analysis && analysis.stations.length === 0) checkpoints.push({ kind: 'warn', label: '직선 1.2km 안에 지하철역 없음 (자차·버스 의존)' });
  out.checkpoints = checkpoints.slice(0, 5);
  return out;
}
