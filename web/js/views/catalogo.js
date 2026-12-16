import * as DB from '../db.js';
import { esc, icon, norm, money, num, formModal, modal, paginate, pager, empty, toast } from '../ui.js';
import { removerComDesfazer } from '../state.js';

function listaView(cfg) {
  let el, st = { q: '', cat: 'Todas', page: 1 };

  const abrirForm = (item) => formModal({
    title: item ? `Editar ${cfg.singular}` : `Novo ${cfg.singular}`,
    size: 'lg',
    fields: cfg.campos(),
    data: item || cfg.padrao,
    async onSave(d) {
      if (item) { await DB.upd(cfg.col, item.id, d); toast(`${cfg.Singular} atualizado.`); }
      else { await DB.add(cfg.col, d); toast(`${cfg.Singular} cadastrado.`); }
    },
  });

  function draw() {
    const all = DB.all(cfg.col);
    const q = norm(st.q.trim());
    const cats = [...new Set(all.map((x) => x.categoria || 'Geral'))].sort();
    if (st.cat !== 'Todas' && !cats.includes(st.cat)) st.cat = 'Todas';
    let list = all.filter((x) => (st.cat === 'Todas' || (x.categoria || 'Geral') === st.cat) && (!q || norm(`${x.nome} ${x.codigo_barras || ''} ${x.descricao || ''}`).includes(q)));
    list.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const pg = paginate(list, st.page, 30);
    st.page = pg.page;
    el.querySelector('#chips').innerHTML = cats.length > 1 ? ['Todas', ...cats].map((c) => `<button class="chip ${st.cat === c ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('') : '';
    el.querySelector('#lista').innerHTML = pg.items.length ? `<div class="table-wrap"><table class="tbl"><thead><tr>${cfg.cols.map((c) => `<th class="${c.cls || ''}">${c.t}</th>`).join('')}<th></th></tr></thead><tbody>
      ${pg.items.map((x) => `<tr>${cfg.cols.map((c) => `<td class="${c.cls || ''}">${c.v(x)}</td>`).join('')}
      <td><div class="acts">${cfg.acoesExtra ? cfg.acoesExtra(x) : ''}<button class="icon-btn" data-edit="${x.id}" title="Editar">${icon('pen')}</button><button class="icon-btn danger" data-del="${x.id}" title="Excluir">${icon('trash')}</button></div></td></tr>`).join('')}
      </tbody></table></div>${pager(pg, cfg.plural)}` : empty(all.length ? 'Nada encontrado.' : `Nenhum ${cfg.singular} cadastrado ainda.`, cfg.icone);
    if (cfg.resumo) el.querySelector('#resumo').innerHTML = cfg.resumo(all);
  }

  return {
    title: cfg.titulo,
    mount(e) {
      el = e;
      el.innerHTML = `<div class="page-head"><div><h1>${cfg.titulo}</h1><p>${cfg.desc}</p></div><div class="actions"><button class="btn btn-primary" id="novo">${icon('plus')} Novo ${cfg.singular}</button></div></div>
        <div id="resumo"></div>
        <div class="card"><div class="toolbar"><div class="search">${icon('magnifying-glass')}<input id="q" placeholder="${cfg.busca}" value="${esc(st.q)}"></div><div class="chips" id="chips"></div></div><div id="lista"></div></div>`;
      el.querySelector('#novo').onclick = () => abrirForm();
      el.querySelector('#q').oninput = (ev) => { st.q = ev.target.value; st.page = 1; draw(); };
      el.querySelector('#chips').onclick = (ev) => { const b = ev.target.closest('[data-cat]'); if (b) { st.cat = b.dataset.cat; st.page = 1; draw(); } };
      el.querySelector('#lista').onclick = (ev) => {
        const p = ev.target.closest('[data-page]'); if (p) { st.page = Number(p.dataset.page); draw(); return; }
        const ed = ev.target.closest('[data-edit]'); if (ed) return abrirForm(DB.get(cfg.col, ed.dataset.edit));
        const dl = ev.target.closest('[data-del]'); if (dl) return removerComDesfazer(cfg.col, DB.get(cfg.col, dl.dataset.del), cfg.Singular);
        cfg.onClick?.(ev);
      };
      draw();
    },
    refresh(name) { if (name === cfg.col) draw(); },
  };
}

const categorias = (col) => [...new Set(DB.all(col).map((x) => x.categoria).filter(Boolean))];

function ajustarEstoque(p) {
  const m = modal({
    title: `Ajustar estoque — ${p.nome}`,
    body: `<p class="muted">Estoque atual: <strong>${p.estoque ?? 0}</strong> ${esc(p.unidade || 'UN')}</p>
      <div class="form-grid"><label class="field"><span>Operação</span><select id="op"><option value="entrada">Entrada (+)</option><option value="saida">Saída (−)</option><option value="definir">Definir quantidade</option></select></label>
      <label class="field"><span>Quantidade</span><input id="qt" type="number" min="0" value="1"></label></div>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Aplicar</button>`,
  });
  m.el.querySelector('[data-ok]').onclick = async () => {
    const op = m.el.querySelector('#op').value, q = Math.max(0, num(m.el.querySelector('#qt').value));
    const novo = op === 'entrada' ? (p.estoque || 0) + q : op === 'saida' ? (p.estoque || 0) - q : q;
    await DB.upd('produtos', p.id, { estoque: novo });
    toast(`Estoque atualizado: ${novo}.`);
    m.close();
  };
}

export const produtos = listaView({
  col: 'produtos', titulo: 'Produtos', singular: 'produto', Singular: 'Produto', plural: 'produtos', icone: 'box-open',
  desc: 'Peças, acessórios e itens de revenda com controle de estoque.', busca: 'Buscar por nome ou código de barras',
  padrao: { categoria: 'Geral', unidade: 'UN', estoque: 0, estoque_minimo: 2 },
  campos: () => [
    { name: 'nome', label: 'Nome do produto', required: true, full: true },
    { name: 'codigo_barras', label: 'Código de barras' },
    { name: 'categoria', label: 'Categoria', list: 'dl-cat' },
    { name: 'preco_custo', label: 'Preço de custo', type: 'money' },
    { name: 'preco_venda', label: 'Preço de venda', type: 'money', required: true },
    { name: 'estoque', label: 'Estoque atual', type: 'number' },
    { name: 'estoque_minimo', label: 'Estoque mínimo', type: 'number' },
    { name: 'unidade', label: 'Unidade', type: 'select', options: ['UN', 'PC', 'CX', 'KIT', 'M', 'KG'] },
  ],
  cols: [
    { t: 'Produto', v: (p) => `<div class="cell-main">${esc(p.nome)}</div><div class="cell-sub">${esc(p.categoria || 'Geral')}${p.codigo_barras ? ' · ' + esc(p.codigo_barras) : ''}</div>` },
    { t: 'Custo', cls: 'right mono hide-md', v: (p) => money(p.preco_custo) },
    { t: 'Venda', cls: 'right mono', v: (p) => `<strong>${money(p.preco_venda)}</strong>` },
    { t: 'Margem', cls: 'right hide-md', v: (p) => (p.preco_custo > 0 ? `${Math.round(((p.preco_venda - p.preco_custo) / p.preco_custo) * 100)}%` : '—') },
    { t: 'Estoque', cls: 'right', v: (p) => `<span class="badge ${p.estoque <= 0 ? 'b-err' : p.estoque <= (p.estoque_minimo || 0) ? 'b-warn' : 'b-ok'}">${p.estoque ?? 0} ${esc(p.unidade || 'UN')}</span>` },
  ],
  acoesExtra: (p) => `<button class="icon-btn" data-estoque="${p.id}" title="Ajustar estoque">${icon('arrows-up-down')}</button>`,
  onClick: (ev) => { const b = ev.target.closest('[data-estoque]'); if (b) ajustarEstoque(DB.get('produtos', b.dataset.estoque)); },
  resumo: (all) => all.length ? `<div class="grid g-3" style="margin-bottom:16px">
    <div class="card stat"><div class="ic t-info">${icon('boxes-stacked')}</div><div><small>Itens em estoque</small><strong>${all.reduce((s, p) => s + Math.max(0, p.estoque || 0), 0)}</strong></div></div>
    <div class="card stat"><div class="ic t-ok">${icon('sack-dollar')}</div><div><small>Valor em estoque (custo)</small><strong class="mono">${money(all.reduce((s, p) => s + Math.max(0, p.estoque || 0) * (p.preco_custo || 0), 0))}</strong></div></div>
    <div class="card stat"><div class="ic t-warn">${icon('triangle-exclamation')}</div><div><small>Abaixo do mínimo</small><strong>${all.filter((p) => (p.estoque || 0) <= (p.estoque_minimo || 0)).length}</strong></div></div></div>` : '',
});

export const servicos = listaView({
  col: 'servicos', titulo: 'Serviços', singular: 'serviço', Singular: 'Serviço', plural: 'serviços', icone: 'wrench',
  desc: 'Tabela de serviços e mão de obra.', busca: 'Buscar serviço',
  padrao: { categoria: 'Assistência' },
  campos: () => [
    { name: 'nome', label: 'Nome do serviço', required: true, full: true },
    { name: 'categoria', label: 'Categoria', list: 'dl-cat' },
    { name: 'preco', label: 'Preço', type: 'money', required: true },
    { name: 'descricao', label: 'Descrição', type: 'textarea', full: true },
  ],
  cols: [
    { t: 'Serviço', v: (s) => `<div class="cell-main">${esc(s.nome)}</div><div class="cell-sub">${esc(s.descricao || s.categoria || '')}</div>` },
    { t: 'Categoria', cls: 'hide-md', v: (s) => esc(s.categoria || '—') },
    { t: 'Preço', cls: 'right mono', v: (s) => `<strong>${money(s.preco)}</strong>` },
  ],
});

// Datalist de categorias (preenchido sob demanda quando um modal abre)
document.addEventListener('focusin', (e) => {
  if (e.target.getAttribute?.('list') !== 'dl-cat') return;
  let dl = document.getElementById('dl-cat');
  if (!dl) { dl = document.createElement('datalist'); dl.id = 'dl-cat'; document.body.appendChild(dl); }
  dl.innerHTML = [...new Set([...categorias('produtos'), ...categorias('servicos')])].map((c) => `<option value="${esc(c)}">`).join('');
});
