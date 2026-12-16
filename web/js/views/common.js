import * as DB from '../db.js';
import { esc, norm, fmtPhone, digits } from '../ui.js';

// Campo de busca com sugestões (clientes, produtos, serviços).
// mount(input, { source: () => items, label: item => str, sub: item => str, onPick })
export function autocomplete(input, { source, label, sub = () => '', onPick, max = 12, extra }) {
  const wrap = input.closest('.ac') || input.parentElement;
  let box = document.createElement('div');
  box.className = 'ac-list hidden';
  wrap.appendChild(box);
  let items = [];
  let sel = 0;
  const draw = () => {
    const q = norm(input.value.trim());
    const qd = digits(input.value);
    items = source()
      .filter((it) => !q || norm(label(it) + ' ' + sub(it)).includes(q) || (qd.length >= 4 && digits(sub(it)).includes(qd)))
      .slice(0, max);
    sel = 0;
    const extraBtn = extra ? `<button type="button" data-extra><strong>${esc(extra.label(input.value.trim()))}</strong></button>` : '';
    box.innerHTML = items.map((it, i) => `<button type="button" data-i="${i}" class="${i === 0 ? 'sel' : ''}">${esc(label(it))}<br><small>${esc(sub(it))}</small></button>`).join('') + extraBtn;
    box.classList.toggle('hidden', !items.length && !extra);
  };
  const pick = (i) => { const it = items[i]; if (!it) return; onPick(it); box.classList.add('hidden'); };
  input.addEventListener('input', draw);
  input.addEventListener('focus', draw);
  input.addEventListener('keydown', (e) => {
    const btns = [...box.querySelectorAll('button[data-i]')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!btns.length) return;
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
      btns.forEach((b, i) => b.classList.toggle('sel', i === sel));
    } else if (e.key === 'Enter' && !box.classList.contains('hidden') && items.length) { e.preventDefault(); pick(sel); }
    else if (e.key === 'Escape') box.classList.add('hidden');
  });
  box.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.extra !== undefined) { extra.run(input.value.trim()); box.classList.add('hidden'); return; }
    pick(Number(b.dataset.i));
  });
  input.addEventListener('blur', () => setTimeout(() => box.classList.add('hidden'), 120));
}

export const clientesOrdenados = () => DB.all('clientes').slice().sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
export const clienteSub = (c) => [fmtPhone(c.telefone), c.documento].filter(Boolean).join(' · ');
export const iniciais = (n) => String(n || '?').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
