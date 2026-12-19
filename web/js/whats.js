// WhatsApp do sistema: o número fica conectado no Morgana (loja "Patrick Fernando").
// O login do Firebase daqui vira uma sessão do Morgana (POST /api/integracao/sessao), e com ela
// o sistema usa a API e o tempo real do Morgana: conversas, mensagens, mídias e envio.
import { auth } from './db.js';
import { digits } from './ui.js';
import { state } from './state.js';
import * as DB from './db.js';

export const API = 'https://api.morganapro.com.br';
const CHAVE = 'pf-whats-sessao';
const VALIDADE = 11 * 60 * 60 * 1000; // a sessão do Morgana vale 12 h

let sessao = null;
let pedindo = null;

function lerSalva() {
  try {
    const s = JSON.parse(sessionStorage.getItem(CHAVE) || 'null');
    if (s && s.token && s.exp > Date.now() && s.uid === auth.currentUser?.uid) return s;
  } catch { /* nada salvo */ }
  return null;
}

async function abrirSessao(forcar = false) {
  if (!forcar) { sessao = sessao || lerSalva(); if (sessao) return sessao; }
  if (pedindo) return pedindo;
  pedindo = (async () => {
    const user = auth.currentUser;
    if (!user) throw new Error('Faça login novamente.');
    const idToken = await user.getIdToken(forcar);
    const r = await fetch(`${API}/api/integracao/sessao`, { method: 'POST', headers: { Authorization: `Bearer ${idToken}` } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) throw new Error(j.error || 'Não foi possível conectar ao WhatsApp.');
    sessao = { token: j.token, exp: Date.now() + VALIDADE, uid: user.uid, user: j.user, waState: j.waState };
    sessionStorage.setItem(CHAVE, JSON.stringify(sessao));
    return sessao;
  })();
  try { return await pedindo; } finally { pedindo = null; }
}

export async function api(path, { method = 'GET', body, tentar = true } = {}) {
  const s = await abrirSessao();
  const r = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${s.token}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 && tentar) {
    sessao = null; sessionStorage.removeItem(CHAVE);
    await abrirSessao(true);
    return api(path, { method, body, tentar: false });
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Erro ${r.status}`), { status: r.status });
  return j;
}

export const mediaUrl = (u) => (!u ? null : /^(https?:|data:|blob:)/.test(u) ? u : API + (u.startsWith('/') ? u : '/' + u));

// ---------- API ----------
export const listarConversas = () => api('/api/tickets');
export const listarMensagens = (id, antesSeq = 0, limite = 50) =>
  api(`/api/tickets/${id}/messages?limit=${limite}${antesSeq ? `&before_seq=${antesSeq}` : ''}`);
// Quem assina: o nome de quem está logado aqui (o Morgana usa um só usuário para o sistema todo).
export const configWhats = () => DB.get('config', 'whatsapp') || {};
const assinatura = (nome) => {
  if (nome) return nome;
  if (configWhats().assinar === false) return state.empresa?.nome_fantasia || DB.get('config', 'empresa')?.nome_fantasia || undefined;
  return String(state.user?.nome || '').trim() || undefined;
};
export const enviarTexto = (id, texto, replyTo, { nota = false, assinarComo } = {}) =>
  api(`/api/tickets/${id}/messages`, { method: 'POST', body: { message_type: 'text', content: texto, reply_to_id: replyTo || undefined, sign_name: assinatura(assinarComo), ...(nota ? { is_internal_note: true } : {}) } });
export const enviarArquivo = (id, { kind, dataUrl, mimeType, fileName, caption, replyTo }) =>
  api(`/api/tickets/${id}/messages`, { method: 'POST', body: { message_type: kind, media_data: dataUrl, mime_type: mimeType, attachment_name: fileName, content: caption || '', reply_to_id: replyTo || undefined, sign_name: assinatura() } });
export const marcarLida = (id) => api(`/api/tickets/${id}`, { method: 'PUT', body: { unread_count: 0 } }).catch(() => {});
export const alterarConversa = (id, patch) => api(`/api/tickets/${id}`, { method: 'PUT', body: patch });
// Encaminha mensagens para outras conversas (mesma rota do Morgana; o gateway envia pelo celular)
export const encaminhar = (deTicket, ids, paraTickets) => api(`/api/tickets/${deTicket}/forward`, { method: 'POST', body: { message_ids: ids, target_ticket_ids: paraTickets } });
export const reagir = (msgId, emoji) => api(`/api/messages/${msgId}/react`, { method: 'POST', body: { emoji } });
export const apagarMensagem = (msgId, mode = 'everyone') => api(`/api/messages/${msgId}?mode=${mode}`, { method: 'DELETE', body: { mode } });
export const buscarMensagens = (q) => api(`/api/messages/search?q=${encodeURIComponent(q)}&limit=40`);
export const novoQr = () => api('/api/whatsapp/new-qr', { method: 'POST' });
export const reiniciarWhats = () => api('/api/whatsapp/restart', { method: 'POST' });
export const desconectarWhats = () => api('/api/whatsapp/logout', { method: 'POST' });
export const sincronizarConversas = () => api('/api/whatsapp/sync-now', { method: 'POST' });
export const sincronizarContatos = () => api('/api/whatsapp/contacts/sync', { method: 'POST' });
export const codigoPareamento = (phone) => api('/api/whatsapp/pairing-code', { method: 'POST', body: { phone } });
export const saudeWhats = () => api('/api/whatsapp/health');
export const progressoSync = () => api('/api/whatsapp/sync-progress');
export const verificarNumero = (phone) => api('/api/whatsapp/check-number', { method: 'POST', body: { phone } });
// Perfil do número (nome, recado, foto) e dados comerciais
export const lerPerfil = () => api('/api/business/profile');
export const salvarPerfil = (body) => api('/api/business/profile', { method: 'PUT', body });
export const aplicarPerfilNoCelular = () => api('/api/business/profile/sync-phone', { method: 'POST' });
// Respostas automáticas do Morgana (saudação, fora do horário, ausência, palavra-chave, avaliação)
export const lerAutomaticas = () => api('/api/auto-messages');
export const salvarAutoConfig = (body) => api('/api/auto-messages/settings', { method: 'PUT', body });
export const criarRegra = (body) => api('/api/auto-messages/rules', { method: 'POST', body });
export const salvarRegra = (id, body) => api(`/api/auto-messages/rules/${id}`, { method: 'PUT', body });
export const apagarRegra = (id) => api(`/api/auto-messages/rules/${id}`, { method: 'DELETE' });
export const testarRegra = (rule, phone) => api('/api/auto-messages/test', { method: 'POST', body: { rule, phone } });

// Preferências deste aparelho (som, avisos, Enter, grupos, painel do cliente)
const CHAVE_PREFS = 'pf-whats-prefs';
export const PREFS_PADRAO = { som: true, avisoTela: true, notificacao: true, enterEnvia: true, mostrarGrupos: true, painelCliente: true, avisarGrupos: false };
export function prefs() { try { return { ...PREFS_PADRAO, ...JSON.parse(localStorage.getItem(CHAVE_PREFS) || '{}') }; } catch { return { ...PREFS_PADRAO }; } }
export function salvarPrefs(p) { localStorage.setItem(CHAVE_PREFS, JSON.stringify({ ...prefs(), ...p })); }

// Som curto de mensagem nova (dois bipes), sem arquivo
let audioCtx = null;
export function tocarSom() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    [[880, 0], [1320, 0.12]].forEach(([f, d]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.18, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.11);
      o.connect(g).connect(audioCtx.destination); o.start(t + d); o.stop(t + d + 0.12);
    });
  } catch { /* sem som neste navegador */ }
}

// Resumo do estado para mostrar na tela: rótulo, cor e número conectado
export function resumoEstado(s) {
  const st = String(s?.status || s?.state || '').toUpperCase();
  const tel = digits(s?.info?.phone || s?.info?.wuid || s?.phone || s?.info?.me?.id || '').slice(0, 13);
  const ok = st === 'CONNECTED' || st === 'OPEN';
  const rotulo = !s ? 'Sem resposta do servidor' : ok ? 'Conectado' : st === 'CONNECTING' ? 'Conectando…' : /QR/.test(st) ? 'Aguardando leitura do QR Code' : 'Desconectado';
  return { st, ok, tel, rotulo, cor: ok ? 'ok' : !s || st === 'CONNECTING' || /QR/.test(st) ? 'warn' : 'err' };
}

// Avisa quem estiver ouvindo quando o estado muda (tela do WhatsApp, Configurações)
let ultimoEstado = null;
const ouvintesEstado = new Set();
export const estadoAtual = () => ultimoEstado;
export function onEstado(fn) { ouvintesEstado.add(fn); if (ultimoEstado) fn(ultimoEstado); return () => ouvintesEstado.delete(fn); }
export function publicarEstado(s) { if (!s) return; ultimoEstado = s; ouvintesEstado.forEach((f) => f(s)); }
export async function atualizarEstado() { const s = await estadoWhats(); publicarEstado(s); return s; }
export const estadoWhats = () => api('/api/whatsapp/status').catch(() => null);

/** Abre (ou cria) a conversa com o número e devolve o id dela. */
export async function conversaPorTelefone(telefone, nome) {
  let d = digits(telefone);
  if (d.length === 10 || d.length === 11) d = '55' + d;
  if (d.length < 12) throw new Error('Telefone inválido.');
  const r = await api('/api/tickets', { method: 'POST', body: { contact_name: nome || `+${d}`, contact_phone: d } });
  const id = r.id ?? r.ticket?.id;
  if (!id) throw new Error('Não foi possível abrir a conversa.');
  return id;
}

// ---------- Tempo real (engine.io / socket.io por WebSocket, igual ao Morgana) ----------
const ouvintes = new Map();
const ouvintesStatus = new Set();
let ws = null, querAberto = false, tentativa = 0, timer = null, vigia = null, status = 'fechado';

export function on(evento, fn) {
  if (!ouvintes.has(evento)) ouvintes.set(evento, new Set());
  ouvintes.get(evento).add(fn);
  return () => ouvintes.get(evento)?.delete(fn);
}
export function onStatus(fn) { ouvintesStatus.add(fn); fn(status); return () => ouvintesStatus.delete(fn); }
const setStatus = (s) => { status = s; ouvintesStatus.forEach((f) => f(s)); };
const emitirLocal = (ev, p) => ouvintes.get(ev)?.forEach((f) => { try { f(p); } catch (e) { console.error(e); } });

function armarVigia(ms = 60000) { clearTimeout(vigia); vigia = setTimeout(() => ws?.close(), ms); }

export async function conectarTempoReal() {
  if (querAberto) return;
  querAberto = true;
  abrir();
}

async function abrir() {
  if (!querAberto) return;
  let s;
  try { s = await abrirSessao(); } catch { return agendar(); }
  setStatus(tentativa ? 'reconectando' : 'conectando');
  const url = new URL('/socket.io/', API);
  url.protocol = 'wss:';
  url.searchParams.set('EIO', '4');
  url.searchParams.set('transport', 'websocket');
  const sock = new WebSocket(url);
  ws = sock;
  armarVigia();
  sock.onmessage = (e) => {
    if (ws !== sock) return;
    armarVigia();
    const p = String(e.data);
    if (p[0] === '0') {
      try { const o = JSON.parse(p.slice(1)); if (o.pingInterval) armarVigia(o.pingInterval + o.pingTimeout + 5000); } catch {}
      sock.send(`40${JSON.stringify({ token: s.token })}`);
    } else if (p === '2') sock.send('3');
    else if (p.startsWith('40')) { tentativa = 0; setStatus('conectado'); emitirLocal('__reconectado'); }
    else if (p.startsWith('44')) {
      // Token recusado: abre outra sessão e tenta de novo
      sessao = null; sessionStorage.removeItem(CHAVE); sock.close();
    } else if (p.startsWith('42')) {
      try { const [ev, payload] = JSON.parse(p.slice(2)); emitirLocal(ev, payload); } catch {}
    }
  };
  sock.onclose = () => { if (ws !== sock) return; ws = null; clearTimeout(vigia); agendar(); };
}

function agendar() {
  if (!querAberto) return;
  tentativa += 1;
  setStatus('reconectando');
  const base = Math.min(30000, 1000 * 2 ** Math.min(tentativa - 1, 5));
  clearTimeout(timer);
  timer = setTimeout(abrir, Math.round(base * (0.75 + Math.random() * 0.5)));
}

// ---------- Não lidas (para o menu) ----------
export const naoLidas = { total: 0 };
const ouvintesNaoLidas = new Set();
export const onNaoLidas = (fn) => { ouvintesNaoLidas.add(fn); return () => ouvintesNaoLidas.delete(fn); };
export function atualizarNaoLidas(conversas) {
  const total = conversas.filter((t) => !t.archived && !t.muted && !isGrupo(t)).reduce((n, t) => n + (Number(t.unread_count) > 0 ? 1 : 0), 0);
  if (total !== naoLidas.total) { naoLidas.total = total; ouvintesNaoLidas.forEach((f) => f(total)); }
}
export const isGrupo = (t) => t.is_group === 1 || t.is_group === true || String(t.wa_chat_id || '').endsWith('@g.us');

// Estado da conexão chega também pelo tempo real
on('wa_status', (p) => { if (p && typeof p === 'object') publicarEstado({ ...(ultimoEstado || {}), ...p, info: p.info || ultimoEstado?.info }); });
