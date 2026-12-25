import type { RealAptComplex } from './types';

/** 비교 집단에 들지 못하는 이유. 들면 null. through 는 그 지역의 마지막 계약일 */
export function cohortBlock(a: RealAptComplex, through = '미상'): string | null {
  if (a.mixedCount) return `같은 이름의 단지 ${a.mixedCount}곳을 합친 값이라 한 단지의 값이 아닙니다.`;
  if (a.standing === 'unresolved') return a.sameName > 1 ? `같은 이름의 공식 단지가 ${a.sameName}곳이라 어느 단지의 거래인지 정해지지 않았습니다.` : '공식 자료에서 단지 하나로 확인되지 않았습니다.';
  if (a.standing === 'shared') return '다른 단지와 주소를 함께 써 개별 단지로 확인되지 않았습니다.';
  if (a.fresh) return null;
  return a.keptWhy ? `새 공식 파일로 다시 세지 못한 단지라 다른 단지와 집계 기간이 다릅니다 (${a.keptWhy}).` : `이 지역의 거래는 ${through}에 멈춘 과거 집계라 지금의 값으로 쓸 수 없습니다.`;
}
