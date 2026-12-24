import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { FLAGSHIP_COMPLEXES } from './complexes';
import { loadApts, loadCore, loadLive, loadReports } from './data';
import { loadAddressBook } from './addressBook';
import { kakaoGeocoder, kakaoProvider, osmGeocoder, osmProvider } from './locationProviders';
import { LocationResolver } from './locationResolver';
import { browserLocationStore } from './locationStore';
import { MapApp } from './mapApp';
import { getKakaoJsKey } from './roadview';
import { MapUI } from './ui';

async function bootstrap(): Promise<void> {
  const overlay = document.getElementById('loading-overlay')!;
  const mapContainer = document.getElementById('map')!;

  try {
    // 1) 묶음 스냅샷만으로 지도와 화면을 먼저 띄운다.
    const { core, geojson, districts, snapshot } = await loadCore();
    let ui: MapUI | null = null;

    // 같은 동의 단지 이름은 부분 일치를 막는 데 필요하므로, 단지 자료가 올 때까지 기다린다.
    let setNames!: (names: Map<string, string[]> | null) => void;
    const namesReady = new Promise<Map<string, string[]> | null>((r) => (setNames = r));
    const kakaoKey = getKakaoJsKey();
    const resolver = new LocationResolver(
      [...(kakaoKey ? [kakaoProvider(kakaoKey)] : []), osmProvider()],
      districts,
      async (t) => {
        const names = await namesReady;
        return names && (names.get(`${t.region}|${t.dong}`) ?? []);
      },
      {
        book: loadAddressBook,
        geocoders: [...(kakaoKey ? [kakaoGeocoder(kakaoKey)] : []), osmGeocoder()],
        store: browserLocationStore((key, lng, lat) => districts.contains(key.split('|')[0], lng, lat, 200)),
      }
    );

    const mapApp = new MapApp(
      mapContainer,
      core.regions,
      FLAGSHIP_COMPLEXES,
      geojson,
      resolver,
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
        onBuildingBasis: (basis) => ui?.showBuildingBasis(basis),
        onZoomChange: (zoom, isComplexView) => ui?.setZoomMode(zoom, isComplexView),
      }
    );

    const view = (ui = new MapUI(mapApp, core, FLAGSHIP_COMPLEXES, geojson));

    // 바탕 지도 양식이 준비되면 바로 보여 준다. 모든 타일을 기다리지 않는다.
    mapApp.map.once('style.load', () => requestAnimationFrame(() => overlay.classList.add('done')));
    window.setTimeout(() => overlay.classList.add('done'), 4500);

    // 2) 나머지는 뒤에서 받아 도착하는 대로 채운다.
    const fillApts = async () => {
      view.setAptsStatus('loading');
      try {
        const { apts, tradeDate } = await loadApts(geojson, districts);
        const names = new Map<string, string[]>();
        for (const a of apts) {
          const key = `${a.region}|${a.dong}`;
          const list = names.get(key);
          if (list) list.push(a.name);
          else names.set(key, [a.name]);
        }
        setNames(names);
        mapApp.setApts(apts);
        view.setApts(apts, tradeDate);
      } catch (err) {
        console.warn('단지 자료를 불러오지 못했습니다.', err);
        setNames(null);
        view.setAptsStatus('failed', () => void fillApts());
      }
    };
    void fillApts().then(() =>
      loadReports().then((r) => view.setReports(r)).catch((err) => console.warn('동별 리포트를 불러오지 못했습니다.', err))
    );
    void loadLive(geojson, snapshot).then((live) => live && view.setCore(live));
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
