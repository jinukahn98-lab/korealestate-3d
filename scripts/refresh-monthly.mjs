/**
 * snapshot.json 의 월간 시세를 바로잡고 부동산원 통계를 붙인다. 새로 받지 않고, 검사에 걸리면 앞 파일을 그대로 둔다.
 *  1. 원본이 다른 지역 이름으로 모은 값을 실제 지역으로 옮긴다. 옮긴 뒤가 공식 매매 건수와 더 맞을 때만 한다.
 *  2. 부동산원 평균가격(표본조사)과 매매 건수를 별도 항목(survey)으로 넣는다. 실거래 평균과 섞거나 잇지 않는다.
 *  3. 서울 밖 지역은 수집이 멈춘 날을 기준으로 건수가 덜 모인 달을 적는다.
 * 사용: node scripts/refresh-monthly.mjs reb=<fetch-reb 폴더> asof=2026-12-25 [dry]
 */
import { MISCODED, partialFrom, rebTable, relabel, seriesGap } from './data-rules.mjs';
import { readArgs, readJson, writeJson } from './csv.mjs';

const args = readArgs(), out = new URL('../public/data/snapshot.json', import.meta.url);
const snap = readJson(out), apts = readJson(new URL('../public/data/sudogwon-apts.json', import.meta.url));
const load = (k) => { const f = readJson(`${args.reb}/${k}.json`); return { ...f, table: rebTable(f.rows) }; };
const price = load('price'), jeonse = load('jeonse'), rate = load('rate'), trades = load('trades');

if (!snap.miscoded) {
  for (const [wrong, right] of Object.entries(MISCODED)) {
    const h = snap.monthly[wrong]?.history;
    if (!h) throw new Error(`${wrong}: 옮길 값이 없음`);
    const asIs = seriesGap(h, trades.table.get(wrong)), moved = seriesGap(h, trades.table.get(right));
    console.log(`${wrong} → ${right}: 공식 건수와의 차이 ${asIs?.toFixed(2)} → ${moved?.toFixed(2)}`);
    if (moved == null || asIs == null || moved >= asIs) throw new Error(`${right}: 옮겨도 더 맞지 않음`);
  }
  snap.monthly = relabel(snap.monthly);
  snap.miscoded = MISCODED;
}

const through = {};
for (const r of apts.rows) if (r[8] > (through[r[1]] ?? '')) through[r[1]] = r[8];
const stopped = Object.entries(through).filter(([r]) => !r.startsWith('서울')).map(([, d]) => d).sort().at(-1);
const odd = [];
for (const [region, b] of Object.entries(snap.monthly)) {
  if (b.source === 'seoul') continue;
  b.partialFrom = partialFrom(through[region] ?? stopped);
  const gap = seriesGap(b.history, trades.table.get(region));
  if (gap != null && gap > 0.5) odd.push(`${region} ${gap.toFixed(2)}`);
}
if (odd.length) throw new Error(`공식 건수와 크게 다른 지역: ${odd}`);

const months = Object.keys(price.table.get('경기도 수원시 영통구')).sort().slice(-13);
const last = months.at(-1), regions = {}, missing = [];
for (const region of new Set([...snap.regions.map((r) => r.region), ...Object.keys(snap.monthly), ...Object.keys(through)])) {
  const p = price.table.get(region), j = jeonse.table.get(region), q = rate.table.get(region), n = trades.table.get(region);
  if (!p?.[last]) missing.push(region);
  if (!p?.[last] && !n) continue;
  // 원자료 단위는 천원. 억으로 바꾼다.
  const eok = (t) => months.map((m) => (t?.[m] ? Math.round(t[m] / 1e3) / 100 : null));
  regions[region] = { price: eok(p), jeonse: eok(j), rate: q?.[last] ?? null, trades: months.map((m) => n?.[m] ?? null) };
  const own = regions[region].price.at(-1) && regions[region].jeonse.at(-1) ? null : region;
  if (p?.[last] && own) throw new Error(`${region}: 매매와 전세 중 하나만 있음`);
  if (p?.[last] && (p[last] < 5e4 || p[last] > 5e6)) throw new Error(`${region}: 단위가 이상함 ${p[last]}`);
}
if (Object.keys(regions).length < 80) throw new Error('지역이 너무 적음');
const tradesMonth = months.filter((m) => trades.table.get('경기도 수원시 영통구')[m]).at(-1);
snap.survey = {
  name: '한국부동산원 전국주택가격동향조사', url: price.url, tradesName: '한국부동산원 부동산거래현황', tradesUrl: trades.url,
  license: '저작자·출처를 밝히면 자유 이용(R-ONE 이용약관 제10조)', date: args.asof, months, tradesMonth, regions,
};
console.log(`조사 시세 ${last}, 매매 건수 ${tradesMonth}, 지역 ${Object.keys(regions).length}곳. 평균가격이 없는 곳: ${missing.join(', ')}`);
console.log('월간 값이 없는 지역:', snap.regions.filter((r) => !snap.monthly[r.region]).map((r) => r.region).join(', '));
if (!args.dry) writeJson(out, snap);
