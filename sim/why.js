const E = require('../engine.js'); const { profile } = require('./gen.js'); const { checkWeek } = require('./checks.js');
const rule = process.argv[2], N = +process.argv[3] || 3000; const agg = {}; let shown = 0;
for (let seed = 1; seed <= N; seed++) {
  const p = profile(seed); let prev = null;
  const m0 = E.mondayOf(p.start), last = p.raceDate && p.raceDate > p.start ? E.mondayOf(p.raceDate) : E.addDays(m0, 7 * 30);
  for (let m = m0; m <= last; m = E.addDays(m, 7)) {
    const w = E.planWeek(p, [], m), out = [];
    checkWeek(p, w, prev, out, { seed });
    for (const x of out) if (x.rule === rule) {
      const key = [p.sessions ? 'sess<jours' : 'sess=jours', p.prefDays ? 'pins' : 'nopins', p.chillKm ? 'dist' : 'def', 'n' + E.nSess(p)].join(' ');
      agg[key] = (agg[key] || 0) + 1;
      if ((!process.argv[4] || key.includes(process.argv[4])) && shown++ < 6) console.log(seed, m, x.msg, '|', key, 'niv', (w.level||1).toFixed(2), prev && Math.round(E.sumKm(prev.sessions)), Math.round(E.sumKm(w.sessions)), w.sessions.map(s => E.dow(s.date) + ':' + s.type + ':' + s.km).join(' '), prev ? '<= ' + prev.sessions.map(s => E.dow(s.date) + ':' + s.type + ':' + s.km).join(' ') : '');
    }
    prev = w;
  }
}
console.log(agg);
