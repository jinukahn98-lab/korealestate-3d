import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { areaDeals as build } from '../../scripts/report-rules.mjs';
import { areaDeals } from '../../src/areaDeals';
import { currentJeonse } from '../../src/currentJeonse';
import { loadApts } from '../../src/data';
import { DistrictIndex } from '../../src/districts';
import { meanEok } from '../../src/jeonse';
import type { Benchmarks, RealAptComplex } from '../../src/types';

const read = (n: string) => JSON.parse(readFileSync(new URL(`../../public/data/${n}`, import.meta.url), 'utf8'));
const marks: Benchmarks = read('benchmarks.json'), raw = read('sudogwon-apts.json');
let apts: RealAptComplex[] = [];
beforeAll(async () => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(raw)));
  const geo = read('korea-sigungu.geojson'); apts = (await loadApts(geo, new DistrictIndex(geo))).apts;
}, 30_000);
afterAll(() => vi.unstubAllGlobals());
const find = (name: string, dong: string) => apts.find((a) => a.name === name && a.dong === dong)!;

describe('전용면적이 똑같은 거래의 12개월 평균', () => {
  it('은마: 두 면적을 따로 내고 전세가율에 쓰는 면적을 먼저 고른다', () => {
    const r = areaDeals(find('은마', '대치동'), marks);
    expect(r).toMatchObject({ ok: true, main: 76.79, period: { from: '2025-11-01', to: '2026-10-31' }, rows: [{ area: 76.79, sales: 43, price: 32.84, rents: 225, deposit: 6.71, gap: 26.12, rate: 20.4 }, { area: 84.43, sales: 23, price: 37, rents: 164 }] });
  });

  it('모든 단지: 전세가율과 같은 값이고, 막힌 단지에는 값이 없다', () => {
    let shown = 0, rated = 0;
    for (const a of apts) {
      const r = areaDeals(a, marks), j = currentJeonse(a, marks);
      if (!r.ok) { if (j.ok) throw new Error(a.id); continue; }
      shown++; if (!a.fresh || a.standing !== 'individual' || a.mixedCount) throw new Error(a.id);
      for (const x of r.rows) if (x.sales < marks.min || (x.deposit === null) !== (x.rents < marks.min) || (x.deposit === null) !== (x.rate === null)) throw new Error(a.id);
      if (j.ok) { rated++; const m = r.rows.find((x) => x.area === r.main)!; expect([m.area, m.sales, m.rents, m.price, m.deposit, m.gap, m.rate]).toEqual([j.view.area, j.view.sales, j.view.rents, j.view.price, j.view.deposit, j.view.gap, j.view.rate]); }
    }
    console.info(`면적별 값 ${shown}곳`); expect(rated).toBe(2074); expect(shown).toBeGreaterThan(rated);
  });

  it('없으면 이유만 돌려주고, 전세가 모자라면 매매만 보인다', () => {
    const e = find('은마', '대치동'), kind = (...a: Parameters<typeof areaDeals>) => { const r = areaDeals(...a); return r.ok ? 'ok' : r.kind; };
    expect([kind(null, marks), kind(e, undefined), kind(e, null), kind({ ...e, fresh: false }, marks), kind({ ...e, mixedCount: 2 }, marks), kind({ ...e, standing: 'shared' }, marks), kind(e, { ...marks, regions: {} })]).toEqual(['blocked', 'waiting', 'failed', 'blocked', 'blocked', 'blocked', 'none']);
    const one = (d: number[]) => areaDeals(e, { ...marks, regions: { [e.region]: { [e.dong]: { [e.name]: [[], null, [d]] } } } } as unknown as Benchmarks);
    expect(one([59.99, 3, 2, 300000, 0])).toMatchObject({ ok: true, main: 59.99, rows: [{ price: 10, rents: 2, deposit: null, gap: null, rate: null }] });
    expect(one([59.99, 2, 9, 200000, 90000]).ok).toBe(false);
  });

  it('자료 만들기: 0.01㎡ 만 달라도 합치지 않고, 전세가 모자라면 합계를 비운다', () => {
    const p = { from: '2025-11-01', to: '2026-10-31' }, s = (area: number, price: number, floor: number) => ({ area, price, floor, day: '2026-01-05' }), r = (area: number, deposit: number, floor: number) => ({ area, deposit, floor, day: '2026-01-05' });
    expect(build({ sales: [s(59.99, 100, 1), s(59.99, 200, 2), s(59.99, 300, 3), s(59.98, 900, 4), s(59.98, 900, 5)], rents: [r(59.99, 50, 1), r(59.99, 60, 2), r(59.98, 70, 3)] }, p)).toEqual([[59.99, 3, 2, 6000000, 0]]);
  });

  it('평균은 정수 합계에서 반을 올려 0.01억으로', () => { expect(meanEok(100500, 1)).toBe(10.05); expect(meanEok(300150, 3)).toBe(10.01); expect(() => meanEok(0, 3)).toThrow(); });
});
