import type { NearbyAnalysis } from './geoAnalysis';

/** 지금 고른 단지 하나. 지도(MapApp)만 바꾸고 화면은 받아서 그린다. */
export interface PickedPlace {
  name: string;
  dong: string;
  /** ready 일 때만 확정된 위치가 있고, 그때만 지도가 그리로 간다 */
  /** campus 는 여러 단지가 함께 쓰는 대표 지점만 아는 것. 저절로 가지 않고, 눌렀을 때만 간다 */
  state: 'checking' | 'ready' | 'campus' | 'unresolved' | 'error';
}

export const campusPoint = (a: Pick<NearbyAnalysis, 'unresolved'> | null) =>
  a?.unresolved?.reason === 'shared-address' ? a.unresolved.campus?.point ?? null : null;

export const pickedState = (a: Pick<NearbyAnalysis, 'status' | 'location' | 'unresolved'> | null): PickedPlace['state'] =>
  a?.location ? 'ready' : campusPoint(a) ? 'campus' : a?.status === 'unresolved' ? 'unresolved' : a?.status === 'location-error' ? 'error' : 'checking';

const NOTE: Record<PickedPlace['state'], string> = {
  ready: '',
  campus: '여러 단지가 같은 주소를 써서 이 단지만의 위치는 모릅니다. 단지 전체의 대표 지점만 볼 수 있습니다.',
  checking: '위치를 확인하는 중입니다.',
  unresolved: '위치를 확인하지 못해 지도에 표시하거나 이동하지 않습니다. 이유는 상세 창에 있습니다.',
  error: '위치 검색에 실패해 이동할 수 없습니다. 상세 창에서 다시 시도해 주세요.',
};

export const describePicked = (p: PickedPlace): { name: string; label: string; note: string; go: string; canReturn: boolean } => ({
  name: `${p.name} (${p.dong})`,
  label: p.state === 'campus' ? `${p.name} (${p.dong})이 속한 단지 전체의 대표 지점 보기` : `선택 단지 ${p.name} (${p.dong}) 위치로 돌아가기`,
  note: NOTE[p.state],
  go: p.state === 'campus' ? '대표 지점 보기' : '돌아가기',
  canReturn: p.state === 'ready' || p.state === 'campus',
});
