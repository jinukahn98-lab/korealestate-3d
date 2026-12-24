import { isStale, todayKst } from './dates';
import type { DevelopmentProject, RawFactor, RegionQuality } from './types';

/** 원자료는 수집할 때마다 같은 사업을 새 번호로 쌓는다. 지역·사업 이름이 같으면 한 사업이며, 가장 나중 행만 남긴다. */
export function uniqueProjects(rows: DevelopmentProject[]): DevelopmentProject[] {
  const byKey = new Map<string, DevelopmentProject>();
  for (const d of rows) {
    const key = `${d.region}::${d.project_name}`.replace(/\s+/g, '');
    const prev = byKey.get(key);
    if (!prev || d.id > prev.id) byKey.set(key, d);
  }
  return [...byKey.values()];
}

/**
 * 원본 점수를 지금 의견으로 써도 되는지. 점수를 다시 계산하지 않고, 믿을 수 없는 이유만 밝힌다.
 */
export function assessRegion(
  input: {
    score: number | null;
    scoredAt: string;
    factors: Record<string, RawFactor>;
    projects: DevelopmentProject[];
    month: string;
    /** 원본이 다른 지역의 거래로 점수를 냈으면 그 지역 */
    tradesFrom?: string | null;
  },
  today = todayKst()
): RegionQuality {
  const { score, factors, projects, month } = input;
  const scoreDate = input.scoredAt.slice(0, 10);
  const reasons: string[] = [];
  const tradesFrom = input.tradesFrom ?? null;
  if (score == null) reasons.push('점수가 자료에 없음');
  if (tradesFrom) reasons.push(`원본 서버가 ${tradesFrom} 거래로 계산한 점수`);
  if (!scoreDate) reasons.push('점수 계산일 미상');
  else if (isStale(scoreDate, today)) reasons.push(`점수 계산일 ${scoreDate}, 45일 넘게 지남`);

  const counted = parseInt(String(factors['개발호재']?.value ?? ''), 10);
  const devUnique = uniqueProjects(projects).length;
  const devCounted = Number.isFinite(counted) ? counted : null;
  const devInflated = devCounted != null && devCounted > devUnique;
  if (devInflated) reasons.push(`개발호재를 ${devCounted}건으로 셌지만 고유 사업은 ${devUnique}건`);

  // 월 자료는 그 달의 마지막 날까지로 본다.
  const [y, m] = month.split('-').map(Number);
  const monthEnd = y && m ? new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) : '';
  const monthlyStale = isStale(monthEnd, today);
  if (monthlyStale) reasons.push(month ? `월간 시세가 ${month}까지` : '월간 시세 없음');
  return {
    reliable: reasons.length === 0,
    reasons,
    scoreDate,
    devCounted,
    devUnique,
    devInflated,
    tradesFrom,
    month,
    monthlyStale,
  };
}
