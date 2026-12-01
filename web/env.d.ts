interface Manifest {
  world: { cols: number; rows: number; inner: number; w: number; h: number; opaque: number[]; dir: string };
  sfx: [number, number][];
  audioDir: string;
  files: Record<string, string>;
}
declare const __M__: Manifest;
