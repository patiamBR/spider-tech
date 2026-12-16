import * as DB from '../db.js';
import { esc, icon, money, empty, today } from '../ui.js';
import { OS_STATUS } from '../state.js';
import { totaisOS } from './os.js';

let el, periodo = { de: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10), ate: today() };

function csv(nome, linhas) {
  const txt = linhas.map((l) => l.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + txt], { type: 'text/csv;charset=utf-8' }));
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function draw() {
  const dentro = (d) => d && d >= periodo.de && d <= periodo.ate;
  const os = DB.all('os').filter((o) => dentro(o.data_inicial));
  const vendas = DB.all('vendas').filter((v) => dentro(v.data));
  const fin = DB.all('financeiro').filter((f) => f.status === 'Pago' && dentro(f.data_pagamento));
  const rec = fin.filter((f) => f.tipo === 'Receita').reduce((s, f) => s + f.valor, 0);
  const des = fin.filter((f) => f.tipo === 'Despesa').reduce((s, f) => s + f.valor, 0);
  const prod = new Map();
  for (const v of vendas) for (const i of v.itens || []) { const p = prod.get(i.nome) || { q: 0, t: 0 }; p.q += i.qtd; p.t += i.qtd * i.preco; prod.set(i.nome, p); }
  for (const o of os) for (const i of (o.itens || []).filter((x) => x.tipo === 'produto')) { const p = prod.get(i.nome) || { q: 0, t: 0 }; p.q += i.qtd; p.t += i.qtd * i.preco; prod.set(i.nome, p); }
  const top = [...prod.entries()].sort((a, b) => b[1].q - a[1].q).slice(0, 8);
  const tecs = new Map();
  for (const o of os) { const k = o.tecnicoNome || 'Sem técnico'; const t = tecs.get(k) || { n: 0, fin: 0, v: 0 }; t.n++; if (['Finalizado', 'Entregue'].includes(o.status)) { t.fin++; t.v += totaisOS(o).total; } tecs.set(k, t); }
  const cats = new Map();
  for (const f of fin.filter((x) => x.tipo === 'Despesa')) cats.set(f.categoria || 'Outras', (cats.get(f.categoria || 'Outras') || 0) + f.valor);
  const maxCat = Math.max(1, ...cats.values());

  el.querySelector('#corpo').innerHTML = `
  <div class="grid g-4">
    <div class="card stat"><div class="ic t-brand">${icon('screwdriver-wrench')}</div><div><small>OS abertas no período</small><strong>${os.length}</strong></div></div>
    <div class="card stat"><div class="ic t-info">${icon('receipt')}</div><div><small>Vendas no período</small><strong>${vendas.length}</strong></div></div>
    <div class="card stat"><div class="ic t-ok">${icon('arrow-trend-up')}</div><div><small>Receitas recebidas</small><strong class="mono">${money(rec)}</strong></div></div>
    <div class="card stat"><div class="ic ${rec - des >= 0 ? 't-violet' : 't-err'}">${icon('scale-balanced')}</div><div><small>Resultado</small><strong class="mono">${money(rec - des)}</strong></div></div>
  </div>
  <div class="grid g-2" style="margin-top:16px">
    <div class="card"><div class="card-head"><h3>${icon('list-check')} OS por status</h3><button class="btn btn-sm" id="csvOs">${icon('file-csv')} CSV</button></div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Status</th><th class="right">Qtd</th><th class="right">Valor</th></tr></thead><tbody>
      ${OS_STATUS.map(([s]) => { const l = os.filter((o) => o.status === s); return `<tr><td>${esc(s)}</td><td class="right">${l.length}</td><td class="right mono">${money(l.reduce((a, o) => a + totaisOS(o).total, 0))}</td></tr>`; }).join('')}
      </tbody></table></div></div>
    <div class="card"><div class="card-head"><h3>${icon('user-gear')} Produtividade por técnico</h3></div>
      ${tecs.size ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Técnico</th><th class="right">OS</th><th class="right">Concluídas</th><th class="right">Faturado</th></tr></thead><tbody>
      ${[...tecs.entries()].map(([n, t]) => `<tr><td>${esc(n)}</td><td class="right">${t.n}</td><td class="right">${t.fin}</td><td class="right mono">${money(t.v)}</td></tr>`).join('')}</tbody></table></div>` : empty('Sem OS no período.', 'user-gear')}</div>
    <div class="card"><div class="card-head"><h3>${icon('ranking-star')} Produtos mais vendidos</h3></div>
      ${top.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Produto</th><th class="right">Qtd</th><th class="right">Total</th></tr></thead><tbody>
      ${top.map(([n, p]) => `<tr><td>${esc(n)}</td><td class="right">${p.q}</td><td class="right mono">${money(p.t)}</td></tr>`).join('')}</tbody></table></div>` : empty('Sem vendas no período.', 'box')}</div>
    <div class="card"><div class="card-head"><h3>${icon('chart-pie')} Despesas por categoria</h3><button class="btn btn-sm" id="csvFin">${icon('file-csv')} CSV</button></div>
      ${cats.size ? `<div class="card-body bars">${[...cats.entries()].sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div class="bar-row"><span>${esc(c)}</span><div class="bar"><span style="width:${(v / maxCat) * 100}%"></span></div><strong class="right mono" style="min-width:90px">${money(v)}</strong></div>`).join('')}</div>` : empty('Sem despesas pagas no período.', 'chart-pie')}</div>
  </div>`;
  el.querySelector('#csvOs').onclick = () => csv('ordens-de-servico.csv', [['OS', 'Entrada', 'Cliente', 'Equipamento', 'Status', 'Técnico', 'Total'], ...os.map((o) => [o.numero, o.data_inicial, o.clienteNome, o.equipamento, o.status, o.tecnicoNome, totaisOS(o).total.toFixed(2).replace('.', ',')])]);
  el.querySelector('#csvFin').onclick = () => csv('financeiro.csv', [['Tipo', 'Descrição', 'Categoria', 'Pago em', 'Forma', 'Valor'], ...fin.map((f) => [f.tipo, f.descricao, f.categoria, f.data_pagamento, f.forma_pagamento, Number(f.valor).toFixed(2).replace('.', ',')])]);
}

export default {
  title: 'Relatórios',
  mount(e) {
    el = e;
    el.innerHTML = `<div class="page-head"><div><h1>Relatórios</h1><p>Indicadores do período selecionado.</p></div>
      <div class="actions"><label class="muted">De</label><input type="date" id="de" value="${periodo.de}" style="width:auto"><label class="muted">até</label><input type="date" id="ate" value="${periodo.ate}" style="width:auto">
      <button class="btn" id="csvCli">${icon('file-csv')} Exportar clientes</button></div></div><div id="corpo"></div>`;
    el.querySelector('#de').onchange = (ev) => { periodo.de = ev.target.value; draw(); };
    el.querySelector('#ate').onchange = (ev) => { periodo.ate = ev.target.value; draw(); };
    el.querySelector('#csvCli').onclick = () => csv('clientes.csv', [['Código', 'Nome', 'Tipo', 'Telefone', 'Documento', 'E-mail', 'Cidade', 'UF'], ...DB.all('clientes').sort((a, b) => (a.codigo || 0) - (b.codigo || 0)).map((c) => [c.codigo, c.nome, c.tipo, c.telefone, c.documento, c.email, c.cidade, c.uf])]);
    draw();
  },
  refresh(name) { if (['os', 'vendas', 'financeiro'].includes(name)) draw(); },
};
