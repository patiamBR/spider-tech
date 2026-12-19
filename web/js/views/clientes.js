import * as DB from '../db.js';
import { esc, icon, norm, fmtPhone, digits, waLink, formModal, paginate, pager, empty, badge, money, fmtDate, toast, go, modal } from '../ui.js';
import { removerComDesfazer, statusBadge } from '../state.js';
import { iniciais } from './common.js';
import { abrirFormOS, compartilharPortal } from './os.js';
import { tokenDoCliente } from '../portal-sync.js';
import * as AG from '../agenda.js';
import { abrirAgendamento, abrirFormAgendamento, badgeAg } from './agenda.js';
import { fmtDataCurta } from '../agenda-calc.js';
import { autocomplete, clientesOrdenados, clienteSub } from './common.js';

const TIPOS = ['Cliente', 'Fornecedor', 'Cliente Bloqueado'];
const UFS = ['', 'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
export const CAMPOS_CLIENTE = [
  { name: 'nome', label: 'Nome completo', required: true, full: true },
  { name: 'telefone', label: 'Telefone / WhatsApp', placeholder: '(67) 99999-9999' },
  { name: 'tipo', label: 'Tipo', type: 'select', options: TIPOS },
  { name: 'documento', label: 'CPF / CNPJ' },
  { name: 'email', label: 'E-mail', type: 'email' },
  { name: 'cep', label: 'CEP' },
  { name: 'rua', label: 'Rua' },
  { name: 'numero', label: 'Número' },
  { name: 'bairro', label: 'Bairro' },
  { name: 'cidade', label: 'Cidade' },
  { name: 'uf', label: 'UF', type: 'select', options: UFS },
  { name: 'observacoes', label: 'Observações', type: 'textarea', full: true },
];

// CPF/CNPJ: confere os dígitos verificadores
export function cpfValido(v) {
  const d = digits(v);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}
export function cnpjValido(v) {
  const d = digits(v);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n) => { let s = 0, p = n - 7; for (let i = 0; i < n; i++) { s += Number(d[i]) * p--; if (p < 2) p = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
const fmtDoc = (v) => {
  const d = digits(v).slice(0, 14);
  if (d.length <= 11) return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
};
// Devolve a mensagem de erro do documento, ou '' se está tudo certo (vazio é permitido)
function problemaDoc(valor, idAtual) {
  const d = digits(valor);
  if (!d) return '';
  if (d.length === 11) { if (!cpfValido(d)) return 'CPF inválido.'; }
  else if (d.length === 14) { if (!cnpjValido(d)) return 'CNPJ inválido.'; }
  else return 'CPF deve ter 11 números e CNPJ 14.';
  const outro = DB.all('clientes').find((c) => c.id !== idAtual && digits(c.documento) === d);
  return outro ? `Já cadastrado para ${outro.nome} (código ${outro.codigo ?? outro.id}).` : '';
}
function avisoCampo(input, msg, tom = 'err') {
  let s = input.parentElement.querySelector('.campo-aviso');
  if (!s) { s = document.createElement('small'); s.className = 'campo-aviso'; input.parentElement.appendChild(s); }
  s.textContent = msg;
  s.style.color = tom === 'ok' ? 'var(--green, #16a34a)' : tom === 'info' ? '' : 'var(--red, #dc2626)';
  s.style.display = msg ? 'block' : 'none';
  input.classList.toggle('invalid', !!msg && tom === 'err');
}

function ligarDocumento(form, idAtual) {
  const inp = form.elements.documento;
  if (!inp) return;
  inp.inputMode = 'numeric';
  inp.placeholder = '000.000.000-00';
  if (inp.value) inp.value = fmtDoc(inp.value);
  const conferir = (final) => {
    const d = digits(inp.value);
    if (!d) return avisoCampo(inp, '');
    if (!final && d.length !== 11 && d.length !== 14) return avisoCampo(inp, '');
    const p = problemaDoc(inp.value, idAtual);
    avisoCampo(inp, p || (d.length === 11 ? 'CPF válido.' : 'CNPJ válido.'), p ? 'err' : 'ok');
  };
  inp.addEventListener('input', () => { inp.value = fmtDoc(inp.value); conferir(false); });
  inp.addEventListener('blur', () => conferir(true));
}

function ligarCep(form) {
  const inp = form.elements.cep;
  if (!inp) return;
  inp.inputMode = 'numeric';
  inp.placeholder = '00000-000';
  let ultimo = digits(inp.value);
  const buscar = async () => {
    const cep = digits(inp.value);
    if (cep.length !== 8 || cep === ultimo) return;
    ultimo = cep;
    avisoCampo(inp, 'Buscando endereço…', 'info');
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`).then((x) => x.json());
      if (digits(inp.value) !== cep) return;
      if (r.erro) { avisoCampo(inp, 'CEP não encontrado.'); return; }
      if (r.logradouro) form.elements.rua.value = r.logradouro;
      if (r.bairro) form.elements.bairro.value = r.bairro;
      if (r.localidade) form.elements.cidade.value = r.localidade;
      if (r.uf) form.elements.uf.value = r.uf;
      avisoCampo(inp, '');
      (r.logradouro ? form.elements.numero : form.elements.rua).focus();
    } catch { avisoCampo(inp, 'Sem conexão para buscar o CEP.', 'info'); }
  };
  inp.addEventListener('input', () => {
    const d = digits(inp.value).slice(0, 8);
    inp.value = d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
    if (d.length < 8) { avisoCampo(inp, ''); ultimo = ''; }
    buscar();
  });
  inp.addEventListener('blur', buscar);
}

export async function abrirFormCliente(cli, onCreated) {
  const m = formModal({
    title: cli?.id ? 'Editar cliente' : 'Novo cliente',
    size: 'lg',
    fields: CAMPOS_CLIENTE,
    data: cli || { tipo: 'Cliente', uf: 'MS', cidade: 'Campo Grande' },
    async onSave(d, form) {
      const prob = problemaDoc(d.documento, cli?.id);
      if (prob) { avisoCampo(form.elements.documento, prob); form.elements.documento.focus(); throw new Error(prob); }
      if (d.documento) d.documento = fmtDoc(d.documento);
      d.nomeBusca = norm(d.nome);
      if (cli?.id) { await DB.upd('clientes', cli.id, d); toast('Cliente atualizado.'); }
      else {
        const codigo = await DB.nextNumber('clientes');
        const id = String(codigo);
        await DB.put('clientes', id, { ...d, codigo, criadoEm: DB.serverTimestamp() });
        toast('Cliente cadastrado.');
        onCreated?.({ id, codigo, ...d });
      }
    },
  });
  ligarCep(m.el.querySelector('form'));
  ligarDocumento(m.el.querySelector('form'), cli?.id);
  return m;
}

let el, st = { q: '', tipo: 'Todos', page: 1 }, detalheId = null;

function drawPendentes() {
  const box = el.querySelector('#pendentes');
  if (!box) return;
  const pend = DB.all('contasClientes').filter((c) => !c.token);
  box.innerHTML = pend.length ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>${icon('user-clock')} Contas criadas pelo site aguardando vínculo (${pend.length})</h3></div>
    ${pend.map((c) => `<div class="list-row"><span class="avatar sm">${esc(iniciais(c.nome))}</span><div class="grow"><div class="cell-main">${esc(c.nome)}</div><div class="cell-sub">${esc(fmtPhone(c.telefone))} · ${esc(c.email)}</div></div>
      <button class="btn btn-sm btn-primary" data-vincular="${c.id}">${icon('link')} Vincular</button></div>`).join('')}</div>` : '';
  box.onclick = (e) => { const b = e.target.closest('[data-vincular]'); if (b) vincularConta(DB.get('contasClientes', b.dataset.vincular)); };
}

// Liga a conta do site a uma ficha de cliente (existente ou nova)
function vincularConta(conta) {
  const sugest = clientesOrdenados().find((c) => digits(c.telefone).slice(-8) && digits(c.telefone).slice(-8) === digits(conta.telefone).slice(-8));
  let escolhido = sugest || null;
  const m = modal({
    title: `Vincular conta de ${conta.nome}`,
    body: `<p class="muted" style="margin-top:0">${esc(conta.email)} · ${esc(fmtPhone(conta.telefone))}</p>
      <label class="field"><span>Ficha do cliente</span><div class="ac"><input id="vq" autocomplete="off" placeholder="Buscar cliente" value="${esc(sugest?.nome || '')}"></div>
      <small class="muted" id="vinfo">${sugest ? 'Sugestão pelo telefone: ' + esc(clienteSub(sugest)) : ''}</small></label>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn" data-novo>${icon('user-plus')} Criar ficha nova</button><button class="btn btn-primary" data-ok>${icon('link')} Vincular</button>`,
  });
  const vq = m.el.querySelector('#vq');
  autocomplete(vq, { source: clientesOrdenados, label: (c) => c.nome, sub: clienteSub, onPick: (c) => { escolhido = c; vq.value = c.nome; m.el.querySelector('#vinfo').textContent = clienteSub(c); } });
  vq.addEventListener('input', () => { if (escolhido && vq.value !== escolhido.nome) escolhido = null; });
  const ligar = async (cli) => {
    const t = await tokenDoCliente(cli.id);
    await DB.upd('contasClientes', conta.id, { token: t, clienteId: cli.id, vinculado: true });
    if (!cli.email && conta.email) await DB.upd('clientes', cli.id, { email: conta.email });
    toast(`Conta de ${conta.nome} vinculada.`);
    m.close();
  };
  m.el.querySelector('[data-ok]').onclick = () => { if (!escolhido) { vq.classList.add('invalid'); toast('Escolha a ficha do cliente.', 'err'); return; } ligar(escolhido); };
  m.el.querySelector('[data-novo]').onclick = async () => {
    const codigo = await DB.nextNumber('clientes');
    const cli = { nome: conta.nome, telefone: conta.telefone, email: conta.email, tipo: 'Cliente', codigo, nomeBusca: norm(conta.nome) };
    await DB.put('clientes', String(codigo), cli);
    await ligar({ id: String(codigo), ...cli });
  };
}

function drawLista() {
  drawPendentes();
  const all = DB.all('clientes');
  const q = norm(st.q.trim());
  const qd = digits(st.q);
  let list = all.filter((c) => (st.tipo === 'Todos' || (c.tipo || 'Cliente') === st.tipo) &&
    (!q || norm(c.nome).includes(q) || norm(c.documento).includes(q) || norm(c.email).includes(q) || (qd.length >= 3 && digits(c.telefone).includes(qd))));
  list.sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  const pg = paginate(list, st.page, 30);
  st.page = pg.page;
  const cnt = (t) => all.filter((c) => (c.tipo || 'Cliente') === t).length;
  el.querySelector('#chips').innerHTML = ['Todos', ...TIPOS].map((t) => `<button class="chip ${st.tipo === t ? 'on' : ''}" data-tipo="${esc(t)}">${esc(t)}<span class="n">${t === 'Todos' ? all.length : cnt(t)}</span></button>`).join('');
  el.querySelector('#lista').innerHTML = !DB.ready('clientes') ? empty('Carregando…', 'spinner') : pg.items.length ? `
    <div class="table-wrap"><table class="tbl"><thead><tr><th>Cliente</th><th>Telefone</th><th class="hide-md">Documento</th><th class="hide-md">Cidade</th><th></th></tr></thead><tbody>
    ${pg.items.map((c) => `<tr class="click" data-id="${c.id}">
      <td><div style="display:flex;gap:10px;align-items:center"><span class="avatar sm">${esc(iniciais(c.nome))}</span><div><div class="cell-main">${esc(c.nome)}</div><div class="cell-sub">#${c.codigo || c.id}${c.tipo && c.tipo !== 'Cliente' ? ' · ' + esc(c.tipo) : ''}</div></div></div></td>
      <td class="nowrap mono">${esc(fmtPhone(c.telefone)) || '<span class="muted">—</span>'}</td>
      <td class="hide-md">${esc(c.documento || '—')}</td>
      <td class="hide-md">${esc([c.cidade, c.uf].filter(Boolean).join(' / ') || '—')}</td>
      <td><div class="acts">
        ${waLink(c.telefone) ? `<a class="icon-btn wa" href="${waLink(c.telefone)}" target="_blank" rel="noopener" title="WhatsApp" data-stop>${icon('comment')}</a>` : ''}
        <button class="icon-btn" data-edit="${c.id}" title="Editar">${icon('pen')}</button>
        <button class="icon-btn danger" data-del="${c.id}" title="Excluir">${icon('trash')}</button>
      </div></td></tr>`).join('')}
    </tbody></table></div>${pager(pg, 'clientes')}` : empty('Nenhum cliente encontrado.', 'user-slash');
}

function mountLista() {
  el.innerHTML = `
  <div class="page-head"><div><h1>Clientes</h1><p>Cadastro de clientes e fornecedores.</p></div>
    <div class="actions"><button class="btn btn-primary" id="novo">${icon('user-plus')} Novo cliente</button></div></div>
  <div id="pendentes"></div>
  <div class="card">
    <div class="toolbar"><div class="search">${icon('magnifying-glass')}<input id="q" placeholder="Buscar por nome, telefone, CPF ou e-mail" value="${esc(st.q)}"></div><div class="chips" id="chips"></div></div>
    <div id="lista"></div>
  </div>`;
  el.querySelector('#novo').onclick = () => abrirFormCliente();
  el.querySelector('#q').oninput = (e) => { st.q = e.target.value; st.page = 1; drawLista(); };
  el.querySelector('#chips').onclick = (e) => { const b = e.target.closest('[data-tipo]'); if (b) { st.tipo = b.dataset.tipo; st.page = 1; drawLista(); } };
  el.querySelector('#lista').onclick = (e) => {
    if (e.target.closest('[data-stop]')) return;
    const pgb = e.target.closest('[data-page]');
    if (pgb) { st.page = Number(pgb.dataset.page); drawLista(); el.scrollIntoView(); return; }
    const ed = e.target.closest('[data-edit]');
    if (ed) return abrirFormCliente(DB.get('clientes', ed.dataset.edit));
    const dl = e.target.closest('[data-del]');
    if (dl) return excluir(DB.get('clientes', dl.dataset.del));
    const tr = e.target.closest('tr[data-id]');
    if (tr) go(`/clientes/${tr.dataset.id}`);
  };
  drawLista();
}

async function excluir(c) {
  if (!c) return;
  const temOs = DB.all('os').some((o) => o.clienteId === c.id);
  if (temOs) { toast('Este cliente tem ordens de serviço e não pode ser excluído.', 'err'); return; }
  await removerComDesfazer('clientes', c, 'Cliente');
  if (detalheId) go('/clientes');
}

function drawDetalhe() {
  const c = DB.get('clientes', detalheId);
  if (!c) { el.innerHTML = DB.ready('clientes') ? empty('Cliente não encontrado.', 'user-slash') : empty('Carregando…', 'spinner'); return; }
  const oss = DB.all('os').filter((o) => o.clienteId === c.id).sort((a, b) => b.numero - a.numero);
  const vendas = DB.all('vendas').filter((v) => v.clienteId === c.id).sort((a, b) => b.numero - a.numero);
  const gasto = oss.filter((o) => o.faturado).reduce((s, o) => s + (o.total || 0), 0) + vendas.reduce((s, v) => s + (v.total || 0), 0);
  const end = [c.rua && `${c.rua}${c.numero ? ', ' + c.numero : ''}`, c.bairro, [c.cidade, c.uf].filter(Boolean).join(' / '), c.cep].filter(Boolean).join(' — ');
  const wa = waLink(c.telefone);
  el.innerHTML = `
  <div class="page-head">
    <div style="display:flex;gap:14px;align-items:center"><a href="/clientes" class="icon-btn">${icon('arrow-left')}</a><span class="avatar" style="width:48px;height:48px;font-size:16px">${esc(iniciais(c.nome))}</span>
      <div><h1>${esc(c.nome)}</h1><p>Cliente #${c.codigo || c.id} ${c.tipo && c.tipo !== 'Cliente' ? '· ' + badge(c.tipo, c.tipo === 'Fornecedor' ? 'info' : 'err') : ''}</p></div></div>
    <div class="actions">
      ${wa ? `<a class="btn" href="${wa}" target="_blank" rel="noopener">${icon('comment')} WhatsApp</a>` : ''}
      <button class="btn" id="portal">${icon('link')} Link do cliente</button>
      <button class="btn" id="edit">${icon('pen')} Editar</button>
      <button class="btn" id="agendar">${icon('calendar-plus')} Agendar</button>
      <button class="btn btn-primary" id="nova">${icon('plus')} Nova OS</button>
    </div>
  </div>
  ${(() => {
    const ags = AG.doCliente(c.id);
    if (!ags.length) return '';
    const hoje = new Date().toLocaleDateString('sv-SE');
    const prox = ags.filter((a) => AG.ativo(a) && a.data >= hoje);
    const ant = ags.filter((a) => !prox.includes(a)).reverse().slice(0, 4);
    const faltas = ags.filter((a) => a.status === 'Faltou').length;
    return `<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>${icon('calendar-days')} Agendamentos</h3>${faltas ? `<span class="badge b-err">${faltas} falta${faltas > 1 ? 's' : ''}</span>` : ''}</div>
      ${[...prox, ...ant].map((a) => `<button class="list-row ag-row" data-ag="${esc(a.id)}"><span class="badge b-gray mono">${fmtDataCurta(a.data)} ${esc(a.hora)}</span><div class="grow"><div class="cell-main">${esc(a.tipo || '')}</div><div class="cell-sub">${esc(a.equipamento || a.obs || '')}</div></div>${badgeAg(a.status)}</button>`).join('')}</div>`;
  })()}
  <div class="grid g-3">
    <div class="card"><div class="card-head"><h3>${icon('id-card')} Dados</h3></div><div class="card-body">
      <dl class="dl"><dt>Telefone</dt><dd class="mono">${esc(fmtPhone(c.telefone) || '—')}</dd><dt>CPF/CNPJ</dt><dd>${esc(c.documento || '—')}</dd>
      <dt>E-mail</dt><dd>${esc(c.email || '—')}</dd><dt>Endereço</dt><dd>${esc(end || '—')}</dd><dt>Observações</dt><dd>${esc(c.observacoes || '—')}</dd></dl>
    </div></div>
    <div class="card span-2">
      <div class="grid g-3" style="padding:16px;gap:12px">
        <div class="stat card"><div class="ic t-brand">${icon('screwdriver-wrench')}</div><div><small>Ordens de serviço</small><strong>${oss.length}</strong></div></div>
        <div class="stat card"><div class="ic t-info">${icon('receipt')}</div><div><small>Compras</small><strong>${vendas.length}</strong></div></div>
        <div class="stat card"><div class="ic t-ok">${icon('sack-dollar')}</div><div><small>Total gasto</small><strong class="mono">${money(gasto)}</strong></div></div>
      </div>
      <div class="card-head" style="border-top:1px solid var(--line)"><h3>${icon('clock-rotate-left')} Histórico</h3></div>
      ${oss.length || vendas.length ? `<div class="table-wrap"><table class="tbl"><tbody>
        ${oss.map((o) => `<tr class="click" data-href="/os/${o.numero}"><td><span class="badge b-gray mono">OS #${o.numero}</span></td><td><div class="cell-main">${esc(o.equipamento)}</div><div class="cell-sub">${fmtDate(o.data_inicial)}</div></td><td>${statusBadge(o.status)}</td><td class="right mono">${money(o.total)}</td></tr>`).join('')}
        ${vendas.map((v) => `<tr class="click" data-href="/vendas"><td><span class="badge b-info mono">Venda #${v.numero}</span></td><td><div class="cell-main">${(v.itens || []).length} item(ns)</div><div class="cell-sub">${fmtDate(v.data)}</div></td><td>${esc(v.forma_pagamento)}</td><td class="right mono">${money(v.total)}</td></tr>`).join('')}
      </tbody></table></div>` : empty('Sem atendimentos registrados ainda.', 'folder-open')}
    </div>
  </div>`;
  el.querySelector('#edit').onclick = () => abrirFormCliente(c);
  el.querySelector('#portal').onclick = () => compartilharPortal(c.id, c.telefone);
  el.querySelector('#nova').onclick = () => abrirFormOS(null, c);
  el.querySelector('#agendar').onclick = () => abrirFormAgendamento(null, { cliente: c });
  el.querySelectorAll('[data-ag]').forEach((b) => (b.onclick = () => abrirAgendamento(DB.get('agendamentos', b.dataset.ag))));
  el.querySelectorAll('[data-href]').forEach((tr) => (tr.onclick = () => (go(tr.dataset.href))));
}

export default {
  title: 'Clientes',
  mount(e, params) { el = e; detalheId = params[0] || null; detalheId ? drawDetalhe() : mountLista(); },
  refresh(name) { if (!['clientes', 'os', 'vendas', 'contasClientes', 'agendamentos'].includes(name)) return; detalheId ? drawDetalhe() : drawLista(); },
};
