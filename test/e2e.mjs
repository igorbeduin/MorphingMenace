// Abre o jogo num Chromium de verdade e confere carga, entrada, pausa, toque, controle, fim de
// partida e erros de console. Sem URL, monta o dist/ antes (nunca testa um build velho).
// Uso: node test/e2e.mjs [url] ; prints em build/shots/
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium, devices } from "playwright";
import { serve } from "../tools/serve.mjs";
import { ABI } from "./abi.mjs";

const { I, ST, PS } = ABI;
const ext = process.argv[2];
process.chdir(new URL("..", import.meta.url).pathname);
if (!ext) execFileSync("node", ["tools/build.mjs"], { stdio: "inherit" });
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
const screen = (page, s) =>
  page.waitForFunction((s) => document.body.dataset.screen === s, s, { timeout: 30000 });
const isOpen = (page, id) => page.locator(`#${id}`).evaluate((d) => d.open);
// o headless sem GPU roda a poucos quadros por segundo: espera N quadros do jogo, não um tempo fixo
const frames = (page, n) =>
  page.evaluate(
    (n) =>
      new Promise((r) => {
        let k = 0;
        const f = () => (++k >= n ? r() : requestAnimationFrame(f));
        requestAnimationFrame(f);
      }),
    n,
  );
// zera a vida do jogador direto na memória do núcleo (o hp é o int 100 logo antes da influência)
const kill = (page) =>
  page.evaluate(() => {
    const c = window.__mm.core();
    const f = new Float32Array(c.memory.buffer);
    const n = new Int32Array(c.memory.buffer);
    for (let i = 1; i < f.length; i++) if (f[i] === 100000 && n[i - 1] > 0 && n[i - 1] <= 100) n[i - 1] = 0;
  });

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
await page.getByRole("button", { name: "Créditos" }).click();
assert.ok(await isOpen(page, "credits"));
await page.screenshot({ path: "build/shots/2-credits.png" });
await page.locator("#credits").getByRole("button", { name: "Fechar" }).click();
await page.getByRole("button", { name: "Iniciar" }).click();
await screen(page, "play");
await frames(page, 10);
const a = await info(page);
console.log("bytes até jogar:", Math.round(bytes / 1024), "KB");
// orçamentos do AGENTS.md: até 1,2 MB baixados até jogar e até 6 draw calls
assert.ok(bytes <= 1.2 * 1024 * 1024, `baixou ${Math.round(bytes / 1024)} KB até jogar (orçamento 1229 KB)`);
const draws = await page.evaluate(() => window.__mm.gfx().drawCalls);
assert.ok(draws <= 6, `${draws} draw calls (orçamento 6)`);
await page.screenshot({ path: "build/shots/3-play.png" });
await page.keyboard.down("d");
await page.waitForFunction(([i, x]) => window.__mm.info()[i] > x + 60, [I.X, a[I.X]]);
await page.keyboard.up("d");
const b = await info(page);
await page.keyboard.press("Space");
await page.waitForFunction(([i, y]) => window.__mm.info()[i] < y - 20, [I.Y, b[I.Y]]);
await page.screenshot({ path: "build/shots/4-jump.png" });
// bote: P e K fazem o mesmo
for (const k of ["p", "k"]) {
  await page.waitForFunction(([i]) => window.__mm.info()[i] === 1, [I.GROUND]);
  await frames(page, 40); // espera o intervalo entre botes
  await page.keyboard.press(k);
  await page.waitForFunction(([i, s]) => window.__mm.info()[i] === s, [I.PSTATE, PS.ABSORB]);
}
// Esc abre a pausa; a repetição de Esc segurado não fecha o que a primeira abriu
await page.keyboard.down("Escape");
await page.waitForFunction(() => document.getElementById("pause").open);
await page.keyboard.down("Escape"); // tecla já apertada: o Chromium manda repeat = true
await page.keyboard.down("Escape");
await page.keyboard.up("Escape");
assert.ok(await isOpen(page, "pause"), "Esc segurado fechou a pausa");
const t0 = (await info(page))[I.TIME];
await page.waitForTimeout(400);
assert.equal((await info(page))[I.TIME], t0, "pausado não gasta simulação");
await page.screenshot({ path: "build/shots/5-pause.png" });
// os controles abrem por cima da pausa e, ao fechar, a pausa continua
await page.locator("#pause").getByRole("button", { name: "Controles" }).click();
assert.ok(await isOpen(page, "help"));
await page.keyboard.press("Escape");
await page.waitForFunction(() => !document.getElementById("help").open);
assert.ok(await isOpen(page, "pause"), "fechar os controles volta à pausa");
await page.getByRole("button", { name: "Continuar" }).click();
await page.waitForFunction(([i, t]) => window.__mm.info()[i] > t, [I.TIME, t0]);
await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Menu" }).click();
await screen(page, "title");

// Morrer segurando Espaço: a tela de fim fica (antes o Espaço solto virava "Jogar de novo")
await page.keyboard.press("Space");
await screen(page, "play");
await page.keyboard.down("Space");
await kill(page);
await screen(page, "end");
await page.waitForTimeout(900);
await page.keyboard.up("Space");
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => document.body.dataset.screen), "end", "Espaço da morte recomeçou");
assert.match(await page.locator("#end-sub").textContent(), /^Núcleos destruídos 0 de 2 · Tempo /);
await page.keyboard.press("Space"); // aperto novo, depois da tela de fim: agora recomeça
await screen(page, "play");
await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Menu" }).click();
await screen(page, "title");

// Vitória pelo gancho de teste: repete no núcleo do navegador a partida vencedora gravada
// (test/golden.json); o laço do jogo vê a vitória no quadro seguinte e mostra a tela de fim.
const golden = JSON.parse(readFileSync("test/golden.json", "utf8"));
async function win(p) {
  await p.getByRole("button", { name: "Iniciar" }).click();
  await screen(p, "play");
  await p.evaluate((g) => {
    const c = window.__mm.core();
    c.init(1024);
    let st = 0;
    for (const a of g.keys)
      for (let i = 0; i < g.macro && !st; i++) st = c.step(g.acts[a][0], i ? 0 : g.acts[a][1]);
    for (let i = 0; i < 240 && !st; i++) st = c.step(0, 0);
  }, golden);
  await screen(p, "end");
  return p.locator("#end-sub").textContent();
}
assert.equal(golden.won.status, ST.WON);
const secs = Math.floor(golden.won.time);
const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
assert.equal(await win(page), `Tempo ${clock} · Novo recorde!`);
assert.equal(await page.evaluate(() => localStorage.getItem("mm.best")), String(secs));
assert.match(await page.locator("#end-stats").textContent(), /^\d+ absorç(ão|ões) · \d+ golpes? levados?$/);
assert.ok(!(await page.locator("#hint.on").count()), "dica da partida por cima da tela de fim");
await page.screenshot({ path: "build/shots/8-win.png" });
await page.getByRole("button", { name: "Menu" }).click();
assert.equal(await win(page), `Tempo ${clock} · Recorde ${clock}`, "o mesmo tempo não é recorde novo");
await page.close();

// Armazenamento bloqueado (cookies desligados): o jogo carrega, vence e mostra o fim sem erro
const blocked = await browser.newPage({ viewport: { width: 1280, height: 720 } });
watch(blocked);
await blocked.addInitScript(() =>
  Object.defineProperty(window, "localStorage", {
    get() {
      throw new DOMException("bloqueado", "SecurityError");
    },
  }),
);
await blocked.goto(`${srv.url}/?debug`);
assert.equal(await win(blocked), `Tempo ${clock} · Novo recorde!`);
await blocked.close();

// Controle simulado: A começa, direcional anda, Start pausa e retoma
const gp = await browser.newPage({ viewport: { width: 1280, height: 720 } });
watch(gp);
await gp.addInitScript(() => {
  const pad = { id: "teste", index: 0, connected: true, axes: [0, 0], buttons: [] };
  for (let i = 0; i < 17; i++) pad.buttons.push({ pressed: false, value: 0 });
  window.__pad = pad;
  navigator.getGamepads = () => [pad];
});
const press = (i, on) =>
  gp.evaluate(
    ([i, on]) => {
      window.__pad.buttons[i].pressed = on;
    },
    [i, on],
  );
await gp.goto(`${srv.url}/?debug`);
await gp.evaluate(() =>
  dispatchEvent(Object.assign(new Event("gamepadconnected"), { gamepad: window.__pad })),
);
await gp.waitForFunction(() => document.readyState === "complete");
await press(0, true);
await frames(gp, 3);
await press(0, false);
await screen(gp, "play");
const gx = (await info(gp))[I.X];
await gp.evaluate(() => {
  window.__pad.axes[0] = 1;
});
await gp.waitForFunction(([i, x]) => window.__mm.info()[i] > x + 40, [I.X, gx]);
await gp.evaluate(() => {
  window.__pad.axes[0] = 0;
});
await press(9, true);
await gp.waitForFunction(() => document.getElementById("pause").open);
await frames(gp, 5); // Start segurado não pode despausar
assert.ok(await isOpen(gp, "pause"), "Start segurado fechou a pausa");
await press(9, false);
await frames(gp, 3);
await press(0, true); // A confirma "Continuar"
await gp.waitForFunction(() => !document.getElementById("pause").open);
await press(0, false);
await gp.close();

// Celular deitado: botões de toque, pausa longe dos polegares, Absorver aceso perto de um corpo
const ctx = await browser.newContext({ ...devices["Pixel 7 landscape"] });
const m = await ctx.newPage();
watch(m);
await m.goto(`${srv.url}/?debug`);
await m.getByRole("button", { name: "Iniciar" }).tap();
await screen(m, "play");
await frames(m, 10);
await m.screenshot({ path: "build/shots/6-mobile.png" });
// a pausa não pode ficar perto do Pular (embaixo dele, apertar Pular pausava o jogo)
const far = (a, b, gap) =>
  a.x + a.width + gap < b.x ||
  b.x + b.width + gap < a.x ||
  a.y + a.height + gap < b.y ||
  b.y + b.height + gap < a.y;
const pauseBox = await m.locator("#btn-pause").boundingBox();
for (const sel of ['[data-in="jump"]', '[data-in="absorb"]', '[data-in="right"]'])
  assert.ok(far(pauseBox, await m.locator(sel).boundingBox(), 40), `pausa perto de ${sel}`);
assert.equal(await m.locator('[data-in="absorb"].ready').count(), 0, "Absorver aceso longe de tudo");
const r = await m.locator('[data-in="right"]').boundingBox();
const x0 = (await info(m))[I.X];
const c2 = await ctx.newCDPSession(m);
const pt = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
await c2.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
await m.waitForFunction(([i, x]) => window.__mm.info()[i] > x + 40, [I.X, x0]);
await c2.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
// o primeiro corpo caído fica logo à direita do começo: a seta aparece e o botão acende
await m.waitForFunction(([i]) => window.__mm.info()[i] > 0, [I.REACH]);
await m.locator('[data-in="absorb"].ready').waitFor();
await m.screenshot({ path: "build/shots/6b-mobile-reach.png" });
await m.setViewportSize({ width: 412, height: 839 });
await m.waitForFunction(
  () =>
    getComputedStyle(document.getElementById("rotate")).display !== "none" ||
    document.getElementById("hint").classList.contains("on"),
);
await m.screenshot({ path: "build/shots/7-portrait.png" });
// em pé, a dica e o aviso de girar dividem o mesmo lugar: um de cada vez
assert.ok(
  !(await m.locator("#rotate").isVisible()) || !(await m.locator("#hint.on").count()),
  "dica e aviso juntos",
);
await m.evaluate(() => document.getElementById("hint").classList.remove("on"));
assert.ok(await m.locator("#rotate").isVisible(), "em pé, sem dica na tela, pede para girar o celular");
await ctx.close();
await browser.close();
srv.close();
assert.deepEqual(errors, []);
console.log("e2e ok");
