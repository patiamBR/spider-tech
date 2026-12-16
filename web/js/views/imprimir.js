// Documentos (OS, orçamento, comprovante de venda): impressão limpa em A4 e geração de PDF.
// O documento é montado numa página própria (iframe), sem o visual do sistema por trás.
import * as DB from '../db.js';
import { esc, money, fmtDate, fmtPhone, waLink, modal, toast, icon } from '../ui.js';
import { state, taxaAnalise, PRE_APROVACAO, CHECKLISTS, CHECKLIST_NOMES } from '../state.js';
import { totaisOS } from './os.js';
import { tokenDoCliente, linkPortal } from '../portal-sync.js';
import { qrPNG } from '../qr.js';

const CSS = `
*{box-sizing:border-box}html,body{margin:0;background:#fff}
body{font-family:Inter,-apple-system,'Segoe UI',Arial,sans-serif;color:#1d2129;font-size:11.5px;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pg{width:190mm;margin:0 auto;padding:4mm 0}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:12px;border-bottom:3px solid #c8223a}
.emp{display:flex;gap:12px;align-items:center}.emp img{width:46px;height:54px;object-fit:contain}
.emp h1{font-size:17px;margin:0 0 2px;letter-spacing:-.02em;color:#1d2129}.emp > div > div{color:#5b616b;font-size:10.5px}
.num{text-align:right}.num .tag{display:inline-block;background:#c8223a;color:#fff;font-weight:700;font-size:10px;letter-spacing:.08em;text-transform:uppercase;padding:3px 9px;border-radius:99px}
.num h2{font-size:22px;margin:6px 0 2px;letter-spacing:-.02em}.num div{color:#5b616b;font-size:10.5px}
h3{font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;color:#c8223a;margin:16px 0 6px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;background:#f4f5f7;border-radius:10px;padding:10px 12px}
.grid b{color:#5b616b;font-weight:600;display:inline-block;min-width:80px}
.box{background:#f4f5f7;border-radius:10px;padding:10px 12px;white-space:pre-wrap}
table{width:100%;border-collapse:collapse}th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:#5b616b;border-bottom:1.5px solid #d9dce1;padding:6px 8px}
td{padding:7px 8px;border-bottom:1px solid #eceef1}td.r,th.r{text-align:right;white-space:nowrap}
.tot{margin-left:auto;width:62mm;margin-top:8px}.tot div{display:flex;justify-content:space-between;padding:3px 8px}
.tot .g{background:#1d2129;color:#fff;border-radius:8px;font-size:14px;font-weight:800;padding:8px 10px;margin-top:4px}
.aviso{border:1.5px solid #f0b429;background:#fff8e6;border-radius:10px;padding:9px 12px;margin-top:14px}
.leg{color:#5b616b;font-size:10px;white-space:pre-wrap}
.sign{display:flex;gap:40px;margin-top:46px}.sign div{flex:1;border-top:1px solid #1d2129;text-align:center;padding-top:5px;font-size:10.5px}
.qr{display:flex;gap:12px;align-items:center;margin-top:16px;padding:10px 12px;border:1px solid #e3e5e9;border-radius:10px}.qr img{width:84px;height:84px}.qr b{display:block;font-size:12px}.qr span{color:#5b616b;font-size:10.5px;word-break:break-all}
.sign img{height:54px;display:block;margin:0 auto -4px;object-fit:contain}
.ck{display:grid;grid-template-columns:1fr 1fr;gap:2px 18px;background:#f4f5f7;border-radius:10px;padding:8px 12px}.ck div{display:flex;justify-content:space-between;gap:8px;padding:2px 0;border-bottom:1px solid #e6e8ec}.ck b{font-size:10.5px}.ck .ok{color:#15803d}.ck .df{color:#b91c1c}.ck .nt{color:#8a909a;font-weight:400}
.foot{margin-top:18px;text-align:center;color:#8a909a;font-size:9.5px}
@page{size:A4;margin:10mm}
`;

const logo = () => `${location.origin}/img/spider-logo-512.png`;

function cabecalho(tag, titulo, sub) {
  const e = state.empresa || {};
  const nome = e.nome_fantasia || 'Patrick Fernando Tecnologia';
  const cnpj = /^[0.\/-]*0001-00$|^0+$/.test(e.cnpj || '') ? '' : e.cnpj; // ignora o CNPJ de exemplo
  return `<div class="top"><div class="emp"><img src="${logo()}" alt=""><div><h1>${esc(nome)}</h1>
    ${e.razao_social || cnpj ? `<div>${esc(e.razao_social || '')}${cnpj ? ' · CNPJ ' + esc(cnpj) : ''}</div>` : ''}
    <div>${esc([e.endereco, e.cidade && `${e.cidade}/${e.uf || ''}`].filter(Boolean).join(' — '))}</div>
    <div>${esc([e.telefone && fmtPhone(e.telefone), e.whatsapp && 'WhatsApp ' + fmtPhone(e.whatsapp), e.email].filter(Boolean).join(' · '))}</div></div></div>
    <div class="num"><span class="tag">${esc(tag)}</span><h2>${esc(titulo)}</h2><div>${esc(sub)}</div></div></div>`;
}

// Extras da OS: QR Code do acompanhamento e imagens das assinaturas
async function extrasOS(o) {
  const x = { qr: '', link: '', ass: {} };
  try { const t = await tokenDoCliente(o.clienteId); if (t) { x.link = linkPortal(t); x.qr = qrPNG(x.link); } } catch {}
  for (const [k, id] of Object.entries(o.assinaturas || {})) x.ass[k] = await DB.lerFoto(id).catch(() => '');
  return x;
}

function docOS(o, x = {}) {
  const c = DB.get('clientes', o.clienteId) || {};
  const t = totaisOS(o);
  const e = state.empresa || {};
  const itens = o.itens || [];
  const orc = PRE_APROVACAO.includes(o.status);
  const taxa = taxaAnalise();
  return `<div class="pg">
    ${cabecalho(orc ? 'Orçamento' : 'Ordem de serviço', `OS #${o.numero}`, `Entrada ${fmtDate(o.data_inicial)}${o.data_final ? ' · Previsão ' + fmtDate(o.data_final) : ''} · ${o.status}`)}
    <h3>Cliente</h3><div class="grid">
      <div><b>Nome</b> ${esc(o.clienteNome)}</div><div><b>Telefone</b> ${esc(fmtPhone(c.telefone || o.clienteTelefone) || '—')}</div>
      <div><b>CPF/CNPJ</b> ${esc(c.documento || '—')}</div><div><b>Endereço</b> ${esc([c.rua, c.numero, c.bairro, c.cidade].filter(Boolean).join(', ') || '—')}</div></div>
    <h3>Equipamento</h3><div class="grid">
      <div><b>Equipamento</b> ${esc(o.equipamento)}</div><div><b>Marca/modelo</b> ${esc(o.marcaModelo || '—')}</div>
      <div><b>Série/IMEI</b> ${esc(o.serial || '—')}</div><div><b>Acessórios</b> ${esc(o.acessorios || '—')}</div></div>
    <h3>Defeito relatado</h3><div class="box">${esc(o.defeito || '—')}</div>
    ${(() => { const c = o.checklist; const it = c && CHECKLISTS[c.tipo]; if (!it || !Object.keys(c.itens || {}).length) return ''; return `<h3>Checklist de testes — ${esc(CHECKLIST_NOMES[c.tipo])}</h3><div class="ck">${it.map((i) => { const v = c.itens[i]; return `<div><span>${esc(i)}</span><b class="${v === 'ok' ? 'ok' : v === 'defeito' ? 'df' : 'nt'}">${v === 'ok' ? '✓ OK' : v === 'defeito' ? '✗ Defeito' : 'Não testado'}</b></div>`; }).join('')}</div>`; })()}
    ${o.laudo ? `<h3>Laudo técnico</h3><div class="box">${esc(o.laudo)}</div>` : ''}
    ${itens.length ? `<h3>${orc ? 'Orçamento' : 'Produtos e serviços'}</h3><table><thead><tr><th>Descrição</th><th class="r">Qtd</th><th class="r">Unitário</th><th class="r">Subtotal</th></tr></thead><tbody>
      ${itens.map((i) => `<tr><td>${esc(i.nome)}<div class="leg">${i.tipo === 'produto' ? 'Peça / produto' : 'Serviço'}</div></td><td class="r">${i.qtd}</td><td class="r">${money(i.preco)}</td><td class="r">${money(i.qtd * i.preco)}</td></tr>`).join('')}
      </tbody></table><div class="tot"><div><span>Subtotal</span><span>${money(t.produtos + t.servicos)}</span></div>${o.desconto ? `<div><span>Desconto</span><span>− ${money(o.desconto)}</span></div>` : ''}<div class="g"><span>Total</span><span>${money(t.total)}</span></div></div>` : ''}
    ${orc && taxa > 0 ? `<div class="aviso"><b>Taxa de análise:</b> a análise técnica e o orçamento têm custo de <b>${money(taxa)}</b>, cobrado somente se o cliente não aprovar a execução do serviço.</div>` : ''}
    <h3>Garantia — ${o.garantia_dias || 0} dias</h3><div class="leg">${esc(e.termo_garantia || '')}</div>
    ${x.qr ? `<div class="qr"><img src="${x.qr}" alt=""><div><b>Acompanhe pelo celular</b><span>Aponte a câmera para o código ou acesse ${esc(x.link)}</span></div></div>` : ''}
    <div class="sign">${x.ass?.entrada ? `<div><img src="${x.ass.entrada}" alt="">${esc(o.clienteNome)} — na entrada</div>` : ''}${x.ass?.saida ? `<div><img src="${x.ass.saida}" alt="">${esc(o.clienteNome)} — na retirada</div>` : ''}${!x.ass?.entrada && !x.ass?.saida ? `<div>${esc(o.clienteNome)}</div>` : ''}<div>${esc(e.nome_fantasia || 'Patrick Fernando Tecnologia')}</div></div>
    <div class="foot">Documento gerado em ${new Date().toLocaleString('pt-BR')}</div></div>`;
}

function docVenda(v) {
  return `<div class="pg">${cabecalho('Comprovante', `Venda #${v.numero}`, `${fmtDate(v.data)} · ${v.forma_pagamento}`)}
    <h3>Cliente</h3><div class="box">${esc(v.clienteNome || 'Consumidor final')}</div>
    <h3>Itens</h3><table><thead><tr><th>Produto</th><th class="r">Qtd</th><th class="r">Unitário</th><th class="r">Subtotal</th></tr></thead><tbody>
    ${(v.itens || []).map((i) => `<tr><td>${esc(i.nome)}</td><td class="r">${i.qtd}</td><td class="r">${money(i.preco)}</td><td class="r">${money(i.qtd * i.preco)}</td></tr>`).join('')}</tbody></table>
    <div class="tot">${v.desconto ? `<div><span>Desconto</span><span>− ${money(v.desconto)}</span></div>` : ''}<div class="g"><span>Total</span><span>${money(v.total)}</span></div></div>
    <div class="foot">Obrigado pela preferência!</div></div>`;
}

const pagina = (corpo, titulo) => `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap" rel="stylesheet"><style>${CSS}</style></head><body>${corpo}</body></html>`;

// Carrega a página num iframe invisível e espera fontes e imagens.
function montar(html) {
  return new Promise((resolve) => {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:-10000px;top:0;width:820px;height:1160px;border:0';
    f.srcdoc = html;
    f.onload = async () => {
      const d = f.contentDocument;
      await Promise.all([...d.images].map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; }))));
      try { await d.fonts.ready; } catch { /* sem suporte */ }
      resolve(f);
    };
    document.body.appendChild(f);
  });
}

async function imprimir(corpo, titulo) {
  const f = await montar(pagina(corpo, titulo));
  f.contentWindow.focus();
  f.contentWindow.print();
  setTimeout(() => f.remove(), 60_000);
}

let libPDF;
function carregarPDF() {
  libPDF ||= new Promise((ok, err) => {
    const s = document.createElement('script');
    s.src = '/vendor/html2pdf.bundle.min.js';
    s.onload = () => ok(window.html2pdf); s.onerror = () => { libPDF = null; err(new Error('Sem conexão para gerar o PDF.')); };
    document.head.appendChild(s);
  });
  return libPDF;
}

// Mesmo estilo do documento, mas restrito a .pdoc (o PDF é montado dentro da página do sistema).
const CSS_PDF = CSS.replace(/@page\{[^}]*\}/g, '').replace(/(^|\})([^{}]+)\{/g, (m, fim, sel) =>
  `${fim}${sel.split(',').map((x) => { x = x.trim(); return x === '*' ? '.pdoc *' : /^(html|body)$/.test(x) ? '.pdoc' : `.pdoc ${x}`; }).join(',')}{`);

export async function gerarPDF(corpo) {
  const html2pdf = await carregarPDF();
  await document.fonts?.ready;
  return html2pdf().set({
    margin: [8, 0, 8, 0], image: { type: 'jpeg', quality: 0.95 },
    html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', windowWidth: 794, width: 794, scrollX: 0, scrollY: 0, x: 0, y: 0 },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }, pagebreak: { mode: ['css', 'legacy'] },
  }).from(`<div class="pdoc" style="width:794px;background:#fff"><style>${CSS_PDF}</style>${corpo}</div>`, 'string').outputPdf('blob');
}

const nomeArquivo = (o) => `${PRE_APROVACAO.includes(o.status) ? 'Orcamento' : 'OS'}-${o.numero}-${String(o.clienteNome || '').split(' ')[0].normalize('NFD').replace(/[^\w]/g, '')}.pdf`;

export const imprimirOS = async (o) => imprimir(docOS(o, await extrasOS(o)), `OS #${o.numero}`);
export const imprimirVenda = (v) => imprimir(docVenda(v), `Venda #${v.numero}`);

function baixar(blob, nome) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

// Gera o PDF da OS/orçamento e envia: no celular abre o compartilhamento (WhatsApp com o arquivo anexado);
// no computador baixa o PDF e abre a conversa do cliente para anexar.
export async function enviarPDFOS(o, botao) {
  const nome = nomeArquivo(o);
  const orc = PRE_APROVACAO.includes(o.status);
  const cli = DB.get('clientes', o.clienteId) || {};
  const fone = cli.telefone || o.clienteTelefone;
  const texto = `Olá, ${String(o.clienteNome || '').split(' ')[0]}! Segue em PDF ${orc ? 'o orçamento' : 'a ordem de serviço'} da OS #${o.numero} (${o.equipamento}).`;
  if (botao) { botao.disabled = true; botao.dataset.txt = botao.innerHTML; botao.innerHTML = `${icon('spinner fa-spin')} Gerando PDF…`; }
  try {
    const blob = await gerarPDF(docOS(o, await extrasOS(o)));
    const file = new File([blob], nome, { type: 'application/pdf' });
    const m = modal({
      title: `${orc ? 'Orçamento' : 'OS'} #${o.numero} em PDF`,
      body: `<p style="margin-top:0">O PDF está pronto (${Math.max(1, Math.round(blob.size / 1024))} KB).</p>
        <ul class="muted" style="padding-left:18px;margin:0">
          <li><b>No celular:</b> “Compartilhar” abre o WhatsApp com o arquivo já anexado.</li>
          <li><b>No computador:</b> baixe o PDF e anexe na conversa do cliente (botão WhatsApp).</li></ul>`,
      foot: `<button class="btn" data-baixar>${icon('download')} Baixar</button>
        ${navigator.canShare?.({ files: [file] }) ? `<button class="btn btn-primary" data-share>${icon('share-nodes')} Compartilhar</button>` : ''}
        ${waLink(fone) ? `<a class="btn btn-ok" data-wa target="_blank" rel="noopener" href="${esc(waLink(fone, texto))}">${icon('comment')} WhatsApp</a>` : ''}`,
    });
    m.el.querySelector('[data-baixar]').onclick = () => baixar(blob, nome);
    m.el.querySelector('[data-wa]')?.addEventListener('click', () => baixar(blob, nome));
    m.el.querySelector('[data-share]')?.addEventListener('click', async () => {
      try { await navigator.share({ files: [file], title: nome, text: texto }); m.close(); }
      catch (e) { if (e.name !== 'AbortError') toast('Não foi possível compartilhar. Use “Baixar”.', 'err'); }
    });
  } catch (e) {
    console.error(e);
    toast(e.message || 'Não foi possível gerar o PDF.', 'err');
  } finally {
    if (botao) { botao.disabled = false; botao.innerHTML = botao.dataset.txt; }
  }
}
