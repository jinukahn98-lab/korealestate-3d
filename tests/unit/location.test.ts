import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DistrictIndex, fillMissingRegionKeys, findInvalidCoordinates } from '../../src/districts';
import {
  LocationResolver, dongMatches, normalizeName, pickLocation,
  type Candidate, type LocationProvider, type LocationTarget,
} from '../../src/locationResolver';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8'));
const geo = read('korea-sigungu.geojson') as GeoJSON.FeatureCollection;
const apts = (read('sudogwon-apts.json').rows as (string | number)[][]).map((r, i) => ({
  id: String(i), name: String(r[0]), region: String(r[1]), dong: String(r[2]), lng: Number(r[3]), lat: Number(r[4]),
}));
const originalKeys = new Set(geo.features.map((f) => f.properties?.region).filter(Boolean));
fillMissingRegionKeys(geo, new Set(apts.map((a) => a.region)));
const districts = new DistrictIndex(geo);

const SUSEO = { region: '서울특별시 강남구', dong: '수서동', name: '신동아' };
const ORYU = { region: '인천광역시 계양구', dong: '오류동', name: '신동아' };
// 2026-12-24 카카오 장소 검색에서 확인한 응답
const place = (name: string, address: string, lng: number, lat: number, isHousing = true): Candidate => ({
  name, address, lng, lat, isHousing, dongs: address.split(' ').filter((w) => /(동|읍|면|리|가)$/.test(w)),
});
const suseoHit = place('신동아아파트', '서울 강남구 수서동 736', 127.0980084, 37.4864972);
const oryuHit = place('신동아아파트', '인천 계양구 오류동 180', 126.7333654, 37.5804003);

describe('QA 가 찾은 좌표 문제', () => {
  it('경계 키가 비어 있던 1,143곳을 모두 매칭한다', () => {
    expect(apts.filter((a) => !originalKeys.has(a.region))).toHaveLength(1143);
    expect(apts.filter((a) => !districts.has(a.region))).toHaveLength(0);
  });

  it('원래 매칭되던 12,331곳 중 경계 밖 137곳을 잡아낸다', () => {
    const matched = apts.filter((a) => originalKeys.has(a.region));
    expect(matched).toHaveLength(12331);
    expect(matched.filter((a) => !districts.contains(a.region, a.lng, a.lat))).toHaveLength(137);
  });

  it('좌표를 공유하는 신동아 24곳을 모두 지도 점에서 뺀다', async () => {
    const shared = apts.filter((a) => a.lng === 127.09801 && a.lat === 37.4865);
    expect(shared).toHaveLength(24);
    const invalid = await findInvalidCoordinates(apts, districts);
    expect(shared.every((a) => invalid.has(a.id))).toBe(true);
    for (const a of apts) if (!invalid.has(a.id)) expect(districts.contains(a.region, a.lng, a.lat)).toBe(true);
  });
});

describe('위치 고르기', () => {
  it('수서동과 오류동 신동아를 각각 자기 위치로 고른다', () => {
    const all = [suseoHit, oryuHit];
    expect(pickLocation(SUSEO, all, districts)).toMatchObject({ candidate: suseoHit, match: 'exact' });
    expect(pickLocation(ORYU, all, districts)).toMatchObject({ candidate: oryuHit, match: 'exact' });
  });

  it('구는 같아도 동이 다른 동명 단지는 거부한다', () => {
    const cheongdam = place('신동아아파트', '서울 강남구 청담동 1', 127.05875, 37.52295);
    expect(pickLocation(SUSEO, [cheongdam], districts)).toBe('not-found');
  });

  it('주소 글자가 맞아도 좌표가 시군구 밖이면 거부한다', () => {
    expect(pickLocation(ORYU, [{ ...oryuHit, lng: 127.09801, lat: 37.4865 }], districts)).toBe('not-found');
  });

  it('정류장·상가처럼 주거시설이 아닌 결과는 거부한다', () => {
    expect(pickLocation(SUSEO, [{ ...suseoHit, isHousing: false }], districts)).toBe('not-found');
  });

  it('같은 동에 멀리 떨어진 동명 단지가 둘이면 확정하지 않는다', () => {
    expect(pickLocation(SUSEO, [suseoHit, { ...suseoHit, lat: suseoHit.lat + 0.005 }], districts)).toBe('ambiguous');
  });

  it('은마는 한보은마로 부분 일치하고, 그 이름이 같은 동 다른 단지면 거부한다', () => {
    const t = { region: '서울특별시 강남구', dong: '대치동', name: '은마' };
    const hanbo = place('한보은마아파트', '서울 강남구 대치동 316', 127.06531, 37.49754);
    expect(pickLocation(t, [hanbo], districts)).toMatchObject({ match: 'partial' });
    expect(pickLocation(t, [hanbo], districts, ['한보은마'])).toBe('not-found');
    // 같은 동의 단지 이름을 아직 모르면 부분 일치로 확정하지 않는다
    expect(pickLocation(t, [hanbo], districts, null)).toBe('not-found');
    expect(pickLocation(t, [hanbo, { ...hanbo, name: '은마아파트' }], districts)).toMatchObject({ match: 'exact' });
  });

  it('이름과 동 표기를 맞춘다', () => {
    expect(normalizeName('한가람(세경)')).toBe('한가람세경');
    expect(normalizeName('상계주공9(고층)')).toBe(normalizeName('상계주공9단지아파트'));
    expect(normalizeName('현대3차')).not.toBe(normalizeName('현대'));
    expect(dongMatches('가락동', ['가락1동'])).toBe(true);
    expect(dongMatches('화도읍묵현리', ['화도읍', '묵현리'])).toBe(true);
    expect(dongMatches('화도읍묵현리', ['화도읍', '창현리'])).toBe(false);
    expect(dongMatches('오류동', ['장기동'])).toBe(false);
  });
});

describe('LocationResolver', () => {
  const provider = (search: LocationProvider['search'], source: 'kakao' | 'osm' = 'kakao'): LocationProvider => ({
    source, search, queries: (t: LocationTarget) => [t.name],
  });
  const live = () => new AbortController().signal;

  it('첫 검색이 실패해도 다음 검색에서 확정한다', async () => {
    const r = new LocationResolver(
      [provider(async () => { throw new Error('down'); }), provider(async () => [oryuHit], 'osm')], districts);
    expect(await r.resolve(ORYU, live())).toMatchObject({ status: 'resolved', source: 'osm', lng: oryuHit.lng });
  });

  it('통신 실패는 미확인으로 굳히지 않고 다시 시도한다', async () => {
    const search = vi.fn<LocationProvider['search']>().mockRejectedValueOnce(new Error('down')).mockResolvedValue([oryuHit]);
    const r = new LocationResolver([provider(search)], districts);
    expect(await r.resolve(ORYU, live())).toEqual({ status: 'error' });
    expect(await r.resolve(ORYU, live())).toMatchObject({ status: 'resolved' });
    await r.resolve(ORYU, live());
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('맞는 결과가 없으면 미확인이다', async () => {
    const r = new LocationResolver([provider(async () => [suseoHit])], districts);
    expect(await r.resolve(ORYU, live())).toEqual({ status: 'unresolved', reason: 'not-found' });
  });

  it('중단된 요청의 결과는 쓰지도 기억하지도 않는다', async () => {
    const ctl = new AbortController();
    const search = vi.fn<LocationProvider['search']>().mockImplementationOnce(async () => { ctl.abort(); return [oryuHit]; }).mockResolvedValue([oryuHit]);
    const r = new LocationResolver([provider(search)], districts);
    expect(await r.resolve(ORYU, ctl.signal)).toEqual({ status: 'error' });
    expect(await r.resolve(ORYU, live())).toMatchObject({ status: 'resolved' });
  });
});
