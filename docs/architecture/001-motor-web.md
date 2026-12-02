# ADR 001: motor da versão para navegador

**Status:** aceita (01/12/2026)

## Contexto

O original são 7 mil linhas de C++14 com SDL2 e 271 MB de repositório. O mapa soma três imagens de até
6472×3556 px, e há folhas de sprite de até 15.644 px de largura, acima do limite de textura de muitas GPUs.
A física avançava por quadro, sem limite de quadros, então mudava com a máquina.

## Opções

| Opção | Veredito |
| :--- | :--- |
| Emscripten + SDL2 sobre o código original | Rejeitada: carrega SDL, image, mixer e ttf, mantém `shared_ptr`, busca de componente por string e as texturas gigantes |
| Reescrever em JS/TS com Phaser ou Pixi | Rejeitada: biblioteca maior que o jogo inteiro e pausas de coleta de lixo |
| **Núcleo em C++ freestanding → WASM, host mínimo em TS + WebGL2** | **Escolhida** |

## Decisão

- **Simulação** em `core/core.cpp`, compilada com Zig (clang) para `wasm32-freestanding`: sem libc, heap,
  exceções ou import. Passo fixo de 120 Hz com interpolação no desenho.
- **Ponte sem cópia:** o núcleo escreve instâncias de 32 bytes na própria memória; o host sobe tudo em
  até dois `bufferSubData` com draw instanciado (sprites antes e depois do minimapa), mais até três quads
  avulsos (estrelas, miniatura do mundo e minimapa). O contrato (índices do `info`, bits de entrada,
  tamanhos) fica em `core/abi.h`, espelhado em `web/abi.ts` e conferido por `test/abi.test.mjs`.
- **Cenário:** no original, fundo, chão e água ficam sempre atrás dos personagens. O `bake.py` achata tudo
  numa camada, corta em 104 blocos de 510 px (mais 1 px de borda) e o host mantém até 24 num
  `TEXTURE_2D_ARRAY`, carregados perto da câmera, com uma miniatura do mundo por baixo.
- **Sprites:** quadros recortados e reduzidos a 1,5x do tamanho na tela, num atlas só.
- **Áudio:** efeitos num arquivo único decodificado; músicas em `<audio>` com streaming, Opus com AAC de reserva.
- **Telas** em HTML. Fora da partida não há laço de desenho.
- **Autoajuste** (`web/governor.ts`): se os quadros atrasam, a resolução interna cai até 60%. Se não
  adiantar, volta, porque o gargalo é outro, e só tenta de novo um minuto depois. Se adiantar, não sobe de
  volta para a escala que se mostrou lenta antes de um minuto; cada falha seguida na mesma escala dobra a
  espera (até 8 minutos).

## Consequências

- O núcleo é testável em Node, sem navegador, e o jogo é determinístico.
- SIMD, threads e OffscreenCanvas ficaram de fora: a simulação custa centésimos de milissegundo por quadro.
- Exige WebGL2 e WebAssembly.

## Medidas (01/12/2026, Iris 6100, Chromium 1152×648, máquina ocupada)

| O quê | Valor |
| :--- | :--- |
| Baixado até jogar | 1.073 KB em produção |
| HTML + CSS / JS / WASM (brotli) | 2,9 / 6,2 / 8,9 KB (02/12/2026: 3,7 / 7,8 / 9,8 KB) |
| GPU por quadro (timer query) | 1,3 ms (p95 1,6 ms) |
| CPU por quadro, simulação + desenho | 0,03 + 0,3 ms |
| Memória JS | 3,6 MB |
| Draw calls | 4 a 6 |

O fps não foi medido com a máquina quieta: neste ambiente, até uma página vazia fazia 19 fps.

## Atualização de 02/12/2026

- Tamanhos depois do review: HTML com CSS 3,7 KB, JS 7,8 KB e WASM 9,8 KB (brotli). O JS está perto do
  teto de 8 KB: a próxima funcionalidade de host precisa enxugar algo ou pedir ADR.
- O build confere que `core/gen/atlas.gen.h` e `build/gen/atlas.webp` saíram do mesmo bake (hash carimbado
  no header) e calcula o hash da CSP sobre o `<style>` final do HTML.
