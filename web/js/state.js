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
  ['Orçamento recusado', 'err'],
  ['Entregue', 'ok'],
  ['Cancelado', 'err'],
];
export const OS_ABERTAS = (o) => !['Finalizado', 'Entregue', 'Cancelado', 'Orçamento recusado'].includes(o.status);
// Garantia: vence N dias depois da conclusão. Devolve { ate: 'AAAA-MM-DD', ativa: bool } ou null
export function garantiaOS(o) {
  const ini = o.data_conclusao || (o.status === 'Entregue' ? o.data_final : '');
  if (!ini || !o.garantia_dias || o.status === 'Orçamento recusado') return null;
  const d = new Date(ini + 'T12:00:00'); d.setDate(d.getDate() + Number(o.garantia_dias));
  const ate = d.toISOString().slice(0, 10);
  return { ate, ativa: ate >= new Date().toISOString().slice(0, 10) };
}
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

// Taxa de análise/orçamento cobrada se o cliente não aprovar o serviço (Configurações; padrão R$ 50).
export const taxaAnalise = () => { const v = Number(state.empresa?.taxa_analise); return Number.isFinite(v) && state.empresa?.taxa_analise !== '' && state.empresa?.taxa_analise != null ? v : 50; };
export const PRE_APROVACAO = ['Orçamento', 'Aguardando Análise', 'Aguardando Aprovação'];

// Checklist de testes do laudo técnico, por tipo de equipamento. Resultado: 'ok' | 'defeito' (ausente = não testado)
export const CHECKLISTS = {
  notebook: ['Liga e inicializa', 'Tela (imagem, manchas, pixels)', 'Dobradiças e carcaça', 'Teclado', 'Touchpad', 'Bateria (carga e saúde)', 'Carregador e conector de energia', 'Portas USB', 'Saída de vídeo (HDMI)', 'Wi-Fi', 'Bluetooth', 'Webcam', 'Microfone', 'Alto-falantes', 'Entrada de fone', 'Armazenamento (saúde SSD/HD)', 'Memória RAM', 'Temperatura e ventoinha', 'Sistema operacional'],
  pc: ['Liga e inicializa', 'Fonte de alimentação', 'Placa-mãe', 'Processador (temperatura)', 'Memória RAM', 'Armazenamento (saúde SSD/HD)', 'Placa de vídeo', 'Saídas de vídeo', 'Portas USB frontais', 'Portas USB traseiras', 'Rede cabeada', 'Wi-Fi', 'Áudio', 'Coolers e ventoinhas', 'Botões power e reset', 'Sistema operacional'],
  console: ['Liga e inicializa', 'Imagem pela saída HDMI', 'Leitor de disco', 'Armazenamento', 'Controle (botões e analógicos)', 'Pareamento do controle', 'Portas USB', 'Wi-Fi e rede', 'Bluetooth', 'Ventoinha e temperatura', 'Fonte de energia', 'Atualização do sistema', 'Teste de jogo prolongado'],
};
export const CHECKLIST_NOMES = { notebook: 'Notebook', pc: 'Computador (PC)', console: 'Console' };
export const checklistPadrao = (equip) => /note|ultrab|macbook/i.test(equip || '') ? 'notebook' : /console|playstation|ps[2-5]|xbox|nintendo|switch/i.test(equip || '') ? 'console' : /desk|comput|pc\b|gabinete/i.test(equip || '') ? 'pc' : '';
