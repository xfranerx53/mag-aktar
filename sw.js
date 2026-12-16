// MAG Aktar service worker: kabuk önbelleği, çevrimdışı açılış, paylaşım hedefi, bildirim tıklaması
const VER = '1.1.0';
const SHELL = `mag-aktar-shell-${VER}`;
const INBOX = 'mag-aktar-inbox';
const FILES = ['./', './index.html', './config.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
const LIBS = ['cdn.jsdelivr.net', 'www.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('mag-aktar-shell-') && k !== SHELL).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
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
  const sameOrigin = url.origin === location.origin;
  const lib = LIBS.includes(url.hostname);
  if (!sameOrigin && !lib) return;                       // Firebase / Worker / WebRTC'ye dokunma
  if (sameOrigin && url.pathname.endsWith('/version.json')) return;   // sürüm bilgisi hep ağdan

  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(req, { ignoreSearch: sameOrigin });
    if (sameOrigin) {
      // Kendi dosyalarımız: önce ağ (hep güncel), çevrimdışıysa önbellek
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) { return hit || (req.mode === 'navigate' ? await cache.match('./index.html') : Response.error()) || Response.error(); }
    }
    // Kütüphaneler: önbellek öncelikli, arka planda yenile
    const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  })());
});
