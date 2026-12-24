import { showWhenTilesReady } from './mapReady';
import type maplibregl from 'maplibre-gl';
import { COMPLEX_ZOOM_THRESHOLD, GRADE_STYLES, GTX_CORRIDORS } from './constants';
import { colorForMetric, computeMetricBounds, getMetricNormalized } from './data';
import type { EnrichedRegion, FlagshipComplex, LayerToggles, MetricKey } from './types';

const GRADE_COLORS = {
  strong_buy: GRADE_STYLES.strong_buy.color,
  buy: GRADE_STYLES.buy.color,
  watch: GRADE_STYLES.watch.color,
  sell: GRADE_STYLES.sell.color,
  hold: GRADE_STYLES.hold.color,
};

const CATEGORY_COLORS: Record<FlagshipComplex['category'], string> = {
  landmark: '#facc15',
  reconstruct: '#ff4d6d',
  mega: '#10e8a5',
  luxury: '#f472b6',
  sky: '#38bdf8',
};

function makePolygonRing(lng: number, lat: number, radiusM: number, sides: number, rotateRad = Math.PI / 6): [number, number][] {
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  const ring: [number, number][] = [];
  for (let i = 0; i <= sides; i++) {
    const a = rotateRad + (i / sides) * Math.PI * 2;
    ring.push([lng + Math.cos(a) * dLng, lat + Math.sin(a) * dLat]);
  }
  return ring;
}

/** Simple smooth Catmull-Rom interpolation in lng/lat for crisp GTX corridor curves. */
function smoothLine(points: [number, number][], segsPerSpan = 10): [number, number][] {
  if (points.length < 3) return points;
  const out: [number, number][] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let s = 0; s < segsPerSpan; s++) {
      const t = s / segsPerSpan;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

function mixWithWhite(hex: string, ratio: number): string {
  const c = hex.replace('#', '');
  const n = parseInt(c, 16);
  const r = Math.round(((n >> 16) & 255) * (1 - ratio) + 255 * ratio);
  const g = Math.round(((n >> 8) & 255) * (1 - ratio) + 255 * ratio);
  const b = Math.round((n & 255) * (1 - ratio) + 255 * ratio);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/**
 * Pure MapLibre GL JS native WebGL replacement for Three.js:
 * - Zero extra dependencies (drops Three.js ~600 KB raw / ~160 KB gzip)
 * - Single WebGL state & zero idle repaint loops (instant, cool GPU)
 * - Renders 78 hex 3D district score towers, GTX-A/B/C glowing lines, and 17 flagship ground halos
 */
export class Native3DLayers {
  private map: maplibregl.Map | null = null;
  private regions: EnrichedRegion[];
  private complexes: FlagshipComplex[];
  private currentMetric: MetricKey = 'price';
  private gradeFilter = 'all';
  private selectedRegion: string | null = null;
  private hoveredRegion: string | null = null;
  private selectedComplexId: string | null = null;
  private isDark = false;
  private showTowers = false;
  private showArcs = true;
  private showComplexPins = true;

  constructor(regions: EnrichedRegion[], complexes: FlagshipComplex[]) {
    this.regions = regions;
    this.complexes = complexes;
  }

  private buildTowersGeoJson(): GeoJSON.FeatureCollection {
    return { type: 'FeatureCollection', features: this.towerFeatures(this.regions) };
  }

  private towerFeatures(regions: EnrichedRegion[]): GeoJSON.Feature<GeoJSON.Polygon>[] {
    const bounds = computeMetricBounds(this.regions, this.currentMetric);
    const features: GeoJSON.Feature<GeoJSON.Polygon>[] = [];

    for (const r of regions) {
      const matches = this.gradeFilter === 'all' || r.gradeKey === this.gradeFilter;
      const isSelected = r.region === this.selectedRegion;
      const isHovered = r.region === this.hoveredRegion;
      const norm = getMetricNormalized(r, this.currentMetric, bounds);
      const shaped = Math.pow(norm, this.currentMetric === 'price' ? 1.05 : 1.35);
      const heightM = matches ? Math.round(450 + shaped * 4800) : 120;
      const color = colorForMetric(r, this.currentMetric, norm, GRADE_COLORS);
      const capColor = mixWithWhite(color, isSelected || isHovered ? 0.55 : 0.3);

      const baseR = r.province === '서울' ? 950 : r.province === '경기' || r.province === '인천' ? 1300 : 1700;
      const rad = baseR * (isSelected || isHovered ? 1.15 : 1.0);
      const ring = makePolygonRing(r.lng, r.lat, rad, 6);

      features.push({
        type: 'Feature',
        properties: {
          region: r.region,
          visible: matches,
          height: heightM,
          capBase: heightM,
          capTop: heightM + (isSelected ? 260 : 160),
          color: matches ? color : this.isDark ? '#1e293b' : '#cbd5e1',
          capColor: matches ? capColor : this.isDark ? '#334155' : '#e2e8f0',
          opacity: matches ? (isSelected || isHovered ? 0.85 : this.isDark ? 0.68 : 0.62) : 0.12,
          selected: isSelected,
          hovered: isHovered,
        },
        geometry: { type: 'Polygon', coordinates: [ring] },
      });
    }

    return features;
  }

  private buildSelectedRingGeoJson(): GeoJSON.FeatureCollection {
    if (!this.selectedRegion) return { type: 'FeatureCollection', features: [] };
    const r = this.regions.find((x) => x.region === this.selectedRegion);
    if (!r) return { type: 'FeatureCollection', features: [] };
    const rad = r.province === '서울' ? 2400 : 3200;
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { color: GRADE_COLORS[r.gradeKey] },
          geometry: { type: 'Polygon', coordinates: [makePolygonRing(r.lng, r.lat, rad, 36, 0)] },
        },
      ],
    };
  }

  private buildGtxGeoJson(): { lines: GeoJSON.FeatureCollection; stops: GeoJSON.FeatureCollection } {
    const lines: GeoJSON.Feature[] = [];
    const stops: GeoJSON.Feature[] = [];

    for (const c of GTX_CORRIDORS) {
      const rawPts: [number, number][] = c.stops.map((s) => [s.lng, s.lat]);
      lines.push({
        type: 'Feature',
        properties: { id: c.id, name: c.name, color: c.color },
        geometry: { type: 'LineString', coordinates: smoothLine(rawPts, 10) },
      });
      for (const s of c.stops) {
        stops.push({
          type: 'Feature',
          properties: { name: s.name, color: c.color, corridor: c.name },
          geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
        });
      }
    }
    return {
      lines: { type: 'FeatureCollection', features: lines },
      stops: { type: 'FeatureCollection', features: stops },
    };
  }

  private buildComplexHalosGeoJson(): GeoJSON.FeatureCollection {
    return {
      type: 'FeatureCollection',
      // 위치가 확정된 단지를 선택한 동안만 그린다. 닫은 뒤에 원이 남거나 미확인 좌표에 그려지지 않도록.
      features: this.complexes.filter((c) => c.id === this.selectedComplexId && this.confirmed.has(c.id)).map((c) => {
        const isSel = c.id === this.selectedComplexId;
        const col = CATEGORY_COLORS[c.category];
        return {
          type: 'Feature',
          properties: {
            id: c.id,
            color: col,
            fillOpacity: isSel ? 0.16 : this.isDark ? 0.05 : 0.07,
            lineOpacity: isSel ? 0.92 : this.isDark ? 0.45 : 0.52,
            lineWidth: isSel ? 2.8 : 1.5,
          },
          geometry: { type: 'Polygon', coordinates: [makePolygonRing(c.lng, c.lat, c.radiusMeters, 36, 0)] },
        };
      }),
    };
  }

  public install(map: maplibregl.Map, beforeLabelId?: string): void {
    this.map = map;
    const towerVis = this.showTowers ? 'visible' : 'none';
    const gtxVis = this.showArcs ? 'visible' : 'none';
    const haloVis = this.showComplexPins ? 'visible' : 'none';

    // 1. Flagship complex ground halos (street zoom)
    const haloData = this.buildComplexHalosGeoJson();
    if (!map.getSource('native-complex-halos')) {
      map.addSource('native-complex-halos', { type: 'geojson', data: haloData });
    } else {
      (map.getSource('native-complex-halos') as maplibregl.GeoJSONSource).setData(haloData);
    }

    if (!map.getLayer('complex-halos-fill')) {
      map.addLayer(
        {
          id: 'complex-halos-fill',
          type: 'fill',
          source: 'native-complex-halos',
          minzoom: COMPLEX_ZOOM_THRESHOLD,
          layout: { visibility: haloVis },
          paint: {
            'fill-color': ['get', 'color'],
            'fill-opacity': ['get', 'fillOpacity'],
          },
        },
        beforeLabelId
      );
    }
    if (!map.getLayer('complex-halos-line')) {
      map.addLayer(
        {
          id: 'complex-halos-line',
          type: 'line',
          source: 'native-complex-halos',
          minzoom: COMPLEX_ZOOM_THRESHOLD,
          layout: { visibility: haloVis },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['get', 'lineWidth'],
            'line-dasharray': [3, 2],
            'line-opacity': ['get', 'lineOpacity'],
          },
        },
        beforeLabelId
      );
    }

    // 2. GTX-A / B / C glowing express corridors (macro zoom)
    const gtx = this.buildGtxGeoJson();
    if (!map.getSource('native-gtx-lines')) {
      map.addSource('native-gtx-lines', { type: 'geojson', data: gtx.lines });
    }
    if (!map.getSource('native-gtx-stops')) {
      map.addSource('native-gtx-stops', { type: 'geojson', data: gtx.stops });
    }

    if (!map.getLayer('gtx-lines-glow')) {
      map.addLayer({
        id: 'gtx-lines-glow',
        type: 'line',
        source: 'native-gtx-lines',
        maxzoom: COMPLEX_ZOOM_THRESHOLD,
        layout: { visibility: gtxVis, 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 6.5, 5.5, 10.5, 9.5],
          'line-blur': 4,
          'line-opacity': this.isDark ? 0.5 : 0.34,
        },
      });
    }
    if (!map.getLayer('gtx-lines-core')) {
      map.addLayer({
        id: 'gtx-lines-core',
        type: 'line',
        source: 'native-gtx-lines',
        maxzoom: COMPLEX_ZOOM_THRESHOLD,
        layout: { visibility: gtxVis, 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 6.5, 2.0, 10.5, 3.4],
          'line-opacity': 0.94,
        },
      });
    }
    if (!map.getLayer('gtx-stops-circle')) {
      map.addLayer({
        id: 'gtx-stops-circle',
        type: 'circle',
        source: 'native-gtx-stops',
        maxzoom: COMPLEX_ZOOM_THRESHOLD,
        layout: { visibility: gtxVis },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 6.5, 2.8, 10.5, 4.6],
          'circle-color': '#ffffff',
          'circle-stroke-width': 2.0,
          'circle-stroke-color': ['get', 'color'],
        },
      });
    }
    if (!map.getLayer('gtx-stops-label')) {
      map.addLayer({
        id: 'gtx-stops-label',
        type: 'symbol',
        source: 'native-gtx-stops',
        minzoom: 9.0,
        maxzoom: COMPLEX_ZOOM_THRESHOLD,
        layout: {
          visibility: gtxVis,
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 10,
          'text-offset': [0, 0.85],
          'text-anchor': 'top',
        },
        paint: {
          'text-color': this.isDark ? '#e2e8f0' : '#0f172a',
          'text-halo-color': this.isDark ? 'rgba(9,13,22,0.9)' : 'rgba(255,255,255,0.95)',
          'text-halo-width': 1.4,
        },
      });
    }

    // 3. 78 District 3D hexagonal score towers (native fill-extrusion, macro zoom)
    // 숨겨 둔 기둥은 만들지 않고, 켤 때 채운다.
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    this.towersDirty = !this.showTowers;
    const towerData = this.showTowers ? this.buildTowersGeoJson() : empty;
    if (!map.getSource('native-district-towers')) {
      map.addSource('native-district-towers', { type: 'geojson', data: towerData, promoteId: 'region' });
    } else {
      (map.getSource('native-district-towers') as maplibregl.GeoJSONSource).setData(towerData);
    }

    const selRingData = this.showTowers ? this.buildSelectedRingGeoJson() : empty;
    if (!map.getSource('native-selected-ring')) {
      map.addSource('native-selected-ring', { type: 'geojson', data: selRingData });
    } else {
      (map.getSource('native-selected-ring') as maplibregl.GeoJSONSource).setData(selRingData);
    }

    if (!map.getLayer('district-selected-ring')) {
      map.addLayer({
        id: 'district-selected-ring',
        type: 'line',
        source: 'native-selected-ring',
        maxzoom: COMPLEX_ZOOM_THRESHOLD,
        layout: { visibility: towerVis },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 3.0,
          'line-opacity': 0.9,
        },
      });
    }

    if (!map.getLayer('district-towers-3d')) {
      map.addLayer({
        id: 'district-towers-3d',
        type: 'fill-extrusion',
        source: 'native-district-towers',
        maxzoom: COMPLEX_ZOOM_THRESHOLD,
        layout: { visibility: towerVis },
        paint: {
          'fill-extrusion-color': ['get', 'color'],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.72,
          'fill-extrusion-vertical-gradient': true,
        },
      });
    }

    if (!map.getLayer('district-towers-cap')) {
      map.addLayer({
        id: 'district-towers-cap',
        type: 'fill-extrusion',
        source: 'native-district-towers',
        maxzoom: COMPLEX_ZOOM_THRESHOLD,
        layout: { visibility: towerVis },
        paint: {
          'fill-extrusion-color': ['get', 'capColor'],
          'fill-extrusion-base': ['get', 'capBase'],
          'fill-extrusion-height': ['get', 'capTop'],
          'fill-extrusion-opacity': 0.96,
        },
      });
    }
  }

  private towersDirty = false;
  private haloGen = 0;

  private refreshTowers(): void {
    if (!this.showTowers) {
      this.towersDirty = true;
      return;
    }
    this.towersDirty = false;
    const src = this.map?.getSource('native-district-towers') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(this.buildTowersGeoJson());
    this.refreshSelectedRing();
  }

  private refreshSelectedRing(): void {
    const ringSrc = this.map?.getSource('native-selected-ring') as maplibregl.GeoJSONSource | undefined;
    if (ringSrc) ringSrc.setData(this.buildSelectedRingGeoJson());
  }

  /** 굵기(도형)가 달라지는 기둥만 다시 보낸다. 가리킬 때마다 78개를 모두 보내지 않는다. */
  private patchTowers(names: (string | null)[]): void {
    if (!this.showTowers) {
      this.towersDirty = true;
      return;
    }
    const src = this.map?.getSource('native-district-towers') as maplibregl.GeoJSONSource | undefined;
    const changed = this.regions.filter((r) => names.includes(r.region));
    if (!src || !changed.length) return;
    src.updateData({
      update: this.towerFeatures(changed).map((f) => ({
        id: f.properties!.region as string,
        newGeometry: f.geometry,
        addOrUpdateProperties: Object.entries(f.properties!).map(([key, value]) => ({ key, value })),
      })),
    });
  }

  private refreshHalos(): void {
    const src = this.map?.getSource('native-complex-halos') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const data = this.buildComplexHalosGeoJson();
    // 닫을 때 타일이 다시 만들어지길 기다리지 않고 바로 숨긴다.
    const gen = ++this.haloGen;
    showWhenTilesReady(this.map!, ['native-complex-halos'], ['complex-halos-fill', 'complex-halos-line'], () =>
      this.showComplexPins && data.features.length > 0 && this.haloGen === gen
    );
    src.setData(data);
  }

  public setTheme(isDark: boolean): void {
    this.isDark = isDark;
    this.refreshTowers();
    this.refreshHalos();
    if (this.map?.getLayer('gtx-lines-glow')) {
      this.map.setPaintProperty('gtx-lines-glow', 'line-opacity', isDark ? 0.5 : 0.34);
    }
  }

  public setToggles(toggles: Pick<LayerToggles, 'towers' | 'gtxArcs' | 'complexPins'>): void {
    this.showTowers = toggles.towers;
    this.showArcs = toggles.gtxArcs;
    this.showComplexPins = toggles.complexPins;
    if (!this.map) return;

    if (this.showTowers && this.towersDirty) this.refreshTowers();
    const towerVis = this.showTowers ? 'visible' : 'none';
    for (const id of ['district-towers-3d', 'district-towers-cap', 'district-selected-ring']) {
      if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', towerVis);
    }
    const gtxVis = this.showArcs ? 'visible' : 'none';
    for (const id of ['gtx-lines-glow', 'gtx-lines-core', 'gtx-stops-circle', 'gtx-stops-label']) {
      if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', gtxVis);
    }
    this.refreshHalos();
  }

  public setGradeFilter(grade: string): void {
    this.gradeFilter = grade;
    this.refreshTowers();
  }

  public setHovered(regionName: string | null): void {
    if (this.hoveredRegion === regionName) return;
    const before = this.hoveredRegion;
    this.hoveredRegion = regionName;
    this.patchTowers([before, regionName]);
  }

  public setSelected(regionName: string | null): void {
    if (this.selectedRegion === regionName) return;
    const before = this.selectedRegion;
    this.selectedRegion = regionName;
    this.patchTowers([before, regionName]);
    if (this.showTowers) this.refreshSelectedRing();
  }

  private confirmed = new Set<string>();

  public moveComplex(id: string, lng: number, lat: number): void {
    this.confirmed.add(id);
    this.complexes = this.complexes.map((c) => (c.id === id ? { ...c, lng, lat } : c));
    this.refreshHalos();
  }

  public setSelectedComplex(complexId: string | null): void {
    if (this.selectedComplexId === complexId) return;
    this.selectedComplexId = complexId;
    this.refreshHalos();
  }

  public updateTargets(regions: EnrichedRegion[], metric: MetricKey): void {
    this.regions = regions;
    this.currentMetric = metric;
    this.refreshTowers();
  }
}
