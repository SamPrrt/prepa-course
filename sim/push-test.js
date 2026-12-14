/* Test de functions/api/push.js hors ligne : base D1 simulée (SQLite de Node), services de notification simulés.
   Vérifie le chiffrement sur l'exemple de la RFC 8291 (annexe A), la signature VAPID, l'envoi une fois par jour
   à l'heure choisie, et le refus des adresses qui ne sont pas des services de notification.
   node sim/push-test.js */
const fs = require('fs'), path = require('path'), assert = require('assert');
const { DatabaseSync } = require('node:sqlite');
const { subtle } = globalThis.crypto;

const b64u = u8 => Buffer.from(u8).toString('base64url');
const unb64u = s => new Uint8Array(Buffer.from(s, 'base64url'));

function fakeD1() {
  const sq = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { const r = sq.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    first: async () => { const r = sq.prepare(sql).get(...args); return r ? { ...r } : null; },
    all: async () => ({ results: sq.prepare(sql).all(...args).map(r => ({ ...r })) }),
  });
  return { prepare: sql => stmt(sql), batch: async a => { for (const s of a) await s.run(); }, sq };
}

(async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'api', 'push.js'), 'utf8') + '\nexport { encrypt, vapid, run, local };';
  const M = await import('data:text/javascript,' + encodeURIComponent(src));

  // 1. RFC 8291, annexe A : mêmes clés et même sel → exactement le même message chiffré
  const A = {
    text: 'When I grow up, I want to be a watermelon',
    asPriv: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    asPub: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    uaPub: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    salt: 'DGv6ra1nlYgDCS1FRnbzlw',
    body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  };
  const pub = unb64u(A.asPub);
  const jwk = { kty: 'EC', crv: 'P-256', d: A.asPriv, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)) };
  const gk = subtle.generateKey.bind(subtle), grv = crypto.getRandomValues.bind(crypto);
  subtle.generateKey = async alg => alg.name === 'ECDH'
    ? { privateKey: await subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), publicKey: await subtle.importKey('raw', pub, { name: 'ECDH', namedCurve: 'P-256' }, true, []) }
    : gk(alg, true, ['sign', 'verify']);
  crypto.getRandomValues = a => { if (a.length === 16) { a.set(unb64u(A.salt)); return a; } return grv(a); };
  const body = await M.encrypt({ keys: { p256dh: A.uaPub, auth: A.auth } }, A.text);
  subtle.generateKey = gk; crypto.getRandomValues = grv;
  assert.strictEqual(b64u(body), A.body, 'chiffrement différent de la RFC 8291');
  console.log('RFC 8291 : message chiffré identique à l\'exemple');

  // 2. Bout en bout : abonnement, envoi à l'heure, une seule fois par jour
  const DB = fakeD1(), env = { DB };
  const sent = [];
  globalThis.fetch = async (url, o) => { sent.push({ url, o }); return new Response(null, { status: 201 }); };
  const call = (method, q = '', b) => M.onRequest({ env, request: new Request('https://prepa-course.pages.dev/api/push' + q, { method, ...(b ? { body: JSON.stringify(b) } : {}) }) });

  const key = (await (await call('GET')).json()).key;
  assert.strictEqual(unb64u(key).length, 65);
  assert.strictEqual((await (await call('GET')).json()).key, key, 'clé VAPID stable');

  const ua = await gk({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPub = new Uint8Array(await subtle.exportKey('raw', ua.publicKey)), auth = grv(new Uint8Array(16));
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', keys: { p256dh: b64u(uaPub), auth: b64u(auth) } };
  const tz = 'Europe/Paris', now = M.local(tz, new Date());
  const days = { [now.date]: { title: "Aujourd'hui : Fractionné 6 × 800 m", body: '11,5 km · environ 50 min' } };

  assert.strictEqual((await call('PUT', '', { sub: { ...sub, endpoint: 'https://evil.example.com/x' }, tz, hour: now.hour, days })).status, 400, 'adresse refusée');
  assert.strictEqual((await call('PUT', '', { sub, tz: 'Pas/UnFuseau', hour: now.hour, days })).status, 400, 'fuseau refusé');
  assert.strictEqual((await call('PUT', '', { sub, tz, hour: (now.hour + 5) % 24, days })).status, 200);
  let r = await (await call('POST', '?run')).json();
  assert.strictEqual(r.sent, 0, 'pas avant l\'heure choisie');
  assert.strictEqual((await call('PUT', '', { sub, tz, hour: now.hour, days })).status, 200);
  r = await (await call('POST', '?run')).json();
  assert.strictEqual(r.sent, 1, 'envoyé à l\'heure');
  r = await (await call('POST', '?run')).json();
  assert.strictEqual(r.sent, 0, 'une seule fois par jour');

  // le message reçu : déchiffré côté appareil (RFC 8291, sens inverse)
  const msg = sent[sent.length - 1], b = new Uint8Array(msg.o.body);
  assert.strictEqual(msg.url, sub.endpoint);
  assert.strictEqual(msg.o.headers['content-encoding'], 'aes128gcm');
  const salt = b.slice(0, 16), idlen = b[20], as = b.slice(21, 21 + idlen), ct = b.slice(21 + idlen);
  const hm = async (k, d) => new Uint8Array(await subtle.sign('HMAC', await subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), d));
  const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', as, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, ua.privateKey, 256));
  const te = new TextEncoder();
  const ikm = await hm(await hm(auth, shared), Buffer.concat([te.encode('WebPush: info\0'), uaPub, as, Buffer.from([1])]));
  const prk = await hm(salt, ikm);
  const cek = (await hm(prk, te.encode('Content-Encoding: aes128gcm\0\x01'))).slice(0, 16), nonce = (await hm(prk, te.encode('Content-Encoding: nonce\0\x01'))).slice(0, 12);
  const pt = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), ct));
  const got = JSON.parse(new TextDecoder().decode(pt.slice(0, pt.lastIndexOf(2))));
  assert.strictEqual(got.title, days[now.date].title);
  console.log('Reçu et déchiffré :', got.title, '·', got.body);

  // signature VAPID valide pour la clé publique annoncée
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(msg.o.headers.authorization);
  assert.ok(m, 'en-tête VAPID');
  assert.strictEqual(m[4], key);
  const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.strictEqual(claims.aud, 'https://fcm.googleapis.com');
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400);
  const vk = await subtle.importKey('raw', unb64u(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vk, unb64u(m[3]), te.encode(m[1] + '.' + m[2])), 'signature VAPID');
  console.log('VAPID : signature valide');

  // abonnement expiré (410) : supprimé ; désabonnement
  globalThis.fetch = async () => new Response(null, { status: 410 });
  assert.strictEqual((await call('POST', '?test', { sub })).status, 410);
  assert.strictEqual(DB.sq.prepare('SELECT COUNT(*) AS n FROM push').get().n, 0, 'expiré : supprimé');
  globalThis.fetch = async () => new Response(null, { status: 201 });
  await call('PUT', '', { sub, tz, hour: 7, days });
  assert.strictEqual((await call('DELETE', '', { sub })).status, 200);
  assert.strictEqual(DB.sq.prepare('SELECT COUNT(*) AS n FROM push').get().n, 0, 'désabonné');
  console.log('Tous les tests passent.');
})().catch(e => { console.error('ÉCHEC :', e.message); process.exit(1); });
