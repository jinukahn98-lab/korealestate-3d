/** 순수 계산. 같은 입력이면 언제 어디서나 같은 답이다. 시각·통신·화면을 읽지 않는다. */
import { CONTRACT, type AreaRow, type CompareColumn, type CompareResult, type ComplexRecord, type Condition, type Gap, type Query, type QueryResult, type Range, type Verdict } from './contract.ts';

/** '35.5' → 355000 처럼 소수를 정수로. 빈칸은 undefined, 숫자가 아니거나 자리가 넘치면 null */
export function parseScaled(text: string, digits: number): number | null | undefined {
  const t = text.trim().replace(/,/g, '');
  if (!t) return undefined;
  const m = /^(\d{1,7})(?:\.(\d*))?$/.exec(t), frac = (m?.[2] ?? '').replace(/0+$/, '');
  return m && frac.length <= digits ? Number(m[1] + frac.padEnd(digits, '0')) : null;
}

/** 합계/건수를 나누지 않고 견준다: 평균 ≥ min ⇔ 합계 ≥ min × 건수. 화면의 반올림한 값은 쓰지 않는다 */
export function meanWithin(sumMan: number, n: number, r: Range | undefined): boolean {
  if (!r) return true;
  const sum = BigInt(sumMan), k = BigInt(n);
  return (r.min === undefined || sum >= BigInt(r.min) * k) && (r.max === undefined || sum <= BigInt(r.max) * k);
}
const within = (v: number, r: Range | undefined) => !r || ((r.min === undefined || v >= r.min) && (r.max === undefined || v <= r.max));

/** 두 줄의 매매 평균 크기. 정수로 견준다 */
export function byMean(a: AreaRow, b: AreaRow): number {
  const x = BigInt(a.sale.sumMan) * BigInt(b.sale.n), y = BigInt(b.sale.sumMan) * BigInt(a.sale.n);
  return x < y ? -1 : x > y ? 1 : 0;
}

export const isRow = (r: AreaRow, minSample: number): boolean =>
  Number.isSafeInteger(r.area100) && r.area100 > 0 && Number.isSafeInteger(r.sale.n) && r.sale.n >= minSample && Number.isSafeInteger(r.sale.sumMan) && r.sale.sumMan > 0
  && Number.isSafeInteger(r.rent.n) && r.rent.n >= 0 && (r.rent.enough ? r.rent.n >= minSample && Number.isSafeInteger(r.rent.sumMan) && r.rent.sumMan > 0 : r.rent.n < minSample);

const NAMES: Record<keyof Query, string> = { saleMan: '매매 평균', area100: '전용면적', households: '세대수', approvedYear: '승인 연도' };
export const isEmpty = (q: Query): boolean => (Object.keys(NAMES) as (keyof Query)[]).every((k) => q[k]?.min === undefined && q[k]?.max === undefined);

export function queryErrors(q: Query): string[] {
  return (Object.keys(NAMES) as (keyof Query)[]).flatMap((k) => {
    const { min, max } = q[k] ?? {};
    if ([min, max].some((v) => v !== undefined && (!Number.isSafeInteger(v) || v < 0))) return [`${NAMES[k]}: 0 이상의 숫자가 아닙니다.`];
    return min !== undefined && max !== undefined && min > max ? [`${NAMES[k]}: 최소가 최대보다 큽니다.`] : [];
  });
}

export function judge(c: ComplexRecord, q: Query): Verdict {
  const failed: Condition[] = [], gaps: (Gap & { on: Condition })[] = [];
  const asks = (r: Range | undefined) => r?.min !== undefined || r?.max !== undefined;
  let rows: readonly AreaRow[] = [];
  if (asks(q.saleMan) || asks(q.area100)) {
    if (c.deals.state !== 'known') gaps.push({ ...c.deals, on: 'deal' });
    else {
      // 면적과 가격을 같은 줄에서 함께 본다
      rows = c.deals.rows.filter((r) => within(r.area100, q.area100) && meanWithin(r.sale.sumMan, r.sale.n, q.saleMan));
      if (!rows.length) failed.push('deal');
    }
  }
  if (asks(q.households)) {
    if (c.households.state !== 'known') gaps.push({ ...c.households, on: 'households' });
    else if (!within(c.households.value, q.households)) failed.push('households');
  }
  if (asks(q.approvedYear)) {
    if (c.approved.state !== 'known') gaps.push({ ...c.approved, on: 'approvedYear' });
    else if (!within(Number(c.approved.value.slice(0, 4)), q.approvedYear)) failed.push('approvedYear');
  }
  return failed.length ? { key: c.key, verdict: 'fail', failed } : gaps.length ? { key: c.key, verdict: 'undetermined', gaps } : { key: c.key, verdict: 'match', rows };
}

export function runQuery(records: readonly ComplexRecord[], query: Query): QueryResult {
  const errors = queryErrors(query);
  if (errors.length) return { ok: false, contract: CONTRACT, errors };
  const verdicts = records.map((r) => judge(r, query)), counts = { total: records.length, match: 0, fail: 0, undetermined: 0 };
  const gaps = new Map<string, { on: Condition; state: Gap['state']; code: Gap['code']; n: number }>();
  for (const v of verdicts) {
    counts[v.verdict]++;
    if (v.verdict === 'undetermined') for (const { on, state, code } of v.gaps) {
      const k = `${on}|${state}|${code}`, g = gaps.get(k);
      if (g) g.n++; else gaps.set(k, { on, state, code, n: 1 });
    }
  }
  return { ok: true, contract: CONTRACT, query, counts, gaps: [...gaps.entries()].sort(([a, x], [b, y]) => y.n - x.n || (a < b ? -1 : 1)).map(([, g]) => g), verdicts };
}

/** 단지 2~3곳을 한 면적에서 견준다. 번호·면적·기간·출처·신고일이 모두 같아야 하고, 하나라도 다르면 표를 내지 않는다 */
export function compare(records: readonly ComplexRecord[], area100: number): CompareResult {
  const reasons: { key: string | null; why: string }[] = [], columns: CompareColumn[] = [];
  if (records.length < 2 || records.length > 3) reasons.push({ key: null, why: '단지 2곳이나 3곳만 견줍니다.' });
  const ids = new Set<string>(), first = records.map((r) => r.deals).find((d) => d.state === 'known');
  for (const r of records) {
    const no = (why: string) => reasons.push({ key: r.key, why }), d = r.deals;
    if (r.identity.state !== 'exact') { no(r.identity.why); continue; }
    if (ids.has(r.identity.id)) { no('같은 단지고유번호가 이미 있습니다.'); continue; }
    ids.add(r.identity.id);
    if (d.state !== 'known') { no(d.why); continue; }
    if (first?.state === 'known' && (d.window.from !== first.window.from || d.window.to !== first.window.to || d.asof !== first.asof || d.minSample !== first.minSample || d.saleSourceId !== first.saleSourceId || d.rentSourceId !== first.rentSourceId)) { no('거래 기간이나 출처가 다른 단지와 다릅니다.'); continue; }
    const row = d.rows.find((x) => x.area100 === area100);
    if (!row) { no(`전용 ${area100 / 100}㎡의 매매가 ${d.minSample}건 이상이 아닙니다.`); continue; }
    columns.push({ key: r.key, id: r.identity.id, name: r.name, region: r.region, dong: r.dong, row, households: r.households, approved: r.approved });
  }
  if (reasons.length || first?.state !== 'known') return { ok: false, contract: CONTRACT, reasons };
  const { window, minSample, saleSourceId, rentSourceId, asof } = first;
  return { ok: true, contract: CONTRACT, area100, window, minSample, saleSourceId, rentSourceId, asof, columns };
}
