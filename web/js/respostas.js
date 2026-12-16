// Respostas dos clientes ao orçamento (página de acompanhamento) e avisos para a equipe.
// Cada resposta é aplicada uma única vez (transação marca "aplicada"), por qualquer aparelho da equipe aberto.
import * as DB from './db.js';
import { toast, go } from './ui.js';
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

export function iniciarRespostas() {
  if (iniciado) return; iniciado = true;
  let contasConhecidas = null;
  DB.onChange((name) => {
    if (['respostas', 'os', 'clientes'].includes(name) && DB.ready('respostas') && DB.ready('os') && DB.ready('clientes')) DB.all('respostas').forEach(aplicar);
    if (name === 'contasClientes') {
      const pend = DB.all('contasClientes').filter((c) => !c.vinculado);
      if (contasConhecidas) for (const c of pend) if (!contasConhecidas.has(c.id)) avisar('Novo cadastro na Área do Cliente', `${c.nome || 'Cliente'} aguarda vínculo.`, '/clientes');
      contasConhecidas = new Set(DB.all('contasClientes').map((c) => c.id));
    }
  });
  setTimeout(pedirPermissaoAvisos, 4000);
  void state;
}
