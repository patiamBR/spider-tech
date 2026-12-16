// QR Code (biblioteca guardada no próprio sistema): devolve um SVG em data URL
import qrcode from '/vendor/qrcode.mjs';
export function qrSVG(texto, cor = '#1d2129') {
  const q = qrcode(0, 'M');
  q.addData(texto); q.make();
  const n = q.getModuleCount(), m = 2;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="${cor}"/></svg>`;
  return 'data:image/svg+xml;base64,' + btoa(svg);
}
// Versão PNG (mais segura para o PDF)
export function qrPNG(texto, px = 6) {
  const q = qrcode(0, 'M');
  q.addData(texto); q.make();
  const n = q.getModuleCount(), m = 2, lado = (n + 2 * m) * px;
  const c = document.createElement('canvas'); c.width = c.height = lado;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, lado, lado); g.fillStyle = '#1d2129';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + m) * px, (r + m) * px, px, px);
  return c.toDataURL('image/png');
}
