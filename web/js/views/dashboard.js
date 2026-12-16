import * as DB from '../db.js';
import { esc, money, icon, empty, fmtDate } from '../ui.js';
import { OS_STATUS, OS_ABERTAS, statusBadge, state } from '../state.js';
import { abrirFormOS } from './os.js';

let el;
const mesAtual = () => new Date().toISOString().slice(0, 7);

function draw() {
  const os = DB.all('os');
  const fin = DB.all('financeiro');
  const prods = DB.all('produtos');
  const mes = mesAtual();
  const doMes = (f) => (f.data_pagamento || '').startsWith(mes) && f.status === 'Pago';
  const receitas = fin.filter((f) => f.tipo === 'Receita' && doMes(f)).reduce((s, f) => s + (f.valor || 0), 0);
  const despesas = fin.filter((f) => f.tipo === 'Despesa' && doMes(f)).reduce((s, f) => s + (f.valor || 0), 0);
  const abertas = os.filter(OS_ABERTAS);
  const pendentes = fin.filter((f) => f.status !== 'Pago' && f.tipo === 'Despesa' && f.data_vencimento && f.data_vencimento <= new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
  const baixo = prods.filter((p) => (p.estoque || 0) <= (p.estoque_minimo || 0)).sort((a, b) => a.estoque - b.estoque);
  const recentes = abertas.slice().sort((a, b) => (b.numero || 0) - (a.numero || 0)).slice(0, 8);
  const max = Math.max(1, ...OS_STATUS.map(([s]) => os.filter((o) => o.status === s).length));
  const hora = new Date().getHours();
  const saud = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  const nome = (state.user?.nome || '').split(' ')[0];

  el.innerHTML = `
  <div class="page-head">
    <div><h1>${saud}${nome ? ', ' + esc(nome) : ''}</h1><p>Resumo da loja em ${new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}.</p></div>
    <div class="actions"><a class="btn" href="#/pdv">${icon('cash-register')} Abrir PDV</a><button class="btn btn-primary" id="dNovaOs">${icon('plus')} Nova OS</button></div>
  </div>
  <div class="grid g-4">
    <a class="card stat" href="#/os"><div class="ic t-brand">${icon('screwdriver-wrench')}</div><div><small>OS em aberto</small><strong>${abertas.length}</strong></div></a>
    <a class="card stat" href="#/clientes"><div class="ic t-info">${icon('users')}</div><div><small>Clientes</small><strong>${DB.all('clientes').length.toLocaleString('pt-BR')}</strong></div></a>
    <a class="card stat" href="#/financeiro"><div class="ic t-ok">${icon('arrow-trend-up')}</div><div><small>Receitas do mês</small><strong class="mono">${money(receitas)}</strong></div></a>
    <a class="card stat" href="#/financeiro"><div class="ic ${receitas - despesas >= 0 ? 't-violet' : 't-err'}">${icon('scale-balanced')}</div><div><small>Saldo do mês</small><strong class="mono">${money(receitas - despesas)}</strong></div></a>
  </div>
  <div class="grid g-3" style="margin-top:16px">
    <div class="card span-2">
      <div class="card-head"><h3>${icon('clock')} Ordens de serviço em aberto</h3><a href="#/os" class="btn btn-sm">Ver todas</a></div>
      ${recentes.length ? recentes.map((o) => `
        <a class="list-row" href="#/os/${o.id}">
          <span class="badge b-gray mono">#${o.numero}</span>
          <div class="grow"><div class="cell-main">${esc(o.equipamento)} ${o.marcaModelo ? '· ' + esc(o.marcaModelo) : ''}</div><div class="cell-sub">${esc(o.clienteNome || '')} · entrada ${fmtDate(o.data_inicial)}</div></div>
          ${o.prioridade === 'Emergência' || o.prioridade === 'Alta' ? `<span class="badge b-err">${esc(o.prioridade)}</span>` : ''}
          ${statusBadge(o.status)}
        </a>`).join('') : empty('Nenhuma OS em aberto. Crie a primeira em “Nova OS”.', 'clipboard-check')}
    </div>
    <div class="card">
      <div class="card-head"><h3>${icon('chart-simple')} OS por status</h3></div>
      <div class="card-body bars">
        ${OS_STATUS.map(([s]) => { const n = os.filter((o) => o.status === s).length; return `<div class="bar-row"><span>${esc(s)}</span><div class="bar"><span style="width:${(n / max) * 100}%"></span></div><strong class="right">${n}</strong></div>`; }).join('')}
      </div>
    </div>
  </div>
  <div class="grid g-2" style="margin-top:16px">
    <div class="card">
      <div class="card-head"><h3>${icon('triangle-exclamation')} Estoque baixo</h3><a href="#/produtos" class="btn btn-sm">Produtos</a></div>
      ${baixo.length ? baixo.slice(0, 6).map((p) => `<div class="list-row"><div class="grow"><div class="cell-main">${esc(p.nome)}</div><div class="cell-sub">mínimo ${p.estoque_minimo || 0}</div></div><span class="badge ${p.estoque <= 0 ? 'b-err' : 'b-warn'}">${p.estoque} un</span></div>`).join('') : empty('Nenhum produto abaixo do mínimo.', 'box-open')}
    </div>
    <div class="card">
      <div class="card-head"><h3>${icon('calendar-day')} Contas a pagar (7 dias)</h3><a href="#/financeiro" class="btn btn-sm">Financeiro</a></div>
      ${pendentes.length ? pendentes.sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento)).slice(0, 6).map((f) => `<div class="list-row"><div class="grow"><div class="cell-main">${esc(f.descricao)}</div><div class="cell-sub">vence ${fmtDate(f.data_vencimento)}</div></div><strong class="mono">${money(f.valor)}</strong></div>`).join('') : empty('Nenhuma conta vencendo nos próximos dias.', 'circle-check')}
    </div>
  </div>`;
  el.querySelector('#dNovaOs').onclick = () => abrirFormOS();
}

export default {
  title: 'Painel',
  mount(e) { el = e; draw(); },
  refresh(name) { if (['os', 'financeiro', 'produtos', 'clientes', 'usuarios'].includes(name)) draw(); },
};
