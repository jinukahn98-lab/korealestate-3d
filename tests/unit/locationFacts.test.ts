import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tileDate } from '../../src/amenityTiles';
import { filterAmenities, readAmenities, stationKey, type AmenityCategory, type RawPoi } from '../../src/amenities';
import { classifySchool, type NearbyAnalysis } from '../../src/geoAnalysis';
import { locationFacts, nearestSchool, reach } from '../../src/locationFacts';

type Poi = RawPoi;
const of = (a: NearbyAnalysis, k: AmenityCategory) => filterAmenities(a.amenities, k);
const poi = (name: string, cls: string, distanceM: number, over: Record<string, unknown> = {}, lat = 37.5): Poi => ({ lng: 127, lat: lat + distanceM / 111320, distanceM, props: { name, class: cls, ...over } });
const analysis = (pois: Poi[], read = pois.length): NearbyAnalysis => ({ status: 'ready', location: null, nearestJobs: [], amenities: { ...readAmenities({ pois, tiles: 4, emptyTiles: 0 }, '2026-12-20'), read } });
const SM = { subclass: 'supermarket' };
const fact = (a: NearbyAnalysis, key: string) => locationFacts(a).find((f) => f.key === key)!;
const school = (n: string, d: number, cls = 'school') => poi(n, cls, d);

describe('초등학교', () => {
  it('더 가까운 유치원·중학교가 있어도 가장 가까운 초등학교를 적는다', () => {
    const a = analysis([school('새싹유치원', 50, 'kindergarten'), school('대곡초등학교병설유치원', 80), school('대치중학교', 120), school('먼초등학교', 480), school('대곡초등학교', 290)]);
    expect(nearestSchool(of(a, 'school'), 'elementary')).toMatchObject({ name: '대곡초등학교', distanceM: 290 });
    expect(fact(a, 'elementary')).toMatchObject({ state: 'found', value: '대곡초등학교 290m', detail: '직선 300m 안 · 500m 안 최소 2곳 · 1.2km 안 최소 2곳' });
    expect(classifySchool('대곡초등학교병설유치원', 'school', '').level).toBe('kindergarten');
  });
  it('유치원만 있으면 초등학교는 기록 없음이다', () => expect(fact(analysis([school('새싹유치원', 50, 'kindergarten')]), 'elementary')).toMatchObject({ state: 'none', value: '지도 기록 없음' }));
  it('300m 와 500m 를 조금도 넘기지 않는다', () => {
    const at = (d: number) => fact(analysis([school('가초등학교', d)]), 'elementary');
    expect([299.9, 300, 300.01, 330, 500, 500.01, 550].map((d) => at(d).detail.split(' · ')[0])).toEqual(['직선 300m 안', '직선 300m 안', '직선 300m 밖, 500m 안', '직선 300m 밖, 500m 안', '직선 300m 밖, 500m 안', '직선 500m 밖', '직선 500m 밖']);
    expect(at(300.01).value).toBe('가초등학교 301m'); expect(at(500.01).detail).toContain('500m 안 지도 기록 없음'); expect(reach(300)).toBe('직선 300m 안');
  });
  it('12곳 넘게 있어도 초등학교를 잃지 않고 모두 센다', () => {
    const a = analysis([...Array.from({ length: 15 }, (_, i) => school(`유치원${i}유치원`, 100 + i, 'kindergarten')), school('가초등학교', 700)]);
    expect(fact(a, 'elementary').value).toBe('가초등학교 700m'); expect(of(a, 'school').length).toBe(16);
  });
  it('급을 모르는 학교는 초등학교로 세지 않고 뺐다고 적는다', () => expect(fact(analysis([school('무지개학교', 100)]), 'elementary')).toMatchObject({ state: 'none', detail: expect.stringContaining('급을 모르는 학교 1곳') }));
});

describe('자료가 비었거나 일부일 때', () => {
  const keys = ['rail', 'elementary', 'middle', 'high', 'park', 'retail', 'hospital', 'culture'];
  it('읽은 기록이 하나도 없으면 없음이 아니라 알 수 없음이고 숫자가 없다', () => {
    const a = analysis([]);
    for (const k of keys) { const f = fact(a, k); expect(f).toMatchObject({ state: 'unknown', value: '알 수 없음' }); expect(f.value + f.detail).not.toMatch(/\d/); }
    expect(fact({ ...a, amenities: null }, 'rail').state).toBe('unknown'); expect(fact(a, 'job').state).toBe('unknown');
  });
  it('다른 기록은 있는데 그 종류만 없으면 기록 없음이고, 실제로 없다고 하지 않는다', () => {
    const a = analysis([poi('한티근린공원', 'park', 200)], 40);
    expect(fact(a, 'park')).toMatchObject({ state: 'found', value: '한티근린공원 200m' });
    for (const k of keys.filter((x) => x !== 'park')) expect(fact(a, k)).toMatchObject({ state: 'none', detail: expect.stringContaining('없다고 확인한 것은 아님') });
  });
  it('조각 일부가 비어 오면 없는 종류는 알 수 없음, 있는 종류는 빠졌을 수 있다고 적는다', () => {
    const full = analysis([poi('한티근린공원', 'park', 200)]), a = { ...full, amenities: { ...full.amenities!, emptyTiles: 1 } };
    expect(fact(a, 'rail')).toMatchObject({ state: 'unknown', detail: '둘레 지도 조각 4장 중 1장이 비어 있음' });
    expect(fact(a, 'park')).toMatchObject({ state: 'found', detail: expect.stringContaining('더 가까운 곳이 빠졌을 수 있음') });
    const far = analysis([poi('먼공원', 'park', 900)]); expect(fact({ ...far, amenities: { ...far.amenities!, emptyTiles: 1 } }, 'park').detail).toMatch(/^500m 안 알 수 없음 · 1\.2km 안 최소 1곳/);
    for (const f of locationFacts(a)) expect(f.detail).not.toMatch(/안 \d+곳/);
  });
  it('이름 없는 기록은 세지 않고 몇 곳인지 적는다', () => expect(fact(analysis([poi('', 'park', 90), poi('', 'park', 95)]), 'park')).toMatchObject({ state: 'none', detail: expect.stringContaining('이름 없는 기록 2곳') }));
  it('업무지구가 가까워도 역 자료를 만들지 않는다', () => {
    const a = { ...analysis([poi('가공원', 'park', 100)]), nearestJobs: [{ hub: { id: 'x', name: 'x', short: '강남', lng: 0, lat: 0, tier: 1 as const, note: '' }, distanceKm: 0.5 }] };
    expect(fact(a, 'rail').state).toBe('none'); expect(fact(a, 'job')).toMatchObject({ value: '강남 0.5km', detail: expect.stringContaining('통근 시간이 아님') });
  });
});

describe('겹친 기록', () => {
  it('같은 역은 노선·표기가 달라도 한 곳, 버스 정류장과 출입구는 역이 아니다', () => {
    expect(['대치', '대치역', '대치역(3호선)', '대치역 3호선'].map(stationKey)).toEqual(Array(4).fill('대치')); expect(stationKey('역삼역')).toBe('역삼');
    const a = analysis([poi('대치역', 'bus', 40, { subclass: 'bus_stop', agg_stop: 1 }), poi('대치역', 'entrance', 60, { subclass: 'subway_entrance' }), poi('대치', 'railway', 378.2, { subclass: 'station' }), poi('대치역(3호선)', 'railway', 390, { subclass: 'subway' }), poi('한티역', 'railway', 800, { subclass: 'station' })]);
    expect(of(a, 'rail').map((s) => [s.name, s.distanceM])).toEqual([['대치', 379], ['한티역', 800]]); expect(fact(a, 'rail').detail).toBe('500m 안 최소 1곳 · 1.2km 안 최소 2곳');
  });
  it('조각 경계에 두 번 실린 가게는 한 곳, 멀리 떨어진 같은 이름은 두 곳', () => expect(of(analysis([poi('마트', 'grocery', 100, SM), poi('마트', 'grocery', 101, SM), poi('마트', 'grocery', 900, SM)]), 'mart').length).toBe(2));
  it('1.2km 밖은 세지 않는다', () => expect(of(analysis([poi('가', 'park', 1200), poi('나', 'park', 1200.1)]), 'park').length).toBe(1));
});

it('점수·등급 계산이 소스에 남아 있지 않다', () => {
  const dir = new URL('../../src/', import.meta.url), all = readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  expect(all).not.toMatch(/computeLocationScores|evaluateComplex|hasElementary300m|초품아|학세권|슬세권|의세권|공세권|더블역세권|상품성/);
  expect(tileDate('https://tiles.openfreemap.org/planet/20261220_080001_pt/{z}/{x}/{y}.pbf')).toBe('2026-12-20'); expect(tileDate('https://x/{z}/{x}/{y}.pbf')).toBeNull();
});
