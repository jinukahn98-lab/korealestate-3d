/**
 * sudogwon-apts.json 의 단지별 거래를 사람이 받아 둔 공식 파일로 새로 계산한다. 새로 받지 않는다.
 * 단지마다 앞 기준일까지의 거래로 지금 값을 다시 만들어 보고, 맞는 곳만 바꾼다. 나머지는 앞 값을 그대로 둔다.
 *   서울:  seoulSales=<2024>,<2025>,<2026> seoulRents=<2024>,<2025>,<2026>   (서울 열린데이터광장 OA-21275·OA-21276)
 *   국토부: molitSales=<csv>,… molitRents=<csv>,… regions="경기도 수원시 영통구,…"   (rt.molit.go.kr 자료제공에서 사람이 받은 파일, 2024-01-01 부터)
 *   공통:  asof=YYYY-MM-DD [file=<다른 단지 파일>] [report=<json>] [dry]
 * 취소된 거래는 뺀다. 공식 파일은 같은 층·면적·금액의 거래를 따로 적으므로(한 층 여러 채 일괄 매매) 같은 줄이라고 지우지 않는다.
 */
import { eachRow, readArgs, readJson, writeJson } from './csv.mjs';
import { nameKey, refreshRow } from './data-rules.mjs';

const args = readArgs(), out = args.file ?? new URL('../public/data/sudogwon-apts.json', import.meta.url);
const files = (k) => (args[k] ? args[k].split(',') : []);
if (!/^\d{4}-\d\d-\d\d$/.test(args.asof ?? '')) throw new Error('asof 가 필요함');
const FROM = '2024-01-01';
/** 지역|동 → 이름 → { sales, rents, lots } */
const book = new Map();
const entry = (region, dong, name) => {
  const k = `${region}|${dong}`;
  if (!book.has(k)) book.set(k, new Map());
  const names = book.get(k);
  if (!names.has(name)) names.set(name, { sales: [], rents: [], lots: new Set() });
  return names.get(name);
};
const day8 = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const num = (v, what) => { const n = Number(String(v).replaceAll(',', '')); if (!(n > 0)) throw new Error(`${what} 값이 이상함: ${v}`); return n; };
const lot = (a, b) => (Number(a) > 0 ? `${Number(a)}-${Number(b) || 0}` : null);
const put = (region, dong, name, day, where, kind, item) => {
  if (day < FROM) return;
  if (day > args.asof) throw new Error(`기준일보다 뒤의 거래: ${region} ${name} ${day}`);
  const e = entry(region, dong, name);
  if (where) e.lots.add(where);
  e[kind].push({ day, ...item });
};

for (const f of files('seoulSales')) await eachRow(f, ['자치구명', '법정동명', '건물명', '계약일', '물건금액(만원)', '건물면적(㎡)', '취소일', '건물용도', '본번', '부번'], (r) => {
  if (r['건물용도'] !== '아파트' || !r['자치구명']) return;
  put(`서울특별시 ${r['자치구명']}`, r['법정동명'], r['건물명'], day8(r['계약일']), lot(r['본번'], r['부번']), 'sales', { price: num(r['물건금액(만원)'], '금액') / 1e4, area: num(r['건물면적(㎡)'], '면적'), cancelled: Boolean(r['취소일']) });
});
for (const f of files('seoulRents')) await eachRow(f, ['자치구명', '법정동명', '건물명', '계약일', '전월세 구분', '보증금(만원)', '건물용도', '본번', '부번'], (r) => {
  if (r['건물용도'] !== '아파트' || r['전월세 구분'] !== '전세' || !(Number(r['보증금(만원)']) > 0)) return;
  put(`서울특별시 ${r['자치구명']}`, r['법정동명'], r['건물명'], day8(r['계약일']), lot(r['본번'], r['부번']), 'rents', { deposit: Number(r['보증금(만원)']) / 1e4 });
}, { '전월세 구분': ['전월세구분'] });

const regionsAsked = args.regions?.split(',').map((s) => s.trim()) ?? [];
if (regionsAsked.some((r) => r.startsWith('서울'))) throw new Error('서울은 서울시 파일로만 갱신');
/** '경기도 수원시 영통구 매탄동' → 지역과 동. 2026년에 이름이 바뀐 인천 구는 앱이 쓰는 앞 이름으로 되돌린다. */
const place = (text) => {
  const s = text.replace(/^인천광역시 (서해구|검단구) /, '인천광역시 서구 ').replace(/\s+/g, ' ');
  const region = regionsAsked.find((r) => s.startsWith(`${r} `));
  return region && [region, s.slice(region.length + 1).replace(/\s/g, '')];
};
const AREA = { '전용면적(㎡)': ['전용면적(제곱미터)'] };
const molitDay = (r) => { const ym = r['계약년월'].replace(/\D/g, ''); if (ym.length !== 6) throw new Error(`계약년월이 이상함: ${r['계약년월']}`); return day8(ym + r['계약일'].padStart(2, '0')); };
for (const f of files('molitSales')) await eachRow(f, ['시군구', '본번', '부번', '단지명', '전용면적(㎡)', '계약년월', '계약일', '거래금액(만원)', '해제사유발생일'], (r) => {
  const at = place(r['시군구']);
  if (at) put(at[0], at[1], r['단지명'], molitDay(r), lot(r['본번'], r['부번']), 'sales', { price: num(r['거래금액(만원)'], '금액') / 1e4, area: num(r['전용면적(㎡)'], '면적'), cancelled: /\d/.test(r['해제사유발생일']) });
}, AREA);
for (const f of files('molitRents')) await eachRow(f, ['시군구', '본번', '부번', '단지명', '전월세구분', '전용면적(㎡)', '계약년월', '계약일', '보증금(만원)'], (r) => {
  const at = place(r['시군구']);
  if (at && r['전월세구분'] === '전세') put(at[0], at[1], r['단지명'], molitDay(r), lot(r['본번'], r['부번']), 'rents', { deposit: num(r['보증금(만원)'], '보증금') / 1e4 });
}, AREA);

const data = readJson(out), C = Object.fromEntries(data.cols.map((c, i) => [c, i]));
const inScope = (region) => (files('seoulSales').length && region.startsWith('서울특별시 ')) || regionsAsked.includes(region);
const coverage = data.coverage ?? {};
const cuts = {};
for (const r of data.rows) if (!coverage[r[C.region]] && r[C.latestDate] > (cuts[r[C.region]] ?? '')) cuts[r[C.region]] = r[C.latestDate];
for (const [region, c] of Object.entries(coverage)) cuts[region] = c.through;
const own = new Set(data.rows.map((r) => `${r[C.region]}|${r[C.dong]}|${r[C.name]}`));

const kept = {}, touched = new Map();
let merged = 0, cancelled = 0;
for (const row of data.rows) {
  const region = row[C.region], dong = row[C.dong], name = row[C.name];
  if (!inScope(region)) continue;
  const stat = touched.get(region) ?? { updated: 0, kept: 0, through: '' };
  touched.set(region, stat);
  const names = book.get(`${region}|${dong}`) ?? new Map(), key = nameKey(name), exact = names.get(name);
  // 표기만 다른 이름을 합친다. 앱에 따로 있는 단지는 건드리지 않고, 정확한 이름이 있으면 지번도 같아야 한다.
  const others = [...names].filter(([n, e]) => n !== name && nameKey(n) === key && !own.has(`${region}|${dong}|${n}`) && (!exact || [...e.lots].some((l) => exact.lots.has(l)))).map(([, e]) => e);
  const twins = !exact && data.rows.some((r) => r !== row && r[C.region] === region && r[C.dong] === dong && nameKey(r[C.name]) === key);
  const sales = twins ? [] : [...(exact?.sales ?? []), ...others.flatMap((e) => e.sales.map((s) => ({ ...s, variant: true })))];
  const rents = [...(exact?.rents ?? []), ...others.flatMap((e) => e.rents)];
  const old = Object.fromEntries(data.cols.map((c, i) => [c, row[i]]));
  const got = sales.length ? refreshRow(old, sales, rents, row[C.fresh] === 0 ? coverage[region].before : cuts[region]) : { keep: '공식 자료에 같은 이름 없음' };
  if (got.keep) { stat.kept++; kept[got.keep] = (kept[got.keep] ?? 0) + 1; row[14] = 0; continue; }
  if (others.length) merged++;
  cancelled += sales.filter((s) => s.cancelled).length;
  for (const [k, v] of Object.entries(got.row)) row[C[k]] = v;
  row[14] = 1; stat.updated++;
}
if (!touched.size) throw new Error('갱신할 지역이 없음');
for (const [region, s] of touched) {
  const total = s.updated + s.kept, share = s.updated / total;
  for (const [k, names] of book) if (k.startsWith(`${region}|`)) for (const e of names.values()) for (const x of e.sales) if (!x.cancelled && x.day > s.through) s.through = x.day;
  // 한 지역이라도 대부분 맞지 않으면 파일이나 지역이 잘못된 것이다
  if (share < 0.7) throw new Error(`${region}: ${total}곳 중 ${s.updated}곳만 맞음. 앞 자료를 그대로 둠`);
  if (s.through < cuts[region]) throw new Error(`${region}: 새 파일이 앞 자료보다 오래됨 (${s.through} < ${cuts[region]})`);
  coverage[region] = { through: s.through, before: coverage[region]?.before ?? cuts[region], updated: s.updated, kept: s.kept, source: region.startsWith('서울') ? 'seoul' : 'molit' };
}
if (data.cols.length === 14) data.cols.push('fresh');
data.coverage = coverage;
data.sources = {
  ...data.sources,
  ...(files('seoulSales').length ? { seoul: { name: '서울시 부동산 실거래가·전월세가', url: 'https://data.seoul.go.kr/dataList/OA-21275/S/1/datasetView.do', license: '이용허락범위 제한 없음', date: args.asof } } : {}),
  ...(regionsAsked.length ? { molit: { name: '국토교통부 실거래가 공개시스템', url: 'https://www.data.go.kr/data/3050988/fileData.do', license: '이용허락범위 제한 없음', date: args.asof } } : {}),
};
const sum = (k) => [...touched.values()].reduce((a, s) => a + s[k], 0);
const known = new Set(data.rows.map((r) => `${r[C.region]}|${r[C.dong]}|${nameKey(r[C.name])}`));
const absent = [...book].flatMap(([k, names]) => [...names].filter(([n, e]) => inScope(k.split('|')[0]) && !known.has(`${k}|${nameKey(n)}`) && e.sales.some((s) => !s.cancelled)).map(([n, e]) => [k, n, e.sales.length]));
const report = { asof: args.asof, updated: sum('updated'), kept: sum('kept'), why: kept, mergedNames: merged, cancelledExcluded: cancelled, notInApp: { names: absent.length, trades: absent.reduce((a, x) => a + x[2], 0) }, regions: Object.fromEntries(touched) };
console.log(JSON.stringify({ ...report, regions: undefined }), [...touched].map(([r, s]) => `${r.split(' ').pop()} ${s.updated}/${s.updated + s.kept} ${s.through}`).join(', '));
if (args.report) writeJson(args.report, report, 1);
if (!args.dry) writeJson(out, data);
