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

// ---------- Emojis no estilo Apple (imagens do pacote emoji-datasource-apple, 64 px) ----------
const APPLE = 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/img/apple/64/';
const codApple = (e) => [...e].map((c) => c.codePointAt(0).toString(16)).join('-');
export const urlApple = (e) => APPLE + codApple(e) + '.png';
// Se não achar, tenta com/sem o seletor fe0f e, por fim, volta ao emoji do aparelho
const RESERVA = "var s=this.src;if(s.indexOf('-fe0f')>0&&!this.dataset.t){this.dataset.t=1;this.src=s.replace(/-fe0f/g,'')}else if(!this.dataset.u){this.dataset.u=1;this.src=s.replace('.png','-fe0f.png')}else this.replaceWith(document.createTextNode(this.alt))";
export function emojiApple(e, px = 20, cls = 'emo') {
  const s = String(e).replace(/"/g, '');
  return `<img class="${cls}" src="${urlApple(s)}" alt="${s}" width="${px}" height="${px}" draggable="false" loading="lazy" onerror="${RESERVA}">`;
}
// Troca os emojis de um HTML já pronto (só no texto, nunca dentro das tags)
export function emojisNoHtml(html, px = 20) {
  if (!SEG || !RE.test(html)) return html;
  return html.split(/(<[^>]+>)/).map((parte) => {
    if (parte.startsWith('<') || !RE.test(parte)) return parte;
    return [...SEG.segment(parte)].map((g) => (RE.test(g.segment) && !/^[0-9#*]$/.test(g.segment) ? emojiApple(g.segment, px, 'emo emo-in') : g.segment)).join('');
  }).join('');
}
