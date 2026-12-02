// Trava de comportamento do núcleo: repete a partida vencedora gravada e uma partida de teclas
// aleatórias (semente fixa) e compara um hash de tudo o que o host recebe (info, instâncias e sons)
// com test/golden.json. Refatoração tem que dar o mesmo hash. Mudança de jogo de propósito:
// rode com --update e explique no commit.
// Uso: node test/golden.mjs [--update]   (o test/core.test.mjs também chama)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const root = new URL("..", import.meta.url).pathname;
const FILE = `${root}test/golden.json`;

export async function trace(wasm, keys, macro, acts) {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const c = instance.exports;
  c._initialize?.();
  // dois hashes: simulação (estado e sons) e desenho (instâncias). Mudar só o desenho, como uma seta
  // nova, muda só o segundo, e isso prova que o jogo em si continua o mesmo.
  const h = createHash("sha256");
  const hd = createHash("sha256");
  const info = () => new Float32Array(c.memory.buffer, c.info_ptr(), 32);
  const snap = () => {
    const n = c.render(0.5);
    const f = new Float32Array(c.memory.buffer, c.info_ptr(), 28);
    // 8 e 9 são contagens de instâncias: desenho, não simulação
    h.update(new Uint8Array(new Float32Array([...f.slice(0, 8), ...f.slice(10)]).buffer));
    hd.update(new Uint8Array(c.memory.buffer, c.inst_ptr(), n * 32));
    const k = c.sfx_take();
    h.update(new Uint8Array(c.memory.buffer, c.sfx_ptr(), k));
  };
  // 1. a partida vencedora (test/playthrough.mjs)
  c.init(1024);
  let st = 0;
  let steps = 0;
  for (const a of keys) {
    for (let i = 0; i < macro && !st; i++, steps++) st = c.step(acts[a][0], i ? 0 : acts[a][1]);
    snap();
  }
  for (let i = 0; i < 240 && !st; i++, steps++) st = c.step(0, 0);
  snap();
  const won = { status: st, steps, time: info()[20] };
  // 2. teclas aleatórias, com vista mudando de largura
  c.init(1024);
  let s = 12345;
  const rnd = () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s >>> 16;
  };
  let held = 0;
  for (let i = 0; i < 30000; i++) {
    if (i % 24 === 0) held = rnd() & 127;
    const st2 = c.step(held, rnd() % 9 === 0 ? 1 << (rnd() % 7) : 0);
    if (i % 997 === 0) c.set_view(640 + (rnd() % 760));
    if (i % 30 === 0) snap();
    if (st2) c.init(1024);
  }
  snap();
  // 3. teclas aleatórias perto de cada coisa que a partida vencedora não toca: inimigos, núcleos,
  // água e corpos, em cada forma
  const spots = [
    [1, 0, 1],
    [1, 1, 1],
    [1, 0, 0],
    [5, 0, 1],
    [5, 1, 1],
    [3, 0, 2],
    [3, 2, 0],
    [2, 0, 0],
    [2, 3, 1],
    [4, 0, 0],
  ];
  for (const [type, k, form] of spots) {
    c.init(1024);
    const x = c.t_ent(type, k, 0);
    const y = c.t_ent(type, k, 1);
    c.t_put(x - 90, y, form);
    for (let i = 0; i < 4000; i++) {
      if (i % 20 === 0) held = rnd() & 127;
      if (c.step(held, rnd() % 6 === 0 ? 1 << (rnd() % 7) : 0)) break;
      if (i % 40 === 0) snap();
    }
    snap();
  }
  // 4. lutas roteirizadas: a forma de ataque bate até matar cada inimigo e cada núcleo
  for (const type of [1, 5]) {
    c.init(1024);
    for (let n = 0; n < 24; n++) {
      const x = c.t_ent(type, 0, 0);
      const y = c.t_ent(type, 0, 1);
      if (x < 0) break;
      c.t_put(x - 45, type === 5 ? y + 20 : y, 1);
      c.step(2, 0);
      for (let i = 0; i < 30; i++) c.step(0, i ? 0 : 32);
      snap();
    }
  }
  return { won, hash: h.digest("hex"), draw: hd.digest("hex") };
}

export async function check(wasm) {
  const g = JSON.parse(readFileSync(FILE, "utf8"));
  const t = await trace(wasm, g.keys, g.macro, g.acts);
  return { want: g, got: t };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.chdir(root);
  execFileSync("tools/wasm.sh", ["build/core-test.wasm", "-DTESTING"], { stdio: "inherit" });
  const wasm = readFileSync("build/core-test.wasm");
  if (process.argv.includes("--update")) {
    const run = existsSync(FILE)
      ? JSON.parse(readFileSync(FILE, "utf8"))
      : JSON.parse(readFileSync("build/run.json", "utf8"));
    const t = await trace(wasm, run.keys, run.macro, run.acts);
    if (t.won.status !== 2)
      throw new Error("a partida gravada não vence mais: rode node test/playthrough.mjs");
    writeFileSync(
      FILE,
      `${JSON.stringify({ macro: run.macro, acts: run.acts, keys: run.keys, won: t.won, hash: t.hash, draw: t.draw })}\n`,
    );
    console.log("golden atualizado", t.won, t.hash.slice(0, 12));
  } else {
    const { want, got } = await check(wasm);
    const same = got.hash === want.hash && JSON.stringify(got.won) === JSON.stringify(want.won);
    const drawn = got.draw === want.draw;
    console.log(
      `simulação ${same ? "igual" : `diferente ${JSON.stringify(got.won)}`} · desenho ${drawn ? "igual" : "diferente"}`,
    );
    process.exit(same && drawn ? 0 : 1);
  }
}
