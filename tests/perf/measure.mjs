/**
 * 성능 측정. 같은 화면 크기·카메라·마우스 경로로 여러 빌드를 번갈아 잰다. Chrome 은 한 번에 하나만 띄운다.
 * 사용: node tests/perf/measure.mjs 이름=dist경로 [이름=dist경로 ...]   (RUNS=3 MOBILE=1 SLOW=1)
 */
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const builds = process.argv.slice(2).map((a) => a.split('='));
const runs = Number(process.env.RUNS) || 3;
const mobile = Boolean(process.env.MOBILE);
const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

function instrument() {
  const t = (window.__t = {});
  window.__long = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push([e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true });
  Object.defineProperty(Object.prototype, '_canvasContainer', {
    configurable: true,
    set(v) {
      window.__map = this; t.map = performance.now();
      Object.defineProperty(this, '_canvasContainer', { value: v, writable: true, configurable: true });
      queueMicrotask(() => { this.once('load', () => (t.load = performance.now())); });
    },
  });
  const poll = () => {
    const m = window.__map, now = performance.now();
    if (!t.districts && m?.getLayer?.('sigungu-fill')) t.districts = now;
    if (!t.apts && /까지/.test(document.getElementById('source-pill')?.textContent)) t.apts = now;
    if (!t.overlay && document.getElementById('loading-overlay')?.classList.contains('done')) t.overlay = now;
    if (!(t.districts && t.apts && t.overlay)) requestAnimationFrame(poll);
  };
  addEventListener('DOMContentLoaded', poll);
}

/** 매 프레임 마우스를 한 칸씩 옮기며 프레임 간격과 지도 호출 수를 센다. */
async function sweep([camera, frames, towers]) {
  const m = window.__map, canvas = m.getCanvas();
  if (towers) [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '3D기둥')?.click();
  m.jumpTo(camera);
  await new Promise((r) => { const end = setTimeout(r, 12000); m.once('idle', () => { clearTimeout(end); r(); }); });
  await new Promise((r) => setTimeout(r, 800));
  const n = { setData: 0, updateData: 0, query: 0, tooltipWrites: 0 };
  const undo = [];
  const wrap = (o, k, key) => { const f = o[k]; o[k] = function (...a) { n[key]++; return f.apply(this, a); }; undo.push(() => { delete o[k]; }); };
  for (const id of ['korea-sigungu', 'region-labels', ...Object.keys(m.getStyle().sources).filter((s) => s.startsWith('native-'))]) {
    const s = m.getSource(id); if (s?.setData) { wrap(s, 'setData', 'setData'); wrap(s, 'updateData', 'updateData'); }
  }
  wrap(m, 'queryRenderedFeatures', 'query');
  const mo = new MutationObserver((l) => (n.tooltipWrites += l.filter((x) => x.type === 'childList').length));
  document.querySelectorAll('[id*=tooltip]').forEach((e) => mo.observe(e, { childList: true }));
  const r = canvas.getBoundingClientRect(), gaps = []; const from = performance.now(); let last = from;
  for (let i = 0; i < frames; i++) {
    const a = (i / frames) * Math.PI * 6, k = 0.12 + 0.28 * (i / frames);
    const x = r.left + r.width * (0.5 + k * Math.cos(a) * 0.7), y = r.top + r.height * (0.5 + k * Math.sin(a));
    for (let j = 0; j < 2; j++) canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x + j, clientY: y, view: window }));
    await new Promise(requestAnimationFrame);
    const now = performance.now(); gaps.push(now - last); last = now;
  }
  undo.forEach((f) => f()); mo.disconnect();
  gaps.sort((a, b) => a - b);
  const long = window.__long.filter(([s]) => s >= from);
  return { ...n, fps: 1000 / (gaps.reduce((a, b) => a + b) / gaps.length), p95: gaps[Math.floor(gaps.length * 0.95)], longCount: long.length, longMs: long.reduce((a, b) => a + b[1], 0) };
}

const servers = await Promise.all(builds.map(([, dir]) => preview({ preview: { port: 0, host: '127.0.0.1' }, build: { outDir: dir }, logLevel: 'error' })));
const out = Object.fromEntries(builds.map(([n]) => [n, []]));
for (let run = 0; run < runs; run++) {
  for (let i = 0; i < builds.length; i++) {
    // 번갈아 재서 컴퓨터 부하 변화가 한쪽에 몰리지 않게 한다
    const b = (i + run) % builds.length;
    const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] });
    const ctx = await browser.newContext(mobile ? { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1360, height: 860 } });
    const page = await ctx.newPage(); await page.addInitScript(instrument);
    const cdp = await ctx.newCDPSession(page); await cdp.send('Performance.enable');
    // SLOW: 10Mbps·지연 60ms
    if (process.env.SLOW) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 60, downloadThroughput: 1.25e6, uploadThroughput: 1.25e6 }); }
    const cpu = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
    await page.goto(servers[b].resolvedUrls.local[0]);
    await page.waitForFunction(() => window.__t.load && window.__t.apts, null, { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const start = await page.evaluate(() => ({ ...window.__t, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime, startLongMs: window.__long.reduce((a, x) => a + x[1], 0), canvasPx: window.__map.getCanvas().width * window.__map.getCanvas().height, dom: document.querySelectorAll('*').length }));
    const c0 = await cpu(); const row = { ...start, startScriptMs: c0.ScriptDuration * 1000 };
    const scenes = mobile || process.env.SLOW ? {} : {
      macro: [{ center: [127.0, 37.5], zoom: 9.3, pitch: 0, bearing: 0 }, 240, false],
      close: [{ center: [127.0653, 37.4974], zoom: 14, pitch: 0, bearing: 0 }, 240, false],
      towers: [{ center: [127.0, 37.5], zoom: 9.3, pitch: 45, bearing: 0 }, 240, true],
    };
    for (const [name, args] of Object.entries(scenes)) {
      const a = await cpu(); const r = await page.evaluate(sweep, args); const z = await cpu();
      r.mainMs = (z.TaskDuration - a.TaskDuration) * 1000;
      for (const [k, v] of Object.entries(r)) row[`${name}.${k}`] = v;
    }
    out[builds[b][0]].push(row); await browser.close();
  }
}
servers.forEach((s) => s.httpServer.close());
const keys = [...new Set(Object.values(out).flat().flatMap(Object.keys))];
console.log(['지표', ...builds.map(([n]) => n)].join('\t'));
for (const k of keys) console.log([k, ...builds.map(([n]) => { const v = out[n].map((r) => r[k]).filter(Number.isFinite); return v.length ? `${Math.round(median(v) * 10) / 10} [${Math.round(Math.min(...v))}~${Math.round(Math.max(...v))}]` : '-'; })].join('\t'));
process.exit(0);
