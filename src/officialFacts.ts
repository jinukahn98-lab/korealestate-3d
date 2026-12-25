import { loadAddressBook, type AddressBook } from './addressBook';
import { fetchDataset } from './dataset';
import type { Fact } from './locationFacts';
import type { RealAptComplex } from './types';

/** 한국부동산원 단지 식별정보에서 뽑은 값 (scripts/build-facts.mjs). 단지고유번호 앞 5자리 → 뒤 9자리 → 값 */
export interface OfficialFactsData {
  source: { name: string; url: string; date: string };
  count: number;
  facts: Record<string, Record<string, [buildings: number, households: number, approved: number, apart?: number, apartHouseholds?: number]>>;
}

export type OfficialRecord =
  | { ok: true; id: string; name: string; buildings: number; households: number; approved: string; apart: { ids: number; households: number } | null; source: OfficialFactsData['source'] }
  | { ok: false; kind: 'shared' | 'unresolved' | 'no-id'; why: string };

/** 단지고유번호 하나에 이어진 단지만 값을 준다. 함께 쓰는 주소의 대표 단지 값을 물려주지 않는다. */
export function officialRecord(t: { region: string; dong: string; name: string; year: number }, book: AddressBook, data: OfficialFactsData): OfficialRecord {
  const no = (kind: 'shared' | 'unresolved' | 'no-id', why: string) => ({ ok: false as const, kind, why });
  const found = book.lookup(t);
  if (found.status === 'same-name') return no('unresolved', `공식 자료에 같은 동, 같은 이름의 단지가 ${found.count}곳`);
  if (found.status !== 'confirmed') return no('unresolved', '공식 단지 하나로 이어지지 않음');
  const { shared, proof, officialName } = found.address;
  if (shared) return no('shared', '여러 단지가 한 주소를 함께 써서 이 단지만의 기록을 가를 수 없음');
  if (proof.ids.length !== 1) return no('no-id', proof.ids.length ? `공식 단지 ${proof.ids.length}개를 합친 거래 이름` : '부동산원 단지고유번호를 찾지 못함');
  const id = proof.ids[0], f = data.facts[id.slice(0, 5)]?.[id.slice(5)];
  if (!f) return no('no-id', '같은 단지고유번호를 쓰는 거래 이름이 둘 이상');
  const d = String(f[2]);
  if (Number(d.slice(0, 4)) !== t.year) return no('no-id', '승인 연도가 거래 자료와 다름');
  return { ok: true, id, name: officialName, buildings: f[0], households: f[1], approved: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`, apart: f[3] ? { ids: f[3], households: f[4]! } : null, source: data.source };
}

/** 층수는 이 자료에 없다. 다른 값으로 어림하지 않는다. */
export function complexFacts(apt: RealAptComplex | null, r: OfficialRecord): Fact[] {
  const n = (v: number) => v.toLocaleString('ko-KR');
  const row = (key: string, label: string, value: string, detail: string): Fact => ({ key, label, state: 'found', value, detail });
  const none = (key: string, label: string, detail: string): Fact => ({ key, label, state: 'unknown', value: '확인된 자료 없음', detail });
  return [
    r.ok ? row('buildings', '동수', `${n(r.buildings)}개 동`, '단지고유번호 하나에 적힌 값') : none('buildings', '동수', r.why),
    r.ok ? row('households', '세대수', `${n(r.households)}세대`, r.apart ? `같은 지번·승인일로 따로 등록된 번호 ${r.apart.ids}개(${n(r.apart.households)}세대)는 넣지 않음` : '단지고유번호 하나에 적힌 값') : none('households', '세대수', r.why),
    r.ok ? row('approved', '사용승인일', r.approved, '거래의 건축년도와 같은 해') : none('approved', '사용승인일', r.why),
    apt?.mixedCount
      ? none('built', '건축년도', '여러 단지가 섞인 거래')
      : apt && apt.buildYear > 1950
        ? row('built', '건축년도', `${apt.buildYear}년`, `실거래 신고에 적힌 값${apt.fresh ? '' : ' · 과거 집계'}`)
        : none('built', '건축년도', '이어진 거래가 없음'),
    none('floors', '층수', '부동산원 단지 식별정보에 없는 항목'),
  ];
}

export interface OfficialBook { book: AddressBook; data: OfficialFactsData }
let loading: Promise<OfficialBook> | null = null;

/** 단지를 처음 고를 때 한 번만 받는다. 실패는 기억하지 않는다. */
export function loadOfficialFacts(): Promise<OfficialBook> {
  loading ??= Promise.all([
    loadAddressBook(),
    fetchDataset<OfficialFactsData>('apt-facts.json', (d) => (d?.facts && d.source?.date && d.count > 0 ? null : '단지 정보 형식이 다름')),
  ])
    .then(([book, data]) => ({ book, data }))
    .catch((err) => {
      loading = null;
      throw err;
    });
  return loading;
}
