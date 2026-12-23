import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { FLAGSHIP_COMPLEXES } from './complexes';
import { loadDataset } from './data';
import { MapApp } from './mapApp';
import { MapUI } from './ui';

async function bootstrap(): Promise<void> {
  const overlay = document.getElementById('loading-overlay')!;
  const mapContainer = document.getElementById('map')!;

  try {
    const dataset = await loadDataset();
    let ui: MapUI | null = null;

    const mapApp = new MapApp(
      mapContainer,
      dataset.regions,
      FLAGSHIP_COMPLEXES,
      dataset.sudogwonApts,
      dataset.geojson,
      {
        onHoverRegion: (region, x, y) => ui?.showHoverTooltip(region, x, y),
        onHoverBuilding: (info, x, y) => ui?.showBuildingTooltip(info, x, y),
        onHoverRealApt: (apt, x, y) => ui?.showRealAptTooltip(apt, x, y),
        onSelectRegion: (region) => ui?.openDetailDrawer(region),
        onSelectUnscoredRegion: (regionName) => ui?.openUnscoredRegionDrawer(regionName),
        onSelectComplex: (complex, analysis) => ui?.openComplexDrawer(complex, analysis),
        onSelectRealApt: (apt, analysis) => ui?.openRealAptDrawer(apt, analysis),
        onSelectBuilding: (ctx) => ui?.openBuildingDrawer(ctx),
        onUpdateAnalysis: (analysis) => ui?.updateNearbyAnalysis(analysis),
        onZoomChange: (zoom, isComplexView) => ui?.setZoomMode(zoom, isComplexView),
      }
    );

    ui = new MapUI(mapApp, {
      regions: dataset.regions,
      complexes: FLAGSHIP_COMPLEXES,
      sudogwonApts: dataset.sudogwonApts,
      development: dataset.development,
      cheongyak: dataset.cheongyak,
      weights: dataset.weights,
      districtReports: dataset.districtReports,
      sourceMode: dataset.sourceMode,
      fetchedAt: dataset.fetchedAt,
    });

    mapApp.map.once('load', () => {
      overlay.classList.add('done');
    });

    window.setTimeout(() => overlay.classList.add('done'), 4500);
  } catch (err) {
    console.error('Failed to bootstrap K-RE 3D:', err);
    overlay.innerHTML = `
      <div class="loading-card">
        <div class="loading-title" style="color:#fb7185">초기화 오류</div>
        <div class="loading-sub">${err instanceof Error ? err.message : '데이터를 불러오지 못했습니다.'}</div>
      </div>`;
  }
}

bootstrap();
