/* Statistiques de composition : nombre de séances dures par semaine (3 séances), variété des jours et des types. */
const E = require('../engine.js');
const { profile } = require('./gen.js');
const N = +process.argv[2] || 1500;
const comp = {}, why = {};
let rep = 0, pairs = 0, sameDayType = 0, longQ = 0, weeks3 = 0;
for (let seed = 1; seed <= N; seed++) {
  const p = profile(seed);
  if (process.argv[3] === 'lq') p.longQ = 1;
  const m0 = E.mondayOf(p.start);
  const last = p.raceDate && p.raceDate > p.start ? E.mondayOf(p.raceDate) : E.addDays(m0, 7 * 30);
  let prev = null;
  for (let m = m0; m <= last; m = E.addDays(m, 7)) {
    const w = E.planWeek(p, [], m);
    const n = w.sessions.length, hard = w.sessions.filter(s => s.hard && s.type !== 'long').length;
    const normal = !w.recovery && !w.taper && w.phase !== 'race' && w.phase !== 'reprise' && !w.pause && !(w.offDays || []).length && !w.why;
    if (normal && n === 3 && w.sessions.some(s => s.type === 'long')) {
      weeks3++;
      const k = `${hard}q${w.sessions.some(s => s.type === 'long' && s.hard) ? '+longQ' : ''} ${w.vdot < 40 ? 'vdot<40' : 'vdot>=40'}`;
      comp[k] = (comp[k] || 0) + 1;
    }
    if (normal && prev && prev.sessions.length === n && n >= 3) {
      // routine : même jour -> même type (chill / famille) que la semaine d'avant, pour toutes les séances
      const sig = s => E.dow(s.date) + ':' + (s.type === 'long' ? (s.hard ? 'LQ' : 'L') : s.hard ? s.type : 'e');
      const a = prev.sessions.map(sig).join(), b = w.sessions.map(sig).join();
      pairs++; if (a === b) sameDayType++;
    }
    if (w.sessions.some(s => s.type === 'long' && s.hard)) longQ++;
    prev = normal ? w : null;
  }
}
console.log('semaines normales à 3 séances avec sortie longue :', weeks3);
for (const [k, v] of Object.entries(comp).sort()) console.log('  ', k.padEnd(22), v, `(${Math.round(v / weeks3 * 100)} %)`);
console.log(`semaines identiques à la précédente (jour -> type) : ${sameDayType}/${pairs} (${Math.round(sameDayType / pairs * 100)} %)`);
console.log('sorties longues avec seuil :', longQ);
