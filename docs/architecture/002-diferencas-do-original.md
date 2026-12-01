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

## Novidades

Toque, gamepad, pausa, som ligado ou desligado, tela cheia, tolerância de pulo (80 ms depois da borda e 100 ms antes
do chão), corpos absorvíveis brilhando, animação de morte, salto na superfície da água e tempo de partida.

## Mantido de propósito ⚖️

- O bote (P) pode ser repetido no ar, com 0,4 s de intervalo, e sobe devagar. É a única saída das cavernas de baixo.
- O terceiro peixe nada no ar (o segundo lago existia no código, desativado).
