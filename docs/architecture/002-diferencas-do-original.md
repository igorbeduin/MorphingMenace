# ADR 002: diferenças em relação ao jogo de 2019

**Status:** aceita (01/12/2026); itens marcados com ⚖️ esperam a opinião do dono.

## Bugs conhecidos do README, corrigidos

| Bug | Causa | Correção |
| :--- | :--- | :--- |
| Colisões invisíveis | 760 das 1972 células sólidas sem arte no `ground.png` | `bake.py` preenche a célula com rocha |
| Personagem entrando no chão | colisão por profundidade de 10 px, dependente do quadro | movimento por eixo contra a grade; teste com entrada aleatória |
| Forma aquática perde o sprite ao sair da água | `Alien_2` sem animação para pulo, queda e dano | animação única e salto na superfície |
| Pulo menor na segunda partida | `Environment::AddForce` somava a gravidade de novo | estado zerado no `init`; teste |
| Cenário incompleto | fundo menor que o mapa | fundo completado no `bake.py` |

## Outros defeitos corrigidos

- A física dependia da taxa de quadros. Gravidade fixada em 1280 px/s² (5 por quadro a ~256 quadros/s), o que dá
  250 px de pulo, três células e folga. ⚖️
- O boss podia morrer antes dos núcleos e travar a vitória. Agora é invulnerável até os dois caírem.
- A água machucava em toda a caixa da imagem, inclusive onde não há água. Agora segue a arte.
- O ataque do inimigo criava um dano por quadro. Agora cada golpe acerta uma vez (10 de vida), com 0,35 s de
  invulnerabilidade. ⚖️
- O minimapa sumia em fundo escuro e na borda do mapa. Agora é opaco, mostra o dobro da área e a posição do jogador.
- A tecla Z (cura total) era trapaça de depuração e saiu.
- A influência nunca voltava. Quem passava uns 400 s transformado (menos perto da hivemind) ficava sem poder dar
  bote, e sem bote não há absorção: o jogo seguia sem vitória possível e sem fim. Agora, na forma inicial, a
  influência volta no mesmo ritmo-base em que gasta (250 por segundo). ⚖️
- As paredes laterais do mapa só começavam na linha 2. Escalando com botes dava para passar por cima delas, cair do
  lado de fora e andar invisível por baixo do mundo. Agora elas vão até o teto, e o teto fica uma célula acima do
  mapa, onde a câmera ainda alcança.

## Defeitos da versão 2.0 achados na revisão de 01/12/2026

- O dano da água não mostrava a animação de dor (voltava a parado no mesmo passo).
- Um empurrão maior que uma célula contra um canto deixava o inimigo 1 px dentro da rocha.
- O ponto do minimapa saía da moldura com o jogador perto do topo.
- Uma largura de vista inválida (janela minimizada) deixava a câmera em NaN até o fim da partida.
- No navegador: segurar Espaço ao morrer pulava a tela de fim, segurar Esc pausava e despausava, o controle não
  funcionava nos menus e Start segurado pausava de novo, a resolução oscilava entre dois tamanhos a cada 12 s, os
  botões de toque mudavam de lugar quando a forma mudava, o botão de pausa não respondia a um segundo dedo, o jogo não
  abria com cookies bloqueados, uma tecla segurada durante a pausa não valia ao voltar, trocar de aba durante a carga
  começava a partida sem ninguém olhando, mudar de monitor não ajustava a resolução e a tela de derrota repetia o
  título que a arte já traz.
- Achado em 02/12/2026: a dica "A hivemind está aberta" ficava por cima da tela de fim quando a hivemind era
  absorvida poucos segundos depois do último núcleo.

## Novidades

Toque, gamepad, pausa, som ligado ou desligado, tela cheia, tolerância de pulo (80 ms depois da borda e 100 ms antes
do chão), corpos absorvíveis brilhando, animação de morte, salto na superfície da água e tempo de partida.
Em 02/12/2026: seta sobre o corpo absorvível ao alcance do bote (e o botão Absorver aceso no toque), ponto do
minimapa maior com contorno, melhor tempo salvo no navegador e números da partida na tela de fim.

## Mantido de propósito ⚖️

- O bote (P) pode ser repetido no ar, com 0,4 s de intervalo, e sobe devagar. É a única saída das cavernas de baixo.
- O terceiro peixe nada no ar (o segundo lago existia no código, desativado).
