/* Prépa course — interface et stockage.
   Application installée (ou navigateur) : les données restent sur l'appareil, avec sauvegarde / restauration par fichier.
   Sur claude.ai : dans l'espace privé de chaque personne de la base de l'artifact. */
(() => {
  const E = Engine;
  const LS = 'prepa5k.v1';
  const blank = () => ({ profile: null, runs: [], coveredUntil: null, lastImport: null });
  let S = blank();
  const ui = { tab: 'today', open: {}, loading: true, mode: 'local', note: '', confirmReset: false, editing: false, importInfo: null, pending: [], estimate: null,
    run: null, confirmDel: false, restore: null, swapFor: null, pauseForm: false };
  let store = null;

  // ---------- utilitaires ----------
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fr = s => esc(s).replace(/(\d)\.(\d)/g, '$1,$2');
  const km = x => (Math.round(x * 10) / 10).toLocaleString('fr-FR');
  const today = () => E.iso(new Date());
  const fdate = (s, o) => E.parse(s).toLocaleDateString('fr-FR', o || { weekday: 'long', day: 'numeric', month: 'long' });
  const dur = s => { const m = Math.round(s.km * (s.pace[0] + s.pace[1]) / 2 / 60 / 5) * 5; return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`; };
  const TYPES = { easy: 'Sortie chill', long: 'Sortie longue', vma: 'Vitesse', seuil: 'Seuil', allure: 'Allure course', race: 'Course' };
  const D = () => E.distOf(S.profile), LBL = () => E.cfg(S.profile).label;
  const brand = () => `<span class="brand">Prépa <em>${S.profile ? esc(E.cfg(S.profile).short) : 'course'}</em></span>`;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 4500);
  }

  // ---------- stockage ----------
  /* Chaque personne qui ouvre la page a son propre programme, rangé dans son espace privé
     (data/users/<id>) : personne d'autre ne le voit, pas même le propriétaire de la page. */
  const localStore = () => ({ save(state) { try { localStorage.setItem(LS, JSON.stringify(state)); } catch { /* stockage indisponible */ } return Promise.resolve(); } });
  function goLocal(note) {
    ui.mode = 'local'; ui.note = note || '';
    store = localStore();
    try { localStorage.setItem(LS, JSON.stringify(S)); } catch { /* rien */ }
  }
  async function initStore() {
    let db = null, user = null, uid = null;
    try {
      if (window.claude && window.claude.use) [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      uid = user ? await user.id() : null;
    } catch { db = null; }
    if (db && uid) {
      ui.mode = 'cloud';
      const doc = db.doc('data/users/' + uid + '/programme');
      // première visite du propriétaire : reprend le programme de l'ancienne version de la page
      let migrated = false;
      const migrate = async () => {
        if (migrated) return; migrated = true;
        try {
          if (!(await user.isOwner())) return;
          const old = await db.doc('coach/main').get();
          if (old.exists && old.data().profile) await doc.set(old.data());
        } catch { /* rien à reprendre */ }
      };
      let chain = Promise.resolve();
      store = {
        save(state) {
          const body = fit(JSON.parse(JSON.stringify(state)));
          chain = chain.then(() => doc.set(body)).catch(e => {
            const c = e && e.code;
            if (c === 'quota_exceeded') toast('Stockage plein : impossible d\'enregistrer.');
            else if (c === 'invalid_argument' || c === 'not_granted' || c === 'revoked') { goLocal('Ton accès à cette page ne permet pas d\'enregistrer en ligne : ton programme est gardé sur cet appareil. Demande à la personne qui t\'a partagé le lien de te donner le droit de l\'utiliser.'); render(); }
            else toast('Enregistrement impossible pour l\'instant, réessaie plus tard.');
          });
          return chain;
        },
      };
      const timer = setTimeout(() => { ui.note = 'Tes données ne répondent pas encore. Vérifie ta connexion.'; render(); }, 10000);
      doc.onSnapshot(snap => {
        if (!snap.metadata.fromCache) { clearTimeout(timer); if (ui.mode === 'cloud') ui.note = ''; }
        if (ui.mode !== 'cloud') return;
        if (!snap.exists && !snap.metadata.fromCache && !migrated) { migrate(); }
        S = Object.assign(blank(), snap.exists ? snap.data() : {});
        S = JSON.parse(JSON.stringify(S)); // copie modifiable
        refreshRuns();
        ui.loading = false; render();
      }, err => {
        clearTimeout(timer); ui.loading = false;
        ui.note = err && err.code === 'revoked' ? '' : 'Tes données sont inaccessibles pour l\'instant.';
        render();
      });
      return;
    }
    ui.mode = 'local';
    try { S = Object.assign(blank(), JSON.parse(localStorage.getItem(LS)) || {}); } catch { S = blank(); }
    refreshRuns();
    store = localStore();
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch { /* rien */ }
    if (db && !uid) ui.note = 'Connecte-toi à claude.ai pour retrouver ton programme sur tous tes appareils. En attendant, il reste dans ce navigateur.';
    ui.loading = false; render();
    if (sc) syncNow(); else backupNow();
    pushSoon();
  }
  // ---------- synchronisation entre appareils ----------
  /* Facultative : un code secret relie les appareils de la même personne. Le programme est chiffré sur l'appareil
     (sync.js) et rangé sur le serveur de l'appli (/api/sync), qui ne peut pas le lire. Seulement sur l'appli
     installable (pages.dev), pas sur claude.ai ni sur l'ancienne adresse. */
  const SK = 'prepa5k.sync', API = '/api/sync';
  const SYNC_OK = typeof Sync !== 'undefined' && !!(window.crypto && crypto.subtle) && /(^|\.)pages\.dev$|^localhost$|^127\.0\.0\.1$/.test(location.hostname);
  let sc = null; try { sc = SYNC_OK ? JSON.parse(localStorage.getItem(SK)) : null; } catch { sc = null; }
  let keyP = null, pushT = null, busy = null;
  const syncable = () => SYNC_OK && ui.mode === 'local';
  const saveSc = () => { try { if (sc) localStorage.setItem(SK, JSON.stringify(sc)); else localStorage.removeItem(SK); } catch { /* rien */ } };
  const K = () => keyP || (keyP = Sync.keys(sc.code));
  const STOPPED = 'La synchronisation a été arrêtée depuis un autre appareil : ton programme reste sur cet appareil.';
  const save = () => {
    if (!store) return;
    if (ui.mode === 'local') {
      S.mtime = Date.now();
      if (sc) { sc.dirty = true; saveSc(); clearTimeout(pushT); pushT = setTimeout(syncNow, 1500); }
    }
    pushSoon();
    return store.save(S);
  };
  /* Version reçue de l'autre appareil : reprise telle quelle si rien n'a changé ici, sinon fusion. */
  function adopt(remote, ver) {
    const st = Object.assign(blank(), remote);
    S = Object.assign(blank(), !sc.dirty ? st : (S.mtime || 0) >= (st.mtime || 0) ? Sync.mergeStates(S, st) : Sync.mergeStates(st, S));
    sc.ver = ver; saveSc(); refreshRuns(); store.save(S);
  }
  function syncOff(msg) { sc = null; keyP = null; clearTimeout(pushT); saveSc(); ui.syncInfo = msg || null; ui.syncShow = false; ui.syncErase = false; }
  async function push() {
    for (let i = 0; i < 4 && sc; i++) {
      const { id, key } = await K();
      sc.dirty = false; saveSc();
      let res;
      try { res = await fetch(API, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, base: sc.ver, data: await Sync.seal(key, S) }) }); }
      catch (e) { sc.dirty = true; saveSc(); throw e; }
      if (res.ok) { sc.ver = (await res.json()).ver; saveSc(); return; }
      sc.dirty = true; saveSc();
      if (res.status === 409) { const r = await res.json(); adopt(await Sync.open(key, r.data), r.ver); continue; }
      if (res.status === 404 && sc.ver > 0) { syncOff(STOPPED); return; }
      throw new Error('sync ' + res.status);
    }
  }
  function syncNow() {
    if (!sc || !syncable()) return Promise.resolve();
    if (busy) { busy.again = true; return busy; }
    const run = (async () => {
      try {
        const { id, key } = await K();
        const res = await fetch(API + '?id=' + id, { cache: 'no-store' });
        if (res.status === 404) { if (sc.ver > 0) { syncOff(STOPPED); return; } }
        else if (!res.ok) throw new Error('sync ' + res.status);
        else { const r = await res.json(); if (r.ver !== sc.ver) adopt(await Sync.open(key, r.data), r.ver); }
        if (sc && sc.dirty) await push();
        if (sc) { sc.at = Date.now(); saveSc(); }
        ui.syncErr = null;
      } catch (e) {
        ui.syncErr = navigator.onLine === false ? 'Hors connexion : la synchronisation reprendra dès que possible.' : 'Synchronisation impossible pour l’instant, nouvel essai à la prochaine ouverture.';
      }
    })();
    busy = run;
    return run.finally(() => { const again = run.again; busy = null; if (!ui.loading) render(); if (again) syncNow(); });
  }
  async function syncStart() {
    const reuse = bk && !bk.off ? bk : null; // un seul code : celui de la sauvegarde automatique devient celui de la synchronisation
    sc = { code: reuse ? reuse.code : Sync.newCode(), ver: reuse ? reuse.ver : 0, dirty: true }; keyP = null; saveSc();
    bk = null; saveBk(); ui.syncInfo = null; ui.syncBusy = true; render();
    await syncNow();
    ui.syncBusy = false;
    if (sc && sc.ver > 0) { ui.syncShow = true; toast(S.profile && S.profile.created === today() && !S.runs.length ? 'Programme créé et synchronisation activée : saisis ton code sur ton autre appareil.' : 'Synchronisation activée. Saisis ton code sur ton autre appareil.'); }
    else { syncOff(); toast('Activation impossible pour l’instant. Vérifie ta connexion et réessaie.'); }
    render();
  }
  async function syncJoin(code) {
    if (!Sync.valid(code)) { toast('Ce code n’a pas le bon format : 16 lettres et chiffres.'); return; }
    ui.syncBusy = true; render();
    try {
      const k = await Sync.keys(code);
      const res = await fetch(API + '?id=' + k.id, { cache: 'no-store' });
      if (res.status === 404) { toast('Code inconnu. Vérifie-le sur ton autre appareil.'); return; }
      if (!res.ok) throw new Error('sync ' + res.status);
      const r = await res.json();
      let remote; try { remote = Object.assign(blank(), await Sync.open(k.key, r.data)); } catch { toast('Code incorrect.'); return; }
      const had = !!(S.profile || S.runs.length);
      S = Object.assign(blank(), remote.profile || !S.profile ? Sync.mergeStates(remote, S) : Sync.mergeStates(S, remote));
      sc = { code: Sync.norm(code), ver: r.ver, dirty: had }; keyP = Promise.resolve(k); ui.syncInfo = null; saveSc();
      refreshRuns(); store.save(S); ui.tab = S.profile ? 'settings' : 'today';
      if (had) await syncNow(); else { sc.at = Date.now(); saveSc(); }
      toast('Appareil relié : ton programme est synchronisé.');
    } catch { toast('Connexion impossible. Vérifie ta connexion et réessaie.'); }
    finally { ui.syncBusy = false; render(); }
  }
  async function syncErase() {
    try {
      const { id } = await K();
      const r = await fetch(API + '?id=' + id, { method: 'DELETE' });
      if (!r.ok) throw new Error('sync ' + r.status);
      syncOff(); toast('Copie en ligne supprimée. Ton programme reste sur cet appareil.');
    } catch { toast('Suppression impossible pour l’instant.'); }
    render();
  }

  // ---------- sauvegarde automatique chiffrée (chaque mois) ----------
  /* Sans synchronisation : une copie chiffrée du programme est déposée sur le serveur de l'appli au moins une fois par mois,
     avec un code de récupération gardé sur l'appareil (même chiffrement que la synchronisation : le serveur ne peut rien lire).
     Sur un nouveau téléphone : « J'ai déjà un code ». Avec la synchronisation, la copie en ligne est déjà à jour. */
  const BK = 'prepa5k.backup', MONTH = 30 * 864e5;
  let bk = null; try { bk = SYNC_OK ? JSON.parse(localStorage.getItem(BK)) : null; } catch { bk = null; }
  const saveBk = () => { try { if (bk) localStorage.setItem(BK, JSON.stringify(bk)); else localStorage.removeItem(BK); } catch { /* rien */ } };
  let bkBusy = false;
  async function backupNow(force) {
    if (!syncable() || sc || !S.profile || bkBusy || (bk && bk.off)) return;
    if (!force && bk && bk.at && Date.now() - bk.at < MONTH) return;
    bkBusy = true;
    let again = false;
    try {
      if (!bk) { bk = { code: Sync.newCode(), ver: 0, noted: false }; saveBk(); }
      const { id, key } = await Sync.keys(bk.code);
      const res = await fetch(API, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, base: bk.ver, data: await Sync.seal(key, S) }) });
      if (res.ok) { bk.ver = (await res.json()).ver; bk.at = Date.now(); bk.err = null; saveBk(); if (force) toast('Sauvegarde faite.'); }
      else if (res.status === 409) { bk.off = 'used'; saveBk(); } // le code sert maintenant à la synchronisation d'un autre appareil
      else if (res.status === 404 && bk.ver > 0) { bk.ver = 0; saveBk(); again = true; } // copie supprimée : on la refait
      else throw new Error('backup ' + res.status);
    } catch {
      if (bk) { bk.err = Date.now(); saveBk(); }
      if (force) toast('Sauvegarde impossible pour l’instant. Vérifie ta connexion.');
    } finally { bkBusy = false; if (!ui.loading) render(); }
    if (again) return backupNow(true);
  }
  function backupPanel() {
    if (!syncable() || sc || !S.profile) return '';
    const when = bk && bk.at ? `Dernière sauvegarde le ${new Date(bk.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}.` : bk && bk.err ? 'Pas encore pu sauvegarder : nouvel essai à la prochaine ouverture.' : 'Première sauvegarde en cours…';
    if (bk && bk.off === 'user') return `<h2>Sauvegarde automatique</h2><div class="panel"><p class="hint">Désactivée : ton programme n'est gardé que sur cet appareil. Pense à faire une sauvegarde par fichier de temps en temps.</p><div class="actions"><button class="btn ghost small" data-a="bkOn">Réactiver</button></div></div>`;
    if (bk && bk.off) return `<h2>Sauvegarde automatique</h2><div class="panel"><p class="hint">Ton code de sauvegarde sert maintenant à synchroniser un autre appareil : la copie en ligne est tenue à jour depuis là-bas.</p></div>`;
    return `<h2>Sauvegarde automatique</h2><div class="panel">
      <p>Chaque mois, ton programme est sauvegardé, chiffré, sur le serveur de l’appli. ${when}</p>
      ${bk ? `<p class="hint">Code de récupération : <b class="synccode">${ui.bkShow ? Sync.fmt(bk.code) : '••••-••••-••••-••••'}</b></p>
      <div class="actions"><button class="btn ghost small" data-a="bkShow">${ui.bkShow ? 'Masquer le code' : 'Afficher le code'}</button>${ui.bkShow && navigator.clipboard ? '<button class="btn ghost small" data-a="bkCopy">Copier</button>' : ''}<button class="btn ghost small" data-a="bkNow" ${bkBusy ? 'disabled' : ''}>Sauvegarder maintenant</button></div>
      <p class="hint">Nouveau téléphone : ouvre l’appli, puis « J’ai déjà un code ». Garde ce code (une note, ton gestionnaire de mots de passe) : sans lui, personne ne peut lire ta sauvegarde, pas même nous.</p>
      <div class="actions"><button class="btn ghost small danger-text" data-a="bkOff" data-confirm="Confirmer : supprimer la copie en ligne">Désactiver</button></div>` : ''}</div>`;
  }
  function backupAsk() {
    if (!bk || !bk.at || bk.noted || bk.off || sc) return '';
    return `<div class="banner"><span>Ton programme est maintenant sauvegardé chaque mois, chiffré. Note ton code de récupération, il te servira si tu changes de téléphone : <b class="synccode">${Sync.fmt(bk.code)}</b></span>
      <span class="row">${navigator.clipboard ? '<button class="btn ghost small" data-a="bkCopy">Copier</button>' : ''}<button class="btn small" data-a="bkNoted">C’est noté</button></span></div>`;
  }

  // ---------- rappels du matin (notifications) ----------
  /* Sur l'appli installable seulement (sur iPhone : ajoutée à l'écran d'accueil et ouverte depuis l'icône, iOS 16.4 ou plus).
     Le serveur (/api/push) garde les textes des rappels des 3 prochaines semaines, mis à jour à chaque ouverture de l'appli :
     pas besoin de l'ouvrir chaque jour. Il ne reçoit que ces textes, l'heure choisie et le fuseau horaire. */
  const PK = 'prepa5k.push', PAPI = '/api/push', JSONH = { 'content-type': 'application/json' };
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const PUSH_OK = SYNC_OK && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
  let pc = null; try { pc = PUSH_OK ? JSON.parse(localStorage.getItem(PK)) : null; } catch { pc = null; }
  const savePc = () => { try { if (pc) localStorage.setItem(PK, JSON.stringify(pc)); else localStorage.removeItem(PK); } catch { /* rien */ } };
  const swReg = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('sw')), 5000))]);
  const unb64u = x => { x = x.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(x + '='.repeat((4 - x.length % 4) % 4)), c => c.charCodeAt(0)); };
  const plain = x => String(x).replace(/(\d)\.(\d)/g, '$1,$2');
  const strHash = x => { let h = 5381; for (let i = 0; i < x.length; i++) h = (h * 33 + x.charCodeAt(i)) | 0; return h; };
  /* Texte des rappels, d'aujourd'hui à J+20 : séance du jour, gammes, renfo. */
  function reminders() {
    const p = S.profile, t = today(), end = E.addDays(t, 20), out = {};
    if (!p) return out;
    for (let m = E.mondayOf(t); m <= end; m = E.addDays(m, 7)) {
      const w = E.planWeek(p, S.runs, m), tr = E.track(p, S.runs, w, t, S.coveredUntil), x = E.extras(p, w);
      for (let i = 0; i < 7; i++) {
        const d = E.addDays(m, i);
        if (d < t || d > end || E.inPause(p, d)) continue;
        const ss = tr.sessions.find(z => z.date === d && !z.skipped && !['moved', 'done', 'claimed', 'missed', 'replaced'].includes((tr.st[z.id] || {}).status));
        const rk = x.renfo[d], R = rk && E.RENFO[rk];
        if (ss && ss.type === 'race') out[d] = { title: `Jour de course : ${plain(p.raceName || LBL())}`, body: 'Échauffe-toi bien, pars prudemment, et profite. Bonne course !' };
        else if (ss) out[d] = { title: `Aujourd'hui : ${plain(ss.title)}`, body: [`${km(ss.km)} km · environ ${dur(ss)}`, x.gammes[ss.id] ? `gammes ${E.GAMMES.min} min après l'échauffement` : '', R ? `renfo ${R.min} min après la séance` : ''].filter(Boolean).join(' · ') };
        else if (R) out[d] = { title: `Renfo du jour (${R.min} min)`, body: R.items.join(' · ') };
      }
    }
    return out;
  }
  async function subscribe(reg) {
    const r = await fetch(PAPI, { cache: 'no-store' });
    if (!r.ok) throw new Error('push ' + r.status);
    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u((await r.json()).key) });
  }
  /* Envoie les rappels au serveur s'ils ont changé (ou au moins tous les 3 jours, pour garder 3 semaines d'avance). */
  async function pushUpload(force) {
    if (!pc || !pc.on || !PUSH_OK || !S.profile) return;
    try {
      if (Notification.permission !== 'granted') { pc.err = 'perm'; savePc(); return; }
      const reg = await swReg();
      const sub = (await reg.pushManager.getSubscription()) || await subscribe(reg);
      const body = { sub: sub.toJSON(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris', hour: pc.hour, days: reminders() };
      const h = strHash(JSON.stringify(body));
      if (!force && h === pc.sig && Date.now() - (pc.at || 0) < 3 * 864e5) return;
      const r = await fetch(PAPI, { method: 'PUT', headers: JSONH, body: JSON.stringify(body) });
      if (!r.ok) throw new Error('push ' + r.status);
      pc.sig = h; pc.at = Date.now(); pc.err = null; savePc();
      return sub;
    } catch (e) { if (pc) { pc.err = 'net'; savePc(); } if (force) throw e; }
  }
  let remT = null;
  const pushSoon = () => { if (pc && pc.on) { clearTimeout(remT); remT = setTimeout(() => pushUpload(false), 1500); } };
  async function pushOn() {
    if (!PUSH_OK) return;
    const perm = await Notification.requestPermission(); // tout de suite, pendant le geste (exigé sur iPhone)
    if (perm !== 'granted') { toast(perm === 'denied' ? 'Notifications refusées. Autorise-les pour cette appli dans les réglages du téléphone, puis réessaie.' : 'Notifications non autorisées.'); return; }
    ui.pushBusy = true; render();
    try {
      pc = { on: true, hour: (pc && pc.hour) || 7 }; savePc();
      const sub = await pushUpload(true);
      await fetch(PAPI + '?test', { method: 'POST', headers: JSONH, body: JSON.stringify({ sub: sub.toJSON() }) });
      toast('Rappels activés : une notification d’essai arrive.');
    } catch { pc = null; savePc(); toast('Activation impossible pour l’instant. Vérifie ta connexion et réessaie.'); }
    finally { ui.pushBusy = false; render(); }
  }
  async function pushOff() {
    try {
      const reg = await swReg(), sub = await reg.pushManager.getSubscription();
      if (sub) { await fetch(PAPI, { method: 'DELETE', headers: JSONH, body: JSON.stringify({ sub: sub.toJSON() }) }); await sub.unsubscribe(); }
    } catch { /* rien */ }
    pc = null; savePc(); render(); toast('Rappels désactivés.');
  }
  function remindPanel() {
    const p = S.profile, on = p.extras !== false;
    const xtra = `<label class="checkline"><input type="checkbox" data-a="extrasToggle" ${on ? 'checked' : ''}><span><b>Gammes et renforcement</b><small>Gammes (10 min) après l'échauffement des séances dures, et 2 courtes séances de renfo par semaine (15 min, sans matériel), indiquées dans le programme.</small></span></label>`;
    let push;
    if (!SYNC_OK) push = '';
    else if (!PUSH_OK) push = `<p class="hint">${isIOS && !standalone() ? 'Pour recevoir chaque matin ta séance du jour : ajoute l’appli à l’écran d’accueil (bouton Partager, puis « Sur l’écran d’accueil »), ouvre-la depuis son icône, puis reviens ici.' : 'Ce navigateur ne permet pas les notifications. Installe l’appli sur ton écran d’accueil pour recevoir ta séance du jour chaque matin.'}</p>`;
    else if (!pc || !pc.on) push = `<p>Reçois chaque matin une notification avec ta séance du jour${on ? ', les gammes et le renfo' : ''}. Pas besoin d’ouvrir l’appli chaque jour : les 3 prochaines semaines sont prévues d’avance.</p>
      <div class="actions"><button class="btn" data-a="pushOn" ${ui.pushBusy ? 'disabled' : ''}>${ui.pushBusy ? 'Activation…' : 'Activer les rappels'}</button></div>`;
    else push = `<p><b>Rappels activés</b> chaque jour à <select id="pushhour" aria-label="Heure du rappel">${Array.from({ length: 17 }, (_, i) => i + 5).map(h => `<option value="${h}" ${h === pc.hour ? 'selected' : ''}>${h} h</option>`).join('')}</select>, les jours où il y a quelque chose de prévu.</p>
      ${pc.err === 'perm' ? '<p class="hint warn">Les notifications ne sont plus autorisées pour cette appli : réactive-les dans les réglages du téléphone.</p>' : pc.err ? '<p class="hint warn">Mise à jour des rappels impossible pour l’instant : nouvel essai à la prochaine ouverture.</p>' : ''}
      <p class="hint">Le serveur de l’appli garde seulement les textes des rappels des 3 prochaines semaines (titres des séances, renfo, gammes) ; ils se mettent à jour quand tu ouvres l’appli.</p>
      <div class="actions"><button class="btn ghost small" data-a="pushTest">Envoyer un essai</button><button class="btn ghost small" data-a="pushOff">Désactiver</button></div>`;
    return `<h2>Rappels</h2><div class="panel">${xtra}${push ? '<hr class="sep">' + push : ''}</div>`;
  }

  // ---------- sauvegarde / restauration par fichier ----------
  /* Un fichier JSON avec tout le programme : profil, sorties, tests, ressentis, validations.
     Sert à changer de téléphone, à garder une copie, ou à passer de la page claude.ai à l'application. */
  async function exportData() {
    const name = `prepa-sauvegarde-${today()}.json`;
    const data = JSON.stringify({ app: 'prepa-course', v: 1, exported: new Date().toISOString(), ...S });
    try {
      if (ui.mode === 'cloud' && window.claude && window.claude.use) {
        const dl = await window.claude.use('downloads');
        if (dl) { await dl.save({ filename: name, data }); toast('Sauvegarde enregistrée.'); return; }
      }
      const file = typeof File === 'function' ? new File([data], name, { type: 'application/json' }) : null;
      if (file && navigator.canShare && navigator.canShare({ files: [file] }) && /Android|iPhone|iPad/.test(navigator.userAgent)) {
        await navigator.share({ files: [file], title: 'Sauvegarde Prépa course' });
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' })); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('Sauvegarde téléchargée.');
    } catch (e) { if (!(e && e.name === 'AbortError')) toast('Sauvegarde impossible sur cet appareil.'); }
  }
  async function readBackup(file) {
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (!d || !d.profile || !Array.isArray(d.runs) || !Array.isArray(d.profile.runDays)) throw new Error('format');
      const { app, v, exported, ...state } = d;
      ui.restore = { state: Object.assign(blank(), state), date: exported ? exported.slice(0, 10) : null };
      if (!S.profile) return applyRestore();
      render();
    } catch { toast("Ce fichier n’est pas une sauvegarde de Prépa course."); }
  }
  async function applyRestore() {
    if (!ui.restore) return;
    S = JSON.parse(JSON.stringify(ui.restore.state)); ui.restore = null;
    refreshRuns(); ui.tab = 'today';
    await save(); render(); scrollTo(0, 0);
    toast('Sauvegarde restaurée.');
  }
  /* Filtre du sélecteur de fichiers, seulement sur ordinateur. Sur téléphone, les fichiers téléchargés depuis Garmin
     ont souvent un autre type (text/comma-separated-values, application/octet-stream…) et apparaissent grisés :
     pas de filtre, le contenu est de toute façon vérifié à la lecture. */
  const accept = (ext, mime) => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1 ? '' : ` accept="${ext},${mime}"`;
  const restoreBtn = (label = 'Restaurer une sauvegarde', cls = 'btn ghost') => `<label class="${cls} filebtn"><input type="file" id="restorefile"${accept('.json', 'application/json')}>${label}</label>`;
  function restorePanel() {
    if (!ui.restore) return '';
    const st = ui.restore.state;
    return `<div class="banner"><span>Remplacer ton programme actuel par la sauvegarde${ui.restore.date ? ` du ${fdate(ui.restore.date, { day: 'numeric', month: 'long', year: 'numeric' })}` : ''} (${st.runs.filter(r => !r.manual).length} sorties) ? Ce qui n'est pas dans la sauvegarde sera perdu.</span></div>
      <div class="actions"><button class="btn danger" data-a="restoreYes" data-confirm="Confirmer : remplacer">Remplacer</button><button class="btn ghost" data-a="restoreNo">Annuler</button></div>`;
  }

  /* Un document est limité à 256 Ko : au-delà de ~200 Ko, le détail des tours des plus anciennes sorties est retiré
     (les totaux restent). */
  function fit(body) {
    const size = () => JSON.stringify(body).length;
    if (size() < 200000) return body;
    const withLaps = (body.runs || []).filter(r => r.laps).sort((a, b) => a.date < b.date ? -1 : 1);
    for (const r of withLaps) { delete r.laps; if (size() < 190000) break; }
    return body;
  }

  /* Les sorties détaillées enregistrées avant l'amélioration de la détection sont relues à partir de leurs tours. */
  function refreshRuns() {
    for (const r of S.runs || []) {
      if (!r.laps || r.desc) continue;
      const res = GarminCSV.reps(r.laps.map(l => ({ km: l[0], t: l[1] })).filter(l => l.km > 0 && l.t > 0));
      if (res.reps) { r.reps = res.reps; if (res.q) r.q = res.q; if (/^Fractionné/.test(r.name || '')) r.name = `Fractionné ${GarminCSV.repsLabel(res.reps)}`; }
      else if (!r.reps) { const tp = GarminCSV.tempo(r.laps.map(l => ({ km: l[0], t: l[1] })).filter(l => l.km > 0 && l.t > 0)).tempo; if (tp) r.tempo = tp; else delete r.tempo; }
    }
  }
  const runTitle = r => r.desc || r.name || 'Course';
  const KINDS = { easy: 'Sortie chill', long: 'Sortie longue', vma: 'Fractionné / VMA', seuil: 'Seuil / tempo', allure: 'Allure course', race: 'Course', other: 'Autre' };

  // ---------- calcul de la semaine ----------
  function current() {
    const t = today(), p = S.profile;
    const monday = E.mondayOf(t);
    const week = E.planWeek(p, S.runs, monday);
    const tr = E.track(p, S.runs, week, t, S.coveredUntil);
    if (Object.keys(tr.newMoves).length) { // un report vient d'être décidé : on le mémorise
      p.moves = Object.assign(p.moves || {}, tr.newMoves);
      save();
    }
    return { t, week, tr };
  }

  /* n semaines avant la semaine en cours, de la plus récente à la plus ancienne (jamais avant le début du programme). */
  function pastWeeks(n) {
    const t = today(), p = S.profile, out = [];
    for (let i = 1; i <= n; i++) {
      const m = E.addDays(E.mondayOf(t), -7 * i);
      if (E.addDays(m, 6) < p.start) break;
      const w = E.planWeek(p, S.runs, m);
      out.push({ week: w, tr: E.track(p, S.runs, w, t, S.coveredUntil) });
    }
    return out;
  }
  const hasPast = n => E.addDays(E.mondayOf(today()), -7 * n + 6) >= S.profile.start;
  /* Séances passées sans sortie ni réponse : semaine en cours et les 2 précédentes. */
  function unanswered() {
    const { week, tr } = current();
    return [{ week, tr }, ...pastWeeks(2)].flatMap(x => x.tr.sessions.filter(s => !s.skipped && x.tr.st[s.id].status === 'pending').map(s => ({ s, st: x.tr.st[s.id] })))
      .sort((a, b) => a.s.date < b.s.date ? -1 : 1);
  }
  /* Séances à qui rattacher un fichier de séance importé : passées, sans sortie, sur les 3 dernières semaines. */
  function candidates() {
    const t = today(), { week, tr } = current();
    return [{ week, tr }, ...pastWeeks(3)].flatMap(x => x.tr.sessions.filter(s => s.date <= t && !s.skipped && ['pending', 'missed', 'today'].includes(x.tr.st[s.id].status)))
      .sort((a, b) => a.date < b.date ? 1 : -1).slice(0, 8);
  }
  const phaseName = w => w.recup ? 'Récupération après la course' : w.cyc && w.cyc.test ? 'Semaine de test' : E.PHASES[w.phase];
  const cycTag = w => w.recup ? (w.recup.len > 1 ? ` · semaine ${w.recup.k}/${w.recup.len}` : '') : w.cyc ? ` · cycle ${w.cyc.n}, semaine ${w.cyc.w + 1}/8` : '';
  /* Type de semaine : allégée (proposée au rythme prévu), normale ou soutenue, au choix du coureur. */
  function modeRow(w) {
    if (!w.can) return '';
    const cur = w.recovery ? 'light' : w.hard ? 'hard' : 'normal';
    return `<div class="wmode"><span class="lbl">Semaine</span><div class="seg">${[['light', 'Allégée'], ['normal', 'Normale'], ['hard', 'Soutenue']].map(([k, l]) =>
      `<button class="${cur === k ? 'on' : ''}" data-a="weekMode" data-id="${w.monday}|${k}" aria-pressed="${cur === k}">${l}</button>`).join('')}</div>${w.proposed && !w.mode ? '<small class="hint">Allégée proposée</small>' : ''}</div>`;
  }
  const dshort = d => fdate(d, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');

  // ---------- composants ----------
  function statusChip(st) {
    const m = { done: ['ok', 'Faite'], missed: ['bad', 'Manquée'], moved: ['mute', 'Reportée'], today: ['acc', 'Aujourd\'hui'], pending: ['warn', 'À confirmer'], replaced: ['ok', 'Remplacée'], claimed: ['warn', 'Déclarée'], upcoming: ['', ''] }[st.status] || ['', ''];
    return m[1] ? `<span class="chip ${m[0]}">${m[1]}</span>` : '';
  }
  function steps(s) { return `<ol class="steps">${s.steps.map(x => `<li>${fr(x)}</li>`).join('')}</ol>`; }

  const FEEL = [[1, 'Facile'], [2, 'Correct'], [3, 'Dur'], [4, 'Très dur']];
  function feelRow(s) {
    const f = ((S.profile.feel || {})[s.date]) || {}, h = s.hard ? 1 : 0;
    return `<div class="feel"><span class="lbl">Ressenti</span><div class="seg">${FEEL.map(([r, l]) => `<button class="${f.r === r ? 'on' : ''}" data-a="feel" data-id="${s.date}|${r}|${h}" aria-pressed="${f.r === r}">${l}</button>`).join('')}</div>
      <button class="chip ${f.pain ? 'bad' : ''}" data-a="pain" data-id="${s.date}|${h}" aria-pressed="${!!f.pain}">${f.pain ? 'Douleur signalée' : 'Une douleur ?'}</button></div>`;
  }
  function swapForm(s) {
    return `<form id="swapform" class="swap"><p class="lbl">Qu'as-tu fait à la place ?</p>
      <div class="pair"><select name="sport" aria-label="Activité">${Object.entries(E.SPORTS).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <label class="sublbl"><input name="min" type="number" min="5" max="600" inputmode="numeric" value="45" aria-label="Durée en minutes"> min</label></div>
      <div class="row"><button class="btn primary small" type="submit">Enregistrer</button><button class="btn ghost small" type="button" data-a="swapCancel">Annuler</button></div></form>`;
  }
  const otherBtn = s => `<button class="btn ghost small" data-a="swapOpen" data-id="${s.id}">Autre activité</button>`;
  const offBtn = s => `<button class="btn ghost small" data-a="off" data-confirm="Confirmer : indisponible" data-id="${s.date}">Indisponible ce jour</button>`;
  /* Chrono d'un test de forme : saisi à la main, pré-rempli d'après les tours de la montre quand c'est possible. */
  function testGuess(st, m) {
    let best = null;
    for (const r of (st && st.runs) || []) {
      const laps = (r.laps || []).map(l => ({ km: l[0], t: l[1] })).filter(l => l.km > 0 && l.t > 0);
      for (let i = 0; i < laps.length; i++) {
        let km = 0, t = 0;
        for (let j = i; j < laps.length; j++) {
          km += laps[j].km; t += laps[j].t;
          if (km > m / 1000 * 1.08) break;
          if (km >= m / 1000 * 0.95) { const x = t * (m / 1000) / km; if (!best || x < best) best = x; }
        }
      }
    }
    return best ? Math.round(best) : null;
  }
  function testBlock(s, st) {
    const rec = (S.profile.tests || {})[s.date], len = `${s.test / 1000} km`;
    if (rec && ui.testEdit !== s.date) {
      const v = E.vdotFrom(rec.m, rec.t);
      return `<div class="result ok"><p>Test enregistré : <b>${len} en ${clock(rec.t)}</b> (${E.fp(rec.t / (rec.m / 1000))} /km). Tes allures sont recalculées d'après ce chrono : ${esc(LBL())} estimé en ${E.fmtTime(E.predictTime(v, D() * 1000))}.</p>
        <div class="row"><button class="btn ghost small" data-a="testEdit" data-id="${s.date}">Modifier</button><button class="btn ghost small" data-a="testDel" data-confirm="Confirmer : supprimer" data-id="${s.date}">Supprimer le chrono</button></div></div>`;
    }
    if (s.date > today()) return '';
    const guess = rec ? rec.t : testGuess(st, s.test);
    return `<form id="testform" class="swap" data-id="${s.date}" data-m="${s.test}"><p class="lbl">Ton chrono sur ${len}</p>${timeInputs('tt', guess)}
      ${guess && !rec ? '<p class="hint">Pré-rempli d\'après les tours de ta montre : vérifie avant d\'enregistrer.</p>' : '<p class="hint">Il recale toutes tes allures et la prévision de ton chrono.</p>'}
      <div class="row"><button class="btn primary small" type="submit">Enregistrer le chrono</button>${rec ? '<button class="btn ghost small" type="button" data-a="testEditNo">Annuler</button>' : ''}</div></form>`;
  }
  function resultBlock(s, st) {
    return (s.test && !['upcoming', 'replaced', 'missed'].includes(st.status) ? testBlock(s, st) : '') + resultBlock0(s, st);
  }
  function resultBlock0(s, st) {
    if (ui.swapFor === s.id) return swapForm(s);
    if (st.status === 'replaced') {
      const x = st.swap, sp = E.SPORTS[x.sport] || ['Autre sport'];
      return `<div class="result ok"><p>Remplacée par : ${esc(sp[0])}, ${+x.min || 0} min. Le programme la compte comme faite, et ajuste le volume en conséquence.</p>
        <div class="row"><button class="btn ghost small" data-a="unswap" data-confirm="Confirmer l’annulation" data-id="${s.id}">Annuler</button></div></div>`;
    }
    if (st.status === 'upcoming' && s.date > today()) return `<div class="row">${offBtn(s)}</div>`;
    if (st.status === 'claimed') {
      return `<div class="result warn"><p>Déclarée faite à la main. Elle sera confirmée quand tu importeras le CSV de la séance.</p>
        <div class="row"><button class="btn ghost small" data-a="unmark" data-confirm="Confirmer l’annulation" data-id="${s.id}">Annuler : pas faite</button><button class="btn ghost small" data-a="import">Importer le CSV</button>${gcLink('Garmin Connect')}</div>${feelRow(s)}</div>`;
    }
    if (st.status === 'done') {
      const v = E.verdict(s, st.runs);
      const r0 = st.runs.find(r => !r.manual);
      return `<div class="result ${v.tone}"><p>${st.shifted ? `Sortie du ${fdate(r0.date, { weekday: 'long' })} rattachée à cette séance. ` : ''}${fr(v.text)}</p>
        <div class="nums"><span>${km(v.km)} km</span><span>${E.fp(v.pace)} /km</span>${v.hr ? `<span>${v.hr} bpm</span>` : ''}</div>
        <div class="row">${r0 ? `<button class="btn ghost small" data-a="run" data-id="${esc(r0.id)}">Voir ou corriger</button>` : ''}<button class="btn ghost small" data-a="unlink" data-confirm="Confirmer : détacher" data-id="${s.id}">Ce n'est pas cette séance</button></div>${feelRow(s)}</div>`;
    }
    const relink = (S.profile.unlink || {})[s.id] ? `<p class="hint">Sortie détachée de cette séance. <button class="linkbtn" data-a="relink" data-confirm="Confirmer" data-id="${s.id}">Annuler</button></p>` : '';
    if (st.status === 'missed') {
      const mine = (S.profile.marks || {})[s.id] === 'missed';
      return `${relink}<div class="result bad"><p>${mine ? 'Marquée « pas faite ».' : st.auto ? 'Pas de sortie importée pour ce jour, alors qu’une sortie plus récente l’est : comptée comme manquée.' : 'Pas de sortie trouvée ce jour-là.'} Le programme en tient compte.</p>
        <div class="row">${mine ? `<button class="btn ghost small" data-a="unmark" data-confirm="Confirmer l’annulation" data-id="${s.id}">Annuler</button>` : `<button class="btn ghost small" data-a="done" data-confirm="Confirmer : faite" data-id="${s.id}">Je l'ai faite</button><button class="btn ghost small" data-a="import">Importer le CSV</button>`}${otherBtn(s)}</div></div>`;
    }
    if (st.status === 'pending') {
      return `${relink}<div class="result warn"><p>${st.ask ? `Pas de sortie importée pour ce jour, alors que tu as importé une sortie plus récente. Importe-la ou dis si tu l'as faite : sans réponse, elle comptera comme manquée à partir du ${fdate(st.deadline, { weekday: 'long', day: 'numeric', month: 'long' })}.` : 'Pas encore de données pour ce jour. Importe le CSV de la séance pour la valider, ou réponds ici :'}</p>
        <div class="row"><button class="btn small" data-a="done" data-confirm="Confirmer : faite" data-id="${s.id}">Je l'ai faite</button><button class="btn ghost small" data-a="skip" data-confirm="Confirmer : pas faite" data-id="${s.id}">Pas faite</button><button class="btn ghost small" data-a="import">Importer le CSV</button>${otherBtn(s)}</div></div>`;
    }
    if (st.status === 'today') {
      return `${relink}<div class="row"><button class="btn primary" data-a="done" data-confirm="Confirmer : faite" data-id="${s.id}">Je l'ai faite</button>${otherBtn(s)}${offBtn(s)}</div>
        <p class="hint">« Je l'ai faite » reste provisoire et peut être annulé. La séance est validée pour de bon quand tu importes son CSV.</p>`;
    }
    return '';
  }

  const gammesOf = s => S.profile && S.profile.extras !== false && s.hard && s.type !== 'race';
  const gammesBox = s => !gammesOf(s) ? '' : `<details class="xtra"><summary>Gammes · ${E.GAMMES.min} min après l'échauffement</summary><p>${esc(E.GAMMES.intro)}</p><ul>${E.GAMMES.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></details>`;
  function renfoCard(k, afterRun) {
    const R = E.RENFO[k];
    return `<article class="session z-rest"><header><span class="zone">Renfo</span></header><h3>Renforcement · ${R.min} min</h3>
      <ul class="xlist">${R.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>
      <p class="meta">Sans matériel. ${afterRun ? 'Après ta séance, ou plus tard dans la journée.' : 'À n’importe quel moment de la journée.'} Bien gainé, sans aller jusqu’à l’épuisement.</p></article>`;
  }
  const renfoLine = w => { const r = Object.keys(E.extras(S.profile, w).renfo); return r.length ? `<p class="offline">Renfo ${E.RENFO.A.min} min : ${r.map(d => fdate(d, { weekday: 'short', day: 'numeric' }).replace('.', '')).join(', ')}</p>` : ''; };
  function sessionCard(s, st, big) {
    return `<article class="session z-${s.type}${big ? ' big' : ''}">
      <header><span class="zone">${TYPES[s.type]}</span>${statusChip(st)}</header>
      <h3>${fr(s.title)}</h3>
      <p class="meta">${big ? fdate(s.date) + ' · ' : ''}${km(s.km)} km · environ ${dur(s)}</p>
      ${s.note ? `<p class="note">${fr(s.note)}</p>` : ''}
      ${steps(s)}
      ${gammesBox(s)}
      ${resultBlock(s, st)}
    </article>`;
  }

  function sessionRow(s, st, key) {
    const open = !!ui.open[key];
    return `<li class="srow z-${s.type}${st.status === 'moved' ? ' off' : ''}">
      <button class="shead" data-a="toggle" data-id="${key}" aria-expanded="${open}">
        <span class="day">${fdate(s.date, { weekday: 'short' }).replace('.', '')}<b>${E.parse(s.date).getDate()}</b></span>
        <span class="lane"></span>
        <span class="what"><b>${fr(s.title)}</b><small>${km(s.km)} km · ${dur(s)}</small></span>
        ${statusChip(st)}
      </button>
      ${open ? `<div class="sbody">${s.note ? `<p class="note">${fr(s.note)}</p>` : ''}${steps(s)}${gammesBox(s)}${resultBlock(s, st)}</div>` : ''}
    </li>`;
  }

  // ---------- écran : Aujourd'hui ----------
  function viewToday() {
    const { t, week, tr } = current();
    const p = S.profile;
    const ts = tr.sessions.find(s => s.date === t && !s.skipped);
    const next = tr.sessions.find(s => s.date > t && !s.skipped);
    const done = E.weekKm(S.runs, week.monday), planned = E.sumKm(tr.sessions);
    const un = unanswered(), ask = un.filter(x => x.st.ask).sort((a, b) => a.st.deadline < b.st.deadline ? -1 : 1);
    const race = p.raceDate && p.raceDate >= t ? E.diffDays(t, p.raceDate) : null;
    const notes = [...(week.why ? [`Semaine ajustée : ${week.why}.`] : []), ...tr.notes];
    const pause = E.inPause(p, t);
    return `
      <section class="hero">
        <div class="eyebrow">Semaine ${week.idx + 1} · ${phaseName(week)}${week.recovery ? ' · allégée' : week.hard ? ' · soutenue' : ''}${cycTag(week)}</div>
        <div class="bigline">
          <div class="count">${race !== null ? (race === 0 ? 'Jour J' : 'J-' + race) : km(done)}<small>${race !== null ? esc(p.raceName || 'ta course') : 'km cette semaine'}</small></div>
          <div class="kmbar"><div class="track"><i style="width:${Math.min(100, planned ? done / planned * 100 : 0)}%"></i></div><span>${km(done)} / ${km(planned)} km prévus</span></div>
        </div>
        ${p.goalTime ? `<p class="sub goalline">Objectif <b>${E.fmtTime(p.goalTime)}</b> · forme actuelle ${week.measured ? E.fmtTime(week.paces.pR * D()) : 'à préciser'}</p>` : ''}
        ${week.recup ? `<p class="sub">Récupération après ta course : ${week.recup.q ? 'une séance dure légère, le reste en sorties chill' : 'que des sorties chill, plus courtes que d\'habitude'}. Le corps répare ce que la course a sollicité.</p>` : race === null ? `<p class="sub">Pas encore de course : tu construis ta base pour le ${esc(LBL())}. Ajoute la date dans Réglages dès que tu l'as choisie.</p>` : ''}
      </section>
      ${un.length ? `<div class="banner warn"><span>${un.length > 1 ? un.length + ' séances passées' : 'Une séance passée'} sans sortie importée : ${un.map(x => dshort(x.s.date)).join(', ')}. ${ask.length ? `Importe-les ou dis si tu les as faites : sans réponse, elles compteront comme manquées à partir du ${fdate(ask[0].st.deadline, { weekday: 'long', day: 'numeric', month: 'long' })}.` : 'Importe-les, ou dis si tu les as faites.'}</span><span class="row"><button class="btn ghost small" data-a="history">Voir les séances</button><button class="btn small" data-a="import">Importer le CSV</button></span></div>` : ''}
      ${backupAsk()}
      ${pause ? '' : modeAsk(week, t)}
      ${pause ? '' : suggCards()}
      ${E.distances(p, week.vdot).set ? '' : `<div class="banner"><span>Indique la distance de tes sorties chill et de ta sortie longue (proposé : ${km(E.distances(p, week.vdot).chill)} et ${km(E.distances(p, week.vdot).long)} km).</span><button class="btn small" data-a="distGo">Choisir</button></div>`}
      ${!week.measured ? '<div class="banner"><span>Tes allures sont estimées par défaut. Importe ton CSV ou indique un chrono récent pour les ajuster.</span></div>' : ''}
      <h2>Séance du jour <span>${fdate(t, { weekday: 'long', day: 'numeric', month: 'long' })}</span></h2>
      ${pause ? pausePanel(pause) : ts ? sessionCard(ts, tr.st[ts.id], false) + (E.extras(p, week).renfo[t] ? renfoCard(E.extras(p, week).renfo[t], true) : '') : E.extras(p, week).renfo[t] ? renfoCard(E.extras(p, week).renfo[t], false) : `<article class="session z-rest big"><header><span class="zone">Repos</span></header><h3>Pas de séance aujourd'hui</h3><p class="meta">La récupération fait partie de l'entraînement.</p></article>`}
      ${next ? `<h2>Ensuite</h2><button class="nextup z-${next.type}" data-a="tab" data-id="plan"><span class="lane"></span><span class="what"><b>${fr(next.title)}</b><small>${fdate(next.date, { weekday: 'long', day: 'numeric', month: 'short' })} · ${km(next.km)} km · ${dur(next)}</small></span><span class="go" aria-hidden="true">›</span></button>` : ''}
      ${notes.length ? `<h2>Ajustements</h2><div class="panel">${notes.map(n => `<p class="adj">${fr(n)}</p>`).join('')}</div>` : ''}
      ${pause ? '' : pauseBox()}`;
  }
  /* Semaine allégée proposée et sans réponse : la semaine en cours, ou la suivante à partir du jeudi. */
  function modeAsk(week, t) {
    const nx = E.dow(t) >= 3 ? E.planWeek(S.profile, S.runs, E.addDays(week.monday, 7)) : null;
    const w = week.can && week.proposed && !week.mode ? week : nx && nx.can && nx.proposed && !nx.mode ? nx : null;
    if (!w) return '';
    const when = w === week ? 'Cette semaine est prévue allégée' : `La semaine prochaine (à partir du ${fdate(w.monday, { day: 'numeric', month: 'long' })}) est prévue allégée`;
    return `<div class="banner"><span>${when}${w.cyc ? ' (4e semaine du cycle)' : ''} : moins de volume et des séances plus courtes, pour assimiler les semaines de charge. Ton emploi du temps s'y prête ?</span>
      <span class="row"><button class="btn small" data-a="weekMode" data-id="${w.monday}|light">Oui, allégée</button><button class="btn ghost small" data-a="weekMode" data-id="${w.monday}|normal">Non, normale</button><button class="btn ghost small" data-a="weekMode" data-id="${w.monday}|hard">Soutenue</button></span></div>`;
  }
  const PAUSE_KIND = { injury: 'Blessure', ill: 'Maladie', break: 'Coupure (vacances, travail…)' };
  function pausePanel(x) {
    return `<article class="session z-rest big"><header><span class="zone">En pause</span></header>
      <h3>${esc(PAUSE_KIND[x.kind] || 'Pause')}</h3>
      <p class="meta">Depuis le ${fdate(x.from, { day: 'numeric', month: 'long' })}${x.to ? `, jusqu'au ${fdate(x.to, { day: 'numeric', month: 'long' })}` : ''}. Aucune séance pendant la pause ; la reprise sera progressive${x.kind === 'injury' ? ', avec des sorties chill d\'abord et sans fractionné court' : ''}.</p>
      <div class="row"><button class="btn primary" data-a="resume" data-confirm="Confirmer la reprise">Je reprends aujourd'hui</button></div></article>`;
  }
  function pauseBox() {
    const t = today(), next = (S.profile.pauses || []).filter(x => x.from > t);
    const list = next.map(x => `<p class="adj">${esc(PAUSE_KIND[x.kind] || 'Pause')} prévue à partir du ${fdate(x.from, { day: 'numeric', month: 'long' })} <button class="linkbtn" data-a="delPause" data-confirm="Confirmer" data-id="${esc(x.from)}">Annuler</button></p>`).join('');
    if (!ui.pauseForm) return `${list ? `<div class="panel">${list}</div>` : ''}<div class="actions"><button class="btn ghost small" data-a="pauseForm">Pause, maladie ou blessure</button></div>`;
    return `<form id="pauseform" class="panel"><p class="lbl">Signaler une pause</p>
      <div class="chips">${Object.entries(PAUSE_KIND).map(([k, l], i) => `<label class="chipbox"><input type="radio" name="kind" value="${k}" ${i === 0 ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
      <label class="field"><span class="lbl">À partir du</span><input name="from" type="date" value="${t}" required></label>
      <label class="field"><span class="lbl">Jusqu'au (facultatif)</span><input name="to" type="date" min="${t}"><small>Laisse vide si tu ne sais pas : tu appuieras sur « Je reprends » le moment venu.</small></label>
      <div class="actions"><button class="btn primary" type="submit">Mettre en pause</button><button class="btn ghost" type="button" data-a="pauseCancel">Annuler</button></div></form>`;
  }

  // ---------- écran : Programme ----------
  function viewPlan() {
    const { t, week, tr } = current();
    const p = S.profile;
    const weeks = E.preview(p, S.runs, E.addDays(E.mondayOf(t), 7), 2);
    const recupN = { 42: 3, 21: 2, 10: 1 }[D() >= 42 ? 42 : D() >= 21 ? 21 : D() >= 10 ? 10 : 0] || 0;
    const raceInfo = p.raceDate && p.raceDate < t
      ? `<p>Ta course du <b>${fdate(p.raceDate, { day: 'numeric', month: 'long' })}</b> est passée. ${recupN ? `Le programme commence par ${recupN > 1 ? recupN + ' semaines' : 'une semaine'} de récupération : volume réduit puis remonté progressivement, ${recupN > 1 ? 'sans séance dure au début' : 'une seule séance dure, légère'}. ` : ''}Ensuite, il repart par cycles de 8 semaines avec un test chrono en fin de cycle, jusqu'à ce que tu choisisses ta prochaine course dans Réglages.</p>`
      : p.raceDate
      ? `<p>Course le <b>${fdate(p.raceDate)}</b>. Les ${E.cfg(p).spec} dernières semaines sont consacrées à l'allure ${esc(LBL())}${E.cfg(p).taper ? `, avec ${E.cfg(p).taper > 1 ? E.cfg(p).taper + ' semaines' : 'une semaine'} d'affûtage avant la semaine de course` : ', la dernière est allégée'}.</p>`
      : `<p>Sans date de course, le programme avance par cycles de 8 semaines : 3 semaines de progression, 1 semaine allégée (proposée, tu choisis), 3 semaines spécifiques à l'allure ${esc(LBL())}, puis une semaine plus légère qui se termine par un test chrono sur ${D() > 10 ? '10' : '5'} km. Le test recale tes allures pour le cycle suivant. Choisis ta course au moins ${E.cfg(p).spec} semaines à l'avance pour profiter d'une vraie préparation.</p>`;
    const nPast = ui.pastN || 2, past = pastWeeks(nPast).reverse();
    const pastHtml = past.length ? `<h2 id="past">Semaines passées <span>à compléter si besoin</span></h2>
      ${hasPast(nPast + 1) ? '<div class="actions"><button class="btn ghost small" data-a="pastMore">Voir une semaine plus ancienne</button></div>' : ''}
      ${past.map(({ week: w, tr: tw }) => `<section class="wk past">
        <header><span class="num">${w.idx + 1}</span><div><b>${phaseName(w)}${w.recovery ? ' · allégée' : w.hard ? ' · soutenue' : ''}${cycTag(w)}</b><small>du ${fdate(w.monday, { day: 'numeric', month: 'short' })} au ${fdate(E.addDays(w.monday, 6), { day: 'numeric', month: 'short' })}</small></div><span class="tot">${km(E.weekKm(S.runs, w.monday))} / ${km(E.sumKm(tw.sessions))} km</span></header>
        <ul class="list flat">${tw.sessions.map(s => sessionRow(s, tw.st[s.id], 'h' + s.id)).join('')}</ul></section>`).join('')}` : '';
    const cards = weeks.map(w => `<section class="wk">
        <header><span class="num">${w.idx + 1}</span><div><b>${phaseName(w)}${w.recovery ? ' · allégée' : w.hard ? ' · soutenue' : ''}${cycTag(w)}</b><small>du ${fdate(w.monday, { day: 'numeric', month: 'short' })} au ${fdate(E.addDays(w.monday, 6), { day: 'numeric', month: 'short' })}</small></div><span class="tot">${km(E.sumKm(w.sessions))} km</span></header>
        ${modeRow(w)}<ul class="list flat">${w.sessions.map(s => sessionRow(s, { status: 'upcoming' }, 'p' + s.id)).join('')}</ul>${offLine(w)}${renfoLine(w)}
      </section>`).join('');
    return `<h1>Programme</h1>
      ${suggCards()}
      <h2>Tes distances</h2>
      ${distPanel()}
      ${volumePanel(week, tr)}
      ${pastHtml}
      ${past.length ? '<h2>Cette semaine</h2>' : ''}
      <section class="wk current">
        <header><span class="num">${week.idx + 1}</span><div><b>Cette semaine · ${phaseName(week)}${week.recovery ? ' · allégée' : week.hard ? ' · soutenue' : ''}${cycTag(week)}</b><small>du ${fdate(week.monday, { day: 'numeric', month: 'short' })} au ${fdate(E.addDays(week.monday, 6), { day: 'numeric', month: 'short' })}</small></div><span class="tot">${km(E.sumKm(tr.sessions))} km</span></header>
        ${modeRow(week)}<ul class="list flat">${tr.sessions.map(s => sessionRow(s, tr.st[s.id], 'w' + s.id)).join('')}</ul>${offLine(week)}${renfoLine(week)}
      </section>
      <h2>Les 2 semaines suivantes <span>provisoires</span></h2>
      ${cards || '<p class="hint">Ta course est passée. Mets à jour ton objectif dans Réglages.</p>'}
      <div class="panel prose">${raceInfo}<p class="hint">Le programme n'est affiché que sur 3 semaines : la suite se construit au fil de tes imports, de ton ressenti et de tes indisponibilités.</p></div>`;
  }

  function offLine(w) {
    const mine = (w.offDays || []).filter(d => (S.profile.off || {})[d]);
    const paused = (w.offDays || []).filter(d => !(S.profile.off || {})[d]);
    if (!mine.length && !paused.length) return '';
    return `<p class="offline">${mine.map(d => `Indisponible ${fdate(d, { weekday: 'short', day: 'numeric' }).replace('.', '')} <button class="linkbtn" data-a="unoff" data-confirm="Confirmer" data-id="${d}">Annuler</button>`).join(' · ')}${mine.length && paused.length ? ' · ' : ''}${paused.length ? `En pause : ${paused.map(d => fdate(d, { weekday: 'short', day: 'numeric' }).replace('.', '')).join(', ')}` : ''}</p>`;
  }
  /* Distances des sorties chill et longue, modifiables à tout moment. */
  function distPanel() {
    const p = S.profile, d = E.distances(p, current().week.vdot), noLong = (p.exclude || []).includes('long');
    if (ui.distForm) return `<form id="distform" class="panel"><p class="lbl">Tes distances repères</p>${distFields(d, noLong)}
      <p class="hint">Ce sont des ordres d'idée, pas des distances fixes : le programme part un peu en dessous, les fait progresser quand tes semaines sont suivies, et les adapte à la semaine (allégée, affûtage), à ta forme et à ton ressenti.</p>`
      + `<div class="actions"><button class="btn primary small" type="submit">Enregistrer</button><button class="btn ghost small" type="button" data-a="distNo">Annuler</button></div></form>`;
    const wk = current().week.sessions, rng = t => { const k = wk.filter(x => x.type === t).map(x => x.km); return !k.length ? '' : Math.min(...k) === Math.max(...k) ? `${km(k[0])} km` : `${km(Math.min(...k))} à ${km(Math.max(...k))} km`; };
    return `<div class="panel dist"><div class="vrow"><span>Sortie chill<b>≈ ${km(d.chill)} km</b><small>${d.set ? 'ton repère' : 'repère proposé'}${rng('easy') ? ` · cette semaine ${rng('easy')}` : ''}</small></span>${noLong ? '' : `<span>Sortie longue<b>≈ ${km(d.long)} km</b><small>${d.set ? 'ton repère' : 'repère proposé'}${rng('long') ? ` · cette semaine ${rng('long')}` : ''}</small></span>`}</div>
      ${d.set ? '<p class="hint">Des repères : les distances de chaque semaine varient autour, selon la progression, la semaine et ta forme.</p>' : '<p class="adj">Repères proposés d\'après ton niveau. Indique tes ordres d\'idée habituels.</p>'}
      <div class="actions"><button class="btn ${d.set ? 'ghost' : 'primary'} small" data-a="distForm">${d.set ? 'Modifier mes distances' : 'Choisir mes distances'}</button></div></div>`;
  }
  function distFields(d, noLong) {
    return `<label class="field"><span class="lbl">Sortie chill, ordre d'idée (km)</span><input name="chillKm" type="number" min="3" max="25" step="0.5" inputmode="decimal" value="${d.chill}" required><small>Sortie tranquille, à allure de discussion. Le programme alterne des sorties un peu plus courtes et un peu plus longues autour de ce repère.</small></label>
      ${noLong ? '' : `<label class="field"><span class="lbl">Sortie longue, ordre d'idée (km)</span><input name="longKm" type="number" min="5" max="45" step="0.5" inputmode="decimal" value="${d.long}" required><small>Ta sortie longue habituelle aujourd'hui. Elle grandit au fil de la préparation.</small></label>`}`;
  }
  /* Propositions du programme : allonger ou raccourcir une distance. */
  function suggCards() {
    const list = E.suggestions(S.profile, S.runs, today());
    if (!list.length) return '';
    return list.map(x => `<div class="banner sugg"><span><b>${x.to > x.from ? 'Allonger' : 'Raccourcir'} ton repère de ${x.kind === 'long' ? 'sortie longue' : 'sortie chill'} : ${km(x.from)} → ${km(x.to)} km</b><small>${fr(x.why.replace(/^./, c => c.toUpperCase()))}.</small></span>
      <span class="row"><button class="btn primary small" data-a="suggYes" data-id="${x.kind}:${x.to}" data-confirm="Confirmer : ${km(x.to)} km">Passer à ${km(x.to)} km</button><button class="btn ghost small" data-a="suggNo" data-id="${x.kind}">Garder ${km(x.from)} km</button></span></div>`).join('');
  }
  /* Volume : semaine type avec tes distances, comparée au volume conseillé pour l'objectif. */
  function volumePanel(week, tr) {
    const p = S.profile, vi = E.volumeInfo(p, S.runs, today());
    const planned = E.sumKm(tr.sessions);
    return `<div class="panel vol">
      <div class="vrow"><span>Semaine type<b>${vi.typical} km</b><small>avec tes distances</small></span><span>Cette semaine<b>${km(planned)} km</b><small>prévus</small></span><span>Conseillé<b>${vi.peak} km</b><small>${p.goalTime ? 'pour ton objectif' : 'pour ton niveau'}</small></span></div>
      <div class="gbar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(3, vi.typical / vi.peak * 100))}%"></i></div>
      <p class="hint">La semaine type part de tes repères de sortie chill et de sortie longue, plus les séances dures. Quand tes semaines sont suivies, le programme fait progresser les distances (environ 3 % par semaine, jusqu'à +25 %), puis te propose d'allonger tes repères, jusqu'à environ ${vi.peak} km${p.goalTime ? `, ce qu'on court en moyenne pour viser ${E.fmtTime(p.goalTime)}` : ''}, et de les raccourcir en cas de fatigue ou de douleur.</p>
    </div>`;
  }

  // ---------- écran : Sorties ----------
  const pace = r => r.time / (r.distance / 1000);
  const hms = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
  const clock = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
  /* Type de la séance prévue ce jour-là, sinon deviné d'après la sortie. */
  function runKind(r) {
    const p = S.profile;
    if (p && r.date >= p.start) {
      const w = E.planWeek(p, S.runs, E.mondayOf(r.date));
      const s = w.sessions.find(x => x.date === r.date);
      if (s) return { type: r.kind && r.kind !== 'other' ? r.kind : s.type, planned: s };
    }
    return { type: r.kind && r.kind !== 'other' ? r.kind : r.reps ? 'vma' : r.distance >= 14000 ? 'long' : 'easy', planned: null };
  }
  function viewRuns() {
    const runs = S.runs.filter(r => !r.manual).slice().sort((a, b) => a.date < b.date ? 1 : -1);
    if (ui.run) { const r = runs.find(x => x.id === ui.run); if (r) return viewRun(r); ui.run = null; }
    if (!runs.length) return `<h1>Sorties</h1><div class="panel"><p>Aucune sortie importée pour l'instant.</p>${importHelp()}</div>`;
    const groups = {};
    for (const r of runs) (groups[r.date.slice(0, 7)] = groups[r.date.slice(0, 7)] || []).push(r);
    const t = today();
    const month = E.kmBetween(S.runs.filter(r => !r.manual), E.addDays(t, -29), t);
    const detailed = runs.filter(r => r.laps).length;
    return `<h1>Sorties</h1>
      <div class="tiles">
        <div class="tile"><b>${runs.length}</b><span>Sorties importées${detailed ? `, dont ${detailed} détaillée${detailed > 1 ? 's' : ''}` : ''}</span></div>
        <div class="tile"><b>${km(month)} km</b><span>Ces 30 derniers jours</span></div>
      </div>
      ${Object.entries(groups).map(([m, rs]) => `<h2>${E.parse(m + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })} <span>${km(rs.reduce((a, r) => a + r.distance, 0) / 1000)} km · ${rs.length} sortie${rs.length > 1 ? 's' : ''}</span></h2>
        <ul class="list">${rs.map(r => `<li class="srow z-${runKind(r).type}"><button class="shead" data-a="run" data-id="${esc(r.id)}">
          <span class="day">${fdate(r.date, { weekday: 'short' }).replace('.', '')}<b>${E.parse(r.date).getDate()}</b></span><span class="lane"></span>
          <span class="what"><b>${esc(runTitle(r))}</b><small>${km(r.distance / 1000)} km · ${E.fp(pace(r))} /km · ${hms(r.time)}${r.hr ? ` · ${r.hr} bpm` : ''}</small></span>
          <span class="go" aria-hidden="true">›</span></button></li>`).join('')}</ul>`).join('')}
      <p class="hint">Pour voir les graphiques tour par tour, importe aussi le fichier de circuits d'une sortie (page de l'activité sur Garmin Connect → ⚙ → Exporter en CSV).</p>`;
  }

  /* Détail d'une sortie : chiffres clés, allure et cardio tour par tour, zones, tableau des tours. */
  function viewRun(r) {
    const k = runKind(r);
    const v = k.planned ? E.verdict(k.planned, [r]) : null;
    const laps = (r.laps || []).map((l, i) => ({ i: i + 1, km: l[0], t: l[1], hr: l[2], hx: l[3], cad: l[4], up: l[5], dn: l[6], sl: l[7], best: l[8] })).filter(l => l.km > 0 && l.t > 0);
    const stat = (val, label) => val ? `<div class="stat"><b>${val}</b><span>${label}</span></div>` : '';
    const more = [
      ['Fréquence cardiaque max', r.hrMax && `${r.hrMax} bpm`], ['Dénivelé', (r.up || r.down) && `+${r.up || 0} m / −${r.down || 0} m`],
      ['Cadence moyenne', r.cad && `${r.cad} ppm${r.cadMax ? ` (max ${r.cadMax})` : ''}`], ['Longueur de foulée', r.stride && `${String(r.stride).replace('.', ',')} m`],
      ['Meilleure allure', r.best && `${E.fp(r.best)} /km`], ['Temps total (avec arrêts)', r.elapsed && clock(r.elapsed)], ['Calories', r.cal && `${r.cal} kcal`],
      ...(r.reps ? [['Fractions repérées automatiquement', `${GarminCSV.repsLabel(r.reps)} à ${E.fp(r.reps.pace)} /km`]] : []),
      ...(r.tempo ? [['Partie rapide repérée', E.tempoLabel(r.tempo)]] : []),
    ].filter(x => x[1]);
    return `<button class="back" data-a="runs">‹ Toutes les sorties</button>
      <section class="runhead z-${k.type}">
        <span class="zone">${k.planned ? `Prévu : ${esc(k.planned.title)}` : TYPES[k.type] || 'Sortie'}</span>
        <h1>${esc(runTitle(r))}</h1>
        ${ui.fixRun === r.id ? fixForm(r) : `<p class="meta"><button class="linkbtn" data-a="runFix" data-id="${esc(r.id)}">${r.kind || r.desc ? 'Modifier la correction' : 'Corriger la séance'}</button>${r.kind || r.desc ? ` · <button class="linkbtn" data-a="runFixReset" data-confirm="Confirmer" data-id="${esc(r.id)}">Revenir à la détection automatique</button>` : ''}</p>`}
        ${ui.editDate === r.id ? `<form id="rundate" class="pair" data-id="${esc(r.id)}"><input name="d" type="date" max="${today()}" value="${r.date}" required aria-label="Date de la sortie"><button class="btn primary small" type="submit">Enregistrer</button><button class="btn ghost small" type="button" data-a="runDateNo">Annuler</button></form>` : `<p class="meta">${fdate(r.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} <button class="linkbtn" data-a="runDate" data-id="${esc(r.id)}">Corriger la date</button></p>`}
      </section>
      <div class="stats">
        ${stat(`${km(r.distance / 1000)}<small> km</small>`, 'Distance')}
        ${stat(clock(r.time), 'Temps de course')}
        ${stat(`${E.fp(pace(r))}<small> /km</small>`, 'Allure moyenne')}
        ${stat(r.hr && `${r.hr}<small> bpm</small>`, 'FC moyenne')}
        ${stat(r.up && `${r.up}<small> m</small>`, 'Dénivelé +')}
        ${stat(r.cad && `${r.cad}<small> ppm</small>`, 'Cadence')}
      </div>
      ${v ? `<div class="result ${v.tone}"><p><b>Par rapport au programme :</b> ${fr(v.text)}</p></div>` : ''}
      ${laps.length >= 2 ? lapCharts(laps) : `<div class="panel"><p class="hint">Pas de détail tour par tour pour cette sortie. Sur Garmin Connect, ouvre l'activité, menu ⚙ → <b>Exporter en CSV</b>, puis importe ce fichier : les graphiques apparaîtront ici.</p></div>`}
      ${more.length ? `<h2>Détails</h2><div class="panel"><table class="tbl">${more.map(([a, b]) => `<tr><td>${a}</td><td>${esc(b)}</td></tr>`).join('')}</table></div>` : ''}
      <div class="actions">${ui.confirmDel ? `<button class="btn danger small" data-a="delRunYes" data-id="${esc(r.id)}">Oui, supprimer</button><button class="btn ghost small" data-a="delRunNo">Annuler</button>` : `<button class="btn ghost small danger-text" data-a="delRun" data-confirm="Confirmer : supprimer ?">Supprimer cette sortie</button>`}</div>`;
  }

  function fixForm(r) {
    const kind = r.kind || runKind(r).type;
    return `<form id="runfix" class="swap" data-id="${esc(r.id)}"><p class="lbl">Qu'as-tu vraiment fait ?</p>
      <select name="kind" aria-label="Type de séance">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <input name="desc" type="text" maxlength="80" value="${esc(r.desc || runTitle(r))}" placeholder="Ex. 800/1000/1200/1200/1000/800 m à 3:20" aria-label="Description de la séance">
      <div class="row"><button class="btn primary small" type="submit">Enregistrer</button><button class="btn ghost small" type="button" data-a="runFixNo">Annuler</button></div></form>`;
  }

  /* Graphiques tour par tour. Un graphique par mesure (jamais deux échelles sur un même graphique).
     Axe horizontal : distance cumulée, donc chaque barre est aussi large que son tour. */
  function lapCharts(laps) {
    const total = laps.reduce((a, l) => a + l.km, 0);
    const Wd = 340, L = 34, R = 6, Wp = Wd - L - R;
    const xs = []; let acc = 0;
    for (const l of laps) { xs.push(acc); acc += l.km; }
    const X = d => L + d / total * Wp;
    const sp = l => l.km / l.t * 3600; // km/h
    // fractions rapides : même règle que la détection à l'import
    const long = laps.filter(l => l.km >= 0.3), best = Math.min(...long.map(l => l.t / l.km));
    const fast = l => l.km >= 0.15 && l.t / l.km <= best * 1.12 && long.length >= 3;
    const anyFast = laps.some(fast);
    const tip = l => `Tour ${l.i} · ${l.km < 1 ? Math.round(l.km * 1000) + ' m' : km(l.km) + ' km'} en ${clock(l.t)} · ${E.fp(l.t / l.km)} /km${l.hr ? ` · FC ${l.hr}${l.hx ? ` (max ${l.hx})` : ''}` : ''}${l.cad ? ` · ${l.cad} ppm` : ''}`;
    const xTicks = () => { let s = ''; const step = total > 12 ? 2 : 1; for (let d = 0; d <= total + 1e-6; d += step) s += `<text x="${X(d)}" y="${H - 4}" class="ax" text-anchor="middle">${d}</text>`; return s; };

    // allure : barres de hauteur proportionnelle à la vitesse (plus haut = plus rapide), axe gradué en allure
    var H = 170, B = 18, T = 8;
    const maxSp = Math.max(...laps.map(sp)), minSp = Math.min(...laps.map(sp));
    const lo = Math.max(0, Math.floor((minSp - 1) / 2) * 2), hi = Math.ceil(maxSp + 0.5);
    const Y = v => H - B - (v - lo) / (hi - lo) * (H - B - T);
    let pc = '';
    let lastY = -99; for (const p of [3, 3.5, 4, 4.5, 5, 5.5, 6, 7, 8, 10, 12, 15]) { const v = 60 / p; if (v <= lo || v >= hi || Math.abs(Y(v) - lastY) < 16) continue; lastY = Y(v); pc += `<line x1="${L}" x2="${Wd - R}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${L - 4}" y="${Y(v) + 3}" class="ax" text-anchor="end">${E.fp(p * 60)}</text>`; }
    laps.forEach((l, i) => {
      const x = X(xs[i]) + 1, w = Math.max(1.5, X(xs[i] + l.km) - X(xs[i]) - 2), y = Y(sp(l));
      pc += `<path d="M${x},${Y(lo)} V${y + Math.min(3, w / 2)} q0,-${Math.min(3, w / 2)} ${Math.min(3, w / 2)},-${Math.min(3, w / 2)} H${x + w - Math.min(3, w / 2)} q${Math.min(3, w / 2)},0 ${Math.min(3, w / 2)},${Math.min(3, w / 2)} V${Y(lo)} Z" class="${fast(l) ? 'lapfast' : 'lapbar'}"/>`;
      pc += `<rect x="${X(xs[i])}" y="${T}" width="${Math.max(6, X(xs[i] + l.km) - X(xs[i]))}" height="${H - B - T}" class="hit" data-tip="${esc(tip(l))}"/>`;
    });
    pc += xTicks();
    const paceSvg = `<svg class="chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Allure par tour">${pc}</svg>`;

    // fréquence cardiaque moyenne par tour (marches), avec bandes de zones
    const withHr = laps.filter(l => l.hr);
    let hrSvg = '', zonesHtml = '';
    if (withHr.length >= 2) {
      H = 150;
      const hrMaxRef = Math.max(...S.runs.map(x => x.hrMax || 0), ...laps.map(l => l.hx || 0), ...laps.map(l => l.hr || 0));
      const hLo = Math.floor((Math.min(...withHr.map(l => l.hr)) - 8) / 10) * 10, hHi = Math.ceil((Math.max(...withHr.map(l => l.hr)) + 5) / 10) * 10;
      const Yh = v => H - B - (v - hLo) / (hHi - hLo) * (H - B - T);
      let s = '';
      for (let g = hLo; g <= hHi; g += 20) s += `<line x1="${L}" x2="${Wd - R}" y1="${Yh(g)}" y2="${Yh(g)}" class="grid"/><text x="${L - 4}" y="${Yh(g) + 3}" class="ax" text-anchor="end">${g}</text>`;
      let d = '';
      laps.forEach((l, i) => { if (!l.hr) return; const x0 = X(xs[i]), x1 = X(xs[i] + l.km); d += `${d ? 'L' : 'M'}${x0},${Yh(l.hr)} L${x1},${Yh(l.hr)} `; });
      s += `<path d="${d}" class="hrline"/>`;
      laps.forEach((l, i) => { s += `<rect x="${X(xs[i])}" y="${T}" width="${Math.max(6, X(xs[i] + l.km) - X(xs[i]))}" height="${H - B - T}" class="hit" data-tip="${esc(tip(l))}"/>`; });
      s += xTicks();
      hrSvg = `<svg class="chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Fréquence cardiaque moyenne par tour">${s}</svg>`;
      // temps passé par zone (d'après la FC moyenne de chaque tour)
      const Z = [[0, 0.6, 'Z1 récup'], [0.6, 0.7, 'Z2 endurance'], [0.7, 0.8, 'Z3 tempo'], [0.8, 0.9, 'Z4 seuil'], [0.9, 2, 'Z5 VMA']];
      const tz = Z.map(() => 0), tot = withHr.reduce((a, l) => a + l.t, 0);
      for (const l of withHr) { const f = l.hr / hrMaxRef; const zi = Z.findIndex(z => f >= z[0] && f < z[1]); tz[Math.max(0, zi)] += l.t; }
      zonesHtml = `<h3 class="ch">Temps par zone cardiaque</h3>
        <div class="zbar" role="img" aria-label="Répartition du temps par zone">${tz.map((x, i) => x ? `<i class="zb${i + 1}" style="flex:${x}" data-tip="${Z[i][2]} · ${clock(x)} (${Math.round(x / tot * 100)} %)"></i>` : '').join('')}</div>
        <div class="legend">${Z.map((z, i) => `<span><i class="zb${i + 1}"></i>${z[2]} · ${Math.round(tz[i] / tot * 100)} %</span>`).join('')}</div>
        <p class="hint">Zones calculées sur ta FC max relevée (${hrMaxRef} bpm), à partir de la FC moyenne de chaque tour.</p>`;
    }
    const rows = laps.map(l => `<tr class="${fast(l) ? 'fast' : ''}"><td>${l.i}</td><td>${l.km < 1 ? l.km.toFixed(2).replace('.', ',') : km(l.km)}</td><td>${clock(l.t)}</td><td>${E.fp(l.t / l.km)}</td><td>${l.hr || '–'}</td><td>${l.cad || '–'}</td></tr>`).join('');
    return `<h2>Tour par tour</h2>
      <div class="panel chartbox">
        <h3 class="ch">Allure par tour</h3>${paceSvg}
        <div class="legend">${anyFast ? '<span><i class="lapfast"></i>Fractions rapides</span><span><i class="lapbar"></i>Autres tours</span>' : ''}<span>Distance en km · touche une barre pour le détail</span></div>
        ${hrSvg ? `<h3 class="ch">Fréquence cardiaque</h3>${hrSvg}` : ''}
        ${zonesHtml}
        <div class="tip" hidden></div>
      </div>
      <div class="panel"><table class="laps"><thead><tr><th>Tour</th><th>km</th><th>Temps</th><th>Allure</th><th>FC</th><th>Cad.</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  // ---------- écran : Progrès ----------
  function viewProgress() {
    const t = today(), p = S.profile;
    const mon = E.mondayOf(t);
    const form = E.formAt(p, S.runs, E.addDays(t, 1));
    const pc = E.pacesFor(form.vdot, p.goalTime || null, D());
    const reg = E.regularity(p, S.runs, t, S.coveredUntil);
    const N = 10;
    const data = [];
    for (let i = N - 1; i >= 0; i--) {
      const m = E.addDays(mon, -7 * i);
      const plan = m >= p.start ? E.sumKm(E.planWeek(p, S.runs, m).sessions) : null;
      data.push({ m, a: E.weekKm(S.runs, m), plan, cur: i === 0 });
    }
    const max = Math.max(10, ...data.map(d => Math.max(d.a, d.plan || 0)));
    const nice = Math.ceil(max / 10) * 10;
    const Wd = 340, H = 150, L = 26, B = 20, bw = (Wd - L) / N;
    const y = v => H - B - v / nice * (H - B - 8);
    let svg = '';
    for (let g = 0; g <= nice; g += nice / 2) svg += `<line x1="${L}" x2="${Wd}" y1="${y(g)}" y2="${y(g)}" class="grid"/><text x="${L - 5}" y="${y(g) + 3}" class="ax" text-anchor="end">${g}</text>`;
    data.forEach((d, i) => {
      const x = L + i * bw + bw * 0.18, w = bw * 0.64;
      if (d.plan) svg += `<rect x="${x}" y="${y(d.plan)}" width="${w}" height="${y(0) - y(d.plan)}" rx="3" class="planbar"/>`;
      svg += `<rect x="${x + w * 0.2}" y="${y(d.a)}" width="${w * 0.6}" height="${Math.max(0, y(0) - y(d.a))}" rx="2" class="${d.cur ? 'curbar' : 'donebar'}"/>`;
      svg += `<rect x="${L + i * bw}" y="0" width="${bw}" height="${H - B}" class="hit" data-tip="Semaine du ${E.parse(d.m).getDate()}/${E.parse(d.m).getMonth() + 1} · ${km(d.a)} km courus${d.plan ? ` sur ${km(d.plan)} prévus` : ''}"/>`;
      svg += `<text x="${x + w / 2}" y="${H - 5}" class="ax" text-anchor="middle">${E.parse(d.m).getDate()}/${E.parse(d.m).getMonth() + 1}</text>`;
    });
    const avg = E.kmBetween(S.runs, E.addDays(t, -27), t) / 4;
    return `<h1>Progrès</h1>
      <div class="tiles">
        <div class="tile"><b>${form.measured ? E.fmtTime(E.predictTime(form.vdot, D() * 1000)) : '–'}</b><span>Chrono ${esc(LBL())} estimé aujourd'hui</span></div>
        <div class="tile"><b>${km(avg)} km</b><span>Importés par semaine, sur 4 semaines</span></div>
        <div class="tile"><b>${reg.rate === null ? '–' : Math.round(reg.rate * 100) + ' %'}</b><span>Séances faites, 4 dernières semaines${reg.planned ? ` (${reg.done}/${reg.planned})` : ''}</span></div>
        <div class="tile"><b>${reg.streak} sem.</b><span>D'affilée à 75 % du programme ou plus</span></div>
      </div>
      ${p.goalTime ? goalPanel(p, form, reg) : ''}
      ${form.measured ? forecastPanel(p, form, reg) : ''}
      <h2>Kilomètres par semaine</h2>
      <div class="panel chartbox"><svg class="chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Kilomètres prévus et courus sur les 10 dernières semaines">${svg}</svg>
        <div class="legend"><span><i class="planbar"></i>Prévu</span><span><i class="donebar"></i>Couru</span><span><i class="curbar"></i>Semaine en cours</span></div><div class="tip" hidden></div></div>
      <h2>Tes allures</h2>
      <div class="panel"><table class="tbl">
        <tr><td>Chill et sortie longue</td><td>${E.fp(pc.eFast)} – ${E.fp(pc.eSlow)} /km</td></tr>
        <tr><td>Seuil</td><td>${E.fp(pc.T)} /km</td></tr>
        <tr><td>Allure ${esc(LBL())} actuelle</td><td>${E.fp(pc.pR)} /km</td></tr>
        ${p.goalTime ? `<tr><td>Allure objectif</td><td>${E.fp(pc.pFinal)} /km${current().week.paces.pG > pc.pFinal + 0.5 ? `<br><small>en séance cette semaine : ${E.fp(current().week.paces.pG)} /km</small>` : ''}</td></tr>` : ''}
        <tr><td>Fractionné long (800 m)</td><td>${E.fp(pc.I)} /km</td></tr>
        <tr><td>Fractionné court (400 m)</td><td>${E.fp(pc.R)} /km</td></tr>
      </table><p class="hint">Indice de forme (VDOT) : ${form.vdot.toFixed(1).replace('.', ',')}${form.measured ? '' : ', valeur par défaut'}.</p></div>`;
  }

  /* Évolution de la forme (chrono estimé chaque semaine) et projection jusqu'à la course. */
  function forecastPanel(p, form, reg) {
    const t = today(), mon = E.mondayOf(t), Dm = D() * 1000;
    const from = E.addDays(mon, -7 * 11);
    const end = p.raceDate && p.raceDate > t ? E.mondayOf(p.raceDate) : E.addDays(mon, 7 * 12);
    const past = [], fut = [];
    for (let m = from; m <= mon; m = E.addDays(m, 7)) {
      const f = E.formAt(p, S.runs, E.addDays(m, 7) > t ? E.addDays(t, 1) : E.addDays(m, 7));
      if (f.measured) past.push({ m, s: E.predictTime(f.vdot, Dm), test: f.test && f.test.date >= m && f.test.date < E.addDays(m, 7) ? f.test : null });
    }
    if (!past.length) return '';
    for (let m = mon, w = 0; m <= end; m = E.addDays(m, 7), w++) fut.push({ m, s: E.predictTime(E.projectVdot(form.vdot, w, reg.rate), Dm) });
    const all = [...past, ...fut.slice(1)];
    const vals = [...all.map(x => x.s), ...(p.goalTime ? [p.goalTime] : [])];
    const lo = Math.min(...vals), hi = Math.max(...vals), padT = Math.max(5, (hi - lo) * 0.12);
    const Wd = 340, H = 170, L = 38, R = 8, B = 20, T = 10, n = all.length;
    const x = i => L + (n > 1 ? i / (n - 1) : 0.5) * (Wd - L - R);
    const y = s => T + (s - (lo - padT)) / ((hi + padT) - (lo - padT)) * (H - B - T); // plus rapide = plus haut
    let svg = '';
    const step = (hi - lo) > 240 ? 60 : (hi - lo) > 90 ? 30 : 15;
    for (let g = Math.ceil((lo - padT) / step) * step; g <= hi + padT; g += step) svg += `<line x1="${L}" x2="${Wd - R}" y1="${y(g)}" y2="${y(g)}" class="grid"/><text x="${L - 5}" y="${y(g) + 3}" class="ax" text-anchor="end">${clock(g)}</text>`;
    if (p.goalTime) svg += `<line x1="${L}" x2="${Wd - R}" y1="${y(p.goalTime)}" y2="${y(p.goalTime)}" class="goalline"/><text x="${Wd - R}" y="${y(p.goalTime) - 4}" class="ax strong" text-anchor="end">Objectif ${clock(p.goalTime)}</text>`;
    const pts = arr => arr.map(o => `${x(all.indexOf(o)).toFixed(1)},${y(o.s).toFixed(1)}`).join(' ');
    const futPts = [past[past.length - 1], ...fut.slice(1)];
    if (past.length > 1) svg += `<polyline points="${pts(past)}" class="fline"/>`;
    if (futPts.length > 1) svg += `<polyline points="${futPts.map((o, i) => `${x(i === 0 ? all.indexOf(o) : past.length - 1 + i).toFixed(1)},${y(o.s).toFixed(1)}`).join(' ')}" class="pline"/>`;
    past.forEach((o, i) => { if (o.test) svg += `<circle cx="${x(i)}" cy="${y(o.s)}" r="5" class="tdot"/>`; });
    const li = past.length - 1;
    svg += `<circle cx="${x(li)}" cy="${y(past[li].s)}" r="4.5" class="nowdot"/>`;
    const lastF = fut[fut.length - 1];
    svg += `<circle cx="${x(n - 1)}" cy="${y(lastF.s)}" r="4" class="enddot"/>`;
    const lab = m => `${E.parse(m).getDate()}/${E.parse(m).getMonth() + 1}`;
    [0, li, n - 1].filter((v, i, z) => z.indexOf(v) === i).forEach(i => { svg += `<text x="${x(i)}" y="${H - 5}" class="ax" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${i === li ? 'Aujourd\'hui' : lab(all[i].m)}</text>`; });
    const bw = (Wd - L - R) / Math.max(1, n - 1);
    all.forEach((o, i) => {
      const futur = i > li;
      svg += `<rect x="${x(i) - bw / 2}" y="0" width="${bw}" height="${H - B}" class="hit" data-tip="${futur ? 'Prévu' : 'Semaine'} du ${lab(o.m)} · ${E.fmtTime(o.s)}${o.test ? ` · test ${o.test.m / 1000} km en ${clock(o.test.t)}` : ''}"/>`;
    });
    const race = p.raceDate && p.raceDate > t;
    return `<h2>Prévision du chrono <span>${esc(LBL())}</span></h2>
      <div class="panel chartbox"><p class="fc-head">${race ? 'Le jour de ta course' : 'Dans 12 semaines'}, en gardant ta régularité : <b>${E.fmtTime(lastF.s)}</b>${p.goalTime ? ` (objectif ${E.fmtTime(p.goalTime)})` : ''}</p>
      <svg class="chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Chrono estimé chaque semaine et projection">${svg}</svg>
      <div class="legend"><span><i class="lg-f"></i>Forme estimée</span><span><i class="lg-p"></i>Projection</span>${p.goalTime ? '<span><i class="lg-g"></i>Objectif</span>' : ''}${past.some(o => o.test) ? '<span><i class="lg-t"></i>Test de forme</span>' : ''}</div><div class="tip" hidden></div>
      <p class="hint">Plus haut = plus rapide. La forme vient de tes sorties importées, de ton chrono de référence et des tests de forme (un toutes les 6 semaines). La projection suppose environ 0,2 point de forme gagné par semaine d'entraînement régulier, un peu moins si tu es déjà très rapide.</p></div>`;
  }

  /* Objectif contre forme : écart, chances estimées et délai réaliste (environ 0,8 point de VDOT par mois). */
  function goalPanel(p, form, reg) {
    const pred = E.predictTime(form.vdot, D() * 1000), vGoal = E.vdotFrom(D() * 1000, p.goalTime), diff = vGoal - form.vdot;
    const pct = Math.min(100, Math.max(4, (1 - (pred - p.goalTime) / p.goalTime / 0.15) * 100));
    const ch = form.measured ? E.chance(p, form.vdot, today(), reg) : null;
    let body;
    if (!form.measured) body = '<p>Indique ton chrono actuel dans Réglages pour te situer par rapport à l\'objectif.</p>';
    else if (diff <= 0) body = '<p><b>Objectif à ta portée.</b> Tes allures suivent maintenant ta forme, plus rapide que l\'objectif.</p>';
    else {
      const months = Math.max(1, Math.round(diff / 0.8));
      const weeksToRace = p.raceDate ? Math.floor(E.diffDays(today(), p.raceDate) / 7) : null;
      body = `<p>Encore <b>${E.fmtTime(pred - p.goalTime)}</b> à gagner : ton indice de forme doit passer de ${form.vdot.toFixed(1).replace('.', ',')} à ${vGoal.toFixed(1).replace('.', ',')}.</p>
        <p class="hint">Avec un entraînement régulier, compte environ ${months} mois${weeksToRace !== null && weeksToRace < months * 4.3 ? `. Ta course est dans ${weeksToRace} semaine${weeksToRace > 1 ? 's' : ''} : l'objectif y sera ambitieux, et le jour J la page te proposera une allure de départ tenable` : ''}.</p>`;
    }
    const chanceHtml = ch ? `<div class="chance"><b>${Math.round(ch.p * 100)} %</b><span>de chances d'y arriver ${ch.byRace ? 'le jour de ta course' : 'd\'ici 12 semaines'}, en gardant ta régularité actuelle. Chrono attendu : ${E.fmtTime(ch.expectedTime)}.</span></div>` : '';
    return `<div class="panel goalbox"><div class="goalrow"><span>Forme actuelle<b>${form.measured ? E.fmtTime(pred) : '–'}</b></span><span class="to">Objectif<b>${E.fmtTime(p.goalTime)}</b></span></div>
      <div class="gbar" aria-hidden="true"><i style="width:${form.measured ? pct : 0}%"></i></div>${body}${chanceHtml}</div>`;
  }

  // ---------- formulaire profil ----------
  function timeInputs(name, secs) {
    const m = secs ? Math.floor(secs / 60) : '', s = secs ? Math.round(secs % 60) : '';
    return `<div class="time"><input id="${name}M" name="${name}M" type="number" min="0" max="300" inputmode="numeric" placeholder="min" value="${m}" aria-label="minutes"><span>min</span><input id="${name}S" name="${name}S" type="number" min="0" max="59" inputmode="numeric" placeholder="s" value="${s}" aria-label="secondes"><span>s</span></div>`;
  }
  function profileForm(first) {
    const p = S.profile || { runDays: [1, 3, 6], longDay: 6, baseKm: 20, refDist: 5, distance: 5 };
    const dist = E.distOf(p);
    const dOpts = E.DISTANCES.map(d => `<option value="${d}" ${d === dist ? 'selected' : ''}>${E.DIST[d].label.replace(/^./, c => c.toUpperCase())}</option>`).join('');
    const rOpts = [[5, '5 km'], [10, '10 km'], [21.1, 'Semi'], [42.195, 'Marathon']].map(([v, l]) => `<option value="${v}" ${+p.refDist === v ? 'selected' : ''}>${l}</option>`).join('');
    const chips = E.DAYS.map((d, i) => `<label class="chipbox"><input type="checkbox" name="runDays" value="${i}" ${p.runDays.includes(i) ? 'checked' : ''}><span>${d.slice(0, 3)}</span></label>`).join('');
    const nSel = p.sessions ? Math.min(7, Math.max(2, p.sessions)) : Math.max(2, p.runDays.length);
    return `<form id="profile" class="form">
      <fieldset><legend>Ton objectif</legend>
        <label class="field"><span class="lbl">Distance préparée</span><select id="distance" name="distance">${dOpts}</select></label>
        <div class="field"><span class="lbl">Chrono visé (facultatif)</span>${timeInputs('goal', p.goalTime)}
          <small>C'est un minimum : il ne baisse jamais, même si une séance se passe mal. Si ta forme le dépasse, tes allures suivent ta forme.</small></div>
      </fieldset>
      <fieldset><legend>Ton niveau aujourd'hui</legend>
        <div class="field"><span class="lbl">Ton chrono actuel</span>
          <div class="pair"><select id="refDist" name="refDist" aria-label="Distance">${rOpts}</select>${timeInputs('ref', p.refTime)}</div>
          <label class="sublbl">Couru ou estimé le <input id="refDate" name="refDate" type="date" max="${today()}" value="${esc(p.refDate || '')}"></label>
          <small>Un chrono récent, ou ce que tu pourrais courir aujourd'hui. Tes allures d'entraînement partent de là, pour progresser vers l'objectif sans te blesser.</small>
          <label class="estimate"><input type="file" id="estfile"${accept('.csv', 'text/csv')} multiple><span>Estimer d'après des fichiers de séance Garmin</span></label>
          ${ui.estimate ? `<small class="estinfo">${esc(ui.estimate)}</small>` : '<small>Les fichiers servent seulement à remplir ce chrono : rien n\'est enregistré.</small>'}</div>
        <label class="field"><span class="lbl">Kilomètres par semaine en ce moment</span><input id="baseKm" name="baseKm" type="number" min="0" max="150" inputmode="numeric" value="${p.baseKm ?? 20}"><small>Sert à proposer tes premières distances et à doser les séances dures au début.</small></label>
      </fieldset>
      <fieldset><legend>Tes disponibilités</legend>
        <div class="field"><span class="lbl">Jours où tu peux courir</span><div class="chips">${chips}</div><small>Coche tous les jours possibles : le programme choisit parmi eux.</small></div>
        <label class="field"><span class="lbl">Séances par semaine</span><select id="sessions" name="sessions">${[2, 3, 4, 5, 6, 7].map(k => `<option value="${k}" ${k === nSel ? 'selected' : ''}>${k} séances</option>`).join('')}</select><small>Au plus le nombre de jours cochés. Les séances sont espacées au mieux ; 4 ou 5 pour viser un chrono ambitieux.</small></label>
        ${distFields(E.distances(p, 50), (p.exclude || []).includes('long'))}
        <label class="field"><span class="lbl">Jour de la sortie longue</span><select id="longDay" name="longDay">${E.DAYS.map((d, i) => `<option value="${i}" ${i === p.longDay ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        <details class="field prefs" ${Object.keys(p.prefDays || {}).length ? 'open' : ''}><summary class="lbl">Jours fixes (facultatif)</summary>
          <small>Un type de séance qui revient toujours le même jour, par exemple l'entraînement de ton club. Le programme y place une séance de ce type, et ce que tu y fais compte comme fait.</small>
          <div class="prefgrid">${E.DAYS.map((d, i) => `<label for="pref${i}">${d}</label><select id="pref${i}" name="pref${i}"><option value="">Pas de jour fixe</option>${E.PREFS.map(([k, l]) => `<option value="${k}" ${(p.prefDays || {})[i] === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`).join('')}</div>
          <small>Seuls les jours cochés comptent. Le jour de la sortie longue reste réservé à la sortie longue.</small></details>
      </fieldset>
      <fieldset><legend>Ta course ${first ? '(plus tard)' : ''}</legend>
        <small class="lead">Laisse vide tant que tu n'as pas choisi : le programme démarre quand même aujourd'hui.</small>
        <label class="field"><span class="lbl">Nom</span><input id="raceName" name="raceName" type="text" maxlength="60" placeholder="Ex. Semi de Strasbourg" value="${esc(p.raceName || '')}"></label>
        <label class="field"><span class="lbl">Date</span><input id="raceDate" name="raceDate" type="date" min="${today()}" value="${esc(p.raceDate || '')}"></label>
      </fieldset>
      ${first && syncable() ? `<fieldset><legend>Tes appareils</legend>
        <label class="checkline"><input type="checkbox" name="syncOn" value="1"><span><b>Retrouver ce programme sur mes autres appareils</b><small>Active la synchronisation : tu recevras un code à saisir sur ton ordinateur ou ton autre téléphone. Tes données sont chiffrées avant d’être envoyées, personne d’autre ne peut les lire.</small></span></label>
      </fieldset>` : ''}
      <div class="actions"><button class="btn primary" type="submit">${first ? 'Démarrer mon programme' : 'Enregistrer'}</button>${!first ? '<button class="btn ghost" type="button" data-a="cancelEdit">Annuler</button>' : ''}</div>
    </form>`;
  }

  function readProfile(form) {
    const f = new FormData(form);
    const secs = n => (+f.get(n + 'M') || 0) * 60 + (+f.get(n + 'S') || 0);
    const runDays = f.getAll('runDays').map(Number).sort((a, b) => a - b);
    if (runDays.length < 2) { toast('Choisis au moins 2 jours de course par semaine.'); return null; }
    let longDay = +f.get('longDay'); if (!runDays.includes(longDay)) longDay = runDays[runDays.length - 1];
    const refDist = +f.get('refDist'), refTime = secs('ref') || null, goalTime = secs('goal') || null;
    if (refTime && (refTime / refDist < 150 || refTime / refDist > 600)) { toast('Le chrono récent semble incohérent avec la distance.'); return null; }
    const distance = E.DIST[f.get('distance')] ? +f.get('distance') : 5;
    if (goalTime && (goalTime / distance < 150 || goalTime / distance > 600)) { toast(`Le chrono visé ne correspond pas à un ${E.DIST[distance].label} (entre ${E.fmtTime(150 * distance)} et ${E.fmtTime(600 * distance)}).`); return null; }
    const sessions = Math.max(2, Math.min(runDays.length, +f.get('sessions') || runDays.length));
    const prefDays = {};
    for (let i = 0; i < 7; i++) { const v = f.get('pref' + i); if (v && runDays.includes(i) && E.PREFS.some(x => x[0] === v)) prefDays[i] = v; }
    const chillKm = +f.get('chillKm'), longKm = f.has('longKm') ? +f.get('longKm') : (S.profile || {}).longKm;
    if (!(chillKm >= 3 && chillKm <= 25)) { toast('Sortie chill : entre 3 et 25 km.'); return null; }
    if (f.has('longKm') && !(longKm >= 5 && longKm <= 45)) { toast('Sortie longue : entre 5 et 45 km.'); return null; }
    const old = S.profile || {};
    const distChanged = chillKm !== old.chillKm || longKm !== old.longKm;
    return Object.assign({}, old, {
      exclude: [], chillKm, longKm, ...(distChanged ? { distSet: today() } : {}),
      v2From: old.v2From || (old.start ? E.addDays(E.mondayOf(today()), 7) : E.mondayOf(today())),
      cycleFrom: old.cycleFrom || (old.start ? E.addDays(E.mondayOf(today()), 7) : E.mondayOf(today())),
      distance,
      start: old.start || E.mondayOf(today()), runDays, sessions, prefDays, longDay, baseKm: f.get('baseKm') !== '' && f.get('baseKm') != null && +f.get('baseKm') >= 0 ? +f.get('baseKm') : (old.baseKm ?? 15), created: old.created || old.start || today(),
      refDist, refTime, refDate: refTime ? (f.get('refDate') || today()) : null,
      raceName: String(f.get('raceName') || '').trim(), raceDate: f.get('raceDate') || null, goalTime,
      marks: old.marks || {}, moves: old.moves || {},
    });
  }

  // ---------- écran : Réglages ----------
  function viewSettings() {
    if (ui.editing) return `<h1>Modifier le programme</h1>${profileForm(false)}`;
    const p = S.profile;
    const last = S.lastImport ? `Dernier import le ${fdate(S.lastImport.slice(0, 10), { day: 'numeric', month: 'long' })}` : 'Aucun import pour l\'instant';
    return `<h1>Réglages</h1>
      <h2>Importer tes séances</h2>
      <div class="panel">${importHelp()}<p class="hint">${last} · ${S.runs.filter(r => !r.manual).length} sorties enregistrées.</p></div>
      <h2>Ton programme</h2>
      <div class="panel"><table class="tbl">
        <tr><td>Distance</td><td>${esc(LBL())}</td></tr>
        <tr><td>Disponibilités</td><td>${p.runDays.map(d => E.DAYS[d].slice(0, 3)).join(', ')}</td></tr>
        <tr><td>Séances</td><td>${E.nSess(p)} par semaine</td></tr>
        ${Object.keys(p.prefDays || {}).length ? `<tr><td>Jours fixes</td><td>${Object.entries(p.prefDays).map(([d, t]) => `${E.DAYS[d]} : ${(E.PREFS.find(x => x[0] === t) || [, t])[1].toLowerCase()}`).join('<br>')}</td></tr>` : ''}
        <tr><td>Sortie chill</td><td>environ ${km(E.distances(p, current().week.vdot).chill)} km (repère)</td></tr>
        <tr><td>Sortie longue</td><td>${(p.exclude || []).includes('long') ? 'Exclue' : `environ ${km(E.distances(p, current().week.vdot).long)} km (repère), le ${E.DAYS[p.longDay].toLowerCase()}`}</td></tr>
        <tr><td>Course</td><td>${p.raceDate ? `${esc(p.raceName || LBL())}, ${fdate(p.raceDate, { day: 'numeric', month: 'long' })}` : 'Pas encore choisie'}</td></tr>
        ${p.goalTime ? `<tr><td>Objectif</td><td>${E.fmtTime(p.goalTime)}</td></tr>` : ''}
        <tr><td>Début</td><td>${fdate(p.start, { day: 'numeric', month: 'long' })}</td></tr>
      </table><div class="actions"><button class="btn" data-a="edit">Modifier</button></div></div>
      ${remindPanel()}
      ${backupPanel()}
      ${syncPanel()}
      <h2>Données</h2>
      <div class="panel"><p class="hint">${sc ? 'Ton programme est enregistré sur cet appareil et synchronisé, chiffré, avec tes autres appareils. Une sauvegarde de temps en temps reste une bonne idée.' : ui.mode === 'cloud' ? 'Ton programme est enregistré dans ton espace personnel sur claude.ai : tu le retrouves sur ton téléphone comme sur ton ordinateur. Chaque personne qui ouvre cette page a son propre programme, et personne d\'autre ne peut lire le tien, pas même la personne qui a partagé le lien.' : 'Ton programme est enregistré <b>uniquement sur cet appareil</b> : personne d’autre n’y a accès. Fais une sauvegarde de temps en temps, et avant de changer de téléphone.'}</p>
        <div class="actions"><button class="btn" data-a="exportData">Sauvegarder mes données</button>${restoreBtn()}</div>
        ${restorePanel()}
        <div class="actions">${ui.confirmReset ? '<button class="btn danger" data-a="resetYes">Oui, tout effacer</button><button class="btn ghost" data-a="resetNo">Annuler</button>' : '<button class="btn ghost danger-text" data-a="reset" data-confirm="Confirmer : tout effacer ?">Tout effacer</button>'}</div>
        ${ui.confirmReset ? `<p class="hint">Programme, sorties importées et validations seront supprimés${sc ? ', sur tous tes appareils synchronisés' : ''}. Impossible de revenir en arrière.</p>` : ''}</div>`;
  }

  const syncJoinForm = () => `<form id="syncjoin" class="syncjoin"><label class="field"><span class="lbl">J’ai déjà un code</span><input name="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX" maxlength="24"></label>${S.profile ? '<small>Le programme de ton autre appareil remplacera les réglages de celui-ci. Les sorties importées ici sont gardées.</small>' : ''}<div class="actions"><button class="btn ${S.profile ? 'ghost ' : ''}small" type="submit" ${ui.syncBusy ? 'disabled' : ''}>${ui.syncBusy ? 'Connexion…' : 'Relier cet appareil'}</button></div></form>`;
  function syncPanel() {
    if (!syncable()) return '';
    if (!sc) return `<h2 id="syncsec">Synchronisation</h2><div class="panel">
      ${ui.syncInfo ? `<p class="hint warn">${esc(ui.syncInfo)}</p>` : ''}
      <p class="hint">Retrouve le même programme sur ton téléphone et ton ordinateur. Tes données sont chiffrées sur l’appareil avec un code secret avant d’être envoyées : personne d’autre ne peut les lire, pas même la personne qui t’a partagé l’appli.</p>
      <div class="actions"><button class="btn" data-a="syncStart" ${ui.syncBusy ? 'disabled' : ''}>Activer la synchronisation</button></div>
      ${syncJoinForm()}</div>`;
    const at = sc.at ? new Date(sc.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : null;
    return `<h2 id="syncsec">Synchronisation</h2><div class="panel">
      <p><b>Active sur cet appareil.</b> ${ui.syncErr ? esc(ui.syncErr) : busy ? 'Synchronisation en cours…' : at ? `Dernière synchronisation à ${at}.` : 'Synchronisation en cours…'}</p>
      <p class="hint">Ton code : <b class="synccode">${ui.syncShow ? Sync.fmt(sc.code) : '••••-••••-••••-••••'}</b></p>
      <div class="actions"><button class="btn ghost small" data-a="syncShow">${ui.syncShow ? 'Masquer le code' : 'Afficher le code'}</button>${ui.syncShow && navigator.clipboard ? '<button class="btn ghost small" data-a="syncCopy">Copier</button>' : ''}</div>
      <p class="hint">Sur ton autre appareil : Réglages → Synchronisation → « J’ai déjà un code ». Garde ce code précieusement : il permet aussi de tout récupérer si tu perds ton téléphone.</p>
      <p class="hint">Tout se met à jour tout seul : à chaque modification, et dès que tu reviens sur l’appli sur un autre appareil.</p>
      <div class="actions"><button class="btn ghost small" data-a="syncStop">Désactiver sur cet appareil</button></div>
      ${ui.syncErase ? '<p class="hint">La copie en ligne sera supprimée. Tes autres appareils arrêteront de se synchroniser mais garderont leur programme.</p><div class="actions"><button class="btn danger small" data-a="syncEraseYes">Oui, supprimer</button><button class="btn ghost small" data-a="syncEraseNo">Annuler</button></div>' : '<div class="actions"><button class="btn ghost small danger-text" data-a="syncErase">Supprimer la copie en ligne</button></div>'}
    </div>`;
  }

  /* Liens vers Garmin Connect (site web) : liste des courses à pied, où se trouvent les exports CSV. */
  const GC_RUNS = 'https://connect.garmin.com/modern/activities?activityType=running';
  const gcLink = (label = 'Ouvrir Garmin Connect', cls = 'btn ghost small') => `<a class="${cls}" href="${GC_RUNS}" target="_blank" rel="noopener">${label} ↗</a>`;
  function importHelp() {
    return `<div class="gcbox"><div><b>1. Récupère le CSV sur Garmin Connect</b><small>Le lien ouvre tes courses à pied sur le site Garmin Connect, dans un nouvel onglet. Connecte-toi si besoin. Sur téléphone, l'application Garmin Connect n'exporte pas en CSV : ouvre le lien dans le navigateur et, si le bouton d'export n'apparaît pas, passe en « version pour ordinateur ».</small></div>${gcLink('Ouvrir mes courses sur Garmin Connect', 'btn primary small')}</div>
      <p class="lbl">Deux façons d'exporter :</p>
      <ol class="howto">
        <li><b>Plusieurs séances d'un coup (conseillé)</b> : <a href="https://connect.garmin.com/modern/activities" target="_blank" rel="noopener">Activités</a>, filtre « Course à pied », fais défiler jusqu'à la date voulue, puis <b>Exporter CSV</b> en haut à droite. Les dates sont incluses.</li>
        <li><b>Une séance à la fois</b> : ouvre l'activité, menu ⚙ → <b>Exporter en CSV</b>. Ce fichier détaille tes fractions mais ne contient pas la date : la page te la demandera.</li>
      </ol>
      <p class="lbl">2. Importe le fichier ici</p>
      <label class="drop" id="drop"><input type="file" id="csvfile"${accept('.csv', 'text/csv')} multiple><b>Choisir un ou plusieurs fichiers CSV</b><span>ou glisse-les ici</span></label>
      ${ui.pending.length ? pendingForm() : ''}
      ${ui.importInfo ? `<p class="importinfo">${esc(ui.importInfo)}</p>` : ''}`;
  }

  const lapLabel = r => `${km(r.distance / 1000)} km en ${E.fmtTime(r.time).replace(/ \d+$/, '')}${r.reps ? ` · ${GarminCSV.repsLabel(r.reps)} à ${E.fp(r.reps.pace)} /km` : ''}`;
  function pendingForm() {
    const cands = S.profile ? candidates() : [];
    return `<form id="lapdates" class="pending">
      <p class="lbl">Quel jour as-tu couru ${ui.pending.length > 1 ? 'ces séances' : 'cette séance'} ?</p>
      ${ui.pending.length > 1 ? '<small class="hint">Classées de la plus ancienne à la plus récente, d\'après leur numéro Garmin.</small>' : ''}
      ${ui.pending.map((r, i) => `<label class="field"><span>${esc(lapLabel(r))}<small class="hint"> · ${esc(r.file)}</small></span>
        <input id="lapdate${i}" name="d${i}" type="date" max="${today()}" value="${esc(r.date || '')}" required></label>
        ${cands.length ? `<div class="chips pick"><small class="hint">Séances sans sortie :</small>${cands.map(c => `<button type="button" class="chip${r.date === c.date ? ' acc' : ''}" data-a="pickDate" data-id="${i}|${c.date}">${esc(dshort(c.date))} · ${fr(c.title)}</button>`).join('')}</div>` : ''}`).join('')}
      <div class="actions"><button class="btn primary" type="submit">Ajouter ${ui.pending.length > 1 ? 'ces séances' : 'cette séance'}</button><button class="btn ghost" type="button" data-a="dropPending" data-confirm="Confirmer l’annulation">Annuler</button></div>
    </form>`;
  }

  // ---------- import ----------
  const sameRun = (a, b) => a.date === b.date && Math.abs(a.distance - b.distance) <= 0.03 * Math.max(a.distance, b.distance);
  /* Ajoute des sorties : une sortie déjà connue n'est pas dupliquée, et la version la plus détaillée
     (fichier de circuits, avec les fractions) est gardée. Les validations manuelles du même jour sont remplacées. */
  function merge(incoming) {
    const days = new Set(incoming.map(r => r.date));
    let fresh = 0;
    let runs = S.runs.filter(r => !(r.manual && days.has(r.date)));
    for (const n of incoming) {
      const old = runs.find(r => !r.manual && (r.id === n.id || sameRun(r, n)));
      if (!old) { runs.push({ ...n, imp: Date.now() }); fresh++; if (S.gone) delete S.gone[n.id]; continue; }
      if ((n.laps && !old.laps) || (n.reps && !old.reps)) runs = runs.filter(r => r !== old).concat({ ...old, ...n, id: old.id, name: old.name && old.name !== 'Course' ? old.name : n.name });
    }
    S.runs = runs.sort((a, b) => a.date < b.date ? -1 : 1);
    const marks = (S.profile && S.profile.marks) || {};
    for (const d of days) delete marks[d];
    const ul = (S.profile && S.profile.unlink) || {};
    for (const d of days) delete ul[d];
    S.lastImport = new Date().toISOString();
    return fresh;
  }
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;

  async function importFiles(files) {
    files = [...(files || [])];
    if (!files.length) return;
    const lists = [], laps = [], errors = [];
    let skipped = 0;
    for (const f of files) {
      if (/\.(fit|gpx|tcx|zip|kml)$/i.test(f.name)) { errors.push(`${f.name} : ce n'est pas un fichier CSV. Sur Garmin Connect, ouvre la séance, menu ⚙ → Exporter en CSV.`); continue; }
      try {
        const res = GarminCSV.parse(await f.text());
        if (res.kind === 'laps') laps.push({ ...res.run, file: f.name, order: +(f.name.match(/\d{6,}/) || [0])[0] });
        else { lists.push(...res.runs); skipped += res.skipped; }
      } catch (e) { errors.push(`${f.name} : ${e.message}`); }
    }
    const msg = [];
    if (lists.length) {
      const fresh = merge(lists);
      S.coveredUntil = [S.coveredUntil, E.addDays(today(), -1)].filter(Boolean).sort().pop();
      msg.push(`${plural(lists.length, 'sortie')} lue${lists.length > 1 ? 's' : ''}, dont ${plural(fresh, 'nouvelle')}.${skipped ? ` ${plural(skipped, 'autre activité')} ignorée${skipped > 1 ? 's' : ''} (vélo, marche…).` : ''}`);
      await save();
    }
    if (laps.length) {
      ui.pending = ui.pending.concat(laps).sort((a, b) => a.order - b.order);
      const x = laps.length > 1 ? 's' : '';
      msg.push(`${laps.length} séance${x} détaillée${x} en attente : indique la date ci-dessus.`);
    }
    msg.push(...errors);
    ui.importInfo = msg.join(' ') || null;
    if (S.profile && !ui.editing) ui.tab = 'settings';
    render();
    if (laps.length) { const el = $('#lapdates'); if (el) el.scrollIntoView({ block: 'center' }); }
    else if (lists.length) toast('Import réussi. Le programme est à jour.');
    else if (errors.length) toast(errors[0]);
  }

  /* Estime le chrono 5 km actuel à partir de fichiers Garmin, sans rien enregistrer :
     seul le champ « chrono actuel » du formulaire est rempli. */
  async function estimateFrom(files) {
    files = [...(files || [])];
    const runs = [];
    for (const f of files) {
      if (/\.(fit|gpx|tcx|zip|kml)$/i.test(f.name)) continue; // pas un CSV
      try {
        const res = GarminCSV.parse(await f.text());
        if (res.kind === 'laps') runs.push({ ...res.run, date: today() });
        else runs.push(...res.runs);
      } catch (e) { /* fichier ignoré */ }
    }
    const form = E.formAt({}, runs, E.addDays(today(), 1));
    const box = $('#profile');
    if (!form.measured || !box) { ui.estimate = 'Pas assez d\'informations dans ces fichiers pour estimer ton niveau.'; }
    else {
      const t = Math.round(E.predictTime(form.vdot, 5000));
      box.refDist.value = '5'; box.refM.value = Math.floor(t / 60); box.refS.value = t % 60; box.refDate.value = today();
      const reps = runs.filter(r => r.reps).length;
      ui.estimate = `Estimé à ${E.fmtTime(t)} d'après ${runs.length} séance${runs.length > 1 ? 's' : ''}${reps ? `, dont ${reps} de fractionné` : ''}. Tu peux corriger le chrono si tu le juges trop optimiste ou trop prudent.`;
    }
    const info = box && box.querySelector('.estinfo, .estimate + small');
    if (info) { info.textContent = ui.estimate; info.className = 'estinfo'; }
  }

  async function confirmPending(form) {
    const f = new FormData(form);
    const dates = ui.pending.map((_, i) => f.get('d' + i));
    if (dates.some(d => !d)) { toast('Indique une date pour chaque séance.'); return; }
    const runs = ui.pending.map((r, i) => {
      const { file, order, ...rest } = r;
      return { ...rest, id: 'c' + (order || Math.round(Math.random() * 1e9)), date: dates[i],
        name: r.reps ? `Fractionné ${GarminCSV.repsLabel(r.reps)}` : 'Course' };
    });
    const fresh = merge(runs);
    ui.pending = [];
    ui.importInfo = `${plural(runs.length, 'séance')} ajoutée${runs.length > 1 ? 's' : ''}${fresh < runs.length ? ` (${runs.length - fresh} déjà connue${runs.length - fresh > 1 ? 's' : ''}, complétée${runs.length - fresh > 1 ? 's' : ''} avec le détail des fractions)` : ''}.`;
    await save(); render();
    toast('Séances ajoutées. Le programme est à jour.');
  }

  // ---------- rendu ----------
  /* Page claude.ai : l'appli a déménagé. On propose de sauvegarder le programme pour le restaurer dans l'appli. */
  const APP_URL = 'https://prepa-course.pages.dev/';
  /* Ancienne adresse (github.io) : même appli, mais on invite à passer sur la nouvelle adresse. */
  const OLD_HOST = /github.io$/.test(location.hostname);
  const movedBanner = () => OLD_HOST ? `<div class="panel moved"><p><b>L’appli a changé d’adresse : <a href="${APP_URL}">prepa-course.pages.dev</a></b>. ${S.profile ? 'Sauvegarde ton programme ici, puis ouvre la nouvelle adresse, installe-la sur ton écran d’accueil et choisis « Restaurer une sauvegarde » : tu retrouves tout. Tu pourras ensuite supprimer l’ancienne icône.' : 'Ouvre la nouvelle adresse et installe-la sur ton écran d’accueil.'}</p>
      <div class="actions">${S.profile ? '<button class="btn primary small" data-a="exportData">Sauvegarder mes données</button>' : ''}<a class="btn ${S.profile ? 'ghost' : 'primary'} small" href="${APP_URL}" target="_blank" rel="noopener">Ouvrir la nouvelle adresse ↗</a></div></div>` : ui.mode !== 'cloud' ? '' : `<div class="panel moved"><p><b>Prépa course est maintenant une appli à installer sur ton téléphone.</b> ${S.profile ? 'Sauvegarde ton programme ici, puis ouvre l’appli et choisis « Restaurer une sauvegarde » : tu retrouves tout (réglages, sorties, tests, ressentis).' : 'Crée ton programme directement dans l’appli.'}</p>
      <div class="actions">${S.profile ? '<button class="btn primary small" data-a="exportData">Sauvegarder mes données</button>' : ''}<a class="btn ${S.profile ? 'ghost' : 'primary'} small" href="${APP_URL}" target="_blank" rel="noopener">Ouvrir l’appli ↗</a></div></div>`;

  const TABS = [['today', 'Aujourd\'hui', '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'],
    ['plan', 'Programme', '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>'],
    ['runs', 'Sorties', '<path d="M3 17l5-6 4 4 4-7 5 9"/>'],
    ['progress', 'Progrès', '<path d="M5 20V11M12 20V5M19 20v-6"/>']];
  const GEAR = '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>';

  /* Le formulaire de profil est redessiné à chaque rendu (import Garmin, estimation…) : on garde ce qui a été saisi. */
  function snapForm() {
    const f = $('#profile'); if (!f) return null;
    return { open: [...f.querySelectorAll('details')].map(d => d.open),
      els: [...f.elements].filter(el => el.name && el.type !== 'file').map(el => [el.name, el.type, el.value, el.checked]) };
  }
  function restoreForm(k) {
    const f = $('#profile'); if (!f || !k) return;
    f.querySelectorAll('details').forEach((d, i) => { if (k.open[i] !== undefined) d.open = k.open[i]; });
    const box = new Set(k.els.filter(e => e[1] === 'checkbox' || e[1] === 'radio').map(e => e[0]));
    [...f.elements].forEach(el => {
      if (!el.name || el.type === 'file') return;
      if (el.type === 'checkbox' || el.type === 'radio') { if (box.has(el.name)) { const m = k.els.find(e => e[0] === el.name && e[2] === el.value); el.checked = !!(m && m[3]); } return; }
      const m = k.els.find(e => e[0] === el.name && e[1] !== 'checkbox' && e[1] !== 'radio'); if (m) el.value = m[2];
    });
  }

  function render() {
    // programmes existants : la version 2 du moteur (jours et séances qui varient) s'applique à partir de la semaine
    // suivante, pour ne pas changer la semaine en cours ni réécrire l'historique
    if (S && S.profile && !S.profile.v2From) { S.profile.v2From = E.addDays(E.mondayOf(today()), 7); save(); }
    // cycles de 8 semaines sans course : à partir du lundi suivant (la semaine en cours ne change pas)
    if (S && S.profile && !S.profile.cycleFrom) { S.profile.cycleFrom = E.addDays(E.mondayOf(today()), 7); save(); }
    // profil tout juste créé (dans la semaine précédant v2From) : pas d'historique à préserver, la version 2 s'applique dès le début
    if (S && S.profile && S.profile.v2From && S.profile.created && S.profile.v2From > S.profile.start && S.profile.created >= E.addDays(S.profile.v2From, -7)) { S.profile.v2From = S.profile.start; save(); }
    if (S && S.profile && (S.profile.exclude || []).length) { S.profile.exclude = []; save(); } // « Séances que tu ne veux pas faire » retiré
    if (S && S.profile && 'longQ' in S.profile) { delete S.profile.longQ; save(); } // ancienne option « seuil dans la sortie longue », retirée
    const kept = snapForm();
    renderView();
    restoreForm(kept);
    bindFiles();
  }
  /* Choix de fichier : écouté directement sur chaque bouton. Sur téléphone, le sélecteur met l'appli en arrière-plan ;
     au retour, la page est redessinée (visibilitychange, synchro) et le bouton d'origine n'est plus dans la page :
     un écouteur posé sur le document ne recevrait plus l'événement, celui du bouton si. */
  function fileChosen(e) {
    const el = e.target, files = [...(el.files || [])];
    el.value = '';
    if (!files.length) return;
    if (el.id === 'estfile') estimateFrom(files);
    else if (el.id === 'csvfile') importFiles(files);
    else if (el.id === 'restorefile') readBackup(files[0]);
  }
  function bindFiles() { document.querySelectorAll('input[type=file]').forEach(i => { i.onchange = fileChosen; }); }
  function renderView() {
    const app = $('#app');
    if (ui.loading) { app.innerHTML = `<div class="wrap"><div class="topbar">${brand()}</div><p class="hint loading">Chargement de ton programme…</p></div>`; return; }
    if (!S.profile) {
      app.innerHTML = `<div class="wrap">
        <div class="topbar">${brand()}</div>
        ${ui.note ? `<div class="banner bad"><span>${esc(ui.note)}</span></div>` : ''}
        ${movedBanner()}
        <section class="intro"><h1>Ton programme de course commence aujourd'hui</h1>
          <p>Choisis ta distance (5 km, 10 km, semi ou marathon), ton objectif et tes disponibilités. Le programme démarre tout de suite et s'ajuste chaque fois que tu importes tes séances Garmin. La date de course s'ajoute quand tu l'as choisie.</p></section>
        <div class="panel restorebox"><p><b>Tu as déjà un programme ?</b> Reprends-le avec ton fichier de sauvegarde${syncable() ? ', ou avec ton code de récupération ou de synchronisation' : ''}.</p><div class="actions">${restoreBtn('Restaurer une sauvegarde', 'btn ghost small')}</div>${syncable() ? syncJoinForm() : ''}</div>
        ${profileForm(true)}
        <h2>Tes séances Garmin (conseillé)</h2>
        <div class="panel">${importHelp()}<p class="hint">Importer d'abord 2 ou 3 mois de sorties permet de partir de ton vrai niveau.</p></div>
      </div>`;
      return;
    }
    const view = { today: viewToday, plan: viewPlan, runs: viewRuns, progress: viewProgress, settings: viewSettings }[ui.tab] || viewToday;
    app.innerHTML = `<div class="wrap">
      <div class="topbar">${brand()}<div class="tright"><button class="btn small" data-a="import">Importer</button><button class="iconbtn${ui.tab === 'settings' ? ' on' : ''}" data-a="tab" data-id="settings" aria-label="Réglages"><svg viewBox="0 0 24 24" aria-hidden="true">${GEAR}</svg></button></div></div>
      ${ui.note ? `<div class="banner bad"><span>${esc(ui.note)}</span></div>` : ''}
      ${movedBanner()}
      ${view()}
    </div>
    <div class="tipfloat" hidden></div>
    <nav class="tabs" aria-label="Sections"><div>${TABS.map(([k, l, d]) => `<button class="${ui.tab === k ? 'on' : ''}" data-a="tab" data-id="${k}" ${ui.tab === k ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>${l}</button>`).join('')}</div></nav>`;
  }

  // ---------- événements ----------
  const findSession = id => {
    const { week, tr } = current();
    const s = tr.sessions.find(x => x.id === id) || week.sessions.find(x => x.id === id);
    if (s || !/^\d{4}-\d\d-\d\d$/.test(id || '')) return s;
    return E.planWeek(S.profile, S.runs, E.mondayOf(id)).sessions.find(x => x.id === id); // semaine passée : l'identifiant est la date
  };
  const actions = {
    tab(id) { ui.swapFor = null; ui.pauseForm = false; ui.tab = id; ui.editing = false; ui.confirmReset = false; ui.run = null; ui.confirmDel = false; render(); scrollTo(0, 0); },
    run(id) { ui.tab = 'runs'; ui.editDate = null; ui.fixRun = null; ui.run = id; ui.confirmDel = false; render(); scrollTo(0, 0); },
    runs() { ui.run = null; ui.confirmDel = false; render(); },
    delRun() { ui.confirmDel = true; render(); },
    delRunNo() { ui.confirmDel = false; render(); },
    runDate(id) { ui.editDate = id; render(); },
    runFix(id) { ui.fixRun = id; render(); },
    runFixNo() { ui.fixRun = null; render(); },
    runFixReset(id) { const r = S.runs.find(x => x.id === id); if (r) { delete r.kind; delete r.desc; refreshRuns(); } save(); render(); },
    runDateNo() { ui.editDate = null; render(); },
    async delRunYes(id) { const del = S.runs.find(r => r.id === id); if (del && !del.manual) S.gone = Object.assign(S.gone || {}, { [id]: Date.now() }); S.runs = S.runs.filter(r => r.id !== id); ui.run = null; ui.confirmDel = false; await save(); render(); toast('Sortie supprimée.'); },
    toggle(id) { ui.open[id] = !ui.open[id]; render(); },
    swapOpen(id) { ui.swapFor = id; render(); },
    swapCancel() { ui.swapFor = null; render(); },
    unswap(id) { if (S.profile.swaps) delete S.profile.swaps[id]; save(); render(); },
    off(d) { S.profile.off = Object.assign(S.profile.off || {}, { [d]: true }); save(); render(); toast('Jour retiré : la semaine est recalculée sans lui.'); },
    unoff(d) { if (S.profile.off) delete S.profile.off[d]; save(); render(); },
    feel(v) {
      const [d, r, h] = v.split('|'); const f = S.profile.feel = S.profile.feel || {};
      const cur = f[d] || {};
      f[d] = { ...cur, r: cur.r === +r ? null : +r, hard: h === '1' };
      if (!f[d].r && !f[d].pain) delete f[d];
      save(); render();
    },
    pain(v) {
      const [d, h] = v.split('|'); const f = S.profile.feel = S.profile.feel || {};
      f[d] = { ...(f[d] || {}), pain: !(f[d] && f[d].pain), hard: h === '1' };
      if (!f[d].r && !f[d].pain) delete f[d];
      save(); render();
      if (f[d] && f[d].pain) toast('Noté : la semaine prochaine sera allégée.');
    },
    pauseForm() { ui.pauseForm = true; render(); },
    pauseCancel() { ui.pauseForm = false; render(); },
    delPause(from) { S.profile.pauses = (S.profile.pauses || []).filter(x => x.from !== from); save(); render(); },
    resume() {
      const t = today(), y = E.addDays(t, -1);
      S.profile.pauses = (S.profile.pauses || []).map(x => E.inPause({ pauses: [x] }, t) ? { ...x, to: y } : x).filter(x => !x.to || x.to >= x.from);
      save(); render(); toast('Bon retour ! La reprise est progressive.');
    },
    import() {
      if (S.profile) { ui.tab = 'settings'; ui.editing = false; render(); }
      const f = $('#csvfile'); if (f) f.click();
    },
    done(id) {
      const s = findSession(id); if (!s) return;
      S.runs = S.runs.filter(r => r.id !== 'm' + id);
      S.runs.push({ id: 'm' + id, manual: true, date: s.date, name: s.title, distance: Math.round(s.km * 1000), time: Math.round(s.km * (s.pace[0] + s.pace[1]) / 2) });
      if (S.profile.marks) delete S.profile.marks[id];
      save(); render(); toast('Séance validée.');
    },
    skip(id) { S.profile.marks = Object.assign(S.profile.marks || {}, { [id]: 'missed' }); save(); render(); },
    unlink(id) { S.profile.unlink = Object.assign(S.profile.unlink || {}, { [id]: true }); S.runs = S.runs.filter(r => r.id !== 'm' + id); save(); render(); toast('Sortie détachée : la séance n\'est plus comptée comme faite.'); },
    relink(id) { if (S.profile.unlink) delete S.profile.unlink[id]; save(); render(); },
    unmark(id) { S.runs = S.runs.filter(r => r.id !== 'm' + id); if (S.profile.marks) delete S.profile.marks[id]; save(); render(); },
    distForm() { ui.distForm = true; render(); },
    distGo() { ui.tab = 'plan'; ui.distForm = true; render(); scrollTo(0, 0); },
    distNo() { ui.distForm = false; render(); },
    suggYes(id) {
      const [k, v] = id.split(':'); if (!['chill', 'long'].includes(k) || !(+v > 0)) return;
      const d = E.distances(S.profile, current().week.vdot);
      Object.assign(S.profile, { chillKm: d.chill, longKm: d.long, [k + 'Km']: +v, distSet: today() });
      save(); render(); toast(`${k === 'long' ? 'Sortie longue' : 'Sortie chill'} : ${km(+v)} km.`);
    },
    suggNo(k) { S.profile.sugg = Object.assign(S.profile.sugg || {}, { [E.mondayOf(today()) + ':' + k]: 'no' }); save(); render(); },
    testEdit(id) { ui.testEdit = id; render(); },
    testEditNo() { ui.testEdit = null; render(); },
    testDel(id) { if (S.profile.tests) delete S.profile.tests[id]; ui.testEdit = null; save(); render(); toast('Chrono supprimé.'); },
    edit() { ui.editing = true; render(); scrollTo(0, 0); },
    cancelEdit() { ui.editing = false; render(); },
    bkShow() { ui.bkShow = !ui.bkShow; render(); },
    pushOn() { pushOn(); },
    pushOff() { pushOff(); },
    async pushTest() {
      try {
        const sub = await (await swReg()).pushManager.getSubscription(); if (!sub) throw new Error('sub');
        await pushUpload(true);
        const r = await fetch(PAPI + '?test', { method: 'POST', headers: JSONH, body: JSON.stringify({ sub: sub.toJSON() }) });
        toast(r.ok ? 'Notification d’essai envoyée.' : 'Envoi impossible : désactive puis réactive les rappels.');
      } catch { toast('Envoi impossible pour l’instant.'); }
    },
    extrasToggle() { S.profile.extras = S.profile.extras === false; save(); render(); },
    async bkCopy() { try { await navigator.clipboard.writeText(Sync.fmt(bk.code)); toast('Code copié.'); } catch { toast('Copie impossible : recopie le code à la main.'); } },
    bkNow() { backupNow(true); },
    bkNoted() { if (bk) { bk.noted = true; saveBk(); } render(); },
    async bkOff() {
      try {
        if (bk && bk.code && bk.ver > 0) { const { id } = await Sync.keys(bk.code); const r = await fetch(API + '?id=' + id, { method: 'DELETE' }); if (!r.ok) throw new Error('backup ' + r.status); }
        bk = { off: 'user' }; saveBk(); toast('Sauvegarde automatique désactivée, copie en ligne supprimée.');
      } catch { toast('Suppression impossible pour l’instant. Vérifie ta connexion.'); }
      render();
    },
    bkOn() { bk = null; saveBk(); backupNow(true); },
    weekMode(v) {
      const [m, k] = v.split('|'); if (!['light', 'normal', 'hard'].includes(k)) return;
      S.profile.weekMode = Object.assign(S.profile.weekMode || {}, { [m]: k });
      save(); render();
      toast(k === 'light' ? 'Semaine allégée.' : k === 'hard' ? 'Semaine soutenue : un peu plus de volume, et une séance dure de plus si possible.' : 'Semaine normale. L\'allègement est reproposé la semaine suivante.');
    },
    history() { ui.tab = 'plan'; ui.editing = false; render(); const el = $('#past'); if (el) el.scrollIntoView({ block: 'start' }); },
    pastMore() { ui.pastN = (ui.pastN || 2) + 1; render(); },
    pickDate(v) {
      const [i, d] = v.split('|');
      ui.pending.forEach((r, j) => { const el = $('#lapdate' + j); if (el && el.value) r.date = el.value; });
      if (ui.pending[+i]) ui.pending[+i].date = d;
      render();
    },
    dropPending() { ui.pending = []; ui.importInfo = null; render(); },
    reset() { ui.confirmReset = true; render(); },
    syncStart() { syncStart(); },
    syncShow() { ui.syncShow = !ui.syncShow; render(); },
    async syncCopy() { try { await navigator.clipboard.writeText(Sync.fmt(sc.code)); toast('Code copié.'); } catch { toast('Copie impossible : recopie le code à la main.'); } },
    syncStop() { syncOff(); render(); toast('Synchronisation désactivée sur cet appareil. Ton programme y reste.'); },
    syncErase() { ui.syncErase = true; render(); },
    syncEraseNo() { ui.syncErase = false; render(); },
    syncEraseYes() { ui.syncErase = false; syncErase(); },
    resetNo() { ui.confirmReset = false; render(); },
    exportData() { exportData(); },
    restoreYes() { applyRestore(); },
    restoreNo() { ui.restore = null; render(); },
    async resetYes() { S = blank(); ui.confirmReset = false; ui.tab = 'today'; ui.importInfo = null; ui.pending = []; await save(); render(); toast('Tout est effacé.'); },
  };
  /* Boutons sensibles : un premier appui arme le bouton (« Confirmer … »), un second dans les 4 s exécute. */
  let armed = null;
  const disarm = () => { if (!armed) return; const b = armed; armed = null; clearTimeout(b._t); if (b.isConnected) { b.innerHTML = b._label; b.classList.remove('armed'); } };
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-a]');
    if (armed && el !== armed) disarm();
    if (!el) return;
    const fn = actions[el.dataset.a]; if (!fn) return;
    e.preventDefault();
    if (el.dataset.confirm && armed !== el) {
      armed = el; el._label = el.innerHTML; el.textContent = el.dataset.confirm; el.classList.add('armed');
      el._t = setTimeout(disarm, 4000);
      return;
    }
    if (armed === el) { clearTimeout(el._t); armed = null; }
    fn(el.dataset.id);
  });
  bindFiles(); // boutons déjà affichés (les suivants sont reliés à chaque rendu)
  document.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id === 'lapdates') { confirmPending(e.target); return; }
    if (e.target.id === 'syncjoin') { syncJoin(new FormData(e.target).get('code')); return; }
    if (e.target.id === 'runfix') {
      const fd = new FormData(e.target), r = S.runs.find(x => x.id === e.target.dataset.id);
      if (!r || !KINDS[fd.get('kind')]) return;
      r.kind = fd.get('kind'); r.desc = String(fd.get('desc') || '').trim().slice(0, 80) || KINDS[r.kind];
      ui.fixRun = null; save(); render(); toast('Séance corrigée.');
      return;
    }
    if (e.target.id === 'testform') {
      const fd = new FormData(e.target), m = +e.target.dataset.m, d = e.target.dataset.id;
      const t = (+fd.get('ttM') || 0) * 60 + (+fd.get('ttS') || 0);
      if (!(m > 0) || !t || t / (m / 1000) < 150 || t / (m / 1000) > 600) { toast('Chrono incohérent avec la distance.'); return; }
      S.profile.tests = Object.assign(S.profile.tests || {}, { [d]: { m, t } });
      ui.testEdit = null; save(); render();
      toast(`Chrono enregistré : ${LBL()} estimé en ${E.fmtTime(E.predictTime(E.vdotFrom(m, t), D() * 1000))}.`);
      return;
    }
    if (e.target.id === 'distform') {
      const fd = new FormData(e.target), c = +fd.get('chillKm'), l = fd.has('longKm') ? +fd.get('longKm') : S.profile.longKm;
      if (!(c >= 3 && c <= 25) || (fd.has('longKm') && !(l >= 5 && l <= 45))) { toast('Chill : 3 à 25 km · longue : 5 à 45 km.'); return; }
      const d = E.distances(S.profile, current().week.vdot);
      Object.assign(S.profile, { chillKm: c, longKm: l || d.long, distSet: today() });
      ui.distForm = false; save(); render(); toast('Distances enregistrées. Le programme est recalculé.');
      return;
    }
    if (e.target.id === 'rundate') {
      const d = new FormData(e.target).get('d'), r = S.runs.find(x => x.id === e.target.dataset.id);
      if (!r || !d || d > today()) { toast('Date invalide.'); return; }
      r.date = d; S.runs.sort((x, y) => x.date < y.date ? -1 : 1);
      ui.editDate = null; save(); render(); toast('Date corrigée. Le programme est recalculé.');
      return;
    }
    if (e.target.id === 'swapform') {
      const fd = new FormData(e.target), min = Math.round(+fd.get('min'));
      if (!(min >= 5 && min <= 600) || !E.SPORTS[fd.get('sport')]) { toast('Indique une durée entre 5 et 600 minutes.'); return; }
      S.profile.swaps = Object.assign(S.profile.swaps || {}, { [ui.swapFor]: { sport: fd.get('sport'), min } });
      if (S.profile.marks) delete S.profile.marks[ui.swapFor];
      ui.swapFor = null; save(); render(); toast('Activité enregistrée.');
      return;
    }
    if (e.target.id === 'pauseform') {
      const fd = new FormData(e.target), from = fd.get('from'), to = fd.get('to') || null;
      if (!from || (to && to < from)) { toast('Vérifie les dates de la pause.'); return; }
      S.profile.pauses = (S.profile.pauses || []).filter(x => !(x.from <= (to || '9999') && (!x.to || x.to >= from))).concat({ from, to, kind: fd.get('kind') || 'break' });
      ui.pauseForm = false; save(); render(); toast('Pause enregistrée. Le programme est adapté.');
      return;
    }
    if (e.target.id !== 'profile') return;
    const first = !S.profile;
    const wantSync = first && !sc && syncable() && e.target.elements.syncOn && e.target.elements.syncOn.checked;
    const p = readProfile(e.target); if (!p) return;
    S.profile = p; ui.editing = false; ui.tab = wantSync ? 'settings' : 'today';
    save(); render(); scrollTo(0, 0);
    if (wantSync) { syncStart().then(() => { const h = document.getElementById('syncsec'); if (h) h.scrollIntoView({ block: 'start' }); }); return; }
    toast(first ? 'Programme créé. Première séance ci-dessous.' : 'Programme recalculé.');
  });
  document.addEventListener('change', e => {
    if (e.target.id !== 'pushhour' || !pc) return;
    pc.hour = +e.target.value; savePc(); pushUpload(true).then(() => toast(`Rappel chaque jour à ${pc.hour} h.`)).catch(() => toast('Changement impossible pour l’instant.'));
  });
  ['dragover', 'dragenter'].forEach(t => document.addEventListener(t, e => { const d = e.target.closest && e.target.closest('#drop'); if (d) { e.preventDefault(); d.classList.add('over'); } }));
  document.addEventListener('dragleave', e => { const d = e.target.closest && e.target.closest('#drop'); if (d) d.classList.remove('over'); });
  document.addEventListener('drop', e => { const d = e.target.closest && e.target.closest('#drop'); if (d) { e.preventDefault(); d.classList.remove('over'); importFiles(e.dataTransfer.files); } });
  function showTip(el, x, y) {
    const tip = $('.tipfloat'); if (!tip) return;
    if (!el) { tip.hidden = true; return; }
    tip.textContent = el.dataset.tip; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)) + 'px';
    tip.style.top = (y - h - 12 < 8 ? y + 16 : y - h - 12) + 'px';
  }
  document.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse') return; const el = e.target.closest && e.target.closest('[data-tip]'); showTip(el, e.clientX, e.clientY); });
  document.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') return; const el = e.target.closest && e.target.closest('[data-tip]'); showTip(el, e.clientX, e.clientY); });
  addEventListener('scroll', () => showTip(null), { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (S.profile) render(); if (sc) syncNow(); else backupNow(); pushSoon(); } });
  addEventListener('online', () => { if (sc) syncNow(); });
  /* Synchro continue : au retour sur la fenêtre (ordinateur), et toutes les 20 s tant que l'appli est affichée. */
  addEventListener('focus', () => { if (sc) syncNow(); });
  addEventListener('pageshow', () => { if (sc) syncNow(); });
  setInterval(() => { if (sc && document.visibilityState === 'visible') syncNow(); }, 20000);

  render();
  initStore();
})();
