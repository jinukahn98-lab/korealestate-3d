/** 동별 평균가와 전세가율 순위의 규칙. 파일을 읽거나 쓰지 않으므로 그대로 시험한다. */
import { distinct, partialFrom } from './data-rules.mjs';

/** 신고 기한이 지나 다 모인 최근 12개월. 모든 동과 단지, 매매와 전세에 똑같이 쓴다. */
export function reportPeriod(asof) {
  const [y, m] = partialFrom(asof).split('-').map(Number);
  const day = (year, month, d) => new Date(Date.UTC(year, month, d)).toISOString().slice(0, 10);
  return { from: day(y - 1, m - 1, 1), to: day(y, m - 1, 0) };
}

/**
 * 억 단위 금액의 평균을 만원 정수로 되돌려 정확히 반올림한다(반은 올림). digits 는 억의 소수 자리.
 * 소수로 나누고 곱하면 0.005억에 딱 걸린 평균이 0.01억 낮게 나온다.
 */
export function meanEok(prices, digits = 2) {
  const unit = 10 ** (4 - digits), n = prices.length * unit;
  const sum = won(prices);
  return Math.floor((2 * sum + n) / (2 * n)) / 10 ** digits;
}

/** 억 단위 금액의 합계를 만원 정수로 */
export const won = (prices) => prices.reduce((s, p) => s + Math.round(p * 1e4), 0);

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
export const within = (list, p) => list.filter((x) => x.day >= p.from && x.day <= p.to);
const valid = (sales) => distinct(sales.filter((s) => !s.cancelled));

/** 한 동의 모든 아파트 거래. names 는 단지 이름마다 { sales }. 기간 안에 매매가 없으면 null */
export function dongRow(dong, names, period) {
  const sales = names.flatMap((e) => valid(within(e.sales, period)));
  return sales.length ? { dong, avgPrice: `${meanEok(sales.map((s) => s.price), 1).toFixed(1)}억`, trades: `${sales.length}건`, avgArea: `${Math.round(mean(sales.map((s) => s.area)))}㎡`, count: sales.length } : null;
}

export const MIN_EACH = 3;
/**
 * 한 단지의 전세가율. 같은 기간에 전용면적(0.01㎡)까지 같은 매매와 전세가 각각 3건 이상 있을 때만 낸다.
 * 그런 면적이 여럿이면 거래가 가장 많은 면적 하나를 쓴다. 다른 면적끼리 견주지 않는다.
 * 비율을 내지 않고 [면적, 매매 건수, 전세 건수, 매매 합계, 전세 합계](만원)만 돌려준다. 비율은 src/jeonse.ts 한 곳에서 낸다.
 */
export function comparableRate(trades, period, min = MIN_EACH) {
  const by = new Map(), at = (x) => { const k = Number(x.area).toFixed(2); if (!by.has(k)) by.set(k, { area: Number(k), sales: [], rents: [] }); return by.get(k); };
  for (const s of valid(within(trades.sales, period))) at(s).sales.push(s.price);
  for (const r of distinct(within(trades.rents, period))) at(r).rents.push(r.deposit);
  const best = [...by.values()].filter((g) => g.area > 0 && g.sales.length >= min && g.rents.length >= min).sort((a, b) => b.sales.length + b.rents.length - a.sales.length - a.rents.length || a.area - b.area)[0];
  if (!best) return null;
  return [best.area, best.sales.length, best.rents.length, won(best.sales), won(best.rents)];
}

/**
 * 전용면적(0.01㎡)이 똑같은 매매가 min 건 이상인 면적마다 [면적, 매매 건수, 전세 건수, 매매 합계, 전세 합계](만원). 면적 순.
 * 전세가 min 건보다 적으면 건수만 두고 합계는 0 으로 비운다. 비슷한 면적을 합치지 않는다.
 */
export function areaDeals(trades, period, min = MIN_EACH) {
  const by = new Map(), at = (x) => { const k = Number(x.area).toFixed(2); if (!by.has(k)) by.set(k, { area: Number(k), sales: [], rents: [] }); return by.get(k); };
  for (const s of valid(within(trades.sales, period))) at(s).sales.push(s.price);
  for (const r of distinct(within(trades.rents, period))) at(r).rents.push(r.deposit);
  return [...by.values()].filter((g) => g.area > 0 && g.sales.length >= min).sort((a, b) => a.area - b.area)
    .map((g) => [g.area, g.sales.length, g.rents.length, won(g.sales), g.rents.length >= min ? won(g.rents) : 0]);
}

/** 전용면적 1㎡ 단위(84.97 → 84)로 묶은 매매 [면적, 건수, 평균가(억)]. 기간 안에 min 건 이상인 묶음만, 거래가 많은 순 */
export function areaSales(sales, period, min = MIN_EACH) {
  const by = new Map();
  for (const s of valid(within(sales, period))) { const k = Math.floor(s.area); by.set(k, [...(by.get(k) ?? []), s.price]); }
  return [...by].filter(([, p]) => p.length >= min).map(([a, p]) => [a, p.length, meanEok(p)]).sort((x, y) => y[1] - x[1] || x[0] - y[0]);
}

/**
 * 단지 줄의 모든 면적 평균(2024년부터)을 같은 거래로 정확히 다시 낸다. 건수가 같고, 소수로 계산한 값이 줄의 값과 똑같을 때만
 * 같은 원본·같은 기간으로 보고 고친 값을 준다. 고칠 것이 없거나 확인되지 않으면 null
 */
export function exactAverage(row, sales) {
  const list = valid(sales);
  if (row.fresh !== 1 || !list.length || list.length !== row.tradeCount || Math.round(mean(list.map((s) => s.price)) * 100) / 100 !== row.avgPrice) return null;
  const exact = meanEok(list.map((s) => s.price));
  return exact === row.avgPrice ? null : exact;
}

/**
 * 순위에 넣지 않는 이유. 넣어도 되면 null.
 * row: { name, buildYear, fresh } · entry: 주소록의 값 · trades: 원자료에서 지역·동·이름이 똑같은 거래 { lots, years } · idRows: 같은 단지고유번호를 쓰는 앱의 줄 수
 */
export function excluded(row, entry, trades, idRows) {
  if (!trades) return '그 기간에 똑같은 이름의 거래 없음';
  if (!Array.isArray(entry)) return entry < 0 ? '여러 단지의 거래가 섞임' : '공식 단지 하나로 정해지지 않음';
  if (entry[8]) return '다른 단지와 주소를 함께 씀';
  if (!entry[9] || Array.isArray(entry[9]) || idRows !== 1) return '단지고유번호가 하나로 정해지지 않음';
  if (row.fresh !== 1) return '앱의 거래가 새 자료로 확인되지 않음';
  const parcels = new Set(String(entry[0]).split(',').map((v) => v.trim()).map((v) => (v.includes('-') ? v : `${v}-0`)));
  if (!trades.lots.size || [...trades.lots].some((l) => !parcels.has(l))) return '거래의 지번이 공식 지번과 다름';
  if ([...trades.years].some((y) => y !== String(row.buildYear))) return '건축년도가 다름';
  return null;
}
