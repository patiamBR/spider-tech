// Configurações do WhatsApp da loja, em abas:
//  Conexão (estado, número, QR/código, sincronização, saúde do número, reiniciar/desconectar)
//  Perfil (nome, recado e foto no WhatsApp + dados comerciais)
//  Respostas automáticas do Morgana (saudação, fora do horário, ausência, palavra-chave, avaliação…)
//  Mensagens do sistema (assinatura, mensagens prontas, avisos de status da OS)
//  Preferências deste aparelho (som, notificações, Enter, grupos, painel do cliente)
import * as DB from '../db.js';
import { esc, icon, fmtPhone, toast, modal, confirmar } from '../ui.js';
import { isAdmin } from '../state.js';
import * as W from '../whats.js';
import { MODELOS_PADRAO, AVISOS_PADRAO, VARIAVEIS } from '../whats-modelos.js';

export const fmtNumero = (tel) => {
  const d = String(tel || '');
  if (!d) return '';
  return d.startsWith('55') && d.length >= 12 ? `+55 ${fmtPhone(d.slice(2))}` : `+${d}`;
};

/** Selo curto: bolinha + estado + número (topo da tela do WhatsApp e Configurações). */
export function seloEstado(s) {
  const r = W.resumoEstado(s);
  return `<span class="wa-selo ${r.cor}"><i></i><b>${esc(r.rotulo)}</b>${r.ok && r.tel ? `<span>${esc(fmtNumero(r.tel))}</span>` : ''}</span>`;
}

const ABAS = [
  ['conexao', 'signal', 'Conexão'],
  ['perfil', 'store', 'Perfil'],
  ['automaticas', 'robot', 'Respostas automáticas'],
  ['sistema', 'bolt', 'Mensagens do sistema'],
  ['preferencias', 'sliders', 'Preferências'],
];

const erroAmigavel = (e) => (e?.status === 403 ? 'Sem permissão no Morgana para isso (recurso não liberado para a loja).' : e?.message || 'Não deu certo.');
const quando = (v) => {
  if (!v) return '';
  const n = Number(v);
  const d = Number.isFinite(n) && n > 0 ? new Date(n < 1e12 ? n * 1000 : n) : new Date(v);
  return isNaN(d) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
};
const lerDataUrl = (blob) => new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = erro; r.readAsDataURL(blob); });

// Foto quadrada 640×640 em JPEG (o WhatsApp recorta em quadrado)
async function fotoQuadrada(file) {
  const img = await createImageBitmap(file);
  const lado = Math.min(img.width, img.height);
  const c = document.createElement('canvas');
  c.width = c.height = 640;
  c.getContext('2d').drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, 640, 640);
  return c.toDataURL('image/jpeg', 0.86);
}

export const abrirConexao = () => abrirConfigWhats('conexao');

export function abrirConfigWhats(abaInicial = 'conexao') {
  let aba = abaInicial;
  let limpar = () => {};
  const m = modal({
    title: 'Configurações do WhatsApp',
    size: 'lg',
    body: `<nav class="wa-cx-abas">${ABAS.map(([k, ic, t]) => `<button data-aba="${k}">${icon(ic)}<span>${t}</span></button>`).join('')}</nav><div id="cxAba" class="wa-cx"></div>`,
  });
  const box = m.el.querySelector('#cxAba');
  const aberto = () => document.body.contains(m.el);
  const ir = (k) => {
    limpar(); limpar = () => {};
    aba = k;
    m.el.querySelectorAll('[data-aba]').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === k));
    box.innerHTML = `<div class="wa-cx-carregando">${icon('spinner fa-spin')} Carregando…</div>`;
    box.onclick = null; box.onchange = null; box.oninput = null;
    const fn = { conexao: abaConexao, perfil: abaPerfil, automaticas: abaAutomaticas, sistema: abaSistema, preferencias: abaPreferencias }[k];
    const r = fn(box, aberto);
    if (typeof r === 'function') limpar = r;
  };
  m.el.querySelector('.wa-cx-abas').onclick = (e) => { const b = e.target.closest('[data-aba]'); if (b && b.dataset.aba !== aba) ir(b.dataset.aba); };
  // Para timers ao fechar
  const obs = new MutationObserver(() => { if (!aberto()) { limpar(); obs.disconnect(); } });
  obs.observe(document.body, { childList: true });
  ir(aba);
}

// Botão ocupado durante a ação
async function comBotao(b, fn, ok) {
  if (b.disabled) return false;
  const txt = b.innerHTML;
  b.disabled = true; b.innerHTML = `${icon('spinner fa-spin')} ${esc(b.textContent.trim())}`;
  try { await fn(); if (ok) toast(ok); return true; }
  catch (e) { toast(erroAmigavel(e), 'err'); return false; }
  finally { if (document.body.contains(b)) { b.disabled = false; b.innerHTML = txt; } }
}

// ======================= Conexão =======================
function abaConexao(box, aberto) {
  let timer = null, codigo = null, ocupado = false;
  let saude = null, sync = null;

  function desenhar(s) {
    const r = W.resumoEstado(s);
    const qr = typeof s?.qr === 'string' && s.qr.startsWith('data:image') ? s.qr : null;
    if (typeof s?.pairingCode === 'string') codigo = s.pairingCode;
    if (r.ok) codigo = null;
    const h = saude || {};
    const desde = quando(s?.connected_at || s?.connectedAt || h.connection?.lastConnectedAt);
    const caiu = quando(s?.last_disconnect_at || h.connection?.lastDisconnectAt);
    const telDigitado = box.querySelector('#cxTel')?.value || '';
    const numDigitado = box.querySelector('#cxVer')?.value || '';
    const pct = sync && Number(sync.total) > 0 ? Math.min(100, Math.round((Number(sync.processed) / Number(sync.total)) * 100)) : null;
    const etapa = { aquecimento_1: 'Aquecimento (1ª semana)', aquecimento_2: 'Aquecimento (2ª semana)', aquecimento_3: 'Aquecimento (3ª semana)', normal: 'Normal' }[h.warmup?.stage] || '';
    const barra = (usado, limite) => {
      const p = limite > 0 ? Math.min(100, Math.round((usado / limite) * 100)) : 0;
      return `<div class="wa-cx-uso"><div style="width:${p}%" class="${p >= 90 ? 'alto' : p >= 70 ? 'medio' : ''}"></div></div>`;
    };
    box.innerHTML = `
      <div class="wa-cx-estado ${r.cor}">
        <span class="wa-cx-ic">${icon(r.ok ? 'circle-check' : r.cor === 'warn' ? 'clock' : 'circle-xmark')}</span>
        <div><strong>${esc(r.rotulo)}</strong>
          ${r.tel ? `<span class="wa-cx-num">${icon('mobile-screen')} ${esc(fmtNumero(r.tel))}</span>` : ''}
          ${r.ok && desde ? `<small>Conectado desde ${esc(desde)}</small>` : ''}
          ${!r.ok && caiu ? `<small>Caiu em ${esc(caiu)}${h.connection?.lastDisconnectReason ? ` (${esc(h.connection.lastDisconnectReason)})` : ''}</small>` : ''}
          ${s?.message ? `<small>${esc(String(s.message))}</small>` : ''}</div>
      </div>
      ${h.banned ? `<div class="wa-cx-alerta err">${icon('ban')} O WhatsApp bloqueou este número${h.bannedAt ? ` em ${esc(quando(h.bannedAt))}` : ''}. ${esc(h.banReason || '')}</div>` : ''}
      ${h.circuit?.open ? `<div class="wa-cx-alerta warn">${icon('hand')} Envios pausados por segurança${h.circuit.until ? ` até ${esc(quando(h.circuit.until))}` : ''} — muitas falhas seguidas. ${esc(h.circuit.reason || '')}</div>` : ''}
      ${r.ok ? '' : `
        <div class="wa-cx-qr">${qr ? `<img src="${qr}" alt="QR Code do WhatsApp">` : `<div class="wa-cx-qr-vazio">${icon('qrcode')}<span>${r.st === 'CONNECTING' ? 'Conectando…' : 'Toque em “Gerar QR Code”'}</span></div>`}
          <ol class="muted wa-qr-passos"><li>No celular da loja, abra o WhatsApp.</li><li>Toque em <b>⋮ › Aparelhos conectados › Conectar um aparelho</b>.</li><li>Aponte a câmera para o código.</li></ol></div>
        <div class="wa-cx-botoes"><button class="btn btn-primary btn-sm" data-a="qr">${icon('qrcode')} ${qr ? 'Gerar outro QR Code' : 'Gerar QR Code'}</button></div>
        <h4 class="wa-cfg-h">${icon('keyboard')} Ou conectar com código</h4>
        <p class="muted wa-cfg-p">No celular: Aparelhos conectados › Conectar um aparelho › <b>Conectar com número de telefone</b>.</p>
        <div class="wa-cx-par"><input id="cxTel" inputmode="tel" placeholder="(67) 99999-9999" value="${esc(telDigitado)}"><button class="btn btn-sm" data-a="codigo">Gerar código</button></div>
        ${codigo ? `<div class="wa-cx-codigo">${esc(codigo)}</div>` : ''}`}
      ${r.ok ? `
        <h4 class="wa-cfg-h">${icon('rotate')} Sincronizar com o celular</h4>
        <p class="muted wa-cfg-p">O histórico chega sozinho. Use se alguma conversa, contato ou conversa fixada/arquivada não estiver igual ao celular.</p>
        <div class="wa-cx-botoes"><button class="btn btn-sm" data-a="sync">${icon('comments')} Conversas e mensagens</button><button class="btn btn-sm" data-a="contatos">${icon('address-book')} Contatos, fixadas e arquivadas</button></div>
        ${sync && (sync.running || pct !== null) ? `<div class="wa-cx-sync"><div class="wa-cx-uso"><div style="width:${pct ?? 5}%"></div></div><small>${pct !== null ? `${pct}%` : 'Iniciando…'}${sync.label ? ` · ${esc(sync.label)}` : ''}${!sync.running && pct === 100 ? ' · concluída' : ''}</small></div>` : ''}` : ''}
      ${h.limits ? `
        <h4 class="wa-cfg-h">${icon('heart-pulse')} Saúde do número</h4>
        <p class="muted wa-cfg-p">Limites de envio que protegem o número de bloqueio pelo WhatsApp${etapa ? ` · fase: <b>${esc(etapa)}</b>${h.warmup?.day ? ` (dia ${h.warmup.day} de ${h.warmup.totalDays})` : ''}` : ''}.</p>
        <div class="wa-cx-saude">
          ${[['Último minuto', h.sent?.lastMinute, h.limits.perMinute], ['Última hora', h.sent?.lastHour, h.limits.perHour], ['Hoje', h.sent?.lastDay, h.limits.perDay], ['Contatos novos hoje', h.sent?.newContactsToday, h.limits.newContactsPerDay]]
            .map(([t, u, l]) => `<div><span>${t}</span><b>${Number(u) || 0} <small>de ${Number(l) || 0}</small></b>${barra(Number(u) || 0, Number(l) || 0)}</div>`).join('')}
        </div>
        <p class="muted wa-cfg-p">Reconexões nas últimas 24 h: <b>${Number(h.connection?.reconnects24h) || 0}</b>${h.circuit ? ` · falhas recentes: <b>${Number(h.circuit.recentFailures) || 0}</b>` : ''}</p>` : ''}
      ${r.ok ? `
        <h4 class="wa-cfg-h">${icon('magnifying-glass')} Verificar se um número tem WhatsApp</h4>
        <div class="wa-cx-par"><input id="cxVer" inputmode="tel" placeholder="(67) 99999-9999" value="${esc(numDigitado)}"><button class="btn btn-sm" data-a="verificar">Verificar</button></div>
        <div id="cxVerRes"></div>` : ''}
      <h4 class="wa-cfg-h">${icon('screwdriver-wrench')} Conexão</h4>
      <div class="wa-cx-botoes"><button class="btn btn-sm" data-a="reiniciar">${icon('power-off')} Reiniciar conexão</button>
        ${r.ok ? `<button class="btn btn-sm btn-danger" data-a="sair">${icon('link-slash')} Desconectar número</button>` : ''}</div>`;
  }

  async function ver() {
    if (!aberto()) return;
    const [s, h, p] = await Promise.all([W.atualizarEstado(), W.saudeWhats().catch(() => null), W.progressoSync().catch(() => null)]);
    if (!aberto() || !box.querySelector || box.dataset.aba !== 'conexao') return;
    saude = h; sync = p && typeof p === 'object' ? (p.progress || p) : null;
    const digitando = document.activeElement?.tagName === 'INPUT' && box.contains(document.activeElement);
    if (!ocupado && !digitando) desenhar(s);
    const r = W.resumoEstado(s);
    clearTimeout(timer);
    timer = setTimeout(ver, r.ok ? (sync?.running ? 4000 : 30000) : 4000);
  }

  box.dataset.aba = 'conexao';
  box.onclick = async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    const depois = () => { clearTimeout(timer); timer = setTimeout(ver, 1200); };
    ocupado = true;
    if (a === 'qr') await comBotao(b, W.novoQr);
    if (a === 'sync') await comBotao(b, W.sincronizarConversas, 'Conversas em sincronização. Pode levar alguns minutos.');
    if (a === 'contatos') await comBotao(b, W.sincronizarContatos, 'Contatos, fixadas e arquivadas atualizados.');
    if (a === 'reiniciar' && await confirmar('Reiniciar a conexão? O WhatsApp fica fora por alguns segundos.', { ok: 'Reiniciar', danger: false })) await comBotao(b, W.reiniciarWhats, 'Conexão reiniciando…');
    if (a === 'sair' && await confirmar('Desconectar o número da loja? Ninguém consegue atender pelo sistema até conectar de novo pelo QR Code.', { ok: 'Desconectar' })) await comBotao(b, W.desconectarWhats, 'Número desconectado.');
    if (a === 'codigo') {
      let d = box.querySelector('#cxTel').value.replace(/\D/g, '');
      if (d.length === 10 || d.length === 11) d = '55' + d;
      if (d.length < 12) toast('Informe o número da loja com DDD.', 'err');
      else await comBotao(b, async () => { const s = await W.codigoPareamento(d); if (s && typeof s === 'object') { W.publicarEstado(s); if (typeof s.pairingCode === 'string') codigo = s.pairingCode; } });
    }
    if (a === 'verificar') {
      const res = box.querySelector('#cxVerRes');
      let d = box.querySelector('#cxVer').value.replace(/\D/g, '');
      if (d.length === 10 || d.length === 11) d = '55' + d;
      if (d.length < 12) { toast('Informe o número com DDD.', 'err'); ocupado = false; return; }
      await comBotao(b, async () => {
        const r = await W.verificarNumero(d);
        res.innerHTML = !r.checked ? `<p class="wa-cx-res warn">${icon('circle-question')} Não deu para consultar agora. ${esc(r.message || '')}</p>`
          : r.exists ? `<p class="wa-cx-res ok">${icon('circle-check')} Tem WhatsApp${r.jid ? ` (${esc(fmtNumero(String(r.jid).split('@')[0]))})` : ''}.</p>`
            : `<p class="wa-cx-res err">${icon('circle-xmark')} Este número não tem WhatsApp.</p>`;
      });
      ocupado = false;
      return;
    }
    ocupado = false;
    depois();
  };
  ver();
  return () => clearTimeout(timer);
}

// ======================= Perfil =======================
async function abaPerfil(box) {
  box.dataset.aba = 'perfil';
  let p;
  try { p = await W.lerPerfil(); } catch (e) { if (box.dataset.aba === 'perfil') box.innerHTML = `<p class="wa-cx-alerta err">${esc(erroAmigavel(e))}</p>`; return; }
  if (box.dataset.aba !== 'perfil') return;
  let foto = p.avatar_url || '';
  const pode = isAdmin();
  box.innerHTML = `
    <p class="muted wa-cfg-p">Nome, recado e foto aparecem para os clientes no WhatsApp. Os demais dados são usados nas respostas automáticas (variável <code>{horario}</code>) e no catálogo.</p>
    <div class="wa-cx-perfil">
      <label class="wa-cx-foto" title="Trocar foto">${foto ? `<img src="${esc(foto)}" alt="">` : icon('camera')}<input type="file" accept="image/*" id="pfFoto" hidden><span>${icon('camera')} Trocar</span></label>
      <div class="form-grid">
        <label class="field full"><span>Nome no WhatsApp <small class="muted" id="pfNomeN"></small></span><input name="business_name" maxlength="25" value="${esc(p.business_name || '')}"></label>
        <label class="field full"><span>Recado (aparece no perfil) <small class="muted" id="pfRecN"></small></span><input name="description" maxlength="139" value="${esc(p.description || '')}"></label>
      </div>
    </div>
    <div class="form-grid" style="margin-top:12px">
      <label class="field"><span>Categoria</span><input name="category" value="${esc(p.category || '')}" placeholder="Assistência técnica"></label>
      <label class="field"><span>Horário de atendimento</span><input name="hours" value="${esc(p.hours || '')}" placeholder="Seg a Sex • 08:00 às 18:00"></label>
      <label class="field full"><span>Endereço</span><input name="address" value="${esc(p.address || '')}"></label>
      <label class="field"><span>E-mail</span><input name="email" type="email" value="${esc(p.email || '')}"></label>
      <label class="field"><span>Site</span><input name="website" value="${esc(p.website || '')}" placeholder="https://patrickfernando.web.app"></label>
      <label class="field full"><span>Mensagem do link curto (wa.me)</span><input name="short_link_message" value="${esc(p.short_link_message || '')}"></label>
    </div>
    ${p.last_synced_at ? `<p class="muted wa-cfg-p" style="margin-top:10px">Salvo em ${esc(quando(p.last_synced_at))}.</p>` : ''}
    <div class="wa-cx-botoes wa-cx-rodape">
      <button class="btn" data-a="empresa" title="Copia nome, endereço, e-mail e telefone de Configurações › Dados da empresa">${icon('building')} Usar dados da empresa</button>
      <span style="flex:1"></span>
      <button class="btn" data-a="salvar" ${pode ? '' : 'disabled'}>${icon('check')} Salvar</button>
      <button class="btn btn-primary" data-a="aplicar" ${pode ? '' : 'disabled title="Somente administradores"'}>${icon('mobile-screen')} Salvar e aplicar no WhatsApp</button>
    </div>`;
  const contar = () => {
    box.querySelector('#pfNomeN').textContent = `${box.querySelector('[name=business_name]').value.length}/25`;
    box.querySelector('#pfRecN').textContent = `${box.querySelector('[name=description]').value.length}/139`;
  };
  contar();
  box.oninput = contar;
  box.querySelector('#pfFoto').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      foto = await fotoQuadrada(f);
      box.querySelector('.wa-cx-foto').firstChild.replaceWith(Object.assign(document.createElement('img'), { src: foto }));
    } catch { toast('Não consegui abrir esta imagem.', 'err'); }
  };
  const ler = () => {
    const d = {};
    box.querySelectorAll('[name]').forEach((i) => (d[i.name] = i.value.trim()));
    if (foto) d.avatar_url = foto;
    return d;
  };
  box.onclick = async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    if (b.dataset.a === 'empresa') {
      const emp = DB.get('config', 'empresa') || {};
      const set = (n, v) => { const i = box.querySelector(`[name=${n}]`); if (v && i) i.value = v; };
      set('business_name', String(emp.nome_fantasia || '').slice(0, 25));
      set('address', [emp.endereco, emp.cidade, emp.uf].filter(Boolean).join(' — '));
      set('email', emp.email);
      set('category', 'Assistência técnica');
      contar();
      return;
    }
    const d = ler();
    if (!d.business_name) { toast('Informe o nome.', 'err'); return; }
    if (b.dataset.a === 'salvar') comBotao(b, () => W.salvarPerfil(d), 'Perfil salvo.');
    if (b.dataset.a === 'aplicar') {
      comBotao(b, async () => {
        await W.salvarPerfil(d);
        try { await W.aplicarPerfilNoCelular(); }
        catch (err) { throw new Error(`Salvo no sistema, mas o WhatsApp não aceitou: ${erroAmigavel(err)}`); }
      }, 'Perfil aplicado no WhatsApp.');
    }
  };
}

// ======================= Respostas automáticas (Morgana) =======================
const GATILHOS = {
  greeting: ['Saudação', 'Quando o cliente escreve (uma vez a cada intervalo).'],
  out_of_hours: ['Fora do horário', 'Quando o cliente escreve fora do horário de atendimento.'],
  away: ['Ausência', 'Quando o cliente escreve enquanto a ausência estiver ligada (férias, feriado).'],
  keyword: ['Palavra-chave', 'Quando a mensagem do cliente contém uma das palavras.'],
  status: ['Status da conversa', 'Quando a conversa muda de etapa no Morgana.'],
  rating: ['Avaliação', 'Enquete de 1 a 5 estrelas ao finalizar o atendimento.'],
};
const VARS_AUTO = ['saudacao', 'primeiro_nome', 'nome', 'telefone', 'empresa', 'atendente', 'protocolo', 'horario', 'data', 'hora'];
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

async function abaAutomaticas(box) {
  box.dataset.aba = 'automaticas';
  let est;
  const carregar = async () => {
    try { est = await W.lerAutomaticas(); }
    catch (e) { if (box.dataset.aba === 'automaticas') box.innerHTML = `<p class="wa-cx-alerta err">${esc(erroAmigavel(e))}</p>`; return false; }
    return true;
  };
  if (!(await carregar()) || box.dataset.aba !== 'automaticas') return;
  const pode = isAdmin();

  const desenhar = () => {
    const cfg = est.settings || {};
    const regras = est.rules || [];
    const log = (est.log || []).slice(-8).reverse();
    box.innerHTML = `
      <label class="wa-cfg-check wa-cx-mestre"><input type="checkbox" id="auLig" ${cfg.enabled !== false ? 'checked' : ''} ${pode ? '' : 'disabled'}>
        <span><b>Respostas automáticas ligadas</b><small>Chave geral: desligada, nenhuma regra abaixo é enviada.</small></span></label>
      <div class="form-grid" style="margin:10px 0">
        <label class="field"><span>Máximo de respostas automáticas por cliente, por hora</span><input type="number" min="1" max="20" id="auMax" value="${Number(cfg.max_per_contact_hour) || 3}" ${pode ? '' : 'disabled'}></label>
      </div>
      <div class="wa-cx-regras">${regras.map((r) => `<div class="wa-cx-regra ${r.enabled ? '' : 'off'}">
          <label class="wa-cx-switch" title="${r.enabled ? 'Desligar' : 'Ligar'}"><input type="checkbox" data-lig="${r.id}" ${r.enabled ? 'checked' : ''} ${pode ? '' : 'disabled'}><i></i></label>
          <div class="wa-cx-regra-c"><b>${esc(r.name || GATILHOS[r.trigger]?.[0] || r.trigger)}</b>
            <small>${esc(GATILHOS[r.trigger]?.[0] || r.trigger)}${r.schedule ? ` · ${esc((r.schedule.days || []).map((d) => DIAS[d]).join(', '))} ${esc(r.schedule.start || '')}–${esc(r.schedule.end || '')}` : ''}${r.keywords?.length ? ` · ${esc(r.keywords.join(', '))}` : ''}</small>
            <span>${esc(String(r.messages?.[0] || r.question || '').slice(0, 140))}</span></div>
          <button class="icon-btn" data-ed="${r.id}" title="Editar">${icon('pen')}</button></div>`).join('') || '<p class="muted">Nenhuma regra.</p>'}</div>
      <div class="wa-cx-botoes"><button class="btn btn-sm" data-a="nova" ${pode ? '' : 'disabled'}>${icon('plus')} Nova resposta automática</button></div>
      ${log.length ? `<h4 class="wa-cfg-h">${icon('clock-rotate-left')} Últimos envios</h4><div class="wa-cx-log">${log.map((l) => `<div><time>${esc(quando(l.at))}</time><b>${esc(l.rule_name || '')}</b><span>${esc(l.contact_name || '')}</span><em class="${l.status === 'sent' || !l.status ? 'ok' : l.status === 'failed' || l.status === 'blocked' ? 'err' : ''}">${esc({ sent: 'enviada', sending: 'enviando', blocked: 'bloqueada', failed: 'falhou', cancelled: 'cancelada', skipped: 'pulada' }[l.status] || 'enviada')}${l.reason ? ` — ${esc(l.reason)}` : ''}</em></div>`).join('')}</div>` : ''}`;
  };
  desenhar();

  const salvarCfg = async (patch) => {
    try { est.settings = { ...est.settings, ...(await W.salvarAutoConfig(patch)) }; toast('Salvo.'); }
    catch (e) { toast(erroAmigavel(e), 'err'); desenhar(); }
  };
  box.onchange = async (e) => {
    if (e.target.id === 'auLig') salvarCfg({ enabled: e.target.checked });
    if (e.target.id === 'auMax') salvarCfg({ max_per_contact_hour: Math.max(1, Math.min(20, Number(e.target.value) || 3)) });
    const lig = e.target.closest('[data-lig]');
    if (lig) {
      const r = est.rules.find((x) => String(x.id) === lig.dataset.lig);
      try { Object.assign(r, await W.salvarRegra(r.id, { enabled: lig.checked })); desenhar(); }
      catch (err) { toast(erroAmigavel(err), 'err'); lig.checked = !lig.checked; }
    }
  };
  box.onclick = (e) => {
    const ed = e.target.closest('[data-ed]');
    if (ed) editarRegra(est.rules.find((x) => String(x.id) === ed.dataset.ed));
    if (e.target.closest('[data-a="nova"]')) editarRegra(null);
  };

  function editarRegra(r) {
    const nova = !r;
    const base = r || { name: '', trigger: 'keyword', enabled: true, messages: [''], cooldown_minutes: 60, delay_seconds: 2, schedule: null, keywords: [], match: 'contains' };
    const comHorario = (t) => ['greeting', 'out_of_hours', 'away', 'keyword'].includes(t);
    const sch = base.schedule || { days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00' };
    const mm = modal({
      title: nova ? 'Nova resposta automática' : `Editar: ${base.name || GATILHOS[base.trigger]?.[0]}`,
      size: 'lg',
      body: `<div class="form-grid">
        <label class="field"><span>Nome</span><input id="rgNome" value="${esc(base.name || '')}"></label>
        <label class="field"><span>Quando enviar</span><select id="rgGat" ${nova ? '' : 'disabled'}>${Object.entries(GATILHOS).filter(([k]) => nova ? ['greeting', 'out_of_hours', 'away', 'keyword'].includes(k) : true)
          .map(([k, [t]]) => `<option value="${k}" ${k === base.trigger ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <p class="muted full wa-cfg-p" id="rgDica"></p>
        <div class="field full" id="rgPalavras"><span>Palavras-chave (separe por vírgula)</span><input id="rgKw" value="${esc((base.keywords || []).join(', '))}" placeholder="orçamento, preço, valor">
          <label class="wa-cfg-check" style="margin-top:6px"><input type="checkbox" id="rgExata" ${base.match === 'exact' ? 'checked' : ''}> <span>Só quando a mensagem for exatamente a palavra</span></label></div>
        <div class="field full" id="rgHorario"><span id="rgHorTit">Horário</span>
          <div class="wa-cx-dias">${DIAS.map((d, i) => `<label><input type="checkbox" value="${i}" ${sch.days.includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>
          <div class="wa-cx-horas"><input type="time" id="rgIni" value="${esc(sch.start)}"> até <input type="time" id="rgFim" value="${esc(sch.end)}"></div>
          <label class="wa-cfg-check" id="rgSempreBox" style="margin-top:6px"><input type="checkbox" id="rgSempre" ${base.schedule ? '' : 'checked'}> <span>Vale a qualquer hora</span></label></div>
        <div class="field full"><span>Mensagem ${base.trigger === 'rating' ? '(antes da enquete)' : ''} — com mais de uma, o sistema sorteia</span><div id="rgMsgs"></div>
          <button type="button" class="btn btn-sm" id="rgMais" style="margin-top:6px">${icon('plus')} Outra versão</button>
          <p class="muted wa-cfg-p" style="margin-top:6px">Variáveis: ${VARS_AUTO.map((v) => `<code data-v="${v}">{${v}}</code>`).join(' ')}</p></div>
        ${base.trigger === 'rating' ? `<label class="field full"><span>Pergunta da enquete</span><input id="rgPerg" value="${esc(base.question || '')}"></label>
          <label class="field"><span>Agradecimento (nota boa)</span><input id="rgBom" value="${esc(base.thanks_good || '')}"></label>
          <label class="field"><span>Agradecimento (nota ruim)</span><input id="rgRuim" value="${esc(base.thanks_bad || '')}"></label>` : ''}
        <label class="field"><span>Não repetir para o mesmo cliente por (minutos)</span><input type="number" min="0" id="rgCool" value="${Number(base.cooldown_minutes) || 0}"></label>
        <label class="field"><span>Esperar antes de responder (segundos)</span><input type="number" min="0" max="120" id="rgDelay" value="${Number(base.delay_seconds) || 0}"></label>
        <label class="wa-cfg-check full"><input type="checkbox" id="rgLig" ${base.enabled ? 'checked' : ''}> <span><b>Ligada</b></span></label>
        <div class="field full wa-cx-teste"><span>Testar: enviar para</span><div class="wa-cx-par"><input id="rgTel" inputmode="tel" placeholder="(67) 99999-9999"><button type="button" class="btn btn-sm" id="rgTestar">${icon('paper-plane')} Enviar teste</button></div></div>
      </div>`,
      foot: `${nova ? '' : `<button class="btn btn-danger" id="rgApagar">${icon('trash')} Apagar</button>`}<span style="flex:1"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>${icon('check')} Salvar</button>`,
    });
    const $ = (s) => mm.el.querySelector(s);
    let msgs = [...(base.messages?.length ? base.messages : [''])];
    let foco = null;
    const desenharMsgs = () => {
      $('#rgMsgs').innerHTML = msgs.map((t, i) => `<div class="wa-cx-msg"><textarea rows="3" data-i="${i}">${esc(t)}</textarea>${msgs.length > 1 ? `<button type="button" class="icon-btn" data-rm="${i}" title="Remover">${icon('xmark')}</button>` : ''}</div>`).join('');
    };
    desenharMsgs();
    $('#rgMsgs').oninput = (e) => { if (e.target.dataset.i) msgs[e.target.dataset.i] = e.target.value; };
    $('#rgMsgs').onfocusin = (e) => { if (e.target.tagName === 'TEXTAREA') foco = e.target; };
    $('#rgMsgs').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { msgs.splice(Number(b.dataset.rm), 1); desenharMsgs(); } };
    $('#rgMais').onclick = () => { msgs.push(''); desenharMsgs(); mm.el.querySelector(`[data-i="${msgs.length - 1}"]`).focus(); };
    mm.el.querySelectorAll('[data-v]').forEach((c) => (c.onclick = () => {
      const ta = foco || mm.el.querySelector('#rgMsgs textarea');
      const a = ta.selectionStart ?? ta.value.length;
      ta.value = ta.value.slice(0, a) + `{${c.dataset.v}}` + ta.value.slice(ta.selectionEnd ?? a);
      msgs[ta.dataset.i] = ta.value; ta.focus();
    }));
    const ajustar = () => {
      const t = $('#rgGat').value;
      $('#rgDica').textContent = GATILHOS[t]?.[1] || '';
      $('#rgPalavras').style.display = t === 'keyword' ? '' : 'none';
      $('#rgHorario').style.display = comHorario(t) ? '' : 'none';
      $('#rgHorTit').textContent = t === 'out_of_hours' ? 'Horário de atendimento (fora dele, a mensagem é enviada)' : t === 'away' ? 'Período da ausência' : 'Só neste horário';
      $('#rgSempreBox').style.display = t === 'out_of_hours' ? 'none' : '';
      const sempre = t !== 'out_of_hours' && $('#rgSempre').checked;
      mm.el.querySelectorAll('.wa-cx-dias input, .wa-cx-horas input').forEach((i) => (i.disabled = sempre));
    };
    $('#rgGat').onchange = ajustar; $('#rgSempre').onchange = ajustar; ajustar();

    const montar = () => {
      const t = $('#rgGat').value;
      const out = {
        name: $('#rgNome').value.trim() || GATILHOS[t][0], trigger: t, enabled: $('#rgLig').checked,
        messages: msgs.map((x) => x.trim()).filter(Boolean),
        cooldown_minutes: Math.max(0, Number($('#rgCool').value) || 0), delay_seconds: Math.max(0, Math.min(120, Number($('#rgDelay').value) || 0)),
        schedule: comHorario(t) && (t === 'out_of_hours' || !$('#rgSempre').checked)
          ? { days: [...mm.el.querySelectorAll('.wa-cx-dias input:checked')].map((i) => Number(i.value)), start: $('#rgIni').value || '08:00', end: $('#rgFim').value || '18:00' } : null,
      };
      if (t === 'keyword') { out.keywords = $('#rgKw').value.split(',').map((x) => x.trim()).filter(Boolean); out.match = $('#rgExata').checked ? 'exact' : 'contains'; }
      if (t === 'rating') { out.question = $('#rgPerg').value.trim(); out.thanks_good = $('#rgBom').value.trim(); out.thanks_bad = $('#rgRuim').value.trim(); }
      if (!nova) for (const k of ['status', 'stages', 'labels']) if (base[k] !== undefined) out[k] = base[k];
      return out;
    };
    const validar = (o) => {
      if (!o.messages.length && o.trigger !== 'rating') return 'Escreva a mensagem.';
      if (o.trigger === 'keyword' && !o.keywords.length) return 'Informe ao menos uma palavra-chave.';
      if (o.schedule && !o.schedule.days.length) return 'Escolha ao menos um dia.';
      return '';
    };
    $('#rgTestar').onclick = (e) => {
      let d = $('#rgTel').value.replace(/\D/g, '');
      if (d.length === 10 || d.length === 11) d = '55' + d;
      const o = montar();
      const erro = validar(o) || (d.length < 12 ? 'Informe o número com DDD.' : '');
      if (erro) { toast(erro, 'err'); return; }
      comBotao(e.currentTarget, () => W.testarRegra({ ...base, ...o, id: base.id || 0 }, d), 'Teste enviado.');
    };
    $('#rgApagar')?.addEventListener('click', async () => {
      if (!(await confirmar(`Apagar a resposta automática “${base.name}”?`))) return;
      try { await W.apagarRegra(base.id); est.rules = est.rules.filter((x) => x.id !== base.id); mm.close(); desenhar(); toast('Apagada.'); }
      catch (err) { toast(erroAmigavel(err), 'err'); }
    });
    mm.el.querySelector('[data-ok]').onclick = (e) => {
      const o = montar();
      const erro = validar(o);
      if (erro) { toast(erro, 'err'); return; }
      comBotao(e.currentTarget, async () => {
        const salvo = nova ? await W.criarRegra(o) : await W.salvarRegra(base.id, o);
        if (nova) est.rules.push(salvo || o); else Object.assign(r, salvo || o);
        mm.close(); desenhar();
      }, 'Resposta automática salva.');
    };
  }
}

// ======================= Mensagens do sistema =======================
function abaSistema(box) {
  box.dataset.aba = 'sistema';
  const cfg = DB.get('config', 'whatsapp') || {};
  let lista = (Array.isArray(cfg.modelos) && cfg.modelos.length ? cfg.modelos : MODELOS_PADRAO).map((x) => ({ ...x }));
  const avisos = { ...AVISOS_PADRAO, ...(cfg.avisos || {}) };
  const ligados = { ...(cfg.avisosLigados || {}) };
  const pode = isAdmin();
  box.innerHTML = `<label class="wa-cfg-check"><input type="checkbox" id="cAssinar" ${cfg.assinar === false ? '' : 'checked'}> <span><b>Assinar as mensagens com o nome de quem atende</b><small>Desligado, assina com o nome da empresa.</small></span></label>
      <h4 class="wa-cfg-h">${icon('bolt')} Mensagens prontas</h4>
      <p class="muted wa-cfg-p">No atendimento, digite <b>/</b> no campo de mensagem ou use o raio. Variáveis: ${VARIAVEIS.map((v) => `<code>{${v}}</code>`).join(' ')}</p>
      <div id="cModelos" class="wa-cfg-lista"></div>
      <button class="btn btn-sm" id="cAdd" type="button">${icon('plus')} Nova mensagem</button>
      <h4 class="wa-cfg-h">${icon('screwdriver-wrench')} Avisos automáticos da OS</h4>
      <p class="muted wa-cfg-p">Ligado, o cliente recebe a mensagem assim que a OS muda para o status.</p>
      <div class="wa-cfg-lista">${Object.keys(AVISOS_PADRAO).map((st) => `<div class="wa-cfg-item">
        <label class="wa-cfg-check"><input type="checkbox" data-lig="${esc(st)}" ${ligados[st] ? 'checked' : ''}> <b>${esc(st)}</b></label>
        <textarea rows="3" data-aviso="${esc(st)}">${esc(avisos[st])}</textarea></div>`).join('')}</div>
      <div class="wa-cx-botoes wa-cx-rodape"><button class="btn" type="button" id="cPadrao">Restaurar padrão</button><span style="flex:1"></span>
        <button class="btn btn-primary" id="cSalvar" ${pode ? '' : 'disabled title="Somente administradores"'}>${icon('check')} Salvar</button></div>`;
  const lbox = box.querySelector('#cModelos');
  const ler = () => { lista = [...lbox.querySelectorAll('.wa-cfg-item')].map((it) => ({ titulo: it.querySelector('input').value.trim(), texto: it.querySelector('textarea').value.trim() })); };
  const desenhar = () => {
    lbox.innerHTML = lista.map((x, i) => `<div class="wa-cfg-item"><div class="wa-cfg-linha"><input placeholder="Título" value="${esc(x.titulo)}"><button class="icon-btn" type="button" data-del="${i}" title="Remover">${icon('trash')}</button></div><textarea rows="2" placeholder="Texto">${esc(x.texto)}</textarea></div>`).join('');
  };
  desenhar();
  lbox.onclick = (e) => { const b = e.target.closest('[data-del]'); if (b) { ler(); lista.splice(Number(b.dataset.del), 1); desenhar(); } };
  box.querySelector('#cAdd').onclick = () => { ler(); lista.push({ titulo: '', texto: '' }); desenhar(); lbox.lastElementChild?.querySelector('input').focus(); };
  box.querySelector('#cPadrao').onclick = () => {
    lista = MODELOS_PADRAO.map((x) => ({ ...x })); desenhar();
    box.querySelectorAll('[data-aviso]').forEach((t) => (t.value = AVISOS_PADRAO[t.dataset.aviso]));
  };
  box.querySelector('#cSalvar').onclick = (e) => {
    if (!pode) return;
    ler();
    const modelos = lista.filter((x) => x.titulo && x.texto);
    const av = {}; box.querySelectorAll('[data-aviso]').forEach((t) => (av[t.dataset.aviso] = t.value.trim()));
    const lig = {}; box.querySelectorAll('[data-lig]').forEach((c) => (lig[c.dataset.lig] = c.checked));
    comBotao(e.currentTarget, () => DB.put('config', 'whatsapp', { assinar: box.querySelector('#cAssinar').checked, modelos, avisos: av, avisosLigados: lig }), 'Mensagens do sistema salvas.');
  };
}

// ======================= Preferências deste aparelho =======================
function abaPreferencias(box) {
  box.dataset.aba = 'preferencias';
  const p = W.prefs();
  const perm = 'Notification' in window ? Notification.permission : 'indisponivel';
  const item = (k, t, d) => `<label class="wa-cfg-check wa-cx-pref"><input type="checkbox" data-p="${k}" ${p[k] ? 'checked' : ''}> <span><b>${t}</b><small>${d}</small></span></label>`;
  box.innerHTML = `<p class="muted wa-cfg-p">Valem só para este navegador/aparelho.</p>
    <h4 class="wa-cfg-h">${icon('bell')} Mensagem nova</h4>
    ${item('som', 'Tocar som', 'Dois bipes curtos quando chega mensagem.')}
    ${item('avisoTela', 'Aviso na tela', 'Mostra quem escreveu, com botão para abrir a conversa.')}
    ${item('notificacao', 'Notificação do sistema', 'Aparece mesmo com o sistema em outra aba ou minimizado.')}
    ${item('avisarGrupos', 'Avisar também mensagens de grupos', 'Desligado, grupos não tocam nem notificam.')}
    <div class="wa-cx-botoes" style="margin-top:8px"><button class="btn btn-sm" data-a="som">${icon('volume-high')} Testar som</button>
      ${perm === 'default' ? `<button class="btn btn-sm btn-primary" data-a="permitir">${icon('bell')} Permitir notificações</button>` : ''}</div>
    ${perm === 'denied' ? `<p class="wa-cx-alerta warn">${icon('bell-slash')} As notificações estão bloqueadas neste navegador. Libere no cadeado ao lado do endereço do site.</p>` : ''}
    <h4 class="wa-cfg-h">${icon('keyboard')} Atendimento</h4>
    ${item('enterEnvia', 'Enter envia a mensagem', 'Shift+Enter quebra linha. Desligado, Enter quebra linha e o envio é pelo botão.')}
    ${item('mostrarGrupos', 'Mostrar a aba Grupos', 'Desligado, grupos ficam escondidos da tela de conversas.')}
    ${item('painelCliente', 'Abrir o painel do cliente junto da conversa', 'Em telas largas, mostra OS, compras e valores a receber ao lado.')}`;
  box.onchange = (e) => {
    const k = e.target.dataset.p;
    if (!k) return;
    W.salvarPrefs({ [k]: e.target.checked });
    window.dispatchEvent(new CustomEvent('wa-prefs'));
    toast('Preferência salva.');
  };
  box.onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'som') W.tocarSom();
    if (a === 'permitir') { await Notification.requestPermission().catch(() => {}); abaPreferencias(box); }
  };
}
