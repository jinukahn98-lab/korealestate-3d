import { describe, expect, it } from 'vitest';
import { describePicked, pickedState } from '../../src/pickedPlace';
import type { ConfirmedLocation } from '../../src/geoAnalysis';

const at = { lng: 127, lat: 37 } as ConfirmedLocation;

describe('선택 단지', () => {
  it('확정된 위치가 있을 때만 돌아갈 수 있다', () => {
    expect(pickedState({ status: 'ready', location: at })).toBe('ready');
    // 시설을 못 받아도 위치는 확정됐다
    expect(pickedState({ status: 'poi-failed', location: at })).toBe('ready');
    expect(pickedState({ status: 'pending', location: null })).toBe('checking');
    expect(pickedState({ status: 'unresolved', location: null })).toBe('unresolved');
    expect(pickedState({ status: 'location-error', location: null })).toBe('error');
    expect(pickedState(null)).toBe('checking');
    for (const state of ['checking', 'unresolved', 'error'] as const) {
      const d = describePicked({ name: '은마', dong: '대치동', state });
      expect(d.canReturn).toBe(false);
      expect(d.note).not.toBe('');
    }
  });
  it('같은 이름도 구분되게 동을 붙인다', () => {
    expect(describePicked({ name: '신동아', dong: '수서동', state: 'ready' })).toEqual({ name: '신동아 (수서동)', label: '선택 단지 신동아 (수서동) 위치로 돌아가기', note: '', go: '돌아가기', canReturn: true });
  });
  it('여러 단지의 대표 지점은 이 단지의 위치라고 하지 않는다', () => {
    const campus = { name: '공동', by: 'ledger' as const, asOf: '' };
    const why = { reason: 'shared-address' as const, address: '', names: ['가', '나'] };
    expect(pickedState({ status: 'unresolved', location: null, unresolved: { ...why, campus: { ...campus, point: { lng: 127, lat: 37, from: '' } } } })).toBe('campus');
    // 대표 지점을 못 찾았거나 근거가 없으면 갈 곳이 없다
    expect(pickedState({ status: 'unresolved', location: null, unresolved: { ...why, campus } })).toBe('unresolved');
    expect(pickedState({ status: 'unresolved', location: null, unresolved: why })).toBe('unresolved');
    const d = describePicked({ name: '성산시영(대우)', dong: '성산동', state: 'campus' });
    expect(d).toMatchObject({ go: '대표 지점 보기', canReturn: true });
    expect(d.label).toContain('단지 전체의 대표 지점'); expect(d.note).toContain('이 단지만의 위치는 모릅니다');
  });
});
