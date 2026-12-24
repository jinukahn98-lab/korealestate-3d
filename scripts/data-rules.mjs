/** 자료를 갱신할 때 쓰는 규칙. 파일을 읽거나 쓰지 않으므로 그대로 시험한다. */

/**
 * 원본 서버(korealestate)의 지역 코드 표가 틀려 다른 지역의 거래를 모은 곳. { 원본이 붙인 이름: 실제 지역 }
 * 원본 표의 코드를 한국부동산원 단지 식별정보의 법정동코드와 대조해 찾았다. 예: 원본의 화성시 코드 41480 은 파주시다.
 */
export const MISCODED = {
  '경기도 시흥시': '경기도 남양주시', // 41360
  '경기도 군포시': '경기도 오산시', // 41370
  '경기도 하남시': '경기도 시흥시', // 41390
  '경기도 용인시 처인구': '경기도 군포시', // 41410
  '경기도 파주시': '경기도 의왕시', // 41430
  '경기도 이천시': '경기도 하남시', // 41450
  '경기도 화성시': '경기도 파주시', // 41480
  '경기도 광주시': '경기도 이천시', // 41500
  '경기도 양주시': '경기도 안성시', // 41550
  '경기도 포천시': '경기도 김포시', // 41570
  '경기도 여주시': '경기도 광주시', // 41610
  '인천광역시 연수구': '인천광역시 남동구', // 28200
};

/** 틀린 이름으로 모은 값을 실제 지역으로 옮긴다. 옮기고 나서 값이 없는 지역은 비워 둔다. */
export function relabel(monthly, wrong = MISCODED) {
  const out = {};
  for (const [region, bundle] of Object.entries(monthly)) {
    const to = wrong[region] ?? region;
    if (out[to]) throw new Error(`${to} 값이 두 번 나옴`);
    out[to] = bundle;
  }
  return out;
}

const PROVINCES = { 서울: '서울특별시', 경기: '경기도', 인천: '인천광역시', 부산: '부산광역시', 대구: '대구광역시', 대전: '대전광역시', 울산: '울산광역시', 세종: '세종특별자치시', 광주: '광주광역시' };

/** 부동산원 통계표 한 행의 지역 이름. 권역 합계와 '(구)' 가 붙은 폐지된 구는 null */
export function rebRegion(row) {
  const path = [1, 2, 3, 4].map((i) => row[`CATE${i}`]).filter((v, i, a) => v && v !== a[i - 1]);
  if (path[0] === '전남광주') path.shift(); // 2026년 통합 뒤의 묶음 이름
  const [sido, ...rest] = path;
  if (!PROVINCES[sido] || path.some((p) => p.startsWith('(구)'))) return null;
  if (sido === '세종') return '세종특별자치시 세종특별자치시';
  const names = rest.filter((p) => !/(권|지역|권역)$/.test(p));
  if (!names.length || names.length > 2) return null;
  return [PROVINCES[sido], ...names].join(' ');
}

export const rebNumber = (v) => {
  const n = Number(String(v ?? '').replaceAll(',', ''));
  return String(v ?? '').trim() && Number.isFinite(n) && n > 0 ? n : null;
};

/** 통계표 하나를 지역 → 달 → 값으로 바꾼다. */
export function rebTable(rows, item = '100001') {
  const out = new Map();
  for (const row of rows) {
    const region = rebRegion(row);
    if (!region) continue;
    if (out.has(region)) throw new Error(`통계표에 ${region} 이 두 번 나옴`);
    const months = {};
    for (const [k, v] of Object.entries(row)) {
      const m = /^COL_(\d{4})(\d{2})(\d{6})OD$/.exec(k);
      if (m && m[3] === item) months[`${m[1]}-${m[2]}`] = rebNumber(v);
    }
    out.set(region, months);
  }
  return out;
}

/** 두 건수 계열이 얼마나 다른지: 달마다 log 비율의 크기 중앙값. 겹치는 달이 6개보다 적으면 null */
export function seriesGap(history, months) {
  const gaps = history.filter((h) => h.trade_count > 0 && months?.[h.year_month] > 0).map((h) => Math.abs(Math.log(months[h.year_month] / h.trade_count))).sort((a, b) => a - b);
  return gaps.length < 6 ? null : gaps[gaps.length >> 1];
}

export const addDays = (day, n) => new Date(Date.parse(day) + n * 86400_000).toISOString().slice(0, 10);

/** 신고 기한(계약 뒤 30일)까지 모은 마지막 달의 다음 달. 이 달부터는 건수가 덜 모였다. */
export function partialFrom(through) {
  const last = addDays(through, -30);
  const [y, m] = last.split('-').map(Number);
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return last === monthEnd ? new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7) : last.slice(0, 7);
}

/** 원자료는 같은 사업을 지역마다·수집 때마다 되풀이한다. 사업 ID 로 센 지역별 고유 사업 */
export function canonicalProjects(rows, idOf) {
  const byRegion = new Map();
  for (const r of rows) {
    const id = idOf(r.project_name) ?? `raw:${r.project_name.replace(/\s+/g, '')}`;
    if (!byRegion.has(r.region)) byRegion.set(r.region, new Set());
    byRegion.get(r.region).add(id);
  }
  return new Map([...byRegion].map(([region, ids]) => [region, [...ids].sort()]));
}

/** 띄어쓰기·괄호·끝의 '아파트'·괄호 안 지번만 다른 이름을 같게 본다. 단지 번호와 낱말은 그대로 남는다. */
export const nameKey = (name) => name.normalize('NFKC').toLowerCase().replace(/\(\d[\d-]*\)/g, '').replace(/[\s()·,.-]/g, '').replace(/아파트$/, '');

const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

/**
 * 단지 한 줄을 공식 거래로 새로 계산한다. 먼저 앞 기준일(cut)까지의 거래로 지금 값을 다시 만들어 보고, 맞을 때만 바꾼다.
 * sales: { day, price(억), area, cancelled, variant } — variant 는 같은 지번에서 표기만 다른 이름으로 신고된 거래
 * rents: { day, deposit(억) }
 */
export function refreshRow(old, sales, rents, cut) {
  const valid = sales.filter((s) => !s.cancelled);
  if (!valid.length) return { keep: '유효한 거래 없음' };
  const until = (list, day) => list.filter((s) => s.day <= day);
  const tol = Math.max(2, old.tradeCount * 0.1);
  // 앞 값은 신고 기한이 남은 거래와 나중에 취소된 거래, 표기가 다른 이름을 다르게 셌을 수 있다. 가장 적게 센 수와 가장 많이 센 수 사이면 맞다.
  const exact = valid.filter((s) => !s.variant);
  const least = until(exact.length ? exact : valid, addDays(cut, -45)).length, most = until(sales, cut).length;
  if (old.tradeCount < least - tol || old.tradeCount > most + tol) return { keep: '거래 건수가 맞지 않음' };
  const same = sales.some((s) => s.day === old.latestDate && Math.abs(s.price - old.latestPrice) < 0.011 && Math.abs(s.area - old.latestArea) < 0.11);
  if (!same) return { keep: '마지막 거래가 공식 자료에 없음' };
  const before = until(valid, cut);
  if (!before.length || Math.abs(mean(before.map((s) => s.price)) / old.avgPrice - 1) > 0.1) return { keep: '평균 매매가가 맞지 않음' };
  const oldRents = until(rents, cut);
  if (old.jeonse && (!oldRents.length || Math.abs(mean(oldRents.map((r) => r.deposit)) / old.jeonse - 1) > 0.1)) return { keep: '전세 평균이 맞지 않음' };
  const last = valid.reduce((a, b) => (b.day > a.day ? b : a));
  const avg = mean(valid.map((s) => s.price));
  // 앞 자료의 전세가율은 10.1~120.0% 뿐이다. 면적이 크게 다른 매매와 전세를 견준 값이라 비워 둔 것으로 보고 똑같이 비운다.
  const deposit = rents.length ? mean(rents.map((r) => r.deposit)) : 0, usable = deposit >= avg * 0.1 && deposit <= avg * 1.2;
  const jeonse = usable ? deposit : 0;
  return {
    row: {
      latestPrice: round(last.price, 2), latestArea: round(last.area, 1), latestDate: last.day,
      avgPrice: round(avg, 2), tradeCount: valid.length, jeonse: round(jeonse, 2), jeonseRate: round((jeonse / avg) * 100, 1),
    },
  };
}

/** 한 지역의 점수 입력. 원본 점수는 기록으로만 두고, 다시 계산해도 되는지 막는 이유와 함께 낸다. */
export function scoreInput(region, projects, monthly, tradesFrom, asof) {
  const factors = typeof region.factors === 'string' ? JSON.parse(region.factors) : region.factors;
  const counted = parseInt(factors?.['개발호재']?.value ?? '', 10) || 0;
  const month = monthly?.latest.year_month ?? null, blocked = [];
  if (tradesFrom) blocked.push(`원본 점수가 ${tradesFrom} 거래로 계산됨`);
  if (!month) blocked.push('월간 실거래 없음');
  else if (monthly.partialFrom && month >= monthly.partialFrom) blocked.push(`${month} 거래가 일부만 모임`);
  else if (addDays(`${month}-28`, 48) < asof) blocked.push(`월간 실거래가 ${month}까지`);
  // 거래 말고 나머지 요소(공급·인구·학군·금리 등)는 새 자료가 없다
  blocked.push('거래 외 점수 요소의 새 자료 없음');
  return { score: region.total_score ?? null, scoredAt: region.scored_at ?? region.updated_at ?? null, counted, projects, month, blocked };
}
