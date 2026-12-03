/* Simulation statique : N profils, chaque semaine du début à la course (ou 30 semaines). */
const E = require('../engine.js');
const { profile } = require('./gen.js');
const { checkWeek } = require('./checks.js');
const N = +process.argv[2] || 2000, from = +process.argv[3] || 1;
const out = [], crashes = [];
let weeks = 0;
for (let seed = from; seed < from + N; seed++) {
  const p = profile(seed);
  let prev = null; const hist = [];
  const m0 = E.mondayOf(p.start);
  const last = p.raceDate && p.raceDate > p.start ? E.mondayOf(p.raceDate) : E.addDays(m0, 7 * 30);
  try {
    for (let m = m0; m <= last; m = E.addDays(m, 7)) {
      const w = E.planWeek(p, [], m);
      E.track(p, [], w, E.addDays(m, 3), E.addDays(m, 2));
      const ctx = { seed, peak: null };
      if (w.taper) ctx.peak = Math.max(...hist.filter(x => !x.recovery && !x.taper && !(x.offDays || []).length && !x.pause).slice(-3).map(x => x.sessions.reduce((a, s) => a + s.km, 0)), 0) || null;
      checkWeek(p, w, prev, out, ctx);
      hist.push(w);
      prev = w; weeks++;
    }
    E.suggestions(p, [], E.addDays(m0, 30)); E.volumeInfo(p, [], E.addDays(m0, 30));
  } catch (e) { crashes.push({ seed, err: e.stack.split('\n').slice(0, 3).join(' | ') }); }
}
const by = {};
for (const x of out) (by[x.rule] = by[x.rule] || []).push(x);
console.log(`${N} profils, ${weeks} semaines, ${crashes.length} plantages`);
for (const c of crashes.slice(0, 5)) console.log('  CRASH', c.seed, c.err);
for (const [k, list] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) {
  const seeds = new Set(list.map(x => x.seed));
  console.log(`${k}: ${list.length} cas, ${seeds.size} profils`);
  const seen = new Set();
  for (const x of list) { const key = x.msg.replace(/\d+/g, '#'); if (seen.has(key)) continue; seen.add(key); console.log(`   seed ${x.seed} ${x.week} : ${x.msg}`); if (seen.size >= 4) break; }
}
