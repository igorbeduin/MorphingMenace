// Mede fps, CPU por quadro e memória andando pelo mapa. Uso: node test/perf.mjs [url] [largura altura]
import { chromium } from "playwright";
import { serve } from "../tools/serve.mjs";

const ext = process.argv[2]?.startsWith("http") ? process.argv[2] : null;
const [w, h] = [Number(process.argv[3] ?? 1920), Number(process.argv[4] ?? 1080)];
const srv = ext ? { url: ext, close() {} } : await serve();
const browser = await chromium.launch({
  channel: "chromium",
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-gl=angle", "--use-angle=gl-egl"],
});
const page = await browser.newPage({ viewport: { width: w, height: h } });
await page.goto(`${srv.url}/?debug`);
await page.waitForLoadState("load");
const t0 = Date.now();
await page.getByRole("button", { name: "Iniciar" }).click();
await page.waitForFunction(() => document.body.dataset.screen === "play", null, { timeout: 30000 });
console.log("clique até jogar:", Date.now() - t0, "ms");
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
const metric = async () =>
  Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
await page.evaluate(() => {
  window.__ft = [];
  let l = performance.now();
  const f = (n) => {
    window.__ft.push(n - l);
    l = n;
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
});
const m0 = await metric();
const T0 = Date.now();
await page.keyboard.down("d");
for (let i = 0; i < 8; i++) {
  await page.waitForTimeout(900);
  await page.keyboard.press("Space");
}
await page.keyboard.up("d");
const secs = (Date.now() - T0) / 1000;
const m1 = await metric();
const r = await page.evaluate(() => {
  const gl = window.__mm.gfx().gl;
  const e = gl.getExtension("WEBGL_debug_renderer_info");
  const ft = window.__ft.slice(5).sort((a, b) => a - b);
  const q = (p) => ft[Math.floor(ft.length * p)];
  return {
    gpu: e && gl.getParameter(e.UNMASKED_RENDERER_WEBGL),
    quadros: ft.length,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    perf: window.__mm.perf(),
    draws: window.__mm.gfx().drawCalls,
    canvas: `${document.getElementById("game").width}x${document.getElementById("game").height}`,
    heapMB: performance.memory.usedJSHeapSize / 1e6,
    x: window.__mm.info()[2],
  };
});
console.log(JSON.stringify(r, null, 1));
console.log(
  "fps médio",
  (r.quadros / secs).toFixed(1),
  "· CPU da thread principal",
  `${(((m1.TaskDuration - m0.TaskDuration) / secs) * 100).toFixed(1)}%`,
  "· script",
  `${(((m1.ScriptDuration - m0.ScriptDuration) / secs) * 100).toFixed(1)}%`,
);
await browser.close();
srv.close();
