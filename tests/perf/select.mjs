/**
 * 단지를 처음 고를 때와 고른 뒤 지도를 움직일 때의 비용을 여러 빌드에서 번갈아 잰다. Chrome 은 한 번에 하나만 띄운다.
 * 사용: node tests/perf/select.mjs 이름=dist경로 [이름=dist경로 ...]   (RUNS=3 MOBILE=1, QUICK=1 은 클릭까지만)
 */
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const builds = process.argv.slice(2).map((a) => a.split('=')), runs = Number(process.env.RUNS) || 3, mobile = Boolean(process.env.MOBILE);
const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const hook = () => {
  window.__long = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push([e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (e.name === 'first-contentful-paint') window.__fcp = e.startTime; })).observe({ type: 'paint', buffered: true });
  Object.defineProperty(Object.prototype, '_canvasContainer', { configurable: true, set(v) { window.__map = this; Object.defineProperty(this, '_canvasContainer', { value: v, writable: true, configurable: true }); } });
  const poll = () => { if (document.querySelector('.complex-card[data-apt-id]')) window.__list = performance.now(); else requestAnimationFrame(poll); };
  addEventListener('DOMContentLoaded', poll);
};
async function scenario(quick) {
  const m = window.__map, wait = (ms) => new Promise((r) => setTimeout(r, ms)), frame = () => new Promise(requestAnimationFrame);
  const idle = () => new Promise((r) => { const end = setTimeout(r, 6000); m.once('idle', () => { clearTimeout(end); r(); }); });
  const long = (from) => window.__long.filter(([s]) => s >= from - 5).reduce((a, b) => a + b[1], 0);
  const gaps = async (ms) => { const g = []; let last = performance.now(); const end = last + ms; while (last < end) { await frame(); const n = performance.now(); g.push(n - last); last = n; } g.sort((a, b) => a - b); return { fps: 1000 / (g.reduce((a, b) => a + b) / g.length), p95: g[Math.floor(g.length * 0.95)] }; };
  const out = { fcp: window.__fcp, list: window.__list };
  if (document.getElementById('left-panel').classList.contains('collapsed')) { document.getElementById('btn-panel-toggle').click(); await wait(400); }
  const input = document.querySelector('#pane-complex input'); input.value = '은마'; input.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(700);
  const card = [...document.querySelectorAll('.complex-card[data-apt-id]')].find((c) => c.innerText.includes('대치동'));
  let from = performance.now(); card.click(); out.clickSync = performance.now() - from;
  await frame(); await frame(); out.drawer = performance.now() - from;
  if (quick) { await wait(900); out.selectLong = long(from); return out; }
  const fly = await gaps(2500); out.flyFps = fly.fps; out.flyP95 = fly.p95; out.selectLong = long(from);
  await idle(); await wait(500);
  let renders = 0; const count = () => renders++; m.on('render', count); await wait(1500); m.off('render', count); out.idleRenders = renders;
  from = performance.now(); const c = m.getCenter(); m.easeTo({ center: [c.lng + 0.006, c.lat + 0.003], bearing: m.getBearing() + 40, duration: 2000, easing: (t) => t });
  const pan = await gaps(2000); out.panFps = pan.fps; out.panP95 = pan.p95; out.panLong = long(from);
  await idle();
  from = performance.now(); document.getElementById('btn-drawer-peek')?.click(); document.getElementById('btn-drawer-close').click(); out.closeSync = performance.now() - from; const cl = await gaps(700); out.closeP95 = cl.p95; out.closeLong = long(from);
  return out;
}
const servers = await Promise.all(builds.map(([, dir]) => preview({ preview: { port: 0, host: '127.0.0.1' }, build: { outDir: dir }, logLevel: 'error' })));
const all = builds.map(() => []);
for (let run = 0; run < runs; run++) for (let i = 0; i < builds.length; i++) {
  const b = (i + run) % builds.length;
  const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] });
  try {
    const page = await (await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1360, height: 860 } })).newPage();
    await page.addInitScript(hook); await page.goto(servers[b].resolvedUrls.local[0]);
    await page.waitForFunction((m) => (m || window.__list) && window.__map?.getSource?.('sudogwon-apts')?.serialize().data?.features?.length > 1000 && window.__map.loaded(), mobile, { timeout: 30000 }); await page.waitForTimeout(800);
    all[b].push(await page.evaluate(scenario, Boolean(process.env.QUICK)));
  } finally { await browser.close(); }
}
servers.forEach((s) => s.httpServer.close());
console.table(Object.fromEntries(Object.keys(all[0][0]).map((k) => [k, Object.fromEntries(builds.map(([n], b) => [n, `${median(all[b].map((r) => r[k] ?? 0)).toFixed(1)}  (${all[b].map((r) => (r[k] ?? 0).toFixed(0)).join(' ')})`]))])));
process.exit(0);
