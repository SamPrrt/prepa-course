/* Comparaison avec les repères des méthodes connues (Daniels, Pfitzinger, Higdon, 80/20).
   Pour chaque profil simulé, chaque semaine du programme est mesurée : volume par allure (d'après les étapes
   des séances), sortie longue, progression, semaines allégées, affûtage, travail à l'allure de course.
   Repères (ordres de grandeur couramment admis, pas des règles absolues) :
   - VMA (allure I) : par séance, au plus 8 % du volume de la semaine et 10 km (Daniels) ; répétitions de 2 à 5 min.
   - Seuil (allure T) : par séance, au plus 10 % du volume de la semaine (Daniels) ; 20 à 40 min chez Pfitzinger.
   - Vitesse (allure R) : par séance, au plus 5 % du volume et 8 km.
   - Allures faciles : au moins 75 à 80 % du volume (modèle 80/20).
   - Sortie longue : un tiers du volume au plus avec 5 sorties ou plus, 38 % avec 4, 45 à 50 % avec 3
     (plans à 3 sorties par semaine, type FIRST).
   - Au plus 3 séances dures, jamais deux jours durs de suite (sortie longue comprise).
   - Progression : +10 % par semaine en régime normal.
   - Une semaine allégée (-15 à -35 %) toutes les 3 à 5 semaines.
   - Affûtage : semaine de course à 40-65 % du pic (5-10 km), 35-60 % (semi), 30-55 % (marathon).
   - Travail à l'allure de course chaque semaine des 4 dernières avant la course.
   - 7 jours avant la course : 15 à 55 % du volume de pointe ; repos après la course selon la distance ;
     pas de séance dure dans les 2 semaines qui suivent un semi ou un marathon.
   node sim/refs.js [profils] [premier] */
const E = require('../engine.js');
const { profile } = require('./gen.js');
const N = +process.argv[2] || 600, from = +process.argv[3] || 1;

/* km par allure d'une séance, d'après ses étapes */
function zones(s, p) {
  const z = { E: 0, M: 0, T: 0, I: 0, R: 0 }, reps = [];
  const walk = (list, mult) => {
    for (const x of list || []) {
      if (x.rep) { walk(x.steps, mult * x.rep); continue; }
      const pace = x.pace ? (x.pace[0] + x.pace[1]) / 2 : null;
      const km = x.m ? x.m / 1000 : x.s && pace ? x.s / pace : x.s ? x.s / p.eSlow : 0;
      let k = 'E';
      if (x.k === 'active' && pace) k = pace <= p.R * 1.01 ? 'R' : pace <= p.I * 1.03 ? 'I' : pace <= p.T * 1.04 ? 'T' : pace < p.eFast * 0.97 ? 'M' : 'E';
      z[k] += km * mult;
      if (k === 'I' && x.k === 'active') reps.push((x.s || x.m / 1000 * pace) / 60);
    }
  };
  walk(s.wo, 1);
  const tot = Object.values(z).reduce((a, b) => a + b, 0) || 1;
  for (const k in z) z[k] *= s.km / tot; // ramené au kilométrage annoncé de la séance
  return { z, reps };
}

const R = {}; // repère → { ok, n, ex: [] }
const mark = (key, ok, ex) => { const r = R[key] = R[key] || { ok: 0, n: 0, ex: [] }; r.n++; if (ok) r.ok++; else if (r.ex.length < 3) r.ex.push(ex); };

for (let seed = from; seed < from + N; seed++) {
  const p = profile(seed); p.start = E.mondayOf(p.start);
  const m0 = p.start, last = p.raceDate && p.raceDate > p.start ? E.mondayOf(p.raceDate) : E.addDays(m0, 7 * 30);
  const D = E.distOf ? E.distOf(p) : p.distance;
  const weeks = [];
  for (let m = m0; m <= last; m = E.addDays(m, 7)) {
    const w = E.planWeek(p, [], m);
    if (w.pause || (w.offDays || []).length || !w.sessions.length) { weeks.push(null); continue; }
    const vol = E.sumKm(w.sessions), tag = `seed ${seed} ${m}`;
    let easy = 0, hardDays = [];
    for (const s of w.sessions) {
      const { z, reps } = zones(s, w.paces);
      easy += z.E + z.M * (D >= 21 ? 1 : 0); // l'allure marathon compte comme facile-modérée pour semi et marathon
      if (s.type === 'race' || s.test) continue;
      if (z.I > 0.3) { mark('VMA ≤ 8 % du volume', z.I <= Math.max(0.08 * vol, 2.4) + 0.3, `${tag} ${s.title} : ${z.I.toFixed(1)} km sur ${vol.toFixed(0)}`); mark('VMA ≤ 12 % du volume', z.I <= 0.12 * vol + 0.3, `${tag} ${s.title} : ${z.I.toFixed(1)} km sur ${vol.toFixed(0)}`); }
      if (z.I > 0.3) mark('Répétitions VMA de 1 à 5 min', reps.every(t => t >= 1 && t <= 5.5), `${tag} ${s.title} : ${reps.map(t => t.toFixed(1)).join('/')} min`);
      if (z.T > 0.3) { mark('Seuil ≤ 10 % du volume', z.T <= 0.10 * vol + 0.5, `${tag} ${s.title} : ${z.T.toFixed(1)} km sur ${vol.toFixed(0)}`); mark('Seuil ≤ 15 % du volume', z.T <= 0.15 * vol + 0.5, `${tag} ${s.title} : ${z.T.toFixed(1)} km sur ${vol.toFixed(0)}`); }
      if (z.T > 0.3) { const min = z.T * w.paces.T / 60; mark('Seuil : 15 à 45 min', min >= 14 && min <= 46, `${tag} ${s.title} : ${min.toFixed(0)} min`); }
      if (z.R > 0.3) mark('Vitesse (R) ≤ 5 % du volume', z.R <= Math.max(0.05 * vol, 1.6) + 0.2, `${tag} ${s.title} : ${z.R.toFixed(1)} km sur ${vol.toFixed(0)}`);
      if (s.hard || s.type === 'long') hardDays.push(E.dow(s.date));
    }
    if (w.phase !== 'race') {
      mark('Allures faciles ≥ 75 %', easy >= 0.75 * vol - 0.5, `seed ${seed} ${m} : ${(easy / vol * 100).toFixed(0)} % facile (${vol.toFixed(0)} km)`);
      const lg = w.sessions.find(s => s.type === 'long');
      const nRun = w.sessions.length, lmax = nRun <= 3 ? (p.distance >= 21 ? 0.5 : 0.45) : nRun === 4 ? 0.38 : 0.33;
      if (lg && vol >= 20) mark('Sortie longue : ≤ 45-50 % (3 sorties), ≤ 38 % (4), ≤ 33 % (5 et plus)', lg.km <= lmax * vol + 0.5, `seed ${seed} ${m} : ${lg.km} km sur ${vol.toFixed(0)} (${nRun} sorties)`);
      const hd = [...new Set(hardDays)].sort((a, b) => a - b);
      mark('Pas deux jours durs de suite', !hd.some((d, i) => i && d - hd[i - 1] === 1), `seed ${seed} ${m} : ${hd.map(d => E.DAYS[d].slice(0, 3)).join(' ')}`);
      mark('Au plus 3 séances dures', w.sessions.filter(s => s.hard).length <= 3, `seed ${seed} ${m}`);
    }
    const raceKm = w.sessions.filter(s => s.type === 'race').reduce((a, s) => a + s.km, 0);
    weeks.push({ m, vol, volX: vol - raceKm, cyc: !!(w.cyc && w.cyc.test), rec: w.recovery, taper: w.taper, phase: w.phase, toRace: w.toRace, ss: w.sessions, p: w.paces });
  }
  // progression, semaines allégées, affûtage, allure de course
  let lastNormal = null, sinceRec = 0, peak = 0; const norm3 = [];
  for (let i = 0; i < weeks.length; i++) {
    const w = weeks[i];
    if (!w) { lastNormal = null; sinceRec = 0; continue; }
    if (w.phase === 'reprise') { lastNormal = w; continue; }
    if (!w.rec && !w.taper && w.phase !== 'race') {
      if (lastNormal && lastNormal.vol >= 15) mark('Progression ≤ +10 %/sem.', w.vol <= lastNormal.vol * 1.10 + 1, `seed ${seed} ${w.m} : ${lastNormal.vol.toFixed(0)} → ${w.vol.toFixed(0)} km`);
      if (lastNormal && lastNormal.vol >= 15) mark('Progression ≤ +20 %/sem.', w.vol <= lastNormal.vol * 1.20 + 1, `seed ${seed} ${w.m} : ${lastNormal.vol.toFixed(0)} → ${w.vol.toFixed(0)} km`);
      lastNormal = w; sinceRec++; peak = Math.max(peak, w.vol); norm3.push(w.vol); if (norm3.length > 3) norm3.shift();
      if (sinceRec === 6) mark('Semaine allégée au moins toutes les 5 semaines', false, `seed ${seed} ${w.m}`);
    } else if (w.rec || w.cyc) {
      const avg = norm3.length ? norm3.reduce((a, b) => a + b, 0) / norm3.length : 0;
      if (avg >= 20 && w.rec) mark('Semaine allégée -15 à -35 % (moyenne des 3 semaines d\'avant)', w.vol <= avg * 0.85 + 0.5 && w.vol >= avg * 0.6, `seed ${seed} ${w.m} : ${avg.toFixed(0)} → ${w.vol.toFixed(0)} km`);
      if (sinceRec >= 2) mark('Semaine allégée au moins toutes les 5 semaines', true);
      sinceRec = 0;
    }
    if (w.phase === 'race' && p.raceDate && peak >= 15) {
      const prevW = weeks[i - 1], from7 = E.addDays(p.raceDate, -7);
      const km7 = [...(prevW ? prevW.ss : []), ...w.ss].filter(s => s.date >= from7 && s.date < p.raceDate).reduce((a, s) => a + s.km, 0);
      mark('7 jours avant la course : 15 à 55 % du pic', km7 >= peak * 0.15 - 1 && km7 <= peak * 0.55 + 1, `seed ${seed} ${p.raceDate} (${p.distance} km) : ${km7.toFixed(0)} km pour un pic à ${peak.toFixed(0)}`);
      const after = w.ss.filter(s => s.date > p.raceDate), gap = after.length ? E.diffDays(p.raceDate, after[0].date) : 9;
      mark('Repos après la course (2 j. 10 km, 3 j. semi, 7 j. marathon)', gap > (p.distance >= 42 ? 7 : p.distance >= 21 ? 3 : p.distance >= 10 ? 2 : 1), `seed ${seed} ${p.raceDate} (${p.distance} km) : sortie ${gap} j. après`);
    }
    if (w.phase === 'reprise' && i > 0 && weeks.slice(Math.max(0, i - 3), i).some(x => x && x.phase === 'race' && !x.cyc) && p.distance >= 21)
      mark('Pas de séance dure 2 semaines après semi/marathon', !w.ss.some(s => s.hard) || !weeks.slice(Math.max(0, i - 2), i).some(x => x && x.phase === 'race'), `seed ${seed} ${w.m}`);
    if (p.raceDate && w.toRace >= 1 && w.toRace <= 4 && !w.rec) {
      const near = x => [w.p.pG, w.p.pR].some(rp => rp && Math.abs((x.pace[0] + x.pace[1]) / 2 / rp - 1) <= 0.04); // allure objectif ou allure de forme
      const has = w.ss.some(s => (s.wo || []).some(function f(x) { return x.rep ? x.steps.some(f) : x.k === 'active' && x.pace && near(x); }));
      mark('Allure de course chaque semaine des 4 dernières', has, `seed ${seed} ${w.m} (${p.distance} km, J-${w.toRace} sem.)`);
    }
  }
}

console.log(`${N} profils simulés\n`);
const rows = Object.entries(R).map(([k, r]) => [k, r.ok / r.n, r]);
for (const [k, pct, r] of rows) {
  console.log(`${(pct * 100).toFixed(0).padStart(4)} %  ${k}  (${r.ok}/${r.n})`);
  if (pct < 0.95) for (const e of r.ex) console.log('         ex. ' + e);
}
