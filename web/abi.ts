// Espelho de core/abi.h (contrato com o núcleo). test/abi.test.mjs confere os dois.
// O esbuild troca cada uso de membro de enum pelo número no bundle.
export enum IN {
  LEFT = 1,
  RIGHT = 2,
  UP = 4,
  DOWN = 8,
  JUMP = 16,
  ATTACK = 32,
  ABSORB = 64,
}

export enum ST {
  PLAYING = 0,
  LOST = 1,
  WON = 2,
}

export enum FORM {
  BABY = 0,
  ADULT = 1,
  FISH = 2,
}

export enum PS {
  IDLE = 0,
  WALK = 1,
  JUMP = 2,
  FALL = 3,
  ABSORB = 4,
  ATTACK = 5,
  HURT = 6,
}

export enum MUS {
  NONE = 0,
  BABY = 1,
  ADULT = 2,
  WATER = 3,
  BOSS = 4,
}

export enum T {
  NONE = 0,
  ENTO1 = 1,
  DEAD = 2,
  ENTO2 = 3,
  BOSS = 4,
  CORE = 5,
  ACID = 6,
  FX = 7,
}

export enum I {
  CAM_X = 0,
  CAM_Y = 1,
  X = 2,
  Y = 3,
  HP = 4,
  INFL = 5,
  FORM = 6,
  STATUS = 7,
  NINST = 8,
  NPRE = 9,
  MM_X = 10,
  MM_Y = 11,
  MM_W = 12,
  MM_H = 13,
  MM_U = 14,
  MM_V = 15,
  MM_UW = 16,
  MM_VH = 17,
  MUSIC = 18,
  CORES = 19,
  TIME = 20,
  PSTATE = 21,
  HITS = 22,
  ABSORBS = 23,
  GROUND = 24,
  WET = 25,
  VY = 26,
  HATCH = 27,
  REACH = 28,
  CORES_MAX = 29,
  TEST = 31,
}

// tamanhos podem coincidir (32 floats, 32 bytes por instância, 32 sons): não são opções
export enum ABI {
  INFO_N = 32,
  INST_MAX = 96,
  // biome-ignore lint/suspicious/noDuplicateEnumValues: tamanho, não opção
  INST_BYTES = 32,
  SFX_MAX = 32,
  INFL_MAX = 100000,
  VIEW_H = 600,
  VIEW_MIN = 640,
  VIEW_MAX = 1400,
  MM_RIGHT = 324,
  MM_TOP = 8,
}

// Nome usado no HTML (data-in="left") para o bit de entrada
export const IN_BY_NAME: Record<string, number> = {
  left: IN.LEFT,
  right: IN.RIGHT,
  up: IN.UP,
  down: IN.DOWN,
  jump: IN.JUMP,
  attack: IN.ATTACK,
  absorb: IN.ABSORB,
};
