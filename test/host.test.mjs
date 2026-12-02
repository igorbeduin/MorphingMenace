// Testes do host sem navegador: governador de resolução, cálculo do tamanho na tela e entrada
// (teclado e controle falsos). Os casos vêm dos bugs do navegador corrigidos em 02/12/2026.
import assert from "node:assert/strict";
import { test } from "node:test";
import { importTs } from "./ts.mjs";

const { Governor } = await importTs("web/governor.ts");
const { fit } = await importTs("web/fit.ts");
const { Input } = await importTs("web/input.ts");

// roda o governador por `secs` segundos; frame(scale, t) diz quanto dura um quadro
function drive(g, secs, frame, t0 = 0) {
  const changes = [];
  for (let t = t0; t < t0 + secs; ) {
    const dt = frame(g.scale, t);
    t += dt;
    const s = g.tick(dt);
    if (s) changes.push([t, s]);
  }
  return changes;
}

test("governador: a 60 fps não mexe na resolução", () => {
  const g = new Governor();
  assert.deepEqual(
    drive(g, 300, () => 1 / 60),
    [],
  );
  assert.equal(g.scale, 1);
});

test("governador: GPU no limite baixa a resolução e não fica piscando", () => {
  const g = new Governor();
  // o quadro fica mais barato com menos pixels: a escala 1 é lenta, 0,8 já dá conta
  const changes = drive(g, 600, (s) => 0.008 + 0.014 * s * s);
  assert.ok(g.scale < 1, `escala ${g.scale}`);
  // o bug antigo subia, ficava lento e descia de novo a cada ~12 s (50 trocas em 10 min)
  assert.ok(changes.length <= 12, `${changes.length} trocas em 10 min`);
  for (let i = 1; i < changes.length; i++)
    if (changes[i][1] === 1) assert.ok(changes[i][0] - changes[i - 1][0] >= 60, "voltou à escala lenta cedo");
});

test("governador: quando baixar não ajuda (CPU ocupada), devolve e espera um minuto", () => {
  const g = new Governor();
  const changes = drive(g, 100, () => 0.03);
  assert.ok(changes.length >= 2, "baixou e voltou");
  assert.ok(changes[0][1] < 1 && changes[1][1] === 1, JSON.stringify(changes));
  if (changes[2]) assert.ok(changes[2][0] - changes[1][0] >= 60, "tentou de novo antes de um minuto");
});

test("governador: a carga passou, a resolução volta a 1", () => {
  const g = new Governor();
  drive(g, 40, (s) => 0.008 + 0.014 * s * s);
  assert.ok(g.scale < 1);
  drive(g, 600, () => 1 / 60, 40);
  assert.equal(g.scale, 1);
});

test("layout: palco sem tamanho não calcula nada (antes dava NaN)", () => {
  assert.equal(fit(0, 720, 1, 1), null);
  assert.equal(fit(1280, 0, 1, 1), null);
});

test("layout: largura da vista entre 640 e 1400, canvas cabe no palco", () => {
  const cases = [
    [1280, 720, 1067],
    [3000, 600, 1400],
    [412, 839, 640],
    [863, 412, 1257],
  ];
  for (const [W, H, viewW] of cases) {
    const f = fit(W, H, 1, 1);
    assert.equal(f.viewW, viewW, `${W}x${H}`);
    assert.ok(f.cssW <= W + 0.01 && f.cssH <= H + 0.01, `${W}x${H} não cabe`);
    assert.ok(Math.abs(f.cssW / f.cssH - viewW / 600) < 1e-9, "proporção da vista");
  }
});

test("layout: resolução interna segue densidade e escala, até 2x a arte", () => {
  assert.equal(fit(1280, 720, 1, 1).h, 720);
  assert.equal(fit(1280, 720, 3, 1).h, 1200, "densidade 3 vale 2, e o teto é 1200");
  assert.equal(fit(1280, 720, 1, 0.6).h, 432);
  assert.equal(fit(1280, 720, 0, 1).h, 720, "sem devicePixelRatio conta 1");
});

// janela falsa: só o que o Input escuta
function fakeWindow() {
  const on = new EventTarget();
  const key = (type, code, repeat = false) =>
    on.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code, repeat }));
  return { on, key };
}
const IN = { LEFT: 1, RIGHT: 2, JUMP: 16 };

test("entrada: tecla segurada depois de pausa volta a andar sem virar aperto novo", () => {
  const w = fakeWindow();
  const inp = new Input(null, w.on, () => []);
  inp.enabled = true;
  w.key("keydown", "KeyD");
  assert.equal(inp.held(), IN.RIGHT);
  assert.equal(inp.take(), IN.RIGHT);
  inp.clear(); // pausa
  w.key("keydown", "KeyD", true); // a repetição de quem continuou segurando
  assert.equal(inp.held(), IN.RIGHT, "repetição marca como segurada");
  assert.equal(inp.take(), 0, "repetição não é aperto novo");
  w.key("keyup", "KeyD");
  assert.equal(inp.held(), 0);
});

test("entrada: com o jogo parado, teclas não contam", () => {
  const w = fakeWindow();
  const inp = new Input(null, w.on, () => []);
  w.key("keydown", "Space");
  assert.equal(inp.held(), 0);
  assert.equal(inp.take(), 0);
});

function pad(buttons = {}, axes = [0, 0]) {
  return { axes, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: !!buttons[i] })) };
}

test("controle: Start segurado pausa uma vez só", () => {
  let g = pad({ 9: true });
  const inp = new Input(null, new EventTarget(), () => [g]);
  inp.hasPad = true;
  let pauses = 0;
  inp.onPause = () => pauses++;
  for (let i = 0; i < 10; i++) inp.held();
  assert.equal(pauses, 1);
  g = pad();
  inp.held();
  g = pad({ 9: true });
  inp.held();
  assert.equal(pauses, 2, "soltar e apertar de novo pausa de novo");
});

test("controle: o A que despausou não vira pulo, mas segurar direita continua andando", () => {
  let g = pad({ 0: true, 15: true });
  const inp = new Input(null, new EventTarget(), () => [g]);
  inp.hasPad = true;
  inp.enabled = true;
  inp.clear(); // volta da pausa com A e direita apertados
  assert.equal(inp.held(), IN.JUMP | IN.RIGHT);
  assert.equal(inp.take(), 0, "nada de aperto novo");
  g = pad({ 15: true });
  inp.held();
  g = pad({ 0: true, 15: true });
  inp.held();
  assert.equal(inp.take(), IN.JUMP, "apertar A de novo pula");
});

test("controle no menu: botão que entrou apertado não confirma", () => {
  let g = pad({ 0: true });
  const inp = new Input(null, new EventTarget(), () => [g]);
  inp.pollMenu(true);
  assert.deepEqual(inp.pollMenu(), { ok: false, back: false });
  g = pad();
  inp.pollMenu();
  g = pad({ 0: true });
  assert.deepEqual(inp.pollMenu(), { ok: true, back: false });
});
