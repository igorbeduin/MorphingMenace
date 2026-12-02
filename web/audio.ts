// Efeitos: um único arquivo decodificado (sprite). Música: <audio> em streaming, sem decodificar
// a faixa inteira para a memória.
import { MUS } from "./abi";

const M = __M__;

// arquivo de cada faixa, pelo número que o núcleo pede (MUS)
const TRACKS: Record<number, string> = {
  [MUS.BABY]: "baby",
  [MUS.ADULT]: "adult",
  [MUS.WATER]: "water",
  [MUS.BOSS]: "boss",
};
// Com cookies bloqueados, ler localStorage lança erro; sem o try o jogo nem carregava.
function load() {
  try {
    return localStorage.getItem("mm.muted") === "1";
  } catch {
    return false;
  }
}

export class Sound {
  muted = load();
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private buf: AudioBuffer | null = null;
  private ext = "";
  private els: (HTMLAudioElement | null)[] = [];
  private cur = 0;
  private paused = true;

  // Chamar dentro de um gesto do usuário
  unlock() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const probe = document.createElement("audio");
    this.ext = probe.canPlayType("audio/webm; codecs=opus") === "probably" ? "webm" : "m4a";
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
    this.gain = ctx.createGain();
    this.gain.gain.value = this.muted ? 0 : 0.55;
    this.gain.connect(ctx.destination);
    fetch(`${M.audioDir}/sfx.${this.ext}`)
      .then((r) => r.arrayBuffer())
      .then((b) => ctx.decodeAudioData(b))
      .then((b) => {
        this.buf = b;
      })
      .catch(() => {});
  }

  sfx(id: number) {
    const s = M.sfx[id];
    if (!this.ctx || !this.buf || !this.gain || !s || this.muted) return;
    const n = this.ctx.createBufferSource();
    n.buffer = this.buf;
    n.connect(this.gain);
    n.start(0, s[0], s[1]);
  }

  // Chamado uma vez por quadro: troca de faixa com fade
  music(id: number, dt: number) {
    if (!this.ctx) return;
    if (id !== this.cur) {
      this.cur = id;
      this.kick();
    }
    for (let i = 1; i < this.els.length; i++) {
      const e = this.els[i];
      if (!e) continue;
      const target = i === this.cur ? 0.5 : 0;
      const v = e.volume + Math.sign(target - e.volume) * Math.min(Math.abs(target - e.volume), dt * 0.8);
      if (v !== e.volume) e.volume = v;
      if (i !== this.cur && v === 0 && !e.paused) e.pause();
    }
  }

  private kick() {
    if (!this.cur || this.muted || this.paused) return;
    let e = this.els[this.cur];
    if (!e) {
      e = new Audio(`${M.audioDir}/${TRACKS[this.cur]}.${this.ext}`);
      e.loop = true;
      e.volume = 0;
      this.els[this.cur] = e;
    }
    void e.play().catch(() => {});
  }

  play() {
    this.paused = false;
    void this.ctx?.resume();
    this.kick();
  }

  pause() {
    this.paused = true;
    for (const e of this.els) e?.pause();
    void this.ctx?.suspend();
  }

  reset() {
    this.pause();
    for (const e of this.els) if (e) e.currentTime = 0;
    this.cur = 0;
  }

  setMuted(m: boolean) {
    this.muted = m;
    try {
      localStorage.setItem("mm.muted", m ? "1" : "0");
    } catch {
      // armazenamento bloqueado pelo navegador: o som só não fica lembrado
    }
    if (this.gain) this.gain.gain.value = m ? 0 : 0.55;
    if (m) for (const e of this.els) e?.pause();
    else this.kick();
  }
}
