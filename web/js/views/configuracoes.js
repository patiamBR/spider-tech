import * as DB from '../db.js';
import { esc, icon, formFields, readForm, toast, formModal, modal, fmtPhone, badge, empty } from '../ui.js';
import { state, isAdmin } from '../state.js';
import { pixPayload, validarChave, normalizarChave } from '../pix.js';
import { qrPNG } from '../qr.js';
import { MODELOS_PADRAO, AVISOS_PADRAO, VARIAVEIS } from '../whats-modelos.js';
import * as W from '../whats.js';
import { abrirConexao, seloEstado } from './whats-conexao.js';

const CAMPOS_EMPRESA = [
  { name: 'nome_fantasia', label: 'Nome fantasia', required: true },
  { name: 'razao_social', label: 'Razão social' },
  { name: 'cnpj', label: 'CNPJ' },
  { name: 'email', label: 'E-mail', type: 'email' },
  { name: 'telefone', label: 'Telefone' },
  { name: 'whatsapp', label: 'WhatsApp' },
  { name: 'endereco', label: 'Endereço', full: true },
  { name: 'cidade', label: 'Cidade' },
  { name: 'uf', label: 'UF' },
  { name: 'cep', label: 'CEP' },
  { name: 'taxa_analise', label: 'Taxa de análise/orçamento (cobrada se o cliente não aprovar o serviço)', type: 'money' },
  { name: 'termo_garantia', label: 'Termo de garantia (sai impresso na OS)', type: 'textarea', full: true, rows: 5 },
];

const CAMPOS_USUARIO = [
  { name: 'nome', label: 'Nome', required: true, full: true },
  { name: 'cargo', label: 'Cargo', type: 'select', options: ['Administrador', 'Técnico', 'Atendente', 'Vendedor'] },
  { name: 'telefone', label: 'Telefone' },
];

export function abrirMinhaConta() {
  const u = state.user;
  const m = modal({
    title: 'Minha conta',
    body: `<p><strong>${esc(u.nome)}</strong><br><span class="muted">${esc(u.email)} · ${esc(u.cargo || '')}</span></p>
      <h4 style="margin:18px 0 10px">Trocar senha</h4>
      <form id="fs" class="form-grid"><label class="field full"><span>Senha atual</span><input name="atual" type="password" autocomplete="current-password"></label>
      <label class="field"><span>Nova senha</span><input name="nova" type="password" autocomplete="new-password" minlength="8"></label>
      <label class="field"><span>Repita a nova senha</span><input name="nova2" type="password" autocomplete="new-password"></label></form>`,
    foot: `<button class="btn" data-close>Fechar</button><button class="btn btn-primary" data-ok>${icon('key')} Trocar senha</button>`,
  });
  m.el.querySelector('[data-ok]').onclick = async () => {
    const f = m.el.querySelector('#fs');
    const { atual, nova, nova2 } = Object.fromEntries(['atual', 'nova', 'nova2'].map((k) => [k, f.elements[k].value]));
    if (nova.length < 8) return toast('A nova senha precisa ter pelo menos 8 caracteres.', 'err');
    if (nova !== nova2) return toast('As senhas não conferem.', 'err');
    try { await DB.trocarSenha(atual, nova); toast('Senha alterada.'); m.close(); }
    catch (e) { toast(e.code === 'auth/invalid-credential' || e.code === 'auth/wrong-password' ? 'Senha atual incorreta.' : 'Não foi possível trocar a senha.', 'err'); }
  };
}

let el;

function drawUsuarios() {
  const box = el.querySelector('#usuarios');
  if (!box) return;
  const us = DB.all('usuarios').sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
  box.innerHTML = us.length ? us.map((u) => `<div class="list-row"><span class="avatar sm">${esc((u.nome || '?')[0].toUpperCase())}</span>
    <div class="grow"><div class="cell-main">${esc(u.nome)} ${u.admin ? badge('Admin', 'brand') : ''} ${u.ativo === false ? badge('Inativo', 'err') : ''}</div><div class="cell-sub">${esc(u.email)} · ${esc(u.cargo || '')}${u.telefone ? ' · ' + esc(fmtPhone(u.telefone)) : ''}</div></div>
    ${isAdmin() ? `<button class="icon-btn" data-edit="${u.id}" title="Editar">${icon('pen')}</button>` : ''}</div>`).join('') : empty('Nenhum usuário.', 'users');
}

function editarUsuario(u) {
  const proprio = u.id === state.user.uid;
  formModal({
    title: `Editar ${u.nome}`,
    fields: [...CAMPOS_USUARIO, ...(proprio ? [] : [{ name: 'ativo', label: 'Acesso', type: 'select', options: [['sim', 'Liberado'], ['nao', 'Bloqueado']] }, { name: 'admin', label: 'Administrador', type: 'select', options: [['nao', 'Não'], ['sim', 'Sim']] }])],
    data: { ...u, ativo: u.ativo === false ? 'nao' : 'sim', admin: u.admin ? 'sim' : 'nao' },
    async onSave(d) {
      if (!proprio) { d.ativo = d.ativo === 'sim'; d.admin = d.admin === 'sim'; }
      await DB.upd('usuarios', u.id, d);
      toast('Usuário atualizado.');
    },
  });
}

function novoUsuario() {
  formModal({
    title: 'Novo usuário',
    fields: [...CAMPOS_USUARIO, { name: 'email', label: 'E-mail de acesso', type: 'email', required: true }, { name: 'senha', label: 'Senha inicial (mín. 8)', required: true }],
    data: { cargo: 'Técnico' },
    saveLabel: 'Criar acesso',
    async onSave(d) {
      if (d.senha.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
      let uid;
      try { uid = await DB.criarLogin(d.email, d.senha); }
      catch (e) { throw new Error(e.code === 'auth/email-already-in-use' ? 'Este e-mail já tem acesso.' : 'Não foi possível criar o acesso.'); }
      await DB.put('usuarios', uid, { nome: d.nome, cargo: d.cargo, telefone: d.telefone, email: d.email, ativo: true, admin: d.cargo === 'Administrador' });
      toast(`Acesso criado para ${d.email}.`);
    },
  });
}

// WhatsApp: assinatura, mensagens prontas e avisos automáticos de status (config/whatsapp)
export function configurarWhats() {
  const cfg = DB.get('config', 'whatsapp') || {};
  let lista = (Array.isArray(cfg.modelos) && cfg.modelos.length ? cfg.modelos : MODELOS_PADRAO).map((x) => ({ ...x }));
  const avisos = { ...AVISOS_PADRAO, ...(cfg.avisos || {}) };
  const ligados = { ...(cfg.avisosLigados || {}) };
  const pode = isAdmin();
  const m = modal({
    title: 'WhatsApp',
    size: 'lg',
    body: `<label class="wa-cfg-check"><input type="checkbox" id="cAssinar" ${cfg.assinar === false ? '' : 'checked'}> <span><b>Assinar as mensagens com o nome de quem atende</b><small>Desligado, assina com o nome da empresa.</small></span></label>
      <h4 class="wa-cfg-h">${icon('bolt')} Mensagens prontas</h4>
      <p class="muted wa-cfg-p">No atendimento, digite <b>/</b> no campo de mensagem ou use o raio. Variáveis: ${VARIAVEIS.map((v) => `<code>{${v}}</code>`).join(' ')}</p>
      <div id="cModelos" class="wa-cfg-lista"></div>
      <button class="btn btn-sm" id="cAdd" type="button">${icon('plus')} Nova mensagem</button>
      <h4 class="wa-cfg-h">${icon('robot')} Avisos automáticos da OS</h4>
      <p class="muted wa-cfg-p">Ligado, o cliente recebe a mensagem assim que a OS muda para o status.</p>
      <div class="wa-cfg-lista">${Object.keys(AVISOS_PADRAO).map((st) => `<div class="wa-cfg-item">
        <label class="wa-cfg-check"><input type="checkbox" data-lig="${esc(st)}" ${ligados[st] ? 'checked' : ''}> <b>${esc(st)}</b></label>
        <textarea rows="3" data-aviso="${esc(st)}">${esc(avisos[st])}</textarea></div>`).join('')}</div>`,
    foot: `<button class="btn" type="button" id="cPadrao">Restaurar padrão</button><span style="flex:1"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok ${pode ? '' : 'disabled title="Somente administradores"'}>${icon('check')} Salvar</button>`,
  });
  const box = m.el.querySelector('#cModelos');
  const ler = () => { lista = [...box.querySelectorAll('.wa-cfg-item')].map((it) => ({ titulo: it.querySelector('input').value.trim(), texto: it.querySelector('textarea').value.trim() })); };
  const desenhar = () => {
    box.innerHTML = lista.map((x, i) => `<div class="wa-cfg-item"><div class="wa-cfg-linha"><input placeholder="Título" value="${esc(x.titulo)}"><button class="icon-btn" type="button" data-del="${i}" title="Remover">${icon('trash')}</button></div><textarea rows="2" placeholder="Texto">${esc(x.texto)}</textarea></div>`).join('');
  };
  desenhar();
  box.onclick = (e) => { const b = e.target.closest('[data-del]'); if (b) { ler(); lista.splice(Number(b.dataset.del), 1); desenhar(); } };
  m.el.querySelector('#cAdd').onclick = () => { ler(); lista.push({ titulo: '', texto: '' }); desenhar(); box.lastElementChild?.querySelector('input').focus(); };
  m.el.querySelector('#cPadrao').onclick = () => {
    lista = MODELOS_PADRAO.map((x) => ({ ...x })); desenhar();
    m.el.querySelectorAll('[data-aviso]').forEach((t) => (t.value = AVISOS_PADRAO[t.dataset.aviso]));
  };
  m.el.querySelector('[data-ok]').onclick = async () => {
    if (!pode) return;
    ler();
    const modelos = lista.filter((x) => x.titulo && x.texto);
    const av = {}; m.el.querySelectorAll('[data-aviso]').forEach((t) => (av[t.dataset.aviso] = t.value.trim()));
    const lig = {}; m.el.querySelectorAll('[data-lig]').forEach((c) => (lig[c.dataset.lig] = c.checked));
    await DB.put('config', 'whatsapp', { assinar: m.el.querySelector('#cAssinar').checked, modelos, avisos: av, avisosLigados: lig });
    toast('Configurações do WhatsApp salvas.');
    m.close();
  };
}

export default {
  title: 'Configurações',
  mount(e) {
    el = e;
    const emp = { taxa_analise: 50, ...(DB.get('config', 'empresa') || {}) };
    el.innerHTML = `<div class="page-head"><div><h1>Configurações</h1><p>Dados da empresa, usuários e backup.</p></div></div>
      <div class="grid g-3">
        <div class="card span-2"><div class="card-head"><h3>${icon('building')} Dados da empresa</h3></div>
          <form id="femp" class="card-body">${formFields(CAMPOS_EMPRESA, emp)}
          <div class="actions" style="justify-content:flex-end;margin-top:16px"><button class="btn btn-primary" ${isAdmin() ? '' : 'disabled title="Somente administradores"'}>${icon('check')} Salvar</button></div></form></div>
        <div class="grid" style="align-content:start">
          <div class="card"><div class="card-head"><h3>${icon('qrcode')} Pix para recebimentos</h3></div>
            <form id="fpix" class="card-body">
              <p class="muted" style="margin-top:0">Ao faturar uma OS com Pix, o sistema gera o QR Code com o valor já preenchido.</p>
              <div class="form-grid">
                <label class="field full"><span>Tipo de chave</span><select name="pix_tipo">${[['celular', 'Celular'], ['cpf', 'CPF ou CNPJ'], ['email', 'E-mail'], ['aleatoria', 'Chave aleatória']].map(([v, l]) => `<option value="${v}" ${emp.pix_tipo === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
                <label class="field full"><span>Chave Pix</span><input name="pix_chave" value="${esc(emp.pix_chave || '')}" placeholder="Ex.: (67) 99665-1458" autocomplete="off"></label>
                <label class="field full"><span>Nome do recebedor (como no banco)</span><input name="pix_nome" maxlength="25" value="${esc(emp.pix_nome || '')}" placeholder="Patrick Fernando"></label>
                <label class="field full"><span>Cidade</span><input name="pix_cidade" maxlength="15" value="${esc(emp.pix_cidade || emp.cidade || '')}" placeholder="Campo Grande"></label>
              </div>
              <div id="pixPrev" class="pix-prev"></div>
              <div class="actions" style="justify-content:flex-end;margin-top:12px"><button class="btn btn-primary" ${isAdmin() ? '' : 'disabled title="Somente administradores"'}>${icon('check')} Salvar Pix</button></div>
            </form></div>
          <div class="card"><div class="card-head"><h3><i class="fa-brands fa-whatsapp"></i> WhatsApp</h3></div><div class="card-body">
            <div id="cfgWaSelo" class="wa-cfg-selo">${seloEstado(W.estadoAtual())}</div>
            <div class="wa-cx-botoes"><button class="btn btn-sm" id="cfgWaCx">${icon('qrcode')} Conexão e número</button><button class="btn btn-sm" id="cfgWhats">${icon('bolt')} Mensagens e avisos</button></div></div></div>
          <div class="card"><div class="card-head"><h3>${icon('users-gear')} Usuários</h3>${isAdmin() ? `<button class="btn btn-sm" id="novoU">${icon('plus')} Novo</button>` : ''}</div><div id="usuarios"></div></div>
          <div class="card"><div class="card-head"><h3>${icon('database')} Backup</h3></div><div class="card-body">
            <p class="muted" style="margin-top:0">Uma cópia completa (com fotos) é feita sozinha todo dia de madrugada e guardada por 30 dias fora do Firebase. Aqui você baixa na hora os dados (clientes, OS, vendas, financeiro…) em um arquivo JSON.</p>
            <button class="btn btn-block" id="backup">${icon('download')} Baixar backup</button></div></div>
          <div class="card"><div class="card-head"><h3>${icon('user-shield')} Minha conta</h3></div><div class="card-body"><button class="btn btn-block" id="conta">${icon('key')} Trocar minha senha</button></div></div>
        </div>
      </div>`;
    el.querySelector('#femp').onsubmit = async (ev) => {
      ev.preventDefault();
      if (!isAdmin()) return;
      await DB.put('config', 'empresa', readForm(ev.target, CAMPOS_EMPRESA));
      toast('Dados da empresa salvos.');
    };
    const fpix = el.querySelector('#fpix');
    const lerPix = () => Object.fromEntries(['pix_tipo', 'pix_chave', 'pix_nome', 'pix_cidade'].map((k) => [k, fpix.elements[k].value.trim()]));
    const prever = () => {
      const p = lerPix(), box = el.querySelector('#pixPrev');
      if (!p.pix_chave) { box.innerHTML = ''; return; }
      if (!validarChave(p.pix_tipo, p.pix_chave)) { box.innerHTML = `<p class="pix-erro">${icon('triangle-exclamation')} Chave inválida para o tipo escolhido.</p>`; return; }
      box.innerHTML = `<img src="${qrPNG(pixPayload({ ...emp, ...p }, 1, 'TESTE'), 5)}" alt="QR Code de teste"><div><strong>Teste de R$ 1,00</strong><span>Chave: ${esc(normalizarChave(p.pix_tipo, p.pix_chave))}</span><span>Leia com o app do banco para conferir o nome antes de usar (não precisa pagar).</span></div>`;
    };
    fpix.oninput = prever; prever();
    fpix.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!isAdmin()) return;
      const p = lerPix();
      if (p.pix_chave && !validarChave(p.pix_tipo, p.pix_chave)) { toast('Confira a chave Pix.', 'err'); return; }
      await DB.put('config', 'empresa', p);
      Object.assign(emp, p);
      toast('Chave Pix salva.');
    };
    el.querySelector('#novoU')?.addEventListener('click', novoUsuario);
    el.querySelector('#usuarios').onclick = (ev) => { const b = ev.target.closest('[data-edit]'); if (b) editarUsuario(DB.get('usuarios', b.dataset.edit)); };
    el.querySelector('#conta').onclick = abrirMinhaConta;
    el.querySelector('#cfgWhats').onclick = configurarWhats;
    el.querySelector('#cfgWaCx').onclick = abrirConexao;
    const raiz = el;
    const pararEstado = W.onEstado((st) => { const b = raiz.querySelector('#cfgWaSelo'); if (b && document.body.contains(b)) b.innerHTML = seloEstado(st); else pararEstado(); });
    W.atualizarEstado();
    el.querySelector('#backup').onclick = () => {
      const dados = Object.fromEntries(DB.COLS.map((c) => [c, DB.all(c)]));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ geradoEm: new Date().toISOString(), ...dados }, null, 1)], { type: 'application/json' }));
      a.download = `patrickfernando-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    };
    drawUsuarios();
  },
  refresh(name) { if (name === 'usuarios') drawUsuarios(); },
};
