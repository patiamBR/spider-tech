import * as DB from '../db.js';
import { esc, icon, norm, money, num, fmtDate, today, modal, toast, empty, paginate, pager, waLink, fmtPhone, confirmar, formFields, go } from '../ui.js';
import { OS_STATUS, OS_ABERTAS, PRIORIDADES, FORMAS_PGTO, statusBadge, state, tecnicos, taxaAnalise, PRE_APROVACAO, garantiaOS, CHECKLISTS, CHECKLIST_NOMES, checklistPadrao } from '../state.js';
import { autocomplete, clientesOrdenados, clienteSub } from './common.js';
import { abrirFormCliente } from './clientes.js';
import { imprimirOS, enviarPDFOS } from './imprimir.js';
import { avisarStatus } from '../whats-modelos.js';
import { tokenDoCliente, linkPortal, publicarAgora } from '../portal-sync.js';
import { comprimir, ETAPAS_FOTO, abrirFoto } from '../fotos.js';
import { pixPayload, pixConfigurado, validarChave } from '../pix.js';
import { qrPNG } from '../qr.js';

const EQUIPAMENTOS = ['Notebook', 'Computador Desktop', 'Smartphone', 'Tablet', 'Impressora', 'Monitor', 'Console', 'Outro'];
const addDias = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

export const totaisOS = (o) => {
  const itens = o.itens || [];
  const produtos = itens.filter((i) => i.tipo === 'produto').reduce((s, i) => s + i.qtd * i.preco, 0);
  const servicos = itens.filter((i) => i.tipo === 'servico').reduce((s, i) => s + i.qtd * i.preco, 0);
  const total = Math.max(0, produtos + servicos - (o.desconto || 0));
  return { produtos, servicos, total };
};

// ---------- Formulário (nova / editar) ----------
export function abrirFormOS(os = null, clientePre = null, { pre = {}, onCriada } = {}) {
  const o = os || {
    status: 'Aguardando Análise', prioridade: 'Normal', data_inicial: today(), data_final: addDias(today(), 3),
    garantia_dias: 90, tecnicoId: state.user?.uid, equipamento: 'Notebook', ...pre,
  };
  let cliente = clientePre || (o.clienteId ? DB.get('clientes', o.clienteId) : null);
  const tecs = tecnicos();
  const campos = [
    { name: 'equipamento', label: 'Equipamento', required: true, list: 'dl-equip' },
    { name: 'marcaModelo', label: 'Marca / modelo', placeholder: 'Ex.: Dell Inspiron 15' },
    { name: 'serial', label: 'Nº de série / IMEI' },
    { name: 'acessorios', label: 'Acessórios deixados', placeholder: 'Carregador, capa…' },
    { name: 'defeito', label: 'Defeito relatado pelo cliente', type: 'textarea', full: true, required: true },
    { name: 'status', label: 'Status', type: 'select', options: OS_STATUS.map(([s]) => s) },
    { name: 'prioridade', label: 'Prioridade', type: 'select', options: PRIORIDADES },
    { name: 'tecnicoId', label: 'Técnico responsável', type: 'select', options: [['', '—'], ...tecs.map((t) => [t.id, t.nome])] },
    { name: 'garantia_dias', label: 'Garantia (dias)', type: 'number' },
    { name: 'data_inicial', label: 'Entrada', type: 'date' },
    { name: 'data_final', label: 'Previsão de entrega', type: 'date' },
    { name: 'observacoes', label: 'Observações internas', type: 'textarea', full: true },
  ];
  const m = modal({
    title: os ? `Editar OS #${os.numero}` : 'Nova ordem de serviço',
    size: 'lg',
    body: `<form id="fos" novalidate>
      <label class="field full" style="margin-bottom:14px"><span>Cliente <b>*</b></span>
        <div class="ac"><input id="cliQ" placeholder="Digite o nome ou telefone do cliente" autocomplete="off" value="${esc(cliente?.nome || '')}"></div>
        <small class="muted" id="cliInfo">${cliente ? esc(clienteSub(cliente)) : ''}</small></label>
      ${formFields(campos, o)}
      <datalist id="dl-equip">${EQUIPAMENTOS.map((e) => `<option value="${e}">`).join('')}</datalist></form>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-save>${icon('check')} ${os ? 'Salvar' : 'Abrir OS'}</button>`,
  });
  const form = m.el.querySelector('#fos');
  const cliQ = form.querySelector('#cliQ');
  const setCli = (c) => { cliente = c; cliQ.value = c.nome; form.querySelector('#cliInfo').textContent = clienteSub(c); cliQ.classList.remove('invalid'); };
  autocomplete(cliQ, {
    source: clientesOrdenados, label: (c) => c.nome, sub: clienteSub, onPick: setCli,
    extra: { label: (q) => `+ Cadastrar novo cliente${q ? ` “${q}”` : ''}`, run: (q) => abrirFormCliente({ nome: q, tipo: 'Cliente', uf: 'MS', cidade: 'Campo Grande' }, setCli) },
  });
  cliQ.addEventListener('input', () => { if (cliente && cliQ.value !== cliente.nome) { cliente = null; form.querySelector('#cliInfo').textContent = ''; } });
  if (!cliente) setTimeout(() => cliQ.focus(), 40);

  m.el.querySelector('[data-save]').onclick = async () => {
    if (!cliente) { cliQ.classList.add('invalid'); cliQ.focus(); toast('Escolha o cliente.', 'err'); return; }
    const d = {};
    for (const f of campos) d[f.name] = form.elements[f.name].value.trim();
    if (!d.equipamento || !d.defeito) { toast('Preencha equipamento e defeito.', 'err'); return; }
    d.garantia_dias = num(d.garantia_dias);
    const tec = DB.get('usuarios', d.tecnicoId);
    Object.assign(d, { clienteId: cliente.id, clienteNome: cliente.nome, clienteTelefone: cliente.telefone || '', tecnicoNome: tec?.nome || '' });
    const btn = m.el.querySelector('[data-save]');
    btn.disabled = true;
    try {
      if (os) {
        await DB.upd('os', os.id, d);
        toast('OS atualizada.');
        m.close();
      } else {
        const numero = await DB.nextNumber('os');
        const ref = await DB.add('os', { ...d, numero, itens: [], desconto: 0, total: 0, faturado: false, historico: [{ em: new Date().toISOString(), por: state.user.nome, txt: `OS aberta (${d.status})` }] });
        toast(`OS #${numero} aberta.`);
        m.close();
        try { onCriada?.({ id: ref.id, numero }); } catch (e2) { console.warn(e2); }
        go(`/os/${numero}`);
        enviarAbertura(ref.id);
      }
    } catch (e) { console.error(e); toast('Não foi possível salvar a OS.', 'err'); }
    finally { btn.disabled = false; }
  };
}

// ---------- Lista ----------
let el, st = { q: '', grupo: 'Abertas', status: '', page: 1 }, detalheId = null, aba = 'detalhes';

function drawLista() {
  const all = DB.all('os');
  const q = norm(st.q.trim());
  const GRUPOS = { Abertas: OS_ABERTAS, Prontas: (o) => o.status === 'Finalizado', Encerradas: (o) => ['Entregue', 'Cancelado', 'Orçamento recusado'].includes(o.status), Todas: () => true };
  const noGrupo = (o) => GRUPOS[st.grupo](o);
  const casaSt = (o, f) => !f ? true : f === 'Em garantia' ? !!garantiaOS(o)?.ativa : o.status === f;
  const filtro = (o) => noGrupo(o) && casaSt(o, st.status);
  let list = all.filter((o) => filtro(o) && (!q || String(o.numero) === q.replace('#', '') || norm(`${o.clienteNome} ${o.equipamento} ${o.marcaModelo} ${o.serial} ${o.defeito}`).includes(q)));
  list.sort((a, b) => (b.numero || 0) - (a.numero || 0));
  const pg = paginate(list, st.page, 25);
  st.page = pg.page;
  const ROT = { Abertas: 'Abertas', Prontas: 'Prontas p/ retirar', Encerradas: 'Encerradas', Todas: 'Todas' };
  el.querySelector('#chips').innerHTML = Object.keys(GRUPOS).map((g) => `<button class="seg-b ${st.grupo === g ? 'on' : ''}" data-gr="${g}">${ROT[g]}<span class="n">${all.filter(GRUPOS[g]).length}</span></button>`).join('');
  // status detalhados: só os que existem dentro da aba escolhida
  const doGrupo = all.filter(noGrupo);
  const ops = [...OS_STATUS.map(([s]) => s), 'Em garantia'].map((s) => [s, doGrupo.filter((o) => casaSt(o, s)).length]).filter(([s, n]) => n || s === st.status);
  el.querySelector('#fst').innerHTML = `<option value="">Todos os status (${doGrupo.length})</option>` + ops.map(([s, n]) => `<option value="${esc(s)}" ${st.status === s ? 'selected' : ''}>${esc(s)} (${n})</option>`).join('');
  el.querySelector('#fst').classList.toggle('ativo', !!st.status);
  el.querySelector('#lista').innerHTML = pg.items.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>OS</th><th>Cliente / equipamento</th><th class="hide-md">Técnico</th><th class="hide-md">Entrega</th><th>Status</th><th class="right">Total</th></tr></thead><tbody>
    ${pg.items.map((o) => {
      const atrasada = OS_ABERTAS(o) && o.data_final && o.data_final < today();
      return `<tr class="click" data-id="${o.numero}"><td><span class="badge b-gray mono">#${o.numero}</span></td>
      <td><div class="cell-main">${esc(o.clienteNome)}</div><div class="cell-sub">${esc(o.equipamento)}${o.marcaModelo ? ' · ' + esc(o.marcaModelo) : ''}</div></td>
      <td class="hide-md">${esc(o.tecnicoNome || '—')}</td>
      <td class="hide-md nowrap ${atrasada ? '' : ''}">${atrasada ? `<span class="badge b-err">${fmtDate(o.data_final)}</span>` : fmtDate(o.data_final)}</td>
      <td>${statusBadge(o.status)}${garantiaOS(o)?.ativa ? ` <span class="badge b-ok" title="Em garantia até ${fmtDate(garantiaOS(o).ate)}">${icon('shield-halved')}</span>` : ''}${o.prioridade === 'Emergência' || o.prioridade === 'Alta' ? ' ' + `<span class="badge b-err">${esc(o.prioridade)}</span>` : ''}</td>
      <td class="right mono">${money(o.total)}</td></tr>`;
    }).join('')}</tbody></table></div>${pager(pg, 'ordens')}` : empty(all.length ? 'Nenhuma OS neste filtro.' : 'Nenhuma ordem de serviço ainda. Clique em “Nova OS” para começar.', 'clipboard-list');
}

function mountLista() {
  el.innerHTML = `<div class="page-head"><div><h1>Ordens de serviço</h1><p>Acompanhe cada equipamento da entrada à entrega.</p></div>
    <div class="actions"><button class="btn btn-primary" id="nova">${icon('plus')} Nova OS</button></div></div>
    <div class="card"><div class="toolbar"><div class="search">${icon('magnifying-glass')}<input id="q" placeholder="Nº da OS, cliente, equipamento, série/IMEI…" value="${esc(st.q)}"></div></div>
    <div class="toolbar os-filtros" style="padding-top:0;border-bottom:1px solid var(--line)"><div class="seg" id="chips"></div><select id="fst" class="fst" aria-label="Filtrar por status"></select></div><div id="lista"></div></div>`;
  el.querySelector('#nova').onclick = () => abrirFormOS();
  el.querySelector('#q').oninput = (e) => { st.q = e.target.value; st.page = 1; drawLista(); };
  el.querySelector('#chips').onclick = (e) => { const b = e.target.closest('[data-gr]'); if (b) { st.grupo = b.dataset.gr; st.status = ''; st.page = 1; drawLista(); } };
  el.querySelector('#fst').onchange = (e) => { st.status = e.target.value; st.page = 1; drawLista(); };
  el.querySelector('#lista').onclick = (e) => {
    const p = e.target.closest('[data-page]'); if (p) { st.page = Number(p.dataset.page); drawLista(); return; }
    const tr = e.target.closest('tr[data-id]'); if (tr) go(`/os/${tr.dataset.id}`);
  };
  drawLista();
}

// ---------- Detalhe ----------
async function salvarItens(o, itens, extra = {}) {
  const t = totaisOS({ ...o, itens, ...extra });
  await DB.upd('os', o.id, { itens, ...extra, valor_produtos: t.produtos, valor_servicos: t.servicos, total: t.total });
}

function abrirAddItem(o, tipo) {
  const col = tipo === 'produto' ? 'produtos' : 'servicos';
  let escolhido = null;
  const m = modal({
    title: tipo === 'produto' ? 'Adicionar produto / peça' : 'Adicionar serviço',
    body: `<div class="form-grid"><label class="field full"><span>${tipo === 'produto' ? 'Produto' : 'Serviço'}</span><div class="ac"><input id="iq" placeholder="Buscar no cadastro ou digitar um item avulso" autocomplete="off"></div></label>
      <label class="field"><span>Quantidade</span><input id="iqtd" type="number" min="1" value="1"></label>
      <label class="field"><span>Preço unitário</span><div class="input-prefix"><span>R$</span><input id="ipreco" inputmode="decimal" value="0,00"></div></label></div>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>${icon('plus')} Adicionar</button>`,
  });
  const iq = m.el.querySelector('#iq');
  const preco = m.el.querySelector('#ipreco');
  autocomplete(iq, {
    source: () => DB.all(col).slice().sort((a, b) => a.nome.localeCompare(b.nome)),
    label: (x) => x.nome,
    sub: (x) => tipo === 'produto' ? `${money(x.preco_venda)} · estoque ${x.estoque ?? 0}` : money(x.preco),
    onPick: (x) => { escolhido = x; iq.value = x.nome; preco.value = String((tipo === 'produto' ? x.preco_venda : x.preco) || 0).replace('.', ','); },
  });
  iq.addEventListener('input', () => { if (escolhido && iq.value !== escolhido.nome) escolhido = null; });
  m.el.querySelector('[data-ok]').onclick = async () => {
    const nome = iq.value.trim();
    if (!nome) { iq.classList.add('invalid'); return; }
    const item = { tipo, refId: escolhido?.id || null, nome, qtd: Math.max(1, num(m.el.querySelector('#iqtd').value)), preco: num(preco.value) };
    await salvarItens(o, [...(o.itens || []), item]);
    m.close();
  };
}

async function mudarStatus(o, status) {
  const hist = [...(o.historico || []), { em: new Date().toISOString(), por: state.user.nome, txt: `Status: ${o.status} → ${status}` }];
  const extra = {};
  if (['Finalizado', 'Entregue', 'Orçamento recusado'].includes(status) && !o.data_conclusao) extra.data_conclusao = today();
  await DB.upd('os', o.id, { status, historico: hist, ...extra });
  publicarAgora().catch(() => {});
  toast(`Status alterado para “${status}”.`);
  const recusada = o.status === 'Orçamento recusado' || status === 'Orçamento recusado';
  if (status === 'Entregue' && recusada && !o.faturado && taxaAnalise() > 0) faturar({ ...o, status }, { taxa: true });
  else if (['Finalizado', 'Entregue'].includes(status) && !recusada && !o.faturado && totaisOS(o).total > 0) faturar({ ...o, status });
  const avisou = await avisarStatus({ ...o, status }, status);
  if (status === 'Entregue' && !avisou) agradecerEntrega({ ...o, status });
}

function faturar(o, { taxa = false } = {}) {
  // taxa: orçamento recusado — cobra só a taxa de análise, sem baixar estoque
  const base = taxa ? taxaAnalise() : totaisOS(o).total;
  let emp = state.empresa || DB.get('config', 'empresa') || {};
  let temPix = pixConfigurado(emp);
  const cli = DB.get('clientes', o.clienteId) || {};
  const fone = cli.telefone || o.clienteTelefone;
  const m = modal({
    title: taxa ? `Taxa de análise — OS #${o.numero}` : `Faturar OS #${o.numero}`,
    body: `<p style="margin-top:0">Lança a receita no financeiro${taxa ? ' (orçamento não aprovado)' : ' e dá baixa no estoque dos produtos usados'}.</p>
      <div class="form-grid">
        <label class="field"><span>Valor (R$)</span><input id="fv" type="number" step="0.01" min="0" inputmode="decimal" value="${base.toFixed(2)}"></label>
        <label class="field"><span>Desconto (R$)</span><input id="fdesc" type="number" step="0.01" min="0" inputmode="decimal" value="0" placeholder="0,00"></label>
        <label class="field"><span>Forma de pagamento</span><select id="fp">${FORMAS_PGTO.map((f) => `<option ${f === 'Pix' && temPix ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
        <label class="field"><span>Situação</span><select id="fs"><option value="Pago">Recebido agora</option><option value="Pendente">A receber</option></select></label>
        <label class="field"><span>Data</span><input id="fd" type="date" value="${today()}"></label>
      </div>
      <div class="fat-tot"><span>Total a receber</span><strong class="mono" id="ftot"></strong></div>
      <div id="fpix"></div>`,
    foot: `<button class="btn" data-close>Agora não</button><button class="btn btn-ok" data-ok>${icon('check')} Faturar</button>`,
  });
  const $ = (s) => m.el.querySelector(s);
  const valores = () => { const v = Math.max(0, num($('#fv').value)); const d = Math.min(v, Math.max(0, num($('#fdesc').value))); return { v, d, total: Math.round((v - d) * 100) / 100 }; };
  const atualizar = () => {
    const { total } = valores();
    $('#ftot').textContent = money(total);
    $('[data-ok]').disabled = !(total >= 0) || !$('#fv').value;
    const box = $('#fpix');
    // O QR Code aparece sempre (o cliente pode pagar por Pix qualquer que seja a forma marcada)
    if (!temPix) {
      if (box.querySelector('#pxForm')) return;
      box.innerHTML = state.user?.admin ? `<form id="pxForm" class="fat-pix-cad"><strong>${icon('qrcode')} Cadastre sua chave Pix para gerar o QR Code</strong>
        <div class="form-grid"><label class="field"><span>Tipo</span><select name="pix_tipo"><option value="celular">Celular</option><option value="cpf">CPF ou CNPJ</option><option value="email">E-mail</option><option value="aleatoria">Aleatória</option></select></label>
        <label class="field"><span>Chave</span><input name="pix_chave" required autocomplete="off"></label>
        <label class="field"><span>Nome do recebedor</span><input name="pix_nome" maxlength="25" required value="${esc(emp.pix_nome || '')}"></label>
        <label class="field"><span>Cidade</span><input name="pix_cidade" maxlength="15" required value="${esc(emp.pix_cidade || emp.cidade || 'Campo Grande')}"></label></div>
        <div class="actions" style="justify-content:flex-end"><button class="btn btn-sm btn-primary">${icon('check')} Salvar chave e gerar QR Code</button></div></form>`
        : `<p class="muted" style="margin:12px 0 0">${icon('circle-info')} A chave Pix ainda não foi cadastrada. Peça ao administrador para cadastrá-la em Configurações.</p>`;
      box.querySelector('#pxForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const f = ev.target, px = Object.fromEntries(['pix_tipo', 'pix_chave', 'pix_nome', 'pix_cidade'].map((k) => [k, f.elements[k].value.trim()]));
        if (!validarChave(px.pix_tipo, px.pix_chave)) { toast('Chave inválida para o tipo escolhido.', 'err'); return; }
        try { await DB.put('config', 'empresa', px); } catch (e) { console.error(e); toast('Não foi possível salvar a chave.', 'err'); return; }
        emp = { ...emp, ...px }; state.empresa = emp; temPix = true;
        toast('Chave Pix salva.');
        atualizar();
      });
      return;
    }
    if (total <= 0) { box.innerHTML = ''; return; }
    const cod = pixPayload(emp, total, `OS${o.numero}`, `OS ${o.numero}`);
    // Duas mensagens, como os bancos fazem: o aviso com o valor e, separado, só o código (o cliente toca e segura para copiar)
    const aviso = waLink(fone, `Olá, ${String(o.clienteNome || '').split(' ')[0]}! O valor da OS #${o.numero} ficou em *${money(total)}*. Vou te enviar a seguir o Pix copia e cola, é só copiar a próxima mensagem e colar no app do seu banco (Pix › Copia e cola).`);
    const soCodigo = waLink(fone, cod);
    box.innerHTML = `<div class="fat-pix"><img src="${qrPNG(cod, 6)}" alt="QR Code Pix de ${money(total)}"><div class="acts">
      <strong>Pix de ${money(total)}</strong><span class="muted">O cliente lê com o app do banco; o valor já vem preenchido.</span>
      <button type="button" class="btn btn-sm" id="fcopia">${icon('copy')} Copiar código Pix</button>
      ${soCodigo ? `<a class="btn btn-sm btn-ok" target="_blank" rel="noopener" href="${esc(soCodigo)}"><i class="fa-brands fa-whatsapp"></i> Enviar Pix copia e cola</a>
      <a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(aviso)}">${icon('comment')} Enviar aviso com o valor</a>` : ''}
      <code>${esc(cod)}</code></div></div>`;
    $('#fcopia').onclick = async () => { try { await navigator.clipboard.writeText(cod); toast('Código Pix copiado.'); } catch { toast('Não foi possível copiar.', 'err'); } };
  };
  ['#fv', '#fdesc', '#fp'].forEach((s) => $(s).addEventListener('input', atualizar));
  $('#fp').addEventListener('change', atualizar);
  atualizar();
  $('[data-ok]').onclick = async () => {
    const forma = $('#fp').value, status = $('#fs').value, data = $('#fd').value || today();
    const { v, d, total } = valores();
    $('[data-ok]').disabled = true;
    const b = DB.batch();
    b.set(DB.doc(DB.collection(DB.db, 'financeiro')), {
      tipo: 'Receita', descricao: `${taxa ? 'Taxa de análise — ' : ''}OS #${o.numero} — ${o.equipamento} (${o.clienteNome})`, categoria: 'Ordem de Serviço', valor: total,
      valor_bruto: v, desconto: d, data_vencimento: data, data_pagamento: status === 'Pago' ? data : '', status, forma_pagamento: forma, clienteId: o.clienteId, osId: o.id,
      criadoEm: DB.serverTimestamp(),
    });
    if (!taxa) for (const it of o.itens || []) if (it.tipo === 'produto' && it.refId && DB.get('produtos', it.refId)) b.update(DB.doc(DB.db, 'produtos', it.refId), { estoque: DB.increment(-it.qtd) });
    const txt = `${taxa ? 'Taxa de análise cobrada' : 'Faturada'}: ${money(total)}${d ? ` (valor ${money(v)} − desconto ${money(d)})` : ''} (${forma})`;
    b.update(DB.doc(DB.db, 'os', o.id), { faturado: true, forma_pagamento: forma, valor_faturado: total, desconto_faturamento: d, historico: [...(o.historico || []), { em: new Date().toISOString(), por: state.user.nome, txt }] });
    try { await b.commit(); toast(taxa ? 'Taxa lançada no financeiro.' : 'OS faturada e lançada no financeiro.'); m.close(); }
    catch (e) { console.error(e); toast('Não foi possível faturar.', 'err'); $('[data-ok]').disabled = false; }
  };
}

export function mensagemOS(o) {
  const e = state.empresa || {};
  const t = totaisOS(o);
  const linhas = (o.itens || []).map((i) => `• ${i.qtd}x ${i.nome} — ${money(i.qtd * i.preco)}`);
  return [
    `Olá, ${String(o.clienteNome || '').split(' ')[0]}! Aqui é da *${e.nome_fantasia || 'Patrick Fernando Tecnologia'}*.`,
    ``, `*OS #${o.numero}* — ${o.equipamento}${o.marcaModelo ? ' ' + o.marcaModelo : ''}`, `Status: *${o.status}*`,
    o.laudo ? `\nLaudo: ${o.laudo}` : '',
    linhas.length ? `\n*Orçamento:*\n${linhas.join('\n')}${o.desconto ? `\nDesconto: -${money(o.desconto)}` : ''}\n*Total: ${money(t.total)}*` : '',
    o.status === 'Aguardando Aprovação' ? '\nPodemos seguir com o serviço? Responda *SIM* para aprovar.' : '',
    PRE_APROVACAO.includes(o.status) && taxaAnalise() > 0 ? `\n⚠️ *Importante:* a análise e o orçamento têm custo de *${money(taxaAnalise())}*, cobrado somente se você *não aprovar* a execução do serviço. Aprovando, esse valor não é cobrado à parte.` : '',
    ['Finalizado'].includes(o.status) ? '\nSeu equipamento está pronto para retirada! 🎉' : '',
    DB.get('clientes', o.clienteId)?.portalToken ? `\nAcompanhe sua OS: ${linkPortal(DB.get('clientes', o.clienteId).portalToken)}` : '',
  ].filter((x) => x !== '').join('\n');
}

function drawDetalhe() {
  const o = DB.all('os').find((x) => String(x.numero) === String(detalheId)) || DB.get('os', detalheId);
  if (o && String(o.numero) !== String(detalheId) && DB.ready('os')) { go(`/os/${o.numero}`, { replace: true }); return; }
  if (!o) { el.innerHTML = DB.ready('os') ? empty('OS não encontrada.', 'circle-question') : empty('Carregando…', 'spinner'); return; }
  const t = totaisOS(o);
  const cli = DB.get('clientes', o.clienteId) || {};
  const fone = cli.telefone || o.clienteTelefone;
  const itens = o.itens || [];
  el.innerHTML = `
  <div class="page-head">
    <div style="display:flex;gap:12px;align-items:center"><a href="/os" class="icon-btn">${icon('arrow-left')}</a>
      <div><h1>OS #${o.numero} ${statusBadge(o.status)}</h1><p>${esc(o.equipamento)}${o.marcaModelo ? ' · ' + esc(o.marcaModelo) : ''} — <a href="/clientes/${o.clienteId}">${esc(o.clienteNome)}</a></p></div></div>
    <div class="actions">
      <select id="stSel" class="btn" style="width:auto">${OS_STATUS.map(([s]) => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
      ${waLink(fone) ? `<a class="btn" id="wa" href="${waLink(fone, mensagemOS(o))}" target="_blank" rel="noopener">${icon('comment')} WhatsApp</a>` : ''}
      <button class="btn" id="portal">${icon('link')} Link do cliente</button>
      <button class="btn" id="agendar" title="Agendar horário com o cliente">${icon('calendar-plus')} Agendar</button>
      <button class="btn" id="pdf">${icon('file-pdf')} PDF</button>
      <button class="btn" id="print">${icon('print')} Imprimir</button>
      <button class="btn" id="edit">${icon('pen')} Editar</button>
      ${o.faturado ? `<span class="badge b-ok">Faturada</span>` : `<button class="btn btn-ok" id="fat" ${t.total <= 0 ? 'disabled title="Adicione itens primeiro"' : ''}>${icon('dollar-sign')} Faturar</button>`}
      <button class="icon-btn danger" id="del" title="Excluir OS">${icon('trash')}</button>
    </div>
  </div>
  <div class="grid g-3">
    <div class="card span-2">
      <div class="tabs">${[['detalhes', 'Detalhes'], ['itens', `Produtos e serviços (${itens.length})`], ['fotos', `Fotos e assinaturas (${(o.fotos || []).length})`], ['laudo', 'Laudo técnico'], ['historico', 'Histórico']].map(([k, l]) => `<button class="tab ${aba === k ? 'on' : ''}" data-aba="${k}">${l}</button>`).join('')}</div>
      <div id="abaBody"></div>
    </div>
    <div class="grid" style="align-content:start">
      <div class="card"><div class="card-head"><h3>${icon('user')} Cliente</h3></div><div class="card-body"><dl class="dl">
        <dt>Nome</dt><dd><a href="/clientes/${o.clienteId}">${esc(o.clienteNome)}</a></dd><dt>Telefone</dt><dd class="mono">${esc(fmtPhone(fone) || '—')}</dd>
        ${cli.documento ? `<dt>CPF/CNPJ</dt><dd>${esc(cli.documento)}</dd>` : ''}</dl></div></div>
      <div class="card"><div class="card-head"><h3>${icon('link')} Acompanhamento do cliente</h3></div><div class="card-body" style="display:grid;gap:10px">
        ${/^[a-z2-9]{10}$/.test(cli.portalToken || "") ? `<p class="muted" style="margin:0">O cliente acompanha esta OS por este link, sem senha:</p>
          <div class="input-suffix"><input readonly id="plink" value="${esc(linkPortal(cli.portalToken))}"><button class="icon-btn" id="pcopy" title="Copiar link">${icon('copy')}</button></div>
          <div class="actions">${waLink(fone) ? `<a class="btn btn-primary" style="flex:1" target="_blank" rel="noopener" href="${esc(waLink(fone, `Olá, ${String(o.clienteNome || '').split(' ')[0]}! Acompanhe sua OS #${o.numero} (${o.equipamento}) na ${state.empresa?.nome_fantasia || 'Patrick Fernando Tecnologia'} por este link: ${linkPortal(cli.portalToken)}`))}">${icon('comment')} Enviar no WhatsApp</a>` : ''}
          <a class="btn" target="_blank" rel="noopener" href="${esc(linkPortal(cli.portalToken))}" title="Ver como o cliente">${icon('eye')}</a></div>`
        : `<p class="muted" style="margin:0">Gere um link para o cliente acompanhar o andamento, o orçamento e o laudo pelo celular.</p>
          <button class="btn btn-primary" id="pgerar">${icon('link')} Gerar link de acompanhamento</button>`}
      </div></div>
      <div class="card"><div class="card-head"><h3>${icon('calculator')} Valores</h3></div>
        <div class="totals" style="border-radius:0 0 var(--radius) var(--radius);border-top:0">
          <div><span>Produtos</span><span class="mono">${money(t.produtos)}</span></div><div><span>Serviços</span><span class="mono">${money(t.servicos)}</span></div>
          <div><span>Desconto <button class="icon-btn" id="desc" style="width:24px;height:24px">${icon('pen')}</button></span><span class="mono">- ${money(o.desconto)}</span></div>
          <div class="grand"><span>Total</span><span class="mono">${money(t.total)}</span></div></div></div>
    </div>
  </div>`;
  drawAba(o, t);
  el.querySelector('.tabs').onclick = (e) => { const b = e.target.closest('[data-aba]'); if (b) { aba = b.dataset.aba; drawDetalhe(); } };
  el.querySelector('#stSel').onchange = (e) => mudarStatus(o, e.target.value);
  el.querySelector('#edit').onclick = () => abrirFormOS(o);
  el.querySelector('#print').onclick = () => imprimirOS(o);
  el.querySelector('#pdf').onclick = (e) => enviarPDFOS(o, e.currentTarget);
  el.querySelector('#agendar').onclick = () => import('./agenda.js').then(({ abrirFormAgendamento }) => abrirFormAgendamento(null, {
    cliente: DB.get('clientes', o.clienteId), nome: o.clienteNome, telefone: o.clienteTelefone, os: o,
    tipo: ['Finalizado', 'Orçamento recusado'].includes(o.status) ? 'Retirar equipamento' : undefined,
    equipamento: [o.equipamento, o.marcaModelo].filter(Boolean).join(' '),
  }));
  el.querySelector('#portal').onclick = () => compartilharPortal(o.clienteId, fone, `Acompanhe sua OS #${o.numero}`);
  el.querySelector('#pgerar')?.addEventListener('click', () => compartilharPortal(o.clienteId, fone, `Acompanhe sua OS #${o.numero}`));
  el.querySelector('#pcopy')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(el.querySelector('#plink').value); toast('Link copiado.'); }
    catch { el.querySelector('#plink').select(); toast('Selecione e copie o link.', 'info'); }
  });
  el.querySelector('#fat')?.addEventListener('click', () => faturar(o));
  el.querySelector('#desc').onclick = () => {
    const m = modal({ title: 'Desconto', body: `<label class="field"><span>Valor do desconto</span><div class="input-prefix"><span>R$</span><input id="dv" inputmode="decimal" value="${String(o.desconto || 0).replace('.', ',')}"></div></label>`, foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Aplicar</button>` });
    m.el.querySelector('[data-ok]').onclick = async () => { await salvarItens(o, itens, { desconto: num(m.el.querySelector('#dv').value) }); m.close(); };
  };
  el.querySelector('#del').onclick = async () => {
    if (!(await confirmar(`Excluir a OS #${o.numero}? ${o.faturado ? 'O lançamento no financeiro continuará existindo.' : ''}`))) return;
    await Promise.all([...(o.fotos || []).map((f) => f.id), ...Object.values(o.assinaturas || {})].map((id) => DB.apagarFoto(id).catch(() => {})));
    await DB.del('os', o.id);
    toast(`OS #${o.numero} excluída.`);
    go('/os');
  };
}

function drawAba(o, t) {
  const body = el.querySelector('#abaBody');
  const itens = o.itens || [];
  if (aba === 'detalhes') {
    body.innerHTML = `<div class="card-body"><dl class="dl">
      <dt>Equipamento</dt><dd>${esc(o.equipamento)}</dd><dt>Marca / modelo</dt><dd>${esc(o.marcaModelo || '—')}</dd>
      <dt>Série / IMEI</dt><dd class="mono">${esc(o.serial || '—')}</dd><dt>Acessórios</dt><dd>${esc(o.acessorios || '—')}</dd>
      <dt>Defeito relatado</dt><dd style="white-space:pre-wrap">${esc(o.defeito || '—')}</dd>
      <dt>Prioridade</dt><dd>${esc(o.prioridade || 'Normal')}</dd><dt>Técnico</dt><dd>${esc(o.tecnicoNome || '—')}</dd>
      <dt>Entrada</dt><dd>${fmtDate(o.data_inicial)}</dd><dt>Previsão</dt><dd>${fmtDate(o.data_final)}</dd>
      <dt>Garantia</dt><dd>${o.garantia_dias || 0} dias${(() => { const g = garantiaOS(o); return g ? ` — ${g.ativa ? `<span class="badge b-ok">em garantia até ${fmtDate(g.ate)}</span>` : `<span class="badge b-gray">venceu em ${fmtDate(g.ate)}</span>`}` : ' <span class="muted">(conta a partir da conclusão)</span>'; })()}</dd><dt>Observações</dt><dd style="white-space:pre-wrap">${esc(o.observacoes || '—')}</dd></dl></div>`;
  } else if (aba === 'itens') {
    body.innerHTML = `<div class="toolbar"><button class="btn btn-sm" id="addP">${icon('box')} Adicionar produto</button><button class="btn btn-sm" id="addS">${icon('wrench')} Adicionar serviço</button></div>
      ${itens.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Item</th><th class="right">Qtd</th><th class="right">Unitário</th><th class="right">Subtotal</th><th></th></tr></thead><tbody>
      ${itens.map((i, k) => `<tr><td><div class="cell-main">${esc(i.nome)}</div><div class="cell-sub">${i.tipo === 'produto' ? 'Produto' : 'Serviço'}</div></td><td class="right">${i.qtd}</td><td class="right mono">${money(i.preco)}</td><td class="right mono">${money(i.qtd * i.preco)}</td>
      <td><div class="acts"><button class="icon-btn danger" data-rm="${k}" title="Remover" ${o.faturado ? 'disabled' : ''}>${icon('xmark')}</button></div></td></tr>`).join('')}
      </tbody></table></div>` : empty('Nenhum item lançado. Adicione peças e serviços para montar o orçamento.', 'list')}`;
    body.querySelector('#addP').onclick = () => abrirAddItem(o, 'produto');
    body.querySelector('#addS').onclick = () => abrirAddItem(o, 'servico');
    body.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = async () => {
      const k = Number(b.dataset.rm);
      const antes = itens.slice();
      await salvarItens(o, itens.filter((_, i) => i !== k));
      toast('Item removido.', 'ok', { label: 'Desfazer', run: () => salvarItens(DB.get('os', o.id), antes) });
    }));
    if (o.faturado) { body.querySelector('#addP').disabled = true; body.querySelector('#addS').disabled = true; }
  } else if (aba === 'fotos') {
    drawFotos(o, body);
  } else if (aba === 'laudo') {
    // Checklist de testes: o técnico marca OK ou Defeito em cada item (sem marcar = não testado)
    let tipo = o.checklist?.tipo ?? checklistPadrao(o.equipamento);
    let res = { ...(o.checklist?.itens || {}) };
    const desenhar = () => {
      const itens = CHECKLISTS[tipo] || [];
      const n = (v) => itens.filter((i) => res[i] === v).length;
      body.innerHTML = `<div class="card-body">
        <div class="ck-head"><div><strong>Checklist de testes</strong><div class="cell-sub">${itens.length ? `${n('ok')} OK · ${n('defeito')} com defeito · ${itens.length - n('ok') - n('defeito')} não testado(s)` : 'Escolha o tipo de equipamento para ver os testes.'}</div></div>
          <div class="ck-tools"><select id="ckTipo" class="input-sm"><option value="">Sem checklist</option>${Object.entries(CHECKLIST_NOMES).map(([k, v]) => `<option value="${k}" ${k === tipo ? 'selected' : ''}>${v}</option>`).join('')}</select>
          ${itens.length ? `<button class="btn btn-sm" id="ckTodos">${icon('check-double')} Marcar todos OK</button><button class="btn btn-sm" id="ckLimpar">${icon('eraser')} Limpar</button>` : ''}</div></div>
        ${itens.length ? `<div class="ck-lista">${itens.map((i) => `<div class="ck-item ${res[i] || ''}"><span>${esc(i)}</span><div class="ck-bts" role="group" aria-label="${esc(i)}">
          <button type="button" class="ck-b ok ${res[i] === 'ok' ? 'on' : ''}" data-ck="${esc(i)}" data-v="ok" aria-pressed="${res[i] === 'ok'}">${icon('check')} OK</button>
          <button type="button" class="ck-b defeito ${res[i] === 'defeito' ? 'on' : ''}" data-ck="${esc(i)}" data-v="defeito" aria-pressed="${res[i] === 'defeito'}">${icon('xmark')} Defeito</button></div></div>`).join('')}</div>` : ''}
        <label class="field" style="margin-top:16px"><span>Laudo técnico / diagnóstico</span><textarea id="laudo" rows="7" placeholder="Descreva o diagnóstico, o que foi feito e recomendações.">${esc(body.querySelector('#laudo')?.value ?? o.laudo ?? '')}</textarea></label>
        <div class="actions" style="margin-top:12px;justify-content:flex-end"><button class="btn btn-primary" id="salvaLaudo">${icon('check')} Salvar laudo</button></div></div>`;
      body.querySelector('#ckTipo').onchange = (e) => { tipo = e.target.value; desenhar(); };
      body.querySelector('#ckTodos')?.addEventListener('click', () => { itens.forEach((i) => { if (res[i] !== 'defeito') res[i] = 'ok'; }); desenhar(); });
      body.querySelector('#ckLimpar')?.addEventListener('click', () => { res = {}; desenhar(); });
      body.querySelectorAll('[data-ck]').forEach((b) => { b.onclick = () => { const k = b.dataset.ck; res[k] = res[k] === b.dataset.v ? undefined : b.dataset.v; if (!res[k]) delete res[k]; desenhar(); }; });
      body.querySelector('#salvaLaudo').onclick = async () => {
        const validos = Object.fromEntries(Object.entries(res).filter(([k]) => (CHECKLISTS[tipo] || []).includes(k)));
        await DB.upd('os', o.id, { laudo: body.querySelector('#laudo').value.trim(), checklist: tipo ? { tipo, itens: validos } : null });
        toast('Laudo salvo.');
      };
    };
    desenhar();
  } else {
    const h = (o.historico || []).slice().reverse();
    body.innerHTML = h.length ? h.map((x) => `<div class="list-row"><span class="ic t-info" style="width:30px;height:30px;border-radius:8px;display:grid;place-items:center">${icon('clock')}</span><div class="grow"><div class="cell-main">${esc(x.txt)}</div><div class="cell-sub">${new Date(x.em).toLocaleString('pt-BR')} · ${esc(x.por || '')}</div></div></div>`).join('') : empty('Sem histórico.', 'clock');
  }
}

export default {
  title: 'Ordens de serviço',
  mount(e, params) { el = e; detalheId = params[0] || null; if (detalheId) { aba = 'detalhes'; drawDetalhe(); } else mountLista(); },
  refresh(name) {
    if (!['os', 'clientes', 'usuarios', 'produtos', 'servicos'].includes(name)) return;
    if (detalheId) { if (document.activeElement?.id !== 'laudo') drawDetalhe(); } else drawLista();
  },
};

// Gera (se preciso) o link secreto do cliente, copia e oferece enviar pelo WhatsApp.
export async function compartilharPortal(clienteId, fone, titulo = 'Acompanhe seus serviços') {
  const t = await tokenDoCliente(clienteId);
  if (!t) return;
  const url = linkPortal(t);
  try { await navigator.clipboard.writeText(url); } catch { /* sem permissão de cópia */ }
  const nome = String(DB.get('clientes', clienteId)?.nome || '').split(' ')[0];
  const msg = `Olá${nome ? ', ' + nome : ''}! ${titulo} na ${state.empresa?.nome_fantasia || 'Patrick Fernando Tecnologia'} por este link: ${url}`;
  const wa = waLink(fone, msg);
  modal({
    title: 'Link de acompanhamento',
    body: `<p class="muted" style="margin-top:0">O cliente vê por este link o andamento de todas as OS dele, o orçamento e o laudo, sem precisar de senha. O link já foi copiado.</p>
      <input readonly value="${esc(url)}" onclick="this.select()">`,
    foot: `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">${icon('eye')} Ver como o cliente</a>${wa ? `<a class="btn btn-primary" href="${esc(wa)}" target="_blank" rel="noopener">${icon('comment')} Enviar no WhatsApp</a>` : ''}`,
  });
}

// ---------- Fotos (chegada, execução, saída) ----------
function drawFotos(o, body) {
  const fotos = o.fotos || [];
  body.innerHTML = `<div class="card-body fotos-etapas">${ETAPAS_FOTO.map(([k, nome, desc]) => {
    const lista = fotos.filter((f) => f.etapa === k);
    return `<section class="foto-etapa"><div class="foto-etapa-head"><div><strong>${nome}</strong> <span class="muted">· ${lista.length}</span><div class="cell-sub">${desc}</div></div>
      <label class="btn btn-sm"><input type="file" accept="image/*" multiple hidden data-etapa="${k}">${icon('camera')} Adicionar</label></div>
      <div class="foto-grid">${lista.map((f) => `<figure class="foto" data-id="${f.id}"><img alt="" data-foto="${f.id}"><button class="foto-del" data-del="${f.id}" title="Excluir foto">${icon('xmark')}</button></figure>`).join('') || `<div class="foto-vazia">${icon('image')}<span>Sem fotos</span></div>`}</div></section>`;
  }).join('')}
    <section class="foto-etapa"><div class="foto-etapa-head"><div><strong>Assinaturas do cliente</strong><div class="cell-sub">Na entrada (concorda com a OS) e na retirada (recebeu o equipamento). Saem no PDF e na impressão.</div></div></div>
      <div class="ass-grid">${[['entrada', 'Na entrada'], ['saida', 'Na retirada']].map(([k, n]) => `<div class="ass-box">${o.assinaturas?.[k] ? `<img alt="Assinatura ${n.toLowerCase()}" data-foto="${o.assinaturas[k]}">` : `<span class="muted">${icon('signature')} Sem assinatura</span>`}<div class="ass-pe"><small>${n}</small><button class="btn btn-sm" data-assinar="${k}">${icon('pen')} ${o.assinaturas?.[k] ? 'Refazer' : 'Colher'}</button></div></div>`).join('')}</div></section></div>`;
  body.querySelectorAll('img[data-foto]').forEach(async (img) => { const u = await DB.lerFoto(img.dataset.foto).catch(() => null); if (u) img.src = u; else img.closest('.foto')?.classList.add('erro'); });
  body.querySelectorAll('input[type=file]').forEach((inp) => inp.addEventListener('change', async () => {
    const files = [...inp.files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    const label = inp.closest('label');
    label.classList.add('carregando');
    let novas = [];
    try {
      for (const [i, f] of files.entries()) {
        label.lastChild.textContent = ` Enviando ${i + 1}/${files.length}…`;
        const img = await comprimir(f);
        const id = await DB.salvarFoto(o.id, inp.dataset.etapa, img, state.user.nome);
        novas.push({ id, etapa: inp.dataset.etapa, em: new Date().toISOString() });
      }
      const atual = DB.get('os', o.id) || o;
      await DB.upd('os', o.id, { fotos: [...(atual.fotos || []), ...novas] });
      toast(`${novas.length} foto(s) adicionada(s).`);
    } catch (e) {
      console.error(e);
      if (novas.length) { const atual = DB.get('os', o.id) || o; await DB.upd('os', o.id, { fotos: [...(atual.fotos || []), ...novas] }).catch(() => {}); }
      toast('Não foi possível enviar alguma foto.', 'err');
    }
  }));
  body.onclick = async (e) => {
    const as = e.target.closest('[data-assinar]');
    if (as) { colherAssinatura(o, as.dataset.assinar); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      if (!(await confirmar('Excluir esta foto?'))) return;
      const atual = DB.get('os', o.id) || o;
      await DB.upd('os', o.id, { fotos: (atual.fotos || []).filter((f) => f.id !== del.dataset.del) });
      await DB.apagarFoto(del.dataset.del).catch(() => {});
      toast('Foto excluída.');
      return;
    }
    const img = e.target.closest('img[data-foto]');
    if (img?.src) { const f = (o.fotos || []).find((x) => x.id === img.dataset.foto); abrirFoto(img.src, `${ETAPAS_FOTO.find(([k]) => k === f?.etapa)?.[1] || ''} · OS #${o.numero}`); }
  };
}

// ---------- Assinatura do cliente (dedo ou caneta na tela) ----------
export function colherAssinatura(o, etapa) {
  const m = modal({
    title: `Assinatura ${etapa === 'entrada' ? 'na entrada' : 'na retirada'} — OS #${o.numero}`,
    body: `<p class="muted" style="margin-top:0">${esc(o.clienteNome || 'Cliente')}, assine no quadro abaixo.</p><canvas class="ass-canvas" width="900" height="300"></canvas>`,
    foot: `<button class="btn" data-limpar>${icon('eraser')} Limpar</button><button class="btn btn-primary" data-ok disabled>${icon('check')} Salvar assinatura</button>`,
  });
  const cv = m.el.querySelector('canvas'), g = cv.getContext('2d'), ok = m.el.querySelector('[data-ok]');
  g.lineWidth = 4; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#111';
  let des = false, usou = false;
  const pt = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height)]; };
  cv.addEventListener('pointerdown', (e) => { des = true; cv.setPointerCapture(e.pointerId); g.beginPath(); g.moveTo(...pt(e)); });
  cv.addEventListener('pointermove', (e) => { if (!des) return; g.lineTo(...pt(e)); g.stroke(); usou = true; ok.disabled = false; });
  const fim = () => { des = false; };
  cv.addEventListener('pointerup', fim); cv.addEventListener('pointercancel', fim);
  m.el.querySelector('[data-limpar]').onclick = () => { g.clearRect(0, 0, cv.width, cv.height); usou = false; ok.disabled = true; };
  ok.onclick = async () => {
    if (!usou) return;
    ok.disabled = true;
    try {
      const img = cv.toDataURL('image/png');
      const id = await DB.salvarFoto(o.id, `assinatura-${etapa}`, img, state.user.nome);
      const atual = DB.get('os', o.id) || o;
      const antiga = atual.assinaturas?.[etapa];
      await DB.upd('os', o.id, { assinaturas: { ...(atual.assinaturas || {}), [etapa]: id }, historico: [...(atual.historico || []), { em: new Date().toISOString(), por: state.user.nome, txt: `Assinatura do cliente (${etapa === 'entrada' ? 'entrada' : 'retirada'})` }] });
      if (antiga) DB.apagarFoto(antiga).catch(() => {});
      toast('Assinatura salva.'); m.close();
    } catch (e) { console.error(e); toast('Não foi possível salvar a assinatura.', 'err'); ok.disabled = false; }
  };
}

// ---------- Agradecimento na entrega ----------
async function agradecerEntrega(o) {
  const cli = DB.get('clientes', o.clienteId) || {};
  const fone = cli.telefone || o.clienteTelefone;
  const t = await tokenDoCliente(o.clienteId).catch(() => null);
  const url = t ? linkPortal(t) : '';
  const emp = state.empresa?.nome_fantasia || 'Patrick Fernando Tecnologia';
  const nome = String(o.clienteNome || '').split(' ')[0];
  const msg = [
    `Olá, ${nome}! Seu ${o.equipamento}${o.marcaModelo ? ' ' + o.marcaModelo : ''} foi entregue. ✅`,
    ``,
    `Muito obrigado por escolher a *${emp}*! Foi um prazer cuidar do seu equipamento. 🙏`,
    url ? `\nPor este link você acompanha sua OS #${o.numero}, vê o laudo, as fotos e a garantia de ${o.garantia_dias || 0} dias:\n${url}` : '',
    ``, `Qualquer coisa, é só chamar por aqui.`,
  ].filter((x) => x !== null).join('\n');
  const wa = waLink(fone, msg);
  modal({
    title: 'Equipamento entregue 🎉',
    body: `<p style="margin-top:0">Envie ao cliente um agradecimento com o link para acompanhar a OS:</p><textarea id="agMsg" rows="9">${esc(msg)}</textarea>
      ${wa ? '' : '<p class="alert warn" style="margin-bottom:0">Este cliente não tem telefone cadastrado.</p>'}`,
    foot: `<button class="btn" data-close>Agora não</button>${wa ? `<a class="btn btn-ok" id="agEnviar" target="_blank" rel="noopener" href="${esc(wa)}">${icon('comment')} Enviar no WhatsApp</a>` : ''}`,
    onMount(el, close) {
      const ta = el.querySelector('#agMsg'), a = el.querySelector('#agEnviar');
      ta.addEventListener('input', () => { if (a) a.href = waLink(fone, ta.value); });
      a?.addEventListener('click', () => setTimeout(close, 300));
    },
  });
}

// ---------- Aviso de abertura (com a taxa de análise) ----------
async function enviarAbertura(osId) {
  let o = DB.get('os', osId);
  for (let i = 0; !o && i < 20; i++) { await new Promise((r) => setTimeout(r, 100)); o = DB.get('os', osId); }
  if (!o) return;
  const cli = DB.get('clientes', o.clienteId) || {};
  const fone = cli.telefone || o.clienteTelefone;
  const t = await tokenDoCliente(o.clienteId).catch(() => null);
  const emp = state.empresa?.nome_fantasia || 'Patrick Fernando Tecnologia';
  const taxa = taxaAnalise();
  const msg = [
    `Olá, ${String(o.clienteNome || '').split(' ')[0]}! Aqui é da *${emp}*. 👋`,
    ``, `Recebemos seu equipamento e abrimos a *OS #${o.numero}*:`,
    `• ${o.equipamento}${o.marcaModelo ? ' ' + o.marcaModelo : ''}`,
    o.defeito ? `• Defeito informado: ${o.defeito}` : null,
    o.data_final ? `• Previsão: ${fmtDate(o.data_final)}` : null,
    ``, `Vamos analisar e enviar o orçamento para sua aprovação.`,
    taxa > 0 ? `\n⚠️ *Importante:* a análise e o orçamento têm custo de *${money(taxa)}*, cobrado somente se você *não aprovar* a execução do serviço. Aprovando, esse valor não é cobrado à parte.` : null,
    t ? `\nAcompanhe sua OS por aqui: ${linkPortal(t)}` : null,
  ].filter((x) => x !== null).join('\n');
  const wa = waLink(fone, msg);
  modal({
    title: `OS #${o.numero} aberta`,
    body: `<p style="margin-top:0">Avise o cliente sobre a abertura da OS:</p><textarea id="abMsg" rows="12">${esc(msg)}</textarea>
      ${wa ? '' : '<p class="alert warn" style="margin-bottom:0">Este cliente não tem telefone cadastrado.</p>'}`,
    foot: `<button class="btn" data-close>Agora não</button>${wa ? `<a class="btn btn-ok" id="abEnviar" target="_blank" rel="noopener" href="${esc(wa)}">${icon('comment')} Enviar no WhatsApp</a>` : ''}`,
    onMount(el, close) {
      const ta = el.querySelector('#abMsg'), a = el.querySelector('#abEnviar');
      ta.addEventListener('input', () => { if (a) a.href = waLink(fone, ta.value); });
      a?.addEventListener('click', () => setTimeout(close, 300));
    },
  });
}
