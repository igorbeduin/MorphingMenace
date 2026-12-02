// Renderizador WebGL2: um buffer de instâncias (vindo direto da memória do WASM) e um
// texture array com os blocos do mundo. São no máximo 6 draw calls por quadro.
import { ABI, I } from "./abi";

const M = __M__;
const LAYERS = 24; // 24 blocos de 512² = 25 MB de VRAM, teto fixo
const { cols: COLS, rows: ROWS, inner: INNER } = M.world;

const VS = `#version 300 es
layout(location=0) in vec4 box;layout(location=1) in vec4 uv;layout(location=2) in vec2 rot;layout(location=3) in vec4 tint;
uniform vec2 view;out vec2 t;out vec4 k;
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1);vec2 p=(c-.5)*box.zw;
p=vec2(p.x*rot.x-p.y*rot.y,p.x*rot.y+p.y*rot.x)+box.xy;
gl_Position=vec4(p/view*vec2(2,-2)+vec2(-1,1),0,1);t=mix(uv.xy,uv.zw,c);k=tint;}`;
const FS = `#version 300 es
precision mediump float;uniform sampler2D s;in highp vec2 t;in vec4 k;out vec4 o;
void main(){o=texture(s,t)*vec4(k.rgb*k.a,k.a);}`;
const VSC = `#version 300 es
layout(location=0) in vec3 c;uniform vec2 view;out highp vec3 t;
void main(){vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1);
gl_Position=vec4((c.xy+q*${INNER}.)/view*vec2(2,-2)+vec2(-1,1),0,1);t=vec3((q*${INNER}.+1.)/512.,c.z);}`;
const FSC = `#version 300 es
precision mediump float;precision mediump sampler2DArray;uniform sampler2DArray s;in highp vec3 t;out vec4 o;
void main(){o=texture(s,t);}`;

type Slot = { id: number; used: number; ready: boolean };

async function bitmap(url: string): Promise<ImageBitmap> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return createImageBitmap(await r.blob(), { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" });
}

export class Renderer {
  gl: WebGL2RenderingContext;
  private prog!: WebGLProgram;
  private progC!: WebGLProgram;
  private uView!: WebGLUniformLocation | null;
  private uViewC!: WebGLUniformLocation | null;
  private vao!: WebGLVertexArrayObject;
  private vaoC!: WebGLVertexArrayObject;
  private buf!: WebGLBuffer;
  private bufC!: WebGLBuffer;
  private arr!: WebGLTexture;
  private tex: Record<string, WebGLTexture> = {};
  private slots: Slot[] = [];
  private slotOf = new Map<number, number>();
  private inflight = new Set<number>();
  private pending: { id: number; bmp: ImageBitmap }[] = [];
  private frame = 0;
  private cdata = new Float32Array(LAYERS * 3);
  private quad = new ArrayBuffer(32);
  private qf = new Float32Array(this.quad);
  private qu = new Uint16Array(this.quad);
  private qi = new Int16Array(this.quad);
  private qc = new Uint32Array(this.quad);
  drawCalls = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    });
    if (!gl) throw new Error("webgl2");
    this.gl = gl;
    this.setup();
  }

  private program(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const p = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(gl.getProgramInfoLog(p) ?? "shader");
    return p;
  }

  private setup() {
    const gl = this.gl;
    this.prog = this.program(VS, FS);
    this.progC = this.program(VSC, FSC);
    this.uView = gl.getUniformLocation(this.prog, "view");
    this.uViewC = gl.getUniformLocation(this.progC, "view");
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, 128 * 32, gl.DYNAMIC_DRAW);
    const at = (i: number, n: number, t: number, norm: boolean, off: number) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, t, norm, 32, off);
      gl.vertexAttribDivisor(i, 1);
    };
    at(0, 4, gl.FLOAT, false, 0);
    at(1, 4, gl.UNSIGNED_SHORT, true, 16);
    at(2, 2, gl.SHORT, true, 24);
    at(3, 4, gl.UNSIGNED_BYTE, true, 28);
    this.vaoC = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoC);
    this.bufC = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufC);
    gl.bufferData(gl.ARRAY_BUFFER, this.cdata.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.vertexAttribDivisor(0, 1);
    this.arr = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arr);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 512, 512, LAYERS);
    this.params(gl.TEXTURE_2D_ARRAY);
    this.slots = Array.from({ length: LAYERS }, () => ({ id: -1, used: -1, ready: false }));
    this.slotOf.clear();
    this.tex = {};
    gl.disable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private params(target: number) {
    const gl = this.gl;
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // Texturas fixas. O atlas e a miniatura bloqueiam o início; as outras chegam depois.
  async load(names: string[]) {
    await Promise.all(
      names.map(async (n) => {
        const b = await bitmap(M.files[n]!);
        const gl = this.gl;
        const t = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, b);
        this.params(gl.TEXTURE_2D);
        b.close();
        this.tex[n] = t;
      }),
    );
  }

  async restore() {
    this.setup();
    await this.load(["atlas.webp", "thumb.webp", "stars.webp", "minimap.webp"]);
  }

  resize(w: number, h: number) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private want(x0: number, y0: number, x1: number, y1: number, max: number) {
    for (let y = Math.max(0, y0); y <= Math.min(ROWS - 1, y1); y++)
      for (let x = Math.max(0, x0); x <= Math.min(COLS - 1, x1); x++) {
        const id = y * COLS + x;
        const s = this.slotOf.get(id);
        if (s !== undefined) {
          this.slots[s]!.used = this.frame;
          continue;
        }
        if (this.inflight.has(id) || this.inflight.size >= max) continue;
        this.inflight.add(id);
        bitmap(`${M.world.dir}/${x}_${y}.webp`).then(
          (bmp) => this.pending.push({ id, bmp }),
          () => this.inflight.delete(id), // rede caiu: tenta de novo quando voltar a ser visível
        );
      }
  }

  // No máximo um envio de bloco por quadro: evita engasgo
  private upload() {
    const p = this.pending.shift();
    if (!p) return;
    this.inflight.delete(p.id);
    let best = 0;
    for (let i = 1; i < LAYERS; i++) if (this.slots[i]!.used < this.slots[best]!.used) best = i;
    const s = this.slots[best]!;
    if (s.id >= 0) this.slotOf.delete(s.id);
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arr);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, best, 512, 512, 1, gl.RGBA, gl.UNSIGNED_BYTE, p.bmp);
    p.bmp.close();
    s.id = p.id;
    s.used = this.frame;
    this.slotOf.set(p.id, best);
  }

  // Aquece os blocos em volta de um ponto antes de o jogo começar
  async warm(cx: number, cy: number, vw: number) {
    const x0 = Math.floor(cx / INNER);
    const y0 = Math.floor(cy / INNER);
    this.frame++;
    this.want(x0, y0, Math.floor((cx + vw) / INNER), Math.floor((cy + ABI.VIEW_H) / INNER), 24);
    const t0 = performance.now();
    while ((this.inflight.size || this.pending.length) && performance.now() - t0 < 8000) {
      this.upload();
      await new Promise((r) => setTimeout(r, 8));
    }
  }

  private one(
    tex: string,
    x: number,
    y: number,
    w: number,
    h: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
  ) {
    const t = this.tex[tex];
    if (!t) return;
    const gl = this.gl;
    this.qf[0] = x + w / 2;
    this.qf[1] = y + h / 2;
    this.qf[2] = w;
    this.qf[3] = h;
    this.qu[8] = u0 * 65535;
    this.qu[9] = v0 * 65535;
    this.qu[10] = u1 * 65535;
    this.qu[11] = v1 * 65535;
    this.qi[12] = 32767;
    this.qi[13] = 0;
    this.qc[7] = 0xffffffff;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.quad);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
    this.drawCalls++;
  }

  // info: vetor exportado pelo núcleo; inst: instâncias já em memória do WASM
  draw(info: Float32Array, inst: Uint8Array, vw: number) {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    this.frame++;
    this.drawCalls = 0;
    const cx = info[I.CAM_X]!;
    const cy = info[I.CAM_Y]!;
    const n = info[I.NINST]!;
    const pre = info[I.NPRE]!;
    const x0 = Math.floor(cx / INNER);
    const y0 = Math.floor(cy / INNER);
    const x1 = Math.floor((cx + vw) / INNER);
    const y1 = Math.floor((cy + ABI.VIEW_H) / INNER);
    this.upload();
    this.want(x0, y0, x1, y1, 12);
    if (this.inflight.size === 0) {
      const m = 300;
      this.want(
        Math.floor((cx - m) / INNER),
        Math.floor((cy - m / 2) / INNER),
        Math.floor((cx + vw + m) / INNER),
        Math.floor((cy + ABI.VIEW_H + m / 2) / INNER),
        2,
      );
    }
    let k = 0;
    let missing = false;
    let opaque = true;
    for (let y = Math.max(0, y0); y <= Math.min(ROWS - 1, y1); y++)
      for (let x = Math.max(0, x0); x <= Math.min(COLS - 1, x1); x++) {
        const id = y * COLS + x;
        if (!M.world.opaque[id]) opaque = false;
        const s = this.slotOf.get(id);
        if (s === undefined) {
          missing = true;
          continue;
        }
        this.cdata[k++] = x * INNER - cx;
        this.cdata[k++] = y * INNER - cy;
        this.cdata[k++] = s;
      }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.prog);
    gl.uniform2f(this.uView, vw, ABI.VIEW_H);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    if (missing || !opaque) {
      const h = (vw * 720) / 1280;
      if (this.tex["stars.webp"]) this.one("stars.webp", 0, 0, vw, Math.max(ABI.VIEW_H, h), 0, 0, 1, 1);
      else gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      if (missing) {
        const { w: W, h: H } = M.world;
        this.one("thumb.webp", 0, 0, vw, ABI.VIEW_H, cx / W, cy / H, (cx + vw) / W, (cy + ABI.VIEW_H) / H);
      }
    }
    gl.useProgram(this.progC);
    gl.uniform2f(this.uViewC, vw, ABI.VIEW_H);
    gl.bindVertexArray(this.vaoC);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufC);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arr);
    if (k) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.cdata, 0, k);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, k / 3);
      this.drawCalls++;
    }
    gl.enable(gl.BLEND);
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    const sprites = (from: number, to: number) => {
      if (to <= from) return;
      gl.bindTexture(gl.TEXTURE_2D, this.tex["atlas.webp"]!);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst, from * 32, (to - from) * 32);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, to - from);
      this.drawCalls++;
    };
    sprites(0, pre);
    // o original multiplicava pelo fundo (MOD) e sumia nas cavernas escuras; aqui é opaco
    gl.disable(gl.BLEND);
    this.one(
      "minimap.webp",
      info[I.MM_X]!,
      info[I.MM_Y]!,
      info[I.MM_W]!,
      info[I.MM_H]!,
      info[I.MM_U]!,
      info[I.MM_V]!,
      info[I.MM_U]! + info[I.MM_UW]!,
      info[I.MM_V]! + info[I.MM_VH]!,
    );
    gl.enable(gl.BLEND);
    sprites(pre, n);
  }
}
