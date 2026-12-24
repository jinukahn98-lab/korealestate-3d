/** 서울 열린데이터광장 아파트 실거래가(OA-21275)·전월세가(OA-21276) 파일 읽기. 사람이 받아 둔 파일만 읽는다. */
import { eachRow } from './csv.mjs';

const day8 = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
export const num = (v, what) => { const n = Number(String(v).replaceAll(',', '')); if (!(n > 0)) throw new Error(`${what} 값이 이상함: ${v}`); return n; };
export const lot = (a, b) => (Number(a) > 0 ? `${Number(a)}-${Number(b) || 0}` : null);

/** put(지역, 동, 이름, 계약일, 지번, 'sales'|'rents', 거래, 건축년도). 분양권·입주권과 아파트가 아닌 용도는 뺀다. */
export async function seoulTrades(sales, rents, put, other = () => {}) {
  for (const f of sales) await eachRow(f, ['자치구명', '법정동명', '건물명', '계약일', '물건금액(만원)', '건물면적(㎡)', '취소일', '건물용도', '본번', '부번', '층', '권리구분', '건축년도'], (r) => {
    if (!r['자치구명'] || r['권리구분']) return;
    if (r['건물용도'] !== '아파트') { const l = lot(r['본번'].trim(), r['부번'].trim()); if (l) other(`서울특별시 ${r['자치구명']}|${r['법정동명']}|${l}`, r['건물용도']); return; }
    put(`서울특별시 ${r['자치구명']}`, r['법정동명'], r['건물명'], day8(r['계약일']), lot(r['본번'], r['부번']), 'sales', { price: num(r['물건금액(만원)'], '금액') / 1e4, area: num(r['건물면적(㎡)'], '면적'), floor: r['층'], cancelled: Boolean(r['취소일']) }, r['건축년도']);
  });
  for (const f of rents) await eachRow(f, ['자치구명', '법정동명', '건물명', '계약일', '전월세 구분', '보증금(만원)', '건물용도', '본번', '부번', '층', '건축년도', '임대면적(㎡)'], (r) => {
    if (r['건물용도'] !== '아파트' || r['전월세 구분'] !== '전세' || !(Number(r['보증금(만원)']) > 0)) return;
    put(`서울특별시 ${r['자치구명']}`, r['법정동명'], r['건물명'], day8(r['계약일']), lot(r['본번'], r['부번']), 'rents', { deposit: Number(r['보증금(만원)']) / 1e4, area: r['임대면적(㎡)'], floor: r['층'] }, r['건축년도']);
  }, { '전월세 구분': ['전월세구분'], '임대면적(㎡)': ['임대면적'] });
}
