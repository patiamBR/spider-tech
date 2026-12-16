import * as DB from '../db.js';
import { esc, icon, norm, money, fmtDate, paginate, pager, empty, toast, confirmar, modal } from '../ui.js';
import { imprimirVenda } from './imprimir.js';

let el, st = { q: '', page: 1 };

function draw() {
  const all = DB.all('vendas');
  const q = norm(st.q.trim());
  const list = all.filter((v) => !q || String(v.numero) === q.replace('#', '') || norm(`${v.clienteNome} ${(v.itens || []).map((i) => i.nome).join(' ')}`).includes(q))
    .sort((a, b) => (b.numero || 0) - (a.numero || 0));
  const pg = paginate(list, st.page, 25);
  st.page = pg.page;
  const mes = new Date().toISOString().slice(0, 7);
  const doMes = all.filter((v) => (v.data || '').startsWith(mes));
  el.querySelector('#resumo').innerHTML = `<div class="grid g-3" style="margin-bottom:16px">
    <div class="card stat"><div class="ic t-info">${icon('receipt')}</div><div><small>Vendas no mês</small><strong>${doMes.length}</strong></div></div>
    <div class="card stat"><div class="ic t-ok">${icon('sack-dollar')}</div><div><small>Faturamento no mês</small><strong class="mono">${money(doMes.reduce((s, v) => s + (v.total || 0), 0))}</strong></div></div>
    <div class="card stat"><div class="ic t-violet">${icon('chart-line')}</div><div><small>Ticket médio</small><strong class="mono">${money(doMes.length ? doMes.reduce((s, v) => s + (v.total || 0), 0) / doMes.length : 0)}</strong></div></div></div>`;
  el.querySelector('#lista').innerHTML = pg.items.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Venda</th><th>Cliente</th><th class="hide-md">Itens</th><th class="hide-md">Pagamento</th><th class="right">Total</th><th></th></tr></thead><tbody>
    ${pg.items.map((v) => `<tr><td><span class="badge b-gray mono">#${v.numero}</span><div class="cell-sub">${fmtDate(v.data)}</div></td><td>${esc(v.clienteNome || 'Consumidor final')}</td>
      <td class="hide-md">${(v.itens || []).map((i) => `${i.qtd}× ${esc(i.nome)}`).join('<br>')}</td><td class="hide-md">${esc(v.forma_pagamento)}</td><td class="right mono"><strong>${money(v.total)}</strong></td>
      <td><div class="acts"><button class="icon-btn" data-print="${v.id}" title="Imprimir">${icon('print')}</button><button class="icon-btn danger" data-del="${v.id}" title="Cancelar venda">${icon('ban')}</button></div></td></tr>`).join('')}
    </tbody></table></div>${pager(pg, 'vendas')}` : empty(all.length ? 'Nenhuma venda encontrada.' : 'Nenhuma venda registrada ainda. Use o PDV para vender.', 'receipt');
}

async function cancelar(v) {
  if (!(await confirmar(`Cancelar a venda #${v.numero}? Os produtos voltam para o estoque e o lançamento no financeiro é removido.`, { ok: 'Cancelar venda' }))) return;
  const b = DB.batch();
  for (const i of v.itens || []) if (i.refId && DB.get('produtos', i.refId)) b.update(DB.doc(DB.db, 'produtos', i.refId), { estoque: DB.increment(i.qtd) });
  for (const f of DB.all('financeiro').filter((f) => f.vendaId === v.id)) b.delete(DB.doc(DB.db, 'financeiro', f.id));
  b.delete(DB.doc(DB.db, 'vendas', v.id));
  await b.commit();
  toast(`Venda #${v.numero} cancelada.`);
}

export default {
  title: 'Vendas',
  mount(e) {
    el = e;
    el.innerHTML = `<div class="page-head"><div><h1>Vendas</h1><p>Histórico de vendas do PDV.</p></div><div class="actions"><a class="btn btn-primary" href="#/pdv">${icon('cash-register')} Nova venda</a></div></div>
      <div id="resumo"></div><div class="card"><div class="toolbar"><div class="search">${icon('magnifying-glass')}<input id="q" placeholder="Nº da venda, cliente ou produto" value="${esc(st.q)}"></div></div><div id="lista"></div></div>`;
    el.querySelector('#q').oninput = (ev) => { st.q = ev.target.value; st.page = 1; draw(); };
    el.querySelector('#lista').onclick = (ev) => {
      const p = ev.target.closest('[data-page]'); if (p) { st.page = Number(p.dataset.page); draw(); return; }
      const pr = ev.target.closest('[data-print]'); if (pr) return imprimirVenda(DB.get('vendas', pr.dataset.print));
      const d = ev.target.closest('[data-del]'); if (d) cancelar(DB.get('vendas', d.dataset.del));
    };
    draw();
  },
  refresh(name) { if (name === 'vendas') draw(); },
};
