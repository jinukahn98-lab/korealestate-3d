import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AddressBook } from '../../src/addressBook';
import { loadApts } from '../../src/data';
import { DistrictIndex } from '../../src/districts';
import { CONTRACT, type AreaRow, type ComplexRecord, type Gap, type Query, type Verdict } from '../../src/engine/contract';
import { byMean, compare as compareRaw, parseScaled, runQuery as runRaw } from '../../src/engine/engine';
import { toRecord } from '../../src/engine/fromApp';
import { EDITION, SOURCE, SOURCES, sourceOf } from '../../src/engine/sources';
import { meanEok } from '../../src/jeonse';
import type { OfficialBook } from '../../src/officialFacts';
import type { Benchmarks, RealAptComplex } from '../../src/types';

const row = (area100: number, n: number, sumMan: number, rents = 0, rentSum = 0): AreaRow => ({ area100, sale: { enough: true, n, sumMan }, rent: rents >= 3 ? { enough: true, n: rents, sumMan: rentSum } : { enough: false, n: rents } });
const W = EDITION.window, OFF = { sourceId: SOURCE.official, asof: EDITION.officialAsof };
const runQuery = (records: readonly ComplexRecord[], query: unknown) => runRaw({ contract: CONTRACT, op: 'query', records, query }), compare = (records: readonly ComplexRecord[], area100: number) => compareRaw({ contract: CONTRACT, op: 'compare', records, area100 });
const num14 = (id: string) => [...id].map((c) => c.charCodeAt(0)).join('').padStart(14, '1').slice(0, 14);
const rec = (id: string, rows: AreaRow[], over: Partial<ComplexRecord> = {}): ComplexRecord => ({
  key: `구|동|${id}`, name: id, region: '구', dong: '동', identity: { state: 'exact', id: num14(id), officialName: id, ...OFF },
  deals: { state: 'known', rows, window: W, minSample: 3, saleSourceId: SOURCE.sale, rentSourceId: SOURCE.rent, asof: EDITION.dealsAsof },
  households: { state: 'known', value: 500, ...OFF }, approved: { state: 'known', value: '1999-12-31', ...OFF }, ...over,
});
const gap = (state: Gap['state'], code: Gap['code']): Gap => ({ state, code, why: code });
const good = (r: ReturnType<typeof runRaw>) => { if (!r.ok) throw new Error(JSON.stringify(r.errors.slice(0, 3))); return r; };
const judge = (c: ComplexRecord, q: Query): Verdict => good(runQuery([c], q)).verdicts[0];
const meanWithin = (sum: number, n: number, r: Query['saleMan']) => judge(rec('M', [row(8499, n, sum)]), { saleMan: r }).verdict === 'match';

describe('같은 거래 줄에서 가격과 면적을 함께', () => {
  const c = rec('A', [row(5999, 4, 400000), row(8499, 4, 800000)]);
  it('작은 면적은 싸고 큰 면적은 비싸면, 큰 면적·낮은 예산은 맞지 않는다', () => {
    const q = (saleMax: number, min: number, max: number) => judge(c, { saleMan: { max: saleMax }, area100: { min, max } });
    expect(q(150000, 8400, 8599)).toEqual({ key: '구|동|A', verdict: 'fail', failed: ['deal'] });
    expect(q(150000, 5900, 5999)).toMatchObject({ verdict: 'match', rows: [{ area100: 5999 }] }); expect(q(200000, 5999, 8499)).toMatchObject({ rows: [{ area100: 5999 }, { area100: 8499 }] });
  });
  it('면적 끝은 포함하고 0.01㎡ 만 달라도 다르다', () => { for (const [m, v] of [[8499, 'match'], [8498, 'fail'], [8500, 'fail']] as const) expect(judge(c, { area100: { min: m, max: m } }).verdict).toBe(v); });
});

describe('예산 경계는 반올림하지 않은 합계로', () => {
  it('10.00억으로 보여도 실제가 1만원이라도 넘으면 10억 이하가 아니다', () => {
    for (const [sum, n, le, ge] of [[300000, 3, true, true], [300001, 3, false, true], [299999, 3, true, false]] as const) {
      expect(meanEok(sum, n)).toBe(10); expect([meanWithin(sum, n, { max: 100000 }), meanWithin(sum, n, { min: 100000 })]).toEqual([le, ge]);
    }
  });
  it('큰 합계도 소수로 바꾸지 않고 견준다', () => { const n = 900719925, m = 9999999; expect([meanWithin(n * m, n, { max: m }), meanWithin(n * m + 1, n, { max: m })]).toEqual([true, false]); });
  it('입력은 소수 자리까지 정확히 읽고, 넘치거나 틀리면 거절한다', () => {
    expect(['35', '35.5', '0', ' 1,200 ', '10.0001', '10.10000', ''].map((t) => parseScaled(t, 4))).toEqual([350000, 355000, 0, 12000000, 100001, 101000, undefined]);
    expect(['-1', '1e3', '10.00001', 'abc', '.', '٣'].map((t) => parseScaled(t, 4))).toEqual(Array(6).fill(null)); expect(parseScaled('84.43', 2)).toBe(8443); expect(parseScaled('84.435', 2)).toBeNull();
  });
  it('평균 순서도 정수로', () => expect([row(1, 3, 300001), row(1, 6, 600001), row(1, 3, 300000)].sort((a, b) => byMean(a, b)!).map((r) => r.sale.sumMan)).toEqual([300000, 600001, 300001]));
});

describe('모르는 값은 통과시키지 않고 까닭별로 센다', () => {
  const rows = [row(8499, 3, 300000)], no = (g: Gap) => ({ identity: g, households: g, approved: g, deals: g });
  const list = [rec('ok', rows), rec('small', rows, { households: { state: 'known', value: 1, ...OFF } }), rec('shared', rows, { ...no(gap('unknown', 'shared')) }), rec('old', rows, { deals: gap('stale', 'old-window') }), rec('none', rows, { deals: gap('missing', 'no-sample') }), rec('wait', rows, no(gap('pending', 'loading')))];
  const kinds = (q: Query) => Object.fromEntries(good(runQuery(list, q)).verdicts.map((v) => [v.key.split('|')[2], v.verdict]));
  it('모르는 세대수는 0 이상이라는 조건도 통과하지 못한다', () => {
    expect(kinds({ households: { min: 0 } })).toEqual({ ok: 'match', small: 'match', shared: 'undetermined', old: 'match', none: 'match', wait: 'undetermined' });
    expect(kinds({ households: { max: 1000 }, saleMan: { max: 200000 } })).toEqual({ ok: 'match', small: 'match', shared: 'undetermined', old: 'undetermined', none: 'undetermined', wait: 'undetermined' });
  });
  it('분명히 어긋난 조건이 있으면 다른 값을 몰라도 맞지 않음', () => { expect(kinds({ area100: { max: 100 }, households: { min: 1 } })).toMatchObject({ wait: 'undetermined', small: 'fail', shared: 'undetermined' }); expect(kinds({ area100: { max: 9000 }, households: { min: 9999 } })).toMatchObject({ ok: 'fail', old: 'fail', none: 'fail', wait: 'undetermined' }); });
  it('합은 언제나 전체와 같고 까닭은 따로 센다', () => {
    const r = good(runQuery(list, { saleMan: { max: 200000 }, approvedYear: { min: 1999, max: 1999 } })); expect(r.counts).toEqual({ total: 6, match: 2, fail: 0, undetermined: 4 });
    expect(r.gaps).toEqual([{ on: 'approvedYear', state: 'pending', code: 'loading', n: 1 }, { on: 'approvedYear', state: 'unknown', code: 'shared', n: 1 }, { on: 'deal', state: 'missing', code: 'no-sample', n: 1 }, { on: 'deal', state: 'pending', code: 'loading', n: 1 }, { on: 'deal', state: 'stale', code: 'old-window', n: 1 }, { on: 'deal', state: 'unknown', code: 'shared', n: 1 }]);
  });
  it('뒤집힌 범위는 계산하지 않고 까닭을 준다', () => expect(runQuery(list, { saleMan: { min: 5, max: 4 }, area100: { min: 1.5 } })).toMatchObject({ ok: false, errorCount: 2, errors: [{ code: 'range-order', path: '$.query.saleMan', message: '매매 평균: 최소가 최대보다 큽니다.' }, { code: 'not-integer', path: '$.query.area100.min' }] }));
});

describe('나란히 비교', () => {
  const a = rec('A', [row(8499, 3, 300000, 0)]), b = rec('B', [row(8499, 5, 700000, 4, 200000), row(8497, 9, 900000)]);
  const why = (list: ComplexRecord[], area = 8499) => { const r = compare(list, area); return r.ok ? 'ok' : r.errors.map((x) => `${x.code} ${x.message}`).join('/'); };
  it('번호·면적·기간·출처가 모두 같을 때만 낸다', () => {
    expect(compare([a, b], 8499)).toMatchObject({ ok: true, area100: 8499, window: W, asof: '2026-12-24', columns: [{ id: num14('A'), row: { rent: { enough: false, n: 0 } } }, { id: num14('B'), row: { sale: { n: 5, sumMan: 700000 } } }] });
    expect(why([a, b], 8497)).toMatch(/84\.97㎡의 매매가 3건 이상이 아닙니다/); expect(why([a])).toMatch(/^size/); expect(why([a, a])).toMatch(/duplicate-key.*duplicate-id/); expect(why([a, b, rec('C', a.deals.state === 'known' ? [...a.deals.rows] : []), rec('D', [])])).toMatch(/^size/);
    for (const over of [{ window: { ...W, to: '2026-09-30' } }, { asof: '2026-12-23' }, { saleSourceId: 'z' }, { minSample: 4 }, { minSample: 1 }]) expect(why([a, { ...b, deals: { ...b.deals, ...over } as ComplexRecord['deals'] }])).toMatch(/^(edition-mismatch|unregistered-source|provenance-mismatch|out-of-range)/);
    const g = gap('unknown', 'shared'); expect(why([a, { ...b, identity: g }])).toMatch(/^identity-required/); expect(why([a, { ...b, identity: g, deals: g, households: g, approved: g }])).toBe('identity-not-verified shared'); expect(why([a, { ...b, deals: gap('stale', 'old-window') }])).toBe('deals-not-known old-window');
  });
});

describe('실제 자료', () => {
  const text = (n: string) => readFileSync(new URL(`../../public/data/${n}`, import.meta.url), 'utf8'), read = (n: string) => JSON.parse(text(n));
  const marks: Benchmarks = read('benchmarks.json'), official: OfficialBook = { book: new AddressBook(read('apt-addresses.json')), data: read('apt-facts.json') };
  let apts: RealAptComplex[] = [], all: ComplexRecord[] = [];
  beforeAll(async () => {
    const raw = text('sudogwon-apts.json'), geo = read('korea-sigungu.geojson'); vi.stubGlobal('fetch', async () => new Response(raw));
    apts = (await loadApts(geo, new DistrictIndex(geo))).apts; all = apts.map((a) => toRecord(a, marks, official));
  }, 30_000);
  afterAll(() => vi.unstubAllGlobals());
  const at = (k: string) => all.find((r) => r.key === k)!, EUNMA = '서울특별시 강남구|대치동|은마';

  it('은마: 84.43㎡ 는 35억 이하가 아니고 76.79㎡ 는 맞다', () => {
    const q = (m: number) => judge(at(EUNMA), { saleMan: { max: 350000 }, area100: { min: m, max: m } }).verdict; expect([q(8443), q(7679)]).toEqual(['fail', 'match']);
    expect(judge(at(EUNMA), { saleMan: { max: 350000 } })).toMatchObject({ rows: [{ area100: 7679 }] });
  });
  it('화면에 10.00억·15.00억으로 보이는 실제 경계', () => {
    const q = (k: string, m: number, r: Query['saleMan']) => judge(at(k), { saleMan: r, area100: { min: m, max: m } }).verdict;
    expect(q('서울특별시 성북구|장위동|꿈의숲코오롱하늘채', 5992, { max: 100000 })).toBe('fail'); expect(q('서울특별시 영등포구|영등포동|영등포푸르지오', 7313, { max: 150000 })).toBe('match'); expect(q('서울특별시 영등포구|영등포동|영등포푸르지오', 7313, { min: 150000 })).toBe('fail');
  });
  it('13,474줄·5,587면적·13,008곳을 그대로 옮기고, 원본 합계로 따로 센 답과 같다', () => {
    expect(all.length).toBe(13474); expect(all.reduce((s, r) => s + (r.deals.state === 'known' ? r.deals.rows.length : 0), 0)).toBe(5587); expect(all.filter((r) => r.identity.state === 'exact').length).toBe(13008);
    const ids = all.flatMap((r) => (r.identity.state === 'exact' ? [r.identity.id] : [])); expect(new Set(ids).size).toBe(ids.length);
    let n = 0; for (const ds of Object.values(marks.regions)) for (const ns of Object.values(ds)) for (const m of Object.values(ns)) if (m[2]?.some(([area, s, , sum]) => area >= 84 && area <= 84.99 && sum <= 150000 * s)) n++;
    const r = good(runQuery(all, { saleMan: { max: 150000 }, area100: { min: 8400, max: 8499 } })); expect(r.counts.match).toBe(n); expect(r.counts.match + r.counts.fail + r.counts.undetermined).toBe(13474);
    expect(r.counts).toEqual({ total: 13474, match: 1115, fail: 1534, undetermined: 10825 });
    // 줄마다의 답(단지 이름, 답, 맞은 면적)이 1.0.0 판과 똑같다
    expect(createHash('sha256').update(JSON.stringify(r.verdicts.map((v) => [v.key, v.verdict, v.verdict === 'match' ? v.rows.map((x) => x.area100) : null]))).digest('hex')).toBe('995f84bea75ef50757aeda5623cf019027e2a8fae582af18c2c8703d09b891c1');
  });
  it('공식 기록이 하나로 정해지지 않은 단지는 세대수 조건을 통과하지 못한다', () => {
    const r = good(runQuery(all, { households: { min: 0 } })); expect(r.counts).toEqual({ total: 13474, match: 13008, fail: 0, undetermined: 466 });
    expect(Object.fromEntries(r.gaps.map((g) => [g.code, g.n]))).toMatchObject({ shared: 293 }); expect(r.gaps.reduce((s, g) => s + g.n, 0)).toBe(466);
  });
  it('공식 번호를 받기 전에는 거래 값도 내지 않고, 등록되지 않은 판의 거래 자료는 쓰지 않는다', () => {
    const a = apts.find((x) => x.name === '은마' && x.dong === '대치동')!; expect(toRecord(a, marks, undefined).deals).toMatchObject({ state: 'pending', code: 'loading' }); expect(toRecord(a, marks, null).deals).toMatchObject({ state: 'unknown', code: 'load-failed' });
    for (const m of [{ ...marks, asof: '2027-01-24' }, { ...marks, period: { ...marks.period, to: '2026-11-30' } }]) expect(toRecord(a, m, official).deals).toMatchObject({ state: 'unknown', code: 'invalid' });
  });
  it('자료를 받기 전과 못 받은 뒤를 나눈다', () => {
    const a = apts.find((x) => x.name === '은마' && x.dong === '대치동')!; expect([toRecord(a, undefined, undefined), toRecord(a, null, null)].map((r) => [r.deals.state, r.identity.state])).toEqual([['pending', 'pending'], ['unknown', 'unknown']]);
  });
  it('쓰인 출처는 모두 목록에 있고, 목록의 기준일이 자료와 같다', () => {
    for (const id of Object.values(SOURCE)) expect(sourceOf(id)?.use).toBe('engine'); expect([marks.period, marks.min]).toEqual([{ ...EDITION.window }, 3]); expect([sourceOf(SOURCE.sale)!.asof, sourceOf(SOURCE.rent)!.asof, sourceOf(SOURCE.official)!.asof]).toEqual([marks.asof, marks.asof, official.data.source.date]);
    expect(new Set(SOURCES.map((s) => s.id)).size).toBe(SOURCES.length); expect(SOURCES.every((s) => s.url.startsWith('https://') && s.listed && s.scope)).toBe(true); expect(sourceOf('osm')).toMatchObject({ rights: 'conditional', use: 'app' });
  });
});

it('검사와 계산은 묶음 도구나 화면 없이 Node 만으로 돌아간다', () => {
  expect(execFileSync(process.execPath, ['--test', '--test-reporter=tap', new URL('../portable/engine.mjs', import.meta.url).pathname], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })).toMatch(/# fail 0/);
}, 60_000);
