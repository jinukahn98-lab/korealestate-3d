/** 시군구 경계 판정. 좌표가 그 지역 안에 있는지 확인할 때 쓴다. */
type Ring = number[][];
type Polygon = Ring[];

const M_PER_LAT = 111320;

/** 변을 위도 띠로 나눠 둔 고리. 한 점을 볼 때 그 위도를 지나는 변만 확인한다. */
interface Bands { min: number; step: number; edges: number[][] }
const BANDS = 64;
const bandCache = new WeakMap<Ring, Bands>();

function bandsOf(ring: Ring): Bands {
  let b = bandCache.get(ring);
  if (b) return b;
  let min = Infinity, max = -Infinity;
  for (const p of ring) { if (p[1] < min) min = p[1]; if (p[1] > max) max = p[1]; }
  const step = (max - min) / BANDS || 1;
  const at = (y: number) => Math.min(BANDS - 1, Math.floor((y - min) / step));
  const edges: number[][] = Array.from({ length: BANDS }, () => []);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const y0 = ring[i][1], y1 = ring[j][1];
    if (y0 === y1) continue;
    for (let k = at(Math.min(y0, y1)); k <= at(Math.max(y0, y1)); k++) edges[k].push(ring[i][0], y0, ring[j][0], y1);
  }
  bandCache.set(ring, (b = { min, step, edges }));
  return b;
}

export function inRing(x: number, y: number, ring: Ring): boolean {
  const { min, step, edges } = bandsOf(ring);
  if (y < min) return false;
  // 고리보다 북쪽이면 마지막 띠의 변이 모두 걸러져 밖이 된다
  const band = edges[Math.min(BANDS - 1, Math.floor((y - min) / step))];
  let inside = false;
  for (let i = 0; i < band.length; i += 4) {
    const ax = band[i], ay = band[i + 1], bx = band[i + 2], by = band[i + 3];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function edgeDistanceM(x: number, y: number, ring: Ring): number {
  const kx = M_PER_LAT * Math.cos((y * Math.PI) / 180);
  let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const ax = (ring[i - 1][0] - x) * kx;
    const ay = (ring[i - 1][1] - y) * M_PER_LAT;
    const dx = (ring[i][0] - x) * kx - ax;
    const dy = (ring[i][1] - y) * M_PER_LAT - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

export class DistrictIndex {
  private polygons = new Map<string, Polygon[]>();

  constructor(geojson: GeoJSON.FeatureCollection) {
    for (const { geometry: g, properties: p } of geojson.features) {
      const key = String(p?.region || p?.fullKey || '');
      if (!key) continue;
      if (g.type === 'Polygon') this.polygons.set(key, [g.coordinates]);
      else if (g.type === 'MultiPolygon') this.polygons.set(key, g.coordinates);
    }
  }

  has(region: string): boolean {
    return this.polygons.has(region);
  }

  /** 경계를 모르는 지역은 확인할 수 없으므로 false. toleranceM 은 단순화된 경계선의 오차 허용치. */
  contains(region: string, lng: number, lat: number, toleranceM = 0): boolean {
    const polys = this.polygons.get(region);
    if (!polys || !Number.isFinite(lng) || !Number.isFinite(lat)) return false;
    if (polys.some((p) => inRing(lng, lat, p[0]) && !p.slice(1).some((hole) => inRing(lng, lat, hole)))) return true;
    return toleranceM > 0 && polys.some((p) => p.some((ring) => edgeDistanceM(lng, lat, ring) <= toleranceM));
  }
}

/** 원자료에 region 이 비어 있는 시군구 중 단지가 있는 곳은 fullKey 로 채운다. */
export function fillMissingRegionKeys(geojson: GeoJSON.FeatureCollection, needed: Set<string>): void {
  for (const f of geojson.features) {
    const p = f.properties;
    if (p && !p.region && needed.has(String(p.fullKey))) p.region = p.fullKey;
  }
}

interface PlacedComplex {
  id: string;
  region: string;
  dong: string;
  lng: number;
  lat: number;
}

/**
 * 지도에 점으로도 찍으면 안 되는 단지: 자기 시군구 밖이거나, 서로 다른 동의 단지가 좌표를 공유하는 경우
 * (이름만으로 찾은 한 곳의 좌표가 여러 동의 동명 단지에 복사된 흔적).
 */
export async function findInvalidCoordinates(
  items: PlacedComplex[],
  districts: DistrictIndex,
  /** 묶음마다 불러, 검사 중에도 화면이 반응하게 한다. */
  pause: () => Promise<void> = async () => {}
): Promise<Set<string>> {
  const dongsAt = new Map<string, Set<string>>();
  const pointKey = (a: PlacedComplex) => `${a.lng},${a.lat}`;
  for (const a of items) {
    const set = dongsAt.get(pointKey(a)) ?? new Set<string>();
    set.add(`${a.region}|${a.dong}`);
    dongsAt.set(pointKey(a), set);
  }
  const invalid = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    if (i && i % 1500 === 0) await pause();
    const a = items[i];
    if (dongsAt.get(pointKey(a))!.size > 1 || !districts.contains(a.region, a.lng, a.lat)) invalid.add(a.id);
  }
  return invalid;
}
