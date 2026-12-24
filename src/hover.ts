/** 마우스 아래에서 무엇을 가리키는지 고르는 규칙. 지도 조회는 한 번만 하고 순위는 여기서 정한다. */
export const APT_LAYERS = ['sudogwon-unclustered-dot', 'sudogwon-unclustered-label'];
export const CLUSTER_LAYER = 'sudogwon-clusters';
export const TOWER_LAYERS = ['district-towers-3d', 'district-towers-cap'];
export const REGION_LABEL_LAYER = 'region-labels-layer';
export const REGION_FILL_LAYER = 'sigungu-fill';

export type HoverTarget = { kind: 'apt' | 'cluster' | 'region'; key: string } | null;

interface Hit {
  layer: { id: string };
  properties?: Record<string, unknown> | null;
}

export function hoverLayers(opts: { close: boolean; apts: boolean; towers: boolean; boundaries: boolean }): string[] {
  return [
    ...(opts.apts ? [...APT_LAYERS, CLUSTER_LAYER] : []),
    // 가까운 줌에서는 단지만 반응한다. 큰 경계 폴리곤은 조회조차 하지 않는다.
    ...(opts.close ? [] : [
      ...(opts.towers ? TOWER_LAYERS : []),
      REGION_LABEL_LAYER,
      ...(opts.boundaries ? [REGION_FILL_LAYER] : []),
    ]),
  ];
}

/** 순위: 단지 점·이름 → 묶음 → 기둥 → 지역 이름 → 지역 경계 */
export function pickHover(hits: Hit[]): HoverTarget {
  const first = (ok: (h: Hit) => unknown) => hits.find(ok)?.properties;
  const apt = first((h) => APT_LAYERS.includes(h.layer.id) && h.properties?.id);
  if (apt) return { kind: 'apt', key: String(apt.id) };
  const cluster = first((h) => h.layer.id === CLUSTER_LAYER);
  if (cluster) return { kind: 'cluster', key: String(cluster.cluster_id) };
  const region =
    first((h) => TOWER_LAYERS.includes(h.layer.id) && h.properties?.visible && h.properties.region) ??
    first((h) => h.layer.id === REGION_LABEL_LAYER && h.properties?.region) ??
    first((h) => h.layer.id === REGION_FILL_LAYER && h.properties?.visible && (h.properties.hasData || h.properties.hasApts));
  return region ? { kind: 'region', key: String(region.region) } : null;
}

export function sameTarget(a: HoverTarget, b: HoverTarget): boolean {
  return a?.kind === b?.kind && a?.key === b?.key;
}
