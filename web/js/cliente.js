// Página pública do cliente: lê portal/{token} (cópia resumida publicada pela loja).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getFirestore, doc, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import { esc, money, fmtDate, waLink, fmtPhone } from './ui.js';
import { ETAPAS_FOTO, abrirFoto } from './fotos.js';
import { getDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const ETAPAS = [
  ['Recebido', 'inbox'],
  ['Em análise', 'magnifying-glass'],
  ['Orçamento', 'file-invoice-dollar'],
  ['Em reparo', 'screwdriver-wrench'],
  ['Pronto', 'circle-check'],
  ['Entregue', 'hand-holding-heart'],
];
const PASSO = { 'Orçamento': 1, 'Aguardando Análise': 1, 'Aguardando Aprovação': 2, 'Aguardando Peças': 3, 'Em Andamento': 3, 'Finalizado': 4, 'Entregue': 5 };
const FRASE = {
  'Aguardando Análise': 'Recebemos seu equipamento e ele está na fila para análise técnica.',
  'Orçamento': 'Estamos preparando o orçamento do seu serviço.',
  'Aguardando Aprovação': 'O orçamento está pronto e aguarda a sua aprovação.',
  'Aguardando Peças': 'Serviço aprovado. Estamos aguardando a chegada das peças.',
  'Em Andamento': 'Nosso técnico está trabalhando no seu equipamento.',
  'Finalizado': 'Tudo pronto! Seu equipamento já pode ser retirado.',
  'Entregue': 'Equipamento entregue. Obrigado pela confiança!',
};

let main = document.getElementById('pMain');
export const setMain = (el) => { main = el; ligarCliques(); };
const token = decodeURIComponent(location.pathname.split('/')[2] || '');

function erro(msg) {
  main.innerHTML = `<div class="card p-empty"><i class="fa-solid fa-link-slash"></i><h2>Link não encontrado</h2><p>${esc(msg)}</p></div>`;
}

function addDias(d, n) { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); }

function cardOS(o, emp, aberta) {
  const passo = PASSO[o.status] ?? 1;
  const itens = o.itens || [];
  const garantiaAte = o.conclusao && o.garantia_dias ? addDias(o.conclusao, o.garantia_dias) : '';
  const naGarantia = garantiaAte && garantiaAte >= new Date().toISOString().slice(0, 10);
  const aprovar = o.status === 'Aguardando Aprovação' && waLink(emp.whatsapp || emp.telefone, `Olá! Aprovo o orçamento da OS #${o.numero} (${o.equipamento}) no valor de ${money(o.total)}.`);
  const duvida = waLink(emp.whatsapp || emp.telefone, `Olá! Tenho uma dúvida sobre a OS #${o.numero} (${o.equipamento}).`);
  return `<article class="card p-os ${aberta ? 'open' : ''}">
    <button class="p-os-head" aria-expanded="${aberta}">
      <span class="p-ic"><i class="fa-solid fa-${/smart|cel|iphone/i.test(o.equipamento) ? 'mobile-screen' : /desk|comput|pc/i.test(o.equipamento) ? 'desktop' : /impress/i.test(o.equipamento) ? 'print' : 'laptop'}"></i></span>
      <span class="p-os-tit"><small>OS #${o.numero} · entrada ${fmtDate(o.entrada)}</small><strong>${esc(o.equipamento)}${o.modelo ? ' · ' + esc(o.modelo) : ''}</strong></span>
      <span class="p-status s${passo}">${esc(o.status)}</span>
      <i class="fa-solid fa-chevron-down p-chev"></i>
    </button>
    <div class="p-os-body">
      <p class="p-frase">${esc(FRASE[o.status] || '')}</p>
      <ol class="p-steps">${ETAPAS.map(([n, ic], i) => `<li class="${i < passo ? 'done' : i === passo ? 'now' : ''}"><span><i class="fa-solid fa-${i < passo ? 'check' : ic}"></i></span><small>${n}</small></li>`).join('')}</ol>
      ${passo <= 2 && emp.taxa > 0 ? `<div class="p-info"><i class="fa-solid fa-circle-info"></i><span>A análise e o orçamento custam <strong>${money(emp.taxa)}</strong>, cobrados só se você não aprovar o serviço.</span></div>` : ''}
      ${o.previsao && passo < 4 ? `<div class="p-info"><i class="fa-regular fa-calendar"></i> Previsão de entrega: <strong>${fmtDate(o.previsao)}</strong></div>` : ''}
      ${garantiaAte ? `<div class="p-info ${naGarantia ? 'ok' : ''}"><i class="fa-solid fa-shield-halved"></i> ${naGarantia ? 'Em garantia até' : 'Garantia encerrada em'} <strong>${fmtDate(garantiaAte)}</strong></div>` : ''}
      <div class="p-sec"><h4>Defeito informado</h4><p>${esc(o.defeito || '—')}</p></div>
      ${o.laudo ? `<div class="p-sec"><h4>Laudo técnico</h4><p>${esc(o.laudo)}</p></div>` : ''}
      ${(o.fotos || []).length ? `<div class="p-sec"><h4>Fotos do seu equipamento</h4>${ETAPAS_FOTO.filter(([k]) => o.fotos.some((f) => f.etapa === k)).map(([k, nome]) => `<div class="p-fotos-etapa"><small>${nome}</small><div class="foto-grid">${o.fotos.filter((f) => f.etapa === k).map((f) => `<figure class="foto"><img alt="" data-foto="${esc(f.id)}" data-leg="${nome} · OS #${o.numero}"></figure>`).join('')}</div></div>`).join('')}</div>` : ''}
      ${itens.length ? `<div class="p-sec"><h4>Orçamento</h4><div class="p-itens">
        ${itens.map((i) => `<div><span>${i.qtd > 1 ? i.qtd + '× ' : ''}${esc(i.nome)}</span><span class="mono">${money(i.qtd * i.preco)}</span></div>`).join('')}
        ${o.desconto ? `<div class="muted"><span>Desconto</span><span class="mono">− ${money(o.desconto)}</span></div>` : ''}
        <div class="p-total"><span>Total</span><span class="mono">${money(o.total)}</span></div></div></div>` : ''}
      ${(o.etapas || []).length ? `<div class="p-sec"><h4>Histórico</h4><ul class="p-hist">${o.etapas.slice().reverse().map((h) => `<li><strong>${esc(h.txt)}</strong><small>${new Date(h.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</small></li>`).join('')}</ul></div>` : ''}
      <div class="p-acts">
        ${aprovar ? `<a class="btn btn-primary" href="${esc(aprovar)}" target="_blank" rel="noopener"><i class="fa-solid fa-check"></i> Aprovar orçamento</a>` : ''}
        ${duvida ? `<a class="btn" href="${esc(duvida)}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp"></i> Tirar dúvida</a>` : ''}
      </div>
    </div>
  </article>`;
}

export function render(d) {
  const emp = d.empresa || {};
  if (document.getElementById('pEmpresa')) document.getElementById('pEmpresa').textContent = emp.nome || 'Patrick Fernando Tecnologia';
  if (!window.__modoConta) document.title = `Acompanhe seu serviço — ${emp.nome || 'Patrick Fernando Tecnologia'}`;
  const falar = waLink(emp.whatsapp || emp.telefone, 'Olá! Vim pelo link de acompanhamento.');
  const fb = document.getElementById('pFalar');
  if (falar && fb) { fb.href = falar; fb.classList.remove('hidden'); }
  const oss = d.os || [];
  const abertas = oss.filter((o) => !['Entregue'].includes(o.status));
  const fechadas = oss.filter((o) => o.status === 'Entregue');
  main.innerHTML = `
    <section class="p-hero"><h1>Olá${d.cliente ? ', ' + esc(d.cliente) : ''}!</h1>
      <p>${abertas.length ? `Você tem <strong>${abertas.length}</strong> ${abertas.length > 1 ? 'serviços em andamento' : 'serviço em andamento'}. Esta página se atualiza sozinha.` : 'Nenhum serviço em andamento no momento.'}</p></section>
    ${abertas.map((o, i) => cardOS(o, emp, i === 0)).join('')}
    ${fechadas.length ? `<h3 class="p-grupo">Serviços anteriores</h3>${fechadas.map((o) => cardOS(o, emp, false)).join('')}` : ''}
    ${!oss.length ? `<div class="card p-empty"><i class="fa-solid fa-clipboard-check"></i><p>Assim que você deixar um equipamento conosco, ele aparece aqui.</p></div>` : ''}
    ${(d.compras || []).length ? `<h3 class="p-grupo">Suas compras</h3><div class="card p-compras">${d.compras.map((v) => `<div class="p-compra"><div><strong>Pedido #${v.numero}</strong><small>${fmtDate(v.data)} · ${esc(v.forma || '')}</small><span>${(v.itens || []).map((i) => `${i.qtd}× ${esc(i.nome)}`).join(', ')}</span></div><b class="mono">${money(v.total)}</b></div>`).join('')}</div>` : ''}
    ${!window.__modoConta && token ? `<a class="card p-conta" href="/minha-conta?t=${encodeURIComponent(token)}"><i class="fa-solid fa-user-plus"></i><div><strong>Crie sua conta</strong><span>Acompanhe todos os seus serviços e compras em um só lugar, com login e senha.</span></div><i class="fa-solid fa-chevron-right"></i></a>` : ''}`;
  const foot = document.getElementById('pFoot');
  if (foot) foot.innerHTML = `<strong>${esc(emp.nome || '')}</strong>${emp.endereco ? `<br>${esc(emp.endereco)}` : ''}${emp.telefone ? `<br>${esc(fmtPhone(emp.telefone))}` : ''}${emp.garantia ? `<details><summary>Termo de garantia</summary><p>${esc(emp.garantia)}</p></details>` : ''}`;
}

const fotoCache = new Map();
export function carregarFotos(ler) {
  main.querySelectorAll('img[data-foto]:not([src])').forEach(async (img) => {
    const id = img.dataset.foto;
    if (!fotoCache.has(id)) fotoCache.set(id, ler(id).catch(() => null));
    const u = await fotoCache.get(id);
    if (u) img.src = u; else img.closest('.foto').classList.add('erro');
  });
}
function ligarCliques() { if (!main || main.__lig) return; main.__lig = 1; main.addEventListener('click', (e) => {
  const im = e.target.closest('img[data-foto]');
  if (im?.src) { abrirFoto(im.src, im.dataset.leg); return; }
  const h = e.target.closest('.p-os-head');
  if (!h) return;
  const card = h.parentElement;
  card.classList.toggle('open');
  h.setAttribute('aria-expanded', card.classList.contains('open'));
}); }
ligarCliques();

if (!window.__portalTeste && !window.__modoConta) {
  if (!/^([a-z2-9]{10}|[A-Za-z0-9_-]{20,})$/.test(token)) erro('Confira se o link foi copiado inteiro.');
  else {
    const db = getFirestore(initializeApp(firebaseConfig));
    const ler = async (id) => { const d = await getDoc(doc(db, 'osFotos', id)); return d.exists() ? d.data().img : null; };
    // Mantém abertos os cartões que o cliente expandiu quando chega atualização
    onSnapshot(doc(db, 'portal', token), (s) => {
      if (!s.exists()) return erro('Este link de acompanhamento não existe ou foi desativado. Fale com a loja.');
      const abertos = [...main.querySelectorAll('.p-os.open .p-os-tit small')].map((x) => x.textContent);
      render(s.data());
      if (abertos.length) main.querySelectorAll('.p-os').forEach((c) => c.classList.toggle('open', abertos.includes(c.querySelector('.p-os-tit small').textContent)));
      carregarFotos(ler);
    }, () => erro('Não foi possível carregar. Verifique sua internet.'));
  }
}
