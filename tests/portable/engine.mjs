/** Node 만으로 도는 시험: node --test tests/portable/engine.mjs  (묶음 도구·화면·통신 없음) */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as engine from '../../src/engine/engine.ts';
import { repeatedKey } from '../../src/engine/json.ts';

const { compare, runQuery, validateRequest, parseScaled, byMean } = engine;
const contract = { name: 'kre.area-deals', version: '2.0.0' }, off = { sourceId: 'data.go.kr:15106861', asof: '2026-08-31' }, gap = (state, code) => ({ state, code, why: '까닭' });
const row = (area100 = 8443, n = 3, sumMan = 300000) => ({ area100, sale: { enough: true, n, sumMan }, rent: { enough: false, n: 0 } });
const rec = (i = 1, rows = [row()]) => ({
  key: `서울|대치동|단지${i}`, region: '서울', dong: '대치동', name: `단지${i}`, identity: { state: 'exact', id: String(11680100000000 + i), officialName: `단지${i}`, ...off },
  deals: { state: 'known', rows, window: { from: '2025-11-01', to: '2026-10-31' }, minSample: 3, saleSourceId: 'seoul:OA-21275', rentSourceId: 'seoul:OA-21276', asof: '2026-12-24' },
  households: { state: 'known', value: 500, ...off }, approved: { state: 'known', value: '1999-12-31', ...off },
});
const unknown = (i, g = gap('unknown', 'shared')) => ({ ...rec(i), identity: g, deals: g, households: g, approved: g });
const Q = (records = [rec()], query = { saleMan: { max: 150000 } }) => ({ contract, op: 'query', records, query }), C = (records = [rec(1), rec(2)], area100 = 8443) => ({ contract, op: 'compare', records, area100 });
const codes = (r) => (r.ok ? 'ok' : r.errors.map((e) => `${e.code} ${e.path}`).join(', '));
/** 한 자리를 바꾼 요청 */
const set = (o, path, v) => { const c = structuredClone(o), ks = path.split('.'), last = ks.pop(); let x = c; for (const k of ks) x = x[k]; if (v === undefined) delete x[last]; else x[last] = v; return c; };
const bad = (name, cases) => test(name, () => { for (const [req, want] of cases) { const f = req?.op === 'compare' ? compare : runQuery; assert.equal(codes(f(req)), want); assert.equal(codes(validateRequest(req)), want); assert.equal(JSON.stringify(f(req)), JSON.stringify(f(req))); } });
const q = (path, v) => set(Q(), path, v), r0 = '$.records[0]';

test('올바른 요청은 그대로 계산한다', () => {
  assert.deepEqual(runQuery(Q()).counts, { total: 1, match: 1, fail: 0, undetermined: 0 }); assert.equal(compare(C()).columns.length, 2);
  assert.equal(runQuery(Q([rec(1, [row(8443, 3, 450001)])])).counts.fail, 1); assert.equal(runQuery(Q([rec(1, [row(5999, 3, 300000), row(8499, 3, 900000)])], { saleMan: { max: 150000 }, area100: { min: 8400 } })).counts.fail, 1);
  assert.deepEqual(runQuery(Q([unknown(1), rec(2)])).counts, { total: 2, match: 1, fail: 0, undetermined: 1 }); assert.deepEqual(runQuery(Q([])).counts, { total: 0, match: 0, fail: 0, undetermined: 0 });
});
test('검사를 건너뛰는 계산 함수를 내보내지 않는다', () => assert.deepEqual(Object.keys(engine).sort(), ['byMean', 'compare', 'parseScaled', 'runQuery', 'validateRequest']));

bad('요청의 겉모양과 판', [
  [q('contract.version', '1.0.0'), 'unsupported-version $.contract.version'], [q('contract.name', 'x'), 'unsupported-contract $.contract.name'], [q('contract', undefined), 'missing-key $.contract'], [q('contract.extra', 1), 'unknown-key $.contract.extra'],
  [q('op', 'delete'), 'unsupported-op $.op'], [q('op', undefined), 'missing-key $.op'], [q('records', undefined), 'missing-key $.records'], [q('records', {}), 'type $.records'], [q('limit', 5), 'unknown-key $.limit'],
]);
bad('조건: 말없이 모두 고르지 않는다', [
  [q('query', {}), 'no-predicate $.query'], [q('query', undefined), 'missing-key $.query'], [q('query', { priceMax: 1 }), 'unknown-key $.query.priceMax'], [q('query.floor', { min: 1 }), 'unknown-key $.query.floor'],
  [q('query', { saleMan: {} }), 'empty-range $.query.saleMan'], [q('query', { saleMan: { lte: 1 } }), 'unknown-key $.query.saleMan.lte, empty-range $.query.saleMan'], [q('query', { matchAll: false }), 'type $.query.matchAll'], [q('query', { matchAll: 1 }), 'type $.query.matchAll'],
  [q('query.matchAll', true), 'incompatible $.query.matchAll'], [q('query.saleMan', { min: 5, max: 4 }), 'range-order $.query.saleMan'], [q('query.saleMan.max', '150000'), 'type $.query.saleMan.max'], [q('query.saleMan.max', null), 'type $.query.saleMan.max'],
  [q('query.saleMan.max', 1.5), 'not-integer $.query.saleMan.max'], [q('query.saleMan.max', NaN), 'not-integer $.query.saleMan.max'], [q('query.saleMan.max', Infinity), 'not-integer $.query.saleMan.max'], [q('query.saleMan.max', 2 ** 53), 'not-integer $.query.saleMan.max'], [q('query.saleMan.max', -1), 'out-of-range $.query.saleMan.max'],
  [q('query', { approvedYear: { min: 20000 } }), 'out-of-range $.query.approvedYear.min'],
]);
test('matchAll 을 적으면 모두 고른다', () => assert.deepEqual(runQuery(Q([rec(1), unknown(2)], { matchAll: true })).counts, { total: 2, match: 2, fail: 0, undetermined: 0 }));

bad('번호가 확인되지 않은 단지에는 값이 붙을 수 없다', [
  [q('records.0.identity', gap('unknown', 'unresolved')), `identity-required ${r0}.deals, identity-required ${r0}.households, identity-required ${r0}.approved`],
  [q('records.0.deals', gap('unknown', 'shared')), `identity-conflict ${r0}.deals.code`], [q('records.0.households', gap('unknown', 'mixed')), `identity-conflict ${r0}.households.code`],
  [q('records.0.identity.id', '1168010000138'), `bad-id ${r0}.identity.id`], [q('records.0.identity.id', 11680100001381), `type ${r0}.identity.id`], [q('records.0.identity.id', '１１６８０１００００１３８１'), `bad-id ${r0}.identity.id`],
  [q('records.0.identity', gap('missing', 'no-sample')), `bad-state ${r0}.identity.state, identity-required ${r0}.deals, identity-required ${r0}.households, identity-required ${r0}.approved`], [q('records.0.deals', gap('stale', 'loading')), `bad-state ${r0}.deals.state`], [q('records.0.deals', { ...gap('stale', 'old-window'), rows: [row()] }), `unknown-key ${r0}.deals.rows`],
]);
bad('건수와 합계', [
  [q('records.0.deals.rows.0.sale.sumMan', 300000.5), `not-integer ${r0}.deals.rows[0].sale.sumMan`], [q('records.0.deals.rows.0.sale.sumMan', 0), `out-of-range ${r0}.deals.rows[0].sale.sumMan`], [q('records.0.deals.rows.0.sale.sumMan', -3), `out-of-range ${r0}.deals.rows[0].sale.sumMan`],
  [q('records.0.deals.rows.0.sale.n', 0), `out-of-range ${r0}.deals.rows[0].sale.n`], [q('records.0.deals.rows.0.sale.n', 2), `out-of-range ${r0}.deals.rows[0].sale.n`], [set(q('records.0.deals.rows.0.sale.n', 0), 'records.0.deals.minSample', 0), `out-of-range ${r0}.deals.minSample, out-of-range ${r0}.deals.rows[0].sale.n`],
  [q('records.0.deals.rows.0.sale.enough', false), `bad-sample ${r0}.deals.rows[0].sale.enough`], [q('records.0.deals.rows.0.rent', { enough: false, n: 3 }), `out-of-range ${r0}.deals.rows[0].rent.n`], [q('records.0.deals.rows.0.rent', { enough: false, n: 0, sumMan: 0 }), `unknown-key ${r0}.deals.rows[0].rent.sumMan`], [q('records.0.deals.rows.0.rent', { enough: true, n: 3 }), `missing-key ${r0}.deals.rows[0].rent.sumMan`], [q('records.0.deals.rows.0.rent', null), `type ${r0}.deals.rows[0].rent`],
  [q('records.0.deals.rows', []), `size ${r0}.deals.rows`], [q('records.0.deals.rows.0.area100', 0), `out-of-range ${r0}.deals.rows[0].area100`], [q('records.0.deals.rows.0.area100', 84.43), `not-integer ${r0}.deals.rows[0].area100`], [Q([rec(1, [row(), row()])]), `duplicate-area ${r0}.deals.rows[1].area100`],
  [q('records.0.households.value', 0), `out-of-range ${r0}.households.value`],
]);
bad('출처와 날짜', [
  [q('records.0.deals.saleSourceId', 'seoul:OA-1'), `unregistered-source ${r0}.deals.saleSourceId`], [q('records.0.deals.saleSourceId', 'data.go.kr:15126469'), `wrong-source ${r0}.deals.saleSourceId`], [q('records.0.deals.rentSourceId', 'seoul:OA-21275'), `wrong-source ${r0}.deals.rentSourceId`], [q('records.0.identity.sourceId', 'osm'), `wrong-source ${r0}.identity.sourceId`],
  [q('records.0.deals.asof', '2026-12-23'), `edition-mismatch ${r0}.deals.asof`], [q('records.0.deals.asof', '2026-02-30'), `bad-date ${r0}.deals.asof`], [q('records.0.deals.window.from', '2016-11-01'), `edition-mismatch ${r0}.deals.window.from`], [q('records.0.deals.window.to', '2026-10'), `bad-date ${r0}.deals.window.to`],
  [q('records.0.households.asof', '2026-07-31'), `edition-mismatch ${r0}.households.asof`], [q('records.0.approved.value', '1979'), `bad-date ${r0}.approved.value`], [q('records.0.approved.value', '2026-09-01'), `bad-date ${r0}.approved.value`],
  [Q([rec(1), set(rec(2), 'deals.minSample', 4), rec(3)].map((x, i) => (i === 1 ? set(set(x, 'deals.rows.0.sale.n', 4), 'deals.rows.0.sale.sumMan', 400000) : x))), 'provenance-mismatch $.records[1].deals.minSample'],
]);
bad('겹친 단지', [
  [Q([rec(1), rec(1)]), 'duplicate-key $.records[1].key, duplicate-id $.records[1].identity.id'], [Q([rec(1), set(rec(2), 'identity.id', rec(1).identity.id)]), 'duplicate-id $.records[1].identity.id'], [Q([unknown(1), unknown(1)]), 'duplicate-key $.records[1].key'],
  [q('records.0.key', '서울|대치동|다른'), `key-mismatch ${r0}.key`], [q('records.0.name', ' '), `bad-text ${r0}.name`], [q('records.0.name', '\ud800'), `bad-text ${r0}.name`],
]);
bad('비교', [
  [C([rec(1)]), 'size $.records'], [C([1, 2, 3, 4].map((i) => rec(i))), 'size $.records'], [C([rec(1), rec(1)]), 'duplicate-key $.records[1].key, duplicate-id $.records[1].identity.id'], [set(C(), 'area100', undefined), 'missing-key $.area100'], [C(undefined, 84.43), 'not-integer $.area100'], [set(C(), 'query', {}), 'unknown-key $.query'], [set(C(), 'records.1.deals.window.to', '2026-09-30'), 'edition-mismatch $.records[1].deals.window.to'],
]);
test('비교: 형식은 맞지만 견줄 수 없는 까닭', () => {
  assert.equal(codes(compare(C([rec(1), unknown(2)]))), 'identity-not-verified $.records[1].identity'); assert.equal(codes(compare(C([rec(1), { ...rec(2), deals: gap('stale', 'old-window') }]))), 'deals-not-known $.records[1].deals'); assert.equal(codes(compare(C([rec(1), rec(2, [row(8444)])]))), 'area-not-common $.records[1].deals.rows');
  assert.equal(codes(compare(Q())), 'unsupported-op $.op'); assert.equal(codes(runQuery(C())), 'unsupported-op $.op');
});

test('이상한 값: 던지지 않고 같은 답을 준다', () => {
  let reads = 0; const cyc = Q(); cyc.query.self = cyc; const sparse = Q(); sparse.records = [, rec()]; const extra = Q(); extra.records.push(rec(2)); extra.records.x = 1; const huge = Q(); huge.records = []; huge.records.length = 4294967295;
  class Fake { constructor() { Object.assign(this, Q()); } }
  const getter = Q(); Object.defineProperty(getter.query, 'saleMan', { enumerable: true, get() { reads++; return { max: 1 }; } });
  for (const [v, want] of [[undefined, 'type $'], [null, 'type $'], [1n, 'type $'], ['{}', 'type $'], [[], 'type $'], [() => 1, 'type $'], [Symbol('x'), 'type $'], [new Date(0), 'not-plain $'], [new Map(), 'not-plain $'], [Object.create(Q()), 'not-plain $'], [new Fake(), 'not-plain $'], [cyc, 'unknown-key $.query.self'], [sparse, 'not-plain $.records'], [extra, 'not-plain $.records'], [huge, 'size $.records'], [getter, 'not-plain $.query.saleMan'],
    [new Proxy({}, { getPrototypeOf() { throw new Error('x'); } }), 'unreadable $'], [new Proxy(Q(), { ownKeys() { throw new Error('x'); } }), 'unreadable $'], [{ ...Q(), [Symbol('s')]: 1 }, 'unknown-key $[symbol]'], [JSON.parse(JSON.stringify(Q()).replace('"saleMan"', '"__proto__"')), 'unknown-key $.query.__proto__'], [{ ...Q(), 'a b\n': 1 }, 'unknown-key $["a b\\n"]']])
    for (const f of [runQuery, compare, validateRequest]) if (f !== compare || !v?.op || want === 'unreadable $') assert.equal(codes(f(v)), want);
  assert.equal(reads, 0); let deep = 1; for (let i = 0; i < 1e5; i++) deep = { deep }; assert.equal(codes(runQuery(q('query', { deep: 1 }))), 'unknown-key $.query.deep'); assert.equal(codes(runQuery({ ...Q(), query: { saleMan: { max: deep } } })), 'type $.query.saleMan.max');
});
test('검사한 뒤 원본이 바뀌어도 답은 사본으로 낸다', () => { let n = 0; const x = new Proxy(Q(), { getOwnPropertyDescriptor(t, k) { const d = Reflect.getOwnPropertyDescriptor(t, k); if (k === 'query' && ++n > 1) d.value = {}; return d; } }); const r = runQuery(x); assert.equal(r.ok ? 'max' in r.query.saleMan : r.errors[0].code, true); const v = validateRequest(Q()), src = Q(), w = validateRequest(src); src.records[0].deals.rows[0].sale.n = 0; assert.deepEqual(JSON.stringify(w), JSON.stringify(v)); });
test('검사를 마친 사본은 얼어 있고, 흉내 낸 것은 다시 검사한다', () => {
  const rows = validateRequest(Q()).request.records, sale = rows[0].deals.rows[0].sale; assert.throws(() => { sale.n = 0; }, TypeError); assert.equal(runQuery(Q(rows)).counts.match, 1); assert.equal(codes(runQuery(Q([...rows, ...rows]))), 'duplicate-key $.records[1].key, duplicate-id $.records[1].identity.id');
  assert.equal(codes(runQuery(Q([Object.freeze({ ...rows[0], identity: gap('unknown', 'shared') })]))).split(',')[0], `identity-required ${r0}.deals`); assert.equal(codes(runQuery(Q([Object.freeze(set(rec(), 'deals.rows.0.sale.n', 0))]))), `out-of-range ${r0}.deals.rows[0].sale.n`);
});
test('오류는 100개까지 적고 전체 수를 준다', () => { const r = runQuery(Q(Array(500).fill(0))); assert.deepEqual([r.errors.length, r.errorCount], [100, 500]); });
test('모든 칸을 이상한 값으로 하나씩 바꿔도 던지지 않고, 통과한 것은 여전히 옳다', () => {
  const paths = []; (function walk(o, p) { for (const k of Object.keys(o)) { paths.push([...p, k].join('.')); if (typeof o[k] === 'object') walk(o[k], [...p, k]); } })(Q([rec(1), rec(2)]), []);
  let n = 0; const odd = [undefined, null, true, false, 0, -0, -1, 2, 3, 1.5, NaN, Infinity, 2 ** 53, '', '0', 'x', [], [[]], {}, { state: 'known' }, { state: 'exact' }, { min: 0 }];
  for (const p of paths) for (const v of odd) for (const f of [runQuery, compare, validateRequest]) {
    const r = f(set(Q([rec(1), rec(2)]), p, v)); n++; assert.equal(typeof r.ok, 'boolean'); if (!r.ok) assert.ok(r.errorCount >= 1 && r.errors.every((e) => e.code && e.path.startsWith('$') && e.message)); else if (r.counts) assert.equal(r.counts.match + r.counts.fail + r.counts.undetermined, r.counts.total);
  }
  assert.ok(n > 3000);
});
test('작은 도구도 던지지 않는다', () => { assert.deepEqual([1, null, {}, '1e3', '-1'].map((v) => parseScaled(v, 2)), Array(5).fill(null)); assert.equal(parseScaled('1', NaN), null); assert.equal(byMean(row(), {}), null); assert.equal(byMean(row(1, 3, 1.5), row()), null); assert.equal(byMean(row(1, 3, 300001), row()), 1); });
test('JSON 에서 두 번 적은 이름을 찾는다', () => { for (const [t, want] of [['{"a":1,"a":2}', 'a'], ['{"a":{"b":1},"c":[{"b":1},{"b":2}]}', null], ['{"a":"a","b":["a","a"]}', null], ['{"\\u0061":1,"a" \n :2}', 'a'], ['{"x":"{\\"a\\":1","a":1}', null], [`{"a":1,"a"${' '.repeat(500)}:2}`, 'a']]) assert.equal(repeatedKey(t), want); });

test('명령: 틀린 입력과 맞는 입력 모두 두 번 돌려 글자까지 같다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kre-')), file = (n, t) => { writeFileSync(join(dir, n), t); return `request=${join(dir, n)}`; }, cli = new URL('../../scripts/analyze.mjs', import.meta.url).pathname;
  const run = (args) => new Promise((done) => execFile(process.execPath, [cli, ...args], { maxBuffer: 1e8 }, (e, out, err) => done({ code: e?.code ?? 0, out, err })));
  try {
    const cases = [[[file('ok.json', JSON.stringify(Q()))], 0, null], [[file('cmp.json', JSON.stringify(C()))], 0, null], [[file('dup.json', JSON.stringify(Q()).replace('"op":"query"', '"op":"query","op":"query"'))], 2, 'duplicate-json-key'], [[file('no.json', '{')], 2, 'bad-json'], [[file('null.json', 'null')], 2, 'type'], [[file('old.json', JSON.stringify(q('contract.version', '1.0.0')))], 2, 'unsupported-version'], [['request=/없음'], 2, 'unreadable-file'],
      [[], 2, 'no-predicate'], [['priceMx=3'], 2, 'unknown-argument'], [['priceMax=3', 'priceMax=4'], 2, 'duplicate-argument'], [['priceMax=1e3'], 2, 'bad-number'], [['priceMin=5', 'priceMax=4'], 2, 'range-order'], [['all=1', 'priceMax=4'], 2, 'incompatible'], [['area=84.43', 'priceMax=4'], 2, 'incompatible'], [['compare=a', 'priceMax=4', 'area=1'], 2, 'incompatible'], [['compare=a'], 2, 'missing-argument']];
    for (let i = 0; i < cases.length; i += 4) await Promise.all(cases.slice(i, i + 4).map(async ([args, code, want]) => { const [a, b] = [await run(args), await run(args)]; assert.deepEqual(a, b); assert.equal(a.err, ''); assert.equal(a.code, code, a.out); const v = JSON.parse(a.out); assert.equal(v.ok, code === 0); if (want) assert.ok(v.errors.some((e) => e.code === want), a.out); }));
  } finally { rmSync(dir, { recursive: true }); }
});
