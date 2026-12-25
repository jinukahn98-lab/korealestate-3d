/**
 * 한국부동산원 단지 식별정보에서 동수·세대수·사용승인일을 뽑아 public/data/apt-facts.json 을 만든다. 새로 받지 않는다.
 *   node scripts/build-facts.mjs reb=<csv>@<기준일> [dry]
 * build-addresses.mjs 뒤에 돌린다. 단지고유번호 하나에 정확히 이어진 줄만 싣고, 모든 줄의 결과를 세어 data/facts-report.json 에 남긴다.
 */
import { eachRow, readArgs, readJson, sha256, writeJson } from './csv.mjs';
import { eligibleIds, factOf } from './facts-rules.mjs';

const args = readArgs(), m = args.reb?.match(/^(.+)@(\d{4}-\d\d-\d\d)$/);
if (!m) throw new Error('reb=<csv>@<기준일> 이 필요함');
const [, file, date] = m, data = (n) => new URL(`../public/data/${n}.json`, import.meta.url);
const kept = readJson(new URL('../data/source-files.json', import.meta.url)), hash = await sha256(file);
if (!JSON.stringify(kept).includes(`"sha256":"${hash}","date":"${date}"`)) throw new Error('data/source-files.json 에 적힌 원본·기준일과 다름');

const apts = readJson(data('sudogwon-apts')), book = readJson(data('apt-addresses')), C = Object.fromEntries(apts.cols.map((c, i) => [c, i]));
const source = book.sources.find((s) => s.url.includes('15106861'));
if (source?.date !== date) throw new Error('주소록을 만든 기준일과 다름');
const { ids, counts, withheld } = eligibleIds(apts.rows.map((r) => ({ region: r[C.region], dong: r[C.dong], name: r[C.name], year: r[C.buildYear], entry: book.regions[r[C.region]]?.[r[C.dong]]?.[r[C.name]] ?? 0 })));

const records = new Map(), places = new Map();
await eachRow(file, ['단지고유번호', '주소', '단지종류', '동수', '세대수', '사용승인일'], (r) => {
  if (records.has(r.단지고유번호)) throw new Error(`단지고유번호가 두 번 나옴 ${r.단지고유번호}`);
  records.set(r.단지고유번호, r);
  // 임대동처럼 같은 지번·승인일에 번호를 따로 받은 아파트
  if (r.단지종류 === '1') { const k = `${r.주소}|${r.사용승인일}`; places.set(k, [...(places.get(k) ?? []), r]); }
});

const facts = {}, by = {}; let apart = 0;
for (const [id, row] of [...ids].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const r = records.get(id);
  if (!r) throw new Error(`원본에 없는 번호 ${id}`);
  const f = factOf(r, row.year, places.get(`${r.주소}|${r.사용승인일}`)?.filter((x) => x !== r) ?? []);
  (facts[id.slice(0, 5)] ??= {})[id.slice(5)] = f;
  const area = row.region.slice(0, 2); by[area] = (by[area] ?? 0) + 1; if (f.length > 3) apart++;
}
const report = { source: { ...source, sha256: hash }, counts: { ...counts, by, apart }, withheld };
console.log(JSON.stringify(report.counts));
if (!args.dry) {
  writeJson(data('apt-facts'), { source: { name: source.name, url: source.url, date }, count: ids.size, facts });
  writeJson(new URL('../data/facts-report.json', import.meta.url), report, 1);
}
