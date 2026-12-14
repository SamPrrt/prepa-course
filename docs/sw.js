/* Service worker : l'appli marche hors connexion, et une nouvelle version n'est appliquée
   qu'après « Mettre à jour ». Version 31928bfa3fa8 (générée par build-web.js). */
const V = 'prepa-31928bfa3fa8', FONTS = 'prepa-fonts';
const CORE = ["./","./manifest.webmanifest","./icon-192.png","./icon-512.png","./icon-maskable-512.png","./apple-touch-icon.png"];
/* Certains hébergeurs (Cloudflare Pages) redirigent index.html vers « / » : une réponse redirigée ne peut pas
   servir une page, le navigateur afficherait « site inaccessible ». On la recopie toujours en réponse simple. */
const clean = x => !x || !x.redirected ? x : x.blob().then(b => new Response(b, { status: x.status, statusText: x.statusText, headers: x.headers }));
/* Une ancienne version avait gardé une page redirigée et ne s'affichait plus : dans ce cas seulement,
   la nouvelle version s'installe sans attendre « Mettre à jour » (sinon la page ne pourrait jamais le proposer). */
const broken = () => caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== FONTS)
  .map(k => caches.open(k).then(c => c.match('./index.html')).then(x => !!(x && x.redirected))))).then(a => a.some(Boolean));
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' }))))
  .then(broken).then(b => { if (b) return self.skipWaiting(); })));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== FONTS).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });
// rappels du matin : séance du jour, gammes, renfo (envoyés par /api/push)
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Prépa course', { body: d.body || '', tag: d.tag || 'prepa', icon: 'icon-192.png', badge: 'icon-192.png', lang: 'fr' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    const w = ws.find(x => 'focus' in x);
    return w ? w.focus() : self.clients.openWindow('./');
  }));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === location.origin) {
    if (u.pathname.startsWith('/api/')) return;
    if (r.mode === 'navigate') { e.respondWith(caches.match('./').then(clean).then(x => x || fetch(r))); return; }
    e.respondWith(caches.match(r, { ignoreSearch: true }).then(clean).then(x => x || fetch(r)));
    return;
  }
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(c => c.match(r).then(x => {
      const net = fetch(r).then(res => { if (res.ok || res.type === 'opaque') c.put(r, res.clone()); return res; }).catch(() => x);
      return x || net;
    })));
  }
});
