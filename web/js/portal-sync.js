// Mantém o "portal do cliente" atualizado: para cada cliente com OS, grava em portal/{token}
// uma cópia só com o que o cliente pode ver. O token secreto fica no cadastro do cliente.
import * as DB from './db.js';
import { state } from './state.js';

// Código curto e legível (10 caracteres, sem letras ambíguas): ~50 bits, impossível de adivinhar na prática.
const ALFA = 'abcdefghjkmnpqrstuvwxyz23456789';
export function novoToken() {
  const b = crypto.getRandomValues(new Uint8Array(10));
  return [...b].map((x) => ALFA[x % ALFA.length]).join('');
}
const curto = (t) => /^[a-z2-9]{10}$/.test(t || '');

export const linkPortal = (token) => `${location.origin}/${curto(token) ? 'acompanhe' : 'c'}/${token}`;

// Garante que o cliente tenha token; devolve o token.
export async function tokenDoCliente(clienteId) {
  const c = DB.get('clientes', clienteId);
  if (!c) return null;
  if (curto(c.portalToken)) return c.portalToken;
  const t = novoToken();
  await publicar(clienteId, t);
  await DB.upd('clientes', clienteId, { portalToken: t });
  if (c.portalToken) await DB.del('portal', c.portalToken).catch(() => {}); // troca o link longo antigo pelo curto
  return t;
}

function resumo(clienteId) {
  const c = DB.get('clientes', clienteId) || {};
  const e = state.empresa || DB.get('config', 'empresa') || {};
  const oss = DB.all('os').filter((o) => o.clienteId === clienteId && o.status !== 'Cancelado').sort((a, b) => (b.numero || 0) - (a.numero || 0));
  return {
    cliente: (c.nome || '').split(' ')[0],
    contato: { nome: c.nome || '' }, // só o nome, para preencher o cadastro (telefone e e-mail não ficam no link)
    empresa: { nome: e.nome_fantasia || 'Patrick Fernando Tecnologia', whatsapp: e.whatsapp || '', telefone: e.telefone || '', endereco: [e.endereco, e.cidade && `${e.cidade}/${e.uf || ''}`].filter(Boolean).join(' — '), garantia: e.termo_garantia || '', taxa: e.taxa_analise == null || e.taxa_analise === '' ? 50 : Number(e.taxa_analise) || 0 },
    // Horários marcados na loja (do último mês em diante); o cliente vê e pode pedir outro
    agenda: DB.all('agendamentos').filter((a) => a.clienteId === clienteId && a.data >= new Date(Date.now() - 30 * 864e5).toLocaleDateString('sv-SE'))
      .sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora)).slice(-20)
      .map((a) => ({ data: a.data, hora: a.hora, tipo: a.tipo || '', status: a.status, equipamento: a.equipamento || '', osId: a.osId || '', osNumero: a.osNumero || null })),
    compras: DB.all('vendas').filter((v) => v.clienteId === clienteId).sort((a, b) => (b.numero || 0) - (a.numero || 0)).slice(0, 30)
      .map((v) => ({ numero: v.numero, data: v.data || '', forma: v.forma_pagamento || '', total: v.total || 0, itens: (v.itens || []).map((i) => ({ nome: i.nome, qtd: i.qtd })) })),
    os: oss.map((o) => ({
      numero: o.numero, status: o.status, equipamento: o.equipamento || '', modelo: o.marcaModelo || '', defeito: o.defeito || '', laudo: o.laudo || '',
      checklist: o.checklist?.tipo ? { nome: { notebook: 'Notebook', pc: 'Computador (PC)', console: 'Console' }[o.checklist.tipo] || '', itens: Object.entries(o.checklist.itens || {}).map(([n, v]) => ({ n, v })) } : null,
      entrada: o.data_inicial || '', previsao: o.data_final || '', conclusao: o.data_conclusao || '', garantia_dias: o.garantia_dias || 0,
      fotos: (o.fotos || []).map((f) => ({ id: f.id, etapa: f.etapa })),
      assinaturas: o.assinaturas || {},
      itens: (o.itens || []).map((i) => ({ nome: i.nome, qtd: i.qtd, preco: i.preco })), desconto: o.desconto || 0, total: o.total || 0,
      etapas: (o.historico || []).filter((h) => /^Status|^OS aberta/.test(h.txt)).map((h) => ({ em: h.em, txt: h.txt.replace(/^Status: .* → /, '').replace(/^OS aberta \((.*)\)$/, '$1') })),
    })),
  };
}

async function publicar(clienteId, token) {
  await DB.put('portal', token, resumo(clienteId));
}

// Observa mudanças e republica só o que mudou (guarda uma assinatura por cliente).
const assin = new Map(JSON.parse(localStorage.getItem('st-portal') || '[]'));
let timer;
export function iniciarSyncPortal() {
  DB.onChange((name) => {
    if (!['os', 'clientes', 'config', 'vendas', 'agendamentos'].includes(name)) return;
    clearTimeout(timer);
    timer = setTimeout(sincronizar, 300);
  });
  // Ao fechar ou esconder a aba, publica na hora (a gravação fica guardada no aparelho e segue mesmo offline)
  const agora = () => { clearTimeout(timer); sincronizar(); };
  addEventListener('pagehide', agora);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') agora(); });
}
// Publica já, sem esperar (usado logo após salvar uma OS)
export const publicarAgora = () => { clearTimeout(timer); return sincronizar(); };
async function sincronizar() {
  if (!DB.ready('os') || !DB.ready('clientes')) return;
  const ids = new Set([...DB.all('os'), ...DB.all('vendas'), ...DB.all('agendamentos')].map((o) => o.clienteId).filter(Boolean));
  for (const id of ids) {
    const c = DB.get('clientes', id);
    if (!c?.portalToken) continue; // só quem já recebeu link
    const r = resumo(id);
    const s = JSON.stringify(r);
    if (assin.get(c.portalToken) === s) continue;
    try { await DB.put('portal', c.portalToken, r); assin.set(c.portalToken, s); } catch (e) { console.error('portal', e); }
  }
  localStorage.setItem('st-portal', JSON.stringify([...assin].slice(-300)));
}
