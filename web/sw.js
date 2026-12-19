// Abre o sistema na hora: guarda no aparelho o código (js, css, ícones, imagens) e as fontes.
// A cada abertura de página confere /versao.json; se mudou, joga fora o código guardado
// antes de servir a página, então nunca mistura versão nova com antiga.
const CODIGO = 'pf-codigo', FONTES = 'pf-fontes';
const MEU = self.location.origin;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

async function conferirVersao() {
  try {
    const r = await fetch('/versao.json', { cache: 'no-store' });
    const v = (await r.json()).v;
    const c = await caches.open(CODIGO);
    const guardada = await c.match('/__versao');
    const antiga = guardada ? await guardada.text() : null;
    if (antiga !== String(v)) {
      await caches.delete(CODIGO);
      await (await caches.open(CODIGO)).put('/__versao', new Response(String(v)));
    }
  } catch { /* sem internet: usa o que tiver */ }
}

async function pagina(req) {
  const versao = conferirVersao();
  try {
    const r = await fetch(req);
    await versao;
    if (r.ok) (await caches.open(CODIGO)).put(req.url.split('?')[0], r.clone());
    return r;
  } catch {
    await versao;
    return (await caches.match(req.url.split('?')[0])) || (await caches.match(MEU + '/sistema.html')) || Response.error();
  }
}

async function guardado(req, nome) {
  const c = await caches.open(nome);
  const achou = await c.match(req);
  if (achou) return achou;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') c.put(req, r.clone());
  return r;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (req.mode === 'navigate' && u.origin === MEU && !u.pathname.startsWith('/__/')) { e.respondWith(pagina(req)); return; }
  if (u.origin === MEU) {
    if (u.pathname.startsWith('/__/') || u.pathname === '/versao.json' || u.pathname === '/sw.js') return;
    if (/^\/(js|css|vendor|img)\//.test(u.pathname)) e.respondWith(guardado(req, CODIGO));
    return;
  }
  if (u.hostname === 'fonts.gstatic.com' || u.hostname === 'fonts.googleapis.com') e.respondWith(guardado(req, FONTES));
});
