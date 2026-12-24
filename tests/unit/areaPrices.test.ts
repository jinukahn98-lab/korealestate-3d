import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { areaPrices, matchFlagship, scenario } from '../../src/areaPrices';
import { FLAGSHIP_COMPLEXES } from '../../src/complexes';
import { loadApts } from '../../src/data';
import { DistrictIndex } from '../../src/districts';
import type { Benchmarks, RealAptComplex } from '../../src/types';

const read = (n: string) => JSON.parse(readFileSync(new URL(`../../public/data/${n}`, import.meta.url), 'utf8'));
const marks: Benchmarks = read('benchmarks.json');
const apt = (over: Partial<RealAptComplex> = {}) => ({ id: 'x', name: 'x', region: '서울특별시 강남구', dong: '대치동', avgPrice: 10, latestPrice: 11, latestArea: 84, tradeCount: 10, fresh: true, latestMoved: false, keptWhy: '', mixedCount: 0, standing: 'individual', sameName: 0, ...over }) as RealAptComplex;
const fixture = (areas: [number, number, number][]): Benchmarks => ({ ...marks, regions: { '서울특별시 강남구': { 대치동: { x: [areas] } } } });

describe('면적별 실거래 평균', () => {
  it('실제로 3건 이상 팔린 면적만 기간·신고일과 함께 돌려준다', () => {
    expect(areaPrices(apt(), fixture([[84, 5, 20.5], [59, 3, 15], [114, 2, 30]]), '2026-12-21')).toEqual({ ok: true, min: 3, asof: '2026-12-24', period: { from: '2025-11-01', to: '2026-10-31' }, rows: [{ area: 59, sales: 3, price: 15 }, { area: 84, sales: 5, price: 20.5 }] });
  });
  it('조건에 맞지 않으면 같은 이름의 면적 자료가 있어도 숫자 없이 이유만 준다', () => {
    const m = fixture([[84, 5, 20.5]]);
    const cases: [RealAptComplex | null, Benchmarks | null | undefined, RegExp][] = [
      [null, m, /이어지지 않았습니다/], [apt({ mixedCount: 2, standing: 'unresolved' }), m, /합친 값/], [apt({ standing: 'unresolved', sameName: 2 }), m, /2곳이라/],
      [apt({ standing: 'shared' }), m, /주소를 함께/], [apt({ fresh: false, keptWhy: '덜 들어 있음' }), m, /덜 들어 있음/], [apt({ fresh: false, latestMoved: true, keptWhy: '덜 들어 있음' }), m, /집계 기간이 다릅니다/],
      [apt({ region: '경기도 파주시', fresh: false }), m, /과거 집계/], [apt(), undefined, /받는 중/], [apt(), null, /받지 못했습니다/],
      [apt(), fixture([]), /3건 이상 팔린 기록이 없습니다/], [apt(), fixture([[84, 2, 20.5]]), /3건 이상/], [apt({ name: 'y' }), m, /3건 이상/],
    ];
    for (const [a, b, why] of cases) { const r = areaPrices(a, b, '2026-07-23'); expect(r).toEqual({ ok: false, why: expect.stringMatching(why) }); }
  });
  it('추정 엔진과 면적 환산이 소스에 남아 있지 않다', () => {
    const dir = new URL('../../src/', import.meta.url);
    const all = readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    expect(all).not.toMatch(/fairValue|areaPriceScale|hedonic|모델 참고 가격/i);
  });
});

describe('가정 계산기', () => {
  it('넣은 숫자만 쓰고 빈칸을 0으로 보지 않는다', () => {
    expect(scenario({ price: null, deposit: null, loan: null, rate: null })).toEqual({ gap: null, own: null, yearInterestMan: null });
    expect(scenario({ price: 20, deposit: 8, loan: null, rate: 4 })).toEqual({ gap: 12, own: null, yearInterestMan: null });
    expect(scenario({ price: 20, deposit: 8, loan: 5, rate: 4 })).toEqual({ gap: 12, own: 7, yearInterestMan: 2000 });
    expect(scenario({ price: 20, deposit: 0, loan: 0, rate: 0 })).toEqual({ gap: 20, own: 20, yearInterestMan: 0 });
  });
});

describe('실제 자료', () => {
  let apts: RealAptComplex[];
  beforeAll(async () => {
    vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(read(String(url).split('/').pop()!.split('?')[0]))));
    const geo = read('korea-sigungu.geojson'); apts = (await loadApts(geo, new DistrictIndex(geo))).apts;
  });
  afterAll(() => vi.unstubAllGlobals());
  const of = (name: string, dong: string) => apts.find((a) => a.name === name && a.dong === dong)!;

  it('은마는 76·84㎡대만 있고 59·93·114㎡는 없다', () => {
    const r = areaPrices(of('은마', '대치동'), marks);
    expect(r.ok && r.rows).toEqual([{ area: 76, sales: 43, price: 32.84 }, { area: 84, sales: 23, price: 37 }]);
  });
  it('13,474곳 가운데 확인된 서울 2,784곳만 값이 있고, 모든 값이 자료에 있는 면적·건수 그대로다', () => {
    expect(apts.length).toBe(13474);
    const shown = apts.filter((a) => {
      const r = areaPrices(a, marks); if (!r.ok) return false;
      const raw = marks.regions[a.region][a.dong][a.name][0];
      expect(r.rows.every((x) => x.sales >= 3 && raw.some((y) => y[0] === x.area && y[1] === x.sales && y[2] === x.price))).toBe(true);
      return true;
    });
    expect(shown.length).toBe(2784);
    expect(shown.every((a) => a.region.startsWith('서울') && a.fresh && a.standing === 'individual' && !a.mixedCount)).toBe(true);
    const outside = apts.filter((a) => !a.region.startsWith('서울')); expect(outside.length).toBe(6391); expect(outside.some((a) => areaPrices(a, marks).ok)).toBe(false);
  });
  it('대표 단지는 같은 동의 똑같은 이름 하나에만 이어진다', () => {
    const got = Object.fromEntries(FLAGSHIP_COMPLEXES.map((c) => { const a = matchFlagship(c, apts); return [c.name, a && `${a.dong} ${a.name}`]; }));
    expect(got).toMatchObject({ 은마아파트: '대치동 은마', '래미안 퍼스티지': '반포동 래미안퍼스티지', '잠실 리센츠': '잠실동 리센츠', '분당 파크뷰': '정자동 파크뷰', 아크로서울포레스트: '성수동1가 아크로서울포레스트', 타워팰리스: null, 롯데월드타워: null });
    expect(matchFlagship({ name: '가', region: '서울특별시 강남구', dong: '대치동' }, [apt({ id: '1', name: '가' }), apt({ id: '2', name: '가아파트' })])).toBeNull();
  });
});
