// The Morphing Menace 2.0: simulação do jogo em C++ freestanding (sem libc, sem heap, sem SDL).
// O host (web/main.ts) só entrega entrada, pede step() a 120 Hz e copia o buffer de instâncias
// de render() para a GPU. Comportamento portado de src/*.cpp (2019); os desvios intencionais
// estão em docs/architecture/002-diferencas-do-original.md.
#include "abi.h"
#include "gen/atlas.gen.h"
#include "gen/map.gen.h"
#include "gen/sfx.gen.h"

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef short i16;
#define EXPORT(n) extern "C" __attribute__((export_name(#n), used))

// O compilador pode gerar estas chamadas; em freestanding elas são nossas.
extern "C" void* memset(void* d, int c, unsigned long n) {
  u8* p = (u8*)d;
  while (n--) *p++ = (u8)c;
  return d;
}
extern "C" void* memcpy(void* d, const void* s, unsigned long n) {
  u8* p = (u8*)d;
  const u8* q = (const u8*)s;
  while (n--) *p++ = *q++;
  return d;
}

static inline float absf(float v) { return __builtin_fabsf(v); }
static inline float minf(float a, float b) { return a < b ? a : b; }
static inline float maxf(float a, float b) { return a > b ? a : b; }
static inline float clampf(float v, float a, float b) { return maxf(a, minf(b, v)); }
static inline float sqrtf_(float v) { return __builtin_sqrtf(v); }
static inline int floori(float v) { return (int)__builtin_floorf(v); }

// ------------------------------------------------------------------ constantes
static constexpr float DT = 1.f / 120.f;
static constexpr float G = 1280.f;              // 5/quadro no original, a ~256 quadros/s
static constexpr float G_WATER = G * (1.f - 1.f / 1.33f);
static constexpr float MAX_FALL = 600.f, MAX_WATER = 100.f;
static constexpr float WALK = 200.f;
static constexpr float LUNGE = 300.f, LUNGE_CD = .40f, LUNGE_ACTIVE = .45f;
static constexpr float COYOTE = .08f, JUMP_BUF = .1f;
static constexpr float INFL_RATE = 250.f;       // por segundo, multiplicado pelo fator de proximidade
static constexpr float HATCH_SHOW = .9f, HATCH_ALL = 1.2f;

enum EState : u8 { E_REST, E_MOVE, E_CHASE, E_ATTACK };
static constexpr float VIEW_H = ABI_VIEW_H;
static constexpr int INFL_MAX = ABI_INFL_MAX;

// Caverna da hivemind. A arte do chefe (1024²) é a própria caverna: a caixa dela define onde a
// luta acontece, e o centro dela é de onde a influência se espalha.
namespace arena {
constexpr float X = 3525, Y = 2280, SIZE = 1024;
constexpr float HEART_X = X + SIZE / 2, HEART_Y = Y + SIZE / 2;  // 4037, 2792
// distância inicial do original (o boss ainda estava em 0,0): fator 1 até aqui, mais rápido perto
constexpr float INFL_REF = 1075;
constexpr float MUSIC_X0 = 3835, MUSIC_X1 = 4835, MUSIC_Y0 = 2685, MUSIC_Y1 = 3340;
}  // namespace arena

// Ajustes de cada inimigo, num lugar só (valores do original convertidos para px/s)
namespace ento1 {  // inimigo de ataque
constexpr float SEE_X = 300, SEE_Y = 120;     // enxerga o jogador dentro desta caixa
constexpr float WALK = 120, CHASE = 190;      // patrulha e perseguição, px/s
constexpr float PATROL = 250, REST = 2;       // anda 250 px, descansa 2 s
constexpr float REACH = 38 + 15;              // distância do centro em que para e bate
constexpr float HIT_W = 77, HIT_H = 130;      // caixa do golpe, à frente do centro
constexpr int DMG = 10;
constexpr float PUSH = 50, KNOCK = 65;        // empurra o jogador; é empurrado ao apanhar
}  // namespace ento1
namespace ento2 {  // peixe
constexpr float SWIM = 150, PATROL = 400, LINE_Y = 1305.f + 51.f + 15.f, BOB = 20;
}  // namespace ento2
namespace acid {  // tiro dos núcleos
constexpr float EVERY = 2, SPEED = 200, LIFE = 10, PUSH = 25;
constexpr int DMG = 5;
}  // namespace acid

// ------------------------------------------------------------------ mapa
static inline bool bit(const u8* a, int i) { return (a[i >> 3] >> (i & 7)) & 1; }
static bool solid(int tx, int ty) {
  if (tx < 0 || tx >= MAP_W || ty >= MAP_H) return true;
  // As paredes laterais do mapa só começam na linha 2. Escalando a parede com botes dava para
  // passar por cima dela, cair do lado de fora e andar invisível por baixo do mundo. Elas
  // continuam até o teto, e o teto fica uma célula acima do mapa (a câmera não sobe além de 0).
  if (ty < 2 && (tx < 3 || tx > MAP_W - 8)) return true;
  if (ty < -1) return true;
  if (ty < 0) return false;
  return bit(MAP_BITS, ty * MAP_W + tx);
}
static bool water(float x, float y) {
  int tx = floori(x / WATER_CELL), ty = floori(y / WATER_CELL);
  if (tx < 0 || ty < 0 || tx >= WATER_W || ty >= WATER_H) return false;
  return bit(WATER_BITS, ty * WATER_W + tx);
}

struct Body { float cx, by, w, h; };  // centro-x, base-y
static bool hits(const Body& b) {
  int x0 = floori((b.cx - b.w * .5f) / TILE), x1 = floori((b.cx + b.w * .5f - .01f) / TILE);
  int y0 = floori((b.by - b.h) / TILE), y1 = floori((b.by - .01f) / TILE);
  for (int y = y0; y <= y1; y++)
    for (int x = x0; x <= x1; x++)
      if (solid(x, y)) return true;
  return false;
}
static bool moveX(Body& b, float dx) {
  float cx0 = b.cx;
  b.cx += dx;
  if (!hits(b)) return false;
  if (dx > 0) b.cx = floori((b.cx + b.w * .5f - .01f) / TILE) * (float)TILE - b.w * .5f;
  else b.cx = (floori((b.cx - b.w * .5f) / TILE) + 1) * (float)TILE + b.w * .5f;
  // canto: volta para onde estava (antes voltava dx a partir do ponto já ajustado, e um empurrão
  // maior que uma célula deixava o corpo 1 px dentro da rocha)
  if (hits(b)) b.cx = cx0;
  return true;
}
static bool moveY(Body& b, float dy) {
  b.by += dy;
  if (!hits(b)) return false;
  if (dy > 0) b.by = floori((b.by - .01f) / TILE) * (float)TILE;
  else b.by = (floori((b.by - b.h) / TILE) + 1) * (float)TILE + b.h;
  return true;
}
// Ao trocar de corpo num lugar apertado, procura o espaço livre mais próximo.
static void unstick(Body& b) {
  if (!hits(b)) return;
  Body best = b;
  for (int r = 4; r <= 256; r += 4) {
    static const i16 D[8][2] = {{0, -1}, {1, 0}, {-1, 0}, {0, 1}, {1, -1}, {-1, -1}, {1, 1}, {-1, 1}};
    for (int i = 0; i < 8; i++) {
      Body t = b;
      t.cx += D[i][0] * r;
      t.by += D[i][1] * r;
      if (!hits(t)) { best = t; b = best; return; }
    }
  }
}
static bool overlap(float ax, float ay, float aw, float ah, float bx, float by, float bw, float bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

// ------------------------------------------------------------------ animação
struct Anim { u8 a, b, f; float t, ft; };
static void play(Anim& an, int a, int b, float ft) {
  if (an.a != a || an.b != b) { an.a = (u8)a; an.b = (u8)b; an.f = (u8)a; an.t = 0; }
  an.ft = ft;
}
// Força o próximo play() a recomeçar do primeiro quadro, mesmo que a faixa seja a mesma
// (dor e ataque repetidos precisam tocar de novo do começo).
static void restart(Anim& an) { an.a = 255; }
// devolve true quando o quadro muda
static bool tick(Anim& an) {
  an.t += DT;
  if (an.t < an.ft) return false;
  an.t -= an.ft;
  an.f = an.f >= an.b ? an.a : an.f + 1;
  return true;
}

// ------------------------------------------------------------------ estado
struct Ent {
  Type type;
  EState st;
  bool flip, stepSnd, hitDone, stop;
  int hp, maxhp;
  Body b;
  float px, py;  // posição do passo anterior (interpolação)
  float vx, vy, dirx, rest, dist, age, flash;
  u16 sheet;
  Anim an;
};
static constexpr int NE = 48;
static Ent E[NE];

struct Player {
  Body b;
  float px, py, vx, vy;
  int form, st, hp;
  float infl;
  bool flip, ground, inWater, moved;
  float coyote, jbuf, lungeCd, lungeT, atkT, hatch, wet, iframe, dead, won;
  Anim an;
  u8 lastF;
} P;

static float camX, camY, pcamX, pcamY, viewW = 1024.f;
static float waveT, easeT, hudBlink, hudTilt, boneT, timeS;
static int status, cores, coresMax, music, hits_taken, absorbs;
static bool bossOpen;

static u8 sfxBuf[ABI_SFX_MAX];
static int sfxN;
static bool onScreen(float x, float y) {
  return x >= camX && x <= camX + viewW && y >= camY && y <= camY + VIEW_H;
}
static void sfx(int id) { if (sfxN < ABI_SFX_MAX) sfxBuf[sfxN++] = (u8)id; }
static void sfxAt(int id, const Body& b) { if (onScreen(b.cx, b.by - b.h * .5f)) sfx(id); }

static Ent* spawn(Type t, float cx, float by, float w, float h, int sheet) {
  for (int i = 0; i < NE; i++) {
    if (E[i].type != T_NONE) continue;
    Ent& e = E[i];
    memset(&e, 0, sizeof e);
    e.type = t;
    e.b = {cx, by, w, h};
    e.px = cx;
    e.py = by;
    e.sheet = (u16)sheet;
    e.dirx = 1;
    e.an = {0, 0, 0, 0, 1};
    return &e;
  }
  return 0;
}
static void fx(int sheet, float cx, float by, int a, int b, float ft, bool flip) {
  Ent* e = spawn(T_FX, cx, by, 1, 1, sheet);
  if (!e) return;
  e->an = {(u8)a, (u8)b, (u8)a, 0, ft};
  e->flip = flip;
}

// ------------------------------------------------------------------ jogador
static constexpr float FORM_W[3] = {36, 60, 56}, FORM_H[3] = {50, 112, 44};
// Único lugar que troca o corpo do jogador. `center`: mantém o meio do corpo (entrar ou sair do
// peixe, que nada pelo centro); senão mantém o pé onde está.
static void setForm(int form, bool center) {
  float mid = P.b.by - P.b.h * .5f;
  P.b.w = FORM_W[form];
  P.b.h = FORM_H[form];
  if (center) P.b.by = mid + P.b.h * .5f;
  P.form = form;
  unstick(P.b);
}
static void setBody(int form) { setForm(form, P.form == FORM_FISH || form == FORM_FISH); }
static void toBaby() {
  if (P.form == FORM_BABY) return;
  setBody(FORM_BABY);
  P.st = PS_IDLE;
}
static bool wetAt(const Body& b) { return water(b.cx, b.by - b.h * .5f); }

// Todo dano ao jogador passa por aqui (golpe, ácido, água)
static void takeDamage(int dmg) {
  P.hp -= dmg;
  hits_taken++;
  P.st = PS_HURT;
  P.iframe = maxf(P.iframe, .35f);  // sem isso o estado voltava a IDLE no mesmo passo
  restart(P.an);
  sfx(P.form == FORM_ADULT ? SX_A_HURT : SX_B_HURT);
  hudTilt = .12f;
  boneT = 1.6f;
}
// golpe vindo de `from`: empurra para longe
static void hurt(int dmg, float from, float push) {
  if (P.iframe > 0 || P.hatch > 0 || P.dead > 0 || status != ST_PLAYING) return;
  takeDamage(dmg);
  moveX(P.b, from > P.b.cx ? -push : push);
}
static void lunge() {
  P.st = PS_ABSORB;
  P.lungeT = LUNGE_ACTIVE;
  P.lungeCd = LUNGE_CD;
  P.vx = P.flip ? -LUNGE : LUNGE;
  P.vy = -LUNGE;
  P.ground = false;
}
static bool absorbable(const Ent& e) {
  switch (e.type) {
    case T_DEAD: case T_ENTO2: return true;
    case T_ENTO1: return e.hp * 5 <= e.maxhp * 4;
    case T_BOSS: return bossOpen;
    default: return false;
  }
}
static void absorb(Ent& e) {
  float ex = e.b.cx, ey = e.b.by;
  absorbs++;
  P.vx = P.vy = 0;
  if (e.type == T_BOSS) {
    P.won = 1.4f;
    fx(S_MORPH, P.b.cx, P.b.by + 20, 0, 5, .2f, P.flip);
    P.hatch = HATCH_ALL;
    return;
  }
  int form = e.type == T_ENTO2 ? FORM_FISH : FORM_ADULT;
  fx(S_MORPH, ex, e.type == T_ENTO2 ? ey + 60 : ey + 8, 0, 5, .2f, P.flip);
  e.type = T_NONE;
  P.b.cx = ex;
  P.b.by = ey;
  setForm(form, false);
  P.st = PS_IDLE;
  P.hatch = HATCH_ALL;
  P.iframe = HATCH_ALL;
}
static void damageEnt(Ent& e, int dmg) {
  e.hp -= dmg;
  e.flash = .12f;
  if (e.type == T_ENTO1) {
    if (e.hp <= 0) {
      fx(S_ENTO1, e.b.cx, e.b.by, 9, 12, .12f, e.flip);
      sfxAt(SX_E_HURT, e.b);
      e.type = T_NONE;
      return;
    }
    sfxAt(SX_E_HURT, e.b);
    moveX(e.b, P.b.cx > e.b.cx ? -ento1::KNOCK : ento1::KNOCK);
    e.st = E_REST;
  } else if (e.type == T_CORE && e.hp <= 0) {
    fx(S_MORPH, e.b.cx, e.b.by + 40, 4, 5, .2f, false);
    e.type = T_NONE;
    if (--cores == 0) bossOpen = true;
  }
}
static void attackBox() {
  // metade da largura do colisor original (81 px) à frente do centro, altura inteira
  float w = 58, x = P.flip ? P.b.cx - w : P.b.cx, y = P.b.by - 116;
  for (int i = 0; i < NE; i++) {
    Ent& e = E[i];
    if (e.type != T_ENTO1 && e.type != T_CORE) continue;
    if (overlap(x, y, w, 116, e.b.cx - e.b.w * .5f, e.b.by - e.b.h, e.b.w, e.b.h)) damageEnt(e, 10);
  }
}

static void stepPlayer(u32 held, u32 pressed) {
  P.px = P.b.cx;
  P.py = P.b.by;
  P.inWater = wetAt(P.b);
  if (P.iframe > 0) P.iframe -= DT;
  if (P.lungeCd > 0) P.lungeCd -= DT;
  if (P.lungeT > 0) P.lungeT -= DT;
  if (P.hatch > 0) P.hatch -= DT;
  P.jbuf = (pressed & IN_JUMP) ? JUMP_BUF : P.jbuf - DT;

  if (P.dead > 0) {
    P.dead -= DT;
    play(P.an, 19, 21, .3f);
    if (P.an.f < 21) tick(P.an);
    if (P.dead <= 0) status = ST_LOST;
    P.vy = minf(P.vy + G * DT, MAX_FALL);
    moveY(P.b, P.vy * DT);
    return;
  }
  if (P.won > 0) {
    P.won -= DT;
    if (P.won <= 0) status = ST_WON;
    return;
  }

  // influência da hivemind
  if (P.form != FORM_BABY) {
    float dx = P.b.cx - arena::HEART_X, dy = P.b.by - arena::HEART_Y;
    float k = arena::INFL_REF / maxf(1.f, sqrtf_(dx * dx + dy * dy));
    P.infl -= INFL_RATE * maxf(1.f, __builtin_ceilf(k)) * DT;
    if (P.infl <= 0) { P.infl = 0; toBaby(); }
  } else if (P.infl < INFL_MAX) {
    // Na forma inicial a influência volta devagar. No original ela nunca voltava: quem
    // zerava não conseguia mais absorver nada, nem a hivemind, e o jogo travava sem fim.
    P.infl = minf((float)INFL_MAX, P.infl + INFL_RATE * DT);
  }
  // dano da água
  P.wet += DT;
  if (P.inWater && P.form != FORM_FISH && P.hatch <= 0) {
    toBaby();
    if (P.wet >= .5f) {
      P.wet = 0;
      takeDamage(10);  // já na forma inicial (toBaby acima): som de dano dela
    }
  }
  if (P.hp <= 0) {
    P.hp = 0;
    toBaby();
    P.dead = 1.1f;
    restart(P.an);
    P.vx = 0;
    sfx(SX_B_DEATH);
    return;
  }

  bool swim = P.form == FORM_FISH && P.inWater;
  bool ctl = P.st != PS_ABSORB && P.hatch <= 0;
  P.moved = false;
  float mx = 0;
  if (ctl) {
    if (held & IN_RIGHT) { mx += 1; }
    if (held & IN_LEFT) { mx -= 1; }
    if (mx != 0) { P.flip = mx < 0; P.moved = true; moveX(P.b, mx * WALK * DT); }
    if (swim) {
      float my = ((held & IN_DOWN) ? 1.f : 0.f) - ((held & (IN_UP | IN_JUMP)) ? 1.f : 0.f);
      if (my != 0) { P.moved = true; moveY(P.b, my * WALK * DT); }
    }
    // na superfície: corpo na água (mesmo que o centro já tenha saído) e ar logo acima
    bool surf = P.inWater || (!P.ground && water(P.b.cx, P.b.by - 2.f));
    bool nearTop = surf && !water(P.b.cx, P.b.by - P.b.h - 26.f);
    if (surf) {
      // salto na superfície; mais fundo, segurar pulo sobe devagar
      if (nearTop && P.jbuf > 0 && P.vy > -300.f) { P.vy = -560.f; P.jbuf = 0; P.st = PS_JUMP; }
      else if (P.inWater && !swim && (held & (IN_JUMP | IN_UP)) && P.vy > -MAX_WATER) P.vy = -MAX_WATER;
    } else if (P.jbuf > 0 && P.coyote > 0 && P.form != FORM_FISH && P.st != PS_HURT && P.st != PS_ATTACK) {
      P.vy = P.form == FORM_ADULT ? -850.f : -800.f;
      P.st = PS_JUMP;
      P.jbuf = P.coyote = 0;
      P.ground = false;
      if (P.form == FORM_ADULT) sfx(SX_A_JUMP);
    }
    if ((pressed & IN_ATTACK) && P.form == FORM_ADULT && P.st != PS_ATTACK) {
      P.st = PS_ATTACK;
      P.atkT = .2f;
      attackBox();
      sfx(absorbs & 1 ? SX_A_ATK1 : SX_A_ATK2);
    }
    if ((pressed & IN_ABSORB) && P.lungeCd <= 0 && P.infl > 0) {
      toBaby();
      lunge();
    }
  }

  // forças
  if (swim) { if (P.vy > -MAX_WATER) P.vy = 0; else P.vy += G * .5f * DT; }
  else if (P.inWater) {
    P.vy += G_WATER * DT;
    if (P.vy > MAX_WATER) P.vy -= (P.vy - MAX_WATER) * minf(1.f, 10.f * DT);
  } else P.vy = minf(P.vy + G * DT, MAX_FALL);

  if (P.vx != 0 && moveX(P.b, P.vx * DT)) { P.vx = 0; if (P.st == PS_ABSORB) P.st = PS_FALL; }
  float vy0 = P.vy;
  P.ground = false;
  if (P.vy != 0 && moveY(P.b, P.vy * DT)) {
    P.ground = vy0 > 0;
    P.vy = 0;
    if (P.ground) P.vx = 0;
  }
  P.coyote = P.ground ? COYOTE : P.coyote - DT;

  // agarrar
  if (P.st == PS_ABSORB) {
    for (int i = 0; i < NE; i++) {
      Ent& e = E[i];
      if (e.type == T_NONE || e.type == T_FX || e.type == T_ACID) continue;
      if (!overlap(P.b.cx - 25, P.b.by - P.b.h, 50, P.b.h, e.b.cx - e.b.w * .5f, e.b.by - e.b.h, e.b.w, e.b.h)) continue;
      if (absorbable(e)) { absorb(e); return; }
      if (e.type == T_ENTO1 || e.type == T_CORE) { P.st = PS_FALL; P.vx = 0; break; }
    }
    if (P.st == PS_ABSORB && (P.lungeT <= 0 || P.ground)) P.st = PS_FALL;
  }

  // estado e animação
  if (P.st == PS_ATTACK) { P.atkT -= DT; if (P.atkT <= 0) P.st = PS_IDLE; }
  if (P.st == PS_HURT) {
    if (P.iframe <= .2f) P.st = PS_IDLE;
  }
  if (P.st != PS_ATTACK && P.st != PS_HURT && P.st != PS_ABSORB) {
    if (P.ground || P.coyote > .04f) P.st = P.moved ? PS_WALK : PS_IDLE;
    else if (swim) P.st = P.moved ? PS_WALK : PS_IDLE;
    else P.st = P.vy < 0 ? PS_JUMP : PS_FALL;
  }
  if (P.form == FORM_BABY) {
    switch (P.st) {
      case PS_WALK: play(P.an, 3, 15, .05f); break;
      case PS_JUMP: case PS_ABSORB: play(P.an, 7, 9, .1f); break;
      case PS_FALL: play(P.an, 11, 12, .1f); break;
      case PS_HURT: play(P.an, 16, 18, .08f); break;
      default: play(P.an, 0, 2, .1f);
    }
  } else if (P.form == FORM_ADULT) {
    switch (P.st) {
      case PS_WALK: play(P.an, 2, 5, .1f); break;
      case PS_JUMP: case PS_FALL: play(P.an, 15, 16, .1f); break;
      case PS_ATTACK: play(P.an, 6, 9, .05f); break;
      case PS_HURT: play(P.an, 10, 11, .07f); break;
      default: play(P.an, 0, 1, .3f);
    }
  } else if (P.moved) play(P.an, 0, 5, .15f);
  else play(P.an, 0, 1, .25f);
  if (tick(P.an) && P.st == PS_WALK) {
    if (P.form == FORM_BABY && P.an.f == 6) sfx(SX_B_WALK1);
    if (P.form == FORM_BABY && P.an.f == 11) sfx(SX_B_WALK2);
    if (P.form == FORM_ADULT && (P.an.f == 3 || P.an.f == 5)) sfx(SX_A_WALK);
    if (P.form == FORM_FISH && P.an.f == 1) sfx(SX_SWIM);
  }

  // trilha
  float y = P.b.by - P.b.h * .5f, x = P.b.cx;
  if (x > arena::MUSIC_X0 && x < arena::MUSIC_X1 && y > arena::MUSIC_Y0 && y < arena::MUSIC_Y1) music = MUS_BOSS;
  else if (y < 1303) { if (P.form == FORM_BABY) music = MUS_BABY; else if (P.form == FORM_ADULT) music = MUS_ADULT; }
  else if (P.form == FORM_BABY && x > 1370 && x < 6320 && y < 2709) music = MUS_WATER;
}

// ------------------------------------------------------------------ inimigos
static void stepEnto1(Ent& e) {
  e.vy = minf(e.vy + G * DT, MAX_FALL);
  if (moveY(e.b, e.vy * DT)) e.vy = 0;
  float dx = P.b.cx - e.b.cx, dy = (P.b.by - P.b.h * .5f) - (e.b.by - 76.f);
  bool see = P.dead <= 0 && absf(dx) < ento1::SEE_X && absf(dy) < ento1::SEE_Y;
  switch (e.st) {
    case E_REST:
      play(e.an, 7, 8, .1f);
      e.rest += DT;
      if (see) { e.st = E_CHASE; sfxAt(SX_E_IDLE1, e.b); }
      else if (e.rest >= ento1::REST) { e.st = E_MOVE; e.dist = ento1::PATROL; e.flip = e.dirx < 0; sfxAt(SX_E_IDLE2, e.b); }
      break;
    case E_MOVE:
      play(e.an, 13, 16, .2f);
      if (see) { e.st = E_CHASE; sfxAt(SX_E_IDLE1, e.b); break; }
      moveX(e.b, e.dirx * ento1::WALK * DT);
      e.dist -= ento1::WALK * DT;
      if (e.dist <= 5) { e.rest = 0; e.st = E_REST; e.dirx = -e.dirx; }
      break;
    case E_CHASE:
      play(e.an, 13, 16, .12f);
      if (!see) { e.st = E_REST; e.rest = 0; break; }
      e.dirx = dx < 0 ? -1 : 1;
      e.flip = dx < 0;
      if (absf(dx) > ento1::REACH) moveX(e.b, e.dirx * ento1::CHASE * DT);
      else { e.st = E_ATTACK; e.hitDone = false; restart(e.an); }
      break;
    case E_ATTACK:
      play(e.an, 0, 6, .06f);
      if (e.an.f == 4 && !e.hitDone) {
        e.hitDone = true;
        sfxAt(SX_E_ATK, e.b);
        float x = e.flip ? e.b.cx - ento1::HIT_W : e.b.cx;
        if (overlap(x, e.b.by - ento1::HIT_H, ento1::HIT_W, ento1::HIT_H, P.b.cx - P.b.w * .5f, P.b.by - P.b.h, P.b.w, P.b.h))
          hurt(ento1::DMG, e.b.cx, ento1::PUSH);
      }
      if (e.an.f == 6 && e.an.t > .05f) { e.st = E_REST; e.rest = 0; }
      break;
  }
  if (tick(e.an) && e.st != E_ATTACK && e.st != E_REST && (e.an.f == 13 || e.an.f == 15)) sfxAt(SX_E_WALK, e.b);
}
static void stepEnts() {
  easeT += DT * .8f;
  if (easeT >= 2) easeT -= 2;
  float tri = easeT < 1 ? easeT : 2 - easeT;
  float bob = ento2::BOB * tri * tri * (3 - 2 * tri);
  for (int i = 0; i < NE; i++) {
    Ent& e = E[i];
    if (e.type == T_NONE) continue;
    e.px = e.b.cx;
    e.py = e.b.by;
    if (e.flash > 0) e.flash -= DT;
    switch (e.type) {
      case T_ENTO1: stepEnto1(e); break;
      case T_DEAD:
        e.vy = minf(e.vy + G * DT, MAX_FALL);
        if (moveY(e.b, e.vy * DT)) e.vy = 0;
        break;
      case T_ENTO2:
        play(e.an, 0, 3, .15f);
        if (tick(e.an) && e.an.f == 0) sfxAt(SX_SWIM, e.b);
        if (moveX(e.b, e.dirx * ento2::SWIM * DT)) e.dist = 0;
        e.dist -= ento2::SWIM * DT;
        if (e.dist <= 5) { e.dirx = -e.dirx; e.dist = ento2::PATROL; }
        e.flip = e.dirx > 0;
        e.b.by = ento2::LINE_Y + bob;
        break;
      case T_BOSS: {
        bool inside = P.b.cx > arena::X && P.b.cx < arena::X + arena::SIZE && P.b.by > arena::Y &&
                      P.b.by < arena::Y + arena::SIZE && P.dead <= 0;
        if (inside && cores > 0) {
          waveT += DT;
          if (waveT >= acid::EVERY) {
            waveT = 0;
            for (int k = 0; k < NE; k++) {
              if (E[k].type != T_CORE) continue;
              float sx = E[k].b.cx, sy = E[k].b.by - E[k].b.h * .5f;
              Ent* a = spawn(T_ACID, sx, sy + 8, 24, 16, S_ACID);
              if (!a) break;
              float vx = P.b.cx - sx, vy = P.b.by - P.b.h * .5f - sy;
              float l = maxf(1.f, sqrtf_(vx * vx + vy * vy));
              a->vx = vx / l * acid::SPEED;
              a->vy = vy / l * acid::SPEED;
              a->an = {0, 1, 0, 0, .5f};
              break;
            }
          }
        }
        break;
      }
      case T_ACID:
        e.age += DT;
        tick(e.an);
        e.b.cx += e.vx * DT;
        e.b.by += e.vy * DT;
        if (e.age > acid::LIFE) e.type = T_NONE;
        else if (P.dead <= 0 && overlap(e.b.cx - 12, e.b.by - 16, 24, 16, P.b.cx - P.b.w * .5f, P.b.by - P.b.h, P.b.w, P.b.h)) {
          hurt(acid::DMG, e.b.cx, acid::PUSH);
          e.type = T_NONE;
        }
        break;
      case T_FX:
        e.age += DT;
        if (tick(e.an) && e.an.f == e.an.a) e.type = T_NONE;
        break;
      default: break;
    }
  }
}

// ------------------------------------------------------------------ população
// Protótipo por tipo: corpo, folha do atlas, vida e animação inicial. As posições de SPAWNS são as
// do original (canto de cima à esquerda do sprite); somadas ao desvio (ox, oy) dão centro e pé.
struct Proto { u16 sheet; float w, h, ox, oy; int hp, maxhp; Anim an; bool flip; float dist; };
static const Proto PROTO[] = {
  {},                                                                       // T_NONE
  {S_ENTO1, 64, 107, 77, 153, 30, 30, {7, 8, 7, 0, .1f}, false, 0},        // T_ENTO1
  {S_ENTO1, 110, 40, 77, 153, 1, 2, {12, 12, 12, 0, 1}, true, 0},          // T_DEAD
  {S_ENTO2, 50, 34, 51, 0, 1, 100, {0, 0, 0, 0, 1}, false, ento2::PATROL}, // T_ENTO2 (nada na linha y)
  {S_BOSS, 123, 123, 0, 0, 101, 101, {0, 0, 0, 0, 1}, false, 0},           // T_BOSS
  {S_CORE, 46, 62, 38.6f, 70, 100, 100, {0, 0, 0, 0, 1}, false, 0},        // T_CORE
};
static constexpr float START_X = 325, START_Y = 1051;
struct Spawn { Type t; float x, y, dirx; };
// Ordem do original, menos o boss: lá ele vinha por último e ficava na frente do jogador.
static const Spawn SPAWNS[] = {
  {T_BOSS, 3777, 2934, 1},
  {T_CORE, 3945, 2930, 0}, {T_CORE, 4035, 2804, 1},  // dirx do núcleo: 0 = inclinado, 1 = em pé
  {T_DEAD, 500, 850, 1}, {T_DEAD, 2225, 762, 1}, {T_DEAD, 5111, 2710, 1},
  {T_DEAD, 5211, 2710, 1}, {T_DEAD, 5311, 2810, 1}, {T_DEAD, 5411, 2810, 1},
  {T_ENTO1, 1150, 900, 1}, {T_ENTO1, 1707, 900, 1},
  {T_ENTO2, 2662, 1371, 1}, {T_ENTO2, 1789, 1371, 1}, {T_ENTO2, 4899, 1371, 1},
};
static void populate() {
  for (const Spawn& s : SPAWNS) {
    const Proto& p = PROTO[s.t];
    Ent* e = spawn(s.t, s.x + p.ox, s.y + p.oy, p.w, p.h, p.sheet);
    if (!e) continue;
    e->hp = p.hp;
    e->maxhp = p.maxhp;
    e->an = p.an;
    e->flip = p.flip;
    e->dist = p.dist;
    e->dirx = s.dirx;
    // os que andam no chão começam fora da rocha (as posições do original encostam nela)
    if (s.t == T_ENTO1 || s.t == T_DEAD) { unstick(e->b); e->px = e->b.cx; e->py = e->b.by; }
  }
  for (const Spawn& s : SPAWNS) if (s.t == T_CORE) cores++;
  coresMax = cores;
}

// ------------------------------------------------------------------ câmera
static void camTarget(float& tx, float& ty) {
  float l = viewW * .5f - 77.f, r = viewW * .5f + 77.f;
  float x = P.b.cx, y = P.b.by - 40.f;
  tx = camX;
  ty = camY;
  if (x < tx + l) tx = x - l;
  if (x > tx + r) tx = x - r;
  if (y < ty + 290) ty = y - 290;
  if (y > ty + 345) ty = y - 345;
  tx = clampf(tx, 0, WORLD_W - viewW);
  ty = clampf(ty, 0, WORLD_H - VIEW_H);
}

// NaN (palco de tamanho zero no host) envenenava a câmera até o fim da partida. Com -ffast-math
// o compilador supõe que nenhum float é NaN e apaga qualquer teste, até o dos bits; optnone
// mantém o teste nesta função, que roda só quando a janela muda de tamanho.
EXPORT(set_view) __attribute__((optnone, noinline)) void set_view(float w) {
  u32 bits;
  memcpy(&bits, &w, 4);
  if ((bits & 0x7f800000u) == 0x7f800000u) return;
  viewW = clampf(w, ABI_VIEW_MIN, ABI_VIEW_MAX);
  camX = pcamX = clampf(camX, 0, WORLD_W - viewW);
}
EXPORT(init) void init(float vw) {
  memset(E, 0, sizeof E);
  memset(&P, 0, sizeof P);
  status = ST_PLAYING;
  sfxN = 0;
  music = MUS_BABY;
  cores = 0;  // populate() conta
  hits_taken = absorbs = 0;
  bossOpen = false;
  waveT = easeT = hudBlink = hudTilt = boneT = timeS = 0;
  P.b = {START_X, START_Y, FORM_W[FORM_BABY], FORM_H[FORM_BABY]};
  P.px = START_X;
  P.py = START_Y;
  P.hp = 100;
  P.infl = INFL_MAX;
  P.an = {0, 2, 0, 0, .1f};
  populate();
  camX = camY = 0;
  set_view(vw);
  for (int i = 0; i < 4; i++) { float x, y; camTarget(x, y); camX = x; camY = y; }
  pcamX = camX;
  pcamY = camY;
}

EXPORT(step) int step(u32 held, u32 pressed) {
  if (status != ST_PLAYING) return status;
  timeS += DT;
  stepPlayer(held, pressed);
  stepEnts();
  pcamX = camX;
  pcamY = camY;
  float tx, ty;
  camTarget(tx, ty);
  float k = 14.f * DT;
  camX += (tx - camX) * k;
  camY += (ty - camY) * k;
  hudBlink += DT;
  if (hudBlink >= 1) hudBlink -= 1;
  if (hudTilt > 0) hudTilt -= DT;
  if (boneT > 0) boneT -= DT;
  return status;
}

// ------------------------------------------------------------------ desenho
struct Inst { float x, y, w, h; u16 u0, v0, u1, v1; i16 c, s; u32 rgba; };
static_assert(sizeof(Inst) == ABI_INST_BYTES, "layout lido pelo host");
static constexpr int NI = ABI_INST_MAX;
static Inst I[NI];
static int nI, nPre;
static float info[ABI_INFO_N];

// x,y = canto do quadro cheio; c,s = rotação em torno do centro do quadro
static void draw(int sheet, int f, float x, float y, bool flip, u32 rgba, float c = 1, float s = 0) {
  const AtlasSheet& sh = SHEETS[sheet];
  if (nI >= NI || f >= sh.count) return;
  const AtlasFrame& fr = FRAMES[sh.first + f];
  float ox = flip ? sh.w - fr.ox - fr.w : fr.ox;
  float cx = x + ox + fr.w * .5f, cy = y + fr.oy + fr.h * .5f;
  if (c != 1 || s != 0) {
    float mx = x + sh.w * .5f, my = y + sh.h * .5f, dx = cx - mx, dy = cy - my;
    cx = mx + dx * c - dy * s;
    cy = my + dx * s + dy * c;
  }
  float ext = (fr.w + fr.h) * .5f;
  if (cx + ext < 0 || cx - ext > viewW || cy + ext < 0 || cy - ext > VIEW_H) return;
  Inst& q = I[nI++];
  q.x = cx;
  q.y = cy;
  q.w = fr.w;
  q.h = fr.h;
  q.u0 = flip ? fr.u1 : fr.u0;
  q.u1 = flip ? fr.u0 : fr.u1;
  q.v0 = fr.v0;
  q.v1 = fr.v1;
  q.c = (i16)(c * 32767.f);
  q.s = (i16)(s * 32767.f);
  q.rgba = rgba;
}
// Retângulo liso (o quadradinho branco do atlas esticado e tingido): formas simples desenhadas
// sem arte nova. c,s = rotação em torno do centro.
static void rect(float cx, float cy, float w, float h, float c, float s, u32 rgba) {
  float ext = (w + h) * .5f;
  if (nI >= NI || cx + ext < 0 || cx - ext > viewW || cy + ext < 0 || cy - ext > VIEW_H) return;
  const AtlasFrame& fr = FRAMES[SHEETS[S_WHITE].first];
  Inst& q = I[nI++];
  q.x = cx;
  q.y = cy;
  q.w = w;
  q.h = h;
  // um quarto para dentro: o filtro linear não puxa o vizinho transparente do atlas
  u16 du = (u16)((fr.u1 - fr.u0) / 4), dv = (u16)((fr.v1 - fr.v0) / 4);
  q.u0 = fr.u0 + du;
  q.u1 = fr.u1 - du;
  q.v0 = fr.v0 + dv;
  q.v1 = fr.v1 - dv;
  q.c = (i16)(c * 32767.f);
  q.s = (i16)(s * 32767.f);
  q.rgba = rgba;
}
static constexpr u32 LIME = 0xff2fd1b8u, SHADE = 0xe0190a14u;  // --lime e --panel do DESIGN.md
// Seta "V" com contorno escuro, ponta em (x, y). Forma, e não só cor: aparece em escala de cinza.
static void chevron(float x, float y) {
  const float r = .7071f, L = 16, T = 5, a = L * .5f * r;
  for (int k = 0; k < 2; k++) {
    float g = k ? 0 : 3;  // primeiro o contorno, maior
    u32 col = k ? LIME : SHADE;
    rect(x - a, y - a, L + g, T + g, r, r, col);
    rect(x + a, y - a, L + g, T + g, r, -r, col);
  }
}
// Corpo absorvível ao alcance de um bote agora (o host acende o botão Absorver no toque)
static bool inReach(const Ent& e) {
  if (!absorbable(e) || P.dead > 0 || P.won > 0 || P.hatch > 0 || P.infl <= 0 || status != ST_PLAYING) return false;
  float dx = e.b.cx - P.b.cx, dy = (e.b.by - e.b.h * .5f) - (P.b.by - P.b.h * .5f);
  return absf(dx) < 240 && dy > -220 && dy < 140;
}
static u32 pulse(u32 lo) {  // tom esverdeado pulsante: "dá para absorver"
  float t = timeS * 1.6f;
  t -= floori(t);
  float k = t < .5f ? t * 2 : 2 - t * 2;
  u32 v = (u32)(255 - k * lo);
  return 0xff00ff00u | (v << 16) | (u32)(255 - k * lo * .35f);
}

EXPORT(render) int render(float a) {
  nI = 0;
  float cx = pcamX + (camX - pcamX) * a, cy = pcamY + (camY - pcamY) * a;
  const u32 W = 0xffffffffu;
  for (int pass = 0; pass < 2; pass++) {
    for (int i = 0; i < NE; i++) {
      Ent& e = E[i];
      if (e.type == T_NONE || (e.type == T_FX || e.type == T_ACID) != (pass == 1)) continue;
      const AtlasSheet& sh = SHEETS[e.sheet];
      float x = e.px + (e.b.cx - e.px) * a - cx, y = e.py + (e.b.by - e.py) * a - cy;
      u32 col = e.flash > 0 ? 0xff7070ffu : (absorbable(e) && P.hatch <= 0 ? pulse(110) : W);
      switch (e.type) {
        case T_BOSS: draw(S_BOSS, 0, arena::X - cx, arena::Y - cy, false, col); break;
        case T_CORE: {
          bool up = e.dirx != 0;
          draw(S_CORE, 0, x - sh.w * .5f, y - 70, false, col, up ? -1.f : .5299f, up ? 0.f : .848f);
          break;
        }
        case T_ACID: {
          float l = maxf(1.f, sqrtf_(e.vx * e.vx + e.vy * e.vy));
          draw(S_ACID, e.an.f, x - sh.w * .5f, y - 8 - sh.h * .5f, false, W, e.vx / l, e.vy / l);
          break;
        }
        case T_ENTO2: draw(S_ENTO2, e.an.f, x - sh.w * .5f, y - 17 - sh.h * .5f, e.flip, col); break;
        default: draw(e.sheet, e.an.f, x - sh.w * .5f, y - sh.h, e.flip, col);
      }
    }
    if (pass == 0 && (P.hatch <= HATCH_ALL - HATCH_SHOW) && P.won <= 0) {
      int sheet = P.form == FORM_BABY ? S_BABY : P.form == FORM_ADULT ? S_ADULT : S_FISH;
      const AtlasSheet& sh = SHEETS[sheet];
      float x = P.px + (P.b.cx - P.px) * a - cx, y = P.py + (P.b.by - P.py) * a - cy;
      float foot = P.form == FORM_FISH ? (sh.h - P.b.h) * .5f : 0;
      bool blink = P.iframe > 0 && P.hatch <= 0 && ((int)(P.iframe * 20) & 1);
      draw(sheet, P.an.f < SHEETS[sheet].count ? P.an.f : 0, x - sh.w * .5f, y - sh.h + foot, P.flip, blink ? 0xb0ffffffu : W);
    }
  }
  // seta sobre o que dá para absorver daqui, balançando devagar
  int reach = 0;
  float bt = timeS * 1.8f;
  bt -= floori(bt);
  float bob = 6.f * (bt < .5f ? bt * 2 : 2 - bt * 2);
  for (int i = 0; i < NE; i++) {
    const Ent& e = E[i];
    if (!inReach(e)) continue;
    reach++;
    float x = e.px + (e.b.cx - e.px) * a - cx, y = e.py + (e.b.by - e.py) * a - cy;
    float top = e.type == T_BOSS ? y - e.b.h : e.type == T_ENTO2 ? y - 17 - SHEETS[S_ENTO2].h * .35f : y - e.b.h;
    chevron(x, top - 14 - bob);
  }
  // HUD
  float r = (float)P.hp / 100.f;
  float tc = 1, ts = 0;
  if (hudTilt > 0) { tc = .9903f; ts = .1392f; }
  if (P.hp > 0) draw(S_LIFE, r > .66f ? 0 : r > .33f ? 1 : 2, 15, -30, false, W, tc, ts);
  int q = P.infl <= 0 ? 4 : 3 - (int)((P.infl - 1) / (INFL_MAX / 4));
  if (P.form != FORM_BABY && hudBlink >= .5f) q++;
  if (q < 4) draw(S_INFL, q, 15, -30, false, W, tc, ts);
  if (boneT > 0) draw(S_BONE, 15 - (int)(boneT * 10) < 0 ? 0 : 15 - (int)(boneT * 10), 41, -48, false, W);
  // minimapa: o host desenha a silhueta entre nPre e o resto
  nPre = nI;
  float mw = 307.2f, mh = 180.f, mx0 = viewW - (float)ABI_MM_RIGHT, my0 = (float)ABI_MM_TOP, z = 2.f;
  float wx = clampf(cx + viewW * .5f - 512.f * z, 0, 5750.f - 1024.f * z);
  float wy = clampf(cy + 300.f - 300.f * z, 396.f, 396.f + 3421.f - 600.f * z);
  // o recorte do minimapa não sobe acima de y=396; preso à moldura, o ponto não escapa dela
  float dotX = clampf(mx0 + (P.b.cx - wx) * mw / (1024.f * z), mx0 + 6, mx0 + mw - 6);
  float dotY = clampf(my0 + (P.b.by - 25 - wy) * mh / (600.f * z), my0 + 6, my0 + mh - 6);
  // ponto do original, maior e com contorno escuro: vermelho pequeno sobre verde sumia para daltônicos
  for (int k = 0; k < 2; k++) {
    int n0 = nI;
    draw(S_DOT, 0, dotX - SHEETS[S_DOT].w * .5f, dotY - SHEETS[S_DOT].h * .5f, false, k ? W : 0xff000000u);
    if (nI > n0) { float m = k ? 1.5f : 2.3f; I[n0].w *= m; I[n0].h *= m; }
  }
  draw(S_BORDER, 0, mx0, my0, false, W);

  float* o = info;
  o[I_CAM_X] = cx; o[I_CAM_Y] = cy; o[I_X] = P.b.cx; o[I_Y] = P.b.by; o[I_HP] = (float)P.hp; o[I_INFL] = P.infl;
  o[I_FORM] = (float)P.form; o[I_STATUS] = (float)status; o[I_NINST] = (float)nI; o[I_NPRE] = (float)nPre;
  o[I_MM_X] = mx0; o[I_MM_Y] = my0; o[I_MM_W] = mw; o[I_MM_H] = mh;
  o[I_MM_U] = wx / 5750.f; o[I_MM_V] = (wy - 396.f) / 3421.f;
  o[I_MM_UW] = 1024.f * z / 5750.f; o[I_MM_VH] = 600.f * z / 3421.f;
  o[I_MUSIC] = (float)music; o[I_CORES] = (float)cores; o[I_TIME] = timeS; o[I_PSTATE] = (float)P.st;
  o[I_HITS] = (float)hits_taken; o[I_ABSORBS] = (float)absorbs; o[I_GROUND] = P.ground; o[I_WET] = P.inWater;
  o[I_VY] = P.vy; o[I_HATCH] = P.hatch; o[I_REACH] = (float)reach;
  o[I_CORES_MAX] = (float)coresMax;
  return nI;
}

EXPORT(inst_ptr) const void* inst_ptr() { return I; }
EXPORT(info_ptr) const float* info_ptr() { return info; }
EXPORT(sfx_ptr) const u8* sfx_ptr() { return sfxBuf; }
EXPORT(sfx_take) int sfx_take() { int n = sfxN; sfxN = 0; return n; }

// só para testes (o host não chama): teleporta e força forma
#ifdef TESTING
EXPORT(t_put) void t_put(float x, float y, int form) { P.form = form; P.b.cx = x; P.b.by = y; setBody(form); unstick(P.b); camX = x - 400; camY = y - 300; }
EXPORT(t_hp) void t_hp(int hp) { P.hp = hp; }
EXPORT(t_solid) int t_solid(int x, int y) { return solid(x, y); }
EXPORT(t_ents) int t_ents(int type) { int n = 0; for (int i = 0; i < NE; i++) n += E[i].type == type; return n; }
EXPORT(t_ent) float t_ent(int type, int k, int field) {
  for (int i = 0; i < NE; i++) if (E[i].type == type && k-- == 0)
    return field == 0 ? E[i].b.cx : field == 1 ? E[i].b.by : field == 2 ? (float)E[i].hp : (float)E[i].st;
  return -1;
}
EXPORT(t_inrock) int t_inrock() { return hits(P.b); }
// move um corpo solto e diz se ele terminou dentro da rocha (1) ou não (0); x vai em info[I_TEST]
EXPORT(t_movex) int t_movex(float cx, float by, float w, float h, float dx) {
  Body b = {cx, by, w, h};
  moveX(b, dx);
  info[I_TEST] = b.cx;
  return hits(b);
}
#endif
