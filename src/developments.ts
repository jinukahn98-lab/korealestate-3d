import { GTX_CORRIDORS } from './constants';
import { DEVELOPMENT_FACTS, type DevelopmentFact } from './developmentFacts';
import { DistrictIndex } from './districts';
import type { DevelopmentProject } from './types';

type Corridor = (typeof GTX_CORRIDORS)[number];

/** 원자료는 같은 사업을 지역마다·수집 때마다 되풀이한다. 사업 하나와 영향 지역 목록으로 합친 것. */
export interface Development {
  id: string;
  name: string;
  type: string;
  /** 지역별 원자료 한 행 (가장 나중에 수집된 것) */
  rows: DevelopmentProject[];
  regions: string[];
  impact: number;
  /** 대조한 내용. 목록에 없는 새 사업이면 null */
  fact: DevelopmentFact | null;
}

export interface DevelopmentPlace {
  /** 고른 지역(없으면 영향 지역 전체)의 경계 */
  focus: GeoJSON.Feature[];
  /** 같은 사업의 다른 영향 지역 */
  others: GeoJSON.Feature[];
  corridor: Corridor | null;
  /** 고른 지역 안의 정차역 */
  stops: Corridor['stops'];
}

export function groupDevelopments(items: DevelopmentProject[]): Development[] {
  const groups = new Map<string, Map<string, DevelopmentProject>>();
  for (const d of items) {
    const rows = groups.get(d.project_name) ?? new Map<string, DevelopmentProject>();
    const prev = rows.get(d.region);
    if (!prev || d.id > prev.id) rows.set(d.region, d);
    groups.set(d.project_name, rows);
  }
  return [...groups]
    .map(([rawName, byRegion]): Development => {
      const rows = [...byRegion.values()].sort((a, b) => b.impact_score - a.impact_score || a.region.localeCompare(b.region, 'ko'));
      const fact = DEVELOPMENT_FACTS.find((f) => f.rawName === rawName) ?? null;
      return {
        id: fact?.id ?? `raw:${rawName}`,
        name: fact?.name ?? rawName,
        type: rows[0].project_type,
        rows,
        regions: rows.map((r) => r.region),
        impact: Math.max(...rows.map((r) => Number(r.impact_score) || 0)),
        fact,
      };
    })
    .sort((a, b) => b.impact - a.impact || a.name.localeCompare(b.name, 'ko'));
}

/** 시군구 이름이 원자료의 지역(시·도 이름만 있는 경우 포함)에 속하는지 */
export const regionBelongs = (district: string, rawRegion: string): boolean =>
  Boolean(rawRegion) && (district === rawRegion || district.startsWith(`${rawRegion} `));

/** 상세 화면의 시군구에 해당하는 원자료 지역. 이 사업의 영향 지역이 아니면 null */
export const contextFor = (d: Development, district: string): string | null =>
  d.regions.find((r) => regionBelongs(district, r)) ?? null;

export function locateDevelopment(d: Development, region: string | null, geojson: GeoJSON.FeatureCollection): DevelopmentPlace {
  const areasOf = (raw: string) => {
    const name = d.fact?.area && regionBelongs(d.fact.area, raw) ? d.fact.area : raw;
    return geojson.features.filter((f) => {
      // fullKey 는 '경기도 수원시팔달구' 처럼 붙어 있어 공백을 빼고 비교한다.
      const key = String(f.properties?.fullKey ?? '').replace(/\s/g, '');
      const want = name.replace(/\s/g, '');
      return Boolean(want) && (key === want || (/[시도]$/.test(want) && key.startsWith(want)));
    });
  };
  const focusRegions = region ? [region] : d.regions;
  const focus = [...new Set(focusRegions.flatMap(areasOf))];
  const others = [...new Set(d.regions.filter((r) => !focusRegions.includes(r)).flatMap(areasOf))].filter((f) => !focus.includes(f));
  const corridor = GTX_CORRIDORS.find((c) => c.id === d.fact?.corridorId) ?? null;
  const index = new DistrictIndex({
    type: 'FeatureCollection',
    features: focus.map((f, i) => ({ ...f, properties: { fullKey: String(i) } })),
  });
  const stops = (corridor?.stops ?? []).filter((s) => focus.some((_, i) => index.contains(String(i), s.lng, s.lat)));
  return { focus, others, corridor, stops };
}

/** 지도에 무엇을 표시했고 무엇을 모르는지 */
export function describePlace(d: Development, region: string | null, place: DevelopmentPlace): { text: string; caution: string | null } {
  const where = region ?? '영향 지역';
  if (place.corridor) {
    const route = `${place.corridor.name} 노선은 주요 역을 순서대로 직선으로 이은 개략도입니다. 실제 선형과 다르며 빠진 역이 있습니다.`;
    if (!place.stops.length) {
      return {
        text: route,
        caution: `이 개략도에는 ${where}에 역이 없습니다. 원자료가 영향 지역으로 적은 곳이라 경계만 표시했습니다.`,
      };
    }
    return { text: `${where}의 ${place.stops.map((s) => s.name).join(', ')} 위치를 표시했습니다. ${route}`, caution: null };
  }
  if (!place.focus.length) return { text: '사업 위치와 지역 경계를 모두 확인하지 못해 지도에 표시하지 않았습니다.', caution: null };
  const address = d.fact?.address ? `공개된 소재지는 ${d.fact.address}입니다. ` : '';
  return {
    text: `${address}사업 구역의 좌표는 확인되지 않아 영향 지역의 경계만 표시했습니다. 경계 전체가 사업 구역은 아닙니다.`,
    caution: null,
  };
}
