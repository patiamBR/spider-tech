// Estilo dos documentos (OS/orçamento) e geração de PDF no aparelho. Sem dependência do banco:
// usado pelo sistema e pela página do cliente.
export const CSS = `
*{box-sizing:border-box}html,body{margin:0;background:#fff}
body{font-family:Inter,-apple-system,'Segoe UI',Arial,sans-serif;color:#1d2129;font-size:11.5px;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pg{width:190mm;margin:0 auto;padding:4mm 0}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:12px;border-bottom:3px solid #c8223a}
.emp{display:flex;gap:12px;align-items:center}.emp img{width:46px;height:54px;object-fit:contain}
.emp h1{font-size:17px;margin:0 0 2px;letter-spacing:-.02em;color:#1d2129}.emp > div > div{color:#5b616b;font-size:10.5px}
.num{text-align:right}.num .tag{display:inline-block;background:#c8223a;color:#fff;font-weight:700;font-size:10px;letter-spacing:.08em;text-transform:uppercase;padding:3px 9px;border-radius:99px}
.num h2{font-size:22px;margin:6px 0 2px;letter-spacing:-.02em}.num div{color:#5b616b;font-size:10.5px}
h3{font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;color:#c8223a;margin:16px 0 6px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;background:#f4f5f7;border-radius:10px;padding:10px 12px}
.grid b{color:#5b616b;font-weight:600;display:inline-block;min-width:80px}
.box{background:#f4f5f7;border-radius:10px;padding:10px 12px;white-space:pre-wrap}
table{width:100%;border-collapse:collapse}th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:#5b616b;border-bottom:1.5px solid #d9dce1;padding:6px 8px}
td{padding:7px 8px;border-bottom:1px solid #eceef1}td.r,th.r{text-align:right;white-space:nowrap}
.tot{margin-left:auto;width:62mm;margin-top:8px}.tot div{display:flex;justify-content:space-between;padding:3px 8px}
.tot .g{background:#1d2129;color:#fff;border-radius:8px;font-size:14px;font-weight:800;padding:8px 10px;margin-top:4px}
.aviso{border:1.5px solid #f0b429;background:#fff8e6;border-radius:10px;padding:9px 12px;margin-top:14px}
.leg{color:#5b616b;font-size:10px;white-space:pre-wrap}
.sign{display:flex;gap:40px;margin-top:46px}.sign div{flex:1;border-top:1px solid #1d2129;text-align:center;padding-top:5px;font-size:10.5px}
.qr{display:flex;gap:12px;align-items:center;margin-top:16px;padding:10px 12px;border:1px solid #e3e5e9;border-radius:10px}.qr img{width:84px;height:84px}.qr b{display:block;font-size:12px}.qr span{color:#5b616b;font-size:10.5px;word-break:break-all}
.sign img{height:54px;display:block;margin:0 auto -4px;object-fit:contain}
.ck{display:grid;grid-template-columns:1fr 1fr;gap:2px 18px;background:#f4f5f7;border-radius:10px;padding:8px 12px}.ck div{display:flex;justify-content:space-between;gap:8px;padding:2px 0;border-bottom:1px solid #e6e8ec}.ck b{font-size:10.5px}.ck .ok{color:#15803d}.ck .df{color:#b91c1c}.ck .nt{color:#8a909a;font-weight:400}
.foot{margin-top:18px;text-align:center;color:#8a909a;font-size:9.5px}
@page{size:A4;margin:10mm}
`;

let libPDF;
function carregarPDF() {
  libPDF ||= new Promise((ok, err) => {
    const s = document.createElement('script');
    s.src = '/vendor/html2pdf.bundle.min.js';
    s.onload = () => ok(window.html2pdf); s.onerror = () => { libPDF = null; err(new Error('Sem conexão para gerar o PDF.')); };
    document.head.appendChild(s);
  });
  return libPDF;
}

// Mesmo estilo do documento, mas restrito a .pdoc (o PDF é montado dentro da página do sistema).
const CSS_PDF = CSS.replace(/@page\{[^}]*\}/g, '').replace(/(^|\})([^{}]+)\{/g, (m, fim, sel) =>
  `${fim}${sel.split(',').map((x) => { x = x.trim(); return x === '*' ? '.pdoc *' : /^(html|body)$/.test(x) ? '.pdoc' : `.pdoc ${x}`; }).join(',')}{`);

export async function gerarPDF(corpo) {
  const html2pdf = await carregarPDF();
  await document.fonts?.ready;
  return html2pdf().set({
    margin: [8, 0, 8, 0], image: { type: 'jpeg', quality: 0.95 },
    html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', windowWidth: 794, width: 794, scrollX: 0, scrollY: 0, x: 0, y: 0 },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }, pagebreak: { mode: ['css', 'legacy'] },
  }).from(`<div class="pdoc" style="width:794px;background:#fff"><style>${CSS_PDF}</style>${corpo}</div>`, 'string').outputPdf('blob');
}

