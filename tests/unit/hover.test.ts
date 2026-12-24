import { describe, expect, it } from 'vitest';
import { hoverLayers, pickHover, sameTarget } from '../../src/hover';

const hit = (id: string, properties: Record<string, unknown>) => ({ layer: { id }, properties });
const fill = hit('sigungu-fill', { visible: true, hasData: true, region: '서울특별시 강남구' });
const label = hit('region-labels-layer', { region: '서울특별시 서초구' });
const tower = hit('district-towers-3d', { visible: true, region: '서울특별시 송파구' });
const cluster = hit('sudogwon-clusters', { cluster_id: 7 });
const apt = hit('sudogwon-unclustered-label', { id: '3:은마' });

describe('hover 판정', () => {
  it('조회 순서와 상관없이 단지 → 묶음 → 기둥 → 이름 → 경계 순으로 고른다', () => {
    const all = [fill, label, tower, cluster, apt];
    const order = [];
    while (all.length) {
      const t = pickHover(all)!;
      order.push(t.key);
      all.pop();
    }
    expect(order).toEqual(['3:은마', '7', '서울특별시 송파구', '서울특별시 서초구', '서울특별시 강남구']);
  });

  it('걸러진 지역과 자료 없는 지역은 무시한다', () => {
    expect(pickHover([hit('sigungu-fill', { visible: false, hasData: true, region: 'a' })])).toBeNull();
    expect(pickHover([hit('sigungu-fill', { visible: true, region: 'a' })])).toBeNull();
    expect(pickHover([hit('sigungu-fill', { visible: true, hasApts: true, region: 'a' })])?.key).toBe('a');
    expect(pickHover([hit('district-towers-cap', { visible: false, region: 'b' }), fill])?.key).toBe('서울특별시 강남구');
  });

  it('가까운 줌과 꺼진 레이어는 조회 대상에서 뺀다', () => {
    const on = { close: false, apts: true, towers: true, boundaries: true };
    expect(hoverLayers({ ...on, close: true })).toEqual(['sudogwon-unclustered-dot', 'sudogwon-unclustered-label', 'sudogwon-clusters']);
    expect(hoverLayers({ ...on, towers: false })).not.toContain('district-towers-3d');
    expect(hoverLayers({ ...on, boundaries: false })).not.toContain('sigungu-fill');
  });

  it('종류나 대상이 바뀔 때만 다르다고 본다', () => {
    expect(sameTarget(null, null)).toBe(true);
    expect(sameTarget({ kind: 'apt', key: '1' }, { kind: 'apt', key: '1' })).toBe(true);
    expect(sameTarget({ kind: 'apt', key: '1' }, { kind: 'region', key: '1' })).toBe(false);
  });
});
