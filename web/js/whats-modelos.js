// Mensagens prontas do WhatsApp (editáveis em Configurações) e avisos automáticos de status da OS.
// Variáveis: {nome} {empresa} {os} {equipamento} {status} {valor} {link} {horario} {endereco}
import * as DB from './db.js';
import { money, toast } from './ui.js';
import { state } from './state.js';
import * as W from './whats.js';
import { totaisOS } from './views/os.js';
import { tokenDoCliente, linkPortal } from './portal-sync.js';

export const VARIAVEIS = ['nome', 'empresa', 'os', 'equipamento', 'status', 'valor', 'link', 'horario', 'endereco'];

export const MODELOS_PADRAO = [
  { titulo: 'Saudação', texto: 'Olá, {nome}! Aqui é da {empresa}. Como posso ajudar?' },
  { titulo: 'Recebemos o aparelho', texto: '{nome}, recebemos seu {equipamento} (OS #{os}). Vamos analisar e já te passo o orçamento.' },
  { titulo: 'Orçamento', texto: '{nome}, o orçamento do seu {equipamento} (OS #{os}) ficou em {valor}. Posso seguir com o serviço?' },
  { titulo: 'Aparelho pronto', texto: 'Boa notícia, {nome}! Seu {equipamento} (OS #{os}) está pronto para retirada.' },
  { titulo: 'Acompanhar OS', texto: 'Por este link você acompanha sua OS #{os}: {link}' },
  { titulo: 'Horário', texto: 'Nosso horário: {horario}.' },
  { titulo: 'Endereço', texto: 'Nosso endereço: {endereco}.' },
  { titulo: 'Aguarde', texto: 'Só um instante, por favor, que já te respondo.' },
  { titulo: 'Obrigado', texto: 'Obrigado pela preferência, {nome}! Qualquer coisa é só chamar.' },
];

// Avisos enviados sozinhos quando a OS muda para o status (cada um liga/desliga em Configurações)
export const AVISOS_PADRAO = {
  'Aguardando Análise': 'Olá, {nome}! Recebemos seu {equipamento} (OS #{os}). Assim que analisarmos, te passamos o orçamento.',
  'Aguardando Aprovação': 'Olá, {nome}! O orçamento do seu {equipamento} (OS #{os}) ficou em *{valor}*. Podemos seguir com o serviço?',
  'Aguardando Peças': '{nome}, o serviço do seu {equipamento} (OS #{os}) está aguardando a chegada de peças. Avisamos assim que chegarem.',
  'Em Andamento': '{nome}, o serviço do seu {equipamento} (OS #{os}) foi aprovado e já está em andamento. 🔧',
  'Finalizado': 'Boa notícia, {nome}! Seu {equipamento} (OS #{os}) está pronto para retirada. ✅ Valor: *{valor}*.',
  'Entregue': 'Olá, {nome}! Seu {equipamento} foi entregue. ✅\n\nMuito obrigado por escolher a *{empresa}*! Por este link você acompanha a OS #{os}, o laudo e a garantia:\n{link}\n\nQualquer coisa, é só chamar por aqui.',
};

export const modelos = () => {
  const l = W.configWhats().modelos;
  return Array.isArray(l) && l.length ? l : MODELOS_PADRAO;
};
export const avisos = () => ({ ...AVISOS_PADRAO, ...(W.configWhats().avisos || {}) });
export const avisosLigados = () => W.configWhats().avisosLigados || {};

/** Dados para as variáveis. Só busca o link do portal se o texto pedir. */
export async function contexto({ cliente, os, nomeContato } = {}, texto = '') {
  const emp = { ...(DB.get('config', 'empresa') || {}), ...(state.empresa || {}) };
  let link = '';
  const cid = cliente?.id || os?.clienteId;
  if (texto.includes('{link}') && cid) {
    try { const t = await tokenDoCliente(cid); if (t) link = linkPortal(t); } catch { /* sem link */ }
  }
  return {
    nome: String(cliente?.nome || os?.clienteNome || nomeContato || '').trim().split(/\s+/)[0] || '',
    empresa: emp.nome_fantasia || 'Patrick Fernando Tecnologia',
    os: os?.numero ?? '',
    equipamento: os ? [os.equipamento, os.marcaModelo].filter(Boolean).join(' ') || 'aparelho' : 'aparelho',
    status: os?.status || '',
    valor: os ? money(totaisOS(os).total) : '',
    link,
    horario: emp.horario || 'segunda a sexta, das 8h às 18h, e sábado das 8h às 12h',
    endereco: [emp.endereco, emp.cidade].filter(Boolean).join(' — '),
  };
}

/** Troca as variáveis e limpa o que ficou vazio (", ," / espaço antes de pontuação). */
export function preencher(texto, ctx) {
  return String(texto)
    .replace(/\{(\w+)\}/g, (m, k) => (k in ctx ? String(ctx[k] ?? '') : m))
    .replace(/,\s*([!?.])/g, '$1').replace(/Olá,\s*!/g, 'Olá!').replace(/^,\s*/gm, '')
    .replace(/[ \t]+([,.!?])/g, '$1').replace(/ {2,}/g, ' ').trim();
}

/** Aviso automático ao mudar o status da OS. Devolve true se enviou. */
export async function avisarStatus(o, status) {
  if (!avisosLigados()[status]) return false;
  const cli = DB.get('clientes', o.clienteId) || {};
  const fone = cli.telefone || o.clienteTelefone;
  if (!fone) return false;
  const modelo = avisos()[status];
  if (!modelo) return false;
  try {
    const os = { ...o, status };
    const txt = preencher(modelo, await contexto({ cliente: cli, os }, modelo));
    const id = await W.conversaPorTelefone(fone, cli.nome || o.clienteNome);
    const emp = state.empresa?.nome_fantasia || DB.get('config', 'empresa')?.nome_fantasia;
    await W.enviarTexto(id, txt, undefined, { assinarComo: emp });
    toast(`Cliente avisado pelo WhatsApp (${status}).`, 'ok', { label: 'Ver conversa', run: () => import('./ui.js').then((u) => u.go(`/whatsapp/${id}`)) });
    return true;
  } catch (e) {
    toast(`Aviso no WhatsApp não foi: ${e.message}`, 'err');
    return false;
  }
}
