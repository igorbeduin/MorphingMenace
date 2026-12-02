// Monta dist/: compila o WASM, empacota o host, põe hash no nome de tudo e gera o index.html.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { build, transform } from "esbuild";

const root = new URL("..", import.meta.url).pathname;
process.chdir(root);
const gen = "build/gen";
if (!existsSync(`${gen}/manifest.json`)) throw new Error("Rode antes: npm run bake");
// header do atlas (no git) e imagem do atlas (gerada) têm que vir do mesmo bake
const stamp = readFileSync("core/gen/atlas.gen.h", "utf8").match(/atlas\.webp sha256 (\w+)/)?.[1];
const atlasSha = createHash("sha256")
  .update(readFileSync(`${gen}/atlas.webp`))
  .digest("hex");
if (stamp !== atlasSha)
  throw new Error(
    "core/gen/atlas.gen.h e build/gen/atlas.webp vêm de bakes diferentes: rode npm run bake atlas",
  );
execFileSync("tools/wasm.sh", ["build/core.wasm"], { stdio: "inherit" });
const man = JSON.parse(readFileSync(`${gen}/manifest.json`, "utf8"));
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/s", { recursive: true });
const hash = (b) => createHash("sha256").update(b).digest("hex").slice(0, 10);
const put = (name, data) => {
  const i = name.lastIndexOf(".");
  const out = `s/${name.slice(0, i)}.${hash(data)}${name.slice(i)}`;
  writeFileSync(`dist/${out}`, data);
  return `/${out}`;
};
const dir = (src, name) => {
  const h = createHash("sha256");
  for (const f of readdirSync(src).sort()) h.update(f).update(readFileSync(join(src, f)));
  const out = `s/${name}-${h.digest("hex").slice(0, 10)}`;
  cpSync(src, `dist/${out}`, { recursive: true });
  return `/${out}`;
};
const files = {};
for (const f of readdirSync(gen))
  if (statSync(`${gen}/${f}`).isFile() && f !== "manifest.json")
    files[f] = put(f, readFileSync(`${gen}/${f}`));
files["core.wasm"] = put("core.wasm", readFileSync("build/core.wasm"));
const M = {
  world: { ...man.world, dir: dir(`${gen}/w`, "w") },
  sfx: man.sfx,
  audioDir: dir(`${gen}/a`, "a"),
  files: Object.fromEntries(
    ["core.wasm", "atlas.webp", "thumb.webp", "stars.webp", "minimap.webp", "win.webp", "lose.webp"].map(
      (k) => [k, files[k]],
    ),
  ),
};
const js = await build({
  entryPoints: ["web/main.ts"],
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  write: false,
  define: { __M__: JSON.stringify(M) },
});
const jsUrl = put("main.js", js.outputFiles[0].contents);
const css = (
  await transform(readFileSync("web/style.css", "utf8"), { loader: "css", minify: true })
).code.trim();
let html = readFileSync("web/index.html", "utf8");
html = html.replace("%CSS%", () => css).replace("%JS%", jsUrl);
html = html.replace(/%([\w.-]+)%/g, (m, k) => files[k] ?? m);
html = html.replace(/\n\s*/g, "\n");
const left = html.match(/%[\w-]+\.[a-z]+%/);
if (left) throw new Error(`asset sem arquivo: ${left[0]}`);
writeFileSync("dist/index.html", html);
writeFileSync(
  "dist/manifest.webmanifest",
  JSON.stringify({
    name: "The Morphing Menace!",
    short_name: "Morphing Menace",
    lang: "pt-BR",
    start_url: "/",
    display: "fullscreen",
    orientation: "landscape",
    background_color: "#0b0a0f",
    theme_color: "#0b0a0f",
    icons: [180, 512].map((s) => ({ src: files[`icon-${s}.png`], sizes: `${s}x${s}`, type: "image/png" })),
  }),
);
writeFileSync(
  "dist/404.html",
  '<!doctype html><meta charset=utf-8><title>404</title><p>Página não encontrada. <a href="/">Jogar</a>',
);
writeFileSync("dist/robots.txt", "User-agent: *\nAllow: /\n");
// hash sobre o <style> como ele sai no HTML final (depois da limpeza de espaços acima)
const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
const cssHash = createHash("sha256").update(style).digest("base64");
writeFileSync(
  "dist/_headers",
  `/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'sha256-${cssHash}'; img-src 'self'; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cross-Origin-Opener-Policy: same-origin

/s/*
  Cache-Control: public, max-age=31536000, immutable
`,
);
const br = (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const wasm = readFileSync("build/core.wasm");
const sizes = { html: br(html), js: br(js.outputFiles[0].contents), wasm: br(wasm) };
console.log(`html ${kb(sizes.html)} br · js ${kb(sizes.js)} br · wasm ${kb(sizes.wasm)} br`);
// Orçamento do AGENTS.md: estourar quebra o build (mudar o limite pede ADR)
const BUDGET = { js: 8 * 1024, wasm: 12 * 1024 };
for (const [k, max] of Object.entries(BUDGET))
  if (sizes[k] > max) throw new Error(`${k} com ${kb(sizes[k])} br passa do orçamento de ${kb(max)}`);
