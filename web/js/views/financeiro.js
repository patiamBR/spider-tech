import * as DB from '../db.js';
import { esc, icon, norm, money, fmtDate, today, formModal, paginate, pager, empty, toast, badge } from '../ui.js';
import { FORMAS_PGTO, removerComDesfazer } from '../state.js';

const CATS = { Receita: ['Ordem de Serviço', 'Vendas', 'Outras receitas'], Despesa: ['Estoque / peças', 'Contas fixas', 'Aluguel', 'Salários', 'Impostos', 'Marketing', 'Outras despesas'] };
let el, st = { mes: new Date().toISOString().slice(0, 7), tipo: 'Todos', status: 'Todos', q: '', page: 1 };

const campos = (tipo) => [
  { name: 'tipo', label: 'Tipo', type: 'select', options: ['Receita', 'Despesa'] },
  { name: 'descricao', label: 'Descrição', required: true },
  { name: 'valor', label: 'Valor', type: 'money', required: true },
  { name: 'categoria', label: 'Categoria', list: 'dl-fin' },
  { name: 'data_vencimento', label: 'Vencimento', type: 'date', required: true },
  { name: 'status', label: 'Situação', type: 'select', options: ['Pendente', 'Pago'] },
  { name: 'data_pagamento', label: 'Data do pagamento', type: 'date' },
  { name: 'forma_pagamento', label: 'Forma de pagamento', type: 'select', options: FORMAS_PGTO },
];

function abrirForm(item, tipo = 'Despesa') {
  const m = formModal({
    title: item ? 'Editar lançamento' : tipo === 'Receita' ? 'Nova receita' : 'Nova despesa',
    fields: campos(),
    data: item || { tipo, status: 'Pendente', data_vencimento: today(), forma_pagamento: 'Pix', categoria: CATS[tipo][0] },
    extra: `<datalist id="dl-fin">${[...CATS.Receita, ...CATS.Despesa].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`,
    async onSave(d) {
      if (d.valor <= 0) throw new Error('Informe um valor maior que zero.');
      if (d.status === 'Pago' && !d.data_pagamento) d.data_pagamento = today();
      if (d.status !== 'Pago') d.data_pagamento = '';
      if (item) await DB.upd('financeiro', item.id, d); else await DB.add('financeiro', d);
      toast('Lançamento salvo.');
    },
  });
  const f = m.el.querySelector('form');
  f.elements.status.addEventListener('change', () => { if (f.elements.status.value === 'Pago' && !f.elements.data_pagamento.value) f.elements.data_pagamento.value = today(); });
}

const dataRef = (f) => (f.status === 'Pago' ? f.data_pagamento : f.data_vencimento) || '';

function draw() {
  const all = DB.all('financeiro');
  const doMes = all.filter((f) => dataRef(f).startsWith(st.mes));
  const soma = (arr) => arr.reduce((s, f) => s + (f.valor || 0), 0);
  const rec = soma(doMes.filter((f) => f.tipo === 'Receita' && f.status === 'Pago'));
  const des = soma(doMes.filter((f) => f.tipo === 'Despesa' && f.status === 'Pago'));
  const aReceber = soma(all.filter((f) => f.tipo === 'Receita' && f.status !== 'Pago'));
  const aPagar = soma(all.filter((f) => f.tipo === 'Despesa' && f.status !== 'Pago'));
  el.querySelector('#resumo').innerHTML = `
    <div class="card stat"><div class="ic t-ok">${icon('arrow-trend-up')}</div><div><small>Recebido no mês</small><strong class="mono">${money(rec)}</strong></div></div>
    <div class="card stat"><div class="ic t-err">${icon('arrow-trend-down')}</div><div><small>Pago no mês</small><strong class="mono">${money(des)}</strong></div></div>
    <div class="card stat"><div class="ic ${rec - des >= 0 ? 't-violet' : 't-err'}">${icon('scale-balanced')}</div><div><small>Saldo do mês</small><strong class="mono">${money(rec - des)}</strong></div></div>
    <div class="card stat"><div class="ic t-warn">${icon('hourglass-half')}</div><div><small>A receber / a pagar</small><strong class="mono" style="font-size:16px">${money(aReceber)} / ${money(aPagar)}</strong></div></div>`;
  const q = norm(st.q.trim());
  const hoje = today();
  const list = doMes.filter((f) => (st.tipo === 'Todos' || f.tipo === st.tipo) && (st.status === 'Todos' || (st.status === 'Vencidos' ? f.status !== 'Pago' && f.data_vencimento < hoje : f.status === st.status)) && (!q || norm(`${f.descricao} ${f.categoria}`).includes(q)))
    .sort((a, b) => dataRef(b).localeCompare(dataRef(a)));
  const pg = paginate(list, st.page, 30);
  st.page = pg.page;
  el.querySelector('#lista').innerHTML = pg.items.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Descrição</th><th class="hide-md">Categoria</th><th>Data</th><th>Situação</th><th class="right">Valor</th><th></th></tr></thead><tbody>
    ${pg.items.map((f) => {
      const venc = f.status !== 'Pago' && f.data_vencimento < hoje;
      return `<tr><td><div class="cell-main">${esc(f.descricao)}</div><div class="cell-sub">${esc(f.forma_pagamento || '')}</div></td><td class="hide-md">${esc(f.categoria || '—')}</td>
      <td class="nowrap">${fmtDate(dataRef(f))}</td><td>${f.status === 'Pago' ? badge('Pago', 'ok') : venc ? badge('Vencido', 'err') : badge('Pendente', 'warn')}</td>
      <td class="right mono" style="color:${f.tipo === 'Receita' ? 'var(--ok)' : 'var(--err)'};font-weight:700">${f.tipo === 'Receita' ? '+' : '−'} ${money(f.valor)}</td>
      <td><div class="acts">${f.status !== 'Pago' ? `<button class="icon-btn" data-pagar="${f.id}" title="Marcar como pago">${icon('check')}</button>` : ''}<button class="icon-btn" data-edit="${f.id}" title="Editar">${icon('pen')}</button><button class="icon-btn danger" data-del="${f.id}" title="Excluir">${icon('trash')}</button></div></td></tr>`;
    }).join('')}</tbody></table></div>${pager(pg, 'lançamentos')}` : empty('Nenhum lançamento neste mês com esses filtros.', 'wallet');
  el.querySelector('#chips').innerHTML = [['tipo', 'Todos'], ['tipo', 'Receita'], ['tipo', 'Despesa']].map(([k, v]) => `<button class="chip ${st[k] === v ? 'on' : ''}" data-k="${k}" data-v="${v}">${v === 'Todos' ? 'Tudo' : v + 's'}</button>`).join('') +
    '<span style="width:10px"></span>' + ['Todos', 'Pendente', 'Vencidos', 'Pago'].map((v) => `<button class="chip ${st.status === v ? 'on' : ''}" data-k="status" data-v="${v}">${v === 'Todos' ? 'Qualquer situação' : v}</button>`).join('');
}

export default {
  title: 'Financeiro',
  mount(e) {
    el = e;
    el.innerHTML = `<div class="page-head"><div><h1>Financeiro</h1><p>Receitas, despesas e fluxo de caixa.</p></div>
      <div class="actions"><input type="month" id="mes" value="${st.mes}" style="width:auto"><button class="btn" id="nd">${icon('minus')} Despesa</button><button class="btn btn-primary" id="nr">${icon('plus')} Receita</button></div></div>
      <div class="grid g-4" id="resumo" style="margin-bottom:16px"></div>
      <div class="card"><div class="toolbar"><div class="search">${icon('magnifying-glass')}<input id="q" placeholder="Buscar lançamento" value="${esc(st.q)}"></div><div class="chips" id="chips"></div></div><div id="lista"></div></div>`;
    el.querySelector('#mes').onchange = (ev) => { st.mes = ev.target.value || today().slice(0, 7); st.page = 1; draw(); };
    el.querySelector('#nd').onclick = () => abrirForm(null, 'Despesa');
    el.querySelector('#nr').onclick = () => abrirForm(null, 'Receita');
    el.querySelector('#q').oninput = (ev) => { st.q = ev.target.value; st.page = 1; draw(); };
    el.querySelector('#chips').onclick = (ev) => { const b = ev.target.closest('[data-k]'); if (b) { st[b.dataset.k] = b.dataset.v; st.page = 1; draw(); } };
    el.querySelector('#lista').onclick = async (ev) => {
      const p = ev.target.closest('[data-page]'); if (p) { st.page = Number(p.dataset.page); draw(); return; }
      const pg = ev.target.closest('[data-pagar]');
      if (pg) { await DB.upd('financeiro', pg.dataset.pagar, { status: 'Pago', data_pagamento: today() }); toast('Marcado como pago.', 'ok', { label: 'Desfazer', run: () => DB.upd('financeiro', pg.dataset.pagar, { status: 'Pendente', data_pagamento: '' }) }); return; }
      const ed = ev.target.closest('[data-edit]'); if (ed) return abrirForm(DB.get('financeiro', ed.dataset.edit));
      const d = ev.target.closest('[data-del]'); if (d) removerComDesfazer('financeiro', DB.get('financeiro', d.dataset.del), 'Lançamento');
    };
    draw();
  },
  refresh(name) { if (name === 'financeiro') draw(); },
};
