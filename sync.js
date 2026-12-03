/* Synchronisation entre appareils : code secret, chiffrement et fusion.
   Le code (16 caractères, 80 bits) ne quitte jamais l'appareil : on envoie seulement son empreinte (identifiant)
   et le programme chiffré avec une clé tirée du code (AES-GCM 256 bits). Le serveur ne peut rien lire. */
const Sync = (() => {
  const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // base 32 de Crockford : sans I, L, O, U
  const norm = c => String(c || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  const valid = c => { const n = norm(c); return n.length === 16 && [...n].every(ch => ALPH.includes(ch)); };
  const newCode = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => ALPH[x & 31]).join('');
  const fmt = c => norm(c).match(/.{1,4}/g).join('-');
  const enc = new TextEncoder(), dec = new TextDecoder();
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  async function keys(code) {
    const c = norm(code);
    const id = hex(await crypto.subtle.digest('SHA-256', enc.encode('prepa-sync-id:' + c)));
    const raw = await crypto.subtle.importKey('raw', enc.encode(c), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: enc.encode('prepa-sync-key:v1'), iterations: 150000, hash: 'SHA-256' },
      raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return { id, key };
  }
  const pipe = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());
  async function seal(key, obj) {
    let u8 = enc.encode(JSON.stringify(obj)), z = 0;
    if (typeof CompressionStream === 'function') { u8 = await pipe(u8, new CompressionStream('gzip')); z = 1; }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, u8));
    return JSON.stringify({ v: 1, z, iv: b64(iv), ct: b64(ct) });
  }
  async function open(key, s) {
    const o = JSON.parse(s);
    let u8 = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, key, unb64(o.ct)));
    if (o.z) u8 = await pipe(u8, new DecompressionStream('gzip'));
    return JSON.parse(dec.decode(u8));
  }

  /* Les deux appareils ont changé depuis la dernière synchro : l'état `a` (le plus récent) sert de base,
     avec ses sorties telles quelles ; on y ajoute les sorties importées, tests et ressentis de `b` qu'il n'a pas.
     Une sortie supprimée sur l'un des appareils (liste `gone` : heure de suppression) ne revient pas,
     sauf si elle a été réimportée après (heure d'import `imp`). */
  const sameRun = (x, y) => x.date === y.date && Math.abs(x.distance - y.distance) <= 0.03 * Math.max(x.distance, y.distance);
  function mergeStates(a, b) {
    const out = JSON.parse(JSON.stringify(a || {}));
    b = b || {};
    const gone = Object.assign({}, b.gone || {}, out.gone || {});
    const keep = r => !gone[r.id] || (r.imp || 0) > gone[r.id];
    const runs = (out.runs || []).filter(keep);
    for (const r of b.runs || []) {
      if (r.manual || !keep(r)) continue;
      if (runs.some(x => !x.manual && (x.id === r.id || sameRun(x, r)))) continue;
      runs.push(r);
    }
    for (const r of runs) delete gone[r.id];
    if (Object.keys(gone).length) out.gone = gone; else delete out.gone;
    out.runs = runs.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
    if (out.profile && b.profile) for (const k of ['tests', 'feel']) {
      const extra = Object.entries(b.profile[k] || {}).filter(([d]) => !(out.profile[k] || {})[d]);
      if (extra.length) out.profile[k] = Object.assign({}, out.profile[k] || {}, Object.fromEntries(extra));
    }
    for (const k of ['lastImport', 'coveredUntil']) if ((b[k] || '') > (out[k] || '')) out[k] = b[k];
    return out;
  }
  return { norm, valid, newCode, fmt, keys, seal, open, mergeStates };
})();
if (typeof module !== 'undefined') module.exports = Sync;
