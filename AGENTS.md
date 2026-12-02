# The Morphing Menace! (versão 2.0, navegador)

Metroidvania 2D de 2019 (C++/SDL2, UnB) refeito para rodar no navegador: simulação em C++
compilada para WebAssembly sem runtime, desenho em WebGL2, arte e sons originais.
No ar em `https://morphing-menace.beduinigor.workers.dev`.

## Onde ficam as coisas

| O quê | Onde |
| --- | --- |
| Tarefas, decisões, status | Notion "The Morphing Menace 2.0" (não usamos GitHub Issues) |
| Skill de contexto | `morphing-menace` (hub Sundo) |
| Simulação (física, inimigos, câmera, HUD) | `core/core.cpp`; contrato com o host em `core/abi.h`; tabelas geradas em `core/gen/` |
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
uv venv .venv && uv pip install --require-hashes --python .venv/bin/python -r tools/requirements.txt   # uma vez (zig, ffmpeg, pillow, numpy, versões travadas)
npm ci
node_modules/.bin/playwright install chromium   # uma vez, para o e2e
npm run bake        # assets (1 a 2 min); aceita etapas: map world atlas screens audio sfx
npm run build       # WASM + host + dist/
npm run check       # biome + tsc + testes (núcleo, contrato, host) + prova de que é zerável
npm run e2e         # monta o dist/ e abre no Chromium: teclado, toque, controle, vitória, derrota
node test/playthrough.mjs   # prova que o jogo é zerável do começo ao fim (recompila o WASM)
node test/golden.mjs        # o jogo continua igual ao gravado? --update quando a mudança é de propósito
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
5. **Todo bug corrigido ganha um teste** que falha sem a correção: núcleo em `test/core.test.mjs`, host
   (governador, layout, entrada) em `test/host.test.mjs`, comportamento no navegador em `test/e2e.mjs`.
   Refatoração não muda `test/golden.json`; mudança de jogo ou de desenho de propósito atualiza o golden
   (`node test/golden.mjs --update`) e diz no commit por quê.
6. **Sem terceiros em runtime.** Tudo do próprio domínio (CSP em `_headers`, gerado no build).
7. **Deploy e push só com OK explícito do dono no chat.**
8. **Toda interface nova segue o `DESIGN.md`** (cores tiradas da arte, pílulas, painéis, recados). Elemento novo usa
   os tokens e componentes de lá; o que não couber vira decisão registrada no próprio arquivo, com prints em
   desktop, celular deitado e em pé (inclusive 320 px).
9. **O contrato núcleo↔host mora em `core/abi.h`**, espelhado em `web/abi.ts` (`test/abi.test.mjs` confere).
   Índice novo do `info`, bit de entrada ou tamanho entra nos dois, nunca como número solto.

Textos, commits e comentários em português; identificadores em inglês.
