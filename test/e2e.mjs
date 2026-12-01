// Abre o jogo num Chromium de verdade e confere carga, entrada, pausa, toque e erros de console.
// Uso: node test/e2e.mjs [url] ; prints em build/shots/
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium, devices } from "playwright";
import { serve } from "../tools/serve.mjs";

const ext = process.argv[2];
const srv = ext ? { url: ext, close() {} } : await serve();
mkdirSync("build/shots", { recursive: true });
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--autoplay-policy=no-user-gesture-required",
  ],
});
const errors = [];
const watch = (page) => {
  page.on(
    "console",
    (m) =>
      ["error", "warning"].includes(m.type()) &&
      !/GPU stall|swiftshader/i.test(m.text()) &&
      errors.push(m.text()),
  );
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
};
const info = (page) => page.evaluate(() => Array.from(window.__mm.info()));

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
watch(page);
let bytes = 0;
const cdp = await page.context().newCDPSession(page);
await cdp.send("Network.enable");
cdp.on("Network.loadingFinished", (e) => {
  bytes += e.encodedDataLength;
});
await page.goto(`${srv.url}/?debug`);
await page.waitForFunction(() => document.querySelector(".art img").complete);
await page.screenshot({ path: "build/shots/1-title.png" });
await page.getByRole("button", { name: "Controles" }).click();
await page.screenshot({ path: "build/shots/2-help.png" });
await page.getByRole("button", { name: "Fechar" }).click();
await page.getByRole("button", { name: "Iniciar" }).click();
await page.waitForFunction(() => document.body.dataset.screen === "play", null, { timeout: 30000 });
await page.waitForTimeout(1500);
const a = await info(page);
console.log("bytes até jogar:", Math.round(bytes / 1024), "KB");
await page.screenshot({ path: "build/shots/3-play.png" });
await page.keyboard.down("d");
// sem GPU o Chromium headless roda a poucos quadros por segundo: espera o efeito, não um tempo fixo
await page.waitForFunction((x) => window.__mm.info()[2] > x + 60, a[2]);
await page.keyboard.up("d");
const b = await info(page);
await page.keyboard.press("Space");
await page.waitForFunction((y) => window.__mm.info()[3] < y - 20, b[3]);
await page.screenshot({ path: "build/shots/4-jump.png" });
await page.keyboard.press("Escape");
await page.waitForTimeout(150);
assert.ok(await page.locator("#pause").evaluate((d) => d.open));
const t0 = (await info(page))[20];
await page.waitForTimeout(400);
assert.equal((await info(page))[20], t0, "pausado não gasta simulação");
await page.screenshot({ path: "build/shots/5-pause.png" });
await page.getByRole("button", { name: "Continuar" }).click();
await page.waitForTimeout(300);
assert.ok((await info(page))[20] > t0);
await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Menu" }).click();
await page.waitForFunction(() => document.body.dataset.screen === "title");
await page.close();

const ctx = await browser.newContext({ ...devices["Pixel 7 landscape"] });
const m = await ctx.newPage();
watch(m);
await m.goto(`${srv.url}/?debug`);
await m.getByRole("button", { name: "Iniciar" }).tap();
await m.waitForFunction(() => document.body.dataset.screen === "play", null, { timeout: 30000 });
await m.waitForTimeout(800);
await m.screenshot({ path: "build/shots/6-mobile.png" });
const r = await m.locator('[data-in="2"]').boundingBox();
const x0 = (await info(m))[2];
const c2 = await ctx.newCDPSession(m);
const pt = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
await c2.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
await m.waitForFunction((x) => window.__mm.info()[2] > x + 40, x0);
await c2.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
await m.setViewportSize({ width: 412, height: 839 });
await m.waitForTimeout(500);
await m.screenshot({ path: "build/shots/7-portrait.png" });
await ctx.close();
await browser.close();
srv.close();
assert.deepEqual(errors, []);
console.log("e2e ok");
