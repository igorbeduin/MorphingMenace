// Reproduz build/run.json (test/playthrough.mjs) no navegador e tira prints em momentos-chave.
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { serve } from "../tools/serve.mjs";

const run = JSON.parse(readFileSync("build/run.json", "utf8"));
const srv = process.argv[2] ? { url: process.argv[2], close() {} } : await serve();
mkdirSync("build/shots", { recursive: true });
const b = await chromium.launch({
  channel: "chromium",
  args: ["--ignore-gpu-blocklist", "--use-gl=angle", "--use-angle=gl-egl"],
});
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on("pageerror", (e) => console.log("ERRO", e));
await p.goto(`${srv.url}/?debug`);
await p.getByRole("button", { name: "Iniciar" }).click();
await p.waitForFunction(() => document.body.dataset.screen === "play", null, { timeout: 30000 });
await p.evaluate(() => {
  const c = window.__mm.core();
  window.__real = c;
  window.requestAnimationFrame = () => 0; // congela o laço; o replay manda
});
await p.waitForTimeout(300);
await p.evaluate(() => {
  window.__real.init(1024);
  window.__real.set_view(1067);
});
const marks = [0.06, 0.2, 0.33, 0.45, 0.55, 0.66, 0.75, 0.85, 0.97].map((f) =>
  Math.floor(run.keys.length * f),
);
let at = 0;
for (const [i, m] of marks.entries()) {
  await p.evaluate(
    async ({ run, from, to }) => {
      const c = window.__real,
        I = window.__mm.info();
      for (let k = from; k < to; k++) {
        const [h, pr] = run.acts[run.keys[k]];
        for (let j = 0; j < run.macro; j++) c.step(h, j ? 0 : pr);
      }
      c.render(1);
      await window.__mm.gfx().warm(I[0], I[1], 1067);
      const g = window.__mm.gfx();
      const inst = new Uint8Array(c.memory.buffer, c.inst_ptr(), 96 * 32);
      g.draw(I, inst, 1067);
      window.__png = document.getElementById("game").toDataURL("image/jpeg", 0.85);
    },
    { run, from: at, to: m },
  );
  at = m;
  const d = await p.evaluate(() => window.__png);
  (await import("node:fs")).writeFileSync(`build/shots/r${i}.jpg`, Buffer.from(d.split(",")[1], "base64"));
}
await b.close();
srv.close();
