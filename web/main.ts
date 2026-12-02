import { Sound } from "./audio";
import { Renderer } from "./gl";
import { Input } from "./input";

interface Core {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  init(vw: number): void;
  set_view(vw: number): void;
  step(held: number, pressed: number): number;
  render(a: number): number;
  inst_ptr(): number;
  info_ptr(): number;
  sfx_ptr(): number;
  sfx_take(): number;
}

const M = __M__;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("game");
const stage = $("stage");
const input = new Input($("touch"));
const sound = new Sound();
const params = new URLSearchParams(location.search);
const DEBUG = params.has("debug");

const STEP = 1 / 120;
let core: Core;
let gfx: Renderer;
let info: Float32Array;
let inst: Uint8Array;
let sfx: Uint8Array;
let viewW = 1024;
let scale = 1;
let running = false;
let raf = 0;
let last = 0;
let acc = 0;
let screen: "title" | "loading" | "play" | "end" = "title";

// ------------------------------------------------------------------ carga
let ready: Promise<void> | null = null;
function prepare() {
  ready ??= (async () => {
    gfx = new Renderer(canvas);
    layout();
    const [w] = await Promise.all([
      WebAssembly.instantiateStreaming(fetch(M.files["core.wasm"]!), {}),
      gfx.load(["atlas.webp", "thumb.webp"]),
    ]);
    core = w.instance.exports as unknown as Core;
    core._initialize?.();
    info = new Float32Array(core.memory.buffer, core.info_ptr(), 32);
    inst = new Uint8Array(core.memory.buffer, core.inst_ptr(), 96 * 32);
    sfx = new Uint8Array(core.memory.buffer, core.sfx_ptr(), 32);
    core.init(viewW);
    core.render(1);
    await gfx.warm(info[0]!, info[1]!, viewW);
    void gfx.load(["stars.webp", "minimap.webp"]);
  })();
  return ready;
}

// ------------------------------------------------------------------ layout
function layout() {
  const W = stage.clientWidth;
  const H = stage.clientHeight;
  if (!W || !H) return; // janela minimizada ou iframe sem tamanho: 600 * W / H daria NaN
  viewW = Math.round(Math.min(1400, Math.max(640, (600 * W) / H)));
  const cssH = Math.min(H, (W * 600) / viewW);
  const cssW = (cssH * viewW) / 600;
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  const px = Math.min(devicePixelRatio || 1, 2) * scale;
  const h = Math.round(Math.min(cssH * px, 1200)); // a arte é 600 px de altura; acima de 2x não há detalhe a ganhar
  gfx?.resize(Math.round((h * viewW) / 600), h);
  core?.set_view(viewW);
}
// Mudar a janela para um monitor com outra densidade não muda o tamanho CSS, então o
// ResizeObserver não avisa; a media query de resolução avisa.
function watchDpr() {
  matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
    "change",
    () => {
      layout();
      watchDpr();
    },
    { once: true },
  );
}
watchDpr();
new ResizeObserver(() => {
  layout();
  if (!running && screen === "play" && core) frameOnce();
}).observe(stage);

// ------------------------------------------------------------------ laço
let avg = 1 / 60;
let since = 0;
let before = 0;
let wait = 0;
let from = 1; // escala de antes da última descida
let slow = 0; // escala que se mostrou lenta; não volta a ela enquanto `slowWait` > 0
let slowWait = 0;
let streak = 0; // quantas vezes seguidas a mesma escala se mostrou lenta
let fps = 0;
let stepMs = 0;
let drawMs = 0;
function rescale(v: number) {
  scale = v;
  since = 0;
  layout();
}
// Se os quadros atrasam, baixa a resolução interna. Se baixar não ajudou (o gargalo é outro: CPU
// ocupada, aba limitada, tela de 30 Hz), devolve e só tenta de novo um minuto depois.
function governor(dt: number) {
  avg += (dt - avg) * 0.03;
  since += dt;
  wait -= dt;
  slowWait -= dt;
  if (since < 2.5) return;
  if (before) {
    if (avg > before * 0.85) {
      wait = 60;
      before = 0;
      rescale(1);
    } else {
      // descer ajudou: a escala de antes era lenta demais
      before = 0;
      streak = slow === from ? streak + 1 : 1;
      slow = from;
      slowWait = Math.min(480, 60 * 2 ** (streak - 1)); // cada falha repetida dobra a espera
    }
  } else if (avg > 0.02 && scale > 0.6 && wait <= 0) {
    before = avg;
    from = scale;
    rescale(Math.max(0.6, scale * 0.8));
  } else if (avg < 0.0172 && scale < 1 && since > 10) {
    // Sobe quando sobra tempo, mas não volta para a escala que acabou de ser lenta antes de um
    // minuto: antes ele subia, ficava lento, descia de novo, e a imagem piscava a cada 12 s.
    const up = Math.min(1, scale * 1.25);
    if (up < slow - 1e-3 || slowWait <= 0) rescale(up);
  }
}
function frameOnce() {
  core.render(1);
  gfx.draw(info, inst, viewW);
}
function loop(now: number) {
  raf = requestAnimationFrame(loop);
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); // o 1º rAF pode vir antes de `last`
  last = now;
  acc += dt;
  governor(dt);
  const t0 = DEBUG ? performance.now() : 0;
  const held = input.held();
  let pressed = input.take();
  let st = 0;
  if (acc < STEP && pressed) acc = STEP;
  while (acc >= STEP) {
    st = core.step(held, pressed);
    pressed = 0;
    acc -= STEP;
  }
  const t1 = DEBUG ? performance.now() : 0;
  core.render(acc / STEP);
  gfx.draw(info, inst, viewW);
  const n = core.sfx_take();
  for (let i = 0; i < n; i++) sound.sfx(sfx[i]!);
  sound.music(info[18]!, dt);
  touchForm(info[6]!);
  if (DEBUG) {
    stepMs = stepMs * 0.95 + (t1 - t0) * 0.05;
    drawMs = drawMs * 0.95 + (performance.now() - t1) * 0.05;
    fps = fps * 0.95 + (dt > 0 ? 0.05 / dt : 0);
    $("dbg").textContent =
      `${fps.toFixed(0)} fps · sim ${stepMs.toFixed(3)} ms · desenho ${drawMs.toFixed(3)} ms · ${gfx.drawCalls} draws · ${canvas.width}×${canvas.height} · x ${info[2]!.toFixed(0)} y ${info[3]!.toFixed(0)}`;
  }
  if (st) end(st === 2);
}
function start() {
  if (running) return;
  running = true;
  input.enabled = true;
  input.clear();
  last = performance.now();
  acc = 0;
  raf = requestAnimationFrame(loop);
  sound.play();
}
function stop() {
  running = false;
  input.enabled = false;
  cancelAnimationFrame(raf);
  sound.pause();
}

// ------------------------------------------------------------------ telas
function show(s: typeof screen) {
  screen = s;
  document.body.dataset.screen = s;
  if (s === "title" || s === "end") menuPoll();
}
async function play() {
  sound.unlock();
  show("loading");
  try {
    await prepare();
  } catch (e) {
    ready = null;
    fail(e);
    return;
  }
  sound.reset();
  core.init(viewW);
  core.sfx_take();
  show("play");
  start();
  canvas.focus();
  hint();
  if (document.hidden) pause(); // trocou de aba durante a carga: espera pausado
}
function fail(e: unknown) {
  show("title");
  const gl = e instanceof Error && e.message === "webgl2";
  $("err").textContent = gl
    ? "Seu navegador está sem WebGL2. Ative a aceleração de hardware ou use outro navegador."
    : "Não deu para carregar o jogo. Confira a conexão e tente de novo.";
  console.error(e);
}
let endAt = 0;
function end(win: boolean) {
  stop();
  endAt = performance.now();
  endArmed = false;
  const t = Math.floor(info[20]!);
  const img = $<HTMLImageElement>("end-img");
  img.src = M.files[win ? "win.webp" : "lose.webp"]!;
  // a arte da derrota já traz o título escrito: nela o h2 fica só para leitor de tela e o alt, vazio
  img.alt = win ? "A criatura domina a hivemind" : "";
  $("end").classList.toggle("baked", !win);
  $("end-title").textContent = win ? "A hivemind é sua" : "O experimento falhou";
  $("end-sub").textContent = `Tempo ${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  show("end");
  $("again").focus();
}
const pauseDlg = $<HTMLDialogElement>("pause");
function pause() {
  if (screen !== "play" || !running) return;
  stop();
  pauseDlg.showModal();
  menuPoll();
}
// Esc segurado: a repetição da tecla fechava o diálogo que a primeira acabou de abrir
addEventListener(
  "keydown",
  (e) => {
    if (e.code === "Escape" && e.repeat && pauseDlg.open) e.preventDefault();
  },
  true,
);
pauseDlg.addEventListener("close", () => {
  const v = pauseDlg.returnValue;
  pauseDlg.returnValue = "";
  if (v === "menu") {
    sound.reset();
    show("title");
    $("play").focus();
  } else if (v === "restart") void play();
  else start();
});
for (const b of document.querySelectorAll<HTMLElement>("[data-dialog]"))
  b.addEventListener("click", () => $<HTMLDialogElement>(b.dataset.dialog!).showModal());
$("play").addEventListener("click", () => void play());
// Quem morre segurando Espaço solta a tecla já com o foco em "Jogar de novo": sem esta espera
// o botão disparava e a tela de fim nem aparecia.
// Só vale uma tecla ou um toque que começou depois da tela de fim (e passados 700 ms).
let endArmed = false;
const endSettled = () => endArmed && performance.now() - endAt > 700;
addEventListener(
  "keydown",
  (e) => {
    if (screen === "end" && !e.repeat) endArmed = true;
  },
  true,
);
addEventListener(
  "pointerdown",
  () => {
    if (screen === "end") endArmed = true;
  },
  true,
);
$("again").addEventListener("click", () => {
  if (endSettled()) void play();
});
$("to-menu").addEventListener("click", () => {
  show("title");
  $("play").focus();
});
$("btn-pause").addEventListener("click", pause);
// com um dedo segurando ◀ ou ▶, o toque de outro dedo não vira click no Chromium
$("btn-pause").addEventListener("pointerup", pause);
const full = () => {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => {});
};
for (const b of document.querySelectorAll('[data-act="full"]')) b.addEventListener("click", full);
const muteBtns = document.querySelectorAll<HTMLElement>('[data-act="mute"]');
const paintMute = () => {
  for (const b of muteBtns) {
    b.textContent = sound.muted ? "Som: desligado" : "Som: ligado";
    b.setAttribute("aria-pressed", String(sound.muted));
  }
};
for (const b of muteBtns)
  b.addEventListener("click", () => {
    sound.setMuted(!sound.muted);
    paintMute();
  });
paintMute();
input.onPause = pause;
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (screen === "play" && running) {
    if (e.code === "Escape") {
      e.preventDefault();
      pause();
    } else if (e.code === "KeyM") {
      sound.setMuted(!sound.muted);
      paintMute();
    } else if (e.code === "KeyF") full();
  } else if (
    (screen === "title" || (screen === "end" && endSettled())) &&
    e.code === "Space" &&
    !document.querySelector("dialog[open]")
  ) {
    if (document.activeElement instanceof HTMLButtonElement && document.activeElement.id !== "play") return;
    e.preventDefault();
    void play();
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pause();
});
// Fora da partida o laço do jogo para; um rAF leve lê o controle só enquanto há menu na tela.
let menuRaf = 0;
function menuPoll(arm = true) {
  cancelAnimationFrame(menuRaf);
  if (!input.hasPad || running) return;
  // ao entrar num menu, o botão que ainda está apertado (o Start que pausou) não conta
  if (arm) input.pollMenu(true);
  const { ok, back } = input.pollMenu();
  if (pauseDlg.open) {
    if (ok || back) pauseDlg.close("go");
  } else if (ok && (screen === "title" || (screen === "end" && performance.now() - endAt > 700))) {
    // no controle o aperto já é novo por construção (menuPoll ignora o que entrou apertado)
    void play();
    return;
  }
  menuRaf = requestAnimationFrame(() => menuPoll(false));
}
addEventListener("gamepadconnected", () => {
  input.hasPad = true;
  menuPoll();
});
canvas.addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  pause();
});
canvas.addEventListener("webglcontextrestored", () => {
  void gfx.restore();
});

// ------------------------------------------------------------------ dicas e toque
let hintT = 0;
function hint() {
  const el = $("hint");
  el.classList.add("on");
  clearTimeout(hintT);
  hintT = window.setTimeout(() => el.classList.remove("on"), 9000);
}
let lastForm = -1;
function touchForm(f: number) {
  if (f === lastForm) return;
  lastForm = f;
  document.body.dataset.form = ["baby", "adult", "fish"][f]!;
}
if (matchMedia("(pointer: coarse)").matches) document.body.classList.add("touch");
addEventListener("touchstart", () => document.body.classList.add("touch"), { once: true, passive: true });

// Depois que a tela inicial pintou, adianta o resto em segundo plano
show("title");
if (DEBUG) {
  $("dbg").hidden = false;
  Object.assign(window, {
    __mm: {
      info: () => info,
      core: () => core,
      gfx: () => gfx,
      perf: () => ({ fps, stepMs, drawMs, scale }),
    },
  });
}
const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200));
addEventListener("load", () =>
  idle(
    () =>
      void prepare().catch(() => {
        ready = null;
      }),
  ),
);
