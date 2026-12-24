import type maplibregl from 'maplibre-gl';

/** 레이어를 바로 숨긴 뒤, 자료의 타일이 모두 새로 만들어지면 다시 보인다. wanted 가 거짓이 되면 숨긴 채 둔다. */
export function showWhenTilesReady(map: maplibregl.Map, sources: string[], layers: string[], wanted: () => boolean): void {
  const set = (visibility: 'visible' | 'none') => {
    for (const id of layers) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility);
  };
  set('none');
  if (!wanted()) return;
  const ready = () => sources.every((id) => map.getSource(id) && map.isSourceLoaded(id));
  const onRender = () => {
    if (!wanted()) return void map.off('render', onRender);
    if (!ready()) return void map.triggerRepaint();
    map.off('render', onRender);
    set('visible');
  };
  // 자료를 보내는 호출이 이 함수 뒤에 오므로 다음 프레임부터 확인한다.
  requestAnimationFrame(() => {
    map.on('render', onRender);
    map.triggerRepaint();
  });
}
