/**
 * 화면 없이 분석 모듈을 돌린다. 저장소의 자료 파일만 읽고 통신하지 않는다. 같은 자료와 조건이면 언제나 같은 글자가 나온다.
 *   node scripts/analyze.mjs priceMax=35 areaMin=76 areaMax=85 householdsMin=1000 yearMin=1970 region=강남구
 *   node scripts/analyze.mjs compare="서울특별시 강남구|대치동|은마" compare="..." area=84.43
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const root = new URL('../', import.meta.url), FILES = ['sudogwon-apts.json', 'benchmarks.json', 'apt-addresses.json', 'apt-facts.json', 'korea-sigungu.geojson'];
const raw = Object.fromEntries(FILES.map((f) => [f, readFileSync(new URL(`public/data/${f}`, root))]));
const args = process.argv.slice(2).map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]), one = (k) => args.find(([x]) => x === k)?.[1] ?? '';
// 자료 읽기는 앱과 같은 코드를 쓴다. 통신은 파일로 바꾼다.
globalThis.fetch = async (u) => { const f = FILES.find((n) => String(u).includes(n)); if (!f) throw new Error(`통신하지 않음: ${u}`); return new Response(raw[f]); };

const vite = await createServer({ root: root.pathname, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
try {
  const load = (p) => vite.ssrLoadModule(p);
  const [{ parseScaled, runQuery, compare, isEmpty }, { toRecord }, { SOURCES, REGISTRY_VERSION, CHECKED_ON }, { loadApts }, { DistrictIndex }, { AddressBook }] = await Promise.all(['/src/engine/engine.ts', '/src/engine/fromApp.ts', '/src/engine/sources.ts', '/src/data.ts', '/src/districts.ts', '/src/addressBook.ts'].map(load));
  const json = (f) => JSON.parse(raw[f]), geo = json('korea-sigungu.geojson'), marks = json('benchmarks.json'), official = { book: new AddressBook(json('apt-addresses.json')), data: json('apt-facts.json') };
  const { apts, trades } = await loadApts(geo, new DistrictIndex(geo));
  const records = apts.map((a) => toRecord(a, marks, official, trades.through[a.region]));
  const num = (k, d) => { const v = parseScaled(one(k), d); if (v === null) throw new Error(`${k}: 숫자가 아니거나 소수 ${d}자리를 넘음`); return v; };
  const range = (a, b, d) => ({ min: num(a, d), max: num(b, d) });
  const keys = args.filter(([k]) => k === 'compare').map(([, v]) => v);
  let result;
  if (keys.length) result = compare(keys.map((k) => { const r = records.find((x) => x.key === k); if (!r) throw new Error(`없는 단지: ${k}`); return r; }), num('area', 2));
  else {
    const query = { saleMan: range('priceMin', 'priceMax', 4), area100: range('areaMin', 'areaMax', 2), households: range('householdsMin', 'householdsMax', 0), approvedYear: range('yearMin', 'yearMax', 0) };
    if (isEmpty(query)) throw new Error('조건이 하나도 없음');
    const scope = records.filter((r) => r.region.includes(one('region'))), r = runQuery(scope, query), byKey = new Map(scope.map((x) => [x.key, x]));
    result = r.ok ? { ...r, verdicts: undefined, matches: r.verdicts.filter((v) => v.verdict === 'match').map((v) => ({ ...byKey.get(v.key), deals: undefined, rows: v.rows })) } : r;
  }
  const inputs = Object.fromEntries(FILES.map((f) => [f, createHash('sha256').update(raw[f]).digest('hex')]));
  process.stdout.write(`${JSON.stringify({ inputs, registry: { version: REGISTRY_VERSION, checkedOn: CHECKED_ON, sources: SOURCES.filter((s) => s.use === 'engine') }, deals: { window: marks.period, minSample: marks.min, asof: marks.asof }, result }, null, 1)}\n`);
} finally { await vite.close(); }
