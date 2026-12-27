/**
 * 화면 시험. 설치된 Chrome 으로 dist 를 열고, 장소 검색·로드뷰만 가짜로 바꾼다(시설 타일은 실제 서버).
 * 사용: npm run build && npm run test:ui   (DIST=다른/dist SHOTS=폴더 ONLY=이름일부)
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { audit, SIZES } from './layout.mjs';
import { MARTS, POI_TILE, poiTile } from './poiTiles.mjs';

const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// 2026-12-24 카카오 장소 검색에서 받은 실제 응답 (이름, 분류, 주소, 경도, 위도)
const APT = '부동산 > 주거시설 > 아파트';
const PLACES = [
  ['은마아파트', APT, '서울 강남구 대치동 316', 127.06532735974666, 37.49741836284779],
  ['은마아파트입구교차로', '교통,수송 > 도로시설 > 교차로', '서울 강남구 대치동 1011-8', 127.06091255319973, 37.498883955867186],
  ['신동아아파트', APT, '서울 강남구 수서동 736', 127.0980084255632, 37.48649718938998],
  ['신동아아파트', APT, '인천 계양구 오류동 180', 126.73336542261175, 37.58040032235141],
  // 좌표는 OpenStreetMap 의 주거 구역 중심
  ['아크로리버파크아파트', APT, '서울 서초구 반포동 2-12', 126.99387, 37.50617],
  // 아래 셋은 시험용 임의 좌표. 개포동 12 는 지번 하나를 여러 단지가 나눠 쓴다.
  ['시험용지번', APT, '서울 강남구 개포동 12', 127.0755, 37.4946],
  ['시험용도로명', APT, '서울 강남구 개포동 12', 127.0785, 37.4936, '개포로109길 21'],
  ['시험용칠원동', APT, '경기 평택시 칠원동 559', 127.095, 37.02],
  ['시험용덕소리', APT, '경기 남양주시 와부읍 덕소리 145-4', 127.2195, 37.5867],
];
const EUNMA = [37.497418, 127.065327];
const SUSEO = [37.486497, 127.098008];
const ORYU = [37.5804, 126.733365];
const ACRO = [37.50617, 126.99387];

const server = await preview({
  preview: { port: 0, host: '127.0.0.1' },
  build: { outDir: process.env.DIST || 'dist' },
  logLevel: 'error',
});
const base = server.resolvedUrls.local[0];
// 앞 시험의 그래픽 자원이 다음 시험에 쌓이지 않게 시험마다 새로 띄운다 (동시에는 WORKERS 개만).
const launch = () => chromium.launch({ channel: 'chrome', args: process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=d3d11'] });

/** 페이지 안에서 도는 가짜 카카오 SDK. window.__qa 로 실패·응답 보류를 조절한다. */
function stubKakao(places) {
  window.__KAKAO_JS_KEY__ = 'test';
  window.__qa = { hold: false, held: [], fail: false, panos: [], searches: [], addresses: [], search: 'ok', viewers: 0, shots: 0 };
  class LatLng { constructor(lat, lng) { this.lat = lat; this.lng = lng; } getLat() { return this.lat; } getLng() { return this.lng; } }
  window.kakao = { maps: {
    load: (cb) => cb(),
    LatLng,
    Roadview: class {
      constructor(el) { this.el = el; window.__qa.viewers++; }
      relayout() {}
      // 실제 뷰어처럼 여섯 면을 미리 받아 모두 성공했을 때만 넣고, 하나라도 실패하면 아무 말 없이 비워 둔다.
      setPanoId(id, p) {
        this.el.dataset.pano = `${p.lat},${p.lng}`; window.__qa.panos.push([p.lat, p.lng]);
        const n = ++window.__qa.shots;
        this.el.innerHTML = ['left', 'front', 'right', 'back', 'top', 'bottom'].map((f) => `<div data-face="${f}" style="position:absolute;inset:0"></div>`).join('');
        Promise.all([...this.el.children].map((d) => new Promise((yes, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => yes([d, i]); i.onerror = no; i.src = `https://map.kakaocdn.net/map_roadview/qa/${id}/${p.lat}_${n}_cube/${d.dataset.face}_1200.jpg`; })))
          .then((all) => all.forEach(([d, i]) => { i.style.cssText = 'width:100%;height:100%'; d.append(i); }), () => {});
      }
    },
    RoadviewClient: class { getNearestPanoId(p, r, cb) { const m = window.__qa.search; if (m !== 'hang') setTimeout(() => cb(m === 'none' ? null : 1), 30); } },
    services: { Geocoder: class {
      // 실제 주소 검색처럼 지번이 다른 이웃 주소도 섞어 돌려준다. 고르는 쪽이 걸러야 한다.
      addressSearch(q, cb) {
        window.__qa.searches.push(q); window.__qa.addresses.push(q);
        const fail = window.__qa.fail;
        const answer = () => {
          if (fail) return cb([], 'ERROR');
          const hits = places.filter(([, c, a]) => c.includes('주거시설') && q.includes(a.split(' ')[1])).filter(([, , a, , , road]) => q.endsWith(road ?? a.split(' ').slice(2).join(' ')));
          const row = (a, x, y, road) => { const lot = a.split(' ').pop().split('-'); return { address_name: a, x: String(x), y: String(y), road_address: road ? { road_name: road.split(' ')[0], main_building_no: road.split(' ')[1], sub_building_no: '' } : null, address: { address_name: a, mountain_yn: 'N', main_address_no: lot[0], sub_address_no: lot[1] ?? '' } }; };
          cb(hits.flatMap(([, , a, x, y, road]) => [row(a.replace(/\S+$/, '9999'), x + 0.002, y), row(a, x, y, road)]), hits.length ? 'OK' : 'ZERO_RESULT');
        };
        if (window.__qa.hold) window.__qa.held.push([q, answer]);
        else setTimeout(answer, 60);
      }
    }, Places: class {
      keywordSearch(q, cb) {
        window.__qa.searches.push(q);
        const fail = window.__qa.fail;
        const answer = () => {
          if (fail) return cb([], 'ERROR');
          // 실제 검색처럼 지역이 다른 동명 단지도 섞어 돌려준다
          const hits = places.filter(([n]) => q.replace(/\s|아파트/g, '').includes(n.replace(/아파트.*/, '')));
          cb(hits.map(([place_name, category_name, address_name, x, y]) => ({ place_name, category_name, address_name, x: String(x), y: String(y) })), hits.length ? 'OK' : 'ZERO_RESULT');
        };
        if (window.__qa.hold) window.__qa.held.push([q, answer]);
        else setTimeout(answer, 60);
      }
    } },
  } };
  // 시험에서 지도를 들여다보기 위한 손잡이
  Object.defineProperty(Object.prototype, '_canvasContainer', {
    configurable: true,
    set(v) { window.__map = this; Object.defineProperty(this, '_canvasContainer', { value: v, writable: true, configurable: true }); },
  });
}

/** 앱은 파일 크기까지 확인하므로, 내용을 줄인 시험 자료는 빈칸으로 원래 크기를 맞춘다. */
const DATA = (f) => readFileSync(new URL(`../../public/data/${f}`, import.meta.url));
const sized = (f, value) => { const b = Buffer.from(JSON.stringify(value)), n = DATA(f).length; if (b.length > n) throw new Error(`${f}: 시험 자료가 더 큼`); return Buffer.concat([b, Buffer.alloc(n - b.length, 32)]); };

/** 공식 좌표를 뺀 주소록. 주소 → 좌표 검색의 실패·지연을 시험할 때 쓴다. */
const withoutPoints = (() => {
  const d = JSON.parse(readFileSync(new URL('../../public/data/apt-addresses.json', import.meta.url), 'utf8'));
  for (const ds of Object.values(d.regions)) for (const ns of Object.values(ds)) for (const e of Object.values(ns)) if (Array.isArray(e) && e.length > 3) e[3] = e[4] = 0;
  return sized('apt-addresses.json', d);
})();

const countFacts = (page) => { page.factAsks = []; page.on('request', (q) => { if (/apt-facts\.json/.test(q.url())) page.factAsks.push(q.url()); }); };

async function open({ before = null, mobile = false, raw = false, points = false } = {}) {
  const browser = await launch();
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1360, height: 860 } });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript(stubKakao, PLACES);
  // 접어 둔 설명은 innerText 가 비므로, 읽는 동안만 펼친다. 사용자가 펼쳤을 때 보이는 글과 같다.
  await page.addInitScript(() => {
    window.__full = (e) => {
      if (!e) return undefined;
      const shut = [...e.querySelectorAll('details[data-fold]:not([open])')];
      for (let d = e.closest('details:not([open])'); d; d = d.parentElement.closest('details:not([open])')) shut.push(d);
      shut.forEach((d) => (d.open = true)); const s = e.innerText; shut.forEach((d) => (d.open = false)); return s;
    };
  });
  page.osm = { mode: 'empty', calls: 0 };
  await page.route('https://nominatim.openstreetmap.org/**', (r) => {
    page.osm.calls++;
    return page.osm.mode === 'fail' ? r.abort() : r.fulfill({ json: [] });
  });
  // 로드뷰 사진: ok 정상 · one 한 면만 실패 · cors 다른 출처만 허용 · hang 답이 없음
  page.rv = { mode: 'ok', asked: 0 };
  await page.route('https://map.kakaocdn.net/map_roadview/**', (r) => {
    page.rv.asked++;
    if (page.rv.mode === 'hang') return;
    if (page.rv.mode === 'one' && /front_/.test(r.request().url())) return r.abort('failed');
    return r.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': page.rv.mode === 'cors' ? 'https://other.example' : '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#3b7a57"/></svg>' });
  });
  // 원본 서버의 API 는 한 번에 DB 를 5천 행 넘게 읽는다. 시험은 절대 부르지 않고, 앱이 부르면 실패로 본다.
  page.serverCalls = [];
  await page.route(/kr-realestate\.joark-stock\.workers\.dev/, (r) => { page.serverCalls.push(r.request().url()); return r.abort(); });
  if (!points) await page.route('**/apt-addresses.json', (r) => r.fulfill({ contentType: 'application/json', body: withoutPoints }));
  if (before) await before(page);
  if (raw) return page;
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__map?.getSource('analysis-rings') && window.__map.getSource('sudogwon-apts'), null, { timeout: 60000 });
  if (mobile) {
    await page.evaluate(() => { window.__cardsWhileClosed = document.querySelectorAll('.complex-card').length; });
    await page.evaluate(() => { const p = document.getElementById('left-panel'); if (p.classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); });
  }
  await page.waitForSelector('.complex-card[data-apt-id]', { state: 'attached', timeout: 60000 });
  return page;
}

/** 단지 검색창으로 고른다. 카드 글자에 동 이름이 있는 것을 누른다. */
async function pick(page, name, dong, region) {
  await page.evaluate(() => {
    // 닫힌 패널의 목록은 그리지 않으므로, 쓰는 사람처럼 먼저 연다
    if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click();
    const bar = document.getElementById('apt-active-region-bar');
    if (bar && !bar.classList.contains('hidden')) bar.querySelector('button')?.click();
  });
  await page.evaluate((v) => {
    const el = document.querySelector('#pane-complex input');
    el.value = v; el.dispatchEvent(new Event('input', { bubbles: true }));
  }, name);
  const card = page.locator('.complex-card[data-apt-id]').filter({ hasText: dong }).filter({ hasText: region }).filter({ hasText: name }).first();
  await card.waitFor({ state: 'attached', timeout: 30000 });
  await card.evaluate((el) => el.click());
}

/** 선택 표식과 돌아가기 단추. off 는 표식이 드러난 지도 가운데에서 얼마나 떨어졌는지 */
const picked = (page) => page.evaluate(() => {
  const m = window.__map, bar = document.getElementById('picked-bar'), btn = document.getElementById('btn-return-picked'), pins = [...document.querySelectorAll('.picked-pin')], b = btn.getBoundingClientRect(), p = m.getPadding();
  const box = pins[0]?.getBoundingClientRect(), mid = box && [box.x + box.width / 2, box.y + box.height / 2], want = [p.left + (innerWidth - p.left - p.right) / 2, p.top + (innerHeight - p.top - p.bottom) / 2];
  const ll = mid && m.unproject(mid);
  return { shown: bar.getClientRects().length > 0, can: btn.getAttribute('aria-disabled') === 'false', bar: document.getElementById('picked-name').textContent, aria: btn.getAttribute('aria-label'), note: document.getElementById('picked-note').textContent,
    pins: pins.length, label: pins[0]?.innerText ?? '', at: ll ? [ll.lat, ll.lng] : null, off: mid ? Math.hypot(mid[0] - want[0], mid[1] - want[1]) : null,
    outline: m.getSource('picked-outline')?.serialize().data.features?.length ?? 0, top: document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('button')?.id, size: [b.width, b.height, b.left, b.right, b.top, b.bottom], cam: [m.getCenter().lng, m.getCenter().lat, m.getZoom(), m.getBearing(), m.getPitch()].map((v) => +v.toFixed(5)) };
});
// 카메라가 멎은 뒤에도 지도 조각은 잠깐 더 온다. 조각까지 다 온 뒤를 '멎었다'고 본다.
const still = (page) => page.waitForFunction(() => !window.__map.isMoving() && window.__map.areTilesLoaded(), null, { timeout: 20000 }).then(() => page.waitForTimeout(400));
/** 창 크기·목록·상세 창의 모든 조합에서 아래쪽 안내가 겹치거나 가려지지 않는지 */
async function auditAll(page, sizes, label) {
  const out = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const panel of [true, false]) for (const peek of [false, true]) {
      await page.evaluate(([panel, peek]) => { if (document.getElementById('left-panel').classList.contains('collapsed') === panel) document.getElementById('btn-panel-toggle').click(); if (document.body.classList.contains('drawer-peek') !== peek) document.getElementById('btn-drawer-peek').click(); }, [panel, peek]);
      await page.waitForTimeout(60); const r = await audit(page);
      if (r.bad.length || r.hits !== 15) out.push([width, height, panel, peek, r.hits, ...r.bad.slice(0, 3)].join(' '));
    }
  }
  ok(!out.length, `${label}: ${out.length}가지에서 겹침`, out);
}
const noMotion = (page) => page.addStyleTag({ content: '*{transition:none!important}' });
const goAway = async (page) => { await page.evaluate(() => window.__map.jumpTo({ center: [126.65, 37.62], zoom: 11.2, bearing: 135, pitch: 20 })); await still(page); };
const rvState = (page, want, timeout = 15000) => page.waitForFunction((w) => document.getElementById('kakao-roadview-stage')?.dataset.state === w, want, { timeout });
const rv = (page) => page.evaluate(() => {
  const q = (id) => document.getElementById(id), tag = q('kakao-roadview-tag');
  return { state: q('kakao-roadview-stage')?.dataset.state, tag: tag?.textContent, live: tag?.classList.contains('live'), covered: !q('kakao-roadview-status')?.classList.contains('hidden'), text: q('kakao-roadview-status')?.innerText, views: document.querySelectorAll('.rv-view').length, faces: [...document.querySelectorAll('.rv-view img')].filter((i) => i.complete && i.naturalWidth > 1).length, links: document.querySelectorAll('#roadview-host .rv-links a').length };
});
const state = (page) => page.evaluate(() => {
  const text = (id) => __full(document.getElementById(id)) || '';
  const pin = document.querySelector('.picked-pin');
  const m = window.__map;
  return {
    title: text('d-title'), eyebrow: text('d-eyebrow'), open: document.body.classList.contains('drawer-open'),
    val: text('valuation-host'), near: text('nearby-analysis-host'), rv: text('roadview-host'), bench: text('complex-benchmark-host'), area: text('area-prices-host'),
    basis: text('building-basis'), detail: m.getSource('building-detail')?.serialize().data.features?.length ?? 0,
    amenities: document.querySelectorAll('.amenity-row').length,
    links: [...document.querySelectorAll('#roadview-host a')].map((a) => decodeURIComponent(a.href)),
    pano: document.querySelector('.rv-view')?.dataset.pano?.split(',').map(Number) ?? null,
    pin: !!pin,
    rings: m.queryRenderedFeatures({ layers: ['analysis-rings-fill', 'analysis-rings-line', 'complex-halos-fill'].filter((id) => m.getLayer(id) && m.getLayoutProperty(id, 'visibility') !== 'none') }).length,
    center: [m.getCenter().lat, m.getCenter().lng],
    panos: window.__qa.panos,
  };
});
const settle = (page, what = '직선거리로 잰 값') =>
  page.waitForFunction((w) => __full(document.getElementById('valuation-host'))?.includes(w), what, { timeout: 60000 });
const ringCenter = (page) => page.evaluate(() => {
  const d = window.__map.getSource('analysis-rings').serialize().data;
  const c = d.features?.[0]?.geometry.coordinates[0].slice(0, -1);
  return c ? [c.reduce((s, p) => s + p[1], 0) / c.length, c.reduce((s, p) => s + p[0], 0) / c.length] : null;
});
const OFFICIAL = (name, dong, gu) => { const d = JSON.parse(readFileSync(new URL('../../public/data/apt-addresses.json', import.meta.url), 'utf8')); const e = d.regions[`서울특별시 ${gu}`][dong][name]; return [e[4], e[3]]; };
const COUNT = (name, dong) => JSON.parse(readFileSync(new URL('../../public/data/sudogwon-apts.json', import.meta.url), 'utf8')).rows.find((r) => r[0] === name && r[2] === dong)[10];
const near = (a, b, tol = 0.0003) => !!a && Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol;
function ok(cond, msg, detail) { if (!cond) throw new Error(`${msg}${detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 500)}`}`); }

/** 핀·원·로드뷰·점수가 모두 같은 자리인지 */
async function expectResolved(page, at) {
  await settle(page);
  await page.waitForFunction(() => document.querySelector('.rv-view')?.dataset.pano);
  const s = await state(page);
  ok(s.pin, '핀 없음'); const k = await picked(page); ok(k.pins === 1 && k.can && !k.note && near(k.at, at) && k.bar.startsWith(k.label), '선택 표식·단추', k); ok(near(s.pano, at), '로드뷰 위치', s.pano);
  ok(near(await ringCenter(page), at), '원 중심', await ringCenter(page));
  ok(s.amenities > 0, '시설 없음'); ok(/직선 [\d,]+m · 도보 약 \d+분\(추정\)/.test(s.near), '도보 추정 문구', s.near.slice(0, 200));
  return s;
}
async function expectHidden(page) {
  const s = await state(page);
  ok(!/\/ (90|100)|\d+m|지도 기록 없음/.test(s.val + s.near), '점수가 보임', s.val); ok(!/\d(\.\d+)?\s*억/.test(s.val), '참고 가격이 보임', s.val);
  ok(s.basis === '' && s.detail === 0, '3D 건물 근거가 남음', [s.basis, s.detail]);
  ok(s.amenities === 0, '시설이 보임'); ok(!s.pano, '로드뷰가 보임'); ok(!s.pin, '핀이 보임'); ok(s.rings === 0, '원이 보임');
  ok(!s.links.some((l) => /link\/(roadview|map)\//.test(l)), '좌표 링크가 보임', s.links);
  const k = await picked(page); ok(k.shown && !k.can && k.note && !k.pins && !k.outline, '이동 단추가 켜짐', k);
  ok(!/역세권|초품아/.test(s.bench), '입지 판단이 보임', s.bench);
  return s;
}
/** 여러 단지가 함께 쓰는 대표 지점: 점선 표식만 있고, 지도는 그대로고, 이 단지의 위치로 보이는 것은 없다 */
async function expectCampus(page, at, cam, trades) {
  await settle(page, '이 단지만의 위치는 알 수 없어'); await still(page);
  const s = await state(page), k = await picked(page), n = await page.evaluate(() => ({ campus: document.querySelectorAll('.picked-pin.campus').length, aria: document.querySelector('.picked-pin').getAttribute('aria-label'), go: document.getElementById('picked-go').textContent, body: document.getElementById('drawer')?.innerText ?? document.body.innerText, retry: document.querySelectorAll('[data-retry-analysis]').length }));
  ok(k.pins === 1 && n.campus === 1 && k.label === '공동 단지 대표 지점' && n.aria.includes('위치가 아님') && !k.outline, '대표 지점 표식', [k, n.campus, n.aria]);
  ok(JSON.stringify(k.cam) === JSON.stringify(cam), '지도가 저절로 움직임', [cam, k.cam]);
  ok(k.can && n.go === '대표 지점 보기' && k.aria.includes('대표 지점') && k.note.includes('모릅니다'), '단추 문구', [k, n.go]); ok(n.retry === 0, '다시 시도가 보임');
  ok(!/\/ (90|100)|\d+m|지도 기록 없음/.test(s.val + s.near) && !/\d(\.\d+)?\s*억/.test(s.val) && s.amenities === 0 && s.rings === 0 && !s.pano && s.basis === '' && s.detail === 0, '이 단지 것처럼 보이는 값', s);
  ok(!s.links.some((l) => /link\/(roadview|map)\//.test(l)) && !/역세권|초품아/.test(s.bench), '좌표 링크·입지 판단', s.links);
  ok(n.body.includes(`${trades}건`) && !n.body.includes('합산') && s.val.includes('해당 단지명의 거래를 기준') && !/이 단지 것만/.test(n.body) && /단지 식별: 한국부동산원 단지고유번호 \d{14} · /.test(s.rv), '거래 건수', n.body.slice(0, 400));
  await page.evaluate(() => document.getElementById('btn-return-picked').click()); await page.waitForTimeout(300); await still(page);
  const b = await picked(page); ok(near(b.at, at) && b.off < 40, '눌러도 대표 지점으로 가지 않음', b);
  ok((await state(page)).rings === 0, '이동 뒤 원이 생김');
}
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);

const SNAPSHOT = JSON.parse(readFileSync(new URL('../../public/data/snapshot.json', import.meta.url), 'utf8'));
/** 원본이 오늘 다시 계산하고 중복도 고친 저장본. months 면 월간 시세의 마지막 달도 지난달로 바꾸고 지역 코드도 고친다 */
const refreshed = (months) => (page) => {
  const snap = structuredClone(SNAPSHOT), now = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  for (const r of snap.regions) { const f = JSON.parse(r.factors); if (f['개발호재'].value === '8건') f['개발호재'].value = '1건'; Object.assign(r, { factors: JSON.stringify(f), scored_at: now }); }
  if (months) {
    const d = new Date(Date.now() + 9 * 3600e3); d.setUTCDate(0); const month = d.toISOString().slice(0, 7);
    snap.miscoded = {}; delete snap.survey; for (const r of snap.regions) snap.monthly[r.region] ??= structuredClone(snap.monthly['경기도 파주시']); for (const m of Object.values(snap.monthly)) if (m.latest) m.latest.year_month = month;
  }
  return page.route('**/data/snapshot.json', (r) => r.fulfill({ contentType: 'application/json', body: sized('snapshot.json', snap) }));
};
const visibleBox = (page, sel) => page.evaluate((q) => getComputedStyle(document.querySelector(q)).visibility !== 'hidden', sel);
const visible = (page, sel) => page.evaluate((q) => { const e = document.querySelector(q); return !!e && e.getClientRects().length > 0; }, sel);
const regionTab = (page, sel) => page.evaluate((q) => { document.querySelector('.tab-item[data-tab="ranking"]').click(); if (q) document.querySelector(q).click(); return document.getElementById('region-list').innerText; }, sel);
const OPINION = /강력매수|매수|매도|관망|저평가|고평가|강력추천|신뢰구간|신뢰도 (높음|보통|낮음)/;

const tests = {
  '지역 점수: 오래되고 중복 집계된 값에는 의견 없이 이유만': async (page) => {
    const order = () => page.evaluate(() => ({ ranks: document.querySelectorAll('#region-list .r-rank').length, names: [...document.querySelectorAll('.region-row')].map((e) => e.dataset.region) }));
    const byName = (a) => JSON.stringify(a) === JSON.stringify([...a].sort((x, y) => x.localeCompare(y, 'ko')));
    const now = await regionTab(page), o1 = await order();
    ok(!/점\b|계산/.test(now) && !OPINION.test(now) && o1.names.length === 78 && !o1.ranks && byName(o1.names), '기본 화면에 점수·순위가 있음', { o1: o1.names.slice(0, 5), r: o1.ranks, now: now.slice(0, 200) });
    ok(!(await visible(page, '#metric-bar [data-metric="score"]')), '점수 지표가 보임'); await shot(page, 'score-current');
    for (const m of ['jeonse', 'momentum', 'volume']) { await regionTab(page, `#metric-bar [data-metric="${m}"]`); const o = await order(); ok(!o.ranks && byName(o.names), `${m} 순위`, o.names.slice(0, 5)); }
    const list = await regionTab(page, '#btn-score-history'), o2 = await order();
    ok(/90\.8점/.test(list) && /2026-06-23 계산/.test(list) && !OPINION.test(list) && !o2.ranks && byName(o2.names), '과거 기록', list.slice(0, 200));
    const warn = await page.evaluate(() => document.getElementById('score-note').innerText); ok(/과거 기록입니다/.test(warn) && /2026-06-23/.test(warn) && /kr-realestate 서버/.test(warn) && /아닙니다/.test(warn), '과거 기록 경고', warn); await shot(page, 'score-history');
    await page.evaluate(() => document.getElementById('btn-score-history').click()); ok(!/90\.8점/.test(await page.evaluate(() => document.getElementById('region-list').innerText)), '돌아가기');
    ok(!(await visible(page, '#grade-chips')) && !(await visible(page, '.tab-item[data-tab="sim"]')), '등급 필터·가중치가 보임');
    const note = await page.evaluate(() => document.getElementById('score-note').innerText);
    ok(/2026-06-23/.test(note) && /9개 지역/.test(note) && /2026-11 25곳/.test(note) && /2026-05 25곳/.test(note) && /자료 없음 6곳/.test(note) && /12개 지역은 다른 지역의 거래/.test(note) && /서울 25개 구는\s+서울시 부동산 실거래가/.test(note) && /2026-12-24 기준/.test(note) && /2026-11은 신고 기한이 남아/.test(note), '기준일·중복·시세 범위 안내', note);
    await shot(page, 'score-hold');
    await page.evaluate(() => document.querySelector('.region-row[data-region="서울특별시 강남구"]').click());
    await page.waitForSelector('#region-quality');
    const d = await page.evaluate(() => ({ why: document.getElementById('region-quality').innerText, all: document.getElementById('drawer-content').innerText, eye: document.getElementById('d-eyebrow').innerText, kpi: document.getElementById('brand-kpis').innerText }));
    ok(/8건으로 셌지만 고유 사업은 1건/.test(d.why), '중복 설명', d.why); ok(/평균 매매 \(2026-11\)/.test(d.all) && /29\.13억/.test(d.all) && /거래량 \(2026-11, 신고 중\)/.test(d.all), '새 월간 시세', d.all.slice(0, 600));
    ok(!/90\.8/.test(d.all) && !/강력매수|판단 보류|✅|🔥/.test(d.all) && !/RANK/.test(d.eye), '상세에 의견·순위가 보임', d.eye); ok(/개발 사업 12/.test(d.kpi), '고유 사업 수', d.kpi);
    await shot(page, 'score-hold-region');
  },
  '지역 점수: 원본이 고쳐지면 의견이 다시 나옴': Object.assign(async (page) => {
    await page.waitForFunction(() => !document.body.classList.contains('score-hold'), null, { timeout: 15000 });
    const list = await regionTab(page, '#metric-bar [data-metric="score"]'); ok(/^1\n/.test(list) && /강력매수/.test(list) && await visible(page, '#grade-chips') && await visible(page, '.tab-item[data-tab="sim"]'), '의견이 돌아오지 않음', list.slice(0, 200));
    ok((await page.evaluate(() => document.getElementById('score-note').innerText)) === '', '안내가 남음');
  }, { opt: { before: refreshed(true) } }),
  '지역 점수: 점수만 새로 계산되고 월간 시세가 오래되면 계속 숨김': Object.assign(async (page) => {
    await page.waitForFunction(() => /계산/.test(document.getElementById('source-pill').title) && !/2026-06-23/.test(document.getElementById('source-pill').title), null, { timeout: 15000 });
    const list = await regionTab(page); ok(!OPINION.test(list) && await page.evaluate(() => document.body.classList.contains('score-hold') && !document.querySelector('#region-list .r-rank')), '의견·순위가 보임', list.slice(0, 200));
  }, { opt: { before: refreshed(false) } }),
  '지역 자료: 다른 지역 거래였던 곳은 비우고 이유를 적음': Object.assign(async (page) => {
    await page.waitForFunction(() => /계산/.test(document.getElementById('source-pill').title) && !/2026-06-23/.test(document.getElementById('source-pill').title), null, { timeout: 15000 });
    const open = async (name) => { await regionTab(page); await page.evaluate((n) => document.querySelector(`.region-row[data-region="${n}"]`).click(), name); await page.waitForFunction((n) => document.getElementById('d-title').innerText === n, name); await page.waitForTimeout(500); return page.evaluate(() => { document.getElementById('score-history').open = true; return document.getElementById('drawer-content').innerText; }); };
    const a = await open('경기도 화성시');
    ok(/월간 실거래 자료가 없습니다/.test(a) && /경기도 파주시 거래로 계산/.test(a) && /평균 매매 \(월 미상\)\s*—/.test(a), '화성시', a.slice(0, 700));
    ok(/한국부동산원 통계\s*2026-11/.test(a) && /6\.67억/.test(a) && /아파트 매매 \(2026-10\)\s*1,090건/.test(a) && /직접 비교하거나 잇지 않습니다/.test(a), '화성시 통계', a.slice(0, 900));
    await shot(page, 'r9-hwaseong');
    const b = await open('경기도 파주시'); ok(/4\.18억/.test(b) && /248건/.test(b) && /일부만 수집/.test(b) && /경기도 의왕시 거래로 계산/.test(b), '파주시', b.slice(0, 700)); await shot(page, 'r9-paju');
    const c = await open('인천광역시 서구'); ok(/공표되지 않|이어지는 값이 없/.test(c), '인천 서구', c.slice(0, 900));
  }, { opt: { before: refreshed(false) } }),
  '단지 거래: 출처와 기준일을 단지마다, 바꾸지 않은 곳과 멈춘 곳을 구분': async (page) => {
    const note = async (...a) => { await pick(page, ...a); await page.waitForFunction((n) => document.getElementById('d-title').innerText === n, a[0], { timeout: 20000 }); return page.evaluate(() => __full(document.querySelector('.complex-hero'))); };
    const a = await note('은마', '대치동', '강남구'); ok(/최근 실거래 \(2026-12-08\)/.test(a) && /28\.10억/.test(a) && /202건/.test(a) && /서울시 부동산 실거래가/.test(a) && /2026-12-24 신고분, 취소 제외/.test(a), '갱신한 단지', a); await shot(page, 'r9-eunma');
    const b = await note('성원대치2단지아파트', '개포동', '강남구'); ok(/2026-06-27/.test(b) && /맞지 않아 새 값으로 바꾸지 않았습니다 \(.+\)/.test(b), '유지한 단지와 이유', b);
    const l = await note('갤러리아팰리스', '잠실동', '송파구'); ok(/2026-12-04/.test(l) && /30\.00억/.test(l) && /최근 실거래만/.test(l) && /거래 수는 앞서 모은 집계 그대로입니다 \(.+\)/.test(l), '최근 거래만 옮긴 단지', l); await shot(page, 'r10-latest-only');
    const c = await note('광교중흥에스클래스', '원천동', '영통구'); ok(/수집이 멈춰 그 뒤 거래는 담지 못했습니다. 지금 시세가 아닙니다/.test(c) && /2024년 ~ 2026-07-\d\d/.test(c), '멈춘 지역', c);
    const pill = await page.evaluate(() => [document.getElementById('source-pill').innerText, document.getElementById('source-pill').title]); ok(/영통구 26-07-\d\d까지/.test(pill[0]) && /서울 2026-12-23까지/.test(pill[1]), '고른 단지와 전체 기준일', pill);
  },
  '단지 목록: 세는 기간이 다른 지역이 섞이면 거래량순에 알림': async (page) => {
    const label = (sel) => page.evaluate((q) => { document.querySelector('.tab-item[data-tab="complex"]').click(); if (q) document.querySelector(q).click(); return document.getElementById('apt-count-label').innerText; }, sel);
    ok(/거래량을 그대로 견줄 수 없습니다/.test(await label()), '알림 없음'); await shot(page, 'r9-list');
    ok(!/견줄 수/.test(await label('[data-sort="price"]')), '가격순에도 알림');
  },
  '단지: 빈 값은 비우고, 신뢰도·저평가·등급 없음, 건물 높이 근거': async (page) => {
    await pick(page, '은마', '대치동', '강남구'); await settle(page);
    await page.waitForFunction(() => __full(document.getElementById('building-basis')).includes('OpenStreetMap'), null, { timeout: 20000 });
    const s = await state(page);
    ok(!/강력추천|\(매수 유리\)|고평가|신뢰구간|등급 ·/.test(s.val) && !/억/.test(s.val), '의견·신뢰도가 보임', s.val.slice(0, 300));
    { await page.waitForSelector('[data-official]', { timeout: 20000 }); const o = await page.evaluate(() => __full(document.getElementById('official-host'))); ok(/층수\s*확인된 자료 없음/.test(o) && !/\d층/.test(o), '층수를 만듦', o); }
    ok(!/\/ \d+|\d점/.test(s.val + s.near), '빈 값 처리', s.val.slice(0, 400));
    ok(/5m로 낮게|높이는 기록된 높이나 층수를 환산/.test(s.basis) && s.detail > 50, '건물 근거', [s.basis, s.detail]);
    const layers = await page.evaluate(() => { const m = window.__map; return { pattern: m.getPaintProperty('real-buildings-3d', 'fill-extrusion-pattern'), op: m.getPaintProperty('real-buildings-3d', 'fill-extrusion-opacity'), base: !!m.getLayer('building-detail') }; });
    ok(!layers.pattern && layers.op === 1 && layers.base, '외벽 무늬', layers);
    await page.evaluate(() => document.querySelector('[data-bcolor="heatmap"]').click());
    ok(await page.evaluate(() => window.__map.getLayoutProperty('building-detail', 'visibility')) === 'none', '높이 색에서는 층선 숨김');
    await page.evaluate(() => document.getElementById('btn-drawer-close').click()); await page.waitForTimeout(900);
    ok((await state(page)).detail === 0, '닫은 뒤 층선이 남음');
  },
  '동명 단지: 거래가 섞이면 숨기고 이유를, 한 단지면 필지를 모두 표시': Object.assign(async (page) => {
    await pick(page, '다성이즈빌', '길동', '강동구'); await settle(page, '섞여 있어');
    const m = await expectHidden(page); ok(/6곳/.test(m.val) && /여러 단지를 합친 값/.test(m.val), '섞인 거래 안내', m.val.slice(0, 200));
    await pick(page, '마포그랑자이', '대흥동', '마포구'); await expectResolved(page, [37.55557, 126.94451]);
    const s = await state(page); ok(/대흥동 806, 807/.test(s.rv), '필지 표시', s.rv.slice(0, 300));
  }, { opt: { points: true } }),
  '청약: 공식 공고·분양가·결과와 기준일, 발표 0과 미발표 구분': async (page) => {
    const cyk = (view, q = '') => page.evaluate(([v, t]) => { document.querySelector('.tab-item[data-tab="cyk"]').click(); document.querySelector(`#cyk-views [data-cyk="${v}"]`).click(); const e = document.getElementById('cyk-search'); e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); }, [view, q]);
    const text = () => page.evaluate(() => { document.querySelectorAll('.cyk-card').forEach((d) => (d.open = true)); return document.getElementById('cyk-list').innerText; });
    await cyk('notices'); await page.waitForSelector('.cyk-card', { state: 'attached', timeout: 20000 });
    await cyk('notices', '2025000560'); let t = await text();
    ok(/시티오씨엘 8단지/.test(t) && /2025-11-28까지/.test(t) && /2026-10-22까지 발표된 일반공급/.test(t) && /084\.9771A 공급 507 · 접수 301 · 206세대 미달/.test(t) && /059\.9801 공급 73 · 접수 534 · 1순위 해당지역 6\.22 대 1/.test(t) && /6억 7,080만원/.test(t) && /시세가 아닙니다/.test(t) && !/접수 0/.test(t), '공고', t.slice(0, 700)); await shot(page, 'cyk-notice');
    await cyk('generals', '2026000404'); t = await text();
    ok(/060\.9495A 공급 2 · 접수/.test(t) && /2026-10-22까지/.test(t) && /번호로만/.test(t) && !/시티오/.test(t), '새 경쟁률', t.slice(0, 500)); await shot(page, 'cyk-general');
    await cyk('remainders', '2026910218'); t = await text();
    ok(/084\.5396A 공급 2 · 접수 0 · 2세대 미달/.test(t) && /2026-08-18까지/.test(t) && /번호로만/.test(t), '잔여세대', t.slice(0, 500)); await shot(page, 'cyk-remainder');
    ok((await page.evaluate(() => [...document.querySelectorAll('#cyk-list .data-note a')].map((a) => a.href))).join().includes('15128190'), '출처 링크');
    await cyk('collected'); t = await text(); ok(/오래된 청약 자료/.test(t) && /2026-07-30/.test(t) && /주택관리번호가 없어/.test(t) && !/접수 기간|\b0세대/.test(t), '수집 공고', t.slice(0, 300));
  },
  '청약: 자료를 못 받으면 이유와 다시 시도': async (page) => {
    await page.route('**/data/subscriptions.json', (r) => r.fulfill({ contentType: 'application/json', body: DATA('subscriptions.json').subarray(0, 5000) }));
    await page.evaluate(() => document.querySelector('.tab-item[data-tab="cyk"]').click()); await page.waitForSelector('#btn-retry-cyk', { state: 'attached', timeout: 20000 });
    ok(/크기가 맞지 않/.test(await page.evaluate(() => document.getElementById('cyk-list').innerText)), '이유');
    await page.unroute('**/data/subscriptions.json'); await page.evaluate(() => document.getElementById('btn-retry-cyk').click()); await page.waitForSelector('.cyk-card', { state: 'attached', timeout: 20000 });
  },
  '첫 자료가 두 번 끊겨도 스스로 뜸': async (page) => {
    const n = { snap: 0, apts: 0 };
    await page.route('**/data/snapshot.json', (r) => (++n.snap <= 2 ? r.abort('connectionreset') : r.continue()));
    await page.route('**/data/sudogwon-apts.json', (r) => (++n.apts === 1 ? r.abort('connectionreset') : n.apts === 2 ? r.fulfill({ contentType: 'application/json', body: DATA('sudogwon-apts.json').subarray(0, 700000) }) : r.continue()));
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForSelector('.complex-card[data-apt-id]', { state: 'attached', timeout: 30000 });
    ok(n.apts === 3 && n.snap >= 3, '시도 횟수', n); ok(await page.evaluate(() => /13,474/.test(document.getElementById('brand-kpis').textContent)), '단지 수');
  },
  '첫 자료를 끝내 못 받으면 이유와 다시 시도': async (page) => {
    let n = 0; await page.route('**/data/snapshot.json', (r) => { n++; return r.abort('connectionreset'); }); await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => /다시 받는 중 \(\d\/4\)/.test(document.getElementById('loading-overlay').innerText), null, { timeout: 15000 });
    await page.waitForSelector('#btn-boot-retry', { timeout: 30000 }); await shot(page, 'boot-failed'); ok(n <= 5 && /전송이 끊겨/.test(await page.evaluate(() => document.getElementById('loading-overlay').innerText)), '이유·횟수', n);
    await page.unroute('**/data/snapshot.json'); await page.click('#btn-boot-retry'); await page.waitForSelector('.complex-card[data-apt-id]', { state: 'attached', timeout: 30000 });
  },
  '프로그램 파일이 끊기면 두 번 새로고침 뒤 안내': async (page) => {
    let n = 0; await page.route('**/assets/index-*.js', (r) => { n++; return r.abort('connectionreset'); }); await page.goto(base, { waitUntil: 'commit', timeout: 60000 });
    await page.waitForSelector('.loading-retry', { timeout: 30000 }); ok(n === 3, '새로고침 횟수', n);
    await page.unroute('**/assets/index-*.js'); await page.click('.loading-retry'); await page.waitForSelector('.complex-card[data-apt-id]', { state: 'attached', timeout: 30000 });
  },
  '배경 지도가 끊기면 다시 받고, 안 되면 안내': async (page) => {
    let n = 0, down = true; await page.route(/tiles\.openfreemap\.org\/styles\//, (r) => (n++, down ? r.abort('connectionreset') : r.continue()));
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForSelector('#btn-retry-map', { timeout: 30000 }); ok(n === 4, '시도 횟수', n); await shot(page, 'basemap-failed');
    down = false; await page.click('#btn-retry-map'); await page.waitForFunction(() => window.__map?.getLayer('sigungu-fill') && document.getElementById('map-alert').classList.contains('hidden'), null, { timeout: 30000 });
  },
  '지도 타일이 끊기면 그 타일만 다시 받고, 안 되면 안내': async (page) => {
    const url = /tiles\.openfreemap\.org\/planet\/.*\.pbf/, tries = {}; let down = 1;
    const drawn = () => page.evaluate(() => window.__map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }).length);
    await page.route(url, (r) => { const k = r.request().url(); tries[k] = (tries[k] || 0) + 1; return tries[k] <= down ? r.abort('connectionreset') : r.continue(); });
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForFunction(() => window.__map?.getSource('openmaptiles') && window.__map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }).length > 50, null, { timeout: 30000 });
    ok(Object.values(tries).some((n) => n === 2) && await page.evaluate(() => document.getElementById('map-alert').classList.contains('hidden')), '한 번 끊긴 타일', tries);
    down = Infinity; await page.evaluate(() => window.__map.jumpTo({ center: [129.16, 35.16], zoom: 14 })); await page.waitForSelector('#btn-retry-map', { timeout: 30000 });
    ok(/지도 일부/.test(await page.evaluate(() => document.getElementById('map-alert').innerText)) && Math.max(...Object.values(tries)) <= 5, '횟수·안내', Math.max(...Object.values(tries)));
    down = 0; await page.click('#btn-retry-map'); await page.waitForFunction(() => window.__map.areTilesLoaded() && window.__map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }).length > 50 && document.getElementById('map-alert').classList.contains('hidden'), null, { timeout: 30000 }); ok(await drawn() > 50, '다시 그림');
  },
  '지도 이름: 한국어만, 시설 이름 겹침 없음': async (page) => {
    const r = await page.evaluate(async () => { const m = window.__map; m.jumpTo({ center: [127.0276, 37.4979], zoom: 14.3, pitch: 0 }); await new Promise((d) => { const t = setTimeout(d, 12000); m.once('idle', () => { clearTimeout(t); d(); }); });
      const S = m.getStyle().layers.filter((l) => l.type === 'symbol'), ours = S.filter((l) => /-poi-label$/.test(l.id)).map((l) => l.id), base = S.filter((l) => l.source === 'openmaptiles' && !ours.includes(l.id)).map((l) => l.id);
      const name = (f) => f.properties['name:ko'] || f.properties.name, a = m.queryRenderedFeatures({ layers: ours }), b = m.queryRenderedFeatures({ layers: base });
      const set = new Set(a.map(name)); const st = m.queryRenderedFeatures({ layers: ['transit-poi-label'] }).map(name);
      return { two: S.filter((l) => JSON.stringify(l.layout?.['text-field'] ?? '').includes('concat') && l.source === 'openmaptiles').map((l) => l.id), overlap: b.filter((f) => f.sourceLayer === 'poi' && set.has(name(f))).map(name), bus: b.filter((f) => f.properties.class === 'bus').length, stations: st.length - new Set(st).size, labels: a.length, dots: m.queryRenderedFeatures({ layers: S.length && m.getStyle().layers.filter((l) => /-poi-circle$/.test(l.id)).map((l) => l.id) }).length }; });
    ok(!r.two.length && !r.overlap.length && !r.bus && !r.stations, '겹친 이름', r); ok(r.labels > 15 && r.dots < 330, '밀도', r); await shot(page, 'labels');
  },
  '아크로리버파크: 확정 위치로 모두 표시': async (page) => {
    await pick(page, '아크로리버파크', '반포동', '서초구');
    await expectResolved(page, ACRO); await page.waitForTimeout(1200); await shot(page, 'acro');
  },
  '은마: 정류장·교차로가 아닌 단지로': async (page) => {
    await pick(page, '은마', '대치동', '강남구');
    await expectResolved(page, EUNMA); await page.waitForTimeout(1200);
    const flag = () => page.evaluate(() => { const r = [...document.querySelectorAll('.complex-pin')].find((e) => e.textContent.includes('은마')).getBoundingClientRect(); return r.width ? [r.left + r.width / 2, r.bottom] : null; });
    ok((await flag()) === null, '대표 핀이 선택 표식과 겹침'); const mid = await page.evaluate(() => { const r = document.querySelector('.picked-pin').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await shot(page, 'eunma');
    await page.evaluate(() => document.getElementById('btn-drawer-close').click()); await page.waitForTimeout(600); const f = await flag(); ok(f && Math.hypot(f[0] - mid[0], f[1] - mid[1]) < 60, '닫은 뒤 대표 핀이 확정된 자리에 없음', [f, mid]);
  },
  '신동아 수서동 → 오류동: 각자 위치': async (page) => {
    await pick(page, '신동아', '수서동', '강남구'); await expectResolved(page, SUSEO);
    // 새 위치가 확정되기 전에는 앞 단지의 핀·로드뷰·점수가 남아 있으면 안 된다
    await page.evaluate(() => { window.__qa.hold = true; });
    await pick(page, '신동아', '오류동', '계양구'); await page.waitForTimeout(800); await expectHidden(page);
    await page.evaluate(() => window.__qa.held.forEach(([, f]) => f()));
    const s = await expectResolved(page, ORYU); ok(s.eyebrow.includes('오류동'), '제목', s.eyebrow);
    await page.waitForTimeout(1200); await shot(page, 'oryu');
  },
  '미확인: 점수·시설·로드뷰 없음 (신동아 본동)': async (page) => {
    await pick(page, '신동아', '본동', '동작구');
    await settle(page, '공식 주소(서울특별시 동작구 본동 481)는 확인했지만'); await page.waitForTimeout(1500);
    const s = await expectHidden(page);
    ok(s.links.some((l) => l.includes('본동 481')), '공식 주소 검색 링크', s.links);
    const n = await page.evaluate(() => window.__qa.addresses.length); await page.evaluate(() => document.querySelector('[data-retry-analysis]').click());
    await page.waitForFunction((k) => window.__qa.addresses.length > k, n); await settle(page, '확인했지만'); await expectHidden(page);
    ok(s.links.some((l) => l.includes('link/search/')), '이름 검색 링크', s.links); ok(s.panos.length === 0, '로드뷰 호출됨');
    await shot(page, 'unresolved');
  },
  '미확인 사유: 같은 이름 여러 곳, 공식 자료에 없음': async (page) => {
    await pick(page, '공작아파트', '관양동', '동안구'); await settle(page, '같은 동, 같은 이름의 단지가 3곳'); await expectHidden(page);
    ok(await page.evaluate(() => window.__qa.searches.length === 0 && !document.querySelector('[data-retry-analysis]')), '추측 검색을 했거나 소용없는 다시 시도가 보임');
    await pick(page, '신동아', '방배동', '서초구'); await settle(page, '공식 단지 자료에 같은 이름이 없고'); await expectHidden(page);
    ok(await page.evaluate(() => !!document.querySelector('[data-retry-analysis]')), '다시 시도 없음'); await shot(page, 'reason');
  },
  '이름이 바뀐 단지: 공식 이력의 주소로 확정하고, 지번을 나눠 쓰면 도로명으로만 찾음': async (page) => {
    await pick(page, '평택지제역동문굿모닝힐맘시티2단지', '칠원동', '평택시'); const a = await expectResolved(page, [37.02, 127.095]);
    ok(a.links.some((l) => l.includes('map.kakao.com')), '지도 연결', a.links); await shot(page, 'r11-renamed');
    await page.evaluate(() => { window.__qa.addresses.length = 0; });
    await pick(page, '삼익대청아파트', '개포동', '강남구'); await expectResolved(page, [37.4936, 127.0785]);
    const q = await page.evaluate(() => window.__qa.addresses); ok(q.length > 0 && q.every((x) => x.endsWith('개포로109길 21')), '지번으로 물음', q); await shot(page, 'r11-shared-lot');
  },
  ...Object.fromEntries([false, true].map((mobile) => [`같은 주소의 공동 단지: 대표 지점만 점선으로, 저마다의 거래${mobile ? ' (휴대폰)' : ''}`, Object.assign(async (page) => {
    for (const [name, trades] of [['강산마을코오롱대성', COUNT('강산마을코오롱대성', '와부읍덕소리')], ['강산마을코오롱대성107동', COUNT('강산마을코오롱대성107동', '와부읍덕소리')]]) {
      // '× 전체'는 첫 화면으로 돌아가는 단추라, 먼저 눌러 두고 고르기만 한 뒤의 화면과 견준다
      await page.evaluate(() => { const bar = document.getElementById('apt-active-region-bar'); if (bar && !bar.classList.contains('hidden')) bar.querySelector('button')?.click(); });
      await page.waitForTimeout(300); await still(page); const { cam } = await picked(page);
      await pick(page, name, '덕소리', '남양주시'); await expectCampus(page, [37.5867, 127.2195], cam, trades); await shot(page, `r12-campus-${trades}${mobile ? '-m' : ''}`);
    }
    // 위치가 확정되는 단지로 바꾸면 보통 표식으로 돌아온다
    await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); ok(await page.evaluate(() => !document.querySelector('.picked-pin.campus')), '점선 표식이 남음');
  }, { opt: { mobile } })])),
  ...Object.fromEntries([false, true].map((mobile) => [`같은 주소, 근거 없음: 표시·이동·검색 없음${mobile ? ' (휴대폰)' : ''}`, Object.assign(async (page) => {
    await still(page); const { cam } = await picked(page);
    await pick(page, '양지마을(5단지)(한양501-514)', '수내동', '분당구'); await settle(page, '공식 자료가 없어 표시하지 않습니다'); await page.waitForTimeout(500);
    const s = await expectHidden(page); ok(s.val.includes('양지마을(5단지)(한양515-529)') && s.rv.includes('주소 공동 사용'), '이유', [s.val, s.rv]);
    ok(JSON.stringify((await picked(page)).cam) === JSON.stringify(cam), '지도가 움직임'); ok(await page.evaluate(() => !document.querySelector('[data-retry-analysis]') && !window.__qa.addresses.length && !window.__qa.searches.length), '위치를 검색함');
    await shot(page, `r12-uncertain${mobile ? '-m' : ''}`);
  }, { opt: { mobile } })])),
  ...Object.fromEntries([false, true].map((mobile) => [`개별 공식 좌표 네 곳: 식별번호·서울시 좌표, 검색 없음${mobile ? ' (휴대폰)' : ''}`, Object.assign(async (page) => {
    await page.evaluate(() => { window.__qa.fail = true; }); page.osm.mode = 'fail';
    for (const [name, dong, gu, id] of [['개포주공6단지', '개포동', '강남구', '11680100001455'], ['개포주공7단지', '개포동', '강남구', '11680100256608'], ['강남브리즈힐(토지임대부아파트)', '자곡동', '강남구', '11680120304409'], ['호반써밋서초파크뷰(토지임대부아파트)', '우면동', '서초구', '11650120278553']]) {
      await pick(page, name, dong, gu); const s = await expectResolved(page, OFFICIAL(name, dong, gu));
      ok(s.rv.includes(`단지고유번호 ${id}`) && s.rv.includes('좌표: 서울시 공동주택 아파트 정보') && !(await page.evaluate(() => document.querySelector('.picked-pin.campus'))), '식별 근거', s.rv);
    }
    ok(await page.evaluate(() => window.__qa.searches.length === 0) && page.osm.calls === 0, '지도 검색을 호출함'); await shot(page, `r13-individual${mobile ? '-m' : ''}`);
    // 같은 이름의 두 단지는 어느 쪽 좌표도 쓰지 않는다
    await pick(page, '공덕SK리더스뷰', '공덕동', '마포구'); await settle(page, '같은 이름의 단지가 2곳'); const h = await expectHidden(page); ok(h.rv.includes('단지 식별번호: 미확인'), '미확인 표시', h.rv);
  }, { opt: { points: true, mobile } })])),
  ...Object.fromEntries([false, true].map((mobile) => [`위치·거래 자료의 근거: 주소·개별 좌표·공동 사용을 따로 셈${mobile ? ' (휴대폰)' : ''}`, Object.assign(async (page) => {
    const n = JSON.parse(readFileSync(new URL('../../public/data/sudogwon-apts.json', import.meta.url), 'utf8')).locations, f = (v) => `${v.toLocaleString('ko-KR')}곳`;
    await page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); });
    await page.locator('#data-basis summary').click(); await page.waitForTimeout(300);
    const r = await page.evaluate(() => { const e = document.getElementById('data-basis'); return { rows: [...e.querySelectorAll('.db-row')].map((x) => [x.querySelector('dt').firstChild.textContent, x.querySelector('dd').textContent]), text: e.innerText, wide: e.scrollWidth > e.clientWidth, links: e.querySelectorAll('a[href^="https://"]').length }; });
    const at = (k) => r.rows.find(([x]) => x === k)?.[1];
    ok([['공식 주소 확인', n.address], ['주소를 혼자 쓰는 개별 위치 후보', n.individual], ['공식 좌표 있음', n.officialPoint], ['공식 좌표 없음', n.lookup], ['다른 단지와 주소를 함께 씀', n.shared], ['공동 단지', n.campus], ['구분 불가', n.indistinct], ['한 곳으로 정해지지 않음', n.unresolved]].every(([k, v]) => at(k) === f(v)), '집계', r.rows);
    ok(r.text.includes('한 단지의 위치가 확인됐다는 뜻은 아닙니다') && /2025-05-31 ~ 2026-07-23이며 지금 시세가 아닙니다/.test(r.text) && r.links >= 10, '뜻·기준일·출처', r.text);
    await shot(page, `r13-basis${mobile ? '-m' : ''}`);
    // 마지막 줄까지 넘겨 볼 수 있어야 하고, 상단 단추 줄이 기준일 표시에 밀려 잘리면 안 된다
    const end = await page.evaluate(() => { const p = document.querySelector('#data-basis > p:last-child'); p.scrollIntoView({ block: 'center' }); const b = p.getBoundingClientRect(), top = document.elementFromPoint(b.x + 20, b.y + b.height / 2); return { seen: p.contains(top), bar: [...document.querySelectorAll('.camera-bar')].map((e) => [e.scrollWidth, e.clientWidth]) }; });
    ok(!r.wide && end.seen, '상자가 넘치거나 끝까지 볼 수 없음', [r.wide, end]); if (!mobile) ok(end.bar.every(([a, b]) => a <= b + 1), '상단 단추가 잘림', end.bar); await shot(page, `r13-basis-end${mobile ? '-m' : ''}`);
  }, { opt: { mobile } })])),
  ...Object.fromEntries([false, true].flatMap((mobile) => {
    const REPORTS = JSON.parse(readFileSync(new URL('../../public/data/district-reports.json', import.meta.url), 'utf8')), tail = mobile ? ' (휴대폰)' : '';
    const open = async (page, name) => { await page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); }); await regionTab(page); await page.evaluate((n) => document.querySelector(`.region-row[data-region="${n}"]`).click(), name); await page.waitForFunction((n) => document.getElementById('d-title').innerText === n && document.querySelector('[data-jeonse-top]'), name); await page.waitForTimeout(400);
      return page.evaluate(() => { const d = document.querySelector('[data-dong-report]'), j = document.querySelector('[data-jeonse-top]'); return { kind: [d.dataset.dongReport, j.dataset.jeonseTop], dong: d.innerText, rows: d.querySelectorAll('tbody tr').length, links: d.querySelectorAll('a[href*="data.seoul.go.kr"]').length, top: j.innerText, cards: [...j.querySelectorAll('.jeonse-card')].map((c) => [c.tagName, c.innerText, c.dataset.jumpAptId ?? '']), jumps: j.querySelectorAll('[data-jump-apt-id]').length, wide: [d, j].some((e) => e.scrollWidth > e.clientWidth) || [...j.querySelectorAll('.rac-cta')].some((e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size !== 1; }) || [...d.querySelectorAll('.data-note a')].some((e) => getComputedStyle(e).display !== 'inline') }; }); };
    const APTS = JSON.parse(readFileSync(new URL('../../public/data/sudogwon-apts.json', import.meta.url), 'utf8')), ROWS = APTS.rows;
    const bench = (page) => page.evaluate(() => { const h = document.getElementById('complex-benchmark-host'); return { cohort: h.querySelector('[data-cohort]')?.dataset.cohort, boxes: [...h.querySelectorAll('.bench-box')].map((b) => b.innerText.replace(/\s+/g, ' ')), basis: __full(h.querySelector('[data-average-basis]')) ?? '', links: h.querySelectorAll('[data-average-basis] a[href*="data.seoul.go.kr"]').length, peers: [...h.querySelectorAll('.peer-row')].map((p) => [p.querySelector('.peer-name').textContent, p.querySelector('.peer-meta').textContent]), wide: h.scrollWidth > h.clientWidth }; });
    const area = (page) => page.evaluate(() => { const h = document.getElementById('area-prices-host'); return { rows: [...h.querySelectorAll('.ap-row')].map((x) => [x.dataset.area, __full(x).replace(/\s+/g, ' ')]), text: __full(h), links: h.querySelectorAll('a[href*="data.seoul.go.kr"]').length, wide: h.scrollWidth > h.clientWidth, old: document.querySelectorAll('.fv-abtn, .fv-methods, #fv-rate-slider').length, all: __full(document.getElementById('valuation-host')) + __full(h) + (__full(document.getElementById('complex-benchmark-host')) ?? '') }; });
    const calc = (page) => page.evaluate(() => { const c = document.querySelector('.scn-card'); return { in: [...c.querySelectorAll('input')].map((x) => x.value), out: [...c.querySelectorAll('.val-mini strong')].map((x) => x.innerText), text: c.innerText, wide: c.scrollWidth > c.clientWidth }; });
    return [
      [`지역 리포트: 서울은 같은 12개월, 이름이 같아도 그 동의 단지로 이동${tail}`, Object.assign(async (page) => {
        const want = REPORTS['서울특별시 강남구'], r = await open(page, '서울특별시 강남구');
        ok(r.kind.join() === 'period,period' && r.rows === want.dongs.length && r.links === 1 && r.dong.includes('2025-11 ~ 2026-10') && r.dong.includes('2026-12-24 신고분') && !r.wide, '동 표', r);
        ok(r.top.includes('2025-11 ~ 2026-10') && r.top.includes(`${want.compared}곳만`) && r.jumps === 5 && r.cards.every((c) => c[0] === 'BUTTON' && /전용 [\d.]+㎡ · 매매 [\d.]+억\(\d+건\) · 전세 [\d.]+억\(\d+건\) · 차이 -?[\d.]+억/.test(c[1])), '순위', r.cards);
        await page.evaluate(() => document.querySelector('[data-dong-report]').scrollIntoView()); await shot(page, `r14-dong${mobile ? '-m' : ''}`); await page.evaluate(() => document.querySelector('[data-jeonse-top]').scrollIntoView()); await shot(page, `r14-top${mobile ? '-m' : ''}`);
        for (const dong of ['도곡동', '역삼동']) {
          const card = page.locator('.jeonse-card', { hasText: '대우디오빌' }).filter({ hasText: dong }); await card.focus(); await page.keyboard.press('Enter');
          await page.waitForFunction((d) => document.getElementById('d-title').innerText === '대우디오빌' && document.getElementById('d-eyebrow').innerText.includes(d), dong, { timeout: 20000 });
          if (dong === '도곡동') { ok(!(await state(page)).eyebrow.includes('역삼동'), '다른 동으로 이동'); await open(page, '서울특별시 강남구'); }
        }
      }, { opt: { mobile } })],
      [`전세가율: 순위표와 상세의 비율·차액·평균·표본·기간이 같고 위험 구간이 없음${tail}`, Object.assign(async (page) => {
        const want = { 마일스디오빌: '96.4%', '청광플러스원(큐브1차)': '106.0%' };
        for (const [gu, names] of [['서울특별시 강남구', null], ['서울특별시 강동구', ['청광플러스원(큐브1차)']]]) for (const q of REPORTS[gu].topJeonseApts.filter((x) => !names || names.includes(x.apt))) {
          await open(page, gu); const top = await page.evaluate(() => document.querySelector('[data-jeonse-top]').innerText), card = page.locator('.jeonse-card').filter({ hasText: q.apt }).filter({ hasText: `${q.dong} ·` }), c = (await card.innerText()).replace(/\s+/g, ' ');
          const [, area, price, sales, deposit, rents, gap] = c.match(/전용 ([\d.]+)㎡ · 매매 ([\d.]+)억\((\d+)건\) · 전세 ([\d.]+)억\((\d+)건\) · 차이 (-?[\d.]+)억/), rate = await card.locator('[data-rate]').innerText(); ok(!want[q.apt] || rate === want[q.apt], `${q.apt} 순위표`, c);
          await card.click(); await page.waitForFunction(([n, d]) => document.getElementById('d-title').innerText === n && document.getElementById('d-eyebrow').innerText.includes(d) && document.querySelectorAll('.bench-box').length === 6 && !/받는 중/.test(__full(document.getElementById('complex-benchmark-host'))), [q.apt, q.dong], { timeout: 20000 });
          const r = await bench(page), t = (await state(page)).bench; ok(r.boxes[4] === `매매와 전세의 차이 ${gap}억 매매 ${price}억 · 전세 ${deposit}억` && r.boxes[5] === `전세가율 ${rate} 전용 ${area}㎡ · 매매 ${sales}건 · 전세 ${rents}건`, `${q.apt} 상세가 다름`, [c, r.boxes]);
          ok(/2025-11 ~ 2026-10/.test(r.basis) && /2025-11 ~ 2026-10/.test(top) && /투자 판단을 뜻하지 않습니다/.test(r.basis) && /투자 판단을 뜻하지 않습니다/.test(top) && /2026-12-24 신고분/.test(r.basis) && /2026-12-24 신고분/.test(top) && !/78%|보증금 주의|반환 위험|62~|48~/.test(t + top) && !r.wide, '기간·출처·문구', [r.basis, top]);
          if (want[q.apt]) { await page.evaluate(() => document.getElementById('complex-benchmark-host').scrollIntoView()); await shot(page, `r19-${q.apt.slice(0, 2)}${mobile ? '-m' : ''}`); }
        }
        await open(page, '서울특별시 강남구'); await page.evaluate(() => document.querySelector('[data-jeonse-top]').scrollIntoView()); await shot(page, `r19-top${mobile ? '-m' : ''}`);
      }, { opt: { mobile } })],
      [`전세가율순: 자료가 온 뒤 다시 정렬하고, 목록·지역 상세·단지 상세가 같은 값${tail}`, Object.assign(async (page) => {
        const B = JSON.parse(readFileSync(new URL('../../public/data/benchmarks.json', import.meta.url), 'utf8')), rate = (p) => ((p[4] * p[1]) / (p[3] * p[2])) * 100;
        const top = Object.entries(B.regions).flatMap(([r, d]) => Object.entries(d).flatMap(([dong, x]) => Object.entries(x).filter(([, m]) => m[1]).map(([name, m]) => ({ r, dong, name, v: rate(m[1]) })))).sort((x, y) => y.v - x.v);
        const list = () => page.evaluate(() => ({ cards: [...document.querySelectorAll('#complex-list .complex-card')].map((c) => [c.querySelector('.mc-title').textContent, c.querySelector('.mc-region').textContent, c.querySelector('.mc-rate')?.dataset.rate ?? null, c.querySelector('.mc-rate')?.innerText ?? '']), basis: __full(document.querySelector('#apt-count-label [data-jeonse-basis]')) ?? '', divider: document.querySelectorAll('#complex-list .rate-divider').length, text: document.getElementById('complex-list').innerText, wide: [...document.querySelectorAll('#complex-list .complex-card, #apt-count-label')].some((e) => e.scrollWidth > e.clientWidth + 1), q: document.querySelector('#pane-complex input').value, focus: document.activeElement?.dataset?.aptId ?? '' }));
        // 검색은 입력 90ms 뒤에 목록을 다시 그린다
        const type = (v) => page.evaluate((x) => { const e = document.querySelector('#pane-complex input'); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, v).then(() => page.waitForTimeout(300));
        await page.evaluate(() => { document.querySelector('.tab-item[data-tab="complex"]').click(); document.querySelector('[data-sort="jeonse"]').click(); });
        let r = await list(); ok(/받는 중이라 아직 순위가 없습니다/.test(r.basis) && r.cards.length === 80 && r.cards.every((c) => c[2] === '') && !/%/.test(r.text) && r.divider === 1, '받기 전 순위가 보임', [r.basis, r.cards.slice(0, 3)]); await shot(page, `r20-wait${mobile ? '-m' : ''}`);
        await type('올림픽카운티'); await page.locator('#complex-list .complex-card').first().focus(); const before = await list(), cam = await page.evaluate(() => window.__map.getCenter().toArray()); ok(before.focus && before.cards[0][2] === '', '받기 전 검색', before.cards);
        page.release(); await page.waitForFunction(() => document.querySelector('#complex-list .mc-rate')?.dataset.rate === '90.1', null, { timeout: 20000 });
        r = await list(); ok(r.q === '올림픽카운티' && r.focus === before.focus && /전세가율 90\.1% 전용 38\.22㎡ · 매매 3건 · 전세 6건/.test(r.cards[0][3]) && !/56/.test(r.text) && JSON.stringify(await page.evaluate(() => window.__map.getCenter().toArray())) === JSON.stringify(cam), '도착 뒤 검색·초점·지도', r);
        await type(''); r = await list(); const rates = r.cards.map((c) => Number(c[2]));
        ok(rates.length === 80 && rates.every((v, i) => v > 0 && Math.abs(v - top[i].v) <= 0.0501 && (!i || v <= rates[i - 1])) && r.cards.every((c, i) => Math.abs(top.find((x) => x.name === c[0] && c[1].includes(x.dong) && Math.abs(x.v - rates[i]) <= 0.0501)?.v - rates[i]) <= 0.0501), '전체 순위', r.cards.slice(0, 5));
        ok(/순위 2,074곳 · 값 없음 11,400곳/.test(r.basis) && /2025-11 ~ 2026-10/.test(r.basis) && /2026-12-24 신고분/.test(r.basis) && !r.divider && !r.wide, '기준', [r.basis, r.wide]); await shot(page, `r20-list${mobile ? '-m' : ''}`);
        const few = ROWS.find((x) => x[1] === '서울특별시 강남구' && x[14] === 1 && x[12] > 0 && !B.regions[x[1]]?.[x[2]]?.[x[0]]?.[1] && !(`${x[1]}|${x[2]}|${x[0]}` in APTS.identity) && !APTS.sharedAddress.includes(`${x[1]}|${x[2]}|${x[0]}`));
        for (const [name, dong, why] of [['성원대치2단지아파트', '개포동', '과거 집계'], ['공덕SK리더스뷰', '공덕동', '단지 미확정'], ['다성이즈빌', '길동', '여러 단지를 합친 값'], ['강산마을코오롱대성107동', '와부읍덕소리', '주소를 함께 씀'], ['광교중흥에스클래스', '원천동', '과거 집계'], [few[0], few[2], '3건 미만']]) { await type(name); r = await list(); const c = r.cards.find((x) => x[0] === name && x[1].includes(dong)); ok(c && c[2] === '' && c[3].includes(why) && r.divider === 1, `${name}: 값 없음`, [c, r.basis]); }
        await type('은마'); r = await list(); ok(r.cards.some((c) => c[0] === '은마' && c[2] === '20.4'), '은마', r.cards); await page.evaluate(() => document.querySelector('[data-sort="trades"]').click()); r = await list(); ok(r.cards.some((c) => c[0] === '은마' && c[2] === '20.4') && !/22%|전세가율 없음/.test(r.text) && /^전세가율: 계약/.test(r.basis), '다른 정렬의 배지', r);
        for (const [name, dong, gu, v, area] of [['올림픽카운티', '방이동', '송파구', '90.1', '38.22'], ['은마', '대치동', '강남구', '20.4', '76.79']]) {
          await pick(page, name, dong, gu); await page.waitForFunction((n) => document.getElementById('d-title').innerText === n && document.querySelectorAll('.bench-box').length === 6, name, { timeout: 20000 }); const b = await bench(page), hero = await page.evaluate(() => __full(document.querySelector('.complex-hero')));
          ok(b.boxes[5].startsWith(`전세가율 ${v}% 전용 ${area}㎡`) && !/%|대비/.test(hero) && /전세 평균\(2024\+ · 모든 면적\)/.test(hero), `${name} 상세`, [b.boxes[5], hero]); if (name === '올림픽카운티') await shot(page, `r20-county${mobile ? '-m' : ''}`);
        }
        const drawer = async (gu) => { await open(page, gu); await page.evaluate(() => document.querySelector('[data-rapt-sort="jeonse"]').click()); return page.evaluate(() => { const s = document.querySelector('.region-apts-section'); s.scrollIntoView(); return { cards: [...s.querySelectorAll('.region-apt-card')].map((c) => [c.querySelector('.mc-title').textContent, c.querySelector('.mc-rate').dataset.rate]), divider: s.querySelector('.card-list').firstElementChild.className, basis: __full(s.querySelector('[data-jeonse-basis]')), text: s.innerText, wide: s.scrollWidth > s.clientWidth }; }); };
        r = await drawer('서울특별시 송파구'); ok(JSON.stringify(r.cards.slice(0, 5)) === JSON.stringify(REPORTS['서울특별시 송파구'].topJeonseApts.map((x) => [x.apt, rate(x.pair).toFixed(1)])) && r.cards.length === 10 && r.cards.every((c, i) => Number(c[1]) > 0 && (!i || Number(c[1]) <= Number(r.cards[i - 1][1]))) && !r.wide, '송파구 상세 정렬', r); await shot(page, `r20-songpa${mobile ? '-m' : ''}`);
        r = await drawer('경기도 파주시'); ok(r.divider === 'rate-divider' && r.cards.length === 10 && r.cards.every((c) => c[1] === '') && /순위 0곳/.test(r.basis) && !/\d%/.test(r.text), '파주시 상세 정렬', r); await shot(page, `r20-paju${mobile ? '-m' : ''}`);
      }, { opt: { mobile, before: (page) => { const gate = new Promise((x) => (page.release = x)); return page.route('**/data/benchmarks.json', async (q) => { await gate; await q.continue(); }); } } })],
      ...(mobile ? [] : [['전세가율: 지도 말풍선도 같은 면적 값이고, 값이 없으면 이유만', async (page) => {
        const B = JSON.parse(readFileSync(new URL('../../public/data/benchmarks.json', import.meta.url), 'utf8')); await page.waitForFunction(() => document.querySelector('#apt-count-label [data-jeonse-basis]'), null, { timeout: 20000 });
        const seen = { yes: 0, no: 0 };
        for (const at of [[127.12, 37.512], [127.06, 37.495], [127.13, 37.44], [126.99, 37.26]]) {
          await page.evaluate((c) => window.__map.jumpTo({ center: c, zoom: 14.2, pitch: 0, bearing: 0 }), at); await still(page);
          const spots = await page.evaluate(() => { const m = window.__map, box = m.getCanvas().getBoundingClientRect(), out = []; for (const f of m.queryRenderedFeatures({ layers: ['sudogwon-unclustered-dot'] })) { const p = m.project(f.geometry.coordinates), x = box.left + p.x, y = box.top + p.y; if (document.elementFromPoint(x, y) === m.getCanvas()) out.push([x, y]); if (out.length === 6) break; } return out; });
          for (const [x, y] of spots) {
            await page.evaluate(([X, Y]) => window.__map.getCanvas().dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: X, clientY: Y, view: window })), [x, y]); await page.waitForTimeout(250);
            const tip = await page.evaluate(() => { const t = document.getElementById('map-tooltip'), b = t.getBoundingClientRect(); return { show: t.classList.contains('show'), name: t.querySelector('.tt-name')?.textContent, sub: t.querySelector('.tt-sub')?.textContent, rate: t.querySelector('[data-tip-rate]')?.textContent, text: t.innerText, fits: b.bottom <= innerHeight && b.right <= innerWidth }; }); if (!tip.show || !tip.rate) continue;
            const row = ROWS.find((q) => q[0] === tip.name && tip.sub.startsWith(`${q[1].replace(/^(서울특별시|경기도|인천광역시)\s*/, '')} ${q[2]}`)), p = row && B.regions[row[1]]?.[row[2]]?.[row[0]]?.[1];
            ok(row && tip.fits && (p ? tip.rate === `${(Math.round((p[4] * p[1] * 1000) / (p[3] * p[2])) / 10).toFixed(1)}%` && tip.text.includes(`전용 ${p[0]}㎡ · 매매 ${p[1]}건 · 전세 ${p[2]}건`) && /2025-11 ~ 2026-10/.test(tip.text) && /2026-12-24 신고분/.test(tip.text) : tip.rate === '—' && /전세가율 없음: /.test(tip.text) && !/%/.test(tip.text)), '말풍선', [tip, p]);
            if (!seen[p ? 'yes' : 'no']++) await shot(page, `r20-tip-${p ? 'yes' : 'no'}`);
          }
        }
        ok(seen.yes > 0 && seen.no > 0, '두 경우를 모두 못 봄', seen);
      }]]),
      [`지역 리포트: 멈춘 지역은 과거 집계라 적고 순위와 이동이 없음${tail}`, Object.assign(async (page) => {
        const r = await open(page, '경기도 파주시');
        ok(r.kind.join() === 'past,past' && /과거 집계/.test(r.dong) && /2024년 ~ 2026-0\d-\d\d/.test(r.dong) && /지금 시세가 아닙니다/.test(r.dong) && r.rows === REPORTS['경기도 파주시'].dongs.length, '동 표', r);
        ok(!r.cards.length && !r.jumps && !/%/.test(r.top) && /순위를 보이지 않습니다/.test(r.top) && !r.wide, '순위가 보임', r.top); await page.evaluate(() => document.querySelector('[data-dong-report]').scrollIntoView()); await shot(page, `r14-past${mobile ? '-m' : ''}`);
      }, { opt: { mobile } })],
      [`지역 리포트: 섞인 단지·다른 동·비슷한 이름은 이동하지 않음${tail}`, Object.assign(async (page) => {
        const r = await open(page, '서울특별시 강동구');
        ok(r.cards.length === 4 && r.jumps === 0 && r.cards.every((c) => c[0] === 'DIV' && !c[1].includes('이동')), '잘못된 이동', r.cards); const was = await page.evaluate(() => document.getElementById('d-title').innerText);
        for (const c of await page.locator('.jeonse-card').all()) await c.click(); await page.waitForTimeout(300); ok((await page.evaluate(() => document.getElementById('d-title').innerText)) === was && !(await picked(page)).pins, '눌러서 이동함');
      }, { opt: { mobile, before: (page) => { const x = structuredClone(REPORTS), g = x['서울특별시 강동구'], b = g.topJeonseApts[0]; g.topJeonseApts = [{ ...b, apt: '다성이즈빌', dong: '길동' }, { ...b, dong: '없는동' }, { ...b, apt: b.apt.slice(0, 2) }, { ...b, dong: undefined }]; return page.route('**/data/district-reports.json', (q) => q.fulfill({ contentType: 'application/json', body: sized('district-reports.json', x) })); } } })],
      [`단지 비교: 은마는 확인된 444곳에서만, 유사 단지는 같은 면적끼리${tail}`, Object.assign(async (page) => {
        await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); await page.waitForSelector('.peer-row', { timeout: 20000 });
        const r = await bench(page), a = (await state(page)).bench;
        ok(r.cohort === '444' && r.boxes.length === 6 && /#67 상위 23%\s*297곳 중 · 모든 면적/.test(r.boxes[0]) && /#4 · 상위 1%\s*202건 · 444곳 중/.test(r.boxes[3]) && /전용 76\.79㎡ · 매매 43건 · 전세 225건/.test(r.boxes[5]), '순위와 표본', r);
        ok(/2024-01-01 ~ 2026-12-21/.test(r.basis) && /297곳/.test(r.basis) && /2025-11 ~ 2026-10/.test(r.basis) && r.links === 1 && !r.wide, '기간·출처', r); ok(!/시세 순위|심층/.test(a), '옛 문구', a.slice(0, 300));
        const bad = r.peers.filter((p) => { const x = ROWS.find((q) => q[0] === p[0] && q[1] === '서울특별시 강남구' && p[1].startsWith(q[2])); return !x || x[14] !== 1 || APTS.sharedAddress.includes(`${x[1]}|${x[2]}|${x[0]}`) || `${x[1]}|${x[2]}|${x[0]}` in APTS.identity || !/전용 7[3-9]㎡대 · \d+건/.test(p[1]); });
        ok(r.peers.length >= 1 && !bad.length, '유사 단지', [r.peers, bad]); await page.evaluate(() => document.getElementById('complex-benchmark-host').scrollIntoView()); await shot(page, `r15-eunma${mobile ? '-m' : ''}`);
        const name = r.peers[0][0]; await page.locator('.peer-row').first().focus(); await page.keyboard.press('Enter'); await page.waitForFunction((n) => document.getElementById('d-title').innerText === n, name, { timeout: 20000 });
      }, { opt: { mobile } })],
      [`단지 비교: 옛 집계·동명·공유·멈춘 지역은 순위 없이 이유만${tail}`, Object.assign(async (page) => {
        for (const [name, dong, gu, why] of [['성원대치2단지아파트', '개포동', '강남구', '집계 기간이 다릅니다'], ['공덕SK리더스뷰', '공덕동', '마포구', '같은 이름의 공식 단지가 2곳'], ['갤러리아팰리스', '잠실동', '송파구', '집계 기간이 다릅니다'], ['강산마을코오롱대성107동', '와부읍덕소리', '남양주시', '주소를 함께'], ['광교중흥에스클래스', '원천동', '영통구', '멈춘 과거 집계']]) {
          await pick(page, name, dong, gu); await page.waitForFunction(([n, w]) => document.getElementById('d-title').innerText === n && document.querySelector('[data-compare-blocked]')?.innerText.includes(w), [name, why], { timeout: 20000 });
          const r = await bench(page), b = (await state(page)).bench; ok(!r.cohort && !r.boxes.length && !r.peers.length && !/#\d|상위 \d|평균보다|전세가율 \d/.test(b), `${name}: 비교 값이 보임`, b); if (gu === '강남구' || gu === '마포구') { await page.evaluate(() => document.getElementById('complex-benchmark-host').scrollIntoView()); await shot(page, `r15-${gu === '강남구' ? 'seongwon' : 'gongdeok'}${mobile ? '-m' : ''}`); }
        }
      }, { opt: { mobile } })],
      [`면적별 실거래: 은마는 76·84㎡대만, 가정 계산기는 넣은 숫자만${tail}`, Object.assign(async (page) => {
        await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); await page.locator('details[data-fold="area"] > summary').click(); await page.waitForSelector('.ap-row', { timeout: 20000 });
        const r = await area(page);
        ok(JSON.stringify(r.rows) === JSON.stringify([['76', '전용 76㎡대 매매 43건 32.84억'], ['84', '전용 84㎡대 매매 23건 37.00억']]), '면적별 평균', r); ok(/2025-11 ~ 2026-10/.test(r.text) && /2026-12-24 신고분/.test(r.text) && r.links === 1 && /적정가나 앞으로의 가격이 아닙니다/.test(r.text) && !r.wide, '기간·출처', r);
        ok(!/(59|93|114)㎡/.test(r.text) && !r.old && !/모델|적정 가격|저평가|매수/.test(r.all), '없는 면적·추정 가격이 보임', r); const s = await state(page); ok(!/억/.test(s.val) && !/\d점|\/ \d+/.test(s.val + s.near), '점수나 가격이 섞임', s.val);
        await page.evaluate(() => document.getElementById('area-prices-host').scrollIntoView()); await shot(page, `r16-eunma${mobile ? '-m' : ''}`);
        ok(!(await page.evaluate(() => document.querySelector('.scn-card').open)), '계산기가 열려 있음'); await page.locator('.scn-card summary').focus(); await page.keyboard.press('Enter');
        let c = await calc(page); ok(c.in.length === 4 && c.in.every((v) => v === '') && c.out.every((v) => v === '—') && /실거래 아님/.test(c.text) && !c.wide, '빈 계산기', c);
        for (const [k, v] of [['price', '20'], ['deposit', '8'], ['loan', '5'], ['rate', '4']]) await page.locator(`[data-scn=${k}]`).fill(v);
        c = await calc(page); ok(c.out.join() === '12.00억,7.00억,2,000만원', '계산', c); ok(JSON.stringify((await area(page)).rows) === JSON.stringify(r.rows), '실거래가 바뀜');
        await page.evaluate(() => document.querySelector('#valuation-host').scrollIntoView()); await shot(page, `r16-calc${mobile ? '-m' : ''}`);
        await page.locator('[data-scn=deposit]').fill(''); c = await calc(page); ok(c.out.join() === '—,—,2,000만원', '빈칸을 0으로 봄', c);
        await pick(page, '개포래미안포레스트', '개포동', '강남구'); await page.waitForFunction(() => document.getElementById('d-title').innerText === '개포래미안포레스트' && document.querySelectorAll('.ap-row').length === 5, null, { timeout: 20000 }); c = await calc(page); ok(c.in.every((v) => v === ''), '앞 단지의 숫자가 남음', c);
      }, { opt: { mobile } })],
      [`면적별 실거래: 옛 집계·동명·섞임·공유·멈춘 지역·적은 거래는 가격 없이 이유만${tail}`, Object.assign(async (page) => {
        const few = ROWS.find((x) => x[1] === '서울특별시 강남구' && x[2] === '역삼동' && x[14] === 1 && x[10] < 3 && !(`${x[1]}|${x[2]}|${x[0]}` in APTS.identity) && !APTS.sharedAddress.includes(`${x[1]}|${x[2]}|${x[0]}`));
        for (const [name, dong, gu, why] of [['성원대치2단지아파트', '개포동', '강남구', '집계 기간이 다릅니다'], ['공덕SK리더스뷰', '공덕동', '마포구', '2곳이라'], ['다성이즈빌', '길동', '강동구', '6곳을 합친 값'], ['강산마을코오롱대성107동', '와부읍덕소리', '남양주시', '주소를 함께'], ['광교중흥에스클래스', '원천동', '영통구', '과거 집계'], [few[0], '역삼동', '강남구', '3건 이상 팔린 기록이 없습니다']]) {
          await pick(page, name, dong, gu); await page.waitForFunction(([n, w]) => document.getElementById('d-title').innerText === n && __full(document.querySelector('[data-area-missing]'))?.includes(w), [name, why], { timeout: 20000 });
          const r = await area(page); ok(!r.rows.length && !/\d\s*억|㎡대/.test(r.text) && !r.old && !r.wide, `${name}: 가격이 보임`, r); if (gu === '영통구') { await page.evaluate(() => document.getElementById('area-prices-host').scrollIntoView()); await shot(page, `r16-past${mobile ? '-m' : ''}`); }
        }
        for (const [id, title, n] of [['eunma', '은마아파트', 2], ['tower-palace', '타워팰리스', 0]]) {
          await page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); document.getElementById('btn-clear-region')?.click(); const e = document.querySelector('#pane-complex input'); e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); }); await page.waitForSelector(`[data-complex-id="${id}"]`, { state: 'attached', timeout: 20000 });
          await page.evaluate((v) => document.querySelector(`[data-complex-id="${v}"]`).click(), id); await page.waitForFunction((t) => document.getElementById('d-title').innerText.includes(t), title, { timeout: 20000 }); await page.waitForTimeout(500);
          const r = await area(page); ok(r.rows.length === n && (n || (/이어지지 않았습니다/.test(r.text) && !/타워팰리스1/.test(r.all))), `대표 단지 ${title}`, r);
        }
      }, { opt: { mobile } })],
      [`입지 확인표: 거리·개수·출처만 있고 점수·별칭 없음, 자료가 비면 알 수 없음${tail}`, Object.assign(async (page) => {
        const facts = () => page.evaluate(() => { const h = document.getElementById('valuation-host'), n = document.getElementById('nearby-analysis-host'); return { rows: Object.fromEntries([...h.querySelectorAll('.fact-row')].map((x) => [x.dataset.fact, [x.dataset.state, x.querySelector('strong').innerText, x.querySelector('small').innerText]])), basis: __full(h.querySelector('[data-fact-basis]')) ?? '', link: h.querySelectorAll('[data-fact-basis] a[href*="openstreetmap.org"]').length, text: __full(h) + n.innerText + __full(document.getElementById('complex-benchmark-host')), bars: document.querySelectorAll('.cscore-hero, .cf-track, .lsc-bar, .nb-badge').length, wide: h.scrollWidth > h.clientWidth || n.scrollWidth > n.clientWidth }; });
        const pbf = /tiles\.openfreemap\.org\/planet\/.*\/14\/\d+\/\d+\.pbf/;
        await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); let r = await facts();
        ok(Object.keys(r.rows).join() === 'rail,elementary,middle,high,park,retail,hospital,culture,job', '줄', r.rows);
        ok(/^대치역? \d+m$/.test(r.rows.rail[1]) && /초등학교 \d+m$/.test(r.rows.elementary[1]) && /^직선 (300m 안|300m 밖, 500m 안|500m 밖) · 500m 안 최소 \d+곳 · 1\.2km 안 최소 \d+곳/.test(r.rows.elementary[2]), '역·초등학교', r.rows);
        ok(/OpenFreeMap 20\d\d-\d\d-\d\d 판/.test(r.basis) && /기록 [\d,]+개/.test(r.basis) && r.link === 1, '출처·날짜·범위', r.basis);
        ok(!r.bars && !r.wide && !/\d점|\/ ?100|\/ ?90|초품아|역세권|학세권|공세권|슬세권|의세권|직주근접|상품성/.test(r.text), '점수·별칭이 남음', r.text.slice(0, 900));
        await page.evaluate(() => document.getElementById('valuation-host').scrollIntoView()); await shot(page, `r17-facts${mobile ? '-m' : ''}`); await page.evaluate(() => document.getElementById('nearby-analysis-host').scrollIntoView()); await shot(page, `r17-near${mobile ? '-m' : ''}`);
        await page.locator('.am-fchip[data-am-filter=school]').click(); ok(await page.evaluate(() => { const n = Number(document.querySelector('.am-fchip[aria-pressed=true]').innerText.match(/\d+/)[0]), shown = document.querySelectorAll('.amenity-row').length; return shown === Math.min(6, n); }), '목록 수'); ok(await page.evaluate(() => { const n = __full(document.getElementById('nearby-analysis-host')); return /1\.2km 안 · 최소 \d+곳/.test(n) && [...document.querySelectorAll('.am-fchip')].every((b) => /\d\+$| 0$/.test(b.innerText)); }) && /최소 개수/.test(r.basis) && !/안 \d+곳/.test(r.text), '개수를 전체처럼 적음');
        await page.route(pbf, (q) => q.fulfill({ status: 200, contentType: 'application/x-protobuf', body: '' })); await pick(page, '신동아', '수서동', '강남구'); await page.waitForFunction(() => document.getElementById('d-title').innerText === '신동아' && document.querySelector('#valuation-host .fact-row'), null, { timeout: 60000 }); r = await facts();
        ok(!Object.values(r.rows).some((x) => x[0] === 'none') && r.rows.rail[0] === 'unknown' && /장 중 \d장이 비어 있음/.test(r.rows.rail[2]) && /빠졌을 수 있음/.test(r.rows.retail[2]) && /\d장은 비어 있음/.test(r.basis), '일부만 빈 자료를 없음으로 봄', r.rows);
        await pick(page, '아크로리버파크', '반포동', '서초구'); await page.waitForFunction(() => document.getElementById('d-title').innerText === '아크로리버파크' && document.querySelector('#valuation-host .fact-row'), null, { timeout: 60000 }); r = await facts();
        ok(['rail', 'elementary', 'middle', 'high', 'park', 'retail', 'hospital', 'culture'].every((k) => r.rows[k].join() === 'unknown,알 수 없음,이 둘레의 지도 자료가 비어 있음') && /기록 0개/.test(r.basis) && !(await state(page)).amenities, '빈 자료를 없음으로 봄', r.rows); await page.evaluate(() => document.getElementById('valuation-host').scrollIntoView()); await shot(page, `r17-empty${mobile ? '-m' : ''}`);
      }, { opt: { mobile } })],
      [`입지 확인표: 지도 조각이 하나라도 빠지면 일부만 세지 않음${tail}`, Object.assign(async (page) => {
        const pbf = /tiles\.openfreemap\.org\/planet\/.*\/14\/\d+\/\d+\.pbf/; let bad = null;
        await page.route(pbf, (q) => { const u = q.request().url(); bad ??= q.request().resourceType() === 'fetch' ? u : null; return u === bad ? q.abort() : q.continue(); });
        await pick(page, '은마', '대치동', '강남구'); await settle(page, '주변 시설을 불러오지 못해'); const s = await state(page); ok(s.pin && !s.amenities && !(await page.evaluate(() => document.querySelectorAll('#valuation-host .fact-row').length)), '일부만 셈', s.val);
        await page.unroute(pbf); await page.evaluate(() => document.querySelector('[data-retry-analysis]').click()); await expectResolved(page, EUNMA);
      }, { opt: { mobile } })],
      [`단지 공식 정보: 번호 하나로 이은 곳만 동수·세대수·승인일, 공유·미확정·번호 없음은 빈칸${tail}`, Object.assign(async (page) => {
        ok(!page.factAsks.length, '첫 화면에서 받음');
        const look = async (name, dong, gu) => {
          await pick(page, name, dong, gu); await page.waitForFunction((n) => document.getElementById('d-title').innerText === n && document.querySelector('[data-official]'), name, { timeout: 30000 });
          return page.evaluate(() => { const h = document.getElementById('official-host'); return { kind: h.querySelector('[data-official]').dataset.official, rows: Object.fromEntries([...h.querySelectorAll('.fact-row')].map((x) => [x.dataset.fact, x.querySelector('strong').innerText])), why: h.querySelector('[data-fact=households] small').innerText, basis: __full(h.querySelector('[data-official-basis]')), link: h.querySelectorAll('a[href*="data.go.kr/data/15106861"]').length, wide: h.scrollWidth > h.clientWidth, hero: __full(document.querySelector('.complex-hero')) ?? '' }; });
        };
        const see = async (n) => { await page.evaluate(() => document.getElementById('official-host').scrollIntoView()); await shot(page, `r18-${n}${mobile ? '-m' : ''}`); };
        const keys = 'buildings,households,approved,built,floors', blank = '확인된 자료 없음';
        for (const [n, d, g, b, h, a, id] of [['은마', '대치동', '강남구', '28개 동', '4,424세대', '1979-08-30', '11680100001381'], ['래미안안양메가트리아', '안양동', '안양시 만안구', '35개 동', '4,250세대', '2016-10-26', '41171120351980'], ['광교중흥에스클래스', '원천동', '수원시 영통구', '10개 동', '2,231세대', '2019-05-30', '41117120390525']]) {
          const r = await look(n, d, g); ok(r.kind === 'found' && Object.keys(r.rows).join() === keys && [r.rows.buildings, r.rows.households, r.rows.approved, r.rows.floors].join() === [b, h, a, blank].join() && r.basis.includes(id) && /2026-08-31 기준/.test(r.basis) && r.link === 1 && !r.wide, n, r); if (n === '은마') await see('eunma');
        }
        for (const [n, d, g, kind, why] of [['DMC파크뷰자이1단지', '남가좌동', '서대문구', 'shared', /한 주소를 함께/], ['공덕SK리더스뷰', '공덕동', '마포구', 'unresolved', /같은 이름의 단지가 2곳/], ['잠실르엘', '신천동', '송파구', 'no-id', /찾지 못함/], ['마포그랑자이', '대흥동', '마포구', 'no-id', /4개를 합친/]]) {
          const r = await look(n, d, g); ok(r.kind === kind && why.test(r.why) && [r.rows.buildings, r.rows.households, r.rows.approved, r.rows.floors].every((x) => x === blank) && /채우지 않습니다/.test(r.basis) && !/세대\b.*\d|\d세대/.test(JSON.stringify(r.rows)), n, r); if (kind === 'shared') await see('shared');
        }
        const two = await look('마포그랑자이(2단지)', '대흥동', '마포구'); ok(two.rows.households === '132세대' && /1개\(66세대\)는 넣지 않음/.test(two.why), '임대 따로', two);
        ok(page.factAsks.length === 1, '여러 번 받음', page.factAsks);
      }, { opt: { mobile, before: countFacts } })],
      [`단지 공식 정보: 대표 단지에 출처 없는 세대·층수 없음, 자료를 못 받으면 다시 시도${tail}`, Object.assign(async (page) => {
        const tag = (id) => page.evaluate((v) => document.querySelector(`[data-complex-id="${v}"]`).click(), id);
        if (mobile) await page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); });
        await page.waitForSelector('[data-complex-id="eunma"]', { state: 'attached', timeout: 20000 }); await tag('eunma'); await page.waitForSelector('[data-retry-official]', { timeout: 40000 });
        ok(!(await page.evaluate(() => document.querySelectorAll('#official-host .fact-row').length)), '못 받았는데 값이 보임'); await page.unroute('**/apt-facts.json'); await page.evaluate(() => document.querySelector('[data-retry-official]').click());
        await page.waitForSelector('[data-official=found]', { timeout: 20000 }); const r = await page.evaluate(() => ({ o: __full(document.getElementById('official-host')), hero: __full(document.querySelector('.complex-hero')), pins: [...document.querySelectorAll('.complex-pin')].map((e) => e.innerText).join('|') }));
        ok(/4,424세대/.test(r.o) && !/세대|층|손으로/.test(r.hero) && (r.hero.match(/준공[^\n]*\n(\d{4})년/)?.[1] ?? '') === String(ROWS.find((x) => x[0] === '은마' && x[2] === '대치동')[APTS.cols.indexOf('buildYear')]) && !/\dF/.test(r.pins), '출처 없는 값이 남음', r); await page.evaluate(() => { document.getElementById('drawer-content')?.scrollTo(0, 0); }); await shot(page, `r18-flag${mobile ? '-m' : ''}`);
      }, { opt: { mobile, before: (page) => page.route('**/apt-facts.json', (q) => q.fulfill({ status: 404, body: '' })) } })],
      [`단지 비교: 거래가 모자라면 그 항목만 비움, 자료를 못 받아도 순위는 남음${tail}`, Object.assign(async (page) => {
        const few = ROWS.find((x) => x[1] === '서울특별시 강남구' && x[2] === '역삼동' && x[14] === 1 && x[10] < 3 && !(`${x[1]}|${x[2]}|${x[0]}` in APTS.identity) && !APTS.sharedAddress.includes(`${x[1]}|${x[2]}|${x[0]}`));
        await pick(page, few[0], '역삼동', '강남구'); await page.waitForFunction((n) => document.getElementById('d-title').innerText === n && document.querySelector('[data-peer-missing]'), few[0], { timeout: 20000 }); let r = await bench(page);
        ok([0, 1, 2].every((i) => /—\s*매매가 \d건뿐이라/.test(r.boxes[i])) && /444곳 중/.test(r.boxes[3]) && [4, 5].every((i) => /—/.test(r.boxes[i])) && !r.peers.length, '모자란 단지', r); await page.evaluate(() => document.getElementById('complex-benchmark-host').scrollIntoView()); await shot(page, `r15-few${mobile ? '-m' : ''}`);
        await pick(page, '은마', '대치동', '강남구'); await page.waitForFunction(() => document.getElementById('d-title').innerText === '은마' && /받지 못함/.test(document.querySelector('[data-peer-missing]')?.innerText ?? ''), null, { timeout: 30000 }); r = await bench(page); ok(/#67/.test(r.boxes[0]) && !r.peers.length && /받지 못함/.test(r.boxes[5]), '자료를 못 받음', r);
      }, { opt: { mobile, before: (page) => page.route('**/data/benchmarks.json', (q) => q.abort()) } })],
    ];
  })),
  // 가격·면적·세대수 조건, 면적 이어 쓰기, 나란히 비교
  ...Object.fromEntries([false, true].flatMap((mobile) => {
    const tail = mobile ? ' (모바일)' : '', m = mobile ? '-m' : '', opt = { mobile };
    const showPanel = (page) => page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); });
    const fill = async (page, v) => { await page.evaluate(() => { document.getElementById('apt-filter').open = true; }); for (const [k, x] of Object.entries(v)) await page.locator(`[data-af="${k}"]`).fill(x); await page.waitForTimeout(500); await page.waitForFunction(() => !document.querySelector('[data-af-wait=loading]'), null, { timeout: 30000 }); };
    const search = async (page, v) => { await page.locator('#apt-search').fill(v); await page.waitForTimeout(400); };
    const view = (page) => page.evaluate(() => ({ cards: [...document.querySelectorAll('#complex-list .complex-card')].map((c) => [c.querySelector('.mc-title').innerText, c.dataset.hit ?? null, c.querySelector('.mc-meta').innerText.replace(/\s+/g, ' ')]), match: Number(document.querySelector('[data-af-match]')?.innerText.replace(/\D/g, '') ?? NaN), counts: document.querySelector('.af-counts')?.innerText, err: document.querySelector('.af-err')?.innerText, chips: [...document.querySelectorAll('[data-af-drop]')].map((b) => b.innerText), gaps: Object.fromEntries([...document.querySelectorAll('[data-gap]')].map((g) => [g.dataset.gap, Number(__full(g).match(/([\d,]+)곳/)[1].replace(/,/g, ''))])), listed: Number(document.querySelector('#apt-count-label strong')?.innerText.replace(/,/g, '')), wide: document.documentElement.scrollWidth - innerWidth, strip: document.querySelectorAll('.flagship-mini-chip').length, inner: document.getElementById('left-panel').scrollWidth - document.getElementById('left-panel').clientWidth }));
    const small = (page, q) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).map((e) => [e.innerText || e.dataset.af, Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]).filter((r) => r[1] < 44 || r[2] < (matchMedia('(pointer: coarse)').matches || !/af-|data-af/.test(s) ? 44 : 34)), q);
    const deal = (page) => page.evaluate(() => ({ area: document.querySelector('.deal-card')?.dataset.deal, gone: document.querySelector('[data-area-gone]')?.dataset.areaGone, on: [...document.querySelectorAll('.deal-areas [aria-pressed=true]')].map((b) => b.dataset.area), nums: document.querySelectorAll('.deal-nums [data-num]').length, text: document.querySelector('.deal-card')?.innerText.replace(/\s+/g, ' ') }));
    const openCard = async (page, name) => { await page.evaluate((n) => [...document.querySelectorAll('#complex-list .complex-card')].find((c) => c.querySelector('.mc-title').innerText === n).click(), name); await page.waitForFunction((n) => document.getElementById('d-title').innerText === n && document.querySelector('[data-deal],[data-deal-missing]:not([data-deal-missing=waiting])'), name, { timeout: 20000 }); };
    return [
      [`묶음 조건: 가격과 면적이 같은 거래 줄에서 함께 맞아야 함${tail}`, Object.assign(async (page) => {
        await page.waitForFunction(() => /전세가율/.test(document.getElementById('apt-count-label').innerText), null, { timeout: 20000 }); await search(page, '은마'); await fill(page, { saleMax: '35', areaMin: '84.43', areaMax: '84.43' });
        let v = await view(page); ok(!v.cards.some((c) => c[0] === '은마') && v.match === v.cards.length && v.chips.join() === '매매 평균 35억 이하 ×,전용 84.43㎡ ×', '84.43㎡ 35억 이하', v); await shot(page, `r23-fail${m}`);
        await fill(page, { areaMin: '76.79', areaMax: '76.79' }); v = await view(page); ok(v.cards.length === 1 && v.cards[0][1] === '76.79' && /전용 76\.79㎡ · 매매 43건 평균 32\.84억/.test(v.cards[0][2]) && v.match === 1 && v.wide <= 0 && v.inner <= 0, '76.79㎡ 35억 이하', v);
        const tiny = await small(page, '#apt-filter summary, [data-af], [data-af-area], .af-chip, .af-reset'); ok(!tiny.length, '누를 곳이 작음', tiny); await shot(page, `r23-filter${m}`);
        await openCard(page, '은마'); let d = await deal(page); ok(d.area === '76.79' && d.on.join() === '76.79' && !d.gone, '맞은 면적으로 열림', d);
        // 큰 면적만 남기면 카드도 상세도 그 면적이다
        await showPanel(page); await fill(page, { saleMax: '', saleMin: '35', areaMin: '', areaMax: '' }); v = await view(page); const e = v.cards.find((c) => c[0] === '은마'); ok(e?.[1] === '84.43' && /37\.00억/.test(e[2]), '35억 이상', v); await openCard(page, '은마'); d = await deal(page); ok(d.area === '84.43' && /37\.00억/.test(d.text), '맞은 면적이 바뀜', d);
      }, { opt })],
      [`묶음 조건: 모르는 값은 따로 세고, 지우면 원래 목록${tail}`, Object.assign(async (page) => {
        await page.waitForFunction(() => /전세가율/.test(document.getElementById('apt-count-label').innerText), null, { timeout: 20000 }); const was = await view(page);
        await fill(page, { saleMax: '15' }); let v = await view(page); const num = (s, k) => Number(s.match(new RegExp(`${k} ([\\d,]+)곳`))[1].replace(/,/g, '')), sum = (s) => num(s, '맞음') + num(s, '맞지 않음') + num(s, '판단 못 함');
        ok(!v.strip && sum(v.counts) === 13474 && v.listed === v.match && v.gaps['deal:stale:old-window'] > 6000 && v.gaps['deal:missing:no-sample'] > 0 && v.cards.every((c) => Number(c[2].match(/([\d.]+)억/)[1]) <= 15.01), '예산만', { ...v, cards: v.cards.slice(0, 3) }); const only = v.match;
        await fill(page, { hhMin: '1000', yrMin: '2000' }); await page.waitForFunction(() => !document.querySelector('[data-gap$=":loading"]') && document.querySelector('[data-af-match]'), null, { timeout: 30000 }); v = await view(page); ok(sum(v.counts) === 13474 && v.match > 0 && v.match < only && v.gaps['households:unknown:shared'] > 0 && v.chips.length === 3, '세대수·승인 연도', { ...v, cards: v.cards.slice(0, 3) });
        await page.evaluate(() => document.querySelector('[data-af-reset]').scrollIntoView({ block: 'center' })); await shot(page, `r23-unknown${m}`);
        await page.locator('[data-af="saleMin"]').fill('20'); await page.waitForTimeout(500); v = await view(page); ok(/최소가 최대보다 큽니다/.test(v.err) && !v.cards.length, '뒤집힌 범위', v); await page.locator('[data-af="saleMin"]').fill('1.23456'); await page.waitForTimeout(500); v = await view(page); ok(/소수 4자리/.test(v.err) && !v.cards.length, '자리 초과', v);
        await page.locator('[data-af-drop="sale"]').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(400); v = await view(page); ok(v.chips.length === 2 && !v.err && await page.evaluate(() => document.activeElement?.tagName === 'SUMMARY' && document.querySelector('[data-af="saleMin"]').value === ''), '조건 하나 지우기', v.chips);
        await page.locator('[data-af-reset]').click(); await page.waitForTimeout(400); v = await view(page); ok(JSON.stringify(v.cards) === JSON.stringify(was.cards) && v.listed === was.listed && !v.chips.length && await page.evaluate(() => [...document.querySelectorAll('[data-af]')].every((i) => i.value === '')), '모두 지우기', v.chips);
      }, { opt })],
      [`묶음 조건: 공식 번호를 못 받으면 가격이 맞아도 통과시키지 않고, 다시 받으면 나옴${tail}`, Object.assign(async (page) => {
        await page.waitForFunction(() => /전세가율/.test(document.getElementById('apt-count-label').innerText), null, { timeout: 20000 }); await search(page, '은마'); await fill(page, { saleMax: '35' });
        let v = await view(page); ok(v.match === 0 && !v.cards.length && /판단 못 함 1곳/.test(v.counts) && v.gaps['deal:unknown:load-failed'] === 1 && await page.evaluate(() => /확인할 수 없습니다/.test(document.querySelector('[data-af-wait=failed]').innerText)), '못 받음', v); await shot(page, `r24-failed${m}`);
        await page.unroute('**/apt-facts.json'); await page.locator('[data-af-retry]').click(); await page.waitForFunction(() => !document.querySelector('[data-af-wait]') && document.querySelector('[data-af-match]'), null, { timeout: 30000 }); v = await view(page); ok(v.match === 1 && v.cards[0]?.[1] === '76.79', '다시 받음', v);
      }, { opt: { ...opt, before: (page) => page.route('**/apt-facts.json', (q) => q.fulfill({ status: 404, body: '' })) } })],
      [`전용면적: 똑같은 면적이 있을 때만 이어지고, 같은 면적 세 곳을 견줌${tail}`, Object.assign(async (page) => {
        await search(page, '도곡렉슬'); await openCard(page, '도곡렉슬'); await page.locator('[data-area="59.98"]').click(); await page.waitForFunction(() => document.querySelector('[data-cmp-toggle]:not([aria-disabled])'), null, { timeout: 30000 });
        const tiny = await small(page, '.cmp-acts button, .deal-areas button'); ok(!tiny.length, '누를 곳이 작음', tiny); await page.locator('[data-cmp-toggle]').click(); ok(await page.evaluate(() => document.activeElement?.hasAttribute('data-cmp-toggle') && document.activeElement.getAttribute('aria-pressed') === 'true'), '초점·담김'); await shot(page, `r23-deal${m}`);
        // 같은 면적이 없는 단지: 바꿔 보이지 않는다
        await showPanel(page); await search(page, '은마'); await page.evaluate(() => document.querySelector('#btn-clear-region')?.click()); await page.waitForTimeout(300); await openCard(page, '은마'); let d = await deal(page); ok(d.area === '' && d.gone === '59.98' && !d.on.length && d.nums === 0 && !/억/.test(d.text), '없는 면적', d); await shot(page, `r23-gone${m}`);
        await page.locator('[data-area="76.79"]').click(); d = await deal(page); ok(d.area === '76.79' && d.nums === 3, '직접 고르기', d); ok(await page.evaluate(() => document.querySelector('[data-cmp-toggle]').getAttribute('aria-disabled') === 'true' && /59\.98㎡끼리/.test(document.getElementById('cmp-no').innerText)), '다른 면적은 담지 못함');
        await showPanel(page); await search(page, '도곡렉슬'); await page.evaluate(() => document.querySelector('#btn-clear-region')?.click()); await page.waitForTimeout(300); await openCard(page, '도곡렉슬'); await page.locator('[data-area="59.98"]').click(); await page.locator('[data-same-area]').click(); await page.waitForTimeout(700);
        let v = await view(page); ok(v.cards.length > 5 && v.cards.every((c) => c[1] === '59.98') && v.chips.join() === '전용 59.98㎡ ×', '같은 면적 찾기', v.cards.slice(0, 3)); let got = 1;
        for (const [name] of v.cards.filter((c) => c[0] !== '도곡렉슬')) { if (got === 3) break; await showPanel(page); await page.evaluate(() => document.querySelector('#btn-clear-region')?.click()); await page.waitForTimeout(400); await openCard(page, name); d = await deal(page); ok(d.area === '59.98', '이어 쓴 면적', d); if (await page.evaluate(() => document.querySelector('[data-cmp-toggle]').getAttribute('aria-disabled') !== 'true')) { await page.locator('[data-cmp-toggle]').click(); got++; } }
        await page.locator('[data-sec-go="compare"]').click(); await page.waitForTimeout(700);
        const c = await page.evaluate(() => { const w = document.querySelector('[data-cmp]'), t = document.querySelector('.cmp'); return { state: w.dataset.cmp, ids: [...document.querySelectorAll('[data-cmp-id]')].map((x) => x.dataset.cmpId), sale: [...document.querySelectorAll('[data-cmp-row=sale] td')].map((x) => x.innerText.replace(/\s+/g, ' ')), basis: document.querySelector('[data-cmp-basis]')?.innerText, over: t ? t.scrollWidth - w.clientWidth : null, wide: document.documentElement.scrollWidth - innerWidth }; });
        ok(c.state === 'ok' && new Set(c.ids).size === 3 && c.ids.every((x) => /^\d{14}$/.test(x)) && c.sale.length === 3 && c.sale[0].startsWith('27.52억 19건') && /2025-11-01 ~ 2026-10-31, 전용 59\.98㎡/.test(c.basis) && /2026-12-24/.test(c.basis) && c.wide <= 0 && c.over <= 0, '비교표', c); await shot(page, `r23-compare${m}`);
        await page.locator('[data-cmp-clear]').click(); ok(await page.evaluate(() => document.querySelector('[data-cmp]').dataset.cmp === 'empty'), '비우기');
      }, { opt })],
    ];
  })),
  // 주변 시설: 단추 하나로 지도와 목록이 그 종류만
  ...Object.fromEntries([false, true].flatMap((mobile) => {
    const tail = mobile ? ' (모바일)' : '', m = mobile ? '-m' : '', opt = { mobile, before: (page) => page.route(POI_TILE, (r) => r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: poiTile(r.request().url()) })) };
    const go = async (page, n, d, g, at) => { await pick(page, n, d, g); await expectResolved(page, at); await page.waitForFunction(() => document.querySelectorAll('.am-fchip').length === 10); await still(page); };
    const tap = async (page, k) => { const b = page.locator(`.am-fchip[data-am-filter="${k}"]`); await b.scrollIntoViewIfNeeded(); mobile ? await b.tap() : await b.click(); };
    const calm = (page) => page.waitForFunction(() => { const v = (id) => window.__map.getLayoutProperty(id, 'visibility') !== 'none'; const f = document.body.classList.contains('poi-only'); return !window.__map.isMoving() && window.__map.areTilesLoaded() && v('analysis-lines-layer') && v('amenity-focus-circle') === f; }, null, { timeout: 15000 }).then(() => page.waitForTimeout(500));
    /** 화면에 실제로 그려진 것과 목록 */
    const seen = (page) => page.evaluate(() => {
      const map = window.__map, L = map.getStyle().layers, ids = (q) => [...new Set(map.queryRenderedFeatures({ layers: q.filter((id) => map.getLayer(id)) }).map((f) => f.properties.name || `이름없음-${f.properties.subclass ?? f.layer.id}`))].sort();
      const src = (s) => (map.getSource(s).serialize().data.features ?? []).map((f) => f.properties);
      return {
        base: ids([...L.filter((l) => l['source-layer'] === 'poi').map((l) => l.id), 'job-hubs-layer', 'sudogwon-unclustered-dot', 'sudogwon-unclustered-label']), dots: ids(['amenity-focus-circle']), labels: ids(['amenity-focus-label']),
        points: src('amenity-focus').map((p) => p.id).sort(), kinds: [...new Set([...src('amenity-focus'), ...src('analysis-lines')].map((p) => p.category))].sort(), lines: src('analysis-lines').map((p) => p.id).sort(),
        rows: [...document.querySelectorAll('.amenity-row')].map((r) => r.querySelector('.am-name').innerText).sort(), rowIds: [...document.querySelectorAll('.amenity-row')].map((r) => r.dataset.amenity).sort(), rowKinds: [...new Set([...document.querySelectorAll('.amenity-row')].map((r) => r.dataset.category))],
        on: [...document.querySelectorAll('.am-fchip[aria-pressed=true]')].map((b) => b.dataset.amFilter), aria: document.querySelector('.am-fchip[aria-pressed=true]')?.getAttribute('aria-label'), note: document.querySelector('[data-am-note]')?.innerText, said: document.getElementById('poi-focus-status').textContent,
        pin: document.querySelectorAll('.picked-pin').length, back: !!document.getElementById('btn-return-picked').offsetWidth, flags: [...document.querySelectorAll('.complex-pin.is-visible')].length,
        roads: L.filter((l) => l['source-layer'] === 'transportation' && l.id !== 'rail-lines-highlight' && l.layout?.visibility === 'none').length, buildings: map.getLayoutProperty('real-buildings-3d', 'visibility'),
        vis: Object.fromEntries(L.filter((l) => !/^(analysis|amenity-focus|building-detail|picked)/.test(l.id)).map((l) => [l.id, l.layout?.visibility ?? 'visible'])),
      };
    });
    const only = (s, names, kind, tag) => ok(!s.base.length && s.dots.join() === names.join() && s.rows.join() === names.join() && s.labels.every((n) => names.includes(n)) && s.points.join() === s.rowIds.join() && s.lines.join() === s.points.join() && s.kinds.join() === kind && s.rowKinds.join() === kind && s.on.join() === kind && s.pin === 1 && s.back && !s.flags, tag, { ...s, vis: undefined });
    return [
      [`주변 시설: 마트를 누르면 지도와 목록에 마트만, 전체를 누르면 원래 지도${tail}`, Object.assign(async (page) => {
        await go(page, '은마', '대치동', '강남구', EUNMA); await page.locator('[data-sec-go="place"]').click(); await page.waitForTimeout(700);
        const first = await page.evaluate(() => { const c = document.getElementById('drawer-content').getBoundingClientRect(); return [...document.querySelectorAll('.am-fchip')].map((b) => { const r = b.getBoundingClientRect(); return [b.innerText.replace(/\s+/g, ' '), r.width >= 44 && r.height >= 44, r.bottom <= c.bottom && r.top >= c.top, b.scrollWidth <= b.clientWidth]; }); });
        ok(first.every((x) => x[1] && x[2] && x[3]), '단추 크기·첫 화면·글자 잘림', first); await calm(page); const was = await seen(page); ok(was.base.includes('가편의점1') === false || was.base.length > 5, '바탕 시설', was.base); ok(was.on.join() === 'all' && was.base.length > 5 && !was.dots.length, '처음', was); await shot(page, `r22-all${m}`);
        const asks = []; page.on('request', (q) => { if (!/\/(styles|fonts|sprites|natural_earth)\//.test(q.url()) && !q.url().startsWith(base) && !q.url().startsWith('blob:') && !q.url().startsWith('data:')) asks.push(q.url()); });
        const cam = await page.evaluate(() => window.__map.getCenter().toArray()); await tap(page, 'mart'); await calm(page); let s = await seen(page); only(s, MARTS('가'), 'mart', '마트만'); await shot(page, `r22-mart${m}`);
        ok(/마트\(지도 원자료에 슈퍼마켓으로 분류된 시설\), 최소 3곳/.test(s.aria) && /지도 원자료에 슈퍼마켓으로 분류된 시설입니다/.test(s.note) && /불러온 3곳을 모두 점으로/.test(s.note) && /목록은 3곳 모두, 선은 가까운 3곳/.test(s.note) && /이름 없는 기록 1곳은 뺐습니다/.test(s.note) && /마트만 표시 · 최소 3곳/.test(s.said) && !s.roads && s.buildings === 'visible', '개수·안내·길과 건물', { ...s, vis: undefined });
        ok(await page.evaluate(() => document.activeElement?.dataset?.amFilter === 'mart'), '초점을 잃음'); ok(JSON.stringify(cam) === JSON.stringify(await page.evaluate(() => window.__map.getCenter().toArray())), '보이는데도 지도를 옮김');
        for (const [k, names] of [['convenience', ['가편의점1', '가편의점2']], ['mall', ['가백화점1', '가상가1', '가시장1']], ['pharmacy', ['가마트약국']], ['hospital', ['가병원1', '가의원1']], ['school', ['가가람중학교', '가나래고등학교']], ['rail', ['가한샘역']], ['park', ['가푸른공원']], ['culture', ['가작은도서관']]]) { await tap(page, k); await calm(page); s = await seen(page); only(s, k === 'rail' ? s.rows : names, k, k); if (k === 'rail') ok(s.rows.length === 1 && /^가한샘역?$/.test(s.rows[0]), '역 하나', s.rows); }
        await tap(page, 'all'); await calm(page); s = await seen(page); ok(JSON.stringify(s.vis) === JSON.stringify(was.vis) && s.base.join() === was.base.join() && !s.dots.length && !s.points.length && s.on.join() === 'all' && !s.said, '전체로 되돌리기', { a: s.base, b: was.base, said: s.said, d: Object.keys(s.vis).filter((k) => s.vis[k] !== was.vis[k]) }); ok(!asks.length, '거르면서 새로 받음', asks.slice(0, 3));
      }, { opt })],
      [`주변 시설: 지도를 옮기거나 단지를 바꿔도 고른 종류를 지키고, 앞 단지 것이 남지 않음${tail}`, Object.assign(async (page) => {
        await go(page, '은마', '대치동', '강남구', EUNMA); await calm(page); const was = await seen(page);
        // 켜고 끈 지도 층은 거르는 동안 바꿔도 풀 때 지켜진다
        await tap(page, 'mart'); await calm(page); await page.evaluate(() => document.querySelector('[data-layer="schools"]').click()); await page.waitForTimeout(200); only(await seen(page), MARTS('가'), 'mart', '층을 바꿔도 마트만');
        await page.evaluate(() => { const c = window.__map.getCenter(); window.__map.jumpTo({ center: [c.lng + 0.0012, c.lat] }); }); await calm(page); let s = await seen(page); ok(!s.base.length && s.dots.length && s.dots.every((n) => MARTS('가').includes(n)) && s.on.join() === 'mart', '옮긴 뒤', { ...s, vis: undefined });
        for (const k of ['school', 'hospital', 'mart', 'park', 'convenience', 'school', 'mart']) await page.evaluate((v) => document.querySelector(`[data-am-filter="${v}"]`).click(), k); await calm(page); s = await seen(page); ok(!s.base.length && s.points.length === 3 && s.kinds.join() === 'mart' && s.dots.every((n) => /마트\d/.test(n)), '빠르게 누르기', { ...s, vis: undefined });
        await pick(page, '신동아', '수서동', '강남구'); const mid = await page.evaluate(() => window.__map.getSource('amenity-focus').serialize().data.features.length); ok(mid === 0, '확인 중에 앞 단지 마트가 남음', mid);
        await expectResolved(page, SUSEO); await calm(page); s = await seen(page); only(s, MARTS('나'), 'mart', '다음 단지'); await shot(page, `r22-next${m}`);
        await page.evaluate(() => document.getElementById('btn-darklight').click()); await page.waitForTimeout(1500); await calm(page); only(await seen(page), MARTS('나'), 'mart', '어두운 지도'); await shot(page, `r22-dark${m}`); await page.evaluate(() => document.getElementById('btn-darklight').click()); await page.waitForTimeout(1500); await calm(page);
        if (mobile) { await page.evaluate(() => document.querySelector('button.drawer-peek').click()); await page.waitForTimeout(500); }
        const bar = await page.evaluate(() => { const b = document.getElementById('btn-poi-all').getBoundingClientRect(), e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { h: b.height, hit: e?.id, text: document.getElementById('poi-focus-text').innerText }; }); ok(bar.h >= 44 && bar.hit === 'btn-poi-all' && /마트만 표시/.test(bar.text), '지도 위 안내', bar); const lay = await audit(page); ok(!lay.bad.length, '겹침', lay.bad); await shot(page, `r22-bar${m}`);
        await page.locator('#btn-poi-all').click(); await page.waitForTimeout(800); s = await seen(page); ok(s.vis['school-poi-circle'] === 'none' && Object.keys(was.vis).every((k) => /^school/.test(k) || s.vis[k] === was.vis[k]) && !s.points.length, '전체 보기', Object.keys(was.vis).filter((k) => s.vis[k] !== was.vis[k]));
        await page.evaluate(() => { document.querySelector('[data-layer="schools"]').click(); document.querySelector('[data-am-filter="mart"]').click(); }); await page.waitForTimeout(300); await page.evaluate(() => document.getElementById('btn-drawer-close').click()); await page.waitForTimeout(1200); s = await seen(page); ok(JSON.stringify(s.vis) === JSON.stringify(was.vis) && !s.points.length && !s.said && !(await page.evaluate(() => document.body.classList.contains('poi-only'))), '닫으면 원래 지도', Object.keys(was.vis).filter((k) => s.vis[k] !== was.vis[k]));
      }, { opt })],
      [`주변 시설: 마트 아홉 곳이면 지도는 모두, 목록과 선은 여섯 곳, 펼치면 아홉 곳${tail}`, Object.assign(async (page) => {
        await go(page, '은마', '대치동', '강남구', EUNMA); await tap(page, 'mart'); await calm(page); let s = await seen(page); ok(s.points.length === 9 && s.rows.length === 6 && s.lines.join() === s.rowIds.join() && s.rowIds.every((i) => s.points.includes(i)) && /불러온 9곳을 모두 점으로/.test(s.note) && /목록은 가까운 6곳, 선은 가까운 6곳/.test(s.note), '여섯 곳', { ...s, vis: undefined });
        const more = page.locator('[data-am-more]'); ok((await more.innerText()) === '목록에 9곳 모두 펼치기', '단추 글'); await more.click(); s = await seen(page); ok(s.rows.length === 9 && s.rowIds.join() === s.points.join() && s.lines.length === 6 && /목록은 9곳 모두, 선은 가까운 6곳/.test(s.note) && await page.evaluate(() => document.activeElement?.hasAttribute('data-am-more') && document.activeElement.getAttribute('aria-expanded') === 'true'), '펼치기', { ...s, vis: undefined }); await shot(page, `r23-nine${m}`);
      }, { opt: { ...opt, before: (page) => page.route(POI_TILE, (r) => r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: poiTile(r.request().url(), true) })) } })],
      [`주변 시설: 키보드로 고르고, 자료가 비면 없다고 하지 않음${tail}`, Object.assign(async (page) => {
        await go(page, '은마', '대치동', '강남구', EUNMA); await page.locator('.am-fchip[data-am-filter="all"]').focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await calm(page); only(await seen(page), MARTS('가'), 'mart', '키보드');
        await page.unroute(POI_TILE); await page.route(POI_TILE, (r) => r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: '' })); await pick(page, '아크로리버파크', '반포동', '서초구'); await page.waitForFunction(() => document.getElementById('d-title').innerText === '아크로리버파크' && document.querySelector('[data-am-state]'), null, { timeout: 60000 }); await page.waitForTimeout(500);
        const s = await seen(page); ok(!s.rows.length && !s.points.length && !s.lines.length && s.on.join() === 'mart' && /있는지 알 수 없습니다/.test(s.note) && /알 수 없음/.test(s.aria) && /알 수 없음/.test(s.said) && !/없습니다\. 실제로/.test(s.note), '빈 자료', { ...s, vis: undefined }); await shot(page, `r22-empty${m}`);
        await page.unroute(POI_TILE); await page.route(POI_TILE, (r) => r.abort()); await pick(page, '올림픽파크포레온', '둔촌동', '강동구'); await page.waitForTimeout(6000);
        const z = await page.evaluate(() => ({ focus: document.body.classList.contains('poi-only'), chips: document.querySelectorAll('.am-fchip').length, pts: window.__map.getSource('amenity-focus').serialize().data.features.length, transit: window.__map.getLayoutProperty('transit-poi-circle', 'visibility') })); ok(!z.focus && !z.chips && !z.pts && z.transit !== 'none', '못 받으면 되돌릴 단추 없이 감춰 두지 않음', z);
      }, { opt })],
    ];
  })),
  // 단지 상세 첫 화면, 자료 날짜, 지도 설정, 관심 주제
  ...Object.fromEntries([false, true].flatMap((mobile) => {
    const tail = mobile ? ' (모바일)' : '', opt = { mobile }, m = mobile ? '-m' : '';
    const go = async (page, n, d, g) => { await pick(page, n, d, g); await page.waitForFunction((v) => document.getElementById('d-title').innerText === v && document.querySelector('[data-deal], [data-deal-missing]:not([data-deal-missing=waiting])'), n, { timeout: 30000 }); await page.waitForTimeout(900); };
    const deal = (page) => page.evaluate(() => { const c = document.getElementById('drawer-content').getBoundingClientRect(), e = document.querySelector('.deal-card'), s = e.querySelector('.prov > summary'), b = (s ?? e).getBoundingClientRect(); return { area: e.dataset.deal, miss: e.dataset.dealMissing, text: e.innerText.replace(/\s+/g, ' '), nums: Object.fromEntries([...e.querySelectorAll('[data-num]')].map((x) => [x.dataset.num, x.innerText.replace(/\s+/g, ' ')])), seen: b.top >= c.top && b.bottom <= Math.min(c.bottom, innerHeight), chips: [...e.querySelectorAll('[data-area]')].map((x) => [x.dataset.area, x.getAttribute('aria-pressed')]), wide: document.documentElement.scrollWidth - innerWidth }; });
    return [
      [`단지 상세 첫 화면: 실제 면적을 골라 매매·전세·차이가 바로 보이고, 없으면 이유만${tail}`, Object.assign(async (page) => {
        await page.setViewportSize(mobile ? { width: 375, height: 812 } : { width: 1360, height: 860 });
        await go(page, '은마', '대치동', '강남구'); let r = await deal(page); await shot(page, `r21-eunma${m}`);
        ok(r.seen && r.area === '76.79' && /32\.84억 43건/.test(r.nums.sale) && /6\.71억 225건/.test(r.nums.rent) && /26\.12억 전세가율 20\.4%/.test(r.nums.gap) && /2025-11 ~ 2026-10/.test(r.text) && /2026-12-24 신고분/.test(r.text) && r.wide <= 0, '첫 화면', r);
        await page.locator('[data-area="84.43"]').click(); r = await deal(page); ok(r.area === '84.43' && /37\.00억 23건/.test(r.nums.sale) && /7\.87억 164건/.test(r.nums.rent), '면적 바꾸기', r);
        ok(await page.evaluate(() => document.activeElement?.dataset?.area === '84.43'), '초점을 잃음');
        await page.locator('#deal-host .prov > summary').click(); ok(/취소된 거래는 뺐고.*0\.01㎡까지/.test((await deal(page)).text), '근거를 펼치지 못함');
        await go(page, '성원대치2단지아파트', '개포동', '강남구'); r = await deal(page); ok(r.miss === 'blocked' && !/\d\s*억/.test(r.text) && /대신하지 않습니다/.test(r.text) && r.seen, '옛 집계', r);
        await go(page, '광교중흥에스클래스', '원천동', '영통구'); r = await deal(page); ok(r.miss === 'blocked' && !/\d\s*억/.test(r.text) && r.seen, '멈춘 지역', r); await shot(page, `r21-stale${m}`);
        await go(page, '은마', '대치동', '강남구'); ok((await deal(page)).area === '84.43', '직접 고른 면적은 똑같은 면적이 있는 단지로 돌아오면 이어짐');
      }, { opt })],
      [`단지 상세 구역: 위에 붙은 단추로 옮기고, 누르는 곳은 44px, 지도와 돌아가기는 그대로${tail}`, Object.assign(async (page) => {
        await go(page, '은마', '대치동', '강남구'); await page.waitForTimeout(3000); await page.emulateMedia({ reducedMotion: 'reduce' });
        for (const k of ['compare', 'place', 'facts', 'plans', 'deal']) {
          await page.locator(`[data-sec-go="${k}"]`).click(); await page.waitForTimeout(250);
          const r = await page.evaluate((k) => { const c = document.getElementById('drawer-content'), n = document.querySelector('.sec-nav').getBoundingClientRect(), s = document.getElementById(`sec-${k}`).getBoundingClientRect(), b = c.getBoundingClientRect(); return { cur: document.querySelector('[data-sec-go][aria-current]').dataset.secGo, stick: Math.abs(n.top - b.top) < 2, shown: s.top >= n.bottom - 2 || c.scrollTop + c.clientHeight >= c.scrollHeight - 2, near: s.top < b.bottom }; }, k);
          ok(r.cur === k && r.stick && r.shown && r.near, `${k} 구역`, r); await shot(page, `r21-sec-${k}${m}`);
        }
        const small = await page.evaluate(() => { document.querySelectorAll('#detail-drawer details').forEach((d) => (d.open = true)); return [...document.querySelectorAll('#detail-drawer :is(button, summary, .rv-link-btn)')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && r.height < 43.5; }).map((e) => [e.className, e.innerText.slice(0, 20), Math.round(e.getBoundingClientRect().height)]); }); ok(!small.length, '작은 단추', small);
        const at = await page.evaluate(() => { const c = document.getElementById('drawer-content'); c.scrollTop = 700; return { y: c.scrollTop, ret: !!document.getElementById('btn-return-picked').offsetWidth, pin: !!document.querySelector('.picked-pin'), over: c.scrollWidth - c.clientWidth }; }); ok(at.y === 700 && at.ret && at.pin && at.over <= 0, '돌아가기·핀·가로 넘침', at);
        await goAway(page); await page.locator('#btn-return-picked').click(); await still(page); ok(await page.evaluate(() => document.getElementById('drawer-content').scrollTop) === 700, '돌아가기가 읽던 자리를 옮김');
      }, { opt })],
      [`자료 날짜: 고른 단지의 날짜를 보이고, 누르면 전체를 펼침${tail}`, Object.assign(async (page) => {
        const pill = () => page.evaluate(() => { const e = document.getElementById('source-pill'); return { t: e.innerText, scope: e.dataset.scope, stale: e.classList.contains('snapshot'), cut: (() => { const g = document.createRange(); g.selectNodeContents(e); return Math.round(g.getBoundingClientRect().right - e.getBoundingClientRect().right); })() }; });
        await page.waitForFunction(() => /서울/.test(document.getElementById('source-pill').innerText)); let r = await pill(); ok(/서울 12-23/.test(r.t) && /07-23 이전/.test(r.t) && r.scope === 'all', '고르기 전', r);
        await go(page, '은마', '대치동', '강남구'); r = await pill(); ok(/강남구 26-12-24 신고분/.test(r.t) && !/07-23/.test(r.t) && !r.stale && r.scope === 'selected' && r.cut <= 1, '서울 단지', r);
        await page.locator('#source-pill').click(); const d = await page.locator('#source-detail').innerText(); ok(/은마/.test(d) && /2026-12-24 신고분/.test(d) && /경기·인천/.test(d) && /2026-07-23/.test(d), '펼친 내용', d); await shot(page, `r21-dates${m}`);
        await page.keyboard.press('Escape'); ok(await page.evaluate(() => document.getElementById('source-detail').classList.contains('hidden') && document.activeElement.id === 'source-pill' && document.body.classList.contains('drawer-open')), 'Esc 는 창만 닫아야 함');
        await go(page, '광교중흥에스클래스', '원천동', '영통구'); r = await pill(); ok(/영통구 26-07-\d\d까지/.test(r.t) && r.stale && r.cut <= 1, '멈춘 지역', r);
        await page.evaluate(() => document.getElementById('btn-drawer-close').click()); r = await pill(); ok(r.scope === 'all' || /영통구/.test(r.t), '닫은 뒤', r);
      }, { opt })],
      [`지도 설정: 단추를 눌러야 뜨고, 층·시간대가 그대로 듣고, 바깥을 누르면 닫힘${tail}`, Object.assign(async (page) => {
        const open = () => page.evaluate(() => !document.getElementById('map-settings').classList.contains('hidden')); ok(!(await open()), '처음부터 떠 있음');
        ok(await page.evaluate(() => !document.querySelector('#left-panel .layer-chip, .hud-top #mood-group')), '예전 자리에 남음');
        await page.locator('#btn-map-settings').click(); const r = await page.evaluate(() => { const e = document.getElementById('map-settings'), b = e.getBoundingClientRect(); return { box: [b.left, b.top, innerWidth - b.right, innerHeight - b.bottom], small: [...e.querySelectorAll('button')].filter((x) => x.getBoundingClientRect().height < 43.5).map((x) => x.innerText), layers: e.querySelectorAll('[data-layer]').length, wide: e.scrollWidth - e.clientWidth, focus: e.contains(document.activeElement), exp: document.getElementById('btn-map-settings').getAttribute('aria-expanded') }; });
        ok(r.box.every((x) => x >= 0) && !r.small.length && r.layers === 14 && r.wide <= 0 && r.focus && r.exp === 'true', '설정 창', r); await shot(page, `r21-settings${m}`);
        const vis = () => page.evaluate(() => window.__map.getLayoutProperty('school-poi-label', 'visibility') ?? 'visible'), before = await vis(); await page.locator('#map-settings [data-layer="schools"]').click(); await page.waitForTimeout(300); ok(await vis() !== before && await open(), '학교 층', [before, await vis()]);
        await page.locator('#map-settings [data-mood="night"]').click(); ok(await page.evaluate(() => document.documentElement.dataset.theme === 'dark'), '야경');
        await page.keyboard.press('Escape'); ok(!(await open()) && await page.evaluate(() => document.activeElement.id === 'btn-map-settings'), 'Esc');
        await page.locator('#btn-map-settings').click(); await page.mouse.click(mobile ? 180 : 600, mobile ? 760 : 700); ok(!(await open()), '바깥을 눌러도 안 닫힘');
      }, { opt })],
      [`관심 주제: 날짜 붙은 표본과 출처, 실제 있는 기능으로만 이어짐${tail}`, Object.assign(async (page) => {
        const tab = async () => { await page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); document.querySelector('[data-tab="interest"]').click(); }); await page.waitForTimeout(300); };
        await tab(); const r = await page.evaluate(() => { const p = document.getElementById('pane-interest'); return { text: p.innerText, cards: p.querySelectorAll('[data-interest]').length, guess: [...p.querySelectorAll('[data-interest-guess]')].map((e) => e.closest('[data-interest]').dataset.interest), official: p.querySelectorAll('[data-official-link]').length, links: [...p.querySelectorAll('a')].map((a) => [a.href, a.target, a.rel]), wide: p.scrollWidth - p.clientWidth, small: [...p.querySelectorAll('button, a')].filter((e) => e.getBoundingClientRect().height < 43.5).length }; });
        ok(r.cards === 7 && r.links.length === 6 && r.links.every((l) => l[0].startsWith('https://') && l[1] === '_blank' && /noopener/.test(l[2])) && /2026-12-25에 고른 관심 주제 표본/.test(r.text) && r.guess.join() === 'commute,asking,redevelopment,subscription' && r.official === 2 && /인기 순위가 아니며/.test(r.text) && /229,086.*2026-12-25 12:48에 본 값/.test(r.text) && r.wide <= 0 && !r.small, '카드', r); await shot(page, `r21-interest${m}`);
        const press = async (id) => { await tab(); await page.evaluate((v) => document.querySelector(`[data-interest-go="${v}"]`).click(), id); await page.waitForTimeout(500); };
        const now = () => page.evaluate(() => ({ tab: document.querySelector('#panel-tabs .active').dataset.tab, sort: document.querySelector('#apt-sort-chips .active').dataset.sort, top: document.querySelector('.panel-body').scrollTop, title: document.getElementById('d-title').innerText, open: document.body.classList.contains('drawer-open') }));
        for (const [id, t, s] of [['lease', 'complex', 'jeonse'], ['asking', 'complex', 'trades'], ['commute', 'ranking'], ['redevelopment', 'dev'], ['subscription', 'cyk']]) { await press(id); const n = await now(); ok(n.tab === t && (!s || n.sort === s) && n.top === 0, id, n); }
        await press('correction'); const n = await now(); ok(n.open && /강남구/.test(n.title), '강남구', n); await shot(page, `r21-gangnam${m}`);
      }, { opt })],
    ];
  })),
  '공식 좌표: 검색 없이 바로 확정': Object.assign(async (page) => {
    await page.evaluate(() => { window.__qa.fail = true; }); page.osm.mode = 'fail';
    for (const [name, dong, gu, at] of [['은마', '대치동', '강남구'], ['신동아', '수서동', '강남구'], ['올림픽파크포레온', '둔촌동', '강동구'], ['성원대치2단지아파트', '개포동', '강남구'], ['더클래시', '아현동', '마포구']].map((t) => [...t, OFFICIAL(...t)])) {
      await pick(page, name, dong, gu); const s = await expectResolved(page, at);
      ok(s.rv.includes('좌표: 서울시 공동주택 아파트 정보'), '좌표 출처', s.rv);
    }
    ok(await page.evaluate(() => window.__qa.searches.length === 0) && page.osm.calls === 0, '지도 검색을 호출함'); await shot(page, 'official');
  }, { opt: { points: true } }),
  '한 글자·괄호 이름도 목록에서 찾기': async (page) => {
    const first = async (q) => { await page.evaluate((v) => { const e = document.querySelector('#pane-complex input'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, q); await page.waitForTimeout(600); return page.evaluate(() => document.querySelector('.complex-card[data-apt-id]')?.innerText ?? ''); };
    for (const [q, dong] of [['탑', '봉천동'], ['봉천동 탑', '봉천동'], ['한가람(세경)', '관양동']]) { const t = await first(q); ok(t.includes(dong) && t.split('\n').some((l) => l.trim() === q.split(' ').pop()), q, t); }
  },
  '확정 좌표 보관: 다시 열면 검색 없이, 틀린 값은 버림': async (page) => {
    await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA);
    ok((await state(page)).rv.includes('한국부동산원 공동주택 단지 식별정보 2026-08-31'), '근거 문구', (await state(page)).rv);
    const reopen = async () => { await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('.complex-card[data-apt-id]', { state: 'attached', timeout: 60000 }); await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); return page.evaluate(() => window.__qa.addresses.length); };
    ok(await reopen() === 0, '보관된 좌표를 쓰지 않음');
    await page.evaluate(() => { const k = 'kre3d.confirmed-locations.v1', all = JSON.parse(localStorage.getItem(k)); for (const v of Object.values(all)) v.location.lat = 37.7; localStorage.setItem(k, JSON.stringify(all)); });
    ok(await reopen() > 0, '경계 밖으로 바뀐 값을 그대로 씀');
  },
  '공식 주소 자료를 못 받으면 추측하지 않고 다시 시도': async (page) => {
    await page.route('**/apt-addresses.json', (r) => r.abort());
    await pick(page, '은마', '대치동', '강남구'); await settle(page, '위치 검색에 실패'); await expectHidden(page);
    await page.unroute('**/apt-addresses.json'); await page.route('**/apt-addresses.json', (r) => r.fulfill({ contentType: 'application/json', body: withoutPoints })); await page.evaluate(() => document.querySelector('[data-retry-analysis]').click()); await expectResolved(page, EUNMA);
  },
  '빠른 전환: 늦게 온 앞 결과 무시': async (page) => {
    // 세 검색을 모두 붙잡아 두고, 마지막 선택의 응답부터 거꾸로 돌려준다.
    await page.evaluate(() => { window.__qa.hold = true; });
    await pick(page, '신동아', '수서동', '강남구'); await pick(page, '은마', '대치동', '강남구'); await pick(page, '신동아', '오류동', '계양구');
    const release = (dong) => page.evaluate((d) => { const h = window.__qa.held.filter(([q]) => q.includes(d)); h.forEach(([, f]) => f()); return h.length; }, dong);
    ok(await release('오류동') === 1, '오류동 검색 없음'); await expectResolved(page, ORYU);
    ok(await release('대치동') === 1, '은마 검색 없음'); ok(await release('수서동') === 1, '수서동 검색 없음');
    await page.waitForTimeout(3000);
    const s = await expectResolved(page, ORYU);
    ok(s.eyebrow.includes('오류동'), '제목', s.eyebrow); ok(s.panos.every((p) => near(p, ORYU)), '다른 단지 로드뷰가 섞임', s.panos);
  },
  '위치 검색 실패 → 다시 시도': async (page) => {
    page.osm.mode = 'fail'; await page.evaluate(() => { window.__qa.fail = true; });
    await pick(page, '은마', '대치동', '강남구'); await settle(page, '위치 검색에 실패'); await expectHidden(page); await shot(page, 'geocode-fail');
    await page.evaluate(() => { window.__qa.fail = false; document.querySelector('[data-retry-analysis]').click(); });
    await expectResolved(page, EUNMA);
  },
  '시설 실패: 핀·로드뷰만, 점수 숨김 → 다시 시도': async (page) => {
    const url = /tiles\.openfreemap\.org\/planet\/.*\/14\/\d+\/\d+\.pbf/;
    await page.route(url, (r) => r.abort());
    await pick(page, '은마', '대치동', '강남구'); await settle(page, '주변 시설을 불러오지 못해');
    await page.waitForFunction(() => document.querySelector('.rv-view')?.dataset.pano);
    const s = await state(page); ok(s.pin && near(s.pano, EUNMA), '핀·로드뷰', s.pano); ok(!/fact|\d+m|기록 없음/.test(s.val), '확인표가 보임'); ok(s.amenities === 0, '시설이 보임');
    await page.unroute(url); await page.evaluate(() => document.querySelector('[data-retry-analysis]').click());
    await expectResolved(page, EUNMA);
  },
  '로드뷰: 같은 시점에서 24번 빨리 넘겨도 마지막 단지 사진만': async (page) => {
    const view = () => page.evaluate(() => { const m = window.__map; return [m.getCenter().lng, m.getCenter().lat, m.getZoom()].map((v) => +v.toFixed(4)); });
    await page.evaluate(() => window.__map.jumpTo({ center: [127.0276, 37.4979], zoom: 14.3, pitch: 45 })); const from = await view();
    ok(from[2] === 14.3, '시작 시점', from);
    const picks = [['은마', '대치동', '강남구'], ['신동아', '수서동', '강남구']];
    for (let i = 0; i < 24; i++) { await pick(page, ...picks[i % 2]); await page.waitForTimeout(i % 5 * 60); }
    await pick(page, '은마', '대치동', '강남구'); await rvState(page, 'ready'); await page.waitForTimeout(1200);
    const r = await rv(page), s = await state(page);
    ok(r.tag === '360°' && r.live && r.faces === 6 && r.views === 1 && !r.covered, '마지막 화면', r); ok(near(s.pano, EUNMA) && s.pin, '마지막 단지', s.pano);
    ok(await page.evaluate(() => window.__qa.viewers) < 25, '취소된 전환도 뷰어를 만듦'); await shot(page, 'rv-rapid');
  },
  '로드뷰: 한 면이라도 실패하면 360°라 하지 않고, 다시 시도하면 나옴': async (page) => {
    for (const mode of ['one', 'cors']) {
      page.rv.mode = mode; const n = await page.evaluate(() => window.__qa.viewers);
      await pick(page, '은마', '대치동', '강남구'); await rvState(page, 'image-failed', 25000); const r = await rv(page);
      ok(r.tag === '사용 불가' && !r.live && r.covered && r.views === 0 && /사진을 받지 못/.test(r.text) && r.links >= 2, mode, r);
      ok(await page.evaluate(() => window.__qa.viewers) - n === 2, '시도 횟수'); await shot(page, `rv-${mode}`);
      const s = await state(page); ok(s.pin && s.amenities > 0 && /지하철·철도역/.test(s.val), '핀·시설·확인표는 그대로', s.val.slice(0, 80));
      page.rv.mode = 'ok'; await page.evaluate(() => document.getElementById('btn-retry-roadview').click()); await rvState(page, 'ready'); ok((await rv(page)).tag === '360°', '다시 시도');
      await pick(page, '신동아', '수서동', '강남구'); await rvState(page, 'ready');
    }
  },
  '로드뷰: 답이 없으면 기다리는 중이라 하고 제한 시간 뒤 안내, 실패 중에 넘기면 새 단지만': async (page) => {
    page.rv.mode = 'hang'; await pick(page, '은마', '대치동', '강남구'); await rvState(page, 'loading'); await page.waitForTimeout(1500);
    let r = await rv(page); ok(r.tag === '불러오는 중' && r.covered && !r.live, '기다리는 중', r); await rvState(page, 'image-failed', 25000);
    await page.evaluate(() => document.getElementById('btn-retry-roadview').click()); await page.waitForTimeout(1200); page.rv.mode = 'ok';
    await pick(page, '신동아', '수서동', '강남구'); await rvState(page, 'ready'); await page.waitForTimeout(10000);
    r = await rv(page); ok(r.state === 'ready' && r.tag === '360°' && r.views === 1, '앞 단지의 늦은 실패가 덮음', r);
  },
  '로드뷰: 촬영 지점이 없거나 검색이 멈추면 그대로 알림, 닫으면 멈춤': async (page) => {
    await page.evaluate(() => { window.__qa.search = 'none'; }); await pick(page, '은마', '대치동', '강남구'); await rvState(page, 'no-pano'); ok((await rv(page)).tag === '촬영 지점 없음', '없음');
    await page.evaluate(() => { window.__qa.search = 'hang'; }); await pick(page, '신동아', '수서동', '강남구'); await rvState(page, 'search-failed', 25000); ok((await rv(page)).tag === '사용 불가', '검색 멈춤');
    await page.evaluate(() => { window.__qa.search = 'ok'; }); await pick(page, '은마', '대치동', '강남구'); await rvState(page, 'loading'); await page.evaluate(() => document.getElementById('btn-drawer-close').click());
    const n = page.rv.asked; await page.waitForTimeout(1500); ok(page.rv.asked === n && !(await page.$('.rv-view')), '닫은 뒤에도 요청', page.rv.asked - n);
  },
  '선택 단지: 멀리 갔다가 단추·키보드로 돌아오고, 다음 단지로 바뀜': async (page) => {
    ok(!(await picked(page)).shown, '고르기 전에 단추가 보임');
    await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); await still(page);
    let k = await picked(page); ok(k.label === '은마' && k.aria === '선택 단지 은마 (대치동) 위치로 돌아가기' && k.off < 12 && k.top === 'btn-return-picked' && k.size[1] >= 44, '첫 선택', k);
    await rvState(page, 'ready'); const pano = (await state(page)).pano; await shot(page, 'picked-first');
    await goAway(page); k = await picked(page); ok(k.shown && k.can && k.pins === 1 && near(k.at, EUNMA, 0.01) && k.off > 300, '이동 뒤 유지', k);
    await page.click('#btn-return-picked'); await still(page); k = await picked(page);
    ok(k.off < 12 && near(k.at, EUNMA) && k.cam[2] >= 15 && k.cam[3] === 135, '단추로 돌아오기', k); ok(near((await state(page)).pano, pano) && (await rv(page)).tag === '360°', '로드뷰 유지'); await shot(page, 'picked-return');
    await pick(page, '신동아', '수서동', '강남구'); await expectResolved(page, SUSEO); await still(page);
    k = await picked(page); ok(k.label === '신동아' && k.bar === '신동아 (수서동)' && k.off < 12, '두 번째 선택', k);
    await goAway(page); await page.keyboard.press('Alt+KeyS'); await still(page); k = await picked(page); ok(k.off < 12 && near(k.at, SUSEO) && k.pins === 1, '단축키는 마지막 단지로', k);
    await goAway(page); await page.focus('#btn-return-picked'); await page.keyboard.press('Enter'); await still(page); k = await picked(page); ok(k.off < 12, 'Enter', k);
    // 지도 이동·빈 곳 누르기·상세 접기에도 선택은 그대로다
    await page.click('#btn-drawer-peek'); await goAway(page); k = await picked(page); ok(k.shown && k.can && !(await visible(page, '#drawer-content')), '접은 상태', k);
    await page.click('#btn-return-picked'); await still(page); ok((await picked(page)).off < 12, '접고 돌아오기'); await shot(page, 'picked-peek');
    await page.click('#btn-drawer-peek'); const s = await state(page); ok(near(s.pano, SUSEO) && s.pin && s.amenities > 0, '펼친 뒤 로드뷰·시설', s.pano);
    await page.evaluate(() => document.getElementById('btn-darklight').click()); await page.waitForTimeout(1500); k = await picked(page); ok(k.pins === 1 && k.can, '야경', k); await shot(page, 'picked-night');
    await page.evaluate(() => document.getElementById('btn-drawer-close').click()); await page.waitForTimeout(500); k = await picked(page); ok(!k.shown && !k.pins && !k.outline, '닫으면 해제', k);
  },
  '선택 단지: 위치 미확인이면 이유를 적고 움직이지 않음': async (page) => {
    await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); await still(page);
    // 지역 필터를 풀면 지도가 수도권 전체로 간다. 먼저 풀어 두고 단지를 고르는 것만 본다
    await page.evaluate(() => document.querySelector('#apt-active-region-bar button').click()); await still(page); const from = (await picked(page)).cam;
    await pick(page, '신동아', '본동', '동작구'); await settle(page, '찾지 못해'); await expectHidden(page); await still(page);
    let k = await picked(page); ok(k.bar === '신동아 (본동)' && /이동하지 않습니다/.test(k.note) && String(k.cam) === String(from), '고를 때 움직임', { k, from }); await shot(page, 'picked-unresolved');
    await page.evaluate(() => document.getElementById('btn-return-picked').click()); await page.keyboard.press('Alt+KeyS'); await page.waitForTimeout(500);
    ok(String((await picked(page)).cam) === String(from), '단추로 움직임');
    // 날아가는 도중에 미확인 단지로 바꾸면 앞 단지로 가지 않는다
    await goAway(page); await pick(page, '은마', '대치동', '강남구'); await page.waitForFunction(() => window.__map.isMoving(), null, { timeout: 15000 });
    await pick(page, '신동아', '본동', '동작구'); await settle(page, '찾지 못해'); await still(page); k = await picked(page); ok(!k.pins && !k.can && k.cam[2] < 15, '앞 단지로 계속 감', k);
  },
  '선택 단지: 확정 좌표가 놓인 건물만 분홍으로, 바꾸면 지워짐': Object.assign(async (page) => {
    await pick(page, '고덕그라시움', '고덕동', '강동구'); await settle(page);
    await page.waitForFunction(() => __full(document.getElementById('building-basis')).includes('분홍색은'), null, { timeout: 20000 });
    const k = await picked(page); ok(k.outline === 1 && k.pins === 1, '윤곽', k);
    ok(await page.evaluate(([lat, lng]) => { const f = window.__map.getSource('picked-outline').serialize().data.features[0].geometry.coordinates[0]; const xs = f.map((c) => c[0]), ys = f.map((c) => c[1]); return Math.min(...xs) < lng && lng < Math.max(...xs) && Math.min(...ys) < lat && lat < Math.max(...ys); }, k.at.map((v) => v)), '윤곽이 좌표를 둘러싸지 않음', k.at);
    await still(page); await page.evaluate((c) => window.__map.jumpTo({ center: [c[1], c[0]], zoom: 17 }), k.at); await page.waitForTimeout(1500); await shot(page, 'picked-building');
    await pick(page, '은마', '대치동', '강남구'); await settle(page); await page.waitForTimeout(1500); ok((await picked(page)).outline === 0 || !(await state(page)).basis.includes('외곽선 안에 있지'), '앞 건물 윤곽');
  }, { opt: { points: true } }),
  '선택 단지: 호재·지역·동 검색으로 바꾸면 앞 표식이 남지 않고, 대표 핀은 하나만': async (page) => {
    const none = async (what) => { await page.waitForTimeout(600); const k = await picked(page); ok(!k.shown && !k.pins && !k.outline, what, k); };
    const eunma = async () => { await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); };
    await eunma(); ok(await page.evaluate(() => [...document.querySelectorAll('.complex-pin')].filter((e) => e.textContent.includes('은마')).every((e) => !e.getClientRects().length)), '대표 핀이 겹침');
    await devTab(page); await pickDev(page, 'gtx-c', '경기도 수원시'); await none('호재');
    await eunma(); await page.evaluate(() => document.querySelector('.tab-item[data-tab="ranking"]').click()); await page.evaluate(() => document.querySelector('.region-row[data-region="서울특별시 강남구"]').click()); await none('지역');
    await eunma(); await page.evaluate(() => document.getElementById('global-search-trigger').click()); await page.locator('#gs-input').fill('대치동'); await page.waitForSelector('.gs-badge.kind-dong');
    await page.evaluate(() => document.querySelector('.gs-badge.kind-dong').closest('button').click()); await none('동 검색');
    await still(page); await page.evaluate(() => [...document.querySelectorAll('.complex-pin')].find((e) => e.textContent.includes('은마')).click()); await expectResolved(page, EUNMA);
  },
  '바로 닫기: 원이 남지 않음': async (page) => {
    await pick(page, '은마', '대치동', '강남구'); await settle(page);
    for (const wait of [0, 20, 80, 200]) {
      await pick(page, '신동아', '수서동', '강남구'); await page.waitForTimeout(wait);
      await page.evaluate(() => document.getElementById('btn-drawer-close').click());
      await page.waitForTimeout(1500);
      const s = await state(page); ok(!s.open, '창이 안 닫힘'); ok(s.rings === 0, `닫은 뒤 원 ${s.rings}개 (${wait}ms)`); ok(!s.pin, '핀 남음');
      await pick(page, '은마', '대치동', '강남구'); await settle(page);
      await page.evaluate(() => document.getElementById('btn-drawer-close').click()); await page.waitForTimeout(900);
      const t = await state(page); ok(t.rings === 0, `확정 뒤 닫았는데 원 ${t.rings}개`);
    }
    await shot(page, 'closed');
  },
  '대표 핀: 확정된 동안만 원, 닫으면 사라짐': async (page) => {
    await page.evaluate(() => { window.__qa.hold = true; [...document.querySelectorAll('.complex-pin')].find((e) => e.textContent.includes('은마')).click(); });
    await page.waitForTimeout(1500); let s = await state(page); ok(s.rings === 0 && !s.pano && !/\/ (90|100)/.test(s.val), '확인 전에 표시됨', s.val);
    await page.evaluate(() => { window.__qa.hold = false; window.__qa.held.forEach(([, f]) => f()); });
    await settle(page);
    await page.waitForFunction(() => window.__map.queryRenderedFeatures({ layers: ['complex-halos-fill'] }).length && window.__map.queryRenderedFeatures({ layers: ['analysis-rings-fill'] }).length && ['complex-halos-fill', 'analysis-rings-fill'].every((id) => window.__map.getLayoutProperty(id, 'visibility') !== 'none'), null, { timeout: 30000 });
    await rvState(page, 'ready'); s = await state(page); ok(near(s.pano, EUNMA), '확정 후 로드뷰', s.pano);
    await page.evaluate(() => document.getElementById('btn-drawer-close').click()); await page.waitForTimeout(1500);
    s = await state(page); ok(s.rings === 0, `닫은 뒤 원 ${s.rings}개`); await shot(page, 'flagship-closed');
  },
  '지도 점 클릭으로 선택': async (page) => {
    const at = await page.evaluate(() => window.__map.getSource('sudogwon-apts').serialize().data.features
      .find((f) => f.properties.name === '은마' && f.properties.dong === '대치동').geometry.coordinates);
    await page.evaluate((c) => window.__map.jumpTo({ center: c, zoom: 16, pitch: 0 }), at);
    const p = await page.waitForFunction((c) => {
      const m = window.__map; if (m.isMoving()) return false;
      const q = m.project(c);
      if (m.queryRenderedFeatures([q.x, q.y], { layers: ['sudogwon-unclustered-dot'] })[0]?.properties.name !== '은마') return false;
      const r = m.getCanvas().getBoundingClientRect(); return [q.x + r.left, q.y + r.top];
    }, at, { timeout: 60000 }).then((h) => h.jsonValue());
    ok(p, '은마 점이 없음'); await page.mouse.click(p[0], p[1]);
    const title = await page.waitForFunction(() => document.body.classList.contains('drawer-open') && document.getElementById('d-title').innerText).then((h) => h.jsonValue());
    ok(title.includes('은마'), '다른 단지가 열림', title); await expectResolved(page, EUNMA);
  },
  '의심 좌표는 지도 점에서 제외': async (page) => {
    const r = await page.evaluate(() => { const f = window.__map.getSource('sudogwon-apts').serialize().data.features;
      return { n: f.length, bad: f.filter((x) => x.geometry.coordinates[0] === 127.09801 && x.geometry.coordinates[1] === 37.4865).length }; });
    ok(r.bad === 0 && r.n > 12800, '점 수', r);
    // 한 곳으로 정해지지 않았거나 주소를 함께 쓰는 단지는 추정 점도 찍지 않는다
    const d = JSON.parse(readFileSync(new URL('../../public/data/sudogwon-apts.json', import.meta.url), 'utf8')), hide = new Set([...Object.keys(d.identity), ...d.sharedAddress]);
    const ids = await page.evaluate(() => window.__map.getSource('sudogwon-apts').serialize().data.features.map((f) => String(f.properties.id)));
    const drawn = ids.filter((id) => { const x = d.rows[Number(id.split(':')[0])]; return hide.has(`${x[1]}|${x[2]}|${x[0]}`); });
    ok(ids.length === r.n && hide.size === 430 && !drawn.length, '숨길 단지가 찍힘', drawn.slice(0, 5)); console.log(`     지도 점 ${r.n}개`);
  },
  '기준일 경고와 청약 경쟁률': async (page) => {
    await page.evaluate(() => { document.querySelector('#panel-tabs [data-tab="cyk"]').click(); document.querySelector('#cyk-views [data-cyk="collected"]').click(); });
    const pill = await page.locator('#source-pill').innerText(); ok(pill.includes('2026-07-23'), '기준일', pill);
    const all = await page.evaluate(() => document.body.textContent); ok(!/237(\.0+)?\s*(:|대)\s*1/.test(all), '237:1 이 보임');
    ok(all.includes('경쟁률 확인 필요'), '확인 필요 문구 없음');
  },
  'hover: 자료 재전송 없이 상태만 바뀜': async (page) => {
    await page.evaluate(() => window.__map.jumpTo({ center: [127.0, 37.5], zoom: 9.3, pitch: 0 }));
    await page.waitForFunction(() => window.__map.areTilesLoaded() && window.__map.queryRenderedFeatures({ layers: ['sigungu-fill'] }).length > 20, null, { timeout: 60000 });
    const r = await page.evaluate(async () => {
      const m = window.__map, c = m.getCanvas(), box = c.getBoundingClientRect(), n = { set: 0, query: 0, state: 0, tip: 0, frames: 0 };
      const frame = () => new Promise(requestAnimationFrame);
      for (const id of ['korea-sigungu', 'region-labels', 'native-district-towers', 'native-selected-ring']) for (const k of ['setData', 'updateData']) { const s = m.getSource(id), f = s[k]; s[k] = function (...a) { n.set++; return f.apply(this, a); }; }
      const q = m.queryRenderedFeatures; m.queryRenderedFeatures = function (...a) { n.query++; return q.apply(this, a); };
      const st = m.setFeatureState; m.setFeatureState = function (...a) { n.state++; return st.apply(this, a); };
      const tip = document.getElementById('map-tooltip'); const mo = new MutationObserver((l) => (n.tip += l.filter((x) => x.type === 'childList').length)); mo.observe(tip, { childList: true });
      const move = (x, y) => c.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: box.left + x, clientY: box.top + y, view: window }));
      for (let i = 0; i < 80; i++) { for (let j = 0; j < 4; j++) move(400 + i * 6 + j, 200 + i * 5); await frame(); n.frames++; }
      await frame(); const sweep = { ...n };
      // 같은 지역 안에서 조금씩 움직이면 글은 그대로, 위치만 따라간다
      const spot = q.call(m, { layers: ['sigungu-fill'] }).filter((f) => f.properties.hasData).map((f) => f.properties.region)[0];
      let at = null; for (let y = 150; y < 700 && !at; y += 12) for (let x = 330; x < 980; x += 12) { const a = [[x, y], [x + 8, y]].map((p) => q.call(m, p, { layers: ['sigungu-fill', 'sudogwon-clusters', 'region-labels-layer'] })); if (a.every((h) => h.length === 1 && h[0].layer.id === 'sigungu-fill' && h[0].properties.hasData) && a[0][0].properties.region === a[1][0].properties.region) { at = [x, y, a[0][0].properties.region, a[0][0].id]; break; } }
      move(at[0], at[1]); await frame(); await frame(); const t0 = n.tip, left = tip.style.left;
      for (let i = 1; i <= 8; i++) { move(at[0] + i, at[1]); await frame(); } await frame();
      const res = { sweep, spot, at, same: n.tip - t0, moved: tip.style.left !== left, text: tip.innerText, hover: m.getFeatureState({ source: 'korea-sigungu', id: at[3] }) };
      c.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, view: window })); await frame();
      return { ...res, after: m.getFeatureState({ source: 'korea-sigungu', id: at[3] }), shown: tip.classList.contains('show') };
    });
    ok(r.sweep.set === 0, '자료를 다시 보냄', r.sweep); ok(r.sweep.query <= r.sweep.frames + 1, '프레임당 조회가 많음', r.sweep);
    ok(r.sweep.state > 0 && r.hover.hover === true && r.text.includes(r.at[2]), '가리킨 지역 표시', r); ok(r.same === 0 && r.moved, '툴팁', r);
    ok(!r.after.hover && !r.shown, '벗어난 뒤 남음', r);
  },
  '기둥: 숨기면 보내지 않고, 켜면 가리킨 것만 굵게': async (page) => {
    const r = await page.evaluate(async () => {
      const m = window.__map, src = m.getSource('native-district-towers'); const wait = (ms) => new Promise((x) => setTimeout(x, ms));
      const count = async () => (await src.getData()).features.length; const hidden = await count();
      document.querySelector('.layer-chip[data-layer="towers"]').click(); m.jumpTo({ center: [127.0, 37.5], zoom: 9.3, pitch: 0 });
      for (let i = 0; i < 80 && !(m.areTilesLoaded() && m.queryRenderedFeatures({ layers: ['district-towers-3d'] }).length > 10); i++) await wait(500);
      const shown = await count(); const n = { set: 0, ids: [] };
      const f = src.setData, g = src.updateData; src.setData = function (...a) { n.set++; return f.apply(this, a); }; src.updateData = function (d, ...a) { n.ids.push(d.update.length); return g.call(this, d, ...a); };
      const c = m.getCanvas(), box = c.getBoundingClientRect(), p = m.project([127.06, 37.5]);
      let hit = null; for (let y = -200; y < 200 && !hit; y += 6) for (let x = -200; x < 200; x += 6) { const X = Math.round(p.x + x), Y = Math.round(p.y + y), h = m.queryRenderedFeatures([X, Y], { layers: ['district-towers-3d', 'sudogwon-clusters', 'sudogwon-unclustered-dot', 'sudogwon-unclustered-label'] }); if (h.length && h.every((k) => k.layer.id === 'district-towers-3d')) { hit = [X, Y, h[0].properties.region]; break; } }
      const size = async () => { const x = (await src.getData()).features.find((k) => k.properties.region === hit[2]).geometry.coordinates[0].map((k) => k[0]); return Math.max(...x) - Math.min(...x); };
      const w0 = await size(); c.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: box.left + hit[0], clientY: box.top + hit[1], view: window })); for (let i = 0; i < 40 && Math.abs((await size()) / w0 - 1.15) > 0.01; i++) await wait(250);
      return { hidden, shown, n, grow: (await size()) / w0, hit, tip: document.getElementById('map-tooltip').innerText.slice(0, 60), under: m.queryRenderedFeatures([hit[0], hit[1]]).slice(0, 4).map((h) => h.layer.id), busy: [m.isZooming(), m.isMoving()] };
    });
    ok(r.hidden === 0 && r.shown === 78, '기둥 수', r); ok(r.n.set === 0 && r.n.ids.length && r.n.ids.every((k) => k <= 2), '전체를 다시 보냄', r); ok(Math.abs(r.grow - 1.15) < 0.01, '굵기', r);
  },
  '같은 이름 여러 단지: 카드·검색·상세에서 합산이라고 밝히고 비교하지 않음': async (page) => {
    for (const [name, dong, gu, n, count] of [['다성이즈빌', '길동', '강동구', 6, 28], ['남광아파트', '화곡동', '강서구', 2, 36]]) {
      await pick(page, name, dong, gu); await page.waitForFunction((v) => document.getElementById('d-title').innerText === v, name); await settle(page, '한 곳으로 표시하지 않습니다');
      const d = await page.evaluate(() => ({ card: document.querySelector('.complex-card.selected')?.innerText, hero: __full(document.querySelector('.complex-hero')), eye: document.getElementById('d-eyebrow').innerText, bench: __full(document.getElementById('complex-benchmark-host')), rows: document.querySelectorAll('.peer-row, .bench-box').length }));
      ok(d.card.includes(`같은 이름 ${n}곳 합산`) && d.card.includes(`${count}건`), '카드', d.card); ok(d.eye.includes(`${count}건 (같은 이름 ${n}곳 합산)`), '제목 줄', d.eye);
      ok(d.hero.includes(`단지가 ${n}곳`) && /한 단지의 시세가 아닙니다/.test(d.hero) && d.hero.includes(`${n}곳 합산 평균`) && d.hero.includes(`${n}곳 중 가장 최근 거래`) && d.hero.includes(`${n}곳 합산 거래량`) && !/단지 평균\(|준공/.test(d.hero), '상세', d.hero);
      ok(!d.rows && /비교할 수 없습니다/.test(d.bench), '비교표가 있음', d.bench); await expectHidden(page); if (n === 6) await shot(page, 'r10-mixed');
    }
    await page.keyboard.press('Meta+k'); await page.fill('#gs-input', '다성이즈빌'); await page.waitForFunction(() => /같은 이름 6곳 합산/.test(document.getElementById('gs-body').innerText), null, { timeout: 8000 });
  },
  '주소록에 없는 단지: 추정 점을 찍지 않고 지도를 옮기지 않음': async (page) => {
    const cam = () => page.evaluate(() => { const m = window.__map; return [m.getCenter().lng, m.getCenter().lat, m.getZoom()].map((v) => +v.toFixed(5)); });
    await still(page); const a = await cam();
    await pick(page, '흑석리버파크자이', '흑석동', '동작구'); await settle(page, '찾지 못해'); await still(page);
    ok(JSON.stringify(await cam()) === JSON.stringify(a), '지도가 움직임', [a, await cam()]); await expectHidden(page);
    ok(/44건/.test(await page.evaluate(() => __full(document.querySelector('.complex-hero')))), '거래 값');
    const n = await page.evaluate(async () => { const d = await window.__map.getSource('sudogwon-apts').getData(); const all = d.features ?? []; return { all: all.length, bad: all.filter((f) => ['흑석리버파크자이|흑석동', '다성이즈빌|길동', '남광아파트|화곡동'].includes(`${f.properties.name}|${f.properties.dong}`)).length }; });
    ok(n.all > 12000 && n.bad === 0, '추정 점이 남음', n);
  },
  '아래쪽 안내 배치: 창 크기 18가지 × 목록 × 상세 창에서 겹침 없음': async (page) => {
    await noMotion(page);
    for (const [name, dong, gu, word] of [['은마', '대치동', '강남구', '직선거리로 잰 값'], ['신동아', '본동', '동작구', '찾지 못해']]) {
      await page.setViewportSize({ width: 1360, height: 860 }); await pick(page, name, dong, gu); await settle(page, word); await still(page);
      await auditAll(page, SIZES, `${name} 단지 지도`);
      await page.evaluate(() => window.__map.jumpTo({ center: [127.0, 37.55], zoom: 9.2 })); await page.waitForTimeout(500); await auditAll(page, SIZES, `${name} 지역 지도`);
    }
    await page.evaluate(() => { document.getElementById('map-alert').classList.remove('hidden'); document.getElementById('map-alert').textContent = '지도 일부를 불러오지 못했습니다. 다시 시도'; });
    await auditAll(page, SIZES, '지도 알림이 함께 뜬 때');
    // 키보드 초점 표시와 눌림
    await page.setViewportSize({ width: 1360, height: 860 }); await pick(page, '은마', '대치동', '강남구'); await settle(page); await page.evaluate(() => { document.getElementById('map-alert').classList.add('hidden'); window.__map.jumpTo({ center: [127.0, 37.55], zoom: 9.2 }); });
    await page.waitForTimeout(500); await page.locator('#btn-return-picked').focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
    const f = await page.evaluate(() => { const e = document.activeElement, c = getComputedStyle(e); return { id: e.id, w: c.outlineWidth, s: c.outlineStyle }; }); ok(f.id === 'btn-return-picked' && f.s === 'solid' && f.w === '3px', '초점 표시', f);
    await shot(page, 'r10-dock-region'); const b = await page.locator('#btn-return-picked').boundingBox();
    await page.mouse.click(b.x + b.width * 0.9, b.y + b.height * 0.5); await still(page); const k = await picked(page); ok(k.off < 12 && near(k.at, EUNMA), '오른쪽 끝을 눌러 돌아오기', k);
  },
  '지도가 늦을 때만 받는 중이라고 알리고 실패라 하지 않음': async (page) => {
    const seen = () => page.evaluate(() => ({ text: document.getElementById('map-loading').innerText, shown: document.getElementById('map-loading').getClientRects().length > 0, alert: !document.getElementById('map-alert').classList.contains('hidden') }));
    await still(page); await page.evaluate(() => { window.__said = 0; new MutationObserver(() => { if (document.getElementById('map-loading').textContent) { window.__said++; window.__saidAt = performance.now(); } }).observe(document.getElementById('map-loading'), { childList: true }); });
    let hold = 0; await page.route(/tiles\.openfreemap\.org\/planet\/.*\.pbf/, async (r) => { if (hold) await new Promise((d) => setTimeout(d, hold)); return r.continue().catch(() => {}); });
    // 이미 받은 자리로 되돌아가면 바로 뜨므로 알리지 않는다
    await page.evaluate(() => window.__map.panBy([300, 0], { duration: 0 })); await still(page); await page.waitForFunction(() => !document.getElementById('map-loading').textContent); await page.evaluate(() => { window.__said = 0; window.__map.panBy([-300, 0], { duration: 0 }); });
    const quick = await page.evaluate(async () => { const t = performance.now(); while (!window.__map.areTilesLoaded()) await new Promise((d) => setTimeout(d, 20)); return performance.now() - t; }); await page.waitForTimeout(1900); ok(quick < 1400 && await page.evaluate(() => window.__said) === 0, '빨리 왔는데 알림', quick);
    hold = 4000; await page.evaluate(() => { window.__jumped = performance.now(); window.__map.jumpTo({ center: [127.38, 36.35], zoom: 14 }); });
    await page.waitForFunction(() => document.getElementById('map-loading').innerText.includes('더 받는 중'), null, { timeout: 5000 }); let s = await seen(); ok(s.shown && !s.alert, '받는 중', s); const wait = await page.evaluate(() => window.__saidAt - window.__jumped); ok(wait >= 1400, '너무 일찍 알림', wait); await shot(page, 'r10-loading');
    hold = 0; await page.waitForFunction(() => !document.getElementById('map-loading').textContent, null, { timeout: 25000 }); s = await seen(); ok(!s.shown && !s.alert, '다 온 뒤', s);
  },
  '원본 서버 없이 저장본만으로 뜨고 받은 날과 기준일을 밝힘': async (page) => {
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForSelector('.complex-card[data-apt-id]', { state: 'attached', timeout: 60000 });
    const r = await page.evaluate(() => ({ pill: document.getElementById('source-pill').innerText, title: document.getElementById('source-pill').title, stale: document.getElementById('source-pill').classList.contains('snapshot'), chart: performance.getEntriesByType('resource').some((e) => /charts-/.test(e.name)) }));
    ok(r.pill.includes('2026-07-23') && r.stale && /2026-12-23에 받아 둔 저장본/.test(r.title) && /점수: 2026-06-23/.test(r.title), '기준일·출처', r); ok(!r.chart, '차트를 미리 받음');
    await page.waitForFunction(() => window.__map?.getLayer('sigungu-fill'), null, { timeout: 60000 });
    await page.evaluate(() => document.querySelector('#panel-tabs [data-tab="ranking"]').click()); await page.locator('.region-row').first().evaluate((e) => e.click());
    await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => /charts-/.test(e.name)), null, { timeout: 20000 });
    await page.waitForFunction(() => { const c = document.getElementById('detail-price-chart'); return c && c.width > 0 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v); }, null, { timeout: 10000 });
  },
  '단지 자료 실패 → 다시 시도': async (page) => {
    await page.route('**/data/sudogwon-apts.json', (r) => r.abort()); await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btn-retry-apts', { state: 'attached', timeout: 60000 }); ok((await page.locator('#source-pill').innerText()).includes('미상'), '기준일');
    await page.unroute('**/data/sudogwon-apts.json'); await page.evaluate(() => document.getElementById('btn-retry-apts').click());
    await page.waitForSelector('.complex-card[data-apt-id]', { state: 'attached', timeout: 60000 });
  },
};
tests['원본 서버 없이 저장본만으로 뜨고 받은 날과 기준일을 밝힘'].opt = { raw: true };
for (const n of ['단지 자료 실패 → 다시 시도', '첫 자료가 두 번 끊겨도 스스로 뜸', '첫 자료를 끝내 못 받으면 이유와 다시 시도', '프로그램 파일이 끊기면 두 번 새로고침 뒤 안내', '배경 지도가 끊기면 다시 받고, 안 되면 안내', '지도 타일이 끊기면 그 타일만 다시 받고, 안 되면 안내']) tests[n].opt = { raw: true };
const dev = (page) => page.evaluate(async () => {
  const m = window.__map, src = m.getSource('development-focus'), fs = src ? (await src.getData()).features : [];
  const of = (p) => fs.filter((f) => f.properties.part === p);
  const pressed = [...document.querySelectorAll('#dev-list [data-dev][aria-pressed="true"]')].map((e) => [e.dataset.dev, e.dataset.devRegion ?? null].join('|'));
  return { areas: of('area').length, others: of('other').length, line: of('line').length, stops: of('stop').map((f) => f.properties.name).join(), minor: of('minor').length, shown: !!m.getLayer('development-outline') && m.getLayoutProperty('development-outline', 'visibility') !== 'none', title: document.getElementById('d-title').textContent, eyebrow: document.getElementById('d-eyebrow').textContent, text: document.getElementById('drawer-content').innerText, links: [...document.querySelectorAll('.dev-facts a')].map((a) => a.href), open: document.getElementById('detail-drawer').classList.contains('open'), pressed, card: [...document.querySelectorAll('#dev-list .dev-card.active')].map((e) => e.dataset.devCard).join(), focus: document.activeElement?.id || document.activeElement?.dataset?.dev || document.activeElement?.tagName };
});
const devReady = (page) => page.waitForFunction(() => { const m = window.__map; return m.getLayer('development-outline') && m.getLayoutProperty('development-outline', 'visibility') !== 'none' && !m.isMoving() && m.queryRenderedFeatures({ layers: ['development-outline'] }).length; }, null, { timeout: 60000 });
const devTab = (page) => page.evaluate(() => document.querySelector('#panel-tabs [data-tab="dev"]').click());
const pickDev = async (page, id, region) => {
  await page.evaluate(([k, r]) => document.querySelector(`#dev-list [data-dev="${k}"]${r ? `[data-dev-region="${r}"]` : ':not([data-dev-region])'}`).click(), [id, region]);
  await devReady(page);
};
Object.assign(tests, {
  '호재: 12개 사업, GTX-A 네 지역과 GTX-C 구분': async (page) => {
    await devTab(page);
    const list = await page.evaluate(() => ({ cards: [...document.querySelectorAll('#dev-list .dev-card')].map((e) => e.dataset.devCard).filter((k) => !/^(plan5|rail1):/.test(k)), a: [...document.querySelectorAll('[data-dev-card="gtx-a"] [data-dev-region]')].map((e) => e.dataset.devRegion).sort(), c: [...document.querySelectorAll('[data-dev-card="gtx-c"] [data-dev-region]')].map((e) => e.dataset.devRegion).sort() }));
    ok(list.cards.length === 12 && new Set(list.cards).size === 12, '사업 수', list.cards); ok(list.a.join() === '경기도 성남시,경기도 화성시,서울특별시 강남구,서울특별시 서초구', 'GTX-A 지역', list.a); ok(list.c.join() === '경기도 수원시,서울특별시 강동구,서울특별시 송파구', 'GTX-C 지역', list.c);
    await pickDev(page, 'gtx-a'); let s = await dev(page); ok(s.areas === 6 && s.line === 1 && s.card === 'gtx-a' && s.eyebrow.includes('4곳'), 'GTX-A 전체', s);
    await shot(page, 'dev-gtx-a');
    for (const [r, stops] of [['서울특별시 강남구', '강남 삼성,수서'], ['경기도 화성시', '동탄·화성'], ['경기도 성남시', '성남'], ['서울특별시 서초구', '']]) {
      await pickDev(page, 'gtx-a', r); s = await dev(page);
      ok(s.stops === stops && s.line === 1 && s.pressed.join() === `gtx-a|${r}` && s.eyebrow.includes(r), `GTX-A ${r}`, s); ok(s.text.includes('개략도') && s.text.includes('2026-12-21') && s.links.some((l) => l.includes('khan.co.kr')), '근거 표시', s);
      ok(s.text.includes('역이 없습니다') === !stops, '역 없음 안내', s);
    }
    await pickDev(page, 'gtx-c', '경기도 수원시'); s = await dev(page); ok(s.title === 'GTX-C' && s.stops === '수원' && s.areas === 4 && s.card === 'gtx-c' && s.text.includes('2031'), 'GTX-C 수원', s);
  },
  '호재: 부산은 수도권 GTX-B가 아님, 위치 미확인은 경계만': async (page) => {
    await devTab(page); await pickDev(page, 'busan-gtx-b'); let s = await dev(page);
    ok(s.line === 0 && s.minor === 0 && s.stops === '' && s.areas === 16 && s.text.includes('수도권 GTX-B와는 다른') && s.text.includes('출처 미확인'), '부산', s); await shot(page, 'dev-busan');
    await pickDev(page, 'suwon-dangsu'); s = await dev(page); ok(s.areas === 1 && s.line === 0 && s.stops === '' && s.text.includes('좌표는 확인되지 않아'), '당수', s);
    ok(await page.evaluate(() => !document.querySelector('.picked-pin') && !/\d+\s?m\b/.test(document.getElementById('dev-where').innerText)), '만든 핀이나 거리');
    // 이동·탭 전환·밤 모드·빈 곳 클릭에도 유지되고, 해제하면 모두 지워진다
    await page.evaluate(() => { document.querySelector('#panel-tabs [data-tab="complex"]').click(); window.__map.jumpTo({ center: [126.95, 37.27], zoom: 13.4 }); document.getElementById('btn-darklight').click(); });
    await devReady(page); await devTab(page); s = await dev(page); ok(s.areas === 1 && s.card === 'suwon-dangsu' && s.title === '수원 당수지구' && s.open, '선택 유지', s);
    await page.evaluate(() => document.getElementById('btn-dev-clear').click()); s = await dev(page); ok(!s.open && s.areas === 0 && !s.shown && s.card === '' && !s.pressed.length, '해제', s);
  },
  '호재: 검색과 지역 상세에서도 같은 선택': async (page) => {
    await devTab(page);
    const find = async (q) => { await page.evaluate(() => document.getElementById('global-search-trigger').click()); await page.waitForFunction(() => document.activeElement?.id === 'gs-input'); /* 창이 커서를 옮긴 뒤에 넣는다 */ await page.locator('#gs-input').fill(q); await page.waitForFunction(() => document.querySelector('.gs-row')); await page.evaluate(() => [...document.querySelectorAll('.gs-row')].find((r) => r.innerText.includes('호재')).click()); await devReady(page); return dev(page); };
    let s = await find('GTX-A 화성'); ok(s.title === 'GTX-A' && s.pressed.join() === 'gtx-a|경기도 화성시' && s.focus === 'd-title', '지역 포함 검색', s);
    s = await find('용산국제'); ok(s.title === '용산국제업무지구' && s.areas === 1 && s.card === 'yongsan-ibd', '사업 검색', s);
    // 지역 상세의 호재 카드 → 그 지역 맥락으로 열린다
    await page.evaluate(() => document.querySelector('[data-open-district]').click()); s = await dev(page); ok(!s.shown && s.card === '' && s.title.includes('용산구'), '지역으로 이동', s);
    await page.evaluate(() => document.querySelector('#drawer-content [data-dev="yongsan-ibd"]').click()); await devReady(page); s = await dev(page); ok(s.title === '용산국제업무지구' && s.card === 'yongsan-ibd', '상세의 카드', s);
  },
  '호재: 키보드': async (page) => {
    await devTab(page); await page.evaluate(() => document.querySelector('#dev-list [data-dev="gtx-a"]').focus());
    await page.keyboard.press('Enter'); await devReady(page); let s = await dev(page); ok(s.title === 'GTX-A' && s.pressed.join() === 'gtx-a|' && s.focus === 'gtx-a', 'Enter로 선택, 초점 유지', s);
    await page.keyboard.press('Tab'); await page.keyboard.press('Space'); await devReady(page); s = await dev(page); ok(s.pressed.length === 1 && s.pressed[0].startsWith('gtx-a|') && s.pressed[0] !== 'gtx-a|' && s.focus === 'gtx-a', '지역 단추', s);
    await page.keyboard.press('Escape'); s = await dev(page); ok(!s.open && !s.shown && s.card === '', 'Esc 해제', s);
  },
});
const planView = (page) => page.evaluate(() => ({ ids: [...document.querySelectorAll('#dev-list .dev-card')].map((e) => e.dataset.devCard), chips: [...document.querySelectorAll('[data-dev-stage]')].map((b) => b.innerText).join(), on: document.querySelector('[data-dev-stage][aria-pressed=true]').dataset.devStage, note: document.querySelector('[data-dev-meaning]').innerText, titles: [...document.querySelectorAll('#dev-list .mc-title')].map((e) => e.innerText), focus: document.activeElement?.dataset?.key, wide: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll('[data-dev-stage],[data-dev-sort],#dev-zone,#dev-program,#dev-list .dev-main')].map((b) => Math.round(b.getBoundingClientRect().height)).filter((h) => h < (matchMedia('(max-width: 820px)').matches ? 44 : 32)) }));
const planTests = (mobile) => {
  const t = mobile ? ' (모바일)' : '', m = mobile ? '-m' : '', opt = { mobile };
  const panel = (page) => page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); document.querySelector('#panel-tabs [data-tab="dev"]').click(); });
  const eye = (page) => page.evaluate(() => { const c = window.__map.getCenter(); return [c.lng.toFixed(5), c.lat.toFixed(5), window.__map.getZoom().toFixed(3)].join(); });
  const still = async (page) => { await page.waitForFunction(() => !window.__map.isMoving(), null, { timeout: 20000 }); };
  const open = async (page, id) => { await panel(page); await page.locator(`#dev-list [data-dev="${id}"]`).click(); await page.waitForTimeout(300); return dev(page); };
  return {
    [`교통계획: 단계로 거르고 줄 세우며, 전국 수와 실은 수를 나눔${t}`]: Object.assign(async (page) => {
      await panel(page); let v = await planView(page); ok(v.chips === '전체 116,공사 중 5,계획 확정 68,추가검토 24,기본계획 수립 중 3,사전조사 전 7,조건부 반영 2,그 밖·미확인 7' && v.ids.length === 116 && new Set(v.ids).size === 116 && /광역교통계획 92개, 철도 지하화 12개, 기존 항목 12개\. 서로 다른 계획이라/.test(v.note) && v.wide <= 0 && !v.small.length && !/개통됨|호재 점수/.test(v.note), '전체', { ...v, ids: v.ids.length, titles: 0 }); await shot(page, `r26-list${m}`);
      const cover = await page.evaluate(() => __full(document.querySelector('[data-plan-cover]'))); ok(/신규와 계속사업을 더해 전국 178개\(광역철도 65, 광역도로 28, 광역BRT 12, 환승센터 50, 환승주차장 11, 공영차고지 12\)/.test(cover) && /신규사업 68개만/.test(cover) && /수도권 30, 부산·울산권 15, 대구권 6, 광주권 2, 대전권 7, 전주권 8/.test(cover) && /계속사업 110개는 싣지 않아 전체 목록이 아닙니다/.test(cover) && /추가검토 24개는 확정된 사업이 아니며 178개에 들어 있지 않습니다/.test(cover) && /고시됐는지는 확인하지 않았습니다/.test(cover), '범위', cover);
      for (const [k, n, re] of [['underway', 5, /모든 구간이 공사 중이라는 뜻도, 개통이나 준공도 아닙니다/], ['adopted', 68, /착공이나 개통이 정해진 것이 아닙니다/], ['review', 24, /확정된 사업이 아닙니다/], ['other', 7, /확인하지 못한/]]) { await page.locator(`[data-dev-stage="${k}"]`).click(); v = await planView(page); ok(v.on === k && v.ids.length === n && re.test(v.note), k, v); if (k === 'underway') ok(v.ids.includes('gtx-c') && !v.ids.some((i) => i.startsWith('plan5:')), '공사 중', v.ids); if (k === 'review') ok(v.ids.includes('plan5:r-sinansan-daebudo') && v.ids.every((i) => i.startsWith('plan5:r-')), '추가검토', v.ids); }
      await page.locator('[data-dev-stage="adopted"]').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(150); v = await planView(page); ok(v.on === 'adopted' && v.focus === 'stage-adopted', '키보드와 초점', v.focus);
      await page.locator('[data-dev-sort="name"]').click(); v = await planView(page); ok(v.titles[0] === [...v.titles].sort((a, b) => a.localeCompare(b, 'ko'))[0], '이름순', v.titles.slice(0, 3));
    }, { opt }),
    [`교통계획: 고르면 설명과 출처만 열고 지도에 선·점을 만들지 않음${t}`]: Object.assign(async (page) => {
      await still(page); const at = await eye(page); let s = await open(page, 'plan5:gwangmyeong-siheung'); await still(page);
      ok(s.open && s.title === '광명시흥선' && s.areas === 0 && s.line === 0 && s.minor === 0 && s.stops === '' && !s.shown && s.card === 'plan5:gwangmyeong-siheung' && (await eye(page)) === at, '지도에 아무것도 없음', { ...s, text: 0, at, now: await eye(page) });
      ok(/국비 투입 없이/.test(s.text) && /구체적인 사업계획을 확정 후 추진/.test(s.text) && /광명~서울/.test(s.text) && /2026-12-22 의결/.test(s.text) && /5쪽/.test(s.text) && /지도에 선이나 점을 그리지 않았습니다/.test(s.text) && /날짜 모두 원문에 없음/.test(s.text) && s.links.join().includes('num=291871'), '설명', s.text); await shot(page, `r26-plan${m}`);
      s = await open(page, 'plan5:gtx-t2-deokso'); ok(/인천국제공항T2~덕소/.test(s.text) && /수도권 사업으로만/.test(s.text) && !/GTX-[DEF]/.test(s.text), '지역을 짐작하지 않음', s.text);
      s = await open(page, 'plan5:r-sinansan-daebudo'); ok(/확정된 사업이 아닙니다/.test(s.text) && /신안산선 복선전철'와는 다른 사업/.test(s.text), '추가검토', s.text);
      await page.evaluate(() => document.querySelector('[data-plan-unlike] [data-dev]').click()); await page.waitForTimeout(400); s = await dev(page); ok(s.title === '신안산선 복선전철' && s.card === 'sinansan-line', '공사 중인 사업으로', s.title);
      // 예전 사업의 표시가 계획 사업에 남지 않는다
      s = await open(page, 'plan5:line2-sinjeong-gimpo'); ok(!s.shown && s.areas === 0 && /노선안 및 차량기지 이전 위치/.test(s.text), '앞 사업의 경계가 남음', s); await page.keyboard.press('Escape'); await page.waitForTimeout(200); s = await dev(page); ok(!s.open && s.card === '', '닫기', s);
    }, { opt }),
    [`교통계획: 권역으로 거르면 단계 수가 따라오고, 비수도권도 설명만 엶${t}`]: Object.assign(async (page) => {
      await panel(page); await page.locator('#dev-program').selectOption('metro'); for (const [z, chips] of [['부산·울산권', '전체 17,계획 확정 15,추가검토 2'], ['대구권', '전체 8,계획 확정 6,추가검토 2'], ['광주권', '전체 2,계획 확정 2,추가검토 0'], ['대전권', '전체 12,계획 확정 7,추가검토 5'], ['전주권', '전체 9,계획 확정 8,추가검토 1'], ['수도권', '전체 44,계획 확정 30,추가검토 14']]) { await page.locator('#dev-zone').selectOption(z); const v = await planView(page); ok(v.chips === chips && v.note.startsWith(z) && v.wide <= 0 && !v.small.length, z, { ...v, titles: 0, ids: v.ids.length }); }
      await page.locator('#dev-zone').selectOption('전주권'); await page.locator('[data-dev-stage="review"]').click(); let v = await planView(page); ok(v.ids.join() === 'plan5:r-hub-namgunsan', '두 조건', v.ids); await page.locator('[data-dev-stage="all"]').click(); await shot(page, `r26-zone${m}`);
      await page.locator('#dev-program').selectOption('all'); await still(page); const at = await eye(page); let s = await open(page, 'plan5:hub-iksan-stn'); ok(/전주권 신규사업/.test(s.text) && /계속사업이나, 전주권의 대도시권 편입/.test(s.text) && /전주권 사업으로만/.test(s.text) && /8쪽/.test(s.text) && s.areas === 0 && !s.shown && s.stops === '' && (await eye(page)) === at, '익산역', s);
      await page.locator('#dev-zone').evaluate((e) => { e.value = 'all'; e.dispatchEvent(new Event('change')); }); s = await open(page, 'plan5:gadeok-taehwagang'); ok(/관계기관과 협의하여 확정 후 추진/.test(s.text) && /6쪽/.test(s.text), '가덕도', s.text); s = await open(page, 'plan5:gwangju-hwasun'); ok(/1호선을 직결 연장/.test(s.text) && /화순군/.test(s.text), '화순', s.text);
      s = await open(page, 'plan5:daegu1-yeongcheon'); ok(/금호~동부/.test(s.text) && /안심~하양과 이 연장/.test(s.text) && /영천시/.test(s.text), '영천', s.text); await page.evaluate(() => document.querySelector('[data-plan-unlike] [data-dev]').click()); await page.waitForTimeout(400); s = await dev(page); ok(s.title === '대구 도시철도 1호선 연장' && /따로 실은 계획 사업/.test(s.text), '기존 항목', s.text); await page.evaluate(() => document.querySelector('[data-dev-plan] [data-dev]').click()); await page.waitForTimeout(300); s = await dev(page); ok(s.title === '대구1호선 영천(도심) 연장' && !s.shown && s.areas === 0, '되돌아가기', s);
      s = await open(page, 'plan5:road-nobyeon-oksan'); await page.evaluate(() => [...document.querySelectorAll('#drawer-content [data-open-district]')].find((b) => /수성구/.test(b.innerText)).click()); await page.waitForTimeout(600); v = await page.evaluate(() => [...document.querySelectorAll('#drawer-content [data-region-plans] [data-dev-card]')].map((e) => e.dataset.devCard)); ok(v.join() === 'plan5:road-nobyeon-oksan', '수성구 상세', v);
    }, { opt }),
    [`교통계획: 철도 지하화 12곳은 따로 세고, 고르면 단계와 추정치만 설명함${t}`]: Object.assign(async (page) => {
      await panel(page); await page.locator('[data-dev-stage="review"]').click(); await page.locator('#dev-program').focus(); await page.locator('#dev-program').selectOption('rail'); let v = await planView(page); ok(v.on === 'all' && v.chips === '전체 12,기본계획 수립 중 3,사전조사 전 7,조건부 반영 2' && v.ids.length === 12 && v.ids.every((i) => i.startsWith('rail1:')) && v.focus === 'program' && v.wide <= 0 && !v.small.length && !/더한 수/.test(v.note), '지하화만', v); await shot(page, `r27-rail${m}`);
      const cover = await page.evaluate(() => [__full(document.querySelector('[data-rail-cover]')), !!document.querySelector('[data-plan-cover]')]); ok(/12곳을 모두 실었습니다\(선도 3, 신규 9\. 지하화 8, 데크화 4\)/.test(cover[0]) && /122\.4km, 792만㎡, 53\.6조원이고, 반올림된 줄을 우리가 더한 값은 122\.4km, 792\.0만㎡, 53\.6조원/.test(cover[0]) && /고시문 원문은 확인하지 못했습니다/.test(cover[0]) && !cover[1], '범위', cover);
      for (const [z, n] of [['수도권', 7], ['부산·울산권', 2], ['대구권', 0], ['광주권', 1], ['대전권', 2], ['전주권', 0]]) { await page.locator('#dev-zone').selectOption(z); v = await planView(page); ok(v.ids.length === n, z, v.ids); } await page.locator('#dev-zone').selectOption('all');
      await page.locator('[data-dev-stage="conditional"]').click(); v = await planView(page); ok(v.ids.join() === 'rail1:seoksu-myeonghak,rail1:unjeong' && /조건부/.test(v.note), '조건부', v); await page.locator('[data-dev-stage="all"]').click();
      await page.locator('#dev-program').selectOption('legacy'); v = await planView(page); ok(v.chips === '전체 12,공사 중 5,그 밖·미확인 7', '기존 항목', v.chips); await page.locator('#dev-program').selectOption('rail');
      await still(page); const at = await eye(page); let s = await open(page, 'rail1:unjeong'); await still(page); ok(s.open && s.title === '운정역 지하화' && s.areas === 0 && s.line === 0 && s.minor === 0 && s.stops === '' && !s.shown && s.card === 'rail1:unjeong' && (await eye(page)) === at, '지도에 아무것도 없음', { ...s, text: 0 });
      ok(/고시 후 2년 안에 재무성 개선 등 사업계획을 조정한 뒤 사전타당성조사/.test(s.text) && /2\.5km/.test(s.text) && /46\.6만㎡/.test(s.text) && /2\.2조원 \(추정\)/.test(s.text) && /7쪽/.test(s.text) && /고시문 원문은 확인하지 못함/.test(s.text) && /선이나 점을 그리지 않았습니다/.test(s.text) && s.links.join().includes('num=291812') && !/[$][{]/.test(s.text), '운정역', s.text); await shot(page, `r27-site${m}`);
      s = await open(page, 'rail1:busan-stn'); ok(/2027년 공공기관 예비타당성조사 착수 계획/.test(s.text) && /부산진CY는 부산신항으로 이전/.test(s.text) && /인공지반/.test(s.text) && /착공했거나 착공일이 정해진 사업이 아닙니다/.test(s.text), '부산역', s.text);
      s = await open(page, 'rail1:ansan'); await page.evaluate(() => document.querySelector('#drawer-content [data-open-district]').click()); await page.waitForTimeout(600); v = await page.evaluate(() => [document.getElementById('d-title').innerText, ...[...document.querySelectorAll('#drawer-content [data-region-rails] [data-dev-card]')].map((e) => e.dataset.devCard)]); ok(/안산/.test(v[0]) && v[1] === 'rail1:ansan' && v.length === 2, '안산시 상세', v); await page.evaluate(() => document.querySelector('[data-region-rails] [data-dev]').click()); await page.waitForTimeout(300); ok((await dev(page)).title === '초지역~중앙역 지하화', '지역에서 열기');
      await page.evaluate(() => document.getElementById('global-search-trigger').click()); await page.waitForFunction(() => document.activeElement?.id === 'gs-input'); await page.locator('#gs-input').fill('서빙고역'); await page.waitForFunction(() => [...document.querySelectorAll('.gs-row')].some((e) => /도봉산역 지하화/.test(e.innerText))); await page.evaluate(() => [...document.querySelectorAll('.gs-row')].find((e) => /도봉산역 지하화/.test(e.innerText)).click()); await page.waitForTimeout(300); ok((await dev(page)).title === '서빙고역~도봉산역 지하화', '검색에서 열기');
    }, { opt }),
    [`교통계획: 지역 상세에는 원문에 이름이 적힌 곳만, 검색에서도 열림${t}`]: Object.assign(async (page) => {
      const s = await open(page, 'plan5:line2-sinjeong-gimpo'); ok(/양천구/.test(s.text) && /김포시/.test(s.text), '지역', s.text); await page.evaluate(() => [...document.querySelectorAll('#drawer-content [data-open-district]')].find((b) => /양천/.test(b.innerText)).click()); await page.waitForTimeout(600);
      let r = await page.evaluate(() => [...document.querySelectorAll('#drawer-content [data-region-plans] [data-dev-card]')].map((e) => e.dataset.devCard)); ok(r.join() === 'plan5:line2-sinjeong-gimpo', '양천구', r); await page.evaluate(() => document.querySelector('[data-region-plans] [data-dev]').click()); await page.waitForTimeout(300); ok((await dev(page)).title === '서울2호선 신정지선 김포 연장', '지역에서 열기');
      await page.evaluate(() => document.getElementById('global-search-trigger').click()); await page.waitForFunction(() => document.activeElement?.id === 'gs-input'); await page.locator('#gs-input').fill('위례신사선'); await page.waitForFunction(() => document.querySelector('.gs-row')); r = await page.evaluate(() => { const x = [...document.querySelectorAll('.gs-row')].find((e) => /하남 연장/.test(e.innerText)); const text = x?.innerText; x?.click(); return text; }); ok(/계획 확정/.test(r ?? ''), '검색 결과', r); await page.waitForTimeout(300); ok((await dev(page)).title === '위례신사선 하남 연장', '검색에서 열기');
    }, { opt }),
  };
};
Object.assign(tests, planTests(false), planTests(true));
const mobileTests = {
  '모바일 아래쪽 안내 배치: 세로·가로, 목록과 상세 창 모두 겹침 없음': async (page) => {
    await noMotion(page); const sizes = SIZES.filter(([w]) => w <= 844);
    for (const [name, dong, gu, word] of [['은마', '대치동', '강남구', '직선거리로 잰 값'], ['신동아', '본동', '동작구', '찾지 못해']]) {
      await page.setViewportSize({ width: 375, height: 812 }); await pick(page, name, dong, gu); await settle(page, word); await auditAll(page, sizes, name);
    }
    await page.setViewportSize({ width: 375, height: 812 }); await page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); }); await page.waitForTimeout(100); await shot(page, 'r10-m-panel');
    ok(!(await visibleBox(page, '#detail-drawer')), '목록과 상세 창이 함께 보임'); await page.setViewportSize({ width: 667, height: 375 }); await page.evaluate(() => { document.getElementById('btn-panel-close')?.click(); }); await page.waitForTimeout(100); await shot(page, 'r10-m-landscape');
  },
  '모바일 호재: 설명과 지도': async (page) => {
    await devTab(page); await pickDev(page, 'gtx-c', '경기도 수원시'); const s = await dev(page);
    const v = await page.evaluate(() => { const m = window.__map, p = m.project([127.0, 37.266]), d = document.getElementById('detail-drawer').getBoundingClientRect(); return { y: p.y, x: p.x, top: d.top, panel: document.getElementById('left-panel').classList.contains('collapsed'), wide: document.documentElement.scrollWidth, chip: document.querySelector('#drawer-content .dev-chip').getBoundingClientRect().height, dark: document.getElementById('btn-darklight').getBoundingClientRect().bottom, presets: [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '반포·압구정').getBoundingClientRect().top }; });
    await shot(page, 'dev-mobile');
    ok(s.open && s.areas === 4 && s.stops === '수원' && s.focus === 'd-title' && v.panel, '모바일 선택', { s, v }); ok(v.y > 0 && v.y < v.top && v.x > 0 && v.x < 375, '정차역이 설명에 가려짐', v); ok(v.wide <= 375 && v.chip >= 40, '폭·단추 크기', v); ok(v.dark <= v.presets, '상단 단추 겹침', v);
    await page.evaluate(() => document.getElementById('btn-dev-clear').click()); const c = await dev(page); ok(!c.open && !c.shown, '해제', c);
  },
  '모바일: 고른 단지가 상세 창에 가리지 않고, 창을 내려 지도를 봄': async (page) => {
    const at = () => page.evaluate(() => { const m = window.__map, d = document.getElementById('detail-drawer').getBoundingClientRect(), p = m.project([127.065327, 37.497418]); return { y: Math.round(p.y), x: Math.round(p.x), top: Math.round(d.top), h: innerHeight, credit: document.querySelector('.maplibregl-ctrl-bottom-left').getBoundingClientRect().bottom }; });
    const still = () => page.waitForFunction(() => !window.__map.isMoving(), null, { timeout: 15000 }).then(() => page.waitForTimeout(500));
    await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); await still(); const a = await at(); await shot(page, 'm-sheet');
    ok(a.y > 110 && a.y < a.top - 20 && a.x > 40 && a.x < 335 && a.top >= a.h * 0.48 && a.credit <= a.top + 1, '창이 단지를 가림', a);
    await page.click('#btn-drawer-peek'); await still(); const b = await at(); await shot(page, 'm-peek'); ok(b.top > b.h * 0.85 && b.y > a.y && b.y < b.top, '창 내리기', b);
    await page.click('#btn-drawer-peek'); await still(); const c = await at(); ok(Math.abs(c.y - a.y) < 6 && c.top === a.top, '다시 올리기', { a, c });
    await page.evaluate(() => document.getElementById('btn-drawer-close').click()); await still(); ok(await page.evaluate(() => !document.body.classList.contains('drawer-peek') && window.__map.getPadding().bottom === 0), '닫은 뒤 여백');
  },
  '모바일 선택 단지: 창을 내리고 올려도 유지되고 돌아옴': async (page) => {
    await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); await still(page);
    let k = await picked(page); ok(k.off < 12 && k.top === 'btn-return-picked' && k.size[1] >= 44 && k.size[2] >= 0 && k.size[3] <= 375, '단추가 가려지거나 넘침', k); await shot(page, 'm-picked');
    await goAway(page); await page.tap('#btn-return-picked'); await still(page); k = await picked(page); ok(k.off < 12 && near(k.at, EUNMA), '돌아오기', k);
    await page.tap('#btn-drawer-peek'); await still(page); await goAway(page); k = await picked(page); ok(k.can && k.pins === 1 && k.top === 'btn-return-picked', '내린 상태', k);
    // 날아가는 중에 창을 올려도 목적지까지 간다
    await page.tap('#btn-return-picked'); await page.waitForTimeout(250); await page.evaluate(() => document.getElementById('btn-drawer-peek').click()); await still(page); k = await picked(page); ok(k.off < 12 && near(k.at, EUNMA), '이동 중 창 올리기', k);
    await pick(page, '신동아', '수서동', '강남구'); await expectResolved(page, SUSEO); await still(page); await goAway(page); await page.tap('#btn-return-picked'); await still(page); k = await picked(page); ok(k.off < 12 && near(k.at, SUSEO) && k.bar === '신동아 (수서동)', '다음 단지', k);
    await pick(page, '신동아', '본동', '동작구'); await settle(page, '찾지 못해'); await expectHidden(page); await shot(page, 'm-picked-unresolved');
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '가로 넘침');
  },
  '모바일: 확정·미확인·닫기': async (page) => {
    const m = await page.evaluate(() => ({ closed: window.__cardsWhileClosed, ratio: window.__map.getPixelRatio(), blur: getComputedStyle(document.getElementById('left-panel')).backdropFilter }));
    ok(m.closed === 0 && m.ratio <= 2 && m.blur === 'none', '모바일 설정', m);
    await pick(page, '은마', '대치동', '강남구'); await expectResolved(page, EUNMA); await page.waitForTimeout(900); await shot(page, 'm-eunma');
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '가로 넘침');
    await page.evaluate(() => document.getElementById('roadview-host').scrollIntoView()); await shot(page, 'm-roadview');
    await pick(page, '신동아', '본동', '동작구'); await settle(page, '찾지 못해'); await expectHidden(page);
    await page.evaluate(() => document.getElementById('valuation-host').scrollIntoView()); await shot(page, 'm-unresolved');
    await page.evaluate(() => document.getElementById('btn-drawer-close').click()); await page.waitForTimeout(1200);
    const s = await state(page); ok(s.rings === 0 && !s.open, '닫은 뒤 상태');
  },
};

Object.assign(tests, Object.fromEntries([false, true].map((mobile) => [`정렬 방향: 단지·지역 상세·지역순위 (${mobile ? '모바일' : 'PC'})`, Object.assign(async (page) => {
  const panel = async () => page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); document.querySelector('[data-tab="complex"]').click(); });
  const cards = async () => page.evaluate(() => [...document.querySelectorAll('#complex-list .complex-card')].map(e => ({ id: e.dataset.aptId, rank: Number(e.querySelector('[data-list-rank]')?.dataset.listRank || 0), rate: Number(e.querySelector('[data-rate]')?.dataset.rate || NaN), price: Number(e.querySelector('.mc-meta strong')?.innerText.replace('억','')), n: Number(e.querySelector('.mc-tag')?.innerText.replace(/[건,]/g,'')) })));
  const action = async sel => page.locator(sel).click();
  await panel();
  await page.waitForFunction(() => document.querySelector('#complex-list .complex-card') && document.querySelector('#apt-count-label [data-jeonse-basis]'), null, { timeout: 30000 });
  const highRank = a => a.every((v,i) => !i || v.rank >= a[i-1].rank);
  const lowRank = a => a.every((v,i) => !i || v.rank <= a[i-1].rank);
  for (const sort of ['trades','price','jeonse','year']) {
    await action(`#apt-sort-chips [data-sort="${sort}"]`); await action('#apt-order [data-direction="desc"]');
    const hi = await cards(); ok(hi.length===80 && hi.every(x=>x.rank>0) && hi[0].rank===1 && highRank(hi), `${sort} 높은 순`, hi.slice(0,3));
    await action('#apt-order [data-direction="asc"]'); const lo = await cards();
    ok(lo.length===80 && lo.every(x=>x.rank>0) && lo[0].rank>80 && lowRank(lo) && hi[0].id!==lo[0].id, `${sort} 낮은 순`, lo.slice(0,3));
    if(sort==='price') ok(lo.every((v,i)=>!i || v.price>=lo[i-1].price), '실거래 가격 오름차순',lo.slice(0,3));
    if(sort==='trades') ok(lo.every((v,i)=>!i || v.n>=lo[i-1].n), '거래량 오름차순',lo.slice(0,3));
  }
  await action('#apt-sort-chips [data-sort="jeonse"]');
  const low = await cards(); ok(low[0].rank>=2070 && low.at(-1).rank>=1990,'2074개 전체 낮은 순 먼저',low.slice(0,2));
  await action('#apt-prov-chips [data-prov="경기"]'); const emptyHi = await cards(); ok(emptyHi.length===80 && emptyHi.every(x=>!x.rank),'값 없음 순위 밖',emptyHi[0]);
  await action('#apt-order [data-direction="desc"]'); const emptyLo = await cards(); ok(emptyHi.map(x=>x.id).join()===emptyLo.map(x=>x.id).join(),'값 없음은 두 방향 동일');
  await action('#apt-prov-chips [data-prov="all"]'); await action('#apt-order [data-direction="asc"]');
  const accessible = await page.evaluate(() => ({pressed:document.querySelector('#apt-order [aria-pressed=true]')?.dataset.direction, height:document.querySelector('#apt-order button').getBoundingClientRect().height, wide:document.documentElement.scrollWidth>innerWidth}));
  ok(accessible.pressed==='asc' && accessible.height>=(mobile?44:32) && !accessible.wide,'방향 접근성',accessible);
  await shot(page,`rank-order-${mobile?'mobile':'pc'}`);
  await regionTab(page); const region = () => page.evaluate(() => ({names:[...document.querySelectorAll('.region-row')].map(e=>e.dataset.region), rank:document.querySelectorAll('.r-rank').length,note:document.getElementById('region-order-note').innerText}));
  await action('#region-order [data-direction="desc"]'); const regHi=await region(); await action('#region-order [data-direction="asc"]'); const regLo=await region();
  ok(regHi.rank===0 && regLo.rank===0 && regHi.names.join()===regLo.names.slice().reverse().join() && /순위가 없어/.test(regLo.note),'오래된 지역 순위 미표시',regLo);
  await page.evaluate(() => document.querySelector('.region-row[data-region="서울특별시 송파구"]').click());
  await page.waitForFunction(()=>document.querySelector('#drawer-apt-order'),null,{timeout:20000});
  const drawer=()=>page.evaluate(()=>[...document.querySelectorAll('.region-apt-card')].map(e=>({id:e.dataset.jumpAptId,rank:Number(e.querySelector('[data-list-rank]')?.dataset.listRank||0)})));
  await action('[data-rapt-sort="jeonse"]'); await action('#drawer-apt-order [data-drawer-direction="desc"]'); const dh=await drawer();
  await action('#drawer-apt-order [data-drawer-direction="asc"]'); const dl=await drawer();
  ok(dh.length===10 && dl.length===10 && dh[0].rank===1 && dl[0].rank>10 && highRank(dh) && lowRank(dl),'지역 상세 전체 정렬 후 10개', {dh,dl});
  ok(await page.evaluate(()=>document.getElementById('d-title').innerText)==='서울특별시 송파구','선택 지역 유지');
}, {opt:{mobile}})])));

const jobs = [...Object.entries(tests).map(([n, f]) => [n, f, f.opt ?? {}]), ...Object.entries(mobileTests).map((t) => [...t, { mobile: true }])]
  .filter(([n]) => !process.env.ONLY || process.env.ONLY.split(',').some((k) => n.includes(k)));
let failed = 0; const selected = [...jobs];
async function worker() {
  for (let job; (job = jobs.shift()); ) {
    const [name, fn, opt] = job; const t0 = Date.now(); let page;
    try {
      page = await open(opt); await fn(page); ok(!page.errors.length, '페이지 오류', page.errors); ok(!page.serverCalls.length, '원본 서버를 부름', page.serverCalls);
      console.log(`통과 ${name} (${((Date.now() - t0) / 1000).toFixed(1)}초)`);
    } catch (e) { failed++; console.log(`실패 ${name}: ${e.message.split('\n')[0]}`); if (page) await shot(page, `fail-${failed}`); }
    await page?.context().browser().close();
  }
}
await Promise.all(Array.from({ length: Number(process.env.WORKERS) || 1 }, worker));
if (!selected.length) { console.log('ONLY 에 맞는 시험이 없음'); failed = 1; }
console.log(failed ? `${failed}개 실패` : `${selected.length}개 모두 통과`); process.exit(failed ? 1 : 0);
