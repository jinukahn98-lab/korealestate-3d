import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error 생성 스크립트는 형 선언이 없다
import { campus, ownPoint, rentalTwin, siblings } from '../../scripts/shared-address.mjs';
import { AddressBook, type AddressBookData } from '../../src/addressBook';
import { DistrictIndex, fillMissingRegionKeys } from '../../src/districts';
import { LocationResolver, type AddressHit } from '../../src/locationResolver';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'));
const row = (id: string, name: string, ledger: string, households: number, lot = '1', road = '길 1') => ({ id, lot, road, names: [name, ledger, ''], households, year: 1999 });
const listed = (name: string, households: number, lng: number, usable = true) => ({ name, households, lng, lat: 37, usable, road: '길 1', year: 1999 });

describe('같은 주소 판정', () => {
  const a = row('1', '코오롱', '코오롱.대성', 700), b = row('2', '대성', '코오롱.대성', 400);
  it('지번과 도로명이 모두 같은 다른 단지만 센다. 임대분은 같은 단지다', () => {
    expect(siblings(a, [a, b, row('3', '옆', '', 1, '2'), row('4', '옆2', '', 1, '1', '길 2')])).toEqual([b]);
    expect(rentalTwin(row('1', '상록', '', 1), row('2', '상록임대', '', 1))).toBe(true);
    expect(rentalTwin(row('1', '주몽2-10', '', 1), row('2', '주몽(임대)', '', 1))).toBe(false);
  });
  it('대장 이름이 같아도 동네에서 되풀이되는 이름이면 근거가 아니다', () => {
    expect(campus({ all: [a, b], dong: [a, b] })).toEqual({ by: 'ledger', name: '코오롱.대성' });
    expect(campus({ all: [a, b], dong: [a, b, row('3', '셋', '코오롱.대성', 1, '9')] })).toBeNull();
    expect(campus({ all: [a, row('2', '대성', '', 400)], dong: [] })).toBeNull();
    expect(campus({ all: [row('1', '가', '하나아파트제201동~제210동', 1), row('2', '나', '하나아파트제201동~제210동', 1)], dong: [] })).toBeNull();
  });
  it('공공 목록은 한 단지로 적고 세대수를 모두 담을 때만 근거다. 따로 적었으면 대장 이름보다 앞선다', () => {
    expect(campus({ all: [a, b], dong: [], listed: [listed('합', 1100, 127)] })).toMatchObject({ by: 'list', name: '합' });
    expect(campus({ all: [a, b], dong: [], city: [listed('가', 700, 0), listed('나', 400, 0)] })).toBeNull();
    expect(campus({ all: [row('1', '가', '', 700), row('2', '나', '', 400)], dong: [], city: [listed('가', 700, 0)] })).toBeNull();
  });
  it('저마다 다른 공식 좌표가 있을 때만 단지 위치다', () => {
    const [p, q] = [listed('6', 700, 127.1), listed('7', 400, 127.2)];
    expect(ownPoint(a, [b], [p, q])).toBe(p);
    expect(ownPoint(a, [b], [p, { ...q, lng: 127.1 }])).toBeNull();
    expect(ownPoint(a, [row('2', '대성', '', 700)], [p, q])).toBeNull();
    expect(ownPoint(a, [b], [{ ...p, usable: false }, q])).toBeNull();
  });
  it('승인연도·도로명이 같지 않거나 세대수로 가릴 수 없으면 받지 않는다', () => {
    const [p, q] = [listed('6', 700, 127.1), listed('7', 400, 127.2)];
    for (const bad of [{ year: 1998 }, { year: 0 }, { road: '길 2' }, { households: 0 }]) expect(ownPoint(a, [b], [{ ...p, ...bad }, q])).toBeNull();
    expect(ownPoint({ ...a, year: 0 }, [b], [{ ...p, year: 0 }, q])).toBeNull();
    expect(ownPoint(a, [b], [p, { ...q, households: 700 }])).toBeNull();
    expect(ownPoint({ ...a, road: '길1' }, [b], [p, q])).toBe(p);
  });
});

const data = read('public/data/apt-addresses.json') as AddressBookData;
const book = new AddressBook(data);
const report = read('data/shared-addresses.json').groups as { region: string; dong: string; lot: string; road: string; result: string; evidence: { source: string } | null; complexes: { id: string; year: number }[]; rows: { name: string; id: string; year: number; trades: number }[] }[];
const entries = Object.entries(data.regions).flatMap(([region, ds]) => Object.entries(ds).flatMap(([dong, ns]) => Object.entries(ns).map(([name, e]) => ({ region, dong, name, e }))));
const of = (dong: string, name: string) => { const f = book.lookup(entries.find((x) => x.dong === dong && x.name === name)!); if (f.status !== 'confirmed') throw new Error(name); return f.address; };

describe('배포하는 같은 주소 묶음', () => {
  it('줄마다 식별번호·승인연도가 공식 단지와 같고, 근거마다 출처와 기준일이 있다', () => {
    expect(report).toHaveLength(138);
    expect(report.flatMap((g) => g.rows)).toHaveLength(293);
    for (const g of report) {
      expect(g.complexes.length).toBeGreaterThan(1);
      expect(g.result === '공동 단지 대표 지점').toBe(g.evidence !== null);
      if (g.evidence) expect(g.evidence.source).toMatch(/ 20\d\d-\d\d-\d\d$/);
      for (const r of g.rows) { if (r.id === '미확인') expect(r.name).toBe('별빛마을7단지'); else expect(g.complexes.find((c) => c.id === r.id)?.year).toBe(r.year); expect(of(g.dong, r.name).lot).toBe(g.lot); }
      expect(new Set(g.rows.map((r) => r.id)).size).toBe(g.rows.length);
    }
  });
  it('요청 사례: 공동 단지는 근거와 함께, 근거가 없거나 어긋나면 구분 불가', () => {
    for (const [dong, name, campusName] of [['와부읍덕소리', '강산마을코오롱대성', '강산마을코오롱.대성아파트'], ['와부읍덕소리', '강산마을코오롱대성107동', '강산마을코오롱.대성아파트'], ['다산동', '플루리움4,5단지', '부영그린타운'], ['영통동', '벽적골두산', '두산.우성.한신'], ['성산동', '성산시영(유원)', '성산시영아파트']]) expect(of(dong, name).shared?.campus?.name).toBe(campusName);
    expect(of('와부읍덕소리', '강산마을코오롱대성').officialName).toBe('강산마을코오롱대성(대성유니드)');
    expect(of('와부읍덕소리', '강산마을코오롱대성107동').officialName).toBe('강산마을코오롱대성(코오롱하늘채)');
    for (const [dong, name] of [['수내동', '양지마을(5단지)(한양501-514)'], ['화서동', '화서주공4단지'], ['야탑동', '장미마을(동부)'], ['은행동', '은행주공']]) { expect(of(dong, name).shared).toBeDefined(); expect(of(dong, name).shared?.campus).toBeUndefined(); }
    const [six, seven] = [of('개포동', '개포주공6단지'), of('개포동', '개포주공7단지')];
    expect(six.shared ?? seven.shared).toBeUndefined(); expect(six.point).not.toEqual(seven.point);
  });
  it('이름이 다른 공식 단지가 지번·도로명을 함께 쓰면서 표시 없이 남은 곳이 없다', () => {
    const groups = new Map<string, typeof entries>();
    for (const x of entries) if (Array.isArray(x.e) && x.e[0] && x.e[1]) { const k = [x.region, x.dong, x.e[0], x.e[1]].join('|'); groups.set(k, [...(groups.get(k) ?? []), x]); }
    const flagships = new Set(['압구정 현대']);
    const left = [...groups.values()].map((g) => g.filter((x) => Array.isArray(x.e) && !x.e[8] && !flagships.has(x.name))).filter((g) => new Set(g.map((x) => (Array.isArray(x.e) && x.e[2]) || x.name)).size > 1);
    // 남아도 되는 것은 저마다 다른 공식 좌표가 있는 곳뿐이다
    for (const g of left) expect(new Set(g.map((x) => (Array.isArray(x.e) && x.e[3] ? `${x.e[3]},${x.e[4]}` : 'none'))).size, g.map((x) => x.name).join()).toBe(g.length);
  });
});

describe('같은 주소의 위치 결과', () => {
  const geo = read('public/data/korea-sigungu.geojson') as GeoJSON.FeatureCollection;
  fillMissingRegionKeys(geo, new Set(entries.map((x) => x.region)));
  const districts = new DistrictIndex(geo);
  const hit: AddressHit = { address: '경기 남양주시 와부읍 덕소리 145-4', dongs: ['와부읍', '덕소리'], lot: '145-4', road: '', lng: 127.2195, lat: 37.5867 };
  const make = (hits: AddressHit[]) => { const geocode = vi.fn(async () => hits); const search = vi.fn(async () => []); return { geocode, search, r: new LocationResolver([{ source: 'osm', queries: (x) => [x.name], search }], districts, () => [], { book: async () => book, geocoders: [{ source: 'kakao', queries: () => ['q'], search: geocode }] }) }; };
  const go = (r: LocationResolver, region: string, dong: string, name: string) => r.resolve({ region, dong, name }, new AbortController().signal);

  it('공동 단지는 대표 지점만 주고 확정이라고 하지 않는다', async () => {
    const { r } = make([hit]);
    expect(await go(r, '경기도 남양주시', '와부읍덕소리', '강산마을코오롱대성107동')).toMatchObject({ status: 'unresolved', reason: 'shared-address', campus: { by: 'ledger', asOf: expect.stringContaining('2026-08-31'), point: { lng: 127.2195, lat: 37.5867 } } });
  });
  it('주소를 못 찾으면 대표 지점도 없다', async () => {
    const got = await go(make([]).r, '경기도 남양주시', '와부읍덕소리', '강산마을코오롱대성');
    expect(got).toMatchObject({ status: 'unresolved', reason: 'shared-address' }); expect(got).not.toHaveProperty('campus.point');
  });
  it('구분할 수 없으면 주소도 이름도 검색하지 않는다', async () => {
    const { r, geocode, search } = make([hit]);
    expect(await go(r, '경기도 성남시 분당구', '수내동', '양지마을(5단지)(한양501-514)')).toMatchObject({ status: 'unresolved', reason: 'shared-address', address: '경기도 성남시 분당구 수내동 24', names: ['양지마을(5단지)(한양515-529)', '양지마을(5단지)(한양501-514)'], proof: { ids: ['41135100006267'], rule: '이름 같음' } });
    expect(await go(r, '경기도 성남시 분당구', '수내동', '양지마을(5단지)(한양501-514)')).not.toHaveProperty('campus');
    expect(geocode).not.toHaveBeenCalled(); expect(search).not.toHaveBeenCalled();
  });
});
