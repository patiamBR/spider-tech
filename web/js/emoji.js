// Emojis animados (Noto Animated Emoji, Google, licença CC BY 4.0), servidos pelo fonts.gstatic.com.
// Quando um emoji não tem versão animada, a imagem some e fica o emoji normal do aparelho.
const RE = /\p{Extended_Pictographic}/u;
const SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('pt', { granularity: 'grapheme' }) : null;

const codigo = (e) => [...e].map((c) => c.codePointAt(0).toString(16)).join('_');
export const urlAnimado = (e) => `https://fonts.gstatic.com/s/e/notoemoji/latest/${codigo(e)}/512.webp`;

// <img> animado com o próprio emoji como texto alternativo (volta para o texto se não existir)
export function emojiAnimado(e, px = 22) {
  const s = e.replace(/"/g, '');
  return `<img class="emo-ani" src="${urlAnimado(s)}" alt="${s}" width="${px}" height="${px}" loading="lazy" draggable="false" onerror="this.replaceWith(document.createTextNode(this.alt))">`;
}

// Separa o texto em emojis; devolve a lista se ele for SÓ emojis (até 3), senão null
export function soEmojis(txt, max = 3) {
  const t = String(txt || '').trim();
  if (!t || !SEG) return null;
  const partes = [...SEG.segment(t)].map((x) => x.segment).filter((x) => x.trim());
  if (!partes.length || partes.length > max || !partes.every((p) => RE.test(p))) return null;
  return partes;
}
