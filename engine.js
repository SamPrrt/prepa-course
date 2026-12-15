/* Prépa course — moteur de programme.
   Fonctions pures : le programme se recalcule à chaque fois à partir du profil et des sorties,
   rien d'autre n'est stocké. Testable avec Node. */
const Engine = (() => {
  const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
  const PHASES = { reprise: 'Reprise', dev: 'Développement', spec: 'Spécifique', race: 'Semaine de course' };

  /* Ce qui change d'une distance à l'autre.
     spec : semaines de phase spécifique · taper : semaines d'affûtage avant la semaine de course
     cap/perDay : plafond de volume · longF/longMax : sortie longue · objF/objMin/objMax : mètres à allure course par séance
     reps : longueur des fractions à allure course selon l'écart à l'objectif (grand, moyen, faible) */
  const DIST = {
    5: { label: '5 km', short: '5 km', spec: 7, taper: 0, cap: 70, perDay: 16, vol: [25, 2], longF: 0.32, longMax: 16, objF: 110, objMin: 2400, objMax: 5000,
      reps: [[400, 60], [600, 90], [1000, 120]], raceVol: 0.6, raceLong: 10 },
    10: { label: '10 km', short: '10 km', spec: 8, taper: 1, cap: 80, perDay: 17, vol: [30, 2.2], longF: 0.33, longMax: 20, objF: 150, objMin: 4000, objMax: 8000,
      reps: [[1000, 90], [1600, 120], [2000, 150]], raceVol: 0.6, raceLong: 13 },
    21.1: { label: 'semi-marathon', short: 'semi', spec: 10, taper: 2, cap: 95, perDay: 19, vol: [35, 2.5], longF: 0.35, longMax: 24, objF: 190, objMin: 6000, objMax: 12000,
      reps: [[2000, 120], [3000, 150], [5000, 180]], raceVol: 0.55, lrp: [3, 6], raceLong: 18 },
    42.195: { label: 'marathon', short: 'marathon', spec: 12, taper: 3, cap: 110, perDay: 22, vol: [45, 3], longF: 0.38, longMax: 32, objF: 260, objMin: 8000, objMax: 16000,
      reps: [[3000, 120], [5000, 180], [8000, 180]], raceVol: 0.45, lrp: [6, 14], raceLong: 28 },
  };
  const DISTANCES = Object.keys(DIST).map(Number).sort((a, b) => a - b);
  const cfg = profile => DIST[profile && profile.distance] || DIST[5];
  const distOf = profile => (profile && DIST[profile.distance] ? +profile.distance : 5);

  // ---------- dates (chaînes AAAA-MM-JJ, heure locale) ----------
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const dow = s => (parse(s).getDay() + 6) % 7; // 0 = lundi
  const mondayOf = s => addDays(s, -dow(s));
  const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const r5 = x => Math.round(x * 2) / 2;

  // ---------- physiologie (Daniels / Gilbert) ----------
  function vdotFrom(distM, timeS) {
    const t = timeS / 60, v = distM / t;
    const vo2 = -4.6 + 0.182258 * v + 0.000104 * v * v;
    const pct = 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);
    return vo2 / pct;
  }
  function velAt(vo2) { const a = 0.000104, b = 0.182258, c = -(4.6 + vo2); return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a); }
  const paceAt = (vdot, f) => 60000 / velAt(vdot * f);
  function predictTime(vdot, distM) {
    let lo = distM / 8, hi = distM / 1.2;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (vdotFrom(distM, m) > vdot) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  /* Allures d'entraînement d'après la forme ACTUELLE (pour ne pas se blesser à courir trop vite),
     plus l'allure OBJECTIF, qui reste fixe : c'est un minimum. Si la forme dépasse l'objectif,
     l'allure objectif suit la forme. `gap` = retard de la forme sur l'objectif (0,05 = 5 %). */
  function pacesFor(vdot, goal, dist, k = 1) {
    const D = DIST[dist] ? +dist : 5, c = DIST[D];
    const pR = predictTime(vdot, D * 1000) / D;
    const pFinal = goal ? Math.min(goal / D, pR) : pR;
    // en séance : l'objectif, mais jamais plus de 1,5 % (début de préparation) à 4 % (fin) plus vite que la forme du moment
    // (1 à 2,5 % sur semi et marathon, où les blocs à cette allure sont longs).
    // Un objectif lointain ou irréaliste ne pousse donc jamais à des allures intenables ; il se rapproche quand la forme progresse.
    const cap = D >= 21 ? 0.01 + 0.015 * clamp(k, 0, 1) : 0.015 + 0.025 * clamp(k, 0, 1);
    const pG = Math.max(pFinal, pR * (1 - cap));
    return {
      eFast: paceAt(vdot, 0.7), eSlow: paceAt(vdot, 0.62),
      T: paceAt(vdot, 0.88), I: paceAt(vdot, 0.975), R: paceAt(vdot, 1.05),
      pR, pG, pFinal, gap: (pR - pG) / pG, gapFinal: (pR - pFinal) / pFinal, hasGoal: !!goal, D, label: c.label, vdot,
    };
  }
  /* Avancement vers l'allure objectif : 30 % au début du programme, 100 % 2 semaines avant la course
     (sans date de course : au bout de 14 semaines). */
  function goalProgress(profile, info) {
    if (info.phase === 'race') return 1;
    const total = profile.raceDate ? Math.max(3, Math.floor(diffDays(profile.start, profile.raceDate) / 7) - 2) : 14;
    return clamp(0.3 + 0.7 * info.idx / total, 0.3, 1);
  }
  const fp = s => { s = Math.round(s); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
  function fmtTime(s) {
    s = Math.round(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h} h ${pad(m)} min ${pad(x)}` : `${m} min ${pad(x)}`;
  }

  // ---------- historique ----------
  const kmBetween = (runs, from, to) => runs.reduce((s, r) => s + (r.date >= from && r.date <= to ? r.distance / 1000 : 0), 0);
  const weekKm = (runs, monday) => kmBetween(runs, monday, addDays(monday, 6));

  /* Forme : meilleure sortie équivalente des 12 semaines précédant `day` (exclu), avec une légère
     érosion selon l'ancienneté (0,15 point par semaine) pour ne pas chuter faute de séance rapide.
     Une sortie d'entraînement n'est pas une course : sa médiane récente est lue comme un effort
     à environ 75 % de la VO2max, ce qui évite de sous-estimer un coureur qui ne fait jamais de course. */
  function formAt(profile, runs, day) {
    const cands = [];
    const recent = [], qs = [];
    for (const r of runs) {
      if (r.manual || r.date >= day || r.date < addDays(day, -84) || r.distance < 3000 || !(r.time > 0)) continue;
      if (r.time / (r.distance / 1000) <= 165) continue; // allure irréaliste : erreur de saisie
      const v = vdotFrom(r.distance, r.time);
      if (v < 20 || v > 85) continue;
      const age = diffDays(r.date, day) / 7;
      cands.push(v - 0.15 * age);
      if (r.q) qs.push(r.q - 0.15 * age); // fractions rapides d'une séance (fichier de circuits)
      const vel = r.distance / (r.time / 60);
      if (age <= 6 && !r.reps && !r.tempo && !['vma', 'seuil', 'allure', 'race'].includes(r.kind)) recent.push((-4.6 + 0.182258 * vel + 0.000104 * vel * vel) / 0.75);
    }
    recent.sort((x, y) => x - y);
    // au moins 3 sorties faciles récentes, pour qu'une séance soutenue isolée ne gonfle pas la forme
    // (avec 1 ou 2 sorties seulement, on les prend quand même s'il n'y a rien d'autre : mieux qu'une forme sous-estimée)
    const hasRef = profile.refTime && profile.refDate && mondayOf(profile.refDate) <= day && diffDays(profile.refDate, day) / 7 <= 104;
    if (recent.length >= 3 || (recent.length && !qs.length && !hasRef)) cands.push(recent[Math.floor(recent.length / 2)]);
    // séances de fractionné : la médiane, pour qu'une seule séance exceptionnelle ne fausse pas les allures
    if (qs.length) { qs.sort((a, b) => a - b); cands.push(qs[Math.floor((qs.length - 1) / 2)]); }
    if (profile.refTime && profile.refDate && mondayOf(profile.refDate) <= day) { // un chrono déclaré vaut dès le lundi de sa semaine
      const age = diffDays(profile.refDate, day) / 7;
      if (age <= 104) cands.push(vdotFrom(profile.refDist * 1000, profile.refTime) - Math.min(5, 0.15 * Math.max(0, age - 4)));
    }
    const test = lastTest(profile, day);
    if (test) {
      const aft = runs.filter(r => !r.manual && r.date > test.date && r.date < day && r.distance >= 3000 && r.time > 0);
      const after = aft.map(r => vdotFrom(r.distance, r.time)).filter(v => v >= 20 && v <= 85);
      const aq = aft.map(r => r.q).filter(v => v >= 20 && v <= 85).sort((a, b) => a - b);
      if (aq.length >= 2) after.push(aq[Math.floor((aq.length - 1) / 2)]);
      return { vdot: Math.max(test.v - 0.15 * Math.max(0, test.age - 4), ...after), measured: true, solid: true, test };
    }
    return cands.length ? { vdot: Math.max(...cands), measured: true, solid: !!(qs.length || hasRef) } : { vdot: 31, measured: false };
  }
  /* Dernier test de forme enregistré avant `day` (12 semaines au plus). */
  function lastTest(profile, day) {
    const list = Object.entries(profile.tests || {}).filter(([d, x]) => d < day && d >= addDays(day, -84) && x && x.m > 0 && x.t > 0).sort((a, b) => a[0] < b[0] ? 1 : -1);
    if (!list.length) return null;
    const [date, x] = list[0], v = vdotFrom(x.m, x.t);
    return v >= 20 && v <= 85 ? { date, m: x.m, t: x.t, v, age: diffDays(date, day) / 7 } : null;
  }

  // ---------- indisponibilités, pauses, autres activités, ressenti ----------
  /* Pause (blessure, maladie, coupure) couvrant ce jour, sinon null. */
  const inPause = (profile, date) => (profile.pauses || []).find(x => x.from <= date && (!x.to || date <= x.to)) || null;
  const unavailable = (profile, date) => !!((profile.off || {})[date] || inPause(profile, date));
  /* Autres activités : équivalent en km de course (environ 6 min/km), pondéré par sport. */
  const SPORTS = { velo: ['Vélo', 0.35], natation: ['Natation', 0.45], elliptique: ['Elliptique', 0.7], renfo: ['Renforcement', 0.15], marche: ['Marche ou rando', 0.3], autre: ['Autre sport', 0.3] };
  const swapKm = (profile, from, to) => Object.entries(profile.swaps || {}).reduce((a, [d, x]) =>
    a + (d >= from && d <= to && x && SPORTS[x.sport] ? (+x.min || 0) / 6 * SPORTS[x.sport][1] : 0), 0);
  /* Reprise après une pause d'au moins 5 jours terminée récemment. */
  function afterPause(profile, monday) {
    let best = null;
    for (const x of profile.pauses || []) {
      if (!x.to || diffDays(x.from, x.to) < 4) continue;
      const w = Math.floor(diffDays(x.to, addDays(monday, 6)) / 7); // 0 = semaine où la pause se termine
      if (x.to < addDays(monday, 6) && w <= 2 && (!best || x.to > best.to)) best = { ...x, w };
    }
    return best;
  }
  /* Ressenti des 14 jours avant ce lundi : écart à l'effort attendu (« correct » pour une séance dure, « facile » sinon). */
  function feelAdj(profile, monday) {
    const from = addDays(monday, -14), last7 = addDays(monday, -7);
    let sum = 0, n = 0, hardEasy = 0, pain = false;
    for (const [d, x] of Object.entries(profile.feel || {})) {
      if (d < from || d >= monday || !x) continue;
      if (x.pain && d >= last7) pain = true;
      if (!x.r) continue;
      const diff = x.r - (x.hard ? 3 : 2);
      sum += diff; n++;
      if (x.hard && x.r === 1) hardEasy++;
    }
    const score = n ? sum / n : 0;
    return { pain, tired: n >= 2 && score >= 0.75, fresh: n >= 2 && score <= -0.75 && hardEasy >= 1 };
  }

  // ---------- volume ----------
  /* Nombre de séances par semaine : celui des réglages, sinon une séance par jour disponible. */
  const nSess = profile => { const n = (profile.runDays || [1, 3, 6]).length; return clamp(Math.round(+profile.sessions || n), 1, n); };
  /* Jours fixes (facultatifs) : un type de séance qui revient le même jour, par exemple l'entraînement du club. */
  const PREFS = [['frac', 'Fractionné court ou long'], ['vma', 'Fractionné court (VMA)'], ['seuil', 'Fractionné long / seuil'],
    ['allure', 'Allure course'], ['quality', 'Séance dure, peu importe'], ['easy', 'Sortie chill']];
  const PREF_FAM = { frac: ['vma', 'seuil'], vma: ['vma'], seuil: ['seuil'], allure: ['allure'], quality: null };
  const prefOf = (profile, d) => { const t = (profile.prefDays || {})[d]; return PREFS.some(x => x[0] === t) ? t : null; };
  const capFor = profile => { const c = cfg(profile); return Math.min(c.cap, nSess(profile) * c.perDay); };
  /* Volume hebdomadaire conseillé au pic de préparation, d'après le niveau visé (objectif, ou forme si plus haute). */
  function goalPeak(profile, vdotNow) {
    const c = cfg(profile), D = distOf(profile);
    const v = Math.max(vdotNow || 40, profile.goalTime ? vdotFrom(D * 1000, profile.goalTime) : 0);
    return Math.round(clamp(c.vol[0] + c.vol[1] * (v - 45), c.vol[0] * 0.8, c.cap));
  }

  /* Volume de référence avant la semaine qui commence à `monday`.
     Il part du volume indiqué dans les réglages au début du programme, puis suit le programme semaine après semaine :
     on ne compte que les séances proposées (faites, remplacées par une autre activité ou marquées « pas faite »).
     Une séance sans nouvelle n'est ni faite ni manquée : le programme continue de progresser comme prévu.
     Les sorties importées d'avant le programme servent seulement à estimer la forme et la sortie longue. */
  let refCache = { sig: '', map: new Map() };
  // règle « pas de sortie alors qu'une plus récente est importée = manquée » : pour les séances à partir de cette date
  // (avant, l'historique reste tel qu'il était calculé)
  const MISS_FROM = '2026-12-07';
  function planRef(profile, runs, monday) {
    const sig = JSON.stringify(profile) + '|' + runs.length + '|' + runs.map(r => r.id).join(',');
    if (refCache.sig !== sig) refCache = { sig, map: new Map() };
    const start = mondayOf(profile.start);
    let ref = Math.max(8, profile.baseKm ?? 15), why = null, lvl = 0.9;
    const marks = profile.marks || {}, swaps = profile.swaps || {};
    for (let m = start; m < monday; m = addDays(m, 7)) {
      const next = addDays(m, 7);
      const hit = refCache.map.get(next);
      if (hit) { ref = hit.ref; why = hit.why; lvl = hit.lvl; continue; }
      const w = weekCore(profile, runs, m, ref, null, lvl);
      let done = 0, missed = 0;
      for (const x of w.sessions) {
        const ran = runs.some(r => r.date >= addDays(x.date, -1) && r.date <= addDays(x.date, 1) && r.date >= m && r.date <= addDays(m, 6));
        if ((ran && !(profile.unlink || {})[x.id]) || swaps[x.id]) done += x.km;
        else if (marks[x.id] === 'missed') missed += x.km;
        // pas de sortie alors qu'une sortie plus récente est importée : comptée manquée
        // (sans aucune donnée après elle, on ne sait pas : elle ne compte ni dans un sens ni dans l'autre)
        else if (x.date >= MISS_FROM && runs.some(r => !r.manual && r.date > x.date)) missed += x.km;
      }
      const c = done + missed ? done / (done + missed) : 1;
      why = null;
      if (w.recovery || w.taper || w.phase === 'race' || w.pause || w.recup) { /* semaine particulière : la référence ne bouge pas */ }
      else if (c >= 0.75) { ref = Math.max(ref, w.target); lvl = Math.min(1.3, lvl + 0.03); }
      else if (c >= 0.6) lvl = Math.min(1.3, lvl + 0.015); // séances en partie faites : progression plus lente
      else if (c >= 0.5) why = `semaine précédente faite à ${Math.round(c * 100)} % : volume maintenu`;
      else { ref = Math.max(8, ref * 0.9); lvl = Math.max(0.8, lvl - 0.05); why = `semaine précédente faite à ${Math.round(c * 100)} % : volume réduit`; }
      refCache.map.set(next, { ref, why, lvl });
    }
    return { ref, why, lvl };
  }

  // ---------- structure d'une semaine ----------
  /* Cycles (sans course programmée, à partir de profile.cycleFrom) : 8 semaines = 3 de progression, 1 allégée (proposée),
     3 spécifiques, puis une semaine plus légère qui se termine par un test chrono (5 km ; 10 km pour semi et marathon).
     Le premier cycle démarre après la reprise, au début d'un bloc de 4 semaines de l'ancien rythme. */
  const CYCLE = 8;
  /* Après une course (version 3) : semaines de récupération sans séance dure au début, volume remonté progressivement
     (repères Pfitzinger, Higdon : environ 3 semaines après un marathon, 2 après un semi, 1 après un 10 km). */
  const RECUP = { 42: { vol: [0.35, 0.55, 0.75], q: [0, 0, 1] }, 21: { vol: [0.55, 0.8], q: [0, 1] }, 10: { vol: [0.8], q: [1] } };
  const recupOf = D => RECUP[D >= 42 ? 42 : D >= 21 ? 21 : D >= 10 ? 10 : 0] || { vol: [], q: [] };
  function cycleOf(profile, monday, R) {
    if (!profile.cycleFrom || monday < profile.cycleFrom) return null;
    if (profile.raceDate && addDays(mondayOf(profile.raceDate), 7) > monday) return null; // une course à venir mène le programme
    let a = mondayOf([profile.cycleFrom, addDays(profile.start, 7 * R), ...(profile.raceDate ? [addDays(mondayOf(profile.raceDate), 7 * (1 + recupOf(profile.distance || 5).vol.length))] : [])].sort().pop());
    const ia = Math.floor(diffDays(profile.start, a) / 7);
    a = addDays(a, 7 * ((4 - ia % 4) % 4));
    if (monday < a) return null;
    const ci = Math.floor(diffDays(a, monday) / 7);
    return { n: Math.floor(ci / CYCLE) + 1, w: ci % CYCLE };
  }
  /* Semaine allégée proposée au rythme prévu ; refusée (semaine normale ou soutenue), elle est reproposée la semaine suivante.
     profile.weekMode[lundi] = 'light' | 'normal' | 'hard' : le choix du coureur (sans réponse, la proposition s'applique). */
  function weekInfo(profile, monday) {
    const b = weekBase(profile, monday), modes = profile.weekMode || {}, mode = modes[monday] || null;
    let proposed = b.base;
    for (let k = 1; !proposed && b.can && k <= 3; k++) {
      const m = addDays(monday, -7 * k), pb = weekBase(profile, m);
      if (!pb.can || !(modes[m] === 'normal' || modes[m] === 'hard')) break;
      if (pb.base) proposed = true;
    }
    const recovery = b.can && (mode === 'light' || (!mode && proposed));
    return { idx: b.idx, phase: b.phase, toRace: b.toRace, recovery, taper: b.taper, cyc: b.cyc, recup: b.recup, can: b.can, proposed, mode, hard: b.can && !recovery && mode === 'hard' };
  }
  function weekBase(profile, monday) {
    const idx = Math.floor(diffDays(profile.start, monday) / 7);
    // reprise : 3 semaines pour qui débute ; plus courte pour un coureur déjà entraîné (version 2, voir v2From)
    const v2 = !!profile.v2From && monday >= profile.v2From, base = profile.baseKm ?? 15;
    const lvl = profile.refTime && profile.refDist ? vdotFrom(profile.refDist * 1000, profile.refTime) : 40;
    const R = !v2 ? 3 : lvl >= 45 && base >= 15 ? 1 : lvl >= 36 && base >= 10 ? 2 : 3;
    let phase = idx < R ? 'reprise' : 'dev', toRace = null;
    if (profile.raceDate && profile.raceDate >= monday) {
      toRace = Math.floor(diffDays(monday, mondayOf(profile.raceDate)) / 7); // 0 = semaine de course
      if (toRace === 0) phase = 'race';
      else if (toRace <= cfg(profile).spec) phase = 'spec';
    }
    const taper = toRace !== null && toRace > 0 && toRace <= cfg(profile).taper ? toRace : 0; // semaines d'affûtage
    // récupération après la course passée
    let recup = null;
    if (v2 && monday >= (profile.v3From || '2026-12-14') && profile.raceDate && profile.raceDate < monday) {
      const k = Math.floor(diffDays(mondayOf(profile.raceDate), monday) / 7), rc = recupOf(profile.distance || 5);
      if (k >= 1 && k <= rc.vol.length) { recup = { k, len: rc.vol.length, vol: rc.vol[k - 1], q: rc.q[k - 1] }; phase = 'reprise'; }
    }
    const cyc = phase === 'reprise' || toRace !== null ? null : cycleOf(profile, monday, R);
    if (cyc) {
      phase = cyc.w >= 4 ? 'spec' : 'dev';
      if (cyc.w === CYCLE - 1) { phase = 'race'; cyc.test = (profile.distance || 5) > 10 && lvl >= 45 ? 10000 : 5000; } // 10 km : seulement pour qui le court en moins d'une heure environ
    }
    const can = (phase === 'dev' || phase === 'spec') && !taper && toRace !== 1;
    // pas de semaine allégée proposée juste après la récupération d'une course
    const fresh = v2 && monday >= (profile.v3From || '2026-12-14') && !!profile.raceDate && profile.raceDate < monday
      && Math.floor(diffDays(mondayOf(profile.raceDate), monday) / 7) <= recupOf(profile.distance || 5).vol.length + 2;
    return { idx, phase, toRace, taper, cyc, recup, can, base: can && !(fresh && !cyc) && (cyc ? cyc.w === 3 : idx % 4 === 3) };
  }

  function targetKm(profile, info, ref, peak, ramp = 1.1) {
    const c = cfg(profile), cap = Math.min(capFor(profile), peak || capFor(profile));
    if (info.phase === 'race') return ref * (info.cyc ? 0.7 : c.raceVol);
    // affûtage : 1 semaine avant → 75 %, 2 → 85 %, 3 → 90 %
    if (info.taper) return ref * [0, 0.75, 0.85, 0.9][info.taper];
    if (info.recup) return ref * info.recup.vol;
    if (info.recovery) return ref * 0.75;
    return Math.min(Math.max(cap, ref), ref * ramp, Math.max(ref * (ramp - 0.02), ref + 2));
  }

  /* Version 3 : course en début de semaine. Les derniers jours de la semaine d'avant restent légers :
     pas de séance dure ni de sortie longue dans les 3 jours avant la course (4 pour un semi ou un marathon),
     et un footing de déblocage la veille (comme pour une course le week-end). */
  function nearRace(profile, sessions, p) {
    const lim = p.D >= 21 ? 4 : 3;
    return sessions.map(s => {
      const before = diffDays(s.date, profile.raceDate), keep = { date: s.date, id: s.id };
      if (before === 1) return { ...easy(3, p), title: 'Déblocage veille de course', steps: ['15 à 20 min très faciles, puis 3 lignes droites relâchées. Rien de plus.'],
        wo: [st('active', { s: 18 * 60 }, [p.eFast, p.eSlow], 'Très facile'), rep(3, [st('active', { s: 15 }, null, 'Ligne droite'), st('rest', { s: 45 }, null, 'Marche')])], ...keep };
      if (before >= 2 && before <= lim && (s.hard || s.type === 'long')) return { ...easy(Math.max(3, Math.min(s.km * 0.5, 6)), p), ...keep };
      return s;
    });
  }

  // ---------- séances ----------
  const WU = 2, CD = 1.5;
  const warm = (p, km = WU) => `Échauffement : ${String(km).replace('.', ',')} km très faciles (${fp(p.eSlow)} /km) + 3 accélérations progressives.`;
  const cool = (km = CD) => `Retour au calme : ${String(km).replace('.', ',')} km très lents.`;
  const repDur = (d, pace) => { const s = Math.round(pace * d / 1000); return s >= 60 ? `${Math.floor(s / 60)} min ${pad(s % 60)}` : `${s} s`; };
  const recTxt = s => s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ' ' + pad(s % 60) : ''}` : `${s} s`;

  /* Version « montre » d'une séance : une liste d'étapes que la page convertit en fichier d'entraînement Garmin.
     Étape : { k: warmup|active|recovery|cooldown, m (mètres) ou s (secondes) ou lap (bouton tour), pace: [rapide, lent], name }
     Répétition : { rep: n, steps: [...] } */
  const band = (pace, t = 0.03) => [pace * (1 - t), pace * (1 + t)];
  const st = (k, dur, pace, name) => ({ k, ...dur, ...(pace ? { pace } : {}), name });
  const rep = (rep, steps) => ({ rep, steps });
  const wuS = () => st('warmup', { m: WU * 1000 }, null, 'Échauffement');
  const cdS = () => st('cooldown', { m: CD * 1000 }, null, 'Retour au calme');
  const trot = s => st('recovery', { s }, null, 'Récupération');
  const Q = (type, title, km, pace, steps, main) => ({ type, title, km: r5(km), hard: true, pace, steps, wo: [wuS(), ...main, cdS()] });

  const W = {
    fartlek: (V, p, s) => { const n = Math.max(5, Math.round(clamp(V / 3, 6, 12) * s));
      return Q('vma', `Fartlek ${n} × 1 min`, WU + CD + n * 2 * 60 / ((p.I + p.eSlow) / 2), [p.I, p.eSlow],
        [warm(p), `${n} × (1 min vite, autour de ${fp(p.I)} /km, puis 1 min très lente).`, 'Au feeling : rapide mais relâché, sans regarder la montre en permanence.', cool()],
        [rep(n, [st('active', { s: 60 }, band(p.I, 0.05), 'Vite'), trot(60)])]); },
    v3030: (V, p, s) => { const n = Math.max(8, Math.round(clamp(V / 2, 10, 20) * s));
      return Q('vma', `30/30 × ${n}`, WU + CD + n * (30 / p.R + 30 / (p.eSlow + 60)), [p.R, p.eSlow],
        [warm(p), `${n} × (30 s rapide à ${fp(p.R)} /km, puis 30 s de trot).`, n > 12 ? `En 2 séries de ${Math.ceil(n / 2)}, 3 min de trot entre les séries.` : 'Garde la même vitesse du premier au dernier.', cool()],
        n > 12
          ? [rep(Math.ceil(n / 2), [st('active', { s: 30 }, band(p.R, 0.05), 'Rapide'), trot(30)]), trot(180), rep(Math.floor(n / 2), [st('active', { s: 30 }, band(p.R, 0.05), 'Rapide'), trot(30)])]
          : [rep(n, [st('active', { s: 30 }, band(p.R, 0.05), 'Rapide'), trot(30)])]); },
    v400: (V, p, s) => { const n = Math.max(5, Math.round(clamp(V / 3, 6, 12) * s));
      return Q('vma', `Fractionné ${n} × 400 m`, WU + CD + n * 0.6, [p.R, p.eSlow],
        [warm(p), `${n} × 400 m à ${fp(p.R)} /km (${repDur(400, p.R)} par répétition).`, 'Récupération : 200 m de trot lent.', cool()],
        [rep(n, [st('active', { m: 400 }, band(p.R), '400 m'), st('recovery', { m: 200 }, null, 'Trot')])]); },
    v800: (V, p, s) => { const n = Math.max(3, Math.round(clamp(V / 6, 4, 7) * s));
      return Q('vma', `Fractionné ${n} × 800 m`, WU + CD + n * 1.1, [p.I, p.eSlow],
        [warm(p), `${n} × 800 m à ${fp(p.I)} /km (${repDur(800, p.I)} par répétition).`, 'Récupération : 2 min de trot lent.', cool()],
        [rep(n, [st('active', { m: 800 }, band(p.I), '800 m'), trot(120)])]); },
    seuil: (V, p, s) => { const n = Math.max(2, Math.round(clamp(V / 10, 2, 4) * s));
      return Q('seuil', `Seuil ${n} × 8 min`, WU + CD + n * (8 * 60 / p.T + 0.25), [p.T, p.eSlow],
        [warm(p), `${n} × 8 min à ${fp(p.T)} /km, 2 min de trot entre chaque.`, 'Allure « confortablement difficile » : tu peux dire quelques mots, pas une phrase.', cool()],
        [rep(n, [st('active', { s: 480 }, band(p.T), 'Seuil'), trot(120)])]); },
    tempo: (V, p, s) => { const m = Math.max(12, Math.round(clamp(V * 0.7, 15, 25) * s / 5) * 5);
      return Q('seuil', `Tempo ${m} min`, WU + CD + m * 60 / p.T, [p.T, p.eSlow],
        [warm(p), `${m} min en continu à ${fp(p.T)} /km.`, 'Régulier du début à la fin : si tu dois ralentir, c\'est que tu es parti trop vite.', cool()],
        [st('active', { s: m * 60 }, band(p.T), 'Tempo')]); },
    cruise: (V, p, s) => { const n = Math.max(3, Math.round(clamp(V / 5, 4, 8) * s));
      return Q('seuil', `Seuil ${n} × 1000 m`, WU + CD + n * (1 + 60 / (p.eSlow + 60)), [p.T, p.eSlow],
        [warm(p), `${n} × 1000 m à ${fp(p.T)} /km (${repDur(1000, p.T)} par répétition), 1 min de trot entre chaque.`, 'Du seuil découpé : la récupération courte garde l\'effort continu sans le subir.', cool()],
        [rep(n, [st('active', { m: 1000 }, band(p.T), '1000 m'), trot(60)])]); },
    pyra: (V, p, s) => { const top = V * s >= 40 && s > 0.6 ? 4 : 3;
      const seq = [...Array(top).keys()].map(i => i + 1).concat([...Array(top - 1).keys()].map(i => top - 1 - i));
      const on = seq.reduce((a, m) => a + m, 0);
      return Q('vma', `Pyramide ${seq.join('-')} min`, WU + CD + on * 60 / p.I + on * 30 / (p.eSlow + 60), [p.I, p.eSlow],
        [warm(p), `${seq.join('-')} min à ${fp(p.I)} /km, avec moitié moins de trot après chaque bloc (30 s après 1 min, 1 min après 2 min…).`, 'Monte en puissance jusqu\'au sommet, puis garde la même allure en redescendant.', cool()],
        seq.flatMap(m => [st('active', { s: m * 60 }, band(p.I), `${m} min`), trot(m * 30)])); },
    // allure course actuelle, en blocs de plus en plus longs selon la distance
    a1000: (V, p, s) => { const n = Math.max(3, Math.round(clamp(V / 6, 4, 6) * s));
      return Q('allure', `Allure ${p.label} : ${n} × 1000 m`, WU + CD + n * 1.3, [p.pR, p.eSlow],
        [warm(p), `${n} × 1000 m à ${fp(p.pR)} /km, ton allure ${p.label} (${repDur(1000, p.pR)} par répétition).`, 'Récupération : 2 min de trot.', cool()],
        [rep(n, [st('active', { m: 1000 }, band(p.pR, 0.02), '1000 m'), trot(120)])]); },
    a1600: (V, p, s) => { const n = Math.max(2, Math.round(clamp(V / 12, 2, 3) * s));
      return Q('allure', `Allure ${p.label} : ${n} × 1600 m`, WU + CD + n * 2, [p.pR, p.eSlow],
        [warm(p), `${n} × 1600 m à ${fp(p.pR)} /km (${repDur(1600, p.pR)} par répétition).`, 'Récupération : 3 min de trot.', cool()],
        [rep(n, [st('active', { m: 1600 }, band(p.pR, 0.02), '1600 m'), trot(180)])]); },
    a2000: (V, p, s) => { const n = Math.max(2, Math.round(clamp(V / 12, 3, 5) * s));
      return Q('allure', `Allure ${p.label} : ${n} × 2000 m`, WU + CD + n * 2.4, [p.pR, p.eSlow],
        [warm(p), `${n} × 2000 m à ${fp(p.pR)} /km (${repDur(2000, p.pR)} par répétition).`, 'Récupération : 2 min 30 de trot.', cool()],
        [rep(n, [st('active', { m: 2000 }, band(p.pR, 0.02), '2000 m'), trot(150)])]); },
    a400: (V, p, s) => { const n = Math.max(6, Math.round(clamp(V / 2.5, 8, 14) * s));
      return Q('allure', `${n} × 400 m allure ${p.label}`, WU + CD + n * 0.5, [p.pR, p.eSlow],
        [warm(p), `${n} × 400 m à ${fp(p.pR)} /km (${repDur(400, p.pR)}), seulement 1 min de récupération.`, 'L\'enjeu : tenir l\'allure malgré une récupération courte, comme en course.', cool()],
        [rep(n, [st('active', { m: 400 }, band(p.pR, 0.02), '400 m'), trot(60)])]); },
    /* Allure objectif : plus la forme est loin de l'objectif, plus les fractions sont courtes.
       Elles s'allongent d'elles-mêmes à mesure que l'écart se réduit. */
    obj: (V, p, s) => {
      const c = DIST[p.D], g = p.gap;
      let [d, rec] = c.reps[Math.max(0, (g > 0.03 ? 0 : g > 0.015 ? 1 : 2) - (s < 0.5 ? 2 : s < 0.75 ? 1 : 0))];
      const n = Math.max(p.D >= 21 ? 2 : 3, Math.round(clamp(V * c.objF, c.objMin, c.objMax) * s / d));
      const name = p.hasGoal ? 'allure objectif' : `allure ${p.label}`;
      if (s < 0.5 && p.D >= 21 && d > 2000) { d = 2000; rec = 120; }
      const len = d >= 1000 && d % 1000 === 0 ? `${d / 1000} km` : `${d} m`;
      return Q('allure', `${n} × ${len} ${name}`, WU + CD + n * d / 1000 * 1.25, [p.pG, p.eSlow],
        [warm(p), `${n} × ${len} à ${fp(p.pG)} /km, ton ${name}${p.pFinal < p.pG - 0.5 ? ` du moment (objectif final ${fp(p.pFinal)} /km)` : ''} (${repDur(d, p.pG)} par répétition).`, `Récupération : ${recTxt(rec)} de trot.`,
          p.pFinal < p.pG - 0.5 ? 'Cette allure se rapproche de ton objectif de semaine en semaine, au rythme de ta préparation et de tes progrès mesurés.'
            : g > 0.02 ? 'Fractions courtes : ton corps apprend l\'allure visée sans la subir. Elles s\'allongeront à mesure que ta forme s\'en rapproche.'
            : 'Ta forme est proche de l\'objectif : les fractions s\'allongent vers la distance de course.', cool()],
        [rep(n, [st('active', { m: d }, band(p.pG, 0.02), p.hasGoal ? 'Objectif' : 'Allure'), trot(rec)])]);
    },
  };
  /* Kilomètres de travail rapide d'une séance (hors échauffement et retour au calme). */
  /* Plus grosse séance de fractions rapides (VMA, allure course) des 6 dernières semaines, en km de fractions.
     Le seuil n'est pas compté : ses fractions sont plus lentes. */
  function fastHist(runs, monday, vdot) {
    const T = pacesFor(vdot).T;
    let best = 0;
    for (const r of runs) {
      if (!r.reps || r.manual || r.date >= monday || r.date < addDays(monday, -42) || !(r.reps.pace < T * 0.97)) continue;
      const km = r.reps.list ? r.reps.list.reduce((a, m) => a + m, 0) / 1000 : r.reps.n * r.reps.m / 1000;
      best = Math.max(best, km);
    }
    return best;
  }
  function workKm(q) {
    let m = 0;
    const walk = (steps, mult) => { for (const x of steps || []) { if (x.rep) walk(x.steps, mult * x.rep); else if (x.k === 'active') m += mult * (x.m ? x.m / 1000 : x.s ? x.s / (x.pace ? (x.pace[0] + x.pace[1]) / 2 : 240) : 0); } };
    walk(q.wo, 1);
    return m;
  }
  /* Test de forme : un effort maximal sur distance mesurée, qui recale toutes les allures. */
  function formTest(p, short, m0) {
    const m = m0 || (p.D <= 5 || short ? 3000 : 5000), exp = predictTime(p.vdot, m), len = `${m / 1000} km`;
    return { ...Q('allure', `Test de forme : ${len} chrono`, 2.5 + CD + m / 1000 + 0.5, [exp / (m / 1000) * 0.97, exp / (m / 1000) * 1.04],
      [warm(p, 2.5), `${len} à fond, le plus régulier possible. Repère : environ ${fmtTime(exp)} (${fp(exp / (m / 1000))} /km) d'après ta forme actuelle.`,
        'Sur un parcours plat et bien mesuré (une piste, idéalement), sans vent fort. Pars un peu en dedans, accélère sur le dernier kilomètre.',
        'Ensuite, note ton chrono dans la séance : toutes tes allures seront recalculées.', cool()],
      [st('active', { m }, band(exp / (m / 1000), 0.04), 'Test')]), test: m };
  }

  /* Rotation des séances dures par distance et par phase : [famille 1, famille 2].
     Pour le 5 km sans objectif chiffré, l'allure 5 km actuelle remplace l'allure objectif. */
  const ROT = {
    5: {
      reprise: [['fartlek'], ['seuil']],
      dev: [['v400', 'v3030', 'v800'], ['seuil', 'tempo']],
      spec: [['a1000', 'a400', 'a1600'], ['v400', 'seuil', 'v800', 'tempo']],
    },
    '5g': {
      reprise: [['fartlek', 'obj'], ['seuil']],
      dev: [['v400', 'obj', 'v800', 'v3030', 'obj'], ['seuil', 'tempo']],
      spec: [['obj', 'a1000', 'obj', 'a400', 'obj', 'a1600'], ['v400', 'seuil', 'v800', 'tempo']],
    },
    10: {
      reprise: [['fartlek'], ['seuil']],
      dev: [['v800', 'obj', 'v400'], ['seuil', 'tempo']],
      spec: [['obj', 'a1000', 'obj', 'a2000'], ['seuil', 'v800', 'tempo']],
    },
    21.1: {
      reprise: [['fartlek'], ['seuil']],
      dev: [['v800', 'obj', 'v400'], ['seuil', 'tempo']],
      spec: [['obj', 'seuil', 'obj', 'a2000'], ['tempo', 'v800']],
    },
    42.195: {
      reprise: [['fartlek'], ['seuil']],
      dev: [['v800', 'obj'], ['seuil', 'tempo']],
      spec: [['obj', 'tempo', 'obj', 'seuil'], ['v800', 'tempo']],
    },
  };

  /* Types de séance qu'on peut exclure dans les réglages, et famille de chaque séance dure. */
  const EXCLUDABLE = [['long', 'Sortie longue'],
    ['vma', 'Fractionné court (VMA, 30/30, fartlek)'], ['seuil', 'Seuil et tempo'], ['allure', 'Allure course']];
  const FAM = { fartlek: 'vma', v3030: 'vma', v400: 'vma', v800: 'vma', seuil: 'seuil', tempo: 'seuil',
    a1000: 'allure', a1600: 'allure', a2000: 'allure', a400: 'allure', obj: 'allure', cruise: 'seuil', pyra: 'vma' };
  /* Séances ajoutées aux rotations (programmes à partir de la version 2 : voir v2From). */
  const ROT_ADD = { 5: { dev: [['pyra'], ['cruise']], spec: [['pyra'], ['cruise']] }, '5g': { dev: [['pyra'], ['cruise']], spec: [[], ['cruise']] },
    10: { dev: [['pyra'], ['cruise']], spec: [[], ['cruise']] }, 21.1: { dev: [['pyra'], ['cruise']], spec: [[], ['cruise']] },
    42.195: { dev: [['pyra'], ['cruise']], spec: [[], ['cruise']] } };
  /* Distances des sorties chill et longue : celles des réglages, sinon une valeur par défaut d'après le volume et le niveau. */
  function distances(profile, vdot) {
    const c = cfg(profile), base = profile.baseKm ?? 15;
    // valeurs proposées : une semaine type proche du volume actuel (+10 %), séances dures comprises (environ 10 km chacune)
    const n = nSess(profile), hasLong = n >= 2 && !(profile.exclude || []).includes('long');
    const beg = profile.v2From ? (vdot || 45) < 33 || base < 10 : (vdot || 45) < 40;
    const nQ = n <= 3 && beg ? 1 : n >= 3 ? 2 : 1, nChill = Math.max(1, n - nQ - (hasLong ? 1 : 0));
    let long = r5(clamp(Math.max(base * 0.35, 6 + ((vdot || 45) - 35) * 0.35), 5, c.longMax));
    const chillFor = L => r5(clamp((base * 1.1 - (hasLong ? L : 0) - 10 * nQ) / nChill, 4, Math.max(4, Math.min(c.perDay, hasLong ? L * 0.8 : c.perDay))));
    let chill = chillFor(long);
    const rest = L => chillFor(L) * Math.max(0, n - nQ - (hasLong ? 1 : 0)) + 10 * Math.min(nQ, n - (hasLong ? 1 : 0));
    if (hasLong && n >= 3 && long > rest(long)) { long = r5(Math.max(Math.min(long, rest(long)), Math.min(long, 8))); chill = chillFor(long); }
    return { chill: +profile.chillKm || chill, long: +profile.longKm || long, set: !!(+profile.chillKm && +profile.longKm), defChill: chill, defLong: long };
  }

  function easy(km, p) {
    km = r5(km);
    return { type: 'easy', title: 'Sortie chill', km, hard: false, pace: [p.eFast, p.eSlow],
      steps: [`${String(km).replace('.', ',')} km tranquilles, sans regarder la montre : entre ${fp(p.eFast)} et ${fp(p.eSlow)} /km.`, 'Tu dois pouvoir discuter tout du long. C\'est ce qui construit l\'endurance et fait assimiler les séances dures.'],
      wo: [st('active', { m: km * 1000 }, [p.eFast, p.eSlow], 'Chill')] };
  }
  /* `block` : kilomètres de fin à allure course (semi et marathon, en phase spécifique).
     `thr` : { min, blocks } minutes au seuil au milieu de la sortie (option « sortie longue avec seuil »). */
  function longRun(km, p, block, thr) {
    km = r5(km);
    if (block) {
      block = Math.min(Math.round(block), Math.floor(km * 0.45));
      return { type: 'long', title: `Sortie longue dont ${block} km allure ${p.hasGoal ? 'objectif' : 'course'}`, km, hard: false, pace: [p.eFast, p.eSlow],
        steps: [`${km - block} km faciles (${fp(p.eFast)}–${fp(p.eSlow)} /km).`, `Puis ${block} km à ${fp(p.pG)} /km, ton allure ${p.hasGoal ? 'objectif' : p.label}.`,
          p.D >= 21 ? 'Teste ce que tu boiras et mangeras le jour de la course : c\'est le moment de le faire.' : 'Allure franche mais contrôlée : tu dois finir en sachant que tu aurais pu continuer.'],
        wo: [st('active', { m: (km - block) * 1000 }, [p.eFast, p.eSlow], 'Facile'), st('active', { m: block * 1000 }, band(p.pG, 0.02), 'Allure course')] };
    }
    if (thr) {
      // seuil au milieu de la sortie : au moins 45 % de la distance en facile avant et après, 4 km au minimum
      const trotKm = sec => sec / (p.eSlow + 60);
      let min = thr.min;
      const len = m => { const b = thr.blocks ? Math.max(1, Math.round(m / 10)) : 1; return { b, km: m * 60 / p.T + trotKm(120) * (b - 1) }; };
      while (min > 15 && km - len(min).km < Math.max(4, km * 0.45)) min -= 5;
      const { b, km: hardKm } = len(min);
      if (km - hardKm < Math.max(3, km * 0.45)) return longRun(km, p); // trop courte pour loger le seuil
      const each = Math.round(min / b), easyKm = km - hardKm, before = r5(easyKm * 0.6), after = Math.max(1, r5(easyKm - before));
      const what = b > 1 ? `${b} × ${each} min à ${fp(p.T)} /km (allure seuil), 2 min de trot entre les blocs` : `${min} min en continu à ${fp(p.T)} /km (allure seuil)`;
      return { type: 'long', longQ: true, title: b > 1 ? `Sortie longue avec ${b} × ${each} min seuil` : `Sortie longue avec ${min} min tempo`, km, hard: true, pace: [p.T, p.eSlow],
        steps: [`${String(before).replace('.', ',')} km faciles (${fp(p.eFast)}–${fp(p.eSlow)} /km).`, `Puis ${what}.`, `Termine par ${String(after).replace('.', ',')} km faciles.`,
          'Le seuil se court « confortablement difficile » : quelques mots possibles, pas une phrase. Si tu dois ralentir en fin de bloc, c\'est que tu es parti trop vite.'],
        wo: [st('warmup', { m: before * 1000 }, [p.eFast, p.eSlow], 'Facile'),
          ...(b > 1 ? [rep(b, [st('active', { s: each * 60 }, band(p.T), 'Seuil'), trot(120)])] : [st('active', { s: min * 60 }, band(p.T), 'Tempo')]),
          st('cooldown', { m: after * 1000 }, [p.eFast, p.eSlow], 'Facile')] };
    }
    return { type: 'long', title: 'Sortie longue', km, hard: false, pace: [p.eFast, p.eSlow],
      steps: [`${km} km à allure facile et régulière (${fp(p.eFast)}–${fp(p.eSlow)} /km).`, 'C\'est la base de ton endurance : la vitesse ne compte pas, la régularité si.'],
      wo: [st('active', { m: km * 1000 }, [p.eFast, p.eSlow], 'Sortie longue')] };
  }

  /* Espace au maximum les séances dures dans la semaine (semaine vue comme circulaire). */
  function pickHardDays(cands, fixed, k, hardFixed = [], turn = null) {
    if (k <= 0 || !cands.length) return [];
    k = Math.min(k, cands.length);
    const gap = (a, b) => { const d = Math.abs(a - b); return Math.min(d, 7 - d); };
    let best = [], bestScore = -1;
    const all0 = [];
    const rec = (start, chosen) => {
      if (chosen.length === k) {
        for (let i = 0; i < chosen.length; i++) for (let j = i + 1; j < chosen.length; j++) if (gap(chosen[i], chosen[j]) < 2) return;
        for (const a of chosen) for (const b of hardFixed) if (gap(a, b) < 2) return;
        const all = [...fixed, ...chosen]; let mn = 7, sum = 0;
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
          if (turn !== null && j < fixed.length) continue; // v2 : l'écart entre deux jours imposés (jour fixe, sortie longue) ne se choisit pas
          const g = gap(all[i], all[j]); mn = Math.min(mn, g); sum += g;
        }
        all0.push({ c: chosen.slice(), mn, sum });
        if (mn * 100 + sum > bestScore) { bestScore = mn * 100 + sum; best = chosen.slice(); }
        return;
      }
      for (let i = start; i < cands.length; i++) rec(i + 1, [...chosen, cands[i]]);
    };
    rec(0, []);
    // variété : on tourne entre les choix bien espacés (au moins un jour de repos entre deux séances dures, écart total presque égal)
    if (turn !== null && best.length && Math.floor(bestScore / 100) >= 2) {
      const mn0 = Math.floor(bestScore / 100), sum0 = bestScore % 100;
      const ok = all0.filter(x => x.mn >= Math.min(mn0, 2) && x.sum >= sum0 - 2).sort((a, b) => b.sum - a.sum || a.c.join() .localeCompare(b.c.join()));
      best = ok[((turn % ok.length) + ok.length) % ok.length].c;
    }
    return best.length || k <= 0 ? best : pickHardDays(cands, fixed, k - 1, hardFixed, turn);
  }

  /* Choisit k jours parmi les jours disponibles, les plus régulièrement espacés possible, en gardant les jours imposés. */
  function chooseDays(avail, k, must, turn = null, rank = null) {
    must = must.filter((d, i, a) => avail.includes(d) && a.indexOf(d) === i).slice(0, k);
    if (k >= avail.length) return avail.slice();
    const rest = avail.filter(d => !must.includes(d));
    let best = null, bs = -Infinity;
    const all0 = [];
    const rec = (start, ch) => {
      if (ch.length === k - must.length) {
        const all = [...must, ...ch].sort((a, b) => a - b);
        let mn = 7, sq = 0;
        for (let i = 0; i < all.length; i++) { const g = i + 1 < all.length ? all[i + 1] - all[i] : 7 - all[i] + all[0]; mn = Math.min(mn, g); sq += g * g; }
        const score = mn * 1000 - sq;
        all0.push({ all, score, mn, r: rank ? rank(all) : 0 });
        if (score > bs) { bs = score; best = all; }
        return;
      }
      for (let i = start; i < rest.length; i++) rec(i + 1, [...ch, rest[i]]);
    };
    rec(0, []);
    // variété : une semaine sur l'autre, un autre jeu de jours aussi bien répartis
    if (turn !== null && best) {
      // à répartition égale, on garde les jeux de jours qui permettent le mieux d'espacer les séances dures
      const mn0 = Math.max(...all0.map(x => x.mn)), top = all0.filter(x => x.mn === mn0), r0 = Math.max(...top.map(x => x.r));
      const pool = top.filter(x => x.r === r0), bs0 = Math.max(...pool.map(x => x.score));
      const ok = pool.filter(x => x.score >= bs0 - 4).sort((a, b) => b.score - a.score || a.all.join().localeCompare(b.all.join()));
      best = ok[((turn % ok.length) + ok.length) % ok.length].all;
    }
    return best || avail.slice(0, k);
  }
  /* Sorties chill d'une même semaine : une plus courte, une plus longue, pour varier (moyenne inchangée). */
  const chillMix = (k, idx) => {
    const f = Array.from({ length: k }, (_, i) => (k % 2 && i === k - 1) ? 1 : i % 2 ? 1.13 : 0.87);
    const r = ((idx % k) + k) % k;
    return [...f.slice(r), ...f.slice(0, r)];
  };

  /* Construit les séances d'une semaine. */
  function buildWeek(profile, info, V, p, adj = {}) {
    const monday = info.monday;
    const avail = profile.runDays.slice().sort((a, b) => a - b).filter(d => !unavailable(profile, addDays(monday, d)) && !(profile.created && addDays(monday, d) < profile.created));
    const K = Math.min(nSess(profile) + (info.extraRun ? 1 : 0), avail.length, info.recup && info.recup.k === 1 && info.recup.len >= 2 ? 4 : 7); // semaine soutenue : une sortie de plus si un jour est libre
    const lv = info.level ?? 1;
    const date = d => addDays(monday, d);
    const out = [];
    const put = (d, s) => { if (s) out.push({ ...s, date: date(d), id: date(d) }); };
    const ex = new Set(profile.exclude || []);
    ex.delete('easy'); // ancien réglage : le footing facile n'est plus excluable
    const dist = distances(profile, p.vdot);
    // échelle de la semaine : allégée, affûtage, ressenti, reprise
    const f = (info.recup ? info.recup.vol : info.recovery ? 0.8 : info.taper ? [1, 0.75, 0.85, 0.9][info.taper] : 1) * (adj.mult || 1);
    const chillKm = Math.max(3, dist.chill * lv * f);

    if (info.phase === 'race') {
      const ct = info.cyc && info.cyc.test; // fin de cycle : test chrono le jour de la sortie longue
      if (ct && !avail.length) return out;
      const rd = ct ? (avail.includes(profile.longDay) ? profile.longDay : avail[avail.length - 1]) : dow(profile.raceDate);
      // jour J : l'objectif s'il est à portée (moins de 2 % d'écart), sinon une allure tenable d'après la forme
      const D = ct ? ct / 1000 : p.D, long = D >= 21;
      const rp = ct ? predictTime(p.vdot, ct) / D : p.gapFinal <= 0.02 ? p.pFinal : p.pR * 0.995;
      const goalLine = p.hasGoal && p.gapFinal > 0.02
        ? `Ton objectif (${fmtTime(p.pFinal * D)}) demande ${fp(p.pFinal)} /km. Ta forme indique plutôt ${fp(rp)} /km : pars à cette allure et accélère ${long ? 'sur les 5 derniers kilomètres' : 'sur le dernier kilomètre'} si tu te sens bien.`
        : `Allure cible : ${fp(rp)} /km, soit environ ${fmtTime(rp * D)}.`;
      if (ct) put(rd, { ...formTest(p, false, ct), title: `Test de fin de cycle : ${D} km chrono`, cycleTest: true });
      else put(rd, { type: 'race', title: profile.raceName || `Course ${p.label}`, km: D, hard: true, pace: [rp * 0.98, rp * 1.03],
        steps: long
          ? [goalLine, D > 40 ? 'Pas d\'échauffement : les premiers kilomètres en font office. Mange bien les trois jours avant.' : 'Échauffement de 10 min très léger avant le départ.',
              'Les premiers kilomètres doivent te paraître faciles. Bois à chaque ravitaillement, avant d\'avoir soif.']
          : [goalLine, 'Échauffement de 15 min avec quelques accélérations, 10 min avant le départ.', 'Premier kilomètre légèrement plus lent que l\'allure, puis installe-toi. Le dernier kilomètre se court au courage.'],
        wo: [st('active', { m: Math.round(D * 1000) }, [rp * 0.98, rp * 1.03], 'Course')] });
      const days = avail;
      const before = days.filter(d => d < rd);
      let slots = Math.max(0, K - 1); // la course compte comme une séance
      const tune0 = before.filter(d => d <= rd - 3).pop();
      const tune = tune0 !== undefined && slots > 0 ? (slots--, tune0) : undefined;
      const eve = before.includes(rd - 1) && slots > 0 ? (slots--, rd - 1) : null;
      const restAfter = ct || !(v2From => !!v2From && monday >= v2From && monday >= (profile.v3From || '2026-12-14'))(profile.v2From) ? 1 : D >= 42 ? 7 : D >= 21 ? 3 : D >= 10 ? 2 : 1;
      const freeDays = days.filter(d => d !== rd && d !== eve && d !== tune && (d < rd || d > rd + restAfter));
      const keep = new Set(chooseDays(freeDays, Math.min(slots, freeDays.length), []));
      if (eve !== null) put(eve, { ...easy(3, p), title: ct ? 'Déblocage veille du test' : 'Déblocage veille de course', steps: ['15 à 20 min très faciles, puis 3 lignes droites relâchées. Rien de plus.'],
        wo: [st('active', { s: 18 * 60 }, [p.eFast, p.eSlow], 'Très facile'), rep(3, [st('active', { s: 15 }, null, 'Ligne droite'), st('rest', { s: 45 }, null, 'Marche')])] });
      // [km, texte, récupération, répétitions, mètres, secondes de récup]
      const TUNE = { 5: [6, '4 × 400 m', '1 min 30 de trot entre chaque', 4, 400, 90], 10: [7, '3 × 1000 m', '2 min de trot entre chaque', 3, 1000, 120],
        21.1: [8, '2 × 2000 m', '3 min de trot entre les deux', 2, 2000, 180], 42.195: [8, '4 km en continu', 'sans forcer', 1, 4000, 0] }[D];
      const tuneMain = TUNE[3] > 1 ? [rep(TUNE[3], [st('active', { m: TUNE[4] }, band(rp, 0.02), 'Allure'), trot(TUNE[5])])] : [st('active', { m: TUNE[4] }, band(rp, 0.02), 'Allure')];
      if (tune !== undefined) put(tune, Q('allure', 'Rappel d\'allure', TUNE[0], [rp, p.eSlow], [warm(p), `${TUNE[1]} à ${fp(rp)} /km, ${TUNE[2]}. Juste pour garder les sensations.`, cool()], tuneMain));
      for (const d of freeDays) if (keep.has(d)) put(d, easy(Math.max(3, d > rd ? Math.min(dist.chill * 0.5, 5) : Math.min(dist.chill * 0.6, 6)), p));
      return out.sort((a, b) => a.date < b.date ? -1 : 1);
    }

    // version 2 (semaines à partir de profile.v2From) : jours et séances qui varient, deux séances dures dès 3 sorties
    const v2 = !!profile.v2From && monday >= profile.v2From;
    const turn = v2 ? info.idx : null;
    const pinned0 = avail.filter(d => prefOf(profile, d) && (ex.has('long') || d !== profile.longDay));
    // note d'un jeu de jours : écart (plafonné à 2) qu'on peut laisser entre les séances dures et la sortie longue
    const gap7 = (a, b) => Math.min(Math.abs(a - b), 7 - Math.abs(a - b));
    // troisième vraie séance dès 4 sorties, pour un coureur confirmé, selon l'objectif :
    // objectif ambitieux (2 % ou plus au-delà de la forme) → chaque semaine ; sinon une semaine sur deux.
    // Marathon : une semaine sur deux, et seulement avec un objectif ambitieux (les sorties longues pèsent déjà lourd).
    const ambitious = p.hasGoal && p.gapFinal >= 0.02;
    const want3 = v2 && K >= 4 && p.vdot >= 36 && V >= 25 && (info.phase === 'dev' || info.phase === 'spec') && !info.recovery && !info.taper
      && (info.hard || (p.D >= 42 ? ambitious && info.idx % 2 === 0 : ambitious || info.idx % 2 === 0));
    // séances dures : au moins un jour d'écart entre elles (2 = idéal), et autant que possible avec la sortie longue
    const rankDays = set => {
      const L = ex.has('long') || !set.includes(profile.longDay) ? null : profile.longDay;
      const hp = pinned0.filter(d => set.includes(d) && prefOf(profile, d) !== 'easy');
      const c = set.filter(d => d !== L && !pinned0.includes(d)), k = Math.max(0, Math.min((want3 ? 3 : K >= 3 ? 2 : 1) - hp.length, c.length));
      let best = 0;
      const rec = (start, ch) => {
        if (ch.length === k) {
          // d'abord l'écart entre séances dures, puis l'écart avec la sortie longue (pas de séance dure la veille si on peut l'éviter)
          let g = 7, gl = 7;
          const all = [...hp, ...ch];
          for (let i = 0; i < all.length; i++) { if (L !== null && ch.includes(all[i])) gl = Math.min(gl, gap7(all[i], L)); for (let j = i + 1; j < all.length; j++) g = Math.min(g, gap7(all[i], all[j])); }
          best = Math.max(best, Math.min(g, 2) * 3 + Math.min(gl, 2)); return;
        }
        for (let i = start; i < c.length; i++) rec(i + 1, [...ch, c[i]]);
      };
      rec(0, []);
      return best;
    };
    const days = chooseDays(avail, K, [...(ex.has('long') ? [] : [profile.longDay]), ...pinned0], turn, v2 ? rankDays : null);
    const n = days.length;
    const longDay = days.includes(profile.longDay) ? profile.longDay : days[n - 1];
    const pins = days.filter(d => (ex.has('long') || d !== longDay) && prefOf(profile, d));
    const qPins = pins.filter(d => prefOf(profile, d) !== 'easy'), easyPins = pins.filter(d => prefOf(profile, d) === 'easy');
    // un seul jour disponible : la sortie longue (la plus utile), sans séance dure
    const hasLong = (n >= 2 || n === 1) && !ex.has('long');
    let okKey = k => !ex.has(FAM[k]) && !(adj.noVma && FAM[k] === 'vma');
    const rk = p.D === 5 && p.hasGoal ? '5g' : p.D, add = v2 && (ROT_ADD[rk] || {})[info.phase];
    const rot = ROT[rk][info.phase].map((fam, i) => add ? [...fam, ...(add[i] || [])] : fam);
    const beginner = v2 ? p.vdot < 33 || (profile.baseKm ?? 15) < 10 : p.vdot < 40;
    // semaine allégée : volume réduit, mais deux vraies séances (plus courtes) dès 4 sorties pour un coureur confirmé
    let nQ = !rot.flat().some(okKey) ? 0 : info.recup ? info.recup.q : info.recovery ? (v2 && n >= 4 && !beginner ? 2 : 1) : info.taper === 1 ? 1 : info.phase === 'reprise' ? (v2 && n >= 3 && !beginner ? 2 : 1) : (n >= 3 ? 2 : 1);
    if (n === 1 && hasLong) nQ = 0;
    if (n <= 3 && beginner) nQ = Math.min(nQ, 1); // débutant sur 3 jours : une seule séance dure, le reste en endurance
    const q3 = want3 && nQ === 2 && n >= 4;
    if (q3) nQ = 3;
    if (adj.maxQ !== undefined) nQ = Math.min(nQ, adj.maxQ);
    // seuil dans la sortie longue (profile.longQ) : plus proposé dans l'appli, gardé pour des variantes de sortie longue.
    // Elle compte alors comme une des séances dures de la semaine.
    const lqOn = hasLong && n >= 2 && profile.longQ && monday > profile.longQ && !ex.has('seuil') && !adj.noVma && !adj.maxQ
      && (info.phase === 'dev' || info.phase === 'spec') && !info.recovery && !info.taper && !(c0 => c0.lrp && info.phase === 'spec' && info.idx % 2 === 0)(DIST[p.D]);
    // jours fixes d'abord (club) ; un jour fixe de seuil suffit, et la sortie longue doit pouvoir loger 15 min de seuil
    const lkEst = dist.long * lv * f;
    const gapL = d => Math.min(Math.abs(d - longDay), 7 - Math.abs(d - longDay));
    const longHard = lqOn && nQ > Math.min(qPins.length, nQ) && !qPins.slice(0, nQ).some(d => prefOf(profile, d) === 'seuil' || gapL(d) < 2)
      && lkEst >= Math.max(8, 15 * 60 / p.T / 0.45)
      && (nQ === 1 || rot.flat().some(k => okKey(k) && FAM[k] !== 'seuil')); // sinon deux séances de seuil dans la semaine
    if (longHard) nQ -= 1;
    const cands = days.filter(d => (!hasLong || d !== longDay) && !pins.includes(d));
    const usedPins = qPins.slice(0, nQ);
    const qDays = [...usedPins, ...pickHardDays(cands, [...(hasLong ? [longDay] : []), ...usedPins], nQ - usedPins.length, [...usedPins, ...(longHard ? [longDay] : [])], turn).sort((a, b) => a - b)];
    nQ = qDays.length;
    const scale = (info.recup ? 0.7 : info.recovery ? 0.7 : info.taper ? [1, 0.6, 0.75, 0.85][info.taper] : 1) * (adj.scale || 1);
    // les séances dures se dosent sur le volume réel de la semaine (distances choisies), pas seulement sur la référence
    // (la sortie en plus d'une semaine soutenue ne grossit pas les séances dures)
    const Vq = Math.max(V, ((hasLong ? dist.long : 0) + dist.chill * Math.max(0, n - nQ - (hasLong ? 1 : 0) - (info.extraRun ? 1 : 0))) * lv + 9 * nQ);
    const c = DIST[p.D];
    // sortie longue : 3 h au plus ; séance dure : jamais plus longue que la sortie longue, 1 h 40 au plus
    const fl = info.taper ? [1, 0.6, 0.8, 0.9][info.taper] * (adj.mult || 1) : f; // dernière sortie longue : nettement raccourcie
    const longKm = hasLong ? Math.max(4, Math.min(dist.long * lv, c.longMax * 1.1, 180 * 60 / ((p.eFast + p.eSlow) / 2)) * fl) : 0;
    const qMax = Math.min(Math.max(longKm, chillKm * 1.3, 7) * 1.1, 100 * 60 / ((p.eSlow + p.pR) / 2));
    if (longHard) { const ok0 = okKey, ok1 = k => ok0(k) && FAM[k] !== 'seuil'; if (rot.flat().some(ok1)) okKey = ok1; }
    const allKeys = [...new Set(rot.flat())].filter(okKey);
    /* Version 3 (à partir du 14 décembre 2026) : une séance dure est une vraie séance pour le niveau du coureur.
       - minimum de travail rapide selon la forme (VDOT) et la plus grosse séance de fractions récente ;
       - le seuil compte pour 75 % dans le plafond d'intensité (il fatigue moins que la VMA ou l'allure course) ;
       - trop d'intensité : une seule séance est allégée, les autres gardent leur taille ;
       - échauffement et retour au calme plus longs pour les coureurs confirmés. */
    const v3 = v2 && monday >= (profile.v3From || '2026-12-14');
    const lvlKm = clamp((p.vdot - 30) * 0.15, 0, 5); // VDOT 40 → 1,5 km de fractions, 50 → 3 km, 60 → 4,5 km
    const seuilMin = clamp((p.vdot - 30) * 0.8, 0, 24); // minutes au seuil
    const floorOf = (key, base) => {
      if (!v3 || info.taper || adj.maxQ !== undefined || adj.noVma) return 0;
      const fl = FAM[key] === 'seuil' ? seuilMin * 60 / p.T : Math.max(lvlKm, Math.min((adj.fastHist || 0) * 0.75, lvlKm * 1.3));
      return fl * Math.min(1, base);
    };
    const wu = v3 && p.vdot >= 50 ? 3 : v3 && p.vdot >= 44 ? 2.5 : WU, cd = v3 && p.vdot >= 44 ? 2 : CD;
    const fit = (key, sc, base = sc, fm = 1) => {
      let q = W[key](Vq, p, sc);
      for (const k of [0.85, 0.7, 0.55, 0.4]) { if (q.km <= qMax) break; q = W[key](Vq, p, sc * k); }
      const fl = floorOf(key, base) * fm;
      if (fl > 0 && workKm(q) < fl * 0.97) {
        for (let s2 = sc + 0.05; s2 <= 3; s2 += 0.05) { const q2 = W[key](Vq, p, s2); if (q2.km > qMax) break; if (workKm(q2) > workKm(q)) q = q2; if (workKm(q) >= fl * 0.97) break; }
      }
      if (q.km > qMax) { // échauffement 1,5 km et retour au calme 1 km
        q = { ...q, km: r5(q.km - 1), steps: [warm(p, 1.5), ...q.steps.slice(1, -1), cool(1)], wo: q.wo.slice() };
        q.wo[0] = { ...q.wo[0], m: 1500 }; q.wo[q.wo.length - 1] = { ...q.wo[q.wo.length - 1], m: 1000 };
      } else if (wu + cd > WU + CD) { // coureur confirmé : échauffement et retour au calme plus longs, dans la limite de taille
        const extra = Math.min(wu + cd - WU - CD, qMax - q.km);
        if (extra >= 0.5) {
          const ew = Math.min(wu - WU, extra), ec = r5(extra - ew), w1 = WU + ew, c1 = CD + ec;
          q = { ...q, km: r5(q.km + extra), steps: [warm(p, w1), ...q.steps.slice(1, -1), cool(c1)], wo: q.wo.slice() };
          q.wo[0] = { ...q.wo[0], m: w1 * 1000 }; q.wo[q.wo.length - 1] = { ...q.wo[q.wo.length - 1], m: c1 * 1000 };
        }
      }
      return q;
    };
    const wk = q => workKm(q) * (v3 && q.type === 'seuil' ? 0.75 : 1); // poids dans le plafond d'intensité
    const qs = [], keys = [];
    // troisième séance : l'allure course en priorité (le plus spécifique à l'objectif), sinon toute autre séance autorisée
    const third0 = [...new Set(Object.values(ROT[rk]).flat(2))].filter(k => FAM[k] === 'allure' && (p.hasGoal || k !== 'obj') && okKey(k));
    const third = third0.length ? third0 : [...new Set(rot.flat())].filter(okKey);
    const pickQ = (i, sc) => {
      // une seule séance : alterne d'une semaine à l'autre entre les deux familles
      // version 3 : la semaine qui précède celle de la course (et tout l'affûtage d'un semi ou d'un marathon), la première séance
      // est à l'allure de course : l'affûtage baisse le volume mais garde l'intensité spécifique
      const fam = v3 && (info.toRace === 1 || (p.D >= 21 && info.taper)) && i === 0 && third0.length ? third0 : longHard ? rot[0] : nQ === 1 ? rot[((info.idx % rot.length) + rot.length) % rot.length] : i < rot.length ? rot[i] : third;
      // familles exclues retirées ; si toute la famille l'est, on pioche dans l'autre
      let list = fam.filter(okKey);
      if (!list.length) list = allKeys;
      const at = ((Math.floor(info.idx / (nQ === 1 ? 2 : 1)) % list.length) + list.length) % list.length;
      // ordre de préférence : la rotation, puis les autres séances autorisées ; jamais deux fois la même séance dans la semaine
      const order = [...list.slice(at), ...list.slice(0, at), ...allKeys].filter((k, j, a) => a.indexOf(k) === j);
      // et pas deux séances du même format (400 m vite puis 400 m allure course, 1000 m seuil puis 1000 m allure)
      const SAME = { v400: 'a400', a400: 'v400', a1000: 'cruise', cruise: 'a1000' };
      const fresh0 = order.filter(k => !keys.slice(0, i).includes(k));
      const fresh1 = fresh0.filter(k => !keys.slice(0, i).includes(SAME[k]));
      const fresh = fresh1.length ? fresh1 : fresh0;
      if (!fresh.length) return [null, null];
      // version 3 : pas deux séances de fractions de même longueur dans la semaine (11 × 400 m vite puis 11 × 400 m allure objectif)
      const repM = q => { const r = (q.wo || []).find(x => x.rep); const a = r && r.steps.find(x => x.k === 'active'); return a && a.m ? a.m : null; };
      const taken = qs.slice(0, i).map(q => q && repM(q)).filter(Boolean);
      if (v3 && taken.length) for (const k of fresh) { const q = fit(k, sc, baseOf(i)); if (q.km <= qMax && !taken.includes(repM(q))) return [k, q]; }
      for (const k of fresh) { const q = fit(k, sc, baseOf(i)); if (q.km <= qMax) return [k, q]; }
      return fresh.map(k => [k, fit(k, sc, baseOf(i))]).sort((a, b) => a[1].km - b[1].km)[0];
    };
    // sortie de la phase de reprise : la deuxième séance dure arrive en douceur la première semaine
    const prevInfo = weekInfo(profile, addDays(monday, -7));
    // minimum par séance : suit les allègements (semaine allégée, sortie de reprise), pas la légère réduction de la 3e séance
    const baseOf = i => scale * (ease(i) < 0.8 ? ease(i) : 1);
    const ease = i => i === 2 ? 0.85 : i === 1 && (prevInfo.phase === 'reprise' || info.phase === 'reprise') && (info.phase !== 'reprise' || v2) ? (info.phase === 'reprise' ? 0.75 : 0.7) : 1;
    // minutes de seuil dans la sortie longue (même dosage qu'un tempo), en blocs une semaine sur deux
    let thr = longHard ? { min: Math.max(15, Math.round(clamp(Vq * 0.6, 15, 30) * scale / 5) * 5), blocks: info.idx % 2 === 0 } : null;
    const longWork = () => thr ? thr.min * 60 / p.T : 0;
    for (let i = 0; i < nQ; i++) { const [k, q] = pickQ(i, scale * ease(i)); keys[i] = k; qs[i] = q; }
    // plus assez de séances différentes (familles exclues) : on garde d'abord les jours fixes
    if (qs.some(q => !q)) {
      const ok = keys.map((k, i) => [k, qs[i]]).filter(x => x[1]);
      keys.length = qs.length = 0; ok.forEach(([k, q]) => { keys.push(k); qs.push(q); });
      qDays.length = ok.length; nQ = ok.length;
    }
    const key3 = q3 ? keys[2] : null; // la troisième séance remplace une sortie chill
    // deux séances dures sans jour fixe : leur ordre dans la semaine s'inverse une semaine sur deux
    if (v2 && nQ >= 2 && !usedPins.length) { const r = info.idx % nQ; keys.push(...keys.splice(0, r)); qs.push(...qs.splice(0, r)); }
    for (let j = 0; j < Math.min(usedPins.length, nQ); j++) {
      const F = PREF_FAM[prefOf(profile, qDays[j])];
      if (!F || (keys[j] && F.includes(FAM[keys[j]]))) continue;
      const i = keys.findIndex((k, i) => i > j && k && F.includes(FAM[k]));
      if (i > 0) { [keys[i], keys[j]] = [keys[j], keys[i]]; [qs[i], qs[j]] = [qs[j], qs[i]]; continue; }
      const alt = [...rot.flat(), ...Object.keys(FAM)].filter((k, x, a) => a.indexOf(k) === x && okKey(k) && F.includes(FAM[k]) && !keys.includes(k));
      if (alt.length) { const k = alt[((info.idx % alt.length) + alt.length) % alt.length]; keys[j] = k; qs[j] = fit(k, scale * ease(j), baseOf(j)); }
    }
    for (let i = nQ - 1; i >= 0; i--) if (!qs[i]) { qs.splice(i, 1); keys.splice(i, 1); qDays.splice(i, 1); }
    nQ = qs.length;
    const capI = () => v2 && q3 && nQ >= 3 ? 0.27 : 0.25; // après retrait de la 3e séance : retour à 25 %
    // intensité : au plus 25 % du volume de la semaine en travail rapide (principe 80/20, adapté aux petits volumes)
    const volOf = () => longKm + chillKm * Math.max(0, n - nQ - (hasLong ? 1 : 0)) + qs.reduce((a, q) => a + q.km, 0);
    const lightI = () => nQ >= 2 ? qDays.map((d, j) => j).filter(j => !usedPins.includes(qDays[j]) && qs[j] && !qs[j].test).pop() : undefined;
    let jl = -1;
    if (v3) {
      const j = lightI();
      if (j !== undefined) for (const k of [0.85, 0.7, 0.55, 0.4]) {
        if (volOf() < 15 || qs.reduce((a, q) => a + wk(q), 0) + longWork() <= volOf() * capI()) break;
        qs[j] = fit(keys[j], scale * k * ease(j), baseOf(j), 0.75); jl = j;
      }
    }
    for (const k of [0.85, 0.7, 0.55, 0.4]) {
      const work = qs.reduce((a, q) => a + wk(q), 0) + longWork(), vol = volOf();
      if (vol < 15 || work <= vol * capI()) break;
      for (let i = 0; i < nQ; i++) if (i !== jl) qs[i] = fit(keys[i], scale * k * ease(i), baseOf(i));
    }
    // toujours trop d'intensité pour le volume (petit volume, deux séances au minimum) : une seule séance dure
    // (à 3 sorties par semaine, deux vraies séances : on tolère un peu plus d'intensité avant d'en retirer une)
    if ((nQ > 1 || (nQ && longHard)) && volOf() >= 15 && qs.reduce((a, q) => a + wk(q), 0) + longWork() > volOf() * (capI() + (v2 && (n <= 3 || q3) ? 0.04 : 0.01))) {
      // on retire une séance hors jour fixe ; s'il n'y en a pas, la sortie longue redevient classique
      const i = qDays.map((d, j) => j).filter(j => !usedPins.includes(qDays[j])).pop();
      if (i !== undefined) { qs.splice(i, 1); keys.splice(i, 1); qDays.splice(i, 1); nQ = qs.length; } else thr = null;
    }
    // test de forme toutes les 6 semaines (semaines 5, 11, 17…), et dès la semaine 2 si aucun chrono ne cale la forme,
    // hors semaine allégée, affûtage et fin de préparation
    const afterRace = !!profile.raceDate && profile.raceDate < monday && diffDays(profile.raceDate, monday) < 28;
    if (nQ && ((!info.cyc && info.idx % 6 === 4) || (adj.calib && info.idx === 1)) && !info.recovery && !info.taper && !(v3 && afterRace) && (info.toRace === null || info.toRace > 2) && !adj.noVma && !adj.noTest) {
      const t = formTest(p, longKm < 10 || p.vdot < 40);
      const free = i => !usedPins.includes(qDays[i]);
      let ti = qs.findIndex((x, i) => free(i) && x.type !== 'seuil');
      if (ti < 0) ti = qs.findIndex((x, i) => free(i));
      // jamais sur un jour fixe (séance du club) : pas de test cette semaine-là
      if (ti >= 0 && t.km <= Math.max(qMax, 8)) qs[ti] = t;
      // coureur confirmé : même échauffement et retour au calme que ses autres séances
      if (ti >= 0 && qs[ti] === t && wu + cd > WU + CD) {
        const w1 = Math.max(2.5, wu), extra = w1 - 2.5 + cd - CD;
        if (extra >= 0.5 && t.km + extra <= Math.max(qMax, 8)) {
          const wo = t.wo.slice(); wo[0] = { ...wo[0], m: w1 * 1000 }; wo[wo.length - 1] = { ...wo[wo.length - 1], m: cd * 1000 };
          qs[ti] = { ...t, km: r5(t.km + extra), wo, steps: [warm(p, w1), ...t.steps.slice(1, -1), cool(cd)] };
        }
      }
    }
    // semi et marathon : une sortie longue sur deux finit à allure course pendant la phase spécifique
    let block = 0;
    if (hasLong && c.lrp && info.phase === 'spec' && !info.recovery && !info.taper && info.idx % 2 === 0) {
      const prog = info.cyc ? clamp((info.cyc.w - 3) / 3, 0, 1) : clamp((c.spec - info.toRace) / c.spec, 0, 1);
      block = c.lrp[0] + (c.lrp[1] - c.lrp[0]) * prog;
    } else if (v3 && hasLong && !nQ && info.phase === 'spec' && !info.recovery && p.D <= 10) {
      // version 3 : sans séance dure (débutant, 2 sorties), un peu d'allure course en fin de sortie longue avant la course,
      // comme dans les plans débutants (1 km, puis 2 ; 1 km la semaine d'avant)
      block = info.taper || (info.toRace !== null && info.toRace > 3) ? 1 : 2;
    }
    const easyDays = days.filter(d => d !== (hasLong ? longDay : -1) && !qDays.includes(d));
    let lk = longKm, ck = chillKm;
    const others = () => qs.reduce((a, q) => a + q.km, 0) + ck * easyDays.length;
    // semaine allégée ou d'affûtage : toujours plus légère que la semaine normale correspondante
    if ((info.recovery || info.taper) && !adj.normal) {
      const normal = buildWeek(profile, { ...info, recovery: false, taper: 0 }, V, p, { ...adj, normal: true }).reduce((a, x) => a + x.km, 0);
      const cap = normal * f / (adj.mult || 1);
      const extra = lk + others() - cap;
      // seules les sorties chill sont raccourcies (au plus de 40 %) : la sortie longue et les séances gardent leur dosage
      if (extra > 0.5 && easyDays.length) ck = Math.max(3, chillKm * 0.6, ck - extra / easyDays.length);
    }
    // distances proposées (pas encore choisies) : la sortie longue ne dépasse pas la moitié de la semaine
    // (plafond calculé sur une taille de séance dure stable, pour que la sortie longue ne fasse pas le yoyo)
    const othersRef = () => Math.max(others(), 8 * nQ * (adj.mult || 1) + ck * easyDays.length);
    if (hasLong && !dist.set && n >= 3 && lk > othersRef()) lk = Math.max(Math.min(lk, othersRef()), Math.min(lk, 8));
    // contrôle final de l'intensité, sur les distances définitives (le test de forme reste tel quel)
    const finalVol = () => (hasLong ? lk : 0) + ck * easyDays.length + qs.reduce((a, q) => a + q.km, 0);
    for (const k of [0.85, 0.7, 0.55, 0.4]) {
      const work = qs.reduce((a, q) => a + wk(q), 0) + longWork(), vol = finalVol();
      if (vol < 20 || work <= vol * capI()) break;
      const j = v3 ? lightI() : undefined;
      const next = qs.map((q0, i) => { if (q0.test || !keys[i]) return q0; const q = fit(keys[i], scale * k * ease(i), baseOf(i), i === j ? 0.75 : 1); return q.km < q0.km || workKm(q) < workKm(q0) ? q : q0; });
      const nv = (hasLong ? lk : 0) + ck * easyDays.length + next.reduce((a, q) => a + q.km, 0);
      if (hasLong && !dist.set && lk / nv > 0.55) break; // sans réduire au point que la sortie longue pèse plus de la moitié de la semaine
      next.forEach((q, i) => { qs[i] = q; });
    }
    // troisième séance : elle prend la place d'une sortie chill, sans faire baisser le volume de la semaine
    // (échauffement et retour au calme allongés, dans la limite de taille d'une séance dure)
    const i3 = key3 ? keys.indexOf(key3) : -1;
    const padOk = q => q && !q.test && q.wo[0].k === 'warmup' && q.wo[q.wo.length - 1].k === 'cooldown';
    let deficit = i3 >= 0 && qs[i3] ? ck - qs[i3].km : 0;
    const order = i3 >= 0 ? [i3, ...qs.map((q, i) => i).filter(i => i !== i3)] : [];
    for (const i of order) {
      if (!padOk(qs[i]) || deficit < 1) continue;
      const q = qs[i], extra = r5(Math.min(deficit, qMax - q.km, 4));
      if (extra >= 1) {
        deficit -= extra;
        const w0 = q.wo[0].m / 1000, c0 = q.wo[q.wo.length - 1].m / 1000, ew = r5(extra * 0.6), ec = extra - ew;
        const wo = q.wo.slice(); wo[0] = { ...wo[0], m: (w0 + ew) * 1000 }; wo[wo.length - 1] = { ...wo[wo.length - 1], m: (c0 + ec) * 1000 };
        qs[i] = { ...q, km: r5(q.km + extra), wo, steps: [warm(p, w0 + ew), ...q.steps.slice(1, -1), cool(c0 + ec)] };
      }
    }
    if (hasLong) put(longDay, longRun(lk, p, block, thr));
    qDays.forEach((d, i) => put(d, usedPins.includes(d) ? { ...qs[i], pinned: true,
      steps: ['Ton jour fixe : si la séance prévue sur place (club, groupe) est différente, fais-la. Elle comptera comme faite.', ...qs[i].steps] } : qs[i]));
    const mix = chillMix(easyDays.length, info.idx);
    easyDays.forEach((d, i) => {
      const km = Math.max(3, Math.min(c.perDay, ck * (easyPins.includes(d) ? 1 : mix[i])));
      put(d, qPins.includes(d) ? { ...easy(km, p), note: 'Ton jour habituel de séance dure : cette semaine, reste en endurance.' } : easy(km, p));
    });
    return out.sort((a, b) => a.date < b.date ? -1 : 1);
  }

  /* Plan d'une semaine donnée, calculé d'après tout ce qui a été couru AVANT son lundi. */
  function planWeek(profile, runs, monday) {
    const { ref, why, lvl } = planRef(profile, runs, monday);
    return weekCore(profile, runs, monday, ref, why, lvl);
  }
  function weekCore(profile, runs, monday, ref, why, lvl = 1) {
    const info = { ...weekInfo(profile, monday), monday };
    const form = formAt(profile, runs, monday);
    const peak = goalPeak(profile, form.vdot);
    const feel = feelAdj(profile, monday), back = afterPause(profile, monday);
    const adj = { longest: Math.max(0, ...runs.filter(r => !r.manual && r.date < monday && r.date >= addDays(monday, -42)).map(r => r.distance / 1000)) }, adjust = [];
    let mult = 1, ramp = 1.1, bump = 0;
    adj.fastHist = fastHist(runs, monday, form.vdot);
    adj.calib = !form.solid; // forme lue sur des sorties faciles seulement : un premier test dès la semaine 2
    if (feel.pain) { mult *= 0.85; adj.maxQ = 1; adj.noVma = true; adjust.push('douleur signalée : une seule séance dure, sans fractionné court. Si elle persiste, consulte'); }
    else if (feel.tired) { mult *= 0.9; adj.scale = 0.9; adjust.push('séances ressenties difficiles : semaine un peu allégée'); }
    else if (feel.fresh) { ramp = 1.12; bump = 0.4; adjust.push('séances ressenties faciles : allures légèrement relevées'); }
    if (back) {
      const R = { injury: [[0.5, 0, true, true], [0.7, 1, true, true], [0.85, 2, true]], ill: [[0.6, 1, true, true], [0.85, 2]], break: [[0.9, 1]] }[back.kind] || [];
      const r = R[back.w];
      if (r) {
        mult *= r[0]; adj.maxQ = Math.min(adj.maxQ ?? 9, r[1]); if (r[2]) adj.noVma = true; 
        adjust.push(`reprise après ${{ injury: 'blessure', ill: 'maladie', break: 'coupure' }[back.kind] || 'pause'} (semaine ${back.w + 1})`);
      }
    }
    const p = pacesFor(form.vdot + bump, profile.goalTime || null, distOf(profile), goalProgress(profile, info));
    if (back || feel.pain || feel.tired) adj.noTest = true;
    // semaine soutenue : une sortie de plus si un jour est libre ; sinon +10 % de volume et des distances un peu plus longues
    info.extraRun = info.hard && profile.runDays.filter(d => !unavailable(profile, addDays(monday, d))).length > nSess(profile);
    const boost = info.hard && !info.extraRun;
    const V = targetKm(profile, info, ref, peak, ramp) * mult * (boost ? 1.1 : 1);
    adj.mult = mult;
    // niveau : les distances des réglages sont un repère (100 %). Le programme part un peu en dessous et progresse
    // de 3 % par semaine bien suivie, jusqu'au volume utile pour l'objectif (au plus +25 %).
    const dist = distances(profile, form.vdot);
    const n0 = nSess(profile), hl0 = n0 >= 2 && !(profile.exclude || []).includes('long'), q0 = n0 >= 3 ? 2 : 1;
    const R0 = (hl0 ? dist.long : 0) + dist.chill * Math.max(0, n0 - q0 - (hl0 ? 1 : 0)) + 9 * Math.min(q0, n0);
    const lmax = clamp(peak / Math.max(R0, 1), 1, 1.25);
    info.level = Math.min(lvl, lmax) * (boost ? 1.08 : 1);
    let sessions = buildWeek(profile, info, V, p, adj);
    if (info.toRace === 1 && profile.raceDate && !!profile.v2From && monday >= profile.v2From && monday >= (profile.v3From || '2026-12-14')) sessions = nearRace(profile, sessions, p);
    const planned = sessions.reduce((a, x) => a + x.km, 0);
    const offDays = profile.runDays.map(d => addDays(monday, d)).filter(d => unavailable(profile, d));
    return { ...info, lmax, ref, why: [why, ...adjust].filter(Boolean).join(' ; ') || null, target: planned, peak, shortfall: 0, dist,
      offDays, pause: inPause(profile, addDays(monday, 6)) || inPause(profile, monday), vdot: form.vdot, measured: form.measured, paces: p, sessions };
  }

  // ---------- suivi de la semaine ----------
  /* Rapproche séances prévues et sorties ; une séance passée sans sortie est « manquée »
     seulement si l'import couvre ce jour ou si tu l'as marquée toi-même. */
  function track(profile, runs, week, today, coveredUntil) {
    const marks = profile.marks || {};
    const byDate = {};
    for (const r of runs) (byDate[r.date] = byDate[r.date] || []).push(r);
    const used = new Set(), st = {};
    const sessions = week.sessions.map(s => ({ ...s }));
    const end = addDays(week.monday, 6);
    const unlink = profile.unlink || {};
    const doneSt = rs => ({ status: rs.every(r => r.manual) ? 'claimed' : 'done', runs: rs });
    for (const s of sessions) if (byDate[s.date] && !unlink[s.id]) { st[s.id] = doneSt(byDate[s.date]); used.add(s.date); }
    for (const s of sessions) {
      if (st[s.id]) continue;
      if (unlink[s.id]) used.add(s.date);
      if ((profile.swaps || {})[s.id]) { st[s.id] = { status: 'replaced', swap: profile.swaps[s.id] }; continue; }
      if (marks[s.id] === 'missed') { st[s.id] = { status: 'missed' }; continue; }
      if (s.date >= today) { st[s.id] = { status: s.date === today ? 'today' : 'upcoming' }; continue; }
      let hit = null;
      for (const off of [1, -1, 2, -2]) {
        const d = addDays(s.date, off);
        if (!unlink[s.id] && byDate[d] && !used.has(d) && d >= week.monday && d <= end && d <= today && !sessions.some(o => o.date === d)) { hit = d; break; }
      }
      if (hit) { used.add(hit); st[s.id] = { ...doneSt(byDate[hit]), shifted: true }; continue; }
      /* Pas de sortie : manquée si l'import couvre ce jour. Si une sortie plus récente est importée, on demande ;
         sans réponse 3 jours après la fin de la semaine (le jeudi suivant), elle compte comme manquée. */
      const later = s.date >= MISS_FROM && runs.some(r => !r.manual && r.date > s.date), deadline = addDays(week.monday, 10);
      if (coveredUntil && s.date <= coveredUntil) st[s.id] = { status: 'missed' };
      else if (later && today >= deadline) st[s.id] = { status: 'missed', auto: true };
      else st[s.id] = { status: 'pending', ask: later, deadline };
    }
    // séance dure manquée : reportée sur un footing à venir, jamais collée à une autre séance dure.
    // Un report décidé est mémorisé (newMoves) pour rester valable une fois le jour passé.
    const notes = [], newMoves = {};
    const moves = profile.moves || {};
    const hardOn = d => sessions.some(o => o.date === d && o.hard && !o.skipped);
    for (const s of sessions) {
      if (!s.hard || s.type === 'race' || s.type === 'long' || (st[s.id].status !== 'missed' && !moves[s.id])) continue; // sortie longue avec seuil : pas reportée
      let slot = moves[s.id] ? sessions.find(o => o.id === moves[s.id] && !o.moved) : null;
      if (!slot && !moves[s.id] && week.phase !== 'race') {
        slot = sessions.find(o => o.type === 'easy' && !o.moved && o.date > s.date
          && (st[o.id].status === 'today' || st[o.id].status === 'upcoming') && !hardOn(addDays(o.date, -1)) && !hardOn(addDays(o.date, 1)));
        if (slot) newMoves[s.id] = slot.id;
      }
      if (slot) {
        Object.assign(slot, { type: s.type, title: s.title, km: s.km, hard: true, pace: s.pace, steps: s.steps, wo: s.wo, moved: true, note: `Reportée depuis ${DAYS[dow(s.date)].toLowerCase()}, à la place d'une sortie chill.` });
        s.skipped = true; st[s.id] = { status: 'moved' };
        notes.push(`« ${s.title} » manquée ${DAYS[dow(s.date)].toLowerCase()} : reportée à ${DAYS[dow(slot.date)].toLowerCase()}.`);
      } else notes.push(`« ${s.title} » manquée ${DAYS[dow(s.date)].toLowerCase()} : pas de rattrapage cette semaine, on n'empile pas les séances dures.`);
    }
    // garde-fou : charge des 7 derniers jours nettement au-dessus de l'habitude
    const acute = kmBetween(runs, addDays(today, -6), today), chronic = Math.max(kmBetween(runs, addDays(today, -27), today) / 4, (week.target || 0) * 0.9);
    const history = runs.some(r => r.date <= addDays(today, -21));
    if (history && chronic >= 10 && acute / chronic > 1.6) {
      const nx = sessions.find(s => s.hard && s.type !== 'race' && !s.skipped && s.date >= today && s.date <= addDays(today, 3) && st[s.id].status !== 'done' && st[s.id].status !== 'claimed');
      if (nx) {
        const old = nx.title;
        Object.assign(nx, nx.type === 'long' ? { ...longRun(nx.km * 0.85, week.paces), longQ: false } : easy(nx.km * 0.8, week.paces), { note: 'Allégée : tes 7 derniers jours sont bien au-dessus de ta charge habituelle.' });
        notes.push(`Charge en forte hausse (${Math.round(acute)} km en 7 jours, contre ${Math.round(chronic)} d'habitude) : « ${old} » ${nx.type === 'long' ? 'devient une sortie longue classique' : 'devient une sortie chill'}.`);
      }
    }
    return { sessions, st, notes, newMoves };
  }

  const repsLabel = r => r.list && r.list.length ? `${r.list.join('/')} m` : `${r.n} × ${r.m} m`;
  const tempoLabel = t => `${String(t.km).replace('.', ',')} km à ${fp(t.pace)} /km${t.n > 1 ? ` en ${t.n} blocs` : ''}`;
  /* Avis sur une séance réalisée. */
  function verdict(s, runs) {
    const dist = runs.reduce((a, r) => a + r.distance, 0), time = runs.reduce((a, r) => a + r.time, 0);
    const km = dist / 1000, pace = time / km;
    const hr = runs.find(r => r.hr) ? Math.round(runs.reduce((a, r) => a + (r.hr || 0) * r.time, 0) / runs.reduce((a, r) => a + (r.hr ? r.time : 0), 0)) : null;
    const out = { km, pace, hr, tone: 'ok', text: 'Conforme au programme.' };
    if (runs.every(r => r.manual)) { out.text = 'Validée à la main. Elle sera remplacée par tes vraies données au prochain import.'; return out; }
    const fixed = runs.find(r => r.kind || r.desc);
    if (fixed) {
      const KL = { easy: 'sortie chill', long: 'sortie longue', vma: 'fractionné', seuil: 'seuil', allure: 'allure course', race: 'course', other: 'autre séance' };
      const what = fixed.desc || KL[fixed.kind] || 'séance';
      if (!fixed.kind || fixed.kind === s.type || (s.pinned && ['vma', 'seuil', 'allure'].includes(fixed.kind))) out.text = `Séance corrigée : ${what}.`;
      else {
        out.tone = 'warn';
        out.text = `Séance différente du programme : « ${what} » au lieu de « ${s.title} ». Elle compte comme faite${['vma', 'seuil', 'allure', 'race'].includes(fixed.kind) && !s.hard ? ' ; c\'était une séance dure, garde la prochaine bien facile' : ''}.`;
      }
      return out;
    }
    const ratio = km / s.km;
    const rp0 = runs.find(r => r.reps);
    if (s.type === 'race') out.text = `Course bouclée en ${fmtTime(time)}. Bravo !`;
    else if (!s.hard && ratio >= 0.75 && (runs.some(r => r.tempo) || (s.type === 'long' && rp0))) {
      // partie rapide (seuil, tempo, blocs) dans une sortie facile ou une sortie longue : on la reconnaît, sans la reprocher
      const what = rp0 ? `${repsLabel(rp0.reps)} à ${fp(rp0.reps.pace)} /km` : tempoLabel(runs.find(r => r.tempo).tempo);
      out.text = `${s.type === 'long' ? 'Sortie longue' : 'Sortie'} avec une partie rapide : ${what}. Elle compte comme une séance dure.`;
      if (ratio > 1.3) { out.tone = 'warn'; out.text += ` Plus long que prévu (${km.toFixed(1)} km au lieu de ${s.km}).`; }
    }
    else if (!s.hard && rp0) { out.tone = 'warn'; out.text = `Tu as fait du fractionné (${repsLabel(rp0.reps)} à ${fp(rp0.reps.pace)} /km) à la place d'une sortie facile. Le programme le compte comme une séance dure : garde la prochaine bien facile.`; }
    else if (ratio < 0.75) { out.tone = 'warn'; out.text = `Plus court que prévu (${km.toFixed(1)} km au lieu de ${s.km}).`; }
    else if (ratio > 1.3) { out.tone = 'warn'; out.text = `Plus long que prévu (${km.toFixed(1)} km au lieu de ${s.km}). Attention à ne pas trop en faire.`; }
    else if (s.pinned && s.hard && runs.some(r => r.reps)) {
      const rp = runs.find(r => r.reps).reps;
      out.text = `Séance de ton jour fixe repérée : ${repsLabel(rp)} à ${fp(rp.pace)} /km en moyenne. Elle compte comme faite.`;
    }
    else if (s.hard && runs.some(r => r.reps)) {
      const rp = runs.find(r => r.reps).reps;
      const gap = rp.pace - s.pace[0];
      out.text = `Fractionné repéré : ${repsLabel(rp)} à ${fp(rp.pace)} /km en moyenne` + (gap < -8 ? ', plus vite que prévu. Garde de la marge pour la suite.' : gap > 10 ? ', un peu en dessous de l\'allure prévue.' : ', dans l\'allure prévue.');
      if (gap < -8 || gap > 10) out.tone = 'warn';
    }
    else if (s.hard && runs.some(r => r.tempo)) out.text = `Partie rapide repérée : ${tempoLabel(runs.find(r => r.tempo).tempo)}.`;
    else if ((s.type === 'easy' || s.type === 'long') && pace < s.pace[0] - 12) { out.tone = 'warn'; out.text = `Trop rapide pour une sortie facile (${fp(pace)} /km). Ralentis : c'est là que se construit l'endurance.`; }
    return out;
  }

  /* Les semaines suivantes, en supposant que tout le prévu est fait. */
  function preview(profile, runs, monday, count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const m = addDays(monday, 7 * i);
      // version 3 : après la course, le programme continue (récupération, puis cycles)
      const v3 = !!profile.v2From && m >= profile.v2From && m >= (profile.v3From || '2026-12-14');
      if (profile.raceDate && m > profile.raceDate && !v3) break;
      out.push(planWeek(profile, runs, m));
    }
    return out;
  }

  const sumKm = ss => ss.reduce((a, s) => a + (s.skipped ? 0 : s.km), 0);

  /* Volume : actuel, conseillé pour l'objectif, et maximum atteignable avec les jours et exclusions choisis. */
  function volumeInfo(profile, runs, today) {
    const form = formAt(profile, runs, addDays(today, 1));
    const peak = goalPeak(profile, form.vdot);
    const clean = { ...profile, off: {}, pauses: [] };
    const p = pacesFor(form.vdot, profile.goalTime || null, distOf(profile));
    const info = { idx: 5, phase: 'dev', toRace: null, recovery: false, taper: 0, monday: mondayOf(today) };
    const typical = Math.round(buildWeek(clean, info, Math.max(peak * 0.7, profile.baseKm || 15), p).reduce((a, s) => a + s.km, 0));
    return { peak, typical, dist: distances(profile, form.vdot) };
  }

  /* Propositions d'allonger ou de raccourcir les sorties chill et longue.
     Raisons, par priorité : douleur ou fatigue, sorties réellement courues plus longues ou plus courtes que prévu,
     semaines bien suivies alors que le volume reste loin du volume conseillé pour l'objectif, ou volume trop haut. */
  function suggestions(profile, runs, today) {
    const monday = mondayOf(today);
    const week = planWeek(profile, runs, monday);
    if (week.pause || week.phase === 'race' || week.taper || week.recovery || week.recup || !profile.start || profile.start > today) return [];
    const c = cfg(profile), dist = week.dist, no = profile.sugg || {};
    const pc = week.paces, longCap = Math.min(c.longMax, r5(180 * 60 / ((pc.eFast + pc.eSlow) / 2)));
    const lim = { chill: [4, Math.min(c.perDay, r5(75 * 60 / ((pc.eFast + pc.eSlow) / 2)))], long: [5, longCap] };
    const out = [];
    const add = (kind, to, why) => {
      to = r5(clamp(to, ...lim[kind]));
      if (Math.abs(to - dist[kind]) < 0.5 || out.some(x => x.kind === kind) || no[monday + ':' + kind]) return;
      out.push({ kind, from: dist[kind], to, why });
    };
    const feel = feelAdj(profile, addDays(today, 1));
    if (feel.pain) { add('long', dist.long - 2, 'tu as signalé une douleur : raccourcir la sortie longue le temps que ça passe'); add('chill', dist.chill - 1, 'tu as signalé une douleur'); }
    else if (feel.tired) add('chill', dist.chill - 1, 'tes dernières séances ont été ressenties difficiles');
    // sorties réellement courues sur les 3 dernières semaines, comparées à ce qui était prévu
    const real = { chill: [], long: [] };
    for (let k = 1; k <= 3; k++) {
      const m = addDays(monday, -7 * k);
      if (m < mondayOf(profile.start)) break;
      const w = planWeek(profile, runs, m);
      if (w.recovery || w.taper || w.pause) continue;
      for (const x of w.sessions) {
        if (x.type !== 'easy' && x.type !== 'long') continue;
        const okR = r => !r.manual && !r.reps && (!r.kind || r.kind === x.type);
        const r = runs.find(r => okR(r) && r.date === x.date) || (w.sessions.some(o => o !== x && Math.abs(diffDays(o.date, x.date)) <= 1) ? null : runs.find(r => okR(r) && Math.abs(diffDays(r.date, x.date)) === 1));
        if (r && r.distance) real[x.type === 'long' ? 'long' : 'chill'].push(r.distance / 1000 / (x.km || 1));
      }
    }
    for (const kind of ['long', 'chill']) {
      const v = real[kind];
      if (v.length < 2) continue;
      const avg = v.reduce((a, x) => a + x, 0) / v.length;
      if (avg >= 1.15) add(kind, dist[kind] * avg, `tes ${v.length} dernières ${kind === 'long' ? 'sorties longues' : 'sorties chill'} faisaient en moyenne ${r5(dist[kind] * avg)} km`);
      else if (avg <= 0.8 && !feel.fresh) add(kind, dist[kind] * avg, `tes ${v.length} dernières ${kind === 'long' ? 'sorties longues' : 'sorties chill'} faisaient en moyenne ${r5(dist[kind] * avg)} km`);
    }
    // progression vers le volume conseillé : séances suivies, dernier changement il y a au moins 2 semaines
    const vi = volumeInfo(profile, runs, today);
    const since = profile.distSet || profile.start;
    const prev = addDays(monday, -7);
    const sinceDays = diffDays(since, today);
    const plateau = week.level === undefined || week.level >= week.lmax - 0.005;
    if (!feel.pain && !feel.tired && sinceDays >= 7 && prev >= mondayOf(profile.start)) {
      const w = planWeek(profile, runs, prev);
      let done = 0, missed = 0;
      for (const x of w.sessions) {
        const ran = runs.some(r => r.date >= addDays(x.date, -1) && r.date <= addDays(x.date, 1));
        if ((ran && !(profile.unlink || {})[x.id]) || (profile.swaps || {})[x.id]) done += x.km;
        else if ((profile.marks || {})[x.id] === 'missed') missed += x.km;
      }
      const comp = done + missed ? done / (done + missed) : 0;
      const longShare = vi.typical ? dist.long / vi.typical : 1;
      const hasLong = !(profile.exclude || []).includes('long') && nSess(profile) >= 2;
      const step = Math.max(1, r5(vi.typical * 0.08)); // au plus ~8 % de la semaine par changement
      if (done > 0 && comp >= 0.75 && hasLong && longShare > 0.5 && nSess(profile) >= 3 && dist.chill < dist.long * 0.6)
        add('chill', dist.chill + 1, `ta sortie longue pèse ${Math.round(longShare * 100)} % de ta semaine : des sorties chill un peu plus longues équilibrent mieux la charge`);
      else if (plateau && done > 0 && comp >= 0.75 && hasLong && dist.long < c.raceLong * 0.95 && dist.long < longCap && longShare <= 0.45)
        add('long', dist.long + Math.min(step, Math.max(1, r5(dist.long * 0.1))), `semaine dernière bien suivie ; pour un ${c.label}, une sortie longue d'environ ${Math.min(c.raceLong, longCap)} km est utile`);
      else if (plateau && done > 0 && comp >= 0.75 && sinceDays >= 14 && vi.typical < vi.peak * 0.9) {
        const why = `semaine dernière bien suivie, et ta semaine type (${vi.typical} km) reste sous les ${vi.peak} km conseillés pour ton objectif`;
        if (hasLong && longShare < 0.3 && dist.long < longCap) add('long', dist.long + Math.min(step, Math.max(1, r5(dist.long * 0.1))), why);
        else add('chill', dist.chill + 1, why);
      } else if (done + missed > 0 && comp < 0.5) add('chill', dist.chill - 1, `semaine dernière faite à ${Math.round(comp * 100)} % : des sorties un peu plus courtes passeront mieux`);
      else if (vi.typical > vi.peak * 1.15) add('chill', dist.chill - 1, `ta semaine type (${vi.typical} km) dépasse nettement les ${vi.peak} km utiles pour ton objectif`);
    }
    return out;
  }

  /* Régularité : part des séances prévues réellement faites sur les 4 dernières semaines complètes.
     Retourne aussi la série de semaines d'affilée à 75 % ou plus. null si aucune semaine complète. */
  function regularity(profile, runs, today, coveredUntil) {
    const mon = mondayOf(today);
    let planned = 0, done = 0, streak = 0, streakOpen = true;
    for (let i = 1; i <= 26; i++) {
      const m = addDays(mon, -7 * i);
      if (m < profile.start) break;
      const w = planWeek(profile, runs, m);
      const tr = track(profile, runs, w, today, coveredUntil || addDays(today, -1));
      const ss = tr.sessions.filter(s => !s.skipped);
      const d = ss.filter(s => ['done', 'claimed', 'replaced'].includes(tr.st[s.id].status)).length;
      if (i <= 4) { planned += ss.length; done += d; }
      if (streakOpen && ss.length && d / ss.length >= 0.75) streak++; else streakOpen = false;
    }
    return planned ? { rate: done / planned, done, planned, streak } : { rate: null, done: 0, planned: 0, streak: 0 };
  }

  /* Chances d'atteindre l'objectif : progression attendue d'environ 0,8 point de VDOT par mois,
     modulée par la régularité et plafonnée, avec une incertitude qui grandit avec l'horizon.
     Horizon : la date de course, sinon 12 semaines. */
  const phi = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };
  /* Forme attendue dans `weeks` semaines en gardant la régularité `rate` (même modèle que les chances). */
  function projectVdot(vdot, weeks, rate) {
    const r = rate !== null && rate !== undefined ? clamp(rate, 0.3, 1.05) : 0.8;
    return vdot + Math.min(6, 0.185 * Math.max(0, weeks) * r) * (vdot > 60 ? 0.8 : 1);
  }
  function chance(profile, vdot, today, reg) {
    if (!profile.goalTime) return null;
    const D = distOf(profile);
    const target = vdotFrom(D * 1000, profile.goalTime);
    const weeks = profile.raceDate && profile.raceDate > today ? Math.max(0, diffDays(today, profile.raceDate) / 7) : 12;
    const r = reg && reg.rate !== null ? clamp(reg.rate, 0.3, 1.05) : 0.8;
    const gain = Math.min(6, 0.185 * weeks * r) * (vdot > 60 ? 0.8 : 1); // les coureurs déjà rapides progressent moins vite
    const expected = vdot + gain;
    const sd = 0.9 + 0.12 * Math.sqrt(weeks);
    const p = clamp(phi((expected - target) / sd), 0.01, 0.99);
    return { p, expected, target, weeks, byRace: !!(profile.raceDate && profile.raceDate > today), expectedTime: predictTime(expected, D * 1000) };
  }

  /* Gammes et renforcement (rappels, pas de kilomètres en plus).
     Gammes : 10 min après l'échauffement des séances dures (sauf la course elle-même).
     Renfo : 2 courtes séances par semaine (1 en semaine allégée ou d'affûtage, aucune en semaine de course ou de test),
     jamais la veille d'une séance dure, d'une sortie longue ou d'une course : de préférence après une sortie chill ou un jour de repos,
     sinon juste après la séance dure (les jours faciles restent faciles). */
  const GAMMES = { min: 10, intro: "Entre le footing d'échauffement et les accélérations, 2 fois chaque exercice sur 20 à 30 m, retour en marchant :",
    items: ['Montées de genoux', 'Talons-fesses', 'Pas chassés (de chaque côté)', 'Foulées bondissantes', 'Pieds actifs : petits appuis rapides sur l\'avant du pied'] };
  const RENFO = {
    A: { min: 15, items: ['Gainage planche : 3 × 30 à 45 s', 'Pont fessier : 3 × 12 (puis sur une jambe)', 'Squats : 3 × 15', 'Montées sur pointes : 3 × 15'] },
    B: { min: 15, items: ['Gainage latéral : 2 × 30 s par côté', 'Fentes avant : 2 × 10 par jambe', 'Chaise contre un mur : 2 × 45 s', 'Mollets sur une marche, descente lente : 2 × 12 par jambe'] },
  };
  function extras(profile, week) {
    const out = { gammes: {}, renfo: {} };
    if (!profile || profile.extras === false || !week || week.pause) return out;
    for (const x of week.sessions) if (x.hard && x.type !== 'race') out.gammes[x.id] = true;
    if (week.phase === 'race' || (week.recup && week.recup.k === 1 && week.recup.len >= 2)) return out;
    const n = week.recovery || week.taper || week.recup ? 1 : 2;
    const at = {}; for (const x of week.sessions) at[x.date] = x;
    const off = new Set(week.offDays || []), heavy = x => x && (x.hard || x.type === 'long');
    const ok = d => !off.has(d) && !inPause(profile, d) && !(at[d] && (at[d].type === 'long' || at[d].type === 'race'))
      && (dow(d) < 6 ? !heavy(at[addDays(d, 1)]) : !profile.runDays.includes(0));
    const days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(week.monday, i)).filter(ok);
    const rank = d => !at[d] ? 1 : at[d].hard ? 2 : 0; // sortie chill, puis repos, puis après la séance dure
    const pick = [];
    for (const half of [[0, 1, 2, 3], [3, 4, 5, 6]]) {
      if (pick.length >= n) break;
      const c = days.filter(d => half.includes(dow(d)) && !pick.some(p => Math.abs(diffDays(p, d)) < 2))
        .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
      if (c.length) pick.push(c[0]);
    }
    pick.sort().forEach((d, i) => { out.renfo[d] = i ? 'B' : 'A'; });
    return out;
  }

  return { GAMMES, RENFO, extras, tempoLabel, DIST, EXCLUDABLE, DISTANCES, cfg, distOf, DAYS, PHASES, iso, parse, addDays, dow, mondayOf, diffDays, vdotFrom, predictTime, pacesFor, fp, fmtTime,
    kmBetween, weekKm, formAt, planRef, workKm, weekInfo, planWeek, track, verdict, preview, sumKm, capFor, regularity, chance, goalPeak, volumeInfo, suggestions, distances, nSess, PREFS, prefOf, goalProgress, lastTest, projectVdot, formTest, SPORTS, inPause, swapKm };
})();
if (typeof module !== 'undefined') module.exports = Engine;
