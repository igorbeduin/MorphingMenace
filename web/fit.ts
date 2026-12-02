// Cálculo do tamanho do jogo na tela, sem DOM (testado em test/host.test.mjs).
import { ABI } from "./abi";

// W, H: palco em px CSS; dpr: densidade da tela; scale: escala do governador.
// A vista tem sempre ABI.VIEW_H de altura e largura entre VIEW_MIN e VIEW_MAX; o canvas cabe no
// palco sem cortar, e a resolução interna não passa de 2x a arte (acima disso não há detalhe).
export function fit(W: number, H: number, dpr: number, scale: number) {
  if (!W || !H) return null; // janela minimizada ou iframe sem tamanho: daria NaN
  const viewW = Math.round(Math.min(ABI.VIEW_MAX, Math.max(ABI.VIEW_MIN, (ABI.VIEW_H * W) / H)));
  const cssH = Math.min(H, (W * ABI.VIEW_H) / viewW);
  const cssW = (cssH * viewW) / ABI.VIEW_H;
  const h = Math.round(Math.min(cssH * Math.min(dpr || 1, 2) * scale, 2 * ABI.VIEW_H));
  return { viewW, cssW, cssH, w: Math.round((h * viewW) / ABI.VIEW_H), h };
}
