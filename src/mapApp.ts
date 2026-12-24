import maplibregl from 'maplibre-gl';
import {
  getFacadePatternExpression,
  getRoofColorExpression,
  installBuildingFacadeImages,
} from './buildingTextures';
import {
  CAMERA_PRESETS,
  COMPLEX_ZOOM_THRESHOLD,
  GRADE_STYLES,
  LIGHTING_MOODS,
} from './constants';
import { colorForMetric, computeMetricBounds, getMetricNormalized } from './data';
import {
  AMENITY_META,
  classifySchool,
  computeLocationScores,
  distanceMeters,
  findNearestJobHubs,
  makeCircleFeature,
  schoolLevelColor,
  type AmenityCategory,
  type NearbyAmenity,
  type NearbyAnalysis,
} from './geoAnalysis';
import { JOB_HUBS } from './locationData';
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
  onZoomChange: (zoom: number, isComplexView: boolean) => void;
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
};

function architecturalBuildingColor(mood: TimeOfDay): maplibregl.ExpressionSpecification {
  if (mood === 'night') {
    return [
      'coalesce',
      ['get', 'colour'],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'render_height'], 12],
        0, '#272a33',
        18, '#283242',
        45, '#2b3b54',
        85, '#30496c',
        140, '#3c6291',
        240, '#4f7cb0',
      ],
    ];
  }
  if (mood === 'sunset') {
    return [
      'coalesce',
      ['get', 'colour'],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'render_height'], 12],
        0, '#e5d4c2',
        18, '#ecdbc9',
        45, '#f0e2d2',
        85, '#edd9c6',
        140, '#b5bfd0',
        240, '#f3b784',
      ],
    ];
  }
  return [
    'coalesce',
    ['get', 'colour'],
    [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 12],
      0, '#e6dfd4',
      18, '#ece6dc',
      45, '#f0ece4',
      85, '#eef1f6',
      140, '#a6c1db',
      240, '#89aecf',
    ],
  ];
}

export class MapApp {
  public map: maplibregl.Map;
  public native3d: Native3DLayers;
  private regions: EnrichedRegion[];
  private complexes: FlagshipComplex[];
  private sudogwonApts: RealAptComplex[];
  private aptById = new Map<string, RealAptComplex>();
  private aptCountByRegion = new Map<string, number>();
  private regionByName = new Map<string, EnrichedRegion>();
  private regionBoundsMap = new Map<string, [[number, number], [number, number]]>();
  private baseGeojson: GeoJSON.FeatureCollection;
  private currentMetric: MetricKey = 'score';
  private gradeFilter = 'all';
  private selectedName: string | null = null;
  private selectedComplexId: string | null = null;
  private selectedRealAptId: string | null = null;
  private highlightRegion: string | null = null;
  private highlightDong: string | null = null;
  private hoveredName: string | null = null;
  private activeAnalysisCenter: [number, number] | null = null;
  private activeAnalysisFilter: AmenityCategory | 'all' = 'all';
  private lastAnalysis: NearbyAnalysis | null = null;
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
  private cb: MapCallbacks;

  constructor(
    container: HTMLElement,
    regions: EnrichedRegion[],
    complexes: FlagshipComplex[],
    sudogwonApts: RealAptComplex[],
    geojson: GeoJSON.FeatureCollection,
    callbacks: MapCallbacks
  ) {
    this.regions = regions;
    this.complexes = complexes;
    this.sudogwonApts = sudogwonApts;
    this.baseGeojson = geojson;
    this.cb = callbacks;
    regions.forEach((r) => this.regionByName.set(r.region, r));
    sudogwonApts.forEach((a) => {
      this.aptById.set(a.id, a);
      this.aptCountByRegion.set(a.region, (this.aptCountByRegion.get(a.region) || 0) + 1);
    });
    for (const feat of geojson.features) {
      const regName = feat.properties?.region as string | undefined;
      if (!regName) continue;
      const b = computeGeomBounds(feat.geometry);
      if (b) this.regionBoundsMap.set(regName, b);
    }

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
      canvasContextAttributes: { antialias: true },
      attributionControl: false,
    });
    if (window.innerWidth >= 1024) {
      this.map.setPadding({ top: 68, bottom: 20, left: 270, right: 0 });
    }

    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

    this.native3d = new Native3DLayers(regions, complexes);
    this.createComplexMarkers();

    this.map.on('style.load', () => {
      this.applyLighting();
      this.installSatelliteLayer();
      this.installDataLayers();
      this.installLanduseAndAmenityLayers();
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

      if (this.activeAnalysisCenter) {
        const [lng, lat] = this.activeAnalysisCenter;
        const analysis = this.analyzeNearby(lng, lat);
        this.renderAnalysisOverlay(analysis);
      }
    });

    this.map.on('zoom', () => {
      this.syncMarkerVisibility();
      const z = this.map.getZoom();
      this.cb.onZoomChange(z, z >= COMPLEX_ZOOM_THRESHOLD);
    });
    this.map.on('zoomend', () => this.syncMarkerVisibility());
    this.map.on('moveend', () => this.syncMarkerVisibility());

    // Refresh nearby schools after flyTo loads fresh vector tiles
    this.map.on('idle', () => {
      this.syncMarkerVisibility();
      if (this.activeAnalysisCenter && this.map.getZoom() >= 11.8) {
        const [lng, lat] = this.activeAnalysisCenter;
        const analysis = this.analyzeNearby(lng, lat);
        this.renderAnalysisOverlay(analysis);
        this.cb.onUpdateAnalysis(analysis);
      }
    });

    this.bindInteractions();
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
        <span class="cp-meta">${c.maxFloors}F</span>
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
    const show = this.toggles.complexPins && this.map.getZoom() >= COMPLEX_ZOOM_THRESHOLD;
    for (const item of this.complexMarkers) {
      item.el.classList.toggle('is-visible', show);
      item.el.classList.toggle('is-selected', item.complex.id === this.selectedComplexId);
      // Force display:none so MapLibre Marker's inline opacity cannot leave pins visible at macro zoom
      item.el.style.display = show ? 'inline-flex' : 'none';
    }
  }

  private buildStyledGeoJson(): GeoJSON.FeatureCollection {
    const bounds = computeMetricBounds(this.regions, this.currentMetric);
    const isDark = this.mood === 'night';
    const features = this.baseGeojson.features.map((feat) => {
      const regName = feat.properties?.region as string | undefined;
      const r = regName ? this.regionByName.get(regName) : undefined;
      const aptCount = regName ? (this.aptCountByRegion.get(regName) || 0) : 0;
      const isSelected = !!regName && regName === this.selectedName;
      const isHovered = !!regName && regName === this.hoveredName;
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
            fillOpacity: isSelected ? 0.22 : isHovered && aptCount > 0 ? 0.16 : isDark ? 0.1 : 0.06,
            selected: isSelected,
            hovered: isHovered,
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
          fillOpacity: !matches ? 0.02 : isSelected ? 0.26 : isHovered ? 0.2 : isDark ? 0.13 : 0.11,
          selected: isSelected,
          hovered: isHovered,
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
        const metricTxt =
          this.currentMetric === 'price' && r.avgPrice > 0
            ? `${r.avgPrice.toFixed(1)}억`
            : this.currentMetric === 'jeonse' && r.jeonseRate > 0
              ? `${r.jeonseRate.toFixed(0)}%`
              : this.currentMetric === 'momentum'
                ? `${r.momentumPct > 0 ? '+' : ''}${r.momentumPct.toFixed(1)}%`
                : `${r.score.toFixed(0)}점`;
        const sub = aptCount > 0 ? `${metricTxt} · ${aptCount}단지` : metricTxt;
        return {
          type: 'Feature',
          properties: {
            region: r.region,
            name: r.shortName,
            labelText: `${r.shortName}\n${sub}`,
            selected: r.region === this.selectedName,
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
      this.map.addSource('korea-sigungu', { type: 'geojson', data: styled });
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
              10.5, ['get', 'fillOpacity'],
              13.2, this.buildingColorMode === 'heatmap' ? 0.16 : 0.03,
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
              ['get', 'selected'], isDark ? '#38bdf8' : '#0284c7',
              ['get', 'hovered'], '#38bdf8',
              ['get', 'hasData'], ['get', 'fillColor'],
              isDark ? 'rgba(148,163,184,0.16)' : 'rgba(71,85,105,0.22)',
            ],
            'line-width': ['case', ['get', 'selected'], 2.8, ['get', 'hovered'], 1.9, ['get', 'hasData'], 1.15, 0.4],
            'line-opacity': ['interpolate', ['linear'], ['zoom'], 10.0, 0.8, 13.8, 0.42],
          },
        },
        labelLayerId
      );
    }

    const labelPoints = this.buildRegionLabelsGeoJson();
    if (!this.map.getSource('region-labels')) {
      this.map.addSource('region-labels', { type: 'geojson', data: labelPoints });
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
            ['get', 'selected'], isDark ? '#7dd3fc' : '#0369a1',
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
          ['literal', ['school', 'college', 'kindergarten', 'university']],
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
          'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']],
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
          'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']],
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
        filter: ['in', ['get', 'class'], ['literal', ['hospital', 'doctors']]],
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
        filter: ['all', ['in', ['get', 'class'], ['literal', ['hospital', 'doctors']]], ['has', 'name']],
        layout: {
          visibility: this.toggles.hospitals ? 'visible' : 'none',
          'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']],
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
        filter: ['in', ['get', 'class'], ['literal', ['park', 'garden']]],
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
        filter: ['all', ['in', ['get', 'class'], ['literal', ['park', 'garden']]], ['has', 'name']],
        layout: {
          visibility: this.toggles.parks ? 'visible' : 'none',
          'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']],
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
        filter: [
          'any',
          ['in', ['get', 'class'], ['literal', ['grocery', 'shopping', 'marketplace']]],
          ['in', ['get', 'subclass'], ['literal', ['supermarket', 'department_store', 'mall', 'convenience', 'marketplace']]],
        ],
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
          ['has', 'name'],
        ],
        layout: {
          visibility: this.toggles.retail ? 'visible' : 'none',
          'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']],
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
        filter: ['in', ['get', 'class'], ['literal', ['library', 'museum', 'theatre', 'cinema', 'stadium', 'attraction']]],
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
        filter: ['all', ['in', ['get', 'class'], ['literal', ['library', 'museum', 'theatre', 'cinema', 'stadium', 'attraction']]], ['has', 'name']],
        layout: {
          visibility: this.toggles.culture ? 'visible' : 'none',
          'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']],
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
    for (const oldId of ['building-3d', 'real-buildings-3d', 'real-buildings-roof', 'real-buildings-outline']) {
      if (this.map.getLayer(oldId)) this.map.removeLayer(oldId);
    }
    if (!this.map.getSource('openmaptiles')) return;

    installBuildingFacadeImages(this.map, this.mood);

    const labelLayerId = this.findFirstLabelLayer();
    const isDark = this.mood === 'night';
    const isArch = this.buildingColorMode === 'architectural';
    const vis = this.toggles.buildings3d ? 'visible' : 'none';

    // 1. Subtle ground contact shadow outline around building footprints
    this.map.addLayer(
      {
        id: 'real-buildings-outline',
        source: 'openmaptiles',
        'source-layer': 'building',
        type: 'line',
        minzoom: 13.0,
        filter: ['!=', ['get', 'hide_3d'], true],
        layout: { visibility: vis },
        paint: {
          'line-color': isDark ? 'rgba(2, 6, 23, 0.72)' : 'rgba(15, 23, 42, 0.22)',
          'line-width': ['interpolate', ['linear'], ['zoom'], 13.0, 0.8, 15.5, 2.0],
          'line-blur': 0.6,
        },
      },
      labelLayerId
    );

    // 2. Extruded building walls with procedural Korean architectural facade pattern
    const wallPaint: maplibregl.FillExtrusionLayerSpecification['paint'] = {
      'fill-extrusion-color': this.getBuildingColorExpression(),
      'fill-extrusion-height': [
        'interpolate',
        ['linear'],
        ['zoom'],
        12.0, ['*', ['coalesce', ['get', 'render_height'], 12], 0.45],
        13.2, ['coalesce', ['get', 'render_height'], 12],
      ],
      'fill-extrusion-base': [
        'interpolate',
        ['linear'],
        ['zoom'],
        12.0, 0,
        13.2, ['coalesce', ['get', 'render_min_height'], 0],
      ],
      'fill-extrusion-opacity': isArch ? 0.98 : LIGHTING_MOODS[this.mood].buildingOpacity,
      'fill-extrusion-vertical-gradient': true,
    };
    if (isArch) {
      wallPaint['fill-extrusion-pattern'] = getFacadePatternExpression(this.mood);
    }

    this.map.addLayer(
      {
        id: 'real-buildings-3d',
        source: 'openmaptiles',
        'source-layer': 'building',
        type: 'fill-extrusion',
        minzoom: 12,
        filter: ['!=', ['get', 'hide_3d'], true],
        layout: { visibility: vis },
        paint: wallPaint,
      },
      labelLayerId
    );

    // 3. Clean concrete/slate rooftop cap (prevents facade windows appearing on roofs)
    this.map.addLayer(
      {
        id: 'real-buildings-roof',
        source: 'openmaptiles',
        'source-layer': 'building',
        type: 'fill-extrusion',
        minzoom: 13.0,
        filter: ['!=', ['get', 'hide_3d'], true],
        layout: { visibility: isArch && this.toggles.buildings3d ? 'visible' : 'none' },
        paint: {
          'fill-extrusion-color': getRoofColorExpression(this.mood),
          'fill-extrusion-base': ['-', ['coalesce', ['get', 'render_height'], 12], 0.05],
          'fill-extrusion-height': ['+', ['coalesce', ['get', 'render_height'], 12], 0.45],
          'fill-extrusion-opacity': 0.99,
        },
      },
      labelLayerId
    );
  }

  private installAnalysisOverlayLayers(): void {
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

    if (!this.map.getSource('analysis-rings')) {
      this.map.addSource('analysis-rings', { type: 'geojson', data: empty });
    }
    if (!this.map.getSource('analysis-lines')) {
      this.map.addSource('analysis-lines', { type: 'geojson', data: empty });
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
  }

  private installSudogwonAptsLayer(): void {
    if (!this.sudogwonApts.length) return;
    const isDark = this.mood === 'night';
    const vis = this.toggles.allApts ? 'visible' : 'none';

    if (!this.map.getSource('sudogwon-apts')) {
      const geo: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: this.sudogwonApts.map((a) => ({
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
      this.map.addLayer({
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
      this.map.addLayer({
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
      this.map.addLayer({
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
      this.map.addLayer({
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

  public analyzeNearby(lng: number, lat: number): NearbyAnalysis {
    const schools: NearbyAmenity[] = [];
    const stations: NearbyAmenity[] = [];
    const parks: NearbyAmenity[] = [];
    const retail: NearbyAmenity[] = [];
    const hospitals: NearbyAmenity[] = [];
    const culture: NearbyAmenity[] = [];
    const seen = new Set<string>();

    try {
      const features = this.map.querySourceFeatures('openmaptiles', { sourceLayer: 'poi' });
      for (const f of features) {
        if (f.geometry.type !== 'Point') continue;
        const [fLng, fLat] = f.geometry.coordinates;
        const d = distanceMeters(lat, lng, fLat, fLng);
        if (d > 1250) continue;

        const props = f.properties || {};
        const cls = String(props.class || '');
        const sub = String(props.subclass || '');
        const name = String(props['name:ko'] || props.name || '').trim();
        if (!name) continue;

        const distM = Math.round(d);
        const walkMin = Math.max(1, Math.round(distM / 78));

        const isRail =
          cls === 'rail' ||
          cls === 'railway' ||
          cls === 'subway' ||
          cls === 'tram' ||
          sub === 'subway' ||
          sub === 'station' ||
          sub === 'light_rail' ||
          sub === 'halt' ||
          (props.agg_stop != null && name.endsWith('역'));

        const isNonSchool =
          name.includes('학원') ||
          name.includes('혁신파크') ||
          name.includes('교습소') ||
          name.includes('공부방') ||
          name.includes('어학원');
        const isSchool =
          !isNonSchool &&
          (cls === 'school' || cls === 'college' || cls === 'kindergarten' || cls === 'university');

        const isPark = cls === 'park' || cls === 'garden' || sub === 'park' || sub === 'garden';
        const isRetail =
          cls === 'grocery' ||
          cls === 'shopping' ||
          cls === 'marketplace' ||
          sub === 'supermarket' ||
          sub === 'department_store' ||
          sub === 'mall' ||
          sub === 'marketplace';
        const isHospital = cls === 'hospital' || cls === 'doctors' || sub === 'hospital' || sub === 'clinic';
        const isCulture =
          cls === 'library' ||
          cls === 'museum' ||
          cls === 'theatre' ||
          cls === 'cinema' ||
          cls === 'stadium' ||
          cls === 'attraction';

        let cat: AmenityCategory | null = null;
        if (isRail) cat = 'rail';
        else if (isSchool) cat = 'school';
        else if (isHospital) cat = 'hospital';
        else if (isPark) cat = 'park';
        else if (isRetail) cat = 'retail';
        else if (isCulture) cat = 'culture';

        if (!cat) continue;
        const key = `${cat}:${name}`;
        if (seen.has(key)) continue;
        seen.add(key);

        if (cat === 'school') {
          const { level, label } = classifySchool(name, cls, sub);
          schools.push({
            name,
            category: 'school',
            schoolLevel: level,
            levelLabel: label,
            color: schoolLevelColor(level),
            lng: fLng,
            lat: fLat,
            distanceM: distM,
            walkMin,
          });
        } else if (cat === 'rail') {
          stations.push({ name, category: 'rail', levelLabel: '역', color: AMENITY_META.rail.color, lng: fLng, lat: fLat, distanceM: distM, walkMin });
        } else if (cat === 'park') {
          parks.push({ name, category: 'park', levelLabel: '공원', color: AMENITY_META.park.color, lng: fLng, lat: fLat, distanceM: distM, walkMin });
        } else if (cat === 'retail') {
          retail.push({ name, category: 'retail', levelLabel: '상권', color: AMENITY_META.retail.color, lng: fLng, lat: fLat, distanceM: distM, walkMin });
        } else if (cat === 'hospital') {
          hospitals.push({ name, category: 'hospital', levelLabel: '의료', color: AMENITY_META.hospital.color, lng: fLng, lat: fLat, distanceM: distM, walkMin });
        } else {
          culture.push({ name, category: 'culture', levelLabel: '문화', color: AMENITY_META.culture.color, lng: fLng, lat: fLat, distanceM: distM, walkMin });
        }
      }
    } catch {
      // Source not loaded yet
    }

    const byDist = (a: NearbyAmenity, b: NearbyAmenity) => a.distanceM - b.distanceM;
    schools.sort(byDist);
    stations.sort(byDist);
    parks.sort(byDist);
    retail.sort(byDist);
    hospitals.sort(byDist);
    culture.sort(byDist);

    const nearestJobs = findNearestJobHubs(lat, lng, 2);
    const { scores, badges } = computeLocationScores(schools, stations, parks, retail, hospitals, nearestJobs);

    const result: NearbyAnalysis = {
      centerLng: lng,
      centerLat: lat,
      schools: schools.slice(0, 12),
      stations: stations.slice(0, 8),
      parks: parks.slice(0, 8),
      retail: retail.slice(0, 10),
      hospitals: hospitals.slice(0, 8),
      culture: culture.slice(0, 8),
      nearestJobs,
      scores,
      badges,
      hasElementary300m: schools.some((s) => s.schoolLevel === 'elementary' && s.distanceM <= 330),
      hasSchool500m: schools.some((s) => s.distanceM <= 550),
      hasStation500m: stations.some((s) => s.distanceM <= 550),
    };
    this.lastAnalysis = result;
    return result;
  }

  public setAnalysisFilter(filter: AmenityCategory | 'all'): void {
    this.activeAnalysisFilter = filter;
    this.renderAnalysisOverlay(this.lastAnalysis);
  }

  private renderAnalysisOverlay(analysis: NearbyAnalysis | null): void {
    const ringSrc = this.map.getSource('analysis-rings') as maplibregl.GeoJSONSource | undefined;
    const lineSrc = this.map.getSource('analysis-lines') as maplibregl.GeoJSONSource | undefined;
    if (!ringSrc || !lineSrc) return;

    if (!analysis) {
      ringSrc.setData({ type: 'FeatureCollection', features: [] });
      lineSrc.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    const { centerLng: lng, centerLat: lat } = analysis;
    ringSrc.setData({
      type: 'FeatureCollection',
      features: [
        makeCircleFeature(lng, lat, 1000, { color: '#6366f1', fillOpacity: 0.03 }),
        makeCircleFeature(lng, lat, 500, { color: '#0ea5e9', fillOpacity: 0.05 }),
        makeCircleFeature(lng, lat, 300, { color: '#10b981', fillOpacity: 0.09 }),
      ],
    });

    const f = this.activeAnalysisFilter;
    let targets: NearbyAmenity[] = [];
    if (f === 'all') {
      targets = [
        ...analysis.stations.slice(0, 2),
        ...analysis.schools.slice(0, 3),
        ...analysis.hospitals.slice(0, 2),
        ...analysis.parks.slice(0, 2),
        ...analysis.retail.slice(0, 2),
        ...analysis.culture.slice(0, 2),
      ];
    } else if (f === 'rail') targets = analysis.stations.slice(0, 6);
    else if (f === 'school') targets = analysis.schools.slice(0, 6);
    else if (f === 'park') targets = analysis.parks.slice(0, 6);
    else if (f === 'retail') targets = analysis.retail.slice(0, 6);
    else if (f === 'hospital') targets = analysis.hospitals.slice(0, 6);
    else targets = analysis.culture.slice(0, 6);

    const lineFeatures: GeoJSON.Feature[] = targets.map((s) => ({
      type: 'Feature',
      properties: { color: s.color },
      geometry: {
        type: 'LineString',
        coordinates: [
          [lng, lat],
          [s.lng, s.lat],
        ],
      },
    }));
    lineSrc.setData({ type: 'FeatureCollection', features: lineFeatures });
  }

  private placePickedPin(lng: number, lat: number): void {
    if (!this.pickedPinMarker) {
      const el = document.createElement('div');
      el.className = 'picked-pin';
      el.innerHTML = '<span></span>';
      this.pickedPinMarker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([lng, lat])
        .addTo(this.map);
    } else {
      this.pickedPinMarker.setLngLat([lng, lat]);
    }
  }

  private clearPickedPin(): void {
    if (this.pickedPinMarker) {
      this.pickedPinMarker.remove();
      this.pickedPinMarker = null;
    }
    this.activeAnalysisCenter = null;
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

  private getBuildingColorExpression(): maplibregl.ExpressionSpecification {
    if (this.buildingColorMode === 'heatmap') {
      const isDark = this.mood === 'night';
      return [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'render_height'], 12],
        0, isDark ? '#1e293b' : '#cbd5e1',
        20, '#38bdf8',
        45, '#10e8a5',
        75, '#facc15',
        110, '#ff4d6d',
      ];
    }
    return architecturalBuildingColor(this.mood);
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
    const canvas = this.map.getCanvas();

    this.map.on('mousemove', (e) => {
      const z = this.map.getZoom();

      // Priority 1: hover over any real 수도권 apartment dot or label
      if (this.toggles.allApts) {
        const aptLayers = ['sudogwon-unclustered-dot', 'sudogwon-unclustered-label'].filter((id) =>
          this.map.getLayer(id)
        );
        if (aptLayers.length) {
          const aFeats = this.map.queryRenderedFeatures(e.point, { layers: aptLayers });
          if (aFeats.length > 0) {
            const aid = String(aFeats[0].properties?.id || '');
            const apt = this.aptById.get(aid) || null;
            if (apt) {
              canvas.style.cursor = 'pointer';
              this.cb.onHoverRegion(null, 0, 0);
              this.cb.onHoverBuilding(null, 0, 0);
              this.cb.onHoverRealApt(apt, e.originalEvent.clientX, e.originalEvent.clientY);
              return;
            }
          }
        }
      }
      this.cb.onHoverRealApt(null, 0, 0);
      this.cb.onHoverBuilding(null, 0, 0);

      // Priority 2: hover over cluster bubbles
      if (this.toggles.allApts && this.map.getLayer('sudogwon-clusters')) {
        const cFeats = this.map.queryRenderedFeatures(e.point, { layers: ['sudogwon-clusters'] });
        if (cFeats.length > 0) {
          canvas.style.cursor = 'pointer';
          this.cb.onHoverRegion(null, 0, 0);
          return;
        }
      }

      // Close zoom: do NOT react to empty ground, roads, or non-apartment 3D buildings
      if (z >= COMPLEX_ZOOM_THRESHOLD) {
        if (this.hoveredName) {
          this.hoveredName = null;
          this.native3d.setHovered(null);
          this.refreshGeoJson();
        }
        canvas.style.cursor = '';
        this.cb.onHoverRegion(null, 0, 0);
        return;
      }

      // Macro zoom: hover over region labels, optional towers, or district polygons
      const towerHit = this.native3d.pickTower(e.point);
      let hitName: string | null = towerHit;
      if (!hitName && this.map.getLayer('region-labels-layer')) {
        const lFeats = this.map.queryRenderedFeatures(e.point, { layers: ['region-labels-layer'] });
        if (lFeats.length > 0 && lFeats[0].properties?.region) {
          hitName = String(lFeats[0].properties.region);
        }
      }
      if (!hitName && this.toggles.boundaries && this.map.getLayer('sigungu-fill')) {
        const feats = this.map.queryRenderedFeatures(e.point, { layers: ['sigungu-fill'] });
        for (const f of feats) {
          if ((f.properties?.hasData || f.properties?.hasApts) && f.properties?.visible) {
            hitName = String(f.properties.region);
            break;
          }
        }
      }

      if (hitName !== this.hoveredName) {
        this.hoveredName = hitName;
        this.native3d.setHovered(hitName);
        this.refreshGeoJson();
      }
      canvas.style.cursor = hitName ? 'pointer' : '';

      if (hitName) {
        this.cb.onHoverRegion(this.regionByName.get(hitName) || null, e.originalEvent.clientX, e.originalEvent.clientY);
      } else {
        this.cb.onHoverRegion(null, 0, 0);
      }
    });

    this.map.on('mouseout', () => {
      if (this.hoveredName) {
        this.hoveredName = null;
        this.native3d.setHovered(null);
        this.refreshGeoJson();
      }
      this.cb.onHoverRegion(null, 0, 0);
      this.cb.onHoverBuilding(null, 0, 0);
      this.cb.onHoverRealApt(null, 0, 0);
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
        if (document.body.classList.contains('drawer-open')) {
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

      const towerHit = this.native3d.pickTower(e.point);
      let hitName: string | null = towerHit;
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
      } else if (document.body.classList.contains('drawer-open')) {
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
    const isArch = mode === 'architectural';
    if (this.map.getLayer('real-buildings-3d')) {
      installBuildingFacadeImages(this.map, this.mood);
      if (isArch) {
        this.map.setPaintProperty('real-buildings-3d', 'fill-extrusion-pattern', getFacadePatternExpression(this.mood));
        this.map.setPaintProperty('real-buildings-3d', 'fill-extrusion-opacity', 0.98);
      } else {
        this.map.setPaintProperty('real-buildings-3d', 'fill-extrusion-pattern', undefined);
        this.map.setPaintProperty('real-buildings-3d', 'fill-extrusion-color', this.getBuildingColorExpression());
        this.map.setPaintProperty('real-buildings-3d', 'fill-extrusion-opacity', LIGHTING_MOODS[this.mood].buildingOpacity);
      }
    }
    if (this.map.getLayer('real-buildings-roof')) {
      this.map.setLayoutProperty(
        'real-buildings-roof',
        'visibility',
        isArch && this.toggles.buildings3d ? 'visible' : 'none'
      );
    }
    if (this.map.getLayer('sigungu-fill')) {
      this.map.setPaintProperty('sigungu-fill', 'fill-opacity', [
        'interpolate',
        ['linear'],
        ['zoom'],
        10.5, ['get', 'fillOpacity'],
        13.2, mode === 'heatmap' ? 0.2 : 0.03,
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
    if (this.map.getLayer('real-buildings-roof')) {
      const showRoof = this.toggles.buildings3d && this.buildingColorMode === 'architectural';
      this.map.setLayoutProperty('real-buildings-roof', 'visibility', showRoof ? 'visible' : 'none');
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
    this.syncMarkerVisibility();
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
      this.selectedName = null;
      this.native3d.setSelected(null);
      this.refreshGeoJson();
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
      bottom: 52,
      left: isWide ? 310 : 28,
      right: isWide ? 390 : 28,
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

    this.selectedName = c.region;
    this.highlightRegion = c.region;
    this.highlightDong = null;
    this.syncSelectedAptStyle();
    this.native3d.setSelected(c.region);
    this.refreshGeoJson();
    if (this.pickedPinMarker) {
      this.pickedPinMarker.remove();
      this.pickedPinMarker = null;
    }

    this.activeAnalysisCenter = [c.lng, c.lat];
    const analysis = this.analyzeNearby(c.lng, c.lat);
    this.renderAnalysisOverlay(analysis);
    this.cb.onSelectComplex(c, analysis);

    if (fly) {
      const isWide = window.innerWidth >= 1024;
      this.map.flyTo({
        center: [c.lng, c.lat],
        zoom: c.cameraZoom,
        pitch: 64,
        bearing: c.cameraBearing,
        padding: {
          top: 72,
          bottom: 40,
          left: isWide ? 240 : 0,
          right: isWide ? 360 : 0,
        },
        duration: 1200,
        essential: true,
      });
    }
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

    this.selectedName = apt.region;
    this.highlightRegion = apt.region;
    this.syncSelectedAptStyle();
    this.native3d.setSelected(apt.region);
    this.refreshGeoJson();

    this.activeAnalysisCenter = [apt.lng, apt.lat];
    this.placePickedPin(apt.lng, apt.lat);
    const analysis = this.analyzeNearby(apt.lng, apt.lat);
    this.renderAnalysisOverlay(analysis);
    this.cb.onSelectRealApt(apt, analysis);

    if (fly) {
      const isWide = window.innerWidth >= 1024;
      this.map.flyTo({
        center: [apt.lng, apt.lat],
        zoom: Math.max(this.map.getZoom(), 14.5),
        pitch: 60,
        bearing: this.map.getBearing(),
        padding: {
          top: 72,
          bottom: 40,
          left: isWide ? 240 : 0,
          right: isWide ? 360 : 0,
        },
        duration: 1050,
        essential: true,
      });
    }
  }

  public recenterAnalysis(lng: number, lat: number, fly = true): NearbyAnalysis {
    this.activeAnalysisCenter = [lng, lat];
    this.placePickedPin(lng, lat);
    const analysis = this.analyzeNearby(lng, lat);
    this.renderAnalysisOverlay(analysis);
    if (fly) {
      const isWide = window.innerWidth >= 1024;
      this.map.easeTo({
        center: [lng, lat],
        zoom: Math.max(this.map.getZoom(), 15.1),
        pitch: 60,
        padding: {
          top: 72,
          bottom: 40,
          left: isWide ? 240 : 0,
          right: isWide ? 360 : 0,
        },
        duration: 750,
      });
    }
    return analysis;
  }

  public selectRegion(regionName: string | null, fly = true): void {
    this.selectedName = regionName;
    this.selectedRealAptId = null;
    this.highlightRegion = regionName;
    this.highlightDong = null;
    this.activeAnalysisCenter = null;
    this.renderAnalysisOverlay(null);
    this.clearPickedPin();
    this.selectedComplexId = null;
    this.native3d.setSelectedComplex(null);
    this.native3d.setSelected(regionName);
    this.syncSelectedAptStyle();
    this.syncMarkerVisibility();
    this.refreshGeoJson();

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
      const padding = {
        top: 84,
        bottom: 48,
        left: isWide ? 310 : 28,
        right: isWide ? 390 : 28,
      };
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
