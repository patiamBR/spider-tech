// Cálculo de horários da agenda (sem banco de dados): usado pelo sistema e pela página do cliente.

export const TIPOS_PADRAO = [
  { nome: 'Deixar equipamento para análise', duracao: 30, portal: true },
  { nome: 'Retirar equipamento', duracao: 15, portal: true },
  { nome: 'Orçamento presencial', duracao: 30, portal: true },
  { nome: 'Compra / retirada de produto', duracao: 15, portal: true },
  { nome: 'Visita técnica', duracao: 60, portal: false },
  { nome: 'Outro', duracao: 30, portal: false },
];

export const CONFIG_PADRAO = {
  dias: {
    0: { aberto: false, ini: '08:00', fim: '12:00' },
    1: { aberto: true, ini: '08:00', fim: '18:00', pausaIni: '12:00', pausaFim: '13:00' },
    2: { aberto: true, ini: '08:00', fim: '18:00', pausaIni: '12:00', pausaFim: '13:00' },
    3: { aberto: true, ini: '08:00', fim: '18:00', pausaIni: '12:00', pausaFim: '13:00' },
    4: { aberto: true, ini: '08:00', fim: '18:00', pausaIni: '12:00', pausaFim: '13:00' },
    5: { aberto: true, ini: '08:00', fim: '18:00', pausaIni: '12:00', pausaFim: '13:00' },
    6: { aberto: true, ini: '08:00', fim: '12:00' },
  },
  intervalo: 30,
  capacidade: 1,
  tipos: TIPOS_PADRAO,
  bloqueios: [],
  portalAtivo: true,
  antecedenciaHoras: 2,
  diasPortal: 21,
  confirmarAoAgendar: true,
  lembreteVespera: true,
  horaVespera: '18:00',
  lembreteHoras: true,
  horasAntes: 2,
  confirmarComSim: true,
};

export const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export const toMin = (h) => { const [a, b] = String(h || '0:0').split(':').map(Number); return (a || 0) * 60 + (b || 0); };
export const toHora = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const hojeISO = () => isoLocal(new Date());
export const agoraMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
export const diaSemana = (data) => new Date(data + 'T12:00:00').getDay();
export function addDias(data, n) { const d = new Date(data + 'T12:00:00'); d.setDate(d.getDate() + n); return isoLocal(d); }
export const fmtDataCurta = (data) => new Date(data + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
export const fmtDataLonga = (data) => { const t = new Date(data + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }); return t[0].toUpperCase() + t.slice(1); };
/** Momento (ms) de início do horário. */
export const inicioMs = (data, hora) => new Date(`${data}T${hora || '00:00'}:00`).getTime();

/** Mescla a configuração salva com a padrão (dias e tipos completos). */
export function configCompleta(c = {}) {
  const dias = {};
  for (let i = 0; i < 7; i++) dias[i] = { ...CONFIG_PADRAO.dias[i], ...(c.dias?.[i] || {}) };
  return { ...CONFIG_PADRAO, ...c, dias, tipos: Array.isArray(c.tipos) && c.tipos.length ? c.tipos : TIPOS_PADRAO, bloqueios: Array.isArray(c.bloqueios) ? c.bloqueios : [] };
}

/** Expediente do dia, já considerando folgas e feriados. */
export function expediente(cfg, data) {
  const b = (cfg.bloqueios || []).find((x) => x.data === data);
  if (b) return { aberto: false, motivo: b.motivo || 'Fechado' };
  const d = cfg.dias?.[diaSemana(data)] || {};
  if (!d.aberto) return { aberto: false, motivo: 'Fechado' };
  return { aberto: true, ini: d.ini || '08:00', fim: d.fim || '18:00', pausaIni: d.pausaIni || '', pausaFim: d.pausaFim || '' };
}

/**
 * Horários do dia. ocup = [[iniMin, fimMin], ...] dos agendamentos ativos.
 * Devolve [{ hora, livre, ocupados, passado }].
 */
export function horarios(cfg, data, ocup, duracao, { antecedenciaMin = 0 } = {}) {
  const e = expediente(cfg, data);
  if (!e.aberto) return [];
  const passo = Math.max(5, Number(cfg.intervalo) || 30);
  const cap = Math.max(1, Number(cfg.capacidade) || 1);
  const dur = Math.max(5, Number(duracao) || passo);
  const hoje = hojeISO();
  const limite = data < hoje ? Infinity : data === hoje ? agoraMin() + antecedenciaMin : -Infinity;
  const pI = e.pausaIni ? toMin(e.pausaIni) : null, pF = e.pausaFim ? toMin(e.pausaFim) : null;
  const out = [];
  for (let t = toMin(e.ini); t + dur <= toMin(e.fim); t += passo) {
    const f = t + dur;
    if (pI != null && pF != null && t < pF && f > pI) continue;
    const n = ocup.filter(([a, b]) => t < b && f > a).length;
    const passado = t < limite;
    out.push({ hora: toHora(t), livre: n < cap && !passado, ocupados: n, passado });
  }
  return out;
}

/** Variáveis das mensagens: {nome} {data} {dia} {hora} {tipo} {empresa} {endereco} {link} */
export function preencherAgenda(texto, v) {
  return String(texto || '')
    .replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k] ?? '') : m))
    .replace(/Olá,\s*!/g, 'Olá!').replace(/^,\s*/gm, '').replace(/\n📍\s*\n/g, '\n')
    .replace(/[ \t]+([,.!?])/g, '$1').replace(/ {2,}/g, ' ').trim();
}
