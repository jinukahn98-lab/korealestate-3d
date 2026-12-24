import type { NearbyAnalysis } from './geoAnalysis';

/** 지금 고른 단지 하나. 지도(MapApp)만 바꾸고 화면은 받아서 그린다. */
export interface PickedPlace {
  name: string;
  dong: string;
  /** ready 일 때만 확정된 위치가 있고, 그때만 지도가 그리로 간다 */
  state: 'checking' | 'ready' | 'unresolved' | 'error';
}

export const pickedState = (a: Pick<NearbyAnalysis, 'status' | 'location'> | null): PickedPlace['state'] =>
  a?.location ? 'ready' : a?.status === 'unresolved' ? 'unresolved' : a?.status === 'location-error' ? 'error' : 'checking';

const NOTE: Record<PickedPlace['state'], string> = {
  ready: '',
  checking: '위치를 확인하는 중입니다.',
  unresolved: '위치를 확인하지 못해 지도에 표시하거나 이동하지 않습니다. 이유는 상세 창에 있습니다.',
  error: '위치 검색에 실패해 이동할 수 없습니다. 상세 창에서 다시 시도해 주세요.',
};

export const describePicked = (p: PickedPlace): { name: string; label: string; note: string; canReturn: boolean } => ({
  name: `${p.name} (${p.dong})`,
  label: `선택 단지 ${p.name} (${p.dong}) 위치로 돌아가기`,
  note: NOTE[p.state],
  canReturn: p.state === 'ready',
});
