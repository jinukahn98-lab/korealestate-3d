import maplibregl from 'maplibre-gl';
import { BUILDING_FILTER, FLAT_FILTER, flatColor, buildingBasis, buildingPaint, detailFeatures, detailPaint, footprintsNear, pinOutline, type BuildingBasis } from './buildings';
import {
  CAMERA_PRESETS,
  COMPLEX_ZOOM_THRESHOLD,
  GRADE_STYLES,
  LIGHTING_MOODS,
} from './constants';
import { loadPoisAround, poiAsof } from './amenityTiles';
import { amenityLines, amenityPoints, amenityView, readAmenities, type AmenityCategory, type AmenityFilter } from './amenities';
import { KOREAN_NAME, POI_DENSITY, POI_RANK, tidyBaseLabels } from './mapLabels';
import { colorForMetric, computeMetricBounds, formatMetricValue, getMetricNormalized } from './data';
import {
  findNearestJobHubs,
  NEARBY_RADIUS_M,
  makeCircleFeature,
  type AnalysisStatus,
  type NearbyAnalysis,
} from './geoAnalysis';
import type { DevelopmentPlace } from './developments';
import { campusPoint, pickedState, type PickedPlace } from './pickedPlace';
import { showWhenTilesReady } from './mapReady';
import { hoverLayers, pickHover, sameTarget, TOWER_LAYERS, type HoverTarget } from './hover';
import { JOB_HUBS } from './locationData';
import { normalizeName, type ConfirmedLocation, type LocationResolver, type LocationTarget } from './locationResolver';
import { Native3DLayers } from './native3dLayers';
import type {
  BuildingColorMode,
  EnrichedRegion,
  FlagshipComplex,
  LayerToggles,
  MetricKey,
  RealAptComplex,
  TimeOfDay,
} from './types';

type Around = Awaited<ReturnType<typeof loadPoisAround>>;

export interface BuildingHoverInfo {
  heightMeters: number;
  estFloors: number;
  region: EnrichedRegion | null;
}

export interface PickedBuildingContext {
  lng: number;
  lat: number;
  heightMeters: number;
  estFloors: number;
  region: EnrichedRegion | null;
  analysis: NearbyAnalysis;
}

export interface MapCallbacks {
  onHoverRegion: (region: EnrichedRegion | null, x: number, y: number) => void;
  onHoverBuilding: (info: BuildingHoverInfo | null, x: number, y: number) => void;
  onHoverRealApt: (apt: RealAptComplex | null, x: number, y: number) => void;
  onSelectRegion: (region: EnrichedRegion | null) => void;
  onSelectUnscoredRegion?: (regionName: string) => void;
  onSelectComplex: (complex: FlagshipComplex | null, analysis: NearbyAnalysis | null) => void;
  onSelectRealApt: (apt: RealAptComplex | null, analysis: NearbyAnalysis | null) => void;
  onSelectBuilding: (ctx: PickedBuildingContext) => void;
  onUpdateAnalysis: (analysis: NearbyAnalysis) => void;
  /** 지금 고른 단지와 위치 확인 상태. 고른 단지가 없으면 null */
  onPicked: (place: PickedPlace | null) => void;
  /** 확정 위치 둘레 3D 건물의 근거. 선택이 바뀌면 null */
  onBuildingBasis: (basis: BuildingBasis | null) => void;
  onZoomChange: (zoom: number, isComplexView: boolean) => void;
  onMapLoading?: (on: boolean) => void;
  onBasemapState?: (state: 'retrying' | 'failed' | 'partial' | 'ok', retry: () => void) => void;
}

function extendBoundsFromCoords(coords: unknown, bounds: [number, number, number, number]): void {
  if (!Array.isArray(coords)) return;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    const lng = coords[0];
    const lat = coords[1];
    if (lng < bounds[0]) bounds[0] = lng;
    if (lat < bounds[1]) bounds[1] = lat;
    if (lng > bounds[2]) bounds[2] = lng;
    if (lat > bounds[3]) bounds[3] = lat;
    return;
  }
  for (const child of coords) extendBoundsFromCoords(child, bounds);
}

function computeGeomBounds(geom: GeoJSON.Geometry | null | undefined): [[number, number], [number, number]] | null {
  if (!geom || !('coordinates' in geom)) return null;
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  extendBoundsFromCoords(geom.coordinates, b);
  if (!Number.isFinite(b[0]) || !Number.isFinite(b[1])) return null;
  return [[b[0], b[1]], [b[2], b[3]]];
}

const GRADE_COLORS = {
  strong_buy: GRADE_STYLES.strong_buy.color,
  buy: GRADE_STYLES.buy.color,
  watch: GRADE_STYLES.watch.color,
  sell: GRADE_STYLES.sell.color,
  hold: GRADE_STYLES.hold.color,
};

/** 선택 단지 표식 색. style.css 의 --picked 와 같다 */
const PICKED_COLOR = '#c2005f';
const RING_LAYERS = ['analysis-rings-fill', 'analysis-rings-line'];
const LINE_LAYERS = ['analysis-lines-layer'];
/** 한 종류만 볼 때의 점과 이름 */
const FOCUS_LAYERS = ['amenity-focus-circle', 'amenity-focus-label'];
/** 한 종류만 볼 때 함께 감추는, 시설 층이 아닌 것 */
const HIDE_ON_FOCUS = [
  'school-grounds-fill', 'school-grounds-outline', 'hospital-grounds-fill', 'rail-lines-highlight', 'job-hubs-dot', 'job-hubs-layer',
  'sudogwon-clusters', 'sudogwon-cluster-count', 'sudogwon-unclustered-dot', 'sudogwon-unclustered-label',
];
const DEVELOPMENT_LAYERS = ['area', 'other', 'outline', 'line', 'minor', 'stop', 'stop-name'].map((k) => `development-${k}`);

// 가리킴·선택은 자료를 다시 보내지 않고 도형의 상태만 바꿔 표시한다.
const IS_SELECTED: maplibregl.ExpressionSpecification = ['boolean', ['feature-state', 'selected'], false];
const IS_HOVERED: maplibregl.ExpressionSpecification = ['boolean', ['feature-state', 'hover'], false];
const REGION_FILL_OPACITY: maplibregl.ExpressionSpecification = [
  'case', IS_SELECTED, ['get', 'opSelected'], IS_HOVERED, ['get', 'opHover'], ['get', 'opBase'],
];

export class MapApp {
  public map: maplibregl.Map;
  public native3d: Native3DLayers;
  private regions: EnrichedRegion[];
  private complexes: FlagshipComplex[];
  private sudogwonApts: RealAptComplex[] = [];
  private aptById = new Map<string, RealAptComplex>();
  private aptCountByRegion = new Map<string, number>();
  private regionByName = new Map<string, EnrichedRegion>();
  private regionBoundsMap = new Map<string, [[number, number], [number, number]]>();
  private baseGeojson: GeoJSON.FeatureCollection;
  private currentMetric: MetricKey = 'price';
  private gradeFilter = 'all';
  private selectedName: string | null = null;
  private selectedComplexId: string | null = null;
  private selectedRealAptId: string | null = null;
  private highlightRegion: string | null = null;
  private highlightDong: string | null = null;
  private analysisTarget: (LocationTarget & { flagshipId?: string; fly: boolean; zoom: number; bearing?: number }) | null = null;
  private analysisAbort: AbortController | null = null;
  private activeAnalysisFilter: AmenityFilter = 'all';
  /** 한 종류만 보느라 감춘 층의 원래 상태 */
  private focusHidden = new Map<string, 'visible' | 'none'>();
  private linesAt = '';
  private focusAt = '';
  private lastAnalysis: NearbyAnalysis | null = null;
  /** 선택이 바뀔 때마다 올려, 늦게 도착한 이전 단지의 결과를 버린다. */
  private analysisSeq = 0;
  private overlayGen = 0;
  private overlayAt = '';
  /** 위치가 확정된 동안만 값이 있다 */
  private detailAt: { lng: number; lat: number } | null = null;
  private detailDrawn = false;
  private mood: TimeOfDay = 'day';
  private sunAzimuth = LIGHTING_MOODS.day.defaultAzimuth;
  private buildingColorMode: BuildingColorMode = 'architectural';
  private toggles: LayerToggles = {
    buildings3d: true,
    allApts: true,
    towers: false,
    boundaries: true,
    gtxArcs: true,
    complexPins: true,
    schools: true,
    transit: true,
    parks: true,
    retail: true,
    hospitals: true,
    culture: true,
    jobHubs: true,
    satellite: false,
    orbit: false,
  };
  private orbitRaf: number | null = null;
  private orbitLast = 0;
  private complexMarkers: { marker: maplibregl.Marker; el: HTMLElement; complex: FlagshipComplex }[] = [];
  private pickedPinMarker: maplibregl.Marker | null = null;
  /** 선택 표식과 겹쳐 감춘 대표 핀 */
  private coveredPinId: string | null = null;
  /** 고른 단지로 날아가는 중 */
  private focusing: { at: { lng: number; lat: number }; zoom: number; bearing: number } | null = null;
  /** 지역 이름 → 경계 도형의 고정 ID */
  private regionFeatureId = new Map<string, string>();
  private readonly lite = window.matchMedia('(max-width: 820px), (pointer: coarse)').matches;
  private hover: HoverTarget = null;
  private pointer: { point: maplibregl.Point; x: number; y: number } | null = null;
  private hoverFrame = 0;
  private markerState = '';
  private development: DevelopmentPlace | null = null;
  private cb: MapCallbacks;

  constructor(
    container: HTMLElement,
    regions: EnrichedRegion[],
    complexes: FlagshipComplex[],
    geojson: GeoJSON.FeatureCollection,
    private resolver: LocationResolver,
    callbacks: MapCallbacks
  ) {
    this.regions = regions;
    this.complexes = complexes;
    this.baseGeojson = geojson;
    this.cb = callbacks;
    regions.forEach((r) => this.regionByName.set(r.region, r));
    this.indexRegions();

    const startPreset = CAMERA_PRESETS[0];

    this.map = new maplibregl.Map({
      container,
      style: LIGHTING_MOODS[this.mood].basemap,
      center: startPreset.center,
      zoom: startPreset.zoom,
      pitch: startPreset.pitch,
      bearing: startPreset.bearing,
      maxPitch: 75,
      minZoom: 5.5,
      maxZoom: 17.5,
      // 휴대폰은 픽셀 수가 많아(3배율) 그리는 비용이 크다. 2배율이면 계단 현상도 거의 보이지 않는다.
      canvasContextAttributes: { antialias: !this.lite },
      ...(this.lite ? { pixelRatio: Math.min(window.devicePixelRatio || 1, 2) } : {}),
      attributionControl: false,
    });
    if (window.innerWidth >= 1024) {
      this.map.setPadding({ top: 68, bottom: 20, left: 270, right: 0 });
    }

    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

    this.native3d = new Native3DLayers(regions, complexes);
    this.createComplexMarkers();

    this.keepBasemap();
    this.watchTiles();
    this.map.on('style.load', () => {
      this.focusHidden.clear();
      // 층을 새로 만들므로, 같은 자리라도 다시 보이게 한다
      this.overlayAt = this.linesAt = this.focusAt = '';
      tidyBaseLabels(this.map);
      this.applyLighting();
      this.installSatelliteLayer();
      this.installDataLayers();
      this.setRegionState(this.selectedName, { selected: true });
      this.drawDevelopment();
      this.installLanduseAndAmenityLayers();
      this.orderPoiLabels();
      this.installRealBuildings3D();
      this.installAnalysisOverlayLayers();
      this.installSudogwonAptsLayer();
      this.syncSelectedAptStyle();
      this.native3d.install(this.map, this.findFirstLabelLayer());
      this.native3d.setTheme(this.mood === 'night');
      this.native3d.setToggles({
        towers: this.toggles.towers,
        gtxArcs: this.toggles.gtxArcs,
        complexPins: this.toggles.complexPins,
      });
      this.native3d.setGradeFilter(this.gradeFilter);
      this.native3d.setSelected(this.selectedName);
      this.native3d.setSelectedComplex(this.selectedComplexId);
      this.native3d.updateTargets(this.regions, this.currentMetric);
      this.syncMarkerVisibility();

      this.renderAnalysisOverlay(this.lastAnalysis);
    });

    this.map.on('zoom', () => {
      this.syncMarkerVisibility();
      const z = this.map.getZoom();
      this.cb.onZoomChange(z, z >= COMPLEX_ZOOM_THRESHOLD);
    });
    this.map.on('zoomend', () => this.syncMarkerVisibility());
    this.map.on('moveend', () => this.syncMarkerVisibility());

    this.map.on('moveend', () => { this.focusing = null; });
    this.map.on('idle', () => {
      this.syncMarkerVisibility();
      this.drawBuildingDetail();
    });

    if (this.lite) this.lowerResolutionWhenSlow();
    this.bindInteractions();
  }

  /** 움직임이 멎고도 지도 조각이 오래 안 오면 '받는 중'이라고만 알린다. 실패 여부는 keepBasemap 이 따로 가린다. */
  private watchTiles(): void {
    let timer = 0, shown = false;
    const show = (on: boolean) => { if (on !== shown) { shown = on; this.cb.onMapLoading?.(on); } };
    const pending = () => this.basemapReady && !this.map.areTilesLoaded();
    this.map.on('moveend', () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => show(pending()), 1500);
    });
    this.map.on('render', () => { if (shown && !pending()) show(false); });
  }

  private basemapReady = false;

  /** 배경 지도 양식이나 타일 목록이 끊기면 정해진 횟수만 다시 받고, 끝내 안 되면 알린다. */
  private keepBasemap(): void {
    const delays = [800, 2000, 5000];
    let tries = 0;
    let timer = 0;
    const missingTiles = () => {
      const src = this.map.getSource('openmaptiles') as (maplibregl.VectorTileSource & { tiles?: string[]; load?: () => void }) | undefined;
      return src && !src.tiles ? src : null;
    };
    const again = () => {
      timer = 0;
      if (!this.basemapReady) this.map.setStyle(LIGHTING_MOODS[this.mood].basemap, { diff: false });
      else missingTiles()?.load?.();
    };
    const restart = () => {
      tries = 0;
      this.cb.onBasemapState?.('retrying', restart);
      again();
    };
    this.map.on('styledata', () => { this.basemapReady = true; });
    this.map.on('style.load', () => { if (!missingTiles()) this.cb.onBasemapState?.('ok', restart); });
    this.map.on('sourcedata', (e) => {
      if (e.sourceId === 'openmaptiles' && e.sourceDataType === 'metadata') { tries = 0; this.cb.onBasemapState?.('ok', restart); }
    });
    // 타일 한 장이 끊기면 그 자리가 빈 채로 남는다. 끊긴 것만 다시 받는다. (없는 타일 404 는 오류로 오지 않는다)
    type TileEvent = { sourceId?: string; tile?: { tileID: { canonical: { x: number; y: number; z: number } } } };
    const lost = new Map<string, { sourceId: string; at: { x: number; y: number; z: number }; tries: number }>();
    const tileOf = (e: TileEvent) => {
      const at = e.tile?.tileID?.canonical;
      return at && e.sourceId ? { key: `${e.sourceId}/${at.z}/${at.x}/${at.y}`, sourceId: e.sourceId, at: { x: at.x, y: at.y, z: at.z } } : null;
    };
    const refresh = (t: { sourceId: string; at: { x: number; y: number; z: number } }) => {
      if (this.map.getSource(t.sourceId)) this.map.refreshTiles(t.sourceId, [t.at]);
    };
    const restartTiles = () => {
      const all = [...lost.values()];
      lost.clear();
      this.cb.onBasemapState?.('ok', restart);
      all.forEach(refresh);
    };
    const tileFailed = (e: TileEvent): boolean => {
      const t = tileOf(e);
      if (!t) return false;
      const rec = lost.get(t.key) ?? { ...t, tries: 0 };
      lost.set(t.key, rec);
      if (rec.tries >= delays.length) this.cb.onBasemapState?.('partial', restartTiles);
      else window.setTimeout(() => { if (lost.get(t.key) === rec) refresh(rec); }, delays[rec.tries++]);
      return true;
    };
    this.map.on('sourcedata', (e) => {
      if (!lost.size) return;
      const t = tileOf(e as TileEvent);
      if (t && lost.delete(t.key) && !lost.size) this.cb.onBasemapState?.('ok', restart);
    });
    this.map.on('error', (e) => {
      if (this.basemapReady && tileFailed(e as unknown as TileEvent)) return;
      const failed = !this.basemapReady || ((e as { sourceId?: string }).sourceId === 'openmaptiles' && missingTiles());
      if (!failed) { console.warn('지도 자료', e.error?.message); return; }
      if (timer) return;
      if (tries >= delays.length) { this.cb.onBasemapState?.('failed', restart); return; }
      this.cb.onBasemapState?.('retrying', restart);
      timer = window.setTimeout(again, delays[tries++]);
    });
  }

  /** 상세 창이 아래에서 올라오는 좁은 화면인지 */
  private get sheetMode(): boolean {
    return window.innerWidth <= 820;
  }

  /** 상세 창이 가리는 아래쪽 높이. 창이 열린 것으로 보고 잰다. */
  private sheetHeight(): number {
    if (!this.sheetMode) return 0;
    const head = document.querySelector<HTMLElement>('#detail-drawer .drawer-head')?.offsetHeight ?? 80;
    return document.body.classList.contains('drawer-peek') ? head : document.getElementById('detail-drawer')?.offsetHeight ?? 0;
  }

  /** fitBounds 의 여백은 지도에 남은 여백에 더해지므로 그만큼 뺀다. */
  private sheetPadding(): maplibregl.PaddingOptions {
    const now = this.map.getPadding();
    return { top: Math.max(0, 150 - (now.top ?? 0)), bottom: Math.max(0, this.sheetHeight() + 24 - (now.bottom ?? 0)), left: 28, right: 28 };
  }

  /** 상세 창을 내리거나 닫으면 보던 자리를 드러난 지도 가운데로 옮긴다. */
  public syncDrawerInset(): void {
    if (!this.sheetMode) return;
    // 날아가는 중에 여백만 바꾸면 도중에 멈추므로 목적지로 다시 보낸다.
    if (this.focusing) return this.focusOn(this.focusing.at, this.focusing.zoom, this.focusing.bearing);
    const open = document.body.classList.contains('drawer-open');
    this.map.easeTo({ padding: { top: open ? 72 : 0, bottom: open ? this.sheetHeight() : 0, left: 0, right: 0 }, duration: 300 });
  }

  /** 겹치면 위 층의 이름이 남는다. 역과 학교를 상점보다 먼저 보이게 한다. */
  private orderPoiLabels(): void {
    for (const kind of ['culture', 'retail', 'park', 'hospital', 'school', 'transit']) {
      if (this.map.getLayer(`${kind}-poi-label`)) this.map.moveLayer(`${kind}-poi-label`);
    }
  }

  private indexRegions(): void {
    for (const feat of this.baseGeojson.features) {
      const regName = feat.properties?.region as string | undefined;
      if (!regName || this.regionFeatureId.has(regName)) continue;
      this.regionFeatureId.set(regName, String(feat.properties!.fullKey));
      const b = computeGeomBounds(feat.geometry);
      if (b) this.regionBoundsMap.set(regName, b);
    }
  }

  /** 단지 자료는 첫 화면 뒤에 도착한다. */
  public setApts(apts: RealAptComplex[]): void {
    this.sudogwonApts = apts;
    this.aptById.clear();
    this.aptCountByRegion.clear();
    for (const a of apts) {
      this.aptById.set(a.id, a);
      this.aptCountByRegion.set(a.region, (this.aptCountByRegion.get(a.region) || 0) + 1);
    }
    this.indexRegions();
    // 아직 양식을 읽는 중이면 style.load 에서 함께 설치된다.
    if (!this.map.getSource('korea-sigungu')) return;
    this.installSudogwonAptsLayer();
    this.syncPoiFocus();
    this.syncSelectedAptStyle();
    this.refreshGeoJson();
  }

  /** 움직이는 동안 프레임이 계속 늦으면 해상도를 한 단계만 낮춘다. */
  private lowerResolutionWhenSlow(): void {
    let last = 0;
    let total = 0;
    let frames = 0;
    this.map.on('movestart', () => { last = 0; total = 0; frames = 0; });
    this.map.on('render', () => {
      if (!this.map.isMoving()) return;
      const now = performance.now();
      if (last) { total += now - last; frames++; }
      last = now;
    });
    this.map.on('moveend', () => {
      if (frames >= 20 && total / frames > 40 && this.map.getPixelRatio() > 1.5) this.map.setPixelRatio(1.5);
    });
  }

  private createComplexMarkers(): void {
    const catEmoji: Record<FlagshipComplex['category'], string> = {
      landmark: '🗼',
      reconstruct: '🏗️',
      mega: '🏘️',
      luxury: '✨',
      sky: '🏙️',
    };

    for (const c of this.complexes) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `complex-pin cat-${c.category}`;
      el.innerHTML = `
        <span class="cp-ico">${catEmoji[c.category]}</span>
        <span class="cp-name">${c.name}</span>
      `;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.selectComplex(c.id, true);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -10] })
        .setLngLat([c.lng, c.lat])
        .addTo(this.map);

      this.complexMarkers.push({ marker, el, complex: c });
    }
    this.syncMarkerVisibility();
  }

  private syncMarkerVisibility(): void {
    const show = this.toggles.complexPins && !this.poiFocus && this.map.getZoom() >= COMPLEX_ZOOM_THRESHOLD;
    const next = `${show}|${this.coveredPinId}`;
    if (next === this.markerState) return;
    this.markerState = next;
    for (const item of this.complexMarkers) {
      const on = show && item.complex.id !== this.coveredPinId;
      item.el.classList.toggle('is-visible', on);
      // Force display:none so MapLibre Marker's inline opacity cannot leave pins visible at macro zoom
      item.el.style.display = on ? 'inline-flex' : 'none';
    }
  }

  private buildStyledGeoJson(): GeoJSON.FeatureCollection {
    const bounds = computeMetricBounds(this.regions, this.currentMetric);
    const isDark = this.mood === 'night';
    const features = this.baseGeojson.features.map((feat) => {
      const regName = feat.properties?.region as string | undefined;
      const r = regName ? this.regionByName.get(regName) : undefined;
      const aptCount = regName ? (this.aptCountByRegion.get(regName) || 0) : 0;
      if (!r) {
        return {
          ...feat,
          properties: {
            ...feat.properties,
            hasData: false,
            hasApts: aptCount > 0,
            aptCount,
            visible: aptCount > 0 && this.gradeFilter === 'all',
            fillColor: aptCount > 0 ? (isDark ? '#334155' : '#94a3b8') : (isDark ? '#111827' : '#cbd5e1'),
            opBase: isDark ? 0.1 : 0.06,
            opHover: aptCount > 0 ? 0.16 : isDark ? 0.1 : 0.06,
            opSelected: 0.22,
          },
        };
      }
      const norm = getMetricNormalized(r, this.currentMetric, bounds);
      const color = colorForMetric(r, this.currentMetric, norm, GRADE_COLORS);
      const matches = this.gradeFilter === 'all' || r.gradeKey === this.gradeFilter;

      return {
        ...feat,
        properties: {
          ...feat.properties,
          hasData: true,
          hasApts: aptCount > 0,
          aptCount,
          region: r.region,
          shortName: r.shortName,
          visible: matches,
          fillColor: color,
          opBase: !matches ? 0.02 : isDark ? 0.13 : 0.11,
          opHover: matches ? 0.2 : 0.02,
          opSelected: matches ? 0.26 : 0.02,
          score: r.score,
        },
      };
    });

    return { type: 'FeatureCollection', features };
  }

  private buildRegionLabelsGeoJson(): GeoJSON.FeatureCollection {
    return {
      type: 'FeatureCollection',
      features: this.regions.map((r) => {
        const aptCount = this.aptCountByRegion.get(r.region) || 0;
        const metricTxt = formatMetricValue(r, this.currentMetric);
        const sub = aptCount > 0 ? `${metricTxt} · ${aptCount}단지` : metricTxt;
        return {
          type: 'Feature',
          properties: {
            region: r.region,
            name: r.shortName,
            labelText: `${r.shortName}\n${sub}`,
          },
          geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
        };
      }),
    };
  }

  private installDataLayers(): void {
    const styled = this.buildStyledGeoJson();
    const isDark = this.mood === 'night';

    if (this.map.getSource('korea-sigungu')) {
      (this.map.getSource('korea-sigungu') as maplibregl.GeoJSONSource).setData(styled);
    } else {
      this.map.addSource('korea-sigungu', { type: 'geojson', data: styled, promoteId: 'fullKey' });
    }

    const labelLayerId = this.findFirstLabelLayer();

    if (!this.map.getLayer('sigungu-fill')) {
      this.map.addLayer(
        {
          id: 'sigungu-fill',
          type: 'fill',
          source: 'korea-sigungu',
          layout: { visibility: this.toggles.boundaries ? 'visible' : 'none' },
          paint: {
            'fill-color': ['get', 'fillColor'],
            'fill-opacity': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10.5, REGION_FILL_OPACITY,
              13.2, this.buildingColorMode === 'heatmap' ? 0.16 : 0,
            ],
          },
        },
        labelLayerId
      );
    }

    if (!this.map.getLayer('sigungu-line')) {
      this.map.addLayer(
        {
          id: 'sigungu-line',
          type: 'line',
          source: 'korea-sigungu',
          layout: { visibility: this.toggles.boundaries ? 'visible' : 'none' },
          paint: {
            'line-color': [
              'case',
              IS_SELECTED, isDark ? '#38bdf8' : '#0284c7',
              IS_HOVERED, '#38bdf8',
              ['get', 'hasData'], ['get', 'fillColor'],
              isDark ? 'rgba(148,163,184,0.16)' : 'rgba(71,85,105,0.22)',
            ],
            'line-width': ['case', IS_SELECTED, 2.8, IS_HOVERED, 1.9, ['get', 'hasData'], 1.15, 0.4],
            'line-opacity': ['interpolate', ['linear'], ['zoom'], 10.0, 0.8, 13.8, 0.42],
          },
        },
        labelLayerId
      );
    }

    const labelPoints = this.buildRegionLabelsGeoJson();
    if (!this.map.getSource('region-labels')) {
      this.map.addSource('region-labels', { type: 'geojson', data: labelPoints, promoteId: 'region' });
    } else {
      (this.map.getSource('region-labels') as maplibregl.GeoJSONSource).setData(labelPoints);
    }
    if (!this.map.getLayer('region-labels-layer')) {
      this.map.addLayer({
        id: 'region-labels-layer',
        type: 'symbol',
        source: 'region-labels',
        minzoom: 8.4,
        maxzoom: 12.6,
        layout: {
          'text-field': ['get', 'labelText'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 8.4, 9.5, 11.2, 11.5],
          'text-line-height': 1.2,
          'text-anchor': 'center',
          'text-allow-overlap': false,
          'text-padding': 4,
        },
        paint: {
          'text-color': [
            'case',
            IS_SELECTED, isDark ? '#7dd3fc' : '#0369a1',
            isDark ? 'rgba(241,245,249,0.94)' : 'rgba(15,23,42,0.92)',
          ],
          'text-halo-color': isDark ? 'rgba(9,13,22,0.92)' : 'rgba(255,255,255,0.96)',
          'text-halo-width': 2.0,
        },
      });
    }
  }

  private installLanduseAndAmenityLayers(): void {
    if (!this.map.getSource('openmaptiles')) return;
    const isDark = this.mood === 'night';
    const labelLayerId = this.findFirstLabelLayer();

    // Subtle crisp boundary outlines for ALL residential / apartment complex plots nationwide
    if (!this.map.getLayer('all-complex-landuse-outline')) {
      this.map.addLayer(
        {
          id: 'all-complex-landuse-outline',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'landuse',
          minzoom: 12.5,
          filter: ['==', ['get', 'class'], 'residential'],
          paint: {
            'line-color': isDark ? 'rgba(56, 189, 248, 0.25)' : 'rgba(2, 132, 199, 0.22)',
            'line-width': 1.0,
            'line-dasharray': [2, 2],
          },
        },
        labelLayerId
      );
    }

    // Highlight ALL real school grounds (초등학교/중학교/고등학교/대학교) campus footprints!
    if (!this.map.getLayer('school-grounds-fill')) {
      this.map.addLayer(
        {
          id: 'school-grounds-fill',
          type: 'fill',
          source: 'openmaptiles',
          'source-layer': 'landuse',
          minzoom: 11.5,
          filter: ['==', ['get', 'class'], 'school'],
          layout: { visibility: this.toggles.schools ? 'visible' : 'none' },
          paint: {
            'fill-color': isDark ? '#10b981' : '#34d399',
            'fill-opacity': isDark ? 0.26 : 0.22,
          },
        },
        labelLayerId
      );
    }
    if (!this.map.getLayer('school-grounds-outline')) {
      this.map.addLayer(
        {
          id: 'school-grounds-outline',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'landuse',
          minzoom: 11.5,
          filter: ['==', ['get', 'class'], 'school'],
          layout: { visibility: this.toggles.schools ? 'visible' : 'none' },
          paint: {
            'line-color': '#10b981',
            'line-width': 1.6,
            'line-opacity': isDark ? 0.78 : 0.72,
          },
        },
        labelLayerId
      );
    }

    // Dedicated School POI pins + Korean labels (초/중/고 color-coded!)
    if (!this.map.getLayer('school-poi-circle')) {
      this.map.addLayer({
        id: 'school-poi-circle',
        type: 'circle',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 12.1,
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['school', 'college', 'university', 'kindergarten']],
        ],
        layout: { visibility: this.toggles.schools ? 'visible' : 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.1, 4.2, 15.5, 6.8],
          'circle-color': [
            'case',
            ['in', '초', ['coalesce', ['get', 'name:ko'], ['get', 'name'], '']], '#10b981',
            ['in', '중', ['coalesce', ['get', 'name:ko'], ['get', 'name'], '']], '#0ea5e9',
            ['in', '고', ['coalesce', ['get', 'name:ko'], ['get', 'name'], '']], '#f59e0b',
            ['==', ['get', 'class'], 'kindergarten'], '#f472b6',
            '#8b5cf6',
          ],
          'circle-stroke-width': 1.8,
          'circle-stroke-color': isDark ? '#0f172a' : '#ffffff',
        },
      });
    }

    if (!this.map.getLayer('school-poi-label')) {
      this.map.addLayer({
        id: 'school-poi-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 12.6,
        filter: [
          'all',
          ['in', ['get', 'class'], ['literal', ['school', 'college', 'kindergarten', 'university']]],
          ['has', 'name'],
        ],
        layout: {
          visibility: this.toggles.schools ? 'visible' : 'none',
          'text-field': KOREAN_NAME,
          'symbol-sort-key': POI_RANK,
          'text-padding': 6,
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.6, 10, 15.5, 11.8],
          'text-offset': [0, 0.95],
          'text-anchor': 'top',
          'text-max-width': 10,
        },
        paint: {
          'text-color': isDark ? '#a7f3d0' : '#065f46',
          'text-halo-color': isDark ? 'rgba(9, 13, 22, 0.92)' : 'rgba(255, 255, 255, 0.96)',
          'text-halo-width': 1.6,
        },
      });
    }

    // Dedicated Subway / Rail station POI markers + Korean labels
    if (!this.map.getLayer('transit-poi-circle')) {
      this.map.addLayer({
        id: 'transit-poi-circle',
        type: 'circle',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 12.2,
        filter: [
          'any',
          ['in', ['get', 'class'], ['literal', ['rail', 'railway', 'subway', 'tram']]],
          ['in', ['get', 'subclass'], ['literal', ['subway', 'station', 'rail', 'light_rail', 'halt']]],
        ],
        layout: { visibility: this.toggles.transit ? 'visible' : 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.2, 4.2, 15.5, 6.4],
          'circle-color': '#6366f1',
          'circle-stroke-width': 1.8,
          'circle-stroke-color': isDark ? '#0f172a' : '#ffffff',
        },
      });
    }

    if (!this.map.getLayer('transit-poi-label')) {
      this.map.addLayer({
        id: 'transit-poi-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 12.6,
        filter: [
          'all',
          [
            'any',
            ['in', ['get', 'class'], ['literal', ['rail', 'railway', 'subway', 'tram']]],
            ['in', ['get', 'subclass'], ['literal', ['subway', 'station', 'rail', 'light_rail', 'halt']]],
          ],
          ['has', 'name'],
        ],
        layout: {
          visibility: this.toggles.transit ? 'visible' : 'none',
          'text-field': KOREAN_NAME,
          'symbol-sort-key': POI_RANK,
          'text-padding': 26,
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.8, 10, 15.5, 11.5],
          'text-offset': [0, 0.9],
          'text-anchor': 'top',
        },
        paint: {
          'text-color': isDark ? '#c7d2fe' : '#312e81',
          'text-halo-color': isDark ? 'rgba(9, 13, 22, 0.92)' : 'rgba(255, 255, 255, 0.96)',
          'text-halo-width': 1.5,
        },
      });
    }

    // Highlight real subway / rail lines clearly at neighborhood zoom
    if (!this.map.getLayer('rail-lines-highlight')) {
      this.map.addLayer(
        {
          id: 'rail-lines-highlight',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'transportation',
          minzoom: 11.8,
          filter: ['in', ['get', 'class'], ['literal', ['rail', 'transit']]],
          layout: { visibility: this.toggles.transit ? 'visible' : 'none' },
          paint: {
            'line-color': isDark ? '#818cf8' : '#4f46e5',
            'line-width': ['interpolate', ['linear'], ['zoom'], 11.8, 1.4, 15.5, 3.2],
            'line-opacity': isDark ? 0.65 : 0.55,
          },
        },
        labelLayerId
      );
    }

    // Hospital campus grounds + POI
    if (!this.map.getLayer('hospital-grounds-fill')) {
      this.map.addLayer(
        {
          id: 'hospital-grounds-fill',
          type: 'fill',
          source: 'openmaptiles',
          'source-layer': 'landuse',
          minzoom: 12.0,
          filter: ['==', ['get', 'class'], 'hospital'],
          layout: { visibility: this.toggles.hospitals ? 'visible' : 'none' },
          paint: { 'fill-color': '#f43f5e', 'fill-opacity': isDark ? 0.24 : 0.16 },
        },
        labelLayerId
      );
    }
    if (!this.map.getLayer('hospital-poi-circle')) {
      this.map.addLayer({
        id: 'hospital-poi-circle',
        type: 'circle',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 12.6,
        filter: ['all', ['in', ['get', 'class'], ['literal', ['hospital', 'doctors']]], POI_DENSITY],
        layout: { visibility: this.toggles.hospitals ? 'visible' : 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.6, 3.8, 15.5, 6.0],
          'circle-color': '#f43f5e',
          'circle-stroke-width': 1.6,
          'circle-stroke-color': isDark ? '#0f172a' : '#ffffff',
        },
      });
    }
    if (!this.map.getLayer('hospital-poi-label')) {
      this.map.addLayer({
        id: 'hospital-poi-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 13.4,
        filter: ['all', ['in', ['get', 'class'], ['literal', ['hospital', 'doctors']]], POI_DENSITY, ['has', 'name']],
        layout: {
          visibility: this.toggles.hospitals ? 'visible' : 'none',
          'text-field': KOREAN_NAME,
          'symbol-sort-key': POI_RANK,
          'text-padding': 6,
          'text-font': ['Noto Sans Regular'],
          'text-size': 10.5,
          'text-offset': [0, 0.85],
          'text-anchor': 'top',
        },
        paint: {
          'text-color': isDark ? '#fda4af' : '#9f1239',
          'text-halo-color': isDark ? 'rgba(9,13,22,0.92)' : 'rgba(255,255,255,0.95)',
          'text-halo-width': 1.4,
        },
      });
    }

    // Parks & green space POI
    if (!this.map.getLayer('park-poi-circle')) {
      this.map.addLayer({
        id: 'park-poi-circle',
        type: 'circle',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 12.6,
        filter: ['all', ['in', ['get', 'class'], ['literal', ['park', 'garden']]], POI_DENSITY],
        layout: { visibility: this.toggles.parks ? 'visible' : 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.6, 3.6, 15.5, 5.6],
          'circle-color': '#22c55e',
          'circle-stroke-width': 1.4,
          'circle-stroke-color': isDark ? '#0f172a' : '#ffffff',
        },
      });
    }
    if (!this.map.getLayer('park-poi-label')) {
      this.map.addLayer({
        id: 'park-poi-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 13.4,
        filter: ['all', ['in', ['get', 'class'], ['literal', ['park', 'garden']]], POI_DENSITY, ['has', 'name']],
        layout: {
          visibility: this.toggles.parks ? 'visible' : 'none',
          'text-field': KOREAN_NAME,
          'symbol-sort-key': POI_RANK,
          'text-padding': 6,
          'text-font': ['Noto Sans Regular'],
          'text-size': 10.5,
          'text-offset': [0, 0.85],
          'text-anchor': 'top',
        },
        paint: {
          'text-color': isDark ? '#86efac' : '#166534',
          'text-halo-color': isDark ? 'rgba(9,13,22,0.92)' : 'rgba(255,255,255,0.95)',
          'text-halo-width': 1.4,
        },
      });
    }

    // Retail: malls, department stores, supermarkets, markets
    if (!this.map.getLayer('retail-poi-circle')) {
      this.map.addLayer({
        id: 'retail-poi-circle',
        type: 'circle',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 12.9,
        filter: ['all', [
          'any',
          ['in', ['get', 'class'], ['literal', ['grocery', 'shopping', 'marketplace']]],
          ['in', ['get', 'subclass'], ['literal', ['supermarket', 'department_store', 'mall', 'convenience', 'marketplace']]],
        ], POI_DENSITY, ['any', ['!=', ['get', 'subclass'], 'convenience'], ['>=', ['zoom'], 16]]],
        layout: { visibility: this.toggles.retail ? 'visible' : 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.9, 3.3, 15.5, 5.2],
          'circle-color': '#f97316',
          'circle-stroke-width': 1.3,
          'circle-stroke-color': isDark ? '#0f172a' : '#ffffff',
        },
      });
    }
    if (!this.map.getLayer('retail-poi-label')) {
      this.map.addLayer({
        id: 'retail-poi-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 13.8,
        filter: [
          'all',
          [
            'any',
            ['in', ['get', 'class'], ['literal', ['grocery', 'shopping', 'marketplace']]],
            ['in', ['get', 'subclass'], ['literal', ['supermarket', 'department_store', 'mall', 'marketplace']]],
          ],
          POI_DENSITY, ['has', 'name'],
        ],
        layout: {
          visibility: this.toggles.retail ? 'visible' : 'none',
          'text-field': KOREAN_NAME,
          'symbol-sort-key': POI_RANK,
          'text-padding': 6,
          'text-font': ['Noto Sans Regular'],
          'text-size': 10,
          'text-offset': [0, 0.85],
          'text-anchor': 'top',
        },
        paint: {
          'text-color': isDark ? '#fdba74' : '#9a3412',
          'text-halo-color': isDark ? 'rgba(9,13,22,0.92)' : 'rgba(255,255,255,0.95)',
          'text-halo-width': 1.3,
        },
      });
    }

    // Culture & sports (library, museum, cinema, theatre, stadium)
    if (!this.map.getLayer('culture-poi-circle')) {
      this.map.addLayer({
        id: 'culture-poi-circle',
        type: 'circle',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 12.8,
        filter: ['all', ['in', ['get', 'class'], ['literal', ['library', 'museum', 'theatre', 'cinema', 'stadium', 'attraction']]], POI_DENSITY],
        layout: { visibility: this.toggles.culture ? 'visible' : 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.8, 3.6, 15.5, 5.6],
          'circle-color': '#14b8a6',
          'circle-stroke-width': 1.4,
          'circle-stroke-color': isDark ? '#0f172a' : '#ffffff',
        },
      });
    }
    if (!this.map.getLayer('culture-poi-label')) {
      this.map.addLayer({
        id: 'culture-poi-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 13.5,
        filter: ['all', ['in', ['get', 'class'], ['literal', ['library', 'museum', 'theatre', 'cinema', 'stadium', 'attraction']]], POI_DENSITY, ['has', 'name']],
        layout: {
          visibility: this.toggles.culture ? 'visible' : 'none',
          'text-field': KOREAN_NAME,
          'symbol-sort-key': POI_RANK,
          'text-padding': 6,
          'text-font': ['Noto Sans Regular'],
          'text-size': 10.2,
          'text-offset': [0, 0.85],
          'text-anchor': 'top',
        },
        paint: {
          'text-color': isDark ? '#5eead4' : '#115e59',
          'text-halo-color': isDark ? 'rgba(9,13,22,0.92)' : 'rgba(255,255,255,0.95)',
          'text-halo-width': 1.3,
        },
      });
    }

    // Major Korean Job Hubs (GBD, YBD, CBD, 판교, 성수, 마곡, G밸리, 송도, 센텀시티...)
    // Plain Korean labels + circle dot (avoid emoji codepoints that 404 on OpenFreeMap glyph server)
    const jobGeo: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: JOB_HUBS.map((h) => ({
        type: 'Feature',
        properties: { name: h.short, tier: h.tier },
        geometry: { type: 'Point', coordinates: [h.lng, h.lat] },
      })),
    };
    if (!this.map.getSource('job-hubs')) {
      this.map.addSource('job-hubs', { type: 'geojson', data: jobGeo });
    }
    if (!this.map.getLayer('job-hubs-dot')) {
      this.map.addLayer({
        id: 'job-hubs-dot',
        type: 'circle',
        source: 'job-hubs',
        minzoom: 9.2,
        maxzoom: 14.5,
        layout: { visibility: this.toggles.jobHubs ? 'visible' : 'none' },
        paint: {
          'circle-radius': ['case', ['==', ['get', 'tier'], 1], 5.5, 4.4],
          'circle-color': '#eab308',
          'circle-stroke-width': 2.0,
          'circle-stroke-color': isDark ? '#0f172a' : '#fffbeb',
        },
      });
    }
    if (!this.map.getLayer('job-hubs-layer')) {
      this.map.addLayer({
        id: 'job-hubs-layer',
        type: 'symbol',
        source: 'job-hubs',
        minzoom: 9.2,
        maxzoom: 14.5,
        layout: {
          visibility: this.toggles.jobHubs ? 'visible' : 'none',
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 9.2, 10.5, 13.0, 12.2],
          'text-offset': [0, 0.95],
          'text-anchor': 'top',
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': isDark ? '#fde047' : '#92400e',
          'text-halo-color': isDark ? 'rgba(9, 13, 22, 0.92)' : 'rgba(255, 251, 235, 0.96)',
          'text-halo-width': 2.0,
        },
      });
    }
  }

  private findBeforeRoadOrLabelLayer(): string | undefined {
    const layers = this.map.getStyle()?.layers;
    if (!layers) return undefined;
    for (const l of layers) {
      if (l.type === 'line' && (l.id.includes('road') || l.id.includes('highway') || l.id.includes('street'))) {
        return l.id;
      }
      if (l.type === 'symbol' && (l.layout as Record<string, unknown> | undefined)?.['text-field']) {
        return l.id;
      }
    }
    return undefined;
  }

  private installSatelliteLayer(): void {
    if (!this.map.getSource('esri-satellite')) {
      this.map.addSource('esri-satellite', {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        attribution: 'Imagery © Esri',
        maxzoom: 19,
      });
    }
    if (!this.map.getLayer('satellite-imagery')) {
      const beforeId = this.findBeforeRoadOrLabelLayer();
      this.map.addLayer(
        {
          id: 'satellite-imagery',
          type: 'raster',
          source: 'esri-satellite',
          layout: { visibility: this.toggles.satellite ? 'visible' : 'none' },
          paint: {
            'raster-opacity': 0.94,
            'raster-saturation': -0.05,
            'raster-contrast': 0.06,
          },
        },
        beforeId
      );
    }
  }

  private installRealBuildings3D(): void {
    for (const oldId of ['building', 'building-top', 'building-3d', 'real-buildings-flat', 'real-buildings-outline', 'real-buildings-3d', 'building-detail']) {
      if (this.map.getLayer(oldId)) this.map.removeLayer(oldId);
    }
    if (!this.map.getSource('openmaptiles')) return;
    const labelLayerId = this.findFirstLabelLayer();
    const visibility = this.toggles.buildings3d ? 'visible' : 'none';
    this.map.addLayer(
      {
        id: 'real-buildings-flat',
        source: 'openmaptiles',
        'source-layer': 'building',
        type: 'fill',
        minzoom: 13,
        filter: FLAT_FILTER,
        layout: { visibility },
        paint: { 'fill-color': flatColor(this.mood), 'fill-antialias': false },
      },
      labelLayerId
    );
    // 가까이 볼 때만 땅과 만나는 선을 그린다.
    this.map.addLayer(
      {
        id: 'real-buildings-outline',
        source: 'openmaptiles',
        'source-layer': 'building',
        type: 'line',
        minzoom: this.lite ? 16 : 15,
        filter: ['!=', ['get', 'hide_3d'], true],
        layout: { visibility },
        paint: {
          'line-color': this.mood === 'night' ? 'rgba(2, 6, 23, 0.6)' : 'rgba(60, 60, 55, 0.22)',
          'line-width': 1.2,
        },
      },
      labelLayerId
    );
    this.map.addLayer(
      {
        id: 'real-buildings-3d',
        source: 'openmaptiles',
        'source-layer': 'building',
        type: 'fill-extrusion',
        minzoom: 14,
        filter: BUILDING_FILTER,
        layout: { visibility },
        paint: buildingPaint(this.buildingColorMode, this.mood),
      },
      labelLayerId
    );
    if (!this.map.getSource('building-detail')) {
      this.map.addSource('building-detail', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0 });
    }
    this.map.addLayer(
      {
        id: 'building-detail',
        source: 'building-detail',
        type: 'fill-extrusion',
        minzoom: 14.5,
        layout: { visibility: this.detailVisibility() },
        paint: detailPaint(this.mood),
      },
      labelLayerId
    );
    if (!this.map.getSource('picked-outline')) {
      this.map.addSource('picked-outline', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0 });
    }
    for (const [id, color, width] of [['picked-outline-halo', '#ffffff', 8], ['picked-outline-line', PICKED_COLOR, 4]] as const) {
      if (this.map.getLayer(id)) this.map.removeLayer(id);
      this.map.addLayer({ id, type: 'line', source: 'picked-outline', minzoom: 14, layout: { 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width } }, labelLayerId);
    }
    this.detailDrawn = false;
  }

  private detailVisibility(): 'visible' | 'none' {
    return this.toggles.buildings3d && this.buildingColorMode === 'architectural' ? 'visible' : 'none';
  }

  /** 확정된 위치의 둘레 건물에만 층 간격 참고선을 그리고, 그 근거를 화면에 알린다. 타일이 다 온 뒤 한 번만 한다. */
  private drawBuildingDetail(): void {
    const at = this.detailAt;
    if (!at || this.detailDrawn || this.map.getZoom() < 14 || !this.map.getBounds().contains([at.lng, at.lat])) return;
    const source = this.map.getSource('building-detail') as maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    this.detailDrawn = true;
    const near = footprintsNear(this.map.querySourceFeatures('openmaptiles', { sourceLayer: 'building' }), at.lng, at.lat);
    source.setData(detailFeatures(near, at.lng, at.lat));
    (this.map.getSource('picked-outline') as maplibregl.GeoJSONSource | undefined)?.setData(pinOutline(near, at.lng, at.lat));
    this.cb.onBuildingBasis(buildingBasis(near, at.lng, at.lat));
  }

  private setDetailAt(at: { lng: number; lat: number } | null): void {
    this.detailAt = at;
    this.detailDrawn = false;
    if (at) return;
    for (const id of ['building-detail', 'picked-outline']) (this.map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
    this.cb.onBuildingBasis(null);
  }

  private installAnalysisOverlayLayers(): void {
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

    if (!this.map.getSource('analysis-rings')) {
      this.map.addSource('analysis-rings', { type: 'geojson', data: empty });
    }
    if (!this.map.getSource('analysis-lines')) {
      this.map.addSource('analysis-lines', { type: 'geojson', data: empty });
    }

    if (!this.map.getSource('amenity-focus')) {
      this.map.addSource('amenity-focus', { type: 'geojson', data: empty });
    }

    const beforeLayer = this.map.getLayer('real-buildings-3d') ? 'real-buildings-3d' : this.findFirstLabelLayer();

    if (!this.map.getLayer('analysis-rings-fill')) {
      this.map.addLayer(
        {
          id: 'analysis-rings-fill',
          type: 'fill',
          source: 'analysis-rings',
          paint: {
            'fill-color': ['get', 'color'],
            'fill-opacity': ['get', 'fillOpacity'],
          },
        },
        beforeLayer
      );
    }
    if (!this.map.getLayer('analysis-rings-line')) {
      this.map.addLayer(
        {
          id: 'analysis-rings-line',
          type: 'line',
          source: 'analysis-rings',
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 2.0,
            'line-dasharray': [3, 2],
            'line-opacity': 0.85,
          },
        },
        beforeLayer
      );
    }
    if (!this.map.getLayer('analysis-lines-layer')) {
      this.map.addLayer({
        id: 'analysis-lines-layer',
        type: 'line',
        source: 'analysis-lines',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 2.2,
          'line-dasharray': [2, 2],
          'line-opacity': 0.9,
        },
      });
    }
    // 점은 언제나 모두 찍고, 이름은 겹치면 가까운 곳부터 남긴다
    const isDark = this.mood === 'night';
    if (!this.map.getLayer('amenity-focus-circle')) {
      this.map.addLayer({
        id: 'amenity-focus-circle',
        type: 'circle',
        source: 'amenity-focus',
        layout: { visibility: 'none' },
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 4.5, 16, 8], 'circle-color': ['get', 'color'], 'circle-stroke-width': 2, 'circle-stroke-color': isDark ? '#0f172a' : '#ffffff' },
      });
    }
    if (!this.map.getLayer('amenity-focus-label')) {
      this.map.addLayer({
        id: 'amenity-focus-label',
        type: 'symbol',
        source: 'amenity-focus',
        layout: {
          visibility: 'none',
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 12.5,
          'text-variable-anchor': ['top', 'bottom', 'right', 'left'],
          'text-radial-offset': 0.9,
          'text-justify': 'auto',
          'text-max-width': 9,
          'text-padding': 3,
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'text-color': isDark ? '#f1f5f9' : '#0f172a', 'text-halo-color': isDark ? 'rgba(9, 13, 22, 0.94)' : 'rgba(255, 255, 255, 0.97)', 'text-halo-width': 1.8 },
      });
    }
  }

  private installSudogwonAptsLayer(): void {
    if (!this.sudogwonApts.length) return;
    const isDark = this.mood === 'night';
    // 나중에 도착해도 GTX·기둥 아래의 원래 순서에 끼워 넣는다.
    const before = this.map.getLayer('gtx-lines-glow') ? 'gtx-lines-glow' : undefined;
    const add = (layer: maplibregl.LayerSpecification) => this.map.addLayer(layer, before);
    const vis = this.toggles.allApts ? 'visible' : 'none';

    if (!this.map.getSource('sudogwon-apts')) {
      const geo: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        // 엉뚱한 지역에 찍힐 단지는 지도에서 빼고 목록·검색으로만 연다.
        features: this.sudogwonApts.filter((a) => a.coordUsable).map((a) => ({
          type: 'Feature',
          properties: {
            id: a.id,
            name: a.name,
            region: a.region,
            dong: a.dong,
            price: a.latestPrice > 0 ? a.latestPrice : a.avgPrice,
            priceLabel: `${(a.latestPrice > 0 ? a.latestPrice : a.avgPrice).toFixed(1)}억`,
            tradeCount: a.tradeCount,
          },
          geometry: { type: 'Point', coordinates: [a.lng, a.lat] },
        })),
      };
      this.map.addSource('sudogwon-apts', {
        type: 'geojson',
        data: geo,
        cluster: true,
        clusterMaxZoom: 11,
        clusterRadius: 44,
      });
    }

    // Cluster bubbles (macro zoom)
    if (!this.map.getLayer('sudogwon-clusters')) {
      add({
        id: 'sudogwon-clusters',
        type: 'circle',
        source: 'sudogwon-apts',
        filter: ['has', 'point_count'],
        layout: { visibility: vis },
        paint: {
          'circle-color': [
            'step',
            ['get', 'point_count'],
            '#38bdf8',
            50, '#10e8a5',
            200, '#f59e0b',
            600, '#ff4d6d',
          ],
          'circle-radius': [
            'step',
            ['get', 'point_count'],
            13,
            50, 17,
            200, 21,
            600, 25,
          ],
          'circle-opacity': isDark ? 0.8 : 0.84,
          'circle-stroke-width': 2,
          'circle-stroke-color': isDark ? '#0f172a' : '#ffffff',
        },
      });
    }

    if (!this.map.getLayer('sudogwon-cluster-count')) {
      add({
        id: 'sudogwon-cluster-count',
        type: 'symbol',
        source: 'sudogwon-apts',
        filter: ['has', 'point_count'],
        layout: {
          visibility: vis,
          'text-field': ['get', 'point_count_abbreviated'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
        },
        paint: {
          'text-color': '#0b1120',
        },
      });
    }

    // Individual apartment dots (unclustered)
    if (!this.map.getLayer('sudogwon-unclustered-dot')) {
      add({
        id: 'sudogwon-unclustered-dot',
        type: 'circle',
        source: 'sudogwon-apts',
        filter: ['!', ['has', 'point_count']],
        minzoom: 10.6,
        layout: { visibility: vis },
        paint: {
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10.6, 3.0,
            13.2, 4.8,
            15.5, 6.8,
          ],
          'circle-color': [
            'interpolate',
            ['linear'],
            ['coalesce', ['get', 'price'], 6],
            3, '#38bdf8',
            8, '#10e8a5',
            15, '#f59e0b',
            28, '#ff4d6d',
          ],
          'circle-opacity': 0.92,
          'circle-stroke-width': 1.4,
          'circle-stroke-color': isDark ? '#0f172a' : '#ffffff',
        },
      });
    }

    // Individual apartment labels (plain Korean + price, NO emoji)
    if (!this.map.getLayer('sudogwon-unclustered-label')) {
      add({
        id: 'sudogwon-unclustered-label',
        type: 'symbol',
        source: 'sudogwon-apts',
        filter: ['!', ['has', 'point_count']],
        minzoom: 12.4,
        layout: {
          visibility: vis,
          'text-field': ['concat', ['get', 'name'], ' ', ['get', 'priceLabel']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.4, 9.5, 15.5, 11.5],
          'text-offset': [0, 0.85],
          'text-anchor': 'top',
          'symbol-sort-key': ['-', 0, ['get', 'tradeCount']],
          'text-padding': 4,
          'text-max-width': 10,
        },
        paint: {
          'text-color': isDark ? '#f1f5f9' : '#0f172a',
          'text-halo-color': isDark ? 'rgba(9, 13, 22, 0.92)' : 'rgba(255, 255, 255, 0.96)',
          'text-halo-width': 1.5,
        },
      });
    }
  }

  /** 진행 중이던 이전 선택을 끊고 확인 중 상태로 시작한다. */
  private beginAnalysis(target: NonNullable<MapApp['analysisTarget']>): NearbyAnalysis {
    this.clearDevelopment();
    this.cancelAnalysis();
    this.analysisTarget = target;
    this.clearPin();
    this.lastAnalysis = this.buildAnalysis(null, null, 'pending');
    this.renderAnalysisOverlay(null);
    this.notifyPicked();
    return this.lastAnalysis;
  }

  private cancelAnalysis(): void {
    this.analysisSeq++;
    this.setDetailAt(null);
    this.analysisAbort?.abort();
    this.analysisAbort = null;
    this.analysisTarget = null;
    this.lastAnalysis = null;
    // 앞 단지로 날아가던 것도 멈춘다
    if (this.focusing) this.map.stop();
    this.notifyPicked();
  }

  private notifyPicked(): void {
    const t = this.analysisTarget;
    this.cb.onPicked(t && { name: t.name, dong: t.dong, state: pickedState(this.lastAnalysis) });
  }

  /** 지금 고른 단지의 확정된 위치로 지도를 옮긴다. 보던 방향은 그대로 둔다. 확정 전이면 움직이지 않는다. */
  public returnToPicked(): boolean {
    const loc = this.lastAnalysis?.location ?? campusPoint(this.lastAnalysis);
    if (!loc || !this.analysisTarget) return false;
    if (this.toggles.orbit) {
      this.setOrbit(false);
      window.dispatchEvent(new CustomEvent('kre:orbit-stopped'));
    }
    this.focusOn(loc, this.analysisTarget.zoom);
    return true;
  }

  private focusOn(loc: { lng: number; lat: number }, zoom: number, bearing = this.map.getBearing()): void {
    this.map.flyTo({
      center: [loc.lng, loc.lat],
      zoom,
      pitch: 60,
      bearing,
      padding: { top: 72, bottom: this.sheetHeight() || 40, left: window.innerWidth >= 1024 ? 240 : 0, right: this.sheetMode || document.body.classList.contains('drawer-peek') ? 0 : 360 },
      duration: 1000,
    });
    this.focusing = this.map.isMoving() ? { at: loc, zoom, bearing } : null;
  }

  /** 단지 선택만 푼다. 동 목록처럼 지역도 단지도 아닌 것을 고를 때 쓴다. */
  public clearPicked(): void {
    this.clearDevelopment();
    this.selectedComplexId = null;
    this.selectedRealAptId = null;
    this.native3d.setSelectedComplex(null);
    this.clearPickedPin();
    this.syncSelectedAptStyle();
  }

  /** 위치를 확정하고 시설까지 받은 뒤 핀·반경·시설·점수·로드뷰를 한 번에 바꾼다. */
  private async runAnalysis(): Promise<void> {
    const target = this.analysisTarget;
    if (!target) return;
    const seq = this.analysisSeq;
    const abort = (this.analysisAbort = new AbortController());
    const found = await this.resolver.resolve(target, abort.signal);
    if (seq !== this.analysisSeq) return;

    let analysis: NearbyAnalysis;
    if (found.status !== 'resolved') {
      analysis = this.buildAnalysis(null, null, found.status === 'error' ? 'location-error' : 'unresolved');
      if (found.status === 'unresolved') analysis.unresolved = found;
      // 단지 전체의 대표 지점은 다른 모양으로만 표시하고, 지도를 옮기거나 시설·로드뷰를 붙이지 않는다.
      const rep = campusPoint(analysis);
      if (rep) this.placePickedPin(rep.lng, rep.lat, target.name, true);
    } else {
      // 지도는 위치가 확정된 뒤에만 움직인다. 추정 좌표나 동네 가운데로는 가지 않는다.
      if (target.fly) this.focusOn(found, target.zoom, target.bearing);
      try {
        analysis = this.buildAnalysis(found, await loadPoisAround(found.lng, found.lat, NEARBY_RADIUS_M), 'ready');
      } catch (err) {
        console.warn('주변 시설을 불러오지 못했습니다.', err);
        analysis = this.buildAnalysis(found, null, 'poi-failed');
      }
      if (seq !== this.analysisSeq) return;
      this.showResolvedPosition(found, target);
    }
    if (found.status !== 'error') analysis.proof = found.proof;
    this.lastAnalysis = analysis;
    this.renderAnalysisOverlay(analysis);
    this.cb.onUpdateAnalysis(analysis);
    this.notifyPicked();
  }

  public retryAnalysis(): void {
    if (!this.analysisTarget) return;
    this.resolver.forget(this.analysisTarget);
    this.cb.onUpdateAnalysis(this.beginAnalysis(this.analysisTarget));
    void this.runAnalysis();
  }

  private showResolvedPosition(loc: ConfirmedLocation, target: NonNullable<MapApp['analysisTarget']>): void {
    this.setDetailAt({ lng: loc.lng, lat: loc.lat });
    this.map.triggerRepaint();
    // 목록에서 고른 단지가 대표 단지와 같은 곳이면, 손으로 넣은 대표 핀 좌표도 함께 바로잡는다.
    const flagship = this.complexMarkers.find(({ complex: c }) =>
      target.flagshipId
        ? c.id === target.flagshipId
        : c.region === target.region && c.dong === target.dong && normalizeName(c.name, c) === normalizeName(target.name, target)
    );
    if (flagship) {
      flagship.marker.setLngLat([loc.lng, loc.lat]);
      this.native3d.moveComplex(flagship.complex.id, loc.lng, loc.lat);
    }
    this.placePickedPin(loc.lng, loc.lat, target.name);
    this.coveredPinId = flagship?.complex.id ?? null;
    this.syncMarkerVisibility();
  }

  private buildAnalysis(location: ConfirmedLocation | null, around: Around | null, status: AnalysisStatus): NearbyAnalysis {
    return {
      status,
      location,
      amenities: status === 'ready' && around ? readAmenities(around, poiAsof()) : null,
      nearestJobs: location ? findNearestJobHubs(location.lat, location.lng, 2) : [],
    };
  }

  /** 고른 종류는 단지를 바꾸거나 지도를 옮겨도 그대로 둔다. 새 자료를 받지 않는다. */
  public setAnalysisFilter(filter: AmenityFilter): void {
    if (filter === this.activeAnalysisFilter) return;
    this.activeAnalysisFilter = filter;
    this.renderAnalysisOverlay(this.lastAnalysis);
    if (this.poiFocus && this.lastAnalysis?.status === 'ready') this.frameNearest();
  }

  /** 지금 지도에 한 종류만 보이는가. 단지를 고르지 않았거나 시설을 못 받았으면 원래 지도를 보인다. */
  public get poiFocus(): AmenityCategory | null {
    const f = this.activeAnalysisFilter, s = this.lastAnalysis?.status;
    return f !== 'all' && this.analysisTarget && (s === 'ready' || s === 'pending') ? f : null;
  }

  /** 고른 종류가 화면에 하나도 없을 때만, 단지와 가까운 세 곳이 함께 보이게 물러난다. */
  private frameNearest(): void {
    const loc = this.lastAnalysis?.location, near = amenityView(this.lastAnalysis?.amenities ?? null, this.activeAnalysisFilter).near.slice(0, 3);
    if (!loc || !near.length) return;
    const box = this.map.getContainer(), wide = window.innerWidth >= 1024, bottom = box.clientHeight - (this.sheetHeight() || 40);
    const seen = near.some((x) => { const p = this.map.project([x.lng, x.lat]); return p.x > (wide ? 320 : 12) && p.x < box.clientWidth - (wide ? 370 : 12) && p.y > 150 && p.y < bottom - 60; });
    if (seen) return;
    const b = new maplibregl.LngLatBounds([loc.lng, loc.lat], [loc.lng, loc.lat]);
    near.forEach((x) => b.extend([x.lng, x.lat]));
    this.map.fitBounds(b, { padding: 50, bearing: this.map.getBearing(), pitch: Math.min(this.map.getPitch(), 45), maxZoom: this.map.getZoom(), duration: 700 });
  }

  /** 한 종류만 볼 때 바탕 시설과 다른 단지 표시를 감추고, 풀면 감추기 전 그대로 되돌린다. 길과 건물은 건드리지 않는다. */
  private syncPoiFocus(): void {
    if (this.poiFocus) {
      const poi = this.map.getStyle().layers.filter((l) => 'source-layer' in l && l['source-layer'] === 'poi').map((l) => l.id);
      for (const id of [...poi, ...HIDE_ON_FOCUS]) {
        if (this.focusHidden.has(id) || !this.map.getLayer(id)) continue;
        this.focusHidden.set(id, this.map.getLayoutProperty(id, 'visibility') === 'none' ? 'none' : 'visible');
        this.map.setLayoutProperty(id, 'visibility', 'none');
      }
    } else this.restorePoi();
    this.syncMarkerVisibility();
  }

  private restorePoi(): void {
    for (const [id, was] of this.focusHidden) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', was);
    this.focusHidden.clear();
  }

  private renderAnalysisOverlay(analysis: NearbyAnalysis | null): void {
    const ringSrc = this.map.getSource('analysis-rings') as maplibregl.GeoJSONSource | undefined;
    const lineSrc = this.map.getSource('analysis-lines') as maplibregl.GeoJSONSource | undefined;
    const focusSrc = this.map.getSource('amenity-focus') as maplibregl.GeoJSONSource | undefined;
    if (!ringSrc || !lineSrc || !focusSrc) return;
    this.syncPoiFocus();

    // 자료를 비워도 화면은 작업 스레드가 타일을 다시 만들 때까지 그대로다. 그래서 바로 숨기고,
    // 새 원은 타일이 준비된 뒤에 보인다. 시설 종류만 바꾸면 원은 두고 선과 점만 숨긴다.
    const gen = ++this.overlayGen;
    const at = analysis?.location ? `${analysis.location.lng},${analysis.location.lat}` : '';
    if (at !== this.overlayAt || !at) {
      this.overlayAt = at;
      showWhenTilesReady(this.map, ['analysis-rings'], RING_LAYERS, () => at !== '' && this.overlayAt === at);
    }
    const kind = at && `${at}|${this.activeAnalysisFilter}`, focusKey = at && this.poiFocus ? kind : '';
    if (kind !== this.linesAt || !kind) {
      this.linesAt = kind;
      showWhenTilesReady(this.map, ['analysis-lines'], LINE_LAYERS, () => kind !== '' && this.linesAt === kind);
    }
    if (focusKey !== this.focusAt || !focusKey) {
      this.focusAt = focusKey;
      showWhenTilesReady(this.map, ['amenity-focus'], FOCUS_LAYERS, () => focusKey !== '' && this.focusAt === focusKey);
    }
    for (const id of [...RING_LAYERS, ...LINE_LAYERS, ...FOCUS_LAYERS]) if (this.map.getLayer(id)) this.map.setFilter(id, ['==', ['get', 'gen'], gen]);

    if (!analysis?.location) {
      ringSrc.setData({ type: 'FeatureCollection', features: [] });
      lineSrc.setData({ type: 'FeatureCollection', features: [] });
      focusSrc.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    const { lng, lat } = analysis.location;
    ringSrc.setData({
      type: 'FeatureCollection',
      features: [
        makeCircleFeature(lng, lat, 1000, { color: '#6366f1', fillOpacity: 0.03, gen }),
        makeCircleFeature(lng, lat, 500, { color: '#0ea5e9', fillOpacity: 0.05, gen }),
        makeCircleFeature(lng, lat, 300, { color: '#10b981', fillOpacity: 0.09, gen }),
      ],
    });

    const view = amenityView(analysis.amenities, this.activeAnalysisFilter);
    lineSrc.setData(amenityLines(analysis.location, view.near, gen));
    focusSrc.setData(amenityPoints(this.poiFocus ? view.items : [], gen));
  }

  /** 확정된 위치에만 놓는 하나뿐인 선택 표식. 확대·회전해도 크기와 글자가 그대로다. */
  private placePickedPin(lng: number, lat: number, name: string, campus = false): void {
    this.pickedPinMarker?.remove();
    const el = document.createElement('div');
    el.className = campus ? 'picked-pin campus' : 'picked-pin';
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', campus ? `공동 단지 대표 지점. ${name}만의 위치가 아님` : `선택 단지 ${name}`);
    const label = document.createElement('span');
    label.className = 'pp-name';
    label.textContent = campus ? '공동 단지 대표 지점' : name;
    el.append(label);
    this.pickedPinMarker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([lng, lat]).addTo(this.map);
  }

  private clearPin(): void {
    this.pickedPinMarker?.remove();
    this.pickedPinMarker = null;
    this.coveredPinId = null;
    this.syncMarkerVisibility();
  }

  private clearPickedPin(): void {
    this.clearPin();
    this.cancelAnalysis();
    this.renderAnalysisOverlay(null);
  }

  public focusAmenity(lng: number, lat: number): void {
    this.map.flyTo({
      center: [lng, lat],
      zoom: Math.max(this.map.getZoom(), 15.6),
      pitch: 58,
      duration: 850,
      essential: true,
    });
  }

  private applyLighting(): void {
    const m = LIGHTING_MOODS[this.mood];
    this.map.setLight({
      anchor: 'map',
      color: m.lightColor,
      intensity: m.lightIntensity,
      position: [1.5, this.sunAzimuth, m.polar],
    });
    if (typeof (this.map as unknown as { setSky?: (cfg: unknown) => void }).setSky === 'function') {
      try {
        (this.map as unknown as { setSky: (cfg: unknown) => void }).setSky({
          'sky-color': m.highColor,
          'horizon-color': m.fogColor,
          'fog-color': m.fogColor,
          'sky-horizon-blend': 0.5,
          'horizon-fog-blend': m.horizonBlend,
          'fog-ground-blend': 0.25,
          'atmosphere-blend': 0.55,
        });
      } catch {
        // Ignore unsupported sky properties
      }
    }
  }

  private findFirstLabelLayer(): string | undefined {
    const layers = this.map.getStyle()?.layers;
    if (!layers) return undefined;
    for (const l of layers) {
      if (l.type === 'symbol' && (l.layout as Record<string, unknown> | undefined)?.['text-field']) {
        return l.id;
      }
    }
    return undefined;
  }

  private bindInteractions(): void {
    const schedule = () => {
      if (this.pointer && !this.hoverFrame) this.hoverFrame = requestAnimationFrame(() => this.updateHover());
    };
    this.map.on('mousemove', (e) => {
      this.pointer = { point: e.point, x: e.originalEvent.clientX, y: e.originalEvent.clientY };
      schedule();
    });
    // 끌거나 확대하는 동안 건너뛴 판정을 멈춘 자리에서 다시 한다.
    this.map.on('dragend', schedule);
    this.map.on('zoomend', schedule);
    this.map.on('mouseout', () => {
      this.pointer = null;
      this.setHover(null);
    });

    this.map.on('click', (e) => {
      const z = this.map.getZoom();

      // Priority 1: clicking a 수도권 apartment dot or label opens its real trade + fair value drawer
      if (this.toggles.allApts) {
        const aptLayers = ['sudogwon-unclustered-dot', 'sudogwon-unclustered-label'].filter((id) =>
          this.map.getLayer(id)
        );
        if (aptLayers.length) {
          // Small hit box makes tapping apartment dots reliable on touch/mobile
          const hitBox: [maplibregl.PointLike, maplibregl.PointLike] = [
            [e.point.x - 6, e.point.y - 6],
            [e.point.x + 6, e.point.y + 6],
          ];
          const aFeats = this.map.queryRenderedFeatures(hitBox, { layers: aptLayers });
          if (aFeats.length > 0) {
            const aid = String(aFeats[0].properties?.id || '');
            const apt = this.aptById.get(aid);
            if (apt) {
              this.selectRealApt(apt, true);
              return;
            }
          }
        }
      }

      // Priority 2: clicking a cluster zooms in to reveal individual complexes
      if (this.toggles.allApts && this.map.getLayer('sudogwon-clusters')) {
        const cFeats = this.map.queryRenderedFeatures(e.point, { layers: ['sudogwon-clusters'] });
        if (cFeats.length > 0) {
          const clusterId = Number(cFeats[0].properties?.cluster_id);
          const src = this.map.getSource('sudogwon-apts') as maplibregl.GeoJSONSource | undefined;
          const geom = cFeats[0].geometry;
          if (src && geom.type === 'Point' && Number.isFinite(clusterId)) {
            src.getClusterExpansionZoom(clusterId).then((zoom) => {
              this.map.easeTo({
                center: geom.coordinates as [number, number],
                zoom: Math.min(15.2, Math.max(zoom + 0.6, 12.6)),
                duration: 600,
              });
            }).catch(() => {});
            return;
          }
        }
      }

      // Close zoom: ignore empty space / roads / non-apartment 3D buildings.
      // If a detail drawer is open, close it quietly.
      if (z >= COMPLEX_ZOOM_THRESHOLD) {
        // 고른 단지·호재는 직접 해제하거나 다른 대상을 고를 때까지 유지한다.
        if (document.body.classList.contains('drawer-open') && !this.development && !this.analysisTarget) {
          this.selectRegion(null, false);
        }
        return;
      }

      // Macro zoom: clicking a region label, optional tower, or district polygon drills into its complexes
      if (this.map.getLayer('region-labels-layer')) {
        const lFeats = this.map.queryRenderedFeatures(e.point, { layers: ['region-labels-layer'] });
        if (lFeats.length > 0 && lFeats[0].properties?.region) {
          const hitRegion = String(lFeats[0].properties.region);
          this.clearPickedPin();
          this.selectedComplexId = null;
          this.native3d.setSelectedComplex(null);
          this.syncMarkerVisibility();
          this.selectRegion(hitRegion, true);
          return;
        }
      }

      const towerLayers = this.toggles.towers ? TOWER_LAYERS.filter((id) => this.map.getLayer(id)) : [];
      const tower = towerLayers.length ? pickHover(this.map.queryRenderedFeatures(e.point, { layers: towerLayers })) : null;
      let hitName: string | null = tower?.key ?? null;
      if (!hitName && this.toggles.boundaries && this.map.getLayer('sigungu-fill')) {
        const feats = this.map.queryRenderedFeatures(e.point, { layers: ['sigungu-fill'] });
        for (const f of feats) {
          if ((f.properties?.hasData || f.properties?.hasApts) && f.properties?.visible) {
            hitName = String(f.properties.region);
            break;
          }
        }
      }

      if (hitName) {
        this.clearPickedPin();
        this.selectedComplexId = null;
        this.native3d.setSelectedComplex(null);
        this.syncMarkerVisibility();
        this.selectRegion(hitName, true);
      } else if (document.body.classList.contains('drawer-open') && !this.analysisTarget) {
        this.selectRegion(null, false);
      }
    });

    this.map.on('dragstart', () => {
      if (this.toggles.orbit) {
        this.setOrbit(false);
        window.dispatchEvent(new CustomEvent('kre:orbit-stopped'));
      }
    });
  }

  /** 프레임마다 한 번, 지도 조회도 한 번만 한다. */
  private updateHover(): void {
    this.hoverFrame = 0;
    if (!this.pointer) return;
    if (this.map.isZooming() || this.map.dragPan.isActive() || this.map.dragRotate.isActive()) {
      this.setHover(null);
      return;
    }
    const layers = hoverLayers({
      close: this.map.getZoom() >= COMPLEX_ZOOM_THRESHOLD,
      apts: this.toggles.allApts,
      towers: this.toggles.towers,
      boundaries: this.toggles.boundaries,
    }).filter((id) => this.map.getLayer(id));
    this.setHover(layers.length ? pickHover(this.map.queryRenderedFeatures(this.pointer.point, { layers })) : null);
  }

  private setHover(next: HoverTarget): void {
    const before = this.hover;
    this.hover = next;
    if (!sameTarget(before, next)) {
      const from = before?.kind === 'region' ? before.key : null;
      const to = next?.kind === 'region' ? next.key : null;
      this.setRegionState(from, { hover: false });
      this.setRegionState(to, { hover: true });
      this.native3d.setHovered(to);
      this.map.getCanvas().style.cursor = next ? 'pointer' : '';
    }
    const { x, y } = this.pointer ?? { x: 0, y: 0 };
    if (next?.kind === 'apt') this.cb.onHoverRealApt(this.aptById.get(next.key) ?? null, x, y);
    else if (next?.kind === 'region') this.cb.onHoverRegion(this.regionByName.get(next.key) ?? null, x, y);
    else if (before) this.cb.onHoverRegion(null, 0, 0);
  }

  private setRegionState(regionName: string | null, state: { hover?: boolean; selected?: boolean }): void {
    if (!regionName) return;
    const id = this.regionFeatureId.get(regionName);
    if (id && this.map.getSource('korea-sigungu')) this.map.setFeatureState({ source: 'korea-sigungu', id }, state);
    if (this.map.getSource('region-labels')) this.map.setFeatureState({ source: 'region-labels', id: regionName }, state);
  }

  private setSelectedName(regionName: string | null): void {
    if (this.selectedName !== regionName) this.setRegionState(this.selectedName, { selected: false });
    this.selectedName = regionName;
    this.setRegionState(regionName, { selected: true });
  }

  public refreshGeoJson(): void {
    const src = this.map.getSource('korea-sigungu') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(this.buildStyledGeoJson());
    const lblSrc = this.map.getSource('region-labels') as maplibregl.GeoJSONSource | undefined;
    if (lblSrc) lblSrc.setData(this.buildRegionLabelsGeoJson());
  }

  public updateData(regions: EnrichedRegion[], metric: MetricKey): void {
    this.regions = regions;
    this.currentMetric = metric;
    this.regionByName.clear();
    regions.forEach((r) => this.regionByName.set(r.region, r));
    this.native3d.updateTargets(regions, metric);
    this.refreshGeoJson();
  }

  public setMetric(metric: MetricKey): void {
    this.currentMetric = metric;
    this.native3d.updateTargets(this.regions, metric);
    this.refreshGeoJson();
  }

  public setBuildingColorMode(mode: BuildingColorMode): void {
    this.buildingColorMode = mode;
    if (this.map.getLayer('real-buildings-3d')) {
      this.map.setPaintProperty('real-buildings-3d', 'fill-extrusion-color', buildingPaint(mode, this.mood)['fill-extrusion-color']);
      this.map.setLayoutProperty('building-detail', 'visibility', this.detailVisibility());
    }
    if (this.map.getLayer('sigungu-fill')) {
      this.map.setPaintProperty('sigungu-fill', 'fill-opacity', [
        'interpolate',
        ['linear'],
        ['zoom'],
        10.5, REGION_FILL_OPACITY,
        13.2, mode === 'heatmap' ? 0.2 : 0,
      ]);
    }
  }

  public setGradeFilter(grade: string): void {
    this.gradeFilter = grade;
    this.native3d.setGradeFilter(grade);
    this.refreshGeoJson();
  }

  public setTimeOfDay(mood: TimeOfDay): void {
    const changedStyle = this.mood !== mood;
    this.mood = mood;
    this.sunAzimuth = LIGHTING_MOODS[mood].defaultAzimuth;
    if (changedStyle) {
      this.basemapReady = false;
      this.map.setStyle(LIGHTING_MOODS[mood].basemap);
    } else {
      this.applyLighting();
    }
  }

  public setSunAzimuth(azimuth: number): void {
    this.sunAzimuth = azimuth;
    this.applyLighting();
  }

  public setToggles(partial: Partial<LayerToggles>): void {
    this.toggles = { ...this.toggles, ...partial };
    // 감춰 둔 층을 되돌린 뒤 새 설정을 넣고, 한 종류만 보는 중이면 다시 감춘다
    this.restorePoi();
    this.native3d.setToggles({
      towers: this.toggles.towers,
      gtxArcs: this.toggles.gtxArcs,
      complexPins: this.toggles.complexPins,
    });
    if (this.map.getLayer('satellite-imagery')) {
      this.map.setLayoutProperty('satellite-imagery', 'visibility', this.toggles.satellite ? 'visible' : 'none');
    }
    if (this.map.getLayer('real-buildings-3d')) {
      this.map.setLayoutProperty('real-buildings-3d', 'visibility', this.toggles.buildings3d ? 'visible' : 'none');
    }
    if (this.map.getLayer('real-buildings-outline')) {
      this.map.setLayoutProperty('real-buildings-outline', 'visibility', this.toggles.buildings3d ? 'visible' : 'none');
    }
    if (this.map.getLayer('real-buildings-flat')) {
      this.map.setLayoutProperty('real-buildings-flat', 'visibility', this.toggles.buildings3d ? 'visible' : 'none');
    }
    if (this.map.getLayer('building-detail')) {
      this.map.setLayoutProperty('building-detail', 'visibility', this.detailVisibility());
    }
    if (this.map.getLayer('sigungu-fill')) {
      this.map.setLayoutProperty('sigungu-fill', 'visibility', this.toggles.boundaries ? 'visible' : 'none');
    }
    if (this.map.getLayer('sigungu-line')) {
      this.map.setLayoutProperty('sigungu-line', 'visibility', this.toggles.boundaries ? 'visible' : 'none');
    }
    for (const id of ['school-grounds-fill', 'school-grounds-outline', 'school-poi-circle', 'school-poi-label']) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', this.toggles.schools ? 'visible' : 'none');
      }
    }
    for (const id of ['transit-poi-circle', 'transit-poi-label', 'rail-lines-highlight']) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', this.toggles.transit ? 'visible' : 'none');
      }
    }
    for (const id of ['park-poi-circle', 'park-poi-label']) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', this.toggles.parks ? 'visible' : 'none');
      }
    }
    for (const id of ['retail-poi-circle', 'retail-poi-label']) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', this.toggles.retail ? 'visible' : 'none');
      }
    }
    for (const id of ['hospital-grounds-fill', 'hospital-poi-circle', 'hospital-poi-label']) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', this.toggles.hospitals ? 'visible' : 'none');
      }
    }
    for (const id of ['culture-poi-circle', 'culture-poi-label']) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', this.toggles.culture ? 'visible' : 'none');
      }
    }
    for (const id of ['job-hubs-dot', 'job-hubs-layer']) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', this.toggles.jobHubs ? 'visible' : 'none');
      }
    }
    for (const id of [
      'sudogwon-clusters',
      'sudogwon-cluster-count',
      'sudogwon-unclustered-dot',
      'sudogwon-unclustered-label',
    ]) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', this.toggles.allApts ? 'visible' : 'none');
      }
    }
    this.syncPoiFocus();
    if (partial.orbit !== undefined) {
      this.setOrbit(partial.orbit);
    }
  }

  public setOrbit(enabled: boolean): void {
    this.toggles.orbit = enabled;
    if (!enabled) {
      if (this.orbitRaf != null) {
        cancelAnimationFrame(this.orbitRaf);
        this.orbitRaf = null;
      }
      return;
    }
    this.orbitLast = performance.now();
    const tick = (now: number) => {
      if (!this.toggles.orbit) return;
      const dt = (now - this.orbitLast) * 0.001;
      this.orbitLast = now;
      this.map.setBearing(this.map.getBearing() + dt * 10.5);
      this.orbitRaf = requestAnimationFrame(tick);
    };
    this.orbitRaf = requestAnimationFrame(tick);
  }

  public flyToPreset(presetId: string): void {
    const p = CAMERA_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    if (presetId === 'metro' || presetId === 'korea') {
      this.highlightRegion = null;
      this.highlightDong = null;
      this.setSelectedName(null);
      this.native3d.setSelected(null);
      this.syncSelectedAptStyle();
    }
    this.map.flyTo({
      center: p.center,
      zoom: p.zoom,
      pitch: p.pitch,
      bearing: p.bearing,
      padding: { top: 64, bottom: 24, left: 0, right: 0 },
      duration: 1350,
      essential: true,
    });
  }

  public setAptRegionHighlight(regionName: string | null, dongName: string | null = null): void {
    this.highlightRegion = regionName;
    this.highlightDong = dongName;
    this.syncSelectedAptStyle();
  }

  public flyToPoints(points: [number, number][], maxZoom = 14.3): void {
    if (!points.length) return;
    const isWide = window.innerWidth >= 1024;
    const padding = {
      top: 84,
      bottom: this.sheetHeight() || 52,
      left: isWide ? 310 : 28,
      right: this.sheetMode ? 28 : 390,
    };
    if (points.length === 1) {
      this.map.flyTo({
        center: points[0],
        zoom: Math.min(maxZoom, 14.2),
        pitch: 56,
        padding,
        duration: 950,
        essential: true,
      });
      return;
    }
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const [lng, lat] of points) {
      if (lng < minLng) minLng = lng;
      if (lat < minLat) minLat = lat;
      if (lng > maxLng) maxLng = lng;
      if (lat > maxLat) maxLat = lat;
    }
    if (maxLng - minLng < 0.002 && maxLat - minLat < 0.002) {
      this.map.flyTo({
        center: [(minLng + maxLng) / 2, (minLat + maxLat) / 2],
        zoom: Math.min(maxZoom, 14.1),
        pitch: 56,
        padding,
        duration: 950,
        essential: true,
      });
      return;
    }
    this.map.fitBounds(
      [[minLng, minLat], [maxLng, maxLat]],
      { padding, maxZoom, pitch: 52, duration: 950, essential: true }
    );
  }

  private syncSelectedAptStyle(): void {
    if (!this.map.getLayer('sudogwon-unclustered-dot')) return;
    const sel = this.selectedRealAptId ?? '';
    const reg = this.highlightRegion;
    const dong = this.highlightDong;

    // 선택한 단지는 확정 위치의 핀으로만 보여 주고, 추정 좌표의 점은 감춘다.
    for (const id of ['sudogwon-unclustered-dot', 'sudogwon-unclustered-label']) {
      if (this.map.getLayer(id)) {
        this.map.setFilter(id, ['all', ['!', ['has', 'point_count']], ['!=', ['get', 'id'], sel]]);
      }
    }

    const matchCond: maplibregl.ExpressionSpecification | null = reg
      ? dong
        ? ['all', ['==', ['get', 'region'], reg], ['==', ['get', 'dong'], dong]]
        : ['==', ['get', 'region'], reg]
      : null;

    this.map.setPaintProperty('sudogwon-unclustered-dot', 'circle-radius', [
      'interpolate',
      ['linear'],
      ['zoom'],
      10.6, ['case', ['==', ['get', 'id'], sel], 9.0, ...(matchCond ? [matchCond, 3.8] : []), 2.8],
      13.2, ['case', ['==', ['get', 'id'], sel], 9.2, ...(matchCond ? [matchCond, 5.6] : []), 4.4],
      15.5, ['case', ['==', ['get', 'id'], sel], 9.6, ...(matchCond ? [matchCond, 7.2] : []), 6.4],
    ] as maplibregl.ExpressionSpecification);

    this.map.setPaintProperty('sudogwon-unclustered-dot', 'circle-opacity', (
      matchCond
        ? ['case', ['==', ['get', 'id'], sel], 1.0, matchCond, 0.96, 0.18]
        : 0.92
    ) as maplibregl.ExpressionSpecification);

    this.map.setPaintProperty('sudogwon-unclustered-dot', 'circle-stroke-width', [
      'case',
      ['==', ['get', 'id'], sel],
      3.0,
      ...(matchCond ? [matchCond, 1.8] : []),
      1.2,
    ] as maplibregl.ExpressionSpecification);

    this.map.setPaintProperty('sudogwon-unclustered-dot', 'circle-stroke-color', [
      'case',
      ['==', ['get', 'id'], sel],
      '#10b981',
      this.mood === 'night' ? '#0f172a' : '#ffffff',
    ]);

    if (this.map.getLayer('sudogwon-unclustered-label')) {
      this.map.setPaintProperty('sudogwon-unclustered-label', 'text-opacity', (
        matchCond
          ? ['case', ['==', ['get', 'id'], sel], 1.0, matchCond, 1.0, 0.22]
          : 1.0
      ) as maplibregl.ExpressionSpecification);
    }
  }

  public selectComplex(complexId: string | null, fly = true): void {
    this.selectedComplexId = complexId;
    this.selectedRealAptId = null;
    this.syncSelectedAptStyle();
    this.native3d.setSelectedComplex(complexId);
    this.syncMarkerVisibility();

    if (!complexId) {
      this.clearPickedPin();
      this.cb.onSelectComplex(null, null);
      return;
    }
    const c = this.complexes.find((x) => x.id === complexId);
    if (!c) return;

    this.setSelectedName(c.region);
    this.highlightRegion = c.region;
    this.highlightDong = null;
    this.syncSelectedAptStyle();
    this.native3d.setSelected(c.region);

    const { region, dong, name } = c;
    this.cb.onSelectComplex(c, this.beginAnalysis({ region, dong, name, flagshipId: c.id, fly, zoom: c.cameraZoom, bearing: c.cameraBearing }));
    void this.runAnalysis();
  }

  public selectRealApt(apt: RealAptComplex | null, fly = true): void {
    this.selectedComplexId = null;
    this.selectedRealAptId = apt?.id ?? null;
    this.native3d.setSelectedComplex(null);
    this.syncMarkerVisibility();

    if (!apt) {
      this.clearPickedPin();
      this.syncSelectedAptStyle();
      this.cb.onSelectRealApt(null, null);
      return;
    }

    this.setSelectedName(apt.region);
    this.highlightRegion = apt.region;
    this.syncSelectedAptStyle();
    this.native3d.setSelected(apt.region);

    const { region, dong, name } = apt;
    const zoom = Math.max(this.map.getZoom(), 15.1);
    this.cb.onSelectRealApt(apt, this.beginAnalysis({ region, dong, name, fly, zoom }));
    void this.runAnalysis();
  }

  /** 고른 사업의 영향 지역(노선이면 개략 노선과 역까지)을 강조한다. 다른 선택은 비운다. */
  public selectDevelopment(place: DevelopmentPlace, wholeLine: boolean): void {
    this.selectRegion(null, false);
    this.development = place;
    this.drawDevelopment();
    const box = new maplibregl.LngLatBounds();
    for (const f of place.focus) {
      const b = computeGeomBounds(f.geometry);
      if (b) box.extend(b);
    }
    if (wholeLine) place.corridor?.stops.forEach((s) => box.extend([s.lng, s.lat]));
    if (box.isEmpty()) return;
    const isWide = window.innerWidth >= 1024;
    this.map.fitBounds(box, {
      padding: this.sheetMode ? this.sheetPadding() : { top: 84, bottom: 48, left: isWide ? 310 : 28, right: 390 },
      maxZoom: 12.8,
      pitch: 30,
      duration: 1050,
      essential: true,
    });
  }

  private clearDevelopment(): void {
    if (!this.development) return;
    this.development = null;
    this.drawDevelopment();
  }

  private drawDevelopment(): void {
    const { focus = [], others = [], corridor = null, stops = [] } = this.development ?? {};
    const area = (part: string) => (f: GeoJSON.Feature): GeoJSON.Feature => ({ type: 'Feature', properties: { part }, geometry: f.geometry });
    const point = (part: string) => (s: { name: string; lng: number; lat: number }): GeoJSON.Feature => ({
      type: 'Feature',
      properties: { part, name: s.name },
      geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
    });
    const line = corridor?.stops ?? [];
    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        ...focus.map(area('area')),
        ...others.map(area('other')),
        ...(line.length
          ? [{ type: 'Feature' as const, properties: { part: 'line' }, geometry: { type: 'LineString' as const, coordinates: line.map((s) => [s.lng, s.lat]) } }]
          : []),
        ...line.filter((s) => !stops.includes(s)).map(point('minor')),
        ...stops.map(point('stop')),
      ],
    };
    // 비울 때는 타일이 다시 만들어지길 기다리지 않고 바로 숨긴다.
    showWhenTilesReady(this.map, ['development-focus'], DEVELOPMENT_LAYERS, () => this.development !== null);
    const src = this.map.getSource('development-focus') as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(data);
      return;
    }
    if (!this.development || !this.map.getSource('korea-sigungu')) return;
    this.map.addSource('development-focus', { type: 'geojson', data });
    const isDark = this.mood === 'night';
    const color = isDark ? '#fbbf24' : '#b45309';
    const part = (name: string): maplibregl.FilterSpecification => ['==', ['get', 'part'], name];
    this.map.addLayer({ id: 'development-area', type: 'fill', source: 'development-focus', filter: part('area'), paint: { 'fill-color': color, 'fill-opacity': 0.12 } });
    this.map.addLayer({ id: 'development-other', type: 'line', source: 'development-focus', filter: part('other'), paint: { 'line-color': color, 'line-width': 1.4, 'line-opacity': 0.7, 'line-dasharray': [2, 3] } });
    this.map.addLayer({ id: 'development-outline', type: 'line', source: 'development-focus', filter: part('area'), paint: { 'line-color': color, 'line-width': 2.4, 'line-dasharray': [3, 2] } });
    this.map.addLayer({ id: 'development-line', type: 'line', source: 'development-focus', filter: part('line'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': 4, 'line-dasharray': [2, 1.2] } });
    this.map.addLayer({ id: 'development-minor', type: 'circle', source: 'development-focus', filter: part('minor'), paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': color, 'circle-stroke-width': 2 } });
    this.map.addLayer({ id: 'development-stop', type: 'circle', source: 'development-focus', filter: part('stop'), paint: { 'circle-radius': 8, 'circle-color': color, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } });
    this.map.addLayer({
      id: 'development-stop-name',
      type: 'symbol',
      source: 'development-focus',
      filter: part('stop'),
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 13, 'text-offset': [0, 1.4], 'text-anchor': 'top', 'text-allow-overlap': true },
      paint: { 'text-color': isDark ? '#fde68a' : '#78350f', 'text-halo-color': isDark ? 'rgba(9,13,22,0.95)' : '#ffffff', 'text-halo-width': 2 },
    });
  }

  public selectRegion(regionName: string | null, fly = true): void {
    this.clearDevelopment();
    this.setSelectedName(regionName);
    this.selectedRealAptId = null;
    this.highlightRegion = regionName;
    this.highlightDong = null;
    this.renderAnalysisOverlay(null);
    this.clearPickedPin();
    this.selectedComplexId = null;
    this.native3d.setSelectedComplex(null);
    this.native3d.setSelected(regionName);
    this.syncSelectedAptStyle();
    this.syncMarkerVisibility();

    if (!regionName) {
      this.cb.onSelectRegion(null);
      return;
    }

    const r = this.regionByName.get(regionName);
    if (r) {
      this.cb.onSelectRegion(r);
    } else if (this.aptCountByRegion.get(regionName)) {
      this.cb.onSelectUnscoredRegion?.(regionName);
    } else {
      return;
    }

    if (fly) {
      const isWide = window.innerWidth >= 1024;
      const padding = this.sheetMode ? this.sheetPadding() : { top: 84, bottom: 48, left: isWide ? 310 : 28, right: 390 };
      const bounds = this.regionBoundsMap.get(regionName);
      if (bounds && this.aptCountByRegion.get(regionName)) {
        // Fit the district nicely while ensuring zoom is high enough to reveal individual complexes
        this.map.fitBounds(bounds, {
          padding,
          maxZoom: 13.6,
          pitch: 46,
          duration: 1050,
          essential: true,
        });
      } else if (bounds) {
        this.map.fitBounds(bounds, {
          padding,
          maxZoom: 12.8,
          pitch: 42,
          duration: 1050,
          essential: true,
        });
      } else if (r) {
        this.map.flyTo({
          center: [r.lng, r.lat],
          zoom: 12.8,
          pitch: 46,
          bearing: this.map.getBearing(),
          padding,
          duration: 1050,
          essential: true,
        });
      }
    }
  }
}
