/**
 * 화면 없이 분석 모듈을 돌린다. 저장소의 자료 파일만 읽고 통신하지 않는다. 같은 자료와 조건이면 언제나 같은 글자가 나온다.
 *   node scripts/analyze.mjs priceMax=35 areaMin=76 areaMax=85 householdsMin=1000 yearMin=1970 region=강남구
 *   node scripts/analyze.mjs all=1 region=강남구
 *   node scripts/analyze.mjs compare="서울특별시 강남구|대치동|은마" compare="..." area=84.43
 *   node scripts/analyze.mjs request=요청.json      형식 kre.area-deals 2.0.0 의 요청 하나. Node 만으로 돈다
 * 틀린 입력이면 계산하지 않고 { ok: false, errors: [{ code, path, message }] } 를 내고 2 로 끝난다.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CONTRACT } from '../src/engine/contract.ts';
import { compare, parseScaled, runQuery } from '../src/engine/engine.ts';
import { repeatedKey } from '../src/engine/json.ts';
import { CHECKED_ON, REGISTRY_VERSION, SOURCES } from '../src/engine/sources.ts';

const NUMS = { priceMin: 4, priceMax: 4, areaMin: 2, areaMax: 2, householdsMin: 0, householdsMax: 0, yearMin: 0, yearMax: 0 }, KEYS = [...Object.keys(NUMS), 'region', 'all', 'compare', 'area', 'request'];
const errors = [], add = (code, path, message) => errors.push({ code, path, message });
const print = (v) => process.stdout.write(`${JSON.stringify(v, null, 1)}\n`), failed = () => { print({ ok: false, contract: CONTRACT, errorCount: errors.length, errors }); process.exitCode = 2; };

const got = new Map();
process.argv.slice(2).forEach((a, i) => {
  const at = a.indexOf('='), k = a.slice(0, at), v = a.slice(at + 1);
  if (at < 1) add('bad-argument', `$args[${i}]`, '이름=값 꼴이 아닙니다.');
  else if (!KEYS.includes(k)) add('unknown-argument', `$args[${i}]`, '없는 조건입니다.');
  else if (!v.trim()) add('bad-argument', `$args.${k}`, '값이 비었습니다.');
  else if (got.has(k) && k !== 'compare') add('duplicate-argument', `$args.${k}`, '같은 조건이 두 번 있습니다.');
  else got.set(k, [...(got.get(k) ?? []), v]);
});
const one = (k) => got.get(k)?.[0], has = (k) => got.has(k), num = (k, d) => {
  if (!has(k)) return undefined;
  const v = parseScaled(one(k), d);
  if (typeof v !== 'number') { add('bad-number', `$args.${k}`, `0 이상의 숫자가 아니거나 소수 ${d}자리를 넘습니다.`); return undefined; }
  return v;
};
const mode = has('request') ? 'request' : has('compare') ? 'compare' : 'query', allowed = { request: ['request'], compare: ['compare', 'area'], query: [...Object.keys(NUMS), 'region', 'all'] }[mode];
for (const k of got.keys()) if (!allowed.includes(k)) add('incompatible', `$args.${k}`, mode === 'query' ? 'compare 와 함께만 쓸 수 있습니다.' : `${mode} 와 함께 쓸 수 없습니다.`);
if (has('all') && one('all') !== '1') add('bad-argument', '$args.all', '1 만 쓸 수 있습니다.');
if (mode === 'compare' && !has('area')) add('missing-argument', '$args.area', '견줄 전용면적이 있어야 합니다.');
const query = {}, area100 = num('area', 2);
for (const [field, name] of [['saleMan', 'price'], ['area100', 'area'], ['households', 'households'], ['approvedYear', 'year']]) {
  const min = num(`${name}Min`, NUMS[`${name}Min`]), max = num(`${name}Max`, NUMS[`${name}Max`]);
  if (min !== undefined || max !== undefined) query[field] = { ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
}
if (has('all')) query.matchAll = true;

if (errors.length) failed();
else if (mode === 'request') {
  let text, value;
  try { text = readFileSync(one('request'), 'utf8'); } catch { add('unreadable-file', '$args.request', '파일을 읽지 못했습니다.'); }
  if (text !== undefined) {
    try { value = JSON.parse(text); } catch { add('bad-json', '$', 'JSON 이 아닙니다.'); }
    // JSON.parse 는 같은 이름이 두 번 나오면 말없이 뒤의 것을 쓴다
    if (!errors.length) { const k = repeatedKey(text); if (k !== null) add('duplicate-json-key', '$', `한 객체에 같은 이름이 두 번 있습니다: ${JSON.stringify(k.slice(0, 40))}`); }
  }
  if (errors.length) failed();
  else { const r = value?.op === 'compare' ? compare(value) : runQuery(value); print(r); if (!r.ok) process.exitCode = 2; }
} else {
  // 조건 자체가 틀렸으면 자료를 읽기 전에 끝낸다
  const early = mode === 'query' ? runQuery({ contract: CONTRACT, op: 'query', records: [], query }) : { ok: true };
  if (!early.ok) { print(early); process.exitCode = 2; } else await fromFiles();
}

async function fromFiles() {
  const root = new URL('../', import.meta.url), FILES = ['sudogwon-apts.json', 'benchmarks.json', 'apt-addresses.json', 'apt-facts.json', 'korea-sigungu.geojson'];
  const raw = Object.fromEntries(FILES.map((f) => [f, readFileSync(new URL(`public/data/${f}`, root))]));
  // 자료 읽기는 앱과 같은 코드를 쓴다. 통신은 파일로 바꾼다.
  globalThis.fetch = async (u) => { const f = FILES.find((n) => String(u).includes(n)); if (!f) throw new Error(`통신하지 않음: ${u}`); return new Response(raw[f]); };
  const { createServer } = await import('vite');
  const vite = await createServer({ root: root.pathname, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
  try {
    const [{ toRecord }, { loadApts }, { DistrictIndex }, { AddressBook }] = await Promise.all(['/src/engine/fromApp.ts', '/src/data.ts', '/src/districts.ts', '/src/addressBook.ts'].map((p) => vite.ssrLoadModule(p)));
    const json = (f) => JSON.parse(raw[f]), geo = json('korea-sigungu.geojson'), marks = json('benchmarks.json'), official = { book: new AddressBook(json('apt-addresses.json')), data: json('apt-facts.json') };
    const { apts, trades } = await loadApts(geo, new DistrictIndex(geo)), records = apts.map((a) => toRecord(a, marks, official, trades.through[a.region]));
    let result;
    if (mode === 'compare') {
      const picked = got.get('compare').map((k, i) => { const r = records.find((x) => x.key === k); if (!r) add('not-found', `$args.compare[${i}]`, '자료에 없는 단지입니다.'); return r; });
      if (errors.length) return failed();
      result = compare({ contract: CONTRACT, op: 'compare', records: picked, area100 });
    } else {
      const scope = has('region') ? records.filter((r) => r.region.includes(one('region'))) : records;
      if (!scope.length) { add('not-found', '$args.region', '자료에 없는 지역입니다.'); return failed(); }
      const r = runQuery({ contract: CONTRACT, op: 'query', records: scope, query }), byKey = new Map(scope.map((x) => [x.key, x]));
      result = r.ok ? { ...r, verdicts: undefined, matches: r.verdicts.filter((v) => v.verdict === 'match').map((v) => ({ ...byKey.get(v.key), deals: undefined, rows: v.rows })) } : r;
    }
    const inputs = Object.fromEntries(FILES.map((f) => [f, createHash('sha256').update(raw[f]).digest('hex')]));
    print({ inputs, registry: { version: REGISTRY_VERSION, checkedOn: CHECKED_ON, sources: SOURCES.filter((s) => s.use === 'engine') }, deals: { window: marks.period, minSample: marks.min, asof: marks.asof }, result });
    if (!result.ok) process.exitCode = 2;
  } finally { await vite.close(); }
}
