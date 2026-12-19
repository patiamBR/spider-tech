import * as DB from './db.js';
import { $, $$, esc, toast, norm, icon, modal, money, fmtPhone, go } from './ui.js';
import { state, OS_ABERTAS } from './state.js';
import { iniciarAgenda, hojeAtivos, solicitados, respostaDoCliente } from './agenda.js';
import * as W from './whats.js';
import { iniciarSyncPortal } from './portal-sync.js';
import { iniciarRespostas } from './respostas.js';

// Cada tela só é baixada quando você entra nela (a primeira abertura fica bem mais leve)
const ROUTES = {
  painel: () => import('./views/dashboard.js').then((m) => m.default),
  clientes: () => import('./views/clientes.js').then((m) => m.default),
  os: () => import('./views/os.js').then((m) => m.default),
  produtos: () => import('./views/catalogo.js').then((m) => m.produtos),
  servicos: () => import('./views/catalogo.js').then((m) => m.servicos),
  pdv: () => import('./views/pdv.js').then((m) => m.default),
  vendas: () => import('./views/vendas.js').then((m) => m.default),
  financeiro: () => import('./views/financeiro.js').then((m) => m.default),
  whatsapp: () => import('./views/whatsapp.js').then((m) => m.default),
  atendimento: () => import('./views/whatsapp.js').then((m) => m.default),
  agenda: () => import('./views/agenda.js').then((m) => m.default),
  relatorios: () => import('./views/relatorios.js').then((m) => m.default),
  configuracoes: () => import('./views/configuracoes.js').then((m) => m.default),
};
const abrirFormOS = (...a) => import('./views/os.js').then((m) => m.abrirFormOS(...a));
const abrirMinhaConta = (...a) => import('./views/configuracoes.js').then((m) => m.abrirMinhaConta(...a));
// depois que o sistema abre, baixa as telas mais usadas em segundo plano
setTimeout(() => ['os', 'whatsapp', 'clientes', 'agenda'].forEach((r) => ROUTES[r]().catch(() => {})), 4000);

const NAV = [
  ['Visão geral'],
  ['painel', 'gauge-high', 'Painel'],
  ['Operação'],
  ['os', 'screwdriver-wrench', 'Ordens de serviço', () => DB.all('os').filter(OS_ABERTAS).length],
  ['agenda', 'calendar-days', 'Agenda', () => hojeAtivos().length + solicitados().filter((a) => a.data !== new Date().toLocaleDateString('sv-SE')).length],
  ['whatsapp', 'brands:whatsapp', 'WhatsApp', () => W.naoLidas.total],
  ['clientes', 'users', 'Clientes'],
  ['Comercial'],
  ['pdv', 'cash-register', 'PDV'],
  ['vendas', 'receipt', 'Vendas'],
  ['produtos', 'box', 'Produtos'],
  ['servicos', 'wrench', 'Serviços'],
  ['Gestão'],
  ['financeiro', 'wallet', 'Financeiro'],
  ['relatorios', 'chart-pie', 'Relatórios'],
  ['configuracoes', 'gear', 'Configurações'],
];

let current = null; // { route, view }

function parseHash() {
  const h = location.pathname.replace(/^\/+|\/+$/g, '');
  const [route, ...rest] = h.split('/');
  return { route: ROUTES[route] ? route : 'painel', params: rest.map(decodeURIComponent) };
}

function drawNav() {
  const { route } = parseHash();
  $('#nav').innerHTML = NAV.map(([r, ic, label, count]) => {
    if (ic === undefined) return `<div class="nav-sec">${esc(r)}</div>`;
    const n = count?.();
    const ico = ic.startsWith('brands:') ? `<i class="fa-brands fa-${ic.slice(7)}"></i>` : icon(ic);
    return `<a class="nav-a ${r === route ? 'active' : ''}" href="/${r}">${ico}<span>${esc(label)}</span>${n ? `<span class="count">${n}</span>` : ''}</a>`;
  }).join('');
  // Celular: barra inferior com as telas do dia a dia + "Mais" (abre o menu completo)
  const bn = $('#bnav');
  if (bn) {
    const itens = ['painel', 'os', 'whatsapp', 'agenda'].map((r) => NAV.find((x) => x[0] === r));
    const noMenu = !itens.some(([r]) => r === route);
    bn.innerHTML = itens.map(([r, ic, label, count]) => {
      const n = count?.();
      const ico = ic.startsWith('brands:') ? `<i class="fa-brands fa-${ic.slice(7)}"></i>` : icon(ic);
      const curto = { 'Ordens de serviço': 'OS' }[label] || label;
      return `<a class="bnav-a ${r === route ? 'on' : ''}" href="/${r}">${ico}${n ? `<b>${n > 99 ? '99+' : n}</b>` : ''}<span>${esc(curto)}</span></a>`;
    }).join('') + `<button type="button" class="bnav-a ${noMenu ? 'on' : ''}" id="bnavMais">${icon('bars')}<span>Mais</span></button>`;
    $('#bnavMais').onclick = () => $('#shell').classList.add('menu-open');
  }
}

let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  let { route, params } = parseHash();
  // Endereço antigo do quadro de atendimento
  if (route === 'atendimento') { history.replaceState(null, '', '/whatsapp' + location.search); route = 'whatsapp'; }
  if (current && current.route === route && current.view.update) {
    current.view.update(params);
    drawNav();
    $('#shell').classList.remove('menu-open');
    return;
  }
  const el = $('#view');
  let view;
  const lento = setTimeout(() => { if (seq === renderSeq) el.innerHTML = esqueletoTela(route); }, 120);
  try {
    view = await Promise.race([ROUTES[route](), new Promise((_, nao) => setTimeout(() => nao(new Error('demorou')), 15000))]);
  } catch (e) {
    clearTimeout(lento); console.error(e);
    if (seq === renderSeq) el.innerHTML = `<div class="empty" style="padding:60px 20px">${icon('wifi')}<p>Não consegui abrir esta tela.</p><button class="btn btn-primary" onclick="location.reload()">${icon('rotate-right')} Tentar de novo</button></div>`;
    return;
  }
  clearTimeout(lento);
  if (seq !== renderSeq) return;
  current?.view.unmount?.();
  el.innerHTML = '';
  el.classList.toggle('view-full', route === 'whatsapp');
  current = { route, view };
  view.mount(el, params);
  drawNav();
  document.title = `${view.title || 'Painel'} · Patrick Fernando Tecnologia`;
  $('#shell').classList.remove('menu-open');
  window.scrollTo(0, 0);
  el.classList.remove('entra'); void el.offsetWidth; el.classList.add('entra');
}

// Esqueleto cinza enquanto a tela carrega
function esqueletoTela(route) {
  const lin = (w) => `<div class="sk" style="width:${w}"></div>`;
  if (route === 'whatsapp') return `<div class="sk-wrap">${Array.from({ length: 8 }, () => `<div class="sk-row"><div class="sk sk-av"></div><div style="flex:1">${lin('55%')}${lin('80%')}</div></div>`).join('')}</div>`;
  return `<div class="sk-wrap"><div class="sk sk-h"></div><div class="sk-cards">${'<div class="sk sk-card"></div>'.repeat(4)}</div>${Array.from({ length: 6 }, () => `<div class="sk-row">${lin('100%')}</div>`).join('')}</div>`;
}

// Junta as mudanças que chegam em sequência (na abertura chegam ~15 coleções seguidas) e
// redesenha a tela uma vez por quadro, em vez de uma vez por coleção
const mudou = new Set(); let quadro = 0;
DB.onChange((name) => {
  mudou.add(name);
  if (quadro) return;
  quadro = requestAnimationFrame(() => {
    quadro = 0;
    const nomes = [...mudou]; mudou.clear();
    if (!current) return;
    if (nomes.includes('config')) applyEmpresa();
    if (nomes.includes('os') || nomes.includes('agendamentos')) drawNav();
    for (const n of nomes) current.view.refresh?.(n);
  });
});

function applyEmpresa() {
  const e = DB.get('config', 'empresa') || {};
  state.empresa = e;
}

// ---------- Busca global ----------
function setupBusca() {
  const inp = $('#buscaGlobal');
  const box = $('#buscaRes');
  let sel = 0;
  const run = () => {
    const q = norm(inp.value.trim());
    if (q.length < 2) { box.classList.add('hidden'); return; }
    const res = [];
    const qd = q.replace(/\D/g, '');
    for (const c of DB.all('clientes')) {
      if (norm(c.nome).includes(q) || (qd.length >= 4 && String(c.telefone || '').replace(/\D/g, '').includes(qd)) || norm(c.documento).includes(q))
        res.push({ href: `/clientes/${c.id}`, ic: 'user', t: c.nome, s: fmtPhone(c.telefone), tag: 'Cliente' });
      if (res.length > 8) break;
    }
    for (const o of DB.all('os')) {
      if (String(o.numero) === q.replace('#', '') || norm(`${o.clienteNome} ${o.equipamento} ${o.marcaModelo} ${o.serial}`).includes(q))
        res.push({ href: `/os/${o.numero}`, ic: 'screwdriver-wrench', t: `OS #${o.numero} · ${o.equipamento}`, s: `${o.clienteNome} — ${o.status}`, tag: 'OS' });
    }
    for (const p of DB.all('produtos')) {
      if (norm(`${p.nome} ${p.codigo_barras}`).includes(q))
        res.push({ href: `/produtos`, ic: 'box', t: p.nome, s: `${money(p.preco_venda)} · estoque ${p.estoque}`, tag: 'Produto' });
    }
    const list = res.slice(0, 14);
    sel = 0;
    box.innerHTML = list.length
      ? list.map((r, i) => `<a href="${r.href}" class="${i === 0 ? 'sel' : ''}">${icon(r.ic)}<span><strong>${esc(r.t)}</strong><small>${esc(r.s || '')}</small></span><span class="tag">${r.tag}</span></a>`).join('')
      : `<div class="empty" style="padding:20px">Nada encontrado</div>`;
    box.classList.remove('hidden');
  };
  inp.addEventListener('input', run);
  inp.addEventListener('focus', run);
  inp.addEventListener('keydown', (e) => {
    const items = $$('a', box);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(items.length, 1);
      items.forEach((a, i) => a.classList.toggle('sel', i === sel));
    } else if (e.key === 'Enter' && items[sel]) {
      go(items[sel].getAttribute('href'));
      inp.value = ''; box.classList.add('hidden'); inp.blur();
    } else if (e.key === 'Escape') { box.classList.add('hidden'); inp.blur(); }
  });
  box.addEventListener('click', () => { inp.value = ''; box.classList.add('hidden'); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search-global')) box.classList.add('hidden'); });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); inp.focus(); inp.select(); }
  });
}

// ---------- Login ----------
function setupLogin() {
  const form = $('#loginForm');
  $('#verSenha').onclick = () => {
    const i = form.elements.senha;
    i.type = i.type === 'password' ? 'text' : 'password';
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#loginErro');
    err.classList.add('hidden');
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await DB.login(form.elements.email.value.trim(), form.elements.senha.value);
    } catch (ex) {
      err.textContent = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'].includes(ex.code)
        ? 'E-mail ou senha inválidos.'
        : ex.code === 'auth/too-many-requests' ? 'Muitas tentativas. Aguarde alguns minutos.' : 'Não foi possível entrar. Verifique sua conexão.';
      err.classList.remove('hidden');
    } finally { btn.disabled = false; }
  });
  $('#esqueci').onclick = async () => {
    const email = form.elements.email.value.trim();
    if (!email) { toast('Digite seu e-mail acima primeiro.', 'info'); form.elements.email.focus(); return; }
    try { await DB.resetSenha(email); toast('Enviamos um link de redefinição para o seu e-mail.'); }
    catch { toast('Não foi possível enviar o e-mail.', 'err'); }
  };
}

function setupShell() {
  $('#menuBtn').onclick = () => $('#shell').classList.toggle('menu-open');
  $('#sideBack').onclick = () => $('#shell').classList.remove('menu-open');
  $('#sairBtn').onclick = () => DB.logout();
  if ($('#sairBtn2')) $('#sairBtn2').onclick = () => DB.logout();
  $('#temaBtn').onclick = () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    localStorage.setItem('st-tema', t);
  };
  $('#novaOsTop').onclick = () => abrirFormOS();
  $('#fabOs').onclick = () => abrirFormOS();
  if (matchMedia('(max-width: 860px)').matches) $('#buscaGlobal').placeholder = 'Buscar cliente, OS, produto';
  $('#userBtn').onclick = () => abrirMinhaConta();
  window.addEventListener('rota', render);
  window.addEventListener('popstate', render);
  // Endereços antigos com # (ex.: /#/os/abc) viram endereços limpos
  if (location.hash.startsWith('#/')) history.replaceState(null, '', location.hash.slice(1));
  // Links do WhatsApp (OS, clientes, painel) abrem a conversa aqui no sistema, com a mensagem pronta.
  // Ctrl/Cmd+clique continua abrindo o WhatsApp do aparelho.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="https://wa.me/"]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    const u = new URL(a.href);
    const tel = u.pathname.replace(/\D/g, '');
    if (!tel) return;
    e.preventDefault();
    e.stopPropagation();
    const texto = u.searchParams.get('text') || '';
    // Dentro de uma janela (Pix, orçamento, link do cliente): envia direto e a janela continua aberta
    if (texto && a.closest('.modal')) return enviarWhatsDireto(a, tel, texto);
    document.querySelectorAll('.modal-back').forEach((m) => m.remove());
    go(`/whatsapp?tel=${tel}${texto ? `&texto=${encodeURIComponent(texto)}` : ''}`);
  }, true);
  // Links internos navegam sem recarregar
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="/"]');
    if (!a || a.target || a.hasAttribute('download') || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    const href = a.getAttribute('href');
    if (/^\/(c\/|acompanhe\/|img\/|css\/|js\/|app\/|minha-conta|download)/.test(href)) return;
    e.preventDefault();
    go(href);
  });
}

let started = false;

async function enviarWhatsDireto(a, tel, texto) {
  if (a.dataset.enviando) return;
  a.dataset.enviando = '1';
  const antes = a.innerHTML;
  a.classList.add('disabled');
  a.innerHTML = `${icon('spinner fa-spin')} Enviando…`;
  try {
    const id = await W.conversaPorTelefone(tel);
    await W.enviarTexto(id, texto);
    a.innerHTML = `${icon('check')} Enviado`;
    toast('Enviado pelo WhatsApp.', 'ok', { label: 'Abrir conversa', run: () => { document.querySelectorAll('.modal-back').forEach((m) => m.remove()); go(`/whatsapp/${id}`); } });
    setTimeout(() => { a.innerHTML = antes; a.classList.remove('disabled'); delete a.dataset.enviando; }, 2500);
  } catch (err) {
    a.innerHTML = antes; a.classList.remove('disabled'); delete a.dataset.enviando;
    toast(`${err.message || 'Não enviou.'} Abrindo o WhatsApp do aparelho.`, 'err');
    window.open(a.href, '_blank', 'noopener');
  }
}

// WhatsApp em segundo plano: contador de não lidas no menu e aviso de mensagem nova
function iniciarWhats() {
  let timer = null;
  const contar = () => W.listarConversas().then((l) => W.atualizarNaoLidas(l)).catch(() => {});
  W.onNaoLidas(() => drawNav());
  W.conectarTempoReal();
  contar();
  W.on('new_message', (p) => {
    const m = p?.message || p;
    if (!m || typeof m.ticket_id !== 'number') return;
    // Na tela do WhatsApp a própria tela mantém a contagem; fora dela, recontagem leve
    if (!location.pathname.startsWith('/whatsapp')) { clearTimeout(timer); timer = setTimeout(contar, 800); }
    const t = p.ticket || {};
    // Cliente respondeu "SIM" a um agendamento: confirma sozinho
    if (!(m.from_me === 1 || m.from_me === true) && !m.is_internal_note && !W.isGrupo(t)) respostaDoCliente(t.contact_phone || t.wa_chat_id, m.raw_body ?? m.body).catch(() => {});
    const pr = W.prefs();
    if (m.from_me === 1 || m.from_me === true || m.is_internal_note || t.muted) return;
    if (W.isGrupo(t) && !pr.avisarGrupos) return;
    const vendo = location.pathname === `/whatsapp/${m.ticket_id}` && !document.hidden;
    if (vendo) return;
    const nome = t.contact_name || 'WhatsApp';
    const txt = String(m.raw_body ?? m.body ?? '').replace(/^\[(.+)\]$/, '$1') || 'Nova mensagem';
    const rota = `/whatsapp/${m.ticket_id}`;
    if (pr.som) W.tocarSom();
    if (pr.avisoTela) toast(`💬 ${nome} — ${txt.slice(0, 120)}`, 'info', { label: 'Abrir', run: () => go(rota) });
    if (pr.notificacao && 'Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
      try { const n = new Notification(`💬 ${nome}`, { body: txt.slice(0, 120), icon: '/img/spider-logo-512.png', tag: rota }); n.onclick = () => { focus(); go(rota); n.close(); }; } catch { /* sem notificação */ }
    }
  });
}

// Soma as leituras do servidor do dia em config/uso (um campo por dia), a cada 5 minutos
function iniciarUso() {
  let enviado = 0;
  const enviar = () => {
    const n = DB.uso.leituras - enviado;
    if (n <= 0) return;
    enviado += n;
    const dia = 'd' + new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Campo_Grande' }).replaceAll('-', '');
    DB.put('config', 'uso', { [dia]: DB.increment(n) }).catch(() => { enviado -= n; });
  };
  setInterval(enviar, 5 * 60 * 1000);
  setTimeout(enviar, 60 * 1000);
  addEventListener('pagehide', enviar);
}
async function enter(user) {
  const CH = 'pf-perfil-' + user.uid;
  let guardado = null; try { guardado = JSON.parse(localStorage.getItem(CH) || 'null'); } catch { /* nada */ }
  const doServidor = DB.read('usuarios', user.uid).then((p) => { if (p && p.ativo !== false) localStorage.setItem(CH, JSON.stringify(p)); else localStorage.removeItem(CH); return p; });
  if (guardado && guardado.ativo !== false) {
    // confere depois: se o acesso tiver sido retirado, sai
    doServidor.then((p) => { if (!p || p.ativo === false) { localStorage.removeItem(CH); DB.logout(); } }).catch(() => {});
  }
  let perfil = guardado && guardado.ativo !== false ? guardado : await doServidor.catch(() => null);
  if (!perfil && (await DB.read('contasClientes', user.uid).catch(() => null))) { location.href = '/minha-conta'; return; }
  if (!perfil || perfil.ativo === false) {
    await DB.logout();
    const err = $('#loginErro');
    err.textContent = 'Este acesso não está liberado. Fale com o administrador.';
    err.classList.remove('hidden');
    return;
  }
  state.user = { uid: user.uid, email: user.email, ...perfil };
  $('#userNome').textContent = perfil.nome || user.email;
  $('#userCargo').textContent = perfil.cargo || '';
  $('#userAvatar').textContent = (perfil.nome || user.email).split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  if (!started) {
    started = true;
    DB.startSync((name, e) => { console.error(name, e); if (e.code === 'permission-denied') toast('Sem permissão para acessar os dados.', 'err'); });
    iniciarSyncPortal();
    iniciarUso();
    iniciarRespostas();
    iniciarAgenda();
    // o WhatsApp conecta depois que a tela já apareceu
    setTimeout(iniciarWhats, 2500);
    // Documentos antigos sem carimbo de data: o administrador carimba uma vez (leitura por diferença)
    if (perfil.admin) setTimeout(async () => {
      if (!DB.DELTA.every((c) => DB.ready(c)) || !DB.DELTA.some((c) => DB.all(c).some((d) => !d.atualizadoEm))) return;
      try { const n = await DB.migrarCarimbos(); if (n) console.info('carimbados', n); } catch (e) { console.error('migração', e); }
    }, 8000);
  }
  // Depois do login, volta para onde a pessoa queria ir (ou o painel)
  if (/^\/(login)?\/?$/.test(location.pathname)) {
    const ir = new URLSearchParams(location.search).get('ir');
    history.replaceState(null, '', ir && /^\/[a-z]/.test(ir) && !ir.startsWith('//') ? ir : '/painel');
  }
  $('#login').classList.add('hidden');
  $('#shell').classList.remove('hidden');
  applyEmpresa();
  render();
}

setupLogin();
setupShell();
setupBusca();
DB.onAuth(async (user) => {
  $('#boot').classList.add('hidden');
  if (user) await enter(user);
  else {
    if (started) { location.reload(); return; }
    $('#shell').classList.add('hidden');
    $('#login').classList.remove('hidden');
    // O login fica sempre em /login; guarda o endereço pedido para voltar depois
    if (location.pathname !== '/login') {
      const ir = location.pathname + location.search;
      history.replaceState(null, '', ir === '/' || ir === '/painel' ? '/login' : '/login?ir=' + encodeURIComponent(ir));
    }
  }
});

window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
export { modal };

// Aviso de versão nova: compara web/versao.json ao abrir e quando a aba volta ao foco.
let versaoAtual = null, avisado = false;
async function checarVersao() {
  try {
    const v = (await (await fetch('/versao.json', { cache: 'no-store' })).json()).v;
    if (versaoAtual === null) versaoAtual = v;
    else if (v !== versaoAtual && !avisado) {
      avisado = true;
      toast('Nova versão do sistema disponível.', 'info', { label: 'Atualizar', run: () => location.reload() });
    }
  } catch { /* sem internet */ }
}
checarVersao();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checarVersao(); });
setInterval(checarVersao, 5 * 60 * 1000);
