import { renderFactorRadarSvg, renderPriceTrendChart } from './charts';
import { analyzeComplexBenchmark } from './complexAnalytics';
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
  fetchLiveRegionDetail,
  formatMetricValue,
  getMetricNormalized,
} from './data';
import {
  forwardGeocodeComplex,
  reverseGeocodeBuilding,
  type AmenityCategory,
  type NearbyAmenity,
  type NearbyAnalysis,
  type ReverseGeocodeResult,
} from './geoAnalysis';
import { evaluateComplex } from './valuation';
import {
  buildKakaoMapUrl,
  buildKakaoRoadviewUrl,
  buildNaverMapUrl,
  isKakaoRoadviewConfigured,
  mountKakaoRoadview,
} from './roadview';
import {
  UnifiedSearchEngine,
  type SearchCategory,
  type UnifiedSearchItem,
} from './searchEngine';
import type { BuildingHoverInfo, MapApp, PickedBuildingContext } from './mapApp';
import type {
  BuildingColorMode,
  CheongyakItem,
  DevelopmentProject,
  DistrictReport,
  EnrichedRegion,
  FlagshipComplex,
  GradeKey,
  LayerToggles,
  MetricKey,
  RealAptComplex,
  TimeOfDay,
  WeightRow,
} from './types';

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
  sourceMode: 'live' | 'hybrid' | 'snapshot';
  fetchedAt: string;
}

export class MapUI {
  private mapApp: MapApp;
  private state: UIState;
  private currentMetric: MetricKey = 'score';
  private gradeFilter = 'all';
  private searchQuery = '';
  private aptSearchQuery = '';
  private aptProvFilter = 'all';
  private aptRegionFilter: string | null = null;
  private aptDongFilter: string | null = null;
  private unscoredRegionName: string | null = null;
  private aptSort: 'trades' | 'price' | 'jeonse' | 'year' = 'trades';
  private regionAptSort: 'trades' | 'price' | 'jeonse' = 'trades';
  private aptCountByRegion = new Map<string, number>();
  private selectedRegion: EnrichedRegion | null = null;
  private selectedComplex: FlagshipComplex | null = null;
  private selectedRealApt: RealAptComplex | null = null;
  private selectedBuilding: PickedBuildingContext | null = null;
  private selectedBuildingMeta: ReverseGeocodeResult | null = null;
  private activeAnalysis: NearbyAnalysis | null = null;
  private amenityFilter: AmenityCategory | 'all' = 'all';
  private fvAreaSqm: number | null = null;
  private fvRatePct = 3.8;
  private fvAskingEok: number | null = null;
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

  private searchEngine: UnifiedSearchEngine;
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

  constructor(mapApp: MapApp, state: UIState) {
    this.mapApp = mapApp;
    this.state = state;
    for (const f of SIMULATOR_FACTORS) this.multipliers[f.key] = 1.0;
    for (const a of state.sudogwonApts) {
      this.aptCountByRegion.set(a.region, (this.aptCountByRegion.get(a.region) || 0) + 1);
    }
    this.searchEngine = new UnifiedSearchEngine({
      regions: state.regions,
      complexes: state.complexes,
      sudogwonApts: state.sudogwonApts,
      development: state.development,
      cheongyak: state.cheongyak,
    });
    this.gsRecent = this.loadRecentSearches();

    this.renderSourcePill();
    this.renderKPIs();
    this.renderComplexList();
    this.renderRegionList();
    this.renderDevList();
    this.renderCheongyakList();
    this.renderSimulator();
    this.renderLegend();
    this.syncThemeButton();
    this.bindEvents();

    if (window.innerWidth <= 820) this.setPanelOpen(false);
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
    if (this.selectedRegion || this.selectedRealApt || this.selectedBuilding) {
      this.renderCurrentDrawer(false);
    }
  }

  private renderSourcePill(): void {
    const pill = document.getElementById('source-pill')!;
    if (this.state.sourceMode === 'live') {
      pill.textContent = 'LIVE · CF';
      pill.classList.remove('snapshot');
    } else if (this.state.sourceMode === 'hybrid') {
      pill.textContent = 'HYBRID';
      pill.classList.remove('snapshot');
    } else {
      pill.textContent = 'SNAPSHOT';
      pill.classList.add('snapshot');
    }
  }

  public setZoomMode(_zoom: number, isComplexView: boolean): void {
    if (this.isComplexView === isComplexView) return;
    this.isComplexView = isComplexView;
    const modePill = document.getElementById('mode-pill')!;
    modePill.textContent = isComplexView ? '단지 3D' : '광역 스코어';
    modePill.classList.toggle('macro', !isComplexView);
    this.renderLegend();
  }

  private renderKPIs(): void {
    const regs = this.state.regions;
    const top = regs.reduce((a, b) => (b.score > a.score ? b : a), regs[0]);
    const el = document.getElementById('brand-kpis')!;
    const aptCount = this.state.sudogwonApts.length;
    el.innerHTML = `
      <span>수도권 <strong>${aptCount.toLocaleString('ko-KR')}</strong>단지</span>
      <span class="dot">·</span>
      <span>지역 <strong>${regs.length}</strong></span>
      <span class="dot">·</span>
      <span>최고 <strong>${top ? top.score.toFixed(1) : '—'}</strong></span>
    `;
  }

  private findMatchingRealApt(c: FlagshipComplex): RealAptComplex | null {
    const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
    const target = norm(c.name);
    const exact = this.state.sudogwonApts.find(
      (a) => a.region === c.region && (norm(a.name) === target || norm(a.name).includes(target) || target.includes(norm(a.name)))
    );
    return exact ?? null;
  }

  private setPanelOpen(open: boolean): void {
    this.panelEl.classList.toggle('collapsed', !open);
    this.panelToggleBtn.style.display = open ? 'none' : 'inline-flex';
    this.panelToggleBtn.setAttribute('aria-expanded', String(open));
    if (this.mobileActionBar) {
      this.mobileActionBar.classList.toggle('panel-open', open);
    }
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
      this.selectedRegion = r;
      this.selectedComplex = null;
      this.selectedRealApt = null;
      this.selectedBuilding = null;
      this.unscoredRegionName = r ? null : item.regionName;
      this.applyRegionFilter(item.regionName, item.dongName, window.innerWidth > 820);
      const dongApts = this.getRegionApts(item.regionName, item.dongName);
      if (dongApts.length) this.mapApp.flyToPoints(dongApts.map((a) => [a.lng, a.lat]), 14.3);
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
      this.selectRealAptWithSnap(item.apt);
    } else if (item.kind === 'dev' || item.kind === 'cyk') {
      if (item.targetRegion) {
        this.mapApp.selectRegion(item.targetRegion, true);
        if (window.innerWidth <= 820) this.setPanelOpen(false);
      } else {
        this.setPanelOpen(true);
        this.setTab(item.kind === 'dev' ? 'dev' : 'cyk');
      }
    }
  }

  private shortRegionLabel(regionName: string): string {
    return regionName.replace(/^(서울특별시|경기도|인천광역시)\s*/, '');
  }

  private setTab(key: 'complex' | 'ranking' | 'dev' | 'cyk' | 'sim'): void {
    const rankingControls = document.getElementById('ranking-controls')!;
    document.querySelectorAll<HTMLButtonElement>('#panel-tabs .tab-item').forEach((t) => {
      const active = t.dataset.tab === key;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.pane').forEach((p) => p.classList.add('hidden'));
    document.getElementById(`pane-${key}`)?.classList.remove('hidden');
    rankingControls.classList.toggle('hidden', key !== 'ranking');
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
    return this.state.sudogwonApts.filter((a) => {
      if (a.region !== regionName) return false;
      if (dongName && a.dong !== dongName) return false;
      return true;
    });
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

  private findAptByNameInRegion(regionName: string, aptName: string): RealAptComplex | null {
    const norm = (s: string) => s.replace(/[\s()\-_.·]/g, '').toLowerCase();
    const target = norm(aptName);
    if (!target) return null;
    return (
      this.state.sudogwonApts.find(
        (a) => a.region === regionName && (norm(a.name) === target || norm(a.name).includes(target) || target.includes(norm(a.name)))
      ) ?? null
    );
  }

  private selectRealAptWithSnap(apt: RealAptComplex): void {
    this.mapApp.selectRealApt(apt, true);
    if (window.innerWidth <= 820) this.setPanelOpen(false);
    forwardGeocodeComplex(apt.region, apt.dong, apt.name, apt.lat, apt.lng).then((hit) => {
      if (!hit || this.selectedRealApt?.id !== apt.id) return;
      const analysis = this.mapApp.recenterAnalysis(hit.lng, hit.lat, true);
      this.updateNearbyAnalysis(analysis);
    });
  }

  private renderComplexList(): void {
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
      if (matchingFlagships.length > 0 && !q) {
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

    const filtered = this.state.sudogwonApts.filter((a) => {
      if (this.aptRegionFilter && a.region !== this.aptRegionFilter) return false;
      if (this.aptDongFilter && a.dong !== this.aptDongFilter) return false;
      if (this.aptProvFilter !== 'all' && !a.region.startsWith(this.aptProvFilter)) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.dong.toLowerCase().includes(q) ||
        a.region.toLowerCase().includes(q)
      );
    });

    filtered.sort((a, b) => {
      if (this.aptSort === 'price') return (b.latestPrice || b.avgPrice) - (a.latestPrice || a.avgPrice);
      if (this.aptSort === 'jeonse') return b.jeonseRate - a.jeonseRate;
      if (this.aptSort === 'year') return b.buildYear - a.buildYear;
      return b.tradeCount - a.tradeCount;
    });

    const shown = filtered.slice(0, 80);
    if (countEl) {
      const total = this.state.sudogwonApts.length.toLocaleString('ko-KR');
      const matched = filtered.length.toLocaleString('ko-KR');
      const scope = this.aptRegionFilter ? `${esc(this.shortRegionLabel(this.aptRegionFilter))} 단지` : '검색결과';
      countEl.innerHTML = `<span>${scope} <strong>${matched}</strong> / ${total}단지</span><span>상위 ${shown.length}개</span>`;
    }

    if (!shown.length) {
      host.innerHTML = `<div style="padding:22px 10px;text-align:center;color:var(--text-muted);font-size:12px;">일치하는 수도권 단지가 없습니다.${this.aptRegionFilter ? '<br/><button type="button" class="mini-btn" id="empty-clear-reg" style="margin-top:8px">지역 필터 해제</button>' : ''}</div>`;
      host.querySelector('#empty-clear-reg')?.addEventListener('click', () => {
        this.applyRegionFilter(null, null, false);
      });
      return;
    }

    host.innerHTML = shown
      .map((a) => {
        const isSel = this.selectedRealApt?.id === a.id;
        const shortReg = this.shortRegionLabel(a.region);
        const p = a.latestPrice > 0 ? a.latestPrice : a.avgPrice;
        const yr = a.buildYear > 1950 ? `${a.buildYear}년` : '연식미상';
        const jr = a.jeonseRate > 0 ? ` · 전세 ${a.jeonseRate.toFixed(0)}%` : '';
        return `
          <div class="mini-card complex-card ${isSel ? 'selected' : ''}" data-apt-id="${esc(a.id)}" role="button" tabindex="0">
            <div class="mc-top">
              <div style="min-width:0">
                <div class="mc-region">${esc(shortReg)} ${esc(a.dong)} · ${yr}</div>
                <div class="mc-title">${esc(a.name)}</div>
              </div>
              <span class="mc-tag">${a.tradeCount}건</span>
            </div>
            <div class="mc-meta">
              <span>${a.latestArea.toFixed(0)}㎡${jr}</span>
              <strong style="color:var(--accent)">${p > 0 ? `${p.toFixed(1)}억` : '—'}</strong>
            </div>
          </div>`;
      })
      .join('');

    const byId = new Map(shown.map((x) => [x.id, x]));
    host.querySelectorAll<HTMLElement>('.complex-card').forEach((el) => {
      const go = () => {
        const apt = byId.get(el.dataset.aptId!);
        if (!apt) return;
        this.selectRealAptWithSnap(apt);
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

  private renderRegionList(): void {
    const host = document.getElementById('region-list')!;
    const q = this.searchQuery.trim().toLowerCase();
    const filtered = this.state.regions
      .filter((r) => {
        if (this.gradeFilter !== 'all' && r.gradeKey !== this.gradeFilter) return false;
        if (!q) return true;
        return r.region.toLowerCase().includes(q) || r.shortName.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        if (this.currentMetric === 'score') return b.score - a.score;
        if (this.currentMetric === 'price') return b.avgPrice - a.avgPrice;
        if (this.currentMetric === 'jeonse') return b.jeonseRate - a.jeonseRate;
        if (this.currentMetric === 'momentum') return b.momentumPct - a.momentumPct;
        if (this.currentMetric === 'volume') return b.tradeCount - a.tradeCount;
        return b.devImpactSum - a.devImpactSum;
      });

    if (!filtered.length) {
      host.innerHTML = `<div style="padding:28px 12px;text-align:center;color:var(--text-muted);font-size:12px;">조건에 맞는 지역이 없습니다.</div>`;
      return;
    }

    const bounds = computeMetricBounds(this.state.regions, this.currentMetric);
    host.innerHTML = filtered
      .map((r, idx) => {
        const gs = GRADE_STYLES[r.gradeKey];
        const norm = getMetricNormalized(r, this.currentMetric, bounds);
        const metricColor = colorForMetric(r, this.currentMetric, norm, GRADE_COLORS);
        const isSel = !this.selectedComplex && !this.selectedBuilding && this.selectedRegion?.region === r.region;
        const aptCnt = this.aptCountByRegion.get(r.region) || 0;
        const deltaHtml =
          Math.abs(r.scoreDelta) >= 0.1
            ? `<span class="r-delta ${r.scoreDelta > 0 ? 'pos' : 'neg'}">${r.scoreDelta > 0 ? '+' : ''}${r.scoreDelta.toFixed(1)}</span>`
            : '';

        return `
          <button class="region-row ${isSel ? 'selected' : ''}" data-region="${esc(r.region)}">
            <div class="r-left">
              <span class="r-rank ${idx < 3 ? 'top' : ''}">${idx + 1}</span>
              <div class="r-names">
                <div class="r-name">${esc(r.shortName)}${aptCnt > 0 ? `<small class="r-apt-cnt">${aptCnt}단지</small>` : ''}</div>
                <div class="r-sub">${esc(r.province)} · ${r.avgPrice > 0 ? `${r.avgPrice.toFixed(1)}억` : '—'} · 전세 ${r.jeonseRate > 0 ? `${r.jeonseRate.toFixed(0)}%` : '—'}</div>
              </div>
            </div>
            <div class="r-right">
              <span class="r-metric" style="color:${metricColor}">${formatMetricValue(r, this.currentMetric)}</span>
              <div style="display:flex;align-items:center;gap:4px;">
                ${deltaHtml}
                <span class="r-badge" style="color:${gs.color};background:${gs.bg};border-color:${gs.border}">${gs.short}</span>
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

  private renderDevList(): void {
    const host = document.getElementById('dev-list')!;
    const sorted = [...this.state.development].sort(
      (a, b) => (b.impact_score || 0) - (a.impact_score || 0)
    );
    host.innerHTML = sorted
      .slice(0, 60)
      .map((d) => {
        const target = this.findRegionNameMatch(d.region);
        return `
          <div class="mini-card ${target ? '' : 'disabled'}" data-jump-region="${target ? esc(target) : ''}">
            <div class="mc-top">
              <div style="min-width:0">
                <div class="mc-region">${esc(d.region)}</div>
                <div class="mc-title">${esc(d.project_name)}</div>
              </div>
              <span class="mc-tag">${esc(DEV_TYPE_LABEL[d.project_type] || d.project_type || '기타')}</span>
            </div>
            <div class="mc-meta">
              <span>${esc(DEV_STATUS_LABEL[d.status] || d.status || '—')} · ${esc(d.expected_completion || '미정')}</span>
              <span style="color:#f59e0b;font-weight:700">영향도 ${d.impact_score}/5</span>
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

  private renderCheongyakList(): void {
    const host = document.getElementById('cyk-list')!;
    host.innerHTML = this.state.cheongyak
      .slice(0, 50)
      .map((c) => {
        const target = this.findRegionNameMatch(c.region);
        const comp = c.total_competition ? `${Number(c.total_competition).toFixed(1)}:1` : '접수/집계중';
        return `
          <div class="mini-card ${target ? '' : 'disabled'}" data-jump-region="${target ? esc(target) : ''}">
            <div class="mc-top">
              <div style="min-width:0">
                <div class="mc-region">${esc(c.region)}</div>
                <div class="mc-title">${esc(c.pblanc_name)}</div>
              </div>
              <span class="mc-tag">${Number(c.total_supply || 0).toLocaleString('ko-KR')}세대</span>
            </div>
            <div class="mc-meta">
              <span>${esc(c.pblanc_start || '—')} ~ ${esc((c.pblanc_end || '').slice(5))}</span>
              <span>경쟁률 ${esc(comp)}</span>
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
        titleEl.textContent = '실제 건물 높이 (m)';
        bodyEl.innerHTML = `
          <div class="legend-grad" style="background:linear-gradient(90deg,#38bdf8,#10e8a5,#facc15,#ff4d6d)"></div>
          <div class="legend-minmax"><span>저층</span><span>60m</span><span>110m+</span></div>`;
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
          </div>`;
      }
      gtxEl.style.display = 'none';
      return;
    }

    const meta = METRIC_META[this.currentMetric];
    titleEl.textContent = `${meta.label} (${this.currentMetric === 'score' ? '등급 컬러' : meta.unit})`;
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
        <div class="legend-minmax"><span>${bounds.min.toFixed(1)}${meta.unit}</span><span>${bounds.max.toFixed(1)}${meta.unit}</span></div>`;
    }
    gtxEl.style.display = this.toggles.gtxArcs ? 'flex' : 'none';
  }

  public showHoverTooltip(r: EnrichedRegion | null, x: number, y: number): void {
    if (!r) {
      this.tooltipEl.classList.remove('show');
      return;
    }
    const gs = GRADE_STYLES[r.gradeKey];
    const momSign = r.momentumPct > 0 ? '+' : '';
    this.tooltipEl.innerHTML = `
      <div class="tt-name">${esc(r.region)}</div>
      <div class="tt-sub" style="color:${gs.color}">#${r.rank} · ${gs.emoji} ${gs.label} (${r.score.toFixed(1)}점)</div>
      <div class="tt-grid">
        <span class="tt-k">평균 매매가</span><span class="tt-v">${r.avgPrice > 0 ? `${r.avgPrice.toFixed(2)}억` : '—'}</span>
        <span class="tt-k">전세가율</span><span class="tt-v">${r.jeonseRate > 0 ? `${r.jeonseRate.toFixed(1)}%` : '—'}</span>
        <span class="tt-k">가격모멘텀</span><span class="tt-v">${momSign}${r.momentumPct.toFixed(1)}%</span>
        <span class="tt-k">월 거래량</span><span class="tt-v">${Math.round(r.tradeCount).toLocaleString('ko-KR')}건</span>
      </div>`;
    this.positionTooltip(x, y);
  }

  public showBuildingTooltip(info: BuildingHoverInfo | null, x: number, y: number): void {
    if (!info) {
      this.tooltipEl.classList.remove('show');
      return;
    }
    const r = info.region;
    this.tooltipEl.innerHTML = `
      <div class="tt-name">실제 3D 건축물 (클릭해 분석)</div>
      <div class="tt-sub" style="color:var(--accent)">${r ? esc(r.region) : '대한민국 건축물'}</div>
      <div class="tt-grid">
        <span class="tt-k">건물 높이</span><span class="tt-v">${info.heightMeters}m</span>
        <span class="tt-k">추정 층수</span><span class="tt-v">약 ${info.estFloors}층</span>
        ${r ? `<span class="tt-k">구 평균 매매</span><span class="tt-v">${r.avgPrice > 0 ? `${r.avgPrice.toFixed(1)}억` : '—'}</span>` : ''}
        ${r ? `<span class="tt-k">주변 학교</span><span class="tt-v">클릭해 확인</span>` : ''}
      </div>`;
    this.positionTooltip(x, y);
  }

  public showRealAptTooltip(apt: RealAptComplex | null, x: number, y: number): void {
    if (!apt) {
      this.tooltipEl.classList.remove('show');
      return;
    }
    const shortReg = apt.region.replace(/^(서울특별시|경기도|인천광역시)\s*/, '');
    this.tooltipEl.innerHTML = `
      <div class="tt-name">${esc(apt.name)}</div>
      <div class="tt-sub" style="color:var(--accent)">${esc(shortReg)} ${esc(apt.dong)}${apt.buildYear > 1950 ? ` · ${apt.buildYear}년` : ''}</div>
      <div class="tt-grid">
        <span class="tt-k">최근 실거래</span><span class="tt-v">${apt.latestPrice > 0 ? `${apt.latestPrice.toFixed(2)}억 (${apt.latestArea.toFixed(0)}㎡)` : '—'}</span>
        <span class="tt-k">평균(2024+)</span><span class="tt-v">${apt.avgPrice > 0 ? `${apt.avgPrice.toFixed(2)}억` : '—'}</span>
        <span class="tt-k">전세가율</span><span class="tt-v">${apt.jeonseRate > 0 ? `${apt.jeonseRate.toFixed(1)}%` : '—'}</span>
        <span class="tt-k">누적 거래량</span><span class="tt-v">${apt.tradeCount.toLocaleString('ko-KR')}건</span>
      </div>`;
    this.positionTooltip(x, y);
  }

  private positionTooltip(x: number, y: number): void {
    const pad = 16;
    const tx = Math.min(window.innerWidth - 215, Math.max(12, x + pad));
    const ty = Math.min(window.innerHeight - 150, Math.max(12, y - 12));
    this.tooltipEl.style.left = `${tx}px`;
    this.tooltipEl.style.top = `${ty}px`;
    this.tooltipEl.classList.add('show');
  }

  public updateNearbyAnalysis(analysis: NearbyAnalysis): void {
    this.activeAnalysis = analysis;
    const host = document.getElementById('nearby-analysis-host');
    if (host) {
      host.innerHTML = this.renderNearbyHtml(analysis);
      this.bindAmenityClicks(host);
    }
    const valHost = document.getElementById('valuation-host');
    if (valHost && (this.selectedComplex || this.selectedRealApt || this.selectedBuilding)) {
      valHost.innerHTML = this.renderValuationHtml(analysis);
      this.bindValuationEvents(valHost);
    }
    const benchHost = document.getElementById('complex-benchmark-host');
    if (benchHost && this.selectedRealApt) {
      benchHost.innerHTML = this.renderComplexBenchmarkHtml(this.selectedRealApt, analysis);
      this.bindPeerClicks(benchHost);
    }
  }

  public openComplexDrawer(c: FlagshipComplex | null, analysis: NearbyAnalysis | null): void {
    this.selectedComplex = c;
    this.selectedRealApt = c ? this.findMatchingRealApt(c) : null;
    this.selectedBuilding = null;
    this.selectedBuildingMeta = null;
    this.unscoredRegionName = null;
    this.activeAnalysis = analysis;
    this.fvAskingEok = null;
    this.fvAreaSqm = null;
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
    this.selectedRealApt = apt;
    this.selectedComplex = null;
    this.selectedBuilding = null;
    this.selectedBuildingMeta = null;
    this.unscoredRegionName = null;
    this.activeAnalysis = analysis;
    this.fvAskingEok = null;
    this.fvAreaSqm = null;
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
    this.selectedBuilding = ctx;
    this.selectedComplex = null;
    this.selectedRealApt = null;
    this.selectedBuildingMeta = null;
    this.unscoredRegionName = null;
    this.selectedRegion = ctx.region;
    this.activeAnalysis = ctx.analysis;
    this.fvAskingEok = null;
    this.fvAreaSqm = null;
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
        this.bindValuationEvents(valHost);
      }
    });
  }

  public openUnscoredRegionDrawer(regionName: string): void {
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
      this.drawerEl.classList.remove('open');
      this.drawerEl.setAttribute('aria-hidden', 'true');
      return;
    }
    this.applyRegionFilter(r.region, null, true);
    this.renderRegionList();
    document.body.classList.add('drawer-open');
    this.drawerEl.classList.add('open');
    this.drawerEl.setAttribute('aria-hidden', 'false');
    this.renderCurrentDrawer(true);

    if (this.state.sourceMode !== 'snapshot') {
      fetchLiveRegionDetail(r.region).then((live) => {
        if (!live || this.selectedRegion?.region !== r.region) return;
        if (live.monthly.length) r.monthlyHistory = live.monthly;
        if (live.development.length) r.devProjects = live.development;
        if (live.cheongyak.length) r.cheongyakItems = live.cheongyak;
        const canvas = document.getElementById('detail-price-chart') as HTMLCanvasElement | null;
        if (canvas && live.monthly.length) {
          renderPriceTrendChart(canvas, live.monthly, GRADE_STYLES[r.gradeKey].color, this.mood === 'night');
        }
      });
    }
  }

  private renderNearbyHtml(analysis: NearbyAnalysis): string {
    const s = analysis.scores;
    const scoreItems = [
      { label: '교통·역세권', val: s.transit, col: '#6366f1' },
      { label: '학군·학교', val: s.school, col: '#10b981' },
      { label: '직주근접', val: s.job, col: '#eab308' },
      { label: '상권·생활', val: s.retail, col: '#f97316' },
      { label: '공원·녹지', val: s.park, col: '#22c55e' },
      { label: '병원·의료', val: s.hospital, col: '#f43f5e' },
    ];

    const badgesHtml = analysis.badges.length
      ? analysis.badges.map((b) => `<span class="nb-badge ${b.cls}">${b.icon} ${esc(b.label)}</span>`).join('')
      : `<span class="nb-badge neutral">반경 1.2km 입지 분석</span>`;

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

    const filters: { key: AmenityCategory | 'all'; label: string; count: number }[] = [
      {
        key: 'all',
        label: '전체',
        count:
          analysis.stations.length +
          analysis.schools.length +
          analysis.parks.length +
          analysis.retail.length +
          analysis.hospitals.length +
          analysis.culture.length,
      },
      { key: 'rail', label: '지하철', count: analysis.stations.length },
      { key: 'school', label: '학교', count: analysis.schools.length },
      { key: 'park', label: '공원', count: analysis.parks.length },
      { key: 'retail', label: '상권', count: analysis.retail.length },
      { key: 'hospital', label: '병원', count: analysis.hospitals.length },
      { key: 'culture', label: '문화', count: analysis.culture.length },
    ];

    const filterRowHtml = `<div class="am-filter-row">${filters
      .map(
        (fl) =>
          `<button class="am-fchip ${this.amenityFilter === fl.key ? 'active' : ''}" data-am-filter="${fl.key}">${fl.label} ${fl.count}</button>`
      )
      .join('')}</div>`;

    let rows: NearbyAmenity[] = [];
    if (this.amenityFilter === 'all') {
      rows = [
        ...analysis.stations.slice(0, 3),
        ...analysis.schools.slice(0, 5),
        ...analysis.hospitals.slice(0, 3),
        ...analysis.parks.slice(0, 3),
        ...analysis.retail.slice(0, 3),
        ...analysis.culture.slice(0, 2),
      ].sort((a, b) => a.distanceM - b.distanceM);
    } else if (this.amenityFilter === 'rail') rows = analysis.stations;
    else if (this.amenityFilter === 'school') rows = analysis.schools;
    else if (this.amenityFilter === 'park') rows = analysis.parks;
    else if (this.amenityFilter === 'retail') rows = analysis.retail;
    else if (this.amenityFilter === 'hospital') rows = analysis.hospitals;
    else rows = analysis.culture;

    const listHtml = rows.length
      ? rows
          .map(
            (item) => `
            <button class="amenity-row" data-lng="${item.lng}" data-lat="${item.lat}">
              <span class="am-dot" style="background:${item.color}"></span>
              <span class="am-name">${esc(item.name)}</span>
              <span class="am-lvl" style="color:${item.color}">${esc(item.levelLabel)}</span>
              <span class="am-dist">${item.distanceM}m · ${item.walkMin}분</span>
            </button>`
          )
          .join('')
      : `<div class="am-empty">반경 1.2km 내 해당 시설 데이터가 없거나 타일을 불러오는 중입니다.</div>`;

    return `
      <div class="section-title">
        <span>입지 종합 인텔리전스 (반경 1km)</span>
        <span>${s.total}점 / 100</span>
      </div>
      <div class="loc-score-card">
        <div class="lsc-head">
          <span class="lsc-title">6대 입지 밸런스</span>
          <span class="lsc-total">${s.total}<small>점</small></span>
        </div>
        <div class="lsc-grid">
          ${scoreItems
            .map(
              (it) => `
              <div class="lsc-item">
                <div class="lsc-top"><span>${it.label}</span><strong>${it.val}</strong></div>
                <div class="lsc-bar"><i style="width:${it.val}%;background:${it.col}"></i></div>
              </div>`
            )
            .join('')}
        </div>
      </div>
      <div class="nb-badges">${badgesHtml}</div>
      ${jobsHtml}
      ${filterRowHtml}
      <div class="amenity-list">${listHtml}</div>
    `;
  }

  private bindAmenityClicks(container: HTMLElement): void {
    container.querySelectorAll<HTMLButtonElement>('.amenity-row, .job-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lng = Number(btn.dataset.lng);
        const lat = Number(btn.dataset.lat);
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          this.mapApp.focusAmenity(lng, lat);
        }
      });
    });
    container.querySelectorAll<HTMLButtonElement>('.am-fchip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.amenityFilter = btn.dataset.amFilter as AmenityCategory | 'all';
        this.mapApp.setAnalysisFilter(this.amenityFilter);
        if (this.activeAnalysis) {
          container.innerHTML = this.renderNearbyHtml(this.activeAnalysis);
          this.bindAmenityClicks(container);
        }
      });
    });
  }

  private renderValuationHtml(analysis: NearbyAnalysis): string {
    const r = this.selectedRegion;
    const complex = this.selectedComplex;
    const realApt = this.selectedRealApt;
    const building = this.selectedBuilding;
    const rep = r ? this.state.districtReports[r.region] : undefined;

    const val = evaluateComplex(
      {
        region: r,
        districtReport: rep,
        complex,
        realApt,
        analysis,
        buildingHeightM: building?.heightMeters,
        estFloors: building?.estFloors,
        dongName: realApt?.dong || this.selectedBuildingMeta?.dong,
      },
      {
        targetAreaSqm: this.fvAreaSqm,
        interestRatePct: this.fvRatePct,
        askingPriceEok: this.fvAskingEok,
      }
    );

    const fv = val.fairValue;
    const confCls = fv.confidence === 'high' ? 'high' : fv.confidence === 'medium' ? 'mid' : 'low';
    const verdictHtml = fv.verdict
      ? `<div class="fv-verdict ${fv.verdict.status}">
           <span>${esc(fv.verdict.compareLabel)} ${fv.verdict.comparePriceEok.toFixed(1)}억 대비</span>
           <strong>${fv.verdict.gapPct >= 0 ? '+' : ''}${fv.verdict.gapPct.toFixed(1)}% · ${fv.verdict.label}</strong>
         </div>`
      : '';

    const areaBtns = [
      { label: `기본(${fv.refAreaSqm}㎡)`, val: '' },
      { label: '59㎡', val: '59' },
      { label: '84㎡', val: '84' },
      { label: '114㎡', val: '114' },
    ];

    const fairCardHtml = fv.hasData
      ? `
      <div class="val-card">
        <div class="val-head">
          <div>
            <div class="val-kicker">
              3-방식 앙상블 적정가
              <span class="est-pill">참고치 · 실거래 아님</span>
            </div>
            <div class="val-price">${fv.fairPriceEok.toFixed(1)}<small>억</small>
              <span class="val-prem ${fv.premiumVsBasePct >= 0 ? 'pos' : 'neg'}">${fv.premiumVsBasePct >= 0 ? '+' : ''}${fv.premiumVsBasePct.toFixed(1)}%</span>
            </div>
            <div class="val-range">
              신뢰구간 ${fv.fairLowEok.toFixed(1)}억 ~ ${fv.fairHighEok.toFixed(1)}억 ·
              <span class="conf-dot ${confCls}">신뢰도 ${fv.confidenceLabel}</span>
            </div>
          </div>
        </div>

        ${verdictHtml}

        <!-- 3-Method Comparison -->
        <div class="fv-methods">
          ${fv.methods
            .map(
              (m) => `
              <div class="fvm-row">
                <div class="fvm-top">
                  <span><strong>${esc(m.label)}</strong> <small>${m.weightPct}%</small></span>
                  <span class="fvm-price">${m.priceEok.toFixed(1)}억 <em>(${m.diffFromBasePct >= 0 ? '+' : ''}${m.diffFromBasePct.toFixed(1)}%)</em></span>
                </div>
                <div class="fvm-sub">${esc(m.summary)}</div>
              </div>`
            )
            .join('')}
        </div>

        <!-- Interactive Fair Value Simulator -->
        <div class="fv-sim">
          <div class="fv-area-row">
            ${areaBtns
              .map((b) => {
                const isAct = (b.val === '' && this.fvAreaSqm == null) || (b.val !== '' && this.fvAreaSqm === Number(b.val));
                return `<button type="button" class="fv-abtn ${isAct ? 'active' : ''}" data-fv-area="${b.val}">${b.label}</button>`;
              })
              .join('')}
          </div>
          <div class="fv-rate-row">
            <label for="fv-rate-slider">가정 금리 <strong>${this.fvRatePct.toFixed(1)}%</strong></label>
            <input id="fv-rate-slider" type="range" min="2.5" max="6.0" step="0.1" value="${this.fvRatePct}" />
          </div>
          <div class="fv-ask-row">
            <label for="fv-ask-input">비교 호가(억)</label>
            <input id="fv-ask-input" type="number" step="0.5" min="0" placeholder="예: ${fv.fairPriceEok.toFixed(0)}" value="${this.fvAskingEok ?? ''}" />
          </div>
        </div>

        <div class="val-mini-grid">
          <div class="val-mini"><span>전용 평당가(${fv.targetAreaSqm}㎡)</span><strong>${fv.estPyeongPriceMan.toLocaleString('ko-KR')}만</strong></div>
          <div class="val-mini"><span>추정 전세가(${fv.jeonseRatePct}%)</span><strong>${fv.estJeonseEok.toFixed(1)}억</strong></div>
          <div class="val-mini"><span>예상 갭(매-전)</span><strong>${fv.estGapEok.toFixed(1)}억</strong></div>
        </div>

        ${
          fv.hedonicBreakdown.length
            ? `<div class="val-adj-list">${fv.hedonicBreakdown
                .map(
                  (a) => `
                  <div class="val-adj-row">
                    <span><strong>${esc(a.label)}</strong> · ${esc(a.reason)}</span>
                    <em class="${a.pct >= 0 ? 'pos' : 'neg'}">${a.pct >= 0 ? '+' : ''}${a.pct.toFixed(1)}%</em>
                  </div>`
                )
                .join('')}</div>`
            : ''
        }
      </div>`
      : `
      <div class="val-card">
        <div class="val-kicker">3-방식 앙상블 적정가</div>
        <div class="val-range">해당 지역의 실거래 기준가 데이터가 없어 점수만 표시합니다.</div>
      </div>`;

    const factorRowsHtml = val.factors
      .map((f) => {
        const pct = Math.max(4, Math.min(100, (f.score / f.max) * 100));
        return `
          <div class="cf-row">
            <div class="cf-top">
              <span class="cf-name">${esc(f.label)}</span>
              <span class="cf-val"><strong>${f.score.toFixed(1)}</strong> / ${f.max}</span>
            </div>
            <div class="cf-track"><i style="width:${pct.toFixed(1)}%;background:${f.color}"></i></div>
            <div class="cf-detail">${esc(f.detail)}</div>
          </div>`;
      })
      .join('');

    return `
      <div class="section-title">
        <span>단지 종합 점수 · 적정가 엔진</span>
        <span style="color:${val.gradeColor};font-weight:800">${val.grade}등급 · ${val.gradeLabel}</span>
      </div>
      <div class="cscore-hero" style="border-color:${val.gradeColor}55">
        <div class="cs-grade" style="color:${val.gradeColor};background:${val.gradeBg};border-color:${val.gradeColor}66">${val.grade}</div>
        <div>
          <div class="cs-num" style="color:${val.gradeColor}">${val.totalScore}<small>/ 100</small></div>
          <div class="cs-sub">8대 팩터(입지·상품성·모멘텀) 통합 점수</div>
        </div>
      </div>
      ${fairCardHtml}
      <div class="cf-list">${factorRowsHtml}</div>
    `;
  }

  private bindValuationEvents(container: HTMLElement): void {
    const rerender = () => {
      if (!this.activeAnalysis) return;
      container.innerHTML = this.renderValuationHtml(this.activeAnalysis);
      this.bindValuationEvents(container);
    };
    container.querySelectorAll<HTMLButtonElement>('.fv-abtn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.dataset.fvArea;
        this.fvAreaSqm = raw ? Number(raw) : null;
        rerender();
      });
    });
    const rateEl = container.querySelector<HTMLInputElement>('#fv-rate-slider');
    if (rateEl) {
      rateEl.addEventListener('change', () => {
        this.fvRatePct = Number(rateEl.value);
        rerender();
      });
    }
    const askEl = container.querySelector<HTMLInputElement>('#fv-ask-input');
    if (askEl) {
      askEl.addEventListener('change', () => {
        const num = parseFloat(askEl.value);
        this.fvAskingEok = Number.isFinite(num) && num > 0 ? num : null;
        rerender();
      });
    }
  }

  private renderComplexBenchmarkHtml(apt: RealAptComplex, analysis: NearbyAnalysis | null): string {
    const r = this.selectedRegion;
    const rep = r ? this.state.districtReports[r.region] : undefined;
    const b = analyzeComplexBenchmark(apt, this.state.sudogwonApts, r, rep, analysis);

    const fmtDiff = (pct: number | null) => {
      if (pct === null) return '<em class="neu">—</em>';
      const cls = pct > 0 ? 'pos' : pct < 0 ? 'neg' : 'neu';
      return `<em class="${cls}">${pct > 0 ? '+' : ''}${pct.toFixed(1)}%</em>`;
    };

    const peerRowsHtml = b.peers.length
      ? b.peers
          .map((p) => {
            const diffStr =
              p.priceDiffPct === null
                ? '—'
                : `${p.priceDiffPct > 0 ? '+' : ''}${p.priceDiffPct.toFixed(1)}%`;
            const diffCls = p.priceDiffPct !== null && p.priceDiffPct < 0 ? 'neg' : p.priceDiffPct !== null && p.priceDiffPct > 0 ? 'pos' : '';
            const yr = p.apt.buildYear > 1950 ? `${String(p.apt.buildYear).slice(2)}년` : '—';
            return `
              <button type="button" class="peer-row" data-peer-id="${esc(p.apt.id)}">
                <div class="peer-main">
                  <span class="peer-name">${esc(p.apt.name)}</span>
                  <span class="peer-meta">${esc(p.apt.dong)} · ${yr} · ${p.apt.latestArea.toFixed(0)}㎡ · ${p.apt.tradeCount}건</span>
                </div>
                <div class="peer-nums">
                  <strong>${p.refPrice.toFixed(1)}억</strong>
                  <span class="${diffCls}">${diffStr}${p.apt.jeonseRate > 0 ? ` · 전세 ${p.apt.jeonseRate.toFixed(0)}%` : ''}</span>
                </div>
              </button>`;
          })
          .join('')
      : `<div class="am-empty">같은 권역 내 비교 가능한 단지가 부족합니다.</div>`;

    const cpHtml = b.checkpoints.length
      ? `<div class="cp-list">${b.checkpoints
          .map((c) => `<div class="cp-item ${c.kind}">${c.kind === 'pro' ? '✓' : '!'} ${esc(c.label)}</div>`)
          .join('')}</div>`
      : '';

    return `
      <div class="section-title">
        <span>단지 심층 비교 · 포지셔닝</span>
        <span>${esc(apt.dong)} ${b.dongCount}개 · 구 ${b.regionCount}개 중</span>
      </div>
      <div class="bench-card">
        <div class="bench-grid">
          <div class="bench-box">
            <span>동 평균 대비</span>
            <strong>${b.dongAvgPrice > 0 ? `${b.dongAvgPrice.toFixed(1)}억` : '—'} ${fmtDiff(b.priceDiffVsDongPct)}</strong>
          </div>
          <div class="bench-box">
            <span>구 평균 대비</span>
            <strong>${b.regionAvgPrice > 0 ? `${b.regionAvgPrice.toFixed(1)}억` : '—'} ${fmtDiff(b.priceDiffVsRegionPct)}</strong>
          </div>
          <div class="bench-box">
            <span>구 내 시세 순위</span>
            <strong>#${b.priceRankInRegion} <small>상위 ${b.priceTopPctInRegion}%</small></strong>
          </div>
          <div class="bench-box">
            <span>거래 유동성</span>
            <strong class="liq-${b.liquidityTier}">${esc(b.liquidityLabel)}</strong>
          </div>
          <div class="bench-box">
            <span>실제 갭 (매-전)</span>
            <strong>${b.realGapEok !== null ? `${b.realGapEok.toFixed(1)}억` : '—'}</strong>
          </div>
          <div class="bench-box">
            <span>전세 하방 안전도</span>
            <strong>${esc(b.jeonseSafetyLabel)}</strong>
          </div>
        </div>

        <div class="dong-pos">
          <div class="dp-labels">
            <span>${esc(apt.dong)} 최저 ${b.dongPriceMin.toFixed(1)}억</span>
            <strong>동 내 #${b.priceRankInDong}/${Math.max(1, b.dongCount)}</strong>
            <span>최고 ${b.dongPriceMax.toFixed(1)}억</span>
          </div>
          <div class="dp-track">
            <div class="dp-fill" style="width:${b.positionInDongPct}%"></div>
            <div class="dp-dot" style="left:${b.positionInDongPct}%"></div>
          </div>
        </div>

        ${cpHtml}
      </div>

      <div class="section-title" style="margin-top:8px">
        <span>유사 비교 단지 TOP ${b.peers.length}</span>
        <span style="font-weight:500;color:var(--text-muted)">클릭해 즉시 비교</span>
      </div>
      <div class="peer-list">${peerRowsHtml}</div>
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
        forwardGeocodeComplex(peer.region, peer.dong, peer.name, peer.lat, peer.lng).then((hit) => {
          if (!hit || this.selectedRealApt?.id !== peer.id) return;
          const analysis = this.mapApp.recenterAnalysis(hit.lng, hit.lat, true);
          this.updateNearbyAnalysis(analysis);
        });
      });
    });
  }

  private renderRegionAptsSectionHtml(regionName: string, dongFilter: string | null = null): string {
    const allApts = this.getRegionApts(regionName, dongFilter);
    if (!allApts.length) return '';
    const sorted = [...allApts].sort((a, b) => {
      if (this.regionAptSort === 'price') return (b.latestPrice || b.avgPrice) - (a.latestPrice || a.avgPrice);
      if (this.regionAptSort === 'jeonse') return b.jeonseRate - a.jeonseRate;
      return b.tradeCount - a.tradeCount;
    });
    const top = sorted.slice(0, 10);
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
          <button type="button" class="chip ${this.regionAptSort === 'trades' ? 'active' : ''}" data-rapt-sort="trades">거래량순</button>
          <button type="button" class="chip ${this.regionAptSort === 'price' ? 'active' : ''}" data-rapt-sort="price">실거래가</button>
          <button type="button" class="chip ${this.regionAptSort === 'jeonse' ? 'active' : ''}" data-rapt-sort="jeonse">전세가율</button>
        </div>
        <div class="card-list">
          ${top
            .map((a) => {
              const p = a.latestPrice > 0 ? a.latestPrice : a.avgPrice;
              const yr = a.buildYear > 1950 ? `${a.buildYear}년` : '';
              const jr = a.jeonseRate > 0 ? `전세 ${a.jeonseRate.toFixed(0)}%` : '';
              return `
                <button type="button" class="mini-card region-apt-card" data-jump-apt-id="${esc(a.id)}">
                  <div class="mc-top">
                    <div style="min-width:0;text-align:left">
                      <div class="mc-region">${esc(a.dong)}${yr ? ` · ${yr}` : ''} · ${a.tradeCount}건</div>
                      <div class="mc-title">${esc(a.name)}</div>
                    </div>
                    <strong class="rac-price">${p > 0 ? `${p.toFixed(1)}억` : '—'}</strong>
                  </div>
                  <div class="mc-meta">
                    <span>${a.latestArea.toFixed(0)}㎡${jr ? ` · ${jr}` : ''}</span>
                    <span class="rac-cta">상세·적정가 ›</span>
                  </div>
                </button>`;
            })
            .join('')}
        </div>
      </div>`;
  }

  private renderRelatedRegionItemsHtml(regionName: string): string {
    const devs = this.state.development.filter((d) => d.region === regionName).slice(0, 4);
    const cyks = this.state.cheongyak.filter((c) => c.region === regionName || (c.region && regionName.startsWith(c.region))).slice(0, 4);
    if (!devs.length && !cyks.length) return '';

    const devHtml = devs.length
      ? `<div>
           <div class="section-title"><span>이 지역 개발호재 (${devs.length})</span><button type="button" class="drawer-link-btn" data-open-tab="dev">전체 ›</button></div>
           <div class="card-list">
             ${devs.map((d) => `
               <div class="mini-card" style="cursor:default;padding:8px 10px">
                 <div class="mc-top"><div class="mc-title" style="margin:0">${esc(d.project_name)}</div><span class="mc-tag">${esc(DEV_TYPE_LABEL[d.project_type] || d.project_type || '기타')}</span></div>
                 <div class="mc-meta" style="margin-top:3px"><span>${esc(DEV_STATUS_LABEL[d.status] || d.status || '—')} · ${esc(d.expected_completion || '미정')}</span><span style="color:#f59e0b;font-weight:700">영향도 ${d.impact_score}/5</span></div>
               </div>`).join('')}
           </div>
         </div>`
      : '';

    const cykHtml = cyks.length
      ? `<div>
           <div class="section-title"><span>연관 청약 일정 (${cyks.length})</span><button type="button" class="drawer-link-btn" data-open-tab="cyk">전체 ›</button></div>
           <div class="card-list">
             ${cyks.map((c) => `
               <div class="mini-card" style="cursor:default;padding:8px 10px">
                 <div class="mc-top"><div class="mc-title" style="margin:0">${esc(c.pblanc_name)}</div><span class="mc-tag">${Number(c.total_supply || 0).toLocaleString('ko-KR')}세대</span></div>
                 <div class="mc-meta" style="margin-top:3px"><span>${esc(c.pblanc_start || '—')} ~ ${esc((c.pblanc_end || '').slice(5))}</span><span>${c.total_competition ? `경쟁률 ${Number(c.total_competition).toFixed(1)}:1` : '접수/집계중'}</span></div>
               </div>`).join('')}
           </div>
         </div>`
      : '';

    return `${devHtml}${cykHtml}`;
  }

  private bindRegionDrawerLinks(container: HTMLElement, regionName: string): void {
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
        if (apt) this.selectRealAptWithSnap(apt);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-rapt-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = btn.dataset.raptSort as 'trades' | 'price' | 'jeonse';
        this.regionAptSort = s;
        this.renderCurrentDrawer(false);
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
          this.mapApp.flyToPoints(dongApts.map((a) => [a.lng, a.lat]), 14.3);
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
          if (dongApts.length) this.mapApp.flyToPoints(dongApts.map((a) => [a.lng, a.lat]), 14.3);
        } else {
          this.mapApp.selectRegion(reg, true);
        }
      });
    });
  }

  private renderCurrentDrawer(animateChart: boolean): void {
    const r = this.selectedRegion;
    const complex = this.selectedComplex;
    const realApt = this.selectedRealApt;
    const building = this.selectedBuilding;
    const isDark = this.mood === 'night';
    const content = document.getElementById('drawer-content')!;

    if (building) {
      document.getElementById('d-eyebrow')!.textContent =
        [r?.region || '', this.selectedBuildingMeta?.dong || '', this.selectedBuildingMeta?.road || ''].filter(Boolean).join(' · ') || '선택한 실제 3D 건축물';
      document.getElementById('d-title')!.textContent = this.selectedBuildingMeta?.name || '건물명 조회 중…';
    } else if (complex && r) {
      document.getElementById('d-eyebrow')!.textContent = `${r.region} ${complex.dong} · ${complex.tag}`;
      document.getElementById('d-title')!.textContent = complex.name;
    } else if (realApt) {
      document.getElementById('d-eyebrow')!.textContent = `${realApt.region} ${realApt.dong} · 2024+ 실거래 ${realApt.tradeCount.toLocaleString('ko-KR')}건`;
      document.getElementById('d-title')!.textContent = realApt.name;
    } else if (r) {
      document.getElementById('d-eyebrow')!.textContent = `RANK #${r.rank} · ${r.province} · ${r.version}`;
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
    const dongMatch = (complex || realApt) && rep
      ? rep.dongs.find((d) => d.dong === (realApt?.dong || complex?.dong))
      : undefined;

    const buildingHeroHtml = building
      ? `
      <div class="complex-hero">
        <div class="ch-grid">
          <div class="kpi-box"><div class="kb-label">실제 건물 높이</div><div class="kb-val">${building.heightMeters}m</div></div>
          <div class="kpi-box"><div class="kb-label">추정 층수</div><div class="kb-val">약 ${building.estFloors}층</div></div>
          <div class="kpi-box"><div class="kb-label">도로명 / 동</div><div class="kb-val" id="picked-addr-val" style="font-size:12px">${esc(this.selectedBuildingMeta?.road || this.selectedBuildingMeta?.dong || '조회 중…')}</div></div>
          <div class="kpi-box"><div class="kb-label">소속 구 평균가</div><div class="kb-val" style="color:var(--accent)">${r && r.avgPrice > 0 ? `${r.avgPrice.toFixed(1)}억` : '—'}</div></div>
        </div>
      </div>`
      : '';

    const realAptHeroHtml = realApt
      ? `
      <div class="complex-hero">
        <div class="ch-grid">
          <div class="kpi-box">
            <div class="kb-label">최근 실거래 (${esc(realApt.latestDate || '최신')})</div>
            <div class="kb-val" style="color:var(--accent)">${realApt.latestPrice > 0 ? `${realApt.latestPrice.toFixed(2)}억` : '—'} <small style="font-size:10px;color:var(--text-muted)">${realApt.latestArea.toFixed(0)}㎡</small></div>
          </div>
          <div class="kpi-box">
            <div class="kb-label">단지 평균(2024+)</div>
            <div class="kb-val">${realApt.avgPrice > 0 ? `${realApt.avgPrice.toFixed(2)}억` : '—'}</div>
          </div>
          <div class="kpi-box">
            <div class="kb-label">전세 평균 / 전세가율</div>
            <div class="kb-val">${realApt.jeonse > 0 ? `${realApt.jeonse.toFixed(1)}억` : '—'} <small style="font-size:10px;color:var(--text-muted)">${realApt.jeonseRate > 0 ? `${realApt.jeonseRate.toFixed(1)}%` : ''}</small></div>
          </div>
          <div class="kpi-box">
            <div class="kb-label">준공 / 거래량</div>
            <div class="kb-val">${realApt.buildYear > 1950 ? `${realApt.buildYear}년` : '미상'} · ${realApt.tradeCount.toLocaleString('ko-KR')}건</div>
          </div>
        </div>
        <div class="real-apt-note">국토부 2024+ 실거래 DB 집계 · 적정가는 모델 참고치이며 실거래가와 다를 수 있습니다.</div>
      </div>`
      : '';

    const complexHeroHtml = complex && r
      ? `
      <div class="complex-hero">
        <div class="ch-summary">${esc(complex.summary)}</div>
        <div class="ch-grid">
          <div class="kpi-box"><div class="kb-label">규모</div><div class="kb-val">${complex.households ? `${complex.households.toLocaleString('ko-KR')}세대` : '랜드마크'}</div></div>
          <div class="kpi-box"><div class="kb-label">최고 층수</div><div class="kb-val">${complex.maxFloors}층</div></div>
          <div class="kpi-box"><div class="kb-label">준공</div><div class="kb-val">${complex.builtYear}년</div></div>
          <div class="kpi-box"><div class="kb-label">${realApt ? `최근 실거래 (${realApt.latestArea.toFixed(0)}㎡)` : `${esc(complex.dong)} 참고 평균`}</div><div class="kb-val" style="color:var(--accent)">${realApt && realApt.latestPrice > 0 ? `${realApt.latestPrice.toFixed(2)}억` : dongMatch ? esc(dongMatch.avgPrice) : r.avgPrice > 0 ? `${r.avgPrice.toFixed(1)}억` : '—'}</div></div>
        </div>
      </div>`
      : '';

    const rvTargetName = building
      ? this.selectedBuildingMeta?.name || ''
      : complex?.name || realApt?.name || '';
    const rvTargetRegion = realApt?.region || complex?.region || r?.region || '';
    const rvLat = this.activeAnalysis?.centerLat ?? building?.lat ?? complex?.lat ?? realApt?.lat ?? null;
    const rvLng = this.activeAnalysis?.centerLng ?? building?.lng ?? complex?.lng ?? realApt?.lng ?? null;
    const rvHasKey = isKakaoRoadviewConfigured();
    const roadviewHtml =
      isComplexFocused && rvLat !== null && rvLng !== null
        ? (() => {
            const rvUrl = buildKakaoRoadviewUrl(rvLat, rvLng);
            const kmUrl = buildKakaoMapUrl(rvTargetName || rvTargetRegion || '단지 위치', rvLat, rvLng);
            const nvQuery = [this.shortRegionLabel(rvTargetRegion), rvTargetName].filter(Boolean).join(' ') || `${rvLat.toFixed(5)},${rvLng.toFixed(5)}`;
            const nvUrl = buildNaverMapUrl(nvQuery);
            return `
              <div class="roadview-card" id="roadview-host">
                <div class="rv-head">
                  <span>현장 외관 · 로드뷰</span>
                  <span class="rv-tag ${rvHasKey ? 'live' : ''}">${rvHasKey ? '360° LIVE' : '외부 연결'}</span>
                </div>
                ${
                  rvHasKey
                    ? `<div class="rv-stage-wrap">
                         <div id="kakao-roadview-stage" class="rv-stage"></div>
                         <div id="kakao-roadview-status" class="rv-status">주변 360° 로드뷰 불러오는 중…</div>
                       </div>`
                    : `<div class="rv-note">실제 정문·외벽·상가·도로 분위기는 아래 로드뷰/지도에서 바로 확인할 수 있습니다. <span class="rv-note-sub">(앱 내 360° 뷰어는 <code>VITE_KAKAO_JS_KEY</code> 연결 시 자동 활성화)</span></div>`
                }
                <div class="rv-links">
                  <a class="rv-link-btn primary" href="${esc(rvUrl)}" target="_blank" rel="noopener noreferrer">카카오 로드뷰 ›</a>
                  <a class="rv-link-btn" href="${esc(kmUrl)}" target="_blank" rel="noopener noreferrer">카카오맵 ›</a>
                  <a class="rv-link-btn" href="${esc(nvUrl)}" target="_blank" rel="noopener noreferrer">네이버 지도 ›</a>
                </div>
              </div>`;
          })()
        : '';

    const triggerRoadviewMount = () => {
      if (!rvHasKey || !isComplexFocused || rvLat === null || rvLng === null) return;
      const stage = document.getElementById('kakao-roadview-stage');
      const status = document.getElementById('kakao-roadview-status');
      if (!stage) return;
      const token = `${rvTargetName}:${rvLat.toFixed(5)},${rvLng.toFixed(5)}`;
      mountKakaoRoadview(stage, status, rvLat, rvLng, token);
    };

    const valuationHtml =
      this.activeAnalysis && isComplexFocused
        ? `<div id="valuation-host">${this.renderValuationHtml(this.activeAnalysis)}</div>`
        : '';

    const nearbyHtml = this.activeAnalysis
      ? `<div id="nearby-analysis-host">${this.renderNearbyHtml(this.activeAnalysis)}</div>`
      : '';

    const benchmarkHtml = realApt
      ? `<div id="complex-benchmark-host">${this.renderComplexBenchmarkHtml(realApt, this.activeAnalysis)}</div>`
      : '';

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
        content.innerHTML = `${dongChipsHtml}${this.renderRegionAptsSectionHtml(this.unscoredRegionName, this.aptDongFilter)}${this.renderRelatedRegionItemsHtml(this.unscoredRegionName)}`;
        this.bindRegionDrawerLinks(content, this.unscoredRegionName);
        return;
      }

      content.innerHTML = `${breadcrumbHtml}${buildingHeroHtml}${realApt ? realAptHeroHtml : ''}${roadviewHtml}${valuationHtml}${benchmarkHtml}${nearbyHtml}`;
      const vh = document.getElementById('valuation-host');
      if (vh) this.bindValuationEvents(vh);
      const bh = document.getElementById('complex-benchmark-host');
      if (bh) this.bindPeerClicks(bh);
      const nbHost = document.getElementById('nearby-analysis-host');
      if (nbHost) this.bindAmenityClicks(nbHost);
      if (activeRegionName) this.bindRegionDrawerLinks(content, activeRegionName);
      triggerRoadviewMount();
      if (animateChart) content.scrollTop = 0;
      return;
    }

    const gs = GRADE_STYLES[r.gradeKey];
    const deltaTag =
      Math.abs(r.scoreDelta) >= 0.1
        ? `<span style="margin-left:6px;font-size:12px;font-weight:700;color:${r.scoreDelta > 0 ? '#10e8a5' : '#fb7185'}">${r.scoreDelta > 0 ? '+' : ''}${r.scoreDelta.toFixed(1)}</span>`
        : '';

    const dongsTableHtml = rep?.dongs.length
      ? `
      <div>
        <div class="section-title"><span>동별 실거래 평균가</span><span style="font-weight:500;color:var(--text-muted);white-space:nowrap">${esc(rep.reportDate.slice(0, 7))}</span></div>
        <div class="mini-table-wrap">
          <table class="mini-table">
            <thead><tr><th>동</th><th>평균가</th><th>거래</th><th>면적</th></tr></thead>
            <tbody>
              ${rep.dongs
                .slice(0, 8)
                .map(
                  (d) => `
                  <tr class="clickable ${(realApt?.dong || complex?.dong || this.aptDongFilter) === d.dong ? 'hi' : ''}" data-jump-dong="${esc(d.dong)}">
                    <td>${esc(d.dong)} <span class="dong-go">›</span></td>
                    <td class="num"><strong>${esc(d.avgPrice)}</strong></td>
                    <td class="num">${esc(d.trades)}</td>
                    <td class="num">${esc(d.avgArea)}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>`
      : '';

    const topJeonseHtml = rep?.topJeonseApts.length
      ? `
      <div>
        <div class="section-title"><span>전세가율 TOP 단지 (클릭해 이동)</span></div>
        <div class="card-list">
          ${rep.topJeonseApts
            .slice(0, 5)
            .map((a) => {
              const matched = this.findAptByNameInRegion(r.region, a.apt);
              return `
              <div class="mini-card ${matched ? '' : 'disabled'}" style="padding:7px 10px" ${matched ? `data-jump-apt-id="${esc(matched.id)}" role="button" tabindex="0"` : ''}>
                <div class="mc-top">
                  <div class="mc-title" style="margin:0">${esc(a.apt)}</div>
                  <span class="mc-tag" style="color:#ff4d6d;background:rgba(255,77,109,0.12)">${esc(a.jeonseRate)}</span>
                </div>
                <div class="mc-meta" style="margin-top:3px"><span>매매 ${esc(a.price)} · 전세 ${esc(a.deposit)}</span>${matched ? '<span class="rac-cta">이동 ›</span>' : ''}</div>
              </div>`;
            })
            .join('')}
        </div>
      </div>`
      : '';

    const momSign = r.momentumPct > 0 ? '+' : '';
    const factorsHtml = Object.entries(r.factors)
      .map(([name, obj]) => {
        const sc = Number(obj?.score) || 0;
        const max = FACTOR_MAX[name] || 10;
        const pct = Math.max(0, Math.min(100, (sc / max) * 100));
        const barCol = pct >= 75 ? '#10e8a5' : pct >= 45 ? '#38bdf8' : '#a78bfa';
        return `
          <div class="f-row">
            <div class="f-top"><span class="f-name">${esc(name)}</span><span class="f-val">${esc(obj?.value ?? '')} · <strong>${sc.toFixed(1)}</strong>/${max}</span></div>
            <div class="f-track"><div class="f-fill" style="width:${pct.toFixed(1)}%;background:${barCol}"></div></div>
          </div>`;
      })
      .join('');

    const regionAptsHtml = !isComplexFocused
      ? this.renderRegionAptsSectionHtml(r.region, this.aptRegionFilter === r.region ? this.aptDongFilter : null)
      : '';

    const relatedHtml = !isComplexFocused ? this.renderRelatedRegionItemsHtml(r.region) : '';

    const macroSectionInner = `
      <div class="hero-score" style="border-color:${gs.border}">
        <div>
          <div class="hs-num" style="color:${gs.color}">${r.score.toFixed(1)}${deltaTag}</div>
          <div class="hs-label">${esc(r.shortName)} ScorerV3 (${esc(r.scoredAt.slice(0, 10) || '최신')})</div>
        </div>
        <span class="hs-badge" style="color:${gs.color};background:${gs.bg};border-color:${gs.border}">${gs.emoji} ${gs.label}</span>
      </div>

      <div class="kpi-grid-4">
        <div class="kpi-box"><div class="kb-label">구 평균 매매</div><div class="kb-val">${r.avgPrice > 0 ? `${r.avgPrice.toFixed(2)}억` : '—'}</div></div>
        <div class="kpi-box"><div class="kb-label">전세가율</div><div class="kb-val">${r.jeonseRate > 0 ? `${r.jeonseRate.toFixed(1)}%` : '—'}</div></div>
        <div class="kpi-box"><div class="kb-label">가격 모멘텀</div><div class="kb-val" style="color:${r.momentumPct >= 0 ? '#10e8a5' : '#fb7185'}">${momSign}${r.momentumPct.toFixed(1)}%</div></div>
        <div class="kpi-box"><div class="kb-label">월 거래량</div><div class="kb-val">${Math.round(r.tradeCount).toLocaleString('ko-KR')}건</div></div>
      </div>

      ${regionAptsHtml}

      ${dongsTableHtml}

      ${relatedHtml}

      <div>
        <div class="section-title"><span>12개월 매매가 · 거래량 추이</span><span style="color:var(--text-muted);font-weight:500">억 / 건</span></div>
        <div class="chart-wrap"><canvas id="detail-price-chart"></canvas></div>
      </div>

      ${topJeonseHtml}

      <div>
        <div class="section-title"><span>7대 핵심 팩터 밸런스</span></div>
        <div class="radar-wrap">${renderFactorRadarSvg(r.factors, gs.color, isDark)}</div>
      </div>

      <div>
        <div class="section-title"><span>13개 팩터 세부 점수</span></div>
        <div class="factor-list">${factorsHtml}</div>
      </div>
    `;

    const macroWrapped = isComplexFocused
      ? `<details class="macro-details">
           <summary>
             <span>권역(${esc(r.shortName)}) 배경 지표 보기</span>
             <strong style="color:${gs.color}">ScorerV3 ${r.score.toFixed(1)} · ${gs.label}</strong>
           </summary>
           <div class="macro-details-body">${macroSectionInner}</div>
         </details>`
      : macroSectionInner;

    content.innerHTML = `
      ${breadcrumbHtml}
      ${buildingHeroHtml}
      ${complexHeroHtml}
      ${!complex && realApt ? realAptHeroHtml : ''}
      ${roadviewHtml}
      ${valuationHtml}
      ${benchmarkHtml}
      ${nearbyHtml}
      ${macroWrapped}
    `;

    const valHost = document.getElementById('valuation-host');
    if (valHost) this.bindValuationEvents(valHost);

    const benchHost = document.getElementById('complex-benchmark-host');
    if (benchHost) this.bindPeerClicks(benchHost);

    const nbHost = document.getElementById('nearby-analysis-host');
    if (nbHost) this.bindAmenityClicks(nbHost);

    this.bindRegionDrawerLinks(content, r.region);
    triggerRoadviewMount();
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
    const macroEl = content.querySelector<HTMLDetailsElement>('.macro-details');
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
    const rankingControls = document.getElementById('ranking-controls')!;
    document.querySelectorAll<HTMLButtonElement>('#panel-tabs .tab-item').forEach((tab) => {
      tab.addEventListener('click', () => {
        const key = tab.dataset.tab!;
        document.querySelectorAll<HTMLButtonElement>('#panel-tabs .tab-item').forEach((t) => {
          const active = t.dataset.tab === key;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.pane').forEach((p) => p.classList.add('hidden'));
        document.getElementById(`pane-${key}`)!.classList.remove('hidden');
        rankingControls.classList.toggle('hidden', key !== 'ranking');
      });
    });

    // Metric mini pills
    document.querySelectorAll<HTMLButtonElement>('#metric-bar .chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#metric-bar .chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentMetric = btn.dataset.metric as MetricKey;
        this.mapApp.setMetric(this.currentMetric);
        this.renderRegionList();
        this.renderLegend();
      });
    });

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
        this.aptSort = (chip.dataset.sort as 'trades' | 'price' | 'jeonse' | 'year') || 'trades';
        this.renderComplexList();
      });
    });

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
      if (e.key === 'Escape') {
        if (this.gsOpen) {
          this.closeGlobalSearch();
        } else if (this.selectedRegion || this.selectedBuilding || this.unscoredRegionName) {
          this.mapApp.selectRegion(null, false);
        }
      }
    });
  }
}
