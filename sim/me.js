/* Exemple : 7 jours dispo, 4 séances, fractionné au club le lundi. Usage : node sim/me.js [date de course] */
const E = require('../engine.js');
const p = { distance: 5, runDays: [0,1,2,3,4,5,6], sessions: 4, longDay: 6, prefDays: { 0: 'frac' }, baseKm: 30, chillKm: 7, longKm: 14,
  start: '2026-12-07', created: '2026-12-07', v2From: '2026-12-07', refDist: 5, refTime: 1200, refDate: '2026-11-20', goalTime: 1140, raceDate: process.argv[2] || '2027-04-11', exclude: [], off: {}, pauses: [], feel: {}, marks: {}, moves: {} };
const runs = [];
for (let m = p.start; m <= E.mondayOf(p.raceDate); m = E.addDays(m, 7)) {
  const w = E.planWeek(p, runs, m);
  console.log(m, w.phase.padEnd(7), ('niv ' + (w.level ?? 1).toFixed(2)).padEnd(9), w.recovery ? 'REC' : w.taper ? 'TAP' : '   ', String(Math.round(E.sumKm(w.sessions))).padStart(3) + ' km', w.sessions.map(s => E.DAYS[E.dow(s.date)].slice(0, 3) + ' ' + (s.pinned ? '*' : '') + (s.test ? 'TEST' : s.type) + ' ' + s.km).join(' | '));
  for (const s of w.sessions) runs.push({ id: s.id, date: s.date, distance: s.km * 1000, time: s.km * (s.hard ? 240 : 290) });
}
