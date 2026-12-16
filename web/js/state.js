import * as DB from './db.js';
import { toast, badge } from './ui.js';

export const state = { user: null, empresa: {} };

export const OS_STATUS = [
  ['Orçamento', 'violet'],
  ['Aguardando Análise', 'gray'],
  ['Aguardando Aprovação', 'warn'],
  ['Aguardando Peças', 'warn'],
  ['Em Andamento', 'info'],
  ['Finalizado', 'ok'],
  ['Entregue', 'ok'],
  ['Cancelado', 'err'],
];
export const OS_ABERTAS = (o) => !['Finalizado', 'Entregue', 'Cancelado'].includes(o.status);
export const statusBadge = (s) => badge(s || '—', (OS_STATUS.find(([n]) => n === s) || [0, 'gray'])[1]);
export const PRIORIDADES = ['Baixa', 'Normal', 'Alta', 'Emergência'];
export const FORMAS_PGTO = ['Dinheiro', 'Pix', 'Cartão de Débito', 'Cartão de Crédito', 'Boleto', 'Transferência'];

export const isAdmin = () => !!state.user?.admin;

// Exclui com opção de desfazer (recria o documento com os mesmos dados).
export async function removerComDesfazer(col, item, label) {
  const { id, ...data } = item;
  await DB.del(col, id);
  toast(`${label} excluído.`, 'ok', {
    label: 'Desfazer',
    run: async () => { await DB.put(col, id, data); toast('Restaurado.'); },
  });
}

export const tecnicos = () => DB.all('usuarios').filter((u) => u.ativo !== false).sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
