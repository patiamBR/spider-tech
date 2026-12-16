import * as DB from '../db.js';
import { esc, icon, waLink, fmtPhone, modal, toast, confirmar, empty, formModal, norm } from '../ui.js';
import { removerComDesfazer } from '../state.js';
import { autocomplete, clientesOrdenados, clienteSub, iniciais } from './common.js';

let el, filtro = '';

const colunas = () => DB.all('kanbanColunas').slice().sort((a, b) => (a.ordem || 0) - (b.ordem || 0));

function abrirCard(card, colId) {
  let cliente = card?.clienteId ? DB.get('clientes', card.clienteId) : null;
  const m = modal({
    title: card ? 'Editar atendimento' : 'Novo atendimento',
    body: `<form id="fk" class="form-grid">
      <label class="field full"><span>Cliente (busque no cadastro ou digite um nome)</span><div class="ac"><input name="nome" value="${esc(card?.nome || '')}" autocomplete="off" required></div></label>
      <label class="field"><span>Telefone / WhatsApp</span><input name="telefone" value="${esc(fmtPhone(card?.telefone) || '')}"></label>
      <label class="field"><span>Coluna</span><select name="coluna">${colunas().map((c) => `<option value="${c.id}" ${c.id === (card?.coluna || colId) ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label>
      <label class="field full"><span>Assunto / última mensagem</span><input name="ultima_mensagem" value="${esc(card?.ultima_mensagem || '')}"></label>
      <label class="field full"><span>Anotações</span><textarea name="notas" rows="3">${esc(card?.notas || '')}</textarea></label></form>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>${icon('check')} Salvar</button>`,
  });
  const f = m.el.querySelector('#fk');
  autocomplete(f.elements.nome, {
    source: clientesOrdenados, label: (c) => c.nome, sub: clienteSub,
    onPick: (c) => { cliente = c; f.elements.nome.value = c.nome; f.elements.telefone.value = fmtPhone(c.telefone); },
  });
  m.el.querySelector('[data-ok]').onclick = async () => {
    const d = Object.fromEntries(['nome', 'telefone', 'coluna', 'ultima_mensagem', 'notas'].map((k) => [k, f.elements[k].value.trim()]));
    if (!d.nome) { f.elements.nome.classList.add('invalid'); return; }
    d.clienteId = cliente && cliente.nome === d.nome ? cliente.id : card?.clienteId || null;
    if (card) await DB.upd('kanban', card.id, d); else await DB.add('kanban', d);
    m.close();
  };
}

function draw() {
  const cols = colunas();
  const q = norm(filtro);
  const cards = DB.all('kanban').filter((k) => !q || norm(`${k.nome} ${k.telefone} ${k.ultima_mensagem} ${k.notas}`).includes(q));
  const board = el.querySelector('#board');
  if (!cols.length) { board.innerHTML = empty('Crie a primeira coluna do quadro.', 'table-columns'); return; }
  const primeira = cols[0].id;
  board.innerHTML = cols.map((c) => {
    const lista = cards.filter((k) => (cols.some((x) => x.id === k.coluna) ? k.coluna : primeira) === c.id).sort((a, b) => (b.atualizadoEm?.seconds || 0) - (a.atualizadoEm?.seconds || 0));
    return `<section class="kcol" data-col="${c.id}">
      <div class="kcol-head"><span>${esc(c.nome)}</span><span class="n">${lista.length}</span><div class="actions">
        <button class="icon-btn" data-addcard="${c.id}" title="Adicionar">${icon('plus')}</button>
        <button class="icon-btn" data-rencol="${c.id}" title="Renomear">${icon('pen')}</button>
        <button class="icon-btn danger" data-delcol="${c.id}" title="Excluir coluna">${icon('trash')}</button></div></div>
      <div class="kcol-body" data-drop="${c.id}">
        ${lista.map((k) => `<article class="kcard" draggable="true" data-card="${k.id}">
          <div class="kcard-top"><span class="avatar sm">${esc(iniciais(k.nome))}</span><div style="min-width:0"><div class="cell-main">${esc(k.nome)}</div><div class="cell-sub mono">${esc(fmtPhone(k.telefone))}</div></div></div>
          ${k.ultima_mensagem || k.notas ? `<p>${esc(k.ultima_mensagem || k.notas)}</p>` : ''}
          <div class="acts">${waLink(k.telefone) ? `<a class="icon-btn wa" href="${waLink(k.telefone)}" target="_blank" rel="noopener" title="Abrir no WhatsApp">${icon('comment')}</a>` : ''}
            ${k.clienteId ? `<a class="icon-btn" href="#/clientes/${k.clienteId}" title="Ficha do cliente">${icon('id-card')}</a>` : ''}
            <button class="icon-btn" data-edit="${k.id}" title="Editar">${icon('pen')}</button><button class="icon-btn danger" data-del="${k.id}" title="Concluir / remover">${icon('check-double')}</button></div>
        </article>`).join('')}
      </div></section>`;
  }).join('');
}

export default {
  title: 'Atendimento',
  mount(e) {
    el = e;
    el.innerHTML = `<div class="page-head"><div><h1>Atendimento</h1><p>Quadro de conversas do WhatsApp: arraste os cartões entre as colunas.</p></div>
      <div class="actions"><div class="search-global" style="width:240px"><i class="fa-solid fa-magnifying-glass"></i><input id="fq" placeholder="Filtrar" value="${esc(filtro)}"></div>
      <button class="btn" id="novaCol">${icon('table-columns')} Nova coluna</button><button class="btn btn-primary" id="novo">${icon('plus')} Novo atendimento</button></div></div>
      <div id="board" class="kanban"></div>`;
    el.querySelector('#fq').oninput = (ev) => { filtro = ev.target.value; draw(); };
    el.querySelector('#novo').onclick = () => abrirCard(null, colunas()[0]?.id);
    el.querySelector('#novaCol').onclick = () => formModal({
      title: 'Nova coluna', fields: [{ name: 'nome', label: 'Nome da coluna', required: true, full: true }],
      async onSave(d) { await DB.add('kanbanColunas', { nome: d.nome, ordem: colunas().length }); },
    });
    const board = el.querySelector('#board');
    board.onclick = async (ev) => {
      const t = (s) => ev.target.closest(s);
      if (t('[data-addcard]')) return abrirCard(null, t('[data-addcard]').dataset.addcard);
      if (t('[data-edit]')) return abrirCard(DB.get('kanban', t('[data-edit]').dataset.edit));
      if (t('[data-del]')) return removerComDesfazer('kanban', DB.get('kanban', t('[data-del]').dataset.del), 'Atendimento');
      if (t('[data-rencol]')) {
        const c = DB.get('kanbanColunas', t('[data-rencol]').dataset.rencol);
        return formModal({ title: 'Renomear coluna', fields: [{ name: 'nome', label: 'Nome', required: true, full: true }], data: c, async onSave(d) { await DB.upd('kanbanColunas', c.id, { nome: d.nome }); } });
      }
      if (t('[data-delcol]')) {
        const c = DB.get('kanbanColunas', t('[data-delcol]').dataset.delcol);
        const cols = colunas();
        if (cols.length <= 1) { toast('O quadro precisa de pelo menos uma coluna.', 'err'); return; }
        const destino = cols.find((x) => x.id !== c.id);
        if (!(await confirmar(`Excluir a coluna “${c.nome}”? Os cartões dela vão para “${destino.nome}”.`))) return;
        const b = DB.batch();
        DB.all('kanban').filter((k) => k.coluna === c.id).forEach((k) => b.update(DB.doc(DB.db, 'kanban', k.id), { coluna: destino.id }));
        b.delete(DB.doc(DB.db, 'kanbanColunas', c.id));
        await b.commit();
      }
    };
    board.addEventListener('dragstart', (ev) => { const c = ev.target.closest('[data-card]'); if (!c) return; ev.dataTransfer.setData('text/plain', c.dataset.card); c.classList.add('drag'); });
    board.addEventListener('dragend', (ev) => ev.target.closest('[data-card]')?.classList.remove('drag'));
    board.addEventListener('dragover', (ev) => { const z = ev.target.closest('[data-drop]'); if (!z) return; ev.preventDefault(); board.querySelectorAll('.over').forEach((x) => x !== z && x.classList.remove('over')); z.classList.add('over'); });
    board.addEventListener('dragleave', (ev) => { const z = ev.target.closest('[data-drop]'); if (z && !z.contains(ev.relatedTarget)) z.classList.remove('over'); });
    board.addEventListener('drop', async (ev) => {
      const z = ev.target.closest('[data-drop]'); if (!z) return;
      ev.preventDefault(); z.classList.remove('over');
      const id = ev.dataTransfer.getData('text/plain');
      const card = DB.get('kanban', id);
      if (card && card.coluna !== z.dataset.drop) await DB.upd('kanban', id, { coluna: z.dataset.drop });
    });
    draw();
  },
  refresh(name) { if (['kanban', 'kanbanColunas'].includes(name)) draw(); },
};
