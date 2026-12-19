// WhatsApp: conversas do número conectado no Morgana, atendidas aqui dentro do sistema.
import { soEmojis, emojiApple, emojisNoHtml } from '../emoji.js';
import * as DB from '../db.js';
import { esc, icon, fmtPhone, fmtDate, money, digits, toast, norm, modal, go, confirmar } from '../ui.js';
import * as W from '../whats.js';
import { abrirFormOS } from './os.js';
import { abrirFormCliente } from './clientes.js';
import { autocomplete, clientesOrdenados, clienteSub, iniciais } from './common.js';
import { OS_ABERTAS, statusBadge, state } from '../state.js';
import { totaisOS } from './os.js';
import { enviarPDFNoWhats } from './imprimir.js';
import * as M from '../whats-modelos.js';
import { abrirConexao, seloEstado } from './whats-conexao.js';
import { proximosDoTelefone } from '../agenda.js';
import { abrirFormAgendamento, abrirAgendamento, badgeAg } from './agenda.js';
import { fmtDataLonga } from '../agenda-calc.js';

let el = null;
let conversas = [];
let carregouLista = false;
let aba = 'conversas';
let busca = '';
let abertaId = null;
let msgs = [];            // mensagens da conversa aberta (ordem crescente)
let fimHistorico = false;
let carregandoAntigas = false;
let respondendo = null;   // mensagem citada
let offs = [];
let timerLista = null;
let rascunhos = new Map();
let presencas = new Map(); // chave do contato -> { p: 'composing'|'recording', ate }
let timerPresenca = null;
let achadas = [];         // resultado da busca dentro das mensagens
let timerBusca = null;
let modoNota = false;     // compositor escrevendo nota interna
let gravador = null;      // gravação de áudio em andamento
let comFicha = W.prefs().painelCliente; // painel do cliente aberto (telas largas)
let popAtual = null;

const EMOJIS = '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😋 😜 🤪 🤗 🤔 🤐 😐 😑 😶 🙄 😏 😬 😌 😔 😪 😴 😷 🤒 🥵 🥶 😎 🤓 😕 😟 😮 😲 😳 🥺 😢 😭 😱 😤 😡 👍 👎 👌 ✌️ 🤞 🤝 🙏 👏 🙌 💪 👋 👉 👈 👆 👇 ☝️ ✋ 🤙 ❤️ 🧡 💛 💚 💙 💜 🖤 💔 💯 ✅ ❌ ⚠️ ❗ ❓ ⭐ 🔥 ✨ 🎉 🎁 📱 💻 🖥️ ⌨️ 🖱️ 🖨️ 🎮 🔋 🔌 💾 📦 🔧 🔨 🛠️ ⚙️ 📄 📎 📍 ⏰ 📅 💰 💳 🧾 🚚 🏪'.split(' ');
const REACOES = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

// ---------- janelinha flutuante (menus, emojis, mensagens prontas) ----------
function fecharPopup() { popAtual?.remove(); popAtual = null; document.removeEventListener('mousedown', foraPopup, true); }
function foraPopup(e) { if (popAtual && !popAtual.contains(e.target)) fecharPopup(); }
function popup(alvo, html, { acima = false, cls = '' } = {}) {
  fecharPopup();
  const p = document.createElement('div');
  p.className = `wa-pop ${cls}`;
  p.innerHTML = html;
  document.body.appendChild(p);
  const r = alvo.getBoundingClientRect ? alvo.getBoundingClientRect() : { left: alvo.x, right: alvo.x, top: alvo.y, bottom: alvo.y };
  const w = p.offsetWidth, h = p.offsetHeight;
  const y = acima || r.bottom + h > innerHeight - 8 ? r.top - h - 6 : r.bottom + 6;
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  p.style.top = Math.max(8, y) + 'px';
  setTimeout(() => document.addEventListener('mousedown', foraPopup, true));
  popAtual = p;
  return p;
}
function inserirNoCursor(ta, txt) {
  const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
  ta.value = ta.value.slice(0, a) + txt + ta.value.slice(b);
  ta.selectionStart = ta.selectionEnd = a + txt.length;
  ta.dispatchEvent(new Event('input'));
}

// ---------- utilidades ----------
const ts = (t) => Number(t?.last_message_at || 0);
const hora = (s) => new Date(s * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function quando(s) {
  if (!s) return '';
  const d = new Date(s * 1000), hoje = new Date();
  const ontem = new Date(); ontem.setDate(hoje.getDate() - 1);
  if (d.toDateString() === hoje.toDateString()) return hora(s);
  if (d.toDateString() === ontem.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: d.getFullYear() === hoje.getFullYear() ? undefined : '2-digit' });
}
function dia(s) {
  const d = new Date(s * 1000), hoje = new Date();
  const ontem = new Date(); ontem.setDate(hoje.getDate() - 1);
  if (d.toDateString() === hoje.toDateString()) return 'Hoje';
  if (d.toDateString() === ontem.toDateString()) return 'Ontem';
  const t = d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
  return t[0].toUpperCase() + t.slice(1);
}
const nomeConversa = (t) => t.contact_name || fmtPhone(t.contact_phone) || 'Sem nome';
const telConversa = (t) => (W.isGrupo(t) ? '' : fmtPhone(digits(t.contact_phone || t.wa_chat_id)));
const lida = (t) => !(Number(t.unread_count) > 0);
const texto = (m) => String(m.raw_body ?? m.body ?? m.caption ?? '');

// *negrito* _itálico_ ~riscado~ ```mono``` e links, depois de escapar
function formatar(s) {
  let h = esc(s);
  h = h.replace(/```([\s\S]+?)```/g, '<code>$1</code>')
    .replace(/(^|[\s(])\*(?!\s)([^*\n]+?)\*(?=[\s).,!?:;]|$)/g, '$1<b>$2</b>')
    .replace(/(^|[\s(])_(?!\s)([^_\n]+?)_(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>')
    .replace(/(^|[\s(])~(?!\s)([^~\n]+?)~(?=[\s).,!?:;]|$)/g, '$1<s>$2</s>')
    .replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
  return emojisNoHtml(h.replace(/\n/g, '<br>'));
}

// Cliente do cadastro com o mesmo telefone (compara DDD + 8 últimos dígitos)
function chaveFone(v) {
  let d = digits(v).replace(/^55(?=\d{10,11}$)/, '');
  if (d.length < 10) return null;
  return d.slice(0, 2) + d.slice(-8);
}
let indiceClientes = null;
function clienteDa(t) {
  if (!t || W.isGrupo(t)) return null;
  if (!indiceClientes) {
    indiceClientes = new Map();
    for (const c of DB.all('clientes')) { const k = chaveFone(c.telefone); if (k && !indiceClientes.has(k)) indiceClientes.set(k, c); }
  }
  return indiceClientes.get(chaveFone(t.contact_phone || t.wa_chat_id)) || null;
}

function avatar(t, cls = '') {
  const nome = nomeConversa(t);
  const ini = /^[+(\d]/.test(nome) ? icon('user') : esc(iniciais(nome) || '?');
  const url = W.mediaUrl(t.avatar_url);
  return `<span class="avatar wa-av ${cls}">${W.isGrupo(t) ? icon('users') : ini}${url ? `<img src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`;
}

function ticks(m) {
  if (!(m.from_me === 1 || m.from_me === true)) return '';
  const a = Number(m.ack ?? 1);
  if (m.failed || a < 0) return `<span class="wa-tick err" title="Não enviada">${icon('circle-exclamation')}</span>`;
  if (a === 0) return `<span class="wa-tick">${icon('clock')}</span>`;
  if (a === 1) return `<span class="wa-tick">${icon('check')}</span>`;
  return `<span class="wa-tick ${a >= 3 ? 'lido' : ''}">${icon('check-double')}</span>`;
}

// ---------- digitando / gravando áudio (como no WhatsApp) ----------
const PRESENCA_MS = { composing: 12000, recording: 60000 };
const chavesJid = (j) => { const s = String(j || ''); const u = s.split('@')[0].split(':')[0]; return [s, u].filter(Boolean); };
function atividade(t) {
  if (!t || W.isGrupo(t)) return null;
  const agora = Date.now();
  for (const k of [...chavesJid(t.wa_chat_id), digits(t.contact_phone || '')]) {
    const a = k && presencas.get(k);
    if (a && a.ate > agora) return a.p;
  }
  return null;
}
const htmlAtividade = (a) => a === 'recording'
  ? `<span class="wa-ativ">${icon('microphone')} gravando áudio…</span>`
  : `<span class="wa-ativ">digitando…</span>`;
function registrarPresenca(p) {
  if (!p || typeof p !== 'object') return;
  const ativo = p.presence === 'composing' || p.presence === 'recording';
  const chaves = new Set([...chavesJid(p.wa_chat_id), ...chavesJid(p.raw_jid)]);
  for (const k of chaves) {
    if (ativo) presencas.set(k, { p: p.presence, ate: Date.now() + PRESENCA_MS[p.presence] });
    else presencas.delete(k);
  }
  atualizarAtividade();
}
function pararPresenca(t) {
  if (!t) return;
  for (const k of [...chavesJid(t.wa_chat_id), digits(t.contact_phone || '')]) presencas.delete(k);
  atualizarAtividade();
}
function atualizarAtividade() {
  if (!el) return;
  desenharLista();
  const c = el.querySelector('#waTopo .wa-topo-c');
  if (c) {
    const a = atividade(aberta());
    c.classList.toggle('com-ativ', !!a);
    c.querySelector('.wa-topo-ativ').innerHTML = a ? htmlAtividade(a) : '';
  }
  // some sozinho se o aviso de pausa se perder
  clearTimeout(timerPresenca);
  const agora = Date.now();
  let prox = Infinity;
  for (const [k, v] of presencas) { if (v.ate <= agora) presencas.delete(k); else prox = Math.min(prox, v.ate); }
  if (prox < Infinity) timerPresenca = setTimeout(atualizarAtividade, prox - agora + 50);
}

// Prévia da última mensagem na lista, no formato do WhatsApp: ícone + "Foto", "Vídeo", "Áudio 0:12", "Figurinha"…
const PREV_TIPOS = {
  image: ['camera', 'Foto'], video: ['video', 'Vídeo'], audio: ['microphone', 'Áudio'], ptt: ['microphone', 'Áudio'],
  sticker: ['note-sticky', 'Figurinha'], document: ['file-lines', 'Documento'], attachment: ['file-lines', 'Documento'],
  location: ['location-dot', 'Localização'], contact: ['address-card', 'Contato'], poll: ['square-poll-horizontal', 'Enquete'], event: ['calendar', 'Evento'],
};
const PREV_ROTULOS = { imagem: 'image', foto: 'image', 'vídeo': 'video', video: 'video', 'áudio': 'audio', audio: 'audio', figurinha: 'sticker', documento: 'document', arquivo: 'document', 'localização': 'location', contato: 'contact', enquete: 'poll' };
function previa(t) {
  const meta = t.last_message_meta || {};
  let tipo = meta.message_type || meta.type;
  let s = String(t.last_message || meta.raw_body || meta.body || '').replace(/^\*[^*\n]+\*:\n/, '').trim();
  if (/^[^:\n]{1,40}: \[[^\]]+\]/.test(s)) s = s.replace(/^[^:\n]{1,40}: /, '');
  const mr = s.match(/^\[([^\]]+)\]\s*/);
  if (mr && PREV_ROTULOS[mr[1].toLowerCase()]) { tipo = tipo || PREV_ROTULOS[mr[1].toLowerCase()]; s = s.slice(mr[0].length).trim(); }
  const def = PREV_TIPOS[tipo];
  if (def) {
    let rot = s || def[1];
    if ((tipo === 'audio' || tipo === 'ptt') && !s) { const d = Number(meta.duration || meta.seconds || 0); rot = d ? `${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, '0')}` : 'Áudio'; }
    if ((tipo === 'document' || tipo === 'attachment') && !s && meta.filename) rot = meta.filename;
    s = `<span class="wa-prev-midia">${icon(def[0])}</span> ${esc(rot)}`;
  } else s = emojisNoHtml(esc(s), 16);
  const eu = t.last_message_from_me === 1 || t.last_message_from_me === true;
  return `${eu ? `<span class="wa-tick ${Number(t.last_message_ack) >= 3 ? 'lido' : ''}">${icon(Number(t.last_message_ack) >= 2 ? 'check-double' : 'check')}</span> ` : ''}${s}`;
}

// ---------- lista ----------
function filtradas() {
  const q = norm(busca.trim());
  const qd = digits(busca);
  return conversas
    .filter((t) => !t.archived || aba === 'arquivadas')
    .filter((t) => {
      if (aba === 'grupos') return W.isGrupo(t);
      if (aba === 'arquivadas') return t.archived;
      if (W.isGrupo(t)) return false;
      if (aba === 'naolidas') return !lida(t);
      return true;
    })
    .filter((t) => !q || norm(`${nomeConversa(t)} ${t.last_message || ''}`).includes(q) || (qd.length >= 4 && digits(t.contact_phone).includes(qd)))
    .sort((a, b) => (Number(b.pinned || 0) - Number(a.pinned || 0)) || ts(b) - ts(a));
}

function desenharLista() {
  const box = el?.querySelector('#waLista');
  if (!box) return;
  if (!carregouLista) { box.innerHTML = `<div class="wa-vazio">${icon('spinner fa-spin')} Carregando conversas…</div>`; return; }
  const lista = filtradas();
  const contar = (f) => conversas.filter(f).length;
  const nl = contar((t) => !W.isGrupo(t) && !t.archived && !lida(t));
  const ng = contar((t) => W.isGrupo(t) && !t.archived && !lida(t));
  el.querySelector('[data-aba="naolidas"] .n').textContent = nl || '';
  el.querySelector('[data-aba="grupos"] .n').textContent = ng || '';
  const achadasHtml = achadas.length ? `<div class="wa-sec">${icon('magnifying-glass')} Nas mensagens</div>` + achadas.map((h) => `<button class="wa-item wa-achada" data-t="${h.ticket_id}">
      ${avatar({ ...h, id: h.ticket_id })}
      <span class="wa-item-c"><span class="wa-l1"><strong>${esc(h.contact_name || fmtPhone(h.contact_phone) || 'Conversa')}</strong><time>${quando(h.timestamp)}</time></span>
      <span class="wa-l2"><span class="wa-prev">${h.from_me ? 'Você: ' : ''}${destacar(String(h.body || h.raw_body || ''), busca)}</span></span></span></button>`).join('') : '';
  if (!lista.length && !achadas.length) {
    box.innerHTML = `<div class="wa-vazio">${icon(busca ? 'magnifying-glass' : 'comments')}<p>${busca ? 'Nada encontrado.' : aba === 'naolidas' ? 'Tudo lido por aqui.' : 'Nenhuma conversa.'}</p></div>`;
    return;
  }
  box.innerHTML = lista.slice(0, 300).map((t) => {
    const cli = clienteDa(t);
    return `<button class="wa-item ${t.id === abertaId ? 'ativo' : ''} ${lida(t) ? '' : 'nova'}" data-t="${t.id}">
      ${avatar(t)}
      <span class="wa-item-c">
        <span class="wa-l1"><strong>${emojisNoHtml(esc(nomeConversa(t)), 17)}</strong><time>${quando(ts(t))}</time></span>
        <span class="wa-l2"><span class="wa-prev">${(() => { const a = atividade(t); return a ? htmlAtividade(a) : previa(t); })()}</span>
          ${t.pinned ? `<span class="wa-pin">${icon('thumbtack')}</span>` : ''}${t.muted ? `<span class="wa-pin">${icon('bell-slash')}</span>` : ''}
          ${lida(t) ? '' : `<span class="wa-n">${Number(t.unread_count) > 99 ? '99+' : Number(t.unread_count)}</span>`}</span>
        ${cli ? `<span class="wa-cli" title="Cliente cadastrado">${icon('id-card')} ${esc(cli.nome)}</span>` : ''}
      </span></button>`;
  }).join('') + achadasHtml;
}

// Trecho da mensagem em volta do que foi buscado, com o termo em destaque
function destacar(txt, q) {
  const t = txt.replace(/^\*[^*\n]+\*:\n/, '').replace(/\s+/g, ' ');
  const i = norm(t).indexOf(norm(q.trim()));
  if (i < 0) return esc(t.slice(0, 90));
  const ini = Math.max(0, i - 30), fim = i + q.trim().length;
  return `${ini ? '…' : ''}${esc(t.slice(ini, i))}<mark>${esc(t.slice(i, fim))}</mark>${esc(t.slice(fim, fim + 60))}`;
}

function buscarNasMensagens() {
  clearTimeout(timerBusca);
  const q = busca.trim();
  if (q.length < 3) { if (achadas.length) { achadas = []; desenharLista(); } return; }
  timerBusca = setTimeout(async () => {
    try {
      const r = await W.buscarMensagens(q);
      if (busca.trim() !== q) return;
      achadas = (Array.isArray(r) ? r : r?.results || r?.messages || []).filter((h) => !(h.is_internal_note === 1));
      desenharLista();
    } catch { /* a busca por nome continua valendo */ }
  }, 450);
}

// Menu da conversa: fixar, silenciar, arquivar, marcar como não lida
function menuConversa(t, alvo) {
  if (!t) return;
  const sim = (v) => v === 1 || v === true;
  const itens = [
    ['fixar', 'thumbtack', sim(t.pinned) ? 'Desafixar' : 'Fixar no topo', { pinned: sim(t.pinned) ? 0 : 1 }],
    ['silenciar', sim(t.muted) ? 'bell' : 'bell-slash', sim(t.muted) ? 'Reativar notificações' : 'Silenciar', sim(t.muted) ? { muted: false, muted_until: null } : { muted: true, muted_until: null }],
    ['naolida', lida(t) ? 'envelope' : 'envelope-open', lida(t) ? 'Marcar como não lida' : 'Marcar como lida', { unread_count: lida(t) ? 1 : 0 }],
    ['arquivar', 'box-archive', sim(t.archived) ? 'Desarquivar' : 'Arquivar', { archived: sim(t.archived) ? 0 : 1 }],
  ];
  const p = popup(alvo, itens.map(([k, ic, txt]) => `<button data-k="${k}">${icon(ic)} ${esc(txt)}</button>`).join(''), { cls: 'wa-pop-menu' });
  p.onclick = async (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    fecharPopup();
    const [k, , , patch] = itens.find((i) => i[0] === b.dataset.k);
    const antes = { ...t };
    Object.assign(t, Object.fromEntries(Object.entries(patch).map(([a, v]) => [a, v === true ? 1 : v === false ? 0 : v])));
    W.atualizarNaoLidas(conversas); desenharLista();
    if (t.id === abertaId && (k === 'naolida' && patch.unread_count || k === 'arquivar' && patch.archived)) go('/whatsapp');
    try { await W.alterarConversa(t.id, patch); }
    catch (err) { Object.assign(t, antes); desenharLista(); toast(err.message || 'Não foi possível alterar.', 'err'); }
  };
}

async function carregarConversas() {
  try {
    conversas = await W.listarConversas();
    carregouLista = true;
    W.atualizarNaoLidas(conversas);
    desenharLista();
    if (abertaId) desenharTopo();
  } catch (e) {
    console.error(e);
    const box = el?.querySelector('#waLista');
    if (box) box.innerHTML = `<div class="wa-vazio">${icon('plug-circle-xmark')}<p>${esc(e.message)}</p><button class="btn btn-sm" id="waTentar">Tentar de novo</button></div>`;
    el?.querySelector('#waTentar')?.addEventListener('click', carregarConversas);
  }
}
const recarregarLista = () => { clearTimeout(timerLista); timerLista = setTimeout(carregarConversas, 350); };

// ---------- conversa ----------
const aberta = () => conversas.find((t) => t.id === abertaId) || null;

function desenharTopo() {
  const t = aberta();
  const top = el?.querySelector('#waTopo');
  if (!top || !t) return;
  const cli = clienteDa(t);
  const osAbertas = cli ? DB.all('os').filter((o) => o.clienteId === cli.id && OS_ABERTAS(o)) : [];
  top.innerHTML = `<button class="icon-btn wa-voltar" id="waVoltar" title="Voltar">${icon('arrow-left')}</button>
    ${avatar(t)}
    <div class="wa-topo-c ${atividade(t) ? 'com-ativ' : ''}"><strong>${emojisNoHtml(esc(nomeConversa(t)), 17)}</strong><small class="wa-topo-ativ">${atividade(t) ? htmlAtividade(atividade(t)) : ''}</small><small class="wa-topo-info">${esc(telConversa(t))}${cli ? ` · <a href="/clientes/${cli.id}">${icon('id-card')} ${esc(cli.nome)}</a>` : ''}</small></div>
    <div class="wa-topo-a">
      ${osAbertas.slice(0, 3).map((o) => `<a class="btn btn-sm" href="/os/${o.numero}" title="${esc(o.equipamento || '')} — ${esc(o.status)}">${icon('screwdriver-wrench')} <span class="wa-rot">OS #</span>${o.numero}</a>`).join('')}
      ${W.isGrupo(t) ? '' : (() => { const p = proximosDoTelefone(t.contact_phone || t.wa_chat_id)[0]; return p ? `<button class="btn btn-sm wa-ag-prox" data-ag-id="${esc(p.id)}" title="${esc(p.tipo || '')} — ${esc(p.status)}">${icon('calendar-check')}<span class="wa-rot"> ${esc(p.data.slice(8, 10) + '/' + p.data.slice(5, 7))} ${esc(p.hora)}</span></button>` : ''; })()}
      ${W.isGrupo(t) ? '' : `<button class="btn btn-sm" id="waAgendar" title="Agendar atendimento na loja">${icon('calendar-plus')}<span class="wa-rot"> Agendar</span></button>`}
      ${W.isGrupo(t) ? '' : `<button class="btn btn-sm" id="waNovaOs" title="Nova OS">${icon('plus')}<span class="wa-rot"> Nova OS</span></button>`}
      ${!cli && !W.isGrupo(t) ? `<button class="icon-btn" id="waCadastrar" title="Cadastrar cliente">${icon('user-plus')}</button>` : ''}
      ${W.isGrupo(t) ? '' : `<button class="icon-btn ${comFicha && telaLarga() ? 'ativo' : ''}" id="waFichaBtn" title="Painel do cliente">${icon('address-card')}</button>`}
      <button class="icon-btn" id="waMenu" title="Mais opções">${icon('ellipsis-vertical')}</button>
    </div>`;
  top.querySelector('#waMenu').onclick = (e) => menuConversa(aberta(), e.currentTarget);
  top.querySelector('#waAgendar')?.addEventListener('click', () => abrirFormAgendamento(null, { cliente: clienteDa(t), nome: t.contact_name_source === 'whatsapp_number' ? '' : t.contact_name, telefone: digits(t.contact_phone || t.wa_chat_id) }));
  top.querySelector('[data-ag-id]')?.addEventListener('click', (e) => abrirAgendamento(DB.get('agendamentos', e.currentTarget.dataset.agId)));
  top.querySelector('#waFichaBtn')?.addEventListener('click', () => {
    if (telaLarga()) { comFicha = !comFicha; desenharTopo(); return; }
    const m = modal({ title: 'Cliente', body: `<div class="wa-ficha-modal">${htmlFicha(aberta())}</div>` });
    ligarFicha(m.el, m.close);
  });
  desenharFicha();
  top.querySelector('#waVoltar').onclick = () => go('/whatsapp');
  top.querySelector('#waNovaOs')?.addEventListener('click', () => {
    const c = clienteDa(t);
    if (c) abrirFormOS(null, c);
    else abrirFormCliente(dadosNovoCliente(t), (novo) => { indiceClientes = null; desenharTopo(); desenharLista(); abrirFormOS(null, novo); });
  });
  top.querySelector('#waCadastrar')?.addEventListener('click', () =>
    abrirFormCliente(dadosNovoCliente(t), () => { indiceClientes = null; desenharTopo(); desenharLista(); }));
}

// ---------- painel do cliente ----------
const telaLarga = () => matchMedia('(min-width: 1180px)').matches;

function htmlFicha(t) {
  if (!t) return '';
  const cli = clienteDa(t);
  if (!cli) return `<div class="wa-vazio">${icon('user-plus')}<p>Este número não está no cadastro.</p><button class="btn btn-sm btn-primary" data-f="cadastrar">${icon('user-plus')} Cadastrar cliente</button></div>`;
  const oss = DB.all('os').filter((o) => o.clienteId === cli.id).sort((a, b) => b.numero - a.numero);
  const abertas = oss.filter(OS_ABERTAS), antigas = oss.filter((o) => !OS_ABERTAS(o)).slice(0, 5);
  const vendas = DB.all('vendas').filter((v) => v.clienteId === cli.id).sort((a, b) => (b.numero || 0) - (a.numero || 0)).slice(0, 5);
  const pend = DB.all('financeiro').filter((f) => f.clienteId === cli.id && f.tipo === 'Receita' && f.status !== 'Pago');
  const devendo = pend.reduce((n, f) => n + (Number(f.valor) || 0), 0);
  const linhaOS = (o) => `<div class="wa-f-os"><a href="/os/${o.numero}"><b>OS #${o.numero}</b><span>${esc(o.equipamento || '')}${o.marcaModelo ? ' ' + esc(o.marcaModelo) : ''}</span></a>
      <div class="wa-f-os-l">${statusBadge(o.status)}<span class="mono">${money(totaisOS(o).total)}</span>
      <button class="icon-btn" data-pdf="${esc(o.id)}" title="Enviar o PDF nesta conversa">${icon('file-pdf')}</button></div></div>`;
  return `<div class="wa-f-cab">${avatar(t)}<div><strong>${esc(cli.nome)}</strong><small>${esc(fmtPhone(cli.telefone))}${cli.documento ? ' · ' + esc(cli.documento) : ''}</small>${cli.email ? `<small>${esc(cli.email)}</small>` : ''}</div></div>
    <div class="wa-f-acoes"><a class="btn btn-sm" href="/clientes/${cli.id}">${icon('id-card')} Ficha</a><button class="btn btn-sm" data-f="os">${icon('plus')} Nova OS</button><button class="btn btn-sm" data-f="link" title="Pôr na mensagem o link de acompanhamento">${icon('link')} Link</button></div>
    ${devendo > 0 ? `<div class="wa-f-alerta">${icon('circle-exclamation')} A receber: <b>${money(devendo)}</b> (${pend.length} ${pend.length > 1 ? 'lançamentos' : 'lançamento'})</div>` : ''}
    ${(() => { const ags = proximosDoTelefone(cli.telefone || t.contact_phone); return ags.length ? `<h5>Próximos horários</h5>${ags.slice(0, 3).map((a) => `<button class="wa-f-ag" data-agf="${esc(a.id)}"><span><b>${esc(fmtDataLonga(a.data))} · ${esc(a.hora)}</b><small>${esc(a.tipo || '')}</small></span>${badgeAg(a.status)}</button>`).join('')}` : ''; })()}
    <h5>OS abertas</h5>${abertas.length ? abertas.map(linhaOS).join('') : '<p class="muted wa-f-nada">Nenhuma.</p>'}
    ${antigas.length ? `<h5>Últimas OS</h5>${antigas.map(linhaOS).join('')}` : ''}
    ${vendas.length ? `<h5>Últimas compras</h5>${vendas.map((v) => `<div class="wa-f-venda"><span><b>#${v.numero}</b> ${fmtDate(v.data)}</span><span class="mono">${money(v.total)}</span></div>`).join('')}` : ''}`;
}

function ligarFicha(box, fechar = () => {}) {
  box.onclick = async (e) => {
    const t = aberta();
    if (e.target.closest('a[href^="/"]')) { fechar(); return; }
    const f = e.target.closest('[data-f]')?.dataset.f;
    if (f === 'cadastrar') { fechar(); abrirFormCliente(dadosNovoCliente(t), () => { indiceClientes = null; desenharTopo(); desenharLista(); }); }
    if (f === 'os') { fechar(); const c = clienteDa(t); if (c) abrirFormOS(null, c); }
    const agf = e.target.closest('[data-agf]');
    if (agf) { fechar(); abrirAgendamento(DB.get('agendamentos', agf.dataset.agf)); return; }
    if (f === 'link') { fechar(); aplicarModelo('Olá, {nome}! Por este link você acompanha seus serviços com a gente: {link}'); }
    const pdf = e.target.closest('[data-pdf]');
    if (pdf) {
      const o = DB.get('os', pdf.dataset.pdf);
      if (!o || !abertaId) return;
      const id = abertaId;
      pdf.disabled = true; pdf.innerHTML = icon('spinner fa-spin');
      try {
        await enviarPDFNoWhats(o, { ticketId: id });
        toast(`PDF da OS #${o.numero} enviado.`);
        fechar();
        if (abertaId === id) { juntar(await W.listarMensagens(id, 0, 20).catch(() => [])); desenharMensagens({ rolarFim: true }); }
      } catch (err) { toast(err.message || 'Não enviou o PDF.', 'err'); }
      pdf.disabled = false; pdf.innerHTML = icon('file-pdf');
    }
  };
}

function desenharFicha() {
  const wa = el?.querySelector('.wa-tela');
  const box = el?.querySelector('#waFicha');
  if (!wa || !box) return;
  const t = aberta();
  const mostrar = !!t && !W.isGrupo(t) && comFicha && telaLarga();
  wa.classList.toggle('com-ficha', mostrar);
  box.innerHTML = mostrar ? htmlFicha(t) : '';
  if (mostrar) ligarFicha(box);
}

const dadosNovoCliente = (t) => ({
  nome: t.contact_name_source === 'whatsapp_number' ? '' : (t.contact_name || ''),
  telefone: fmtPhone(digits(t.contact_phone || t.wa_chat_id).replace(/^55(?=\d{10,11}$)/, '')),
  tipo: 'Cliente', uf: 'MS', cidade: 'Campo Grande',
});

// ---------- áudio no estilo do WhatsApp: play, ondinha, tempo e velocidade ----------
const fmtSeg = (n) => { n = Math.max(0, Math.round(Number(n) || 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
function ondas(seed, n = 40) {
  let x = (Number(seed) || 7) * 9301 + 49297;
  const h = [];
  for (let i = 0; i < n; i++) { x = (x * 9301 + 49297) % 233280; const r = x / 233280; const env = Math.sin(Math.PI * (i + 1) / (n + 1)) * .55 + .45; h.push(Math.round(16 + r * 84 * env)); }
  return h.map((v) => `<i style="height:${v}%"></i>`).join('');
}
function playerAudio(m, u) {
  return `<div class="wa-aud" data-aud>
    <button type="button" class="wa-aud-play" data-aud-play title="Ouvir">${icon('play')}</button>
    <div class="wa-aud-meio"><div class="wa-aud-onda" data-aud-onda>${ondas(m.id)}<span class="wa-aud-pos"></span></div>
      <span class="wa-aud-t" data-aud-t>${fmtSeg(m.duration)}</span></div>
    <button type="button" class="wa-aud-vel" data-aud-vel title="Velocidade">1×</button>
    <audio src="${u}" preload="none"></audio></div>`;
}
let audTocando = null;
function ligarAudios(box) {
  const pintar = (w) => {
    const a = w.querySelector('audio'), d = a.duration || 0, p = d ? a.currentTime / d : 0;
    w.style.setProperty('--p', p);
    const bs = w.querySelectorAll('.wa-aud-onda i'); bs.forEach((b, i) => b.classList.toggle('ok', i < p * bs.length));
    const t = w.querySelector('[data-aud-t]');
    if (a.currentTime > 0) t.textContent = fmtSeg(a.currentTime); else if (d && isFinite(d)) t.textContent = fmtSeg(d);
  };
  box.addEventListener('click', (e) => {
    const w = e.target.closest('[data-aud]');
    if (!w) return;
    e.stopPropagation();
    const a = w.querySelector('audio');
    if (!a.dataset.ligado) {
      a.dataset.ligado = '1';
      a.addEventListener('timeupdate', () => pintar(w));
      a.addEventListener('loadedmetadata', () => pintar(w));
      a.addEventListener('play', () => { w.classList.add('tocando'); w.querySelector('[data-aud-play]').innerHTML = icon('pause'); });
      a.addEventListener('pause', () => { w.classList.remove('tocando'); w.querySelector('[data-aud-play]').innerHTML = icon('play'); });
      a.addEventListener('ended', () => { a.currentTime = 0; pintar(w); });
    }
    if (e.target.closest('[data-aud-vel]')) {
      const v = { 1: 1.5, 1.5: 2, 2: 1 }[a.playbackRate] || 1;
      a.playbackRate = v; e.target.closest('[data-aud-vel]').textContent = `${v}×`.replace('.', ',');
      return;
    }
    const onda = e.target.closest('[data-aud-onda]');
    if (onda && a.duration) { const r = onda.getBoundingClientRect(); a.currentTime = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * a.duration; pintar(w); if (!a.paused) return; }
    if (e.target.closest('[data-aud-play]') || onda) {
      if (a.paused) { if (audTocando && audTocando !== a) audTocando.pause(); audTocando = a; a.play().catch(() => toast('Não foi possível tocar o áudio.', 'err')); }
      else a.pause();
    }
  }, true);
}

function midia(m) {
  const url = W.mediaUrl(m.media_url || m.media_data);
  const tipo = m.message_type;
  const legenda = texto(m).replace(/^\[(Imagem|Vídeo|Áudio|Figurinha|Documento|Arquivo)\]$/i, '');
  if (m.media_expired_at) return `<div class="wa-arq">${icon('clock-rotate-left')} Mídia expirada</div>${legenda ? `<div class="wa-txt">${formatar(legenda)}</div>` : ''}`;
  if (!url) return `<button class="wa-arq" data-midia="${m.id}">${icon('download')} Carregar ${tipo === 'audio' ? 'áudio' : tipo === 'video' ? 'vídeo' : tipo === 'image' ? 'imagem' : 'arquivo'}</button>${legenda ? `<div class="wa-txt">${formatar(legenda)}</div>` : ''}`;
  const u = esc(url);
  if (tipo === 'image') return `<a href="${u}" target="_blank" rel="noopener" class="wa-img" data-ver="${u}"><img src="${u}" alt="" loading="lazy"></a>${legenda ? `<div class="wa-txt">${formatar(legenda)}</div>` : ''}`;
  if (tipo === 'sticker') return `<img class="wa-fig" src="${u}" alt="Figurinha" loading="lazy">`;
  if (tipo === 'video') return `<video class="wa-vid" src="${u}" controls preload="metadata"></video>${legenda ? `<div class="wa-txt">${formatar(legenda)}</div>` : ''}`;
  if (tipo === 'audio') return playerAudio(m, u);
  const nome = m.attachment_name || legenda || 'Arquivo';
  return `<a class="wa-arq" href="${u}" target="_blank" rel="noopener" download="${esc(nome)}">${icon('file-arrow-down')} <span>${esc(nome)}</span></a>`;
}

const CORES_AUTOR = ['#e5466f', '#f0883e', '#d4a72c', '#3fb950', '#2bb7a6', '#39a0ed', '#7c6cf0', '#c264e0', '#e0559b', '#5fb36b'];
function bolha(m, grupo, seguida = false) {
  const eu = m.from_me === 1 || m.from_me === true;
  const falhou = m.failed && m.id < 0 ? `<div class="wa-falhou">${icon('circle-exclamation')} Não enviada <button data-reenviar="${m.id}">${icon('rotate-right')} Tentar de novo</button><button data-descartar="${m.id}">Descartar</button></div>` : '';
  if (m.is_internal_note === 1 || m.is_internal_note === true) {
    return `<div class="wa-nota" data-m="${m.id}">${icon('note-sticky')} <b>${esc(m.sender_name || 'Nota')}</b>: ${formatar(texto(m))}${m._enviando ? ' ' + icon('clock') : ''}</div>${falhou}`;
  }
  let corpo;
  if (m.deleted === 1 || m.deleted === true) corpo = `<div class="wa-txt wa-apagada">${icon('ban')} Mensagem apagada</div>`;
  else if (['image', 'video', 'audio', 'attachment', 'document', 'sticker'].includes(m.message_type)) corpo = midia(m);
  else {
    const ic = { location: 'location-dot', contact: 'address-card', poll: 'square-poll-horizontal', event: 'calendar' }[m.message_type];
    const so = !ic && soEmojis(texto(m));
    corpo = so ? `<div class="wa-txt wa-emo-so">${so.map((x) => emojiApple(x, so.length === 1 ? 64 : 46, 'emo emo-grande')).join('')}</div>`
      : `<div class="wa-txt">${ic ? icon(ic) + ' ' : ''}${formatar(texto(m))}</div>`;
  }
  const cit = m.reply_to_body ? `<div class="wa-cit"><b>${esc(m.reply_to_sender || '')}</b>${esc(String(m.reply_to_body).slice(0, 160))}</div>` : '';
  const quemA = m.author || m.sender_phone || m.sender_name || '';
  let hA = 0; for (const ch of String(quemA)) hA = (hA * 31 + ch.codePointAt(0)) >>> 0;
  const autor = grupo && !eu && !seguida ? `<div class="wa-autor" style="color:${CORES_AUTOR[hA % CORES_AUTOR.length]}">${esc(m.sender_contact_name || m.sender_name || m.sender_phone || '')}</div>` : '';
  const reacoes = Array.isArray(m.reactions) && m.reactions.length ? `<div class="wa-reac">${m.reactions.map((r) => emojiApple(r.emoji, 17)).join('')}</div>` : '';
  return `<div class="wa-msg ${eu ? 'eu' : ''} ${seguida ? 'seguida' : 'ponta'} ${m.message_type === 'sticker' ? 'fig' : ''} ${['image', 'video'].includes(m.message_type) && !(m.deleted === 1 || m.deleted === true) && !texto(m).replace(/^\[(Imagem|Vídeo)\]$/i, '').trim() ? 'so-midia' : ''} ${m.message_type === 'audio' ? 'audio' : ''} ${m._enviando ? 'enviando' : ''}" data-m="${m.id}">
    <div class="wa-bolha">${autor}${cit}${corpo}<span class="wa-meta">${m.starred ? icon('star') : ''}${hora(m.timestamp)}${ticks(m)}</span>
      ${m.id > 0 ? `<button class="wa-resp" data-acoes="${m.id}" title="Responder, reagir…">${icon('chevron-down')}</button>` : ''}</div>${reacoes}${falhou}</div>`;
}

function desenharMensagens({ manterPosicao = false, rolarFim = false } = {}) {
  const box = el?.querySelector('#waMsgs');
  if (!box) return;
  const t = aberta();
  const grupo = t && W.isGrupo(t);
  const antes = box.scrollHeight - box.scrollTop;
  const pertoFim = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  let html = fimHistorico ? `<div class="wa-dia wa-inicio"><span>Início da conversa</span></div>` : `<div class="wa-mais">${carregandoAntigas ? icon('spinner fa-spin') : ''}</div>`;
  let ultimoDia = '', ant = null;
  const quem = (m) => (m.is_internal_note === 1 || m.is_internal_note === true) ? 'nota' : (m.from_me === 1 || m.from_me === true) ? 'eu' : (m.author || m.sender_name || 'ele');
  for (const m of msgs) {
    const d = dia(m.timestamp);
    let novoDia = false;
    if (d !== ultimoDia) { html += `<div class="wa-dia"><span>${esc(d)}</span></div>`; ultimoDia = d; novoDia = true; }
    const seguida = !novoDia && ant && quem(ant) === quem(m) && quem(m) !== 'nota' && Math.abs(Number(m.timestamp) - Number(ant.timestamp)) < 600;
    html += bolha(m, grupo, seguida);
    ant = m;
  }
  box.innerHTML = html;
  if (rolarFim) grudadoNoFim = true;
  if (manterPosicao) box.scrollTop = box.scrollHeight - antes;
  else if (rolarFim || pertoFim || grudadoNoFim) irProFim(box);
}

// A conversa fica presa na última mensagem enquanto fotos, vídeos e figurinhas terminam de
// carregar (cada uma aumenta a altura); solta quando a pessoa rola para cima por conta própria
let grudadoNoFim = false, novasAbaixo = 0;
function irProFim(box) {
  box.scrollTop = box.scrollHeight;
  requestAnimationFrame(() => { if (grudadoNoFim) box.scrollTop = box.scrollHeight; });
}
function ligarGrudeNoFim(box) {
  const aoCarregar = (e) => { if (grudadoNoFim && /^(IMG|VIDEO)$/.test(e.target.tagName)) box.scrollTop = box.scrollHeight; };
  box.addEventListener('load', aoCarregar, true);
  box.addEventListener('loadedmetadata', aoCarregar, true);
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => { if (grudadoNoFim) box.scrollTop = box.scrollHeight; });
    new MutationObserver(() => { for (const c of box.children) ro.observe(c); }).observe(box, { childList: true });
  }
  const btn = el.querySelector('#waFim'), num = el.querySelector('#waFimN');
  const atualizarBotao = () => {
    const longe = box.scrollHeight - box.scrollTop - box.clientHeight > 250;
    btn?.classList.toggle('on', longe);
    if (!longe && num) { novasAbaixo = 0; num.textContent = ''; }
  };
  box.addEventListener('scroll', atualizarBotao, { passive: true });
  if (btn) btn.onclick = () => { grudadoNoFim = true; novasAbaixo = 0; num.textContent = ''; box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }); };
  const soltar = () => { if (box.scrollHeight - box.scrollTop - box.clientHeight > 80) grudadoNoFim = false; };
  box.addEventListener('wheel', (e) => { if (e.deltaY < 0) grudadoNoFim = false; }, { passive: true });
  box.addEventListener('touchmove', () => setTimeout(soltar, 50), { passive: true });
  box.addEventListener('keydown', soltar);
  box.addEventListener('scroll', () => { if (box.scrollHeight - box.scrollTop - box.clientHeight < 4) grudadoNoFim = true; }, { passive: true });
}

function juntar(lista) {
  const porId = new Map(msgs.map((m) => [m.id, m]));
  for (const m of lista) porId.set(m.id, { ...porId.get(m.id), ...m });
  msgs = [...porId.values()].sort((a, b) => (a.timestamp - b.timestamp) || ((a.seq || 0) - (b.seq || 0)) || (a.id - b.id));
}

async function abrirConversa(id) {
  if (abertaId && abertaId !== id) rascunhos.set(abertaId, el.querySelector('#waTexto')?.value || '');
  abertaId = id;
  assinarPresenca(id);
  msgs = []; fimHistorico = false; respondendo = null;
  el.querySelector('.wa-tela').classList.add('com-conversa');
  el.querySelector('#waConversa').innerHTML = `
    <header class="wa-topo" id="waTopo"></header>
    <div class="wa-msgs" id="waMsgs"><div class="wa-vazio">${icon('spinner fa-spin')}</div></div>
    <button type="button" class="wa-fim" id="waFim" aria-label="Ir para a última mensagem">${icon('chevron-down')}<b id="waFimN"></b></button>
    <div class="wa-respondendo hidden" id="waResp"></div>
    <form class="wa-comp ${modoNota ? 'nota' : ''}" id="waComp">
      <div class="wa-caixa">
      <button type="button" class="icon-btn" id="waEmoji" title="Emojis">${icon('face-smile')}</button>
      <label class="icon-btn" title="Anexar arquivo">${icon('paperclip')}<input type="file" id="waArq" multiple hidden></label>
      <button type="button" class="icon-btn" id="waModelos" title="Mensagens prontas (ou digite /)">${icon('bolt')}</button>
      <button type="button" class="icon-btn ${modoNota ? 'ativo' : ''}" id="waNota" title="Nota interna (o cliente não vê)">${icon('note-sticky')}</button>
      <textarea id="waTexto" rows="1" placeholder="${modoNota ? (!matchMedia('(max-width: 860px)').matches ? 'Nota interna — só a equipe vê' : 'Nota interna') : (!matchMedia('(max-width: 860px)').matches ? 'Digite uma mensagem ou / para respostas prontas' : 'Mensagem')}"></textarea>
      </div>
      <div class="wa-grav" id="waGrav"></div>
      <button type="button" class="wa-enviar" id="waMic" title="Gravar áudio">${icon('microphone')}</button>
      <button class="wa-enviar" id="waEnv" title="Enviar (Enter)">${icon('paper-plane')}</button>
    </form>`;
  desenharTopo();
  desenharLista();
  ligarConversa();
  const ta = el.querySelector('#waTexto');
  ta.value = rascunhos.get(id) || '';
  autoAltura(ta); trocarBotao();
  if (matchMedia('(min-width: 900px)').matches) ta.focus();
  try {
    const lista = await W.listarMensagens(id);
    if (abertaId !== id) return;
    juntar(lista);
    fimHistorico = lista.length < 50;
    desenharMensagens({ rolarFim: true });
    // imagens carregam depois: mantém no fim
    el.querySelectorAll('#waMsgs img').forEach((img) => img.addEventListener('load', () => { const b = el.querySelector('#waMsgs'); if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 400) b.scrollTop = b.scrollHeight; }, { once: true }));
  } catch (e) {
    el.querySelector('#waMsgs').innerHTML = `<div class="wa-vazio">${icon('triangle-exclamation')}<p>${esc(e.message)}</p></div>`;
  }
  marcarLidaSePreciso();
}

// O WhatsApp só avisa "digitando" de quem a gente pediu para acompanhar
let timerAssinar = null;
function assinarPresenca(id) {
  clearInterval(timerAssinar);
  const pedir = () => { if (abertaId === id && document.visibilityState === 'visible') W.api(`/api/tickets/${id}/presence/subscribe`, { method: 'POST' }).catch(() => {}); };
  pedir();
  timerAssinar = setInterval(() => { if (abertaId !== id) return clearInterval(timerAssinar); pedir(); }, 60000);
}

function marcarLidaSePreciso() {
  const t = aberta();
  if (!t || lida(t) || document.hidden) return;
  t.unread_count = 0;
  W.marcarLida(t.id);
  W.atualizarNaoLidas(conversas);
  desenharLista();
}

async function carregarAntigas() {
  if (fimHistorico || carregandoAntigas || !msgs.length) return;
  carregandoAntigas = true;
  const id = abertaId;
  const menor = Math.min(...msgs.map((m) => m.seq || Infinity));
  try {
    const lista = await W.listarMensagens(id, Number.isFinite(menor) ? menor : 0);
    if (abertaId !== id) return;
    if (lista.length < 50) fimHistorico = true;
    juntar(lista);
  } catch { /* tenta de novo ao rolar */ }
  carregandoAntigas = false;
  desenharMensagens({ manterPosicao: true });
}

function autoAltura(ta) { ta.style.height = ''; if (ta.value) ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'; }

function mostrarResposta() {
  const box = el.querySelector('#waResp');
  if (!respondendo) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  const eu = respondendo.from_me === 1 || respondendo.from_me === true;
  box.innerHTML = `<div><b>${eu ? 'Você' : esc(respondendo.sender_name || nomeConversa(aberta() || {}))}</b><span>${esc(texto(respondendo).slice(0, 140) || '[mídia]')}</span></div><button class="icon-btn" id="waCancResp">${icon('xmark')}</button>`;
  box.classList.remove('hidden');
  box.querySelector('#waCancResp').onclick = () => { respondendo = null; mostrarResposta(); };
}

// Mostra a mensagem na hora e envia; se falhar, fica com "Tentar de novo"
async function despachar(temp) {
  const id = temp.ticket_id, e = temp._envio;
  temp.failed = false; temp._enviando = true;
  if (abertaId === id) desenharMensagens({ rolarFim: true });
  try {
    const r = e.arquivo
      ? await W.enviarArquivo(id, { kind: e.kind, dataUrl: await lerArquivo(e.arquivo), mimeType: e.mime, fileName: e.arquivo.name, caption: e.caption, replyTo: e.replyId })
      : await W.enviarTexto(id, e.txt, e.replyId, { nota: e.nota });
    const real = r?.message || (r?.id && r?.ticket_id ? r : null);
    msgs = msgs.filter((m) => m.id !== temp.id);
    if (temp._blobUrl) setTimeout(() => URL.revokeObjectURL(temp._blobUrl), 120000);
    if (abertaId === id) {
      juntar(real ? [real] : await W.listarMensagens(id, 0, 20).catch(() => []));
      desenharMensagens({ rolarFim: true });
    }
    recarregarLista();
  } catch (err) {
    temp.failed = true; temp._enviando = false;
    if (abertaId === id) desenharMensagens();
    toast(err.message || 'Mensagem não enviada.', 'err');
  }
}

async function enviar() {
  const ta = el.querySelector('#waTexto');
  const txt = ta.value.trim();
  if (!txt || !abertaId) return;
  const resp = respondendo;
  const temp = {
    id: -Date.now(), ticket_id: abertaId, from_me: 1, ack: 0, message_type: 'text', raw_body: txt, timestamp: Math.floor(Date.now() / 1000),
    is_internal_note: modoNota ? 1 : 0, sender_name: modoNota ? state.user?.nome : undefined,
    reply_to_body: resp ? texto(resp) : null, reply_to_sender: resp ? (resp.from_me ? 'Você' : resp.sender_name) : null,
    _envio: { txt, replyId: resp?.id > 0 ? resp.id : undefined, nota: modoNota },
  };
  msgs.push(temp);
  ta.value = ''; autoAltura(ta); trocarBotao(); rascunhos.delete(abertaId);
  respondendo = null; mostrarResposta();
  despachar(temp);
}

const tipoArquivo = (f) => (f.type.startsWith('image/') && !/gif|svg/.test(f.type) ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'attachment');
function tempArquivo(id, f, { kind = tipoArquivo(f), caption = '', n = 0 } = {}) {
  const url = URL.createObjectURL(f);
  return {
    id: -(Date.now() * 10 + n), ticket_id: id, from_me: 1, ack: 0, message_type: kind, media_url: url, mime_type: f.type, attachment_name: f.name,
    raw_body: caption, timestamp: Math.floor(Date.now() / 1000), _blobUrl: url,
    _envio: { arquivo: f, kind, mime: f.type || 'application/octet-stream', caption },
  };
}

const lerArquivo = (f) => new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = erro; r.readAsDataURL(f); });

async function enviarArquivos(files) {
  if (!abertaId || !files.length) return;
  const lista = [...files].slice(0, 10);
  const grande = lista.find((f) => f.size > 60 * 1024 * 1024);
  if (grande) { toast(`"${grande.name}" passa de 60 MB.`, 'err'); return; }
  const m = modal({
    title: lista.length > 1 ? `Enviar ${lista.length} arquivos` : 'Enviar arquivo',
    body: `<div class="wa-envio">${lista.map((f) => f.type.startsWith('image/')
      ? `<img src="${URL.createObjectURL(f)}" alt="">`
      : `<div class="wa-arq">${icon(f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'microphone' : 'file')} <span>${esc(f.name)}</span></div>`).join('')}</div>
      <label class="field full" style="margin-top:12px"><span>Legenda ${lista.length > 1 ? '(vai na primeira)' : ''}</span><input id="waLeg" placeholder="Opcional"></label>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>${icon('paper-plane')} Enviar</button>`,
  });
  const leg = m.el.querySelector('#waLeg');
  leg.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); m.el.querySelector('[data-ok]').click(); } });
  m.el.querySelector('[data-ok]').onclick = async (ev) => {
    ev.target.disabled = true;
    const id = abertaId;
    const caption = leg.value.trim();
    m.close();
    const temps = lista.map((f, i) => tempArquivo(id, f, { caption: i === 0 ? caption : '', n: i }));
    if (abertaId === id) msgs.push(...temps);
    for (const t of temps) await despachar(t);
  };
}

// ---------- mensagens prontas (Configurações › WhatsApp) ----------
async function aplicarModelo(modelo) {
  const t = aberta();
  const cli = clienteDa(t);
  const os = cli ? DB.all('os').filter((o) => o.clienteId === cli.id && OS_ABERTAS(o)).sort((a, b) => b.numero - a.numero)[0] : null;
  const ctx = await M.contexto({ cliente: cli, os, nomeContato: t?.contact_name_source === 'whatsapp_number' ? '' : t?.contact_name }, modelo);
  const ta = el?.querySelector('#waTexto');
  if (!ta) return;
  ta.value = M.preencher(modelo, ctx);
  autoAltura(ta); trocarBotao(); ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

function modelos() {
  const lista = M.modelos();
  const m = modal({
    title: 'Mensagens prontas',
    body: `<div class="wa-modelos">${lista.map((x, i) => `<button class="wa-modelo" data-i="${i}"><strong>${esc(x.titulo)}</strong><span>${esc(x.texto)}</span></button>`).join('')}</div>
      <p class="muted" style="margin-bottom:0">Dica: digite <b>/</b> no campo de mensagem. Para editar a lista: Configurações › WhatsApp.</p>`,
  });
  m.el.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => { m.close(); aplicarModelo(lista[b.dataset.i].texto); }));
}

// "/" no começo do campo: lista as mensagens prontas que combinam
function sugerirModelos(ta) {
  const v = ta.value;
  const aberto = popAtual?.classList.contains('wa-pop-barra');
  if (!/^\/[^\n]*$/.test(v)) { if (aberto) fecharPopup(); return; }
  const q = norm(v.slice(1));
  const l = M.modelos().filter((x) => norm(`${x.titulo} ${x.texto}`).includes(q)).slice(0, 8);
  if (!l.length) { fecharPopup(); return; }
  const p = popup(ta, l.map((x, i) => `<button data-i="${i}" class="${i ? '' : 'sel'}"><b>${esc(x.titulo)}</b><span>${esc(x.texto)}</span></button>`).join(''), { acima: true, cls: 'wa-pop-barra' });
  p._lista = l;
  p.onmousedown = (e) => e.preventDefault(); // não tira o foco do campo
  p.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) { fecharPopup(); aplicarModelo(l[b.dataset.i].texto); } };
}
function teclaBarra(e) {
  const p = popAtual;
  if (!p?.classList.contains('wa-pop-barra')) return false;
  const bs = [...p.querySelectorAll('[data-i]')];
  let i = bs.findIndex((b) => b.classList.contains('sel'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    bs[i]?.classList.remove('sel');
    i = (i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length;
    bs[i].classList.add('sel'); bs[i].scrollIntoView({ block: 'nearest' });
    return true;
  }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); fecharPopup(); aplicarModelo(p._lista[Math.max(0, i)].texto); return true; }
  if (e.key === 'Escape') { e.preventDefault(); fecharPopup(); return true; }
  return false;
}

// ---------- áudio ----------
function trocarBotao() {
  const ta = el?.querySelector('#waTexto');
  if (!ta) return;
  const vazio = !ta.value.trim() && !modoNota;
  el.querySelector('#waMic').hidden = !vazio;
  el.querySelector('#waEnv').hidden = vazio;
}

function mostrarGravacao() {
  const comp = el?.querySelector('#waComp');
  if (!comp) return;
  comp.classList.toggle('gravando', !!gravador);
  const box = comp.querySelector('#waGrav');
  if (!gravador) { box.innerHTML = ''; return; }
  const seg = Math.floor((Date.now() - gravador.inicio) / 1000);
  if (!box.firstChild) {
    box.innerHTML = `<button type="button" class="icon-btn" data-g="cancelar" title="Descartar">${icon('trash')}</button><span class="wa-grav-t"><i class="wa-rec"></i><b></b></span><button type="button" class="wa-enviar" data-g="enviar" title="Enviar áudio">${icon('paper-plane')}</button>`;
    box.onclick = (e) => { const g = e.target.closest('[data-g]')?.dataset.g; if (g === 'cancelar') gravador?.cancelar(); if (g === 'enviar') gravador?.parar(); };
  }
  box.querySelector('b').textContent = `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')}`;
}

async function gravar() {
  if (gravador || !abertaId) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { toast('Este navegador não grava áudio.', 'err'); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { toast('Libere o microfone no navegador para gravar.', 'err'); return; }
  const mime = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((x) => MediaRecorder.isTypeSupported(x)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const partes = [], id = abertaId, resp = respondendo;
  let cancelado = false;
  rec.ondataavailable = (e) => { if (e.data.size) partes.push(e.data); };
  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    clearInterval(g.timer);
    const curto = Date.now() - g.inicio < 800;
    gravador = null; mostrarGravacao();
    if (cancelado || !partes.length) return;
    if (curto) { toast('Segure um pouco mais para gravar.', 'info'); return; }
    const tipo = (rec.mimeType || mime || 'audio/webm').split(';')[0];
    const f = new File([new Blob(partes, { type: tipo })], `audio.${tipo.includes('ogg') ? 'ogg' : tipo.includes('mp4') ? 'm4a' : 'webm'}`, { type: tipo });
    const temp = tempArquivo(id, f, { kind: 'audio' });
    if (resp?.id > 0) { temp._envio.replyId = resp.id; respondendo = null; mostrarResposta(); }
    if (abertaId === id) msgs.push(temp);
    despachar(temp);
  };
  const g = gravador = { inicio: Date.now(), cancelar() { cancelado = true; rec.stop(); }, parar() { rec.stop(); }, timer: setInterval(mostrarGravacao, 500) };
  rec.start();
  mostrarGravacao();
}

// ---------- ações da mensagem: reagir, responder, copiar, apagar ----------
const ehMidia = (m) => ['image', 'video', 'audio', 'attachment', 'document', 'sticker'].includes(m?.message_type);
const legendaDe = (m) => texto(m).replace(/^\[(Imagem|Vídeo|Áudio|Figurinha|Documento|Arquivo)\]$/i, '').trim();
// Baixa a mídia com um nome legível (foto-2026-12-19-2310.jpg); se o navegador barrar, abre numa aba
async function baixarMidia(m) {
  const url = W.mediaUrl(m.media_url || m.media_data);
  if (!url) return toast('Mídia ainda não carregada.', 'err');
  const ext = (m.attachment_name || '').match(/\.[a-z0-9]{2,5}$/i)?.[0] || ({ image: '.jpg', video: '.mp4', audio: '.ogg', sticker: '.webp' }[m.message_type] || (url.match(/\.[a-z0-9]{2,5}(?=$|\?)/i)?.[0] || ''));
  const d = new Date(Number(m.timestamp) > 1e11 ? Number(m.timestamp) : Number(m.timestamp) * 1000);
  const quando = isNaN(d) ? '' : `-${d.toLocaleDateString('sv-SE')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const nome = m.attachment_name || `${{ image: 'foto', video: 'video', audio: 'audio', sticker: 'figurinha' }[m.message_type] || 'arquivo'}${quando}${ext}`;
  // O servidor manda "baixar como arquivo" com ?download=1: o navegador salva direto no aparelho,
  // sem abrir aba nem mostrar a mídia
  const u = new URL(url, location.href);
  if (/\/uploads\//.test(u.pathname)) { u.searchParams.set('download', '1'); u.searchParams.set('name', nome); }
  const a = document.createElement('a');
  a.href = u.toString(); a.download = nome; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  toast('Baixando…', 'info');
}

// Escolher para quem encaminhar (até 5 conversas, como no WhatsApp)
function abrirEncaminhar(m) {
  const escolhidos = new Set();
  let q = '';
  const lista = () => conversas.filter((t) => t.id !== m.ticket_id && !(t.archived === 1 || t.archived === true))
    .filter((t) => !q || norm(`${nomeConversa(t)} ${t.contact_phone || ''}`).includes(norm(q)))
    .sort((a, b) => ts(b) - ts(a)).slice(0, 60);
  const prev = ehMidia(m) ? `${icon({ image: 'camera', video: 'video', audio: 'microphone', sticker: 'note-sticky' }[m.message_type] || 'file')} ${esc({ image: 'Foto', video: 'Vídeo', audio: 'Áudio', sticker: 'Figurinha' }[m.message_type] || m.attachment_name || 'Arquivo')}` : esc(texto(m).replace(/^\*[^*\n]+\*:\n/, '').slice(0, 140));
  const md = modal({
    title: 'Encaminhar mensagem',
    body: `<div class="wa-enc-prev">${prev}</div>
      <div class="search wa-enc-busca">${icon('magnifying-glass')}<input id="encQ" placeholder="Buscar conversa" autocomplete="off"></div>
      <div class="wa-enc-lista" id="encLista"></div>`,
    foot: `<span class="muted" id="encN">Escolha até 5 conversas</span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" id="encOk" disabled>${icon('share')} Encaminhar</button>`,
  });
  const box = md.el.querySelector('#encLista'), ok = md.el.querySelector('#encOk'), n = md.el.querySelector('#encN');
  const desenhar = () => {
    const l = lista();
    box.innerHTML = l.length ? l.map((t) => `<button type="button" class="wa-enc-item ${escolhidos.has(t.id) ? 'on' : ''}" data-t="${t.id}">${avatar(t)}<span class="wa-enc-nome"><strong>${emojisNoHtml(esc(nomeConversa(t)), 16)}</strong><small>${esc(fmtPhone(t.contact_phone) || (W.isGrupo(t) ? 'Grupo' : ''))}</small></span><span class="wa-enc-ck">${icon('check')}</span></button>`).join('') : `<div class="wa-vazio"><p>Nenhuma conversa encontrada.</p></div>`;
    ok.disabled = !escolhidos.size;
    n.textContent = escolhidos.size ? `${escolhidos.size} selecionada${escolhidos.size > 1 ? 's' : ''}` : 'Escolha até 5 conversas';
  };
  box.onclick = (e) => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    const id = Number(b.dataset.t);
    if (escolhidos.has(id)) escolhidos.delete(id);
    else if (escolhidos.size >= 5) return toast('No máximo 5 conversas por vez.', 'err');
    else escolhidos.add(id);
    desenhar();
  };
  md.el.querySelector('#encQ').oninput = (e) => { q = e.target.value; desenhar(); };
  ok.onclick = async () => {
    ok.disabled = true;
    try {
      await W.encaminhar(m.ticket_id, [m.id], [...escolhidos]);
      toast(escolhidos.size > 1 ? `Encaminhada para ${escolhidos.size} conversas.` : 'Mensagem encaminhada.');
      md.close();
    } catch (err) { ok.disabled = false; toast(err.message || 'Não foi possível encaminhar.', 'err'); }
  };
  desenhar();
}

function acoesMensagem(m, alvo) {
  if (!m) return;
  const eu = m.from_me === 1 || m.from_me === true;
  const apagada = m.deleted === 1 || m.deleted === true;
  const nota = m.is_internal_note === 1 || m.is_internal_note === true;
  const minha = (m.reactions || []).find((r) => r.from_me === 1 || r.from_me === true)?.emoji;
  const p = popup(alvo, `${m.id > 0 && !apagada && !nota ? `<div class="wa-pop-reac">${REACOES.map((e) => `<button data-r="${e}" class="${e === minha ? 'sel' : ''}">${emojiApple(e, 30, 'emo')}</button>`).join('')}</div>` : ''}
    ${nota ? '' : `<button data-a="responder">${icon('reply')} Responder</button>`}
    ${texto(m) && !apagada && !ehMidia(m) ? `<button data-a="copiar">${icon('copy')} Copiar</button>` : ''}
    ${ehMidia(m) && !apagada && (m.media_url || m.media_data) ? `<button data-a="baixar">${icon('download')} Baixar${{ image: ' foto', video: ' vídeo', audio: ' áudio', sticker: ' figurinha' }[m.message_type] || ''}</button>` : ''}
    ${ehMidia(m) && !apagada && legendaDe(m) ? `<button data-a="copiar">${icon('copy')} Copiar legenda</button>` : ''}
    ${m.id > 0 && !apagada && !nota ? `<button data-a="encaminhar">${icon('share')} Encaminhar</button>` : ''}
    ${eu && m.id > 0 && !apagada && !nota ? `<button data-a="apagar" class="perigo">${icon('trash')} Apagar para todos</button>` : ''}`, { cls: 'wa-pop-menu' });
  p.onclick = async (e) => {
    const r = e.target.closest('[data-r]')?.dataset.r;
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!r && !a) return;
    fecharPopup();
    const ta = el?.querySelector('#waTexto');
    if (r) {
      const emoji = r === minha ? '' : r;
      const antes = m.reactions;
      m.reactions = [...(m.reactions || []).filter((x) => !(x.from_me === 1 || x.from_me === true)), ...(emoji ? [{ emoji, from_me: 1 }] : [])];
      desenharMensagens();
      try { await W.reagir(m.id, emoji); } catch (err) { m.reactions = antes; desenharMensagens(); toast(err.message || 'Não reagiu.', 'err'); }
    } else if (a === 'responder') { respondendo = m; mostrarResposta(); ta?.focus(); }
    else if (a === 'copiar') { navigator.clipboard?.writeText((ehMidia(m) ? legendaDe(m) : texto(m)).replace(/^\*[^*\n]+\*:\n/, '')).then(() => toast('Copiado.')); }
    else if (a === 'baixar') baixarMidia(m);
    else if (a === 'encaminhar') abrirEncaminhar(m);
    else if (a === 'apagar') {
      if (!(await confirmar('Apagar esta mensagem para todos? O cliente também deixa de ver.', { ok: 'Apagar' }))) return;
      try { await W.apagarMensagem(m.id); m.deleted = 1; desenharMensagens(); } catch (err) { toast(err.message || 'Não foi possível apagar.', 'err'); }
    }
  };
}

function ligarConversa() {
  const form = el.querySelector('#waComp');
  const ta = el.querySelector('#waTexto');
  form.onsubmit = (e) => { e.preventDefault(); enviar(); };
  ta.addEventListener('input', () => { autoAltura(ta); trocarBotao(); sugerirModelos(ta); });
  ta.addEventListener('keydown', (e) => {
    if (teclaBarra(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && W.prefs().enterEnvia && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); enviar(); }
    if (e.key === 'Escape' && respondendo) { respondendo = null; mostrarResposta(); }
  });
  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); enviarArquivos(files); }
  });
  el.querySelector('#waArq').onchange = (e) => { enviarArquivos(e.target.files); e.target.value = ''; };
  el.querySelector('#waModelos').onclick = modelos;
  el.querySelector('#waMic').onclick = gravar;
  el.querySelector('#waNota').onclick = (e) => {
    modoNota = !modoNota;
    e.currentTarget.classList.toggle('ativo', modoNota);
    form.classList.toggle('nota', modoNota);
    ta.placeholder = modoNota ? (!matchMedia('(max-width: 860px)').matches ? 'Nota interna — só a equipe vê' : 'Nota interna') : (!matchMedia('(max-width: 860px)').matches ? 'Digite uma mensagem ou / para respostas prontas' : 'Mensagem');
    trocarBotao(); ta.focus();
  };
  el.querySelector('#waEmoji').onclick = (e) => {
    const p = popup(e.currentTarget, EMOJIS.map((x) => `<button type="button" data-e="${x}">${emojiApple(x, 28)}</button>`).join(''), { acima: true, cls: 'wa-pop-emoji' });
    p.onmousedown = (ev) => ev.preventDefault();
    p.onclick = (ev) => { const b = ev.target.closest('button'); if (b) inserirNoCursor(ta, b.dataset.e); };
  };
  const box = el.querySelector('#waMsgs');
  box.addEventListener('scroll', () => { if (box.scrollTop < 80) carregarAntigas(); });
  ligarAudios(box);
  ligarGrudeNoFim(box);
  // Menu da mensagem: segurar o dedo (celular) ou botão direito (computador)
  const abrirMenuDe = (alvo) => {
    const no = alvo.closest('.wa-msg[data-m]');
    const m = no && msgs.find((x) => String(x.id) === no.dataset.m);
    if (!m || m.id < 0) return false;
    acoesMensagem(m, no.querySelector('.wa-bolha') || no);
    return true;
  };
  box.addEventListener('contextmenu', (e) => {
    if (e.target.closest('a, audio, video, [data-aud]') && !matchMedia('(pointer: coarse)').matches) return;
    if (abrirMenuDe(e.target)) e.preventDefault();
  });
  let segurar = null, x0 = 0, y0 = 0, abriu = false;
  box.addEventListener('touchstart', (e) => {
    const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; abriu = false;
    clearTimeout(segurar);
    segurar = setTimeout(() => { segurar = null; if (abrirMenuDe(e.target)) { abriu = true; navigator.vibrate?.(12); } }, 450);
  }, { passive: true });
  const cancelar = () => { clearTimeout(segurar); segurar = null; };
  box.addEventListener('touchmove', (e) => { const t = e.touches[0]; if (Math.abs(t.clientX - x0) > 8 || Math.abs(t.clientY - y0) > 8) cancelar(); }, { passive: true });
  // soltar o dedo depois do toque longo não pode virar clique (tocaria o áudio e fecharia o menu)
  box.addEventListener('touchend', (e) => { cancelar(); if (abriu) { e.preventDefault(); abriu = false; } }, { passive: false });
  box.addEventListener('touchcancel', cancelar);
  box.addEventListener('click', async (e) => {
    const ac = e.target.closest('[data-acoes]');
    if (ac) { acoesMensagem(msgs.find((m) => String(m.id) === ac.dataset.acoes), ac); return; }
    const re = e.target.closest('[data-reenviar]');
    if (re) { const t = msgs.find((m) => String(m.id) === re.dataset.reenviar); if (t) despachar(t); return; }
    const de = e.target.closest('[data-descartar]');
    if (de) { msgs = msgs.filter((m) => String(m.id) !== de.dataset.descartar); desenharMensagens(); return; }
    const v = e.target.closest('[data-ver]');
    if (v && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      modal({ title: 'Imagem', size: 'lg', body: `<div class="wa-zoom"><img src="${v.dataset.ver}" alt=""></div>`, foot: `<a class="btn" href="${v.dataset.ver}" target="_blank" rel="noopener" download>${icon('download')} Baixar</a><button class="btn btn-primary" data-close>Fechar</button>` });
      return;
    }
    const md = e.target.closest('[data-midia]');
    if (md) {
      md.innerHTML = `${icon('spinner fa-spin')} Carregando…`;
      try {
        const r2 = await W.api(`/api/messages/${md.dataset.midia}/media`);
        const m = msgs.find((x) => String(x.id) === md.dataset.midia);
        if (m) { m.media_url = r2.media_url || r2.media_data; m.mime_type = r2.mime_type || m.mime_type; desenharMensagens({ manterPosicao: true }); }
      } catch (e2) { md.innerHTML = `${icon('triangle-exclamation')} ${esc(e2.message)}`; }
    }
  });
  // Botão direito (ou toque longo no celular): menu da mensagem
  box.addEventListener('contextmenu', (e) => {
    const b = e.target.closest('[data-m]');
    if (!b || e.target.closest('a,video,audio')) return;
    const m = msgs.find((x) => String(x.id) === b.dataset.m);
    if (!m) return;
    e.preventDefault();
    acoesMensagem(m, { x: e.clientX, y: e.clientY });
  });
  // Toque longo no celular (o iPhone não dispara contextmenu)
  let toque = null;
  box.addEventListener('touchstart', (e) => {
    const b = e.target.closest('[data-m]');
    if (!b || e.touches.length > 1 || e.target.closest('a,video,audio,button')) return;
    const t0 = e.touches[0];
    toque = setTimeout(() => { toque = null; const m = msgs.find((x) => String(x.id) === b.dataset.m); if (m) { navigator.vibrate?.(15); acoesMensagem(m, { x: t0.clientX, y: t0.clientY }); } }, 480);
  }, { passive: true });
  for (const ev of ['touchend', 'touchmove', 'touchcancel']) box.addEventListener(ev, () => { clearTimeout(toque); toque = null; }, { passive: true });
  // Toque duplo na mensagem: responder (no celular não há botão ao passar o mouse)
  box.addEventListener('dblclick', (e) => {
    const b = e.target.closest('[data-m]');
    if (!b || e.target.closest('a,video,audio,button')) return;
    respondendo = msgs.find((m) => String(m.id) === b.dataset.m) || null;
    if (respondendo) { window.getSelection()?.removeAllRanges(); mostrarResposta(); ta.focus(); }
  });
  // Arrastar arquivos para a conversa
  const conv = el.querySelector('#waConversa');
  conv.ondragover = (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); conv.classList.add('soltar'); } };
  conv.ondragleave = (e) => { if (!conv.contains(e.relatedTarget)) conv.classList.remove('soltar'); };
  conv.ondrop = (e) => { e.preventDefault(); conv.classList.remove('soltar'); enviarArquivos(e.dataTransfer.files); };
}

// ---------- nova conversa ----------
function novaConversa() {
  let cliente = null;
  const m = modal({
    title: 'Nova conversa',
    body: `<form id="waNova" class="form-grid">
      <label class="field full"><span>Cliente (busque no cadastro) ou nome</span><div class="ac"><input name="nome" autocomplete="off"></div></label>
      <label class="field full"><span>WhatsApp (com DDD)</span><input name="tel" inputmode="tel" placeholder="(67) 99999-9999" required></label></form>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>${icon('comment')} Abrir conversa</button>`,
  });
  const f = m.el.querySelector('#waNova');
  autocomplete(f.elements.nome, {
    source: clientesOrdenados, label: (c) => c.nome, sub: clienteSub,
    onPick: (c) => { cliente = c; f.elements.nome.value = c.nome; f.elements.tel.value = fmtPhone(c.telefone); },
  });
  const ok = async () => {
    const tel = f.elements.tel.value;
    if (digits(tel).length < 10) { f.elements.tel.classList.add('invalid'); toast('Informe o WhatsApp com DDD.', 'err'); return; }
    const b = m.el.querySelector('[data-ok]'); b.disabled = true;
    try {
      const id = await W.conversaPorTelefone(tel, f.elements.nome.value.trim() || cliente?.nome);
      m.close();
      await carregarConversas();
      go(`/whatsapp/${id}`);
    } catch (e) { toast(e.message, 'err'); b.disabled = false; }
  };
  m.el.querySelector('[data-ok]').onclick = ok;
  f.onsubmit = (e) => { e.preventDefault(); ok(); };
}

// ---------- tempo real ----------
function ligarTempoReal() {
  offs.push(W.on('new_message', (p) => {
    const m = p && typeof p === 'object' ? (p.message || p) : null;
    if (!m || typeof m.ticket_id !== 'number') return;
    if (p.ticket && typeof p.ticket.id === 'number') {
      const i = conversas.findIndex((t) => t.id === p.ticket.id);
      if (i >= 0) conversas[i] = { ...conversas[i], ...p.ticket }; else conversas.unshift(p.ticket);
    }
    // a prévia da lista usa o tipo da mensagem (áudio, foto…), que o evento não traz na conversa
    const tc = conversas.find((t) => t.id === m.ticket_id);
    if (tc && !(m.is_internal_note === 1 || m.is_internal_note === true) && Number(m.timestamp || 0) >= Number(tc.last_message_meta?.timestamp || 0)) {
      tc.last_message_meta = m;
      tc.last_message_from_me = m.from_me ? 1 : 0;
      if (m.ack != null) tc.last_message_ack = m.ack;
      if (!tc.last_message) tc.last_message = m.raw_body || m.body || '';
    }
    if (m.ticket_id === abertaId) {
      // a mensagem otimista some quando chega a real
      if (m.from_me) msgs = msgs.filter((x) => !(x.id < 0 && texto(x) === texto(m)));
      const bx = el.querySelector('#waMsgs');
      const longe = bx && bx.scrollHeight - bx.scrollTop - bx.clientHeight > 250;
      juntar([m]);
      desenharMensagens();
      if (longe && !m.from_me) { novasAbaixo++; const n = el.querySelector('#waFimN'); if (n) n.textContent = novasAbaixo > 99 ? '99+' : novasAbaixo; }
      if (!m.from_me) marcarLidaSePreciso();
    }
    if (!m.from_me) pararPresenca(conversas.find((t) => t.id === m.ticket_id));
    W.atualizarNaoLidas(conversas);
    desenharLista();
    // Com os dados da conversa no evento não precisa baixar a lista toda
    if (!p.ticket || !conversas.some((t) => t.id === m.ticket_id)) recarregarLista();
  }));
  offs.push(W.on('wa_presence', registrarPresenca));
  offs.push(W.on('message_updated', (p) => {
    if (p?.ticket_id !== abertaId || typeof p.id !== 'number') return;
    if (!msgs.some((m) => m.id === p.id)) return;
    juntar([p]); desenharMensagens();
  }));
  offs.push(W.on('message_deleted', (p) => {
    if (p?.ticket_id !== abertaId) return;
    const m = msgs.find((x) => x.id === p.id); if (m) { m.deleted = 1; desenharMensagens(); }
  }));
  for (const ev of ['ticket_updated', 'ticket_state']) offs.push(W.on(ev, (p) => {
    if (!p || typeof p.id !== 'number') return;
    const i = conversas.findIndex((t) => t.id === p.id);
    if (i >= 0) { conversas[i] = { ...conversas[i], ...p }; desenharLista(); if (p.id === abertaId) desenharTopo(); }
    else recarregarLista();
  }));
  offs.push(W.on('ticket_deleted', (p) => { conversas = conversas.filter((t) => t.id !== p?.id); desenharLista(); }));
  offs.push(W.on('tickets_synced', recarregarLista));
  offs.push(W.on('__reconectado', () => { recarregarLista(); if (abertaId) W.listarMensagens(abertaId, 0, 30).then((l) => { juntar(l); desenharMensagens(); }).catch(() => {}); }));
  offs.push(W.onStatus((s) => { tempoReal = s; mostrarEstado(W.estadoAtual()); }));
  offs.push(W.onEstado((s) => mostrarEstado(s)));
  // Confere a conexão de tempos em tempos (o número pode cair sem aviso)
  const vigiaEstado = setInterval(() => { if (!document.hidden) W.atualizarEstado(); }, 60000);
  offs.push(() => clearInterval(vigiaEstado));
  const vis = () => { if (!document.hidden) marcarLidaSePreciso(); };
  document.addEventListener('visibilitychange', vis);
  offs.push(() => document.removeEventListener('visibilitychange', vis));
}

let tempoReal = 'conectando';
function mostrarEstado(p) {
  const selo = el?.querySelector('#waConexao');
  if (selo) {
    selo.innerHTML = p ? seloEstado(p) : `<span class="wa-selo warn"><i></i><b>Consultando…</b></span>`;
    if (tempoReal !== 'conectado') selo.insertAdjacentHTML('beforeend', `<small class="wa-selo-rt">${icon('arrows-rotate')} reconectando ao servidor</small>`);
  }
  const b = el?.querySelector('#waEstado');
  if (!b || !p) return;
  const r = W.resumoEstado(p);
  b.classList.toggle('hidden', r.ok);
  b.innerHTML = r.ok ? '' : `<span>${icon('triangle-exclamation')} WhatsApp da loja ${esc(r.rotulo.toLowerCase())}. Sem conexão não chegam nem saem mensagens.</span><button class="btn btn-sm" id="waConectar">${icon('qrcode')} Conectar</button>`;
  b.querySelector('#waConectar')?.addEventListener('click', abrirConexao);
}

// Abre a conversa pedida por outra tela: /whatsapp?tel=...&texto=...&nome=...
async function abrirPorParametros() {
  const q = new URLSearchParams(location.search);
  const tel = q.get('tel');
  if (!tel) return false;
  const txt = q.get('texto') || '';
  try {
    const id = await W.conversaPorTelefone(tel, q.get('nome') || '');
    if (txt) rascunhos.set(id, txt);
    if (!conversas.some((t) => t.id === id)) await carregarConversas();
    history.replaceState(null, '', `/whatsapp/${id}`);
    abrirConversa(id);
  } catch (e) {
    toast(`${e.message} Abrindo no WhatsApp do aparelho.`, 'err');
    history.replaceState(null, '', '/whatsapp');
    window.open(`https://wa.me/${digits(tel).length <= 11 ? '55' : ''}${digits(tel)}${txt ? `?text=${encodeURIComponent(txt)}` : ''}`, '_blank', 'noopener');
  }
  return true;
}

export default {
  title: 'WhatsApp',
  async mount(e, params) {
    el = e;
    indiceClientes = null;
    el.innerHTML = `<div class="wa-tela">
      <aside class="wa-lado">
        <div class="wa-lado-topo">
          <h1>${icon('comments')} WhatsApp</h1>
          <div><button class="icon-btn" id="waNovo" title="Nova conversa">${icon('pen-to-square')}</button><button class="icon-btn" id="waCfg" title="Configurações do WhatsApp">${icon('gear')}</button></div>
        </div>
        <button class="wa-conexao" id="waConexao" title="Conexão do WhatsApp da loja"></button>
        <div class="search-global wa-busca"><i class="fa-solid fa-magnifying-glass"></i><input id="waBusca" placeholder="Buscar conversa ou número" value="${esc(busca)}"></div>
        <nav class="wa-abas">
          <button data-aba="conversas">Conversas</button>
          <button data-aba="naolidas">Não lidas <span class="n"></span></button>
          <button data-aba="grupos">Grupos <span class="n"></span></button>
          <button data-aba="arquivadas" title="Arquivadas">${icon('box-archive')}</button>
        </nav>
        <div class="wa-estado hidden" id="waEstado"></div>
        <div class="wa-lista" id="waLista"></div>
        <button type="button" class="wa-fab-nova" id="waNovoFab" aria-label="Nova conversa"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M22 4c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4V4zm-2 13.17L18.83 16H4V4h16v13.17zM13 5h-2v4H7v2h4v4h2v-4h4V9h-4z"/></svg></button>
      </aside>
      <section class="wa-conversa" id="waConversa">
        <div class="wa-boas">${icon('comments')}<h2>WhatsApp da loja</h2><p>Escolha uma conversa ao lado ou comece uma nova.<br>Mensagens chegam aqui em tempo real.</p></div>
      </section>
      <aside class="wa-ficha" id="waFicha"></aside></div>`;
    const marcarAba = () => el.querySelectorAll('[data-aba]').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === aba));
    const aplicarPrefs = () => {
      const pr = W.prefs();
      const g = el?.querySelector('[data-aba="grupos"]');
      if (g) g.hidden = !pr.mostrarGrupos;
      if (!pr.mostrarGrupos && aba === 'grupos') { aba = 'conversas'; marcarAba(); }
      comFicha = pr.painelCliente;
      desenharLista(); desenharFicha();
    };
    addEventListener('wa-prefs', aplicarPrefs);
    offs.push(() => removeEventListener('wa-prefs', aplicarPrefs));
    marcarAba();
    aplicarPrefs();
    el.querySelectorAll('[data-aba]').forEach((b) => (b.onclick = () => { aba = b.dataset.aba; marcarAba(); desenharLista(); }));
    el.querySelector('#waBusca').oninput = (ev) => { busca = ev.target.value; desenharLista(); buscarNasMensagens(); };
    el.querySelector('#waNovo').onclick = novaConversa;
    el.querySelector('#waNovoFab').onclick = novaConversa;
    el.querySelector('#waCfg').onclick = abrirConexao;
    el.querySelector('#waConexao').onclick = abrirConexao;
    el.querySelector('#waLista').onclick = (ev) => { const b = ev.target.closest('[data-t]'); if (b) go(`/whatsapp/${b.dataset.t}`); };
    el.querySelector('#waLista').oncontextmenu = (ev) => {
      const b = ev.target.closest('[data-t]:not(.wa-achada)');
      if (!b) return;
      ev.preventDefault();
      menuConversa(conversas.find((t) => String(t.id) === b.dataset.t), { x: ev.clientX, y: ev.clientY });
    };
    const aoRedimensionar = () => desenharFicha();
    addEventListener('resize', aoRedimensionar);
    offs.push(() => removeEventListener('resize', aoRedimensionar));
    desenharLista();
    ligarTempoReal();
    W.conectarTempoReal();
    mostrarEstado(W.estadoAtual());
    W.atualizarEstado();
    abertaId = null;
    await carregarConversas();
    if (await abrirPorParametros()) return;
    const id = Number(params?.[0]);
    if (id) abrirConversa(id);
  },
  // Troca de conversa pelo endereço (/whatsapp/12) sem remontar a tela
  async update(params) {
    if (await abrirPorParametros()) return;
    const id = Number(params?.[0]) || null;
    if (id && id !== abertaId) abrirConversa(id);
    else if (!id && abertaId) {
      rascunhos.set(abertaId, el.querySelector('#waTexto')?.value || '');
      gravador?.cancelar(); fecharPopup();
      abertaId = null; msgs = [];
      el.querySelector('.wa-tela').classList.remove('com-conversa', 'com-ficha');
      el.querySelector('#waFicha').innerHTML = '';
      el.querySelector('#waConversa').innerHTML = `<div class="wa-boas">${icon('comments')}<h2>WhatsApp da loja</h2><p>Escolha uma conversa ao lado ou comece uma nova.</p></div>`;
      desenharLista();
    }
  },
  unmount() {
    if (abertaId) rascunhos.set(abertaId, el?.querySelector('#waTexto')?.value || '');
    gravador?.cancelar(); fecharPopup();
    offs.forEach((f) => f()); offs = [];
    clearTimeout(timerLista); clearTimeout(timerPresenca); clearInterval(timerAssinar);
    el = null; abertaId = null; msgs = [];
  },
  refresh(name) {
    if (name === 'clientes' || name === 'os') { indiceClientes = null; desenharLista(); desenharTopo(); }
    else if (name === 'vendas' || name === 'financeiro') desenharFicha();
    else if (name === 'agendamentos') desenharTopo();
  },
};
