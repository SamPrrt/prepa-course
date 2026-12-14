/* Générateur de profils variés (reproductible). */
const E = require('../engine.js');
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const pick = (r, a) => a[Math.floor(r() * a.length)];
const between = (r, lo, hi) => lo + r() * (hi - lo);

function profile(seed, opts = {}) {
  const r = rng(seed * 7919 + 13);
  const distance = opts.distance ?? pick(r, [5, 5, 10, 10, 21.1, 21.1, 42.195]);
  const vdot = opts.vdot ?? Math.round(between(r, 27, 74) * 10) / 10;
  const nDays = opts.nDays ?? pick(r, [2, 3, 3, 4, 4, 4, 5, 5, 6, 7, 7]);
  const all = [0, 1, 2, 3, 4, 5, 6];
  const runDays = all.slice().sort(() => r() - 0.5).slice(0, nDays).sort((a, b) => a - b);
  const longDay = r() < 0.85 ? pick(r, runDays) : pick(r, all);
  // volume actuel : corrélé au niveau et au nombre de jours, avec des extrêmes
  const kind = r();
  const baseKm = kind < 0.05 ? 0 : kind < 0.1 ? Math.round(between(r, 90, 140)) : Math.round(clamp(nDays * (3 + (vdot - 27) * 0.25) * between(r, 0.6, 1.4), 3, 130));
  const startMon = E.addDays('2026-06-01', 7 * Math.floor(between(r, 0, 40)));
  const start = r() < 0.85 ? startMon : E.addDays(startMon, Math.floor(between(r, 1, 7)));
  const refDist = pick(r, [5, 10, 21.1, 42.195]);
  const p = { distance, runDays, longDay, baseKm, start, refDist };
  const refKind = r();
  if (refKind < 0.8) { p.refTime = Math.round(E.predictTime(vdot, refDist * 1000)); p.refDate = E.addDays(start, -Math.floor(between(r, 0, 150))); }
  else if (refKind < 0.9) { p.refTime = Math.round(E.predictTime(vdot, refDist * 1000)); p.refDate = E.addDays(start, Math.floor(between(r, 1, 40))); }
  // objectif : aucun, réaliste, ambitieux, irréaliste, déjà atteint
  const g = r(), pred = E.predictTime(vdot, distance * 1000);
  p.goalKind = g < 0.2 ? 'none' : g < 0.45 ? 'real' : g < 0.7 ? 'ambit' : g < 0.88 ? 'unreal' : 'beaten';
  const f = { none: null, real: between(r, 0.98, 1), ambit: between(r, 0.92, 0.97), unreal: between(r, 0.7, 0.9), beaten: between(r, 1.02, 1.1) }[p.goalKind];
  p.goalTime = f ? Math.round(pred * f) : null;
  // course : aucune, proche, moyenne, lointaine, avant le début, n'importe quel jour
  const rk = r();
  p.raceDate = rk < 0.25 ? null : rk < 0.35 ? E.addDays(start, Math.floor(between(r, 0, 21))) : rk < 0.75 ? E.addDays(start, Math.floor(between(r, 21, 140))) : rk < 0.97 ? E.addDays(start, Math.floor(between(r, 140, 300))) : E.addDays(start, -Math.floor(between(r, 1, 30)));
  // distances choisies : absentes, raisonnables, extrêmes, incohérentes
  const dk = r();
  if (dk < 0.45) { /* valeurs proposées */ }
  else if (dk < 0.8) { const d = E.distances({ ...p }, vdot); p.chillKm = Math.round(d.chill * between(r, 0.7, 1.4) * 2) / 2; p.longKm = Math.round(d.long * between(r, 0.7, 1.4) * 2) / 2; }
  else if (dk < 0.9) { p.chillKm = pick(r, [3, 4, 25]); p.longKm = pick(r, [5, 45, 30]); }
  else { p.chillKm = Math.round(between(r, 8, 20)); p.longKm = Math.round(between(r, 5, 10)); } // chill plus long que la longue
  // exclusions
  const ex = [];
  if (r() < 0.15) ex.push('long');
  for (const k of ['vma', 'seuil', 'allure']) if (r() < 0.15) ex.push(k);
  if (['vma', 'seuil', 'allure'].every(k => ex.includes(k))) ex.pop();
  if (r() < 0.05) ex.push('easy'); // ancien réglage
  p.exclude = ex;
  // indisponibilités, pauses, ressenti
  p.off = {}; p.pauses = []; p.feel = {};
  if (r() < 0.3) for (let i = 0; i < 6; i++) p.off[E.addDays(start, Math.floor(between(r, 0, 200)))] = true;
  if (r() < 0.25) { const from = E.addDays(start, Math.floor(between(r, 14, 150))); p.pauses.push({ kind: pick(r, ['injury', 'ill', 'break']), from, to: r() < 0.9 ? E.addDays(from, Math.floor(between(r, 2, 40))) : null }); }
  if (r() < 0.3) for (let i = 0; i < 10; i++) p.feel[E.addDays(start, Math.floor(between(r, 0, 200)))] = { r: 1 + Math.floor(r() * 4), hard: r() < 0.4, pain: r() < 0.1 };
  p.marks = {}; p.moves = {};
  // séances par semaine (moins que les jours dispo) et jours fixes (club…), tirés à part pour garder les autres tirages
  const r2 = rng(seed * 104729 + 7);
  if (opts.sessions !== undefined) p.sessions = opts.sessions;
  else if (r2() < 0.55 && nDays > 2) p.sessions = 2 + Math.floor(r2() * (nDays - 1));
  if (opts.prefDays) p.prefDays = opts.prefDays;
  else if (r2() < 0.4) {
    p.prefDays = {};
    const types = ['frac', 'frac', 'vma', 'seuil', 'allure', 'quality', 'easy'];
    const k = r2() < 0.75 ? 1 : 2;
    for (let i = 0; i < k; i++) p.prefDays[pick(r2, r2() < 0.9 ? runDays : all)] = pick(r2, types);
  }
  // version 2 du moteur (sauf SIM_V1=1) ; option sortie longue avec seuil pour un profil sur trois
  if (!process.env.SIM_V1) { p.v2From = '2000-01-01'; if (!process.env.SIM_V2) { p.v3From = '2000-01-01'; p.cycleFrom = '2000-01-01'; } }
  const r3 = rng(seed * 31 + 5);
  if (opts.longQ) p.longQ = '2000-01-01'; else r3(); // option retirée de l'appli : seulement sur demande
  p._vdot = vdot;
  return p;
}
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
module.exports = { profile, rng, pick, between };
