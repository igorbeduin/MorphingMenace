// O contrato núcleo↔host existe em dois arquivos (core/abi.h e web/abi.ts). Este teste garante que
// eles dizem o mesmo, e que o HTML e o sprite de áudio usam só o que o contrato conhece.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ABI } from "./abi.mjs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

function parseTs(text) {
  const out = {};
  for (const m of text.matchAll(/export (?:const )?enum (\w+) \{([^}]*)\}/g)) {
    out[m[1]] = {};
    for (const k of m[2].matchAll(/(\w+)\s*=\s*(\d+),/g)) out[m[1]][k[1]] = Number(k[2]);
  }
  return out;
}

test("core/abi.h e web/abi.ts têm os mesmos nomes e valores", () => {
  assert.ok(Object.keys(ABI).length >= 8, "abi.h não foi lido");
  assert.deepEqual(parseTs(read("web/abi.ts")), ABI);
});

test("cada botão de toque do HTML aponta para um bit de entrada que existe", () => {
  const names = [...read("web/index.html").matchAll(/data-in="(\w+)"/g)].map((m) => m[1]);
  assert.equal(names.length, 7);
  for (const n of names) assert.ok(ABI.IN[n.toUpperCase()], `data-in="${n}" sem bit no contrato`);
  const byName = read("web/abi.ts").match(/IN_BY_NAME[^{]*\{([^}]*)\}/)[1];
  for (const [k, v] of Object.entries(ABI.IN))
    assert.match(byName, new RegExp(`${k.toLowerCase()}: IN\\.${k}`), `${v}`);
});

test("o enum de efeitos do núcleo tem um som para cada número", () => {
  const n = Number(read("core/gen/sfx.gen.h").match(/SX_COUNT = (\d+)/)[1]);
  const bake = read("tools/bake.py");
  const list = bake.slice(bake.indexOf("SFX = ["), bake.indexOf("]\n", bake.indexOf("SFX = [")));
  assert.equal([...list.matchAll(/\("(\w+)", "/g)].length, n, "sfx.gen.h velho: rode npm run bake sfx");
  const man = new URL("../build/gen/manifest.json", import.meta.url);
  if (existsSync(man))
    assert.equal(JSON.parse(readFileSync(man, "utf8")).sfx.length, n, "sprite de áudio velho");
});
