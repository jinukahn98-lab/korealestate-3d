import type maplibregl from 'maplibre-gl';
import type { BuildingColorMode, TimeOfDay } from './types';

/**
 * 3D 건물의 근거와 표현.
 *
 * 외곽선과 높이는 OpenFreeMap(OpenMapTiles) 타일의 OpenStreetMap 기록이다. 타일의 render_height 는
 * '기록된 높이 → 없으면 층수×3.66m → 그것도 없으면 5m' 순으로 채운 정수라, 앞의 둘은 구분할 수 없고
 * 5m 는 높이 기록이 없다는 뜻으로 본다. 13단계(먼) 타일에는 높이가 아예 없어 바닥 모양만 그린다. 창문·외벽 재질·색은 자료에 없으므로 그리지 않는다.
 */
export const UNRECORDED_HEIGHT = 5;
/** 고른 위치 둘레에서 층 간격 참고선을 그리는 거리 */
export const DETAIL_RADIUS_M = 250;
const BAND_STEP_M = 3;
const MAX_DETAIL_BUILDINGS = 120;

type Expr = maplibregl.ExpressionSpecification;
const HEIGHT: Expr = ['coalesce', ['get', 'render_height'], UNRECORDED_HEIGHT];

/** 광택 없는 무채색 계열. 높이에 따라 아주 조금만 어두워진다. */
const MATTE: Record<TimeOfDay, { none: string; low: string; tall: string; band: string; pin: string; pinBand: string }> = {
  day: { none: '#e9e7e2', low: '#dcd8cf', tall: '#c5c9cb', band: '#a9aba9', pin: '#e0659c', pinBand: '#c2005f' },
  sunset: { none: '#e6d9ca', low: '#d8c6b4', tall: '#bfb4ae', band: '#a3958b', pin: '#e0659c', pinBand: '#c2005f' },
  night: { none: '#2a303a', low: '#343c48', tall: '#465263', band: '#2a323e', pin: '#e0659c', pinBand: '#c2005f' },
};

export function buildingColor(mode: BuildingColorMode, mood: TimeOfDay): Expr {
  const m = MATTE[mood];
  return [
    'case',
    ['==', HEIGHT, UNRECORDED_HEIGHT],
    m.none,
    mode === 'heatmap'
      ? ['interpolate', ['linear'], HEIGHT, 0, mood === 'night' ? '#334155' : '#cbd5e1', 20, '#38bdf8', 45, '#10e8a5', 75, '#facc15', 110, '#ff4d6d']
      : ['interpolate', ['linear'], HEIGHT, 6, m.low, 100, m.tall],
  ];
}

export const buildingPaint = (mode: BuildingColorMode, mood: TimeOfDay): NonNullable<maplibregl.FillExtrusionLayerSpecification['paint']> => ({
  'fill-extrusion-color': buildingColor(mode, mood),
  'fill-extrusion-height': HEIGHT,
  'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
  // 1 보다 작으면 건물을 두 번 그려야 해서 느려진다.
  'fill-extrusion-opacity': 1,
  'fill-extrusion-vertical-gradient': true,
});

export const BUILDING_FILTER: maplibregl.FilterSpecification = ['all', ['!=', ['get', 'hide_3d'], true], ['has', 'render_height']];
/** 높이를 모르는 먼 타일. 높이를 지어내지 않고 납작하게 그린다. */
export const FLAT_FILTER: maplibregl.FilterSpecification = ['!', ['has', 'render_height']];
export const flatColor = (mood: TimeOfDay): string => MATTE[mood].low;

export const detailPaint = (mood: TimeOfDay): NonNullable<maplibregl.FillExtrusionLayerSpecification['paint']> => {
  const m = MATTE[mood];
  return {
    'fill-extrusion-color': ['match', ['get', 'kind'], 'pin', m.pin, 'pin-band', m.pinBand, m.band],
    'fill-extrusion-height': ['get', 'top'],
    'fill-extrusion-base': ['get', 'base'],
    'fill-extrusion-opacity': 1,
    'fill-extrusion-vertical-gradient': false,
  };
};

type Ring = number[][];
export interface Footprint {
  rings: Ring[];
  height: number;
  base: number;
}

export interface BuildingBasis {
  /** 핀이 외곽선 안에 있는 건물의 높이. 그런 건물이 없거나 높이 기록이 없으면 null */
  pinHeight: number | null;
  /** 핀이 건물 외곽선 안에 있는지 */
  onBuilding: boolean;
  nearby: number;
  unrecorded: number;
  /** 그 건물의 윤곽을 강조했는지 */
  outlined: boolean;
}

const M_LAT = 110_540;
const metresPerLng = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);

function inRing(ring: Ring, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const footprintContains = (f: Footprint, lng: number, lat: number): boolean =>
  inRing(f.rings[0], lng, lat) && !f.rings.slice(1).some((h) => inRing(h, lng, lat));

/** 벽과 겹쳐 깜빡이지 않도록 외곽선을 조금 넓힌다(구멍은 조금 좁힌다). */
export function widen(ring: Ring, metres: number, hole = false): Ring {
  const pts = ring.slice(0, -1);
  if (pts.length < 3) return ring;
  const kx = metresPerLng(pts[0][1]);
  const area = pts.reduce((s, [x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; return s + x * v - u * y; }, 0);
  const side = (area > 0 ? 1 : -1) * (hole ? -1 : 1) * metres;
  const normal = (a: number[], b: number[]) => {
    const dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * M_LAT, len = Math.hypot(dx, dy);
    return len ? [dy / len, -dx / len] : [0, 0];
  };
  const out = pts.map((p, i) => {
    const a = normal(pts[(i + pts.length - 1) % pts.length], p), b = normal(p, pts[(i + 1) % pts.length]);
    const nx = a[0] + b[0], ny = a[1] + b[1];
    // 뾰족한 모서리가 길게 튀지 않게 늘이는 양을 막는다.
    const k = side / Math.max(0.5, (nx * nx + ny * ny) / 2);
    return [p[0] + (nx * k) / kx, p[1] + (ny * k) / M_LAT];
  });
  return [...out, out[0]];
}

/** 타일은 높이가 같은 건물을 한 도형으로 묶는다. 건물 하나씩 나누고 타일 경계에서 겹친 것을 뺀다. */
export function footprintsNear(features: { geometry: GeoJSON.Geometry; properties: GeoJSON.GeoJsonProperties }[], lng: number, lat: number, radiusM = DETAIL_RADIUS_M): Footprint[] {
  const kx = metresPerLng(lat);
  const seen = new Set<string>();
  const found: { f: Footprint; d: number }[] = [];
  for (const { geometry: g, properties: p } of features) {
    if (p?.hide_3d) continue;
    const polygons = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const rings of polygons) {
      if (!rings[0] || rings[0].length < 4) continue;
      const f: Footprint = { rings, height: Number(p?.render_height ?? UNRECORDED_HEIGHT), base: Number(p?.render_min_height ?? 0) };
      const d = footprintContains(f, lng, lat) ? 0 : Math.min(...rings[0].map(([x, y]) => Math.hypot((x - lng) * kx, (y - lat) * M_LAT)));
      if (d > radiusM) continue;
      const key = `${f.height}|${f.base}|${rings[0][0].map((v) => v.toFixed(6))}|${rings[0].length}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ f, d });
    }
  }
  return found.sort((a, b) => a.d - b.d).map(({ f }) => f);
}

/** 14단계 타일은 옆 타일로 1/64 만큼 넘친 곳에서 도형을 자른다. 잘린 변은 실제 외벽이 아니다. */
const TILE_SCALE = 2 ** 14, TILE_BUFFER = 1 / 64;
export function cutByTile(ring: Ring): boolean {
  const at = ring.map(([lng, lat]) => {
    const r = (lat * Math.PI) / 180;
    return [((lng + 180) / 360) * TILE_SCALE, ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * TILE_SCALE];
  });
  const onCut = (v: number) => [TILE_BUFFER, 1 - TILE_BUFFER].some((c) => Math.abs(v - Math.floor(v) - c) < 1e-4);
  return at.some((p, i) => i > 0 && [0, 1].some((k) => Math.abs(p[k] - at[i - 1][k]) < 1e-5 && onCut(p[k])));
}

/** 확정 좌표가 놓인 건물의 기록된 윤곽. 건물 밖이거나 타일에서 잘렸으면 비운다. 단지 경계를 짐작해 그리지 않는다. */
export function pinOutline(near: Footprint[], lng: number, lat: number): GeoJSON.FeatureCollection {
  const pin = near.find((f) => footprintContains(f, lng, lat) && !cutByTile(f.rings[0]));
  return { type: 'FeatureCollection', features: pin ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: pin.rings } }] : [] };
}

export function buildingBasis(near: Footprint[], lng: number, lat: number): BuildingBasis {
  const pin = near.filter((f) => footprintContains(f, lng, lat)).sort((a, b) => b.height - a.height)[0];
  return {
    pinHeight: pin && pin.height !== UNRECORDED_HEIGHT ? pin.height : null,
    onBuilding: Boolean(pin),
    nearby: near.length,
    unrecorded: near.filter((f) => f.height === UNRECORDED_HEIGHT).length,
    outlined: pinOutline(near, lng, lat).features.length > 0,
  };
}

/** 층 간격 참고선. 높이 기록이 없는 건물에는 그리지 않는다. */
export function detailFeatures(near: Footprint[], lng: number, lat: number): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const f of near.slice(0, MAX_DETAIL_BUILDINGS)) {
    if (f.height === UNRECORDED_HEIGHT || f.height - f.base < BAND_STEP_M * 2) continue;
    const pin = footprintContains(f, lng, lat);
    const shape = (metres: number): GeoJSON.Polygon => ({ type: 'Polygon', coordinates: f.rings.map((r, i) => widen(r, metres, i > 0)) });
    if (pin) features.push({ type: 'Feature', properties: { kind: 'pin', base: f.base, top: f.height + 0.1 }, geometry: shape(0.15) });
    const geometry = shape(0.35);
    const steps = Math.round((f.height - f.base) / BAND_STEP_M);
    for (let i = 1; i < steps; i++) {
      const at = f.base + ((f.height - f.base) * i) / steps;
      features.push({ type: 'Feature', properties: { kind: pin ? 'pin-band' : 'band', base: at - 0.18, top: at + 0.18 }, geometry });
    }
  }
  return { type: 'FeatureCollection', features };
}

/** 화면에 적는 근거 설명 */
export function describeBasis(b: BuildingBasis): string {
  if (!b.nearby) return `둘레 ${DETAIL_RADIUS_M}m 안에 지도에 기록된 건물이 없어 3D 건물을 그리지 못했습니다.`;
  const pin = b.pinHeight != null
    ? `핀이 있는 건물의 높이는 약 ${b.pinHeight}m로 추정됩니다.`
    : b.onBuilding ? '핀이 있는 건물은 높이 기록이 없습니다.' : '핀이 건물 외곽선 안에 있지 않아 단지 높이는 적지 않습니다.';
  const none = b.unrecorded ? ` 둘레 ${DETAIL_RADIUS_M}m 건물 ${b.nearby}동 중 ${b.unrecorded}동은 높이 기록이 없어 ${UNRECORDED_HEIGHT}m로 낮게 그렸습니다.` : '';
  const outline = b.outlined || b.pinHeight != null ? ' 분홍색은 확정된 좌표가 놓인 건물 한 동이며 단지 전체 경계가 아닙니다.' : '';
  return `${pin}${outline}${none} 외곽선은 OpenStreetMap 기록이고, 높이는 기록된 높이나 층수를 환산한 값입니다. 가로선은 약 ${BAND_STEP_M}m 간격 참고선이며 색과 함께 실제 외벽 모양이 아닙니다.`;
}
