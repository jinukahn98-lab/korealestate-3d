import type { DistrictReport, RealAptComplex, TopJeonseAptRow } from './types';

/**
 * 순위의 한 줄이 가리키는 단지. 지역·동·이름이 똑같은 단지가 하나뿐이고 개별 단지로 확인됐을 때만 준다.
 * 이름이 비슷한 곳이나 다른 동의 같은 이름으로는 보내지 않는다.
 */
export function reportTarget(apts: RealAptComplex[], region: string, row: TopJeonseAptRow): RealAptComplex | null {
  if (!row.dong) return null;
  const hits = apts.filter((a) => a.region === region && a.dong === row.dong && a.name === row.apt);
  return hits.length === 1 && hits[0].standing === 'individual' && !hits[0].mixedCount && hits[0].fresh ? hits[0] : null;
}

/** 리포트가 센 계약 기간. 다시 계산하지 않은 지역은 옛 집계의 마지막 계약일까지다. */
export const reportSpan = (rep: DistrictReport, through: string | undefined): string =>
  rep.period ? `${rep.period.from.slice(0, 7)} ~ ${rep.period.to.slice(0, 7)}` : `2024년 ~ ${through ?? '미상'}`;
