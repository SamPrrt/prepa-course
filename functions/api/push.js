/* Rappels du matin (notifications Web Push), Cloudflare Pages Function, base D1 liée sous le nom DB.
   Pour chaque appareil abonné, le serveur garde : l'abonnement du navigateur, l'heure choisie, le fuseau horaire
   et les textes des rappels des 3 prochaines semaines (titres des séances, renfo, gammes). Rien d'autre :
   ni sorties, ni profil, ni nom.
   GET              → clé publique VAPID (pour s'abonner)
   PUT              → enregistre ou met à jour un abonnement et ses rappels
   DELETE           → supprime un abonnement
   POST ?test       → envoie tout de suite un rappel d'essai à cet abonnement
   POST ?run        → envoie les rappels dus. Appelé chaque heure par .github/workflows/rappels.yml ; sans danger
                      s'il est appelé plus souvent : un appareil reçoit au plus un rappel par jour.
   Les clés VAPID sont créées par le serveur au premier besoin et gardées dans D1 : rien à configurer. */
const MAX_DAYS = 31, ORIGIN = 'https://prepa-course.pages.dev';
// services de notification des navigateurs (Chrome, Firefox, Edge, Safari) : le serveur n'envoie rien ailleurs
const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com)$/;
let ready = false;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const te = new TextEncoder();
const b64u = u8 => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = s => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(s + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0)); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

async function tables(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS push (id TEXT PRIMARY KEY, sub TEXT NOT NULL, tz TEXT NOT NULL, hour INTEGER NOT NULL, days TEXT NOT NULL, last TEXT, updated INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
  ]);
  ready = true;
}
/* Clés VAPID (ECDSA P-256) : créées une fois, partagées par toutes les requêtes. */
async function vapidKeys(db) {
  let row = await db.prepare("SELECT v FROM meta WHERE k = 'vapid'").first();
  if (!row) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const v = JSON.stringify({ jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) });
    await db.prepare("INSERT INTO meta (k, v) VALUES ('vapid', ?) ON CONFLICT(k) DO NOTHING").bind(v).run();
    row = await db.prepare("SELECT v FROM meta WHERE k = 'vapid'").first();
  }
  return JSON.parse(row.v);
}

/* Chiffrement du message pour l'appareil (RFC 8291, aes128gcm) : seul le navigateur abonné peut le lire. */
async function encrypt(sub, text) {
  const ua = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hmac(await hmac(auth, shared), cat(te.encode('WebPush: info\0'), ua, as, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, te.encode('Content-Encoding: aes128gcm\0\x01'))).slice(0, 16);
  const nonce = (await hmac(prk, te.encode('Content-Encoding: nonce\0\x01'))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(te.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([as.length]), as, ct);
}
/* Signature VAPID (RFC 8292) : prouve au service de notification que le message vient de l'appli. */
async function vapid(endpoint, keys) {
  const enc = o => b64u(te.encode(JSON.stringify(o)));
  const unsigned = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: ORIGIN });
  const k = await crypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, te.encode(unsigned)));
  return `vapid t=${unsigned}.${b64u(sig)}, k=${keys.pub}`;
}
async function send(sub, msg, keys, ttl) {
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: { 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(ttl), urgency: 'normal', authorization: await vapid(sub.endpoint, keys) },
    body: await encrypt(sub, JSON.stringify(msg)),
  });
}

/* Date et heure locales de l'appareil abonné. */
function local(tz, now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: +parts.hour % 24 };
}
const validTz = tz => { try { new Intl.DateTimeFormat('fr', { timeZone: tz }); return true; } catch { return false; } };
const str = (x, n) => typeof x === 'string' && x.length <= n;
function readSub(sub) {
  try {
    const u = new URL(sub.endpoint);
    if (u.protocol !== 'https:' || !PUSH_HOSTS.test(u.hostname) || sub.endpoint.length > 1000) return null;
    if (!str(sub.keys.p256dh, 120) || !str(sub.keys.auth, 40) || unb64u(sub.keys.p256dh).length !== 65 || unb64u(sub.keys.auth).length < 16) return null;
    return { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  } catch { return null; }
}
function readDays(days) {
  if (!days || typeof days !== 'object' || Array.isArray(days)) return null;
  const out = {};
  for (const [d, m] of Object.entries(days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !m || !str(m.title, 140) || !str(m.body || '', 500)) return null;
    out[d] = { title: m.title, body: m.body || '' };
  }
  return Object.keys(out).length <= MAX_DAYS ? out : null;
}
const idOf = async endpoint => hex(await crypto.subtle.digest('SHA-256', te.encode('prepa-push:' + endpoint)));

async function run(db, keys, now = new Date()) {
  const { results } = await db.prepare('SELECT id, sub, tz, hour, days, last, updated FROM push').all();
  let sent = 0, gone = 0;
  for (const r of results || []) {
    const t = local(r.tz, now), days = JSON.parse(r.days);
    // abonnement abandonné : plus aucun rappel à venir depuis un mois
    if (!Object.keys(days).some(d => d >= t.date) && now - r.updated > 30 * 864e5) { await db.prepare('DELETE FROM push WHERE id = ?').bind(r.id).run(); gone++; continue; }
    // à l'heure choisie (ou dans les 3 heures qui suivent, si l'appel horaire a pris du retard), une fois par jour
    if (r.last === t.date || t.hour < r.hour || t.hour >= r.hour + 3) continue;
    const claim = await db.prepare('UPDATE push SET last = ? WHERE id = ? AND (last IS NULL OR last <> ?)').bind(t.date, r.id, t.date).run();
    if (!claim.meta || claim.meta.changes !== 1 || !days[t.date]) continue;
    try {
      const res = await send(JSON.parse(r.sub), { ...days[t.date], tag: 'jour-' + t.date }, keys, 6 * 3600);
      if (res.status === 404 || res.status === 410) { await db.prepare('DELETE FROM push WHERE id = ?').bind(r.id).run(); gone++; }
      else if (res.ok) sent++;
    } catch { /* service indisponible : tant pis pour aujourd'hui */ }
  }
  return { sent, gone };
}

export async function onRequest({ request, env }) {
  if (!env.DB) return json({ error: 'base non configurée' }, 503);
  const db = env.DB;
  await tables(db);
  const url = new URL(request.url), keys = await vapidKeys(db);

  if (request.method === 'GET') return json({ key: keys.pub });
  if (request.method === 'POST' && url.searchParams.has('run')) return json(await run(db, keys));

  let b;
  try { b = await request.json(); } catch { return json({ error: 'corps invalide' }, 400); }
  const sub = readSub((b && b.sub) || {});
  if (!sub) return json({ error: 'abonnement invalide' }, 400);
  const id = await idOf(sub.endpoint);

  if (request.method === 'DELETE') { await db.prepare('DELETE FROM push WHERE id = ?').bind(id).run(); return json({ ok: true }); }
  if (request.method === 'PUT') {
    const days = readDays(b.days), hour = b.hour;
    if (!days || !Number.isInteger(hour) || hour < 0 || hour > 23 || !str(b.tz, 64) || !validTz(b.tz)) return json({ error: 'requête invalide' }, 400);
    await db.prepare('INSERT INTO push (id, sub, tz, hour, days, last, updated) VALUES (?, ?, ?, ?, ?, NULL, ?) ON CONFLICT(id) DO UPDATE SET sub = excluded.sub, tz = excluded.tz, hour = excluded.hour, days = excluded.days, updated = excluded.updated')
      .bind(id, JSON.stringify(sub), b.tz, hour, JSON.stringify(days), Date.now()).run();
    return json({ ok: true });
  }
  if (request.method === 'POST' && url.searchParams.has('test')) {
    const row = await db.prepare('SELECT sub FROM push WHERE id = ?').bind(id).first();
    if (!row) return json({ error: 'inconnu' }, 404);
    const res = await send(JSON.parse(row.sub), { title: 'Rappels activés', body: 'Tu recevras ta séance du jour chaque matin.', tag: 'essai' }, keys, 600);
    if (res.status === 404 || res.status === 410) { await db.prepare('DELETE FROM push WHERE id = ?').bind(id).run(); return json({ error: 'abonnement expiré' }, 410); }
    return json({ ok: res.ok, status: res.status }, res.ok ? 200 : 502);
  }
  return json({ error: 'méthode non prise en charge' }, 405);
}
