import { calculateFairValue, type FairValueOptions, type FairValueOutput } from './fairValueEngine';
import { straightWalkLabel, type NearbyAnalysis } from './geoAnalysis';
import type { DistrictReport, EnrichedRegion, FlagshipComplex, RealAptComplex } from './types';

export interface ComplexFactorScore {
  key: string;
  label: string;
  /** 자료가 없으면 null (0점이 아니다) */
  score: number | null;
  max: number;
  color: string;
  detail: string;
}

export interface ComplexValuation {
  /** 자료가 있는 항목만 더한 점수와 그 항목들의 만점 */
  totalScore: number;
  totalMax: number;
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

/**
 * 단지 입지·상품성 참고 점수. 등급이나 추천은 내지 않는다: 실제 가격 결과와 맞춰 본 적이 없다.
 * 자료가 없거나 믿을 수 없는 항목은 점수와 만점에서 함께 뺀다.
 */
export function evaluateComplex(
  input: ValuationInput,
  fairValueOptions: FairValueOptions = {}
): ComplexValuation {
  const { region, complex, realApt, analysis } = input;
  const loc = analysis.scores;

  const floors = complex?.maxFloors ?? input.estFloors ?? null;
  const households = complex?.households ?? realApt?.households ?? null;
  const official = region?.quality.reliable ? region : null;
  const builtYear = complex?.builtYear || (realApt?.buildYear && realApt.buildYear > 1950 ? realApt.buildYear : 0);
  const age = builtYear > 1950 ? Math.max(0, 2026 - builtYear) : null;

  // (1) 교통·역세권 (18)
  const fTransit = clamp(Math.round((loc.transit / 100) * 18 * 10) / 10, 0, 18);
  const st0 = analysis.stations[0];
  const transitDetail = st0 ? `${st0.name} ${straightWalkLabel(st0)}` : '직선 1.2km 안에 역 없음';

  // (2) 학군·교육 (15)
  const regSchoolRaw = Number(official?.factors['학군']?.score);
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
  if (floors == null) prodNorm += 0;
  else if (floors >= 40) prodNorm += 20;
  else if (floors >= 28) prodNorm += 14;
  else if (floors >= 18) prodNorm += 8;
  else if (floors <= 4) prodNorm -= 10;

  if (households != null) {
    if (households >= 4000) prodNorm += 20;
    else if (households >= 2000) prodNorm += 14;
    else if (households >= 1000) prodNorm += 9;
    else if (complex?.category === 'luxury') prodNorm += 15;
  } else if (complex?.category === 'landmark') {
    prodNorm += 24;
  }

  if (age != null) {
    if (age <= 8) prodNorm += 18;
    else if (age <= 15) prodNorm += 11;
    else if (age >= 35 && complex?.category === 'reconstruct') prodNorm += 12;
    else if (age >= 30) prodNorm -= 4;
  }
  const prodKnown = [floors, households, age].filter((v) => v != null).length;
  const fProduct = prodKnown === 0 ? null : Math.round((clamp(prodNorm, 25, 100) / 100) * 15 * 10) / 10;
  const prodDetail = [
    households != null ? `${households.toLocaleString('ko-KR')}세대` : '세대수 미상',
    floors != null ? (complex ? `${floors}층` : `약 ${floors}층(높이로 추정)`) : '층수 미상',
    age != null ? `${age}년차` : '연식 미상',
  ].join(' · ');

  // (8) 투자 모멘텀 (10)
  const fMomentum = official?.score == null ? null : clamp(Math.round(((official.score - 20) / 76) * 10 * 10) / 10, 1.5, 10);
  const momDetail = official
    ? `지역 점수 ${official.score?.toFixed(1)}`
    : region ? `지역 점수를 쓰지 않음 (${region.quality.scoreDate || '계산일 미상'} 값)` : '지역 점수 없음';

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

  const scored = factors.filter((f) => f.score != null);
  const totalScore = Math.round(scored.reduce((acc, f) => acc + (f.score ?? 0), 0));
  const totalMax = scored.reduce((acc, f) => acc + f.max, 0);

  const fairValue = calculateFairValue(input, fairValueOptions);

  return {
    totalScore,
    totalMax,
    factors,
    fairValue,
  };
}
