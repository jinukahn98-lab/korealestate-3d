/**
 * 순수 계산. 같은 입력이면 언제 어디서나 같은 답이다. 시각·통신·화면을 읽지 않는다.
 * 밖에서 부르는 함수는 모두 unknown 을 받아 먼저 검사한다(schema.ts). 검사를 건너뛰는 계산은 내보내지 않는다.
 */
import { CONTRACT, type AreaRow, type CompareColumn, type CompareResult, type ComplexRecord, type Condition, type Gap, type Query, type QueryResult, type Range, type RequestError, type Verdict } from './contract.ts';
import { decodeRow, reject, validateRequest } from './schema.ts';

export { validateRequest } from './schema.ts';

/** '35.5' → 355000 처럼 소수를 정수로. 빈칸은 undefined, 숫자가 아니거나 자리가 넘치면 null */
export function parseScaled(text: unknown, digits: number): number | null | undefined {
  if (typeof text !== 'string' || !Number.isInteger(digits) || digits < 0 || digits > 8) return null;
  const t = text.trim().replace(/,/g, '');
  if (!t) return undefined;
  const m = /^(\d{1,7})(?:\.(\d*))?$/.exec(t), frac = (m?.[2] ?? '').replace(/0+$/, '');
  return m && frac.length <= digits ? Number(m[1] + frac.padEnd(digits, '0')) : null;
}

/** 합계/건수를 나누지 않고 견준다: 평균 ≥ min ⇔ 합계 ≥ min × 건수. 화면의 반올림한 값은 쓰지 않는다 */
function meanWithin(sumMan: number, n: number, r: Range | undefined): boolean {
  if (!r) return true;
  const sum = BigInt(sumMan), k = BigInt(n);
  return (r.min === undefined || sum >= BigInt(r.min) * k) && (r.max === undefined || sum <= BigInt(r.max) * k);
}
const within = (v: number, r: Range | undefined) => !r || ((r.min === undefined || v >= r.min) && (r.max === undefined || v <= r.max));

/** 두 줄의 매매 평균 크기(-1·0·1). 정수로 견준다. 줄이 형식에 맞지 않으면 null */
export function byMean(a: unknown, b: unknown): -1 | 0 | 1 | null {
  const p = decodeRow(a), q = decodeRow(b);
  if (!p || !q) return null;
  const x = BigInt(p.sale.sumMan) * BigInt(q.sale.n), y = BigInt(q.sale.sumMan) * BigInt(p.sale.n);
  return x < y ? -1 : x > y ? 1 : 0;
}

function judge(c: ComplexRecord, q: Query): Verdict {
  const failed: Condition[] = [], gaps: (Gap & { on: Condition })[] = [];
  let rows: readonly AreaRow[] = [];
  if (q.saleMan || q.area100) {
    if (c.deals.state !== 'known') gaps.push({ ...c.deals, on: 'deal' });
    else {
      // 면적과 가격을 같은 줄에서 함께 본다
      rows = c.deals.rows.filter((r) => within(r.area100, q.area100) && meanWithin(r.sale.sumMan, r.sale.n, q.saleMan));
      if (!rows.length) failed.push('deal');
    }
  }
  if (q.households) {
    if (c.households.state !== 'known') gaps.push({ ...c.households, on: 'households' });
    else if (!within(c.households.value, q.households)) failed.push('households');
  }
  if (q.approvedYear) {
    if (c.approved.state !== 'known') gaps.push({ ...c.approved, on: 'approvedYear' });
    else if (!within(Number(c.approved.value.slice(0, 4)), q.approvedYear)) failed.push('approvedYear');
  }
  return failed.length ? { key: c.key, verdict: 'fail', failed } : gaps.length ? { key: c.key, verdict: 'undetermined', gaps } : { key: c.key, verdict: 'match', rows };
}

/** 요청은 QueryRequest 여야 한다. 틀리면 던지지 않고 부호와 자리를 돌려준다 */
export function runQuery(input: unknown): QueryResult {
  const v = validateRequest(input, 'query');
  if (!v.ok) return v;
  const { records, query } = v.request, verdicts = records.map((r) => judge(r, 'matchAll' in query ? {} : query)), counts = { total: records.length, match: 0, fail: 0, undetermined: 0 };
  const gaps = new Map<string, { on: Condition; state: Gap['state']; code: Gap['code']; n: number }>();
  for (const x of verdicts) {
    counts[x.verdict]++;
    if (x.verdict === 'undetermined') for (const { on, state, code } of x.gaps) {
      const k = `${on}|${state}|${code}`, g = gaps.get(k);
      if (g) g.n++; else gaps.set(k, { on, state, code, n: 1 });
    }
  }
  return { ok: true, contract: CONTRACT, query, counts, gaps: [...gaps.entries()].sort(([a, x], [b, y]) => y.n - x.n || (a < b ? -1 : 1)).map(([, g]) => g), verdicts };
}

/** 단지 2~3곳을 한 면적에서 견준다. 번호·면적·기간·출처·신고일이 모두 같아야 하고, 하나라도 다르면 표를 내지 않는다. 요청은 CompareRequest */
export function compare(input: unknown): CompareResult {
  const v = validateRequest(input, 'compare');
  if (!v.ok) return v;
  const { records, area100 } = v.request, errors: RequestError[] = [], columns: CompareColumn[] = [];
  records.forEach((r, i) => {
    const no = (code: RequestError['code'], at: string, message: string) => { errors.push({ code, path: `$.records[${i}].${at}`, message }); };
    if (r.identity.state !== 'exact') return no('identity-not-verified', 'identity', r.identity.why);
    if (r.deals.state !== 'known') return no('deals-not-known', 'deals', r.deals.why);
    const row = r.deals.rows.find((x) => x.area100 === area100);
    if (!row) return no('area-not-common', 'deals.rows', `전용 ${area100 / 100}㎡의 매매가 ${r.deals.minSample}건 이상이 아닙니다.`);
    columns.push({ key: r.key, id: r.identity.id, name: r.name, region: r.region, dong: r.dong, row, households: r.households, approved: r.approved });
  });
  const d = records[0].deals;
  if (errors.length || d.state !== 'known') return reject(errors);
  const { window, minSample, saleSourceId, rentSourceId, asof } = d;
  return { ok: true, contract: CONTRACT, area100, window, minSample, saleSourceId, rentSourceId, asof, columns };
}
