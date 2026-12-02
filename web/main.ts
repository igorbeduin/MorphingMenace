import { ABI, FORM, I, ST } from "./abi";
import { Sound } from "./audio";
import { fit } from "./fit";
import { Renderer } from "./gl";
import { Governor } from "./governor";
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
let running = false;
const gov = new Governor(); // escala da resolução interna (ver governor.ts)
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
    info = new Float32Array(core.memory.buffer, core.info_ptr(), ABI.INFO_N);
    inst = new Uint8Array(core.memory.buffer, core.inst_ptr(), ABI.INST_MAX * ABI.INST_BYTES);
    sfx = new Uint8Array(core.memory.buffer, core.sfx_ptr(), ABI.SFX_MAX);
    core.init(viewW);
    core.render(1);
    await gfx.warm(info[I.CAM_X]!, info[I.CAM_Y]!, viewW);
    void gfx.load(["stars.webp", "minimap.webp"]);
  })();
  return ready;
}

// ------------------------------------------------------------------ layout
function layout() {
  const f = fit(stage.clientWidth, stage.clientHeight, devicePixelRatio, gov.scale);
  if (!f) return;
  const { cssW, cssH } = f;
  viewW = f.viewW;
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  // O botão de pausa fica no topo, logo à esquerda do minimapa (que o núcleo desenha em
  // x = viewW - ABI.MM_RIGHT): longe do Pular e sem cobrir o mapa em tela estreita.
  const r = canvas.getBoundingClientRect();
  const k = cssW / viewW;
  document.documentElement.style.setProperty("--pause-x", `${r.left + (viewW - ABI.MM_RIGHT) * k - 52}px`);
  document.documentElement.style.setProperty("--pause-y", `${r.top + ABI.MM_TOP * k}px`);
  document.documentElement.style.setProperty("--canvas-bottom", `${r.bottom}px`);
  gfx?.resize(f.w, f.h);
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
let fps = 0;
let stepMs = 0;
let drawMs = 0;
function frameOnce() {
  core.render(1);
  gfx.draw(info, inst, viewW);
}
function loop(now: number) {
  raf = requestAnimationFrame(loop);
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); // o 1º rAF pode vir antes de `last`
  last = now;
  acc += dt;
  if (gov.tick(dt)) layout();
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
  sound.music(info[I.MUSIC]!, dt);
  touchForm(info[I.FORM]!);
  lifeFx(info[I.HP]!);
  reachFx(info[I.REACH]! > 0);
  tips();
  if (DEBUG) {
    stepMs = stepMs * 0.95 + (t1 - t0) * 0.05;
    drawMs = drawMs * 0.95 + (performance.now() - t1) * 0.05;
    fps = fps * 0.95 + (dt > 0 ? 0.05 / dt : 0);
    $("dbg").textContent =
      `${fps.toFixed(0)} fps · sim ${stepMs.toFixed(3)} ms · desenho ${drawMs.toFixed(3)} ms · ${gfx.drawCalls} draws · ${canvas.width}×${canvas.height} · x ${info[I.X]!.toFixed(0)} y ${info[I.Y]!.toFixed(0)}`;
  }
  if (st) end(st === ST.WON);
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
  // a tela de jogo muda o alinhamento do canvas (em pé ele sobe): recalcula o que depende dele
  if (s === "play") layout();
  // dica de partida não passa para outra tela (a de "hivemind aberta" ficava por cima do fim)
  else {
    clearTimeout(hintT);
    queue.length = 0;
    hintEl.classList.remove("on");
  }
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
  lastHp = 100;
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
const BEST = "mm.best"; // melhor tempo de vitória, em segundos
// Com cookies bloqueados o armazenamento lança erro: o recorde só não fica lembrado
function best() {
  try {
    return Number(localStorage.getItem(BEST)) || 0;
  } catch {
    return 0;
  }
}
function saveBest(t: number) {
  try {
    localStorage.setItem(BEST, String(t));
  } catch {
    // sem armazenamento
  }
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
function end(win: boolean) {
  stop();
  endAt = performance.now();
  endArmed = false;
  const t = Math.floor(info[I.TIME]!);
  const sub = $("end-sub");
  sub.textContent = `Tempo ${clock(t)} · `;
  if (win) {
    const b = best();
    if (!b || t < b) {
      saveBest(t);
      const rec = document.createElement("span");
      rec.className = "rec";
      rec.textContent = "Novo recorde!";
      sub.append(rec);
    } else sub.append(`Recorde ${clock(b)}`);
  } else {
    const max = info[I.CORES_MAX]!;
    sub.textContent = `Núcleos destruídos ${max - info[I.CORES]!} de ${max} · Tempo ${clock(t)}`;
  }
  $("end-stats").textContent =
    `${count(info[I.ABSORBS]!, "absorção", "absorções")} · ${count(info[I.HITS]!, "golpe levado", "golpes levados")}`;
  const img = $<HTMLImageElement>("end-img");
  img.src = M.files[win ? "win.webp" : "lose.webp"]!;
  // a arte da derrota já traz o título escrito: nela o h2 fica só para leitor de tela e o alt, vazio
  img.alt = win ? "A criatura domina a hivemind" : "";
  $("end").classList.toggle("baked", !win);
  $("end-title").textContent = win ? "A hivemind é sua" : "O experimento falhou";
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
// Teclado em três ouvintes, nesta ordem: este (captura, antes de tudo), o do Input (partida) e o
// de atalhos no fim do arquivo. Os testes do e2e cobrem Esc segurado e Espaço segurado na morte.
addEventListener(
  "keydown",
  (e) => {
    // Esc segurado: a repetição fechava o diálogo de pausa que a primeira acabou de abrir
    if (e.code === "Escape" && e.repeat && pauseDlg.open) e.preventDefault();
    // tecla apertada depois da tela de fim aparecer: só ela pode recomeçar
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
type Lockable = { lock?: (o: string) => Promise<void> };
const full = () => {
  if (document.fullscreenElement) void document.exitFullscreen();
  else
    void document.documentElement
      .requestFullscreen?.()
      // no Android, em tela cheia dá para travar a tela deitada
      .then(() => (window.screen.orientation as unknown as Lockable).lock?.("landscape"))
      .catch(() => {});
};
for (const b of document.querySelectorAll<HTMLElement>('[data-act="full"]')) {
  b.addEventListener("click", full);
  b.hidden = !document.fullscreenEnabled; // no iPhone não existe: o botão não fazia nada
}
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
// Cada dica aparece uma vez por partida, na primeira vez que a situação acontece. Pares
// [teclado, toque]; são constantes do código, então innerHTML não recebe nada de fora.
const TIPS = {
  adult: [
    "Forma de ataque: <kbd>O</kbd> ataca · <kbd>P</kbd> volta à forma inicial",
    "Forma de ataque: Atacar bate · Absorver volta à forma inicial",
  ],
  fish: [
    "Forma aquática: <kbd>W</kbd> <kbd>S</kbd> nadam · <kbd>P</kbd> volta à forma inicial",
    "Forma aquática: ▲ ▼ nadam · Absorver volta à forma inicial",
  ],
  water: ["A água machuca a forma inicial: absorva um peixe", ""],
  infl: ["A influência está acabando: logo você volta à forma inicial", ""],
  core: ["Um núcleo caiu. Falta o outro", ""],
  open: [
    "A hivemind está aberta: chegue perto e absorva com <kbd>P</kbd>",
    "A hivemind está aberta: chegue perto e absorva",
  ],
} as const;
type Tip = keyof typeof TIPS;
const hintEl = $("hint");
const introHtml = hintEl.innerHTML;
let shown = new Set<Tip>();
const queue: Tip[] = [];
let hintT = 0;
let tipOn = false; // uma dica de situação na tela (a de abertura pode ser trocada)
function showHint(html: string, ms: number, isTip: boolean) {
  hintEl.innerHTML = html;
  hintEl.classList.add("on");
  tipOn = isTip;
  clearTimeout(hintT);
  hintT = window.setTimeout(() => {
    hintEl.classList.remove("on");
    tipOn = false;
    const next = queue.shift();
    if (next) hintT = window.setTimeout(() => tip(next), 500);
  }, ms);
}
function hint() {
  shown = new Set();
  queue.length = 0;
  showHint(introHtml, 9000, false);
}
function tip(t: Tip) {
  if (tipOn) {
    queue.push(t);
    return;
  }
  const [kb, touch] = TIPS[t];
  showHint(document.body.classList.contains("touch") && touch ? touch : kb, 6000, true);
}
function want(t: Tip) {
  if (shown.has(t)) return;
  shown.add(t);
  tip(t);
}
function tips() {
  const form = info[I.FORM]!;
  if (form === FORM.ADULT) want("adult");
  else if (form === FORM.FISH) want("fish");
  if (form === FORM.BABY && info[I.WET]) want("water");
  if (form !== FORM.BABY && info[I.INFL]! > 0 && info[I.INFL]! < ABI.INFL_MAX / 4) want("infl");
  if (info[I.CORES] === 1) want("core");
  if (info[I.CORES] === 0) want("open");
}

// Dano e vida baixa: vinheta vermelha por cima do jogo e vibração curta no toque
const vig = $("vig");
let lastHp = 100;
let low = false;
let vigT = 0;
function lifeFx(hp: number) {
  if (hp < lastHp) {
    vig.classList.add("hit");
    clearTimeout(vigT);
    vigT = window.setTimeout(() => vig.classList.remove("hit"), 140);
    if (document.body.classList.contains("touch")) navigator.vibrate?.(30);
  }
  lastHp = hp;
  const l = hp > 0 && hp < 34;
  if (l !== low) {
    low = l;
    vig.classList.toggle("low", l);
  }
}
// No toque, o botão Absorver acende quando há corpo ao alcance (a seta no jogo diz qual)
const absBtn = document.querySelector<HTMLElement>('#touch [data-in="absorb"]')!;
let reachOn = false;
function reachFx(on: boolean) {
  if (on === reachOn) return;
  reachOn = on;
  absBtn.classList.toggle("ready", on);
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
      perf: () => ({ fps, stepMs, drawMs, scale: gov.scale }),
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
