// Compressão de imagens no aparelho antes de salvar (limite de 1 MB por documento no Firestore).
export async function comprimir(file, { max = 1600, alvo = 650_000 } = {}) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { bmp = await new Promise((ok, err) => { const i = new Image(); i.onload = () => ok(i); i.onerror = err; i.src = URL.createObjectURL(file); }); }
  let lado = max, q = 0.78, url = '';
  for (let tent = 0; tent < 8; tent++) {
    const esc = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * esc); c.height = Math.round(bmp.height * esc);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    url = c.toDataURL('image/jpeg', q);
    if (url.length * 0.75 <= alvo) return url;
    if (q > 0.55) q -= 0.1; else lado = Math.round(lado * 0.8);
  }
  return url;
}

export const ETAPAS_FOTO = [
  ['chegada', 'Chegada', 'Estado em que o equipamento chegou'],
  ['execucao', 'Execução', 'Durante o reparo'],
  ['saida', 'Saída', 'Como o equipamento foi entregue'],
];

// Visualizador em tela cheia
export function abrirFoto(src, legenda = '') {
  const w = document.createElement('div');
  w.className = 'lightbox';
  w.innerHTML = `<img alt=""><div class="lb-cap"></div><button class="lb-x" aria-label="Fechar">✕</button>`;
  w.querySelector('img').src = src;
  w.querySelector('.lb-cap').textContent = legenda;
  const fechar = () => { w.remove(); document.removeEventListener('keydown', k); };
  const k = (e) => { if (e.key === 'Escape') fechar(); };
  w.onclick = fechar;
  document.addEventListener('keydown', k);
  document.body.appendChild(w);
}
