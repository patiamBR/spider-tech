import * as DB from '../db.js';
import { esc, money, fmtDate, fmtPhone } from '../ui.js';
import { state, taxaAnalise } from '../state.js';
import { totaisOS } from './os.js';

function cabecalho(titulo, sub) {
  const e = state.empresa || {};
  return `<div class="doc-head"><div class="emp"><img src="/img/spider-logo.svg" alt=""><div><h2>${esc(e.nome_fantasia || 'Patrick Fernando Tecnologia')}</h2>
    <div>${esc(e.razao_social || '')}${e.cnpj ? ' — CNPJ ' + esc(e.cnpj) : ''}</div>
    <div>${esc([e.endereco, e.cidade && `${e.cidade}/${e.uf || ''}`].filter(Boolean).join(' — '))}</div>
    <div>${esc([e.telefone && 'Tel. ' + fmtPhone(e.telefone), e.whatsapp && 'WhatsApp ' + fmtPhone(e.whatsapp), e.email].filter(Boolean).join(' · '))}</div></div></div>
    <div style="text-align:right"><h2>${esc(titulo)}</h2><div>${esc(sub)}</div></div></div>`;
}

function imprimir(html) {
  const area = document.getElementById('print');
  area.innerHTML = `<div class="doc">${html}</div>`;
  const imgs = [...area.querySelectorAll('img')];
  Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })))).then(() => {
    window.print();
    setTimeout(() => (area.innerHTML = ''), 500);
  });
}

export function imprimirOS(o) {
  const c = DB.get('clientes', o.clienteId) || {};
  const t = totaisOS(o);
  const e = state.empresa || {};
  const itens = o.itens || [];
  imprimir(`${cabecalho(`Ordem de Serviço #${o.numero}`, `Entrada: ${fmtDate(o.data_inicial)} · Status: ${o.status}`)}
    <h4>Cliente</h4><table><tr><td><b>Nome:</b> ${esc(o.clienteNome)}</td><td><b>Telefone:</b> ${esc(fmtPhone(c.telefone || o.clienteTelefone))}</td></tr>
    <tr><td><b>CPF/CNPJ:</b> ${esc(c.documento || '—')}</td><td><b>Endereço:</b> ${esc([c.rua, c.numero, c.bairro, c.cidade].filter(Boolean).join(', ') || '—')}</td></tr></table>
    <h4>Equipamento</h4><table><tr><td><b>Equipamento:</b> ${esc(o.equipamento)}</td><td><b>Marca/modelo:</b> ${esc(o.marcaModelo || '—')}</td></tr>
    <tr><td><b>Série/IMEI:</b> ${esc(o.serial || '—')}</td><td><b>Acessórios:</b> ${esc(o.acessorios || '—')}</td></tr></table>
    <h4>Defeito relatado</h4><div class="box">${esc(o.defeito || '')}</div>
    ${o.laudo ? `<h4>Laudo técnico</h4><div class="box">${esc(o.laudo)}</div>` : ''}
    ${itens.length ? `<h4>Produtos e serviços</h4><table><tr><th>Item</th><th>Qtd</th><th>Unitário</th><th>Subtotal</th></tr>
      ${itens.map((i) => `<tr><td>${esc(i.nome)}</td><td>${i.qtd}</td><td>${money(i.preco)}</td><td>${money(i.qtd * i.preco)}</td></tr>`).join('')}
      ${o.desconto ? `<tr><td colspan="3" style="text-align:right">Desconto</td><td>- ${money(o.desconto)}</td></tr>` : ''}
      <tr><td colspan="3" style="text-align:right"><b>Total</b></td><td><b>${money(t.total)}</b></td></tr></table>` : ''}
    ${taxaAnalise() > 0 ? `<h4>Taxa de análise</h4><div class="box">A análise técnica e o orçamento têm custo de <b>${money(taxaAnalise())}</b>, cobrado somente se o cliente não aprovar a execução do serviço.</div>` : ''}
    <h4>Garantia (${o.garantia_dias || 0} dias)</h4><div class="box">${esc(e.termo_garantia || '')}</div>
    <div class="sign"><div>${esc(o.clienteNome)}</div><div>${esc(e.nome_fantasia || 'Patrick Fernando Tecnologia')}</div></div>`);
}

export function imprimirVenda(v) {
  imprimir(`${cabecalho(`Comprovante de venda #${v.numero}`, `${fmtDate(v.data)} · ${v.forma_pagamento}`)}
    <h4>Cliente</h4><div class="box">${esc(v.clienteNome || 'Consumidor final')}</div>
    <h4>Itens</h4><table><tr><th>Produto</th><th>Qtd</th><th>Unitário</th><th>Subtotal</th></tr>
    ${(v.itens || []).map((i) => `<tr><td>${esc(i.nome)}</td><td>${i.qtd}</td><td>${money(i.preco)}</td><td>${money(i.qtd * i.preco)}</td></tr>`).join('')}
    ${v.desconto ? `<tr><td colspan="3" style="text-align:right">Desconto</td><td>- ${money(v.desconto)}</td></tr>` : ''}
    <tr><td colspan="3" style="text-align:right"><b>Total</b></td><td><b>${money(v.total)}</b></td></tr></table>
    <p style="margin-top:24px;text-align:center">Obrigado pela preferência!</p>`);
}
