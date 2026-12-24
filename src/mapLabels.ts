import type { ExpressionSpecification, FilterSpecification, Map as MapLibreMap } from 'maplibre-gl';

/** 한국어 이름 하나만 쓴다. 없으면 기록된 이름을 그대로 둔다. */
export const KOREAN_NAME: ExpressionSpecification = ['coalesce', ['get', 'name:ko'], ['get', 'name:nonlatin'], ['get', 'name'], ['get', 'name:latin']];

/** 타일 안에서의 중요도. 1이 가장 앞이고, 이름이 겹치면 앞선 것이 남는다. */
export const POI_RANK: ExpressionSpecification = ['coalesce', ['get', 'rank'], 999];

/** 멀리서는 중요한 시설만 찍고, 가까이 갈수록 모두 보인다. */
export const POI_DENSITY: ExpressionSpecification = ['<=', POI_RANK, ['step', ['zoom'], 4, 14, 10, 15, 30, 16, 100000]];

/** 아래 분류는 이 앱의 학교·역·병원·공원·상권·문화 층이 따로 그린다. */
export const OWN_POI_CLASSES = [
  'school', 'college', 'university', 'kindergarten', 'rail', 'railway', 'subway', 'tram', 'hospital', 'doctors', 'park', 'garden',
  'grocery', 'shopping', 'marketplace', 'library', 'museum', 'theatre', 'cinema', 'stadium', 'attraction',
];

/** 바탕 지도의 이름을 한국어로 줄이고, 앱이 따로 그리는 시설과 겹치는 이름을 뺀다. */
export function tidyBaseLabels(map: MapLibreMap): void {
  for (const l of map.getStyle().layers) {
    if (l.type !== 'symbol' || !('source' in l) || l.source !== 'openmaptiles') continue;
    if (JSON.stringify(l.layout?.['text-field'] ?? '').includes('name:latin')) map.setLayoutProperty(l.id, 'text-field', KOREAN_NAME);
    if (l['source-layer'] !== 'poi') continue;
    const rest: ExpressionSpecification = ['!', ['in', ['get', 'class'], ['literal', OWN_POI_CLASSES]]];
    // 버스 정류장은 아주 가까이에서만
    const bus: ExpressionSpecification = ['any', ['!=', ['get', 'class'], 'bus'], ['>=', ['zoom'], 16]];
    map.setFilter(l.id, (l.filter ? ['all', l.filter, rest, bus] : ['all', rest, bus]) as FilterSpecification);
    map.setLayoutProperty(l.id, 'text-padding', 6);
  }
}
