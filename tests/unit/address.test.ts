import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AddressBook, type AddressBookData } from '../../src/addressBook';
import { DistrictIndex, fillMissingRegionKeys } from '../../src/districts';
import { LocationResolver, pickAddress, type AddressGeocoder, type AddressHit, type ConfirmedLocation, type LocationProvider } from '../../src/locationResolver';
import { browserLocationStore } from '../../src/locationStore';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8'));
const geo = read('korea-sigungu.geojson') as GeoJSON.FeatureCollection;
const rows = read('sudogwon-apts.json').rows as (string | number)[][];
fillMissingRegionKeys(geo, new Set(rows.map((r) => String(r[1]))));
const districts = new DistrictIndex(geo);
const data = read('apt-addresses.json') as AddressBookData & { counts: Record<string, number> };
const book = new AddressBook(data);
const target = (r: (string | number)[]) => ({ name: String(r[0]), region: String(r[1]), dong: String(r[2]) });
const live = () => new AbortController().signal;
// 주소 → 좌표 검색을 시험할 때는 공식 좌표를 뺀 주소록을 쓴다.
const noPoints = new AddressBook({ ...data, pointSource: -1, regions: { [`서울특별시 강남구`]: { 수서동: { 신동아: ['736', '광평로47길 17'] } }, '경기도 안양시 동안구': data.regions['경기도 안양시 동안구'] } });

const SUSEO = { region: '서울특별시 강남구', dong: '수서동', name: '신동아' };
const LOT = { lot: '736', road: '광평로47길 17', officialName: '신동아', source: { name: '공식', date: '2026-08-31' } };
const hit = (over: Partial<AddressHit> = {}): AddressHit => ({
  address: '서울 강남구 수서동 736', dongs: ['수서동'], lot: '736', road: '', lng: 127.0980084, lat: 37.4864972, ...over,
});

describe('공식 주소록', () => {
  it('건수가 자료와 맞고, 거래 상위 20곳은 모두 주소가 있다', () => {
    const got = rows.map((r) => book.lookup(target(r)).status);
    expect(got.filter((s) => s === 'confirmed')).toHaveLength(data.counts.address);
    expect(got.filter((s) => s === 'same-name')).toHaveLength(data.counts.sameName + data.counts.mixed);
    const top = [...rows].sort((a, b) => Number(b[10]) - Number(a[10])).slice(0, 20);
    expect(top.filter((r) => book.lookup(target(r)).status !== 'confirmed')).toEqual([]);
  });

  it('좌표를 공유하던 신동아 24곳 중 23곳이 서로 다른 주소를 갖고, 없는 곳은 지어내지 않는다', () => {
    const shared = rows.filter((r) => r[3] === 127.09801 && r[4] === 37.4865).map(target);
    expect(shared).toHaveLength(24);
    const lots = shared.flatMap((t) => { const f = book.lookup(t); return f.status === 'confirmed' ? [`${t.region} ${t.dong} ${f.address.lot}`] : []; });
    expect(new Set(lots).size).toBe(23);
    expect(shared.filter((t) => book.lookup(t).status === 'not-listed').map((t) => t.dong)).toEqual(['방배동']);
  });

  it('짧은 이름·괄호 이름·같은 이름 여러 곳', () => {
    const at = (region: string, dong: string, name: string) => book.lookup({ region, dong, name });
    expect(at('서울특별시 관악구', '봉천동', '탑')).toMatchObject({ address: { lot: '1672-10' } });
    expect(at('서울특별시 관악구', '봉천동', '관악드림(동아)')).toMatchObject({ address: { lot: '1712' } });
    expect(at('경기도 안양시 동안구', '관양동', '공작아파트')).toEqual({ status: 'same-name', count: 3 });
    expect(at('서울특별시 관악구', '봉천동', 'constructor')).toEqual({ status: 'not-listed' });
  });
});

describe('공식 좌표', () => {
  const all = Object.entries(data.regions).flatMap(([region, ds]) => Object.entries(ds).flatMap(([dong, ns]) => Object.keys(ns).map((name) => ({ region, dong, name }))));
  const points = all.flatMap((t) => { const f = book.lookup(t); return f.status === 'confirmed' && f.address.point ? [{ t, ...f.address.point }] : []; });

  it('서울에만 있고, 모두 해당 구 경계 안이다', () => {
    expect(points.length).toBeGreaterThan(2000);
    expect(points.filter((p) => !p.t.region.startsWith('서울특별시') || !districts.contains(p.t.region, p.lng, p.lat))).toEqual([]);
    expect(new Set(points.map((p) => p.source.name))).toEqual(new Set(['서울시 공동주택 아파트 정보']));
  });

  it('검색 없이 확정하고, 경계를 벗어난 좌표는 쓰지 않고 주소로 다시 찾는다', async () => {
    const search = vi.fn<AddressGeocoder['search']>().mockResolvedValue([hit()]);
    const run = (b: AddressBook) => new LocationResolver([], districts, () => [], { book: async () => b, geocoders: [{ source: 'kakao', queries: () => ['q'], search }] }).resolve(SUSEO, live());
    expect(await run(book)).toMatchObject({ status: 'resolved', source: 'official', basis: 'official', pointFrom: '서울시 공동주택 아파트 정보 2026-12-24' });
    expect(search).not.toHaveBeenCalled();
    const wrong = new AddressBook({ ...data, regions: { '서울특별시 강남구': { 수서동: { 신동아: ['736', '광평로47길 17', 0, 126.73, 37.58] } } } });
    expect(await run(wrong)).toMatchObject({ source: 'kakao', lng: 127.0980084 });
  });

  it('지자체 목록에서만 찾은 단지는 그 출처를 밝힌다', () => {
    expect(book.lookup({ region: '서울특별시 강동구', dong: '둔촌동', name: '올림픽파크포레온' })).toMatchObject({ address: { source: { name: '서울시 공동주택 아파트 정보' } } });
    expect(book.lookup({ region: '인천광역시 부평구', dong: '삼산동', name: '대보' })).toMatchObject({ address: { lot: '191', source: { name: '인천 부평구 아파트 현황' } } });
  });
});

describe('주소 좌표 확인', () => {
  const pick = (...h: AddressHit[]) => pickAddress(SUSEO, LOT, h, districts);
  it('지번이나 도로명이 똑같고 경계 안일 때만 받는다', () => {
    expect(pick(hit({ lot: '737' }), hit())).toMatchObject({ lot: '736' });
    expect(pick(hit({ lot: '', road: '광평로47길 17', dongs: [] }))).not.toBeNull();
    expect(pickAddress(SUSEO, { ...LOT, lot: '' }, [hit({ lot: '', road: '광평로47길 17', dongs: [] })], districts)).toBeNull();
    expect(pick(hit({ lot: '736-1' }))).toBeNull();
    expect(pick(hit({ dongs: ['일원동'] }))).toBeNull();
    expect(pick(hit({ dongs: [] }))).toBeNull();
    expect(pick(hit({ lot: '', road: '' }))).toBeNull();
    expect(pick(hit({ lng: 126.7333654, lat: 37.5804003 }))).toBeNull();
    expect(pick(hit(), hit({ lng: 127.09, lat: 37.4865 }))).toBeNull();
  });
});

describe('공식 주소로 확정하기', () => {
  const geocoder = (search: AddressGeocoder['search']): AddressGeocoder => ({ source: 'kakao', queries: (_, a) => [a.lot], search });
  const byName = () => vi.fn<LocationProvider['search']>().mockResolvedValue([]);
  const make = (search: AddressGeocoder['search'], name = byName()) =>
    new LocationResolver([{ source: 'osm', queries: (t) => [t.name], search: name }], districts, () => [], { book: async () => noPoints, geocoders: [geocoder(search)] });

  it('출처·기준일을 남기고, 이름 검색은 하지 않는다', async () => {
    const name = byName();
    expect(await make(async () => [hit()], name).resolve(SUSEO, live())).toMatchObject({
      status: 'resolved', basis: 'official', asOf: '한국부동산원 공동주택 단지 식별정보 2026-08-31', address: '서울특별시 강남구 수서동 736', lng: 127.0980084,
    });
    expect(name).not.toHaveBeenCalled();
  });

  it('지번을 나눠 쓰는 단지는 지번만 같은 결과를 받지 않고 도로명이 같은 곳으로만 정한다', async () => {
    const at = { region: '서울특별시 강남구', dong: '개포동', name: '삼익대청아파트' };
    const queries = vi.fn<AddressGeocoder['queries']>((t, a) => [a.lot ? `${t.dong} ${a.lot}` : a.road]);
    const near = hit({ address: '서울 강남구 개포동 12', dongs: ['개포동'], lot: '12', road: '개포로109길 9', lng: 127.0755, lat: 37.4946 });
    const mine = { ...near, road: '개포로109길 21', lng: 127.0785 };
    const store = { get: vi.fn(() => null), set: vi.fn() };
    const run = (hits: AddressHit[]) => new LocationResolver([], districts, () => [], { book: async () => book, geocoders: [{ source: 'kakao', queries, search: async () => hits }], store }).resolve(at, live());
    expect(await run([near])).toMatchObject({ status: 'unresolved', reason: 'no-coordinate', address: '서울특별시 강남구 개포동 12' });
    expect(await run([{ ...near, road: '' }])).toMatchObject({ status: 'unresolved' });
    expect(store.set).not.toHaveBeenCalled();
    expect(await run([near, mine])).toMatchObject({ status: 'resolved', lng: 127.0785, address: '서울특별시 강남구 개포동 12' });
    expect(queries.mock.calls.every(([, a]) => a.lot === '')).toBe(true);
    // 예전에 지번으로 찾아 보관한 좌표와 열쇠가 다르다.
    expect(store.get).toHaveBeenCalledWith(expect.any(String), '서울특별시 강남구 개포동 12|개포로109길 21|road');
  });

  it('같은 이름이 여러 곳이면 어떤 검색도 하지 않는다', async () => {
    const geo = vi.fn<AddressGeocoder['search']>(), name = byName();
    const r = make(geo, name);
    expect(await r.resolve({ region: '경기도 안양시 동안구', dong: '관양동', name: '공작아파트' }, live())).toEqual({ status: 'unresolved', reason: 'same-name', count: 3 });
    expect(geo).not.toHaveBeenCalled();
    expect(name).not.toHaveBeenCalled();
  });

  it('좌표를 못 찾으면 주소만 알려 주고, 다시 시도하면 새로 찾는다', async () => {
    const search = vi.fn<AddressGeocoder['search']>().mockResolvedValueOnce([]).mockResolvedValue([hit()]);
    const r = make(search);
    const miss = { status: 'unresolved', reason: 'no-coordinate', address: '서울특별시 강남구 수서동 736' };
    expect(await r.resolve(SUSEO, live())).toMatchObject(miss);
    expect(await r.resolve(SUSEO, live())).toMatchObject(miss);
    expect(search).toHaveBeenCalledTimes(1);
    r.forget(SUSEO);
    expect(await r.resolve(SUSEO, live())).toMatchObject({ status: 'resolved' });
  });

  it('앞 검색이 실패해 대신 쓴 좌표는 보관하지 않는다', async () => {
    const store = { get: () => null, set: vi.fn() };
    const down = geocoder(async () => { throw new Error('down'); }), up = geocoder(async () => [hit()]);
    const run = (geocoders: AddressGeocoder[]) => new LocationResolver([], districts, () => [], { book: async () => noPoints, geocoders, store }).resolve(SUSEO, live());
    expect(await run([down, up])).toMatchObject({ status: 'resolved' });
    expect(store.set).not.toHaveBeenCalled();
    await run([up]);
    expect(store.set).toHaveBeenCalledTimes(1);
  });

  it('통신 실패는 미확인으로 굳히지 않는다', async () => {
    const r = make(vi.fn<AddressGeocoder['search']>().mockRejectedValueOnce(new Error('down')).mockResolvedValue([hit()]));
    expect(await r.resolve(SUSEO, live())).toEqual({ status: 'error' });
    expect(await r.resolve(SUSEO, live())).toMatchObject({ status: 'resolved' });
  });
});

describe('확정 좌표 보관', () => {
  const loc: ConfirmedLocation = { status: 'resolved', lng: 127.098, lat: 37.4865, source: 'kakao', placeName: '신동아', address: 'a', match: 'exact', basis: 'official' };
  it('공식 주소로 확정된 것만, 30일 동안, 주소가 같을 때만 쓴다', () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v) });
    let now = 1e12, inside = true;
    const s = browserLocationStore(() => inside, () => now);
    s.set('n', 'a', { ...loc, basis: 'name' });
    expect(s.get('n', 'a')).toBeNull();
    s.set('k', 'a', loc);
    expect(s.get('k', 'a')).toEqual(loc);
    expect(s.get('k', 'b')).toBeNull();
    inside = false;
    expect(s.get('k', 'a')).toBeNull();
    inside = true;
    now += 31 * 24 * 3600 * 1000;
    expect(s.get('k', 'a')).toBeNull();
    mem.set('kre3d.confirmed-locations.v1', '{깨짐');
    expect(s.get('k', 'a')).toBeNull();
    vi.unstubAllGlobals();
  });
});
