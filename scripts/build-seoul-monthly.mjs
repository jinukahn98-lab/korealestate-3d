/**
 * 서울시 공식 실거래 파일로 public/data/snapshot.json 의 서울 25개 구 월간 시세를 새로 쓴다.
 * 계산은 원본 서버와 같다: 그 달 계약한 아파트의 매매가 평균·건수, 전세 보증금 평균, 둘의 비율. 취소된 매매는 뺀다.
 * 사용: node scripts/build-seoul-monthly.mjs asof=2026-12-24 last=2026-11 trades=<csv>,<csv> rents=<csv>,<csv>
 */
import { eachRow, readArgs, readJson, writeJson } from './csv.mjs';

const args = readArgs();
const months = Array.from({ length: 12 }, (_, i) => { const [y, m] = args.last.split('-').map(Number); return new Date(Date.UTC(y, m - 12 + i, 1)).toISOString().slice(0, 7); });

const sums = new Map();
const add = (gu, day, kind, man) => {
  const month = `${day.slice(0, 4)}-${day.slice(4, 6)}`;
  if (!months.includes(month) || !gu) return;
  if (!(man > 0)) throw new Error(`금액이 이상함: ${gu} ${day} ${man}`);
  const k = `${gu}|${month}|${kind}`, s = sums.get(k) ?? [0, 0];
  sums.set(k, [s[0] + man, s[1] + 1]);
};
for (const f of args.trades.split(',')) await eachRow(f, ['자치구명', '계약일', '물건금액(만원)', '취소일', '건물용도'], (r) => {
  if (r['건물용도'] === '아파트' && !r['취소일'].trim()) add(r['자치구명'], r['계약일'], '매매', Number(r['물건금액(만원)']));
});
for (const f of args.rents.split(',')) await eachRow(f, ['자치구명', '계약일', '전월세 구분', '보증금(만원)', '건물용도'], (r) => {
  if (r['건물용도'] === '아파트' && r['전월세 구분'] === '전세' && Number(r['보증금(만원)']) > 0) add(r['자치구명'], r['계약일'], '전세', Number(r['보증금(만원)']));
}, { '전월세 구분': ['전월세구분'] });

const url = new URL('../public/data/snapshot.json', import.meta.url);
const snap = readJson(url);
const r2 = (v) => Math.round(v * 100) / 100;
const seoul = Object.keys(snap.monthly).filter((k) => k.startsWith('서울특별시 '));
if (seoul.length !== 25) throw new Error(`서울 구가 ${seoul.length}개`);
const gaps = [];
for (const region of seoul) {
  const at = (m, kind) => sums.get(`${region.slice(6)}|${m}|${kind}`);
  const history = months.map((m) => {
    const t = at(m, '매매'), j = at(m, '전세');
    if (!t || !j) throw new Error(`${region} ${m}: 거래 없음`);
    const avg_price = r2(t[0] / t[1] / 1e4), avg_jeonse_deposit = r2(j[0] / j[1] / 1e4);
    return { year_month: m, avg_price, trade_count: t[1], avg_jeonse_deposit, jeonse_rate: r2((avg_jeonse_deposit * 100) / avg_price) };
  });
  // 원본과 겹치는 달을 대조한다. 정의가 달라졌으면 넣지 않는다.
  if (snap.monthly[region].source !== 'seoul') for (const h of snap.monthly[region].history) {
    const n = history.find((x) => x.year_month === h.year_month);
    if (n && h.year_month <= '2026-04') gaps.push([Math.abs(n.avg_price / h.avg_price - 1), Math.abs(n.avg_jeonse_deposit / h.avg_jeonse_deposit - 1), n.trade_count / h.trade_count]);
  }
  snap.monthly[region] = { latest: history.at(-1), history, source: 'seoul' };
}
const mid = (i) => gaps.map((g) => g[i]).sort((a, b) => a - b)[gaps.length >> 1];
if (gaps.length) {
  console.log(`원본과 겹치는 ${gaps.length}개 구·월: 매매 차이 중앙값 ${(mid(0) * 100).toFixed(2)}%, 전세 ${(mid(1) * 100).toFixed(2)}%, 건수 비율 ${mid(2).toFixed(3)}`);
  if (mid(0) > 0.02 || mid(1) > 0.03 || Math.abs(mid(2) - 1) > 0.03) throw new Error('원본과 정의가 달라 넣지 않음');
}
// 신고 기한은 계약 뒤 30일이다. 기준일이 그 전이면 마지막 달은 더 늘어날 수 있다.
const [y, m] = args.last.split('-').map(Number);
const deadline = new Date(Date.UTC(y, m, 30)).toISOString().slice(0, 10);
snap.monthlySource = {
  name: '서울시 부동산 실거래가·전월세가', url: 'https://data.seoul.go.kr/dataList/OA-21275/S/1/datasetView.do',
  rentUrl: 'https://data.seoul.go.kr/dataList/OA-21276/S/1/datasetView.do', license: '이용허락범위 제한 없음', date: args.asof,
  partialMonth: args.asof < deadline ? args.last : null,
};
writeJson(url, snap);
console.log(snap.monthlySource, snap.monthly['서울특별시 강남구'].history.slice(-3));
