import { fetchDataset } from './dataset';
import type { LocationTarget } from './locationResolver';

/** 공식 자료에서 단지명·법정동·지번이 하나로 정해진 주소 (scripts/build-addresses.mjs 가 만든다) */
export interface OfficialAddress {
  /** '736', '777-1', '산28-9' */
  lot: string;
  road: string;
  /** 한 단지가 여러 필지에 걸쳤을 때 모든 지번 */
  parcels?: string[];
  /** 같은 지번에 도로명이 다른 단지가 또 있어, 지번으로 찾은 좌표는 쓰지 않는다 */
  roadOnly?: true;
  /** 지번·도로명이 모두 같은 다른 공식 단지가 있다. 이 주소의 점은 이 단지의 위치가 아니다 */
  shared?: SharedAddress;
  /** 공식 단지명 */
  officialName: string;
  /** 어느 공식 단지에 무엇으로 이었는지. ids 가 비었으면 식별번호를 모른다 */
  proof: IdentityProof;
  /** 주소 출처와 기준일 */
  source: OfficialSourceInfo;
  /** 공식 자료에 좌표까지 있고 검증을 통과한 경우 */
  point?: { lng: number; lat: number; source: OfficialSourceInfo };
}

/** 같은 주소를 쓰는 공식 단지들. campus 는 공식 자료가 이들을 한 단지로 묶어 적었을 때만 있다 */
export interface SharedAddress {
  names: string[];
  campus?: { name: string; by: 'list' | 'city' | 'ledger'; source: OfficialSourceInfo };
}

export interface IdentityProof {
  /** 한국부동산원 단지고유번호. 여러 필지에 걸쳐 여럿이면 모두 */
  ids: string[];
  /** 이은 방법: '이름 같음', '단지명 이력의 옛 이름' … */
  rule: string;
  source: OfficialSourceInfo;
}

export interface OfficialSourceInfo {
  name: string;
  date: string;
}

export type AddressLookup =
  | { status: 'confirmed'; address: OfficialAddress }
  | { status: 'same-name'; count: number; mixed?: true }
  | { status: 'not-listed' };

/** 숫자는 같은 이름의 단지 수. 음수면 앱의 거래 한 줄에도 여러 단지가 섞인 것이 확인된 경우다. */
type Entry = [lot: string, road: string, officialName?: string | 0, lng?: number, lat?: number, source?: number, parcels?: string[] | 0, roadOnly?: 0 | 1, shared?: number, ids?: number | number[], rule?: number] | number;
export interface AddressBookData {
  sources: OfficialSourceInfo[];
  /** 좌표 출처 번호 */
  pointSource: number;
  approvedThrough: string;
  /** 이은 방법. 줄의 rule 은 이 목록의 순서(1부터) */
  rules?: string[];
  /** 같은 주소를 쓰는 묶음. 줄의 shared 는 이 목록의 순서(1부터) */
  shared?: { names: string[]; campus?: string; by?: 'list' | 'city' | 'ledger'; source?: number }[];
  regions: Record<string, Record<string, Record<string, Entry>>>;
}

export class AddressBook {
  constructor(private data: AddressBookData) {}

  get approvedThrough(): string {
    return this.data.approvedThrough;
  }

  lookup(t: LocationTarget): AddressLookup {
    const names = this.data.regions[t.region]?.[t.dong];
    const entry = names && Object.hasOwn(names, t.name) ? names[t.name] : undefined;
    if (entry === undefined) return { status: 'not-listed' };
    if (typeof entry === 'number') return { status: 'same-name', count: Math.abs(entry), ...(entry < 0 ? { mixed: true as const } : {}) };
    const [lot, road, officialName, lng, lat, source = 0, parcels, roadOnly, group, ids, rule] = entry;
    const s = group ? this.data.shared?.[group - 1] : undefined;
    return {
      status: 'confirmed',
      address: {
        lot, road, officialName: officialName || t.name, source: this.data.sources[source],
        proof: { ids: [ids ?? 0].flat().filter(Boolean).map(String), rule: (rule && this.data.rules?.[rule - 1]) || '미확인', source: this.data.sources[source] },
        ...(parcels ? { parcels } : {}),
        ...(s ? { shared: { names: s.names, ...(s.campus && s.by ? { campus: { name: s.campus, by: s.by, source: this.data.sources[s.source ?? 0] } } : {}) } } : {}),
        ...(roadOnly ? { roadOnly: true as const } : {}),
        ...(lng && lat ? { point: { lng, lat, source: this.data.sources[this.data.pointSource] } } : {}),
      },
    };
  }
}

let book: Promise<AddressBook> | null = null;

/** 단지를 처음 고를 때 한 번만 받는다. 실패는 기억하지 않는다. */
export function loadAddressBook(): Promise<AddressBook> {
  book ??= fetchDataset<AddressBookData>('apt-addresses.json', (d) => (d?.regions && d.sources?.length ? null : '주소 자료 형식이 다름'))
    .then((data) => new AddressBook(data))
    .catch((err) => {
      book = null;
      throw err;
    });
  return book;
}
