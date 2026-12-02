// Lê core/abi.h e devolve os grupos como objetos: { IN: { LEFT: 1, ... }, I: { X: 2, ... }, ... }.
// Os testes usam isto para não repetir números do contrato à mão.
import { readFileSync } from "node:fs";

export function parseHeader(text) {
  const out = {};
  for (const m of text.matchAll(/^\s*([A-Z]+)_(\w+)\s*=\s*(\d+),/gm)) {
    out[m[1]] ??= {};
    out[m[1]][m[2]] = Number(m[3]);
  }
  return out;
}

export const ABI = parseHeader(readFileSync(new URL("../core/abi.h", import.meta.url), "utf8"));
