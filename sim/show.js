const E = require('../engine.js'); const { profile } = require('./gen.js');
const seed = +process.argv[3], from = process.argv[4], n = +process.argv[5] || 4;
const p = profile(seed);
const { _vdot, rng, ...pp } = p; console.log(JSON.stringify(pp));
let m = E.addDays(E.mondayOf(from), -7 * (n - 2));
for (let i = 0; i < n; i++, m = E.addDays(m, 7)) {
  const w = E.planWeek(p, [], m);
  console.log(m, w.phase, 'idx', w.idx, w.recovery ? 'REC' : '', w.taper ? 'TAP' + w.taper : '', w.why || '', (w.offDays||[]).length ? 'off' : '', w.pause ? 'pause' : '', 'v' + w.vdot.toFixed(1), Math.round(w.sessions.reduce((a, s) => a + s.km, 0)), w.sessions.map(s => s.type + (s.test ? 'T' : '') + ':' + s.km).join(' '));
}
