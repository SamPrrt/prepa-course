/* Simulation dynamique : des coureurs « virtuels » suivent le programme semaine après semaine.
   Ils font (ou non) les séances, progressent, notent leur ressenti, enregistrent leurs tests et acceptent
   (ou non) les propositions de distances. On vérifie que le programme réagit bien. */
const E = require('../engine.js');
const { profile, rng } = require('./gen.js');
const N = +process.argv[2] || 300, from = +process.argv[3] || 1, verbose = process.argv[4] === 'v';
const issues = [], stats = { est: [], estAfterTest: [], finalGap: [], longReach: [], sugg: { up: 0, down: 0, osc: 0 }, weeks: 0, crashes: 0 };
const v = (rule, seed, msg) => issues.push({ rule, seed, msg });

for (let seed = from; seed < from + N; seed++) {
  const r = rng(seed * 31 + 7);
  const p = profile(seed);
  // un vrai profil créé dans l'appli : début un lundi, date de création, chrono de référence passé
  p.start = E.mondayOf(p.start); p.created = p.start;
  if (p.refDate && p.refDate > p.start) p.refDate = E.addDays(p.start, -7);
  if (p.raceDate && p.raceDate < E.addDays(p.start, 14)) p.raceDate = E.addDays(p.start, 14 + Math.floor(r() * 120));
  p.feel = {}; p.off = {}; p.pauses = []; p.tests = {}; p.sugg = {};
  if (p.chillKm > p.longKm) { delete p.chillKm; delete p.longKm; }
  let trueV = p._vdot;
  const adherence = 0.55 + r() * 0.45, acceptRate = r() < 0.2 ? 0 : 0.5 + r() * 0.5;
  const ceiling = trueV + 4 + r() * 6;
  const runs = [];
  const end = p.raceDate ? E.mondayOf(p.raceDate) : E.addDays(p.start, 7 * 26);
  let lastDist = null, maxLong = 0, hist = [];
  try {
    for (let m = p.start, wi = 0; m <= end; m = E.addDays(m, 7), wi++) {
      // lundi : propositions de distances
      const sug = E.suggestions(p, runs, m);
      for (const x of sug) {
        if (r() < acceptRate) {
          const d = E.distances(p, trueV);
          Object.assign(p, { chillKm: d.chill, longKm: d.long, [x.kind + 'Km']: x.to, distSet: m });
          stats.sugg[x.to > x.from ? 'up' : 'down']++;
          if (lastDist && lastDist.kind === x.kind && Math.sign(x.to - x.from) !== lastDist.dir && E.diffDays(lastDist.date, m) <= 21 && !Object.values(p.feel).some(f => f.pain || f.r >= 3)) { stats.sugg.osc++; v('oscille', seed, `${x.kind} ${lastDist.dir > 0 ? 'monté' : 'baissé'} le ${lastDist.date} puis ${x.from}→${x.to} le ${m} (${x.why})`); }
          lastDist = { kind: x.kind, dir: Math.sign(x.to - x.from), date: m };
        } else p.sugg[m + ':' + x.kind] = 'no';
        const c = E.cfg(p);
        if (x.to > c.longMax + 0.01 || (x.kind === 'chill' && x.to > c.perDay)) v('limite', seed, `proposition hors limites ${x.kind} ${x.to}`);
      }
      if (wi === 0 && !p.chillKm && r() < 0.5) { const d = E.distances(p, trueV); p.chillKm = d.chill; p.longKm = d.long; p.distSet = m; }
      const w = E.planWeek(p, runs, m);
      stats.weeks++;
      if (process.env.DBG == seed) console.log(m, "vrai", trueV.toFixed(1), "estimé", w.vdot.toFixed(1), E.fp(w.paces.pR), E.fp(w.paces.pG), JSON.stringify(p.tests), runs.filter(x=>x.q).slice(-3).map(x=>x.q.toFixed(1)).join(","), w.phase, w.recovery?"REC":"", p.chillKm, p.longKm, w.sessions.map(s=>s.type+(s.test?"T":"")+":"+s.km).join(" "));
      // estimation de la forme contre la vraie forme
      if (w.measured) { stats.est.push(Math.abs(w.vdot - trueV)); if (Object.keys(p.tests).length) stats.estAfterTest.push(Math.abs(w.vdot - trueV)); }
      // sécurité : allure objectif en séance jamais trop au-delà de la VRAIE forme
      const truePace = E.predictTime(trueV, E.distOf(p) * 1000) / E.distOf(p);
      if (w.phase !== 'race' && w.paces.pG < truePace * 0.95) v('allureVraie', seed, `allure en séance ${E.fp(w.paces.pG)} contre vraie forme ${E.fp(truePace)} (estimée ${E.fp(w.paces.pR)})`);
      // progression du volume prévu
      const vol = w.sessions.reduce((a, s) => a + s.km, 0);
      const normal = hist.filter(h => !h.recovery && !h.taper && !h.pause && !h.off && !h.why).slice(-3);
      if (normal.length && !w.recovery && !w.taper && !w.pause && w.phase !== 'race' && !w.offDays.length && !w.why) {
        const ref = Math.max(...normal.map(h => h.vol));
        if (vol > ref * 1.25 && vol - ref > 5) v('progression', seed, `semaine ${wi + 1} : ${Math.round(ref)} → ${Math.round(vol)} km`);
      }
      hist.push({ vol, recovery: w.recovery, taper: w.taper, pause: w.pause, off: w.offDays.length, why: w.why });
      const lg = w.sessions.find(s => s.type === 'long'); if (lg && !w.taper && w.phase !== 'race') maxLong = Math.max(maxLong, lg.km);
      // la semaine se déroule
      let load = 0;
      for (const s of w.sessions) {
        if (r() > adherence) { if (r() < 0.5) p.marks[s.id] = 'missed'; continue; }
        const easyPace = E.pacesFor(trueV, null, 5).eSlow * 0.97;
        let dist = s.km * 1000 * (0.95 + r() * 0.1), time;
        const run = { id: 'r' + s.date, date: s.date };
        if (s.type === 'race') { dist = E.distOf(p) * 1000; time = E.predictTime(trueV, dist) * (1 + (r() - 0.5) * 0.02); }
        else if (s.test) {
          const t = E.predictTime(trueV, s.test) * (1 + (r() - 0.3) * 0.03);
          p.tests[s.date] = { m: s.test, t: Math.round(t) };
          time = dist / 1000 * easyPace * 0.9;
        } else if (s.hard) { time = dist / 1000 * easyPace * 0.85; run.q = trueV + (r() - 0.5) * 2; run.reps = { n: 5, m: 1000, pace: 200 }; }
        else time = dist / 1000 * easyPace * (0.97 + r() * 0.06);
        Object.assign(run, { distance: Math.round(dist), time: Math.round(time) });
        runs.push(run); load += s.hard ? 2 : 1;
        // ressenti
        const fr = r();
        p.feel[s.date] = { r: fr < 0.25 ? 1 : fr < 0.75 ? 2 : fr < 0.95 ? 3 : 4, hard: !!s.hard, pain: r() < 0.015 };
      }
      // progrès réel : selon la régularité, jusqu'à un plafond
      trueV = Math.min(ceiling, trueV + 0.2 * adherence * (load ? 1 : 0) * (trueV > 60 ? 0.7 : 1));
    }
    if (p.raceDate && E.diffDays(p.start, p.raceDate) >= 16 * 7 && E.nSess(p) >= 3 && !(p.exclude || []).includes('long'))
      stats.longReach.push({ ratio: maxLong / E.cfg(p).raceLong, D: p.distance, seed, maxLong, accept: +acceptRate.toFixed(2), longKm: p.longKm, n: E.nSess(p), base: p.baseKm });
    if (p.goalTime) stats.finalGap.push(E.predictTime(trueV, E.distOf(p) * 1000) / p.goalTime - 1);
  } catch (e) { stats.crashes++; v('plantage', seed, e.stack.split('\n').slice(0, 3).join(' | ')); }
}
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const pct = (a, q) => { const b = a.slice().sort((x, y) => x - y); return b[Math.floor(q * (b.length - 1))]; };
if (process.env.LR) for (const x of stats.longReach.filter(x => x.accept > 0).sort((a, b) => a.ratio - b.ratio).slice(0, 8)) console.log("LR", JSON.stringify(x));
console.log(`${N} coureurs simulés, ${stats.weeks} semaines, ${stats.crashes} plantages`);
console.log(`Erreur d'estimation de la forme (VDOT) : moyenne ${mean(stats.est).toFixed(2)}, 90e centile ${pct(stats.est, 0.9).toFixed(2)} ; après un test : moyenne ${mean(stats.estAfterTest).toFixed(2)}, 90e centile ${pct(stats.estAfterTest, 0.9).toFixed(2)}`);
console.log(`Propositions acceptées : ${stats.sugg.up} hausses, ${stats.sugg.down} baisses, ${stats.sugg.osc} allers-retours`);
const lr = stats.longReach.filter(x => x.accept > 0);
console.log(`Sortie longue max atteinte / utile pour la course (prépas ≥ 16 sem., propositions acceptées) : médiane ${pct(lr.map(x => x.ratio), 0.5)?.toFixed(2)}, 10e centile ${pct(lr.map(x => x.ratio), 0.1)?.toFixed(2)}`);
const by = {};
for (const x of issues) (by[x.rule] = by[x.rule] || []).push(x);
for (const [k, list] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${k}: ${list.length} cas, ${new Set(list.map(x => x.seed)).size} coureurs`);
  for (const x of list.slice(0, verbose ? 12 : 4)) console.log(`   seed ${x.seed} : ${x.msg}`);
}
