const E = require('../engine.js'); const { profile } = require('./gen.js');
const seed = +process.argv[2], from = process.argv[3], n = +process.argv[4] || 3;
const p = profile(seed);
const { _vdot, rng, off, feel, ...pp } = p; console.log(JSON.stringify({ ...pp, nSess: E.nSess(p) }));
let m = E.addDays(E.mondayOf(from), -7 * (n - 2));
for (let i = 0; i < n; i++, m = E.addDays(m, 7)) {
  const w = E.planWeek(p, [], m);
  console.log(m, w.phase, 'idx', w.idx, w.recovery ? 'REC' : '', w.taper ? 'TAP' + w.taper : '', w.why || '', 'niv', (w.level||1).toFixed(2), Math.round(E.sumKm(w.sessions)), w.sessions.map(s => E.dow(s.date) + (s.pinned ? '*' : '') + ':' + s.type + (s.test ? 'T' : '') + ':' + s.km).join(' '));
}
