/**
 * 단지 주변 시설의 분류와 거르기. 화면·지도·통신과 무관한 순수 계산이다.
 * 분류는 지도 타일에 적힌 class/subclass 만 본다. 이름으로 종류를 짐작하지 않고, 모르는 종류는 싣지 않는다.
 * 지도의 점·이름·선과 목록·개수는 모두 amenityView 하나의 결과를 쓴다.
 */
import { AMENITY_META, classifySchool, distanceMeters, estimateWalkMin, NEARBY_RADIUS_M, schoolLevelColor, type SchoolLevel } from './geoAnalysis';

/** 단추 차례와 같다 */
export const AMENITY_KEYS = ['mart', 'convenience', 'school', 'rail', 'hospital', 'pharmacy', 'park', 'mall', 'culture'] as const;
export type AmenityCategory = (typeof AMENITY_KEYS)[number];
export type AmenityFilter = AmenityCategory | 'all';

export interface NearbyAmenity {
  /** 지도 타일 기록의 고유 번호. 번호가 없으면 종류·좌표·이름으로 만든다 */
  readonly id: string;
  readonly name: string;
  readonly category: AmenityCategory;
  readonly schoolLevel?: SchoolLevel;
  readonly levelLabel: string;
  readonly color: string;
  readonly lng: number;
  readonly lat: number;
  readonly distanceM: number;
  readonly walkMin: number;
}

export interface AmenitySource {
  /** 형식이 바뀌면 올린다 */
  readonly version: 1;
  readonly provider: 'OpenStreetMap · OpenFreeMap';
  readonly layer: 'poi z14';
  /** 지도 자료를 만든 날. 모르면 null */
  readonly asof: string | null;
  readonly radiusM: number;
  /** 읽은 지도 기록 수, 조각 수, 내용이 비어 온 조각 수 */
  readonly read: number;
  readonly tiles: number;
  readonly emptyTiles: number;
  /** 종류는 맞지만 이름이 없어 뺀 기록 */
  readonly unnamed: Readonly<Record<AmenityCategory, number>>;
  /** 가까운 순 */
  readonly items: readonly NearbyAmenity[];
}

export interface RawPoi { id?: number | string; lng: number; lat: number; distanceM: number; props: Record<string, unknown> }

/** 지도에 적힌 분류 하나를 종류 하나로. 어느 것에도 맞지 않으면 null */
export function categoryOf(cls: string, sub: string, name: string, props: Record<string, unknown> = {}): AmenityCategory | null {
  // 이름이 '…역'인 버스 정류장과 역 출입구는 역이 아니다
  const bus = cls === 'bus' || sub.startsWith('bus_') || cls === 'entrance' || sub.endsWith('_entrance');
  if (!bus && (['rail', 'railway', 'subway', 'tram'].includes(cls) || ['subway', 'station', 'light_rail', 'halt'].includes(sub) || (props.agg_stop != null && name.endsWith('역')))) return 'rail';
  if (['school', 'college', 'kindergarten', 'university'].includes(cls) && !/학원|혁신파크|교습소|공부방/.test(name)) return 'school';
  if (['hospital', 'doctors'].includes(cls) || ['hospital', 'clinic'].includes(sub)) return 'hospital';
  if (['park', 'garden'].includes(cls) || ['park', 'garden'].includes(sub)) return 'park';
  if (sub === 'supermarket') return 'mart';
  if (sub === 'convenience') return 'convenience';
  if (sub === 'pharmacy') return 'pharmacy';
  if (['department_store', 'mall', 'marketplace'].includes(sub)) return 'mall';
  return ['library', 'museum', 'theatre', 'cinema', 'stadium', 'attraction'].includes(cls) ? 'culture' : null;
}

/** 노선마다 따로 적힌 같은 역을 하나로 본다: '대치', '대치역', '대치역(3호선)' */
export const stationKey = (name: string): string => name.replace(/\(.*?\)|\[.*?\]/g, '').replace(/(수도권|서울)?\s*(지하철\s*)?\d+호선/g, '').replace(/\s+/g, '').replace(/역$/, '');

/** 이름이 같고 이만큼 가까운 기록은 한 곳을 두 번 적은 것으로 본다. 체인점은 길 건너에 같은 이름이 있을 수 있어 짧게 잡는다 */
const samePlaceM = (c: AmenityCategory): number => (c === 'convenience' || c === 'pharmacy' ? 30 : 200);

/** 지도 기록을 나눈다. 거리는 올림한 m 라서 '300m 안'이 300.4m 를 포함하지 않는다. */
export function readAmenities(around: { pois: readonly RawPoi[]; tiles: number; emptyTiles: number }, asof: string | null): AmenitySource {
  const items: NearbyAmenity[] = [], seen = new Set<string>();
  const unnamed = Object.fromEntries(AMENITY_KEYS.map((k) => [k, 0])) as Record<AmenityCategory, number>;
  for (const { id: raw, lng, lat, distanceM: d, props } of [...around.pois].sort((a, b) => a.distanceM - b.distanceM)) {
    if (d > NEARBY_RADIUS_M) continue;
    const cls = String(props.class || ''), sub = String(props.subclass || ''), name = String(props['name:ko'] || props.name || '').trim();
    const category = categoryOf(cls, sub, name, props);
    if (!category) continue;
    const id = raw != null && raw !== 0 ? `osm:${raw}` : `${category}:${lng.toFixed(6)},${lat.toFixed(6)}:${name}`;
    // 조각 경계에 걸친 기록은 두 조각에 똑같이 실린다
    if (seen.has(id)) continue;
    seen.add(id);
    if (!name) { unnamed[category]++; continue; }
    const key = category === 'rail' ? stationKey(name) : name;
    if (items.some((x) => x.category === category && (category === 'rail' ? stationKey(x.name) === key : x.name === key && distanceMeters(x.lat, x.lng, lat, lng) <= samePlaceM(category)))) continue;
    const distanceM = Math.ceil(d), school = category === 'school' ? classifySchool(name, cls, sub) : null;
    items.push(Object.freeze({
      id, name, category, lng, lat, distanceM, walkMin: estimateWalkMin(distanceM),
      ...(school ? { schoolLevel: school.level } : {}),
      levelLabel: school?.label ?? AMENITY_META[category].label,
      color: school ? schoolLevelColor(school.level) : AMENITY_META[category].color,
    }));
  }
  return Object.freeze({ version: 1, provider: 'OpenStreetMap · OpenFreeMap', layer: 'poi z14', asof, radiusM: NEARBY_RADIUS_M, read: around.pois.length, tiles: around.tiles, emptyTiles: around.emptyTiles, unnamed: Object.freeze(unnamed), items: Object.freeze(items) });
}

export const filterAmenities = (source: AmenitySource | null, filter: AmenityFilter): readonly NearbyAmenity[] =>
  !source ? [] : filter === 'all' ? source.items : source.items.filter((x) => x.category === filter);

/** 전체를 볼 때 종류마다 섞는 수 */
const MIX: Record<AmenityCategory, number> = { mart: 2, convenience: 1, school: 3, rail: 2, hospital: 2, pharmacy: 1, park: 2, mall: 1, culture: 2 };
/** 한 종류만 볼 때 선을 긋고 먼저 보이는 수 */
export const NEAR_SHOWN = 6;

export interface AmenityView {
  readonly filter: AmenityFilter;
  /** 고른 종류 모두. 지도에 점을 찍는 곳이자 개수 */
  readonly items: readonly NearbyAmenity[];
  /** 선을 긋고 목록에 먼저 보이는 가까운 곳. 언제나 items 의 일부 */
  readonly near: readonly NearbyAmenity[];
  /** found 있음 / none 다 읽었는데 기록 없음(실제로 없다는 뜻은 아님) / unknown 자료가 비었거나 일부라 모름 */
  readonly state: 'found' | 'none' | 'unknown';
  readonly unnamed: number;
}

export function amenityView(source: AmenitySource | null, filter: AmenityFilter): AmenityView {
  const items = filterAmenities(source, filter);
  const near = filter !== 'all' ? items.slice(0, NEAR_SHOWN) : AMENITY_KEYS.flatMap((k) => filterAmenities(source, k).slice(0, MIX[k])).sort((a, b) => a.distanceM - b.distanceM);
  const state = items.length ? 'found' : !source || !source.read || source.emptyTiles ? 'unknown' : 'none';
  const unnamed = !source ? 0 : filter === 'all' ? AMENITY_KEYS.reduce((s, k) => s + source.unnamed[k], 0) : source.unnamed[filter];
  return { filter, items, near, state, unnamed };
}

const point = (x: NearbyAmenity) => [x.lng, x.lat];
export const amenityPoints = (list: readonly NearbyAmenity[], gen: number): GeoJSON.FeatureCollection<GeoJSON.Point> => ({
  type: 'FeatureCollection',
  features: list.map((x) => ({ type: 'Feature', properties: { id: x.id, name: x.name, category: x.category, color: x.color, rank: x.distanceM, gen }, geometry: { type: 'Point', coordinates: point(x) } })),
});
export const amenityLines = (from: { lng: number; lat: number }, list: readonly NearbyAmenity[], gen: number): GeoJSON.FeatureCollection<GeoJSON.LineString> => ({
  type: 'FeatureCollection',
  features: list.map((x) => ({ type: 'Feature', properties: { id: x.id, category: x.category, color: x.color, gen }, geometry: { type: 'LineString', coordinates: [[from.lng, from.lat], point(x)] } })),
});
