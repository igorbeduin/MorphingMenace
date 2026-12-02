// Prova de que o jogo é zerável: busca uma sequência de teclas do começo à vitória, sem trapaça,
// usando a física real do WASM (estado copiado e restaurado pela memória).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { ABI } from "./abi.mjs";

const { I, T, FORM, ST } = ABI;

process.chdir(new URL("..", import.meta.url).pathname);
// sempre recompila: rodar sozinho depois de mudar core.cpp testava o binário velho (o cache do zig deixa barato)
execFileSync("tools/wasm.sh", ["build/core-test.wasm", "-DTESTING"], { stdio: "inherit" });
const { instance } = await WebAssembly.instantiate(readFileSync("build/core-test.wasm"), {});
const c = instance.exports;
c._initialize?.();
c.init(1024);
const mem = new Uint8Array(c.memory.buffer);
const info = new Float32Array(c.memory.buffer, c.info_ptr(), ABI.ABI.INFO_N);
const L = 1,
  R = 2,
  U = 4,
  D = 8,
  J = 16,
  A = 32,
  P = 64;
const MACRO = 12;

// só copia as páginas que o jogo altera
const base = mem.slice();
for (let i = 0; i < 600; i++) {
  c.step((i % 7) & 3, i % 5 === 0 ? 16 : 0);
  c.render(1);
}
let lo = mem.length,
  hi = 0;
for (let i = 0; i < mem.length; i++)
  if (mem[i] !== base[i]) {
    lo = Math.min(lo, i);
    hi = Math.max(hi, i);
  }
lo = Math.max(0, (lo - 4096) & ~255);
hi = Math.min(mem.length, hi + 16384);
mem.set(base);
const save = () => mem.slice(lo, hi);
const load = (s) => mem.set(s, lo);

function field(gx, gy, bw, bh) {
  const G = 16,
    W = 384,
    H = 256,
    s = new Uint8Array(W * H);
  const sol = (x, y) => c.t_solid(x >> 6, y >> 6);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const X = x * G,
        Y = y * G;
      let hit = 0;
      for (let yy = Y - bh + 2; yy <= Y - 2 && !hit; yy += 22)
        for (let xx = X - bw / 2 + 2; xx <= X + bw / 2 - 2 && !hit; xx += 16) hit = sol(xx, Math.max(0, yy));
      s[y * W + x] = hit;
    }
  const d = new Float32Array(W * H).fill(1e9),
    q = [];
  const st = (gy >> 4) * W + (gx >> 4);
  for (let dy = -3; dy <= 3; dy++)
    for (let dx = -3; dx <= 3; dx++) {
      const k = st + dy * W + dx;
      if (!s[k]) {
        d[k] = 0;
        q.push(k);
      }
    }
  for (let i = 0; i < q.length; i++) {
    const k = q[i],
      x = k % W;
    for (const [n, ok] of [
      [k - 1, x > 0],
      [k + 1, x < W - 1],
      [k - W, k >= W],
      [k + W, k < W * (H - 1)],
    ])
      if (ok && !s[n] && d[n] > d[k] + 1) {
        d[n] = d[k] + 1;
        q.push(n);
      }
  }
  return (x, y) => {
    let best = 1e9;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) best = Math.min(best, d[((y >> 4) + dy) * W + (x >> 4) + dx] ?? 1e9);
    return best;
  };
}
const keys = [];
const ACTS = [
  [R, 0],
  [L, 0],
  [R, J],
  [L, J],
  [R | J, 0],
  [L | J, 0],
  [0, 0],
  [0, J],
  [R, P],
  [L, P],
  [R | U, J],
  [L | U, J],
  [R | D, 0],
  [L | D, 0],
  [U, 0],
  [D, 0],
  [R, A],
  [L, A],
];

function search(name, score, done, limit = 250000) {
  c.render(1);
  const heap = [{ s: save(), f: score(), g: 0, path: null }];
  const seen = new Set();
  let n = 0;
  const push = (e) => {
    heap.push(e);
    let i = heap.length - 1;
    while (i) {
      const p = (i - 1) >> 1;
      if (heap[p].f <= heap[i].f) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const r = heap[0],
      l = heap.pop();
    if (heap.length) {
      heap[0] = l;
      let i = 0;
      for (;;) {
        let m = i;
        for (const k of [2 * i + 1, 2 * i + 2]) if (k < heap.length && heap[k].f < heap[m].f) m = k;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return r;
  };
  let best = 1e9;
  while (heap.length && n < limit) {
    const cur = pop();
    for (let a = 0; a < ACTS.length; a++) {
      load(cur.s);
      let st = 0;
      for (let i = 0; i < MACRO && !st; i++) st = c.step(ACTS[a][0], i ? 0 : ACTS[a][1]);
      c.render(1);
      n++;
      const path = { a, p: cur.path };
      if (done(st)) {
        const out = [];
        for (let p = path; p; p = p.p) out.unshift(p.a);
        keys.push(...out);
        console.log(
          `${name}: ok em ${((out.length * MACRO) / 120).toFixed(1)} s de jogo, vida ${info[I.HP]}, ${n} estados`,
        );
        return;
      }
      if (st) continue;
      const f0 = score();
      if (f0 >= 1e8) continue;
      const key = `${info[I.X] >> 4},${info[I.Y] >> 4},${info[I.FORM]},${Math.sign(info[I.VY]) * Math.min(3, Math.abs(info[I.VY]) >> 8)},${info[I.HP] >> 4},${Math.max(0, Math.ceil(info[I.HATCH] * 10))},${info[I.CORES]},${extra()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (f0 < best) best = f0;
      push({ s: save(), f: f0 + cur.g * 0.15, g: cur.g + 1, path });
    }
  }
  throw new Error(`${name}: sem solução em ${n} estados (melhor ${best})`);
}
let extra = () => 0;
const dead = [5280, 2990];
const F1 = field(dead[0], dead[1], 36, 50);
search(
  "1. da superfície até os corpos perto da hivemind",
  () => (info[I.HP] < 30 ? 1e9 : F1(info[I.X], info[I.Y])),
  () => info[I.FORM] === FORM.ADULT && info[I.X] > 4900 && info[I.HP] >= 30,
);
const coreHp = () => c.t_ent(T.CORE, 0, 2) + (c.t_ents(T.CORE) > 1 ? c.t_ent(T.CORE, 1, 2) : 0);
extra = () => coreHp() / 10;
const F2 = field(4000, 3000, 36, 50);
search(
  "2. destruir os núcleos",
  () => {
    if (info[I.FORM] !== FORM.ADULT || info[I.HP] < 10) return 1e9;
    const n = c.t_ents(T.CORE);
    let d = 1e9;
    for (let i = 0; i < n; i++)
      d = Math.min(
        d,
        Math.abs(c.t_ent(T.CORE, i, 0) - info[I.X]) + Math.abs(c.t_ent(T.CORE, i, 1) - info[I.Y]) * 0.3,
      );
    return Math.min(F2(info[I.X], info[I.Y]), 400) + (n ? coreHp() * 6 + d / 8 : 0);
  },
  () => c.t_ents(T.CORE) === 0 && info[I.HP] > 0,
);
extra = () => 0;
const abs0 = info[I.ABSORBS];
const bx = c.t_ent(T.BOSS, 0, 0),
  by = c.t_ent(T.BOSS, 0, 1);
search(
  "3. absorver a hivemind",
  () => Math.hypot(info[I.X] - bx, info[I.Y] - by) / 10,
  () => info[I.ABSORBS] > abs0 && Math.hypot(info[I.X] - bx, info[I.Y] - by) < 160,
);
let st = 0;
for (let i = 0; i < 240 && !st; i++) st = c.step(0, 0);
if (st !== ST.WON) throw new Error("absorveu mas não venceu");
c.render(1);
console.log(`vitória em ${(info[I.TIME]).toFixed(0)} s de jogo`);
writeFileSync("build/run.json", JSON.stringify({ macro: MACRO, acts: ACTS, keys }));
