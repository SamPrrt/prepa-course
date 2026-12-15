/* Règles d'entraînement vérifiées sur chaque semaine d'un programme. */
const E = require('../engine.js');
const workKm = s => {
  // kilomètres « durs » d'une séance : étapes actives hors échauffement / retour au calme
  let m = 0;
  const walk = (steps, mult) => { for (const x of steps || []) { if (x.rep) walk(x.steps, mult * x.rep); else if (x.k === 'active') m += mult * (x.m ? x.m / 1000 : x.s ? x.s / (x.pace ? (x.pace[0] + x.pace[1]) / 2 : 240) : 0); } };
  walk(s.wo, 1);
  return m;
};
const minutes = s => s.km * ((s.pace[0] + s.pace[1]) / 2) / 60;

function checkWeek(p, w, prev, out, ctx) {
  const v = (rule, msg) => out.push({ rule, msg, week: w.monday, seed: ctx.seed });
  const ss = w.sessions;
  const end = E.addDays(w.monday, 6);
  const dates = new Set();
  const vol = ss.reduce((a, s) => a + s.km, 0);
  const long = ss.find(s => s.type === 'long');
  for (const s of ss) {
    const txt = JSON.stringify(s);
    if (!(s.km > 0) || !Number.isFinite(s.km)) v('valid', `km ${s.km} ${s.title}`);
    if (/undefined|NaN|null|Infinity/.test(s.title + (s.steps || []).join(' '))) v('valid', `texte ${s.title} | ${(s.steps || []).join(' ')}`);
    if (!s.pace || !s.pace.every(Number.isFinite)) v('valid', `allure ${s.title}`);
    if (!s.wo || !s.wo.length) v('valid', `pas d'étapes montre ${s.title}`);
    if (/NaN|Infinity/.test(txt)) v('valid', `NaN dans ${s.title}`);
    if (s.date < w.monday || s.date > end) v('valid', `date hors semaine ${s.date}`);
    if (dates.has(s.date)) v('valid', `deux séances le ${s.date}`);
    dates.add(s.date);
    if (s.type !== 'race' && !p.runDays.includes(E.dow(s.date))) v('days', `séance un jour non choisi ${s.date} ${s.title}`);
    if (s.type !== 'race' && ((p.off || {})[s.date] || E.inPause(p, s.date))) v('days', `séance un jour indisponible ${s.date}`);
    if (s.type === 'easy' && s.km < 3) v('size', `chill trop courte ${s.km}`);
    if (s.type === 'long' && minutes(s) > 185) v('size', `sortie longue de ${Math.round(minutes(s))} min (${s.km} km)`);
    const nearR = w.toRace === 1 && p.raceDate && E.diffDays(s.date, p.raceDate) <= 7 && E.dow(p.raceDate) <= 3;
    if (!nearR && s.hard && s.type !== 'race' && !s.test && s.km > Math.max(long ? long.km : 0, E.distances(p, w.vdot).chill * (w.level || 1) * 1.3, 7) * 1.15) v('qcap', `séance dure ${s.km} km > longue ${long ? long.km : 0} km (${s.title})`);
    if (s.hard && s.type !== 'race' && s.type !== 'long' && minutes(s) > 110) v('size', `séance dure de ${Math.round(minutes(s))} min (${s.title})`);
  }
  // nombre de séances : jamais plus que demandé
  if (ss.length > E.nSess(p)) v('count', `${ss.length} séances pour ${E.nSess(p)} demandées`);
  // jours fixes : la séance dure de la semaine va d'abord sur le jour fixe, et du bon type
  const FAMS = { frac: ['vma', 'seuil'], vma: ['vma'], seuil: ['seuil'], allure: ['allure'], quality: null };
  const exc = new Set(p.exclude || []);
  if (w.phase !== 'race' && !/douleur|reprise après/.test(w.why || '')) for (const s of ss) {
    const t = E.prefOf(p, E.dow(s.date));
    if (!t || s.type === 'long') continue;
    if (t === 'easy' && s.hard && !s.moved) v('pin', `séance dure un jour fixé en sortie chill (${s.title})`);
    if (t !== 'easy' && !s.hard && !(w.toRace === 1 && p.raceDate && E.diffDays(s.date, p.raceDate) <= 4) && ss.some(o => o.hard && !o.test && !E.prefOf(p, E.dow(o.date)))) v('pin', `jour fixe ${t} en sortie facile alors qu'une autre séance dure est prévue`);
    if (t !== 'easy' && s.hard && !s.test && FAMS[t] && !FAMS[t].includes(s.type) && FAMS[t].some(f => !exc.has(f))) v('pinType', `jour fixe ${t} : séance ${s.type} (${s.title})`);
  }
  // deux séances dures (ou course) consécutives alors qu'on pouvait les espacer (sauf deux jours fixes côte à côte)
  const hardDays = ss.filter(s => s.hard && !s.pinned).map(s => E.dow(s.date));
  const allHard = ss.filter(s => s.hard).map(s => E.dow(s.date)).sort((a, b) => a - b);
  for (let i = 1; i < allHard.length; i++) if (allHard[i] - allHard[i - 1] === 1 && (hardDays.includes(allHard[i]) || hardDays.includes(allHard[i - 1])) && !ss.some(s => s.type === 'race')) {
    const runDays = p.runDays.filter(d => !(p.off || {})[E.addDays(w.monday, d)]);
    v('hardAdj', `séances dures consécutives (${runDays.length} jours dispo : ${runDays.join(',')})`);
  }
  // part de l'intensité (travail dur hors échauffement), sur les semaines normales
  const v3 = !!p.v2From && w.monday >= p.v2From && w.monday >= (p.v3From || '2026-12-14');
  const work = ss.filter(s => s.hard && s.type !== 'race').reduce((a, s) => a + workKm(s) * (v3 && s.type === 'seuil' ? 0.75 : 1), 0);
  if (vol >= 20 && !ss.some(s => s.test) && ss.filter(s => s.hard).length >= 2 && work / vol > (p.v2From && (ss.length <= 3 || ss.filter(s => s.hard && !s.test && s.type !== 'long').length >= 3) ? 0.32 : 0.27) && w.phase !== 'race') v('intensity', `${Math.round(work / vol * 100)} % du volume en intensité (${Math.round(work)}/${Math.round(vol)} km)`);
  if (long && ss.length >= 3 && !p.longKm && long.km / vol > 0.55 && w.phase !== 'race') v('longShare', `sortie longue ${long.km} km = ${Math.round(long.km / vol * 100)} % de la semaine`);
  // sortie longue avec seuil : le seuil au milieu, du facile avant et après, jamais à côté d'une autre séance dure
  for (const s of ss.filter(x => x.longQ)) {
    const w0 = workKm(s);
    if (w0 > s.km * 0.55) v('longQ', `trop de seuil dans la sortie longue (${w0.toFixed(1)} / ${s.km} km)`);
    const mt = s.title.match(/(\d+) × (\d+) min/), mins = mt ? mt[1] * mt[2] : +(s.title.match(/(\d+) min tempo/) || [])[1];
    if (!(mins >= 15)) v('longQ', `seuil trop court dans la sortie longue (${s.title})`);
    if (w.recovery || w.taper || w.phase === 'race' || w.phase === 'reprise') v('longQ', 'sortie longue avec seuil en semaine allégée / affûtage / reprise');
    if (ss.some(o => o !== s && o.hard && o.type === 'seuil' && !o.pinned && !o.test)) v('longQ', 'une autre séance de seuil la même semaine');
  }
  // allures
  const pc = w.paces;
  if (!(pc.eSlow > pc.eFast && pc.eFast > pc.T && pc.T > pc.I && pc.I > pc.R)) v('paces', `ordre des allures`);
  if (pc.pG > pc.pR + 0.01) v('paces', `allure objectif plus lente que la forme`);
  if (pc.pG < pc.pR * 0.95) v('goalPace', `allure objectif ${E.fp(pc.pG)} contre forme ${E.fp(pc.pR)} (${Math.round((pc.pR / pc.pG - 1) * 100)} % plus vite)`);
  // course
  if (w.phase === 'race' && w.cyc && w.cyc.test && !w.pause && ss.length && !ss.some(s => s.cycleTest)) v('cycleTest', 'pas de test en semaine de test');
  if (w.phase === 'race' && p.raceDate && !(w.cyc && w.cyc.test)) {
    const race = ss.find(s => s.type === 'race');
    if (!race) v('race', `pas de course en semaine de course`);
    else {
      if (race.date !== p.raceDate) v('race', `course le ${race.date} au lieu du ${p.raceDate}`);
      const eve = ss.find(s => s.date === E.addDays(p.raceDate, -1));
      if (eve && eve.hard) v('race', `séance dure la veille`);
      for (const s of ss) if (s.hard && s.type !== 'race' && E.diffDays(s.date, p.raceDate) < 3 && s.date < p.raceDate) v('race', `séance dure ${E.diffDays(s.date, p.raceDate)} j avant la course`);
      const after = ss.filter(s => s.date > p.raceDate && s.hard); if (after.length) v('race', 'séance dure après la course');
    }
  }
  if (ss.some(s => s.test) && !(w.cyc && w.cyc.test) && (w.recovery || w.taper || w.phase === 'race')) v('test', 'test en semaine allégée ou affûtage');
  if (prev && !prev.recovery && !prev.recup && !w.recovery && !prev.pause && !w.pause && !(prev.offDays || []).length && !(w.offDays || []).length && !prev.why && !ctx.created && Math.abs(w.vdot - prev.vdot) < 1.5 && prev.phase !== 'race' && w.phase !== 'race' && !w.taper && !prev.taper) {
    const pv = prev.sessions.reduce((a, s) => a + s.km, 0);
    if (pv >= 10 && vol > pv * 1.25 && vol - pv > 4) v('jump', `volume ${Math.round(pv)} → ${Math.round(vol)} km`);
  }
  if (w.taper && ctx.peak && !(w.offDays || []).length) {
    const pv = ctx.peak;
    if (vol > pv * 1.05 && vol - pv > 1.5 && pv > 0) v('taper', `affûtage plus chargé que la semaine d'avant (${Math.round(pv)} → ${Math.round(vol)})`);
  }
}
module.exports = { checkWeek, workKm, minutes };
