/* Taille des séances dures selon le niveau : km de fractions (VMA, allure) et minutes de seuil, par séance,
   et volume des semaines normales. Comparaison règles v2 (V3=0) et v3. */
const E = require('../engine.js');
const VDOTS = [30, 34, 38, 42, 48, 55, 62, 70], SESS = [3, 4, 5, 6];
for (const v3 of [false, true]) {
  console.log(v3 ? '\n== v3 (minimum par séance, seuil pondéré, échauffement selon niveau)' : '== v2 (avant)');
  console.log('niveau  séances  fractions km (min/moy)   seuil min (min/moy)   km/semaine');
  for (const vdot of VDOTS) for (const n of SESS) {
    const start = '2027-01-04', base = Math.round(n * (3 + (vdot - 27) * 0.25));
    const p = { distance: 5, runDays: [0, 1, 2, 3, 4, 5, 6], sessions: n, longDay: 6, baseKm: base, start, created: start, v2From: start, v3From: v3 ? start : '2999-01-01',
      refDist: 5, refTime: Math.round(E.predictTime(vdot, 5000)), refDate: '2026-12-20', goalTime: Math.round(E.predictTime(vdot, 5000) * 0.97),
      raceDate: E.addDays(start, 7 * 18 + 6), exclude: [], off: {}, pauses: [], feel: {}, marks: {}, moves: {}, prefDays: {} };
    const fr = [], se = [], vol = [];
    for (let m = start; m <= E.mondayOf(p.raceDate); m = E.addDays(m, 7)) {
      const w = E.planWeek(p, [], m);
      if (w.recovery || w.taper || w.phase === 'race' || w.phase === 'reprise') continue;
      vol.push(E.sumKm(w.sessions));
      for (const s of w.sessions.filter(s => s.hard && !s.test && s.type !== 'long')) {
        if (s.type === 'seuil') se.push(E.workKm(s) * w.paces.T / 60); else fr.push(E.workKm(s));
      }
    }
    const mm = a => a.length ? `${Math.min(...a).toFixed(1).padStart(5)} / ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1).padStart(4)}` : '   -        ';
    console.log(`${String(vdot).padStart(5)}  ${String(n).padStart(6)}    ${mm(fr).padEnd(22)} ${mm(se).padEnd(20)} ${(vol.reduce((x, y) => x + y, 0) / vol.length).toFixed(0).padStart(6)}`);
  }
}
