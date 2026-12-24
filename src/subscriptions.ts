import { fetchDataset } from './dataset';

/**
 * 청약홈 공식 자료. 공고·주택형과 일반공급·잔여세대 결과를 주택관리번호 + 공고번호 + 주택형 + 구분으로만 잇는다.
 * 비어 있는 값(null, 발표 안 됨)과 적힌 0 은 다른 값이다.
 */
type TypeRow = [type: string, area: number | null, general: number | null, special: number | null, maxPriceMan: number | null];
/** line 은 순위-거주코드. 01 해당지역, 03 기타경기, 02 기타지역 */
type GeneralRow = [type: string, supply: number | null, lines: [line: string, applied: number | null, ratio: string | null][]];
type ResultRow = [type: string, supply: number | null, applied: number | null, ratio: string | null];
export interface OfficialSet { id: string; name: string; date: string; url: string; license: string }
export interface SubscriptionData {
  from: number;
  sources: Record<'notices' | 'types' | 'results' | 'remainders', OfficialSet>;
  notices: [string, string, string, string, string, string, string, string, number | null, string, string, string, string, string, TypeRow[]][];
  results: [string, string, GeneralRow[]][];
  remainders: [string, string, string, ResultRow[]][];
}

export type ResultCategory = 'general' | 'remainder';
export interface ResultKey { houseManageNo: string; pblancNo: string; category: ResultCategory; state: string; type: string }

export type SubscriptionResult =
  | { status: 'published'; supply: number | null; applied: number | null; ratio: string | null; deficit: number | null; source: OfficialSet }
  /** 자료에 결과가 없음. 0 이 아니다. */
  | { status: 'unreported'; why: 'before-result' | 'not-in-file'; asOf: string };

export interface HouseType { type: string; area: number | null; general: number | null; special: number | null; maxPriceMan: number | null }
export interface Notice {
  houseManageNo: string; pblancNo: string; name: string; kind: string; detail: string; lease: string; area: string; location: string;
  units: number | null; announced: string; start: string; end: string; winners: string; moveIn: string; types: HouseType[]; url: string;
}
export interface General { houseManageNo: string; pblancNo: string; hasNotice: boolean; url: string; types: { type: string; result: SubscriptionResult }[] }
export interface Remainder { houseManageNo: string; pblancNo: string; state: string; types: { type: string; result: SubscriptionResult }[] }

const REGION: Record<string, string> = { '01': '해당지역', '03': '기타경기', '02': '기타지역' };
const noticeUrl = (house: string, pblanc: string) => `https://www.applyhome.co.kr/ai/aia/selectAPTLttotPblancDetail.do?houseManageNo=${house}&pblancNo=${pblanc}`;

const keyOf = (k: ResultKey) => [k.houseManageNo, k.pblancNo, k.category, k.state, k.type].join('|');

export class SubscriptionBook {
  readonly notices: Notice[];
  readonly generals: General[];
  readonly remainders: Remainder[];
  private results = new Map<string, SubscriptionResult>();

  constructor(private data: SubscriptionData) {
    this.notices = data.notices.map(([houseManageNo, pblancNo, name, kind, detail, lease, area, location, units, announced, start, end, winners, moveIn, types]) => ({
      houseManageNo, pblancNo, name, kind, detail, lease, area, location, units, announced, start, end, winners, moveIn,
      types: types.map(([type, a, general, special, maxPriceMan]) => ({ type, area: a, general, special, maxPriceMan })),
      url: noticeUrl(houseManageNo, pblancNo),
    }));
    const known = new Set(this.notices.map((n) => `${n.houseManageNo}|${n.pblancNo}`));
    this.generals = data.results.map(([houseManageNo, pblancNo, rows]) => ({
      houseManageNo, pblancNo, hasNotice: known.has(`${houseManageNo}|${pblancNo}`), url: noticeUrl(houseManageNo, pblancNo),
      types: rows.map(([type, supply, lines]) => {
        const applied = lines.reduce<number | null>((n, l) => (n == null || l[1] == null ? null : n + l[1]), 0);
        // 마감된 줄에만 적힌 경쟁률을 그대로 옮긴다. 전체 경쟁률을 만들지 않는다.
        const ratio = lines.filter((l) => l[2] && !l[2].includes('△')).map(([line, , v]) => `${line[0]}순위 ${REGION[line.slice(2)]} ${v}`).join(' 대 1, ') || null;
        const result: SubscriptionResult = applied == null
          ? { status: 'unreported', why: 'not-in-file', asOf: data.sources.results.date }
          : { status: 'published', supply, applied, ratio, deficit: supply != null && applied < supply ? supply - applied : null, source: data.sources.results };
        this.results.set(keyOf({ houseManageNo, pblancNo, category: 'general', state: '', type }), result);
        return { type, result };
      }),
    }));
    this.remainders = data.remainders.map(([houseManageNo, pblancNo, state, rows]) => ({
      houseManageNo, pblancNo, state,
      types: rows.map(([type, supply, applied, ratio]) => {
        const result: SubscriptionResult = applied == null
          ? { status: 'unreported', why: 'not-in-file', asOf: data.sources.remainders.date }
          : { status: 'published', supply, applied, ratio, deficit: supply != null && applied < supply ? supply - applied : null, source: data.sources.remainders };
        this.results.set(keyOf({ houseManageNo, pblancNo, category: 'remainder', state, type }), result);
        return { type, result };
      }),
    }));
  }

  get sources(): SubscriptionData['sources'] { return this.data.sources; }
  get from(): number { return this.data.from; }

  /** 다섯 열쇠가 모두 같을 때만 결과를 준다. 비슷한 공고의 결과를 대신 쓰지 않는다. */
  result(key: ResultKey): SubscriptionResult {
    const hit = this.results.get(keyOf(key));
    if (hit) return hit;
    if (key.category === 'remainder') return { status: 'unreported', why: 'not-in-file', asOf: this.sources.remainders.date };
    const asOf = this.sources.results.date;
    const n = this.notices.find((x) => x.houseManageNo === key.houseManageNo && x.pblancNo === key.pblancNo);
    return { status: 'unreported', why: n && (n.winners || n.end) > asOf ? 'before-result' : 'not-in-file', asOf };
  }
}

export function resultText(r: SubscriptionResult): string {
  if (r.status === 'unreported') {
    if (r.why === 'before-result') return `결과 없음 (자료 기준일 ${r.asOf}에는 발표 전)`;
    return `결과가 자료에 없음 (${r.asOf} 기준)`;
  }
  const n = (v: number | null) => (v == null ? '미상' : v.toLocaleString('ko-KR'));
  const tail = r.deficit != null ? `${n(r.deficit)}세대 미달` : r.ratio == null || r.ratio === '-' ? '경쟁률 없음' : `${r.ratio} 대 1`;
  return `공급 ${n(r.supply)} · 접수 ${n(r.applied)} · ${tail}`;
}

/** 만원 단위 분양 최고금액을 읽기 쉽게. 시세가 아니다. */
export function maxPriceText(man: number | null): string {
  if (man == null) return '미상';
  const eok = Math.floor(man / 10_000), rest = man % 10_000;
  return `${[eok ? `${eok}억` : '', rest || !eok ? rest.toLocaleString('ko-KR') : ''].filter(Boolean).join(' ')}${rest || !eok ? '만원' : '원'}`;
}

let book: Promise<SubscriptionBook> | null = null;
/** 청약 탭을 처음 열 때 받는다. 실패는 기억하지 않는다. */
export function loadSubscriptions(): Promise<SubscriptionBook> {
  book ??= fetchDataset<SubscriptionData>('subscriptions.json', (d) =>
    Array.isArray(d?.notices) && Array.isArray(d.remainders) && Array.isArray(d.results) && ['notices', 'types', 'results', 'remainders'].every((k) => d.sources?.[k as 'notices']?.date) ? null : '청약 자료 형식이 다름')
    .then((d) => new SubscriptionBook(d))
    .catch((err) => { book = null; throw err; });
  return book;
}
