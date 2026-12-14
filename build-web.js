/* Assemble l'application installable (dossier web/) : même code que la page claude.ai, plus
   manifeste, icônes et service worker. Le service worker garde la version installée jusqu'à ce que
   la personne accepte la mise à jour (bandeau « Mettre à jour »). */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const dir = __dirname, out = path.join(dir, 'docs');
require('./build.js');
const body = fs.readFileSync(path.join(dir, 'prepa-5km.html'), 'utf8');
const APP = 'Projet Mini Gressier';
const head = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="description" content="Programme de course à pied sur mesure, ajusté à tes séances Garmin.">
<meta name="theme-color" content="#eef1f6" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0c111c" media="(prefers-color-scheme: dark)">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Prépa course">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
</head>
<body style="margin:0">
`;
const pwa = `
<div id="pwabar" hidden></div>
<style>
#pwabar { position: fixed; left: 50%; transform: translateX(-50%); top: calc(env(safe-area-inset-top, 0px) + 8px); z-index: 1000; width: min(540px, calc(100% - 16px)); box-sizing: border-box;
  display: flex; gap: 10px; align-items: center; justify-content: space-between; padding: 10px 12px; border-radius: 12px;
  background: var(--ink, #121a2a); color: var(--bg, #fff); font: 14px/1.4 Inter, system-ui, sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.25); }
#pwabar[hidden] { display: none; }
#pwabar button { font: inherit; font-weight: 600; border: 0; border-radius: 9px; padding: 7px 12px; cursor: pointer; background: var(--accent, #2346d8); color: var(--accent-ink, #fff); white-space: nowrap; }
#pwabar button.x { background: transparent; color: inherit; padding: 7px 8px; font-weight: 500; opacity: .8; }
</style>
<script>
(() => {
  const bar = document.getElementById('pwabar');
  const show = (html, onGo, goLabel, dismissKey) => {
    bar.innerHTML = '<span>' + html + '</span><span style="display:flex;gap:4px">' + (onGo ? '<button data-go>' + goLabel + '</button>' : '') + '<button class="x" data-x aria-label="Fermer">' + (onGo ? 'Plus tard' : 'OK') + '</button></span>';
    bar.hidden = false;
    bar.onclick = e => {
      if (e.target.closest('[data-go]')) { onGo(); }
      else if (e.target.closest('[data-x]')) { bar.hidden = true; if (dismissKey) try { localStorage.setItem(dismissKey, '1'); } catch (_) {} }
    };
  };
  // mises à jour : la nouvelle version attend l'accord de la personne
  if ('serviceWorker' in navigator) {
    // recharge seulement après « Mettre à jour » (pas à la toute première installation)
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js').then(reg => {
      const offer = w => show('Nouvelle version de l’appli disponible.', () => { bar.hidden = true; w.postMessage('skip'); }, 'Mettre à jour');
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
      });
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  }
  // installation sur l'écran d'accueil
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  let seen = false; try { seen = !!localStorage.getItem('prepa.installHint'); } catch (_) {}
  if (standalone || seen) return;
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    show('Installe l’appli sur ton écran d’accueil.', () => { bar.hidden = true; e.prompt(); }, 'Installer', 'prepa.installHint');
  });
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) setTimeout(() => show('Pour l’installer : bouton Partager <b>⎋</b> puis « Sur l’écran d’accueil ».', null, '', 'prepa.installHint'), 1500);
})();
</script>
</body>
</html>
`;
fs.mkdirSync(out, { recursive: true });
const html = head + body + pwa;
fs.writeFileSync(path.join(out, 'index.html'), html);
const files = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'];
fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
  name: APP, short_name: 'Prépa course', description: 'Programme de course à pied sur mesure, ajusté à tes séances Garmin.',
  lang: 'fr', start_url: './', scope: './', display: 'standalone', orientation: 'portrait',
  background_color: '#eef1f6', theme_color: '#2346d8',
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}, null, 2));
if (!fs.existsSync(path.join(out, 'icon-512.png'))) require('child_process').execFileSync(process.execPath, [path.join(dir, 'tools', 'icons.js'), out]);
// SW_REV : à changer quand le code du service worker change, pour forcer une nouvelle version.
const SW_REV = 'sw4';
const version = crypto.createHash('sha256').update(SW_REV + html + fs.readFileSync(path.join(out, 'manifest.webmanifest'))).digest('hex').slice(0, 12);
fs.writeFileSync(path.join(out, 'sw.js'), `/* Service worker : l'appli marche hors connexion, et une nouvelle version n'est appliquée
   qu'après « Mettre à jour ». Version ${version} (générée par build-web.js). */
const V = 'prepa-${version}', FONTS = 'prepa-fonts';
const CORE = ${JSON.stringify(files.filter(f => f !== './index.html'))};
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
`);
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log('web ok', version, html.length);
