/**
 * 바깥에서 온 값을 검사해 새 객체로 옮긴다. 계산은 여기서 나온 사본으로만 한다.
 * 어떤 값이 와도 던지지 않고, 고치거나 추측하지 않으며, 틀린 곳을 정해진 부호와 자리로 돌려준다.
 */
import { CONTRACT, type AreaRow, type CompareRequest, type ComplexRecord, type ErrorCode, type GapCode, type GapState, type QueryRequest, type Rejected, type Request, type RequestError } from './contract.ts';
import { EDITION, SOURCE, sourceOf } from './sources.ts';

export const MAX_RECORDS = 100_000, MAX_ROWS = 1_000, MAX_ERRORS = 100;
type Obj = Record<string, unknown>;
type Gaps = readonly (readonly [GapState, GapCode])[];

const LOST: Gaps = [['pending', 'loading'], ['unknown', 'load-failed'], ['unknown', 'invalid'], ['unknown', 'mixed'], ['unknown', 'shared'], ['unknown', 'unresolved'], ['unknown', 'no-id']];
const DEAL_GAPS: Gaps = [...LOST, ['missing', 'no-sample'], ['stale', 'old-window']], FIELD_GAPS: Gaps = [...LOST, ['missing', 'invalid']];
/** 어느 단지인지 정하지 못했다는 까닭. 번호가 확인된 단지에는 붙을 수 없다 */
const AMBIGUOUS: readonly unknown[] = ['mixed', 'shared', 'unresolved', 'no-id'];
const RANGES = { saleMan: '매매 평균', area100: '전용면적', households: '세대수', approvedYear: '승인 연도' } as const;

const at = (path: string, k: string | symbol): string => typeof k === 'symbol' ? `${path}[symbol]` : /^[A-Za-z_]\w{0,39}$/.test(k) ? `${path}.${k}` : `${path}[${JSON.stringify(k.slice(0, 40))}]`;
const isDate = (s: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return !!m && m[1] >= '1900' && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === s;
};

class Reader {
  readonly errors: RequestError[] = []; total = 0;
  add(code: ErrorCode, path: string, message: string): void { this.total++; if (this.errors.length < MAX_ERRORS) this.errors.push({ code, path, message }); }

  /** 자기 칸만, 접근자 없이, 한 번씩만 읽는다. 물려받은 값은 보지 않는다 */
  object(v: unknown, path: string, required: readonly string[], optional: readonly string[] = []): Obj | null {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) { this.add('type', path, '객체가 아닙니다.'); return null; }
    const proto = Object.getPrototypeOf(v);
    if (proto !== null && Object.getPrototypeOf(proto) !== null) { this.add('not-plain', path, '일반 객체가 아닙니다.'); return null; }
    const out: Obj = Object.create(null), seen = new Set<string>();
    for (const k of Reflect.ownKeys(v)) {
      if (typeof k !== 'string' || !(required.includes(k) || optional.includes(k))) { this.add('unknown-key', at(path, k), '형식에 없는 칸입니다.'); continue; }
      seen.add(k);
      const d = Object.getOwnPropertyDescriptor(v, k);
      if (d && 'value' in d && d.enumerable) out[k] = d.value; else this.add('not-plain', at(path, k), '값이 아니라 접근자이거나 숨은 칸입니다.');
    }
    for (const k of required) if (!seen.has(k)) this.add('missing-key', at(path, k), '있어야 할 칸이 없습니다.');
    return out;
  }
  array(v: unknown, path: string, min: number, max: number): unknown[] | null {
    if (!Array.isArray(v)) { this.add('type', path, '배열이 아닙니다.'); return null; }
    const n = v.length, out: unknown[] = [];
    if (n < min || n > max) { this.add('size', path, `${min}개 이상 ${max}개 이하여야 합니다.`); return null; }
    if (Reflect.ownKeys(v).length !== n + 1) { this.add('not-plain', path, '빈 자리나 다른 칸이 있는 배열입니다.'); return null; }
    for (let i = 0; i < n; i++) {
      const d = Object.getOwnPropertyDescriptor(v, i);
      if (!d || !('value' in d)) { this.add('not-plain', `${path}[${i}]`, '값이 아닙니다.'); return null; }
      out.push(d.value);
    }
    return out;
  }
  /** 칸이 없으면 이미 missing-key 로 적었으므로 넘어간다 */
  int(o: Obj, k: string, path: string, min: number, max = Number.MAX_SAFE_INTEGER): number | undefined {
    if (!(k in o)) return undefined;
    const v = o[k];
    if (typeof v !== 'number') { this.add('type', at(path, k), '숫자가 아닙니다.'); return undefined; }
    if (!Number.isSafeInteger(v)) { this.add('not-integer', at(path, k), '정확히 셀 수 있는 정수가 아닙니다.'); return undefined; }
    if (v < min || v > max) { this.add('out-of-range', at(path, k), max === Number.MAX_SAFE_INTEGER ? `${min} 이상이어야 합니다.` : `${min} 이상 ${max} 이하여야 합니다.`); return undefined; }
    return (o[k] = v + 0);
  }
  text(o: Obj, k: string, path: string, max = 200): string | undefined {
    if (!(k in o)) return undefined;
    const v = o[k];
    if (typeof v !== 'string') { this.add('type', at(path, k), '글자가 아닙니다.'); return undefined; }
    if (!v.trim() || v.length > max || /[\p{Cc}\p{Cs}]/u.test(v)) { this.add('bad-text', at(path, k), `비었거나 ${max}자를 넘거나 쓸 수 없는 글자가 있습니다.`); return undefined; }
    return v;
  }
  literal(o: Obj, k: string, path: string, want: unknown, code: ErrorCode, message: string): boolean {
    if (!(k in o)) return false;
    if (o[k] === want) return true;
    this.add(code, at(path, k), message); return false;
  }
  date(o: Obj, k: string, path: string): string | undefined {
    const v = this.text(o, k, path);
    if (v !== undefined && !isDate(v)) { this.add('bad-date', at(path, k), '있는 날짜(YYYY-MM-DD)가 아닙니다.'); return undefined; }
    return v;
  }
  source(o: Obj, k: string, path: string, want: string): void {
    const v = this.text(o, k, path);
    if (v === undefined || v === want) return;
    if (!sourceOf(v)) this.add('unregistered-source', at(path, k), '출처 목록에 없습니다.');
    else this.add('wrong-source', at(path, k), `이 값의 출처로 등록된 것은 ${want} 입니다.`);
  }
  /** 등록된 판과 같은 날짜여야 한다. 다르면 오래됐거나 확인하지 않은 자료다 */
  edition(o: Obj, k: string, path: string, want: string): void {
    const v = this.date(o, k, path);
    if (v !== undefined && v !== want) this.add('edition-mismatch', at(path, k), `출처 목록에 등록된 판(${want})과 다릅니다.`);
  }
}

/** 값이 있으면 known 칸을, 없으면 까닭을 읽는다 */
function stateOf(r: Reader, v: unknown, path: string, known: string, fields: readonly string[], gaps: Gaps): { o: Obj; known: boolean } | null {
  let state: unknown;
  if (typeof v === 'object' && v !== null) state = Object.getOwnPropertyDescriptor(v, 'state')?.value;
  if (state === known) { const o = r.object(v, path, ['state', ...fields]); return o && { o: { ...o, state: known }, known: true }; }
  const o = r.object(v, path, ['state', 'code', 'why']);
  if (!o) return null;
  r.text(o, 'why', path, 500);
  if ('state' in o && 'code' in o && !gaps.some(([s, c]) => s === o.state && c === o.code)) r.add('bad-state', at(path, 'state'), '이 칸에 쓸 수 없는 상태와 까닭입니다.');
  return { o, known: false };
}

function readRow(r: Reader, v: unknown, path: string, minSample: number): AreaRow | null {
  const o = r.object(v, path, ['area100', 'sale', 'rent']);
  if (!o) return null;
  r.int(o, 'area100', path, 1);
  if ('sale' in o) {
    const p = `${path}.sale`, s = r.object(o.sale, p, ['enough', 'n', 'sumMan']);
    if (s) { r.literal(s, 'enough', p, true, 'bad-sample', '매매 건수가 모자란 면적은 줄로 싣지 않습니다.'); r.int(s, 'n', p, minSample); r.int(s, 'sumMan', p, 1); o.sale = s; }
  }
  if ('rent' in o) {
    const p = `${path}.rent`, few = typeof o.rent === 'object' && o.rent !== null && Object.getOwnPropertyDescriptor(o.rent, 'enough')?.value === false;
    const s = r.object(o.rent, p, few ? ['enough', 'n'] : ['enough', 'n', 'sumMan']);
    // 0건은 '0건으로 센 것'이다. 합계는 건수가 찼을 때만 있다
    if (s && few) { s.enough = false; r.int(s, 'n', p, 0, minSample - 1); o.rent = s; }
    else if (s) { r.literal(s, 'enough', p, true, 'type', '참이나 거짓이 아닙니다.'); r.int(s, 'n', p, minSample); r.int(s, 'sumMan', p, 1); o.rent = s; }
  }
  return o as unknown as AreaRow;
}

function readDeals(r: Reader, v: unknown, path: string): { o: Obj; known: boolean } | null {
  const d = stateOf(r, v, path, 'known', ['rows', 'window', 'minSample', 'saleSourceId', 'rentSourceId', 'asof'], DEAL_GAPS);
  if (!d?.known) return d;
  const { o } = d, min = r.int(o, 'minSample', path, 3);
  r.source(o, 'saleSourceId', path, SOURCE.sale); r.source(o, 'rentSourceId', path, SOURCE.rent); r.edition(o, 'asof', path, EDITION.dealsAsof);
  if ('window' in o) { const p = `${path}.window`, w = r.object(o.window, p, ['from', 'to']); if (w) { r.edition(w, 'from', p, EDITION.window.from); r.edition(w, 'to', p, EDITION.window.to); o.window = w; } }
  if ('rows' in o) {
    const rows = r.array(o.rows, `${path}.rows`, 1, MAX_ROWS), seen = new Set<unknown>();
    if (rows) o.rows = rows.map((x, i) => {
      const row = readRow(r, x, `${path}.rows[${i}]`, min ?? 3), a = row?.area100;
      if (a !== undefined && seen.has(a)) r.add('duplicate-area', `${path}.rows[${i}].area100`, '같은 전용면적이 두 줄입니다.');
      seen.add(a); return row;
    });
  }
  return d;
}

/** 이 파일이 검사하고 끝까지 얼린 단지. 바꿀 수 없으니 다시 검사하지 않는다. 밖에서는 여기에 넣을 수 없다 */
const checked = new WeakSet<object>();
function freeze<T>(v: T): T { if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) { Object.freeze(v); for (const x of Object.values(v)) freeze(x); } return v; }

function readRecord(r: Reader, v: unknown, path: string): ComplexRecord | null {
  if (typeof v === 'object' && v !== null && checked.has(v)) return v as ComplexRecord;
  const before = r.total, c = readFresh(r, v, path);
  if (c && r.total === before) checked.add(freeze(c));
  return c;
}
function readFresh(r: Reader, v: unknown, path: string): ComplexRecord | null {
  const o = r.object(v, path, ['key', 'name', 'region', 'dong', 'identity', 'deals', 'households', 'approved']);
  if (!o) return null;
  const parts = ['region', 'dong', 'name'].map((k) => r.text(o, k, path)), key = r.text(o, 'key', path, 602);
  if (key !== undefined && parts.every((p) => p !== undefined) && (key !== parts.join('|') || parts.some((p) => p!.includes('|')))) r.add('key-mismatch', at(path, 'key'), "'지역|동|이름'과 다릅니다.");
  let exact = false;
  if ('identity' in o) {
    const p = `${path}.identity`, d = stateOf(r, o.identity, p, 'exact', ['id', 'officialName', 'sourceId', 'asof'], LOST);
    if (d?.known) {
      exact = true; r.text(d.o, 'officialName', p); r.source(d.o, 'sourceId', p, SOURCE.official); r.edition(d.o, 'asof', p, EDITION.officialAsof);
      const id = r.text(d.o, 'id', p); if (id !== undefined && !/^\d{14}$/.test(id)) r.add('bad-id', `${p}.id`, '숫자 14자리 단지고유번호가 아닙니다.');
    }
    o.identity = d?.o;
  }
  const needs = (k: string, known: boolean | undefined) => { if (known && !exact && 'identity' in o) r.add('identity-required', at(path, k), '공식 번호가 하나로 확인되지 않은 단지에는 값을 붙일 수 없습니다.'); };
  if ('deals' in o) {
    const d = readDeals(r, o.deals, `${path}.deals`); needs('deals', d?.known); o.deals = d?.o;
    if (exact && d && !d.known && AMBIGUOUS.includes(d.o.code)) r.add('identity-conflict', `${path}.deals.code`, '번호가 확인된 단지인데 어느 단지인지 모른다고 적혀 있습니다.');
  }
  for (const k of ['households', 'approved'] as const) if (k in o) {
    const p = `${path}.${k}`, d = stateOf(r, o[k], p, 'known', ['value', 'sourceId', 'asof'], FIELD_GAPS); needs(k, d?.known);
    if (d?.known) {
      r.source(d.o, 'sourceId', p, SOURCE.official); r.edition(d.o, 'asof', p, EDITION.officialAsof);
      if (k === 'households') r.int(d.o, 'value', p, 1);
      else { const day = r.date(d.o, 'value', p); if (day !== undefined && day > EDITION.officialAsof) r.add('bad-date', `${p}.value`, '자료 기준일보다 뒤입니다.'); }
    } else if (exact && d && AMBIGUOUS.includes(d.o.code)) r.add('identity-conflict', `${p}.code`, '번호가 확인된 단지인데 어느 단지인지 모른다고 적혀 있습니다.');
    o[k] = d?.o;
  }
  return o as unknown as ComplexRecord;
}

function readQuery(r: Reader, v: unknown): Obj | null {
  const path = '$.query', keys = Object.keys(RANGES) as (keyof typeof RANGES)[], q = r.object(v, path, [], [...keys, 'matchAll']);
  if (!q) return null;
  const asked = keys.filter((k) => k in q);
  for (const k of asked) {
    const p = `${path}.${k}`, x = r.object(q[k], p, [], ['min', 'max']);
    if (!x) continue;
    if (!('min' in x) && !('max' in x)) r.add('empty-range', p, `${RANGES[k]}: 최소나 최대가 있어야 합니다.`);
    const top = k === 'approvedYear' ? 9999 : undefined, min = r.int(x, 'min', p, 0, top), max = r.int(x, 'max', p, 0, top);
    if (min !== undefined && max !== undefined && min > max) r.add('range-order', p, `${RANGES[k]}: 최소가 최대보다 큽니다.`);
    q[k] = x;
  }
  if ('matchAll' in q) { if (r.literal(q, 'matchAll', path, true, 'type', '참만 쓸 수 있습니다.') && asked.length) r.add('incompatible', `${path}.matchAll`, '다른 조건과 함께 쓸 수 없습니다.'); }
  else if (!asked.length && !Reflect.ownKeys(v as object).length) r.add('no-predicate', path, '조건이 없습니다. 모두 고르려면 matchAll 을 참으로 적어야 합니다.');
  return q;
}

export const reject = (errors: readonly RequestError[], total = errors.length): Rejected => ({ ok: false, contract: CONTRACT, errorCount: total, errors });

function read(r: Reader, input: unknown, want?: Request['op']): Request | null {
  let op: unknown;
  if (typeof input === 'object' && input !== null) op = Object.getOwnPropertyDescriptor(input, 'op')?.value;
  const o = r.object(input, '$', ['contract', 'op', 'records', op === 'compare' ? 'area100' : 'query']);
  if (!o) return null;
  if ('contract' in o) {
    const c = r.object(o.contract, '$.contract', ['name', 'version']);
    // 판이 다르면 뜻이 다를 수 있어 더 읽지 않는다
    if (!c || !('name' in c && 'version' in c) || !r.literal(c, 'name', '$.contract', CONTRACT.name, 'unsupported-contract', `${CONTRACT.name} 만 읽습니다.`) || !r.literal(c, 'version', '$.contract', CONTRACT.version, 'unsupported-version', `${CONTRACT.version} 판만 읽습니다.`)) return null;
    o.contract = CONTRACT;
  }
  if ('op' in o && o.op !== 'query' && o.op !== 'compare') { r.add('unsupported-op', '$.op', 'query 나 compare 여야 합니다.'); return null; }
  if ('op' in o && want && o.op !== want) { r.add('unsupported-op', '$.op', `여기서는 ${want} 만 받습니다.`); return null; }
  if (op === 'compare') r.int(o, 'area100', '$', 1); else if ('query' in o) o.query = readQuery(r, o.query);
  if ('records' in o) {
    const list = r.array(o.records, '$.records', op === 'compare' ? 2 : 0, op === 'compare' ? 3 : MAX_RECORDS), keys = new Set<string>(), ids = new Set<string>();
    let min: number | undefined;
    if (list) o.records = list.map((x, i) => {
      const p = `$.records[${i}]`, c = readRecord(r, x, p);
      if (typeof c?.key === 'string') { if (keys.has(c.key)) r.add('duplicate-key', `${p}.key`, '같은 단지 줄이 이미 있습니다.'); keys.add(c.key); }
      if (c?.identity?.state === 'exact' && typeof c.identity.id === 'string') { if (ids.has(c.identity.id)) r.add('duplicate-id', `${p}.identity.id`, '같은 단지고유번호가 이미 있습니다.'); ids.add(c.identity.id); }
      if (c?.deals?.state === 'known') { min ??= c.deals.minSample; if (c.deals.minSample !== min) r.add('provenance-mismatch', `${p}.deals.minSample`, '표본 기준이 앞 단지와 다릅니다.'); }
      return c;
    });
  }
  return o as unknown as Request;
}

export type Validated<T extends Request = Request> = { readonly ok: true; readonly contract: typeof CONTRACT; readonly request: T } | Rejected;
export function validateRequest(input: unknown): Validated;
export function validateRequest(input: unknown, op: 'query'): Validated<QueryRequest>;
export function validateRequest(input: unknown, op: 'compare'): Validated<CompareRequest>;
export function validateRequest(input: unknown, op?: Request['op']): Validated {
  const r = new Reader();
  try {
    const request = read(r, input, op);
    return r.total || !request ? reject(r.errors, r.total) : { ok: true, contract: CONTRACT, request };
  } catch { return reject([{ code: 'unreadable', path: '$', message: '값을 읽는 동안 오류가 났습니다.' }]); }
}

/** 단지 하나를 검사해 얼린 사본으로. 형식에 맞지 않으면 null */
export function decodeRecord(v: unknown): ComplexRecord | null {
  const r = new Reader();
  try { const c = readRecord(r, v, '$'); return r.total ? null : c; } catch { return null; }
}

/** 한 줄만 따로 볼 때. 읽을 수 없으면 null */
export function decodeRow(v: unknown, minSample: unknown = 3): AreaRow | null {
  if (typeof minSample !== 'number' || !Number.isSafeInteger(minSample) || minSample < 3) return null;
  const r = new Reader();
  try { const row = readRow(r, v, '$', minSample); return r.total ? null : row; } catch { return null; }
}
