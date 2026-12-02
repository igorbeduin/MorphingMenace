// Governador de resolução, sem DOM: recebe a duração de cada quadro e diz quando mudar a escala
// da resolução interna. Testado em test/host.test.mjs.
// Se os quadros atrasam, baixa a resolução. Se baixar não ajudou (o gargalo é outro: CPU ocupada,
// aba limitada, tela de 30 Hz), devolve e só tenta de novo um minuto depois.
export class Governor {
  scale = 1;
  avg = 1 / 60;
  private since = 0;
  private before = 0;
  private wait = 0;
  private from = 1; // escala de antes da última descida
  private slow = 0; // escala que se mostrou lenta; não volta a ela enquanto `slowWait` > 0
  private slowWait = 0;
  private streak = 0; // quantas vezes seguidas a mesma escala se mostrou lenta

  // devolve a escala nova quando ela muda; 0 quando fica como está
  tick(dt: number): number {
    this.avg += (dt - this.avg) * 0.03;
    this.since += dt;
    this.wait -= dt;
    this.slowWait -= dt;
    if (this.since < 2.5) return 0;
    if (this.before) {
      if (this.avg > this.before * 0.85) {
        this.wait = 60;
        this.before = 0;
        return this.set(1);
      }
      // descer ajudou: a escala de antes era lenta demais
      this.before = 0;
      this.streak = this.slow === this.from ? this.streak + 1 : 1;
      this.slow = this.from;
      this.slowWait = Math.min(480, 60 * 2 ** (this.streak - 1)); // cada falha repetida dobra a espera
    } else if (this.avg > 0.02 && this.scale > 0.6 && this.wait <= 0) {
      this.before = this.avg;
      this.from = this.scale;
      return this.set(Math.max(0.6, this.scale * 0.8));
    } else if (this.avg < 0.0172 && this.scale < 1 && this.since > 10) {
      // Sobe quando sobra tempo, mas não volta para a escala que acabou de ser lenta antes de um
      // minuto: antes ele subia, ficava lento, descia de novo, e a imagem piscava a cada 12 s.
      const up = Math.min(1, this.scale * 1.25);
      if (up < this.slow - 1e-3 || this.slowWait <= 0) return this.set(up);
    }
    return 0;
  }

  private set(v: number) {
    this.scale = v;
    this.since = 0;
    return v;
  }
}
