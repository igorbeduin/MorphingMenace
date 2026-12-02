// Contrato entre o núcleo (WASM) e o host (web/). Espelhado em web/abi.ts; test/abi.test.mjs
// confere que os dois dizem a mesma coisa. Mudou aqui, muda lá (o teste falha se esquecer).
// Formato fixo para o teste ler: um "NOME = valor," por item, valores explícitos.
#pragma once

// Bits de entrada de step(held, pressed)
enum In {
  IN_LEFT = 1,
  IN_RIGHT = 2,
  IN_UP = 4,
  IN_DOWN = 8,
  IN_JUMP = 16,
  IN_ATTACK = 32,
  IN_ABSORB = 64,
};

// Valor devolvido por step() e info[I_STATUS]
enum Status {
  ST_PLAYING = 0,
  ST_LOST = 1,
  ST_WON = 2,
};

// info[I_FORM]
enum Form {
  FORM_BABY = 0,
  FORM_ADULT = 1,
  FORM_FISH = 2,
};

// info[I_PSTATE]
enum PState {
  PS_IDLE = 0,
  PS_WALK = 1,
  PS_JUMP = 2,
  PS_FALL = 3,
  PS_ABSORB = 4,
  PS_ATTACK = 5,
  PS_HURT = 6,
};

// info[I_MUSIC]: faixa que deve tocar (0 = nenhuma ainda)
enum Music {
  MUS_NONE = 0,
  MUS_BABY = 1,
  MUS_ADULT = 2,
  MUS_WATER = 3,
  MUS_BOSS = 4,
};

// Tipos de entidade (os testes contam e acham entidades por tipo)
enum Type : unsigned char {
  T_NONE = 0,
  T_ENTO1 = 1,
  T_DEAD = 2,
  T_ENTO2 = 3,
  T_BOSS = 4,
  T_CORE = 5,
  T_ACID = 6,
  T_FX = 7,
};

// Posições do vetor info (float[ABI_INFO_N]) que render() preenche a cada quadro
enum Info {
  I_CAM_X = 0,
  I_CAM_Y = 1,
  I_X = 2,         // centro do jogador
  I_Y = 3,         // pé do jogador
  I_HP = 4,
  I_INFL = 5,
  I_FORM = 6,
  I_STATUS = 7,
  I_NINST = 8,     // instâncias no buffer
  I_NPRE = 9,      // instâncias antes do minimapa
  I_MM_X = 10,     // minimapa: retângulo na tela
  I_MM_Y = 11,
  I_MM_W = 12,
  I_MM_H = 13,
  I_MM_U = 14,     // minimapa: recorte da textura (0..1)
  I_MM_V = 15,
  I_MM_UW = 16,
  I_MM_VH = 17,
  I_MUSIC = 18,
  I_CORES = 19,    // núcleos que faltam
  I_TIME = 20,     // segundos de jogo
  I_PSTATE = 21,
  I_HITS = 22,     // golpes levados
  I_ABSORBS = 23,
  I_GROUND = 24,
  I_WET = 25,
  I_VY = 26,
  I_HATCH = 27,
  I_REACH = 28,    // corpos absorvíveis ao alcance do bote
  I_CORES_MAX = 29, // núcleos no começo da partida
  I_TEST = 31,     // só testes (t_movex)
};

// Tamanhos e posições fixas
enum Abi {
  ABI_INFO_N = 32,
  ABI_INST_MAX = 96,
  ABI_INST_BYTES = 32,
  ABI_SFX_MAX = 32,
  ABI_INFL_MAX = 100000,
  ABI_VIEW_H = 600,      // a vista tem sempre 600 de altura; a largura varia
  ABI_VIEW_MIN = 640,
  ABI_VIEW_MAX = 1400,
  ABI_MM_RIGHT = 324,    // o minimapa começa em x = largura da vista - 324
  ABI_MM_TOP = 8,
};
