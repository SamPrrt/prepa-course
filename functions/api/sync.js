/* Synchronisation entre appareils (Cloudflare Pages Function, base D1 liée sous le nom DB).
   Le serveur ne voit qu'un identifiant (empreinte du code secret) et un bloc chiffré sur l'appareil :
   il ne peut pas lire les programmes. Chaque écriture précise la version qu'elle remplace ;
   si quelqu'un a écrit entre-temps, on renvoie la version actuelle (409) pour que l'appareil fusionne. */
const ID = /^[0-9a-f]{64}$/;
const MAX = 1500000; // taille maximale du bloc chiffré (caractères)
let ready = false;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

async function table(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS sync (id TEXT PRIMARY KEY, ver INTEGER NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)').run();
  ready = true;
}
const current = (db, id) => db.prepare('SELECT ver, data FROM sync WHERE id = ?').bind(id).first();

export async function onRequest({ request, env }) {
  if (!env.DB) return json({ error: 'base non configurée' }, 503);
  const db = env.DB;
  await table(db);
  const url = new URL(request.url);

  if (request.method === 'GET' || request.method === 'DELETE') {
    const id = url.searchParams.get('id') || '';
    if (!ID.test(id)) return json({ error: 'identifiant invalide' }, 400);
    if (request.method === 'DELETE') { await db.prepare('DELETE FROM sync WHERE id = ?').bind(id).run(); return json({ ok: true }); }
    const row = await current(db, id);
    return row ? json({ ver: row.ver, data: row.data }) : json({ error: 'inconnu' }, 404);
  }

  if (request.method === 'PUT') {
    let b;
    try { b = await request.json(); } catch { return json({ error: 'corps invalide' }, 400); }
    const { id, base, data } = b || {};
    if (!ID.test(id || '') || !Number.isInteger(base) || base < 0 || typeof data !== 'string' || !data || data.length > MAX)
      return json({ error: 'requête invalide' }, 400);
    const now = Date.now();
    const res = base === 0
      ? await db.prepare('INSERT INTO sync (id, ver, data, updated) VALUES (?, 1, ?, ?) ON CONFLICT(id) DO NOTHING').bind(id, data, now).run()
      : await db.prepare('UPDATE sync SET ver = ver + 1, data = ?, updated = ? WHERE id = ? AND ver = ?').bind(data, now, id, base).run();
    if (res.meta && res.meta.changes === 1) return json({ ver: base + 1 });
    const row = await current(db, id);
    return row ? json({ ver: row.ver, data: row.data }, 409) : json({ error: 'inconnu' }, 404);
  }

  return json({ error: 'méthode non prise en charge' }, 405);
}
