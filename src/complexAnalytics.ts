/**
 * K-RE 3D Complex-Level Analytics Engine (단지별 심층 비교·포지셔닝 엔진)
 *
 * Pure TypeScript module computed entirely from loaded real MOLIT transaction data
 * (`sudogwon-apts.json`, 13,474 수도권 complexes) plus nearby OSM amenity analysis.
 * Zero extra network calls, zero fabricated metrics.
 */

import type { NearbyAnalysis } from './geoAnalysis';
import type { DistrictReport, EnrichedRegion, RealAptComplex } from './types';

export interface PeerComparisonRow {
  apt: RealAptComplex;
  sameDong: boolean;
  refPrice: number;
  gapEok: number | null;
  priceDiffPct: number | null;
}

export interface ComplexCheckpoint {
  kind: 'pro' | 'warn';
  label: string;
}

export interface ComplexBenchmark {
  dongCount: number;
  regionCount: number;
  dongAvgPrice: number;
  regionAvgPrice: number;
  dongAvgJeonseRate: number;
  regionAvgJeonseRate: number;
  priceRankInDong: number;
  priceRankInRegion: number;
  priceTopPctInRegion: number; // e.g. 8 means top 8% highest price in gu
  tradeRankInRegion: number;
  tradeTopPctInRegion: number;
  priceDiffVsDongPct: number | null;
  priceDiffVsRegionPct: number | null;
  realGapEok: number | null;
  jeonseSafetyLabel: string;
  liquidityLabel: string;
  liquidityTier: 'top' | 'high' | 'mid' | 'low';
  dongPriceMin: number;
  dongPriceMax: number;
  positionInDongPct: number; // 0..100 slider position within dong range
  peers: PeerComparisonRow[];
  checkpoints: ComplexCheckpoint[];
}

function refPriceOf(a: RealAptComplex): number {
  return a.avgPrice > 0 ? a.avgPrice : a.latestPrice;
}

function parseEok(s: string | undefined): number {
  if (!s) return 0;
  const n = parseFloat(String(s).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function analyzeComplexBenchmark(
  target: RealAptComplex,
  allApts: RealAptComplex[],
  region: EnrichedRegion | null,
  districtReport: DistrictReport | undefined,
  analysis: NearbyAnalysis | null
): ComplexBenchmark {
  const sameRegion = allApts.filter((a) => a.region === target.region);
  const sameDong = sameRegion.filter((a) => a.dong === target.dong);

  const targetPrice = refPriceOf(target);

  // Prices across same region / same dong
  const regPrices = sameRegion.map(refPriceOf).filter((p) => p > 0);
  const dongPrices = sameDong.map(refPriceOf).filter((p) => p > 0);

  const regionAvgFromApts = regPrices.length
    ? regPrices.reduce((s, v) => s + v, 0) / regPrices.length
    : 0;
  const dongAvgFromApts = dongPrices.length
    ? dongPrices.reduce((s, v) => s + v, 0) / dongPrices.length
    : 0;

  const dongRow = districtReport?.dongs.find((d) => d.dong === target.dong);
  const dongAvgPrice = parseEok(dongRow?.avgPrice) || dongAvgFromApts;
  const regionAvgPrice = (region && region.avgPrice > 0 ? region.avgPrice : 0) || regionAvgFromApts;

  // Jeonse rate averages (pure real complex data)
  const regJr = sameRegion.map((a) => a.jeonseRate).filter((v) => v >= 15 && v <= 100);
  const dongJr = sameDong.map((a) => a.jeonseRate).filter((v) => v >= 15 && v <= 100);
  const regionAvgJeonseRate = regJr.length
    ? regJr.reduce((s, v) => s + v, 0) / regJr.length
    : region?.jeonseRate || 0;
  const dongAvgJeonseRate = dongJr.length
    ? dongJr.reduce((s, v) => s + v, 0) / dongJr.length
    : regionAvgJeonseRate;

  // Ranks (1 = highest)
  const priceSortedRegion = [...sameRegion].sort((a, b) => refPriceOf(b) - refPriceOf(a));
  const priceSortedDong = [...sameDong].sort((a, b) => refPriceOf(b) - refPriceOf(a));
  const tradeSortedRegion = [...sameRegion].sort((a, b) => b.tradeCount - a.tradeCount);

  const priceRankInRegion = Math.max(1, priceSortedRegion.findIndex((a) => a.id === target.id) + 1);
  const priceRankInDong = Math.max(1, priceSortedDong.findIndex((a) => a.id === target.id) + 1);
  const tradeRankInRegion = Math.max(1, tradeSortedRegion.findIndex((a) => a.id === target.id) + 1);

  const regTotal = Math.max(1, sameRegion.length);
  const priceTopPctInRegion = Math.max(1, Math.round((priceRankInRegion / regTotal) * 100));
  const tradeTopPctInRegion = Math.max(1, Math.round((tradeRankInRegion / regTotal) * 100));

  const priceDiffVsDongPct =
    targetPrice > 0 && dongAvgPrice > 0
      ? Math.round(((targetPrice - dongAvgPrice) / dongAvgPrice) * 1000) / 10
      : null;
  const priceDiffVsRegionPct =
    targetPrice > 0 && regionAvgPrice > 0
      ? Math.round(((targetPrice - regionAvgPrice) / regionAvgPrice) * 1000) / 10
      : null;

  const dongPriceMin = dongPrices.length ? Math.min(...dongPrices) : targetPrice * 0.7;
  const dongPriceMax = dongPrices.length ? Math.max(...dongPrices) : targetPrice * 1.3;
  const span = Math.max(0.1, dongPriceMax - dongPriceMin);
  const positionInDongPct = Math.max(3, Math.min(97, Math.round(((targetPrice - dongPriceMin) / span) * 100)));

  // Real gap (매매평균 - 전세평균)
  const realGapEok =
    targetPrice > 0 && target.jeonse > 0 && targetPrice >= target.jeonse
      ? Math.round((targetPrice - target.jeonse) * 10) / 10
      : null;

  // Jeonse safety classification
  let jeonseSafetyLabel = '전세 데이터 없음';
  if (target.jeonseRate > 0) {
    if (target.jeonseRate >= 78) jeonseSafetyLabel = '역전세·보증금 주의';
    else if (target.jeonseRate >= 62) jeonseSafetyLabel = '하방경직성 높음';
    else if (target.jeonseRate >= 48) jeonseSafetyLabel = '균형 구간';
    else jeonseSafetyLabel = '실투자금 부담 높음';
  }

  // Liquidity tier (based on 2024+ transaction count inside gu)
  let liquidityTier: ComplexBenchmark['liquidityTier'] = 'mid';
  let liquidityLabel = '보통';
  if (target.tradeCount >= 180 || tradeTopPctInRegion <= 8) {
    liquidityTier = 'top';
    liquidityLabel = `최상위 (구 상위 ${tradeTopPctInRegion}%)`;
  } else if (target.tradeCount >= 60 || tradeTopPctInRegion <= 25) {
    liquidityTier = 'high';
    liquidityLabel = `활발 (구 상위 ${tradeTopPctInRegion}%)`;
  } else if (target.tradeCount < 15 || tradeTopPctInRegion >= 70) {
    liquidityTier = 'low';
    liquidityLabel = `거래 희소 (구 상위 ${tradeTopPctInRegion}%)`;
  } else {
    liquidityLabel = `보통 (구 상위 ${tradeTopPctInRegion}%)`;
  }

  // Comparable peers (prefer same dong, then same region, weighted by area/price/buildYear closeness)
  const candidates = sameRegion.filter((a) => a.id !== target.id && refPriceOf(a) > 0);
  const scorePeer = (a: RealAptComplex): number => {
    const pDiff = targetPrice > 0 ? Math.abs(refPriceOf(a) - targetPrice) / targetPrice : 0.5;
    const areaDiff = Math.abs((a.latestArea || 84) - (target.latestArea || 84)) / 84;
    const yearDiff =
      a.buildYear > 1950 && target.buildYear > 1950
        ? Math.abs(a.buildYear - target.buildYear) / 30
        : 0.35;
    const dongPenalty = a.dong === target.dong ? 0 : 0.48;
    const liqBonus = Math.min(0.18, Math.log10(Math.max(1, a.tradeCount)) * 0.06);
    return pDiff * 1.45 + areaDiff * 0.55 + yearDiff * 0.4 + dongPenalty - liqBonus;
  };

  const peers: PeerComparisonRow[] = candidates
    .sort((a, b) => scorePeer(a) - scorePeer(b))
    .slice(0, 5)
    .map((a) => {
      const rp = refPriceOf(a);
      const gap = rp > 0 && a.jeonse > 0 && rp >= a.jeonse ? Math.round((rp - a.jeonse) * 10) / 10 : null;
      const diffPct =
        targetPrice > 0 ? Math.round(((rp - targetPrice) / targetPrice) * 1000) / 10 : null;
      return {
        apt: a,
        sameDong: a.dong === target.dong,
        refPrice: Math.round(rp * 10) / 10,
        gapEok: gap,
        priceDiffPct: diffPct,
      };
    });

  // Deterministic checkpoints (100% grounded in real data)
  const checkpoints: ComplexCheckpoint[] = [];
  if (liquidityTier === 'top') {
    checkpoints.push({ kind: 'pro', label: `환금성 최상위 · 2024+ 실거래 ${target.tradeCount.toLocaleString('ko-KR')}건` });
  } else if (liquidityTier === 'low') {
    checkpoints.push({ kind: 'warn', label: `거래량 적음 (${target.tradeCount}건) · 호가 스프레드 주의` });
  }

  if (priceDiffVsDongPct !== null) {
    if (priceDiffVsDongPct >= 18) {
      checkpoints.push({ kind: 'pro', label: `${target.dong} 대장급 시세 (동 평균 +${priceDiffVsDongPct.toFixed(1)}%)` });
    } else if (priceDiffVsDongPct <= -12) {
      checkpoints.push({ kind: 'warn', label: `동 평균 대비 ${priceDiffVsDongPct.toFixed(1)}% · 연식/소형평형/입지 원인 점검 필요` });
    }
  }

  const age = target.buildYear > 1950 ? 2026 - target.buildYear : null;
  if (age !== null) {
    if (age <= 8) checkpoints.push({ kind: 'pro', label: `신축·준신축 (${target.buildYear}년, ${age}년차)` });
    else if (age >= 30) {
      checkpoints.push({
        kind: (region?.score ?? 0) >= 80 ? 'pro' : 'warn',
        label:
          (region?.score ?? 0) >= 80
            ? `구축 재건축 후보 (${target.buildYear}년, 사업성·분담금 확인)`
            : `노후 단지 (${target.buildYear}년, ${age}년차) · 수리비·배관 점검`,
      });
    }
  }

  if (target.jeonseRate >= 78) {
    checkpoints.push({ kind: 'warn', label: `전세가율 ${target.jeonseRate.toFixed(1)}% · 깡통전세·보증금 반환 리스크 주의` });
  } else if (target.jeonseRate >= 60 && target.jeonseRate < 75) {
    checkpoints.push({ kind: 'pro', label: `안정적 전세가율 (${target.jeonseRate.toFixed(1)}%) · 갭투자 하방 지지` });
  }

  if (analysis?.hasElementary300m) checkpoints.push({ kind: 'pro', label: '초품아 (초등학교 직선 약 300m 안)' });
  if (analysis?.stations.length && analysis.stations[0].distanceM <= 450) {
    checkpoints.push({ kind: 'pro', label: `역세권 (${analysis.stations[0].name} 직선 ${analysis.stations[0].distanceM}m)` });
  } else if (analysis && analysis.stations.length === 0) {
    checkpoints.push({ kind: 'warn', label: '직선 1.2km 안에 지하철역 없음 (자차·버스 의존)' });
  }

  return {
    dongCount: sameDong.length,
    regionCount: sameRegion.length,
    dongAvgPrice: Math.round(dongAvgPrice * 10) / 10,
    regionAvgPrice: Math.round(regionAvgPrice * 10) / 10,
    dongAvgJeonseRate: Math.round(dongAvgJeonseRate * 10) / 10,
    regionAvgJeonseRate: Math.round(regionAvgJeonseRate * 10) / 10,
    priceRankInDong,
    priceRankInRegion,
    priceTopPctInRegion,
    tradeRankInRegion,
    tradeTopPctInRegion,
    priceDiffVsDongPct,
    priceDiffVsRegionPct,
    realGapEok,
    jeonseSafetyLabel,
    liquidityLabel,
    liquidityTier,
    dongPriceMin: Math.round(dongPriceMin * 10) / 10,
    dongPriceMax: Math.round(dongPriceMax * 10) / 10,
    positionInDongPct,
    peers,
    checkpoints: checkpoints.slice(0, 5),
  };
}
