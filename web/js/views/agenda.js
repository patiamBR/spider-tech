// Agenda de atendimento presencial (/agenda): dia, semana e lista; agendar com horários livres,
// confirmar, lembrar, remarcar, cancelar, registrar comparecimento e abrir a OS.
import * as DB from '../db.js';
import { esc, icon, fmtPhone, digits, toast, modal, confirmar, badge, empty, go, norm } from '../ui.js';
import { state, isAdmin, tecnicos, OS_ABERTAS } from '../state.js';
import { autocomplete, clientesOrdenados, clienteSub } from './common.js';
import { abrirFormCliente } from './clientes.js';
import { abrirFormOS } from './os.js';
import * as A from '../agenda.js';
import {
  CONFIG_PADRAO, TIPOS_PADRAO, DIAS_SEMANA, DIAS_CURTOS, hojeISO, addDias, toMin, toHora, inicioMs,
  fmtDataCurta, fmtDataLonga, diaSemana,
} from '../agenda-calc.js';

let el = null;
let st = { data: hojeISO(), modo: matchMedia('(max-width: 860px)').matches ? 'dia' : 'mes', filtro: 'ativos', q: '' };
let timerAgora = null;

export const badgeAg = (s) => badge(s, (A.STATUS_AG.find(([n]) => n === s) || [0, 'gray'])[1]);
const segunda = (d) => addDias(d, -((diaSemana(d) + 6) % 7));
const icTipo = (t) => (/retir/i.test(t) ? 'box-open' : /deixar|análise|analise/i.test(t) ? 'laptop-medical' : /orçamento|orcamento/i.test(t) ? 'file-invoice-dollar' : /visita/i.test(t) ? 'house-laptop' : /compra|produto/i.test(t) ? 'bag-shopping' : 'calendar-check');

function cartao(a, { compacto = false } = {}) {
  const tel = fmtPhone(digits(a.telefone).replace(/^55(?=\d{10,11}$)/, ''));
  return `<button class="ag-card st-${norm(a.status)}" data-ag="${esc(a.id)}">
    <span class="ag-hora">${esc(a.hora)}<small>${esc(A.fimDe(a))}</small></span>
    <span class="ag-c"><b>${esc(a.clienteNome || 'Sem nome')}</b>
      <small>${icon(icTipo(a.tipo))} ${esc(a.tipo || '')}${!compacto && a.equipamento ? ` · ${esc(a.equipamento)}` : ''}</small>
      ${!compacto && (a.responsavelNome || tel) ? `<small class="muted">${[tel, a.responsavelNome && '👤 ' + a.responsavelNome].filter(Boolean).map(esc).join(' · ')}</small>` : ''}</span>
    <span class="ag-st">${badgeAg(a.status)}${a.conflito && A.ativo(a) ? `<span class="badge b-warn" title="O horário já estava ocupado quando o cliente pediu">conflito</span>` : ''}</span>
  </button>`;
}

// ---------- tela ----------
function draw() {
  if (!el) return;
  const cfg = A.cfgAgenda();
  const sol = A.solicitados();
  const hoje = hojeISO();
  const doHoje = A.doDia(hoje);
  const stat = (f) => doHoje.filter(f).length;
  const titulo = st.modo === 'mes'
    ? (() => { const t = new Date(st.data.slice(0, 7) + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1); })()
    : st.modo === 'semana'
    ? (() => { const s = segunda(st.data); return `${fmtDataCurta(s)} a ${fmtDataCurta(addDias(s, 6))}`; })()
    : st.modo === 'dia' ? fmtDataLonga(st.data) : 'Próximos agendamentos';
  el.innerHTML = `
  <div class="page-head">
    <div><h1>Agenda</h1><p>Atendimento presencial na loja.</p></div>
    <div class="actions">
      <button class="btn" id="agCfg">${icon('gear')} Configurar</button>
      <button class="btn btn-primary" id="agNovo">${icon('plus')} Novo agendamento</button>
    </div>
  </div>
  <div class="grid g-4 ag-stats">
    <div class="card stat"><div class="ic t-brand">${icon('calendar-day')}</div><div><small>Hoje</small><strong>${stat(A.ativo) + stat((a) => a.status === 'Atendido')}</strong></div></div>
    <div class="card stat"><div class="ic t-ok">${icon('circle-check')}</div><div><small>Confirmados hoje</small><strong>${stat((a) => a.status === 'Confirmado')}</strong></div></div>
    <div class="card stat"><div class="ic t-warn">${icon('hourglass-half')}</div><div><small>A confirmar hoje</small><strong>${stat((a) => a.status === 'Agendado')}</strong></div></div>
    <div class="card stat"><div class="ic t-violet">${icon('inbox')}</div><div><small>Pedidos do site</small><strong>${sol.length}</strong></div></div>
  </div>
  ${sol.length ? `<div class="card ag-pedidos"><div class="card-head"><h3>${icon('inbox')} Pedidos de horário aguardando aprovação</h3></div>
    ${sol.map((a) => `<div class="list-row"><div class="grow"><div class="cell-main">${esc(a.clienteNome)} — ${esc(fmtDataLonga(a.data))} às ${esc(a.hora)}</div>
      <div class="cell-sub">${esc(a.tipo)}${a.equipamento ? ' · ' + esc(a.equipamento) : ''}${a.obs ? ' · “' + esc(a.obs) + '”' : ''}${a.conflito ? ` · <b style="color:var(--warn)">horário já estava ocupado</b>` : ''}</div></div>
      <button class="btn btn-sm btn-ok" data-aprovar="${esc(a.id)}">${icon('check')} Aprovar</button>
      <button class="btn btn-sm" data-ag="${esc(a.id)}">${icon('pen')} Ver / remarcar</button>
      <button class="btn btn-sm" data-recusar="${esc(a.id)}">${icon('xmark')} Recusar</button></div>`).join('')}</div>` : ''}
  <div class="card ag-main">
    <div class="ag-bar">
      <div class="ag-nav">
        <button class="btn btn-sm" data-ir="hoje">Hoje</button>
        ${st.modo !== 'lista' ? `<button class="icon-btn" data-ir="-1" title="Anterior">${icon('chevron-left')}</button><button class="icon-btn" data-ir="1" title="Próximo">${icon('chevron-right')}</button>
          <label class="ag-data" title="Escolher data">${icon('calendar')}<input type="date" id="agData" value="${st.data}"></label>` : ''}
        <h3>${esc(titulo)}</h3>
      </div>
      <div class="seg">${[['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês'], ['lista', 'Lista']].map(([k, t]) => `<button class="${st.modo === k ? 'on' : ''}" data-modo="${k}">${t}</button>`).join('')}</div>
    </div>
    <div id="agCorpo">${st.modo === 'dia' ? htmlDia(cfg) : st.modo === 'semana' ? htmlSemana(cfg) : st.modo === 'mes' ? htmlMes(cfg) : htmlLista()}</div>
  </div>`;
  ligar();
  if (st.modo === 'dia' && st.data === hoje) marcarAgora();
}

function htmlDia(cfg) {
  const e = A.expediente(cfg, st.data);
  const lista = A.doDia(st.data);
  const visiveis = lista.filter((a) => A.ativo(a) || ['Atendido', 'Faltou'].includes(a.status));
  const cancel = lista.filter((a) => a.status === 'Cancelado');
  if (!e.aberto) {
    return `<div class="ag-fechado">${icon('store-slash')}<p><b>${esc(e.motivo)}</b> — a loja não atende neste dia.</p>
      ${visiveis.length ? visiveis.map((a) => cartao(a)).join('') : ''}<button class="btn btn-sm" data-novo-hora="">${icon('plus')} Agendar mesmo assim</button></div>`;
  }
  const passo = Math.max(5, Number(cfg.intervalo) || 30);
  const ini = Math.min(toMin(e.ini), ...visiveis.map((a) => toMin(a.hora)));
  const fim = Math.max(toMin(e.fim), ...visiveis.map((a) => toMin(a.hora) + (Number(a.duracao) || 30)));
  const linhas = [];
  for (let t = ini; t < fim; t += passo) {
    const h = toHora(t);
    const aqui = visiveis.filter((a) => toMin(a.hora) >= t && toMin(a.hora) < t + passo);
    const pausa = e.pausaIni && e.pausaFim && t >= toMin(e.pausaIni) && t < toMin(e.pausaFim);
    const fora = t < toMin(e.ini) || t >= toMin(e.fim);
    const ocupados = visiveis.filter((a) => A.ativo(a) && toMin(a.hora) < t + passo && toMin(a.hora) + (Number(a.duracao) || 30) > t).length;
    const passou = inicioMs(st.data, h) + passo * 6e4 < Date.now();
    const cheio = ocupados >= Math.max(1, Number(cfg.capacidade) || 1);
    linhas.push(`<div class="ag-linha ${pausa ? 'pausa' : ''} ${fora ? 'fora' : ''} ${passou ? 'passou' : ''}" data-min="${t}">
      <span class="ag-l-h">${h}</span>
      <div class="ag-l-c">${aqui.map((a) => cartao(a)).join('')}
        ${!aqui.length && pausa ? '<span class="ag-l-txt">Intervalo</span>' : ''}
        ${!passou && !cheio && !pausa && !fora ? `<button class="ag-livre" data-novo-hora="${h}" title="Agendar às ${h}">${icon('plus')} <span>Livre</span></button>` : ''}</div></div>`);
  }
  return `<div class="ag-dia">${linhas.join('')}</div>
    ${cancel.length ? `<details class="ag-cancel"><summary>${cancel.length} cancelado(s) neste dia</summary>${cancel.map((a) => cartao(a)).join('')}</details>` : ''}`;
}

function htmlSemana(cfg) {
  const s = segunda(st.data);
  const hoje = hojeISO();
  return `<div class="ag-semana">${[0, 1, 2, 3, 4, 5, 6].map((i) => {
    const d = addDias(s, i);
    const e = A.expediente(cfg, d);
    const l = A.doDia(d).filter((a) => a.status !== 'Cancelado');
    const livres = e.aberto ? A.horariosLivres(d, Number(cfg.intervalo) || 30).filter((h) => h.livre).length : 0;
    return `<div class="ag-col ${d === hoje ? 'hoje' : ''} ${e.aberto ? '' : 'fechado'}">
      <button class="ag-col-h" data-dia="${d}"><span>${DIAS_CURTOS[diaSemana(d)]}</span><b>${fmtDataCurta(d)}</b>
        <small>${e.aberto ? `${livres} livre${livres === 1 ? '' : 's'}` : esc(e.motivo)}</small></button>
      <div class="ag-col-c">${l.map((a) => cartao(a, { compacto: true })).join('') || (e.aberto ? '<span class="ag-vazio">—</span>' : '')}</div>
      ${e.aberto && d >= hoje ? `<button class="ag-col-add" data-novo-dia="${d}" title="Agendar neste dia">${icon('plus')}</button>` : ''}</div>`;
  }).join('')}</div>`;
}

const addMes = (d, n) => { const [a, m] = d.split('-').map(Number); const x = new Date(a, m - 1 + n, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-01`; };

// Mês em grade de calendário: cada dia cresce para caber todos os agendamentos
function htmlMes(cfg) {
  const mes = st.data.slice(0, 7);
  const ini = segunda(mes + '-01');
  const hoje = hojeISO();
  const ultimo = addDias(addMes(st.data, 1), -1);
  const semanas = Math.ceil((((diaSemana(mes + '-01') + 6) % 7) + Number(ultimo.slice(8))) / 7);
  const cab = [1, 2, 3, 4, 5, 6, 0].map((i) => `<div class="ag-mes-h">${DIAS_CURTOS[i]}</div>`).join('');
  const dias = [];
  for (let i = 0; i < semanas * 7; i++) {
    const d = addDias(ini, i);
    const fora = d.slice(0, 7) !== mes;
    const e = A.expediente(cfg, d);
    const l = A.doDia(d).filter((a) => a.status !== 'Cancelado').sort((a, b) => toMin(a.hora) - toMin(b.hora));
    dias.push(`<div class="ag-mes-d ${fora ? 'fora' : ''} ${d === hoje ? 'hoje' : ''} ${e.aberto ? '' : 'fechado'} ${d < hoje ? 'passou' : ''}" ${e.aberto && d >= hoje ? `data-mes-novo="${d}" title="Clique num espaço vazio para agendar"` : ''}>
      <div class="ag-mes-top"><button class="ag-mes-n" data-dia="${d}" title="Abrir o dia">${Number(d.slice(8))}</button>${l.length ? `<span class="ag-mes-q">${l.length}</span>` : ''}</div>
      ${l.map((a) => `<button class="ag-pill st-${norm(a.status)}" data-ag="${esc(a.id)}" title="${esc(`${a.hora} · ${a.clienteNome || ''} · ${a.tipo || ''} · ${a.status}`)}"><b>${esc(a.hora)}</b> ${esc(a.clienteNome || 'Sem nome')}</button>`).join('')}
    </div>`);
  }
  return `<div class="ag-mes">${cab}${dias.join('')}</div>`;
}

function htmlLista() {
  const q = norm(st.q.trim());
  const hoje = hojeISO();
  let l = DB.all('agendamentos');
  if (st.filtro === 'ativos') l = l.filter((a) => A.ativo(a) && a.data >= hoje);
  else if (st.filtro === 'passados') l = l.filter((a) => a.data < hoje || !A.ativo(a));
  else if (st.filtro !== 'todos') l = l.filter((a) => a.status === st.filtro);
  if (q) l = l.filter((a) => norm(`${a.clienteNome} ${a.telefone} ${a.tipo} ${a.equipamento} ${a.obs}`).includes(q) || (digits(st.q).length >= 4 && digits(a.telefone).includes(digits(st.q))));
  l = A.ordenar(l);
  if (st.filtro === 'passados' || st.filtro === 'Atendido' || st.filtro === 'Faltou' || st.filtro === 'Cancelado') l.reverse();
  const grupos = new Map();
  for (const a of l.slice(0, 300)) { if (!grupos.has(a.data)) grupos.set(a.data, []); grupos.get(a.data).push(a); }
  return `<div class="ag-filtros"><div class="search">${icon('magnifying-glass')}<input id="agBusca" placeholder="Cliente, telefone, equipamento…" value="${esc(st.q)}"></div>
      ${[['ativos', 'Próximos'], ['Solicitado', 'Pedidos'], ['Faltou', 'Faltas'], ['Cancelado', 'Cancelados'], ['passados', 'Histórico'], ['todos', 'Todos']].map(([k, t]) => `<button class="chip ${st.filtro === k ? 'on' : ''}" data-filtro="${k}">${t}</button>`).join('')}</div>
    ${grupos.size ? [...grupos].map(([d, items]) => `<div class="ag-grupo"><h4>${esc(fmtDataLonga(d))}${d === hoje ? ' · hoje' : ''}</h4>${items.map((a) => cartao(a)).join('')}</div>`).join('') : empty('Nenhum agendamento aqui.', 'calendar-xmark')}`;
}

function marcarAgora() {
  clearInterval(timerAgora);
  const pos = () => {
    const box = el?.querySelector('.ag-dia');
    if (!box) return;
    box.querySelector('.ag-agora')?.remove();
    const m = new Date().getHours() * 60 + new Date().getMinutes();
    const linhas = [...box.querySelectorAll('.ag-linha')];
    const l = linhas.reverse().find((x) => Number(x.dataset.min) <= m);
    if (l) l.insertAdjacentHTML('afterbegin', '<i class="ag-agora" title="Agora"></i>');
  };
  pos();
  timerAgora = setInterval(pos, 60000);
  setTimeout(() => el?.querySelector('.ag-agora')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 100);
}

function ligar() {
  el.querySelector('#agNovo').onclick = () => abrirFormAgendamento(null, { data: st.data >= hojeISO() ? st.data : hojeISO() });
  el.querySelector('#agCfg').onclick = abrirConfigAgenda;
  el.querySelector('#agData')?.addEventListener('change', (e) => { if (e.target.value) { st.data = e.target.value; draw(); } });
  el.oninput = (e) => {
    if (e.target.id !== 'agBusca') return;
    st.q = e.target.value;
    const pos = e.target.selectionStart;
    el.querySelector('#agCorpo').innerHTML = htmlLista();
    const i = el.querySelector('#agBusca'); i.focus(); i.setSelectionRange(pos, pos);
  };
  el.onclick = async (e) => {
    const b = (s) => e.target.closest(s);
    if (b('[data-modo]')) { st.modo = b('[data-modo]').dataset.modo; draw(); return; }
    if (b('[data-ir]')) {
      const v = b('[data-ir]').dataset.ir;
      st.data = v === 'hoje' ? hojeISO() : st.modo === 'mes' ? addMes(st.data, Number(v)) : addDias(st.data, Number(v) * (st.modo === 'semana' ? 7 : 1));
      draw(); return;
    }
    if (b('[data-dia]')) { st.data = b('[data-dia]').dataset.dia; st.modo = 'dia'; draw(); return; }
    if (b('[data-filtro]')) { st.filtro = b('[data-filtro]').dataset.filtro; draw(); return; }
    if (b('[data-novo-hora]')) { abrirFormAgendamento(null, { data: st.data, hora: b('[data-novo-hora]').dataset.novoHora }); return; }
    if (b('[data-novo-dia]')) { abrirFormAgendamento(null, { data: b('[data-novo-dia]').dataset.novoDia }); return; }
    const ap = b('[data-aprovar]');
    if (ap) {
      const a = DB.get('agendamentos', ap.dataset.aprovar);
      ap.disabled = true;
      await A.mudarStatus(a, 'Agendado', { mensagem: a.telefone ? 'agendado' : null, nota: 'pedido do site aprovado' });
      toast(a.telefone ? 'Aprovado. O cliente recebeu a confirmação pelo WhatsApp.' : 'Aprovado (cliente sem telefone para avisar).');
      return;
    }
    const re = b('[data-recusar]');
    if (re) {
      const a = DB.get('agendamentos', re.dataset.recusar);
      if (!(await confirmar(`Recusar o pedido de ${a.clienteNome}? ${a.telefone ? 'Ele recebe uma mensagem perguntando por outro horário.' : ''}`, { ok: 'Recusar' }))) return;
      await A.mudarStatus(a, 'Cancelado', { mensagem: a.telefone ? 'recusado' : null, nota: 'pedido do site recusado' });
      return;
    }
    const c = b('[data-ag]');
    if (c) { abrirAgendamento(DB.get('agendamentos', c.dataset.ag)); return; }
    const mn = b('[data-mes-novo]');
    if (mn) abrirFormAgendamento(null, { data: mn.dataset.mesNovo });
  };
}

// ---------- formulário ----------
export function abrirFormAgendamento(ag = null, pre = {}) {
  const cfg = A.cfgAgenda();
  const editando = !!ag;
  const a = ag ? { ...ag } : {
    data: pre.data || hojeISO(), hora: pre.hora || '', tipo: pre.tipo || cfg.tipos[0]?.nome || 'Outro',
    duracao: pre.duracao || cfg.tipos.find((t) => t.nome === (pre.tipo || cfg.tipos[0]?.nome))?.duracao || cfg.intervalo,
    clienteId: pre.cliente?.id || null, clienteNome: pre.cliente?.nome || pre.nome || '', telefone: pre.cliente?.telefone || pre.telefone || '',
    equipamento: pre.equipamento || '', osId: pre.os?.id || null, osNumero: pre.os?.numero || null, obs: pre.obs || '',
    responsavelId: state.user?.uid || '',
  };
  let cliente = a.clienteId ? DB.get('clientes', a.clienteId) : null;
  const tipos = cfg.tipos.some((t) => t.nome === a.tipo) ? cfg.tipos : [...cfg.tipos, { nome: a.tipo, duracao: a.duracao }];
  const tecs = tecnicos();
  const m = modal({
    title: editando ? `Editar agendamento` : 'Novo agendamento',
    size: 'lg',
    body: `<form id="fag" class="form-grid" novalidate>
      <label class="field full"><span>Cliente <b>*</b></span><div class="ac"><input id="agCli" autocomplete="off" placeholder="Nome ou telefone do cliente cadastrado" value="${esc(cliente?.nome || a.clienteNome || '')}"></div>
        <small class="muted" id="agCliInfo">${cliente ? esc(clienteSub(cliente)) : a.clienteNome ? 'Não cadastrado — será agendado só com nome e telefone' : ''}</small></label>
      <label class="field"><span>WhatsApp / telefone</span><input id="agTel" inputmode="tel" value="${esc(fmtPhone(digits(a.telefone).replace(/^55(?=\d{10,11}$)/, '')))}" placeholder="(67) 99999-9999"></label>
      <label class="field"><span>Tipo de atendimento</span><select id="agTipo">${tipos.map((t) => `<option ${t.nome === a.tipo ? 'selected' : ''} data-dur="${Number(t.duracao) || 30}">${esc(t.nome)}</option>`).join('')}</select></label>
      <label class="field"><span>Data <b>*</b></span><input type="date" id="agDataF" value="${esc(a.data)}"></label>
      <label class="field"><span>Duração</span><select id="agDur">${[10, 15, 20, 30, 45, 60, 90, 120, 180].concat(Number(a.duracao) || []).filter((v, i, x) => x.indexOf(v) === i).sort((x, y) => x - y)
        .map((v) => `<option value="${v}" ${v === Number(a.duracao) ? 'selected' : ''}>${v < 60 ? v + ' min' : (v / 60) + ' h'}</option>`).join('')}</select></label>
      <div class="field full"><span>Horário <b>*</b> <small class="muted" id="agHoraInfo"></small></span><div class="ag-slots" id="agSlots"></div>
        <label class="ag-encaixe"><span>Ou digite (encaixe):</span><input type="time" id="agHora" value="${esc(a.hora)}"></label></div>
      <label class="field"><span>Responsável</span><select id="agResp"><option value="">— Qualquer um —</option>${tecs.map((t) => `<option value="${esc(t.id)}" ${t.id === a.responsavelId ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></label>
      <label class="field"><span>Equipamento</span><input id="agEquip" value="${esc(a.equipamento || '')}" placeholder="Notebook Dell, iPhone 12…"></label>
      <label class="field full"><span>Ordem de serviço ligada</span><select id="agOs"></select></label>
      <label class="field full"><span>Observações</span><textarea id="agObs" rows="2" placeholder="O que o cliente relatou, o que trazer…">${esc(a.obs || '')}</textarea></label>
      <label class="wa-cfg-check full" id="agAvisarBox"><input type="checkbox" id="agAvisar" ${cfg.confirmarAoAgendar ? 'checked' : ''}> <span><b id="agAvisarTxt">${editando ? 'Avisar o cliente da mudança pelo WhatsApp' : 'Enviar confirmação pelo WhatsApp'}</b><small>Com o pedido para responder SIM. A véspera e o dia têm lembrete automático (Configurar).</small></span></label>
    </form>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>${icon('check')} ${editando ? 'Salvar' : 'Agendar'}</button>`,
  });
  const $ = (s) => m.el.querySelector(s);
  const cliQ = $('#agCli');
  const desenharOS = () => {
    const l = cliente ? DB.all('os').filter((o) => o.clienteId === cliente.id && (OS_ABERTAS(o) || o.id === a.osId)).sort((x, y) => y.numero - x.numero) : [];
    $('#agOs').innerHTML = `<option value="">— Nenhuma —</option>${l.map((o) => `<option value="${esc(o.id)}" ${o.id === a.osId ? 'selected' : ''}>OS #${o.numero} · ${esc(o.equipamento || '')} · ${esc(o.status)}</option>`).join('')}`;
    $('#agOs').closest('.field').style.display = l.length ? '' : 'none';
  };
  const setCli = (c) => {
    cliente = c; cliQ.value = c.nome; cliQ.classList.remove('invalid');
    $('#agCliInfo').textContent = clienteSub(c);
    if (c.telefone) $('#agTel').value = fmtPhone(c.telefone);
    desenharOS();
  };
  autocomplete(cliQ, {
    source: clientesOrdenados, label: (c) => c.nome, sub: clienteSub, onPick: setCli,
    extra: { label: (q) => `+ Cadastrar novo cliente${q ? ` “${q}”` : ''}`, run: (q) => abrirFormCliente({ nome: q, tipo: 'Cliente', uf: 'MS', cidade: 'Campo Grande', telefone: $('#agTel').value }, setCli) },
  });
  cliQ.addEventListener('input', () => { if (cliente && cliQ.value !== cliente.nome) { cliente = null; $('#agCliInfo').textContent = cliQ.value ? 'Não cadastrado — será agendado só com nome e telefone' : ''; desenharOS(); } });
  desenharOS();
  $('#agOs').onchange = () => { const o = DB.get('os', $('#agOs').value); if (o && !$('#agEquip').value) $('#agEquip').value = [o.equipamento, o.marcaModelo].filter(Boolean).join(' '); };

  const slots = () => {
    const data = $('#agDataF').value;
    const dur = Number($('#agDur').value) || 30;
    const box = $('#agSlots');
    if (!data) { box.innerHTML = ''; return; }
    const e = A.expediente(cfg, data);
    const l = A.horariosLivres(data, dur, ag?.id);
    const atual = $('#agHora').value;
    $('#agHoraInfo').textContent = e.aberto ? `${fmtDataLonga(data)} · ${l.filter((h) => h.livre).length} livres` : `${e.motivo} neste dia — use o encaixe se precisar`;
    box.innerHTML = l.length ? l.map((h) => `<button type="button" class="ag-slot ${h.hora === atual ? 'sel' : ''} ${h.livre ? '' : 'ocupado'}" data-h="${h.hora}" ${h.livre || h.hora === atual ? '' : 'disabled'} title="${h.passado ? 'Já passou' : h.livre ? 'Livre' : 'Ocupado'}">${h.hora}</button>`).join('') : `<span class="muted">Sem horários neste dia.</span>`;
  };
  slots();
  $('#agSlots').onclick = (e) => { const b = e.target.closest('[data-h]'); if (!b) return; $('#agHora').value = b.dataset.h; m.el.querySelectorAll('.ag-slot').forEach((x) => x.classList.toggle('sel', x === b)); };
  $('#agHora').oninput = () => m.el.querySelectorAll('.ag-slot').forEach((x) => x.classList.toggle('sel', x.dataset.h === $('#agHora').value));
  $('#agDataF').onchange = slots;
  $('#agDur').onchange = slots;
  $('#agTipo').onchange = () => {
    const d = $('#agTipo').selectedOptions[0]?.dataset.dur;
    if (d) { if (![...$('#agDur').options].some((o) => o.value === d)) $('#agDur').add(new Option(`${d} min`, d)); $('#agDur').value = d; }
    slots();
  };
  const atualizarAviso = () => { if (editando) $('#agAvisarBox').style.display = ($('#agDataF').value !== ag.data || $('#agHora').value !== ag.hora) ? '' : 'none'; };
  if (editando) { atualizarAviso(); m.el.addEventListener('input', atualizarAviso); m.el.addEventListener('click', () => setTimeout(atualizarAviso)); }

  m.el.querySelector('[data-ok]').onclick = async (ev) => {
    const nome = cliQ.value.trim();
    const data = $('#agDataF').value, hora = $('#agHora').value;
    if (!nome) { cliQ.classList.add('invalid'); toast('Informe o cliente.', 'err'); return; }
    if (!data || !hora) { toast('Escolha a data e o horário.', 'err'); return; }
    let tel = digits($('#agTel').value);
    if (tel.length === 10 || tel.length === 11) tel = '55' + tel;
    if (tel && tel.length < 12) { toast('Confira o telefone (com DDD).', 'err'); return; }
    const dur = Number($('#agDur').value) || 30;
    const livre = A.horariosLivres(data, dur, ag?.id).find((h) => h.hora === hora);
    if ((!livre || !livre.livre) && !(editando && data === ag.data && hora === ag.hora)) {
      const motivo = !A.expediente(cfg, data).aberto ? 'a loja não atende neste dia' : livre?.passado ? 'o horário já passou' : livre ? 'o horário já está ocupado' : 'o horário está fora do expediente';
      if (!(await confirmar(`Atenção: ${motivo}. Agendar mesmo assim (encaixe)?`, { ok: 'Agendar mesmo assim', danger: false }))) return;
    }
    const o = DB.get('os', $('#agOs').value);
    const resp = DB.get('usuarios', $('#agResp').value);
    const d = {
      clienteId: cliente?.id || null, clienteNome: cliente?.nome || nome, telefone: tel,
      data, hora, duracao: dur, tipo: $('#agTipo').value,
      responsavelId: resp?.id || '', responsavelNome: resp?.nome || '',
      equipamento: $('#agEquip').value.trim(), osId: o?.id || null, osNumero: o?.numero || null, obs: $('#agObs').value.trim(),
    };
    const avisar = $('#agAvisar').checked && tel && $('#agAvisarBox').style.display !== 'none';
    const b = ev.currentTarget; b.disabled = true;
    try {
      if (editando) {
        const mudou = data !== ag.data || hora !== ag.hora;
        await A.registrar(ag, mudou ? `Remarcado de ${fmtDataCurta(ag.data)} ${ag.hora} para ${fmtDataCurta(data)} ${hora}` : 'Dados alterados',
          { ...d, ...(mudou ? { status: ag.status === 'Solicitado' ? 'Solicitado' : 'Agendado', lembretes: {} } : {}) });
        m.close();
        toast(mudou ? 'Remarcado.' : 'Agendamento salvo.');
        if (mudou && avisar) {
          try { await A.enviarMensagem({ ...ag, ...d }, ag.status === 'Solicitado' ? 'agendado' : 'remarcado'); await A.registrar(ag, 'WhatsApp: aviso de remarcação'); toast('Cliente avisado pelo WhatsApp.'); }
          catch (e) { toast(`Não avisou pelo WhatsApp: ${e.message}`, 'err'); }
        }
      } else {
        const ref = await DB.add('agendamentos', {
          ...d, status: 'Agendado', origem: 'Sistema', criadoPor: state.user?.nome || '', lembretes: {},
          historico: [{ em: new Date().toISOString(), por: state.user?.nome || '', txt: 'Agendado' }],
        });
        m.close();
        toast(`Agendado para ${fmtDataCurta(data)} às ${hora}.`, 'ok', { label: 'Ver', run: () => { st.data = data; st.modo = 'dia'; go('/agenda'); } });
        if (avisar) {
          try { await A.enviarMensagem({ id: ref.id, ...d }, 'agendado'); await A.registrar({ id: ref.id, ...d }, 'WhatsApp: confirmação do agendamento'); toast('Confirmação enviada pelo WhatsApp.'); }
          catch (e) { toast(`Agendado, mas o WhatsApp não foi: ${e.message}`, 'err'); }
        }
      }
    } catch (e) { console.error(e); toast('Não foi possível salvar.', 'err'); b.disabled = false; }
  };
}

// ---------- detalhes e ações ----------
export function abrirAgendamento(a) {
  if (!a) return;
  const passado = inicioMs(a.data, a.hora) < Date.now() + 30 * 6e4;
  const tel = fmtPhone(digits(a.telefone).replace(/^55(?=\d{10,11}$)/, ''));
  const os = a.osId ? DB.get('os', a.osId) : null;
  const deixa = /deixar|análise|analise|orçamento|orcamento/i.test(a.tipo || '');
  const m = modal({
    title: `${a.clienteNome}`,
    body: `<div class="ag-det">
      <div class="ag-det-top"><span class="ag-det-ic">${icon(icTipo(a.tipo))}</span><div><strong>${esc(fmtDataLonga(a.data))}</strong><span>${esc(a.hora)} às ${esc(A.fimDe(a))} · ${esc(a.tipo || '')}</span></div>${badgeAg(a.status)}</div>
      ${a.conflito && A.ativo(a) ? `<p class="alert warn">${icon('triangle-exclamation')} Quando o cliente pediu, este horário já estava ocupado. Remarque se precisar.</p>` : ''}
      <dl class="dl">
        <dt>Cliente</dt><dd>${a.clienteId ? `<a href="/clientes/${esc(a.clienteId)}">${esc(a.clienteNome)}</a>` : `${esc(a.clienteNome)} <small class="muted">(não cadastrado)</small>`}</dd>
        <dt>Telefone</dt><dd class="mono">${esc(tel || '—')}</dd>
        ${a.equipamento ? `<dt>Equipamento</dt><dd>${esc(a.equipamento)}</dd>` : ''}
        ${a.responsavelNome ? `<dt>Responsável</dt><dd>${esc(a.responsavelNome)}</dd>` : ''}
        ${os ? `<dt>OS</dt><dd><a href="/os/${os.numero}">OS #${os.numero}</a> · ${esc(os.status)}</dd>` : ''}
        ${a.obs ? `<dt>Observações</dt><dd>${esc(a.obs)}</dd>` : ''}
        <dt>Origem</dt><dd>${esc(a.origem || 'Sistema')}${a.criadoPor ? ` · ${esc(a.criadoPor)}` : ''}</dd>
        ${a.lembretes?.vespera || a.lembretes?.horas ? `<dt>Lembretes</dt><dd>${[a.lembretes.vespera && 'véspera ✓', a.lembretes.horas && 'no dia ✓'].filter(Boolean).join(' · ')}</dd>` : ''}
      </dl>
      <div class="ag-acoes">
        ${a.status === 'Solicitado' ? `<button class="btn btn-ok" data-x="aprovar">${icon('check')} Aprovar e avisar</button><button class="btn" data-x="recusar">${icon('xmark')} Recusar</button>` : ''}
        ${a.status === 'Agendado' ? `<button class="btn btn-ok" data-x="confirmado">${icon('circle-check')} Cliente confirmou</button>` : ''}
        ${A.ativo(a) && a.telefone && a.status !== 'Solicitado' ? `<button class="btn" data-x="lembrar">${icon('bell')} Enviar lembrete</button>` : ''}
        ${A.ativo(a) && passado ? `<button class="btn btn-primary" data-x="atendido">${icon('user-check')} Compareceu</button><button class="btn" data-x="faltou">${icon('user-xmark')} Faltou</button>` : ''}
        ${a.status === 'Atendido' && deixa && !os ? `<button class="btn btn-primary" data-x="os">${icon('screwdriver-wrench')} Abrir OS</button>` : ''}
        ${a.telefone ? `<button class="btn" data-x="conversa"><i class="fa-brands fa-whatsapp"></i> Conversa</button>` : ''}
        ${A.ativo(a) ? `<button class="btn" data-x="editar">${icon('calendar-pen')} Editar / remarcar</button><button class="btn" data-x="cancelar">${icon('ban')} Cancelar</button>` : ''}
        ${!A.ativo(a) ? `<button class="btn" data-x="reabrir">${icon('rotate-left')} Reabrir</button><button class="btn" data-x="novo">${icon('calendar-plus')} Novo horário</button>` : ''}
      </div>
      ${(a.historico || []).length ? `<details class="ag-hist"><summary>Histórico</summary><ul>${a.historico.slice().reverse().map((h) => `<li><b>${esc(h.txt)}</b><small>${esc(new Date(h.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))} · ${esc(h.por || '')}</small></li>`).join('')}</ul></details>` : ''}
    </div>`,
  });
  m.el.querySelector('.ag-acoes').onclick = async (e) => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (!x) return;
    const atual = DB.get('agendamentos', a.id) || a;
    const pergunta = async (txt, ok = 'Sim') => confirmar(txt, { ok, danger: false });
    if (x === 'aprovar') { m.close(); await A.mudarStatus(atual, 'Agendado', { mensagem: a.telefone ? 'agendado' : null, nota: 'pedido do site aprovado' }); toast('Aprovado.'); }
    if (x === 'recusar') { if (!(await confirmar('Recusar este pedido?', { ok: 'Recusar' }))) return; m.close(); await A.mudarStatus(atual, 'Cancelado', { mensagem: a.telefone ? 'recusado' : null, nota: 'pedido recusado' }); }
    if (x === 'confirmado') { m.close(); await A.mudarStatus(atual, 'Confirmado', { nota: 'marcado pela equipe' }); toast('Marcado como confirmado.'); }
    if (x === 'lembrar') {
      const b = e.target.closest('button'); b.disabled = true;
      try { await A.enviarMensagem(atual, inicioMs(a.data, a.hora) - Date.now() < 12 * 36e5 ? 'horas' : 'vespera'); await A.registrar(atual, 'WhatsApp: lembrete enviado pela equipe'); toast('Lembrete enviado.'); }
      catch (err) { toast(err.message, 'err'); }
      b.disabled = false;
    }
    if (x === 'atendido') {
      m.close();
      await A.mudarStatus(atual, 'Atendido');
      if (deixa && !os && atual.clienteId && await pergunta('Cliente atendido. Abrir a OS do equipamento agora?', 'Abrir OS')) abrirOSDoAgendamento(atual);
      else toast('Comparecimento registrado.');
    }
    if (x === 'faltou') {
      m.close();
      const msg = a.telefone && await pergunta('Registrar a falta. Enviar mensagem perguntando se o cliente quer remarcar?', 'Enviar mensagem');
      await A.mudarStatus(atual, 'Faltou', { mensagem: msg ? 'faltou' : null });
    }
    if (x === 'os') { m.close(); abrirOSDoAgendamento(atual); }
    if (x === 'conversa') { m.close(); go(`/whatsapp?tel=${digits(a.telefone)}&nome=${encodeURIComponent(a.clienteNome || '')}`); }
    if (x === 'editar') { m.close(); abrirFormAgendamento(atual); }
    if (x === 'cancelar') {
      if (!(await confirmar(`Cancelar o horário de ${a.clienteNome} (${fmtDataCurta(a.data)} às ${a.hora})?`, { ok: 'Cancelar horário' }))) return;
      const msg = a.telefone && await pergunta('Avisar o cliente do cancelamento pelo WhatsApp?', 'Avisar');
      m.close();
      await A.mudarStatus(atual, 'Cancelado', { mensagem: msg ? 'cancelado' : null });
      toast('Horário cancelado.');
    }
    if (x === 'reabrir') { m.close(); await A.mudarStatus(atual, 'Agendado', { nota: 'reaberto' }); }
    if (x === 'novo') { m.close(); abrirFormAgendamento(null, { cliente: atual.clienteId ? DB.get('clientes', atual.clienteId) : null, nome: atual.clienteNome, telefone: atual.telefone, tipo: atual.tipo, equipamento: atual.equipamento }); }
  };
}

function abrirOSDoAgendamento(a) {
  const cli = a.clienteId ? DB.get('clientes', a.clienteId) : null;
  if (!cli) { toast('Cadastre o cliente para abrir a OS.', 'err'); return; }
  const [equipamento, ...resto] = String(a.equipamento || '').split(' ');
  abrirFormOS(null, cli, {
    pre: { equipamento: equipamento || 'Notebook', marcaModelo: resto.join(' '), defeito: a.obs || '', tecnicoId: a.responsavelId || state.user?.uid },
    onCriada: ({ id, numero }) => A.registrar(a, `OS #${numero} aberta`, { osId: id, osNumero: numero }),
  });
}

// ---------- configuração ----------
export function abrirConfigAgenda() {
  const cfg = A.cfgAgenda();
  const msgs = A.msgsAgenda();
  let tipos = cfg.tipos.map((t) => ({ ...t }));
  let bloq = cfg.bloqueios.filter((b) => b.data >= addDias(hojeISO(), -1)).map((b) => ({ ...b }));
  const pode = isAdmin();
  const linhaDia = (i) => { const d = cfg.dias[i]; return `<tr data-dia="${i}"><td><label class="wa-cfg-check"><input type="checkbox" data-k="aberto" ${d.aberto ? 'checked' : ''}> <b>${DIAS_SEMANA[i]}</b></label></td>
    <td><input type="time" data-k="ini" value="${esc(d.ini || '08:00')}"></td><td><input type="time" data-k="fim" value="${esc(d.fim || '18:00')}"></td>
    <td><input type="time" data-k="pausaIni" value="${esc(d.pausaIni || '')}"></td><td><input type="time" data-k="pausaFim" value="${esc(d.pausaFim || '')}"></td></tr>`; };
  const m = modal({
    title: 'Configurar agenda',
    size: 'lg',
    body: `<div class="ag-cfg">
      <h4 class="wa-cfg-h">${icon('clock')} Horário de atendimento</h4>
      <div class="table-wrap"><table class="ag-cfg-dias"><thead><tr><th>Dia</th><th>Abre</th><th>Fecha</th><th>Intervalo de</th><th>até</th></tr></thead><tbody>${[1, 2, 3, 4, 5, 6, 0].map(linhaDia).join('')}</tbody></table></div>
      <div class="form-grid" style="margin-top:12px">
        <label class="field"><span>Horários de quanto em quanto tempo</span><select id="cfInt">${[10, 15, 20, 30, 45, 60].map((v) => `<option value="${v}" ${v === Number(cfg.intervalo) ? 'selected' : ''}>${v} min</option>`).join('')}</select></label>
        <label class="field"><span>Atendimentos ao mesmo tempo</span><input type="number" min="1" max="10" id="cfCap" value="${Number(cfg.capacidade) || 1}"></label>
      </div>
      <h4 class="wa-cfg-h">${icon('list')} Tipos de atendimento</h4>
      <div id="cfTipos" class="wa-cfg-lista"></div>
      <button type="button" class="btn btn-sm" id="cfTipoAdd">${icon('plus')} Novo tipo</button>
      <h4 class="wa-cfg-h">${icon('calendar-xmark')} Folgas e feriados</h4>
      <div id="cfBloq" class="wa-cfg-lista"></div>
      <div class="wa-cx-par"><input type="date" id="cfBData"><input id="cfBMot" placeholder="Motivo (ex.: Feriado)"><button type="button" class="btn btn-sm" id="cfBAdd">${icon('plus')} Adicionar</button></div>
      <h4 class="wa-cfg-h">${icon('globe')} Agendamento pela página do cliente</h4>
      <label class="wa-cfg-check"><input type="checkbox" id="cfPortal" ${cfg.portalAtivo !== false ? 'checked' : ''}> <span><b>Cliente pode pedir horário pelo link de acompanhamento</b><small>O pedido chega aqui como “Solicitado” e só vale depois que a loja aprova.</small></span></label>
      <div class="form-grid" style="margin-top:8px">
        <label class="field"><span>Antecedência mínima (horas)</span><input type="number" min="0" max="72" id="cfAnt" value="${Number(cfg.antecedenciaHoras) || 0}"></label>
        <label class="field"><span>Até quantos dias à frente</span><input type="number" min="1" max="60" id="cfDias" value="${Number(cfg.diasPortal) || 21}"></label>
      </div>
      <h4 class="wa-cfg-h">${icon('bell')} Confirmação e lembretes pelo WhatsApp</h4>
      <label class="wa-cfg-check"><input type="checkbox" id="cfConf" ${cfg.confirmarAoAgendar ? 'checked' : ''}> <span><b>Enviar confirmação ao agendar</b><small>Vem marcado no formulário; dá para desmarcar em cada agendamento.</small></span></label>
      <label class="wa-cfg-check"><input type="checkbox" id="cfVesp" ${cfg.lembreteVespera ? 'checked' : ''}> <span><b>Lembrete na véspera, às <input type="time" id="cfVespH" value="${esc(cfg.horaVespera || '18:00')}" class="ag-inline"></b><small>Só para quem ainda não confirmou.</small></span></label>
      <label class="wa-cfg-check"><input type="checkbox" id="cfHoras" ${cfg.lembreteHoras ? 'checked' : ''}> <span><b>Lembrete no dia, <input type="number" min="1" max="12" id="cfHorasN" value="${Number(cfg.horasAntes) || 2}" class="ag-inline"> hora(s) antes</b></span></label>
      <label class="wa-cfg-check"><input type="checkbox" id="cfSim" ${cfg.confirmarComSim ? 'checked' : ''}> <span><b>Confirmar sozinho quando o cliente responder “SIM”</b><small>O agendamento passa para “Confirmado” e o cliente recebe a mensagem de confirmação.</small></span></label>
      <p class="muted wa-cfg-p" style="margin-top:8px">Os lembretes saem pelo WhatsApp do sistema enquanto algum computador ou celular da equipe estiver com o sistema aberto.</p>
      <h4 class="wa-cfg-h">${icon('message')} Mensagens</h4>
      <p class="muted wa-cfg-p">Variáveis: ${['nome', 'dia', 'data', 'hora', 'tipo', 'empresa', 'endereco', 'link'].map((v) => `<code>{${v}}</code>`).join(' ')}</p>
      <div class="wa-cfg-lista">${Object.keys(A.MSGS_PADRAO).map((k) => `<div class="wa-cfg-item"><b>${esc(A.NOMES_MSG[k])}</b><textarea rows="3" data-msg="${k}">${esc(msgs[k])}</textarea></div>`).join('')}</div>
    </div>`,
    foot: `<button class="btn" id="cfPadrao">Restaurar mensagens</button><span style="flex:1"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok ${pode ? '' : 'disabled title="Somente administradores"'}>${icon('check')} Salvar</button>`,
  });
  const $ = (s) => m.el.querySelector(s);
  const lerTipos = () => { tipos = [...$('#cfTipos').querySelectorAll('.wa-cfg-item')].map((it) => ({ nome: it.querySelector('[data-t="nome"]').value.trim(), duracao: Number(it.querySelector('[data-t="dur"]').value) || 30, portal: it.querySelector('[data-t="portal"]').checked })); };
  const desenharTipos = () => {
    $('#cfTipos').innerHTML = tipos.map((t, i) => `<div class="wa-cfg-item"><div class="wa-cfg-linha"><input data-t="nome" value="${esc(t.nome)}" placeholder="Nome">
      <select data-t="dur" style="max-width:110px">${[10, 15, 20, 30, 45, 60, 90, 120, 180].map((v) => `<option value="${v}" ${v === Number(t.duracao) ? 'selected' : ''}>${v < 60 ? v + ' min' : v / 60 + ' h'}</option>`).join('')}</select>
      <label class="wa-cfg-check" title="Aparece para o cliente escolher no link"><input type="checkbox" data-t="portal" ${t.portal !== false ? 'checked' : ''}> <small>no site</small></label>
      <button type="button" class="icon-btn" data-rm="${i}" title="Remover">${icon('trash')}</button></div></div>`).join('');
  };
  const desenharBloq = () => {
    bloq.sort((x, y) => x.data.localeCompare(y.data));
    $('#cfBloq').innerHTML = bloq.length ? bloq.map((b, i) => `<div class="wa-cfg-linha ag-bloq"><span><b>${esc(fmtDataLonga(b.data))}</b> ${esc(b.motivo || '')}</span><button type="button" class="icon-btn" data-rmb="${i}">${icon('trash')}</button></div>`).join('') : '<p class="muted wa-cfg-p">Nenhuma folga marcada.</p>';
  };
  desenharTipos(); desenharBloq();
  $('#cfTipos').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { lerTipos(); tipos.splice(Number(b.dataset.rm), 1); desenharTipos(); } };
  $('#cfTipoAdd').onclick = () => { lerTipos(); tipos.push({ nome: '', duracao: 30, portal: true }); desenharTipos(); $('#cfTipos').lastElementChild.querySelector('input').focus(); };
  $('#cfBloq').onclick = (e) => { const b = e.target.closest('[data-rmb]'); if (b) { bloq.splice(Number(b.dataset.rmb), 1); desenharBloq(); } };
  $('#cfBAdd').onclick = () => {
    const data = $('#cfBData').value;
    if (!data) { toast('Escolha a data.', 'err'); return; }
    const ativos = DB.all('agendamentos').filter((a) => a.data === data && A.ativo(a)).length;
    if (ativos) toast(`Atenção: há ${ativos} agendamento(s) neste dia. Remarque ou cancele na agenda.`, 'err');
    bloq = bloq.filter((b) => b.data !== data); bloq.push({ data, motivo: $('#cfBMot').value.trim() || 'Fechado' });
    $('#cfBData').value = ''; $('#cfBMot').value = ''; desenharBloq();
  };
  $('#cfPadrao').onclick = () => m.el.querySelectorAll('[data-msg]').forEach((t) => (t.value = A.MSGS_PADRAO[t.dataset.msg]));
  m.el.querySelector('[data-ok]').onclick = async (ev) => {
    if (!pode) return;
    lerTipos();
    const dias = {};
    m.el.querySelectorAll('tr[data-dia]').forEach((tr) => {
      const g = (k) => tr.querySelector(`[data-k="${k}"]`);
      dias[tr.dataset.dia] = { aberto: g('aberto').checked, ini: g('ini').value || '08:00', fim: g('fim').value || '18:00', pausaIni: g('pausaIni').value, pausaFim: g('pausaFim').value };
    });
    for (const [i, d] of Object.entries(dias)) {
      if (d.aberto && toMin(d.fim) <= toMin(d.ini)) { toast(`${DIAS_SEMANA[i]}: o horário de fechar precisa ser depois do de abrir.`, 'err'); return; }
      if ((d.pausaIni && !d.pausaFim) || (!d.pausaIni && d.pausaFim)) { toast(`${DIAS_SEMANA[i]}: preencha o começo e o fim do intervalo (ou deixe os dois vazios).`, 'err'); return; }
    }
    const t = tipos.filter((x) => x.nome);
    if (!t.length) { toast('Deixe ao menos um tipo de atendimento.', 'err'); return; }
    const novo = {
      dias, intervalo: Number($('#cfInt').value) || 30, capacidade: Math.max(1, Number($('#cfCap').value) || 1), tipos: t, bloqueios: bloq,
      portalAtivo: $('#cfPortal').checked, antecedenciaHoras: Math.max(0, Number($('#cfAnt').value) || 0), diasPortal: Math.max(1, Math.min(60, Number($('#cfDias').value) || 21)),
      confirmarAoAgendar: $('#cfConf').checked, lembreteVespera: $('#cfVesp').checked, horaVespera: $('#cfVespH').value || '18:00',
      lembreteHoras: $('#cfHoras').checked, horasAntes: Math.max(1, Number($('#cfHorasN').value) || 2), confirmarComSim: $('#cfSim').checked,
      msgs: Object.fromEntries([...m.el.querySelectorAll('[data-msg]')].map((x) => [x.dataset.msg, x.value.trim() || A.MSGS_PADRAO[x.dataset.msg]])),
    };
    ev.currentTarget.disabled = true;
    try { await DB.put('config', 'agenda', novo); toast('Agenda configurada.'); m.close(); }
    catch { toast('Não foi possível salvar.', 'err'); ev.currentTarget.disabled = false; }
  };
}
void CONFIG_PADRAO; void TIPOS_PADRAO;

export default {
  title: 'Agenda',
  mount(e) { el = e; draw(); },
  unmount() { clearInterval(timerAgora); el = null; },
  refresh(name) { if (['agendamentos', 'config', 'usuarios'].includes(name)) { const f = document.activeElement?.id; draw(); if (f) document.getElementById(f)?.focus(); } },
};
