const ARQUIVOS = ['./', 'site.js', 'estilo.css', 'sql-wasm.wasm', 'municipios.json', 'precos.json', 'metais.json', 'chuva.json', 'estrada.json', 'mapa.svg', 'icone-192.png', 'manifest.webmanifest', 'fontes/inter.woff2', 'fontes/sora.woff2'];
const NOME = 'fluxoglobal'; const ESPERA = 4000; let lentaAte = 0;
const enderecos = ARQUIVOS.map((a) => new URL(a, self.location).href);

self.addEventListener('install', (e) => e.waitUntil(caches.open(NOME).then((c) => c.addAll(enderecos)).then(() => self.skipWaiting())));
self.addEventListener('fetch', (e) => {
  const url = e.request.url.split(/[?#]/)[0];
  if (e.request.method !== 'GET' || !enderecos.includes(url)) return;
  const guardado = () => caches.match(url);
  let respondeu = false;
  const rede = fetch(e.request).then(async (r) => {
    respondeu = true;
    if (!r.ok) return (await guardado()) ?? r;
    const copia = r.clone(); await caches.open(NOME).then((c) => c.put(url, copia)).catch(() => {}); return r;
  });
  const demora = new Promise((ok) => setTimeout(ok, Date.now() < lentaAte ? 0 : ESPERA)).then(async () => {
    if (!respondeu) lentaAte = Date.now() + 3e4; return (await guardado()) ?? rede;
  });
  e.waitUntil(rede.catch(() => {}));
  e.respondWith(Promise.race([rede, demora]).catch(async () => (await guardado()) ?? Response.error()));
});
