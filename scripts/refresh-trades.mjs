/**
 * sudogwon-apts.json 의 단지별 거래를 사람이 받아 둔 공식 파일로 새로 계산한다. 새로 받지 않는다.
 * 단지마다 앞 기준일까지의 거래로 지금 값을 다시 만들어 보고, 맞는 곳만 바꾼다. 나머지는 앞 값을 그대로 둔다.
 *   서울:  seoulSales=<2024>,<2025>,<2026> seoulRents=<2024>,<2025>,<2026>   (서울 열린데이터광장 OA-21275·OA-21276)
 *   국토부: molitSales=<csv>,… molitRents=<csv>,… regions="경기도 수원시 영통구,…"   (rt.molit.go.kr 자료제공에서 사람이 받은 파일, 2024-01-01 부터)
 *   공통:  asof=YYYY-MM-DD [file=<다른 단지 파일>] [report=<json>] [dry]
 * 이름으로 맞지 않으면 주소록(apt-addresses.json)의 공식 지번으로 다시 잇는다. 규칙은 data-rules.mjs 의 refreshByParcel.
 * 원자료와 같은 정의로 센다: 취소된 거래와 분양권·입주권 거래는 빼고, 같은 날·면적·층·금액의 신고는 한 건으로 본다.
 * 그렇게 세면 앞 값이 안 나오고 신고된 줄을 그대로 세야 나오는 곳은 그대로 센다(asReported).
 * fresh 칸: 1 모두 새로 계산 · 2 최근 거래만 옮김(평균·건수·전세는 앞 값) · 0 앞 값 그대로
 */
import { eachRow, readArgs, readJson, writeJson } from './csv.mjs';
import { distinct, MOLIT_ALIASES, MOLIT_COLS, molitPlace, nameKey, refreshByParcel, refreshRow } from './data-rules.mjs';
import { locationMetrics } from './location-metrics.mjs';

const args = readArgs(), out = args.file ?? new URL('../public/data/sudogwon-apts.json', import.meta.url);
const files = (k) => (args[k] ? args[k].split(',') : []);
if (!/^\d{4}-\d\d-\d\d$/.test(args.asof ?? '')) throw new Error('asof 가 필요함');
const FROM = '2024-01-01';
/** 지역|동 → 이름 → { sales, rents, lots } */
const book = new Map();
/** 지역|동|지번 → { sales, rents } */
const lots = new Map();
/** 아파트가 아닌 용도로 신고된 지번. 왜 거래가 없는지 적을 때만 쓴다 */
const otherUse = new Map();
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
const put = (region, dong, name, day, where, kind, item, year) => {
  if (day < FROM) return;
  if (day > args.asof) throw new Error(`기준일보다 뒤의 거래: ${region} ${name} ${day}`);
  const e = entry(region, dong, name);
  if (where) e.lots.add(where);
  e[kind].push({ day, ...item });
  if (!where) return;
  const k = `${region}|${dong}|${where}`;
  if (!lots.has(k)) lots.set(k, { sales: [], rents: [] });
  lots.get(k)[kind].push({ day, ...item, name, year });
};

for (const f of files('seoulSales')) await eachRow(f, ['자치구명', '법정동명', '건물명', '계약일', '물건금액(만원)', '건물면적(㎡)', '취소일', '건물용도', '본번', '부번', '층', '권리구분', '건축년도'], (r) => {
  if (!r['자치구명'] || r['권리구분']) return;
  if (r['건물용도'] !== '아파트') { const l = lot(r['본번'].trim(), r['부번'].trim()); if (l) otherUse.set(`서울특별시 ${r['자치구명']}|${r['법정동명']}|${l}`, r['건물용도']); return; }
  put(`서울특별시 ${r['자치구명']}`, r['법정동명'], r['건물명'], day8(r['계약일']), lot(r['본번'], r['부번']), 'sales', { price: num(r['물건금액(만원)'], '금액') / 1e4, area: num(r['건물면적(㎡)'], '면적'), floor: r['층'], cancelled: Boolean(r['취소일']) }, r['건축년도']);
});
for (const f of files('seoulRents')) await eachRow(f, ['자치구명', '법정동명', '건물명', '계약일', '전월세 구분', '보증금(만원)', '건물용도', '본번', '부번', '층', '건축년도', '임대면적(㎡)'], (r) => {
  if (r['건물용도'] !== '아파트' || r['전월세 구분'] !== '전세' || !(Number(r['보증금(만원)']) > 0)) return;
  put(`서울특별시 ${r['자치구명']}`, r['법정동명'], r['건물명'], day8(r['계약일']), lot(r['본번'], r['부번']), 'rents', { deposit: Number(r['보증금(만원)']) / 1e4, area: r['임대면적(㎡)'], floor: r['층'] }, r['건축년도']);
}, { '전월세 구분': ['전월세구분'], '임대면적(㎡)': ['임대면적'] });

const regionsAsked = args.regions?.split(',').map((s) => s.trim()) ?? [];
if (regionsAsked.some((r) => r.startsWith('서울'))) throw new Error('서울은 서울시 파일로만 갱신');
/** '경기도 수원시 영통구 매탄동' → 지역과 동 */
const place = (text) => {
  const s = molitPlace(text);
  const region = regionsAsked.find((r) => s.startsWith(`${r} `));
  return region && [region, s.slice(region.length + 1).replace(/\s/g, '')];
};
const molitDay = (r) => { const ym = r['계약년월'].replace(/\D/g, ''); if (ym.length !== 6) throw new Error(`계약년월이 이상함: ${r['계약년월']}`); return day8(ym + r['계약일'].padStart(2, '0')); };
for (const f of files('molitSales')) await eachRow(f, MOLIT_COLS.sales, (r) => {
  const at = place(r['시군구']);
  if (at) put(at[0], at[1], r['단지명'], molitDay(r), lot(r['본번'], r['부번']), 'sales', { price: num(r['거래금액(만원)'], '금액') / 1e4, area: num(r['전용면적(㎡)'], '면적'), floor: r['층'], cancelled: /\d/.test(r['해제사유발생일']) }, r['건축년도']);
}, MOLIT_ALIASES);
for (const f of files('molitRents')) await eachRow(f, MOLIT_COLS.rents, (r) => {
  const at = place(r['시군구']);
  if (at && r['전월세구분'] === '전세') put(at[0], at[1], r['단지명'], molitDay(r), lot(r['본번'], r['부번']), 'rents', { deposit: num(r['보증금(만원)'], '보증금') / 1e4, area: r['전용면적(㎡)'], floor: r['층'] }, r['건축년도']);
}, MOLIT_ALIASES);

const data = readJson(out), C = Object.fromEntries(data.cols.map((c, i) => [c, i]));
const inScope = (region) => (files('seoulSales').length && region.startsWith('서울특별시 ')) || regionsAsked.includes(region);
const coverage = data.coverage ?? {};
const cuts = {};
for (const r of data.rows) if (!coverage[r[C.region]] && r[C.latestDate] > (cuts[r[C.region]] ?? '')) cuts[r[C.region]] = r[C.latestDate];
for (const [region, c] of Object.entries(coverage)) cuts[region] = c.through;
const own = new Set(data.rows.map((r) => `${r[C.region]}|${r[C.dong]}|${r[C.name]}`));

const kept = {}, touched = new Map(), detail = [];
const asReported = [];
let merged = 0, byParcel = 0, latestOnly = 0;
const addressBook = readJson(new URL('../public/data/apt-addresses.json', import.meta.url)), addresses = addressBook.regions;
/** 공식 주소가 하나로 정해진 단지의 지번. 못 정했거나 여러 단지가 섞인 곳(숫자)은 빈 목록 */
const parcels = (region, dong, name) => {
  const e = addresses[region]?.[dong]?.[name];
  return Array.isArray(e) ? String(e[0]).split(',').map((v) => v.trim()).filter((v) => /^\d+(-\d+)?$/.test(v)).map((v) => (v.includes('-') ? v : `${v}-0`)) : [];
};
const reasons = [];
const reasonAt = (text) => (reasons.includes(text) ? reasons.indexOf(text) : reasons.push(text) - 1);
const onLot = new Map();
for (const r of data.rows) for (const l of parcels(r[C.region], r[C.dong], r[C.name])) { const k = `${r[C.region]}|${r[C.dong]}|${l}`; onLot.set(k, [...(onLot.get(k) ?? []), r[C.name]]); }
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
  const cut = row[C.fresh] === 0 || row[C.fresh] === 2 ? coverage[region].before : cuts[region];
  // 이미 한 번 새로 센 줄은 그때 쓴 셈법을 이어 쓴다
  const asIs = (list) => list, id = `${region}|${dong}|${name}`;
  let got = sales.length ? refreshRow(old, sales, rents, cut, data.asReported?.includes(id) ? asIs : distinct) : { keep: '공식 자료에 같은 이름 없음' };
  if (got.row && data.asReported?.includes(id)) asReported.push(id);
  else if (got.keep && sales.length) { const raw = refreshRow(old, sales, rents, cut, asIs); if (raw.row) { got = raw; asReported.push(id); } }
  if (got.keep) {
    const at = parcels(region, dong, name), first = got.keep;
    if (at.length) {
      const found = at.map((l) => `${region}|${dong}|${l}`);
      const again = refreshByParcel(old, found.flatMap((k) => lots.get(k)?.sales ?? []), found.flatMap((k) => lots.get(k)?.rents ?? []), cut, [...new Set(found.flatMap((k) => onLot.get(k)))]);
      if (again.full) byParcel++;
      if (again.keep === '공식 지번에 아파트 거래 없음') again.keep = exact?.sales.length ? '이름은 같으나 공식 지번이 다름' : found.map((k) => otherUse.get(k)).filter(Boolean).map((u) => `공식 파일은 ${u}로 분류`)[0] ?? '공식 파일에 이 단지 거래 없음';
      got = again;
    } else got = { keep: '공식 지번을 정하지 못함' };
    detail.push({ region, dong, name, buildYear: old.buildYear, parcel: at.map((l) => l.replace(/-0$/, '')).join(', ') || null, byName: first, result: got.full ? '지번으로 확인해 갱신' : got.keep, latestMoved: Boolean(got.latest), ...(got.renamed ? { renamed: true } : {}) });
  } else if (others.length) merged++;
  const moved = row[C.fresh] === 2;
  if (moved && got.row) {
    // 최근 거래만 옮긴 곳은 앞 집계의 마지막 거래를 더는 대조할 수 없다. 다시 돌려도 저절로 '모두 확인'이 되지 않게 한다.
    byParcel -= got.full ? 1 : 0;
    got = { keep: data.reasons[row[15]], ...(got.row.latestDate > old.latestDate ? { latest: { latestPrice: got.row.latestPrice, latestArea: got.row.latestArea, latestDate: got.row.latestDate } } : {}) };
  } else if (moved) got.keep = data.reasons[row[15]];
  if (got.keep) {
    kept[got.keep] = (kept[got.keep] ?? 0) + 1; stat.kept++; row[14] = moved ? 2 : 0; row[15] = reasonAt(got.keep);
    if (moved) latestOnly += got.latest ? 0 : 1;
    if (got.latest) { for (const [k, v] of Object.entries(got.latest)) row[C[k]] = v; row[14] = 2; latestOnly++; }
    continue;
  }
  for (const [k, v] of Object.entries(got.row)) row[C[k]] = v;
  row[14] = 1; row.length = 15; stat.updated++;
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
if (data.cols.length === 15) data.cols.push('why');
data.reasons = reasons;
data.asReported = asReported;
// 주소록에서 한 곳으로 정해지지 않은 단지: 0 없음 · 양수 같은 이름의 단지 수 · 음수 그 수만큼의 거래가 한 줄에 섞임
data.identity = {};
// 같은 주소를 쓰는 다른 단지가 있어 이 단지만의 위치를 모르는 곳. 거래는 단지별로 나뉘어 있으므로 합산이 아니다.
data.sharedAddress = [];
for (const r of data.rows) {
  const e = addresses[r[C.region]]?.[r[C.dong]]?.[r[C.name]];
  if (!Array.isArray(e)) data.identity[`${r[C.region]}|${r[C.dong]}|${r[C.name]}`] = e ?? 0;
  else if (e[8]) data.sharedAddress.push(`${r[C.region]}|${r[C.dong]}|${r[C.name]}`);
}
data.coverage = coverage;
// 화면에 적는 위치 근거 집계. 주소록과 단지 줄에서 매번 다시 센다.
data.locations = { ...locationMetrics(data.rows, addressBook), sources: addressBook.sources };
data.sources = {
  ...data.sources,
  ...(files('seoulSales').length ? { seoul: { name: '서울시 부동산 실거래가·전월세가', url: 'https://data.seoul.go.kr/dataList/OA-21275/S/1/datasetView.do', license: '이용허락범위 제한 없음', date: args.asof } } : {}),
  ...(regionsAsked.length ? { molit: { name: '국토교통부 실거래가 공개시스템', url: 'https://www.data.go.kr/data/3050988/fileData.do', license: '이용허락범위 제한 없음', date: args.asof } } : {}),
};
const sum = (k) => [...touched.values()].reduce((a, s) => a + s[k], 0);
const known = new Set(data.rows.map((r) => `${r[C.region]}|${r[C.dong]}|${nameKey(r[C.name])}`));
const absent = [...book].flatMap(([k, names]) => [...names].filter(([n, e]) => inScope(k.split('|')[0]) && !known.has(`${k}|${nameKey(n)}`) && e.sales.some((s) => !s.cancelled)).map(([n, e]) => [k, n, e.sales.length]));
const report = { asof: args.asof, updated: sum('updated'), kept: sum('kept'), why: kept, byParcel, asReported: asReported.length, latestOnly, mergedNames: merged, notInApp: { names: absent.length, trades: absent.reduce((a, x) => a + x[2], 0) }, regions: Object.fromEntries(touched), notUpdatedByName: detail };
console.log(JSON.stringify({ ...report, regions: undefined, notUpdatedByName: undefined }), [...touched].map(([r, s]) => `${r.split(' ').pop()} ${s.updated}/${s.updated + s.kept} ${s.through}`).join(', '));
if (args.report) writeJson(args.report, report, 1);
if (!args.dry) writeJson(out, data);
