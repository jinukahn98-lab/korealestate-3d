/**
 * 단지 분석의 입력과 출력 형식. 화면·통신·자료 파일 형식을 모른다.
 * 금액은 만원 합계와 건수, 면적은 0.01㎡ 정수로만 둔다. 평균을 반올림해 담지 않는다.
 * 형식이 바뀌면 판 번호를 올린다: 뜻이 바뀌면 앞자리, 칸이 늘면 가운데.
 */
export const CONTRACT = { name: 'kre.area-deals', version: '1.0.0' } as const;

/**
 * 값이 없는 네 가지. 0 과 섞지 않는다.
 * pending 아직 받는 중 / unknown 받지 못했거나 어느 단지인지 정할 수 없음 / missing 다 읽었는데 조건을 채운 기록이 없음 / stale 과거에 멈춘 집계
 */
export type GapState = 'pending' | 'unknown' | 'missing' | 'stale';
export type GapCode = 'loading' | 'load-failed' | 'invalid' | 'mixed' | 'shared' | 'unresolved' | 'no-id' | 'no-sample' | 'old-window';
export interface Gap { readonly state: GapState; readonly code: GapCode; readonly why: string }
export type Known<T> = { readonly state: 'known'; readonly value: T; readonly sourceId: string; readonly asof: string };
export type Field<T> = Known<T> | Gap;

/** exact 는 한국부동산원 단지고유번호 하나에만 이어진 경우. 그 밖에는 번호를 주지 않는다 */
export type Identity = { readonly state: 'exact'; readonly id: string; readonly officialName: string; readonly sourceId: string; readonly asof: string } | Gap;

export interface Window { readonly from: string; readonly to: string }
/** 표본. enough 가 거짓이면 건수만 알고 합계는 없다. 0건은 '0건으로 센 것'이다 */
export type Sample = { readonly enough: true; readonly n: number; readonly sumMan: number } | { readonly enough: false; readonly n: number };
/** 전용면적이 0.01㎡까지 같은 거래만 모은 한 줄. 가격과 면적 조건은 언제나 같은 줄에서 함께 본다 */
export interface AreaRow { readonly area100: number; readonly sale: { readonly enough: true; readonly n: number; readonly sumMan: number }; readonly rent: Sample }
export type Deals = { readonly state: 'known'; readonly rows: readonly AreaRow[]; readonly window: Window; readonly minSample: number; readonly saleSourceId: string; readonly rentSourceId: string; readonly asof: string } | Gap;

export interface ComplexRecord {
  /** 거래 자료의 줄 식별. 공식 번호가 아니다 */
  readonly key: string;
  readonly name: string; readonly region: string; readonly dong: string;
  readonly identity: Identity;
  readonly deals: Deals;
  readonly households: Field<number>;
  /** 'YYYY-MM-DD' */
  readonly approved: Field<string>;
}

/** 양 끝을 포함하는 정수 범위 */
export interface Range { readonly min?: number; readonly max?: number }
export interface Query {
  /** 매매 평균, 만원 */
  readonly saleMan?: Range;
  /** 전용면적, 0.01㎡ */
  readonly area100?: Range;
  readonly households?: Range;
  readonly approvedYear?: Range;
}
export type Condition = 'deal' | 'households' | 'approvedYear';

/**
 * match 모든 조건에 맞음 / fail 하나라도 분명히 어긋남 / undetermined 어긋난 것은 없지만 모르는 값이 있어 통과시키지 않음
 * rows 는 맞은 단지에서 가격과 면적이 함께 맞은 줄
 */
export type Verdict =
  | { readonly key: string; readonly verdict: 'match'; readonly rows: readonly AreaRow[] }
  | { readonly key: string; readonly verdict: 'fail'; readonly failed: readonly Condition[] }
  | { readonly key: string; readonly verdict: 'undetermined'; readonly gaps: readonly (Gap & { readonly on: Condition })[] };

export type QueryResult =
  | { readonly ok: false; readonly contract: typeof CONTRACT; readonly errors: readonly string[] }
  | {
      readonly ok: true; readonly contract: typeof CONTRACT; readonly query: Query;
      readonly counts: { readonly total: number; readonly match: number; readonly fail: number; readonly undetermined: number };
      /** 판단하지 못한 까닭. 한 단지에 까닭이 둘이면 양쪽에 센다 */
      readonly gaps: readonly { readonly on: Condition; readonly state: GapState; readonly code: GapCode; readonly n: number }[];
      readonly verdicts: readonly Verdict[];
    };

export interface CompareColumn { readonly key: string; readonly id: string; readonly name: string; readonly region: string; readonly dong: string; readonly row: AreaRow; readonly households: Field<number>; readonly approved: Field<string> }
export type CompareResult =
  | { readonly ok: false; readonly contract: typeof CONTRACT; readonly reasons: readonly { readonly key: string | null; readonly why: string }[] }
  | { readonly ok: true; readonly contract: typeof CONTRACT; readonly area100: number; readonly window: Window; readonly minSample: number; readonly saleSourceId: string; readonly rentSourceId: string; readonly asof: string; readonly columns: readonly CompareColumn[] };
