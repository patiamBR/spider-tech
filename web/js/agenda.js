// Agenda de atendimento presencial: dados, mensagens pelo WhatsApp, lembretes automáticos,
// pedidos feitos pela página do cliente e confirmação quando o cliente responde "SIM".
import * as DB from './db.js';
import { toast, digits, go } from './ui.js';
import { state } from './state.js';
import * as W from './whats.js';
import { tokenDoCliente, linkPortal } from './portal-sync.js';
import {
  configCompleta, expediente, horarios, toMin, toHora, hojeISO, addDias, inicioMs, fmtDataCurta,
  DIAS_SEMANA, preencherAgenda,
} from './agenda-calc.js';

export const STATUS_AG = [
  ['Solicitado', 'violet', 'Pedido pelo cliente, aguardando a loja aprovar'],
  ['Agendado', 'info', 'Marcado, aguardando o cliente confirmar'],
  ['Confirmado', 'ok', 'Cliente confirmou que vem'],
  ['Atendido', 'gray', 'Cliente compareceu'],
  ['Faltou', 'err', 'Cliente não compareceu'],
  ['Cancelado', 'gray', 'Cancelado'],
];
export const ATIVOS = ['Solicitado', 'Agendado', 'Confirmado'];
export const ativo = (a) => ATIVOS.includes(a.status);

export const MSGS_PADRAO = {
  agendado: 'Olá, {nome}! Seu horário na *{empresa}* está marcado:\n📅 *{dia}, {data} às {hora}*\n🔧 {tipo}\n📍 {endereco}\n\nPara confirmar, responda *SIM*. Se precisar remarcar, é só avisar por aqui.',
  vespera: 'Olá, {nome}! Passando para lembrar: amanhã, *{data} às {hora}*, você tem horário na *{empresa}* ({tipo}).\n📍 {endereco}\n\nPodemos confirmar? Responda *SIM* ou avise se precisar remarcar.',
  horas: '{nome}, te esperamos hoje às *{hora}* na *{empresa}*. 📍 {endereco}',
  remarcado: '{nome}, seu horário na *{empresa}* foi remarcado para *{dia}, {data} às {hora}* ({tipo}).\nResponda *SIM* para confirmar.',
  cancelado: '{nome}, seu horário de {data} às {hora} na *{empresa}* foi cancelado. Se quiser marcar outro, é só responder aqui.',
  recusado: 'Olá, {nome}! Infelizmente não conseguimos atender no horário pedido ({data} às {hora}). Quer que a gente sugira outro horário?',
  faltou: 'Olá, {nome}! Sentimos sua falta hoje às {hora}. Quer remarcar? É só responder com o melhor dia e horário.',
  confirmado: 'Perfeito, {nome}! Horário confirmado: *{data} às {hora}*. Até lá! 👋',
};
export const NOMES_MSG = {
  agendado: 'Ao agendar', vespera: 'Lembrete na véspera', horas: 'Lembrete no dia', remarcado: 'Ao remarcar',
  cancelado: 'Ao cancelar', recusado: 'Ao recusar pedido do site', faltou: 'Quando o cliente falta', confirmado: 'Quando o cliente confirma',
};

export const cfgAgenda = () => configCompleta(DB.get('config', 'agenda') || {});
export const msgsAgenda = () => ({ ...MSGS_PADRAO, ...(DB.get('config', 'agenda')?.msgs || {}) });
export const fimDe = (a) => toHora(toMin(a.hora) + (Number(a.duracao) || 30));
export const ordenar = (l) => l.slice().sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora));
export const doDia = (data) => ordenar(DB.all('agendamentos').filter((a) => a.data === data));
export const hojeAtivos = () => doDia(hojeISO()).filter(ativo);
export const solicitados = () => ordenar(DB.all('agendamentos').filter((a) => a.status === 'Solicitado'));
export const doCliente = (clienteId) => ordenar(DB.all('agendamentos').filter((a) => a.clienteId === clienteId));
export function proximosDoTelefone(tel) {
  const k = chaveFone(tel);
  if (!k) return [];
  const agora = Date.now() - 2 * 36e5;
  return ordenar(DB.all('agendamentos').filter((a) => ativo(a) && chaveFone(a.telefone) === k && inicioMs(a.data, a.hora) >= agora));
}
export function chaveFone(v) {
  const d = digits(v).replace(/^55(?=\d{10,11}$)/, '');
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : null;
}

/** Ocupação do dia em minutos, para calcular horários livres. */
export function ocupacao(data, ignorarId = null) {
  return DB.all('agendamentos').filter((a) => a.data === data && ativo(a) && a.id !== ignorarId)
    .map((a) => [toMin(a.hora), toMin(a.hora) + (Number(a.duracao) || 30)]);
}
export const horariosLivres = (data, duracao, ignorarId) => horarios(cfgAgenda(), data, ocupacao(data, ignorarId), duracao);
export { expediente };

// ---------- mensagens ----------
/** Visita técnica é na casa do cliente: usa o endereço do cadastro dele. */
function enderecoCliente(a) {
  const c = a.clienteId ? DB.get('clientes', a.clienteId) : null;
  if (!c) return a.endereco || 'endereço a combinar';
  return [c.rua && `${c.rua}${c.numero ? ', ' + c.numero : ''}`, c.complemento, c.bairro, c.cidade].filter(Boolean).join(' — ') || 'endereço a combinar';
}
async function variaveis(a) {
  const emp = { ...(DB.get('config', 'empresa') || {}), ...(state.empresa || {}) };
  let link = '';
  if (a.clienteId) { try { const t = await tokenDoCliente(a.clienteId); if (t) link = linkPortal(t); } catch { /* sem link */ } }
  return {
    nome: String(a.clienteNome || '').trim().split(/\s+/)[0] || '',
    data: fmtDataCurta(a.data), dia: DIAS_SEMANA[new Date(a.data + 'T12:00:00').getDay()].toLowerCase().replace(/^./, (c) => c.toUpperCase()),
    hora: a.hora, tipo: a.tipo || 'atendimento', empresa: emp.nome_fantasia || 'Patrick Fernando Tecnologia',
    endereco: /visita/i.test(a.tipo || '') ? enderecoCliente(a) : [emp.endereco, emp.cidade].filter(Boolean).join(' — '), link,
  };
}
export async function textoMensagem(a, tipo) { return preencherAgenda(msgsAgenda()[tipo], await variaveis(a)); }

const hist = (a, txt) => [...(a.historico || []), { em: new Date().toISOString(), por: state.user?.nome || 'Sistema', txt }].slice(-40);
export const registrar = (a, txt, extra = {}) => DB.upd('agendamentos', a.id, { ...extra, historico: hist(DB.get('agendamentos', a.id) || a, txt) });

/** Envia a mensagem do tipo pelo WhatsApp do sistema. Devolve o id da conversa. */
export async function enviarMensagem(a, tipo, texto) {
  if (!a.telefone) throw new Error('Agendamento sem telefone.');
  const txt = texto ?? await textoMensagem(a, tipo);
  const id = await W.conversaPorTelefone(a.telefone, a.clienteNome);
  const emp = state.empresa?.nome_fantasia || DB.get('config', 'empresa')?.nome_fantasia;
  await W.enviarTexto(id, txt, undefined, { assinarComo: emp });
  return id;
}

export async function mudarStatus(a, status, { mensagem = null, nota = '' } = {}) {
  const extra = { status };
  if (status === 'Atendido') extra.atendidoEm = new Date().toISOString();
  await registrar(a, `Status: ${a.status} → ${status}${nota ? ` (${nota})` : ''}`, extra);
  if (mensagem) {
    try { await enviarMensagem({ ...a, status }, mensagem); await registrar(a, `WhatsApp: ${NOMES_MSG[mensagem] || mensagem}`); }
    catch (e) { toast(`Status alterado, mas a mensagem não foi: ${e.message}`, 'err'); }
  }
}

// ---------- automação (roda em qualquer aparelho logado; trava por transação) ----------
let iniciado = false;

/** Marca um campo do agendamento só se ainda estiver vazio (um aparelho por vez). */
async function travar(id, campo) {
  const ref = DB.doc(DB.db, 'agendamentos', id);
  return DB.tx(async (t) => {
    const s = await t.get(ref);
    if (!s.exists()) return false;
    const d = s.data();
    if (!ATIVOS.includes(d.status) || d.lembretes?.[campo]) return false;
    t.update(ref, { [`lembretes.${campo}`]: new Date().toISOString() });
    return true;
  });
}
async function soltar(id, campo) { try { await DB.upd('agendamentos', id, { [`lembretes.${campo}`]: null }); } catch { /* tenta depois */ } }

async function lembretes() {
  if (!DB.ready('agendamentos') || !DB.ready('config')) return;
  const cfg = cfgAgenda();
  if (!cfg.lembreteVespera && !cfg.lembreteHoras) return;
  if (W.estadoAtual() && !W.resumoEstado(W.estadoAtual()).ok) return; // WhatsApp fora: tenta depois
  const agora = Date.now();
  for (const a of DB.all('agendamentos')) {
    if (!['Agendado', 'Confirmado'].includes(a.status) || !a.telefone) continue;
    const ini = inicioMs(a.data, a.hora);
    if (ini <= agora) continue;
    const criado = a.criadoEm?.toMillis ? a.criadoEm.toMillis() : 0;
    const pedidos = [];
    if (cfg.lembreteVespera && !a.lembretes?.vespera && a.status === 'Agendado') {
      const vespera = inicioMs(addDias(a.data, -1), cfg.horaVespera || '18:00');
      if (agora >= vespera && criado < vespera - 36e5) pedidos.push('vespera');
    }
    if (cfg.lembreteHoras && !a.lembretes?.horas) {
      const antes = ini - (Number(cfg.horasAntes) || 2) * 36e5;
      if (agora >= antes && criado < antes) pedidos.push('horas');
    }
    for (const campo of pedidos) {
      let meu = false;
      try { meu = await travar(a.id, campo); } catch { meu = false; }
      if (!meu) continue;
      try {
        await enviarMensagem(a, campo);
        await registrar(a, `WhatsApp: ${NOMES_MSG[campo]} (automático)`);
      } catch (e) { console.warn('lembrete', e); await soltar(a.id, campo); }
    }
  }
}

// Pedidos feitos na página do cliente (pedidosAgenda/{id}) viram agendamentos "Solicitado"
async function aplicarPedidos() {
  if (!DB.ready('pedidosAgenda') || !DB.ready('clientes')) return;
  for (const p of DB.all('pedidosAgenda')) {
    if (DB.get('agendamentos', p.id)) { DB.del('pedidosAgenda', p.id).catch(() => {}); continue; }
    const cli = DB.all('clientes').find((c) => c.portalToken === p.token);
    const tipo = cfgAgenda().tipos.find((t) => t.nome === p.tipo);
    const livre = horariosLivres(p.data, tipo?.duracao || 30).find((h) => h.hora === p.hora)?.livre;
    try {
      await DB.put('agendamentos', p.id, {
        clienteId: cli?.id || null, clienteNome: cli?.nome || p.nome || 'Cliente do site', telefone: cli?.telefone || '',
        data: p.data, hora: p.hora, duracao: tipo?.duracao || 30, tipo: p.tipo || 'Outro', equipamento: p.equipamento || '', obs: p.obs || '',
        status: 'Solicitado', origem: 'Página do cliente', conflito: !livre, lembretes: {},
        criadoEm: DB.serverTimestamp(), historico: [{ em: new Date().toISOString(), por: 'Cliente', txt: 'Pedido feito pela página de acompanhamento' }],
      });
      await DB.del('pedidosAgenda', p.id).catch(() => {});
      W.tocarSom();
      toast(`📅 ${cli?.nome || 'Cliente'} pediu horário: ${fmtDataCurta(p.data)} às ${p.hora}`, 'info', { label: 'Ver', run: () => go('/agenda') });
    } catch (e) { console.warn('pedido de agenda', e); }
  }
}

// Cliente respondeu "SIM" a um agendamento que ainda aguarda confirmação
export async function respostaDoCliente(tel, texto) {
  if (!cfgAgenda().confirmarComSim) return;
  if (!/^\s*(sim|s|confirmo|confirmado|confirmada|ok|pode confirmar|confirmar)\b[\s!.👍]*$/i.test(String(texto || ''))) return;
  const a = proximosDoTelefone(tel).find((x) => x.status === 'Agendado' && inicioMs(x.data, x.hora) - Date.now() < 7 * 864e5);
  if (!a) return;
  let meu = false;
  try { meu = await travar(a.id, 'confirmado'); } catch { /* outro aparelho */ }
  if (!meu) return;
  await registrar(a, 'Status: Agendado → Confirmado (cliente respondeu pelo WhatsApp)', { status: 'Confirmado' });
  toast(`✅ ${a.clienteNome} confirmou o horário de ${fmtDataCurta(a.data)} às ${a.hora}.`, 'ok', { label: 'Agenda', run: () => go('/agenda') });
  try { await enviarMensagem(a, 'confirmado'); } catch { /* confirmação já registrada */ }
}

// Agenda pública (só horários ocupados, sem nomes) para a página do cliente escolher horário
let assinaturaPublica = localStorage.getItem('pf-agenda-pub') || '';
let timerPub = null;
async function publicar() {
  if (!DB.ready('agendamentos') || !DB.ready('config')) return;
  const cfg = cfgAgenda();
  const emp = DB.get('config', 'empresa') || {};
  const hoje = hojeISO();
  const ocup = {};
  for (let i = 0; i <= (Number(cfg.diasPortal) || 21); i++) {
    const d = addDias(hoje, i);
    const o = ocupacao(d);
    if (o.length) ocup[d] = o;
  }
  const dados = {
    cfg: {
      dias: cfg.dias, intervalo: cfg.intervalo, capacidade: cfg.capacidade, antecedenciaHoras: cfg.antecedenciaHoras, diasPortal: cfg.diasPortal,
      portalAtivo: cfg.portalAtivo !== false, bloqueios: cfg.bloqueios.filter((b) => b.data >= hoje).map((b) => ({ data: b.data, motivo: b.motivo || '' })),
      tipos: cfg.tipos.filter((t) => t.portal !== false).map((t) => ({ nome: t.nome, duracao: Number(t.duracao) || 30 })),
    },
    ocup, empresa: { nome: emp.nome_fantasia || '', endereco: [emp.endereco, emp.cidade].filter(Boolean).join(' — ') }, de: hoje,
  };
  const s = JSON.stringify(dados);
  if (s === assinaturaPublica) return;
  try { await DB.put('agendaPublica', 'geral', dados); assinaturaPublica = s; localStorage.setItem('pf-agenda-pub', s); }
  catch (e) { console.warn('agenda pública', e); }
}

export function iniciarAgenda() {
  if (iniciado) return; iniciado = true;
  DB.onChange((name) => {
    if (name === 'pedidosAgenda' || name === 'clientes') aplicarPedidos();
    if (name === 'agendamentos' || name === 'config') { clearTimeout(timerPub); timerPub = setTimeout(publicar, 1500); }
  });
  setInterval(() => { if (!document.hidden || Math.random() < 0.5) lembretes(); }, 2 * 60 * 1000);
  setTimeout(lembretes, 15000);
  // Virada do dia: republica a agenda pública (dias antigos saem)
  setInterval(publicar, 30 * 60 * 1000);
}
