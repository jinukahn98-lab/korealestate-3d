import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { FLAGSHIP_COMPLEXES } from './complexes';
import { loadApts, loadBenchmarks, loadCore, loadReports } from './data';
import { failureText } from './dataset';
import { loadAddressBook } from './addressBook';
import { kakaoGeocoder, kakaoProvider, osmGeocoder, osmProvider } from './locationProviders';
import { LocationResolver } from './locationResolver';
import { browserLocationStore } from './locationStore';
import { MapApp } from './mapApp';
import { getKakaoJsKey } from './roadview';
import { MapUI } from './ui';

/** 끝내 실패하면 빈 화면 대신 이유와 다시 시도 단추를 남긴다. */
function showFatal(overlay: HTMLElement, err: unknown, retry: () => void): void {
  overlay.classList.remove('done');
  overlay.innerHTML = `
    <div class="loading-card" role="alert">
      <div class="loading-title">지도를 열지 못했습니다</div>
      <div class="loading-sub">${failureText(err)}</div>
      <button type="button" class="loading-retry" id="btn-boot-retry">다시 시도</button>
    </div>`;
  overlay.querySelector('#btn-boot-retry')!.addEventListener('click', retry);
}

async function bootstrap(): Promise<void> {
  (window as { __kreBooted?: boolean }).__kreBooted = true;
  const overlay = document.getElementById('loading-overlay')!;
  const mapContainer = document.getElementById('map')!;

  const waiting = overlay.innerHTML;
  let started = false;
  try {
    // 1) 묶음 스냅샷만으로 지도와 화면을 먼저 띄운다.
    const { core, geojson, districts } = await loadCore({
      onRetry: (n, of) => {
        const sub = overlay.querySelector('.loading-sub');
        if (sub) sub.textContent = `전송이 끊겨 다시 받는 중 (${n}/${of})`;
      },
    });
    started = true;
    let ui: MapUI | null = null;

    // 지도를 만드는 동안 단지 자료를 받아 둔다. 첫 화면 자료를 다 받은 뒤라 서로 늦추지 않는다.
    const requestApts = () => loadApts(geojson, districts, { onRetry: (n, of) => ui?.setAptsStatus('loading', undefined, `전송이 끊겨 다시 받는 중 (${n}/${of})`) });
    let firstApts: ReturnType<typeof loadApts> | null = requestApts();
    firstApts.catch(() => {});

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
        onPicked: (place) => ui?.showPicked(place),
        onBuildingBasis: (basis) => ui?.showBuildingBasis(basis),
        onMapLoading: (on) => ui?.setMapLoading(on),
        onBasemapState: (state, retry) => ui?.setBasemapState(state, retry),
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
        const { apts, tradeDate, trades } = await (firstApts ?? requestApts());
        const names = new Map<string, string[]>();
        for (const a of apts) {
          const key = `${a.region}|${a.dong}`;
          const list = names.get(key);
          if (list) list.push(a.name);
          else names.set(key, [a.name]);
        }
        setNames(names);
        mapApp.setApts(apts);
        view.setApts(apts, tradeDate, trades);
      } catch (err) {
        firstApts = null;
        console.warn('단지 자료를 불러오지 못했습니다.', err);
        setNames(null);
        view.setAptsStatus('failed', () => void fillApts(), failureText(err));
      }
    };
    void fillApts().then(() =>
      loadReports().then((r) => view.setReports(r)).catch((err) => {
        console.warn('동별 리포트를 불러오지 못했습니다.', err);
        view.setReportsFailed();
      }).then(() => loadBenchmarks()).then((b) => view.setBenchmarks(b)).catch((err) => {
        console.warn('단지 비교 자료를 불러오지 못했습니다.', err);
        view.setBenchmarks(null);
      })
    );
  } catch (err) {
    console.error('Failed to bootstrap K-RE 3D:', err);
    // 자료를 받기 전이면 그 자리에서 다시 시작하고, 지도를 만들다 실패했으면 새로고침한다.
    showFatal(overlay, err, () => {
      if (started) return location.reload();
      overlay.innerHTML = waiting;
      void bootstrap();
    });
  }
}

bootstrap();
