// Pix "copia e cola" (BR Code / EMV) com valor, gerado no aparelho a partir da chave cadastrada nas Configurações.
const campo = (id, v) => id + String(v.length).padStart(2, '0') + v;
const limpa = (s, n) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 .,-]/g, '').trim().slice(0, n);

function crc16(s) {
  let c = 0xffff;
  for (let i = 0; i < s.length; i++) {
    c ^= s.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) c = c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1;
  }
  return (c & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

// Ajusta a chave ao formato que os bancos esperam
export function normalizarChave(tipo, chave) {
  const k = String(chave || '').trim();
  const d = k.replace(/\D/g, '');
  if (tipo === 'celular') return '+55' + d.replace(/^55(?=\d{10,11}$)/, '');
  if (tipo === 'cpf') return d;
  if (tipo === 'email') return k.toLowerCase();
  return k; // aleatória
}

export function validarChave(tipo, chave) {
  const k = normalizarChave(tipo, chave);
  if (tipo === 'cpf') return /^(\d{11}|\d{14})$/.test(k);
  if (tipo === 'celular') return /^\+55\d{10,11}$/.test(k);
  if (tipo === 'email') return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(k);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k);
}

// emp: config/empresa (pix_tipo, pix_chave, pix_nome, pix_cidade). valor em reais; txid opcional (ex.: OS12)
export function pixPayload(emp, valor, txid = '***', descricao = '') {
  const chave = normalizarChave(emp.pix_tipo, emp.pix_chave);
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', chave) + (descricao ? campo('02', limpa(descricao, 40)) : '');
  let p = campo('00', '01') + campo('26', conta) + campo('52', '0000') + campo('53', '986');
  if (valor > 0) p += campo('54', Number(valor).toFixed(2));
  p += campo('58', 'BR') + campo('59', limpa(emp.pix_nome || emp.nome_fantasia, 25) || 'RECEBEDOR') + campo('60', limpa(emp.pix_cidade || emp.cidade, 15) || 'BRASIL');
  p += campo('62', campo('05', String(txid).replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***'));
  p += '6304';
  return p + crc16(p);
}

export const pixConfigurado = (emp) => !!(emp?.pix_chave && validarChave(emp.pix_tipo, emp.pix_chave));
