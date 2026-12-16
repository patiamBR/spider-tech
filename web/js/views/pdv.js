import * as DB from '../db.js';
import { esc, icon, norm, money, num, today, toast, empty } from '../ui.js';
import { FORMAS_PGTO, state } from '../state.js';
import { autocomplete, clientesOrdenados, clienteSub } from './common.js';
import { imprimirVenda } from './imprimir.js';

let el, q = '', carrinho = [], cliente = null, desconto = 0, forma = 'Pix';

function drawProdutos() {
  const qq = norm(q.trim());
  const list = DB.all('produtos').filter((p) => !qq || norm(`${p.nome} ${p.codigo_barras}`).includes(qq) || p.codigo_barras === q.trim())
    .sort((a, b) => a.nome.localeCompare(b.nome)).slice(0, 60);
  el.querySelector('#prods').innerHTML = list.length ? `<div class="prod-grid">${list.map((p) => {
    const noCarr = carrinho.find((c) => c.id === p.id)?.qtd || 0;
    const disp = (p.estoque || 0) - noCarr;
    return `<button class="prod-tile" data-id="${p.id}" ${disp <= 0 ? 'disabled' : ''}><strong>${esc(p.nome)}</strong><span class="price">${money(p.preco_venda)}</span><small class="muted">${disp > 0 ? `${disp} em estoque` : 'Sem estoque'}</small></button>`;
  }).join('')}</div>` : empty(DB.all('produtos').length ? 'Nenhum produto encontrado.' : 'Cadastre produtos para vender no PDV.', 'box-open');
}

function drawCarrinho() {
  const sub = carrinho.reduce((s, i) => s + i.qtd * i.preco, 0);
  const total = Math.max(0, sub - desconto);
  el.querySelector('#cart').innerHTML = `
    <div class="card-head"><h3>${icon('cart-shopping')} Venda atual</h3>${carrinho.length ? `<button class="btn btn-sm btn-ghost" id="limpar">Limpar</button>` : ''}</div>
    <div style="padding:14px 18px;border-bottom:1px solid var(--line)"><div class="ac"><input id="cli" placeholder="Cliente (opcional — consumidor final)" value="${esc(cliente?.nome || '')}" autocomplete="off"></div></div>
    ${carrinho.length ? carrinho.map((i, k) => `<div class="cart-item"><div><div class="cell-main">${esc(i.nome)}</div><div class="cell-sub mono">${money(i.preco)} un.</div></div>
      <div style="text-align:right"><div class="qty"><button data-dec="${k}">−</button><span>${i.qtd}</span><button data-inc="${k}">+</button></div><div class="mono" style="margin-top:4px;font-weight:700">${money(i.qtd * i.preco)}</div></div></div>`).join('')
      : empty('Clique nos produtos para adicionar.', 'basket-shopping')}
    <div class="totals">
      <div><span>Subtotal</span><span class="mono">${money(sub)}</span></div>
      <div><span>Desconto</span><div class="input-prefix" style="width:130px"><span>R$</span><input id="desc" inputmode="decimal" value="${desconto ? String(desconto).replace('.', ',') : ''}" placeholder="0,00" style="padding:6px"></div></div>
      <div><span>Pagamento</span><select id="forma" style="width:170px;padding:6px 10px">${FORMAS_PGTO.map((f) => `<option ${f === forma ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
      <div class="grand"><span>Total</span><span class="mono">${money(total)}</span></div>
      <button class="btn btn-ok btn-block" id="fechar" ${carrinho.length ? '' : 'disabled'}>${icon('check')} Finalizar venda</button>
    </div>`;
  const cli = el.querySelector('#cli');
  autocomplete(cli, { source: clientesOrdenados, label: (c) => c.nome, sub: clienteSub, onPick: (c) => { cliente = c; cli.value = c.nome; } });
  cli.oninput = () => { if (cliente && cli.value !== cliente.nome) cliente = null; };
  el.querySelector('#desc').onchange = (e) => { desconto = Math.max(0, num(e.target.value)); drawCarrinho(); };
  el.querySelector('#forma').onchange = (e) => { forma = e.target.value; };
  el.querySelector('#limpar')?.addEventListener('click', () => { carrinho = []; desconto = 0; drawCarrinho(); drawProdutos(); });
  el.querySelector('#fechar').onclick = finalizar;
}

async function finalizar() {
  const btn = el.querySelector('#fechar');
  btn.disabled = true;
  try {
    const sub = carrinho.reduce((s, i) => s + i.qtd * i.preco, 0);
    const total = Math.max(0, sub - desconto);
    // Confere o estoque no servidor e grava tudo numa transação: duas vendas ao mesmo tempo não vendem o que acabou
    const vref = DB.doc(DB.collection(DB.db, 'vendas'));
    const cref = DB.doc(DB.db, 'config', 'contadores');
    let numero, venda;
    const montar = () => ({
      numero, clienteId: cliente?.id || null, clienteNome: cliente?.nome || 'Consumidor final', usuario: state.user.nome,
      forma_pagamento: forma, itens: carrinho.map(({ id, nome, qtd, preco }) => ({ refId: id, nome, qtd, preco })),
      subtotal: sub, desconto, total, data: today(), criadoEm: DB.serverTimestamp(), atualizadoEm: DB.serverTimestamp(),
    });
    await DB.tx(async (t) => {
      const refs = carrinho.map((i) => DB.doc(DB.db, 'produtos', i.id));
      const cont = await t.get(cref);
      const snaps = await Promise.all(refs.map((r) => t.get(r)));
      numero = ((cont.exists() && cont.data().vendas) || 0) + 1;
      venda = montar();
      t.set(cref, { vendas: numero }, { merge: true });
      snaps.forEach((s, k) => {
        const i = carrinho[k];
        const tem = s.exists() ? Number(s.data().estoque) || 0 : 0;
        if (tem < i.qtd) throw Object.assign(new Error(`Estoque insuficiente de “${i.nome}”: restam ${tem}.`), { estoque: true });
      });
      t.set(vref, venda);
      refs.forEach((r, k) => t.update(r, { estoque: DB.increment(-carrinho[k].qtd), atualizadoEm: DB.serverTimestamp() }));
      t.set(DB.doc(DB.collection(DB.db, 'financeiro')), {
        tipo: 'Receita', descricao: `Venda PDV #${numero}${cliente ? ' — ' + cliente.nome : ''}`, categoria: 'Vendas', valor: total,
        data_vencimento: today(), data_pagamento: today(), status: 'Pago', forma_pagamento: forma, clienteId: cliente?.id || null, vendaId: vref.id,
        criadoEm: DB.serverTimestamp(), atualizadoEm: DB.serverTimestamp(),
      });
    });
    toast(`Venda #${numero} finalizada — ${money(total)}.`, 'ok', { label: 'Imprimir', run: () => imprimirVenda({ ...venda }) });
    carrinho = []; desconto = 0; cliente = null;
    drawCarrinho(); drawProdutos();
  } catch (e) { console.error(e); toast(e.estoque ? e.message : 'Não foi possível finalizar a venda.', 'err'); btn.disabled = false; }
}

export default {
  title: 'PDV',
  mount(e) {
    el = e;
    el.innerHTML = `<div class="page-head"><div><h1>Ponto de venda</h1><p>Venda de balcão com baixa automática no estoque.</p></div></div>
      <div class="pdv"><div class="card"><div class="toolbar"><div class="search">${icon('barcode')}<input id="q" placeholder="Buscar produto ou ler código de barras" value="${esc(q)}" autofocus></div></div><div id="prods"></div></div>
      <div class="card cart" id="cart"></div></div>`;
    const qi = el.querySelector('#q');
    qi.oninput = () => { q = qi.value; drawProdutos(); };
    qi.onkeydown = (ev) => {
      if (ev.key !== 'Enter') return;
      const p = DB.all('produtos').find((x) => x.codigo_barras && x.codigo_barras === qi.value.trim());
      if (p) { add(p); qi.value = ''; q = ''; drawProdutos(); }
    };
    el.querySelector('#prods').onclick = (ev) => { const b = ev.target.closest('[data-id]'); if (b) add(DB.get('produtos', b.dataset.id)); };
    el.querySelector('#cart').addEventListener('click', (ev) => {
      const inc = ev.target.closest('[data-inc]'), dec = ev.target.closest('[data-dec]');
      if (inc) { const i = carrinho[inc.dataset.inc]; const p = DB.get('produtos', i.id); if (i.qtd < (p?.estoque || 0)) i.qtd++; else toast('Sem estoque suficiente.', 'err'); }
      else if (dec) { const k = Number(dec.dataset.dec); carrinho[k].qtd--; if (carrinho[k].qtd <= 0) carrinho.splice(k, 1); }
      else return;
      drawCarrinho(); drawProdutos();
    });
    drawProdutos(); drawCarrinho();
  },
  refresh(name) { if (name === 'produtos') drawProdutos(); },
};

function add(p) {
  if (!p) return;
  const it = carrinho.find((c) => c.id === p.id);
  if ((it?.qtd || 0) >= (p.estoque || 0)) { toast('Sem estoque suficiente.', 'err'); return; }
  if (it) it.qtd++; else carrinho.push({ id: p.id, nome: p.nome, preco: p.preco_venda || 0, qtd: 1 });
  drawCarrinho(); drawProdutos();
}
