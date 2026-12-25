import { describe, expect, it } from 'vitest';
import { AMENITY_KEYS, amenityLines, amenityPoints, amenityView, filterAmenities, readAmenities, type AmenityFilter, type RawPoi } from '../../src/amenities';

let n = 0;
const p = (name: string, cls: string, subclass: string, distanceM: number, id: number | undefined = ++n, lng = 127): RawPoi => ({ id, lng, lat: 37.5 + distanceM / 111320, distanceM, props: { name, class: cls, subclass } });
// 실제 타일에 있는 분류 조합
const MIXED: RawPoi[] = [
  p('홈플러스익스프레스', 'grocery', 'supermarket', 420, 1), p('오아시스마켓', 'grocery', 'supermarket', 150, 2), p('CU', 'shop', 'convenience', 60, 3), p('CU', 'shop', 'convenience', 120, 4),
  p('롯데백화점', 'grocery', 'department_store', 300, 5), p('은마상가', 'shop', 'mall', 90, 6), p('도곡시장', 'shop', 'marketplace', 500, 7), p('종로약국', 'pharmacy', 'pharmacy', 70, 8),
  p('KS병원', 'hospital', 'hospital', 610, 9), p('하나이비인후과', 'doctors', 'doctors', 80, 10), p('도곡중학교', 'school', 'school', 330, 11), p('대치', 'railway', 'subway', 380, 12), p('대치역', 'railway', 'station', 385, 13),
  p('도곡근린공원', 'park', 'park', 700, 14), p('강남도서관', 'library', 'library', 900, 15),
  p('홈플러스익스프레스', 'grocery', 'supermarket', 420, 1), // 조각 경계 중복
  p('', 'grocery', 'supermarket', 30, 16), p('하모니정육점', 'butcher', 'butcher', 40, 17), p('동네마트', 'shop', 'gift', 45, 18), p('이마트 앞', 'bus', 'bus_stop', 20, 19), p('마트약국', 'pharmacy', 'pharmacy', 200, 20), p('먼마트', 'grocery', 'supermarket', 1200.5, 21),
];
const src = readAmenities({ pois: MIXED, tiles: 4, emptyTiles: 0 }, '2026-12-20');
const names = (f: AmenityFilter) => filterAmenities(src, f).map((x) => x.name);

describe('시설 종류 거르기', () => {
  it('마트는 지도에 supermarket 으로 적힌 곳만. 이름에 마트가 있어도 짐작하지 않는다', () => {
    expect(names('mart')).toEqual(['오아시스마켓', '홈플러스익스프레스']); expect(src.unnamed.mart).toBe(1);
    expect(src.items.some((x) => ['동네마트', '하모니정육점', '이마트 앞', '먼마트'].includes(x.name))).toBe(false);
  });
  it('종류는 서로 겹치지 않고 합치면 전체다', () => {
    expect(Object.fromEntries(AMENITY_KEYS.map((k) => [k, names(k)]))).toEqual({ mart: ['오아시스마켓', '홈플러스익스프레스'], convenience: ['CU', 'CU'], school: ['도곡중학교'], rail: ['대치'], hospital: ['하나이비인후과', 'KS병원'], pharmacy: ['종로약국', '마트약국'], park: ['도곡근린공원'], mall: ['은마상가', '롯데백화점', '도곡시장'], culture: ['강남도서관'] });
    const ids = AMENITY_KEYS.flatMap((k) => filterAmenities(src, k).map((x) => x.id)); expect(new Set(ids).size).toBe(ids.length); expect([...ids].sort()).toEqual(src.items.map((x) => x.id).sort());
  });
  it('점·선·목록·개수가 같은 기록을 쓰고, 다른 종류가 하나도 없다', () => {
    for (const f of [...AMENITY_KEYS, 'all'] as AmenityFilter[]) {
      const v = amenityView(src, f), all = new Set(v.items.map((x) => x.id)), pts = amenityPoints(v.items, 7).features, lines = amenityLines({ lng: 127, lat: 37.5 }, v.near, 7).features;
      expect(pts.map((x) => x.properties!.id)).toEqual([...all]); expect(lines.map((x) => x.properties!.id)).toEqual(v.near.map((x) => x.id)); expect(v.near.every((x) => all.has(x.id))).toBe(true);
      if (f !== 'all') expect(new Set([...pts, ...lines].map((x) => x.properties!.category))).toEqual(new Set([f]));
      expect([...pts, ...lines].every((x) => x.properties!.gen === 7)).toBe(true);
      lines.forEach((l, i) => expect(l.geometry.coordinates[1]).toEqual([v.near[i].lng, v.near[i].lat]));
    }
  });
  it('마트 → 학교 → 전체로 바꿔도 원본이 그대로고, 순서와 무관하게 같은 답이다', () => {
    const before = JSON.stringify(src); for (const f of ['mart', 'school', 'all', 'mart'] as const) amenityView(src, f);
    expect(JSON.stringify(src)).toBe(before); expect(Object.isFrozen(src.items) && Object.isFrozen(src.items[0])).toBe(true);
    expect(readAmenities({ pois: [...MIXED].reverse(), tiles: 4, emptyTiles: 0 }, '2026-12-20').items.map((x) => x.id).sort()).toEqual(src.items.map((x) => x.id).sort());
  });
  it('많으면 가까운 여섯 곳만 먼저, 개수는 모두', () => {
    const v = amenityView(readAmenities({ pois: Array.from({ length: 9 }, (_, i) => p(`마트${i}`, 'grocery', 'supermarket', 900 - i * 50)), tiles: 4, emptyTiles: 0 }, null), 'mart');
    expect([v.items.length, v.near.length, v.near[0].distanceM]).toEqual([9, 6, 500]);
  });
});

describe('자료가 없거나 일부일 때', () => {
  const at = (pois: RawPoi[], emptyTiles = 0) => amenityView(readAmenities({ pois, tiles: 4, emptyTiles }, null), 'mart');
  it('못 받음·빈 자료·일부 빈 조각은 모름, 다 읽었는데 없으면 기록 없음', () => {
    expect(amenityView(null, 'mart')).toMatchObject({ state: 'unknown', items: [], near: [] }); expect(at([]).state).toBe('unknown');
    expect(at([p('공원', 'park', 'park', 10)], 1).state).toBe('unknown'); expect(at([p('공원', 'park', 'park', 10)]).state).toBe('none'); expect(at([p('가마트', 'grocery', 'supermarket', 10)], 1).state).toBe('found');
  });
  it('이름 없는 기록만 있으면 세지 않고 몇 곳인지 남긴다', () => expect(at([p('', 'grocery', 'supermarket', 10)])).toMatchObject({ state: 'none', unnamed: 1 }));
});

it('같은 이름이라도 편의점은 길 건너를 다른 곳으로, 마트는 두 번 적힌 한 곳으로 본다', () => {
  const s = readAmenities({ pois: [p('GS25', 'shop', 'convenience', 100), p('GS25', 'shop', 'convenience', 110), p('GS25', 'shop', 'convenience', 160), p('이마트', 'grocery', 'supermarket', 100), p('이마트', 'grocery', 'supermarket', 160)], tiles: 1, emptyTiles: 0 }, null);
  expect([filterAmenities(s, 'convenience').length, filterAmenities(s, 'mart').length]).toEqual([2, 1]);
});

it('번호는 타일의 것을 쓰고, 없으면 자리와 이름으로 언제나 같게 만든다', () => {
  expect(filterAmenities(src, 'mart')[0].id).toBe('osm:2');
  const one = () => readAmenities({ pois: [{ ...p('가', 'park', 'park', 10), id: undefined }], tiles: 1, emptyTiles: 0 }, null).items[0].id; expect(one()).toBe(one()); expect(one()).toMatch(/^park:127\.000000,/);
  expect([src.version, src.asof, src.radiusM, src.read]).toEqual([1, '2026-12-20', 1200, MIXED.length]);
});
