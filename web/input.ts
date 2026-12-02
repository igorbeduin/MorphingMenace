import { IN, IN_BY_NAME } from "./abi";

const KEYS: Record<string, number> = {
  KeyA: IN.LEFT,
  ArrowLeft: IN.LEFT,
  KeyD: IN.RIGHT,
  ArrowRight: IN.RIGHT,
  KeyW: IN.UP,
  ArrowUp: IN.UP,
  KeyS: IN.DOWN,
  ArrowDown: IN.DOWN,
  Space: IN.JUMP,
  KeyO: IN.ATTACK,
  KeyJ: IN.ATTACK,
  KeyP: IN.ABSORB,
  KeyK: IN.ABSORB,
};

// Junta teclado, toque e gamepad em dois campos de bits. `pressed` acumula até ser consumido,
// então um toque mais curto que um quadro não se perde.
export class Input {
  private keys = 0;
  private touch = 0;
  private pad = 0;
  private edge = 0;
  enabled = false;
  onPause: () => void = () => {};

  // `on` e `pads` existem para o teste (test/host.test.mjs) trocar janela e controles por falsos
  constructor(
    root: HTMLElement | null,
    on: EventTarget = window,
    private pads: () => (Gamepad | null)[] = () => navigator.getGamepads?.() ?? [],
  ) {
    on.addEventListener("keydown", (ev) => {
      const e = ev as KeyboardEvent;
      if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
      const b = KEYS[e.code];
      if (!b) return;
      e.preventDefault();
      // a repetição também marca a tecla como segurada: depois de uma pausa, quem continuou
      // segurando volta a andar sem precisar soltar e apertar de novo
      this.keys |= b;
      if (!e.repeat) this.edge |= b;
    });
    on.addEventListener("keyup", (ev) => {
      const b = KEYS[(ev as KeyboardEvent).code];
      if (!b) return;
      // A e seta esquerda dividem o bit; soltar uma solta o bit, o que basta aqui
      this.keys &= ~b;
    });
    on.addEventListener("blur", () => this.clear());
    if (root) this.bindTouch(root);
  }

  private bindTouch(root: HTMLElement) {
    const held = new Map<number, number>();
    const at = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-in]");
      return el && root.contains(el) ? (IN_BY_NAME[el.dataset.in!] ?? 0) : 0;
    };
    const sync = () => {
      let v = 0;
      for (const b of held.values()) v |= b;
      this.edge |= v & ~this.touch;
      this.touch = v;
      for (const el of root.querySelectorAll<HTMLElement>("[data-in]"))
        el.classList.toggle("on", (v & (IN_BY_NAME[el.dataset.in!] ?? 0)) !== 0);
    };
    root.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const b = at(e.clientX, e.clientY);
      if (b) held.set(e.pointerId, b);
      sync();
    });
    addEventListener("pointermove", (e) => {
      if (!held.has(e.pointerId)) return;
      held.set(e.pointerId, at(e.clientX, e.clientY));
      sync();
    });
    const up = (e: PointerEvent) => {
      if (held.delete(e.pointerId)) sync();
    };
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    root.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private readPad() {
    let v = 0;
    let start = false;
    for (const g of this.pads()) {
      if (!g) continue;
      const b = (i: number) => g.buttons[i]?.pressed ?? false;
      const x = g.axes[0] ?? 0;
      const y = g.axes[1] ?? 0;
      if (x < -0.35 || b(14)) v |= IN.LEFT;
      if (x > 0.35 || b(15)) v |= IN.RIGHT;
      if (y < -0.45 || b(12)) v |= IN.UP;
      if (y > 0.45 || b(13)) v |= IN.DOWN;
      if (b(0)) v |= IN.JUMP;
      if (b(2)) v |= IN.ATTACK;
      if (b(1) || b(3)) v |= IN.ABSORB;
      start ||= b(9);
    }
    return { v, start };
  }

  private pollPad() {
    const { v, start } = this.readPad();
    this.edge |= v & ~this.pad;
    this.pad = v;
    // só na descida do Start: segurado, ele pausava de novo logo depois de despausar
    if (start && !this.startPrev) this.onPause();
    this.startPrev = start;
  }
  private startPrev = false;

  // Fora da partida (título, pausa, fim) o laço do jogo está parado; o host chama isto num rAF
  // próprio. Devolve só os botões que acabaram de ser apertados: A ou Start confirmam, B volta.
  private menuPrev = { ok: true, back: true };
  pollMenu(arm = false): { ok: boolean; back: boolean } {
    if (arm) this.menuPrev = { ok: true, back: true };
    let ok = false;
    let back = false;
    for (const g of this.pads()) {
      if (!g) continue;
      ok ||= (g.buttons[0]?.pressed ?? false) || (g.buttons[9]?.pressed ?? false);
      back ||= g.buttons[1]?.pressed ?? false;
    }
    const r = arm
      ? { ok: false, back: false }
      : { ok: ok && !this.menuPrev.ok, back: back && !this.menuPrev.back };
    this.menuPrev = { ok, back };
    return r;
  }

  hasPad = false;
  held() {
    if (this.hasPad) this.pollPad();
    return this.keys | this.touch | this.pad;
  }
  take() {
    const e = this.edge;
    this.edge = 0;
    return e;
  }
  // `pad` fica: o botão A que despausou ainda está apertado e não pode virar um pulo novo
  clear() {
    this.keys = this.touch = this.edge = 0;
    if (this.hasPad) {
      const { v, start } = this.readPad();
      this.pad = v;
      this.startPrev = start;
    }
  }
}
