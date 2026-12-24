import { describe, expect, it } from 'vitest';
import { buildingBasis, buildingColor, describeBasis, detailFeatures, footprintsNear, UNRECORDED_HEIGHT, widen } from '../../src/buildings';

const LNG = 127.06, LAT = 37.49;
const KX = 111_320 * Math.cos((LAT * Math.PI) / 180), KY = 110_540;
/** 중심에서 dx·dy 미터 떨어진 한 변 size 미터 정사각형 */
const square = (dx: number, dy: number, size = 20) => {
  const p = (x: number, y: number) => [LNG + x / KX, LAT + y / KY], h = size / 2;
  return [p(dx - h, dy - h), p(dx + h, dy - h), p(dx + h, dy + h), p(dx - h, dy + h), p(dx - h, dy - h)];
};
const feat = (props: Record<string, unknown>, ...rings: number[][][]) => ({ geometry: { type: 'MultiPolygon', coordinates: rings.map((r) => [r]) } as GeoJSON.Geometry, properties: props });

describe('둘레 건물', () => {
  it('묶인 도형을 건물별로 나누고, 겹친 타일 조각·먼 건물·숨김 건물은 뺀다', () => {
    const group = feat({ render_height: 45 }, square(0, 0), square(60, 0), square(400, 0));
    const near = footprintsNear([group, group, feat({ render_height: 30, hide_3d: true }, square(30, 30))], LNG, LAT);
    expect(near).toHaveLength(2);
    expect(buildingBasis(near, LNG, LAT)).toEqual({ pinHeight: 45, onBuilding: true, nearby: 2, unrecorded: 0 });
  });

  it('높이 기록이 없으면(없음·5m) 높이를 말하지 않고 층선도 그리지 않는다', () => {
    const near = footprintsNear([feat({}, square(0, 0)), feat({ render_height: UNRECORDED_HEIGHT }, square(50, 0))], LNG, LAT);
    const basis = buildingBasis(near, LNG, LAT);
    expect(basis).toEqual({ pinHeight: null, onBuilding: true, nearby: 2, unrecorded: 2 });
    expect(describeBasis(basis)).toContain('핀이 있는 건물은 높이 기록이 없습니다');
    expect(detailFeatures(near, LNG, LAT).features).toEqual([]);
  });

  it('핀이 건물 밖이면 옆 건물 높이를 단지 높이로 쓰지 않는다', () => {
    const basis = buildingBasis(footprintsNear([feat({ render_height: 90 }, square(40, 0))], LNG, LAT), LNG, LAT);
    expect(basis.pinHeight).toBeNull();
    expect(describeBasis(basis)).not.toContain('90');
  });

  it('층선은 건물 높이 안에 있고, 핀이 있는 건물만 따로 칠한다', () => {
    const near = footprintsNear([feat({ render_height: 30 }, square(0, 0)), feat({ render_height: 60 }, square(80, 0))], LNG, LAT);
    const { features } = detailFeatures(near, LNG, LAT);
    const of = (kind: string) => features.filter((f) => f.properties!.kind === kind);
    expect([of('pin').length, of('pin-band').length, of('band').length]).toEqual([1, 9, 19]);
    expect(Math.max(...of('band').map((f) => f.properties!.top))).toBeLessThan(60);
  });

  it('외곽선은 감긴 방향과 상관없이 바깥으로 넓어진다', () => {
    const width = (r: number[][]) => (Math.max(...r.map((p) => p[0])) - Math.min(...r.map((p) => p[0]))) * KX;
    for (const ring of [square(0, 0), [...square(0, 0)].reverse()]) {
      expect(width(widen(ring, 0.5))).toBeCloseTo(21, 1);
      expect(width(widen(ring, 0.5, true))).toBeCloseTo(19, 1);
    }
  });

  it('높이 기록이 없는 건물은 두 색 방식 모두 따로 칠한다', () => {
    for (const mode of ['architectural', 'heatmap'] as const) expect(buildingColor(mode, 'day')[0]).toBe('case');
  });
});
