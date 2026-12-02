# The Morphing Menace! (versão 2.0, navegador)

Metroidvania 2D de 2019 (C++/SDL2, UnB) refeito para rodar no navegador: simulação em C++
compilada para WebAssembly sem runtime, desenho em WebGL2, arte e sons originais.
No ar em `https://morphing-menace.beduinigor.workers.dev`.

## Onde ficam as coisas

| O quê | Onde |
| --- | --- |
| Tarefas, decisões, status | Notion "The Morphing Menace 2.0" (não usamos GitHub Issues) |
| Skill de contexto | `morphing-menace` (hub Sundo) |
| Simulação (física, inimigos, câmera, HUD) | `core/core.cpp`; tabelas geradas em `core/gen/` |
| Host (WebGL2, áudio, entrada, telas) | `web/` |
| Pipeline de assets | `tools/bake.py` (originais em `assets/`, saída em `build/gen/`) |
| Montagem do site | `tools/build.mjs` (saída em `dist/`) |
| Testes | `test/` |
| Jogo original de 2019, só referência | `src/`, `include/`, `Makefile`, `assets/` |
| Identidade visual da interface (cores, tipo, componentes) | `DESIGN.md` |
| Decisões de arquitetura | `docs/architecture/` |
| Deploy | `docs/deploy/README.md`, `wrangler.jsonc` |

## Comandos

```bash
uv venv .venv && uv pip install --python .venv/bin/python -r tools/requirements.txt   # uma vez (zig, ffmpeg, pillow)
npm ci
npm run bake        # assets (1 a 2 min); aceita etapas: map world atlas screens audio
npm run build       # WASM + host + dist/
npm run check       # biome + tsc + testes da simulação + prova de que é zerável
npm run e2e         # Chromium de verdade, teclado e toque
node test/playthrough.mjs   # prova que o jogo é zerável do começo ao fim
node test/perf.mjs          # fps, CPU e memória
```

Julgue cada comando pelo `; echo "exit=$?"`. Nunca use `npx`; use `node_modules/.bin/<ferramenta>`.

## Regras

1. **Leve acima de tudo.** Orçamento: até 1,2 MB baixados até jogar, WASM até 12 KB e JS até 8 KB
   (brotli), até 6 draw calls, 25 MB de texture array. Mudança que estoura o orçamento precisa de ADR.
   O build falha acima de WASM e JS, e o e2e falha acima dos bytes e dos draw calls.
2. **Sem heap, libc ou SDL no núcleo.** `core/` é freestanding, determinístico e roda a 120 Hz fixos.
3. **Não edite `src/`, `include/` nem `assets/`.** São o registro do jogo de 2019. Correção de arte entra
   no `bake.py`.
4. **Desvio do comportamento original é registrado** em `docs/architecture/002-diferencas-do-original.md`.
5. **Todo bug corrigido ganha um teste** em `test/core.test.mjs` que falha sem a correção.
6. **Sem terceiros em runtime.** Tudo do próprio domínio (CSP em `_headers`, gerado no build).
7. **Deploy e push só com OK explícito do dono no chat.**
8. **Toda interface nova segue o `DESIGN.md`** (cores tiradas da arte, pílulas, painéis, recados). Elemento novo usa
   os tokens e componentes de lá; o que não couber vira decisão registrada no próprio arquivo, com prints em
   desktop, celular deitado e em pé (inclusive 320 px).

Textos, commits e comentários em português; identificadores em inglês.
