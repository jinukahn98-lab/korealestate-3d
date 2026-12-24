import { FACTOR_MAX, LIVE_API_BASE, SIMULATOR_FACTORS } from './constants';
import { isStale, todayKst } from './dates';
import { CHECKS, fetchDataset, type DatasetOptions } from './dataset';
import { DistrictIndex, fillMissingRegionKeys, findInvalidCoordinates } from './districts';
import { assessRegion, uniqueProjects } from './scoreQuality';
import type {
  CheongyakItem,
  DevelopmentProject,
  DistrictReport,
  EnrichedRegion,
  GradeKey,
  MetricKey,
  MonthlyStat,
  RawFactor,
  RawRegion,
  RealAptComplex,
  MonthlySource,
  OfficialSurvey,
  TradeCoverage,
  RegionMonthlyBundle,
  SnapshotPayload,
  WeightRow,
} from './types';

/** 첫 화면에 필요한 자료(묶음 스냅샷)와, 뒤에서 받은 실시간 자료가 같은 모양이다. */
export interface CoreDataset {
  sourceMode: 'live' | 'hybrid' | 'snapshot';
  fetchedAt: string;
  regions: EnrichedRegion[];
  development: DevelopmentProject[];
  cheongyak: CheongyakItem[];
  weights: WeightRow[];
  scoreDate: string;
  cheongyakEnd: string;
  monthlySource?: MonthlySource;
  survey?: OfficialSurvey;
}

export interface CoreBundle {
  core: CoreDataset;
  geojson: GeoJSON.FeatureCollection;
  districts: DistrictIndex;
  snapshot: SnapshotPayload;
}

/** 화면에 적는 기준일. 접속 시각이 아니라 데이터 자체의 마지막 날짜다 (YYYY-MM-DD, 없으면 ''). */
export interface DataDates {
  trade: string;
  score: string;
  cheongyakEnd: string;
}

export { isStale, todayKst };

export function isCheongyakClosed(c: CheongyakItem): boolean {
  return Boolean(c.pblanc_end) && c.pblanc_end.slice(0, 10) < todayKst();
}

function latestDay(values: string[]): string {
  return values.reduce((max, v) => (v && v > max ? v : max), '').slice(0, 10);
}

export function gradeKeyFromRaw(grade: string, score?: number): GradeKey {
  const g = String(grade || '');
  if (g.includes('강력')) return 'strong_buy';
  if (g.includes('매수')) return 'buy';
  if (g.includes('관망')) return 'watch';
  if (g.includes('매도')) return 'sell';
  if (typeof score === 'number') {
    if (score >= 89) return 'strong_buy';
    if (score >= 72) return 'buy';
    if (score >= 55) return 'watch';
    return 'sell';
  }
  return 'watch';
}

export function gradeLabelFromKey(key: GradeKey): string {
  if (key === 'strong_buy') return '강력매수';
  if (key === 'buy') return '매수';
  if (key === 'watch') return '관망';
  if (key === 'sell') return '매도';
  return '판단 보류';
}

export function parseFactors(raw: RawRegion['factors']): Record<string, RawFactor> {
  if (!raw) return {};
  if (typeof raw === 'object') return raw as Record<string, RawFactor>;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function parsePct(val: string | number | undefined): number | null {
  const num = parseFloat(String(val ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(num) ? num : null;
}

/** 원자료는 없는 값을 0 이나 빈칸으로 적는다. 0 이 될 수 없는 항목은 모두 '없음'으로 읽는다. */
export function positive(val: unknown): number | null {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function shortRegionName(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  const prov = parts[0];
  const rest = parts.slice(1).join(' ');
  if (prov.includes('세종')) return '세종시';
  return rest;
}

function normalizeProvince(prov: string): string {
  return prov
    .replace('특별자치시', '')
    .replace('특별자치도', '')
    .replace('특별시', '')
    .replace('광역시', '');
}

/** 같은 공고가 수집 때마다 쌓이므로 가장 나중에 들어온 행 하나로 합친다. */
function deduplicateCheongyak(items: CheongyakItem[]): CheongyakItem[] {
  const byKey = new Map<string, CheongyakItem>();
  for (const c of items) {
    const key = [c.region, c.pblanc_name, c.pblanc_start, c.pblanc_end].join('::');
    const prev = byKey.get(key);
    if (!prev || c.id > prev.id) byKey.set(key, c);
  }
  return [...byKey.values()].sort((a, b) => (b.pblanc_end || '').localeCompare(a.pblanc_end || ''));
}

/** 첫 화면용: 지도 경계와 묶음 스냅샷만 읽는다. 단지·동 리포트·실시간 자료는 화면이 뜬 뒤에 받는다. */
export async function loadCore(opts: DatasetOptions = {}): Promise<CoreBundle> {
  const [geojson, snapshot] = await Promise.all([
    fetchDataset<GeoJSON.FeatureCollection>('korea-sigungu.geojson', CHECKS.geojson, opts),
    fetchDataset<SnapshotPayload>('snapshot.json', CHECKS.snapshot, opts),
  ]);
  const core = buildCore(geojson, snapshot, {
    regionsRaw: snapshot.regions,
    devRaw: snapshot.development || [],
    cykRaw: deduplicateCheongyak(snapshot.cheongyak || []),
    weightsRaw: snapshot.weights || [],
    sourceMode: 'snapshot',
    fetchedAt: snapshot.fetchedAt,
  });
  return { core, geojson, districts: new DistrictIndex(geojson), snapshot };
}

export async function loadReports(): Promise<Record<string, DistrictReport>> {
  return fetchDataset<Record<string, DistrictReport>>('district-reports.json', CHECKS.object);
}

const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));

/** 수도권 전체 단지. 좌표 검증까지 끝난 것만 돌려주며, 화면이 멈추지 않게 나눠서 검사한다. */
export async function loadApts(
  geojson: GeoJSON.FeatureCollection,
  districts: DistrictIndex,
  opts: DatasetOptions = {}
): Promise<{ apts: RealAptComplex[]; tradeDate: string; trades: TradeCoverage }> {
  const payload = await fetchDataset<{ rows: (string | number)[][]; coverage?: Record<string, { through: string; source: string }>; sources?: TradeCoverage['official'] }>('sudogwon-apts.json', CHECKS.apts, opts);
  await nextTask();
  const apts = payload.rows.map(
    (row, idx): RealAptComplex => ({
      id: `${idx}:${String(row[0] ?? '')}`,
      name: String(row[0] ?? ''),
      region: String(row[1] ?? ''),
      dong: String(row[2] ?? ''),
      lng: Number(row[3]),
      lat: Number(row[4]),
      buildYear: Number(row[5]) || 0,
      latestPrice: Number(row[6]) || 0,
      latestArea: positive(row[7]),
      latestDate: String(row[8] ?? ''),
      avgPrice: Number(row[9]) || 0,
      tradeCount: Number(row[10]) || 0,
      fresh: row[14] === 1,
      jeonse: positive(row[11]),
      jeonseRate: positive(row[12]),
      households: positive(row[13]),
      coordUsable: false,
    })
  );
  await nextTask();
  fillMissingRegionKeys(geojson, new Set(apts.map((a) => a.region)));
  const invalid = await findInvalidCoordinates(apts, districts, nextTask);
  for (const a of apts) a.coordUsable = !invalid.has(a.id);
  const through: TradeCoverage['through'] = {}, official: TradeCoverage['official'] = {};
  for (const a of apts) if (a.latestDate > (through[a.region] ?? '')) through[a.region] = a.latestDate;
  for (const [region, c] of Object.entries(payload.coverage ?? {})) {
    through[region] = c.through;
    if (payload.sources?.[c.source]) official[region] = payload.sources[c.source];
  }
  // 새로 계산하지 않은 지역 가운데 가장 늦은 날을 전체 기준일로 적는다. 갱신된 지역의 날짜로 덮어쓰지 않는다.
  const old = Object.keys(through).filter((r) => !official[r]);
  return { apts, tradeDate: latestDay((old.length ? old : Object.keys(through)).map((r) => through[r])), trades: { through, official } };
}

/** 실시간 자료. 화면을 막지 않고 뒤에서 받으며, 하나도 못 받으면 null (스냅샷 유지). */
export async function loadLive(geojson: GeoJSON.FeatureCollection, snapshot: SnapshotPayload): Promise<CoreDataset | null> {
  // 줄어들거나 형식이 다른 응답은 버리고 저장본을 쓴다. 일부만 온 자료를 전부인 것처럼 보이지 않는다.
  const get = async <T>(path: string, valid: (row: T) => boolean, atLeast = 1): Promise<T[] | null> => {
    try {
      const res = await fetch(`${LIVE_API_BASE}${path}`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return null;
      const json = (await res.json()) as { results?: T[] };
      return Array.isArray(json.results) && json.results.length >= atLeast && json.results.every((r) => r && valid(r)) ? json.results : null;
    } catch {
      return null;
    }
  };
  const [regions, dev, cyk, weights] = await Promise.all([
    get<RawRegion>('/api/regions', (r) => typeof r.region === 'string', snapshot.regions.length),
    get<DevelopmentProject>('/api/development', (d) => Boolean(d.region && d.project_name), snapshot.development?.length),
    get<CheongyakItem>('/api/cheongyak?limit=1000', (c) => typeof c.pblanc_name === 'string'),
    get<WeightRow>('/api/evaluation/weights', () => true),
  ]);
  const hits = [regions, dev, cyk, weights].filter(Boolean).length;
  if (!hits) return null;
  return buildCore(geojson, snapshot, {
    regionsRaw: regions ?? snapshot.regions,
    devRaw: dev ?? snapshot.development ?? [],
    cykRaw: deduplicateCheongyak(cyk ?? snapshot.cheongyak ?? []),
    weightsRaw: weights ?? snapshot.weights ?? [],
    sourceMode: hits === 4 ? 'live' : 'hybrid',
    fetchedAt: hits === 4 ? new Date().toISOString() : snapshot.fetchedAt,
  });
}

function buildCore(
  geojson: GeoJSON.FeatureCollection,
  snapshot: SnapshotPayload,
  raw: {
    regionsRaw: RawRegion[];
    devRaw: DevelopmentProject[];
    cykRaw: CheongyakItem[];
    weightsRaw: WeightRow[];
    sourceMode: CoreDataset['sourceMode'];
    fetchedAt: string;
  }
): CoreDataset {
  const { regionsRaw, devRaw, cykRaw, weightsRaw, sourceMode, fetchedAt } = raw;
  const monthlyMap: Record<string, RegionMonthlyBundle> = snapshot.monthly || {};

  // Build centroid + code lookup from GeoJSON features
  const geoLookup = new Map<string, { code: string; lng: number; lat: number }>();
  for (const feat of geojson.features) {
    const props = feat.properties || {};
    const regName = props.region as string | undefined;
    if (regName) {
      geoLookup.set(regName, {
        code: String(props.code || ''),
        lng: Number(props.cx || 127.0),
        lat: Number(props.cy || 37.5),
      });
    }
  }

  // Group dev projects & cheongyak by region
  const devByRegion = new Map<string, DevelopmentProject[]>();
  for (const d of devRaw) {
    const arr = devByRegion.get(d.region) || [];
    arr.push(d);
    devByRegion.set(d.region, arr);
  }
  const cykByRegion = new Map<string, CheongyakItem[]>();
  for (const c of cykRaw) {
    const arr = cykByRegion.get(c.region) || [];
    arr.push(c);
    cykByRegion.set(c.region, arr);
  }

  const enriched: EnrichedRegion[] = regionsRaw.map((r) => {
      const geo = geoLookup.get(r.region);
      const factors = parseFactors(r.factors);
      const mBundle = monthlyMap[r.region] || null;
      const latest = mBundle?.latest || null;
      const history = mBundle?.history || [];
      const rawProjects = devByRegion.get(r.region) || [];
      const devProjects = uniqueProjects(rawProjects).sort(
        (a, b) => (b.impact_score || 0) - (a.impact_score || 0)
      );
      const cykItems = cykByRegion.get(r.region) || [];

      let priceChange6m: number | null = null;
      if (history.length >= 6) {
        const end = history[history.length - 1]?.avg_price;
        const start = history[Math.max(0, history.length - 7)]?.avg_price;
        if (end && start && start > 0) {
          priceChange6m = ((end - start) / start) * 100;
        }
      }

      const provRaw = r.region.split(/\s+/)[0] || '';
      const baseScore = positive(r.total_score);
      const quality = assessRegion({
        score: baseScore,
        scoredAt: r.scored_at || '',
        factors,
        projects: rawProjects,
        month: latest?.year_month || '',
        tradesFrom: snapshot.miscoded?.[r.region] ?? null,
      });
      const gradeKey = quality.reliable ? gradeKeyFromRaw(r.grade, baseScore ?? undefined) : 'hold';

      const momFactor = factors['가격모멘텀'];
      const devImpactSum = devProjects.reduce((acc, d) => acc + (Number(d.impact_score) || 0), 0);

      return {
        region: r.region,
        shortName: shortRegionName(r.region),
        province: normalizeProvince(provRaw),
        code: geo?.code || '',
        lng: geo?.lng ?? 127.0,
        lat: geo?.lat ?? 37.5,
        baseScore,
        score: baseScore,
        quality,
        scoreDelta: 0,
        rank: null,
        gradeRaw: r.grade,
        gradeKey,
        gradeLabel: gradeLabelFromKey(gradeKey),
        factors,
        version: r.version || 'v3.0',
        scoredAt: r.scored_at || '',
        monthlyLatest: latest,
        monthlyHistory: history,
        monthlyPartial: Boolean(latest && mBundle?.partialFrom && latest.year_month >= mBundle.partialFrom),
        priceChange6m,
        devProjects,
        devCount: devProjects.length,
        devImpactSum,
        cheongyakItems: cykItems,
        avgPrice: positive(latest?.avg_price),
        jeonseRate: positive(latest?.jeonse_rate),
        tradeCount: latest?.trade_count ?? null,
        momentumPct: quality.tradesFrom ? null : parsePct(momFactor?.value),
      };
    });
  rankRegions(enriched);

  return {
    sourceMode,
    fetchedAt,
    regions: enriched,
    development: devRaw,
    cheongyak: cykRaw,
    weights: weightsRaw,
    monthlySource: snapshot.monthlySource,
    survey: snapshot.survey,
    scoreDate: latestDay(enriched.map((r) => r.scoredAt)),
    cheongyakEnd: latestDay(cykRaw.map((c) => c.pblanc_end || '')),
  };
}

export async function fetchLiveRegionDetail(
  regionName: string
): Promise<{ monthly: MonthlyStat[]; development: DevelopmentProject[]; cheongyak: CheongyakItem[] } | null> {
  try {
    const res = await fetch(`${LIVE_API_BASE}/api/regions/${encodeURIComponent(regionName)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const monthly: MonthlyStat[] = Array.isArray(data.monthly_stats)
      ? [...data.monthly_stats].sort((a, b) =>
          String(a.year_month).localeCompare(String(b.year_month))
        )
      : [];
    return {
      monthly,
      development: (Array.isArray(data.development) ? data.development : []),
      cheongyak: deduplicateCheongyak(Array.isArray(data.cheongyak) ? data.cheongyak : []),
    };
  } catch {
    return null;
  }
}

export function applyWeightSimulation(
  regions: EnrichedRegion[],
  multipliers: Record<string, number>
): void {
  const isDefault = SIMULATOR_FACTORS.every((f) => Math.abs((multipliers[f.key] ?? 1) - 1) < 0.01);

  for (const r of regions) {
    // 믿을 수 없는 점수는 가중치를 바꿔도 새 의견을 만들지 않는다.
    if (isDefault || !r.quality.reliable || r.baseScore == null) {
      r.score = r.baseScore;
      r.scoreDelta = 0;
      r.gradeKey = r.quality.reliable ? gradeKeyFromRaw(r.gradeRaw, r.baseScore ?? undefined) : 'hold';
      r.gradeLabel = gradeLabelFromKey(r.gradeKey);
      continue;
    }

    let delta = 0;
    let totalBoost = 0;
    for (const f of SIMULATOR_FACTORS) {
      const m = multipliers[f.key] ?? 1;
      const rawScore = Number(r.factors[f.key]?.score) || 0;
      const maxScore = FACTOR_MAX[f.key] || 10;
      const norm = Math.max(0, Math.min(1, rawScore / maxScore));
      // Shift relative to midpoint 0.62 with balanced gain so leaders stay differentiated
      delta += (m - 1) * (norm - 0.62) * maxScore * 0.48;
      totalBoost += Math.abs(m - 1);
    }
    let simulated = r.baseScore + delta;
    // Soft ceiling above 90 to preserve ranking separation instead of flat-capping at 99.5
    if (simulated > 90) {
      simulated = 90 + 9.0 * Math.tanh((simulated - 90) / 14);
    }
    simulated = Math.max(25, Math.min(99.0, simulated));
    r.score = Math.round(simulated * 10) / 10;
    r.scoreDelta = Math.round((r.score - r.baseScore) * 10) / 10;
    if (totalBoost > 0.01) {
      r.gradeKey = gradeKeyFromRaw('', r.score);
      r.gradeLabel = gradeLabelFromKey(r.gradeKey);
    }
  }

  rankRegions(regions);
}

/** 모든 지역 점수를 지금 써도 될 때만 순위를 매긴다. 하나라도 아니면 순위를 비우고 이름순으로 둔다. */
function rankRegions(regions: EnrichedRegion[]): void {
  const ok = regions.length > 0 && regions.every((r) => r.quality.reliable);
  regions.sort((a, b) => (ok ? (b.score ?? -1) - (a.score ?? -1) : a.region.localeCompare(b.region, 'ko')));
  regions.forEach((r, i) => (r.rank = ok ? i + 1 : null));
}

/** 이 지표를 지금 값으로 써도 되는지. 아니면 값과 기준 달만 보이고 줄 세우지 않는다. */
export function isMetricCurrent(r: EnrichedRegion, metric: MetricKey): boolean {
  if (getMetricValue(r, metric) == null) return false;
  if (metric === 'score') return r.quality.reliable;
  if (metric === 'momentum') return !isStale(r.quality.scoreDate);
  return metric === 'development' || !r.quality.monthlyStale;
}

export function getMetricValue(r: EnrichedRegion, metric: MetricKey): number | null {
  switch (metric) {
    case 'score':
      return r.score;
    case 'price':
      return r.avgPrice;
    case 'jeonse':
      return r.jeonseRate;
    case 'momentum':
      return r.momentumPct;
    case 'volume':
      return r.tradeCount;
    case 'development':
      return r.devImpactSum;
  }
}

export function getMetricNormalized(
  r: EnrichedRegion,
  metric: MetricKey,
  bounds: { min: number; max: number }
): number {
  const val = getMetricValue(r, metric);
  if (val == null) return 0;
  const span = Math.max(0.0001, bounds.max - bounds.min);
  return Math.max(0, Math.min(1, (val - bounds.min) / span));
}

export function computeMetricBounds(
  regions: EnrichedRegion[],
  metric: MetricKey
): { min: number; max: number } {
  if (!regions.length) return { min: 0, max: 100 };
  if (metric === 'score') return { min: 38, max: 94 };
  if (metric === 'price') return { min: 1.5, max: 31 };
  if (metric === 'jeonse') return { min: 30, max: 88 };
  if (metric === 'momentum') {
    const vals = regions.flatMap((r) => r.momentumPct ?? []);
    return { min: Math.min(-5, ...vals), max: Math.max(15, ...vals) };
  }
  if (metric === 'volume') {
    const vals = regions.flatMap((r) => r.tradeCount ?? []);
    return { min: 0, max: Math.max(100, ...vals) };
  }
  const vals = regions.map((r) => r.devImpactSum);
  return { min: 0, max: Math.max(10, ...vals) };
}

/** 자료에 없는 값은 '—' 로 적는다. */
export function fmt(val: number | null | undefined, digits: number, unit: string): string {
  return val == null ? '—' : `${val.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}${unit}`;
}

export function formatMetricValue(r: EnrichedRegion, metric: MetricKey): string {
  switch (metric) {
    case 'score':
      return fmt(r.score, 1, '점');
    case 'price':
      return fmt(r.avgPrice, 1, '억');
    case 'jeonse':
      return fmt(r.jeonseRate, 1, '%');
    case 'momentum':
      return `${(r.momentumPct ?? 0) > 0 ? '+' : ''}${fmt(r.momentumPct, 1, '%')}`;
    case 'volume':
      return fmt(r.tradeCount, 0, '건');
    case 'development':
      return r.devCount > 0 ? `고유 ${r.devCount}건` : '0건';
  }
}

export function hexLerp(hexA: string, hexB: string, t: number): string {
  const c = Math.max(0, Math.min(1, t));
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const rr = Math.round(ar + (br - ar) * c);
  const rg = Math.round(ag + (bg - ag) * c);
  const rb = Math.round(ab + (bb - ab) * c);
  return `#${((1 << 24) | (rr << 16) | (rg << 8) | rb).toString(16).slice(1)}`;
}

export function colorForMetric(
  r: EnrichedRegion,
  metric: MetricKey,
  norm: number,
  gradeColors: Record<GradeKey, string>
): string {
  if (getMetricValue(r, metric) == null) return gradeColors.hold;
  if (metric === 'score') {
    return gradeColors[r.gradeKey];
  }
  const palettes: Record<Exclude<MetricKey, 'score'>, [string, string, string]> = {
    price: ['#38bdf8', '#f59e0b', '#ff3b5c'],
    jeonse: ['#6366f1', '#10e8a5', '#fde047'],
    momentum: ['#6366f1', '#22d3ee', '#ff4d6d'],
    volume: ['#475569', '#06b6d4', '#10e8a5'],
    development: ['#334155', '#f59e0b', '#fde047'],
  };
  const [c0, c1, c2] = palettes[metric];
  return norm < 0.5 ? hexLerp(c0, c1, norm * 2) : hexLerp(c1, c2, (norm - 0.5) * 2);
}
