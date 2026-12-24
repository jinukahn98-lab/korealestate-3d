/**
 * 국토부 실거래가 공개시스템에서 사람이 내려받은 경기·인천 csv 를 쓰기 전에 검사한다. 통신하지 않고 아무 파일도 바꾸지 않는다.
 * 사용: node scripts/check-molit.mjs sales=매매1.csv,매매2.csv rents=전월세1.csv,전월세2.csv [regions=경기도 수원시 영통구,…]
 * regions 를 비우면 앱의 경기·인천 전체를 본다. '막힘'이 하나라도 있으면 끝내기 값이 1 이다.
 * 파일이 얼마나 새것인지는 판단하지 않는다. 파일 안에는 내려받은 날이 없으므로 마지막 계약일만 알려 준다.
 */
import { eachRow, readArgs, readJson, sha256 } from './csv.mjs';
import { MOLIT_ALIASES, MOLIT_COLS, molitPlace } from './data-rules.mjs';

const args = readArgs(), files = (k) => (args[k] ? args[k].split(',').filter(Boolean) : []);
const app = readJson(new URL('../public/data/sudogwon-apts.json', import.meta.url));
const known = new Set(app.rows.map((r) => r[1])), want = args.regions ? args.regions.split(',') : [...known].filter((r) => !r.startsWith('서울특별시 '));
const stop = [], warn = [], out = { files: [], regions: {} };
const longest = [...known].sort((a, b) => b.length - a.length);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

async function read(kind, list) {
  const months = new Map(), days = new Map(), seen = new Map(), names = new Map();
  for (const file of list) {
    const f = { kind, file: file.split('/').pop(), sha256: (await sha256(file)).slice(0, 16), rows: 0, from: '', to: '', cancelled: 0, repeated: 0, inOtherFile: 0, notInApp: 0, unreadable: 0 };
    try {
      await eachRow(file, MOLIT_COLS[kind], (r) => {
        f.rows++;
        const where = molitPlace(r['시군구']), region = longest.find((x) => where.startsWith(`${x} `));
        const ym = r['계약년월'].replace(/\D/g, ''), day = `${ym.slice(0, 4)}-${ym.slice(4)}-${r['계약일'].padStart(2, '0')}`;
        const won = r[kind === 'sales' ? '거래금액(만원)' : '보증금(만원)'].replace(/,/g, '');
        if (!/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day) || !/^\d+$/.test(won) || !(Number(r['전용면적(㎡)']) > 0)) { f.unreadable++; return; }
        if (!region) { f.notInApp++; return; }
        if (!f.from || day < f.from) f.from = day;
        if (day > f.to) f.to = day;
        if (kind === 'sales' && /\d/.test(r['해제사유발생일'])) f.cancelled++;
        const key = Object.values(r).join('|');
        if (seen.has(key)) f[seen.get(key) === file ? 'repeated' : 'inOtherFile']++; else seen.set(key, file);
        if (!months.has(region)) months.set(region, new Map());
        const m = months.get(region), month = day.slice(0, 7); m.set(month, (m.get(month) ?? 0) + 1);
        if (day > (days.get(region) ?? '')) days.set(region, day);
        if (!names.has(region)) names.set(region, new Set());
        names.get(region).add(`${where.slice(region.length + 1).replace(/\s/g, '')}|${r['단지명']}`);
      }, MOLIT_ALIASES);
    } catch (err) { stop.push(err.message); }
    out.files.push(f);
    if (f.unreadable) stop.push(`${f.file}: 날짜·금액·면적을 읽을 수 없는 줄 ${f.unreadable}개`);
    if (f.inOtherFile) warn.push(`${f.file}: 다른 파일과 똑같은 줄 ${f.inOtherFile}개. 기간이 겹치게 받았는지 확인 (갱신할 때 한 번만 셈)`);
  }
  const all = [...new Set([...months.values()].flatMap((m) => [...m.keys()]))].sort();
  if (list.length && all.length) {
    if (all[0] > '2024-01') stop.push(`${kind}: 2024-01 부터 있어야 하는데 ${all[0]} 부터 있음`);
    for (let d = new Date('2024-01-15'), end = all.at(-1); ; d.setUTCMonth(d.getUTCMonth() + 1)) {
      const m = d.toISOString().slice(0, 7);
      if (m >= end) break; // 마지막 달은 덜 모였을 수 있어 보지 않는다
      if (!all.includes(m)) stop.push(`${kind}: ${m} 이 통째로 비어 있음. 그 기간의 파일이 빠진 것으로 보임`);
    }
  }
  return { months, days, names, end: all.at(-1) };
}

if (!files('sales').length || !files('rents').length) stop.push('매매(sales=)와 전월세(rents=) 파일이 모두 있어야 함');
for (const r of want) if (!known.has(r)) stop.push(`앱에 없는 지역: ${r}`);
const sales = await read('sales', files('sales')), rents = await read('rents', files('rents'));
if (sales.end && rents.end && sales.end !== rents.end) warn.push(`매매는 ${sales.end}, 전월세는 ${rents.end} 까지. 같은 날 같은 기간으로 받았는지 확인`);
for (const region of want.filter((r) => known.has(r))) {
  const s = sales.months.get(region), r = rents.months.get(region), through = sales.days.get(region) ?? null;
  const rows = app.rows.filter((x) => x[1] === region), last = rows.reduce((d, x) => (x[8] > d ? x[8] : d), '');
  const named = rows.filter((x) => sales.names.get(region)?.has(`${x[2]}|${x[0]}`)).length;
  out.regions[region] = { sales: s ? [...s.values()].reduce((a, b) => a + b, 0) : 0, rents: r ? [...r.values()].reduce((a, b) => a + b, 0) : 0, lastContract: through, appLastContract: last, sameName: `${named}/${rows.length} (${pct(named, rows.length)}%)` };
  if (!s) stop.push(`${region}: 매매가 없음`);
  if (!r) stop.push(`${region}: 전월세가 없음`);
  if (through && through < last) stop.push(`${region}: 마지막 계약일 ${through} 이 지금 자료(${last})보다 오래됨`);
}
console.log(JSON.stringify(out, null, 1));
warn.forEach((w) => console.log(`확인: ${w}`));
stop.forEach((w) => console.log(`막힘: ${w}`));
console.log(stop.length ? `쓸 수 없음 (막힘 ${stop.length}개)` : '형식과 범위는 맞음. 얼마나 새것인지는 내려받은 날과 마지막 계약일로 사람이 확인해야 함');
process.exit(stop.length ? 1 : 0);
