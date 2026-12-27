import { failureText } from './dataset';
import { loadSubscriptions, maxPriceText, resultText, type OfficialSet, type SubscriptionBook } from './subscriptions';
import { analyzeComplexBenchmark, AREA_GAP, MIN_SALES, applyAverages } from './complexAnalytics';
import {
  FACTOR_MAX,
  GRADE_STYLES,
  LIGHTING_MOODS,
  METRIC_META,
  SIMULATOR_FACTORS,
} from './constants';
import {
  applyWeightSimulation,
  colorForMetric,
  computeMetricBounds,
  formatMetricValue,
  getMetricNormalized,
  isCheongyakClosed,
  todayKst,
  isMetricCurrent,
  isStale,
  fmt,
  getMetricValue,
  positive,
  type CoreDataset,
  type DataDates,
} from './data';
import {
  AMENITY_META,
  reverseGeocodeBuilding,
  straightWalkLabel,
  type AnalysisStatus,
  type NearbyAnalysis,
  type ReverseGeocodeResult,
} from './geoAnalysis';
import { CHECKED_AT } from './developmentFacts';
import { RAIL_PLAN, RAIL_SITES, RAIL_STAGES, type RailSite } from './railPlan';
import { DEV_STAGES, PLAN, PLAN_PROJECTS, PLAN_ZONES, PROGRAMS, areaLabel, distinctPlans, planTitle, plansIn, zoneOf, type DevStage, type PlanProject, type PlanZone, type Program } from './planProjects';
import { contextFor, describePlace, groupDevelopments, locateDevelopment, type Development } from './developments';
import { renderFactorRadarSvg } from './radar';
import { areaPrices, matchFlagship, scenario } from './areaPrices';
import { CONTRACT, type AreaRow, type CompareColumn, type CompareRequest, type ComplexRecord, type Condition, type GapCode, type Query, type QueryRequest, type QueryResult } from './engine/contract';
import { byMean, compare, parseScaled, runQuery } from './engine/engine';
import { toRecord } from './engine/fromApp';
import { sourceOf } from './engine/sources';
import { aptMetric, aptTie, direction, orderNumeric, ordinalRanks, type AptSort, type Direction } from './rankSort';
import { currentJeonse, orderByJeonse, type CurrentJeonse } from './currentJeonse';
import { AMENITY_KEYS, amenityView, filterAmenities, type AmenityFilter } from './amenities';
import { areaDeals } from './areaDeals';
import { INTEREST, INTEREST_ASOF, OFFICIAL_LINKS, scheduleState, type InterestAction, type InterestSource } from './interest';
import { byRate, meanEok, jeonseView, type JeonseView } from './jeonse';
import { atLeast, locationFacts, type Fact } from './locationFacts';
import { complexFacts, loadOfficialFacts, officialRecord, type OfficialBook } from './officialFacts';
import { reportSpan, reportTarget } from './districtReport';
import {
  buildKakaoMapUrl,
  buildKakaoRoadviewUrl,
  buildKakaoSearchUrl,
  buildNaverMapUrl,
  isKakaoRoadviewConfigured,
  mountRoadview,
  type RoadviewState,
} from './roadview';
import {
  UnifiedSearchEngine,
  type SearchCategory,
  type UnifiedSearchItem,
} from './searchEngine';
import { describeBasis, type BuildingBasis } from './buildings';
import { describePicked, type PickedPlace } from './pickedPlace';
import type { BuildingHoverInfo, MapApp, PickedBuildingContext } from './mapApp';
import type {
  BuildingColorMode,
  CheongyakItem,
  DevelopmentProject,
  Benchmarks,
  DistrictReport,
  EnrichedRegion,
  FlagshipComplex,
  GradeKey,
  LayerToggles,
  MetricKey,
  MonthlySource,
  OfficialSurvey,
  TradeCoverage,
  MonthlyStat,
  RealAptComplex,
  TimeOfDay,
  WeightRow,
} from './types';

/** 같은 동·같은 이름의 여러 단지가 합쳐진 줄임을 이름 옆에 적는다. */
const mixedTag = (a: RealAptComplex) => (a.mixedCount ? `<span class="mixed-tag">같은 이름 ${a.mixedCount}곳 합산</span>` : '');

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const GRADE_COLORS = {
  strong_buy: GRADE_STYLES.strong_buy.color,
  buy: GRADE_STYLES.buy.color,
  watch: GRADE_STYLES.watch.color,
  sell: GRADE_STYLES.sell.color,
  hold: GRADE_STYLES.hold.color,
};

const DEV_TYPE_LABEL: Record<string, string> = {
  gtx: 'GTX',
  metro: '지하철',
  complex: '복합개발',
  'new-town': '신도시',
  reconstruction: '재건축',
  regeneration: '도시재생',
};

const DEV_STATUS_LABEL: Record<string, string> = {
  'under-construction': '공사중',
  approved: '승인',
  planned: '계획',
  completed: '완료',
};

export interface UIState {
  regions: EnrichedRegion[];
  complexes: FlagshipComplex[];
  sudogwonApts: RealAptComplex[];
  development: DevelopmentProject[];
  cheongyak: CheongyakItem[];
  weights: WeightRow[];
  districtReports: Record<string, DistrictReport>;
  fetchedAt: string;
  dataDates: DataDates;
  monthlySource?: MonthlySource;
  survey?: OfficialSurvey;
  trades: TradeCoverage;
}

type PanelTab = 'complex' | 'ranking' | 'dev' | 'cyk' | 'interest' | 'sim';
/** 단지 상세의 구역. 위에 붙은 단추와 차례가 같다 */
/** 조건 칸: 이름, 단위, 소수 자리, 분석 형식의 이름 */
const FILTERS = [['sale', '매매 평균', '억', 4, 'saleMan'], ['area', '전용', '㎡', 2, 'area100'], ['hh', '세대수', '세대', 0, 'households'], ['yr', '승인', '년', 0, 'approvedYear']] as const;
const GAP_LABEL: Record<GapCode, string> = {
  loading: '자료를 받는 중', 'load-failed': '자료를 받지 못함', invalid: '자료 형식이 맞지 않음', mixed: '여러 단지가 섞인 거래', shared: '다른 단지와 주소를 함께 씀', unresolved: '공식 단지 하나로 확인되지 않음',
  'no-id': '단지고유번호 하나로 정해지지 않음', 'no-sample': '같은 면적 매매가 3건 이상인 면적이 없음', 'old-window': '거래 집계가 과거에 멈춤',
};
const GAP_ON: Record<Condition, string> = { deal: '거래', households: '세대수', approvedYear: '승인 연도' };

const SECTIONS = [['deal', '실거래'], ['compare', '비교'], ['place', '위치·지도'], ['facts', '단지 정보'], ['plans', '호재·청약']] as const;

/** 차트 라이브러리는 가격 차트를 처음 그릴 때만 받는다. */
function renderPriceTrendChart(canvas: HTMLCanvasElement, ...args: [MonthlyStat[], string, boolean]): void {
  import('./charts')
    .then((m) => canvas.isConnected && m.renderPriceTrendChart(canvas, ...args))
    .catch((err) => console.warn('가격 차트를 불러오지 못했습니다.', err));
}

const ROADVIEW_TEXT: Record<RoadviewState, [label: string, text: string]> = {
  loading: ['불러오는 중', '로드뷰를 불러오는 중입니다.'],
  retrying: ['불러오는 중', '사진을 다 받지 못해 다시 불러오는 중입니다.'],
  ready: ['360°', ''],
  'no-pano': ['촬영 지점 없음', '반경 250m 안에 로드뷰 촬영 지점이 없습니다. 아래 지도로 확인해 주세요.'],
  'sdk-failed': ['사용 불가', '카카오 로드뷰를 불러오지 못했습니다. 아래 지도로도 볼 수 있습니다.'],
  'search-failed': ['사용 불가', '촬영 지점을 찾지 못했습니다. 카카오 서버가 답하지 않습니다.'],
  'image-failed': ['사용 불가', '로드뷰 사진을 받지 못했습니다. 아래 카카오 로드뷰로도 볼 수 있습니다.'],
};

function cheongyakStatus(c: CheongyakItem): string {
  // 원자료의 경쟁률은 단위가 확인되지 않았고 보도된 결과와 크게 다른 값이 있어 표시하지 않는다.
  if (!c.pblanc_end) return '일정 미상';
  if (isCheongyakClosed(c)) return '마감 · 경쟁률 확인 필요';
  return c.pblanc_start && c.pblanc_start.slice(0, 10) > todayKst() ? '접수 예정' : '접수 기간';
}

/** 순위표와 단지 상세에 똑같이 붙인다 */
const JEONSE_NOTE = '전세가율과 차이는 반올림 전 합계로 계산해, 표시된 평균으로 다시 계산한 값과 조금 다를 수 있습니다. 신고된 평균끼리의 비율일 뿐 보증금의 안전이나 투자 판단을 뜻하지 않습니다.';

export class MapUI {
  private mapApp: MapApp;
  private state: UIState;
  private currentMetric: MetricKey = 'price';
  private gradeFilter = 'all';
  private searchQuery = '';
  private aptSearchQuery = '';
  private aptProvFilter = 'all';
  private aptRegionFilter: string | null = null;
  private aptDongFilter: string | null = null;
  private unscoredRegionName: string | null = null;
  private aptSort: AptSort = 'trades';
  private aptDirection: Direction = 'desc';
  private aptSortExplicit = false;
  private regionDirection: Direction = 'desc';
  private drawerAptDirection: Direction = 'desc';
  private regionAptSort: 'trades' | 'price' | 'jeonse' = 'trades';
  private aptCountByRegion = new Map<string, number>();
  private selectedRegion: EnrichedRegion | null = null;
  private selectedComplex: FlagshipComplex | null = null;
  private selectedRealApt: RealAptComplex | null = null;
  private selectedBuilding: PickedBuildingContext | null = null;
  private buildingBasis: BuildingBasis | null = null;
  private selectedBuildingMeta: ReverseGeocodeResult | null = null;
  private activeAnalysis: NearbyAnalysis | null = null;
  /** 단지를 바꿔도 유지한다 */
  private amenityFilter: AmenityFilter = 'all';
  /** 고른 종류의 목록을 끝까지 펼쳤는가 */
  private amenityAll = false;
  /** 가정 계산기에 직접 넣은 숫자. 단지를 바꾸면 비운다 */
  private scn: Record<'price' | 'deposit' | 'loan' | 'rate', number | null> = { price: null, deposit: null, loan: null, rate: null };
  private mood: TimeOfDay = 'day';
  private isComplexView = true;
  private buildingColorMode: BuildingColorMode = 'architectural';
  private multipliers: Record<string, number> = {};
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

  /** 검색 색인은 처음 검색할 때 만들고, 자료가 바뀌면 버린다. */
  private searchIndex: UnifiedSearchEngine | null = null;
  private aptsStatus: 'loading' | 'ready' | 'failed' = 'loading';
  private retryApts: (() => void) | null = null;
  private aptsNote = '';
  private reportsFailed = false;
  /** 아직 받는 중이면 undefined, 받지 못했으면 null */
  private benchmarks: Benchmarks | null | undefined;
  /** 공식 단지 정보. null 이면 받지 못한 것 */
  private officialBook: OfficialBook | null | undefined;
  private scoreHistoryOpen = false;
  private cykView: 'notices' | 'generals' | 'remainders' | 'collected' = 'notices';
  private cykQuery = '';
  private cykLimit = 30;
  private subscriptions: SubscriptionBook | null = null;
  private subscriptionError = '';
  private aptsByRegion = new Map<string, RealAptComplex[]>();
  private aptsSorted = new Map<string, RealAptComplex[]>();
  /** 단지마다 한 번만 구한 전세가율. 단지나 비교 자료가 새로 오면 비운다 */
  private jeonseCache = new Map<string, CurrentJeonse>();
  /** 단지 상세에서 고른 전용면적. 다른 단지를 고르면 비운다 */
  private dealArea: number | null = null;
  /** 사용자가 직접 고른 전용면적. 다음 단지에도 똑같은 면적이 있을 때만 이어 쓴다 */
  private keptArea: number | null = null;
  /** 조건에 맞은 카드를 눌러 열 때 그 카드에 적힌 면적 */
  private nextArea: number | null = null;
  private aptFilter: Record<string, string> = {};
  private records = new Map<string, ComplexRecord>();
  /** 나란히 비교할 단지. 모두 같은 전용면적이다 */
  private tray: { area: number; ids: string[] } | null = null;
  private tipApt: [RealAptComplex, number, number] | null = null;
  private activeTab: PanelTab = 'complex';
  private stalePanes = new Set<PanelTab>();
  private tooltipKey = '';
  private projects: Development[] = [];
  /** 목록·검색·상세·지도가 함께 쓰는 호재 선택 */
  private selectedDev: { id: string; region: string | null } | null = null;
  /** 시행계획에서 옮긴 사업. 점수와 지역 지표에는 쓰지 않는다 */
  private plans: PlanProject[] = [];
  private devStage: DevStage | 'all' = 'all';
  private devSort: 'stage' | 'name' = 'stage';
  private devZone: PlanZone | 'all' = 'all';
  private devProgram: Program | 'all' = 'all';
  private gsOpen = false;
  private gsQuery = '';
  private gsCategory: SearchCategory = 'all';
  private gsActiveIdx = 0;
  private gsResults: UnifiedSearchItem[] = [];
  private gsRecent: string[] = [];
  private tooltipEl = document.getElementById('map-tooltip')!;
  private drawerEl = document.getElementById('detail-drawer')!;
  private panelEl = document.getElementById('left-panel')!;
  private panelToggleBtn = document.getElementById('btn-panel-toggle')!;
  private mobileActionBar = document.getElementById('mobile-action-bar');
  private darkLightBtn = document.getElementById('btn-darklight')!;
  private gsOverlayEl = document.getElementById('global-search-overlay')!;
  private gsInputEl = document.getElementById('gs-input') as HTMLInputElement;
  private gsBodyEl = document.getElementById('gs-body')!;
  private gsClearBtn = document.getElementById('gs-clear')!;

  constructor(mapApp: MapApp, core: CoreDataset, complexes: FlagshipComplex[], private geojson: GeoJSON.FeatureCollection) {
    this.mapApp = mapApp;
    this.state = {
      complexes,
      sudogwonApts: [],
      districtReports: {},
      dataDates: { trade: '', score: '', cheongyakEnd: '' },
      trades: { through: {}, official: {} },
      ...this.coreState(core),
    };
    this.state.dataDates = { trade: '', score: core.scoreDate, cheongyakEnd: core.cheongyakEnd };
    for (const f of SIMULATOR_FACTORS) this.multipliers[f.key] = 1.0;
    this.gsRecent = this.loadRecentSearches();
    this.projects = groupDevelopments(core.development);
    this.plans = distinctPlans(PLAN_PROJECTS, this.projects);

    this.setPanelOpen(window.innerWidth > 820);
    // 아래쪽 안내 묶음의 실제 높이만큼 목록 패널을 짧게 해, 폭이 좁아도 겹치지 않게 한다
    const dock = document.getElementById('map-dock')!;
    new ResizeObserver(() => document.documentElement.style.setProperty('--dock-h', `${dock.offsetHeight}px`)).observe(dock);
    this.renderSourcePill();
    this.renderKPIs();
    this.renderLists();
    this.renderSimulator();
    this.renderLegend();
    this.renderInterest();
    this.syncThemeButton();
    this.bindEvents();
  }

  private coreState({ regions, development, cheongyak, weights, fetchedAt, monthlySource, survey }: CoreDataset) {
    return { regions, development, cheongyak, weights, fetchedAt, monthlySource, survey };
  }

  private get searchEngine(): UnifiedSearchEngine {
    return (this.searchIndex ??= new UnifiedSearchEngine({ ...this.state, projects: this.projects, plans: this.plans, rails: RAIL_SITES }));
  }

  private renderLists(): void {
    this.renderComplexList();
    this.renderRegionList();
    this.renderDevList();
    this.renderCheongyakList();
  }

  /** 보이지 않는 목록은 표시만 해 두고, 탭이나 패널을 열 때 그린다. */
  private deferPane(tab: PanelTab): boolean {
    const hidden = this.activeTab !== tab || this.panelEl.classList.contains('collapsed');
    if (hidden) this.stalePanes.add(tab);
    else this.stalePanes.delete(tab);
    return hidden;
  }

  private showStalePane(): void {
    if (!this.stalePanes.has(this.activeTab)) return;
    if (this.activeTab === 'complex') this.renderComplexList();
    else if (this.activeTab === 'ranking') this.renderRegionList();
    else if (this.activeTab === 'dev') this.renderDevList();
    else if (this.activeTab === 'cyk') this.renderCheongyakList();
  }

  public setAptsStatus(status: 'loading' | 'failed', retry?: () => void, note = ''): void {
    this.aptsStatus = status;
    this.aptsNote = note;
    this.retryApts = retry ?? null;
    this.renderSourcePill();
    this.renderKPIs();
    this.renderComplexList();
  }

  public setApts(apts: RealAptComplex[], tradeDate: string, trades: TradeCoverage): void {
    this.aptsStatus = 'ready';
    this.state.sudogwonApts = apts;
    applyAverages(apts, this.benchmarks);
    this.state.dataDates.trade = tradeDate;
    this.state.trades = trades;
    this.aptsByRegion.clear();
    this.records.clear();
    this.tray = null;
    this.aptsSorted.clear();
    this.jeonseCache.clear();
    for (const a of apts) {
      const list = this.aptsByRegion.get(a.region);
      if (list) list.push(a);
      else this.aptsByRegion.set(a.region, [a]);
    }
    this.aptCountByRegion = new Map([...this.aptsByRegion].map(([region, list]) => [region, list.length]));
    this.searchIndex = null;
    this.renderSourcePill();
    this.renderKPIs();
    this.renderLists();
    if (this.selectedComplex) this.selectedRealApt = matchFlagship(this.selectedComplex, this.state.sudogwonApts);
    if (this.drawerEl.classList.contains('open')) this.renderCurrentDrawer(false);
    if (this.gsOpen) this.renderGlobalSearch();
  }

  public setReports(reports: Record<string, DistrictReport>): void {
    this.state.districtReports = reports;
    this.refreshOpenDrawer();
  }

  /** null 이면 받지 못한 것 */
  public setBenchmarks(b: Benchmarks | null): void {
    this.benchmarks = b;
    this.records.clear();
    applyAverages(this.state.sudogwonApts, b);
    this.aptsSorted.clear();
    this.jeonseCache.clear();
    if (this.aptsStatus === 'ready') {
      const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('#complex-list [data-apt-id]')?.dataset.aptId;
      this.renderComplexList();
      if (focused) document.querySelector<HTMLElement>(`#complex-list [data-apt-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    }
    this.tooltipKey = '';
    if (this.tipApt && this.tooltipEl.classList.contains('show')) this.showRealAptTooltip(...this.tipApt);
    this.refreshOpenDrawer();
  }

  public setReportsFailed(): void {
    this.reportsFailed = true;
    this.refreshOpenDrawer();
  }

  /** 지도 조각이 늦을 때만 보이는 안내. 실패가 아니므로 다시 시도 단추를 두지 않는다. */
  public setMapLoading(on: boolean): void {
    document.getElementById('map-loading')!.textContent = on ? '지도를 더 받는 중입니다.' : '';
  }

  /** 배경 지도가 끊겼을 때 빈 지도 대신 이유를 보인다. */
  public setBasemapState(state: 'retrying' | 'failed' | 'partial' | 'ok', retry: () => void): void {
    const el = document.getElementById('map-alert')!;
    el.classList.toggle('hidden', state === 'ok');
    if (state === 'ok') return;
    el.innerHTML = state === 'retrying'
      ? '배경 지도를 다시 받는 중입니다.'
      : `${state === 'partial' ? '지도 일부를' : '배경 지도를'} 불러오지 못했습니다. <button type="button" class="drawer-link-btn" id="btn-retry-map">다시 시도</button>`;
    el.querySelector('#btn-retry-map')?.addEventListener('click', retry);
  }

  private isComplexSelected(): boolean {
    return Boolean(this.selectedComplex || this.selectedRealApt || this.selectedBuilding);
  }

  /** 단지를 보고 있으면 로드뷰를 다시 띄우지 않도록 점수·비교만 새로 그린다. */
  private refreshOpenDrawer(): void {
    if (!this.drawerEl.classList.contains('open')) return;
    if (!this.selectedDev && this.isComplexSelected() && this.activeAnalysis) {
      this.refreshDeals();
      this.updateNearbyAnalysis(this.activeAnalysis);
    } else this.renderCurrentDrawer(false);
  }

  private syncThemeButton(): void {
    const isDark = this.mood === 'night';
    this.darkLightBtn.textContent = isDark ? '☀ 라이트' : '☾ 다크';
    this.darkLightBtn.classList.toggle('is-dark', isDark);
  }

  private applyMood(mood: TimeOfDay): void {
    this.mood = mood;
    document.querySelectorAll('#mood-group .pill').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.mood === mood);
    });
    document.documentElement.setAttribute('data-theme', mood === 'night' ? 'dark' : 'light');
    this.syncThemeButton();
    const sunSlider = document.getElementById('sun-slider') as HTMLInputElement;
    const az = LIGHTING_MOODS[mood].defaultAzimuth;
    sunSlider.value = String(az);
    document.getElementById('sun-val')!.textContent = `${az}°`;
    this.mapApp.setTimeOfDay(mood);
    this.renderLegend();
    if (this.selectedRegion || this.selectedRealApt || this.selectedBuilding || this.selectedDev) {
      this.renderCurrentDrawer(false);
    }
  }

  /** 모든 지역 점수를 지금 의견으로 써도 되는지. 하나라도 아니면 순위·의견이 섞여 틀리므로 모두 숨긴다. */
  private scoresReliable(): boolean {
    return this.state.regions.length > 0 && this.state.regions.every((r) => r.rank != null);
  }

  /** 월간 시세가 어느 달까지 있는지: '2026-05 42곳, …' */
  private monthCoverage(): string {
    const counts = new Map<string, number>();
    for (const r of this.state.regions) counts.set(r.quality.month, (counts.get(r.quality.month) ?? 0) + 1);
    return [...counts].sort((a, b) => b[0].localeCompare(a[0])).map(([m, n]) => `${m || '자료 없음'} ${n}곳`).join(', ');
  }

  /** 점수를 믿을 수 없으면 등급 필터와 가중치 실험을 감추고 이유를 적는다. */
  private renderScoreState(): void {
    const ok = this.scoresReliable();
    document.body.classList.toggle('score-hold', !ok);
    if (ok) this.scoreHistoryOpen = false;
    const historyBtn = document.getElementById('btn-score-history')!;
    historyBtn.classList.toggle('hidden', ok);
    historyBtn.textContent = this.scoreHistoryOpen ? '현재 자료로 돌아가기' : '과거 점수 기록 보기';
    historyBtn.setAttribute('aria-pressed', String(this.scoreHistoryOpen));
    if (!ok && this.currentMetric === 'score') {
      this.currentMetric = 'price';
      this.mapApp.setMetric('price');
      document.querySelectorAll<HTMLElement>('#metric-bar .chip').forEach((c) => c.classList.toggle('active', c.dataset.metric === 'price'));
    }
    if (!ok && this.gradeFilter !== 'all') {
      this.gradeFilter = 'all';
      this.mapApp.setGradeFilter('all');
      document.querySelectorAll<HTMLElement>('#grade-chips .chip').forEach((c) => c.classList.toggle('active', c.dataset.grade === 'all'));
    }
    const inflated = this.state.regions.filter((r) => r.quality.devInflated).length;
    const staleMonths = this.state.regions.filter((r) => r.quality.month && r.quality.monthlyStale).length;
    const misplaced = this.state.regions.filter((r) => r.quality.tradesFrom).length;
    const wrongNote = misplaced ? ` ${misplaced}개 지역은 다른 지역의 거래로 계산한 점수입니다.` : '';
    document.getElementById('score-note')!.innerHTML = ok
      ? ''
      : this.scoreHistoryOpen
        ? `<strong>과거 기록입니다. 지금의 순위나 투자 의견이 아닙니다.</strong> ${esc(this.state.dataDates.score || '계산일 미상')}에 kr-realestate 서버(ScorerV3)가 계산한 값입니다${inflated ? `. ${inflated}개 지역은 같은 개발 사업을 여러 번 세어 부풀어 있습니다` : ''}.${wrongNote} 순위 없이 이름순으로 보입니다.`
      : `<strong>매수·매도 의견과 등급을 표시하지 않습니다.</strong> 지역 점수가 ${esc(this.state.dataDates.score || '미상')} 계산값이고${inflated ? `, ${inflated}개 지역은 같은 개발 사업을 여러 번 세어 점수가 부풀었습니다` : ' 이후 갱신되지 않았습니다'}.${wrongNote} ${staleMonths ? `월간 시세도 ${staleMonths}개 지역이 45일 넘게 지나 순위를 매기지 않고 이름순으로 보입니다: ` : '월간 시세: '}${esc(this.monthCoverage())}.${this.seoulNote()}`;
  }

  /** 서울 월간 시세의 공식 출처와 아직 덜 신고된 달 */
  private seoulNote(): string {
    const m = this.state.monthlySource;
    if (!m) return '';
    return ` 서울 25개 구는 <a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.name)}</a>(${esc(m.date)} 기준)로 계산했습니다${m.partialMonth ? `. ${esc(m.partialMonth)}은 신고 기한이 남아 건수가 늘 수 있습니다` : ''}.`;
  }

  /** 공식 파일로 새로 계산한 지역의 마지막 계약일 */
  private freshThrough(): string {
    const { through, official } = this.state.trades;
    return Object.keys(official).map((r) => through[r]).sort().at(-1) ?? '';
  }

  /** 단지 거래를 어디서 어느 날까지 모았는지 */
  private tradeBasis(a: RealAptComplex): string {
    const src = this.state.trades.official[a.region], through = this.state.trades.through[a.region] || '미상';
    if (src && a.fresh) return `<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.name)}</a> 집계 (2024년 ~ ${esc(src.date)} 신고분, 취소 제외). 최근 한 달 계약은 신고 기한이 남아 늘 수 있습니다.`;
    const why = a.keptWhy ? ` (${esc(a.keptWhy)})` : '';
    if (src && a.latestMoved) return `최근 실거래만 <a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.name)}</a>(${esc(src.date)} 신고분)로 바꿨습니다. 평균·전세·거래 수는 앞서 모은 집계 그대로입니다${why}.`;
    if (src) return `앞서 모은 국토부 실거래 집계입니다. ${esc(src.date)} 공식 파일과 거래가 맞지 않아 새 값으로 바꾸지 않았습니다${why}. 그 뒤 거래가 빠졌을 수 있습니다.`;
    return `국토부 실거래 집계 (2024년 ~ ${esc(through)}). 수집이 멈춰 그 뒤 거래는 담지 못했습니다. 지금 시세가 아닙니다.`;
  }

  /** 부동산원 통계. 실거래 평균과 정의가 달라 따로 보여 준다. */
  private surveyHtml(region: string): string {
    const s = this.state.survey, v = s?.regions[region];
    if (!s) return '';
    const price = v?.price.at(-1), year = v?.price.at(-13), n = v?.trades[s.months.indexOf(s.tradesMonth)];
    const link = (url: string, text: string) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
    if (price == null && n == null) return `<div class="data-note" data-survey>한국부동산원 통계에도 이 지역 이름으로 이어지는 값이 없습니다.</div>`;
    return `<section class="survey-box" data-survey aria-label="한국부동산원 통계">
      <div class="section-title"><span>한국부동산원 통계</span><span class="sv-date">${esc(price != null ? s.months.at(-1)! : s.tradesMonth)}</span></div>
      <div class="kpi-grid-4">
        <div class="kpi-box"><div class="kb-label">조사 평균 매매</div><div class="kb-val">${fmt(price ?? null, 2, '억')}</div></div>
        <div class="kpi-box"><div class="kb-label">조사 평균 전세</div><div class="kb-val">${fmt(v?.jeonse.at(-1) ?? null, 2, '억')}</div></div>
        <div class="kpi-box"><div class="kb-label">1년 전 조사 평균</div><div class="kb-val">${fmt(year ?? null, 2, '억')}</div></div>
        <div class="kpi-box"><div class="kb-label">아파트 매매 (${esc(s.tradesMonth)})</div><div class="kb-val">${fmt(n ?? null, 0, '건')}</div></div>
      </div>
      <div class="sv-note">${price != null ? `${link(s.url, '표본 아파트를 조사한 평균')}이라 실거래 평균과 직접 비교하거나 잇지 않습니다. 부동산원도 참고용으로만 쓰라고 안내합니다. ` : '이 지역의 평균가격은 공표되지 않습니다. '}매매 건수는 ${link(s.tradesUrl, '부동산거래현황')}입니다. ${esc(s.date)} 받음.</div>
    </section>`;
  }

  private renderSourcePill(): void {
    const pill = document.getElementById('source-pill')!;
    const { trade, score, cheongyakEnd } = this.state.dataDates, mine = this.selectedFreshness();
    pill.innerHTML = mine
      ? `<span class="sp-wide">${esc(mine.where.split(' ').slice(0, -1).map((w) => `${w} `).join(''))}</span>${esc(mine.where.split(' ').at(-1)!)} ${esc(mine.when)}`
      : trade
      ? this.freshThrough() ? `서울 ${esc(this.freshThrough().slice(5))} · 그 외 <span class="sp-wide">${esc(trade.slice(0, 5))}</span>${esc(trade.slice(5))} 이전` : `<span class="sp-wide">실거래 </span>${esc(trade)} 까지`
      : this.aptsStatus === 'loading' ? '기준일 확인 중' : '기준일 미상';
    pill.classList.toggle('snapshot', mine ? mine.stale : this.aptsStatus !== 'loading' && isStale(trade));
    pill.dataset.scope = mine ? 'selected' : 'all';
    pill.title = [
      `실거래: ${this.freshThrough() ? `서울 ${this.freshThrough()}까지(서울시 공식 파일), 경기·인천은 지역마다 다르며 가장 늦은 곳이 ` : ''}${trade || '미상'}까지`,
      `지역 점수: ${score || '미상'} 계산${this.scoresReliable() ? '' : ' (의견 표시 안 함)'}`,
      `월간 시세: ${this.monthCoverage()}`,
      `수집 청약 공고: 마지막 마감 ${cheongyakEnd || '미상'}`,
      `지역 점수·개발 사업·수집 청약: ${this.state.fetchedAt.slice(0, 10) || '받은 날 미상'}에 받아 둔 저장본`,
      this.reportsFailed ? '동별 리포트를 받지 못함' : '',
    ]
      .filter(Boolean)
      .join('\n');
    const apt = this.selectedRealApt, lines = pill.title.split('\n').map((l) => { const i = l.indexOf(': '); return i > 0 ? `<div><dt>${esc(l.slice(0, i))}</dt><dd>${esc(l.slice(i + 2))}</dd></div>` : `<div><dd>${esc(l)}</dd></div>`; });
    document.getElementById('source-detail-body')!.innerHTML = `${mine ? `<div class="pop-title">지금 고른 곳</div><p data-selected-basis><strong>${esc(apt?.name ?? this.selectedComplex?.name ?? mine.where)}</strong> · ${esc(mine.where)} ${esc(mine.when)}<br/>${apt ? this.tradeBasis(apt) : esc(mine.note)}</p>` : ''}<div class="pop-title">앱 전체</div><dl class="src-lines">${lines.join('')}</dl><p>지역마다 자료를 모은 날이 다릅니다. 단지를 고르면 위쪽 날짜가 그 단지의 자료 날짜로 바뀝니다.</p>`;
  }

  /** 지금 보고 있는 단지나 지역의 거래 자료 날짜. 고른 것이 없으면 null */
  private selectedFreshness(): { where: string; when: string; stale: boolean; note: string } | null {
    const apt = this.selectedRealApt, region = apt?.region ?? this.selectedComplex?.region ?? this.selectedRegion?.region ?? this.unscoredRegionName;
    if (!region || this.selectedDev || this.aptsStatus !== 'ready') return null;
    const src = this.state.trades.official[region], through = this.state.trades.through[region], where = this.shortRegionLabel(region);
    if (src && apt && !apt.fresh) return { where, when: apt.latestMoved ? '평균은 앞 집계' : '앞 집계', stale: true, note: '' };
    if (src) return { where, when: `${src.date.slice(2)} 신고분`, stale: isStale(src.date), note: `${src.name} ${src.date} 신고분, 마지막 계약일 ${through || '미상'}` };
    return { where, when: through ? `${through.slice(2)}까지` : '거래 자료 없음', stale: true, note: through ? `국토부 실거래 집계가 ${through}에 멈췄습니다. 지금 시세가 아닙니다.` : '이 지역의 단지 거래 자료가 없습니다.' };
  }

  public setZoomMode(_zoom: number, isComplexView: boolean): void {
    if (this.isComplexView === isComplexView) return;
    this.isComplexView = isComplexView;
    const modePill = document.getElementById('mode-pill')!;
    modePill.textContent = isComplexView ? '단지 3D' : '지역 지도';
    modePill.classList.toggle('macro', !isComplexView);
    this.renderLegend();
  }

  /** 위치를 무엇으로 아는지, 거래를 어느 날까지 모았는지. 주소 확인과 좌표 확인을 섞지 않고 따로 센다. */
  private renderDataBasis(): void {
    const el = document.getElementById('data-basis')!, n = this.state.trades.locations, apts = this.state.sudogwonApts;
    el.classList.toggle('hidden', !apts.length);
    if (!apts.length) return;
    const num = (v: number) => v.toLocaleString('ko-KR'), { through, official } = this.state.trades;
    const row = (label: string, v: number, what = '', deep = 0) => `<div class="db-row d${deep}"><dt>${label}${what ? `<small>${what}</small>` : ''}</dt><dd>${num(v)}곳</dd></div>`;
    const seoul = apts.filter((a) => official[a.region]), rest = apts.filter((a) => !official[a.region]);
    const days = (list: RealAptComplex[]) => [...new Set(list.map((a) => a.region))].map((r) => through[r]).filter(Boolean).sort();
    const [s, o] = [days(seoul), days(rest)], src = Object.values(official)[0];
    const link = (x: { name: string; url: string; date: string }) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.name)}</a> ${esc(x.date)}`;
    el.innerHTML = `<summary>위치·거래 자료의 근거${n ? ` <span>개별 공식 좌표 ${num(n.officialPoint)}곳</span>` : ''}</summary>
      ${n ? `<h4>위치</h4><dl>
        ${row('공식 주소 확인', n.address, '주소가 확인됐다는 뜻이며, 한 단지의 위치가 확인됐다는 뜻은 아닙니다')}
        ${row('주소를 혼자 쓰는 개별 위치 후보', n.individual, '', 1)}
        ${row('공식 좌표 있음', n.officialPoint, '', 2)}
        ${row('공식 좌표 없음', n.lookup, '고를 때 주소로 찾으며, 못 찾을 수 있습니다', 2)}
        ${row('다른 단지와 주소를 함께 씀', n.shared, '이 단지만의 위치는 모릅니다', 1)}
        ${row('공동 단지', n.campus, `단지 전체의 대표 지점만 표시. 그중 공식 좌표 ${num(n.campusPoint)}곳`, 2)}
        ${row('구분 불가', n.indistinct, '지도에 표시하지 않음', 2)}
        ${row('한 곳으로 정해지지 않음', n.unresolved, `공식 자료에 없음 ${num(n.notListed)}, 같은 이름 여러 곳 ${num(n.sameName + n.mixed)}`)}
      </dl>` : '<p>위치 근거 집계를 확인하지 못했습니다.</p>'}
      <h4>거래</h4><dl>
        ${seoul.length ? `${row(`서울 ${s.length}개 구`, seoul.length, `마지막 계약일은 구마다 ${esc(s[0])} ~ ${esc(s.at(-1) ?? '')}`)}
        ${row('공식 파일로 다시 계산', seoul.filter((a) => a.fresh).length, src ? link(src) : '', 1)}
        ${row('최근 거래만 바꿈', seoul.filter((a) => a.latestMoved).length, '평균·건수·전세는 앞 집계', 1)}
        ${row('앞 집계 그대로', seoul.filter((a) => !a.fresh && !a.latestMoved).length, '새 거래가 빠졌을 수 있습니다', 1)}` : ''}
        ${rest.length ? row(`경기·인천 ${o.length}개 시군구`, rest.length, `갱신되지 않았습니다. 마지막 계약일은 ${esc(o[0])} ~ ${esc(o.at(-1) ?? '')}이며 지금 시세가 아닙니다`) : ''}
      </dl>
      ${n ? `<p>위치 출처: ${n.sources.map(link).join(' · ')}</p>` : ''}`;
  }

  private renderKPIs(): void {
    this.renderDataBasis();
    this.renderScoreState();
    const regs = this.state.regions;
    const el = document.getElementById('brand-kpis')!;
    const aptCount =
      this.aptsStatus === 'ready' ? `<strong>${this.state.sudogwonApts.length.toLocaleString('ko-KR')}</strong>단지`
      : this.aptsStatus === 'loading' ? '단지 확인 중' : '단지 미확인';
    el.innerHTML = `
      <span>수도권 ${aptCount}</span>
      <span class="dot">·</span>
      <span>지역 <strong>${regs.length}</strong></span>
      <span class="dot">·</span>
      <span>개발 사업 <strong>${this.projects.length}</strong></span>
    `;
  }

  private setPanelOpen(open: boolean): void {
    this.panelEl.classList.toggle('collapsed', !open);
    this.panelToggleBtn.style.display = open ? 'none' : 'inline-flex';
    this.panelToggleBtn.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('panel-open', open);
    this.mobileActionBar?.classList.toggle('panel-open', open);
    if (open) this.showStalePane();
  }

  private loadRecentSearches(): string[] {
    try {
      const raw = localStorage.getItem('kre:recent-searches');
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 6) : [];
    } catch {
      return [];
    }
  }

  private saveRecentSearch(q: string): void {
    const clean = q.trim();
    if (!clean) return;
    this.gsRecent = [clean, ...this.gsRecent.filter((x) => x !== clean)].slice(0, 6);
    try {
      localStorage.setItem('kre:recent-searches', JSON.stringify(this.gsRecent));
    } catch {
      // ignore storage quota errors
    }
  }

  private clearRecentSearches(): void {
    this.gsRecent = [];
    try {
      localStorage.removeItem('kre:recent-searches');
    } catch {
      // ignore
    }
    this.renderGlobalSearch();
  }

  private openGlobalSearch(prefill?: string): void {
    this.gsOpen = true;
    this.gsOverlayEl.classList.remove('hidden');
    this.gsOverlayEl.setAttribute('aria-hidden', 'false');
    if (typeof prefill === 'string') {
      this.gsQuery = prefill;
      this.gsInputEl.value = prefill;
    }
    this.gsActiveIdx = 0;
    this.renderGlobalSearch();
    requestAnimationFrame(() => {
      this.gsInputEl.focus();
      if (this.gsInputEl.value) {
        this.gsInputEl.setSelectionRange(this.gsInputEl.value.length, this.gsInputEl.value.length);
      }
    });
  }

  private closeGlobalSearch(): void {
    this.gsOpen = false;
    this.gsOverlayEl.classList.add('hidden');
    this.gsOverlayEl.setAttribute('aria-hidden', 'true');
    this.gsInputEl.blur();
  }

  private renderGlobalSearch(): void {
    const q = this.gsQuery.trim();
    this.gsClearBtn.classList.toggle('hidden', q.length === 0);

    const out = this.searchEngine.search(q, this.gsCategory, 36);
    this.gsResults = out.items;
    if (this.gsActiveIdx >= this.gsResults.length) this.gsActiveIdx = 0;

    // Update category tab counts
    const labels: Record<SearchCategory, string> = {
      all: '전체',
      apt: '단지',
      region: '지역',
      dong: '동',
      dev: '호재',
      cyk: '청약',
    };
    document.querySelectorAll<HTMLButtonElement>('#gs-cat-tabs .gs-cat').forEach((btn) => {
      const cat = btn.dataset.cat as SearchCategory;
      const active = cat === this.gsCategory;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
      const cnt = q ? out.counts[cat] : 0;
      btn.innerHTML = q && cnt > 0 ? `${labels[cat]} <em>${cnt > 999 ? '999+' : cnt}</em>` : labels[cat];
    });

    // Empty state: recent searches + popular quick chips
    if (!q) {
      const recentHtml = this.gsRecent.length
        ? `<div class="gs-section">
             <div class="gs-sec-head">
               <span>최근 검색</span>
               <button type="button" class="gs-sec-clear" id="gs-clear-recent">전체 삭제</button>
             </div>
             <div class="gs-chip-row">
               ${this.gsRecent.map((term) => `<button type="button" class="gs-suggest-chip recent" data-gs-suggest="${esc(term)}">${esc(term)}</button>`).join('')}
             </div>
           </div>`
        : '';

      const suggestions = ['강남구', '반포동', '은마', '헬리오시티', '래미안', '판교', '송도', 'GTX', 'ㄱㄴ', 'ㅇㅁ'];
      this.gsBodyEl.innerHTML = `
        ${recentHtml}
        <div class="gs-section">
          <div class="gs-sec-head"><span>추천 검색어 (초성 가능)</span></div>
          <div class="gs-chip-row">
            ${suggestions.map((term) => `<button type="button" class="gs-suggest-chip" data-gs-suggest="${esc(term)}">${esc(term)}</button>`).join('')}
          </div>
        </div>
        <div class="gs-empty-hint">
          수도권 <strong>${this.state.sudogwonApts.length.toLocaleString('ko-KR')}</strong>개 아파트 단지, <strong>${this.state.regions.length}</strong>개 지역, 동, 호재, 청약을 한 번에 검색하세요.
        </div>`;

      this.gsBodyEl.querySelector('#gs-clear-recent')?.addEventListener('click', () => this.clearRecentSearches());
      this.gsBodyEl.querySelectorAll<HTMLButtonElement>('[data-gs-suggest]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.gsQuery = btn.dataset.gsSuggest || '';
          this.gsInputEl.value = this.gsQuery;
          this.gsCategory = 'all';
          this.gsActiveIdx = 0;
          this.renderGlobalSearch();
          this.gsInputEl.focus();
        });
      });
      return;
    }

    if (!this.gsResults.length) {
      this.gsBodyEl.innerHTML = `
        <div class="gs-empty-state">
          <div class="gs-empty-title">“${esc(q)}” 검색 결과가 없습니다</div>
          <div class="gs-empty-sub">다른 탭(전체)으로 보거나 초성(예: ㄱㄴ, ㅇㅁ)·띄어쓰기(예: 강남 래미안)로 검색해 보세요.</div>
          ${this.gsCategory !== 'all' ? `<button type="button" class="mini-btn" id="gs-reset-cat" style="margin-top:10px">전체 카테고리에서 검색</button>` : ''}
        </div>`;
      this.gsBodyEl.querySelector('#gs-reset-cat')?.addEventListener('click', () => {
        this.gsCategory = 'all';
        this.renderGlobalSearch();
      });
      return;
    }

    this.gsBodyEl.innerHTML = this.gsResults
      .map((item, idx) => `
        <button type="button" class="gs-row ${idx === this.gsActiveIdx ? 'active' : ''}" data-gs-idx="${idx}" role="option" aria-selected="${idx === this.gsActiveIdx}">
          <span class="gs-badge kind-${item.kind}">${esc(item.badge)}</span>
          <span class="gs-row-main">
            <span class="gs-row-title">${esc(item.title)}</span>
            <span class="gs-row-sub">${esc(item.subtitle)}</span>
          </span>
          <span class="gs-row-meta">${esc(item.meta)}</span>
        </button>`)
      .join('');

    this.gsBodyEl.querySelectorAll<HTMLButtonElement>('.gs-row').forEach((row) => {
      row.addEventListener('mouseenter', () => {
        const idx = Number(row.dataset.gsIdx);
        if (Number.isFinite(idx)) {
          this.gsActiveIdx = idx;
          this.syncGsActiveClass();
        }
      });
      row.addEventListener('click', () => {
        const idx = Number(row.dataset.gsIdx);
        const item = this.gsResults[idx];
        if (item) this.selectGlobalSearchItem(item);
      });
    });
  }

  private syncGsActiveClass(): void {
    const rows = this.gsBodyEl.querySelectorAll<HTMLButtonElement>('.gs-row');
    rows.forEach((row, idx) => {
      const act = idx === this.gsActiveIdx;
      row.classList.toggle('active', act);
      row.setAttribute('aria-selected', String(act));
      if (act) row.scrollIntoView({ block: 'nearest' });
    });
  }

  private selectGlobalSearchItem(item: UnifiedSearchItem): void {
    if (this.gsQuery.trim()) this.saveRecentSearch(this.gsQuery);
    this.closeGlobalSearch();

    if (item.kind === 'region') {
      this.mapApp.selectRegion(item.regionName, true);
      if (window.innerWidth <= 820) this.setPanelOpen(false);
    } else if (item.kind === 'dong') {
      const r = this.state.regions.find((x) => x.region === item.regionName) || null;
      this.mapApp.clearPicked();
      this.clearDevSelection();
      this.activeAnalysis = null;
      this.selectedRegion = r;
      this.selectedComplex = null;
      this.selectedRealApt = null;
      this.selectedBuilding = null;
      this.unscoredRegionName = r ? null : item.regionName;
      this.applyRegionFilter(item.regionName, item.dongName, window.innerWidth > 820);
      const dongApts = this.getRegionApts(item.regionName, item.dongName);
      if (dongApts.length) this.mapApp.flyToPoints(dongApts.filter((a) => a.coordUsable).map((a) => [a.lng, a.lat]), 14.3);
      else this.mapApp.selectRegion(item.regionName, true);
      this.renderRegionList();
      document.body.classList.add('drawer-open');
      this.drawerEl.classList.add('open');
      this.drawerEl.setAttribute('aria-hidden', 'false');
      this.renderCurrentDrawer(true);
      if (window.innerWidth <= 820) this.setPanelOpen(false);
    } else if (item.kind === 'flagship') {
      this.mapApp.selectComplex(item.complex.id, true);
      if (window.innerWidth <= 820) this.setPanelOpen(false);
    } else if (item.kind === 'apt') {
      this.selectRealAptFromPanel(item.apt);
    } else if (item.kind === 'dev' && (item.plan ?? item.rail)) {
      this.selectPlan((item.plan ?? item.rail)!.id);
    } else if (item.kind === 'dev' && item.project) {
      const project = item.project;
      const terms = this.gsQuery.trim().split(/\s+/).filter((t) => t.length > 1 && !project.name.includes(t));
      const hits = project.regions.filter((r) => terms.some((t) => r.includes(t)));
      this.selectDevelopment(project.id, hits.length === 1 ? hits[0] : null);
    } else if (item.kind === 'cyk') {
      if (item.targetRegion) {
        this.mapApp.selectRegion(item.targetRegion, true);
        if (window.innerWidth <= 820) this.setPanelOpen(false);
      } else {
        this.cykView = 'collected';
        (document.getElementById('cyk-search') as HTMLInputElement).value = this.cykQuery = item.cyk.pblanc_name;
        this.setPanelOpen(true);
        this.setTab('cyk');
        document.querySelector<HTMLElement>('#cyk-views [data-cyk="collected"]')!.click();
      }
    }
  }

  private shortRegionLabel(regionName: string): string {
    return regionName.replace(/^(서울특별시|경기도|인천광역시)\s*/, '');
  }

  private setTab(key: PanelTab): void {
    const rankingControls = document.getElementById('ranking-controls')!;
    document.querySelectorAll<HTMLButtonElement>('#panel-tabs .tab-item').forEach((t) => {
      const active = t.dataset.tab === key;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.pane').forEach((p) => p.classList.add('hidden'));
    document.getElementById(`pane-${key}`)?.classList.remove('hidden');
    rankingControls.classList.toggle('hidden', key !== 'ranking');
    this.activeTab = key;
    this.showStalePane();
  }

  /** 휴대폰에서 상세 창을 제목만 남기고 내려 지도를 보게 한다. */
  /** 고른 단지와 돌아가기 단추. 위치가 확정됐을 때만 눌린다. */
  public showPicked(place: PickedPlace | null): void {
    const bar = document.getElementById('picked-bar')!;
    bar.classList.toggle('hidden', !place);
    document.body.classList.toggle('has-picked', Boolean(place));
    this.showPoiFocus();
    if (!place) return;
    const { name, label, note, go, canReturn } = describePicked(place);
    document.getElementById('picked-go')!.textContent = go;
    const btn = document.getElementById('btn-return-picked')!;
    document.getElementById('picked-name')!.textContent = name;
    btn.setAttribute('aria-label', label);
    // disabled 로 두면 키보드로 이유를 읽을 수 없다
    btn.setAttribute('aria-disabled', String(!canReturn));
    bar.dataset.state = place.state;
    document.getElementById('picked-note')!.textContent = note;
  }

  private pop: [btn: string, pop: string] | null = null;

  private togglePop(btn: string, pop: string): void {
    const same = this.pop?.[1] === pop;
    this.closePop(same);
    if (same) return;
    this.pop = [btn, pop];
    const el = document.getElementById(pop)!;
    el.classList.remove('hidden');
    document.getElementById(btn)!.setAttribute('aria-expanded', 'true');
    el.querySelector<HTMLElement>('[data-pop-close]')!.focus({ preventScroll: true });
  }

  private closePop(refocus: boolean): void {
    if (!this.pop) return;
    const [btn, pop] = this.pop;
    this.pop = null;
    document.getElementById(pop)!.classList.add('hidden');
    const b = document.getElementById(btn)!;
    b.setAttribute('aria-expanded', 'false');
    if (refocus) b.focus({ preventScroll: true });
  }

  /** 고른 날의 표본. 목록 탭 안에만 두어 지도를 가리지 않는다 */
  private renderInterest(): void {
    const host = document.getElementById('pane-interest')!, today = todayKst();
    const src = (s: InterestSource) => `<a class="int-src" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer"><span>${s.kind} · ${esc(s.publisher)} · ${esc(s.date)}${s.note && s.kind !== '공식' ? ` (${esc(s.note)})` : ''}</span><strong>${esc(s.title)} ↗</strong>${s.seen ? `<small>조회 ${s.seen.views.toLocaleString('ko-KR')} · 좋아요 ${s.seen.likes.toLocaleString('ko-KR')} (${esc(s.seen.at)}에 본 값)</small>` : ''}</a>`;
    host.innerHTML = `<div class="data-note" data-interest-basis>${INTEREST_ASOF}에 고른 관심 주제 표본입니다. 실시간 순위나 인기 순위가 아니며, 차례에 뜻이 없습니다.</div>
      ${INTEREST.map((c) => `<article class="mini-card int-card" data-interest="${c.id}"><h3>${esc(c.title)}</h3><p>${esc(c.summary)}</p>${c.sources.map(src).join('') || '<p class="int-guess" data-interest-guess><b>가설</b> 직접 확인한 공개 반응이 없습니다. 궁금해할 만하다고 보고 넣은 주제입니다.</p>'}<p class="int-unknown"><b>앱에 없는 것</b> ${esc(c.unknown)}</p>${c.action ? `<button type="button" class="int-go" data-interest-go="${c.id}">${esc(c.action.label)}</button>` : ''}</article>`).join('')}
      <div class="section-title" style="margin-top:8px"><span>공식 자료</span></div>
      ${OFFICIAL_LINKS.map((s) => `<article class="mini-card int-card" data-official-link>${src(s)}<p>${s.schedule ? `<b>${scheduleState(s.schedule, today)}</b> (공고 날짜 기준) ` : ''}${esc(s.note ?? '')}</p></article>`).join('')}`;
    host.querySelectorAll<HTMLButtonElement>('[data-interest-go]').forEach((b) => b.addEventListener('click', () => this.runInterest(INTEREST.find((c) => c.id === b.dataset.interestGo)!.action!)));
  }

  private runInterest(a: InterestAction): void {
    if (a.kind === 'region') {
      this.mapApp.selectRegion(a.region, true);
      if (window.innerWidth <= 820) this.setPanelOpen(false);
    } else if (a.kind === 'tab') this.setTab(a.tab);
    else {
      this.setTab('complex');
      document.querySelector<HTMLButtonElement>(`#apt-sort-chips [data-sort="${a.sort}"]`)!.click();
    }
    document.querySelector('.panel-body')!.scrollTop = 0;
  }

  private setDrawerPeek(peek: boolean): void {
    document.body.classList.toggle('drawer-peek', peek);
    const btn = document.getElementById('btn-drawer-peek')!;
    btn.querySelector('.peek-sheet')!.textContent = peek ? '설명 보기' : '지도 보기';
    btn.querySelector('.peek-side')!.textContent = peek ? '펼치기' : '접기';
    btn.setAttribute('aria-expanded', String(!peek));
    this.mapApp.syncDrawerInset();
  }

  private applyRegionFilter(regionName: string | null, dongName: string | null = null, switchTab = false): void {
    this.aptRegionFilter = regionName;
    this.aptDongFilter = regionName ? dongName : null;
    if (regionName) {
      this.aptProvFilter = 'all';
      document.querySelectorAll('#apt-prov-chips .chip').forEach((c) => {
        c.classList.toggle('active', (c as HTMLElement).dataset.prov === 'all');
      });
    }
    this.mapApp.setAptRegionHighlight(this.aptRegionFilter, this.aptDongFilter);
    this.renderComplexList();
    if (switchTab) this.setTab('complex');
  }

  private getRegionApts(regionName: string, dongName?: string | null): RealAptComplex[] {
    const list = this.aptsByRegion.get(regionName) ?? [];
    return dongName ? list.filter((a) => a.dong === dongName) : list;
  }

  private findRegionNameMatch(rawRegion: string): string | null {
    if (!rawRegion) return null;
    if (this.state.regions.some((r) => r.region === rawRegion) || this.aptCountByRegion.has(rawRegion)) {
      return rawRegion;
    }
    const prefix = this.state.regions.find((r) => r.region.startsWith(rawRegion));
    if (prefix) return prefix.region;
    for (const rName of this.aptCountByRegion.keys()) {
      if (rName.startsWith(rawRegion)) return rName;
    }
    return null;
  }

  /** 분석 형식으로 옮긴 단지. 자료가 새로 오면 비운다 */
  private recordOf = (a: RealAptComplex): ComplexRecord => {
    let r = this.records.get(a.id);
    if (!r) this.records.set(a.id, (r = toRecord(a, this.benchmarks, this.officialBook, this.state.trades.through[a.region])));
    return r;
  };

  private filterQuery(): { query: Query; errors: string[] } {
    const errors: string[] = [], query: Record<string, { min?: number; max?: number }> = {};
    for (const [k, label, unit, digits, field] of FILTERS) {
      const [min, max] = ['Min', 'Max'].map((e) => parseScaled(this.aptFilter[k + e] ?? '', digits));
      if (min === null || max === null) errors.push(`${label}: 숫자로 적어 주세요${digits ? ` (소수 ${digits}자리까지, ${unit})` : ''}.`);
      else if (min !== undefined || max !== undefined) query[field] = { ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
    }
    return { query, errors };
  }

  private setFilter(patch: Record<string, string>): void {
    Object.assign(this.aptFilter, patch);
    document.querySelectorAll<HTMLInputElement>('[data-af]').forEach((el) => { const v = this.aptFilter[el.dataset.af!] ?? ''; if (el.value !== v) el.value = v; });
    document.querySelectorAll<HTMLElement>('[data-af-area]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.afArea === `${this.aptFilter.areaMin ?? ''},${this.aptFilter.areaMax ?? ''}`)));
    const { query } = this.filterQuery();
    // 가격과 면적도 공식 번호가 확인된 단지에서만 낸다
    if (Object.keys(query).length) this.needOfficial();
    this.renderComplexList();
  }

  /** 켠 조건, 맞은 수, 판단하지 못한 수와 까닭 */
  private renderFilterBar(query: Query, errors: readonly string[], result: QueryResult | null): void {
    const bar = document.getElementById('apt-filter-bar')!, m = this.benchmarks, n = (v: number) => v.toLocaleString('ko-KR');
    const on = FILTERS.filter(([k]) => this.aptFilter[`${k}Min`]?.trim() || this.aptFilter[`${k}Max`]?.trim());
    bar.classList.toggle('hidden', !on.length);
    if (!on.length) { bar.innerHTML = ''; return; }
    const chips = on.map(([k, label, unit]) => {
      const a = this.aptFilter[`${k}Min`]?.trim(), b = this.aptFilter[`${k}Max`]?.trim(), text = `${label} ${a && b ? (a === b ? `${a}${unit}` : `${a}~${b}${unit}`) : a ? `${a}${unit} 이상` : `${b}${unit} 이하`}`;
      return `<button type="button" class="af-chip" data-af-drop="${k}" data-key="af-${k}" aria-label="${esc(text)} 조건 지우기">${esc(text)} <span aria-hidden="true">×</span></button>`;
    }).join('');
    const deal = query.saleMan || query.area100, facts = query.households || query.approvedYear, src = sourceOf('data.go.kr:15106861')!, sale = sourceOf('seoul:OA-21275')!;
    const body = errors.length ? `<p class="af-err" role="alert">${errors.map(esc).join('<br/>')}</p>` : result?.ok ? `
      <p class="af-counts" role="status"><b data-af-match>맞음 ${n(result.counts.match)}곳</b> · 맞지 않음 ${n(result.counts.fail)}곳 · <span data-af-unknown>판단 못 함 ${n(result.counts.undetermined)}곳</span></p>${this.officialBook ? '' : `<p class="af-wait" data-af-wait="${this.officialBook === null ? 'failed' : 'loading'}" role="status">${this.officialBook === null ? '공식 단지 정보를 받지 못해 어느 단지인지 확인할 수 없습니다. 확인되지 않은 단지는 맞는 것으로 세지 않습니다.' : '공식 단지 정보를 받는 중입니다. 끝나면 결과가 나옵니다.'}</p>`}
      ${result.gaps.length ? this.fold('af-gaps', '판단하지 못한 까닭', `<ul class="af-gaps">${result.gaps.map((g) => `<li data-gap="${g.on}:${g.state}:${g.code}">${GAP_ON[g.on]} · ${GAP_LABEL[g.code]} <b>${n(g.n)}곳</b></li>`).join('')}</ul>모르는 값은 0으로 보지 않고, 맞는 단지에 넣지 않습니다. 까닭이 둘이면 양쪽에 셉니다.`, 'prov') : ''}${this.officialBook === null ? '<button type="button" class="af-reset" data-af-retry data-key="af-retry">공식 단지 정보 다시 받기</button>' : ''}
      ${this.fold('af-basis', '기준과 출처', `${deal ? `${m ? `계약 ${esc(m.period.from)} ~ ${esc(m.period.to)}, 같은 전용면적의 매매가 ${m.min}건 이상이고 공식 단지고유번호가 확인된 단지만. <a href="${sale.url}" target="_blank" rel="noopener noreferrer">${esc(sale.name)}</a> ${esc(m.asof)} 신고분. 지금은 서울만 있습니다. ` : '면적별 거래 자료가 아직 없습니다. '}` : ''}${facts ? `세대수와 사용승인일은 <a href="${src.url}" target="_blank" rel="noopener noreferrer">${esc(src.name)}</a>(${esc(src.asof!)} 기준)에서 단지고유번호 하나로 정해진 단지만. ` : ''}목록만 거르며 지도의 점은 그대로입니다.`, 'prov')}` : '';
    this.setHost(bar, `<div class="af-chips">${chips}<button type="button" class="af-reset" data-af-reset data-key="af-reset">조건 모두 지우기</button></div>${body}`);
    bar.querySelectorAll<HTMLElement>('[data-af-drop]').forEach((b) => b.addEventListener('click', () => { const k = b.dataset.afDrop!; this.setFilter({ [`${k}Min`]: '', [`${k}Max`]: '' }); this.focusFilter(); }));
    bar.querySelector('[data-af-retry]')?.addEventListener('click', () => { this.officialBook = undefined; this.records.clear(); this.setFilter({}); });
    bar.querySelector('[data-af-reset]')!.addEventListener('click', () => { this.setFilter(Object.fromEntries(FILTERS.flatMap(([k]) => [[`${k}Min`, ''], [`${k}Max`, '']]))); this.focusFilter(); });
  }

  private focusFilter(): void { document.querySelector<HTMLElement>('#apt-filter > summary')?.focus({ preventScroll: true }); }

  /** 조건에 맞은 줄 가운데 카드에 적을 하나: 직접 고른 면적, 없으면 매매가 가장 많은 면적 */
  private shownRow(rows: readonly AreaRow[]): AreaRow | undefined {
    return rows.find((r) => r.area100 === Math.round((this.keptArea ?? 0) * 100)) ?? [...rows].sort((a, b) => b.sale.n - a.sale.n || a.area100 - b.area100)[0];
  }

  private selectRealAptFromPanel(apt: RealAptComplex, area: number | null = null): void {
    this.nextArea = area;
    this.mapApp.selectRealApt(apt, true);
    this.nextArea = null;
    if (window.innerWidth <= 820) this.setPanelOpen(false);
  }

  private jeonseOf = (a: RealAptComplex): CurrentJeonse => {
    let j = this.jeonseCache.get(a.id);
    if (!j) this.jeonseCache.set(a.id, (j = currentJeonse(a, this.benchmarks, this.state.trades.through[a.region])));
    return j;
  };

  /** 카드의 전세가율 줄. 값이 없는 까닭은 전세가율순일 때만 적는다 */
  private jeonseLine(a: RealAptComplex, sorting: boolean): string {
    const j = this.jeonseOf(a);
    if (j.ok) return `<div class="mc-rate" data-rate="${j.view.rate.toFixed(1)}"><b>전세가율 ${j.view.rate.toFixed(1)}%</b> 전용 ${j.view.area}㎡ · 매매 ${j.view.sales}건 · 전세 ${j.view.rents}건</div>`;
    return sorting ? `<div class="mc-rate" data-rate=""><b>전세가율 없음</b> ${esc(j.short)}</div>` : '';
  }

  private jeonseBasis(sorting: boolean, rated: number, unrated: number): string {
    const m = this.benchmarks;
    if (!m) return sorting ? `전세가율 자료를 ${m === undefined ? '받는 중이라 아직' : '받지 못해'} 순위가 없습니다. 이름순입니다.` : '';
    if (!sorting && !rated) return '';
    const span = `${m.period.from.slice(0, 7)} ~ ${m.period.to.slice(0, 7)}`;
    if (!sorting) return `전세가율: 계약 ${span}, 같은 면적 ${m.min}건 이상, 서울시 ${m.asof} 신고분`;
    const basis = `계약 ${span}, 전용면적이 똑같은 매매·전세가 ${m.min}건씩 이상인 단지만. 서울시 실거래가·전월세가 ${m.asof} 신고분`;
    return `전세가율 순위 ${rated.toLocaleString('ko-KR')}곳 · 값 없음 ${unrated.toLocaleString('ko-KR')}곳(순위 밖). ${basis}`;
  }

  /** 정렬은 기준마다 한 번만 하고, 검색·지역 필터는 정렬된 순서에서 거른다. */
  private orderedApts(list: RealAptComplex[], sort: AptSort, d: Direction): RealAptComplex[] {
    if (sort === 'jeonse') {
      const { rated, unrated } = orderByJeonse(list, this.jeonseOf, d);
      return [...rated, ...unrated];
    }
    return orderNumeric(list, (a) => aptMetric(a, sort), d);
  }

  private aptRankable(a: RealAptComplex, sort: AptSort): boolean {
    return sort === 'jeonse' ? this.jeonseOf(a).ok : aptMetric(a, sort) != null;
  }

  private aptRankEqual(a: RealAptComplex, b: RealAptComplex, sort: AptSort): boolean {
    if (sort !== 'jeonse') return aptMetric(a, sort) === aptMetric(b, sort);
    const x = this.jeonseOf(a), y = this.jeonseOf(b);
    return x.ok && y.ok && byRate(x.pair, y.pair) === 0;
  }

  private sortedApts(d = this.aptDirection): RealAptComplex[] {
    const key = `${this.aptSort}:${d}`;
    let list = this.aptsSorted.get(key);
    if (!list) {
      list = this.orderedApts(this.state.sudogwonApts, this.aptSort, d);
      this.aptsSorted.set(key, list);
    }
    return list;
  }

  private rankBadge(rank: number | undefined): string {
    return rank != null ? `<span class="apt-rank" data-list-rank="${rank}" aria-label="순위 ${rank}위">${rank}위</span>` : '';
  }

  private syncSortButtons(id: string, d: Direction): void {
    document.querySelectorAll<HTMLButtonElement>(`#${id} [data-direction]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.direction === d)));
  }

  private sortNote(sort: AptSort): string {
    return sort === 'year' ? '개별 단지의 원자료 연식 기준 · 순위 밖은 이름순' : sort === 'jeonse' ? '전세가율 순위 · 값 없음은 마지막' : '공식 자료로 다시 계산한 개별 단지 기준 · 과거·미확인 값은 순위 밖 이름순';
  }

  private renderComplexList(): void {
    if (this.deferPane('complex')) return;
    const flagWrap = document.getElementById('complex-flagship-wrap');
    const host = document.getElementById('complex-list')!;
    const countEl = document.getElementById('apt-count-label');
    const filterBar = document.getElementById('apt-active-region-bar');
    const q = this.aptSearchQuery.trim().toLowerCase();

    // Active region / dong filter pill bar
    if (filterBar) {
      if (this.aptRegionFilter) {
        const regLabel = this.shortRegionLabel(this.aptRegionFilter);
        const regCnt = this.getRegionApts(this.aptRegionFilter, this.aptDongFilter).length;
        filterBar.classList.remove('hidden');
        filterBar.innerHTML = `
          <div class="arf-chips">
            <span class="arf-pill">
              ${esc(regLabel)}${this.aptDongFilter ? ` · ${esc(this.aptDongFilter)}` : ''}
              <small>${regCnt.toLocaleString('ko-KR')}단지</small>
            </span>
          </div>
          <div class="arf-actions">
            ${this.aptDongFilter ? `<button type="button" class="arf-btn" id="btn-clear-dong">동 해제</button>` : ''}
            <button type="button" class="arf-btn clear" id="btn-clear-region">× 전체</button>
          </div>`;
        filterBar.querySelector('#btn-clear-dong')?.addEventListener('click', () => {
          this.applyRegionFilter(this.aptRegionFilter, null, false);
          if (this.aptRegionFilter) this.mapApp.selectRegion(this.aptRegionFilter, true);
        });
        filterBar.querySelector('#btn-clear-region')?.addEventListener('click', () => {
          this.applyRegionFilter(null, null, false);
          this.mapApp.flyToPreset('metro');
        });
      } else {
        filterBar.classList.add('hidden');
        filterBar.innerHTML = '';
      }
    }

    // Flagship quick chips (filtered to selected region when active!)
    if (flagWrap) {
      const matchingFlagships = this.aptRegionFilter
        ? this.state.complexes.filter((c) => c.region === this.aptRegionFilter && (!this.aptDongFilter || c.dong === this.aptDongFilter))
        : !q && this.aptProvFilter === 'all'
          ? this.state.complexes
          : [];
      if (matchingFlagships.length > 0 && !q && !Object.keys(this.filterQuery().query).length) {
        const title = this.aptRegionFilter
          ? `${this.shortRegionLabel(this.aptRegionFilter)} 대표 랜드마크 (${matchingFlagships.length})`
          : `대표 랜드마크 (${matchingFlagships.length})`;
        flagWrap.innerHTML = `
          <div class="flagship-strip-title">${esc(title)}</div>
          <div class="flagship-chip-strip">
            ${matchingFlagships
              .map(
                (c) =>
                  `<button type="button" class="flagship-mini-chip ${this.selectedComplex?.id === c.id ? 'active' : ''}" data-complex-id="${esc(c.id)}">${esc(c.name)}</button>`
              )
              .join('')}
          </div>`;
        flagWrap.querySelectorAll<HTMLButtonElement>('.flagship-mini-chip').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.mapApp.selectComplex(btn.dataset.complexId!, true);
            if (window.innerWidth <= 820) this.setPanelOpen(false);
          });
        });
      } else {
        flagWrap.innerHTML = '';
      }
    }

    if (this.aptsStatus !== 'ready') {
      if (countEl) countEl.textContent = '';
      host.innerHTML =
        this.aptsStatus === 'loading'
          ? '<div class="analysis-wait" role="status"><span class="aw-spin" aria-hidden="true"></span>' + esc(this.aptsNote || '수도권 단지를 불러오는 중입니다.') + '</div>'
          : '<div class="analysis-wait failed" role="alert">단지 목록을 불러오지 못했습니다. ' + esc(this.aptsNote) + '<button type="button" class="drawer-link-btn" id="btn-retry-apts">다시 시도</button></div>';
      host.querySelector('#btn-retry-apts')?.addEventListener('click', () => this.retryApts?.());
      return;
    }

    const { query, errors } = this.filterQuery(), filtering = errors.length > 0 || Object.keys(query).length > 0;
    let filtered = this.sortedApts().filter((a) => {
      if (this.aptRegionFilter && a.region !== this.aptRegionFilter) return false;
      if (this.aptDongFilter && a.dong !== this.aptDongFilter) return false;
      if (this.aptProvFilter !== 'all' && !a.region.startsWith(this.aptProvFilter)) return false;
      if (!q) return true;
      // '봉천동 탑'처럼 띄어 쓴 말은 지역·동·이름에 모두 있어야 한다.
      const text = `${a.region} ${a.dong} ${a.name}`.toLowerCase();
      return text.includes(q) || q.split(/\s+/).every((w) => text.includes(w));
    });

    const hits = new Map<string, readonly AreaRow[]>();
    if (filtering) {
      const byKey = new Map(filtered.map((a) => [this.recordOf(a).key, a])), result = errors.length ? null : runQuery({ contract: CONTRACT, op: 'query', records: filtered.map(this.recordOf), query } satisfies QueryRequest);
      if (result?.ok) for (const v of result.verdicts) if (v.verdict === 'match') hits.set(byKey.get(v.key)!.id, v.rows);
      filtered = filtered.filter((a) => hits.has(a.id));
      // 카드에 적는 값으로 줄 세운다
      if (this.aptSort === 'price' && (query.saleMan || query.area100)) filtered.sort((a, b) => {
        const x = this.shownRow(hits.get(a.id)!), y = this.shownRow(hits.get(b.id)!);
        if (!x || !y) return x ? -1 : y ? 1 : aptTie(a, b);
        return direction(this.aptDirection) * (byMean(y, x) ?? 0) || aptTie(a, b);
      });
      this.renderFilterBar(query, result && !result.ok ? result.errors.map((e) => e.message) : errors, result);
    } else this.renderFilterBar(query, [], null);

    // 이름이 검색어와 똑같은 단지를 앞에 둔다. '탑'처럼 짧은 이름이 80개 밖으로 밀리지 않게 한다.
    const words = q.split(/\s+/);
    const isExact = (a: RealAptComplex) => q !== '' && a.name.toLowerCase().replace(/아파트$/, '') === words[words.length - 1].replace(/아파트$/, '');
    const priceRows = this.aptSort === 'price' && Boolean(query.saleMan || query.area100);
    const eligible = (a: RealAptComplex) => priceRows ? Boolean(this.shownRow(hits.get(a.id) ?? [])) : this.aptRankable(a, this.aptSort);
    const filteredIds = new Set(filtered.map((a) => a.id));
    const high = priceRows ? [...filtered].sort((a, b) => {
      const x = this.shownRow(hits.get(a.id) ?? []), y = this.shownRow(hits.get(b.id) ?? []);
      return x && y ? (byMean(y, x) ?? 0) || aptTie(a, b) : x ? -1 : y ? 1 : aptTie(a, b);
    }) : this.sortedApts('desc').filter((a) => filteredIds.has(a.id));
    const ranks = ordinalRanks(high, eligible, a => a.id, (a, b) => priceRows
      ? byMean(this.shownRow(hits.get(a.id) ?? []), this.shownRow(hits.get(b.id) ?? [])) === 0
      : this.aptRankEqual(a, b, this.aptSort));
    // 기본 검색은 정확한 이름을 먼저 찾되 명시적으로 정렬하면 전체 결과의 순서를 유지한다.
    let shown = (this.aptSortExplicit ? filtered : [...filtered.filter(isExact), ...filtered.filter((a) => !isExact(a))]).slice(0, 80);
    this.syncSortButtons('apt-order', this.aptDirection);
    const sortNote = document.getElementById('apt-order-note');
    if (sortNote) sortNote.textContent = (priceRows ? '같은 면적의 매매 평균 순위' : this.sortNote(this.aptSort)) + (!this.aptSortExplicit && q ? ' · 정확한 이름 우선' : '');
    const byRateNow = this.aptSort === 'jeonse';
    // 전세가율순에서는 이름이 같은 단지도 자르지만 않고, 순위 차례는 지킨다
    if (byRateNow) { const keep = new Set(shown); shown = filtered.filter((a) => keep.has(a)); }
    const ratedAll = byRateNow ? filtered.filter((a) => this.jeonseOf(a).ok).length : 0, basis = this.jeonseBasis(byRateNow, byRateNow ? ratedAll : shown.filter((a) => this.jeonseOf(a).ok).length, filtered.length - ratedAll);
    const firstUnrated = byRateNow ? shown.findIndex((a) => !this.jeonseOf(a).ok) : -1;
    if (countEl) {
      const total = this.state.sudogwonApts.length.toLocaleString('ko-KR');
      const matched = filtered.length.toLocaleString('ko-KR');
      const official = this.state.trades.official;
      const mixed = this.aptSort === 'trades' && filtered.some((a) => official[a.region]) && filtered.some((a) => !official[a.region]);
      const scope = this.aptRegionFilter ? `${esc(this.shortRegionLabel(this.aptRegionFilter))} 단지` : '검색결과';
      countEl.innerHTML = `<span>${scope} <strong>${matched}</strong> / ${total}단지</span><span>표시 ${shown.length}개</span>${mixed ? '<span class="count-note">경기·인천은 수집이 멈춘 날까지 센 건수라 거래량을 그대로 견줄 수 없습니다</span>' : ''}${basis ? (this.benchmarks ? `<details class="count-note"><summary>${byRateNow ? `전세가율 순위 ${ratedAll.toLocaleString('ko-KR')}곳 · 값 없음 ${(filtered.length - ratedAll).toLocaleString('ko-KR')}곳` : '전세가율 기준'}</summary><span data-jeonse-basis>${esc(basis)}</span></details>` : `<span class="count-note" data-jeonse-basis>${esc(basis)}</span>`) : ''}`;
    }

    if (!shown.length) {
      host.innerHTML = `<div style="padding:22px 10px;text-align:center;color:var(--text-muted);font-size:12px;">${filtering ? '조건에 맞는다고 확인된 단지가 없습니다. 위의 판단 못 함 수도 함께 보세요.' : '일치하는 수도권 단지가 없습니다.'}${this.aptRegionFilter ? '<br/><button type="button" class="mini-btn" id="empty-clear-reg" style="margin-top:8px">지역 필터 해제</button>' : ''}</div>`;
      host.querySelector('#empty-clear-reg')?.addEventListener('click', () => {
        this.applyRegionFilter(null, null, false);
      });
      return;
    }

    host.innerHTML = shown
      .map((a, i) => {
        const isSel = this.selectedRealApt?.id === a.id;
        const shortReg = this.shortRegionLabel(a.region);
        const p = a.latestPrice > 0 ? a.latestPrice : a.avgPrice, rows = hits.get(a.id) ?? [], hit = this.shownRow(rows);
        const yr = a.buildYear > 1950 && !a.mixedCount ? `${a.buildYear}년` : '연식미상';
        return `${i === firstUnrated ? this.unratedDivider(filtered.length - ratedAll) : ''}
          <div class="mini-card complex-card ${isSel ? 'selected' : ''}" data-apt-id="${esc(a.id)}" role="button" tabindex="0"${hit ? ` data-hit="${hit.area100 / 100}"` : ''}>
            <div class="mc-top">
              <div style="min-width:0">
                <div class="mc-region">${esc(shortReg)} ${esc(a.dong)} · ${yr}</div>
                <div class="mc-title">${esc(a.name)}</div>${mixedTag(a)}
              </div>
              <span class="rank-value">${this.rankBadge(ranks.get(a.id))}<span class="mc-tag">${a.tradeCount}건</span></span>
            </div>
            <div class="mc-meta">
              ${hit ? `<span>전용 ${hit.area100 / 100}㎡ · 매매 ${hit.sale.n}건 평균${rows.length > 1 ? ` · 맞는 면적 ${rows.length}개` : ''}</span><strong style="color:var(--accent)">${meanEok(hit.sale.sumMan, hit.sale.n).toFixed(2)}억</strong>` : `<span>${fmt(a.latestArea, 0, '㎡')}</span>
              <strong style="color:var(--accent)">${p > 0 ? `${p.toFixed(1)}억` : '—'}</strong>`}
            </div>${hit && !byRateNow ? '' : this.jeonseLine(a, byRateNow)}
          </div>`;
      })
      .join('');

    const byId = new Map(shown.map((x) => [x.id, x]));
    host.querySelectorAll<HTMLElement>('.complex-card').forEach((el) => {
      const go = () => {
        const apt = byId.get(el.dataset.aptId!);
        if (!apt) return;
        this.selectRealAptFromPanel(apt, el.dataset.hit ? Number(el.dataset.hit) : null);
      };
      el.addEventListener('click', go);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          go();
        }
      });
    });
  }

  private unratedDivider(n: number): string {
    return `<div class="rate-divider">전세가율 값 없음 ${n.toLocaleString('ko-KR')}곳 · 순위 없이 이름순</div>`;
  }

  private renderRegionList(): void {
    if (this.deferPane('ranking')) return;
    const host = document.getElementById('region-list')!;
    const q = this.searchQuery.trim().toLowerCase();
    const filtered = this.state.regions
      .filter((r) => {
        if (this.gradeFilter !== 'all' && r.gradeKey !== this.gradeFilter) return false;
        if (!q) return true;
        return r.region.toLowerCase().includes(q) || r.shortName.toLowerCase().includes(q);
      });
    const history = this.scoreHistoryOpen;
    const metric: MetricKey = history ? 'score' : this.currentMetric;
    // 지금 값이고 같은 달 자료일 때만 줄 세운다. 오래됐거나 달이 섞이면 이름순이다.
    const ranked = !history && filtered.length > 0 && filtered.every((r) => isMetricCurrent(r, metric))
      && (metric === 'score' || metric === 'momentum' || new Set(filtered.map((r) => r.quality.month)).size === 1);
    const high = [...filtered].sort((a, b) => (ranked ? getMetricValue(b, metric)! - getMetricValue(a, metric)! : 0) || a.region.localeCompare(b.region, 'ko'));
    const ranks = ordinalRanks(high, () => ranked, r => r.region, (a, b) => getMetricValue(a, metric) === getMetricValue(b, metric));
    filtered.sort((a, b) => (ranked ? direction(this.regionDirection) * (getMetricValue(b, metric)! - getMetricValue(a, metric)!) || a.region.localeCompare(b.region, 'ko') : direction(this.regionDirection) * a.region.localeCompare(b.region, 'ko')));
    this.syncSortButtons('region-order', this.regionDirection);
    const order = document.getElementById('region-order')!;
    const labels = ranked ? ['1위부터', '낮은 순위부터'] : ['가나다순', '가나다 역순'];
    order.querySelectorAll<HTMLButtonElement>('[data-direction]').forEach((b, i) => b.textContent = labels[i]);
    const orderNote = document.getElementById('region-order-note');
    if (orderNote) orderNote.textContent = ranked ? '같은 기준 자료의 지역 순위 · 순위 번호 유지' : '현재 비교 가능한 순위가 없어 이름순으로 표시합니다.';

    if (!filtered.length) {
      host.innerHTML = `<div style="padding:28px 12px;text-align:center;color:var(--text-muted);font-size:12px;">조건에 맞는 지역이 없습니다.</div>`;
      return;
    }

    const bounds = computeMetricBounds(this.state.regions, metric);
    host.innerHTML = filtered
      .map((r) => {
        const gs = GRADE_STYLES[r.gradeKey];
        const metricColor = ranked ? colorForMetric(r, metric, getMetricNormalized(r, metric, bounds), GRADE_COLORS) : 'var(--text-sub)';
        const asOf = metric === 'score' || metric === 'momentum' ? `${r.quality.scoreDate || '계산일 미상'} 계산` : r.quality.month || '월 미상';
        const isSel = !this.selectedComplex && !this.selectedBuilding && this.selectedRegion?.region === r.region;
        const aptCnt = this.aptCountByRegion.get(r.region) || 0;
        const deltaHtml =
          Math.abs(r.scoreDelta) >= 0.1
            ? `<span class="r-delta ${r.scoreDelta > 0 ? 'pos' : 'neg'}">${r.scoreDelta > 0 ? '+' : ''}${r.scoreDelta.toFixed(1)}</span>`
            : '';

        return `
          <button class="region-row ${isSel ? 'selected' : ''}" data-region="${esc(r.region)}">
            <div class="r-left">
              ${ranked ? `<span class="r-rank ${ranks.get(r.region)! <= 3 ? 'top' : ''}">${ranks.get(r.region)}</span>` : ''}
              <div class="r-names">
                <div class="r-name">${esc(r.shortName)}${aptCnt > 0 ? `<small class="r-apt-cnt">${aptCnt}단지</small>` : ''}</div>
                <div class="r-sub">${esc(r.province)} · ${history ? `${esc(asOf)}${r.quality.devInflated ? ' · 호재 중복 집계' : ''}` : `${esc(r.quality.month || '월 미상')} · ${fmt(r.avgPrice, 1, '억')} · 전세 ${fmt(r.jeonseRate, 0, '%')}`}</div>
              </div>
            </div>
            <div class="r-right">
              <span class="r-metric" style="color:${metricColor}">${formatMetricValue(r, metric)}</span>
              ${ranked ? '' : `<small class="r-asof">${esc(asOf)}</small>`}
              <div style="display:flex;align-items:center;gap:4px;">
                ${deltaHtml}
                ${r.rank != null ? `<span class="r-badge" style="color:${gs.color};background:${gs.bg};border-color:${gs.border}">${gs.short}</span>` : ''}
              </div>
            </div>
          </button>`;
      })
      .join('');

    host.querySelectorAll<HTMLButtonElement>('.region-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const regName = btn.dataset.region!;
        this.selectedComplex = null;
        this.selectedRealApt = null;
        this.selectedBuilding = null;
        this.unscoredRegionName = null;
        this.mapApp.selectRegion(regName, true);
        if (window.innerWidth <= 820) this.setPanelOpen(false);
      });
    });
  }

  private devLevelBadge(d: Development): string {
    const level = d.fact?.level ?? 'unverified';
    const text = { confirmed: '출처 확인', partial: '일부 확인', unverified: '출처 미확인' }[level];
    return `<span class="dev-level ${level}">${text}</span>`;
  }

  /** context 가 있으면(지역 상세) 그 지역으로, 없으면 사업 전체로 연다. */
  private devCard(d: Development, context: string | null = null): string {
    const status = d.fact ? d.fact.status : '확인되지 않음';
    return `
      <div class="mini-card dev-card" data-dev-card="${esc(d.id)}">
        <button type="button" class="dev-main" data-dev="${esc(d.id)}" ${context ? `data-dev-region="${esc(context)}"` : ''}>
          <span class="mc-top">
            <span class="mc-title">${esc(d.name)}</span>
            <span class="mc-tag">${esc(DEV_TYPE_LABEL[d.type] || d.type || '기타')}</span>
          </span>
          <span class="dev-status">${esc(status)}</span>
          ${this.devLevelBadge(d)}
        </button>
        ${context
          ? ''
          : `<div class="dev-regions" role="group" aria-label="${esc(d.name)} 영향 지역">${d.regions
              .map((r) => `<button type="button" class="dev-chip" data-dev="${esc(d.id)}" data-dev-region="${esc(r)}">${esc(this.shortRegionLabel(r))}</button>`)
              .join('')}</div>`}
      </div>`;
  }

  private bindDevButtons(host: HTMLElement): void {
    host.querySelectorAll<HTMLButtonElement>('[data-dev]').forEach((el) => {
      el.addEventListener('click', () => (/^(plan5|rail1):/.test(el.dataset.dev!) ? this.selectPlan(el.dataset.dev!) : this.selectDevelopment(el.dataset.dev!, el.dataset.devRegion ?? null)));
    });
    this.syncDevSelection();
  }

  /** 다시 그리지 않고 선택 표시만 바꿔, 키보드 초점이 그대로 남게 한다. */
  private syncDevSelection(): void {
    const sel = this.selectedDev;
    document.querySelectorAll<HTMLElement>('[data-dev-card]').forEach((el) => el.classList.toggle('active', el.dataset.devCard === sel?.id));
    document.querySelectorAll<HTMLElement>('[data-dev]').forEach((el) => {
      const region = el.dataset.devRegion ?? null;
      el.setAttribute('aria-pressed', String(sel !== null && el.dataset.dev === sel.id && region === sel.region));
    });
  }

  private renderDevList(): void {
    if (this.deferPane('dev')) return;
    const host = document.getElementById('dev-list')!;
    const every = [
      ...[...this.projects].sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((d) => ({ program: 'legacy' as Program, zone: zoneOf(d.regions[0] ?? ''), stage: (d.fact?.stage ?? 'other') as DevStage, name: d.name, html: () => this.devCard(d) })),
      ...this.plans.map((p) => ({ program: 'metro' as Program, zone: p.zone as PlanZone | null, stage: p.stage as DevStage, name: planTitle(p), html: () => this.planCard(p) })),
      ...RAIL_SITES.map((s) => ({ program: 'rail' as Program, zone: s.zone as PlanZone | null, stage: s.stage as DevStage, name: s.name, html: () => this.railCard(s) })),
    ], inProgram = every.filter((x) => this.devProgram === 'all' || x.program === this.devProgram), stages = DEV_STAGES.filter(([k]) => inProgram.some((x) => x.stage === k)), all = inProgram.filter((x) => this.devZone === 'all' || x.zone === this.devZone), order = DEV_STAGES.map(([k]) => k), n = (k: DevStage | 'all') => all.filter((x) => k === 'all' || x.stage === k).length;
    const shown = all.filter((x) => this.devStage === 'all' || x.stage === this.devStage);
    // 영향도 점수로 줄 세우지 않는다
    if (this.devSort === 'name') shown.sort((a, b) => a.name.localeCompare(b.name, 'ko')); else shown.sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage));
    const chip = (k: DevStage | 'all', label: string) => `<button type="button" class="dev-chip" data-dev-stage="${k}" data-key="stage-${k}" aria-pressed="${this.devStage === k}">${label} ${n(k)}</button>`;
    const news = this.plans.filter((p) => p.stage === 'adopted'), adopted = news.length, N = PLAN.nation, zoneName = this.devZone === 'all' ? '' : `${this.devZone} `;
    this.setHost(host, `
      <div class="dev-regions" role="group" aria-label="사업 단계">${chip('all', '전체')}${stages.map(([k, label]) => chip(k, label)).join('')}</div>
      <div class="dev-regions" role="group" aria-label="계획, 권역, 정렬"><select class="dev-chip" id="dev-program" data-key="program" aria-label="계획"><option value="all">모든 계획</option>${PROGRAMS.map(([k, l]) => `<option value="${k}"${k === this.devProgram ? ' selected' : ''}>${l}</option>`).join('')}</select><select class="dev-chip" id="dev-zone" data-key="zone" aria-label="권역"><option value="all">전국</option>${PLAN_ZONES.map((z) => `<option${z === this.devZone ? ' selected' : ''}>${z}</option>`).join('')}</select>${([['stage', '단계순'], ['name', '이름순']] as const).map(([k, l]) => `<button type="button" class="dev-chip" data-dev-sort="${k}" data-key="sort-${k}" aria-pressed="${this.devSort === k}">${l}</button>`).join('')}</div>
      <div class="data-note" data-dev-meaning role="status">${this.devStage === 'all' ? `${zoneName}${PROGRAMS.filter(([k]) => this.devProgram === 'all' || k === this.devProgram).map(([k, l]) => `${l} ${all.filter((x) => x.program === k).length}개`).join(', ')}. ${this.devProgram === 'all' ? '서로 다른 계획이라 더한 수에는 뜻이 없습니다. ' : ''}영향도나 점수로 줄 세우지 않습니다.` : `${esc(DEV_STAGES.find(([k]) => k === this.devStage)![2])}. ${zoneName}${shown.length}개`}</div>
      ${this.devProgram === 'rail' ? '' : this.fold('plan-basis', this.devProgram === 'all' ? '어디까지 담았나: 광역교통계획' : '어디까지 담았나', `<span data-plan-cover>${esc(PLAN.title)}은 ${PLAN.adoptedOn} 의결로 확정됐습니다. 신규와 계속사업을 더해 전국 ${N.total}개(${Object.entries(N.byKind).map(([k, v]) => `${k} ${v}`).join(', ')}), 총 ${N.cost}(국비 ${N.treasury}), 2030년까지 국비 ${N.treasuryTo2030}입니다. <b>이 앱에는 그중 신규사업 ${adopted}개만</b> 하나씩 실었습니다(${PLAN_ZONES.map((z) => `${z} ${news.filter((p) => p.zone === z).length}`).join(', ')}). 나머지 계속사업 ${N.total - adopted}개는 싣지 않아 전체 목록이 아닙니다. 추가검토 ${this.plans.length - adopted}개는 확정된 사업이 아니며 ${N.total}개에 들어 있지 않습니다. 관보 고시는 ${PLAN.gazettePlannedOn} 예정으로 적혀 있고, 고시됐는지는 확인하지 않았습니다. <a href="${esc(PLAN.url)}" target="_blank" rel="noopener noreferrer">${esc(PLAN.urlLabel)}</a> 3~8쪽, ${PLAN.checkedOn} 대조. 계획과 따로 둔 기존 항목 ${this.projects.length}개는 원자료 ${this.state.development.length}행에서 같은 사업의 반복을 합친 것입니다.</span>`, 'prov')}
      ${this.devProgram === 'all' || this.devProgram === 'rail' ? this.fold('rail-basis', '어디까지 담았나: 철도 지하화', this.railCoverHtml(), 'prov') : ''}
      ${shown.map((x) => x.html()).join('')}`);
    host.querySelectorAll<HTMLElement>('[data-dev-stage]').forEach((b) => b.addEventListener('click', () => { this.devStage = b.dataset.devStage as DevStage | 'all'; this.renderDevList(); }));
    host.querySelector<HTMLSelectElement>('#dev-program')!.addEventListener('change', (e) => {
      this.devProgram = (e.target as HTMLSelectElement).value as Program | 'all';
      // 고른 계획에 없는 단계가 남아 빈 목록이 되지 않게 한다
      this.devStage = 'all';
      this.renderDevList();
    });
    host.querySelector<HTMLSelectElement>('#dev-zone')!.addEventListener('change', (e) => { this.devZone = (e.target as HTMLSelectElement).value as PlanZone | 'all'; this.renderDevList(); });
    host.querySelectorAll<HTMLElement>('[data-dev-sort]').forEach((b) => b.addEventListener('click', () => { this.devSort = b.dataset.devSort as 'stage' | 'name'; this.renderDevList(); }));
    this.bindDevButtons(host);
  }

  private railCoverHtml(): string {
    const R = RAIL_PLAN, n = (f: (s: RailSite) => boolean) => RAIL_SITES.filter(f).length, sum = (k: 'km' | 'area' | 'cost') => RAIL_SITES.reduce((a, s) => a + Math.round(s[k] * 10), 0) / 10;
    return `<span data-rail-cover>${esc(R.title)}에 담긴 ${R.stated.sites}곳을 모두 실었습니다(선도 ${n((s) => s.stage === 'basic')}, 신규 ${n((s) => s.stage !== 'basic')}. 지하화 ${n((s) => s.method === '지하화')}, 데크화 ${n((s) => s.method === '데크화')}). 원문이 적은 합계는 ${R.stated.km}km, ${R.stated.area}만㎡, ${R.stated.cost}조원이고, 반올림된 줄을 우리가 더한 값은 ${sum('km').toFixed(1)}km, ${sum('area').toFixed(1)}만㎡, ${sum('cost').toFixed(1)}조원입니다. 사업비는 모두 추정치입니다. 광역교통시행계획과는 근거 법이 다른 별도 계획이라 그쪽 수에 넣지 않습니다. 국토교통부는 ${R.announcedOn}에 발표하며 ${R.noticePlannedOn} 고시한다고 했고, 고시문 원문은 확인하지 못했습니다. <a href="${esc(R.url)}" target="_blank" rel="noopener noreferrer">${esc(R.urlLabel)}</a> 1·2쪽과 5~7쪽, ${R.checkedOn} 대조.</span>`;
  }

  private railCard(s: RailSite): string {
    return `
      <div class="mini-card dev-card" data-dev-card="${s.id}">
        <button type="button" class="dev-main" data-dev="${s.id}" data-key="${s.id}">
          <span class="mc-top"><span class="mc-title">${esc(s.name)}</span><span class="mc-tag">철도 ${s.method}</span></span>
          <span class="dev-status">${esc(s.where)} · ${esc(s.line)}</span>
          <span><span class="dev-level rail">${RAIL_STAGES[s.stage].label}</span> <span class="dev-sub">${s.zone}</span></span>
        </button>
      </div>`;
  }

  private renderRailDrawer(s: RailSite): void {
    const R = RAIL_PLAN, st = RAIL_STAGES[s.stage], content = document.getElementById('drawer-content')!;
    document.getElementById('d-eyebrow')!.textContent = `개발호재 · 철도 지하화 · ${s.where}`;
    document.getElementById('d-title')!.textContent = `${s.name} ${s.method}`;
    this.stopRoadview();
    content.innerHTML = `
      <div class="dev-head"><span class="dev-level rail">${st.label}</span><button type="button" class="drawer-link-btn" id="btn-dev-clear">선택 해제</button></div>
      <p class="dev-text">${s.method === '지하화' ? '철길을 지하로 옮기거나 이전하고 지상 부지를 개발하려는' : '선로 위에 인공지반(데크)을 만들어 그 위와 주변을 개발하려는'} 계획입니다. 착공했거나 착공일이 정해진 사업이 아닙니다.</p>
      <dl class="dev-facts">
        <div><dt>계획</dt><dd>${esc(R.title)} · ${st.kind}</dd></div>
        <div><dt>지금 단계</dt><dd>${st.now} (${R.announcedOn} 발표 기준)</dd></div>
        <div><dt>다음 절차</dt><dd>${st.next}</dd></div>
        <div><dt>구간</dt><dd>${esc(s.section)} (${s.spots}개소)</dd></div>
        <div><dt>방식</dt><dd>${s.method}</dd></div>
        <div><dt>연장</dt><dd>${s.km.toFixed(1)}km <span class="dev-sub">원문의 사업 구간 연장. 이름에 적힌 두 곳 사이 거리와 다를 수 있음</span></dd></div>
        <div><dt>개발면적</dt><dd>${s.area.toFixed(1)}만㎡</dd></div>
        <div><dt>총사업비</dt><dd>${s.cost.toFixed(1)}조원 (추정)</dd></div>
        ${s.note ? `<div><dt>주요 특징</dt><dd>${esc(s.note)}</dd></div>` : ''}
        <div><dt>고시</dt><dd>${R.noticePlannedOn} 고시한다고 발표. 고시문 원문은 확인하지 못함</dd></div>
        <div><dt>사업 주체</dt><dd>부지개발 기본계획과 개발사업은 각 지방정부, 종합계획은 국토교통부</dd></div>
        <div><dt>출처</dt><dd><a href="${esc(R.url)}" target="_blank" rel="noopener noreferrer">${esc(R.urlLabel)}</a> ${s.page}쪽 <span class="dev-sub">(${R.checkedOn} 대조)</span></dd></div>
      </dl>
      <div class="data-note">광역교통시행계획의 철도·환승센터 사업과는 다른 계획입니다. 이름에 같은 역이 있어도 같은 사업으로 묶지 않습니다.</div>
      <div class="section-title"><span>지도 표시</span></div>
      <p class="dev-text" id="dev-where">확인된 노선이나 부지 경계 좌표가 없어 지도에 선이나 점을 그리지 않았습니다. 원문의 위치도는 개략 그림이라 옮기지 않았습니다.</p>
      <div class="section-title"><span>원문에 이름이 적힌 지역</span></div>
      <p class="dev-text">${s.areas.map((a) => esc(areaLabel(a))).join(', ')}. 집값이나 주거 환경에 미칠 영향은 원문에 없어 적지 않습니다.</p>
      ${this.districtChips(s)}`;
    this.bindPlanDrawer(content);
  }

  private districtChips(p: { areas: readonly string[] }): string {
    const known = [...new Set([...this.aptCountByRegion.keys(), ...this.state.regions.map((r) => r.region)])].filter((r) => plansIn([p], r).length);
    return known.length ? `<div class="dev-regions">${known.map((r) => `<button type="button" class="dev-chip" data-open-district="${esc(r)}">${esc(this.shortRegionLabel(r))} ›</button>`).join('')}</div>` : '';
  }

  private bindPlanDrawer(content: HTMLElement): void {
    content.querySelector('#btn-dev-clear')!.addEventListener('click', () => this.mapApp.selectRegion(null, false));
    content.querySelectorAll<HTMLButtonElement>('[data-open-district]').forEach((b) => b.addEventListener('click', () => this.mapApp.selectRegion(b.dataset.openDistrict!, true)));
    this.bindDevButtons(content);
  }

  private planCard(p: PlanProject): string {
    const stage = DEV_STAGES.find(([k]) => k === p.stage)![1];
    return `
      <div class="mini-card dev-card" data-dev-card="${p.id}">
        <button type="button" class="dev-main" data-dev="${p.id}" data-key="${p.id}">
          <span class="mc-top"><span class="mc-title">${esc(p.name)}</span><span class="mc-tag">${p.kind}</span></span>
          ${p.route ? `<span class="dev-status">${esc(p.route)}</span>` : ''}
          <span><span class="dev-level ${p.stage}">${stage}</span> <span class="dev-sub">${p.zone}</span></span>
        </button>
      </div>`;
  }

  /** 시행계획의 사업. 확인된 위치가 없으므로 지도에 선·점·경계를 그리지 않고 지도를 옮기지도 않는다 */
  private selectPlan(id: string): void {
    if (![...this.plans, ...RAIL_SITES].some((p) => p.id === id)) return;
    this.mapApp.selectRegion(null, false);
    this.openDev({ id, region: null });
  }

  private renderPlanDrawer(p: PlanProject): void {
    const adopted = p.stage === 'adopted', like = p.unlike ? this.projects.find((d) => d.id === p.unlike) : undefined, content = document.getElementById('drawer-content')!;
    document.getElementById('d-eyebrow')!.textContent = `개발호재 · ${p.zone} ${p.kind}`;
    document.getElementById('d-title')!.textContent = p.name;
    this.stopRoadview();
    content.innerHTML = `
      <div class="dev-head"><span class="dev-level ${p.stage}">${adopted ? '계획 확정' : '추가검토 · 확정 아님'}</span><button type="button" class="drawer-link-btn" id="btn-dev-clear">선택 해제</button></div>
      <p class="dev-text">${adopted
        ? `${esc(PLAN.title)}에 ${p.zone} 신규사업으로 들어간 ${p.kind} 사업입니다. 착공이나 개통이 정해졌다는 뜻이 아닙니다.`
        : `${esc(PLAN.title)}에 '장래 여건변화 등에 따라 추진검토가 필요한 사업'으로 적힌 ${p.kind} 사업입니다. 확정된 사업이 아닙니다.`}</p>
      ${p.note ? `<div class="data-note" data-plan-note><b>원문에 붙은 설명</b> ${esc(p.note)}</div>` : ''}
      <dl class="dev-facts">
        <div><dt>구간</dt><dd>${p.route ? esc(p.route) : '원문에 적혀 있지 않음'}</dd></div>
        <div><dt>상태</dt><dd>${adopted ? `시행계획 확정 (${PLAN.adoptedOn} 의결)` : `추가검토사업 (${PLAN.adoptedOn} 기준)`}</dd></div>
        <div><dt>관보 고시</dt><dd>${PLAN.gazettePlannedOn} 예정. 고시됐는지는 확인하지 않음</dd></div>
        <div><dt>일정</dt><dd>조사·설계·착공·개통 날짜 모두 원문에 없음</dd></div>
        <div><dt>출처</dt><dd><a href="${esc(PLAN.url)}" target="_blank" rel="noopener noreferrer">${esc(PLAN.urlLabel)}</a> ${p.page}쪽 <span class="dev-sub">(${PLAN.checkedOn} 대조)</span></dd></div>
      </dl>
      ${like ? `<div class="data-note" data-plan-unlike>${like.id === 'daegu-line1-ext' ? `기존 항목 '${esc(like.name)}'은 원자료에 구간이 없습니다. 이미 개통한 안심~하양과 이 연장(금호~동부)은 다른 구간입니다.` : `'${esc(like.name)}'와는 다른 사업입니다.`} <button type="button" class="drawer-link-btn" data-dev="${esc(like.id)}">${esc(like.name)} 보기</button></div>` : ''}
      <div class="section-title"><span>지도 표시</span></div>
      <p class="dev-text" id="dev-where">확인된 노선이나 위치 좌표가 없어 지도에 선이나 점을 그리지 않았습니다. 원문의 계획도는 개략도라 옮기지 않았습니다.</p>
      <div class="section-title"><span>원문에 이름이 적힌 지역</span></div>
      ${p.areas.length ? `<p class="dev-text">${p.areas.map((a) => esc(areaLabel(a))).join(', ')}. 영향의 크기나 방향을 뜻하지 않습니다.</p>` : `<p class="dev-text">시·군·구 이름이 적혀 있지 않아 ${p.zone} 사업으로만 둡니다. 역이나 지명으로 짐작하지 않습니다.</p>`}
      ${this.districtChips(p)}`;
    this.bindPlanDrawer(content);
  }

  /** 호재 선택의 유일한 입구. regionContext 는 원자료의 영향 지역 이름이며, 없으면 사업 전체를 본다. */
  public selectDevelopment(projectId: string, regionContext: string | null = null): void {
    const d = this.projects.find((x) => x.id === projectId);
    if (!d) return;
    const region = regionContext && d.regions.includes(regionContext) ? regionContext : d.regions.length === 1 ? d.regions[0] : null;
    const place = locateDevelopment(d, region, this.geojson);
    // 이전 단지·지역 선택을 비우면서 상세 창이 닫히므로, 그 뒤에 호재를 연다.
    this.mapApp.selectDevelopment(place, !region);
    // 지역이 하나뿐이면 목록의 '사업 전체' 단추와 같은 선택이다.
    this.openDev({ id: d.id, region: d.regions.length === 1 ? regionContext : region });
  }

  private openDev(selected: { id: string; region: string | null }): void {
    this.selectedDev = selected;
    this.syncDevSelection();
    if (window.innerWidth <= 820) this.setPanelOpen(false);
    document.body.classList.add('drawer-open');
    this.drawerEl.classList.add('open');
    this.drawerEl.setAttribute('aria-hidden', 'false');
    this.renderCurrentDrawer(false);
    document.getElementById('drawer-content')!.scrollTop = 0;
    // 누른 단추가 화면에서 사라졌으면(휴대폰·검색·상세 안) 설명 제목으로 초점을 옮긴다.
    const focused = document.activeElement;
    if (!focused || focused === document.body || !focused.closest('#left-panel:not(.collapsed)')) document.getElementById('d-title')!.focus();
  }

  private clearDevSelection(): void {
    if (!this.selectedDev) return;
    this.selectedDev = null;
    this.syncDevSelection();
  }

  private renderDevDrawer(d: Development, selected: string | null): void {
    const region = selected ?? (d.regions.length === 1 ? d.regions[0] : null);
    const place = locateDevelopment(d, region, this.geojson);
    const { text, caution } = describePlace(d, region, place);
    const { fact } = d;
    document.getElementById('d-eyebrow')!.textContent = `개발호재 · ${region ?? `영향 지역 ${d.regions.length}곳`}`;
    document.getElementById('d-title')!.textContent = d.name;
    const districts = place.focus
      .map((f) => String(f.properties?.region || ''))
      .filter((name) => name && (this.state.regions.some((r) => r.region === name) || this.aptCountByRegion.has(name)));
    const raw = d.rows.find((r) => r.region === region) ?? d.rows[0];
    const content = document.getElementById('drawer-content')!;
    this.stopRoadview();
    content.innerHTML = `
      <div class="dev-head">${this.devLevelBadge(d)}<button type="button" class="drawer-link-btn" id="btn-dev-clear">선택 해제</button></div>
      <p class="dev-text">${esc(fact?.summary ?? '이 사업의 설명은 아직 확인되지 않았습니다.')}</p>
      <dl class="dev-facts">
        <div><dt>상태</dt><dd>${esc(fact?.status ?? '확인되지 않음')}</dd></div>
        <div><dt>일정</dt><dd>${esc(fact?.schedule ?? '확인되지 않음')}</dd></div>
        ${fact?.asOf ? `<div><dt>내용 기준일</dt><dd>${esc(fact.asOf)} <span class="dev-sub">(${CHECKED_AT} 대조)</span></dd></div>` : ''}
        <div><dt>출처</dt><dd>${
          fact?.sources.length
            ? fact.sources.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a> ${esc(s.date)}`).join('<br>')
            : '확인된 출처 없음'
        }</dd></div>
      </dl>
      ${this.plans.filter((p) => p.unlike === d.id).map((p) => `<div class="data-note" data-dev-plan>따로 실은 계획 사업이 있습니다. <button type="button" class="drawer-link-btn" data-dev="${p.id}">${esc(planTitle(p))} 보기</button></div>`).join('')}
      ${d.regions.length > 1
        ? `<div class="section-title"><span>영향 지역 (원자료 기준)</span></div>
           <div class="dev-regions" role="group" aria-label="영향 지역">
             <button type="button" class="dev-chip" data-dev="${esc(d.id)}">전체</button>
             ${d.regions.map((r) => `<button type="button" class="dev-chip" data-dev="${esc(d.id)}" data-dev-region="${esc(r)}">${esc(this.shortRegionLabel(r))}</button>`).join('')}
           </div>`
        : ''}
      <div class="section-title"><span>지도 표시</span></div>
      ${caution ? `<div class="data-note warn">${esc(caution)}</div>` : ''}
      <p class="dev-text" id="dev-where">${esc(text)}</p>
      <div class="data-note">원자료 값: ${esc(DEV_STATUS_LABEL[raw.status] || raw.status || '미상')} · ${esc(raw.expected_completion || '미정')} · 영향도 ${Number(raw.impact_score) || 0}/5. 원자료에는 출처와 갱신일이 없어 참고용입니다.</div>
      ${districts.length
        ? `<div class="section-title"><span>지역 상세 보기</span></div><div class="dev-regions">${districts
            .map((name) => `<button type="button" class="dev-chip" data-open-district="${esc(name)}">${esc(this.shortRegionLabel(name))} ›</button>`)
            .join('')}</div>`
        : ''}`;
    content.querySelector('#btn-dev-clear')!.addEventListener('click', () => this.mapApp.selectRegion(null, false));
    content.querySelectorAll<HTMLButtonElement>('[data-open-district]').forEach((btn) => {
      btn.addEventListener('click', () => this.mapApp.selectRegion(btn.dataset.openDistrict!, true));
    });
    this.bindDevButtons(content);
  }

  private renderCheongyakList(): void {
    if (this.deferPane('cyk')) return;
    if (this.cykView === 'collected') this.renderCollectedCheongyak();
    else this.renderOfficialSubscriptions();
  }

  private renderOfficialSubscriptions(): void {
    const host = document.getElementById('cyk-list')!;
    const book = this.subscriptions;
    if (!book) {
      if (this.subscriptionError) {
        host.innerHTML = `<div class="analysis-wait failed" role="alert">청약 자료를 불러오지 못했습니다. ${esc(this.subscriptionError)}<button type="button" class="drawer-link-btn" id="btn-retry-cyk">다시 시도</button></div>`;
        host.querySelector('#btn-retry-cyk')!.addEventListener('click', () => { this.subscriptionError = ''; this.renderCheongyakList(); });
        return;
      }
      host.innerHTML = '<div class="analysis-wait" role="status"><span class="aw-spin" aria-hidden="true"></span>공식 청약 자료를 불러오는 중입니다.</div>';
      loadSubscriptions()
        .then((b) => { this.subscriptions = b; })
        .catch((err) => { this.subscriptionError = failureText(err); })
        .finally(() => this.renderCheongyakList());
      return;
    }
    const words = this.cykQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text: string) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)); };
    const src = (s: OfficialSet) => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)}</a> ${esc(s.date)} 기준`;
    const { notices, types, results: general, remainders } = book.sources;
    const num = (v: number | null) => (v == null ? '미상' : v.toLocaleString('ko-KR'));
    let note: string;
    let cards: string[];
    if (this.cykView === 'notices') {
      note = `<strong>${esc(notices.date)}까지 올라온 공고입니다.</strong> 그 뒤 공고는 공식 파일이 아직 갱신되지 않아 없습니다. ${book.from}년 이후 공고만 담았습니다. 분양 최고가는 공고에 적힌 금액이며 시세가 아닙니다. 경쟁률은 ${esc(general.date)}까지 발표된 일반공급 결과이고, 공급은 특별공급에서 넘어온 세대를 포함할 수 있습니다.<br>출처: ${src(notices)}, ${src(types)}, ${src(general)}`;
      cards = book.notices.filter((n) => matches(`${n.name} ${n.area} ${n.location} ${n.houseManageNo}`)).map((n) => {
        const priceLabel = n.lease === '분양주택' ? '분양 최고가' : '공급금액 최고';
        const results = n.types.map((t) => book.result({ houseManageNo: n.houseManageNo, pblancNo: n.pblancNo, category: 'general', state: '', type: t.type }));
        return `
          <details class="mini-card cyk-card" data-house="${esc(n.houseManageNo)}">
            <summary>
              <span class="mc-region">${esc(n.area)} · ${esc(n.kind)} ${esc(n.detail)}</span>
              <span class="mc-title">${esc(n.name)}</span>
              <span class="mc-meta"><span>접수 ${esc(n.start || '미상')} ~ ${esc(n.end.slice(5) || '미상')}</span><span>${n.units == null ? '세대수 미상' : `${num(n.units)}세대`}</span></span>
            </summary>
            <div class="cyk-body">
              <p>${esc(n.location)}</p>
              <p>주택관리번호 ${esc(n.houseManageNo)} · 공고 ${esc(n.announced || '미상')} · 발표 ${esc(n.winners || '미상')} · 입주 ${esc(n.moveIn || '미상')} · ${esc(n.lease)}</p>
              <p class="cyk-result">${results.every((x) => x.status === 'unreported') ? esc(results[0] ? resultText(results[0]) : '주택형 자료 없음') : `<strong>일반공급 결과</strong><br>${n.types.map((t, i) => `${esc(t.type)} ${esc(resultText(results[i]))}`).join('<br>')}`}</p>
              <table><thead><tr><th>주택형</th><th>일반</th><th>특별</th><th>${priceLabel}</th></tr></thead><tbody>${n.types
                .map((t) => `<tr><td>${esc(t.type)}</td><td>${num(t.general)}</td><td>${num(t.special)}</td><td>${maxPriceText(t.maxPriceMan)}</td></tr>`)
                .join('')}</tbody></table>
              <a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">청약홈 공고 열기</a>
            </div>
          </details>`;
      });
    } else if (this.cykView === 'generals') {
      note = `<strong>${esc(general.date)}까지 발표된 일반공급 결과 중 공고 파일에 없는 것입니다.</strong> 공고 파일이 ${esc(notices.date)}에서 멈춰 단지 이름이 없으므로 번호로만 보입니다. 이름은 청약홈 공고에서 확인해 주세요. 접수 0은 실제로 0건이라고 발표된 값입니다.<br>출처: ${src(general)}`;
      cards = book.generals.filter((g) => !g.hasNotice && matches(`${g.houseManageNo} ${g.pblancNo}`)).map((g) => `
        <details class="mini-card cyk-card" data-house="${esc(g.houseManageNo)}">
          <summary><span class="mc-region">일반공급 결과 · 주택형 ${g.types.length}개</span><span class="mc-title">주택관리번호 ${esc(g.houseManageNo)}</span></summary>
          <div class="cyk-body">${g.types.map((t) => `<p><strong>${esc(t.type)}</strong> ${esc(resultText(t.result))}</p>`).join('')}<a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">청약홈 공고 열기</a></div>
        </details>`);
    } else {
      note = `<strong>${esc(remainders.date)}까지 발표된 잔여세대 접수 결과입니다.</strong> 이 파일에는 단지 이름과 지역이 없고 분양 공고 파일에도 같은 번호가 없어 번호로만 보입니다. 접수 0은 실제로 0건이라고 발표된 값입니다. ${book.from}년 이후만 담았습니다.<br>출처: ${src(remainders)}`;
      cards = book.remainders.filter((r) => matches(`${r.houseManageNo} ${r.pblancNo} ${r.types.map((t) => t.type).join(' ')}`)).map((r) => `
        <div class="mini-card cyk-card" data-house="${esc(r.houseManageNo)}">
          <span class="mc-region">사전·사후 구분 ${esc(r.state)}</span>
          <span class="mc-title">주택관리번호 ${esc(r.houseManageNo)}</span>
          <div class="cyk-body">${r.types.map((t) => `<p><strong>${esc(t.type)}</strong> ${esc(resultText(t.result))}</p>`).join('')}</div>
        </div>`);
    }
    const shown = cards.slice(0, this.cykLimit);
    host.innerHTML = `<div class="data-note"><span>${note}</span></div>${shown.length ? shown.join('') : '<div class="data-note">조건에 맞는 자료가 없습니다.</div>'}${
      cards.length > shown.length ? `<button type="button" class="mini-btn" id="btn-cyk-more">더 보기 (${shown.length} / ${cards.length.toLocaleString('ko-KR')})</button>` : ''}`;
    host.querySelector('#btn-cyk-more')?.addEventListener('click', () => { this.cykLimit += 30; this.renderCheongyakList(); });
  }

  private renderCollectedCheongyak(): void {
    const host = document.getElementById('cyk-list')!;
    const query = this.cykQuery.trim().toLowerCase();
    const items = this.state.cheongyak.filter((c) => !query || `${c.region} ${c.pblanc_name}`.toLowerCase().includes(query));
    const end = this.state.dataDates.cheongyakEnd;
    const noneOpen = isStale(end) || items.every(isCheongyakClosed);
    const notice = noneOpen
      ? `<div class="data-note">${isStale(end) ? '오래된 청약 자료입니다. ' : ''}kr-realestate 서버가 모은 목록으로, 주택관리번호가 없어 공식 자료와 잇지 않았습니다. 마지막 마감일이 ${esc(end || '미상')}이라 지금 접수 중인 공고는 이 자료로 알 수 없습니다. 아래는 지난 공고입니다.</div>`
      : '';
    const ratioNote = '<div class="data-note">경쟁률은 원자료 값이 보도된 청약 결과와 맞지 않아 표시하지 않습니다. 청약홈에서 확인해 주세요.</div>';
    host.innerHTML = notice + ratioNote + items
      .slice(0, 50)
      .map((c) => {
        const target = this.findRegionNameMatch(c.region);
        return `
          <div class="mini-card ${target ? '' : 'disabled'}" data-jump-region="${target ? esc(target) : ''}">
            <div class="mc-top">
              <div style="min-width:0">
                <div class="mc-region">${esc(c.region)}</div>
                <div class="mc-title">${esc(c.pblanc_name)}</div>
              </div>
              <span class="mc-tag">${fmt(positive(c.total_supply), 0, '세대')}</span>
            </div>
            <div class="mc-meta">
              <span>${esc(c.pblanc_start || '—')} ~ ${esc((c.pblanc_end || '').slice(5))}</span>
              <span>${esc(cheongyakStatus(c))}</span>
            </div>
          </div>`;
      })
      .join('');

    host.querySelectorAll<HTMLElement>('.mini-card').forEach((el) => {
      el.addEventListener('click', () => {
        const target = el.dataset.jumpRegion;
        if (target) {
          this.mapApp.selectRegion(target, true);
          if (window.innerWidth <= 820) this.setPanelOpen(false);
        }
      });
    });
  }

  private renderSimulator(): void {
    const host = document.getElementById('sim-sliders')!;
    host.innerHTML = SIMULATOR_FACTORS.map((f) => {
      const val = this.multipliers[f.key] ?? 1;
      return `
        <div class="sim-row">
          <div class="sim-row-head">
            <span class="sim-name">${f.label}</span>
            <span class="sim-val" id="sim-val-${f.key}">${val.toFixed(1)}×</span>
          </div>
          <div class="sim-sub">${f.desc}</div>
          <input class="sim-range" type="range" min="0" max="2.8" step="0.1" value="${val}" data-sim-key="${f.key}" />
        </div>`;
    }).join('');

    host.querySelectorAll<HTMLInputElement>('.sim-range').forEach((input) => {
      input.addEventListener('input', () => {
        const key = input.dataset.simKey!;
        const v = Number(input.value);
        this.multipliers[key] = v;
        const lbl = document.getElementById(`sim-val-${key}`);
        if (lbl) lbl.textContent = `${v.toFixed(1)}×`;
        this.applySimAndRefresh();
      });
    });
  }

  private applySimPreset(preset: Record<string, number>): void {
    for (const f of SIMULATOR_FACTORS) {
      const v = preset[f.key] ?? 1.0;
      this.multipliers[f.key] = v;
      const input = document.querySelector<HTMLInputElement>(`.sim-range[data-sim-key="${f.key}"]`);
      if (input) input.value = String(v);
      const lbl = document.getElementById(`sim-val-${f.key}`);
      if (lbl) lbl.textContent = `${v.toFixed(1)}×`;
    }
    this.applySimAndRefresh();
  }

  private applySimAndRefresh(): void {
    applyWeightSimulation(this.state.regions, this.multipliers);
    this.tooltipKey = '';
    this.renderKPIs();
    this.renderRegionList();
    this.mapApp.updateData(this.state.regions, this.currentMetric);
    if (this.selectedRegion) {
      const refreshed = this.state.regions.find((r) => r.region === this.selectedRegion!.region);
      if (refreshed) {
        this.selectedRegion = refreshed;
        this.renderCurrentDrawer(false);
      }
    }
  }

  private renderLegend(): void {
    const titleEl = document.getElementById('legend-title')!;
    const bodyEl = document.getElementById('legend-body')!;
    const gtxEl = document.getElementById('legend-gtx')!;

    if (this.isComplexView) {
      if (this.buildingColorMode === 'heatmap') {
        titleEl.textContent = '건물 높이 (m, 지도 기록 추정)';
        bodyEl.innerHTML = `
          <div class="legend-grad" style="background:linear-gradient(90deg,#38bdf8,#10e8a5,#facc15,#ff4d6d)"></div>
          <div class="legend-minmax"><span>저층</span><span>60m</span><span>110m+</span></div>
          <div class="legend-minmax"><span>회색: 높이 기록 없음</span></div>`;
      } else {
        titleEl.textContent = `전체 입지 레이어 (${LIGHTING_MOODS[this.mood].label})`;
        bodyEl.innerHTML = `
          <div class="legend-grades">
            <span><i style="background:#10b981;border-radius:50%"></i>학교</span>
            <span><i style="background:#6366f1;border-radius:50%"></i>지하철</span>
            <span><i style="background:#22c55e;border-radius:50%"></i>공원</span>
            <span><i style="background:#f97316;border-radius:50%"></i>상권</span>
            <span><i style="background:#f43f5e;border-radius:50%"></i>병원</span>
            <span><i style="background:#14b8a6;border-radius:50%"></i>문화</span>
            <span><i style="background:#eab308;border-radius:50%"></i>업무</span>
          </div>
          <div class="legend-minmax"><span>건물 높이는 지도 기록의 추정값 · 색은 실제 외벽색 아님</span></div>${this.toggles.allApts ? '<div class="legend-minmax"><span>작은 단지 점은 추정 위치 · 공식 좌표 아님</span></div>' : ''}`;
      }
      gtxEl.style.display = 'none';
      return;
    }

    const meta = METRIC_META[this.currentMetric];
    titleEl.textContent = `${meta.label} (${this.currentMetric === 'score' ? '등급 컬러' : meta.unit})`;
    const old = this.state.regions.filter((r) => getMetricValue(r, this.currentMetric) != null && !isMetricCurrent(r, this.currentMetric)).length;
    const oldNote = !old ? '' : `<div class="legend-minmax"><span>${this.currentMetric === 'momentum' ? `${esc(this.state.dataDates.score || '계산일 미상')} 계산값` : `${old}개 지역은 오래된 월 자료`} · 회색은 자료 없음</span></div>`;
    if (this.currentMetric === 'score') {
      const order: GradeKey[] = ['strong_buy', 'buy', 'watch', 'sell'];
      bodyEl.innerHTML = `<div class="legend-grades">${order
        .map((g) => `<span><i style="background:${GRADE_STYLES[g].color}"></i>${GRADE_STYLES[g].label}</span>`)
        .join('')}</div>`;
    } else {
      const bounds = computeMetricBounds(this.state.regions, this.currentMetric);
      const [c0, c1, c2] = meta.palette;
      bodyEl.innerHTML = `
        <div class="legend-grad" style="background:linear-gradient(90deg,${c0},${c1},${c2})"></div>
        <div class="legend-minmax"><span>${bounds.min.toFixed(1)}${meta.unit}</span><span>${bounds.max.toFixed(1)}${meta.unit}</span></div>${oldNote}`;
    }
    gtxEl.style.display = this.toggles.gtxArcs ? 'flex' : 'none';
  }

  public showHoverTooltip(r: EnrichedRegion | null, x: number, y: number): void {
    if (!r) {
      this.tooltipEl.classList.remove('show');
      return;
    }
    const gs = GRADE_STYLES[r.gradeKey];
    const momentum = formatMetricValue(r, 'momentum');
    if (this.tooltipKey !== `region:${r.region}`) {
      this.tooltipKey = `region:${r.region}`;
      this.tooltipEl.innerHTML = `
      <div class="tt-name">${esc(r.region)}</div>
      <div class="tt-sub" style="color:${gs.color}">${r.rank != null ? `#${r.rank} · ${gs.emoji} ${gs.label} (${fmt(r.score, 1, '점')})` : '순위·의견 없음'}</div>
      <div class="tt-grid">
        <span class="tt-k">시세 기준</span><span class="tt-v">${esc(r.quality.month || '미상')}</span>
        <span class="tt-k">평균 매매가</span><span class="tt-v">${fmt(r.avgPrice, 2, '억')}</span>
        <span class="tt-k">전세가율</span><span class="tt-v">${fmt(r.jeonseRate, 1, '%')}</span>
        <span class="tt-k">가격모멘텀</span><span class="tt-v">${momentum}</span>
        <span class="tt-k">월 거래량</span><span class="tt-v">${fmt(r.tradeCount, 0, '건')}</span>
      </div>`;
    }
    this.positionTooltip(x, y);
  }

  public showBuildingTooltip(info: BuildingHoverInfo | null, x: number, y: number): void {
    if (!info) {
      this.tooltipEl.classList.remove('show');
      return;
    }
    const r = info.region;
    this.tooltipKey = '';
    this.tooltipEl.innerHTML = `
      <div class="tt-name">실제 3D 건축물 (클릭해 분석)</div>
      <div class="tt-sub" style="color:var(--accent)">${r ? esc(r.region) : '대한민국 건축물'}</div>
      <div class="tt-grid">
        <span class="tt-k">지도 높이(추정 포함)</span><span class="tt-v">${info.heightMeters}m</span>
        ${r ? `<span class="tt-k">구 평균 매매</span><span class="tt-v">${fmt(r.avgPrice || null, 1, '억')}</span>` : ''}
        ${r ? `<span class="tt-k">주변 학교</span><span class="tt-v">클릭해 확인</span>` : ''}
      </div>`;
    this.positionTooltip(x, y);
  }

  public showRealAptTooltip(apt: RealAptComplex | null, x: number, y: number): void {
    this.tipApt = apt && [apt, x, y];
    if (!apt) {
      this.tooltipEl.classList.remove('show');
      return;
    }
    const shortReg = apt.region.replace(/^(서울특별시|경기도|인천광역시)\s*/, '');
    if (this.tooltipKey !== `apt:${apt.id}`) {
      this.tooltipKey = `apt:${apt.id}`;
      const j = this.jeonseOf(apt), m = this.benchmarks;
      this.tooltipEl.innerHTML = `
      <div class="tt-name">${esc(apt.name)}</div>
      <div class="tt-sub" style="color:var(--accent)">${esc(shortReg)} ${esc(apt.dong)}${apt.buildYear > 1950 ? ` · ${apt.buildYear}년` : ''}</div>
      <div class="tt-grid">
        <span class="tt-k">최근 실거래</span><span class="tt-v">${apt.latestPrice > 0 ? `${apt.latestPrice.toFixed(2)}억 (${fmt(apt.latestArea, 0, '㎡')})` : '—'}</span>
        <span class="tt-k">평균(2024+)</span><span class="tt-v">${fmt(apt.avgPrice || null, 2, '억')}</span>
        <span class="tt-k">누적 거래량</span><span class="tt-v">${apt.tradeCount.toLocaleString('ko-KR')}건</span>
        <span class="tt-k">전세가율</span><span class="tt-v" data-tip-rate>${j.ok ? `${j.view.rate.toFixed(1)}%` : '—'}</span>
      </div>
      <div class="tt-sub">${j.ok && m ? `전용 ${j.view.area}㎡ · 매매 ${j.view.sales}건 · 전세 ${j.view.rents}건<br/>계약 ${esc(m.period.from.slice(0, 7))} ~ ${esc(m.period.to.slice(0, 7))} · 서울시 ${esc(m.asof)} 신고분` : j.ok ? '' : `전세가율 없음: ${esc(j.short)}`}</div>
      <div class="tt-sub">점 위치는 동 단위 추정입니다. 누르면 실제 위치를 확인합니다.</div>`;
    }
    this.positionTooltip(x, y);
  }

  private positionTooltip(x: number, y: number): void {
    const pad = 16;
    const tx = Math.min(window.innerWidth - 215, Math.max(12, x + pad));
    const ty = Math.min(window.innerHeight - 210, Math.max(12, y - 12));
    this.tooltipEl.style.left = `${tx}px`;
    this.tooltipEl.style.top = `${ty}px`;
    this.tooltipEl.classList.add('show');
  }

  public showBuildingBasis(basis: BuildingBasis | null): void {
    this.buildingBasis = basis;
    const el = document.getElementById('building-basis');
    if (el) el.textContent = basis ? describeBasis(basis) : '';
  }

  public updateNearbyAnalysis(analysis: NearbyAnalysis): void {
    const before = this.roadviewPosition();
    this.activeAnalysis = analysis;
    this.showPoiFocus();
    const after = this.roadviewPosition();
    const rvHost = document.getElementById('roadview-host');
    if (rvHost && (!after || before?.lat !== after.lat || before?.lng !== after.lng)) {
      rvHost.innerHTML = this.renderRoadviewHtml();
      this.mountRoadview();
    }
    const host = document.getElementById('nearby-analysis-host');
    if (host) {
      this.setHost(host, this.renderNearbyHtml(analysis));
      this.bindAmenityClicks(host);
    }
    const valHost = document.getElementById('valuation-host');
    if (valHost && (this.selectedComplex || this.selectedRealApt || this.selectedBuilding)) {
      this.setHost(valHost, this.renderValuationHtml(analysis));
      this.bindRetry(valHost);
    }
    const benchHost = document.getElementById('complex-benchmark-host');
    if (benchHost && this.selectedRealApt) {
      this.setHost(benchHost, this.renderComplexBenchmarkHtml(this.selectedRealApt));
      this.bindPeerClicks(benchHost);
    }
  }

  public openComplexDrawer(c: FlagshipComplex | null, analysis: NearbyAnalysis | null): void {
    this.clearDevSelection();
    this.selectedComplex = c;
    this.selectedRealApt = c ? matchFlagship(c, this.state.sudogwonApts) : null;
    this.selectedBuilding = null;
    this.selectedBuildingMeta = null;
    this.unscoredRegionName = null;
    this.activeAnalysis = analysis;
    this.scn = { price: null, deposit: null, loan: null, rate: null };
    this.dealArea = this.keptArea;
    this.amenityAll = false;
    if (!c) {
      this.openDetailDrawer(null);
      return;
    }
    const r = this.state.regions.find((x) => x.region === c.region) || null;
    this.selectedRegion = r;
    this.applyRegionFilter(c.region, null, false);
    this.renderRegionList();
    document.body.classList.add('drawer-open');
    this.drawerEl.classList.add('open');
    this.drawerEl.setAttribute('aria-hidden', 'false');
    this.renderCurrentDrawer(true);
  }

  public openRealAptDrawer(apt: RealAptComplex | null, analysis: NearbyAnalysis | null): void {
    this.clearDevSelection();
    this.selectedRealApt = apt;
    this.selectedComplex = null;
    this.selectedBuilding = null;
    this.selectedBuildingMeta = null;
    this.unscoredRegionName = null;
    this.activeAnalysis = analysis;
    this.scn = { price: null, deposit: null, loan: null, rate: null };
    this.dealArea = this.nextArea ?? this.keptArea;
    this.amenityAll = false;
    if (!apt) {
      this.openDetailDrawer(null);
      return;
    }
    const r = this.state.regions.find((x) => x.region === apt.region) || null;
    this.selectedRegion = r;
    if (!r) this.unscoredRegionName = apt.region;
    this.applyRegionFilter(apt.region, this.aptDongFilter === apt.dong ? apt.dong : null, false);
    this.renderRegionList();
    document.body.classList.add('drawer-open');
    this.drawerEl.classList.add('open');
    this.drawerEl.setAttribute('aria-hidden', 'false');
    this.renderCurrentDrawer(true);
  }

  public openBuildingDrawer(ctx: PickedBuildingContext): void {
    this.clearDevSelection();
    this.selectedBuilding = ctx;
    this.selectedComplex = null;
    this.selectedRealApt = null;
    this.selectedBuildingMeta = null;
    this.unscoredRegionName = null;
    this.selectedRegion = ctx.region;
    this.activeAnalysis = ctx.analysis;
    this.scn = { price: null, deposit: null, loan: null, rate: null };
    this.dealArea = null;
    this.amenityAll = false;
    this.renderComplexList();
    this.renderRegionList();
    document.body.classList.add('drawer-open');
    this.drawerEl.classList.add('open');
    this.drawerEl.setAttribute('aria-hidden', 'false');
    this.renderCurrentDrawer(true);

    // Fetch live real Korean building/complex name via OSM Nominatim reverse-geocode
    reverseGeocodeBuilding(ctx.lat, ctx.lng).then((meta) => {
      if (!meta || this.selectedBuilding?.lat !== ctx.lat || this.selectedBuilding?.lng !== ctx.lng) return;
      this.selectedBuildingMeta = meta;
      const titleEl = document.getElementById('d-title');
      const eyeEl = document.getElementById('d-eyebrow');
      if (titleEl) titleEl.textContent = meta.name;
      if (eyeEl) {
        eyeEl.textContent = [ctx.region?.region || '', meta.dong || '', meta.road || ''].filter(Boolean).join(' · ') || '선택 건축물 상세';
      }
      const addrEl = document.getElementById('picked-addr-val');
      if (addrEl) addrEl.textContent = meta.road || meta.dong || meta.displayName.split(',')[0] || '—';
      const valHost = document.getElementById('valuation-host');
      if (valHost && this.activeAnalysis) {
        valHost.innerHTML = this.renderValuationHtml(this.activeAnalysis);
        this.bindRetry(valHost);
      }
    });
  }

  public openUnscoredRegionDrawer(regionName: string): void {
    this.clearDevSelection();
    this.selectedRegion = null;
    this.selectedComplex = null;
    this.selectedRealApt = null;
    this.selectedBuilding = null;
    this.selectedBuildingMeta = null;
    this.activeAnalysis = null;
    this.unscoredRegionName = regionName;
    this.applyRegionFilter(regionName, null, true);
    this.renderRegionList();
    document.body.classList.add('drawer-open');
    this.drawerEl.classList.add('open');
    this.drawerEl.setAttribute('aria-hidden', 'false');
    this.renderCurrentDrawer(true);
  }

  public openDetailDrawer(r: EnrichedRegion | null): void {
    this.clearDevSelection();
    this.selectedRegion = r;
    this.selectedComplex = null;
    this.selectedRealApt = null;
    this.selectedBuilding = null;
    this.selectedBuildingMeta = null;
    this.activeAnalysis = null;
    this.unscoredRegionName = null;
    if (!r) {
      this.renderComplexList();
      this.renderRegionList();
      document.body.classList.remove('drawer-open');
      this.stopRoadview();
      this.drawerEl.classList.remove('open');
      this.drawerEl.setAttribute('aria-hidden', 'true');
      this.setDrawerPeek(false);
      this.renderSourcePill();
      return;
    }
    this.applyRegionFilter(r.region, null, true);
    this.renderRegionList();
    document.body.classList.add('drawer-open');
    this.drawerEl.classList.add('open');
    this.drawerEl.setAttribute('aria-hidden', 'false');
    this.renderCurrentDrawer(true);
  }

  /** 위치와 주변 시설이 확정되기 전에는 거리와 개수 대신 이 안내를 보여 준다. */
  private renderAnalysisWaitHtml(title: string, status: Exclude<AnalysisStatus, 'ready'>): string {
    const retry = '<button type="button" class="drawer-link-btn" data-retry-analysis>다시 시도</button>';
    const body = {
      pending: `<div class="analysis-wait" role="status"><span class="aw-spin" aria-hidden="true"></span>단지 위치와 주변 시설을 확인하는 중입니다. 끝나면 표시합니다.</div>`,
      'poi-failed': `<div class="analysis-wait failed" role="alert">주변 시설을 불러오지 못해 표시하지 않습니다.${retry}</div>`,
      'location-error': `<div class="analysis-wait failed" role="alert">위치 검색에 실패해 표시하지 않습니다.${retry}</div>`,
      unresolved: `<div class="analysis-wait failed" role="note">${esc(this.unresolvedReason())}${this.canRetryLocation() ? retry : ''}</div>`,
    }[status];
    return `<div class="section-title"><span>${title}</span></div>${body}`;
  }

  /** 다시 해도 답이 같은 이유면 '다시 시도'를 두지 않는다. */
  private canRetryLocation(): boolean {
    const why = this.activeAnalysis?.unresolved;
    return why?.reason !== 'same-name' && !(why?.reason === 'shared-address' && (!why.campus || why.campus.point));
  }

  private unresolvedReason(): string {
    const why = this.activeAnalysis?.unresolved;
    switch (why?.reason) {
      case 'same-name':
        if (why.mixed) return `같은 동에 같은 이름의 단지가 ${why.count}곳이고, 이 거래 집계에도 여러 단지의 거래가 섞여 있어 한 곳으로 표시하지 않습니다. 가격·거래량도 여러 단지를 합친 값입니다.`;
        return `공식 단지 자료에 같은 동, 같은 이름의 단지가 ${why.count}곳이라 어느 곳인지 정할 수 없어 표시하지 않습니다.`;
      case 'no-coordinate':
        return `공식 주소(${why.address})는 확인했지만 지도에서 그 주소를 찾지 못해 표시하지 않습니다.`;
      case 'shared-address': {
        const who = `공식 주소(${why.address})를 ${why.names.join(', ')}이(가) 함께 씁니다.`;
        const own = '가격·거래량은 실거래 원자료에 적힌 해당 단지명의 거래를 기준으로 합니다.';
        if (!why.campus) return `${who} 어느 자리가 이 단지인지 알려 주는 공식 자료가 없어 표시하지 않습니다. ${own}`;
        const by = { list: '아파트 목록에 한 단지로', city: '공동주택 목록에 한 단지로', ledger: '건축물대장에 같은 이름으로' }[why.campus.by];
        return `${who} ${why.campus.asOf} 자료의 ${by} 적혀 있습니다(${why.campus.name}). 이 단지만의 위치는 알 수 없어 ${why.campus.point ? '지도에는 단지 전체의 대표 지점만 점선으로 표시하고, ' : ''}주변 시설·로드뷰는 표시하지 않습니다. ${own}`;
      }
      case 'ambiguous':
        return '이름과 동이 같은 위치가 여러 곳 나와 정할 수 없어 표시하지 않습니다.';
      default:
        return why?.approvedThrough && (this.selectedRealApt?.buildYear ?? 0) > Number(why.approvedThrough.slice(0, 4))
          ? `공식 단지 자료(${why.approvedThrough}까지 준공분)에 아직 없는 신축이고, 지도 검색에서도 찾지 못해 표시하지 않습니다.`
          : '공식 단지 자료에 같은 이름이 없고, 지도 검색에서도 이름·동·시군구가 모두 맞는 위치를 찾지 못해 표시하지 않습니다.';
    }
  }

  /** 어느 공식 단지에 무엇으로 이었는지. 모르면 모른다고 적는다. */
  private proofHtml(): string {
    const a = this.activeAnalysis, p = a?.proof;
    const year = this.selectedComplex?.builtYear ?? this.selectedRealApt?.buildYear;
    if (!a || !year || a.status === 'pending' || a.status === 'location-error') return '';
    if (!p) return '<div class="rv-note" data-identity>단지 식별번호: 미확인 (공식 단지 하나로 이어지지 않음)</div>';
    const id = p.ids.length ? `한국부동산원 단지고유번호 ${p.ids.join(', ')}` : '단지 식별번호 미확인';
    return `<div class="rv-note" data-identity>단지 식별: ${esc(id)} · ${esc(p.rule)}${p.ids.length ? ` · 승인 ${year}년 일치` : ''} · ${esc(p.source.name)} ${esc(p.source.date)}</div>`;
  }

  /** 확정된 위치가 있을 때만 로드뷰를 띄운다. 없으면 이름 검색 링크만 준다. */
  private renderRoadviewHtml(): string {
    const { building, complex, apt } = { building: this.selectedBuilding, complex: this.selectedComplex, apt: this.selectedRealApt };
    const name = building ? this.selectedBuildingMeta?.name || '' : complex?.name || apt?.name || '';
    const region = complex?.region || apt?.region || this.selectedRegion?.region || '';
    const query = [this.shortRegionLabel(region), complex?.dong || apt?.dong || '', name].filter(Boolean).join(' ');
    const status = this.activeAnalysis?.status;
    const loc = this.roadviewPosition();
    const link = (href: string, label: string, cls = '') =>
      `<a class="rv-link-btn ${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label} ›</a>`;
    const naver = link(buildNaverMapUrl(query), '네이버 지도');

    if (!loc) {
      const why = this.activeAnalysis?.unresolved;
      const official = why?.reason === 'no-coordinate' || why?.reason === 'shared-address' ? why.address : '';
      const note =
        status === 'pending'
          ? '단지 위치를 확인하는 중입니다.'
          : why?.reason === 'shared-address'
          ? '여러 단지가 같은 주소를 써서 이 단지의 로드뷰라고 할 수 없어 표시하지 않습니다. 아래에서 공식 주소로 찾아 주세요.'
          : `단지 위치를 확인하지 못해 로드뷰를 표시하지 않습니다. 아래에서 ${official ? '공식 주소로' : '이름으로'} 찾아 주세요.`;
      return `
        <div class="rv-head"><span>현장 외관 · 로드뷰</span><span class="rv-tag">${status === 'pending' ? '위치 확인 중' : why?.reason === 'shared-address' ? '주소 공동 사용' : '위치 미확인'}</span></div>
        <div class="rv-note">${note}</div>
        ${this.proofHtml()}
        <div class="rv-links">${link(buildKakaoSearchUrl(official || query), '카카오맵 검색')}${naver}</div>`;
    }

    const hasKey = isKakaoRoadviewConfigured();
    const found = this.activeAnalysis?.location;
    const mapName = found?.source === 'kakao' ? '카카오' : 'OpenStreetMap';
    const basis = found
      ? `<div class="rv-note" data-location-basis>위치: ${esc(found.placeName)} · ${esc(found.address)} (${found.basis === 'official' ? `주소: ${esc(found.asOf ?? '')}, 좌표: ${esc(found.pointFrom ?? mapName)}` : `${mapName} 이름 검색${found.match === 'partial' ? ', 이름 일부 일치' : ''}`})</div>`
      : '';
    return `
      <div class="rv-head">
        <span>현장 외관 · 로드뷰</span>
        <span class="rv-tag" id="kakao-roadview-tag">${hasKey ? '불러오는 중' : '외부 연결'}</span>
      </div>
      ${
        hasKey
          ? `<div class="rv-stage-wrap">
               <div id="kakao-roadview-stage" class="rv-stage"></div>
               <div id="kakao-roadview-status" class="rv-status" role="status">로드뷰를 불러오는 중입니다.</div>
             </div>`
          : `<div class="rv-note">실제 정문·외벽·상가·도로 분위기는 아래 로드뷰/지도에서 바로 확인할 수 있습니다. <span class="rv-note-sub">(앱 내 360° 뷰어는 <code>VITE_KAKAO_JS_KEY</code> 연결 시 자동 활성화)</span></div>`
      }
      ${basis}
      ${this.proofHtml()}
      <div class="rv-links">
        ${link(buildKakaoRoadviewUrl(loc.lat, loc.lng), '카카오 로드뷰', 'primary')}
        ${link(buildKakaoMapUrl(name || region || '단지 위치', loc.lat, loc.lng), '카카오맵')}
        ${naver}
      </div>`;
  }

  private roadviewPosition(): { lat: number; lng: number } | null {
    return this.selectedBuilding ?? this.activeAnalysis?.location ?? null;
  }

  private stopRoadview: () => void = () => {};

  /** 앞 로드뷰를 멈추고 지금 위치의 것을 띄운다. 사진이 들어온 뒤에만 360° 라고 적는다. */
  private mountRoadview(): void {
    this.stopRoadview();
    this.stopRoadview = () => {};
    const loc = this.roadviewPosition();
    const stage = document.getElementById('kakao-roadview-stage');
    const tag = document.getElementById('kakao-roadview-tag');
    const status = document.getElementById('kakao-roadview-status');
    if (!loc || !stage || !tag || !status) return;
    this.stopRoadview = mountRoadview(stage, loc, (state) => {
      const [label, text] = ROADVIEW_TEXT[state];
      stage.dataset.state = state;
      tag.textContent = label;
      tag.classList.toggle('live', state === 'ready');
      status.classList.toggle('hidden', state === 'ready');
      status.innerHTML = `<span>${text}</span>${/failed/.test(state) ? '<button type="button" class="drawer-link-btn" id="btn-retry-roadview">다시 시도</button>' : ''}`;
      status.querySelector('#btn-retry-roadview')?.addEventListener('click', () => this.mountRoadview());
    });
  }

  private bindRetry(container: HTMLElement): void {
    container
      .querySelector<HTMLButtonElement>('[data-retry-analysis]')
      ?.addEventListener('click', () => this.mapApp.retryAnalysis());
  }

  private renderNearbyHtml(analysis: NearbyAnalysis): string {
    if (analysis.status !== 'ready') return this.renderAnalysisWaitHtml('주변 시설', analysis.status);
    const jobsHtml = analysis.nearestJobs.length
      ? `<div class="job-row-list">${analysis.nearestJobs
          .map(
            (j) => `
            <button class="job-chip" data-lng="${j.hub.lng}" data-lat="${j.hub.lat}" title="${esc(j.hub.note)}">
              <strong>💼 ${esc(j.hub.short)}</strong>
              <span>직선 ${j.distanceKm.toFixed(1)}km</span>
            </button>`
          )
          .join('')}</div>`
      : '';

    const src = analysis.amenities, holes = !src?.read || src.emptyTiles > 0, v = amenityView(src, this.amenityFilter);
    const label = (k: AmenityFilter) => (k === 'all' ? '전체' : AMENITY_META[k].label);
    const chips = (['all', ...AMENITY_KEYS] as AmenityFilter[]).map((k) => {
      const n = filterAmenities(src, k).length, on = k === this.amenityFilter;
      return `<button type="button" class="am-fchip" data-am-filter="${k}" data-key="am-${k}" aria-pressed="${on}" aria-label="${label(k)}${k === 'mart' ? '(지도 원자료에 슈퍼마켓으로 분류된 시설)' : ''}, ${atLeast(n, holes)}"><b>${label(k)}</b><span>${n ? `${n}+` : holes ? '?' : 0}</span></button>`;
    }).join('');

    const rows = this.amenityAll ? v.items : v.near, what = label(this.amenityFilter);
    const listHtml = rows
      .map(
        (item) => `
            <button type="button" class="amenity-row" data-amenity="${esc(item.id)}" data-category="${item.category}" data-lng="${item.lng}" data-lat="${item.lat}">
              <span class="am-dot" style="background:${item.color}"></span>
              <span class="am-name">${esc(item.name)}</span>
              <span class="am-lvl">${esc(item.levelLabel)}</span>
              <span class="am-dist">${straightWalkLabel(item)}</span>
            </button>`
      )
      .join('');
    const unnamed = v.unnamed ? ` 이름 없는 기록 ${v.unnamed}곳은 뺐습니다.` : '';
    const note = v.state === 'found'
      ? `${v.filter === 'all' ? `종류마다 가까운 곳을 섞어 ${v.items.length}곳 가운데 ${rows.length}곳을 보입니다.` : `${this.amenityFilter === 'mart' ? '지도 원자료에 슈퍼마켓으로 분류된 시설입니다. 이름이 상가여도 분류를 따릅니다. ' : ''}지도에는 불러온 ${v.items.length}곳을 모두 점으로 찍었고(이름은 겹치면 일부만), 목록은 ${rows.length < v.items.length ? `가까운 ${rows.length}곳` : `${rows.length}곳 모두`}, 선은 가까운 ${v.near.length}곳입니다.`}${holes ? ' 지도 조각 일부가 비어 있어 더 있을 수 있습니다.' : ''}${unnamed}`
      : v.state === 'unknown'
        ? `둘레의 지도 자료가 비었거나 일부만 와서 ${what} 기록이 있는지 알 수 없습니다.${unnamed}`
        : `반경 1.2km 안에 이름이 적힌 ${what} 기록이 없습니다. 실제로 없다는 뜻은 아닙니다.${unnamed}`;
    const more = v.filter !== 'all' && v.items.length > v.near.length ? `<button type="button" class="am-more" data-am-more data-key="am-more" aria-expanded="${this.amenityAll}">${this.amenityAll ? `목록을 가까운 ${v.near.length}곳만` : `목록에 ${v.items.length}곳 모두 펼치기`}</button>` : '';

    return `
      <div class="section-title">
        <span>주변 시설</span>
        <span>직선 1.2km 안 · ${atLeast(v.items.length, holes)}</span>
      </div>
      <div class="am-filter-row" role="group" aria-label="지도와 목록에 보일 시설 종류">${chips}</div>
      <div class="amenity-list" data-am-state="${v.state}">${listHtml}</div>
      <div class="am-empty" data-am-note>${note}${this.amenityFilter === 'mart' ? '' : ' 종류는 지도에 적힌 분류 그대로입니다.'}</div>${more}
      ${jobsHtml}
    `;
  }

  private bindAmenityClicks(container: HTMLElement): void {
    this.bindRetry(container);
    container.querySelectorAll<HTMLButtonElement>('.amenity-row, .job-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lng = Number(btn.dataset.lng);
        const lat = Number(btn.dataset.lat);
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          this.mapApp.focusAmenity(lng, lat);
        }
      });
    });
    container.querySelectorAll<HTMLButtonElement>('.am-fchip').forEach((btn) => btn.addEventListener('click', () => this.setAmenityFilter(btn.dataset.amFilter as AmenityFilter)));
    container.querySelector('[data-am-more]')?.addEventListener('click', () => { this.amenityAll = !this.amenityAll; this.refreshNearby(); });
  }

  /** 단추 한 번으로 지도의 점·이름·선과 목록을 그 종류만으로 바꾼다. '전체'는 원래 지도로 되돌린다. */
  private setAmenityFilter(filter: AmenityFilter): void {
    this.amenityFilter = filter;
    this.amenityAll = false;
    this.mapApp.setAnalysisFilter(filter);
    this.refreshNearby();
    this.showPoiFocus();
  }

  private refreshNearby(): void {
    const host = document.getElementById('nearby-analysis-host');
    if (!host || !this.activeAnalysis) return;
    this.setHost(host, this.renderNearbyHtml(this.activeAnalysis));
    this.bindAmenityClicks(host);
  }

  /** 지도에 한 종류만 보이는 동안 그 사실과 되돌리는 단추를 지도 위에 둔다 */
  private showPoiFocus(): void {
    const k = this.mapApp.poiFocus, v = amenityView(this.activeAnalysis?.amenities ?? null, k ?? 'all'), waiting = this.activeAnalysis?.status !== 'ready';
    document.body.classList.toggle('poi-only', !!k);
    const text = !k ? '' : `${AMENITY_META[k].label}만 표시 · ${waiting ? '찾는 중' : atLeast(v.items.length, v.state === 'unknown' || !!this.activeAnalysis?.amenities?.emptyTiles)}`;
    for (const id of ['poi-focus-text', 'poi-focus-status']) { const e = document.getElementById(id)!; if (e.textContent !== text) e.textContent = text; }
  }

  /** 신고된 매매의 면적별 평균. 추정값이 아니다. */
  private renderAreaPricesHtml(): string {
    const apt = this.selectedRealApt, region = apt?.region ?? '';
    const r = areaPrices(apt, this.benchmarks, this.state.trades.through[region]);
    const title = (right = '') => `<div class="section-title"><span>면적별 실거래 평균</span>${right ? `<span>${right}</span>` : ''}</div>`;
    if (!r.ok) return `${title()}<div class="data-note" data-area-missing><span><strong>면적별 가격이 없습니다.</strong> ${esc(r.why)} 다른 면적이나 동 평균으로 추정하지 않습니다.</span></div>`;
    const src = this.state.trades.official[region];
    const link = src ? `<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.name)}</a>(${esc(r.asof)} 신고분)` : `서울시 부동산 실거래가(${esc(r.asof)} 신고분)`;
    return `${title(`${r.period.from.slice(0, 7)} ~ ${r.period.to.slice(0, 7)}`)}
      <div class="val-card area-prices">
        ${r.rows.map((x) => `<div class="ap-row" data-area="${x.area}"><span>전용 ${x.area}㎡대</span><span>매매 ${x.sales}건</span><strong>${x.price.toFixed(2)}억</strong></div>`).join('')}
        <div class="val-range">신고된 매매의 단순 평균입니다. 층·향·수리 상태를 보정하지 않았으며 적정가나 앞으로의 가격이 아닙니다. ${r.min}건이 안 되는 면적은 싣지 않습니다. ${link}.</div>
      </div>`;
  }

  private renderScenarioHtml(): string {
    const input = (key: keyof typeof this.scn, label: string, unit: string, step: string) =>
      `<label class="scn-in"><span>${label}</span><input type="number" inputmode="decimal" min="0" step="${step}" data-scn="${key}" value="${this.scn[key] ?? ''}" /><em>${unit}</em></label>`;
    return `<details class="scn-card">
        <summary><span>가정 계산기</span><span class="est-pill">직접 넣은 숫자만 계산 · 실거래 아님</span></summary>
        <div class="scn-grid">${input('price', '매매가', '억', '0.1')}${input('deposit', '전세금', '억', '0.1')}${input('loan', '대출', '억', '0.1')}${input('rate', '대출 금리', '%', '0.1')}</div>
        <div class="val-mini-grid" aria-live="polite">${this.scenarioOutHtml()}</div>
        <div class="val-range">이 단지의 자료를 쓰지 않습니다. 세금·중개 보수·원금 상환은 빠져 있습니다. 없는 항목은 0을 넣으세요.</div>
      </details>`;
  }

  private scenarioOutHtml(): string {
    const s = scenario(this.scn), eok = (v: number | null) => (v === null ? '—' : `${v.toFixed(2)}억`);
    const cell = (label: string, v: string) => `<div class="val-mini"><span>${label}</span><strong>${v}</strong></div>`;
    return cell('매매가 − 전세금', eok(s.gap)) + cell('전세금·대출을 뺀 돈', eok(s.own)) + cell('한 해 이자', s.yearInterestMan === null ? '—' : `${Math.round(s.yearInterestMan).toLocaleString('ko-KR')}만원`);
  }

  private bindScenario(container: HTMLElement): void {
    container.querySelectorAll<HTMLInputElement>('[data-scn]').forEach((el) => {
      el.addEventListener('input', () => {
        const n = el.value.trim() === '' ? NaN : Number(el.value);
        this.scn[el.dataset.scn as keyof typeof this.scn] = Number.isFinite(n) && n >= 0 ? n : null;
        container.querySelector('.scn-card .val-mini-grid')!.innerHTML = this.scenarioOutHtml();
      });
    });
  }

  private factRow(f: Fact): string {
    return `<div class="fact-row" data-fact="${f.key}" data-state="${f.state}"><span class="fact-k">${esc(f.label)}</span><span class="fact-v"><strong>${esc(f.value)}</strong><small>${esc(f.detail)}</small></span></div>`;
  }

  /** 단지고유번호로 정확히 이은 공식 기록. 지도 위치를 찾지 못했거나 거래 집계가 오래돼도 보인다. */
  private renderOfficialHtml(): string {
    const apt = this.selectedRealApt, c = this.selectedComplex, title = '<div class="section-title"><span>단지 공식 정보</span></div>';
    if (this.officialBook === undefined) return `${title}<div class="data-note" role="status">공식 단지 정보를 받는 중입니다.</div>`;
    if (!this.officialBook) return `${title}<div class="data-note" data-official-failed><span>공식 단지 정보를 받지 못했습니다. <button type="button" class="mini-btn" data-retry-official>다시 시도</button></span></div>`;
    const t = apt ? { region: apt.region, dong: apt.dong, name: apt.name, year: apt.buildYear } : { region: c!.region, dong: c!.dong, name: c!.name, year: c!.builtYear };
    const { book, data } = this.officialBook, r = officialRecord(t, book, data), src = data.source;
    return `${title}
      <div class="fact-list" data-official="${r.ok ? 'found' : r.kind}">${complexFacts(apt, r).map((f) => this.factRow(f)).join('')}</div>
      <div class="data-note" data-official-basis><span>${r.ok
        ? `<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.name)}</a>(${esc(src.date)} 기준) · ${esc(r.name)} · 단지고유번호 ${esc(r.id)}`
        : `이 단지의 공식 기록 하나를 정할 수 없어 비워 둡니다. 다른 단지나 전체 단지의 값으로 채우지 않습니다. 대조한 자료: <a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.name)}</a>(${esc(src.date)} 기준)`}</span></div>`;
  }

  /** 단지를 처음 고를 때 받는다. 도착하면 그때 보고 있는 단지로 다시 그린다. */
  private mountOfficial(): void {
    const host = document.getElementById('official-host');
    host?.querySelector('[data-retry-official]')?.addEventListener('click', () => { this.officialBook = undefined; this.refreshOfficial(); });
    if (host) this.needOfficial();
  }

  private officialAsked = false;

  /** 공식 단지 정보는 단지를 고르거나 조건을 쓸 때 한 번만 받는다 */
  private needOfficial(): void {
    if (this.officialBook !== undefined || this.officialAsked) return;
    this.officialAsked = true;
    loadOfficialFacts().then((b) => { this.officialBook = b; }, (err) => { console.warn('공식 단지 정보를 불러오지 못했습니다.', err); this.officialBook = null; }).then(() => {
      this.officialAsked = false;
      this.records.clear();
      const { query } = this.filterQuery();
      if (Object.keys(query).length) this.renderComplexList();
      this.refreshOfficial();
      if (this.selectedRealApt) this.refreshDeals();
    });
  }

  private refreshOfficial(): void {
    const host = document.getElementById('official-host');
    if (!host || !(this.selectedRealApt || this.selectedComplex)) return;
    host.innerHTML = this.renderOfficialHtml();
    this.mountOfficial();
  }

  private renderValuationHtml(analysis: NearbyAnalysis): string {
    if (analysis.status !== 'ready') return this.renderAnalysisWaitHtml('입지 확인표', analysis.status);
    const c = analysis.amenities, asof = c?.asof ? `${c.asof} 판` : '판 날짜 미상';
    return `
      <div class="section-title"><span>입지 확인표</span></div>
      <div class="fact-list">${locationFacts(analysis).map((f) => this.factRow(f)).join('')}</div>
      <details class="prov" data-fold="place"><summary>거리 기준과 출처 · OpenStreetMap</summary><div class="fold-body" data-fact-basis><span>단지 대표 지점에서 시설의 지도 표시점까지 직선거리로 잰 값이며 걷는 길이나 정문까지의 거리가 아닙니다. <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> 지도 자료(OpenFreeMap ${esc(asof)})에서 직선 1.2km 안을 읽었습니다${c ? ` (조각 ${c.tiles}장${c.emptyTiles ? ` 중 ${c.emptyTiles}장은 비어 있음` : ''}, 기록 ${c.read.toLocaleString('ko-KR')}개)` : ''}. 이름이 적힌 기록만 센 최소 개수입니다. 여러 사람이 적는 지도라 빠지거나 옛 기록이 있을 수 있습니다.</span></div></details>
    `;
  }

  private renderComplexBenchmarkHtml(apt: RealAptComplex): string {
    const b = analyzeComplexBenchmark(apt, this.state.sudogwonApts, this.benchmarks ?? null, this.state.trades.through[apt.region]);
    const cpHtml = b.checkpoints.length
      ? `<div class="cp-list">${b.checkpoints.map((c) => `<div class="cp-item ${c.kind}">${c.kind === 'pro' ? '✓' : '!'} ${esc(c.label)}</div>`).join('')}</div>`
      : '';
    if (b.blocked) return `<div class="section-title"><span>단지 비교</span></div><div class="data-note"${apt.mixedCount ? ' data-mixed-compare' : ''} data-compare-blocked><span><strong>비교할 수 없습니다.</strong> ${esc(b.blocked)} 순위·동 평균·유사 단지·전세가율을 내지 않습니다.</span></div>${cpHtml}`;

    const diff = (v: number) => `<em class="${v > 0 ? 'pos' : v < 0 ? 'neg' : 'neu'}">${v > 0 ? '+' : ''}${v.toFixed(1)}%</em>`;
    const box = (label: string, html: string, small = '') => `<div class="bench-box"><span>${label}</span><strong>${html}</strong>${small ? `<small class="bench-n">${small}</small>` : ''}</div>`;
    const missing = (label: string, why: string) => box(label, '—', esc(why));
    const waiting = this.benchmarks === undefined, wait = (why: string) => (waiting ? '면적별 거래 자료를 받는 중' : why);
    const { region, dong, trades, jeonse, peers } = b;
    const src = this.state.trades.official[apt.region], through = this.state.trades.through[apt.region] ?? '미상', marks = this.benchmarks;
    const link = src ? `<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.name)}</a>(${esc(src.date)} 신고분)` : '서울시 부동산 실거래가·전월세가';
    const span = marks ? `${marks.period.from.slice(0, 7)} ~ ${marks.period.to.slice(0, 7)}` : '';
    const nPrice = region.ok ? region.value.n : 0;

    return `
      <div class="section-title">
        <span>단지 비교</span>
        <span>${esc(this.shortRegionLabel(apt.region))} 비교 단지 ${b.cohort}곳</span>
      </div>
      <div class="bench-card" data-cohort="${b.cohort}">
        <div class="bench-grid">
          ${region.ok ? box('구 안 평균가 순위', `#${region.value.rank} <small>상위 ${region.value.topPct}%</small>`, `${region.value.n}곳 중 · 모든 면적`) : missing('구 안 평균가 순위', region.why)}
          ${region.ok ? box('구 비교 단지 평균', `${region.value.avg.toFixed(1)}억 ${diff(region.value.diffPct)}`, `${region.value.n}곳 · 모든 면적`) : missing('구 비교 단지 평균', region.why)}
          ${dong.ok ? box('동 비교 단지 평균', `${dong.value.avg.toFixed(1)}억 ${diff(dong.value.diffPct)}`, `${dong.value.n}곳 · 모든 면적`) : missing('동 비교 단지 평균', dong.why)}
          ${trades.ok ? box('거래 수', `<span class="liq-${trades.value.tier}">${trades.value.label}</span> <small>#${trades.value.rank} · 상위 ${trades.value.topPct}%</small>`, `${apt.tradeCount}건 · ${trades.value.n}곳 중`) : missing('거래 수', trades.why)}
          ${jeonse.ok ? box('매매와 전세의 차이', `${jeonse.value.gap.toFixed(2)}억`, `매매 ${jeonse.value.price.toFixed(2)}억 · 전세 ${jeonse.value.deposit.toFixed(2)}억`) : missing('매매와 전세의 차이', wait(jeonse.why))}
          ${jeonse.ok ? box('전세가율', `${jeonse.value.rate.toFixed(1)}%`, `전용 ${jeonse.value.area}㎡ · 매매 ${jeonse.value.sales}건 · 전세 ${jeonse.value.rents}건`) : missing('전세가율', wait(jeonse.why))}
        </div>

        ${dong.ok ? `<div class="dong-pos">
          <div class="dp-labels">
            <span>${esc(apt.dong)} 최저 ${dong.value.min.toFixed(1)}억</span>
            <strong>동 안 #${dong.value.rank}/${dong.value.n}</strong>
            <span>최고 ${dong.value.max.toFixed(1)}억</span>
          </div>
          ${dong.value.positionPct === null ? '' : `<div class="dp-track">
            <div class="dp-fill" style="width:${dong.value.positionPct}%"></div>
            <div class="dp-dot" style="left:${dong.value.positionPct}%"></div>
          </div>`}
        </div>` : ''}

        <details class="prov" data-fold="bench"><summary>비교 기준과 출처${span ? ` · ${esc(span)}` : ''}</summary><div class="fold-body" data-average-basis><span>단지 하나로 확인되고 거래를 모두 새로 센 곳끼리만 견줍니다. 가격·거래 순위는 계약일 2024-01-01 ~ ${esc(through)}${nPrice ? `, 가격은 그중 매매 ${MIN_SALES}건 이상인 ${nPrice}곳` : ''}입니다. ${span ? `전세가율과 유사 단지는 계약일 ${esc(span)}입니다. ` : ''}${jeonse.ok ? `${JEONSE_NOTE} ` : ''}${link}. 최근 한 달 계약은 더 늘 수 있습니다.</span></div></details>
        ${cpHtml}
      </div>

      <div class="section-title" style="margin-top:8px">
        <span>면적이 비슷한 단지${peers.ok ? ` ${peers.value.rows.length}곳` : ''}</span>
        <span style="font-weight:500;color:var(--text-muted);white-space:nowrap">${esc(span)}</span>
      </div>
      ${peers.ok
        ? `<div class="data-note" data-peer-basis>이 단지 전용 ${peers.value.area}㎡대 평균 ${peers.value.price.toFixed(1)}억(${peers.value.sales}건)과, 면적이 ${AREA_GAP}㎡ 안으로 비슷하고 같은 기간에 ${marks?.min ?? MIN_SALES}건 이상 팔린 단지입니다.</div>
      <div class="peer-list">${peers.value.rows.map((p) => `
              <button type="button" class="peer-row" data-peer-id="${esc(p.apt.id)}">
                <div class="peer-main">
                  <span class="peer-name">${esc(p.apt.name)}</span>
                  <span class="peer-meta">${esc(p.apt.dong)} · ${p.apt.buildYear > 1950 ? `${p.apt.buildYear}년` : '연도 미상'} · 전용 ${p.area}㎡대 · ${p.sales}건</span>
                </div>
                <div class="peer-nums">
                  <strong>${p.price.toFixed(1)}억</strong>
                  <span class="${p.diffPct < 0 ? 'neg' : p.diffPct > 0 ? 'pos' : ''}">${p.diffPct > 0 ? '+' : ''}${p.diffPct.toFixed(1)}%</span>
                </div>
              </button>`).join('')}</div>`
        : `<div class="data-note" data-peer-missing>${esc(wait(peers.why))}</div>`}
    `;
  }

  private bindPeerClicks(container: HTMLElement): void {
    container.querySelectorAll<HTMLButtonElement>('.peer-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.peerId;
        if (!pid) return;
        const peer = this.state.sudogwonApts.find((x) => x.id === pid);
        if (!peer) return;
        this.mapApp.selectRealApt(peer, true);
      });
    });
  }

  private renderRegionAptsSectionHtml(regionName: string, dongFilter: string | null = null): string {
    const allApts = this.getRegionApts(regionName, dongFilter);
    if (!allApts.length) return '';
    const byRateNow = this.regionAptSort === 'jeonse';
    const sorted = this.orderedApts(allApts, this.regionAptSort, this.drawerAptDirection);
    const ranks = ordinalRanks(this.orderedApts(allApts, this.regionAptSort, 'desc'), a => this.aptRankable(a, this.regionAptSort), a => a.id, (a, b) => this.aptRankEqual(a, b, this.regionAptSort));
    const top = sorted.slice(0, 10), rated = ranks.size;
    const basis = this.jeonseBasis(byRateNow, byRateNow ? rated : top.filter((a) => this.jeonseOf(a).ok).length, allApts.length - rated);
    const shortReg = this.shortRegionLabel(regionName);
    const titleLabel = dongFilter ? `${esc(dongFilter)} 실거래 단지` : `${esc(shortReg)} 실거래 단지`;
    const flagships = this.state.complexes.filter((c) => c.region === regionName && (!dongFilter || c.dong === dongFilter));

    const flagshipHtml = flagships.length
      ? `<div class="flagship-chip-strip" style="margin-bottom:8px">
           ${flagships.map((c) => `<button type="button" class="flagship-mini-chip" data-jump-complex="${esc(c.id)}">${esc(c.name)}</button>`).join('')}
         </div>`
      : '';

    return `
      <div class="region-apts-section">
        <div class="section-title">
          <span>${titleLabel} (${allApts.length.toLocaleString('ko-KR')})</span>
          <button type="button" class="drawer-link-btn" data-show-all-region="${esc(regionName)}" data-show-all-dong="${esc(dongFilter || '')}">목록 전체 ›</button>
        </div>
        ${flagshipHtml}
        <div class="drawer-apt-sort">
          <button type="button" class="chip ${this.regionAptSort === 'trades' ? 'active' : ''}" data-rapt-sort="trades" aria-pressed="${this.regionAptSort === 'trades'}">거래량순</button>
          <button type="button" class="chip ${this.regionAptSort === 'price' ? 'active' : ''}" data-rapt-sort="price" aria-pressed="${this.regionAptSort === 'price'}">실거래가</button>
          <button type="button" class="chip ${this.regionAptSort === 'jeonse' ? 'active' : ''}" data-rapt-sort="jeonse" aria-pressed="${this.regionAptSort === 'jeonse'}">전세가율</button>
        </div>
        <div class="rank-order" id="drawer-apt-order" role="group" aria-label="단지 정렬 방향"><button type="button" data-drawer-direction="desc" aria-pressed="${this.drawerAptDirection === 'desc'}">높은 값 먼저</button><button type="button" data-drawer-direction="asc" aria-pressed="${this.drawerAptDirection === 'asc'}">낮은 값 먼저</button></div>
        <div class="rank-note">${this.sortNote(this.regionAptSort)}</div>
        ${basis ? `<div class="rate-basis" data-jeonse-basis>${esc(basis)}</div>` : ''}
        <div class="card-list">
          ${top
            .map((a, i) => {
              const p = a.latestPrice > 0 ? a.latestPrice : a.avgPrice;
              const yr = a.buildYear > 1950 && !a.mixedCount ? `${a.buildYear}년` : '';
              return `${byRateNow && i === rated ? this.unratedDivider(allApts.length - rated) : ''}
                <button type="button" class="mini-card region-apt-card" data-jump-apt-id="${esc(a.id)}">
                  <div class="mc-top">
                    <div style="min-width:0;text-align:left">
                      <div class="mc-region">${esc(a.dong)}${yr ? ` · ${yr}` : ''} · ${a.tradeCount}건</div>
                      <div class="mc-title">${esc(a.name)}</div>${mixedTag(a)}
                    </div>
                    <span class="rank-value">${this.rankBadge(ranks.get(a.id))}<strong class="rac-price">${p > 0 ? `${p.toFixed(1)}억` : '—'}</strong></span>
                  </div>
                  <div class="mc-meta">
                    <span>${fmt(a.latestArea, 0, '㎡')}</span>
                    <span class="rac-cta">상세 ›</span>
                  </div>${this.jeonseLine(a, byRateNow)}
                </button>`;
            })
            .join('')}
        </div>
      </div>`;
  }

  private renderRelatedRegionItemsHtml(regionName: string): string {
    const devs = this.projects.flatMap((d) => {
      const context = contextFor(d, regionName);
      return context ? [{ d, context }] : [];
    });
    const cyks = this.state.cheongyak.filter((c) => c.region === regionName || (c.region && regionName.startsWith(c.region))).slice(0, 4);
    const plans = plansIn(this.plans, regionName), rails = plansIn(RAIL_SITES, regionName);
    if (!devs.length && !cyks.length && !plans.length && !rails.length) return '';
    const railHtml = rails.length
      ? `<div data-region-rails>
           <div class="section-title"><span>철도 지하화 계획 (${rails.length})</span><button type="button" class="drawer-link-btn" data-open-tab="dev">전체 ›</button></div>
           <div class="card-list">${rails.map((s) => this.railCard(s)).join('')}</div>
         </div>`
      : '';

    const planHtml = plans.length
      ? `<div data-region-plans>
           <div class="section-title"><span>교통계획에 이름이 적힌 사업 (${plans.length})</span><button type="button" class="drawer-link-btn" data-open-tab="dev">전체 ›</button></div>
           <div class="card-list">${plans.map((p) => this.planCard(p)).join('')}</div>
         </div>`
      : '';

    const devHtml = devs.length
      ? `<div>
           <div class="section-title"><span>이 지역 개발호재 (${devs.length})</span><button type="button" class="drawer-link-btn" data-open-tab="dev">전체 ›</button></div>
           <div class="card-list">
             ${devs.map(({ d, context }) => this.devCard(d, context)).join('')}
           </div>
         </div>`
      : '';

    const cykHtml = cyks.length
      ? `<div>
           <div class="section-title"><span>연관 청약 일정 (${cyks.length})</span><button type="button" class="drawer-link-btn" data-open-tab="cyk">전체 ›</button></div>
           <div class="card-list">
             ${cyks.map((c) => `
               <div class="mini-card" style="cursor:default;padding:8px 10px">
                 <div class="mc-top"><div class="mc-title" style="margin:0">${esc(c.pblanc_name)}</div><span class="mc-tag">${fmt(positive(c.total_supply), 0, '세대')}</span></div>
                 <div class="mc-meta" style="margin-top:3px"><span>${esc(c.pblanc_start || '—')} ~ ${esc((c.pblanc_end || '').slice(5))}</span><span>${esc(cheongyakStatus(c))}</span></div>
               </div>`).join('')}
           </div>
         </div>`
      : '';

    return `${devHtml}${planHtml}${railHtml}${cykHtml}`;
  }

  private bindRegionDrawerLinks(container: HTMLElement, regionName: string): void {
    this.bindDevButtons(container);
    container.querySelectorAll<HTMLButtonElement>('[data-jump-complex]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.jumpComplex;
        if (cid) this.mapApp.selectComplex(cid, true);
      });
    });

    container.querySelectorAll<HTMLElement>('[data-jump-apt-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const aid = el.dataset.jumpAptId;
        if (!aid) return;
        const apt = this.state.sudogwonApts.find((x) => x.id === aid);
        if (apt) this.selectRealAptFromPanel(apt);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-rapt-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = btn.dataset.raptSort as 'trades' | 'price' | 'jeonse';
        this.regionAptSort = s;
        this.renderCurrentDrawer(false);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-drawer-direction]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.drawerAptDirection = btn.dataset.drawerDirection as Direction;
        this.renderCurrentDrawer(false);
        document.querySelector<HTMLButtonElement>(`[data-drawer-direction="${this.drawerAptDirection}"]`)?.focus({ preventScroll: true });
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-show-all-region]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const reg = btn.dataset.showAllRegion || regionName;
        const dong = btn.dataset.showAllDong || null;
        this.setPanelOpen(true);
        this.applyRegionFilter(reg, dong, true);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-open-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.openTab as 'complex' | 'ranking' | 'dev' | 'cyk' | 'sim';
        this.setPanelOpen(true);
        this.setTab(tab);
      });
    });

    container.querySelectorAll<HTMLElement>('[data-jump-dong]').forEach((row) => {
      row.addEventListener('click', () => {
        const dong = row.dataset.jumpDong;
        if (!dong) return;
        this.setPanelOpen(true);
        this.applyRegionFilter(regionName, dong, true);
        const dongApts = this.getRegionApts(regionName, dong);
        if (dongApts.length) {
          this.mapApp.flyToPoints(dongApts.filter((a) => a.coordUsable).map((a) => [a.lng, a.lat]), 14.3);
        }
        this.renderCurrentDrawer(false);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-back-region]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const reg = btn.dataset.backRegion;
        const dong = btn.dataset.backDong || null;
        if (!reg) return;
        if (dong) {
          this.setPanelOpen(true);
          this.applyRegionFilter(reg, dong, true);
          const dongApts = this.getRegionApts(reg, dong);
          if (dongApts.length) this.mapApp.flyToPoints(dongApts.filter((a) => a.coordUsable).map((a) => [a.lng, a.lat]), 14.3);
        } else {
          this.mapApp.selectRegion(reg, true);
        }
      });
    });
  }

  /** 내용을 다시 넣되 펼친 설명과 초점은 그대로 둔다 */
  private setHost(host: HTMLElement, html: string): void {
    const open = [...host.querySelectorAll<HTMLElement>('details[data-fold][open]')].map((d) => d.dataset.fold!), active = document.activeElement as HTMLElement | null;
    const key = active && host.contains(active) ? active.dataset.key ?? active.closest<HTMLElement>('details[data-fold]')?.dataset.fold : undefined;
    host.innerHTML = html;
    for (const k of open) host.querySelector(`details[data-fold="${k}"]`)?.setAttribute('open', '');
    if (key) host.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"], details[data-fold="${CSS.escape(key)}"] > summary`)?.focus({ preventScroll: true });
  }

  /** 근거와 덜 급한 값은 지우지 않고 접어 둔다 */
  private fold(key: string, title: string, body: string, cls = 'fold'): string {
    return `<details class="${cls}" data-fold="${key}"><summary>${title}</summary><div class="fold-body">${body}</div></details>`;
  }

  /** 단지 상세 첫 화면: 실제 전용면적 하나를 골라 같은 기간의 매매·전세 평균과 차이를 본다 */
  private renderDealHtml(): string {
    const apt = this.selectedRealApt, r = areaDeals(apt, this.benchmarks, this.state.trades.through[apt?.region ?? '']);
    if (!r.ok) return `<div class="deal-card" data-deal-missing="${r.kind}"><div class="deal-head"><strong>전용면적별 실거래 평균</strong></div><p class="deal-why" role="${r.kind === 'waiting' ? 'status' : 'note'}"><b>${r.kind === 'waiting' ? '확인 중' : '보일 값이 없습니다'}</b> ${esc(r.why)}${r.kind === 'waiting' ? '' : ' 마지막 거래 한 건이나 다른 면적으로 대신하지 않습니다.'}</p></div>`;
    // 앞 단지에서 고른 면적이 여기 없으면 다른 면적으로 바꿔 보이지 않고 고르게 한다
    const x = this.dealArea !== null ? r.rows.find((d) => d.area === this.dealArea) : r.rows.find((d) => d.area === r.main) ?? r.rows[0], src = this.state.trades.official[apt!.region];
    const num = (label: string, value: string, small: string, key: string) => `<div data-num="${key}"><span>${label}</span><strong>${value}</strong><small>${small}</small></div>`;
    return `<div class="deal-card" data-deal="${x?.area ?? ''}">
        <div class="deal-head"><strong>전용면적별 실거래 평균</strong><span>계약 ${esc(r.period.from.slice(0, 7))} ~ ${esc(r.period.to.slice(0, 7))}</span></div>
        <div class="deal-areas" role="group" aria-label="전용면적 고르기">${r.rows.map((d) => `<button type="button" data-area="${d.area}" data-key="area-${d.area}" aria-pressed="${d.area === x?.area}">${d.area}㎡</button>`).join('')}</div>
        ${x ? `<div class="deal-nums" aria-live="polite">
          ${num('매매 평균', `${x.price.toFixed(2)}억`, `${x.sales}건`, 'sale')}
          ${num('전세 평균', x.deposit === null ? '—' : `${x.deposit.toFixed(2)}억`, x.deposit === null ? `${x.rents}건뿐 (${r.min}건부터)` : `${x.rents}건`, 'rent')}
          ${num('매매 − 전세', x.gap === null ? '—' : `${x.gap.toFixed(2)}억`, x.rate === null ? '견줄 전세 부족' : `전세가율 ${x.rate.toFixed(1)}%`, 'gap')}
        </div>` : `<p class="deal-why" role="status" data-area-gone="${this.dealArea}"><b>이 단지에는 전용 ${this.dealArea}㎡의 값이 없습니다.</b> 앞에서 고른 면적과 똑같은 매매가 이 기간에 ${r.min}건이 안 됩니다. 다른 면적으로 바꿔 보이지 않으니 위에서 골라 주세요.</p>`}
        ${this.fold('deal', `서울시 실거래가·전월세가 · ${esc(r.asof)} 신고분`, `신고된 계약의 단순 평균입니다. 취소된 거래는 뺐고, 전용면적이 0.01㎡까지 같은 거래만 모았습니다. 새 전세와 갱신 전세를 나누지 않았고 층·향·수리 상태를 보정하지 않았습니다. 적정가나 앞으로의 가격이 아닙니다. 매매가 ${r.min}건이 안 되는 면적은 싣지 않습니다. ${JEONSE_NOTE} ${src ? `<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.name)}</a>` : '서울시 부동산 실거래가·전월세가'}`, 'prov')}
        ${x ? this.compareButtons(apt!, x.area) : ''}
      </div>`;
  }

  private compareButtons(apt: RealAptComplex, area: number): string {
    const t = this.tray, inTray = !!t?.ids.includes(apt.id), id = this.recordOf(apt).identity;
    const no = id.state !== 'exact' ? (id.state === 'pending' ? '공식 번호를 확인하는 중입니다.' : `비교할 수 없습니다. ${id.why}`) : inTray ? '' : t && t.area !== area ? `지금은 ${t.area}㎡끼리 비교하고 있습니다. 비교를 비우면 바꿀 수 있습니다.` : t && t.ids.length >= 3 ? '세 곳까지 비교합니다.' : '';
    return `<div class="cmp-acts"><button type="button" data-cmp-toggle data-key="cmp-toggle" aria-pressed="${inTray}"${no ? ' aria-disabled="true" aria-describedby="cmp-no"' : ''}>${inTray ? '비교에서 빼기' : `비교에 담기${t ? ` (${t.ids.length}/3)` : ''}`}</button><button type="button" data-same-area data-key="same-area">${area}㎡ 단지 찾기</button></div>${no ? `<p id="cmp-no" class="cmp-no">${esc(no)}</p>` : ''}`;
  }

  /** 같은 면적·기간·출처로 단지 2~3곳. 하나라도 다르면 표 대신 까닭을 적는다 */
  private renderCompareHtml(): string {
    const t = this.tray, title = `<div class="section-title"><span>같은 면적 나란히</span>${t ? `<span>전용 ${t.area}㎡ · ${t.ids.length}/3곳</span>` : ''}</div>`;
    if (!t) return `${title}<div class="data-note" data-cmp="empty">위 '실거래'에서 면적을 고르고 '비교에 담기'를 누르면, 전용면적이 0.01㎡까지 같은 단지끼리 2~3곳을 견줍니다.</div>`;
    const apts = t.ids.flatMap((id) => this.state.sudogwonApts.find((a) => a.id === id) ?? []), clear = '<button type="button" class="am-more" data-cmp-clear data-key="cmp-clear">비교 비우기</button>';
    if (apts.length < 2) return `${title}<div class="data-note" data-cmp="one">${esc(apts[0]?.name ?? '')} 한 곳을 담았습니다. '${t.area}㎡ 단지 찾기'로 면적이 똑같은 단지를 골라 담으세요.</div>${clear}`;
    const r = compare({ contract: CONTRACT, op: 'compare', records: apts.map(this.recordOf), area100: Math.round(t.area * 100) } satisfies CompareRequest);
    if (!r.ok) return `${title}<div class="data-note" data-cmp="blocked">견줄 수 없습니다. ${r.errors.map((x) => esc(`${apts[Number(/\[(\d)\]/.exec(x.path)?.[1])]?.name ?? ''} ${x.message}`)).join(' ')}</div>${clear}`;
    const n = (v: number) => v.toLocaleString('ko-KR'), line = (label: string, key: string, f: (c: CompareColumn) => string) => `<tr data-cmp-row="${key}"><th scope="row">${label}</th>${r.columns.map((c) => `<td>${f(c)}</td>`).join('')}</tr>`;
    const official = r.columns.find((c) => c.households.state === 'known')?.households, src = sourceOf(r.saleSourceId)!, rent = sourceOf(r.rentSourceId)!;
    return `${title}<div class="cmp-wrap" data-cmp="ok" tabindex="0" role="region" aria-label="단지 비교표"><table class="cmp"><thead><tr><td></td>${r.columns.map((c) => `<th scope="col" data-cmp-id="${c.id}">${esc(c.name)}<small>${esc(this.shortRegionLabel(c.region))} ${esc(c.dong)}</small></th>`).join('')}</tr></thead><tbody>
      ${line('매매 평균', 'sale', (c) => `<b>${meanEok(c.row.sale.sumMan, c.row.sale.n).toFixed(2)}억</b><small>${n(c.row.sale.n)}건</small>`)}
      ${line('전세 평균', 'rent', (c) => (c.row.rent.enough ? `<b>${meanEok(c.row.rent.sumMan, c.row.rent.n).toFixed(2)}억</b><small>${n(c.row.rent.n)}건</small>` : `<b>—</b><small>${c.row.rent.n}건뿐</small>`))}
      ${line('세대수', 'households', (c) => (c.households.state === 'known' ? n(c.households.value) : '모름'))}
      ${line('사용승인', 'approved', (c) => (c.approved.state === 'known' ? c.approved.value : '모름'))}
      ${line('공식 번호', 'id', (c) => `<small>${c.id}</small>`)}
      </tbody></table></div>
      <div class="data-note" data-cmp-basis><span>모두 계약 ${r.window.from} ~ ${r.window.to}, 전용 ${r.area100 / 100}㎡, 같은 면적 ${r.minSample}건 이상. <a href="${src.url}" target="_blank" rel="noopener noreferrer">매매</a>·<a href="${rent.url}" target="_blank" rel="noopener noreferrer">전월세</a> ${r.asof} 신고분${official?.state === 'known' ? `, 세대수·승인일은 한국부동산원 ${official.asof} 기준` : ''}. 층·향·수리 상태는 보정하지 않았고 우열을 매기지 않습니다.</span></div>${clear}`;
  }

  private refreshCompare(): void {
    const host = document.getElementById('cmp-host');
    if (!host) return;
    this.setHost(host, this.renderCompareHtml());
    this.bindCompare();
  }

  private bindCompare(): void {
    document.querySelector('[data-cmp-clear]')?.addEventListener('click', () => { this.tray = null; this.refreshDeals(); document.querySelector<HTMLElement>('[data-cmp-toggle]')?.focus({ preventScroll: true }); });
  }

  private toggleCompare(area: number): void {
    const id = this.selectedRealApt!.id, t = this.tray;
    if (t?.ids.includes(id)) this.tray = t.ids.length > 1 ? { ...t, ids: t.ids.filter((x) => x !== id) } : null;
    else this.tray = { area, ids: [...(t?.ids ?? []), id] };
    this.refreshDeals();
  }

  /** 고른 면적과 0.01㎡까지 같은 단지만 서울 전체에서 찾는다 */
  private findSameArea(area: number): void {
    this.aptSearchQuery = '';
    (document.getElementById('apt-search') as HTMLInputElement).value = '';
    this.applyRegionFilter(null, null, true);
    this.setPanelOpen(true);
    (document.getElementById('apt-filter') as HTMLDetailsElement).open = false;
    this.setFilter({ ...Object.fromEntries(FILTERS.flatMap(([k]) => [[`${k}Min`, ''], [`${k}Max`, '']])), areaMin: String(area), areaMax: String(area) });
    document.querySelector<HTMLElement>('[data-af-drop="area"]')?.focus({ preventScroll: true });
  }

  private bindDeals(): void {
    const host = document.getElementById('deal-host');
    host?.querySelectorAll<HTMLButtonElement>('[data-area]').forEach((b) => b.addEventListener('click', () => { this.dealArea = this.keptArea = Number(b.dataset.area); this.refreshDeals(); }));
    const area = Number(host?.querySelector<HTMLElement>('.deal-card')?.dataset.deal);
    host?.querySelector('[data-cmp-toggle]')?.addEventListener('click', (e) => { if ((e.currentTarget as HTMLElement).getAttribute('aria-disabled') !== 'true') this.toggleCompare(area); });
    host?.querySelector('[data-same-area]')?.addEventListener('click', () => this.findSameArea(area));
    this.bindCompare();
    const row = host?.querySelector<HTMLElement>('.deal-areas'), on = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && on) row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }

  private refreshDeals(): void {
    const deal = document.getElementById('deal-host'), area = document.getElementById('area-prices-host');
    if (deal) { this.setHost(deal, this.renderDealHtml()); this.bindDeals(); }
    if (area) this.setHost(area, this.renderAreaPricesHtml());
    this.refreshCompare();
  }

  /** 단지 상세의 모든 구역. 첫 구역이 화면 맨 위에 온다 */
  private complexSections(p: { region: string; breadcrumb: string; hero: string; building: string; official: string; roadview: string; area: string; bench: string; valuation: string; scenario: string; nearby: string; macro: string }): string {
    const plans = p.region ? this.renderRelatedRegionItemsHtml(p.region) : '', where = p.region ? this.shortRegionLabel(p.region) : '이 지역';
    const body: Record<(typeof SECTIONS)[number][0], string> = {
      deal: `<div id="deal-host">${this.renderDealHtml()}</div>${p.breadcrumb}${this.fold('area', '1㎡ 단위로 묶은 매매 평균', p.area)}${p.hero ? this.fold('history', '2024년 이후 전체 집계 (모든 면적)', p.hero) : ''}${p.scenario}`,
      compare: `<div id="cmp-host">${this.renderCompareHtml()}</div>` + (p.bench || '<div class="section-title"><span>단지 비교</span></div><div class="data-note">실거래 자료의 단지 하나로 이어지지 않아 견줄 수 없습니다.</div>'),
      place: `${p.nearby}${p.building}${p.roadview}${p.valuation}`,
      facts: p.official || '<div class="section-title"><span>단지 공식 정보</span></div><div class="data-note">고른 건물이 어느 단지인지 확인되지 않아 비워 둡니다.</div>',
      plans: `${plans ? `<div class="data-note">${esc(where)}에 이어진 자료입니다. 이 단지에 미치는 영향은 확인하지 않았습니다.</div>${plans}` : `<div class="section-title"><span>호재·청약</span></div><div class="data-note" data-no-plans>${esc(where)}에 이어진 개발 사업이나 청약 자료가 앱에 없습니다. 사업이 없다는 뜻은 아닙니다. <button type="button" class="drawer-link-btn" data-open-tab="cyk">청약 자료 보기</button></div>`}${p.macro}`,
    };
    return `<nav class="sec-nav" aria-label="상세 구역">${SECTIONS.map(([k, label], i) => `<button type="button" data-sec-go="${k}"${i ? '' : ' aria-current="true"'}>${label}</button>`).join('')}</nav>
      ${SECTIONS.map(([k, label]) => `<section class="dsec" id="sec-${k}" data-sec="${k}" aria-label="${label}">${body[k]}</section>`).join('')}`;
  }

  private goal = '';

  private markSection(): void {
    const c = document.getElementById('drawer-content')!, secs = [...c.querySelectorAll<HTMLElement>('[data-sec]')];
    if (!secs.length) return;
    const top = c.getBoundingClientRect().top + 72, end = c.scrollTop + c.clientHeight >= c.scrollHeight - 2;
    // 맨 끝에서는 짧은 구역이 위까지 못 올라오므로 누른 구역을 그대로 표시한다
    const now = end && c.scrollTop > 0 ? secs.find((s) => s.dataset.sec === this.goal) ?? secs.at(-1)! : secs.filter((s) => s.getBoundingClientRect().top <= top).at(-1) ?? secs[0];
    c.querySelectorAll<HTMLElement>('[data-sec-go]').forEach((b) => (b.dataset.secGo === now.dataset.sec ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
  }

  private bindSections(content: HTMLElement): void {
    content.querySelectorAll<HTMLButtonElement>('[data-sec-go]').forEach((b) => b.addEventListener('click', () => {
      const s = document.getElementById(`sec-${b.dataset.secGo}`)!, nav = content.querySelector<HTMLElement>('.sec-nav')!;
      content.scrollTo({ top: b.dataset.secGo === 'deal' ? 0 : content.scrollTop + s.getBoundingClientRect().top - content.getBoundingClientRect().top - nav.offsetHeight - 6, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      this.goal = b.dataset.secGo!;
      this.markSection();
    }));
    this.bindDeals();
  }

  private renderCurrentDrawer(animateChart: boolean): void {
    const content = document.getElementById('drawer-content')!, at = content.scrollTop;
    if (animateChart) {
      this.goal = '';
      this.drawDrawer(true, content);
    }
    else {
      const open = [...content.querySelectorAll<HTMLElement>('details[data-fold][open]')].map((d) => d.dataset.fold!), key = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('#drawer-content [data-key], #drawer-content [data-sec-go]');
      const sel = key ? (key.dataset.key ? `[data-key="${CSS.escape(key.dataset.key)}"]` : `[data-sec-go="${key.dataset.secGo}"]`) : '';
      this.drawDrawer(false, content);
      for (const k of open) content.querySelector(`details[data-fold="${k}"]`)?.setAttribute('open', '');
      content.scrollTop = at;
      if (sel) content.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
    }
    this.markSection();
    this.showPoiFocus();
    this.renderSourcePill();
  }

  private drawDrawer(animateChart: boolean, content: HTMLElement): void {
    const rail = this.selectedDev && RAIL_SITES.find((s) => s.id === this.selectedDev!.id);
    if (rail) {
      this.renderRailDrawer(rail);
      return;
    }
    const plan = this.selectedDev && this.plans.find((p) => p.id === this.selectedDev!.id);
    if (plan) {
      this.renderPlanDrawer(plan);
      return;
    }
    const dev = this.selectedDev && this.projects.find((d) => d.id === this.selectedDev!.id);
    if (dev) {
      this.renderDevDrawer(dev, this.selectedDev!.region);
      return;
    }
    const r = this.selectedRegion;
    const complex = this.selectedComplex;
    const realApt = this.selectedRealApt;
    const mixed = realApt?.mixedCount ?? 0;
    const building = this.selectedBuilding;
    const isDark = this.mood === 'night';

    if (building) {
      document.getElementById('d-eyebrow')!.textContent =
        [r?.region || '', this.selectedBuildingMeta?.dong || '', this.selectedBuildingMeta?.road || ''].filter(Boolean).join(' · ') || '선택한 실제 3D 건축물';
      document.getElementById('d-title')!.textContent = this.selectedBuildingMeta?.name || '건물명 조회 중…';
    } else if (complex && r) {
      document.getElementById('d-eyebrow')!.textContent = `${r.region} ${complex.dong}`;
      document.getElementById('d-title')!.textContent = complex.name;
    } else if (realApt) {
      document.getElementById('d-eyebrow')!.textContent = `${realApt.region} ${realApt.dong} · 2024+ 실거래 ${realApt.tradeCount.toLocaleString('ko-KR')}건${mixed ? ` (같은 이름 ${mixed}곳 합산)` : ''}`;
      document.getElementById('d-title')!.textContent = realApt.name;
    } else if (r) {
      document.getElementById('d-eyebrow')!.textContent = r.rank != null ? `RANK #${r.rank} · ${r.province} · ${r.version}` : `${r.province} · 월간 시세 ${r.quality.month || '미상'} 기준`;
      document.getElementById('d-title')!.textContent = r.region;
    } else if (this.unscoredRegionName) {
      const cnt = this.getRegionApts(this.unscoredRegionName).length;
      document.getElementById('d-eyebrow')!.textContent = `실거래 단지 권역 · 총 ${cnt.toLocaleString('ko-KR')}단지`;
      document.getElementById('d-title')!.textContent = this.unscoredRegionName;
    }

    const activeRegionName = realApt?.region || complex?.region || r?.region || this.unscoredRegionName || '';
    const activeDongName = realApt?.dong || complex?.dong || '';
    const isComplexFocused = !!(complex || realApt || building);

    const breadcrumbHtml = isComplexFocused && activeRegionName
      ? `<div class="drawer-breadcrumb">
           <button type="button" class="drawer-bc-btn" data-back-region="${esc(activeRegionName)}">← ${esc(this.shortRegionLabel(activeRegionName))} 전체 (${(this.aptCountByRegion.get(activeRegionName) || 0).toLocaleString('ko-KR')}단지)</button>
           ${activeDongName ? `<button type="button" class="drawer-bc-btn subtle" data-back-region="${esc(activeRegionName)}" data-back-dong="${esc(activeDongName)}">${esc(activeDongName)} (${this.getRegionApts(activeRegionName, activeDongName).length}단지)</button>` : ''}
         </div>`
      : '';

    const rep = r ? this.state.districtReports[r.region] : undefined;

    const buildingHeroHtml = building
      ? `
      <div class="complex-hero">
        <div class="ch-grid">
          <div class="kpi-box"><div class="kb-label">지도 높이 (추정 포함)</div><div class="kb-val">${building.heightMeters}m</div></div>
          <div class="kpi-box"><div class="kb-label">층수</div><div class="kb-val">미상</div></div>
          <div class="kpi-box"><div class="kb-label">도로명 / 동</div><div class="kb-val" id="picked-addr-val" style="font-size:12px">${esc(this.selectedBuildingMeta?.road || this.selectedBuildingMeta?.dong || '조회 중…')}</div></div>
          <div class="kpi-box"><div class="kb-label">소속 구 평균가</div><div class="kb-val" style="color:var(--accent)">${r && fmt(r.avgPrice || null, 1, '억')}</div></div>
        </div>
      </div>`
      : '';

    const realAptHeroHtml = realApt
      ? `
      <div class="complex-hero"${mixed ? ' data-mixed' : ''}>
        ${mixed ? `<div class="data-note warn" role="note">같은 동에 같은 이름의 단지가 ${mixed}곳인데 거래 자료에 구분이 없어 모두 합친 값입니다. 한 단지의 시세가 아닙니다.</div>` : ''}
        <div class="ch-grid">
          <div class="kpi-box">
            <div class="kb-label">${mixed ? `${mixed}곳 중 가장 최근 거래` : '최근 실거래'} (${esc(realApt.latestDate || '최신')})</div>
            <div class="kb-val" style="color:var(--accent)">${realApt.latestPrice > 0 ? `${realApt.latestPrice.toFixed(2)}억` : '—'} <small style="font-size:10px;color:var(--text-muted)">${fmt(realApt.latestArea, 0, '㎡')}</small></div>
          </div>
          <div class="kpi-box">
            <div class="kb-label">${mixed ? `${mixed}곳 합산` : '단지'} 평균(2024+ · 모든 면적)</div>
            <div class="kb-val">${fmt(realApt.avgPrice || null, 2, '억')}</div>
          </div>
          <div class="kpi-box">
            <div class="kb-label">${mixed ? `${mixed}곳 합산 ` : ''}전세 평균(2024+ · 모든 면적)</div>
            <div class="kb-val">${fmt(realApt.jeonse, 2, '억')}</div>
          </div>
          <div class="kpi-box">
            <div class="kb-label">${mixed ? `${mixed}곳 합산 거래량` : '준공 / 거래량'}</div>
            <div class="kb-val">${mixed ? '' : `${realApt.buildYear > 1950 ? `${realApt.buildYear}년` : '미상'} · `}${realApt.tradeCount.toLocaleString('ko-KR')}건</div>
          </div>
        </div>
        <div class="real-apt-note">${this.tradeBasis(realApt)} 전세는 자료에 없으면 비워 둡니다. 면적을 섞은 평균이라 전세가율은 아래 단지 비교에서 같은 면적끼리만 냅니다.</div>
      </div>`
      : '';

    const roadviewHtml = isComplexFocused
      ? `<div class="roadview-card" id="roadview-host">${this.renderRoadviewHtml()}</div><div class="data-note" id="building-basis">${this.buildingBasis ? esc(describeBasis(this.buildingBasis)) : ''}</div>`
      : '';

    const valuationHtml =
      this.activeAnalysis && isComplexFocused
        ? `<div id="valuation-host">${this.renderValuationHtml(this.activeAnalysis)}</div>`
        : '';
    const officialHtml = complex || realApt ? `<div id="official-host">${this.renderOfficialHtml()}</div>` : '';
    const areaPricesHtml = isComplexFocused ? `<div id="area-prices-host">${this.renderAreaPricesHtml()}</div>` : '';
    const scenarioHtml = isComplexFocused ? this.renderScenarioHtml() : '';

    const nearbyHtml = this.activeAnalysis
      ? `<div id="nearby-analysis-host">${this.renderNearbyHtml(this.activeAnalysis)}</div>`
      : '';

    const benchmarkHtml = realApt
      ? `<div id="complex-benchmark-host">${this.renderComplexBenchmarkHtml(realApt)}</div>`
      : '';

    const parts = { region: activeRegionName, breadcrumb: breadcrumbHtml, hero: realAptHeroHtml, building: buildingHeroHtml, official: officialHtml, roadview: roadviewHtml, area: areaPricesHtml, bench: benchmarkHtml, valuation: valuationHtml, scenario: scenarioHtml, nearby: nearbyHtml };

    if (!r) {
      if (this.unscoredRegionName && !isComplexFocused) {
        const regApts = this.getRegionApts(this.unscoredRegionName);
        const dongMap = new Map<string, { count: number; sumP: number; nP: number }>();
        for (const a of regApts) {
          const cur = dongMap.get(a.dong) || { count: 0, sumP: 0, nP: 0 };
          cur.count += 1;
          const p = a.latestPrice > 0 ? a.latestPrice : a.avgPrice;
          if (p > 0) { cur.sumP += p; cur.nP += 1; }
          dongMap.set(a.dong, cur);
        }
        const topDongs = [...dongMap.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 8);
        const dongChipsHtml = topDongs.length
          ? `<div>
               <div class="section-title"><span>동별 단지 보기 (클릭해 필터)</span></div>
               <div class="flagship-chip-strip">
                 ${topDongs.map(([d, st]) => `<button type="button" class="flagship-mini-chip ${this.aptDongFilter === d ? 'active' : ''}" data-jump-dong="${esc(d)}">${esc(d)} (${st.count})</button>`).join('')}
               </div>
             </div>`
          : '';
        this.stopRoadview();
        content.innerHTML = `${this.surveyHtml(this.unscoredRegionName)}${dongChipsHtml}${this.renderRegionAptsSectionHtml(this.unscoredRegionName, this.aptDongFilter)}${this.renderRelatedRegionItemsHtml(this.unscoredRegionName)}`;
        this.bindRegionDrawerLinks(content, this.unscoredRegionName);
        return;
      }

      this.stopRoadview();
      content.innerHTML = this.complexSections({ ...parts, macro: '' });
      this.bindSections(content);
      this.bindScenario(content);
      this.mountOfficial();
      const vh = document.getElementById('valuation-host');
      if (vh) this.bindRetry(vh);
      const bh = document.getElementById('complex-benchmark-host');
      if (bh) this.bindPeerClicks(bh);
      const nbHost = document.getElementById('nearby-analysis-host');
      if (nbHost) this.bindAmenityClicks(nbHost);
      if (activeRegionName) this.bindRegionDrawerLinks(content, activeRegionName);
      this.mountRoadview();
      if (animateChart) content.scrollTop = 0;
      return;
    }

    const gs = GRADE_STYLES[r.gradeKey];
    const deltaTag =
      Math.abs(r.scoreDelta) >= 0.1
        ? `<span style="margin-left:6px;font-size:12px;font-weight:700;color:${r.scoreDelta > 0 ? '#10e8a5' : '#fb7185'}">${r.scoreDelta > 0 ? '+' : ''}${r.scoreDelta.toFixed(1)}</span>`
        : '';

    const dongRowHtml = (d: DistrictReport['dongs'][number]) => {
      const go = this.getRegionApts(r.region, d.dong).length > 0;
      return `
                  <tr class="${go ? 'clickable ' : ''}${(realApt?.dong || complex?.dong || this.aptDongFilter) === d.dong ? 'hi' : ''}" ${go ? `data-jump-dong="${esc(d.dong)}"` : ''}>
                    <td>${esc(d.dong)}${go ? ' <span class="dong-go">›</span>' : ''}</td>
                    <td class="num"><strong>${esc(d.avgPrice)}</strong></td>
                    <td class="num">${esc(d.trades)}</td>
                    <td class="num">${esc(d.avgArea)}</td>
                  </tr>`;
    };
    const dongTable = (rows: DistrictReport['dongs']) => `<div class="mini-table-wrap"><table class="mini-table"><thead><tr><th>동</th><th class="num">평균가</th><th class="num">거래</th><th class="num">면적</th></tr></thead><tbody>${rows.map(dongRowHtml).join('')}</tbody></table></div>`;
    const official = this.state.trades.official[r.region];
    const officialLink = official ? `<a href="${esc(official.url)}" target="_blank" rel="noopener noreferrer">${esc(official.name)}</a>` : '서울시 부동산 실거래가·전월세가';
    const span = rep ? reportSpan(rep, this.state.trades.through[r.region]) : '';
    const dongsTableHtml = rep?.dongs.length
      ? `
      <div data-dong-report="${rep.period ? 'period' : 'past'}">
        <div class="section-title"><span>동별 실거래 평균가${rep.period ? '' : ' · 과거 집계'}</span><span style="font-weight:500;color:var(--text-muted);white-space:nowrap">${esc(span)}</span></div>
        <div class="data-note${rep.period ? '' : ' warn'}"><span>${rep.period
          ? `모든 동을 같은 12개월 계약으로 셌습니다. ${officialLink}(${esc(rep.reportDate)} 신고분), 취소 제외. 신고 기한이 남은 최근 달은 뺐습니다. 동마다 팔린 면적이 달라 평균가만으로 비싸고 싼 동을 가를 수 없습니다.`
          : `지금 시세가 아닙니다. 2026-07에 멈춘 국토부 실거래 집계이고, 거래가 많은 동 ${rep.dongs.length}곳까지만 있습니다.`}</span></div>
        ${dongTable(rep.dongs.slice(0, 8))}
        ${rep.dongs.length > 8 ? `<details class="dong-more"${rep.dongs.slice(8).some((d) => d.dong === this.aptDongFilter) ? ' open' : ''}><summary>나머지 ${rep.dongs.length - 8}개 동</summary>${dongTable(rep.dongs.slice(8))}</details>` : ''}
      </div>`
      : '';

    // 이름만 남은 옛 순위는 어느 동의 단지인지, 어느 면적을 견줬는지 알 수 없어 보이지 않는다.
    const topJeonseHtml = !rep
      ? ''
      : !rep.period
        ? `<div data-jeonse-top="past"><div class="section-title"><span>전세가율 순위</span></div><div class="data-note">이 지역은 순위를 보이지 않습니다. 남은 자료가 2026-07에 멈춘 집계이고, 어느 동의 어느 면적을 견준 값인지 적혀 있지 않습니다.</div></div>`
        : `
      <div data-jeonse-top="period">
        <div class="section-title"><span>전세가율 높은 단지</span><span style="font-weight:500;color:var(--text-muted);white-space:nowrap">${esc(span)}</span></div>
        <div class="data-note"><span>이 기간에 전용면적이 똑같은 매매와 전세가 각각 3건 이상이고 단지가 하나로 확인된 ${rep.compared ?? 0}곳만 견줬습니다(전체 ${rep.total ?? 0}곳). 새 계약과 갱신 계약을 나누지 않은 평균이며 지금 시세가 아닙니다. ${JEONSE_NOTE} ${officialLink}, ${esc(rep.reportDate)} 신고분.</span></div>
        <div class="card-list">
          ${rep.topJeonseApts
            .map((a) => {
              const go = reportTarget(this.state.sudogwonApts, r.region, a);
              const tag = go ? 'button' : 'div', j: JeonseView | null = a.pair ? jeonseView(a.pair) : null;
              if (!j) return '';
              return `
              <${tag} ${go ? `type="button" data-jump-apt-id="${esc(go.id)}"` : ''} class="mini-card jeonse-card${go ? '' : ' disabled'}">
                <div class="mc-top">
                  <div class="mc-title" style="margin:0">${esc(a.apt)}</div>
                  <span class="mc-tag" data-rate>${j.rate.toFixed(1)}%</span>
                </div>
                <div class="mc-meta" style="margin-top:3px"><span>${esc(a.dong ?? '')} · 전용 ${j.area}㎡ · 매매 ${j.price.toFixed(2)}억(${j.sales}건) · 전세 ${j.deposit.toFixed(2)}억(${j.rents}건) · 차이 ${j.gap.toFixed(2)}억</span>${go ? '<span class="rac-cta">이동 ›</span>' : ''}</div>
              </${tag}>`;
            })
            .join('') || '<div class="am-empty">견줄 수 있는 단지가 없습니다.</div>'}
        </div>
      </div>`;

    const momentum = formatMetricValue(r, 'momentum');
    const factorsHtml = Object.entries(r.factors)
      .map(([name, obj]) => {
        const known = obj?.score != null && Number.isFinite(Number(obj.score));
        const sc = known ? Number(obj.score) : 0;
        const max = FACTOR_MAX[name] || 10;
        const inflated = name === '개발호재' && r.quality.devInflated;
        const value = inflated ? `고유 ${r.quality.devUnique}건 (${r.quality.devCounted}건으로 중복 집계)` : String(obj?.value ?? '');
        const pct = Math.max(0, Math.min(100, (sc / max) * 100));
        const barCol = pct >= 75 ? '#10e8a5' : pct >= 45 ? '#38bdf8' : '#a78bfa';
        return `
          <div class="f-row">
            <div class="f-top"><span class="f-name">${esc(name)}</span><span class="f-val">${esc(value)} · <strong>${known ? sc.toFixed(1) : '자료 없음'}</strong>${known ? `/${max}` : ''}${inflated ? ' 과대' : ''}</span></div>
            <div class="f-track"><div class="f-fill" style="width:${pct.toFixed(1)}%;background:${barCol}"></div></div>
          </div>`;
      })
      .join('');

    const regionAptsHtml = !isComplexFocused
      ? this.renderRegionAptsSectionHtml(r.region, this.aptRegionFilter === r.region ? this.aptDongFilter : null)
      : '';

    const relatedHtml = !isComplexFocused ? this.renderRelatedRegionItemsHtml(r.region) : '';

    const factorsSection = `
      <div>
        <div class="section-title"><span>7대 핵심 팩터 밸런스</span></div>
        <div class="radar-wrap">${renderFactorRadarSvg(r.factors, gs.color, isDark)}</div>
      </div>

      <div>
        <div class="section-title"><span>13개 팩터 세부 점수</span><span style="font-weight:500;color:var(--text-muted)">${esc(r.quality.scoreDate || '계산일 미상')}</span></div>
        <div class="factor-list">${factorsHtml}</div>
      </div>`;

    const macroSectionInner = `
      ${r.rank != null ? `<div class="hero-score" style="border-color:${gs.border}">
        <div>
          <div class="hs-num" style="color:${gs.color}">${fmt(r.score, 1, '')}${deltaTag}</div>
          <div class="hs-label">${esc(r.shortName)} ScorerV3 (${esc(r.quality.scoreDate || '계산일 미상')})</div>
        </div>
        <span class="hs-badge" style="color:${gs.color};background:${gs.bg};border-color:${gs.border}">${gs.emoji} ${gs.label}</span>
      </div>` : `<div class="data-note" id="region-quality"><strong>지금 쓸 수 있는 지역 점수가 없습니다.</strong> ${(r.quality.reasons.length ? r.quality.reasons : ['다른 지역의 점수가 오래돼 비교할 수 없음']).map(esc).join(' · ')}. 새 점수는 원본 서버가 다시 계산해야 나옵니다.</div>`}

      <div class="kpi-grid-4">
        <div class="kpi-box"><div class="kb-label">평균 매매 (${esc(r.quality.month || '월 미상')})</div><div class="kb-val">${fmt(r.avgPrice, 2, '억')}</div></div>
        <div class="kpi-box"><div class="kb-label">전세가율</div><div class="kb-val">${fmt(r.jeonseRate, 1, '%')}</div></div>
        <div class="kpi-box"><div class="kb-label">가격 모멘텀 (${esc(r.quality.scoreDate.slice(2) || '미상')})</div><div class="kb-val">${momentum}</div></div>
        <div class="kpi-box"><div class="kb-label">거래량 (${esc(r.quality.month || '월 미상')}${r.quality.month === this.state.monthlySource?.partialMonth ? ', 신고 중' : r.monthlyPartial ? ', 일부만 수집' : ''})</div><div class="kb-val">${fmt(r.tradeCount, 0, '건')}</div></div>
      </div>
      ${r.monthlyLatest ? '' : `<div class="data-note" id="monthly-missing"><strong>이 지역의 월간 실거래 자료가 없습니다.</strong> 원본 서버가 이 이름으로 모은 값은 ${esc(r.quality.tradesFrom ?? '다른 지역')} 거래여서 그곳으로 옮겼습니다.</div>`}

      ${this.surveyHtml(r.region)}

      ${regionAptsHtml}

      ${dongsTableHtml}

      ${relatedHtml}

      <div>
        <div class="section-title"><span>12개월 매매가 · 거래량 추이</span><span style="color:var(--text-muted);font-weight:500">억 / 건</span></div>
        <div class="chart-wrap"><canvas id="detail-price-chart"></canvas></div>
      </div>

      ${topJeonseHtml}

      ${r.rank != null ? factorsSection : `<details class="macro-details" id="score-history">
        <summary><span>과거 점수 기록 (${esc(r.quality.scoreDate || '계산일 미상')})</span></summary>
        <div class="macro-details-body">
          <div class="data-note">당시 kr-realestate 서버(ScorerV3)가 계산한 ${fmt(r.score, 1, '점')}입니다. 지금의 순위나 투자 의견이 아닙니다.${r.quality.tradesFrom ? ` <strong>원본의 지역 코드가 틀려 ${esc(r.quality.tradesFrom)} 거래로 계산했습니다.</strong>` : ''}</div>
          ${factorsSection}
        </div>
      </details>`}
    `;

    const macroWrapped = isComplexFocused
      ? `<details class="macro-details">
           <summary>
             <span>권역(${esc(r.shortName)}) 배경 지표 보기</span>
             <strong style="color:${gs.color}">${r.rank != null ? `ScorerV3 ${fmt(r.score, 1, '')} · ${gs.label}` : `월간 시세 ${esc(r.quality.month || '미상')}`}</strong>
           </summary>
           <div class="macro-details-body">${macroSectionInner}</div>
         </details>`
      : macroSectionInner;

    this.stopRoadview();
    content.innerHTML = isComplexFocused ? this.complexSections({ ...parts, macro: macroWrapped }) : macroWrapped;
    if (isComplexFocused) this.bindSections(content);

    this.bindScenario(content);
    this.mountOfficial();
    const valHost = document.getElementById('valuation-host');
    if (valHost) this.bindRetry(valHost);

    const benchHost = document.getElementById('complex-benchmark-host');
    if (benchHost) this.bindPeerClicks(benchHost);

    const nbHost = document.getElementById('nearby-analysis-host');
    if (nbHost) this.bindAmenityClicks(nbHost);

    this.bindRegionDrawerLinks(content, r.region);
    this.mountRoadview();
    if (animateChart) content.scrollTop = 0;

    const renderChartSafe = () => {
      const canvas = document.getElementById('detail-price-chart') as HTMLCanvasElement | null;
      if (canvas && r.monthlyHistory.length) {
        if (animateChart) {
          requestAnimationFrame(() => renderPriceTrendChart(canvas, r.monthlyHistory, gs.color, isDark));
        } else {
          renderPriceTrendChart(canvas, r.monthlyHistory, gs.color, isDark);
        }
      }
    };
    const macroEl = content.querySelector<HTMLDetailsElement>('.macro-details:not(#score-history)');
    if (macroEl) {
      macroEl.addEventListener('toggle', () => {
        if (macroEl.open) renderChartSafe();
      });
    } else {
      renderChartSafe();
    }
  }

  private bindEvents(): void {
    // Explicit 1-click Dark / Light toggle
    this.darkLightBtn.addEventListener('click', () => {
      this.applyMood(this.mood === 'night' ? 'day' : 'night');
    });

    // Camera presets
    document.querySelectorAll<HTMLButtonElement>('#preset-group .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.preset!;
        document.querySelectorAll('#preset-group .pill').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (presetId === 'metro' || presetId === 'korea') {
          this.applyRegionFilter(null, null, false);
        }
        this.mapApp.flyToPreset(presetId);
      });
    });

    // Time-of-day solar moods
    document.querySelectorAll<HTMLButtonElement>('#mood-group .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.applyMood(btn.dataset.mood as TimeOfDay);
      });
    });

    // Sun azimuth slider
    const sunSlider = document.getElementById('sun-slider') as HTMLInputElement;
    sunSlider.addEventListener('input', () => {
      const az = Number(sunSlider.value);
      document.getElementById('sun-val')!.textContent = `${az}°`;
      this.mapApp.setSunAzimuth(az);
    });

    // Building color mode
    document.querySelectorAll<HTMLButtonElement>('#color-mode-row .layer-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.bcolor as BuildingColorMode;
        this.buildingColorMode = mode;
        document.querySelectorAll('#color-mode-row .layer-chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.mapApp.setBuildingColorMode(mode);
        this.renderLegend();
      });
    });

    // Orbit toggle
    const orbitBtn = document.getElementById('btn-orbit')!;
    orbitBtn.addEventListener('click', () => {
      this.toggles.orbit = !this.toggles.orbit;
      orbitBtn.setAttribute('aria-pressed', String(this.toggles.orbit));
      this.mapApp.setOrbit(this.toggles.orbit);
    });
    window.addEventListener('kre:orbit-stopped', () => {
      this.toggles.orbit = false;
      orbitBtn.setAttribute('aria-pressed', 'false');
    });

    // Panel open/close
    document.getElementById('btn-panel-close')!.addEventListener('click', () => this.setPanelOpen(false));
    this.panelToggleBtn.addEventListener('click', () => this.setPanelOpen(true));

    // Left tabs
    document.querySelectorAll<HTMLButtonElement>('#panel-tabs .tab-item').forEach((tab) => {
      tab.addEventListener('click', () => this.setTab(tab.dataset.tab as PanelTab));
    });

    // Metric mini pills
    document.querySelectorAll<HTMLButtonElement>('#metric-bar .chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#metric-bar .chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.scoreHistoryOpen = false;
        this.currentMetric = btn.dataset.metric as MetricKey;
        this.mapApp.setMetric(this.currentMetric);
        this.renderScoreState();
        this.renderRegionList();
        this.renderLegend();
      });
    });

    document.getElementById('btn-score-history')!.addEventListener('click', () => {
      this.scoreHistoryOpen = !this.scoreHistoryOpen;
      this.renderScoreState();
      this.renderRegionList();
    });
    document.querySelectorAll<HTMLButtonElement>('#cyk-views .chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cykView = btn.dataset.cyk as typeof this.cykView;
        this.cykLimit = 30;
        document.querySelectorAll<HTMLElement>('#cyk-views .chip').forEach((c) => {
          c.classList.toggle('active', c === btn);
          c.setAttribute('aria-pressed', String(c === btn));
        });
        this.renderCheongyakList();
      });
    });
    document.getElementById('cyk-search')!.addEventListener('input', (e) => {
      this.cykQuery = (e.target as HTMLInputElement).value;
      this.cykLimit = 30;
      this.renderCheongyakList();
    });
    document.getElementById('btn-drawer-peek')!.addEventListener('click', () => this.setDrawerPeek(!document.body.classList.contains('drawer-peek')));

    // 가격·면적·세대수 조건
    let filterTimer = 0;
    document.querySelectorAll<HTMLInputElement>('[data-af]').forEach((el) => el.addEventListener('input', () => { this.aptFilter[el.dataset.af!] = el.value; window.clearTimeout(filterTimer); filterTimer = window.setTimeout(() => this.setFilter({}), 150); }));
    document.querySelectorAll<HTMLElement>('[data-af-area]').forEach((b) => b.addEventListener('click', () => { const [areaMin, areaMax] = b.getAttribute('aria-pressed') === 'true' ? ['', ''] : b.dataset.afArea!.split(','); this.setFilter({ areaMin, areaMax }); }));

    // 수도권 apartment search, province filter & sort
    const aptSearchInput = document.getElementById('apt-search') as HTMLInputElement | null;
    if (aptSearchInput) {
      let debounceTimer: number | null = null;
      aptSearchInput.addEventListener('input', () => {
        if (debounceTimer) window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          this.aptSearchQuery = aptSearchInput.value;
          this.renderComplexList();
        }, 90);
      });
      aptSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const val = aptSearchInput.value.trim();
          if (!val) {
            this.openGlobalSearch('');
            return;
          }
          const top = this.searchEngine.search(val, 'apt', 1).items[0];
          if (top) this.selectGlobalSearchItem(top);
          else this.openGlobalSearch(val);
        }
      });
    }
    document.querySelectorAll<HTMLButtonElement>('#apt-prov-chips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#apt-prov-chips .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        this.aptProvFilter = chip.dataset.prov || 'all';
        if (this.aptRegionFilter) {
          this.aptRegionFilter = null;
          this.aptDongFilter = null;
          this.mapApp.setAptRegionHighlight(null, null);
        }
        this.renderComplexList();
      });
    });
    document.querySelectorAll<HTMLButtonElement>('#apt-sort-chips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#apt-sort-chips .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        this.aptSort = (chip.dataset.sort as AptSort) || 'trades';
        this.aptSortExplicit = true;
        document.querySelectorAll<HTMLButtonElement>('#apt-sort-chips .chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
        this.renderComplexList();
      });
    });

    document.querySelectorAll<HTMLButtonElement>('#apt-order [data-direction]').forEach((btn) => btn.addEventListener('click', () => {
      this.aptDirection = btn.dataset.direction as Direction;
      this.aptSortExplicit = true;
      this.renderComplexList();
    }));
    document.querySelectorAll<HTMLButtonElement>('#region-order [data-direction]').forEach((btn) => btn.addEventListener('click', () => {
      this.regionDirection = btn.dataset.direction as Direction;
      this.renderRegionList();
    }));

    // Search & grade filter
    const searchInput = document.getElementById('region-search') as HTMLInputElement;
    searchInput.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      this.renderRegionList();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = searchInput.value.trim();
        const top = this.searchEngine.search(val, 'region', 1).items[0];
        if (top) this.selectGlobalSearchItem(top);
        else this.openGlobalSearch(val);
      }
    });
    document.querySelectorAll<HTMLButtonElement>('#grade-chips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#grade-chips .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        this.gradeFilter = chip.dataset.grade!;
        this.mapApp.setGradeFilter(this.gradeFilter);
        this.renderRegionList();
      });
    });

    // Global unified search (desktop + mobile)
    document.getElementById('global-search-trigger')?.addEventListener('click', () => this.openGlobalSearch());
    document.getElementById('mobile-search-trigger')?.addEventListener('click', () => this.openGlobalSearch());
    document.getElementById('gs-backdrop')?.addEventListener('click', () => this.closeGlobalSearch());
    document.getElementById('gs-close')?.addEventListener('click', () => this.closeGlobalSearch());
    this.gsClearBtn.addEventListener('click', () => {
      this.gsQuery = '';
      this.gsInputEl.value = '';
      this.gsActiveIdx = 0;
      this.renderGlobalSearch();
      this.gsInputEl.focus();
    });
    this.gsInputEl.addEventListener('input', () => {
      this.gsQuery = this.gsInputEl.value;
      this.gsActiveIdx = 0;
      this.renderGlobalSearch();
    });
    this.gsInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.gsResults.length) {
          this.gsActiveIdx = (this.gsActiveIdx + 1) % this.gsResults.length;
          this.syncGsActiveClass();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.gsResults.length) {
          this.gsActiveIdx = (this.gsActiveIdx - 1 + this.gsResults.length) % this.gsResults.length;
          this.syncGsActiveClass();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = this.gsResults[this.gsActiveIdx] || this.gsResults[0];
        if (item) this.selectGlobalSearchItem(item);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.closeGlobalSearch();
      }
    });
    document.querySelectorAll<HTMLButtonElement>('#gs-cat-tabs .gs-cat').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.gsCategory = (btn.dataset.cat as SearchCategory) || 'all';
        this.gsActiveIdx = 0;
        this.renderGlobalSearch();
        this.gsInputEl.focus();
      });
    });

    const drawer = document.getElementById('drawer-content')!;
    drawer.addEventListener('scroll', () => this.markSection(), { passive: true });
    for (const ev of ['wheel', 'touchmove', 'keydown']) drawer.addEventListener(ev, () => (this.goal = ''), { passive: true });
    for (const [btn, pop] of [['btn-map-settings', 'map-settings'], ['source-pill', 'source-detail']]) document.getElementById(btn)!.addEventListener('click', () => this.togglePop(btn, pop));
    document.getElementById('btn-poi-all')!.addEventListener('click', () => {
      this.setAmenityFilter('all');
      // 누른 단추가 사라지므로 초점을 같은 뜻의 단추로 옮긴다
      const chip = document.querySelector<HTMLElement>('[data-am-filter="all"]');
      (chip?.offsetParent ? chip : document.getElementById('btn-return-picked'))?.focus({ preventScroll: true });
    });
    document.querySelectorAll('[data-pop-close]').forEach((b) => b.addEventListener('click', () => this.closePop(true)));
    document.addEventListener('pointerdown', (e) => { const t = e.target as Element; if (this.pop && !t.closest?.(`#${this.pop[1]}, #${this.pop[0]}`)) this.closePop(false); });

    // Layer toggles
    document.querySelectorAll<HTMLButtonElement>('.layer-footer .layer-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.layer as keyof LayerToggles;
        this.toggles[key] = !this.toggles[key];
        btn.classList.toggle('active', this.toggles[key]);
        btn.setAttribute('aria-pressed', String(this.toggles[key]));
        this.mapApp.setToggles({ [key]: this.toggles[key] });
        this.renderLegend();
      });
    });

    // Simulator presets
    document.getElementById('sim-default')!.addEventListener('click', () => this.applySimPreset({}));
    document.getElementById('sim-ml')!.addEventListener('click', () => {
      const mlPreset: Record<string, number> = {};
      for (const f of SIMULATOR_FACTORS) {
        const row = this.state.weights.find((w) => w.factor_name === f.key);
        if (row && row.default_weight > 0) {
          mlPreset[f.key] = Math.round(Math.min(2.8, Math.max(0.2, row.optimized_weight / row.default_weight)) * 10) / 10;
        }
      }
      this.applySimPreset(mlPreset);
    });
    document.getElementById('sim-gap')!.addEventListener('click', () => {
      this.applySimPreset({ 전세가율: 2.5, 개발호재: 1.4, 가격모멘텀: 0.7, KB수급지수: 1.1, 학군: 0.8, 지역계층: 0.7 });
    });
    document.getElementById('sim-dev')!.addEventListener('click', () => {
      this.applySimPreset({ 개발호재: 2.6, KB수급지수: 1.5, 지역계층: 1.5, 가격모멘텀: 1.1, 전세가율: 0.6, 학군: 0.9 });
    });

    document.getElementById('btn-return-picked')!.addEventListener('click', () => this.mapApp.returnToPicked());

    // Drawer close + Global keyboard shortcuts
    document.getElementById('btn-drawer-close')!.addEventListener('click', () => {
      this.mapApp.selectRegion(null, false);
    });
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      const inEditable = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (this.gsOpen) this.closeGlobalSearch();
        else this.openGlobalSearch();
        return;
      }
      if (e.key === '/' && !inEditable && !this.gsOpen) {
        e.preventDefault();
        this.openGlobalSearch();
        return;
      }
      if (e.altKey && e.code === 'KeyS' && !inEditable && !this.gsOpen) {
        if (this.mapApp.returnToPicked()) e.preventDefault();
        return;
      }
      if (e.key === 'Escape') {
        if (this.pop) {
          this.closePop(true);
        } else if (this.gsOpen) {
          this.closeGlobalSearch();
        } else if (this.selectedRegion || this.selectedBuilding || this.unscoredRegionName || this.selectedDev) {
          this.mapApp.selectRegion(null, false);
        }
      }
    });
  }
}
