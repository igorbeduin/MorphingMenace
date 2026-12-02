# Design

Referência visual de tudo que se desenha por cima do jogo (telas, diálogos, dicas, botões de toque, avisos).
A arte do jogo é a original de 2019 e não muda; a interface 2.0 deriva dela. Toda mudança de interface segue
este arquivo e atualiza o registro de decisões no fim.

## Produto e público

- **O que é:** metroidvania 2D de 2019 (UnB) refeito para o navegador, com a arte pintada e os sons originais.
- **Quem joga:** gente que abre o link no computador (teclado ou controle) ou no celular deitado (toque).
- **Trabalho da interface:** sair da frente do jogo. Começar rápido, explicar o mínimo na hora certa e não
  cobrir o que importa (personagem, caveira, minimapa).

## Modo

- **Expressivo** nas telas cheias (título, carga, fim): a própria arte original é a peça, a interface só se
  apoia nela.
- **Contido** em tudo que fica por cima da partida (HUD, dicas, pausa, controles, botões de toque): pequeno,
  escuro, translúcido, sempre o mesmo vocabulário.

## Fontes de conteúdo

- Arte, sons e textos do jogo: `assets/` (2019), processados por `tools/bake.py`. Nada gerado por IA.
- Textos da interface: escritos para a 2.0, em português, curtos; frase nova passa pelo dono antes do deploy.
- Créditos: só pessoas com fonte (tarefa "Créditos de arte e música" no Notion).

## Tokens

Cores (variáveis em `web/style.css`, tiradas da arte):

| Token | Valor | De onde vem | Uso |
| --- | --- | --- | --- |
| `--bg` | `#0b0a0f` | fundo das telas de fim e carga (`#0c0c0c`) | fundo de página |
| `--panel` | `#140a19` | roxo-escuro da noite da arte | diálogos; dicas e avisos em `#140a19e0` |
| `--ink` | `#efe9dd` | osso da caveira (`#e4deac`, mais neutro) | todo texto |
| `--lime` | `#b8d12f` | gosma verde da caveira e do parasita | títulos de diálogo, foco, botão de toque ativo |
| `--mag` | `#c2188f` | cristais magenta da superfície | só bordas (`#c2188f80` a `#c2188f99`) |
| `--plum` | `#5b1260` | sombra dos cristais | hover de pílula |
| `--blood` | `#8e1d17` | sangue da caverna da hivemind (`#6c1a16`–`#762a25`) | dano e vida baixa (vinheta) |

Pares conferidos (WCAG 2.x): `--ink` sobre `--panel` 16:1; `--lime` sobre `--panel` 11,2:1. `--mag` sobre
`--panel` dá 3,5:1: serve para borda, **nunca para texto**.

Tipo: `system-ui` (sem fonte baixada: orçamento de 1,2 MB). Três tamanhos: texto 1rem, dica e aviso 0,9rem
(0,8rem no toque), rótulos em caixa alta 0,75–0,8rem, peso 600, espaçamento 0,06–0,08em. Teclas em `<kbd>`
monoespaçado sobre `#2b1633`.

Forma: pílulas com raio 999px e borda magenta; painéis com raio 12–14px; botões de toque com raio 18px,
fundo `#1a0a1f80` e borda `#ffffff40`.

Movimento: transições de 0,15–0,4s; pulso lento (1,1–1,2s, alternado) para estados que pedem atenção (carga,
vida baixa). Com `prefers-reduced-motion`, nada pulsa: o estado continua visível, parado.

## Componentes e padrões

- **Pílula** (`.pill`): toda ação em tela cheia e em diálogo. Caixa alta, 40px de altura mínima.
- **Diálogo** (`<dialog>`): `--panel`, borda magenta, `h2` em lime caixa alta; seções com `h3` menor no mesmo
  estilo; listas `dl` com primeira coluna fixa de 8,5rem para alinharem entre si.
- **Recado** (`#hint`, `#rotate`): painel `#140a19e0`, raio 12px, centralizado. Teclado embaixo; no toque,
  entre os grupos de botões (deitado) ou na área preta (em pé). Nunca cobre caveira, minimapa ou botões.
- **Vinheta** (`#vig`): borda interna em `--blood`; pisca no dano e pulsa com vida abaixo de 34.
- **Botão de pausa**: topo, à esquerda do minimapa (posição calculada em `layout()`), longe dos polegares.
- **HUD e minimapa**: desenhados pelo núcleo com a arte original (caveira, espinha, moldura). Não recriar em CSS.

## Rejeitado

- Vermelho puro (`#c0101a`) na vinheta: destoava da arte pintada; trocado pelo sangue da caverna (02/12/2026).
- Pausa no centro do topo: encostava no minimapa em tela estreita (02/12/2026).
- Pausa no canto de baixo: a 12px do botão Pular, pausava o jogo sem querer (02/12/2026).
- Fonte baixada ou pacote de ícones: custo no orçamento sem ganho para o jogo.

## Registro de decisões

| Data | Decisão | Por quê |
| --- | --- | --- |
| 02/12/2026 | Criado este arquivo a partir do CSS e da arte existentes | o dono pediu que tudo novo fique coerente com a identidade |
| 02/12/2026 | Token `--blood` para dano | vermelho tirado da própria arte em vez de um vermelho genérico |
| 02/12/2026 | `#rotate` usa o painel da dica | mesmo tipo de recado, mesmo visual |
| 02/12/2026 | Controles com objetivo no topo e seções "Teclado" e "Na tela" | hierarquia igual aos outros diálogos e colunas alinhadas |
| 02/12/2026 | Recados centralizados por margem (`left: 0; right: 0; margin: auto; width: fit-content`) | com `left: 50%` e `translateX` a largura ficava presa a meia tela e o texto quebrava sem precisar |
| 02/12/2026 | Em pé, dica e aviso de girar no mesmo lugar logo abaixo do jogo, um de cada vez | no iPhone SE só cabe uma linha entre o jogo e os botões |
| 02/12/2026 | Créditos com contexto da disciplina, seções "Equipe" e "Repositórios" no mesmo padrão dos Controles | o dono pediu créditos com o contexto de IDJ/UnB e os repositórios; nome de pessoa quebra na coluna fixa |
| 02/12/2026 | Abaixo de 26rem as listas `dl` viram uma coluna | em 320 px a coluna de 8,5rem deixava uma palavra por linha na descrição |
| 02/12/2026 | Seta "V" lime com contorno `--panel` sobre o corpo absorvível ao alcance do bote, balançando devagar | o brilho verde sozinho sumia em corpo verde e para daltônicos; a forma aparece em escala de cinza |
| 02/12/2026 | No toque, Absorver ganha borda lime de 3px e pulso lento quando há corpo ao alcance (parado com menos movimento) | mesmo sinal da seta, no botão que o polegar usa |
| 02/12/2026 | Ponto do minimapa 1,5x com contorno escuro | vermelho pequeno sobre verde-menta sumia para daltônicos |
| 02/12/2026 | Tela de fim: "Tempo · Novo recorde!" (rótulo lime em caixa alta) ou "Recorde m:ss"; na derrota, núcleos destruídos; linha menor com absorções e golpes | dá motivo para jogar de novo com o vocabulário de rótulos que já existe |
| 02/12/2026 | Dica de partida some ao sair da partida, sem fade | a de "hivemind aberta" ficava por cima da tela de fim |
