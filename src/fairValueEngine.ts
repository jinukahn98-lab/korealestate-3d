/**
 * 단지 참고 가격 계산 (검증되지 않은 가정 모음)
 *
 * 세 방식은 독립된 추정이 아니다. 방식 2는 72%가 방식 1의 값이고, 방식 3은 방식 1에 추세를 곱한 값이다.
 * 그래서 방식끼리 비슷하다는 사실로 신뢰도나 구간을 만들지 않고, 실제 매매가와 맞춰 본 적도 없으므로
 * 저평가·고평가나 매수 의견도 내지 않는다.
 *
 * 세대수·층수·전세·면적이 자료에 없으면 그 항목을 계산에서 빼고 omitted 에 적는다. 평균이나 기본값으로 채우지 않는다.
 * 오래됐거나 중복 집계된 지역 점수(RegionQuality)도 쓰지 않는다.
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
  /** 기준가의 면적. 모르면 null 이고 면적 환산을 하지 않는다 */
  refAreaSqm: number | null;
  targetAreaSqm: number | null;
  interestRatePct: number;
  fairPriceEok: number;
  premiumVsBasePct: number;
  estPyeongPriceMan: number | null;
  estJeonseEok: number | null;
  estGapEok: number | null;
  jeonseRatePct: number | null;
  impliedCapRatePct: number | null;
  methods: MethodResult[];
  hedonicBreakdown: HedonicBreakdownItem[];
  /** 계산에서 뺀 항목과 이유 */
  omitted: string[];
  /** 비교 가격과의 차이. 판정이 아니다 */
  comparison: {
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
  districtScore: number | null
): { logAdj: number; reason: string } {
  if (ageYears == null) return { logAdj: 0, reason: '연식 미상' };
  if (ageYears <= 5) return { logAdj: 0.11, reason: `신축 ${ageYears}년차` };
  if (ageYears <= 10) return { logAdj: 0.08 - ((ageYears - 5) / 5) * 0.04, reason: `준신축 ${ageYears}년차` };
  if (ageYears <= 18) return { logAdj: 0.04 - ((ageYears - 10) / 8) * 0.06, reason: `${ageYears}년차 감가` };
  if (ageYears <= 29) return { logAdj: -0.02 - ((ageYears - 18) / 11) * 0.06, reason: `구축 ${ageYears}년차` };

  // 30+ years: 재건축 J-curve option value depends heavily on land tier &사업성
  if (districtScore == null && category !== 'reconstruct') return { logAdj: 0, reason: '재건축 여부 미상' };
  const isPrimeReconstruct = category === 'reconstruct' || (districtScore ?? 0) >= 78;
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
function computeRecentTrendPct(region: EnrichedRegion | null): number | null {
  if (!region || region.quality.monthlyStale) return null;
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
  return null;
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
  const guPrice = region?.avgPrice ?? null;
  const officialScore = region?.quality.reliable ? region.score : null;
  const omitted: string[] = [];
  const rawBasePrice = realAvgPrice ?? dongPrice ?? realLatestPrice ?? guPrice ?? 0;

  const dongAvgArea = parseSqm(dongRow?.avgArea);
  // Note: realApt.avgPrice spans all traded unit sizes, so its anchor area is the dong typical area (clamped 59~115㎡),
  // NOT latestArea (which could be a 39㎡ studio or a 179㎡ penthouse outlier).
  const latestUnitAreaSqm = realApt?.latestArea && realApt.latestArea > 15 ? realApt.latestArea : null;
  const refArea = realAvgPrice || dongPrice ? dongAvgArea : realLatestPrice ? latestUnitAreaSqm : null;
  const refAreaSqm = refArea == null ? null : Math.round(realAvgPrice ? clamp(refArea, 59, 115) : refArea);
  const targetAreaSqm = refAreaSqm == null ? null : Math.round(options.targetAreaSqm ?? refAreaSqm);
  if (refAreaSqm == null) omitted.push('면적 환산 (기준가의 면적 자료 없음)');
  const isPrime = (officialScore ?? 0) >= 80 || complex?.category === 'luxury' || complex?.category === 'landmark';

  if (rawBasePrice <= 0) {
    return {
      hasData: false,
      basePriceLabel: '기준가 없음',
      basePriceEok: 0,
      refAreaSqm,
      targetAreaSqm,
      interestRatePct,
      fairPriceEok: 0,
      premiumVsBasePct: 0,
      estPyeongPriceMan: null,
      estJeonseEok: null,
      estGapEok: null,
      jeonseRatePct: null,
      impliedCapRatePct: null,
      methods: [],
      hedonicBreakdown: [],
      omitted,
      comparison: null,
    };
  }

  // Normalize anchor price to target exclusive area (㎡)
  const areaMult = targetAreaSqm != null && refAreaSqm != null ? areaPriceScale(targetAreaSqm, refAreaSqm, isPrime) : 1;
  const basePriceEok = rawBasePrice * areaMult;
  const basePriceLabel = realAvgPrice
    ? '단지 실거래 평균'
    : dongPrice && dongRow
      ? `${dongRow.dong} 평균`
      : region
        ? `${region.shortName} 평균`
        : '지역 평균';

  const floors = complex?.maxFloors ?? input.estFloors ?? null;
  const households = complex?.households ?? realApt?.households ?? null;
  if (floors == null) omitted.push('층수 (자료 없음)');
  if (households == null) omitted.push('세대수 (자료 없음)');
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
  const ageRes = koreanAgeAdjustment(ageYears, complex?.category, officialScore);
  if (ageYears == null || /미상$/.test(ageRes.reason)) omitted.push(`연식 보정 (${ageRes.reason})`);
  const ageLogAdj = ageRes.logAdj * (realAvgPrice ? 0.45 : 1.0);
  if (Math.abs(ageLogAdj) >= 0.005) {
    totalLog += ageLogAdj;
    breakdown.push({
      label: '연식 U-커브',
      pct: Math.round((Math.exp(ageLogAdj) - 1) * 1000) / 10,
      reason: ageRes.reason,
    });
  }

  // (f) Household liquidity (log scale), and recorded trade volume when households are unknown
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
  let floorReason = '';
  if (floors == null) {
    // 층수를 모르면 보정하지 않는다.
  } else if (floors >= 45) {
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
  const realJeonseRate =
    realApt?.jeonseRate != null && realApt.jeonseRate >= 15 && realApt.jeonseRate <= 110 ? realApt.jeonseRate : null;
  const guJeonseRate = region && !region.quality.monthlyStale ? region.jeonseRate : null;
  const knownJeonseRate = realJeonseRate ?? guJeonseRate;
  const jeonseRatePct = knownJeonseRate == null ? null : clamp(knownJeonseRate, 24, 88);
  // Higher-grade complexes command stronger jeonse retention relative to gu average
  const jeonseBase = jeonseRatePct == null ? null : basePriceEok * (jeonseRatePct / 100) * Math.exp(clamp(totalLog * 0.42, -0.08, 0.14));

  // Sticky market conversion rate (전월세전환율 moves slowly vs benchmark rates: ~0.22x slope)
  const conversionRatePct = clamp(4.55 + (interestRatePct - 3.8) * 0.22, 3.8, 5.4);

  // Expected long-term nominal growth (g) driven by location + ScorerV3 + prime tier
  const trend6m = computeRecentTrendPct(region);
  const expGrowthPct = clamp(
    0.85 + (loc.total - 60) * 0.02 + (isPrime ? 0.5 : 0) + (trend6m ?? 0) * 0.05,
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
  const incomePrice =
    jeonseBase == null
      ? null
      : clamp(
          ((jeonseBase * conversionRatePct) / impliedCapRatePct) * 0.28 + hedonicPrice * rateAnchorElasticity * 0.72,
          basePriceEok * 0.62,
          basePriceEok * 1.65
        );
  if (incomePrice == null) omitted.push('전세 환산 방식 (쓸 수 있는 전세 자료 없음)');

  // ------------------------------------------------------------------
  // Method 3: 모멘텀·수급 보정법 (Recent 12m Trend + KB수급지수 + 개발호재)
  // ------------------------------------------------------------------
  const factorOf = (key: string, field: 'score' | 'value'): number | null => {
    if (!region?.quality.reliable) return null;
    const n = parseFloat(String(region.factors[key]?.[field] ?? '').replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  const kbSupply = factorOf('KB수급지수', 'value');
  const devScore = factorOf('개발호재', 'score');
  if (region && !region.quality.reliable) omitted.push('KB수급·개발호재 (지역 점수 자료가 오래됐거나 중복 집계됨)');
  if (region?.quality.monthlyStale) omitted.push(`최근 추세 (월간 시세가 ${region.quality.month || '미상'}까지)`);
  const hasMomentum = trend6m != null || kbSupply != null || devScore != null;
  const momPrice = hasMomentum
    ? hedonicPrice *
      Math.exp(
        (kbSupply == null ? 0 : clamp((kbSupply - 100) * 0.0008, -0.03, 0.038)) +
          (devScore == null ? 0 : clamp((devScore - 4) * 0.006, -0.015, 0.025)) +
          (trend6m == null ? 0 : clamp(trend6m * 0.0032, -0.035, 0.048))
      )
    : null;

  // 쓸 수 있는 방식만 남기고 비중을 다시 100% 로 맞춘다.
  const used = [
    { key: 'hedonic' as const, label: '단지·입지 보정', price: hedonicPrice, w: wH, summary: '기준가에 역·학교·연식 등 가정치를 곱함' },
    {
      key: 'income' as const,
      label: '전세 환산',
      price: incomePrice,
      w: wI,
      summary: `환산율 ${conversionRatePct.toFixed(1)}% · 자본환원율 ${impliedCapRatePct.toFixed(2)}% 가정 · 72%는 위 값`,
    },
    {
      key: 'momentum' as const,
      label: '추세 보정',
      price: momPrice,
      w: wM,
      summary: ['위 값에 곱함', trend6m == null ? '' : `추세 ${trend6m >= 0 ? '+' : ''}${trend6m.toFixed(1)}%`, kbSupply == null ? '' : `KB수급 ${kbSupply.toFixed(0)}`]
        .filter(Boolean)
        .join(' · '),
    },
  ].filter((m): m is typeof m & { price: number } => m.price != null && m.w > 0);
  const usedWeight = used.reduce((acc, m) => acc + m.w, 0) || 1;
  const fairPriceRaw = used.length ? used.reduce((acc, m) => acc + m.price * m.w, 0) / usedWeight : hedonicPrice;
  const fairPriceEok = Math.round(fairPriceRaw * 10) / 10;
  const methods: MethodResult[] = used.map((m) => ({
    key: m.key,
    label: m.label,
    priceEok: Math.round(m.price * 10) / 10,
    weightPct: Math.round((m.w / usedWeight) * 100),
    diffFromBasePct: Math.round(((m.price - basePriceEok) / basePriceEok) * 1000) / 10,
    summary: m.summary,
  }));

  const estPyeongPriceMan = targetAreaSqm == null ? null : Math.round((fairPriceEok * 10000) / Math.max(5, targetAreaSqm / 3.3058));
  const estJeonseEok = jeonseBase == null ? null : Math.round(jeonseBase * 10) / 10;
  const estGapEok = estJeonseEok == null ? null : Math.round((fairPriceEok - estJeonseEok) * 10) / 10;
  const premiumVsBasePct = Math.round(((fairPriceEok - basePriceEok) / basePriceEok) * 1000) / 10;

  // 비교 가격: 입력한 호가, 없으면 같은 면적으로 환산할 수 있는 최근 실거래
  const asking = options.askingPriceEok && options.askingPriceEok > 0 ? options.askingPriceEok : null;
  const latestScaled =
    realLatestPrice && latestUnitAreaSqm != null && targetAreaSqm != null
      ? realLatestPrice * areaPriceScale(targetAreaSqm, latestUnitAreaSqm, isPrime)
      : null;
  const comparePrice = asking ?? latestScaled;
  const compareLabel = asking
    ? '입력한 호가'
    : latestUnitAreaSqm != null && targetAreaSqm != null && Math.abs(targetAreaSqm - latestUnitAreaSqm) >= 5
      ? `최근 실거래(${Math.round(latestUnitAreaSqm)}→${targetAreaSqm}㎡ 환산)`
      : '최근 실거래';

  return {
    hasData: true,
    basePriceLabel,
    basePriceEok: Math.round(basePriceEok * 10) / 10,
    refAreaSqm,
    targetAreaSqm,
    interestRatePct,
    fairPriceEok,
    premiumVsBasePct,
    estPyeongPriceMan,
    estJeonseEok,
    estGapEok,
    jeonseRatePct: jeonseRatePct == null ? null : Math.round(jeonseRatePct * 10) / 10,
    impliedCapRatePct: jeonseBase == null ? null : Math.round(impliedCapRatePct * 100) / 100,
    methods,
    hedonicBreakdown: breakdown,
    omitted,
    comparison:
      comparePrice == null
        ? null
        : {
            gapPct: Math.round(((comparePrice - fairPriceEok) / fairPriceEok) * 1000) / 10,
            compareLabel,
            comparePriceEok: Math.round(comparePrice * 10) / 10,
          },
  };
}
