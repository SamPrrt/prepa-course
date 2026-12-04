/* Grille d'objectifs : distance × objectif (écart à la forme) × niveau × séances par semaine × jours dispo.
   Pour chaque cas, une préparation complète (18 semaines) : contrôles + composition des semaines normales. */
const E = require('../engine.js');
const { checkWeek, workKm } = require('./checks.js');
const GOALS = [['sans objectif', null], ['déjà atteint', 1.04], ['à portée', 1.0], ['+2 %', 0.98], ['+5 %', 0.95], ['+10 %', 0.9], ['+20 % (irréaliste)', 0.8]];
const VDOTS = [30, 34, 38, 42, 48, 55, 62, 70];
const SESS = [3, 4, 5, 6];
const DAYSETS = [[0, 1, 2, 3, 4, 5, 6], [1, 3, 5, 6], [0, 2, 3, 5, 6], [1, 2, 4, 6]];
const out = [], stat = {}, add = (k, f, x) => { const s = stat[k] = stat[k] || { w: 0, q: 0, q3: 0, chill: 0, work: 0, vol: 0 }; s[f] += x; };
let cases = 0, weeks = 0, crashes = 0;
for (const D of E.DISTANCES) for (const [gname, gf] of GOALS) for (const vdot of VDOTS) for (const n of SESS) for (const days of DAYSETS) {
  if (n > days.length) continue;
  cases++;
  const start = '2027-01-04', base = Math.round(n * (3 + (vdot - 27) * 0.25));
  const p = { distance: D, runDays: days, sessions: n, longDay: 6, baseKm: base, start, created: start, v2From: start,
    refDist: 5, refTime: Math.round(E.predictTime(vdot, 5000)), refDate: '2026-12-20', goalTime: gf ? Math.round(E.predictTime(vdot, D * 1000) * gf) : null,
    raceDate: E.addDays(start, 7 * 18 + 6), exclude: [], off: {}, pauses: [], feel: {}, marks: {}, moves: {}, prefDays: {} };
  let prev = null;
  try {
    for (let m = start; m <= E.mondayOf(p.raceDate); m = E.addDays(m, 7)) {
      const w = E.planWeek(p, [], m); weeks++;
      checkWeek(p, w, prev, out, { seed: `${D}/${gname}/v${vdot}/${n}s/${days.join('')}` });
      prev = w;
      if (w.recovery || w.taper || w.phase === 'race' || w.phase === 'reprise') continue;
      const hq = w.sessions.filter(s => s.hard && !s.test && s.type !== 'long').length;
      const vol = E.sumKm(w.sessions), work = w.sessions.filter(s => s.hard && s.type !== 'race').reduce((a, s) => a + workKm(s), 0);
      for (const k of [`objectif ${gname}`, `${n} séances`, `${D} km`, `niveau ${vdot < 36 ? '< 36 (débutant)' : vdot < 48 ? '36–47' : '48 et +'}`]) {
        add(k, 'w', 1); add(k, 'q', hq); add(k, 'q3', hq >= 3 ? 1 : 0); add(k, 'chill', w.sessions.filter(s => s.type === 'easy').length); add(k, 'work', work); add(k, 'vol', vol);
      }
    }
  } catch (e) { crashes++; if (crashes < 3) console.log('CRASH', D, gname, vdot, n, e.stack.split('\n')[1]); }
}
console.log(`${cases} cas, ${weeks} semaines, ${crashes} plantages\n`);
console.log('Semaines normales (hors reprise, allégées, affûtage)     séances dures/sem   semaines à 3   chill/sem   intensité');
for (const [k, s] of Object.entries(stat)) console.log(`  ${k.padEnd(52)} ${(s.q / s.w).toFixed(2).padStart(8)} ${String(Math.round(s.q3 / s.w * 100) + ' %').padStart(14)} ${(s.chill / s.w).toFixed(2).padStart(11)} ${String(Math.round(s.work / s.vol * 100) + ' %').padStart(11)}`);
const by = {};
for (const x of out) (by[x.rule] = by[x.rule] || []).push(x);
console.log('\nContrôles :');
for (const [k, l] of Object.entries(by)) { console.log(`  ${k}: ${l.length} cas`); for (const x of l.slice(0, 2)) console.log(`     ${x.seed} ${x.week} : ${x.msg}`); }
