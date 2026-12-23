import { FACTOR_MAX, LIVE_API_BASE, SIMULATOR_FACTORS } from './constants';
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
  RegionMonthlyBundle,
  SnapshotPayload,
  WeightRow,
} from './types';

export interface LoadedDataset {
  sourceMode: 'live' | 'hybrid' | 'snapshot';
  fetchedAt: string;
  regions: EnrichedRegion[];
  geojson: GeoJSON.FeatureCollection;
  development: DevelopmentProject[];
  cheongyak: CheongyakItem[];
  weights: WeightRow[];
  districtReports: Record<string, DistrictReport>;
  sudogwonApts: RealAptComplex[];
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
  return '매도';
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

function parsePct(val: string | number | undefined): number {
  if (val == null) return 0;
  const num = parseFloat(String(val).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(num) ? num : 0;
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

function deduplicateDev(items: DevelopmentProject[]): DevelopmentProject[] {
  const seen = new Set<string>();
  const out: DevelopmentProject[] = [];
  for (const d of items) {
    const key = `${d.region}::${d.project_name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

export async function loadDataset(): Promise<LoadedDataset> {
  // Always load bundled GeoJSON + snapshot + district dong reports + 수도권 전체 단지.
  const [geoRes, snapRes, repRes, aptsRes] = await Promise.all([
    fetch('./data/korea-sigungu.geojson'),
    fetch('./data/snapshot.json'),
    fetch('./data/district-reports.json').catch(() => null),
    fetch('./data/sudogwon-apts.json').catch(() => null),
  ]);

  if (!geoRes.ok || !snapRes.ok) {
    throw new Error('기본 지도 또는 스냅샷 데이터를 불러오지 못했습니다.');
  }

  const geojson = (await geoRes.json()) as GeoJSON.FeatureCollection;
  const snapshot = (await snapRes.json()) as SnapshotPayload;
  const districtReports: Record<string, DistrictReport> =
    repRes && repRes.ok ? ((await repRes.json()) as Record<string, DistrictReport>) : {};

  let sudogwonApts: RealAptComplex[] = [];
  if (aptsRes && aptsRes.ok) {
    try {
      const payload = (await aptsRes.json()) as {
        rows?: (string | number)[][];
      };
      if (Array.isArray(payload.rows)) {
        sudogwonApts = payload.rows.map((row, idx) => ({
          id: `${idx}:${String(row[0] ?? '')}`,
          name: String(row[0] ?? ''),
          region: String(row[1] ?? ''),
          dong: String(row[2] ?? ''),
          lng: Number(row[3]) || 127.0,
          lat: Number(row[4]) || 37.5,
          buildYear: Number(row[5]) || 0,
          latestPrice: Number(row[6]) || 0,
          latestArea: Number(row[7]) || 84,
          latestDate: String(row[8] ?? ''),
          avgPrice: Number(row[9]) || 0,
          tradeCount: Number(row[10]) || 0,
          jeonse: Number(row[11]) || 0,
          jeonseRate: Number(row[12]) || 0,
          households: Number(row[13]) || 0,
        }));
      }
    } catch {
      sudogwonApts = [];
    }
  }

  let regionsRaw = snapshot.regions;
  let devRaw = deduplicateDev(snapshot.development || []);
  let cykRaw = snapshot.cheongyak || [];
  let weightsRaw = snapshot.weights || [];
  const monthlyMap: Record<string, RegionMonthlyBundle> = { ...(snapshot.monthly || {}) };
  let sourceMode: LoadedDataset['sourceMode'] = 'snapshot';
  let fetchedAt = snapshot.fetchedAt;

  // Try refreshing from live Cloudflare Worker API (CORS * enabled).
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    const [rResp, dResp, cResp, wResp] = await Promise.allSettled([
      fetch(`${LIVE_API_BASE}/api/regions`, { signal: controller.signal }),
      fetch(`${LIVE_API_BASE}/api/development`, { signal: controller.signal }),
      fetch(`${LIVE_API_BASE}/api/cheongyak?limit=100`, { signal: controller.signal }),
      fetch(`${LIVE_API_BASE}/api/evaluation/weights`, { signal: controller.signal }),
    ]);
    window.clearTimeout(timer);

    let liveHits = 0;
    if (rResp.status === 'fulfilled' && rResp.value.ok) {
      const json = await rResp.value.json();
      if (Array.isArray(json.results) && json.results.length > 0) {
        regionsRaw = json.results;
        liveHits++;
      }
    }
    if (dResp.status === 'fulfilled' && dResp.value.ok) {
      const json = await dResp.value.json();
      if (Array.isArray(json.results) && json.results.length > 0) {
        devRaw = deduplicateDev(json.results);
        liveHits++;
      }
    }
    if (cResp.status === 'fulfilled' && cResp.value.ok) {
      const json = await cResp.value.json();
      if (Array.isArray(json.results) && json.results.length > 0) {
        cykRaw = json.results;
        liveHits++;
      }
    }
    if (wResp.status === 'fulfilled' && wResp.value.ok) {
      const json = await wResp.value.json();
      if (Array.isArray(json.results) && json.results.length > 0) {
        weightsRaw = json.results;
        liveHits++;
      }
    }

    if (liveHits >= 3) {
      sourceMode = 'live';
      fetchedAt = new Date().toISOString();
    } else if (liveHits > 0) {
      sourceMode = 'hybrid';
    }
  } catch {
    // Graceful silent fallback to bundled snapshot.
    sourceMode = 'snapshot';
  }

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

  const enriched: EnrichedRegion[] = regionsRaw
    .map((r) => {
      const geo = geoLookup.get(r.region);
      const factors = parseFactors(r.factors);
      const mBundle = monthlyMap[r.region] || null;
      const latest = mBundle?.latest || null;
      const history = mBundle?.history || [];
      const devProjects = (devByRegion.get(r.region) || []).sort(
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
      const baseScore = Number(r.total_score) || 0;
      const gradeKey = gradeKeyFromRaw(r.grade, baseScore);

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
        scoreDelta: 0,
        rank: 0,
        gradeRaw: r.grade,
        gradeKey,
        gradeLabel: gradeLabelFromKey(gradeKey),
        factors,
        version: r.version || 'v3.0',
        scoredAt: r.scored_at || '',
        monthlyLatest: latest,
        monthlyHistory: history,
        priceChange6m,
        devProjects,
        devCount: devProjects.length,
        devImpactSum,
        cheongyakItems: cykItems,
        avgPrice: Number(latest?.avg_price) || 0,
        jeonseRate: Number(latest?.jeonse_rate) || 0,
        tradeCount: Number(latest?.trade_count) || 0,
        momentumPct: parsePct(momFactor?.value),
        momentumScore: Number(momFactor?.score) || 0,
      };
    })
    .sort((a, b) => b.baseScore - a.baseScore);

  enriched.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  return {
    sourceMode,
    fetchedAt,
    regions: enriched,
    geojson,
    development: devRaw,
    cheongyak: cykRaw,
    weights: weightsRaw,
    districtReports,
    sudogwonApts,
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
      development: deduplicateDev(Array.isArray(data.development) ? data.development : []),
      cheongyak: Array.isArray(data.cheongyak) ? data.cheongyak : [],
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
    if (isDefault) {
      r.score = r.baseScore;
      r.scoreDelta = 0;
      r.gradeKey = gradeKeyFromRaw(r.gradeRaw, r.baseScore);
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

  const sorted = [...regions].sort((a, b) => b.score - a.score);
  sorted.forEach((r, idx) => {
    r.rank = idx + 1;
  });
}

export function getMetricValue(r: EnrichedRegion, metric: MetricKey): number {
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
    const vals = regions.map((r) => r.momentumPct);
    return { min: Math.min(-5, ...vals), max: Math.max(15, ...vals) };
  }
  if (metric === 'volume') {
    const vals = regions.map((r) => r.tradeCount);
    return { min: 0, max: Math.max(100, ...vals) };
  }
  const vals = regions.map((r) => r.devImpactSum);
  return { min: 0, max: Math.max(10, ...vals) };
}

export function formatMetricValue(r: EnrichedRegion, metric: MetricKey): string {
  switch (metric) {
    case 'score':
      return `${r.score.toFixed(1)}점`;
    case 'price':
      return r.avgPrice > 0 ? `${r.avgPrice.toFixed(1)}억` : '—';
    case 'jeonse':
      return r.jeonseRate > 0 ? `${r.jeonseRate.toFixed(1)}%` : '—';
    case 'momentum': {
      const sign = r.momentumPct > 0 ? '+' : '';
      return `${sign}${r.momentumPct.toFixed(1)}%`;
    }
    case 'volume':
      return `${Math.round(r.tradeCount).toLocaleString('ko-KR')}건`;
    case 'development':
      return r.devCount > 0 ? `${r.devCount}건 (${r.devImpactSum}점)` : '0건';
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
