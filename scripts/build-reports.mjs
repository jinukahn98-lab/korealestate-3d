/**
 * district-reports.json 의 서울 25개 구와 단지 비교용 benchmarks.json 을 서울시 파일로 다시 계산한다. 새로 받지 않는다. 경기·인천 줄은 그대로 둔다.
 *   seoulSales=<csv>,… seoulRents=<csv>,… asof=YYYY-MM-DD [report=<json>] [dry]
 * refresh-trades.mjs 뒤에 돌린다. 단지 자료의 fresh 칸과 주소록을 읽어 단지를 확인하기 때문이다.
 */
import { readArgs, readJson, writeJson } from './csv.mjs';
import { byRate } from '../src/jeonse.ts';
import { areaDeals, areaSales, comparableRate, dongRow, exactAverage, excluded, MIN_EACH, reportPeriod } from './report-rules.mjs';
import { seoulTrades } from './seoul-trades.mjs';

/** 앱(currentJeonse.ts)과 같은 동률 순서 */
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const args = readArgs(), data = (n) => new URL(`../public/data/${n}.json`, import.meta.url);
if (!/^\d{4}-\d\d-\d\d$/.test(args.asof ?? '') || !args.seoulSales || !args.seoulRents) throw new Error('asof, seoulSales, seoulRents 가 필요함');
const period = reportPeriod(args.asof), TOP = 5;
/** 지역 → 동 → 이름 → 거래 */
const book = new Map();
/** 단지 줄의 평균을 대조할 2024-01-01 부터의 모든 매매 */
const since2024 = new Map();
const child = (map, k, make) => { if (!map.has(k)) map.set(k, make()); return map.get(k); };
await seoulTrades(args.seoulSales.split(','), args.seoulRents.split(','), (region, dong, name, day, where, kind, item, year) => {
  if (kind === 'sales' && day >= '2024-01-01' && day <= args.asof) child(since2024, `${region}|${dong}|${name}`, () => []).push({ day, ...item });
  if (day < period.from || day > period.to) return;
  const e = child(child(child(book, region, () => new Map()), dong, () => new Map()), name, () => ({ sales: [], rents: [], lots: new Set(), years: new Set() }));
  e[kind].push({ day, ...item }); e.years.add(year); e.lots.add(where ?? '지번 없음');
});

const apts = readJson(data('sudogwon-apts')), addresses = readJson(data('apt-addresses')).regions, C = Object.fromEntries(apts.cols.map((c, i) => [c, i]));
const entryOf = (r) => addresses[r[C.region]]?.[r[C.dong]]?.[r[C.name]] ?? 0;
const idRows = new Map();
for (const r of apts.rows) { const e = entryOf(r); if (Array.isArray(e)) for (const id of [e[9]].flat()) if (id) idRows.set(id, (idRows.get(id) ?? 0) + 1); }

const reports = readJson(data('district-reports')), out = {}, why = {}, areas = {};
let withDeals = 0, dealAreas = 0, withAreas = 0, checked = 0;
for (const [region, old] of Object.entries(reports)) {
  if (!region.startsWith('서울특별시 ')) { out[region] = old; continue; }
  const dongs = book.get(region);
  if (!dongs) throw new Error(`${region}: 거래 없음`);
  const rows = [...dongs].map(([d, names]) => dongRow(d, [...names.values()], period)).filter(Boolean).sort((a, b) => b.count - a.count || a.dong.localeCompare(b.dong, 'ko')).map(({ count, ...r }) => r);
  const rated = [];
  let total = 0;
  for (const r of apts.rows) {
    if (r[C.region] !== region) continue;
    total++;
    const trades = dongs.get(r[C.dong])?.get(r[C.name]), e = entryOf(r);
    const no = excluded({ buildYear: r[C.buildYear], fresh: r[C.fresh] }, e, trades, idRows.get(e[9]));
    const got = no ? null : comparableRate(trades, period);
    if (!no) {
      checked++;
      const a = areaSales(trades.sales, period), j = got, deals = areaDeals(trades, period); withDeals += deals.length > 0; dealAreas += deals.length;
      if (a.length) { withAreas++; ((areas[region] ??= {})[r[C.dong]] ??= {})[r[C.name]] = deals.length ? [a, j, deals] : [a]; }
    }
    if (!got) { const k = no ?? `같은 면적의 매매·전세가 ${MIN_EACH}건씩 없음`; why[k] = (why[k] ?? 0) + 1; continue; }
    rated.push({ apt: r[C.name], dong: r[C.dong], pair: got });
  }
  rated.sort((a, b) => byRate(a.pair, b.pair) || order(a.apt, b.apt) || order(a.dong, b.dong));
  out[region] = {
    dongs: rows,
    topJeonseApts: rated.slice(0, TOP),
    reportDate: args.asof, period, compared: rated.length, total,
  };
}
const averages = {}; let fixed = 0;
for (const r of apts.rows) {
  const v = exactAverage({ fresh: r[C.fresh], tradeCount: r[C.tradeCount], avgPrice: r[C.avgPrice] }, since2024.get(`${r[C.region]}|${r[C.dong]}|${r[C.name]}`) ?? []);
  if (v !== null) { ((averages[r[C.region]] ??= {})[r[C.dong]] ??= {})[r[C.name]] = v; fixed++; }
}
const seoul = Object.values(out).filter((r) => r.period), sum = (f) => seoul.reduce((a, r) => a + f(r), 0);
const report = { asof: args.asof, period, regions: seoul.length, dongs: sum((r) => r.dongs.length), sales: sum((r) => r.dongs.reduce((a, d) => a + parseInt(d.trades, 10), 0)), complexes: sum((r) => r.total), compared: sum((r) => r.compared), ranked: sum((r) => r.topJeonseApts.length), notCompared: why, identified: checked, withAreaSales: withAreas, withExactAreas: withDeals, exactAreas: dealAreas, exactAverages: fixed, historical: Object.keys(out).length - seoul.length };
console.log(JSON.stringify(report, null, 1));
if (args.report) writeJson(args.report, report, 1);
if (!args.dry) { writeJson(data('district-reports'), out); writeJson(data('benchmarks'), { schema: 2, asof: args.asof, period, min: MIN_EACH, regions: areas, averages }); }
