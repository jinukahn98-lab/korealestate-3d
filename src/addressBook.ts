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
  /** 공식 단지명 */
  officialName: string;
  /** 주소 출처와 기준일 */
  source: OfficialSourceInfo;
  /** 공식 자료에 좌표까지 있고 검증을 통과한 경우 */
  point?: { lng: number; lat: number; source: OfficialSourceInfo };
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
type Entry = [lot: string, road: string, officialName?: string | 0, lng?: number, lat?: number, source?: number, parcels?: string[] | 0, roadOnly?: 1] | number;
export interface AddressBookData {
  sources: OfficialSourceInfo[];
  /** 좌표 출처 번호 */
  pointSource: number;
  approvedThrough: string;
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
    const [lot, road, officialName, lng, lat, source = 0, parcels, roadOnly] = entry;
    return {
      status: 'confirmed',
      address: {
        lot, road, officialName: officialName || t.name, source: this.data.sources[source],
        ...(parcels ? { parcels } : {}),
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
