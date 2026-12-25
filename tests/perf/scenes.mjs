/**
 * 3D 건물 장면의 화면과 성능. 같은 카메라로 여러 빌드를 비교한다. Chrome 은 한 번에 하나만 띄운다.
 * 사용: SHOTS=폴더 [MOBILE=1] [RUNS=2] [PICK=은마/대치동] node tests/perf/scenes.mjs 이름=dist경로 [이름=dist경로 ...]
 */
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const builds = process.argv.slice(2).map((a) => a.split('='));
const mobile = Boolean(process.env.MOBILE);
const runs = Number(process.env.RUNS) || 2;
const SCENES = {
  flat: { center: [127.0, 37.506], zoom: 13.4, pitch: 45, bearing: 20 },
  far: { center: [127.0, 37.506], zoom: 14.3, pitch: 60, bearing: 20 },
  near: { center: [126.9955, 37.5065], zoom: 16, pitch: 58, bearing: 30 },
};
const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

function hook() {
  Object.defineProperty(Object.prototype, '_canvasContainer', {
    configurable: true,
    set(v) { window.__map = this; Object.defineProperty(this, '_canvasContainer', { value: v, writable: true, configurable: true }); },
  });
  window.__gl = { draws: 0, tris: 0 };
  const P = WebGL2RenderingContext.prototype, f = P.drawElements;
  P.drawElements = function (m, n, ...r) { window.__gl.draws++; window.__gl.tris += n / 3; return f.call(this, m, n, ...r); };
}

async function settle(camera) {
  const m = window.__map; m.stop(); m.jumpTo(camera);
  await new Promise((r) => { const t = setTimeout(r, 12000); m.once('idle', () => { clearTimeout(t); r(); }); });
}

/** 한 바퀴의 1/6 을 돌리며 매 프레임을 GPU 가 끝낼 때까지 기다려 잰다. */
async function rotate(frames) {
  const m = window.__map, gl = m.painter.context.gl, px = new Uint8Array(4), b0 = m.getBearing();
  const cost = []; window.__gl.draws = window.__gl.tris = 0;
  for (let i = 0; i < frames; i++) {
    m.jumpTo({ bearing: b0 + i });
    const t = performance.now(); m.redraw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); cost.push(performance.now() - t);
    await new Promise(requestAnimationFrame);
  }
  m.jumpTo({ bearing: b0 }); cost.sort((a, b) => a - b);
  return { ms: cost[Math.floor(frames / 2)], p95: cost[Math.floor(frames * 0.95)], draws: window.__gl.draws / frames, tris: window.__gl.tris / frames };
}

const servers = await Promise.all(builds.map(([, dir]) => preview({ preview: { port: 0, host: '127.0.0.1' }, build: { outDir: dir }, logLevel: 'error' })));
const out = {};
for (let run = 0; run < runs; run++) for (let i = 0; i < builds.length; i++) {
  const b = (i + run) % builds.length, name = builds[b][0];
  const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] });
  const page = await (await browser.newContext(mobile ? { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1360, height: 860 } })).newPage();
  page.on('pageerror', (e) => console.log(name, 'pageerror', e.message));
  await page.addInitScript(hook);
  await page.goto(servers[b].resolvedUrls.local[0]);
  await page.waitForFunction(() => document.getElementById('loading-overlay')?.classList.contains('done') && window.__map?.getLayer('real-buildings-3d'), null, { timeout: 60000 });
  for (const [scene, camera] of Object.entries(SCENES)) {
    await page.evaluate(settle, camera);
    const r = await page.evaluate(rotate, 60);
    for (const [k, v] of Object.entries(r)) ((out[`${scene}.${k}`] ??= {})[name] ??= []).push(v);
    if (!run && process.env.SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${mobile ? 'm-' : ''}${scene}.png` }); }
  }
  // 단지를 고른 장면: 위치가 확정되고 시설·둘레 건물까지 그려진 뒤
  if (process.env.PICK) {
    const [apt, dong] = process.env.PICK.split('/');
    if (mobile) await page.evaluate(() => { if (document.getElementById('left-panel').classList.contains('collapsed')) document.getElementById('btn-panel-toggle').click(); });
    await page.waitForSelector('.complex-card[data-apt-id]', { state: 'attached', timeout: 30000 });
    await page.locator('#apt-search').fill(apt);
    await page.locator('.complex-card[data-apt-id]').filter({ hasText: dong }).first().evaluate((el) => el.click(), null, { timeout: 8000 });
    await page.waitForSelector('#valuation-host .fact-list', { state: 'attached', timeout: 20000 });
    await page.waitForTimeout(3500);
    const cam = await page.evaluate(() => { const m = window.__map, c = m.getCenter(); return { center: [c.lng, c.lat], zoom: 16, pitch: 60, bearing: m.getBearing() }; });
    await page.evaluate(settle, cam);
    const r = await page.evaluate(rotate, 60);
    for (const [k, v] of Object.entries(r)) ((out[`selected.${k}`] ??= {})[name] ??= []).push(v);
    console.log(name, await page.evaluate(() => document.getElementById('building-basis')?.textContent ?? '(근거 표시 없음)'));
    if (!run && process.env.SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${mobile ? 'm-' : ''}selected.png` }); }
  }
  await browser.close();
}
servers.forEach((s) => s.httpServer.close());
console.log(['지표', ...builds.map(([n]) => n)].join('\t'));
for (const [k, v] of Object.entries(out)) console.log([k, ...builds.map(([n]) => `${median(v[n]).toFixed(1)} [${Math.min(...v[n]).toFixed(1)}~${Math.max(...v[n]).toFixed(1)}]`)].join('\t'));
process.exit(0);
