/** 지도 위에 떠 있는 요소의 배치 검사. 운영 사이트에서도 그대로 쓴다. */
export const SIZES = [[320, 568], [360, 740], [375, 812], [430, 932], [667, 375], [768, 1024], [820, 700], [821, 700], [844, 390], [900, 700], [1000, 760], [1099, 720], [1120, 800], [1180, 800], [1280, 720], [1360, 860], [1680, 1050], [1920, 1080]];

/** 지금 화면에서 겹친 쌍, 눌리지 않는 자리, 잘린 이름을 찾는다. */
export const audit = (page) => page.evaluate(() => {
  const one = (n, e) => { const r = e?.getBoundingClientRect(); return r?.width && r.height && getComputedStyle(e).visibility !== 'hidden' ? { n, l: r.left, t: r.top, r: r.right, b: r.bottom, e } : null; };
  const q = (s) => document.querySelector(s), btn = q('#btn-return-picked');
  const own = [one('단추', btn), one('안내', q('#picked-note')), one('범례', q('#map-legend')), one('지도 알림', q('#map-alert')), one('지도 받는 중', q('#map-loading'))].filter(Boolean);
  const rest = [one('목록 패널', q('#left-panel:not(.collapsed)')), one('상세 창', q('#detail-drawer.open')), one('출처 표기', q('.maplibregl-ctrl-attrib')), one('모바일 검색줄', q('.mobile-action-bar')), one('패널 단추', q('.panel-toggle')),
    ...[...document.querySelectorAll('.maplibregl-ctrl-bottom-right .maplibregl-ctrl')].map((e) => one('확대 단추', e)), ...[...document.querySelectorAll('.hud-top > *')].map((e) => one('상단', e))].filter(Boolean);
  const bad = [], hit = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;
  own.forEach((a, i) => { for (const b of [...own.slice(i + 1), ...rest]) if (hit(a, b)) bad.push(`${a.n}×${b.n}`); if (a.l < 0 || a.t < 0 || a.r > innerWidth || a.b > innerHeight) bad.push(`${a.n} 화면 밖`); });
  const b = own.find((x) => x.e === btn); let hits = 0;
  if (b) {
    // 둥근 모서리 바깥은 단추가 아니다
    const pts = [...[0.02, 0.1, 0.5, 0.9, 0.98].map((x) => [x, 0.5]), ...[0.1, 0.3, 0.5, 0.7, 0.9].flatMap((x) => [[x, 0.04], [x, 0.96]])];
    for (const [x, y] of pts) { const w = b.r - b.l, h = b.b - b.t, e = document.elementFromPoint(b.l + w * x, b.t + h * y); if (btn.contains(e)) hits++; else if (!(h > w)) bad.push(`단추 ${x * 100}%/${y * 100}% → ${e?.id || e?.className || e?.tagName}`); }
    if (b.b - b.t < 44) bad.push('단추 높이');
    const name = q('#picked-name').getBoundingClientRect(); if (name.width < 24 || name.left < b.l || name.right > b.r) bad.push(`이름 폭 ${Math.round(name.width)}`);
  }
  return { bad, hits, button: b && [b.l, b.t, b.r, b.b].map(Math.round), legend: Boolean(own.find((x) => x.n === '범례')) };
});
