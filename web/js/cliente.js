// Página pública do cliente: lê portal/{token} (cópia resumida publicada pela loja).
import { initializeApp } from '/vendor/firebase/firebase-app.js';
import { getFirestore, doc, onSnapshot } from '/vendor/firebase/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import { esc, money, fmtDate, waLink, fmtPhone } from './ui.js';
import { ETAPAS_FOTO, abrirFoto } from './fotos.js';
import { gerarPDF, CSS as CSS_DOC } from './pdf.js';
import { getDoc, setDoc, serverTimestamp, collection } from '/vendor/firebase/firebase-firestore.js';
import { configCompleta, horarios, hojeISO, addDias, fmtDataLonga, DIAS_CURTOS, diaSemana, expediente } from './agenda-calc.js';

const ETAPAS = [
  ['Recebido', 'inbox'],
  ['Em análise', 'magnifying-glass'],
  ['Orçamento', 'file-invoice-dollar'],
  ['Em reparo', 'screwdriver-wrench'],
  ['Pronto', 'circle-check'],
  ['Entregue', 'hand-holding-heart'],
];
const PASSO = { 'Orçamento recusado': 4, 'Orçamento': 1, 'Aguardando Análise': 1, 'Aguardando Aprovação': 2, 'Aguardando Peças': 3, 'Em Andamento': 3, 'Finalizado': 4, 'Entregue': 5 };
const FRASE = {
  'Aguardando Análise': 'Recebemos seu equipamento e ele está na fila para análise técnica.',
  'Orçamento': 'Estamos preparando o orçamento do seu serviço.',
  'Aguardando Aprovação': 'O orçamento está pronto e aguarda a sua aprovação.',
  'Aguardando Peças': 'Serviço aprovado. Estamos aguardando a chegada das peças.',
  'Em Andamento': 'Nosso técnico está trabalhando no seu equipamento.',
  'Finalizado': 'Tudo pronto! Seu equipamento já pode ser retirado.',
  'Orçamento recusado': 'Você não aprovou o orçamento. O equipamento já pode ser retirado.',
  'Entregue': 'Equipamento entregue. Obrigado pela confiança!',
};

let main = document.getElementById('pMain');
export const setMain = (el) => { main = el; ligarCliques(); };
const token = decodeURIComponent(location.pathname.split('/')[2] || '');

function erro(msg) {
  main.innerHTML = `<div class="card p-empty"><i class="fa-solid fa-link-slash"></i><h2>Link não encontrado</h2><p>${esc(msg)}</p></div>`;
}


function cardOS(o, emp, aberta, agenda = []) {
  const visita = agenda.filter((a) => a.data >= hojeISO() && ['Solicitado', 'Agendado', 'Confirmado'].includes(a.status) && (a.osId === o.id || a.osNumero === o.numero))[0];
  const passo = PASSO[o.status] ?? 1;
  const itens = o.itens || [];
  const garantiaAte = o.conclusao && o.garantia_dias ? addDias(o.conclusao, o.garantia_dias) : '';
  const naGarantia = garantiaAte && garantiaAte >= new Date().toISOString().slice(0, 10);
  const decidir = o.status === 'Aguardando Aprovação' && (o.itens || []).length > 0 && tokenAtual;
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
      ${visita ? `<div class="p-info ok"><i class="fa-regular fa-calendar-check"></i> Visita agendada: <strong>${esc(fmtDataLonga(visita.data))} às ${esc(visita.hora)}</strong>${visita.status === 'Solicitado' ? ' (aguardando confirmação)' : ''}</div>` : ''}
      ${garantiaAte ? `<div class="p-info ${naGarantia ? 'ok' : ''}"><i class="fa-solid fa-shield-halved"></i> ${naGarantia ? 'Em garantia até' : 'Garantia encerrada em'} <strong>${fmtDate(garantiaAte)}</strong></div>` : ''}
      <div class="p-sec"><h4>Defeito informado</h4><p>${esc(o.defeito || '—')}</p></div>
      ${o.checklist?.itens?.length ? `<div class="p-sec"><h4>Testes realizados</h4><ul class="p-ck">${o.checklist.itens.map((i) => `<li class="${i.v === 'ok' ? 'ok' : 'df'}"><i class="fa-solid fa-${i.v === 'ok' ? 'circle-check' : 'circle-xmark'}"></i>${esc(i.n)}<small>${i.v === 'ok' ? 'OK' : 'Defeito'}</small></li>`).join('')}</ul></div>` : ''}
      ${o.laudo ? `<div class="p-sec"><h4>Laudo técnico</h4><p>${esc(o.laudo)}</p></div>` : ''}
      ${(o.fotos || []).length ? `<div class="p-sec"><h4>Fotos do seu equipamento</h4>${ETAPAS_FOTO.filter(([k]) => o.fotos.some((f) => f.etapa === k)).map(([k, nome]) => `<div class="p-fotos-etapa"><small>${nome}</small><div class="foto-grid">${o.fotos.filter((f) => f.etapa === k).map((f) => `<figure class="foto"><img alt="" data-foto="${esc(f.id)}" data-leg="${nome} · OS #${o.numero}"></figure>`).join('')}</div></div>`).join('')}</div>` : ''}
      ${itens.length ? `<div class="p-sec"><h4>Orçamento</h4><div class="p-itens">
        ${itens.map((i) => `<div><span>${i.qtd > 1 ? i.qtd + '× ' : ''}${esc(i.nome)}</span><span class="mono">${money(i.qtd * i.preco)}</span></div>`).join('')}
        ${o.desconto ? `<div class="muted"><span>Desconto</span><span class="mono">− ${money(o.desconto)}</span></div>` : ''}
        <div class="p-total"><span>Total</span><span class="mono">${money(o.total)}</span></div></div></div>` : ''}
      ${(o.etapas || []).length ? `<div class="p-sec"><h4>Histórico</h4><ul class="p-hist">${o.etapas.slice().reverse().map((h) => `<li><strong>${esc(h.txt)}</strong><small>${new Date(h.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</small></li>`).join('')}</ul></div>` : ''}
      ${decidir ? `<div class="p-decisao" data-decisao="${o.numero}" data-total="${esc(money(o.total))}">
        <p>O que você decide sobre este orçamento de <strong>${money(o.total)}</strong>?</p>
        <div class="p-acts"><button class="btn btn-primary" data-acao="aprovar"><i class="fa-solid fa-check"></i> Aprovar orçamento</button><button class="btn" data-acao="recusar"><i class="fa-solid fa-xmark"></i> Não aprovar</button></div>
      </div>` : ''}
      <div class="p-acts">
        ${(o.itens || []).length ? `<button class="btn" data-ver="${o.numero}"><i class="fa-solid fa-eye"></i> Ver ${PRE.includes(o.status) ? 'orçamento' : 'OS'}</button><button class="btn" data-pdf="${o.numero}"><i class="fa-solid fa-file-pdf"></i> Baixar PDF</button>` : ''}
        ${duvida ? `<a class="btn" href="${esc(duvida)}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp"></i> Tirar dúvida</a>` : ''}
      </div>
    </div>
  </article>`;
}

let tokenAtual = '';
let dadosAtuais = null;
export function render(d) {
  tokenAtual = d.__token || token;
  dadosAtuais = d;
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
    ${htmlAgenda(d)}
    ${abertas.map((o, i) => cardOS(o, emp, i === 0, d.agenda || [])).join('')}
    ${fechadas.length ? `<h3 class="p-grupo">Serviços anteriores</h3>${fechadas.map((o) => cardOS(o, emp, false, d.agenda || [])).join('')}` : ''}
    ${!oss.length ? `<div class="card p-empty"><i class="fa-solid fa-clipboard-check"></i><p>Assim que você deixar um equipamento conosco, ele aparece aqui.</p></div>` : ''}
    ${(d.compras || []).length ? `<h3 class="p-grupo">Suas compras</h3><div class="card p-compras">${d.compras.map((v) => `<div class="p-compra"><div><strong>Pedido #${v.numero}</strong><small>${fmtDate(v.data)} · ${esc(v.forma || '')}</small><span>${(v.itens || []).map((i) => `${i.qtd}× ${esc(i.nome)}`).join(', ')}</span></div><b class="mono">${money(v.total)}</b></div>`).join('')}</div>` : ''}
    ${!window.__modoConta && token ? `<a class="card p-conta" href="/minha-conta?t=${encodeURIComponent(token)}"><i class="fa-solid fa-user-plus"></i><div><strong>Crie sua conta</strong><span>Acompanhe todos os seus serviços e compras em um só lugar, com login e senha.</span></div><i class="fa-solid fa-chevron-right"></i></a>` : ''}`;
  verRespostas();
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
// Resposta ao orçamento: grava respostas/{token}_{os}; a equipe recebe o aviso e o status muda sozinho.
const fs = () => getFirestore();
function mostrarResposta(box, r) {
  const quando = r.em?.toDate ? r.em.toDate().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'agora';
  box.innerHTML = `<div class="p-info ${r.acao === 'aprovar' ? 'ok' : ''}"><i class="fa-solid fa-${r.acao === 'aprovar' ? 'circle-check' : 'circle-xmark'}"></i><span>Você ${r.acao === 'aprovar' ? '<strong>aprovou</strong>' : '<strong>não aprovou</strong>'} este orçamento (${quando}). A loja já foi avisada.</span></div>`;
}
function verRespostas() {
  main.querySelectorAll('[data-decisao]').forEach(async (box) => {
    try { const r = await getDoc(doc(fs(), 'respostas', `${tokenAtual}_${box.dataset.decisao}`)); if (r.exists()) mostrarResposta(box, r.data()); } catch {}
  });
}
async function responder(btn) {
  const box = btn.closest('[data-decisao]');
  const acao = btn.dataset.acao;
  const n = Number(box.dataset.decisao);
  const txt = acao === 'aprovar' ? `Confirmar a aprovação do orçamento de ${box.dataset.total}? O serviço será iniciado.` : 'Confirmar que você não aprova o orçamento? O equipamento ficará disponível para retirada e a taxa de análise será cobrada.';
  if (!confirm(txt)) return;
  box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    await setDoc(doc(fs(), 'respostas', `${tokenAtual}_${n}`), { token: tokenAtual, os: n, acao, em: serverTimestamp() });
    mostrarResposta(box, { acao });
  } catch (e) {
    const r = await getDoc(doc(fs(), 'respostas', `${tokenAtual}_${n}`)).catch(() => null);
    if (r?.exists()) mostrarResposta(box, r.data());
    else { alert('Não foi possível enviar. Verifique a internet e tente de novo.'); box.querySelectorAll('button').forEach((b) => { b.disabled = false; }); }
  }
}
// ---------- PDF do orçamento / OS (gerado no aparelho do cliente) ----------
const PRE = ['Orçamento', 'Aguardando Análise', 'Aguardando Aprovação'];
function docPortal(o, emp, nome) {
  const orc = PRE.includes(o.status);
  const itens = o.itens || [];
  const sub = itens.reduce((t, i) => t + i.qtd * i.preco, 0);
  const ck = o.checklist?.itens || [];
  return `<div class="pg">
    <div class="top"><div class="emp"><img src="${location.origin}/img/spider-logo-512.png" alt=""><div><h1>${esc(emp.nome || 'Patrick Fernando Tecnologia')}</h1>
      ${emp.endereco ? `<div>${esc(emp.endereco)}</div>` : ''}<div>${esc([emp.telefone && fmtPhone(emp.telefone), emp.whatsapp && 'WhatsApp ' + fmtPhone(emp.whatsapp)].filter(Boolean).join(' · '))}</div></div></div>
      <div class="num"><span class="tag">${orc ? 'Orçamento' : 'Ordem de serviço'}</span><h2>OS #${o.numero}</h2><div>Entrada ${fmtDate(o.entrada)}${o.previsao ? ' · Previsão ' + fmtDate(o.previsao) : ''} · ${esc(o.status)}</div></div></div>
    <h3>Cliente</h3><div class="box">${esc(nome || '—')}</div>
    <h3>Equipamento</h3><div class="grid"><div><b>Equipamento</b> ${esc(o.equipamento)}</div><div><b>Marca/modelo</b> ${esc(o.modelo || '—')}</div></div>
    <h3>Defeito relatado</h3><div class="box">${esc(o.defeito || '—')}</div>
    ${ck.length ? `<h3>Testes realizados${o.checklist.nome ? ' — ' + esc(o.checklist.nome) : ''}</h3><div class="ck">${ck.map((i) => `<div><span>${esc(i.n)}</span><b class="${i.v === 'ok' ? 'ok' : 'df'}">${i.v === 'ok' ? '✓ OK' : '✗ Defeito'}</b></div>`).join('')}</div>` : ''}
    ${o.laudo ? `<h3>Laudo técnico</h3><div class="box">${esc(o.laudo)}</div>` : ''}
    <h3>${orc ? 'Orçamento' : 'Produtos e serviços'}</h3><table><thead><tr><th>Descrição</th><th class="r">Qtd</th><th class="r">Unitário</th><th class="r">Subtotal</th></tr></thead><tbody>
      ${itens.map((i) => `<tr><td>${esc(i.nome)}</td><td class="r">${i.qtd}</td><td class="r">${money(i.preco)}</td><td class="r">${money(i.qtd * i.preco)}</td></tr>`).join('')}</tbody></table>
    <div class="tot"><div><span>Subtotal</span><span>${money(sub)}</span></div>${o.desconto ? `<div><span>Desconto</span><span>− ${money(o.desconto)}</span></div>` : ''}<div class="g"><span>Total</span><span>${money(o.total)}</span></div></div>
    ${orc && emp.taxa > 0 ? `<div class="aviso"><b>Taxa de análise:</b> a análise técnica e o orçamento custam <b>${money(emp.taxa)}</b>, cobrados somente se o serviço não for aprovado.</div>` : ''}
    ${o.garantia_dias ? `<h3>Garantia — ${o.garantia_dias} dias</h3>${emp.garantia ? `<div class="leg">${esc(emp.garantia)}</div>` : ''}` : ''}
    <div class="foot">Documento gerado em ${new Date().toLocaleString('pt-BR')} pela página de acompanhamento</div></div>`;
}
// Visualizar: mostra o mesmo documento do PDF numa janela por cima da página (funciona em qualquer celular)
function verDocumento(numero) {
  const d = dadosAtuais || {};
  const o = (d.os || []).find((x) => String(x.numero) === String(numero));
  if (!o) return;
  const titulo = `${PRE.includes(o.status) ? 'Orçamento' : 'OS'} #${o.numero}`;
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap" rel="stylesheet"><style>${CSS_DOC}
    body{background:#e9ebef}.pg{background:#fff;max-width:190mm;width:auto;margin:16px auto;padding:22px;border-radius:10px;box-shadow:0 6px 30px rgba(0,0,0,.12)}
    @media(max-width:640px){.pg{margin:0;border-radius:0;padding:16px}.top{flex-direction:column}.num{text-align:left}.grid,.ck{grid-template-columns:1fr}.tot{width:100%}th,td{padding:6px 4px}}</style></head>
    <body>${docPortal(o, d.empresa || {}, d.contato?.nome || d.cliente)}</body></html>`;
  const v = document.createElement('div');
  v.className = 'p-viewer';
  v.innerHTML = `<div class="p-viewer-bar"><strong>${esc(titulo)}</strong><button class="btn btn-sm" data-pdf="${o.numero}"><i class="fa-solid fa-download"></i> Baixar PDF</button><button class="btn btn-sm" data-fechar aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button></div><iframe title="${esc(titulo)}"></iframe>`;
  v.querySelector('iframe').srcdoc = html;
  const fechar = () => { v.remove(); document.body.style.overflow = ''; removeEventListener('keydown', esc_); };
  const esc_ = (e) => { if (e.key === 'Escape') fechar(); };
  v.addEventListener('click', (e) => { if (e.target.closest('[data-fechar]')) fechar(); const b = e.target.closest('[data-pdf]'); if (b) baixarPDF(b); });
  addEventListener('keydown', esc_);
  document.body.appendChild(v); document.body.style.overflow = 'hidden';
}

async function baixarPDF(btn) {
  const d = dadosAtuais || {};
  const o = (d.os || []).find((x) => String(x.numero) === btn.dataset.pdf);
  if (!o) return;
  const txt = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Gerando PDF…';
  try {
    const blob = await gerarPDF(docPortal(o, d.empresa || {}, d.contato?.nome || d.cliente));
    const nome = `${PRE.includes(o.status) ? 'Orcamento' : 'OS'}-${o.numero}.pdf`;
    const file = new File([blob], nome, { type: 'application/pdf' });
    // No celular abre "compartilhar/salvar"; no computador baixa direto
    if (navigator.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try { await navigator.share({ files: [file], title: nome }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  } catch (e) { console.error(e); alert('Não foi possível gerar o PDF. Verifique a internet e tente de novo.'); }
  finally { btn.disabled = false; btn.innerHTML = txt; }
}

function ligarCliques() { if (!main || main.__lig) return; main.__lig = 1; main.addEventListener('click', (e) => {
  const pdf = e.target.closest('[data-pdf]');
  if (pdf) { baixarPDF(pdf); return; }
  const ver = e.target.closest('[data-ver]');
  if (ver) { verDocumento(ver.dataset.ver); return; }
  const ac = e.target.closest('[data-acao]');
  if (ac) { responder(ac); return; }
  if (e.target.closest('[data-agendar]')) { abrirAgendar(); return; }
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

// ---------- Agenda: horários marcados e pedido de horário ----------
const ROTULO_AG = { Solicitado: ['Aguardando confirmação da loja', 'pend'], Agendado: ['Marcado', 'ok'], Confirmado: ['Confirmado', 'ok'], Atendido: ['Atendido', 'fim'], Faltou: ['Não compareceu', 'fim'], Cancelado: ['Cancelado', 'fim'] };
const pedidoLocal = () => { try { return JSON.parse(sessionStorage.getItem('pf-pedido-ag') || 'null'); } catch { return null; } };

function htmlAgenda(d) {
  const hoje = hojeISO();
  const lista = (d.agenda || []).filter((a) => a.data >= hoje && ['Solicitado', 'Agendado', 'Confirmado'].includes(a.status));
  const p = pedidoLocal();
  if (p && !lista.some((a) => a.data === p.data && a.hora === p.hora) && p.data >= hoje) lista.push({ ...p, status: 'Solicitado' });
  else if (p) sessionStorage.removeItem('pf-pedido-ag');
  const pode = tokenAtual && agendaPub && agendaPub !== false;
  if (agendaPub === null && tokenAtual) {
    agendaPub = undefined;
    lerAgendaPublica().then((x) => { agendaPub = x ? true : false; atualizarAgenda(); }).catch(() => { agendaPub = false; });
  }
  if (!lista.length && !pode) return '';
  return `<section class="card p-agenda">
    <div class="p-agenda-h"><span class="p-ic"><i class="fa-regular fa-calendar-check"></i></span><div><strong>Atendimento na loja</strong><small>${lista.length ? 'Seus horários marcados' : 'Marque um horário para vir à loja, sem fila.'}</small></div>
      ${pode ? `<button class="btn btn-sm btn-primary" data-agendar><i class="fa-solid fa-plus"></i> Agendar</button>` : ''}</div>
    ${lista.map((a) => { const [r, c] = ROTULO_AG[a.status] || [a.status, '']; return `<div class="p-ag-item"><div><b>${esc(fmtDataLonga(a.data))} às ${esc(a.hora)}</b><small>${esc(a.tipo || '')}${a.equipamento ? ' · ' + esc(a.equipamento) : ''}</small></div><span class="p-ag-st ${c}">${esc(r)}</span></div>`; }).join('')}
  </section>`;
}

let agendaPub = null; // null = não carregou; false = desligada
// Troca só o bloco da agenda (sem redesenhar a página e as fotos)
function atualizarAgenda() {
  if (!dadosAtuais || !main) return;
  const html = htmlAgenda(dadosAtuais);
  const atual = main.querySelector('.p-agenda');
  if (atual) atual.outerHTML = html || '';
  else if (html) main.querySelector('.p-hero')?.insertAdjacentHTML('afterend', html);
}
async function lerAgendaPublica() {
  const s = await getDoc(doc(fs(), 'agendaPublica', 'geral'));
  if (!s.exists()) return null;
  const d = s.data();
  if (d.cfg?.portalAtivo === false) return null;
  return d;
}

async function abrirAgendar() {
  const v = document.createElement('div');
  v.className = 'p-viewer p-ag-modal';
  v.innerHTML = `<div class="p-ag-caixa"><div class="p-ag-topo"><strong>Agendar horário na loja</strong><button class="btn btn-sm" data-fechar aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button></div><div class="p-ag-corpo"><div class="p-loading"><div class="spinner"></div></div></div></div>`;
  document.body.appendChild(v); document.body.style.overflow = 'hidden';
  const fechar = () => { v.remove(); document.body.style.overflow = ''; };
  v.addEventListener('click', (e) => { if (e.target === v || e.target.closest('[data-fechar]')) fechar(); });
  const corpo = v.querySelector('.p-ag-corpo');
  let pub;
  try { pub = await lerAgendaPublica(); } catch { pub = null; }
  if (!pub) { corpo.innerHTML = `<p class="p-frase">O agendamento pelo site não está disponível agora. Fale com a loja pelo WhatsApp.</p>`; return; }
  const cfg = configCompleta(pub.cfg);
  const tipos = pub.cfg.tipos?.length ? pub.cfg.tipos : cfg.tipos.filter((t) => t.portal !== false);
  const ant = (Number(pub.cfg.antecedenciaHoras) || 0) * 60;
  const escolha = { tipo: tipos[0]?.nome, dur: tipos[0]?.duracao || 30, data: '', hora: '' };
  const livres = (data) => horarios(cfg, data, (pub.ocup || {})[data] || [], escolha.dur, { antecedenciaMin: ant }).filter((h) => h.livre);
  const dias = () => {
    const out = [];
    for (let i = 0; i <= (Number(pub.cfg.diasPortal) || 21) && out.length < 30; i++) {
      const d = addDias(hojeISO(), i);
      if (!expediente(cfg, d).aberto) continue;
      out.push({ d, n: livres(d).length });
    }
    return out;
  };
  const desenhar = () => {
    const ds = dias();
    if (!escolha.data || !ds.some((x) => x.d === escolha.data && x.n)) escolha.data = ds.find((x) => x.n)?.d || '';
    const hs = escolha.data ? livres(escolha.data) : [];
    if (!hs.some((h) => h.hora === escolha.hora)) escolha.hora = '';
    corpo.innerHTML = `
      ${pub.empresa?.endereco ? `<div class="p-info"><i class="fa-solid fa-location-dot"></i><span>${esc(pub.empresa.endereco)}</span></div>` : ''}
      <h4>1. O que você precisa?</h4>
      <div class="p-ag-chips">${tipos.map((t) => `<button class="p-ag-chip ${t.nome === escolha.tipo ? 'sel' : ''}" data-tipo="${esc(t.nome)}" data-dur="${Number(t.duracao) || 30}">${esc(t.nome)}</button>`).join('')}</div>
      <h4>2. Escolha o dia</h4>
      <div class="p-ag-dias">${ds.map((x) => `<button class="p-ag-dia ${x.d === escolha.data ? 'sel' : ''}" data-dia="${x.d}" ${x.n ? '' : 'disabled'}><small>${DIAS_CURTOS[diaSemana(x.d)]}</small><b>${x.d.slice(8, 10)}/${x.d.slice(5, 7)}</b><small>${x.n ? `${x.n} livre${x.n > 1 ? 's' : ''}` : 'lotado'}</small></button>`).join('') || '<p class="p-frase">Nenhum dia disponível nas próximas semanas.</p>'}</div>
      ${escolha.data ? `<h4>3. Escolha o horário <small>${esc(fmtDataLonga(escolha.data))}</small></h4>
        <div class="p-ag-chips">${hs.map((h) => `<button class="p-ag-chip hora ${h.hora === escolha.hora ? 'sel' : ''}" data-hora="${h.hora}">${h.hora}</button>`).join('')}</div>` : ''}
      ${escolha.hora ? `<h4>4. Detalhes (opcional)</h4>
        <input class="p-ag-in" id="pagEquip" maxlength="120" placeholder="Equipamento (ex.: notebook Dell)" value="${esc(escolha.equip || '')}">
        <textarea class="p-ag-in" id="pagObs" maxlength="500" rows="2" placeholder="Conte o problema ou o que precisa">${esc(escolha.obs || '')}</textarea>
        <button class="btn btn-primary p-ag-ok" data-enviar><i class="fa-solid fa-check"></i> Pedir horário: ${esc(fmtDataLonga(escolha.data))} às ${esc(escolha.hora)}</button>
        <p class="p-ag-nota">A loja confirma pelo WhatsApp. Se precisar mudar, é só avisar.</p>` : ''}`;
  };
  desenhar();
  corpo.addEventListener('input', (e) => { if (e.target.id === 'pagEquip') escolha.equip = e.target.value; if (e.target.id === 'pagObs') escolha.obs = e.target.value; });
  corpo.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tipo]');
    if (t) { escolha.tipo = t.dataset.tipo; escolha.dur = Number(t.dataset.dur) || 30; desenhar(); return; }
    const dd = e.target.closest('[data-dia]');
    if (dd) { escolha.data = dd.dataset.dia; escolha.hora = ''; desenhar(); return; }
    const h = e.target.closest('[data-hora]');
    if (h) { escolha.hora = h.dataset.hora; desenhar(); corpo.querySelector('#pagEquip')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const env = e.target.closest('[data-enviar]');
    if (!env) return;
    env.disabled = true; env.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Enviando…';
    const pedido = { token: tokenAtual, data: escolha.data, hora: escolha.hora, tipo: escolha.tipo, equipamento: (escolha.equip || '').trim().slice(0, 120), obs: (escolha.obs || '').trim().slice(0, 500), nome: String(dadosAtuais?.contato?.nome || dadosAtuais?.cliente || '').slice(0, 80), em: serverTimestamp() };
    try {
      await setDoc(doc(collection(fs(), 'pedidosAgenda')), pedido);
      sessionStorage.setItem('pf-pedido-ag', JSON.stringify({ data: pedido.data, hora: pedido.hora, tipo: pedido.tipo, equipamento: pedido.equipamento }));
      corpo.innerHTML = `<div class="p-ag-sucesso"><i class="fa-solid fa-circle-check"></i><h3>Pedido enviado!</h3><p>${esc(fmtDataLonga(pedido.data))} às <b>${esc(pedido.hora)}</b><br>${esc(pedido.tipo)}</p><p>A loja vai confirmar pelo WhatsApp.</p><button class="btn btn-primary" data-fechar>Fechar</button></div>`;
      atualizarAgenda();
    } catch (err) {
      console.error(err);
      env.disabled = false; env.innerHTML = '<i class="fa-solid fa-check"></i> Tentar de novo';
      alert('Não foi possível enviar o pedido. Verifique a internet e tente de novo.');
    }
  });
}
