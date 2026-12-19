// Utilitários de interface: escape, formatação, modal, toast, confirmação, formulários.

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = (v) => brl.format(Number(v) || 0);
export const num = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  return Number.isFinite(n) ? n : 0;
};
export const today = () => new Date().toISOString().slice(0, 10);
export const fmtDate = (v) => {
  if (!v) return '—';
  const d = typeof v === 'string' ? new Date(v.length === 10 ? v + 'T12:00:00' : v) : v.toDate ? v.toDate() : new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR');
};
export const fmtDateTime = (v) => {
  if (!v) return '—';
  const d = v.toDate ? v.toDate() : new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
};
export const digits = (v) => String(v ?? '').replace(/\D/g, '');
export const fmtPhone = (v) => {
  const d = digits(v).replace(/^55(?=\d{10,11}$)/, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return v || '';
};
export const waLink = (phone, text = '') => {
  let d = digits(phone);
  if (!d) return null;
  if (d.length <= 11) d = '55' + d;
  return `https://wa.me/${d}${text ? '?text=' + encodeURIComponent(text) : ''}`;
};
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const icon = (name) => `<i class="fa-solid fa-${name}"></i>`;

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- Toast ----------
export function toast(msg, type = 'ok', action) {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { action.run(); el.remove(); };
    el.appendChild(b);
  }
  box.appendChild(el);
  setTimeout(() => el.classList.add('out'), action ? 6000 : 3200);
  setTimeout(() => el.remove(), action ? 6400 : 3600);
}

// ---------- Modal ----------
export function modal({ title, body, size = '', foot = '', onMount }) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-back';
  wrap.innerHTML = `
    <div class="modal ${size}" role="dialog" aria-modal="true">
      <header class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Fechar">${icon('xmark')}</button></header>
      <div class="modal-body">${body}</div>
      ${foot ? `<footer class="modal-foot">${foot}</footer>` : ''}
    </div>`;
  const close = () => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 150); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  wrap.querySelectorAll('[data-close]').forEach((b) => (b.onclick = close));
  document.addEventListener('keydown', onKey);
  document.body.appendChild(wrap);
  const first = wrap.querySelector('input:not([type=hidden]),select,textarea');
  if (first) setTimeout(() => first.focus(), 30);
  onMount?.(wrap, close);
  return { el: wrap, close };
}

export function confirmar(msg, { ok = 'Excluir', danger = true } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: 'Confirmar',
      body: `<p class="confirm-text">${esc(msg)}</p>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(ok)}</button>`,
    });
    m.el.querySelector('[data-ok]').onclick = () => { done = true; resolve(true); m.close(); };
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!done) resolve(false); } });
    obs.observe(document.body, { childList: true });
  });
}

// ---------- Formulários ----------
// fields: [{name,label,type,options,required,full,placeholder,step,rows}]
export function formFields(fields, data = {}) {
  return `<div class="form-grid">${fields
    .map((f) => {
      const v = data[f.name] ?? f.value ?? '';
      const req = f.required ? 'required' : '';
      const cls = f.full ? 'field full' : f.half ? 'field' : 'field';
      const ph = f.placeholder ? `placeholder="${esc(f.placeholder)}"` : '';
      let input;
      if (f.type === 'select') {
        input = `<select name="${f.name}" ${req}>${f.options
          .map((o) => {
            const [val, lab] = Array.isArray(o) ? o : [o, o];
            return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`;
          })
          .join('')}</select>`;
      } else if (f.type === 'textarea') {
        input = `<textarea name="${f.name}" rows="${f.rows || 3}" ${req} ${ph}>${esc(v)}</textarea>`;
      } else if (f.type === 'money') {
        input = `<div class="input-prefix"><span>R$</span><input name="${f.name}" inputmode="decimal" value="${esc(v === '' ? '' : String(Number(v).toFixed(2)).replace('.', ','))}" ${req} ${ph}></div>`;
      } else {
        const im = f.inputmode || (/telefone|celular|whats/i.test(f.name) ? 'tel' : /^(cep|documento|cpf|cnpj|numero|imei|codigo)$/i.test(f.name) ? 'numeric' : f.type === 'number' ? 'decimal' : '');
        const ac = /telefone|celular/i.test(f.name) ? 'tel' : f.type === 'email' ? 'email' : /^cep$/i.test(f.name) ? 'postal-code' : '';
        input = `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${im ? `inputmode="${im}"` : ''} ${ac ? `autocomplete="${ac}"` : ''} ${f.step ? `step="${f.step}"` : ''} ${req} ${ph} ${f.list ? `list="${f.list}"` : ''}>`;
      }
      return `<label class="${cls}"><span>${esc(f.label)}${f.required ? ' <b>*</b>' : ''}</span>${input}</label>`;
    })
    .join('')}</div>`;
}

export function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    const el = form.elements[f.name];
    if (!el) continue;
    let v = el.value.trim();
    if (f.type === 'money' || f.type === 'number') v = num(v);
    out[f.name] = v;
  }
  return out;
}

// Modal com formulário; onSave(data) pode lançar erro para manter aberto.
export function formModal({ title, fields, data, onSave, size, extra = '', saveLabel = 'Salvar' }) {
  return modal({
    title,
    size,
    body: `<form id="mform" novalidate>${formFields(fields, data)}${extra}</form>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-save>${icon('check')} ${esc(saveLabel)}</button>`,
    onMount(el, close) {
      const form = el.querySelector('#mform');
      const save = async () => {
        for (const f of fields) {
          if (f.required && !String(form.elements[f.name]?.value || '').trim()) {
            form.elements[f.name].focus();
            form.elements[f.name].classList.add('invalid');
            toast(`Preencha: ${f.label}`, 'err');
            return;
          }
        }
        const btn = el.querySelector('[data-save]');
        btn.disabled = true;
        try {
          await onSave(readForm(form, fields), form);
          close();
        } catch (e) {
          console.error(e);
          toast(e.message || 'Não foi possível salvar.', 'err');
        } finally {
          btn.disabled = false;
        }
      };
      el.querySelector('[data-save]').onclick = save;
      form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
      form.addEventListener('input', (e) => e.target.classList.remove('invalid'));
    },
  });
}

export const badge = (txt, tone = 'gray') => `<span class="badge b-${tone}">${esc(txt)}</span>`;

export const empty = (msg, ic = 'inbox') => `<div class="empty">${icon(ic)}<p>${esc(msg)}</p></div>`;

// Paginação simples em memória
export function paginate(list, page, per = 25) {
  const pages = Math.max(1, Math.ceil(list.length / per));
  const p = Math.min(Math.max(1, page), pages);
  return { items: list.slice((p - 1) * per, p * per), page: p, pages, total: list.length };
}
export function pager({ page, pages, total }, label = 'registros') {
  if (pages <= 1) return `<div class="pager"><span>${total} ${label}</span></div>`;
  return `<div class="pager"><span>${total} ${label}</span><div>
    <button class="btn btn-sm" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>${icon('chevron-left')}</button>
    <span class="pg">${page} / ${pages}</span>
    <button class="btn btn-sm" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>${icon('chevron-right')}</button></div></div>`;
}

// Navegação por endereço limpo (/os/2, /clientes/15) sem recarregar a página.
export function go(path, { replace = false } = {}) {
  if (path.startsWith('#')) path = path.slice(1);
  if (!path.startsWith('/')) path = '/' + path;
  if (path === location.pathname) { window.dispatchEvent(new Event('rota')); return; }
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  window.dispatchEvent(new Event('rota'));
}

// Celular: as tabelas viram cartões, e cada célula leva o nome da coluna (data-label)
function rotularTabelas(raiz = document) {
  for (const t of raiz.querySelectorAll ? raiz.querySelectorAll('table.tbl') : []) {
    const cab = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    if (!cab.length) continue;
    for (const tr of t.querySelectorAll('tbody tr')) {
      [...tr.children].forEach((td, i) => { if (cab[i] && !td.hasAttribute('data-label')) td.setAttribute('data-label', cab[i]); });
    }
  }
}
if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  let pend = false;
  new MutationObserver(() => { if (pend) return; pend = true; requestAnimationFrame(() => { pend = false; rotularTabelas(); }); })
    .observe(document.documentElement, { childList: true, subtree: true });
}
