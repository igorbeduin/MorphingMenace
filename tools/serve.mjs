// Servidor estático mínimo para testes locais, com os mesmos cabeçalhos do _headers.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

const root = new URL("../dist", import.meta.url).pathname;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".png": "image/png",
  ".webm": "audio/webm",
  ".m4a": "audio/mp4",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain",
};
export function serve(port = 0) {
  const csp = readFileSync(join(root, "_headers"), "utf8").match(/Content-Security-Policy: (.*)/)[1];
  const s = createServer((req, res) => {
    const p = normalize(new URL(req.url, "http://x").pathname);
    let f = join(root, p === "/" ? "index.html" : p);
    if (!f.startsWith(root) || !existsSync(f) || !statSync(f).isFile()) {
      f = join(root, "404.html");
      res.statusCode = 404;
    }
    res.setHeader("Content-Type", TYPES[extname(f)] ?? "application/octet-stream");
    res.setHeader("Content-Security-Policy", csp);
    if (p.startsWith("/s/")) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    createReadStream(f).pipe(res);
  });
  return new Promise((r) =>
    s.listen(port, "127.0.0.1", () =>
      r({ url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() }),
    ),
  );
}
if (process.argv[1] === new URL(import.meta.url).pathname)
  console.log((await serve(Number(process.argv[2] ?? 8790))).url);
