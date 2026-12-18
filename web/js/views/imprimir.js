// Documentos (OS, orçamento, comprovante de venda): impressão limpa em A4 e geração de PDF.
// O documento é montado numa página própria (iframe), sem o visual do sistema por trás.
import * as DB from '../db.js';
import { esc, money, fmtDate, fmtPhone, waLink, modal, toast, icon } from '../ui.js';
import { state, taxaAnalise, PRE_APROVACAO, CHECKLISTS, CHECKLIST_NOMES } from '../state.js';
import { totaisOS } from './os.js';
import { CSS, gerarPDF } from '../pdf.js';
export { gerarPDF };
import { tokenDoCliente, linkPortal } from '../portal-sync.js';
import { qrPNG } from '../qr.js';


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
/** PDF da OS pronto para anexar (usado também pela tela do WhatsApp). */
export async function pdfDaOS(o) {
  const blob = await gerarPDF(docOS(o, await extrasOS(o)));
  return { blob, nome: nomeArquivo(o), orc: PRE_APROVACAO.includes(o.status) };
}

const lerDataUrl = (blob) => new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = erro; r.readAsDataURL(blob); });

/** Envia o PDF da OS direto na conversa do WhatsApp do sistema. Devolve o id da conversa. */
export async function enviarPDFNoWhats(o, { ticketId, blob, legenda } = {}) {
  const W = await import('../whats.js');
  const cli = DB.get('clientes', o.clienteId) || {};
  const fone = cli.telefone || o.clienteTelefone;
  const pdf = blob ? { blob, nome: nomeArquivo(o), orc: PRE_APROVACAO.includes(o.status) } : await pdfDaOS(o);
  const id = ticketId || await W.conversaPorTelefone(fone, cli.nome || o.clienteNome);
  const caption = legenda ?? `${pdf.orc ? 'Orçamento' : 'Ordem de serviço'} #${o.numero} (${o.equipamento || 'equipamento'}).`;
  await W.enviarArquivo(id, { kind: 'attachment', dataUrl: await lerDataUrl(pdf.blob), mimeType: 'application/pdf', fileName: pdf.nome, caption });
  return id;
}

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
        ${fone ? `<button class="btn btn-ok" data-direto>${icon('paper-plane')} Enviar no WhatsApp</button>` : ''}
        ${waLink(fone) ? `<a class="btn" data-wa target="_blank" rel="noopener" href="${esc(waLink(fone, texto))}">${icon('comment')} WhatsApp</a>` : ''}`,
    });
    m.el.querySelector('[data-baixar]').onclick = () => baixar(blob, nome);
    m.el.querySelector('[data-direto]')?.addEventListener('click', async (ev) => {
      const b = ev.currentTarget; b.disabled = true; b.innerHTML = `${icon('spinner fa-spin')} Enviando…`;
      try {
        const id = await enviarPDFNoWhats(o, { blob, legenda: texto });
        m.close();
        toast('PDF enviado pelo WhatsApp.', 'ok', { label: 'Abrir conversa', run: () => import('../ui.js').then((u) => u.go(`/whatsapp/${id}`)) });
      } catch (e) { b.disabled = false; b.innerHTML = `${icon('paper-plane')} Enviar no WhatsApp`; toast(e.message || 'Não enviou.', 'err'); }
    });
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
