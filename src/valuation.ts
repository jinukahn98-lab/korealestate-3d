import { calculateFairValue, type FairValueOptions, type FairValueOutput } from './fairValueEngine';
import { straightWalkLabel, type NearbyAnalysis } from './geoAnalysis';
import type { DistrictReport, EnrichedRegion, FlagshipComplex, RealAptComplex } from './types';

export interface ComplexFactorScore {
  key: string;
  label: string;
  score: number;
  max: number;
  color: string;
  detail: string;
}

export interface ComplexValuation {
  totalScore: number;
  grade: string;
  gradeLabel: string;
  gradeColor: string;
  gradeBg: string;
  factors: ComplexFactorScore[];
  fairValue: FairValueOutput;
}

export interface ValuationInput {
  region: EnrichedRegion | null;
  districtReport?: DistrictReport;
  complex: FlagshipComplex | null;
  realApt?: RealAptComplex | null;
  analysis: NearbyAnalysis;
  buildingHeightM?: number;
  estFloors?: number;
  dongName?: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function gradeFromScore(score: number): { grade: string; label: string; color: string; bg: string } {
  if (score >= 88) return { grade: 'S', label: '강력추천', color: '#ff4d6d', bg: 'rgba(255,77,109,0.16)' };
  if (score >= 78) return { grade: 'A', label: '우수', color: '#10e8a5', bg: 'rgba(16,232,165,0.15)' };
  if (score >= 68) return { grade: 'B', label: '양호', color: '#38bdf8', bg: 'rgba(56,189,248,0.15)' };
  if (score >= 56) return { grade: 'C', label: '보통', color: '#f59e0b', bg: 'rgba(245,158,11,0.15)' };
  return { grade: 'D', label: '신중', color: '#a78bfa', bg: 'rgba(167,139,250,0.16)' };
}

/**
 * Evaluates a complex's 8-factor score (0-100, S-D grade) and delegates
 * fair value estimation to the standalone 3-method `fairValueEngine`.
 */
export function evaluateComplex(
  input: ValuationInput,
  fairValueOptions: FairValueOptions = {}
): ComplexValuation {
  const { region, complex, realApt, analysis } = input;
  const loc = analysis.scores;

  const floors = complex ? complex.maxFloors : Math.max(1, input.estFloors ?? 15);
  const rawHouseholds = complex?.households ?? (realApt?.households && realApt.households > 0 ? realApt.households : null);
  const households = rawHouseholds != null && rawHouseholds > 0 ? rawHouseholds : null;
  const builtYear = complex?.builtYear || (realApt?.buildYear && realApt.buildYear > 1950 ? realApt.buildYear : 0);
  const age = builtYear > 1950 ? Math.max(0, 2026 - builtYear) : null;

  // (1) 교통·역세권 (18)
  const fTransit = clamp(Math.round((loc.transit / 100) * 18 * 10) / 10, 0, 18);
  const st0 = analysis.stations[0];
  const transitDetail = st0 ? `${st0.name} ${straightWalkLabel(st0)}` : '직선 1.2km 안에 역 없음';

  // (2) 학군·교육 (15)
  const regSchoolRaw = Number(region?.factors?.['학군']?.score);
  const regSchoolNorm = Number.isFinite(regSchoolRaw) ? clamp((regSchoolRaw / 8) * 100, 0, 100) : loc.school;
  const fSchool = clamp(Math.round(((loc.school * 0.68 + regSchoolNorm * 0.32) / 100) * 15 * 10) / 10, 0, 15);
  const sch0 = analysis.schools[0];
  const schoolDetail = analysis.hasElementary300m
    ? `초품아 · ${sch0?.name || '초등학교'} ${sch0?.distanceM ?? ''}m`
    : `${analysis.schools.length}개교${sch0 ? ` · ${sch0.name}` : ''}`;

  // (3) 직주근접 (15)
  const fJob = clamp(Math.round((loc.job / 100) * 15 * 10) / 10, 0, 15);
  const j0 = analysis.nearestJobs[0];
  const jobDetail = j0 ? `${j0.hub.short} ${j0.distanceKm.toFixed(1)}km` : '업무지구 거리 계산';

  // (4) 자연·쾌적성 (10)
  const fPark = clamp(Math.round((loc.park / 100) * 10 * 10) / 10, 0, 10);
  const p0 = analysis.parks[0];
  const parkDetail = p0 ? `${p0.name} ${p0.distanceM}m` : `공원 ${analysis.parks.length}곳`;

  // (5) 상권·생활 (10)
  const fRetail = clamp(Math.round((loc.retail / 100) * 10 * 10) / 10, 0, 10);
  const rt0 = analysis.retail[0];
  const retailDetail = rt0 ? `${rt0.name} ${rt0.distanceM}m` : `상권 ${analysis.retail.length}곳`;

  // (6) 의료·문화 (7)
  const cultureBoost = Math.min(100, analysis.culture.length * 14 + 28);
  const fMedCult = clamp(Math.round(((loc.hospital * 0.62 + cultureBoost * 0.38) / 100) * 7 * 10) / 10, 0, 7);
  const medCultDetail = `병원 ${analysis.hospitals.length} · 문화 ${analysis.culture.length}`;

  // (7) 단지 상품성 (15)
  let prodNorm = 48;
  if (floors >= 40) prodNorm += 20;
  else if (floors >= 28) prodNorm += 14;
  else if (floors >= 18) prodNorm += 8;
  else if (floors <= 4) prodNorm -= 10;

  if (households != null) {
    if (households >= 4000) prodNorm += 20;
    else if (households >= 2000) prodNorm += 14;
    else if (households >= 1000) prodNorm += 9;
    else if (complex?.category === 'luxury') prodNorm += 15;
  } else if (realApt && realApt.tradeCount > 0) {
    if (realApt.tradeCount >= 300) prodNorm += 20;
    else if (realApt.tradeCount >= 120) prodNorm += 14;
    else if (realApt.tradeCount >= 40) prodNorm += 8;
    else if (realApt.tradeCount <= 5) prodNorm -= 6;
  } else if (complex?.category === 'landmark') {
    prodNorm += 24;
  }

  if (age != null) {
    if (age <= 8) prodNorm += 18;
    else if (age <= 15) prodNorm += 11;
    else if (age >= 35 && (complex?.category === 'reconstruct' || (region?.score ?? 0) >= 80)) prodNorm += 12;
    else if (age >= 30) prodNorm -= 4;
  }
  const fProduct = Math.round((clamp(prodNorm, 25, 100) / 100) * 15 * 10) / 10;
  const prodDetail = [
    households
      ? `${households.toLocaleString('ko-KR')}세대`
      : realApt?.tradeCount
        ? `거래 ${realApt.tradeCount.toLocaleString('ko-KR')}건`
        : null,
    `${floors}층`,
    age != null ? `${age}년차` : '실측 높이 기반',
  ]
    .filter(Boolean)
    .join(' · ');

  // (8) 투자 모멘텀 (10)
  const regScore = region ? region.score : 62;
  const fMomentum = clamp(Math.round(((regScore - 20) / 76) * 10 * 10) / 10, 1.5, 10);
  const momDetail = region ? `ScorerV3 ${region.score.toFixed(1)} · ${region.gradeLabel}` : '광역 데이터 없음';

  const factors: ComplexFactorScore[] = [
    { key: 'transit', label: '교통·역세권', score: fTransit, max: 18, color: '#6366f1', detail: transitDetail },
    { key: 'school', label: '학군·교육', score: fSchool, max: 15, color: '#10b981', detail: schoolDetail },
    { key: 'job', label: '직주근접', score: fJob, max: 15, color: '#eab308', detail: jobDetail },
    { key: 'product', label: '단지 상품성', score: fProduct, max: 15, color: '#0ea5e9', detail: prodDetail },
    { key: 'park', label: '자연·쾌적성', score: fPark, max: 10, color: '#22c55e', detail: parkDetail },
    { key: 'retail', label: '상권·생활', score: fRetail, max: 10, color: '#f97316', detail: retailDetail },
    { key: 'momentum', label: '투자 모멘텀', score: fMomentum, max: 10, color: '#ff4d6d', detail: momDetail },
    { key: 'medcult', label: '의료·문화', score: fMedCult, max: 7, color: '#f43f5e', detail: medCultDetail },
  ];

  const totalScore = Math.round(clamp(factors.reduce((acc, f) => acc + f.score, 0), 20, 99));
  const gradeInfo = gradeFromScore(totalScore);

  const fairValue = calculateFairValue(input, fairValueOptions);

  return {
    totalScore,
    grade: gradeInfo.grade,
    gradeLabel: gradeInfo.label,
    gradeColor: gradeInfo.color,
    gradeBg: gradeInfo.bg,
    factors,
    fairValue,
  };
}
