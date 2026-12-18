// WhatsApp: conversas do número conectado no Morgana, atendidas aqui dentro do sistema.
import * as DB from '../db.js';
import { esc, icon, fmtPhone, digits, toast, norm, modal, go } from '../ui.js';
import * as W from '../whats.js';
import { abrirFormOS } from './os.js';
import { abrirFormCliente } from './clientes.js';
import { autocomplete, clientesOrdenados, clienteSub, iniciais } from './common.js';
import { OS_ABERTAS } from '../state.js';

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
  return h.replace(/\n/g, '<br>');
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

function previa(t) {
  const meta = t.last_message_meta || {};
  const tipo = meta.message_type || meta.type;
  const ic = { image: 'camera', video: 'video', audio: 'microphone', attachment: 'file', document: 'file', sticker: 'note-sticky', location: 'location-dot', contact: 'address-card', poll: 'square-poll-horizontal' }[tipo];
  let s = String(t.last_message || '').replace(/^\*[^*\n]+\*:\n/, '');
  const eu = t.last_message_from_me === 1 || t.last_message_from_me === true;
  return `${eu ? `<span class="wa-tick ${Number(t.last_message_ack) >= 3 ? 'lido' : ''}">${icon(Number(t.last_message_ack) >= 2 ? 'check-double' : 'check')}</span>` : ''}${ic ? icon(ic) + ' ' : ''}${esc(s)}`;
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
  if (!lista.length) {
    box.innerHTML = `<div class="wa-vazio">${icon(busca ? 'magnifying-glass' : 'comments')}<p>${busca ? 'Nada encontrado.' : aba === 'naolidas' ? 'Tudo lido por aqui.' : 'Nenhuma conversa.'}</p></div>`;
    return;
  }
  box.innerHTML = lista.slice(0, 300).map((t) => {
    const cli = clienteDa(t);
    return `<button class="wa-item ${t.id === abertaId ? 'ativo' : ''} ${lida(t) ? '' : 'nova'}" data-t="${t.id}">
      ${avatar(t)}
      <span class="wa-item-c">
        <span class="wa-l1"><strong>${esc(nomeConversa(t))}</strong><time>${quando(ts(t))}</time></span>
        <span class="wa-l2"><span class="wa-prev">${previa(t)}</span>
          ${t.pinned ? `<span class="wa-pin">${icon('thumbtack')}</span>` : ''}${t.muted ? `<span class="wa-pin">${icon('bell-slash')}</span>` : ''}
          ${lida(t) ? '' : `<span class="wa-n">${Number(t.unread_count) > 99 ? '99+' : Number(t.unread_count)}</span>`}</span>
        ${cli ? `<span class="wa-cli">${icon('id-card')} ${esc(cli.nome)}</span>` : ''}
      </span></button>`;
  }).join('');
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
    <div class="wa-topo-c"><strong>${esc(nomeConversa(t))}</strong><small>${esc(telConversa(t))}${cli ? ` · <a href="/clientes/${cli.id}">${icon('id-card')} ${esc(cli.nome)}</a>` : ''}</small></div>
    <div class="wa-topo-a">
      ${osAbertas.slice(0, 3).map((o) => `<a class="btn btn-sm" href="/os/${o.numero}" title="${esc(o.equipamento || '')} — ${esc(o.status)}">${icon('screwdriver-wrench')} <span class="wa-rot">OS #</span>${o.numero}</a>`).join('')}
      ${W.isGrupo(t) ? '' : `<button class="btn btn-sm" id="waNovaOs" title="Nova OS">${icon('plus')}<span class="wa-rot"> Nova OS</span></button>`}
      ${!cli && !W.isGrupo(t) ? `<button class="icon-btn" id="waCadastrar" title="Cadastrar cliente">${icon('user-plus')}</button>` : ''}
    </div>`;
  top.querySelector('#waVoltar').onclick = () => go('/whatsapp');
  top.querySelector('#waNovaOs')?.addEventListener('click', () => {
    const c = clienteDa(t);
    if (c) abrirFormOS(null, c);
    else abrirFormCliente(dadosNovoCliente(t), (novo) => { indiceClientes = null; desenharTopo(); desenharLista(); abrirFormOS(null, novo); });
  });
  top.querySelector('#waCadastrar')?.addEventListener('click', () =>
    abrirFormCliente(dadosNovoCliente(t), () => { indiceClientes = null; desenharTopo(); desenharLista(); }));
}

const dadosNovoCliente = (t) => ({
  nome: t.contact_name_source === 'whatsapp_number' ? '' : (t.contact_name || ''),
  telefone: fmtPhone(digits(t.contact_phone || t.wa_chat_id).replace(/^55(?=\d{10,11}$)/, '')),
  tipo: 'Cliente', uf: 'MS', cidade: 'Campo Grande',
});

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
  if (tipo === 'audio') return `<audio class="wa-aud" src="${u}" controls preload="none"></audio>`;
  const nome = m.attachment_name || legenda || 'Arquivo';
  return `<a class="wa-arq" href="${u}" target="_blank" rel="noopener" download="${esc(nome)}">${icon('file-arrow-down')} <span>${esc(nome)}</span></a>`;
}

function bolha(m, grupo) {
  const eu = m.from_me === 1 || m.from_me === true;
  if (m.is_internal_note === 1 || m.is_internal_note === true) {
    return `<div class="wa-nota" data-m="${m.id}">${icon('note-sticky')} <b>${esc(m.sender_name || 'Nota')}</b>: ${formatar(texto(m))}</div>`;
  }
  let corpo;
  if (m.deleted === 1 || m.deleted === true) corpo = `<div class="wa-txt wa-apagada">${icon('ban')} Mensagem apagada</div>`;
  else if (['image', 'video', 'audio', 'attachment', 'document', 'sticker'].includes(m.message_type)) corpo = midia(m);
  else {
    const ic = { location: 'location-dot', contact: 'address-card', poll: 'square-poll-horizontal', event: 'calendar' }[m.message_type];
    corpo = `<div class="wa-txt">${ic ? icon(ic) + ' ' : ''}${formatar(texto(m))}</div>`;
  }
  const cit = m.reply_to_body ? `<div class="wa-cit"><b>${esc(m.reply_to_sender || '')}</b>${esc(String(m.reply_to_body).slice(0, 160))}</div>` : '';
  const autor = grupo && !eu ? `<div class="wa-autor">${esc(m.sender_contact_name || m.sender_name || m.sender_phone || '')}</div>` : '';
  const reacoes = Array.isArray(m.reactions) && m.reactions.length ? `<div class="wa-reac">${m.reactions.map((r) => esc(r.emoji)).join('')}</div>` : '';
  return `<div class="wa-msg ${eu ? 'eu' : ''} ${m.message_type === 'sticker' ? 'fig' : ''}" data-m="${m.id}">
    <div class="wa-bolha">${autor}${cit}${corpo}<span class="wa-meta">${m.starred ? icon('star') : ''}${hora(m.timestamp)}${ticks(m)}</span>
      <button class="wa-resp" data-resp="${m.id}" title="Responder">${icon('reply')}</button></div>${reacoes}</div>`;
}

function desenharMensagens({ manterPosicao = false, rolarFim = false } = {}) {
  const box = el?.querySelector('#waMsgs');
  if (!box) return;
  const t = aberta();
  const grupo = t && W.isGrupo(t);
  const antes = box.scrollHeight - box.scrollTop;
  const pertoFim = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  let html = fimHistorico ? `<div class="wa-dia"><span>Início da conversa</span></div>` : `<div class="wa-mais">${carregandoAntigas ? icon('spinner fa-spin') : ''}</div>`;
  let ultimoDia = '';
  for (const m of msgs) {
    const d = dia(m.timestamp);
    if (d !== ultimoDia) { html += `<div class="wa-dia"><span>${esc(d)}</span></div>`; ultimoDia = d; }
    html += bolha(m, grupo);
  }
  box.innerHTML = html;
  if (manterPosicao) box.scrollTop = box.scrollHeight - antes;
  else if (rolarFim || pertoFim) box.scrollTop = box.scrollHeight;
}

function juntar(lista) {
  const porId = new Map(msgs.map((m) => [m.id, m]));
  for (const m of lista) porId.set(m.id, { ...porId.get(m.id), ...m });
  msgs = [...porId.values()].sort((a, b) => (a.timestamp - b.timestamp) || ((a.seq || 0) - (b.seq || 0)) || (a.id - b.id));
}

async function abrirConversa(id) {
  if (abertaId && abertaId !== id) rascunhos.set(abertaId, el.querySelector('#waTexto')?.value || '');
  abertaId = id;
  msgs = []; fimHistorico = false; respondendo = null;
  el.querySelector('.wa').classList.add('com-conversa');
  el.querySelector('#waConversa').innerHTML = `
    <header class="wa-topo" id="waTopo"></header>
    <div class="wa-msgs" id="waMsgs"><div class="wa-vazio">${icon('spinner fa-spin')}</div></div>
    <div class="wa-respondendo hidden" id="waResp"></div>
    <form class="wa-comp" id="waComp">
      <label class="icon-btn" title="Anexar arquivo">${icon('paperclip')}<input type="file" id="waArq" multiple hidden></label>
      <button type="button" class="icon-btn" id="waModelos" title="Mensagens prontas">${icon('bolt')}</button>
      <textarea id="waTexto" rows="1" placeholder="Digite uma mensagem"></textarea>
      <button class="wa-enviar" title="Enviar (Enter)">${icon('paper-plane')}</button>
    </form>`;
  desenharTopo();
  desenharLista();
  ligarConversa();
  const ta = el.querySelector('#waTexto');
  ta.value = rascunhos.get(id) || '';
  autoAltura(ta);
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

function autoAltura(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'; }

function mostrarResposta() {
  const box = el.querySelector('#waResp');
  if (!respondendo) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  const eu = respondendo.from_me === 1 || respondendo.from_me === true;
  box.innerHTML = `<div><b>${eu ? 'Você' : esc(respondendo.sender_name || nomeConversa(aberta() || {}))}</b><span>${esc(texto(respondendo).slice(0, 140) || '[mídia]')}</span></div><button class="icon-btn" id="waCancResp">${icon('xmark')}</button>`;
  box.classList.remove('hidden');
  box.querySelector('#waCancResp').onclick = () => { respondendo = null; mostrarResposta(); };
}

async function enviar() {
  const ta = el.querySelector('#waTexto');
  const txt = ta.value.trim();
  if (!txt || !abertaId) return;
  const id = abertaId;
  const resp = respondendo;
  // Mostra na hora; o servidor confirma pelo tempo real
  const temp = { id: -Date.now(), ticket_id: id, from_me: 1, ack: 0, message_type: 'text', raw_body: txt, timestamp: Math.floor(Date.now() / 1000), reply_to_body: resp ? texto(resp) : null, reply_to_sender: resp ? (resp.from_me ? 'Você' : resp.sender_name) : null };
  msgs.push(temp);
  ta.value = ''; autoAltura(ta); rascunhos.delete(id);
  respondendo = null; mostrarResposta();
  desenharMensagens({ rolarFim: true });
  try {
    const r = await W.enviarTexto(id, txt, resp?.id > 0 ? resp.id : undefined);
    const real = r?.message || (r?.id && r?.ticket_id ? r : null);
    msgs = msgs.filter((m) => m.id !== temp.id);
    if (real) juntar([real]);
    else { const lista = await W.listarMensagens(id, 0, 20); juntar(lista); }
    if (abertaId === id) desenharMensagens({ rolarFim: true });
    recarregarLista();
  } catch (e) {
    temp.failed = true;
    if (abertaId === id) desenharMensagens();
    toast(e.message || 'Mensagem não enviada.', 'err');
    if (!ta.value) { ta.value = txt; autoAltura(ta); }
  }
}

const lerArquivo = (f) => new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = erro; r.readAsDataURL(f); });

async function enviarArquivos(files) {
  if (!abertaId || !files.length) return;
  const lista = [...files].slice(0, 10);
  const grande = lista.find((f) => f.size > 60 * 1024 * 1024);
  if (grande) { toast(`"${grande.name}" passa de 60 MB.`, 'err'); return; }
  const imgs = lista.filter((f) => f.type.startsWith('image/'));
  const m = modal({
    title: lista.length > 1 ? `Enviar ${lista.length} arquivos` : 'Enviar arquivo',
    body: `<div class="wa-envio">${lista.map((f) => f.type.startsWith('image/')
      ? `<img src="${URL.createObjectURL(f)}" alt="">`
      : `<div class="wa-arq">${icon(f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'microphone' : 'file')} <span>${esc(f.name)}</span></div>`).join('')}</div>
      <label class="field full" style="margin-top:12px"><span>Legenda ${lista.length > 1 ? '(vai na primeira)' : ''}</span><input id="waLeg" placeholder="Opcional"></label>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>${icon('paper-plane')} Enviar</button>`,
  });
  void imgs;
  const leg = m.el.querySelector('#waLeg');
  leg.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); m.el.querySelector('[data-ok]').click(); } });
  m.el.querySelector('[data-ok]').onclick = async (ev) => {
    ev.target.disabled = true;
    const id = abertaId;
    const caption = leg.value.trim();
    m.close();
    for (const [i, f] of lista.entries()) {
      const kind = f.type.startsWith('image/') && !/gif|svg/.test(f.type) ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'attachment';
      const aviso = toast(`Enviando ${f.name}…`, 'info');
      void aviso;
      try {
        await W.enviarArquivo(id, { kind, dataUrl: await lerArquivo(f), mimeType: f.type || 'application/octet-stream', fileName: f.name, caption: i === 0 ? caption : '' });
      } catch (e) { toast(`${f.name}: ${e.message}`, 'err'); }
    }
    if (abertaId === id) { juntar(await W.listarMensagens(id, 0, 20).catch(() => [])); desenharMensagens({ rolarFim: true }); }
    recarregarLista();
  };
}

// Mensagens prontas: as mais usadas na assistência, com o nome do cliente
function modelos() {
  const t = aberta();
  const cli = clienteDa(t);
  const nome = String(cli?.nome || t?.contact_name || '').split(' ')[0];
  const emp = DB.get('config', 'empresa') || {};
  const loja = emp.nome_fantasia || 'Patrick Fernando Tecnologia';
  const os = cli ? DB.all('os').filter((o) => o.clienteId === cli.id && OS_ABERTAS(o)).sort((a, b) => b.numero - a.numero)[0] : null;
  const lista = [
    ['Saudação', `Olá${nome ? `, ${nome}` : ''}! Aqui é da ${loja}. Como posso ajudar?`],
    ['Recebemos o aparelho', os ? `${nome ? nome + ', r' : 'R'}ecebemos seu ${os.equipamento || 'aparelho'} (OS #${os.numero}). Vamos analisar e já te passo o orçamento.` : `Recebemos seu aparelho. Vamos analisar e já te passo o orçamento.`],
    ['Aparelho pronto', os ? `Boa notícia${nome ? `, ${nome}` : ''}! Seu ${os.equipamento || 'aparelho'} (OS #${os.numero}) está pronto para retirada.` : `Boa notícia${nome ? `, ${nome}` : ''}! Seu aparelho está pronto para retirada.`],
    ['Horário', emp.horario ? `Nosso horário: ${emp.horario}.` : 'Atendemos de segunda a sexta, das 8h às 18h, e sábado das 8h às 12h.'],
    ['Endereço', emp.endereco ? `Nosso endereço: ${emp.endereco}${emp.cidade ? ` — ${emp.cidade}` : ''}.` : 'Nosso endereço: '],
    ['Aguarde', 'Só um instante, por favor, que já te respondo.'],
    ['Obrigado', `Obrigado pela preferência${nome ? `, ${nome}` : ''}! Qualquer coisa é só chamar.`],
  ];
  const m = modal({
    title: 'Mensagens prontas',
    body: `<div class="wa-modelos">${lista.map(([t2, txt], i) => `<button class="wa-modelo" data-i="${i}"><strong>${esc(t2)}</strong><span>${esc(txt)}</span></button>`).join('')}</div>`,
  });
  m.el.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => {
    const ta = el.querySelector('#waTexto');
    ta.value = lista[b.dataset.i][1];
    autoAltura(ta); m.close(); ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }));
}

function ligarConversa() {
  const form = el.querySelector('#waComp');
  const ta = el.querySelector('#waTexto');
  form.onsubmit = (e) => { e.preventDefault(); enviar(); };
  ta.addEventListener('input', () => autoAltura(ta));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); enviar(); }
    if (e.key === 'Escape' && respondendo) { respondendo = null; mostrarResposta(); }
  });
  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); enviarArquivos(files); }
  });
  el.querySelector('#waArq').onchange = (e) => { enviarArquivos(e.target.files); e.target.value = ''; };
  el.querySelector('#waModelos').onclick = modelos;
  const box = el.querySelector('#waMsgs');
  box.addEventListener('scroll', () => { if (box.scrollTop < 80) carregarAntigas(); });
  box.addEventListener('click', async (e) => {
    const r = e.target.closest('[data-resp]');
    if (r) { respondendo = msgs.find((m) => String(m.id) === r.dataset.resp) || null; mostrarResposta(); ta.focus(); return; }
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
    if (m.ticket_id === abertaId) {
      // a mensagem otimista some quando chega a real
      if (m.from_me) msgs = msgs.filter((x) => !(x.id < 0 && texto(x) === texto(m)));
      juntar([m]);
      desenharMensagens();
      if (!m.from_me) marcarLidaSePreciso();
    }
    desenharLista();
    recarregarLista();
  }));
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
  offs.push(W.onStatus((s) => {
    const b = el?.querySelector('#waRT');
    if (b) { b.className = `wa-rt ${s}`; b.title = s === 'conectado' ? 'Recebendo em tempo real' : 'Reconectando…'; }
  }));
  offs.push(W.on('wa_status', (p) => mostrarEstado(p)));
  const vis = () => { if (!document.hidden) marcarLidaSePreciso(); };
  document.addEventListener('visibilitychange', vis);
  offs.push(() => document.removeEventListener('visibilitychange', vis));
}

function mostrarEstado(p) {
  const b = el?.querySelector('#waEstado');
  if (!b || !p) return;
  const st = String(p.status || p.state || '').toUpperCase();
  const ok = st === 'CONNECTED' || st === 'OPEN';
  b.classList.toggle('hidden', ok || !st);
  b.innerHTML = ok ? '' : `${icon('triangle-exclamation')} O WhatsApp está desconectado no Morgana. Conecte o número lá (QR Code) para voltar a enviar e receber.`;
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
    el.innerHTML = `<div class="wa">
      <aside class="wa-lado">
        <div class="wa-lado-topo">
          <h1>${icon('comments')} WhatsApp <span id="waRT" class="wa-rt" title="Conectando…"></span></h1>
          <button class="icon-btn" id="waNovo" title="Nova conversa">${icon('pen-to-square')}</button>
        </div>
        <div class="search-global wa-busca"><i class="fa-solid fa-magnifying-glass"></i><input id="waBusca" placeholder="Buscar conversa ou número" value="${esc(busca)}"></div>
        <nav class="wa-abas">
          <button data-aba="conversas">Conversas</button>
          <button data-aba="naolidas">Não lidas <span class="n"></span></button>
          <button data-aba="grupos">Grupos <span class="n"></span></button>
          <button data-aba="arquivadas" title="Arquivadas">${icon('box-archive')}</button>
        </nav>
        <div class="wa-estado hidden" id="waEstado"></div>
        <div class="wa-lista" id="waLista"></div>
      </aside>
      <section class="wa-conversa" id="waConversa">
        <div class="wa-boas">${icon('comments')}<h2>WhatsApp da loja</h2><p>Escolha uma conversa ao lado ou comece uma nova.<br>Mensagens chegam aqui em tempo real.</p></div>
      </section></div>`;
    const marcarAba = () => el.querySelectorAll('[data-aba]').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === aba));
    marcarAba();
    el.querySelectorAll('[data-aba]').forEach((b) => (b.onclick = () => { aba = b.dataset.aba; marcarAba(); desenharLista(); }));
    el.querySelector('#waBusca').oninput = (ev) => { busca = ev.target.value; desenharLista(); };
    el.querySelector('#waNovo').onclick = novaConversa;
    el.querySelector('#waLista').onclick = (ev) => { const b = ev.target.closest('[data-t]'); if (b) go(`/whatsapp/${b.dataset.t}`); };
    desenharLista();
    ligarTempoReal();
    W.conectarTempoReal();
    W.estadoWhats().then(mostrarEstado);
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
      abertaId = null; msgs = [];
      el.querySelector('.wa').classList.remove('com-conversa');
      el.querySelector('#waConversa').innerHTML = `<div class="wa-boas">${icon('comments')}<h2>WhatsApp da loja</h2><p>Escolha uma conversa ao lado ou comece uma nova.</p></div>`;
      desenharLista();
    }
  },
  unmount() {
    if (abertaId) rascunhos.set(abertaId, el?.querySelector('#waTexto')?.value || '');
    offs.forEach((f) => f()); offs = [];
    clearTimeout(timerLista);
    el = null; abertaId = null; msgs = [];
  },
  refresh(name) { if (name === 'clientes' || name === 'os') { indiceClientes = null; desenharLista(); desenharTopo(); } },
};
