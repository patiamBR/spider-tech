// Configurações do WhatsApp da loja: estado da conexão, número conectado, QR Code / código de
// pareamento, reiniciar, sincronizar e desconectar. Também abre as mensagens prontas e avisos.
import { esc, icon, fmtPhone, toast, modal, confirmar } from '../ui.js';
import * as W from '../whats.js';

export const fmtNumero = (tel) => {
  const d = String(tel || '');
  if (!d) return '';
  return d.startsWith('55') && d.length >= 12 ? `+55 ${fmtPhone(d.slice(2))}` : `+${d}`;
};

/** Selo curto: bolinha + estado + número (usado no topo da tela do WhatsApp e em Configurações). */
export function seloEstado(s) {
  const r = W.resumoEstado(s);
  return `<span class="wa-selo ${r.cor}"><i></i><b>${esc(r.rotulo)}</b>${r.ok && r.tel ? `<span>${esc(fmtNumero(r.tel))}</span>` : ''}</span>`;
}

export function abrirConexao() {
  let timer = null;
  let ocupado = false;
  let codigo = null; // código de pareamento: o status seguinte nem sempre o traz
  const m = modal({
    title: 'WhatsApp da loja',
    body: `<div id="cxCorpo" class="wa-cx">${icon('spinner fa-spin')} Consultando a conexão…</div>`,
    foot: `<button class="btn" id="cxMsgs">${icon('bolt')} Mensagens e avisos</button><span style="flex:1"></span><button class="btn btn-primary" data-close>Fechar</button>`,
  });
  const corpo = m.el.querySelector('#cxCorpo');
  const aberto = () => document.body.contains(m.el);
  m.el.querySelector('#cxMsgs').onclick = async () => {
    m.close();
    const { configurarWhats } = await import('./configuracoes.js');
    configurarWhats();
  };

  const acao = async (b, fn, ok) => {
    if (ocupado) return;
    ocupado = true;
    const txt = b.innerHTML;
    b.disabled = true; b.innerHTML = `${icon('spinner fa-spin')} ${b.textContent.trim()}`;
    try { await fn(); if (ok) toast(ok); }
    catch (e) { toast(e.status === 403 ? 'A conta do sistema no Morgana não tem permissão para isso.' : (e.message || 'Não deu certo.'), 'err'); }
    ocupado = false;
    if (aberto()) { b.disabled = false; b.innerHTML = txt; clearTimeout(timer); timer = setTimeout(ver, 1200); }
  };

  function desenhar(s) {
    const r = W.resumoEstado(s);
    const qr = typeof s?.qr === 'string' && s.qr.startsWith('data:image') ? s.qr : null;
    if (typeof s?.pairingCode === 'string') codigo = s.pairingCode;
    if (r.ok) codigo = null;
    const pc = codigo;
    const quando = (v) => { const n = Number(v); const d = n ? new Date(n < 1e12 ? n * 1000 : n) : v ? new Date(v) : null; return d && !isNaN(d) ? d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''; };
    const desde = quando(s?.connected_at || s?.connectedAt || s?.info?.connected_at);
    const caiu = quando(s?.last_disconnect_at || s?.lastDisconnectAt);
    // Mantém o número digitado no pareamento entre as atualizações
    const telDigitado = corpo.querySelector('#cxTel')?.value || '';
    corpo.innerHTML = `
      <div class="wa-cx-estado ${r.cor}">
        <span class="wa-cx-ic">${icon(r.ok ? 'circle-check' : r.cor === 'warn' ? 'clock' : 'circle-xmark')}</span>
        <div><strong>${esc(r.rotulo)}</strong>
          ${r.tel ? `<span class="wa-cx-num">${icon('mobile-screen')} ${esc(fmtNumero(r.tel))}</span>` : ''}
          ${r.ok && desde ? `<small>Conectado desde ${esc(desde)}</small>` : ''}
          ${!r.ok && caiu ? `<small>Caiu em ${esc(caiu)}</small>` : ''}
          ${s?.message ? `<small>${esc(String(s.message))}</small>` : ''}</div>
      </div>
      ${r.ok ? `
        <h4 class="wa-cfg-h">${icon('rotate')} Sincronizar com o celular</h4>
        <p class="muted wa-cfg-p">O histórico chega sozinho. Use se alguma conversa, contato ou conversa fixada/arquivada não estiver igual ao celular.</p>
        <div class="wa-cx-botoes"><button class="btn btn-sm" data-a="sync">${icon('comments')} Conversas e mensagens</button><button class="btn btn-sm" data-a="contatos">${icon('address-book')} Contatos, fixadas e arquivadas</button></div>` : `
        <div class="wa-cx-qr">${qr ? `<img src="${qr}" alt="QR Code do WhatsApp">` : `<div class="wa-cx-qr-vazio">${icon('qrcode')}<span>${r.st === 'CONNECTING' ? 'Conectando…' : 'Toque em “Gerar QR Code”'}</span></div>`}
          <ol class="muted wa-qr-passos"><li>No celular da loja, abra o WhatsApp.</li><li>Toque em <b>⋮ › Aparelhos conectados › Conectar um aparelho</b>.</li><li>Aponte a câmera para o código.</li></ol></div>
        <div class="wa-cx-botoes"><button class="btn btn-primary btn-sm" data-a="qr">${icon('qrcode')} ${qr ? 'Gerar outro QR Code' : 'Gerar QR Code'}</button></div>
        <h4 class="wa-cfg-h">${icon('keyboard')} Ou conectar com código</h4>
        <p class="muted wa-cfg-p">No celular: Aparelhos conectados › Conectar um aparelho › <b>Conectar com número de telefone</b>.</p>
        <div class="wa-cx-par"><input id="cxTel" inputmode="tel" placeholder="(67) 99999-9999" value="${esc(telDigitado)}"><button class="btn btn-sm" data-a="codigo">Gerar código</button></div>
        ${pc ? `<div class="wa-cx-codigo">${esc(pc)}</div>` : ''}`}
      <h4 class="wa-cfg-h">${icon('screwdriver-wrench')} Conexão</h4>
      <div class="wa-cx-botoes"><button class="btn btn-sm" data-a="reiniciar">${icon('power-off')} Reiniciar conexão</button>
        ${r.ok ? `<button class="btn btn-sm btn-danger" data-a="sair">${icon('link-slash')} Desconectar número</button>` : ''}</div>`;
  }

  async function ver() {
    if (!aberto()) return;
    const s = await W.atualizarEstado();
    if (!aberto()) return;
    if (!ocupado) desenhar(s);
    const r = W.resumoEstado(s);
    clearTimeout(timer);
    timer = setTimeout(ver, r.ok ? 30000 : 4000);
  }

  corpo.onclick = async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'qr') acao(b, W.novoQr);
    if (a === 'sync') acao(b, W.sincronizarConversas, 'Conversas em sincronização. Podem levar alguns minutos.');
    if (a === 'contatos') acao(b, W.sincronizarContatos, 'Contatos, fixadas e arquivadas atualizados.');
    if (a === 'reiniciar') {
      if (await confirmar('Reiniciar a conexão? O WhatsApp fica fora por alguns segundos.', { ok: 'Reiniciar', danger: false })) acao(b, W.reiniciarWhats, 'Conexão reiniciando…');
    }
    if (a === 'sair') {
      if (await confirmar('Desconectar o número da loja? Ninguém consegue atender pelo sistema até conectar de novo pelo QR Code.', { ok: 'Desconectar' })) acao(b, W.desconectarWhats, 'Número desconectado.');
    }
    if (a === 'codigo') {
      let d = corpo.querySelector('#cxTel').value.replace(/\D/g, '');
      if (d.length === 10 || d.length === 11) d = '55' + d;
      if (d.length < 12) { toast('Informe o número da loja com DDD.', 'err'); return; }
      acao(b, async () => { const s = await W.codigoPareamento(d); if (s && typeof s === 'object') { W.publicarEstado(s); desenhar(s); } });
    }
  };
  ver();
}
