// Respostas dos clientes ao orçamento (página de acompanhamento) e avisos para a equipe.
// Cada resposta é aplicada uma única vez (transação marca "aplicada"), por qualquer aparelho da equipe aberto.
import * as DB from './db.js';
import { toast, go, digits, norm } from './ui.js';
import { tokenDoCliente } from './portal-sync.js';
import { state } from './state.js';

let iniciado = false;
const vistos = new Set();

// Aviso do navegador/app (se a pessoa permitiu) + toque curto
export function avisar(titulo, corpo, rota) {
  try { new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=').play().catch(() => {}); } catch {}
  toast(`${titulo} — ${corpo}`, 'info', rota ? { label: 'Abrir', run: () => go(rota) } : undefined);
  if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
    try { const n = new Notification(titulo, { body: corpo, icon: '/img/spider-logo-512.png', tag: rota || titulo }); n.onclick = () => { focus(); if (rota) go(rota); n.close(); }; } catch {}
  }
}
export function pedirPermissaoAvisos() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}

async function aplicar(r) {
  if (r.aplicada || vistos.has(r.id)) return;
  vistos.add(r.id);
  const cli = DB.all('clientes').find((c) => c.portalToken === r.token);
  const o = cli && DB.all('os').find((x) => x.clienteId === cli.id && Number(x.numero) === Number(r.os));
  const ref = DB.doc(DB.db, 'respostas', r.id);
  try {
    const feito = await DB.tx(async (t) => {
      const s = await t.get(ref);
      if (!s.exists() || s.data().aplicada) return null;
      t.update(ref, { aplicada: true });
      if (!o || o.status !== 'Aguardando Aprovação') return { ignorada: true };
      const novo = r.acao === 'aprovar' ? 'Em Andamento' : 'Orçamento recusado';
      const extra = r.acao === 'recusar' ? { data_conclusao: new Date().toISOString().slice(0, 10) } : {};
      t.update(DB.doc(DB.db, 'os', o.id), {
        status: novo, ...extra, atualizadoEm: DB.serverTimestamp(),
        historico: [...(o.historico || []), { em: new Date().toISOString(), por: 'Cliente (pelo link)', txt: `Status: ${o.status} → ${novo}` }],
      });
      return { novo };
    });
    if (feito && !feito.ignorada) avisar(r.acao === 'aprovar' ? `OS #${r.os}: orçamento aprovado` : `OS #${r.os}: orçamento recusado`, `${cli?.nome || 'Cliente'} respondeu pelo link.`, `/os/${r.os}`);
  } catch (e) { vistos.delete(r.id); console.error('resposta', e); }
}

// Conta nova pelo site: se o celular e o e-mail não existem em nenhuma ficha, cria a ficha e liga sozinho
// (ficha nova não expõe dado de ninguém). Se batem com um cliente existente, fica para a equipe confirmar.
const tentados = new Set();
function bateComCliente(conta) {
  const tel = digits(conta.telefone).slice(-8);
  const mail = String(conta.email || '').trim().toLowerCase();
  return DB.all('clientes').some((c) => (tel.length === 8 && digits(c.telefone).slice(-8) === tel) || (mail && String(c.email || '').trim().toLowerCase() === mail));
}
async function autoVincular(conta) {
  if (conta.vinculado || conta.token || tentados.has(conta.id)) return;
  if (bateComCliente(conta)) return;
  tentados.add(conta.id);
  const ref = DB.doc(DB.db, 'contasClientes', conta.id);
  try {
    // Trava: só um aparelho da equipe cria a ficha
    const meu = await DB.tx(async (t) => {
      const s = await t.get(ref);
      if (!s.exists() || s.data().vinculado || s.data().token || s.data().autoEm) return false;
      t.update(ref, { autoEm: new Date().toISOString() });
      return true;
    });
    if (!meu) return;
    const codigo = await DB.nextNumber('clientes');
    const id = String(codigo);
    await DB.put('clientes', id, { nome: conta.nome || 'Cliente', telefone: conta.telefone || '', email: conta.email || '', tipo: 'Cliente', codigo, nomeBusca: norm(conta.nome || ''), origem: 'Cadastro pelo site' });
    for (let i = 0; i < 30 && !DB.get('clientes', id); i++) await new Promise((r) => setTimeout(r, 100));
    const token = await tokenDoCliente(id);
    await DB.upd('contasClientes', conta.id, { token, clienteId: id, vinculado: true, vinculoAutomatico: true });
    avisar('Novo cliente cadastrado pelo site', `${conta.nome || 'Cliente'} ganhou a ficha #${codigo} automaticamente.`, `/clientes/${codigo}`);
  } catch (e) { tentados.delete(conta.id); console.error('vínculo automático', e); }
}

export function iniciarRespostas() {
  if (iniciado) return; iniciado = true;
  let contasConhecidas = null;
  DB.onChange((name) => {
    if (['respostas', 'os', 'clientes'].includes(name) && DB.ready('respostas') && DB.ready('os') && DB.ready('clientes')) DB.all('respostas').forEach(aplicar);
    if (['contasClientes', 'clientes'].includes(name) && DB.ready('contasClientes') && DB.ready('clientes')) {
      const pend = DB.all('contasClientes').filter((c) => !c.vinculado);
      for (const c of pend) autoVincular(c);
      if (contasConhecidas) for (const c of pend) if (!contasConhecidas.has(c.id) && bateComCliente(c)) avisar('Novo cadastro na Área do Cliente', `${c.nome || 'Cliente'} aguarda vínculo (mesmo celular ou e-mail de um cliente).`, '/clientes');
      contasConhecidas = new Set(DB.all('contasClientes').map((c) => c.id));
    }
  });
  setTimeout(pedirPermissaoAvisos, 4000);
  void state;
}
