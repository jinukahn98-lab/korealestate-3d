import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { analyzeComplexBenchmark } from '../../src/complexAnalytics';
import { currentJeonse, orderByJeonse } from '../../src/currentJeonse';
import { loadApts } from '../../src/data';
import { DistrictIndex } from '../../src/districts';
import type { Benchmarks, DistrictReport, RealAptComplex } from '../../src/types';

const read = (n: string) => JSON.parse(readFileSync(new URL(`../../public/data/${n}`, import.meta.url), 'utf8'));
const marks: Benchmarks = read('benchmarks.json'), raw = read('sudogwon-apts.json'), reports: Record<string, DistrictReport> = read('district-reports.json');
let apts: RealAptComplex[] = [];
beforeAll(async () => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(raw)));
  const geo = read('korea-sigungu.geojson'); apts = (await loadApts(geo, new DistrictIndex(geo))).apts;
}, 30_000);
afterAll(() => vi.unstubAllGlobals());
const of = (a: RealAptComplex) => currentJeonse(a, marks);
const find = (name: string, dong: string, region = '서울') => apts.find((a) => a.name === name && a.dong === dong && a.region.startsWith(region))!;

describe('지금의 전세가율', () => {
  it('올림픽카운티 90.1%, 은마 20.4%: 원자료의 모든 면적 비율(56.4·22.2)이 아니라 같은 면적', () => {
    expect(of(find('올림픽카운티', '방이동'))).toMatchObject({ ok: true, view: { rate: 90.1, area: 38.22, sales: 3, rents: 6 } });
    expect(of(find('은마', '대치동'))).toMatchObject({ ok: true, view: { rate: 20.4, area: 76.79, sales: 43, rents: 225 } });
    const old = (n: string) => raw.rows.find((r: unknown[]) => r[0] === n && String(r[1]).startsWith('서울'))[12]; expect([old('올림픽카운티'), old('은마')]).toEqual([56.4, 22.2]);
  });

  it('13,474줄 중 2,074곳만 값이 있고, 옛 집계·공유·미확정·합산에는 하나도 없다', () => {
    const why: Record<string, number> = {}; let ok = 0;
    for (const a of apts) { const j = of(a); if (j.ok) { ok++; if (!a.fresh || a.standing !== 'individual' || a.mixedCount || !a.region.startsWith('서울')) throw new Error(a.id); } else why[j.short] = (why[j.short] ?? 0) + 1; }
    console.info(JSON.stringify(why)); expect([apts.length, ok, Object.values(why).reduce((s, n) => s + n, 0)]).toEqual([13474, 2074, 11400]);
  });

  it('값이 없는 까닭을 가려 적고, 자료를 받기 전과 못 받은 때에는 비율이 없다', () => {
    const short = (a: RealAptComplex, m: Benchmarks | null | undefined = marks) => { const j = currentJeonse(a, m); return j.ok ? j.view.rate : j.short; };
    expect(short(find('성원대치2단지아파트', '개포동'))).toBe('과거 집계'); expect(short(find('공덕SK리더스뷰', '공덕동'))).toBe('단지 미확정'); expect(short(find('다성이즈빌', '길동'))).toBe('여러 단지를 합친 값');
    expect(short(find('강산마을코오롱대성107동', '와부읍덕소리', '경기'))).toBe('주소를 함께 씀'); expect(short(find('광교중흥에스클래스', '원천동', '경기'))).toBe('과거 집계');
    const eunma = find('은마', '대치동'); expect(currentJeonse(eunma, undefined)).toMatchObject({ ok: false, short: '자료를 받는 중' }); expect(currentJeonse(eunma, null)).toMatchObject({ ok: false, short: '자료를 받지 못함' });
    expect(short(eunma, { ...marks, regions: {} })).toBe('같은 면적 매매·전세 3건 미만');
    // 비교 자료에 값이 있어도 옛 집계나 미확정이면 쓰지 않는다
    for (const over of [{ fresh: false }, { standing: 'shared' as const }, { standing: 'unresolved' as const }, { mixedCount: 2 }]) expect(currentJeonse({ ...eunma, ...over }, marks).ok).toBe(false);
  });

  it('정렬: 받은 차례와 상관없이 같고, 값 없는 단지는 0%가 아니라 순위 밖이다', () => {
    const a = orderByJeonse(apts, of), b = orderByJeonse([...apts].reverse(), of); expect(b.rated.map((x) => x.id)).toEqual(a.rated.map((x) => x.id)); expect(b.unrated.map((x) => x.id)).toEqual(a.unrated.map((x) => x.id));
    expect([a.rated.length, a.unrated.length]).toEqual([2074, 11400]); expect(a.unrated.some((x) => of(x).ok)).toBe(false);
    const exact = a.rated.map((x) => { const j = of(x); if (!j.ok) throw new Error(); return [BigInt(j.pair[4]) * BigInt(j.pair[1]), BigInt(j.pair[3]) * BigInt(j.pair[2])]; });
    for (let i = 1; i < exact.length; i++) if (exact[i - 1][0] * exact[i][1] < exact[i][0] * exact[i - 1][1]) throw new Error(a.rated[i].name);
    const base = find('은마', '대치동'), t = ['다', '가', '나'].map((name) => ({ ...base, id: name, name })), same = marks.regions[base.region][base.dong]['은마'], tie = { ...marks, regions: { [base.region]: { [base.dong]: { 가: same, 나: [same[0], [76.79, 86, 225, same[1]![3] * 2, same[1]![4]]], 다: same } } } } as Benchmarks;
    expect(orderByJeonse(t, (x) => currentJeonse(x, tie)).rated.map((x) => x.name)).toEqual(['가', '나', '다']);
    const empty = orderByJeonse(t, (x) => currentJeonse(x, undefined)); expect([empty.rated.length, empty.unrated.map((x) => x.name)]).toEqual([0, ['가', '나', '다']]);
  });

  it('서울 25개 구: 지역 상세 정렬의 앞 5곳이 순위표 5줄과 같고, 상세의 값도 같다', () => {
    let n = 0;
    for (const [region, r] of Object.entries(reports)) {
      const list = apts.filter((a) => a.region === region), { rated } = orderByJeonse(list, of);
      if (!r.period) { expect(rated.length).toBe(0); continue; }
      expect(rated.slice(0, 5).map((a) => [a.dong, a.name])).toEqual(r.topJeonseApts.map((t) => [t.dong, t.apt])); expect(rated.length).toBe(r.compared); n++;
      for (const a of rated.slice(0, 5)) { const j = of(a), d = analyzeComplexBenchmark(a, list, marks).jeonse; expect(j.ok && d.ok && d.value).toEqual(j.ok && j.view); }
    }
    expect(n).toBe(25);
  });

  it('앱 코드는 단지 원자료의 모든 면적 비율을 읽지 않는다', () => {
    expect(apts.some((a) => 'jeonseRate' in a)).toBe(false);
    const dir = new URL('../../src/', import.meta.url), src = readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n'); expect(src).not.toMatch(/(apt|realApt|\ba|\bb)\.jeonseRate|row\[12\]|매매 평균 대비/);
  });
});
