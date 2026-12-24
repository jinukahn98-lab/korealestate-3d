import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GTX_CORRIDORS } from '../../src/constants';
import { DEVELOPMENT_FACTS } from '../../src/developmentFacts';
import { contextFor, describePlace, groupDevelopments, locateDevelopment, regionBelongs } from '../../src/developments';
import type { DevelopmentProject } from '../../src/types';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8'));
const geojson = load('korea-sigungu.geojson') as GeoJSON.FeatureCollection;
const rows = load('snapshot.json').development as DevelopmentProject[];
const all = groupDevelopments(rows);
const get = (id: string) => all.find((d) => d.id === id)!;
const keys = (fs: GeoJSON.Feature[]) => fs.map((f) => f.properties!.fullKey);

describe('개발호재 사업 통합', () => {
  it('136행을 12개 사업으로 합치고 모두 대조표에 있다', () => {
    expect(rows.length).toBe(136);
    expect(all.length).toBe(12);
    expect(all.map((d) => d.id).sort()).toEqual(DEVELOPMENT_FACTS.map((f) => f.id).sort());
    expect(get('gtx-a').regions.slice().sort()).toEqual(['경기도 성남시', '경기도 화성시', '서울특별시 강남구', '서울특별시 서초구']);
    expect(get('gtx-c').regions.slice().sort()).toEqual(['경기도 수원시', '서울특별시 강동구', '서울특별시 송파구']);
  });

  it('출처 없는 사업을 확인됨으로 적지 않는다', () => {
    for (const f of DEVELOPMENT_FACTS) {
      if (f.level !== 'unverified') expect(f.sources.length, f.id).toBeGreaterThan(0);
      if (f.level === 'unverified') expect(f.status).toContain('확인되지 않음');
      if (f.sources.length && f.level !== 'unverified') expect(f.asOf, f.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('부산 항목은 수도권 GTX-B 노선과 연결하지 않는다', () => {
    const place = locateDevelopment(get('busan-gtx-b'), null, geojson);
    expect(place.corridor).toBeNull();
    expect(keys(place.focus).every((k) => k.startsWith('부산광역시'))).toBe(true);
    expect(GTX_CORRIDORS.some((c) => c.id === 'gtx-b')).toBe(true);
  });

  it('지역을 고르면 그 지역의 역만 강조하고, 나머지 영향 지역은 따로 둔다', () => {
    const d = get('gtx-a');
    const p = locateDevelopment(d, '서울특별시 강남구', geojson);
    expect([keys(p.focus), p.others.length, p.stops.map((s) => s.name)]).toEqual([['서울특별시 강남구'], 5, ['강남 삼성', '수서']]);
    const none = locateDevelopment(d, '서울특별시 서초구', geojson);
    expect(none.stops).toEqual([]);
    expect(describePlace(d, '서울특별시 서초구', none).caution).toContain('역이 없습니다');
  });

  it('좌표가 없으면 경계만 쓰고, 확인된 구가 있으면 그 구로 좁힌다', () => {
    const p = locateDevelopment(get('suwon-dangsu'), null, geojson);
    expect(keys(p.focus)).toEqual(['경기도 수원시권선구']);
    expect(p.stops).toEqual([]);
    expect(describePlace(get('suwon-dangsu'), '경기도 수원시', p).text).toContain('좌표는 확인되지 않아');
    expect(locateDevelopment(get('daegu-line1-ext'), null, geojson).focus.length).toBeGreaterThan(5);
  });

  it('지역 상세의 시군구를 원자료 지역과 잇는다', () => {
    expect(contextFor(get('gtx-c'), '경기도 수원시 팔달구')).toBe('경기도 수원시');
    expect(contextFor(get('gtx-c'), '서울특별시 강남구')).toBeNull();
    expect(regionBelongs('경기도 광주시', '경기도 광')).toBe(false);
    expect(regionBelongs('서울특별시 강남구', '')).toBe(false);
  });

  it('대조표에 없는 새 사업은 미확인으로 남기고, 모르는 지역은 표시하지 않는다', () => {
    const [d] = groupDevelopments([{ id: 1, region: '없는시', project_name: '새 사업', project_type: 'x', status: 'planned', expected_completion: '2030', impact_score: 1 }]);
    expect([d.id, d.fact]).toEqual(['raw:새 사업', null]);
    const p = locateDevelopment(d, null, geojson);
    expect(p.focus).toEqual([]);
    expect(describePlace(d, null, p).text).toContain('표시하지 않았습니다');
  });
});
