import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { areaSales } from '../../scripts/report-rules.mjs';
import { analyzeComplexBenchmark, applyAverages, cohort, cohortBlock } from '../../src/complexAnalytics';
import { loadApts } from '../../src/data';
import { DistrictIndex } from '../../src/districts';
import { reportTarget } from '../../src/districtReport';
import { jeonseView } from '../../src/jeonse';
import type { Benchmarks, DistrictReport, RealAptComplex } from '../../src/types';

const read = (n: string) => JSON.parse(readFileSync(new URL(`../../public/data/${n}`, import.meta.url), 'utf8'));
const marks: Benchmarks = read('benchmarks.json');
const apt = (id: string, over: Partial<RealAptComplex> = {}) => ({ id, name: id, region: '서울특별시 강남구', dong: '대치동', buildYear: 2000, avgPrice: 10, tradeCount: 10, fresh: true, latestMoved: false, keptWhy: '', mixedCount: 0, standing: 'individual', sameName: 0, ...over }) as RealAptComplex;
const mark = (rows: Record<string, Benchmarks['regions'][string][string][string]>): Benchmarks => ({ asof: '2026-12-24', period: marks.period, min: 3, regions: { '서울특별시 강남구': { 대치동: rows } } });
const value = <T,>(r: { ok: true; value: T } | { ok: false; why: string }): T => { if (!r.ok) throw new Error(r.why); return r.value; };

describe('비교 집단', () => {
  const bad = [
    apt('옛', { fresh: false, keptWhy: '건축년도가 다름', avgPrice: 99, tradeCount: 99 }), apt('최근만', { fresh: false, latestMoved: true, keptWhy: '덜 들어 있음', avgPrice: 99, tradeCount: 99 }),
    apt('섞임', { mixedCount: 2, standing: 'unresolved', avgPrice: 99, tradeCount: 99 }), apt('동명', { standing: 'unresolved', sameName: 2, avgPrice: 99, tradeCount: 99 }),
    apt('없음', { standing: 'unresolved', avgPrice: 99, tradeCount: 99 }), apt('공유', { standing: 'shared', avgPrice: 99, tradeCount: 99 }),
  ];
  const good = [apt('a'), apt('b', { avgPrice: 20, tradeCount: 30 }), apt('c', { avgPrice: 5, tradeCount: 3 }), apt('적음', { avgPrice: 90, tradeCount: 2 }), apt('다른동', { dong: '개포동', avgPrice: 30, tradeCount: 5 })];
  const all = [...bad, ...good, apt('다른구', { region: '서울특별시 서초구', avgPrice: 99, tradeCount: 99 })];
  const m = mark(Object.fromEntries([...bad, ...good].map((a) => [a.name, [[[84, 5, a.avgPrice]], [84.9, 5, 5, a.avgPrice * 5e4, a.avgPrice * 2.5e4]]])));

  it('옛 집계·섞임·동명·공유는 순위, 평균, 최저·최고, 거래, 유사 단지 어디에도 들지 않는다', () => {
    const b = analyzeComplexBenchmark(good[0], all, m);
    expect(cohort(good[0], all).map((a) => a.id)).toEqual(good.map((a) => a.id));
    expect(b.cohort).toBe(5);
    expect(value(b.region)).toEqual({ rank: 3, n: 4, avg: 18, diffPct: -44.5, topPct: 75 });
    expect(value(b.dong)).toMatchObject({ rank: 2, n: 3, min: 5, max: 20, avg: 16.6 });
    expect(value(b.trades)).toMatchObject({ rank: 2, n: 5 });
    expect(value(b.peers).rows.map((p) => p.apt.id).sort()).toEqual(['b', 'c', '적음'].sort());
    expect(value(b.jeonse)).toMatchObject({ rate: 50, gap: 5, area: 84.9 });
  });

  it('조건에 맞지 않는 단지는 이유만 있고 숫자가 하나도 없다', () => {
    const why = ['집계 기간이 다릅니다', '집계 기간이 다릅니다', '합친 값', '2곳이라', '확인되지 않았습니다', '주소를 함께'];
    bad.forEach((a, i) => { const b = analyzeComplexBenchmark(a, all, m); expect(b.blocked).toContain(why[i]); expect([b.region, b.dong, b.trades, b.jeonse, b.peers].some((r) => r.ok)).toBe(false); expect(b.cohort).toBe(0); expect(b.checkpoints.some((c) => /평균|거래|전세/.test(c.label))).toBe(false); });
    expect(cohortBlock(apt('경기', { region: '경기도 파주시', fresh: false }), '2026-07-23')).toContain('2026-07-23에 멈춘 과거 집계');
  });

  it('거래가 모자라거나 견줄 곳이 없으면 그 항목만 비우고 이유를 적는다', () => {
    const few = analyzeComplexBenchmark(good[3], all, m); expect(few.region).toEqual({ ok: false, why: expect.stringContaining('2건뿐') }); expect(few.dong.ok).toBe(false); expect(value(few.trades).rank).toBe(5);
    const alone = analyzeComplexBenchmark(good[4], all, m); expect(alone.dong).toEqual({ ok: false, why: '개포동에 견줄 단지 없음' }); expect(alone.peers.ok).toBe(false);
    const wide = analyzeComplexBenchmark(good[0], all, mark({ a: [[[84, 5, 10]]], b: [[[59, 9, 8]]], c: [[[88, 9, 8]]] })); expect(wide.peers).toEqual({ ok: false, why: expect.stringContaining('비슷한 면적') }); expect(wide.jeonse.ok).toBe(false);
    const area = analyzeComplexBenchmark(good[0], all, mark({ a: [[[84, 5, 10]]], b: [[[59, 9, 1], [82, 4, 12]]] })); expect(value(area.peers).rows).toMatchObject([{ area: 82, sales: 4, price: 12, diffPct: 20 }]);
    const none = analyzeComplexBenchmark(good[0], all, null); expect(none.peers.ok || none.jeonse.ok).toBe(false); expect(none.region.ok).toBe(true);
  });

  it('목록에 없는 단지에 1위를, 견줄 곳이 없는 동에 가짜 범위를 만들지 않는다', () => {
    const b = analyzeComplexBenchmark(apt('목록밖', { avgPrice: 1 }), good, m);
    expect([b.region, b.dong, b.trades, b.jeonse, b.peers]).toEqual(Array(5).fill({ ok: false, why: '비교 목록에서 이 단지를 찾지 못함' }));
    const alone = analyzeComplexBenchmark(good[4], all, m); expect(JSON.stringify(alone.dong)).not.toMatch(/min|max|rank|\d/);
    expect(analyzeComplexBenchmark(good[0], [good[0]], m)).toMatchObject({ region: { ok: false }, dong: { ok: false }, trades: { ok: false }, peers: { ok: false } });
    expect(value(analyzeComplexBenchmark(good[0], [good[0], apt('같은값')], m).dong)).toMatchObject({ min: 10, max: 10, positionPct: null });
  });

  it('면적별 매매는 1㎡ 단위로 묶고 3건 이상, 기간 안만', () => {
    const s = (day: string, price: number, area: number, floor: string) => ({ day, price, area, floor, cancelled: false });
    expect(areaSales([s('2026-01-01', 10, 84.97, '1'), s('2026-01-02', 11, 84.2, '2'), s('2026-01-03', 12, 84.5, '3'), s('2025-10-31', 99, 84.5, '4'), s('2026-01-03', 5, 59.9, '3')], marks.period)).toEqual([[84, 3, 11]]);
  });
});

describe('배포하는 자료', () => {
  let apts: RealAptComplex[] = [];
  const raw = read('sudogwon-apts.json');
  beforeAll(async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(raw)));
    const geo = read('korea-sigungu.geojson'); apts = (await loadApts(geo, new DistrictIndex(geo))).apts;
  }, 30_000);
  afterAll(() => vi.unstubAllGlobals());
  const find = (name: string, dong: string) => apts.find((a) => a.name === name && a.dong === dong && a.region.startsWith('서울'))!;
  const run = (a: RealAptComplex) => analyzeComplexBenchmark(a, apts, marks);

  it('은마: 506곳이 아니라 확인된 444곳에서, 가격은 3건 이상 297곳에서', () => {
    const a = find('은마', '대치동'), b = run(a), group = cohort(a, apts), old = apts.filter((x) => x.region === a.region && !x.mixedCount);
    expect([old.length, 1 + old.filter((x) => x.avgPrice > a.avgPrice).length, 1 + old.filter((x) => x.tradeCount > a.tradeCount).length]).toEqual([506, 120, 5]);
    expect([b.cohort, 1 + group.filter((x) => x.avgPrice > a.avgPrice).length]).toEqual([444, 98]);
    expect(value(b.trades)).toMatchObject({ rank: 4, n: 444 }); expect(value(b.region)).toMatchObject({ rank: 67, n: 297 });
    expect(value(b.jeonse)).toMatchObject({ area: 76.79, sales: 43, rents: 225 });
  });

  it('순위표 125줄은 모두 단지 상세와 합계·비율·차액·표본·기간이 똑같다', () => {
    const reports: Record<string, DistrictReport> = read('district-reports.json'); let n = 0;
    for (const [region, r] of Object.entries(reports)) {
      if (!r.period) continue;
      const list = apts.filter((a) => a.region === region); expect([r.period, r.reportDate]).toEqual([marks.period, marks.asof]);
      for (const row of r.topJeonseApts) {
        const a = reportTarget(list, region, row)!; expect(row.pair).toEqual(marks.regions[region][row.dong!][row.apt][1]);
        expect([row.apt, value(analyzeComplexBenchmark(a, list, marks).jeonse)]).toEqual([row.apt, jeonseView(row.pair!)]); n++;
      }
    }
    expect(n).toBe(125);
    expect(value(run(find('마일스디오빌', '논현동')).jeonse)).toEqual({ area: 36.29, sales: 9, rents: 5, price: 3.54, deposit: 3.42, gap: 0.13, rate: 96.4 });
    expect(value(run(find('청광플러스원(큐브1차)', '길동')).jeonse)).toEqual({ area: 16.68, sales: 3, rents: 6, price: 0.94, deposit: 1, gap: -0.06, rate: 106 });
  }, 30_000);

  it('바로잡은 평균은 새로 센 67곳에만 0.01억씩 덧씌우고, 줄 자료는 그대로다', () => {
    const mine = structuredClone(apts), at = (list: RealAptComplex[], n: string, d: string) => list.find((a) => a.name === n && a.dong === d)!.avgPrice;
    const before = JSON.stringify(raw.rows); expect(applyAverages(mine, marks)).toBe(67); expect(JSON.stringify(raw.rows)).toBe(before); expect(raw.rows.length).toBe(13474);
    const diff = mine.map((a, i) => Math.round((a.avgPrice - apts[i].avgPrice) * 100)); expect(diff.filter((d) => d !== 0).length).toBe(67); expect(diff.every((d) => d === 0 || d === 1)).toBe(true);
    expect(mine.every((a, i) => a.avgPrice === apts[i].avgPrice || a.fresh)).toBe(true); expect(at(mine, '은마', '대치동')).toBe(at(apts, '은마', '대치동'));
    expect(applyAverages(mine, marks)).toBe(67); expect(mine.map((a, i) => Math.round((a.avgPrice - apts[i].avgPrice) * 100))).toEqual(diff); expect(applyAverages(mine, null)).toBe(0);
  });

  it('비율에 안전·위험 구간이나 경고를 붙이지 않는다', () => {
    const src = ['complexAnalytics.ts', 'ui.ts', 'jeonse.ts'].map((f) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')).join('\n'); expect(src).not.toMatch(/보증금 주의|반환 위험|78%|62~|48~|깡통/);
    const b = run(find('청광플러스원(큐브1차)', '길동')); expect(JSON.stringify(b.checkpoints)).not.toMatch(/전세|보증금/); expect(value(b.jeonse)).not.toHaveProperty('band');
  });

  it('성원대치2단지·공덕SK리더스뷰·비서울은 비교 값이 없다', () => {
    expect(run(find('성원대치2단지아파트', '개포동')).blocked).toContain('집계 기간이 다릅니다');
    expect(run(find('공덕SK리더스뷰', '공덕동')).blocked).toContain('2곳이라');
    expect(apts.filter((a) => !a.region.startsWith('서울')).every((a) => cohortBlock(a) !== null)).toBe(true);
  });

  it('서울의 모든 비교 대상: 유사 단지와 순위에 옛 집계·공유·미정이 하나도 없다', () => {
    const own = new Map(raw.rows.map((r: unknown[]) => [`${r[1]}|${r[2]}|${r[0]}`, r[14]])), shared = new Set(raw.sharedAddress);
    const strict = (a: RealAptComplex) => { const k = `${a.region}|${a.dong}|${a.name}`; return own.get(k) === 1 && !shared.has(k) && raw.identity[k] === undefined; };
    const byGu = new Map<string, RealAptComplex[]>(); for (const a of apts) if (a.region.startsWith('서울')) byGu.set(a.region, [...(byGu.get(a.region) ?? []), a]);
    let targets = 0, peers = 0, withPeers = 0;
    for (const list of byGu.values()) {
      const n = list.filter(strict).length;
      for (const a of list) {
        const b = analyzeComplexBenchmark(a, list, marks);
        if (!strict(a)) { if (b.blocked === null) throw new Error(a.name); continue; }
        targets++; if (b.cohort !== n) throw new Error(`${a.name} ${b.cohort} ${n}`);
        if (b.peers.ok) { withPeers++; for (const p of b.peers.value.rows) { peers++; if (!strict(p.apt) || p.apt.id === a.id || p.sales < 3 || Math.abs(p.area - b.peers.value.area) > 3) throw new Error(`${a.name} → ${p.apt.name}`); } }
      }
    }
    console.info(`비교 대상 ${targets} · 유사 단지 있음 ${withPeers} · 확인한 유사 단지 ${peers}`);
    expect(targets).toBe(apts.filter(strict).length); expect(withPeers).toBeGreaterThan(2000);
  }, 30_000);
});
