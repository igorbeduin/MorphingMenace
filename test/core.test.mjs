import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ABI } from "./abi.mjs";
import { check } from "./golden.mjs";

process.chdir(new URL("..", import.meta.url).pathname);
execFileSync("tools/wasm.sh", ["build/core-test.wasm", "-DTESTING"], { stdio: "inherit" });
const mod = await WebAssembly.compile(readFileSync("build/core-test.wasm"));
const { IN, T, I, FORM, PS, ST, ABI: SIZE } = ABI;

async function game() {
  const { exports: c } = await WebAssembly.instantiate(mod, {});
  c._initialize?.();
  c.init(1024);
  const info = new Float32Array(c.memory.buffer, c.info_ptr(), SIZE.INFO_N);
  const g = {
    c,
    info,
    run(n, held = 0, pressed = 0) {
      let st = 0;
      for (let i = 0; i < n; i++) {
        st = c.step(held, i === 0 ? pressed : 0);
        if (st) break;
      }
      c.render(1);
      return st;
    },
    get x() {
      return info[I.X];
    },
    get y() {
      return info[I.Y];
    },
    get hp() {
      return info[I.HP];
    },
    get form() {
      return info[I.FORM];
    },
  };
  g.run(60);
  return g;
}

function jumpHeight(g) {
  const y0 = g.y;
  let min = y0;
  g.run(1, 0, IN.JUMP);
  for (let i = 0; i < 200; i++) {
    g.run(1);
    min = Math.min(min, g.y);
  }
  return y0 - min;
}

test("começa no chão, com vida e influência cheias", async () => {
  const g = await game();
  assert.equal(g.y, 1088);
  assert.equal(g.hp, 100);
  assert.equal(g.info[I.GROUND], 1);
});

test("pulo alcança as plataformas (3 células) e é igual na segunda partida", async () => {
  const g = await game();
  g.c.t_put(850, 1088, FORM.BABY);
  g.run(60);
  const h1 = jumpHeight(g);
  assert.ok(h1 > 200 && h1 < 280, `pulo ${h1}`);
  g.c.init(1024);
  g.c.t_put(850, 1088, FORM.BABY);
  g.run(60);
  assert.ok(Math.abs(jumpHeight(g) - h1) < 0.5, "bug do original: pulo menor na segunda partida");
});

test("absorver um corpo vira a forma de ataque; P volta à inicial", async () => {
  const g = await game();
  const dx = g.c.t_ent(T.DEAD, 0, 0);
  const dy = g.c.t_ent(T.DEAD, 0, 1);
  g.c.t_put(dx - 110, dy, FORM.BABY);
  g.run(60);
  const n = g.c.t_ents(T.DEAD);
  g.run(1, IN.RIGHT, 0);
  g.run(90, 0, IN.ABSORB);
  assert.equal(g.form, FORM.ADULT);
  assert.equal(g.c.t_ents(T.DEAD), n - 1);
  g.run(180);
  g.run(1, 0, IN.ABSORB);
  assert.equal(g.form, FORM.BABY);
});

test("água machuca a forma inicial e não a aquática", async () => {
  const g = await game();
  g.c.t_put(3000, 1700, FORM.BABY);
  g.run(240);
  assert.ok(g.hp <= 70 && g.hp > 0, `hp ${g.hp}`);
  const f = await game();
  f.c.t_put(3000, 1700, FORM.FISH);
  f.run(240);
  assert.equal(f.hp, 100);
  const x = f.x;
  const y = f.y;
  f.run(60, IN.LEFT | IN.UP);
  assert.ok(f.x < x - 80 && f.y < y - 80, "nada em todas as direções");
});

test("dá para sair da água pela margem", async () => {
  for (const form of [0, 2]) {
    const g = await game();
    g.c.t_put(3090, 1230, form);
    let out = false;
    for (let i = 0; i < 40 && !out; i++) {
      g.run(1, IN.RIGHT | IN.UP, IN.JUMP);
      g.run(20, IN.RIGHT | IN.UP);
      out = g.x > 3160 && g.y <= 1152.5;
    }
    assert.ok(out, `forma ${form} presa em ${g.x},${g.y}`);
  }
});

test("influência acaba e devolve a forma inicial", async () => {
  const g = await game();
  g.c.t_put(700, 1088, FORM.ADULT);
  g.run(120);
  assert.ok(g.info[I.INFL] < 100000);
  let n = 0;
  while (g.form !== 0 && n++ < 120 * 420) g.run(1);
  assert.equal(g.form, FORM.BABY);
  assert.ok(g.info[I.INFL] < 5, `influência ${g.info[I.INFL]}`);
});

test("com a influência zerada ainda dá para absorver de novo (o jogo não trava)", async () => {
  const g = await game();
  g.c.t_put(700, 1088, FORM.ADULT);
  g.run(120 * 420);
  assert.equal(g.form, FORM.BABY);
  const dx = g.c.t_ent(T.DEAD, 0, 0);
  const dy = g.c.t_ent(T.DEAD, 0, 1);
  g.c.t_put(dx - 110, dy, FORM.BABY);
  g.run(120);
  assert.ok(g.info[I.INFL] > 0, "influência volta na forma inicial");
  g.run(1, IN.RIGHT, 0);
  g.run(90, 0, IN.ABSORB);
  assert.equal(g.form, FORM.ADULT, "absorveu o corpo");
});

test("escalar a parede com botes não leva para fora do mapa", async () => {
  // reprodução da revisão: segurar ◀ na parede e dar bote a cada 49 passos
  for (const every of [49, 50, 52]) {
    const g = await game();
    let st = 0;
    for (let i = 0; i < 120 * 40 && !st; i++) {
      g.c.t_hp(100);
      st = g.c.step(IN.LEFT, i % every === 0 ? IN.ABSORB : 0);
    }
    g.run(120 * 5);
    g.c.render(1);
    assert.ok(g.x > 192 && g.y < 3968 && g.y > -64, `bote a cada ${every}: saiu para ${g.x},${g.y}`);
  }
});

test("empurrão maior que uma célula não deixa o corpo dentro da rocha", async () => {
  // posições achadas na revisão: inimigo de 64 px empurrado 65 px contra um canto
  const g = await game();
  let bad = 0;
  for (let ty = 2; ty < 62; ty++)
    for (let tx = 3; tx < 89; tx++)
      for (const dx of [65, -65]) {
        const cx = tx * 64 + 32;
        const by = (ty + 1) * 64;
        if (g.c.t_solid(tx, ty)) continue; // começa dentro da rocha: não conta
        bad += g.c.t_movex(cx, by, 64, 64, dx);
      }
  assert.equal(bad, 0);
});

test("vista com tamanho inválido não estraga a câmera", async () => {
  const g = await game();
  g.c.set_view(Number.NaN);
  g.c.set_view(Number.POSITIVE_INFINITY);
  g.run(120);
  assert.ok(
    Number.isFinite(g.info[I.CAM_X]) && Number.isFinite(g.info[I.CAM_Y]),
    `câmera ${g.info[I.CAM_X]},${g.info[I.CAM_Y]}`,
  );
  const ref = await game();
  ref.run(120);
  assert.equal(g.info[I.NINST], ref.info[I.NINST], "desenha as mesmas instâncias que uma partida normal");
});

test("o ponto do minimapa fica dentro da moldura", async () => {
  const g = await game();
  for (const [x, y] of [
    [210, 200],
    [5900, 200],
    [210, 3900],
    [5900, 3900],
  ]) {
    g.c.t_put(x, y, FORM.BABY);
    g.run(1);
    const inst = new DataView(g.c.memory.buffer, g.c.inst_ptr(), 96 * 32);
    const k = g.info[I.NPRE]; // primeira instância depois de nPre é o ponto
    const dx = inst.getFloat32(k * 32, true);
    const dy = inst.getFloat32(k * 32 + 4, true);
    const [mx, my, mw, mh] = [g.info[I.MM_X], g.info[I.MM_Y], g.info[I.MM_W], g.info[I.MM_H]];
    assert.ok(
      dx >= mx && dx <= mx + mw && dy >= my && dy <= my + mh,
      `ponto ${dx},${dy} com o jogador em ${x},${y}`,
    );
  }
});

test("dano da água mostra a animação de dor", async () => {
  const g = await game();
  g.c.t_put(3000, 1700, FORM.BABY);
  let hurt = false;
  for (let i = 0; i < 120 && !hurt; i++) {
    g.run(1);
    hurt = g.info[I.PSTATE] === PS.HURT;
  }
  assert.ok(hurt, "estado P_HURT visível depois do dano da água");
});

test("inimigo persegue e bate; jogador morre e a partida termina em derrota", async () => {
  const g = await game();
  g.c.t_put(g.c.t_ent(T.ENTO1, 0, 0) - 150, g.c.t_ent(T.ENTO1, 0, 1), FORM.BABY);
  assert.equal(g.run(120 * 60), ST.LOST);
  assert.equal(g.hp, 0);
});

test("três golpes matam o inimigo", async () => {
  const g = await game();
  for (let k = 0; k < 3; k++) {
    g.c.t_put(g.c.t_ent(T.ENTO1, 1, 0) - 45, g.c.t_ent(T.ENTO1, 1, 1), FORM.ADULT);
    g.run(1, IN.RIGHT);
    g.run(30, 0, IN.ATTACK);
  }
  assert.equal(g.c.t_ents(T.ENTO1), 1);
});

test("final: o boss só é absorvível depois dos dois núcleos", async () => {
  const g = await game();
  const bx = g.c.t_ent(T.BOSS, 0, 0);
  const by = g.c.t_ent(T.BOSS, 0, 1);
  const bote = () => {
    g.c.t_put(bx - 90, by + 60, FORM.BABY);
    g.c.t_hp(100);
    g.run(1, IN.RIGHT);
    return g.run(400, 0, IN.ABSORB);
  };
  assert.equal(bote(), 0);
  for (let i = 0; i < 24 && g.c.t_ents(T.CORE); i++) {
    g.c.t_put(g.c.t_ent(T.CORE, 0, 0) - 25, g.c.t_ent(T.CORE, 0, 1) + 20, FORM.ADULT);
    g.c.t_hp(100);
    g.run(1, IN.RIGHT);
    g.run(30, 0, IN.ATTACK);
  }
  assert.equal(g.c.t_ents(T.CORE), 0);
  assert.equal(bote(), 2);
});

test("a hivemind atira ácido em quem entra na caverna", async () => {
  const g = await game();
  g.c.t_put(4450, 3000, FORM.BABY);
  g.run(60);
  g.run(120 * 2);
  assert.ok(g.c.t_ents(T.ACID) >= 1 || g.hp < 100);
});

test("entrada aleatória nunca põe o jogador dentro da rocha", async () => {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const spots = [
    [325, 1050],
    [2000, 900],
    [3000, 1700],
    [4700, 2000],
    [5300, 2900],
    [1400, 3000],
    [3488, 2300],
    [700, 1800],
  ];
  for (const [x, y] of spots)
    for (let form = 0; form < 3; form++) {
      const g = await game();
      g.c.t_put(x, y, form);
      assert.equal(g.c.t_inrock(), 0, `início ${x},${y} forma ${form}`);
      for (let i = 0; i < 1500; i++) {
        g.c.t_hp(100);
        if (g.run(8, (rnd() * 128) | 0, (rnd() * 128) | 0)) break;
        assert.equal(g.c.t_inrock(), 0, `em ${g.x},${g.y} forma ${g.form}`);
        assert.ok(Number.isFinite(g.x) && g.x > 0 && g.x < 6208 && g.y < 4100);
      }
    }
});

test("refatoração não muda o jogo: partida vencedora e lutas gravadas dão o mesmo hash", async () => {
  const { want, got } = await check(readFileSync("build/core-test.wasm"));
  assert.deepEqual(got.won, want.won, "a partida vencedora gravada terminou diferente");
  assert.equal(got.hash, want.hash, "mudou a simulação; se foi de propósito: node test/golden.mjs --update");
  assert.equal(got.draw, want.draw, "mudou o desenho; se foi de propósito: node test/golden.mjs --update");
});

test("seta de absorver: aparece sobre o corpo ao alcance do bote e some longe dele", async () => {
  const g = await game();
  const dx = g.c.t_ent(T.DEAD, 0, 0);
  const dy = g.c.t_ent(T.DEAD, 0, 1);
  g.c.t_put(dx - 600, dy, FORM.BABY);
  g.run(30);
  assert.equal(g.info[I.REACH], 0, "longe: nada ao alcance");
  const far = g.info[I.NINST];
  g.c.t_put(dx - 110, dy, FORM.BABY);
  g.run(30);
  assert.equal(g.info[I.REACH], 1, "perto: o corpo está ao alcance");
  assert.ok(g.info[I.NINST] >= far + 4, "a seta (2 traços com contorno) foi desenhada");
  // o inimigo vivo e inteiro não é absorvível: sem seta mesmo perto
  g.c.t_put(g.c.t_ent(T.ENTO1, 0, 0) - 120, g.c.t_ent(T.ENTO1, 0, 1), FORM.BABY);
  g.run(1);
  assert.equal(g.info[I.REACH], 0);
});

// ------------------------------------------------------------------ desenho
function insts(g) {
  const n = g.info[I.NINST];
  const dv = new DataView(g.c.memory.buffer, g.c.inst_ptr(), SIZE.INST_MAX * SIZE.INST_BYTES);
  return Array.from({ length: n }, (_, k) => ({
    x: dv.getFloat32(k * 32, true),
    y: dv.getFloat32(k * 32 + 4, true),
    w: dv.getFloat32(k * 32 + 8, true),
    h: dv.getFloat32(k * 32 + 12, true),
    u0: dv.getUint16(k * 32 + 16, true),
    u1: dv.getUint16(k * 32 + 20, true),
  }));
}

test("desenho: tudo o que vai para a GPU cabe no buffer e toca a tela", async () => {
  const g = await game();
  for (const [x, y, f] of [
    [325, 1088, FORM.BABY],
    [3000, 1700, FORM.FISH],
    [4000, 3000, FORM.ADULT],
    [5300, 2990, FORM.BABY],
  ]) {
    g.c.t_put(x, y, f);
    g.run(30);
    const list = insts(g);
    assert.ok(list.length <= SIZE.INST_MAX);
    const vw = 1024;
    for (const q of list) {
      const r = (q.w + q.h) / 2;
      assert.ok(
        q.x + r >= 0 && q.x - r <= vw && q.y + r >= 0 && q.y - r <= 600,
        `fora da tela: ${JSON.stringify(q)}`,
      );
    }
  }
});

test("desenho: o sprite do jogador vira para o lado em que ele anda", async () => {
  const g = await game();
  const me = () => {
    const px = g.info[I.X] - g.info[I.CAM_X];
    const py = g.info[I.Y] - g.info[I.CAM_Y] - 25;
    return insts(g)
      .slice(0, g.info[I.NPRE])
      .sort((a, b) => Math.hypot(a.x - px, a.y - py) - Math.hypot(b.x - px, b.y - py))[0];
  };
  g.run(30, IN.RIGHT);
  assert.ok(me().u0 < me().u1, "andando para a direita, sem espelhar");
  g.run(30, IN.LEFT);
  assert.ok(me().u0 > me().u1, "andando para a esquerda, espelhado");
});

test("desenho: caveira de vida some quando a vida acaba", async () => {
  const g = await game();
  const n = g.info[I.NPRE];
  g.c.t_hp(0);
  g.c.render(1);
  assert.ok(g.info[I.NPRE] < n, "sem a caveira, há menos instâncias antes do minimapa");
});
