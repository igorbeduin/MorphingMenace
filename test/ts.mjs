// Importa um módulo TypeScript do host em Node: o esbuild empacota (troca os enums pelos números,
// como no build de verdade) e o resultado entra como módulo de dados.
import { build } from "esbuild";

export async function importTs(path) {
  const out = await build({
    entryPoints: [new URL(`../${path}`, import.meta.url).pathname],
    bundle: true,
    format: "esm",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].contents).toString("base64")}`);
}
