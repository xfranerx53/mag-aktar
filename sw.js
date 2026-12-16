// MAG Aktar service worker: kabuk önbelleği + paylaşım hedefi
const VER = 'v2';
const SHELL = `mag-aktar-shell-${VER}`;
const INBOX = 'mag-aktar-inbox';
const FILES = ['./', './index.html', './config.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('mag-aktar-shell-') && k !== SHELL).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);

  // Paylaş menüsünden gelen dosyalar
  if (req.method === 'POST' && url.pathname.endsWith('/share')) {
    e.respondWith((async () => {
      try {
        const fd = await req.formData();
        const cache = await caches.open(INBOX);
        for (const k of await cache.keys()) await cache.delete(k);
        const files = fd.getAll('files').filter(f => f && f.name);
        let i = 0;
        for (const f of files) {
          await cache.put(`/inbox/${i++}`, new Response(f, { headers: { 'x-name': encodeURIComponent(f.name), 'content-type': f.type || 'application/octet-stream' } }));
        }
        const text = [fd.get('title'), fd.get('text'), fd.get('url')].filter(Boolean).join('\n');
        if (text) await cache.put('/inbox/text', new Response(text));
      } catch (err) { /* sessizce geç */ }
      return Response.redirect('./?share=1', 303);
    })());
    return;
  }

  if (req.method !== 'GET') return;
  // Firebase / Worker / WebRTC isteklerine dokunma
  const sameOrigin = url.origin === location.origin;
  const cdn = url.hostname === 'cdn.jsdelivr.net';
  if (!sameOrigin && !cdn) return;

  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(req, { ignoreSearch: true });
    // Kendi dosyalarımız: önce ağ (her zaman güncel), çevrimdışıysa önbellek
    if (sameOrigin) {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) { return hit || Response.error(); }
    }
    return hit || fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; });
  })());
});
