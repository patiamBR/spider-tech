import * as DB from '../db.js';
import { esc, money, icon, empty, fmtDate, waLink } from '../ui.js';
import { linkPortal } from '../portal-sync.js';
import { OS_STATUS, OS_ABERTAS, statusBadge, state } from '../state.js';
import { abrirFormOS } from './os.js';
import * as AG from '../agenda.js';
import { abrirAgendamento, abrirFormAgendamento, badgeAg } from './agenda.js';
import { hojeISO, fmtDataCurta } from '../agenda-calc.js';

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
  // Comparação com o mês anterior e faturamento dos últimos 6 meses
  const mesDe = (k) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - k); return d.toISOString().slice(0, 7); };
  const recDoMes = (m) => fin.filter((f) => f.tipo === 'Receita' && f.status === 'Pago' && (f.data_pagamento || '').startsWith(m)).reduce((s, f) => s + (f.valor || 0), 0);
  const seis = [5, 4, 3, 2, 1, 0].map((k) => ({ m: mesDe(k), v: recDoMes(mesDe(k)) }));
  const anterior = seis[4].v;
  // compara com o mesmo pedaço do mês passado (até o mesmo dia), para não parecer queda no começo do mês
  const diaHoje = new Date().getDate();
  const antAteHoje = fin.filter((f) => f.tipo === 'Receita' && f.status === 'Pago' && (f.data_pagamento || '').startsWith(seis[4].m) && Number((f.data_pagamento || '').slice(8, 10)) <= diaHoje).reduce((s, f) => s + (f.valor || 0), 0);
  const variacao = antAteHoje > 0 ? Math.round(((receitas - antAteHoje) / antAteHoje) * 100) : null;
  const atrasadas = os.filter(OS_ABERTAS).filter((o) => o.data_final && o.data_final < new Date().toLocaleDateString('sv-SE'));
  const pendentes = fin.filter((f) => f.status !== 'Pago' && f.tipo === 'Despesa' && f.data_vencimento && f.data_vencimento <= new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
  const baixo = prods.filter((p) => (p.estoque || 0) <= (p.estoque_minimo || 0)).sort((a, b) => a.estoque - b.estoque);
  const recentes = abertas.slice().sort((a, b) => (b.numero || 0) - (a.numero || 0)).slice(0, 8);
  const max = Math.max(1, ...OS_STATUS.map(([s]) => os.filter((o) => o.status === s).length));
  const hora = new Date().getHours();
  const saud = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  const nome = (state.user?.nome || '').split(' ')[0];
  // Equipamentos prontos esperando retirada, do mais antigo para o mais novo
  const dias = (d) => d ? Math.floor((Date.now() - new Date(d + 'T12:00:00')) / 864e5) : 0;
  const prontos = os.filter((o) => o.status === 'Finalizado' || o.status === 'Orçamento recusado').map((o) => ({ o, d: dias(o.data_conclusao) })).sort((a, b) => b.d - a.d);
  const lembrete = (o) => {
    const c = DB.get('clientes', o.clienteId) || {};
    const t = `Olá, ${(o.clienteNome || '').split(' ')[0]}! Seu ${o.equipamento || 'equipamento'} (OS #${o.numero}) está pronto e aguardando retirada desde ${fmtDate(o.data_conclusao)}.${c.portalToken ? `\nAcompanhe: ${linkPortal(c.portalToken)}` : ''}\n${state.empresa?.nome_fantasia || 'Patrick Fernando Tecnologia'}`;
    return waLink(c.telefone || o.clienteTelefone, t);
  };
  // Uso do banco de dados hoje (plano gratuito: 50 mil leituras por dia)
  const uso = DB.get('config', 'uso') || {};
  const hoje = 'd' + new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Campo_Grande' }).replaceAll('-', '');
  const lidas = (uso[hoje] || 0) + DB.uso.leituras;
  const pct = Math.min(100, Math.round((lidas / 50000) * 100));

  el.innerHTML = `
  <div class="page-head">
    <div><h1>${saud}${nome ? ', ' + esc(nome) : ''}</h1><p>Resumo da loja em ${new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}.</p></div>
    <div class="actions">${window.Capacitor ? '' : `<a class="btn app-android" href="/download" title="Baixar o app para Android"><i class="fa-brands fa-android"></i> App Android</a>`}<a class="btn" href="/pdv">${icon('cash-register')} Abrir PDV</a><button class="btn btn-primary" id="dNovaOs">${icon('plus')} Nova OS</button></div>
  </div>
  <div class="grid g-4">
    <a class="card stat" href="/os"><div class="ic t-brand">${icon('screwdriver-wrench')}</div><div><small>OS em aberto</small><strong>${abertas.length}</strong>${atrasadas.length ? `<span class="stat-var down">${icon('clock')} ${atrasadas.length} atrasada${atrasadas.length > 1 ? 's' : ''}</span>` : ''}</div></a>
    <a class="card stat" href="/clientes"><div class="ic t-info">${icon('users')}</div><div><small>Clientes</small><strong>${DB.all('clientes').length.toLocaleString('pt-BR')}</strong></div></a>
    <a class="card stat" href="/financeiro"><div class="ic t-ok">${icon('arrow-trend-up')}</div><div><small>Receitas do mês</small><strong class="mono">${money(receitas)}</strong>${variacao === null ? '' : `<span class="stat-var ${variacao >= 0 ? 'up' : 'down'}">${icon(variacao >= 0 ? 'arrow-up' : 'arrow-down')} ${Math.abs(variacao)}% <em>vs. mês passado até hoje</em></span>`}</div></a>
    <a class="card stat" href="/financeiro"><div class="ic ${receitas - despesas >= 0 ? 't-violet' : 't-err'}">${icon('scale-balanced')}</div><div><small>Saldo do mês</small><strong class="mono">${money(receitas - despesas)}</strong></div></a>
  </div>
  ${(() => {
    const mx = Math.max(1, ...seis.map((x) => x.v));
    const nomeMes = (m) => new Date(m + '-15').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
    if (!seis.some((x) => x.v)) return '';
    return `<div class="card fat-graf" style="margin-top:16px"><div class="card-head"><h3>${icon('chart-column')} Faturamento — últimos 6 meses</h3><a class="btn btn-sm" href="/relatorios">Relatórios</a></div>
      <div class="fg-barras">${seis.map((x, i) => `<div class="fg-col ${i === 5 ? 'atual' : ''}" title="${money(x.v)}"><span class="fg-v">${x.v >= 1000 ? (x.v / 1000).toFixed(1).replace('.', ',') + ' mil' : Math.round(x.v)}</span><div class="fg-bar" style="height:${Math.max(3, (x.v / mx) * 100)}%"></div><span class="fg-m">${nomeMes(x.m)}</span></div>`).join('')}</div></div>`;
  })()}
  ${(() => {
    const hoje = AG.doDia(hojeISO()).filter((a) => a.status !== 'Cancelado');
    const sol = AG.solicitados();
    if (!hoje.length && !sol.length) return '';
    const agora = new Date().toTimeString().slice(0, 5);
    return `<div class="card" style="margin-top:16px">
      <div class="card-head"><h3>${icon('calendar-days')} Agenda de hoje</h3><div class="actions"><button class="btn btn-sm" id="dAgendar">${icon('plus')} Agendar</button><a href="/agenda" class="btn btn-sm">Ver agenda</a></div></div>
      ${sol.length ? `<a class="list-row" href="/agenda"><span class="badge b-violet">${sol.length}</span><div class="grow"><div class="cell-main">${sol.length > 1 ? 'pedidos de horário' : 'pedido de horário'} pelo site aguardando aprovação</div><div class="cell-sub">${sol.slice(0, 3).map((a) => `${esc(a.clienteNome)} · ${fmtDataCurta(a.data)} ${esc(a.hora)}`).join(' — ')}</div></div></a>` : ''}
      ${hoje.map((a) => `<button class="list-row ag-row ${a.hora < agora && AG.ativo(a) ? 'atrasado' : ''}" data-ag="${esc(a.id)}"><span class="badge b-gray mono">${esc(a.hora)}</span>
        <div class="grow"><div class="cell-main">${esc(a.clienteNome)}</div><div class="cell-sub">${esc(a.tipo || '')}${a.equipamento ? ' · ' + esc(a.equipamento) : ''}</div></div>${badgeAg(a.status)}</button>`).join('')}
    </div>`;
  })()}
  <div class="grid g-3" style="margin-top:16px">
    <div class="card span-2">
      <div class="card-head"><h3>${icon('clock')} Ordens de serviço em aberto</h3><a href="/os" class="btn btn-sm">Ver todas</a></div>
      ${recentes.length ? recentes.map((o) => `
        <a class="list-row" href="/os/${o.numero}">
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
  ${prontos.length ? `<div class="card" style="margin-top:16px">
    <div class="card-head"><h3>${icon('box-archive')} Prontos aguardando retirada</h3><span class="muted">${prontos.length}</span></div>
    ${prontos.slice(0, 8).map(({ o, d }) => { const w = lembrete(o); return `<div class="list-row">
      <a class="badge b-gray mono" href="/os/${o.numero}">#${o.numero}</a>
      <div class="grow"><div class="cell-main">${esc(o.equipamento)} · ${esc(o.clienteNome || '')}</div><div class="cell-sub">${o.data_conclusao ? 'pronto desde ' + fmtDate(o.data_conclusao) : 'pronto'}</div></div>
      <span class="badge ${d >= 30 ? 'b-err' : d >= 15 ? 'b-warn' : 'b-gray'}">${d} dia${d === 1 ? '' : 's'}</span>
      ${w ? `<a class="btn btn-sm" href="${esc(w)}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp"></i> Lembrar</a>` : ''}</div>`; }).join('')}
  </div>` : ''}
  <div class="grid g-2" style="margin-top:16px">
    <div class="card">
      <div class="card-head"><h3>${icon('triangle-exclamation')} Estoque baixo</h3><a href="/produtos" class="btn btn-sm">Produtos</a></div>
      ${baixo.length ? baixo.slice(0, 6).map((p) => `<div class="list-row"><div class="grow"><div class="cell-main">${esc(p.nome)}</div><div class="cell-sub">mínimo ${p.estoque_minimo || 0}</div></div><span class="badge ${p.estoque <= 0 ? 'b-err' : 'b-warn'}">${p.estoque} un</span></div>`).join('') : empty('Nenhum produto abaixo do mínimo.', 'box-open')}
    </div>
    <div class="card">
      <div class="card-head"><h3>${icon('calendar-day')} Contas a pagar (7 dias)</h3><a href="/financeiro" class="btn btn-sm">Financeiro</a></div>
      ${pendentes.length ? pendentes.sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento)).slice(0, 6).map((f) => `<div class="list-row"><div class="grow"><div class="cell-main">${esc(f.descricao)}</div><div class="cell-sub">vence ${fmtDate(f.data_vencimento)}</div></div><strong class="mono">${money(f.valor)}</strong></div>`).join('') : empty('Nenhuma conta vencendo nos próximos dias.', 'circle-check')}
    </div>
  </div>
  ${state.user?.admin ? `<p class="muted" style="margin:18px 2px 0;font-size:13px" title="Contagem aproximada feita pelos aparelhos da equipe">${icon('database')} Uso do banco hoje: ~${lidas.toLocaleString('pt-BR')} de 50.000 leituras grátis (${pct}%)${pct >= 70 ? ' — <strong style="color:var(--err)">perto do limite</strong>' : ''}</p>` : ''}`;
  el.querySelector('#dNovaOs').onclick = () => abrirFormOS();
  el.querySelector('#dAgendar')?.addEventListener('click', () => abrirFormAgendamento());
  el.querySelectorAll('[data-ag]').forEach((b) => (b.onclick = () => abrirAgendamento(DB.get('agendamentos', b.dataset.ag))));
}

export default {
  title: 'Painel',
  mount(e) { el = e; draw(); },
  refresh(name) { if (['os', 'financeiro', 'produtos', 'clientes', 'usuarios', 'config', 'agendamentos'].includes(name)) draw(); },
};
