import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { inRing } from '../../src/districts';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8'));
/** 모든 변을 보는 기준 계산 */
const plain = (x: number, y: number, ring: number[][]) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};

it('띠로 나눈 경계 판정이 모든 변을 본 판정과 같다', () => {
  const geo = read('korea-sigungu.geojson') as GeoJSON.FeatureCollection, rows = read('sudogwon-apts.json').rows as [string, string, string, number, number][];
  let checked = 0, wrong = 0;
  for (const f of geo.features) {
    const g = f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon, key = f.properties?.fullKey ?? f.properties?.region;
    const rings = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).flat().sort((a, b) => b.length - a.length).slice(0, 3);
    for (const ring of rings) {
      // 꼭짓점과 같은 위도, 가장 북쪽·남쪽, 고리 밖도 본다
      const some = ring.filter((_, i) => i % Math.ceil(ring.length / 25) === 0), lats = ring.map((p) => p[1]);
      const pts = [...some.flatMap(([x, y]) => [[x, y], [x + 0.004, y], [x - 0.004, y]]), [ring[0][0], Math.max(...lats)], [ring[0][0], Math.min(...lats)], [ring[0][0], Math.max(...lats) + 1], [ring[0][0], Math.min(...lats) - 1], ...rows.filter((r) => r[1] === key).map((r) => [r[3], r[4]])];
      for (const [x, y] of pts) { checked++; if (inRing(x, y, ring) !== plain(x, y, ring)) wrong++; }
    }
  }
  expect(wrong).toBe(0);
  expect(checked).toBeGreaterThan(30_000);
  expect(inRing(0.5, 0, [[0, 0], [1, 0], [2, 0]])).toBe(false);
});
