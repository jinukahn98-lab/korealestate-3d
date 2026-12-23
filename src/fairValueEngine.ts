/**
 * K-RE 3D Standalone Fair Value Engine (3-방식 앙상블 적정가 산출 로직)
 *
 * Pure, framework-free TypeScript module so it can also be ported directly
 * to a Cloudflare Worker endpoint (e.g. GET /api/valuation) without changes.
 *
 * Method 1: 비교사례 헤도닉법 (Comparative Sales / Log-Additive Hedonic, 45%)
 *   - Anchor: actual dong average price (district reports) or gu average price (CF Worker)
 *   - Korean apartment age U-curve (신축 프리미엄 -> 감가 -> 재건축 J-curve option value)
 *   - Logarithmic household liquidity curve, floor/view curve, area elasticity (59/84/114㎡)
 *
 * Method 2: 수익환원·금리민감법 (Implied Rent Capitalization / Jeonse Floor, 30%)
 *   - Derives implied annual rent from district jeonse deposit & conversion rate (전월세전환율)
 *   - Gordon-style capitalization: P = AnnualRent / max(capFloor, r_rate + riskPrem - g_growth)
 *
 * Method 3: 모멘텀·수급 보정법 (Trend & Supply/Demand Adjustment, 25%)
 *   - Uses actual 12-month transaction price slope (damped), KB수급지수, 공급리스크, 개발호재
 */

import type { NearbyAnalysis } from './geoAnalysis';
import type { DistrictReport, EnrichedRegion, FlagshipComplex, RealAptComplex } from './types';

export interface FairValueOptions {
  /** Target exclusive area in ㎡. null = use dong average area (or 84㎡ fallback). */
  targetAreaSqm?: number | null;
  /** Assumed mortgage / benchmark interest rate in % (e.g. 3.8). */
  interestRatePct?: number;
  /** Optional user-entered asking / actual transaction price (억원) for mispricing check. */
  askingPriceEok?: number | null;
  /** Optional custom model weights (normalized automatically). */
  weights?: { hedonic: number; income: number; momentum: number };
}

export interface MethodResult {
  key: 'hedonic' | 'income' | 'momentum';
  label: string;
  priceEok: number;
  weightPct: number;
  diffFromBasePct: number;
  summary: string;
}

export interface HedonicBreakdownItem {
  label: string;
  pct: number;
  reason: string;
}

export interface FairValueOutput {
  hasData: boolean;
  basePriceLabel: string;
  basePriceEok: number;
  refAreaSqm: number;
  targetAreaSqm: number;
  interestRatePct: number;
  fairPriceEok: number;
  fairLowEok: number;
  fairHighEok: number;
  dispersionPct: number; // cross-model spread (std dev / mean)
  confidence: 'high' | 'medium' | 'low';
  confidenceLabel: string;
  premiumVsBasePct: number;
  estPyeongPriceMan: number;
  estJeonseEok: number;
  estGapEok: number;
  jeonseRatePct: number;
  impliedCapRatePct: number;
  methods: MethodResult[];
  hedonicBreakdown: HedonicBreakdownItem[];
  verdict: {
    status: 'undervalued' | 'fair' | 'overvalued';
    label: string;
    gapPct: number;
    compareLabel: string;
    comparePriceEok: number;
  } | null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function parseEok(s: string | undefined): number | null {
  if (!s) return null;
  const n = parseFloat(String(s).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseSqm(s: string | undefined): number | null {
  if (!s) return null;
  const n = parseFloat(String(s).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 10 ? n : null;
}

/**
 * Korean apartment age curve (log-space fractional adjustment).
 * Reflects신축 scarcity -> normal physical wear -> 재건축 option J-curve on prime land.
 */
function koreanAgeAdjustment(
  ageYears: number | null,
  category: FlagshipComplex['category'] | undefined,
  districtScore: number
): { logAdj: number; reason: string } {
  if (ageYears == null) return { logAdj: 0, reason: '연식 미상' };
  if (ageYears <= 5) return { logAdj: 0.11, reason: `신축 ${ageYears}년차` };
  if (ageYears <= 10) return { logAdj: 0.08 - ((ageYears - 5) / 5) * 0.04, reason: `준신축 ${ageYears}년차` };
  if (ageYears <= 18) return { logAdj: 0.04 - ((ageYears - 10) / 8) * 0.06, reason: `${ageYears}년차 감가` };
  if (ageYears <= 29) return { logAdj: -0.02 - ((ageYears - 18) / 11) * 0.06, reason: `구축 ${ageYears}년차` };

  // 30+ years: 재건축 J-curve option value depends heavily on land tier &사업성
  const isPrimeReconstruct = category === 'reconstruct' || districtScore >= 78;
  if (isPrimeReconstruct) {
    const rebound = Math.min(0.11, 0.03 + (ageYears - 30) * 0.0045);
    return { logAdj: rebound, reason: `${ageYears}년차 재건축 옵션` };
  }
  return { logAdj: -0.07, reason: `노후 ${ageYears}년차` };
}

/**
 * Non-linear area elasticity (전용면적별 평당가 탄력성).
 * In Korea, smaller units (59㎡) tend to trade slightly higher per ㎡ due to affordability/liquidity,
 * while large units (114㎡+) dip slightly unless in ultra-prime districts.
 */
function areaPriceScale(targetSqm: number, refSqm: number, isPrime: boolean): number {
  if (Math.abs(targetSqm - refSqm) < 0.5) return 1.0;
  const ratio = targetSqm / refSqm;
  const elasticity = isPrime ? 0.96 : 0.89;
  return Math.pow(ratio, elasticity);
}

/**
 * Compute damped annualized recent price slope from 12-month monthly history.
 */
function computeRecentTrendPct(region: EnrichedRegion | null): number {
  const hist = region?.monthlyHistory || [];
  if (hist.length >= 6) {
    const sorted = [...hist].sort((a, b) => a.year_month.localeCompare(b.year_month));
    const end = sorted[sorted.length - 1]?.avg_price;
    const start = sorted[Math.max(0, sorted.length - 7)]?.avg_price;
    if (end && start && start > 0) {
      const chg6m = ((end - start) / start) * 100;
      return clamp(chg6m, -10, 14);
    }
  }
  return clamp((region?.momentumPct ?? 0) * 0.6, -8, 12);
}

export function calculateFairValue(
  input: {
    region: EnrichedRegion | null;
    districtReport?: DistrictReport;
    complex: FlagshipComplex | null;
    realApt?: RealAptComplex | null;
    analysis: NearbyAnalysis;
    estFloors?: number;
    dongName?: string;
  },
  options: FairValueOptions = {}
): FairValueOutput {
  const { region, districtReport, complex, realApt, analysis } = input;
  const interestRatePct = clamp(options.interestRatePct ?? 3.8, 2.0, 7.0);

  const wRaw = options.weights ?? { hedonic: 0.45, income: 0.30, momentum: 0.25 };
  const wSum = Math.max(0.001, wRaw.hedonic + wRaw.income + wRaw.momentum);
  const wH = wRaw.hedonic / wSum;
  const wI = wRaw.income / wSum;
  const wM = wRaw.momentum / wSum;

  // Resolve anchor price (complex actual avg > dong actual avg > gu average)
  const targetDong = realApt?.dong || complex?.dong || input.dongName || '';
  const dongRow = districtReport?.dongs.find(
    (d) => targetDong && (d.dong === targetDong || targetDong.startsWith(d.dong) || d.dong.startsWith(targetDong))
  );
  const dongPrice = parseEok(dongRow?.avgPrice);
  const realAvgPrice = realApt && realApt.avgPrice > 0 ? realApt.avgPrice : null;
  const realLatestPrice = realApt && realApt.latestPrice > 0 ? realApt.latestPrice : null;
  const guPrice = region && region.avgPrice > 0 ? region.avgPrice : null;
  const rawBasePrice = realAvgPrice ?? dongPrice ?? realLatestPrice ?? guPrice ?? 0;

  const dongAvgArea = parseSqm(dongRow?.avgArea);
  // Note: realApt.avgPrice spans all traded unit sizes, so its anchor area is the dong typical area (clamped 59~115㎡),
  // NOT latestArea (which could be a 39㎡ studio or a 179㎡ penthouse outlier).
  const refAreaSqm = Math.round(
    realAvgPrice
      ? clamp(dongAvgArea ?? 84, 59, 115)
      : realApt?.latestArea && realApt.latestArea > 15
        ? realApt.latestArea
        : (dongAvgArea ?? 84)
  );
  const latestUnitAreaSqm =
    realApt?.latestArea && realApt.latestArea > 15 ? realApt.latestArea : refAreaSqm;
  const targetAreaSqm = Math.round(options.targetAreaSqm ?? refAreaSqm);
  const isPrime = (region?.score ?? 0) >= 80 || complex?.category === 'luxury' || complex?.category === 'landmark';

  if (rawBasePrice <= 0) {
    return {
      hasData: false,
      basePriceLabel: '기준가 없음',
      basePriceEok: 0,
      refAreaSqm,
      targetAreaSqm,
      interestRatePct,
      fairPriceEok: 0,
      fairLowEok: 0,
      fairHighEok: 0,
      dispersionPct: 0,
      confidence: 'low',
      confidenceLabel: '데이터 부족',
      premiumVsBasePct: 0,
      estPyeongPriceMan: 0,
      estJeonseEok: 0,
      estGapEok: 0,
      jeonseRatePct: 0,
      impliedCapRatePct: 0,
      methods: [],
      hedonicBreakdown: [],
      verdict: null,
    };
  }

  // Normalize anchor price to target exclusive area (㎡)
  const areaMult = areaPriceScale(targetAreaSqm, refAreaSqm, isPrime);
  const basePriceEok = rawBasePrice * areaMult;
  const basePriceLabel = realAvgPrice
    ? '단지 실거래 평균'
    : dongPrice && dongRow
      ? `${dongRow.dong} 평균`
      : region
        ? `${region.shortName} 평균`
        : '지역 평균';

  const floors = complex ? complex.maxFloors : Math.max(1, input.estFloors ?? 15);
  const rawHouseholds = complex?.households ?? (realApt?.households && realApt.households > 0 ? realApt.households : null);
  const households = rawHouseholds != null && rawHouseholds > 0 ? rawHouseholds : null;
  const builtYear = complex?.builtYear || (realApt?.buildYear && realApt.buildYear > 1950 ? realApt.buildYear : 0);
  const ageYears = builtYear > 1950 ? Math.max(0, 2026 - builtYear) : null;
  const loc = analysis.scores;

  // ------------------------------------------------------------------
  // Method 1: 비교사례 헤도닉법 (Log-Additive Hedonic, prevents runaway stacking)
  // ------------------------------------------------------------------
  const breakdown: HedonicBreakdownItem[] = [];
  let totalLog = 0;

  // (a) Transit + Job proximity exponential decay
  const st0 = analysis.stations[0];
  const transitLog = st0 ? clamp(0.055 * Math.exp(-st0.distanceM / 620) - 0.015, -0.04, 0.05) : -0.04;
  // (b) School (초품아 discrete bump + continuous school quality)
  const schoolLog = clamp((loc.school - 68) * 0.0016 + (analysis.hasElementary300m ? 0.032 : 0), -0.05, 0.075);
  // (c) Job proximity (exponential decay toward Tier-1/2 business district)
  const j0 = analysis.nearestJobs[0];
  const jobLog = j0 ? clamp(0.05 * Math.exp(-j0.distanceKm / 8.5) - 0.018, -0.04, 0.04) : 0;
  // (d) Park / Retail / Hospital livability
  const lifeRaw = (loc.park * 0.35 + loc.retail * 0.35 + loc.hospital * 0.30 - 65) * 0.0014;
  const lifeLog = clamp(lifeRaw, -0.04, 0.055);

  // Dampen location adjustment slightly when already anchored on the complex's OWN real average trade price
  const locScale = realAvgPrice ? 0.45 : 1.0;
  const locationLog = clamp((transitLog + schoolLog + jobLog + lifeLog) * locScale, -0.14, 0.17);
  totalLog += locationLog;
  breakdown.push({
    label: '입지 헤도닉',
    pct: Math.round((Math.exp(locationLog) - 1) * 1000) / 10,
    reason: [
      st0 ? `${st0.name} ${st0.distanceM}m` : '비역세권',
      analysis.hasElementary300m ? '초품아' : `학군 ${loc.school}`,
      j0 ? `${j0.hub.short} ${j0.distanceKm}km` : null,
    ]
      .filter(Boolean)
      .join(' · '),
  });

  // (e) Age U-curve (신축 -> 감가 -> 재건축 J-curve)
  const ageRes = koreanAgeAdjustment(ageYears, complex?.category, region?.score ?? 65);
  const ageLogAdj = ageRes.logAdj * (realAvgPrice ? 0.45 : 1.0);
  if (Math.abs(ageLogAdj) >= 0.005) {
    totalLog += ageLogAdj;
    breakdown.push({
      label: '연식 U-커브',
      pct: Math.round((Math.exp(ageLogAdj) - 1) * 1000) / 10,
      reason: ageRes.reason,
    });
  }

  // (f) Household liquidity (log scale) — or tradeCount proxy when households unavailable
  if (households != null && households > 0) {
    const scaleLog =
      complex?.category === 'luxury' && households < 1000
        ? 0.04
        : clamp(Math.log10(households / 500) * 0.055 * (realAvgPrice ? 0.55 : 1.0), -0.04, 0.068);
    if (Math.abs(scaleLog) >= 0.005) {
      totalLog += scaleLog;
      breakdown.push({
        label: '세대수 유동성',
        pct: Math.round((Math.exp(scaleLog) - 1) * 1000) / 10,
        reason: `${households.toLocaleString('ko-KR')}세대`,
      });
    }
  } else if (realApt && realApt.tradeCount > 0) {
    const liqLog = clamp(Math.log10(Math.max(1, realApt.tradeCount) / 35) * 0.032, -0.03, 0.042);
    if (Math.abs(liqLog) >= 0.005) {
      totalLog += liqLog;
      breakdown.push({
        label: '거래 유동성',
        pct: Math.round((Math.exp(liqLog) - 1) * 1000) / 10,
        reason: `2024+ 실거래 ${realApt.tradeCount.toLocaleString('ko-KR')}건`,
      });
    }
  }

  // (g) Floor / view premium
  let floorLog = 0;
  let floorReason = `${floors}층`;
  if (floors >= 45) {
    floorLog = 0.075;
    floorReason = `${floors}층 초고층 조망`;
  } else if (floors >= 28) {
    floorLog = 0.038;
    floorReason = `${floors}층 고층`;
  } else if (floors <= 5 && complex?.category !== 'luxury') {
    floorLog = -0.055;
    floorReason = `${floors}층 저층`;
  }
  if (Math.abs(floorLog) >= 0.005) {
    totalLog += floorLog;
    breakdown.push({
      label: '층수·조망',
      pct: Math.round((Math.exp(floorLog) - 1) * 1000) / 10,
      reason: floorReason,
    });
  }

  // (h) Brand / scarcity premium
  if (complex?.category === 'luxury') {
    totalLog += 0.13;
    breakdown.push({ label: '하이엔드 희소성', pct: Math.round((Math.exp(0.13) - 1) * 1000) / 10, reason: complex.tag });
  } else if (complex?.category === 'landmark') {
    totalLog += 0.15;
    breakdown.push({ label: '랜드마크 상징성', pct: Math.round((Math.exp(0.15) - 1) * 1000) / 10, reason: complex.tag });
  } else if (complex?.category === 'sky') {
    totalLog += 0.055;
    breakdown.push({ label: '스카이라인 프리미엄', pct: Math.round((Math.exp(0.055) - 1) * 1000) / 10, reason: complex.tag });
  }

  const hedonicPrice = basePriceEok * Math.exp(clamp(totalLog, -0.25, 0.42));

  // ------------------------------------------------------------------
  // Method 2: 수익환원·금리민감법 (Implied Rent Capitalization)
  // ------------------------------------------------------------------
  const realJeonseRate = realApt && realApt.jeonseRate >= 15 && realApt.jeonseRate <= 110 ? realApt.jeonseRate : null;
  const jeonseRatePct = clamp(
    realJeonseRate ?? (region?.jeonseRate && region.jeonseRate > 0 ? region.jeonseRate : 52),
    24,
    88
  );
  // Higher-grade complexes command stronger jeonse retention relative to gu average
  const jeonseBase = basePriceEok * (jeonseRatePct / 100) * Math.exp(clamp(totalLog * 0.42, -0.08, 0.14));

  // Sticky market conversion rate (전월세전환율 moves slowly vs benchmark rates: ~0.22x slope)
  const conversionRatePct = clamp(4.55 + (interestRatePct - 3.8) * 0.22, 3.8, 5.4);
  const impliedAnnualRentEok = jeonseBase * (conversionRatePct / 100);

  // Expected long-term nominal growth (g) driven by location + ScorerV3 + prime tier
  const trend6m = computeRecentTrendPct(region);
  const expGrowthPct = clamp(
    0.85 + (loc.total - 60) * 0.02 + (isPrime ? 0.5 : 0) + trend6m * 0.05,
    0.4,
    2.6
  );
  // Equity/property risk premium adjusted by scarcity & location
  const riskPremPct = clamp(1.35 - (loc.total - 65) * 0.01 - (isPrime ? 0.25 : 0), 0.75, 1.85);
  // Gordon-style implied cap rate responds strongly to interest rate changes (~0.85x slope => dP/dr < 0)
  const capRateRaw = 2.65 + (interestRatePct - 3.8) * 0.85 + (riskPremPct - 1.2) - (expGrowthPct - 1.4);
  const impliedCapRatePct = clamp(capRateRaw, 1.65, 5.4);

  // Blend Gordon capitalized price with anchor-preserving rate elasticity (strictly decreasing in r)
  const rateAnchorElasticity = Math.exp(-0.085 * (interestRatePct - 3.8));
  const rawGordon = impliedAnnualRentEok / (impliedCapRatePct / 100);
  const incomePrice = clamp(rawGordon * 0.28 + hedonicPrice * rateAnchorElasticity * 0.72, basePriceEok * 0.62, basePriceEok * 1.65);

  // ------------------------------------------------------------------
  // Method 3: 모멘텀·수급 보정법 (Recent 12m Trend + KB수급지수 + 개발호재)
  // ------------------------------------------------------------------
  const kbSupplyRaw = parseFloat(String(region?.factors?.['KB수급지수']?.value ?? '100').replace(/[^0-9.]/g, '')) || 100;
  const kbAdj = clamp((kbSupplyRaw - 100) * 0.0008, -0.03, 0.038);
  const devScoreRaw = Number(region?.factors?.['개발호재']?.score ?? 4);
  const devAdj = clamp((devScoreRaw - 4) * 0.006, -0.015, 0.025);
  const trendAdj = clamp(trend6m * 0.0032, -0.035, 0.048);
  const momPrice = hedonicPrice * Math.exp(kbAdj + devAdj + trendAdj);

  // ------------------------------------------------------------------
  // Weighted 3-Method Ensemble & Dispersion Confidence
  // ------------------------------------------------------------------
  const fairPriceRaw = hedonicPrice * wH + incomePrice * wI + momPrice * wM;
  const fairPriceEok = Math.round(fairPriceRaw * 10) / 10;

  const mean = (hedonicPrice + incomePrice + momPrice) / 3;
  const variance =
    (Math.pow(hedonicPrice - mean, 2) + Math.pow(incomePrice - mean, 2) + Math.pow(momPrice - mean, 2)) / 3;
  const dispersionPct = Math.round((Math.sqrt(variance) / Math.max(0.1, mean)) * 1000) / 10;

  // Dynamic confidence band from cross-model spread (min ±4%, max ±11%)
  const bandFrac = clamp(Math.max(0.045, (dispersionPct / 100) * 1.15), 0.045, 0.11);
  const fairLowEok = Math.round(fairPriceRaw * (1 - bandFrac) * 10) / 10;
  const fairHighEok = Math.round(fairPriceRaw * (1 + bandFrac) * 10) / 10;

  const confidence: FairValueOutput['confidence'] =
    dispersionPct <= 4.5 ? 'high' : dispersionPct <= 8.5 ? 'medium' : 'low';
  const confidenceLabel =
    confidence === 'high' ? '높음 (모델 일치)' : confidence === 'medium' ? '보통' : '낮음 (변동성 주의)';

  const methods: MethodResult[] = [
    {
      key: 'hedonic',
      label: '비교사례 헤도닉',
      priceEok: Math.round(hedonicPrice * 10) / 10,
      weightPct: Math.round(wH * 100),
      diffFromBasePct: Math.round(((hedonicPrice - basePriceEok) / basePriceEok) * 1000) / 10,
      summary: `입지·연식U커브·규모·층수 로그 보정`,
    },
    {
      key: 'income',
      label: '수익환원 (금리민감)',
      priceEok: Math.round(incomePrice * 10) / 10,
      weightPct: Math.round(wI * 100),
      diffFromBasePct: Math.round(((incomePrice - basePriceEok) / basePriceEok) * 1000) / 10,
      summary: `전월세전환율 ${conversionRatePct.toFixed(1)}% · 캡레이트 ${impliedCapRatePct.toFixed(2)}%`,
    },
    {
      key: 'momentum',
      label: '모멘텀·수급 보정',
      priceEok: Math.round(momPrice * 10) / 10,
      weightPct: Math.round(wM * 100),
      diffFromBasePct: Math.round(((momPrice - basePriceEok) / basePriceEok) * 1000) / 10,
      summary: `추세 ${trend6m >= 0 ? '+' : ''}${trend6m.toFixed(1)}% · KB수급 ${kbSupplyRaw.toFixed(0)}`,
    },
  ];

  const refPyeong = Math.max(5, targetAreaSqm / 3.3058);
  const estPyeongPriceMan = Math.round((fairPriceEok * 10000) / refPyeong);
  const estJeonseEok = Math.round(jeonseBase * 10) / 10;
  const estGapEok = Math.round((fairPriceEok - estJeonseEok) * 10) / 10;
  const premiumVsBasePct = Math.round(((fairPriceEok - basePriceEok) / basePriceEok) * 1000) / 10;

  // Valuation verdict vs user-entered asking price (or latest real transaction normalized to targetAreaSqm)
  const asking = options.askingPriceEok && options.askingPriceEok > 0 ? options.askingPriceEok : null;
  const realLatestScaled = realLatestPrice
    ? realLatestPrice * areaPriceScale(targetAreaSqm, latestUnitAreaSqm, isPrime)
    : null;
  const comparePrice = asking ?? realLatestScaled ?? basePriceEok;
  const compareLabel = asking
    ? '입력 호가'
    : realLatestScaled
      ? Math.abs(targetAreaSqm - latestUnitAreaSqm) >= 5
        ? `최근 실거래(${Math.round(latestUnitAreaSqm)}→${targetAreaSqm}㎡ 환산)`
        : '최근 실거래'
      : basePriceLabel;
  // Positive gapPct means comparePrice is MORE expensive than fairPrice; negative means undervalued!
  const gapPct = Math.round(((comparePrice - fairPriceEok) / fairPriceEok) * 1000) / 10;
  const status: 'undervalued' | 'fair' | 'overvalued' =
    gapPct <= -4.0 ? 'undervalued' : gapPct >= 4.0 ? 'overvalued' : 'fair';
  const verdictLabel =
    status === 'undervalued' ? '저평가 (매수 유리)' : status === 'overvalued' ? '고평가 (신중 접근)' : '적정 범위 내';

  return {
    hasData: true,
    basePriceLabel,
    basePriceEok: Math.round(basePriceEok * 10) / 10,
    refAreaSqm,
    targetAreaSqm,
    interestRatePct,
    fairPriceEok,
    fairLowEok,
    fairHighEok,
    dispersionPct,
    confidence,
    confidenceLabel,
    premiumVsBasePct,
    estPyeongPriceMan,
    estJeonseEok,
    estGapEok,
    jeonseRatePct: Math.round(jeonseRatePct * 10) / 10,
    impliedCapRatePct: Math.round(impliedCapRatePct * 100) / 100,
    methods,
    hedonicBreakdown: breakdown,
    verdict: {
      status,
      label: verdictLabel,
      gapPct,
      compareLabel,
      comparePriceEok: Math.round(comparePrice * 10) / 10,
    },
  };
}
