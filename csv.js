/* Prépa 5 km — lecture de l'export CSV « Activités » de Garmin Connect.
   Accepte les en-têtes français ou anglais, la virgule ou le point décimal, et le séparateur , ou ;. */
const GarminCSV = (() => {
  function rows(text) {
    text = text.replace(/^﻿/, '');
    const first = text.split(/\r?\n/, 1)[0];
    const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    const out = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        if (row.some(x => x.trim() !== '')) out.push(row);
        row = [];
      } else cell += c;
    }
    row.push(cell);
    if (row.some(x => x.trim() !== '')) out.push(row);
    return out;
  }

  const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  function col(headers, patterns) {
    for (const p of patterns) { const i = headers.findIndex(h => p.test(h)); if (i >= 0) return i; }
    return -1;
  }

  /* "5,02" "5.02" "1 234,5" "1,234.5" "--" → nombre ou null */
  function num(s) {
    s = String(s ?? '').trim().replace(/[\s  ]/g, '');
    if (!s || s === '--') return null;
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
    else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(',', '.');
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  }
  /* "00:28:31" "28:31" "0:28:31.4" "1:02:03,5" → secondes */
  function dur(s) {
    s = String(s ?? '').trim().replace(',', '.');
    if (!s || s === '--') return null;
    const parts = s.split(':').map(Number);
    if (parts.some(x => !Number.isFinite(x))) return null;
    return parts.reduce((a, x) => a * 60 + x, 0);
  }
  /* "2026-11-30 18:12:45" "30/11/2026 18:12" "11/30/2026" → AAAA-MM-JJ */
  function date(s) {
    s = String(s ?? '').trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/);
    if (m) {
      let d = +m[1], mo = +m[2];
      if (mo > 12) [d, mo] = [mo, d]; // format américain
      return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  const RUN = /(course|running|run\b|trail|tapis|treadmill|piste|track)/;
  const NOT_RUN = /(velo|cycl|bike|vtt|marche|walk|randonnee|hik|natation|swim|ski|rameur|row)/;

  /* Fichier de circuits d'UNE activité (page de l'activité → Exporter en CSV).
     Il ne contient pas de date : elle est demandée à l'import. */
  /* Colonnes de détail communes aux deux exports (circuits et liste d'activités). */
  const EXTRA = {
    hrMax: [/^frequence cardiaque maximale/, /^fc max/, /^max hr/],
    up: [/^ascension totale/, /^total ascent/],
    down: [/^descente totale/, /^total descent/],
    cad: [/^cadence de course moyenne/, /^avg run cadence/, /^cadence moyenne/],
    cadMax: [/^cadence de course maximale/, /^max run cadence/],
    stride: [/^longueur moyenne des foulees/, /^avg stride length/],
    cal: [/^calories/],
    best: [/^meilleure allure/, /^best pace/],
    elapsed: [/^temps ecoule/, /^elapsed time/],
  };
  const PACE = new Set(['best']), DUR = new Set(['elapsed']);
  function extras(headers) {
    const idx = {};
    for (const [k, ps] of Object.entries(EXTRA)) { const i = col(headers, ps); if (i >= 0) idx[k] = i; }
    return idx;
  }
  /* Lit les colonnes de détail d'une ligne ; ignore les « -- » et les valeurs aberrantes. */
  function readExtras(r, idx) {
    const o = {};
    for (const [k, i] of Object.entries(idx)) {
      const v = PACE.has(k) || DUR.has(k) ? dur(r[i]) : num(r[i]);
      if (v === null || !Number.isFinite(v)) continue;
      if ((k === 'hrMax') && (v < 40 || v > 240)) continue;
      if ((k === 'cad' || k === 'cadMax') && (v < 60 || v > 260)) continue;
      if (k === 'stride' && (v <= 0 || v > 3)) continue;
      if (k === 'best' && (v < 90 || v > 1200)) continue;
      o[k] = k === 'stride' ? Math.round(v * 100) / 100 : Math.round(v);
    }
    return o;
  }

  function parseLaps(all, headers) {
    const iDist = col(headers, [/^distance/]);
    const iDur = col(headers, [/^duree$/, /^time$/]);
    const iMov = col(headers, [/^temps de deplacement$/, /^moving time$/]);
    const iHr = col(headers, [/^frequence cardiaque moyenne/, /^avg hr/]);
    if (iDist < 0 || iDur < 0) throw new Error('Fichier de circuits illisible : colonnes Distance ou Durée introuvables.');
    const ix = extras(headers);
    const isSum = r => /^(recapitulatif|summary|total)/.test(norm(r[0] || ''));
    const sum = all.slice(1).find(isSum);
    const laps = all.slice(1).filter(r => !isSum(r)).map(r => {
      const hr = iHr >= 0 ? num(r[iHr]) : null, mv = iMov >= 0 ? dur(r[iMov]) : null;
      return { km: num(r[iDist]), t: dur(r[iDur]), ...(mv ? { mv } : {}), ...(hr > 40 && hr < 230 ? { hr: Math.round(hr) } : {}), ...readExtras(r, ix) };
    }).filter(l => l.km > 0 && l.t > 0);
    let km = sum ? num(sum[iDist]) : laps.reduce((a, l) => a + l.km, 0);
    const t = sum ? (iMov >= 0 && dur(sum[iMov])) || dur(sum[iDur]) : laps.reduce((a, l) => a + l.t, 0);
    if (!km || !t) throw new Error('Fichier de circuits sans distance ni durée totale.');
    if (km > 150) km /= 1000;
    const hr = sum && iHr >= 0 ? num(sum[iHr]) : null;
    const total = sum ? dur(sum[iDur]) : null;
    // tours au format compact pour le stockage : [km, s, FC moy, FC max, cadence, D+, D-, foulée, meilleure allure]
    const L = laps.map(l => [Math.round(l.km * 100) / 100, Math.round(l.t * 10) / 10, l.hr ?? null, l.hrMax ?? null, l.cad ?? null, l.up ?? null, l.down ?? null, l.stride ?? null, l.best ?? null]);
    return {
      distance: Math.round(km * 1000), time: Math.round(t), hr: hr && hr > 40 && hr < 230 ? Math.round(hr) : null,
      ...(sum ? readExtras(sum, ix) : {}), ...(total && total > t + 5 ? { elapsed: Math.round(total) } : {}),
      laps: L, ...(reps(laps).reps ? reps(laps) : tempo(laps)),
    };
  }

  /* Repère une partie rapide continue (seuil, tempo, fin rapide) dans une sortie sans fractionné :
     des tours consécutifs nettement plus rapides que l'allure habituelle de la sortie, 2 km et 8 min au moins en tout. */
  function tempo(laps) {
    const ok = laps.filter(l => l.km >= 0.3);
    if (ok.length < 4) return {};
    const pace = l => l.t / l.km;
    const med = ok.map(pace).sort((a, b) => a - b)[Math.floor(ok.length / 2)];
    const blocks = []; let cur = null;
    for (const l of laps) {
      if (l.km >= 0.3 && pace(l) <= med * 0.92) { cur = cur || { km: 0, t: 0 }; cur.km += l.km; cur.t += l.t; }
      else if (l.km >= 0.3) { if (cur) blocks.push(cur); cur = null; }
    }
    if (cur) blocks.push(cur);
    const fast = blocks.filter(b => b.km >= 0.8);
    const km = fast.reduce((a, b) => a + b.km, 0), t = fast.reduce((a, b) => a + b.t, 0);
    const total = laps.reduce((a, l) => a + l.km, 0);
    // toute la sortie rapide : ce n'est pas une partie rapide, c'est une sortie soutenue
    if (km < 2 || t < 480 || km > total * 0.7) return {};
    return { tempo: { km: Math.round(km * 10) / 10, pace: Math.round(t / km), n: fast.length } };
  }

  /* Repère les répétitions rapides d'une séance de fractionné et en déduit un indice de forme.
     Une fraction de 800 m ou plus est lue comme un effort à VO2max, une plus courte à 108 %. */
  function reps(laps) {
    const long = laps.filter(l => l.km >= 0.3);
    if (long.length < 3) return {};
    const pace = l => l.t / l.km;
    const sorted = long.map(pace).sort((a, b) => a - b);
    // tours rapides consécutifs = une seule répétition (ex. 1200 m coupé en 1000 + 200 par la montre)
    const groups = []; let cur = null;
    for (const l of laps) {
      if (l.km >= 0.05 && pace(l) <= sorted[0] * 1.12) { cur = cur || { km: 0, t: 0 }; cur.km += l.km; cur.t += l.t; }
      else { if (cur) groups.push(cur); cur = null; }
    }
    if (cur) groups.push(cur);
    const fast = groups.filter(g => g.km >= 0.3);
    const median = sorted[Math.floor(sorted.length / 2)];
    const fastKm = fast.reduce((a, l) => a + l.km, 0);
    const fastPace = fast.reduce((a, l) => a + l.t, 0) / fastKm;
    const easyPace = sorted[sorted.length - 1];
    // sortie régulière (toutes les fractions se ressemblent) : pas de fractionné
    if (fast.length < 2 || fastKm < 0.8 || fastPace > 0.85 * Math.max(median, easyPace * 0.9)) return {};
    const v = fast.map(l => { const vel = l.km * 1000 / (l.t / 60); return (-4.6 + 0.182258 * vel + 0.000104 * vel * vel) / (l.km >= 0.8 ? 1 : 1.08); }).sort((a, b) => a - b);
    const q = v[Math.floor(v.length / 2)];
    const list = fast.map(g => Math.round(g.km * 10) * 100);
    const out = { reps: { n: fast.length, m: Math.round(fastKm / fast.length * 10) * 100, pace: Math.round(fastPace), ...(new Set(list).size > 1 ? { list } : {}) } };
    if (q > 25 && q < 85) out.q = Math.round(q * 10) / 10;
    return out;
  }

  /* Retourne { kind: 'list', runs, skipped, total } ou { kind: 'laps', run }, ou lève une erreur lisible. */
  function parse(text) {
    const all = rows(text);
    if (all.length < 2) throw new Error('Le fichier est vide ou ne contient qu\'une ligne.');
    const headers = all[0].map(norm);
    if (/^(circuits?|laps?|tours?)$/.test(headers[0])) return { kind: 'laps', run: parseLaps(all, headers) };
    const iType = col(headers, [/^type d.activite$/, /^activity type$/, /type/]);
    const iDate = col(headers, [/^date$/, /^date/]);
    const iTitle = col(headers, [/^titre$/, /^title$/, /^nom/, /^name/]);
    const iDist = col(headers, [/^distance$/, /^distance/]);
    // durée : temps de déplacement si présent, sinon durée totale (le tapis n'a souvent pas de temps de déplacement)
    const iTimes = [/temps de deplacement/, /^moving time/, /^duree$/, /^time$/, /^temps$/, /temps ecoule/, /elapsed time/].map(p => col(headers, [p])).filter(i => i >= 0);
    const iHr = col(headers, [/frequence cardiaque moyenne/, /^fc moyenne/, /^avg hr/, /average heart/]);
    if (iDate < 0 || iDist < 0 || !iTimes.length)
      throw new Error('Ce fichier ne ressemble pas à un export « Activités » de Garmin Connect : colonnes Date, Distance ou Durée introuvables.');
    const ix = extras(headers);
    const runs = []; let skipped = 0;
    for (const r of all.slice(1)) {
      const type = iType >= 0 ? norm(r[iType] || '') : '';
      if (iType >= 0 && (!RUN.test(type) || NOT_RUN.test(type))) { skipped++; continue; }
      const d = date(r[iDate]);
      let km = num(r[iDist]);
      const t = iTimes.map(i => dur(r[i])).find(x => x > 0);
      if (!d || !km || !t) { skipped++; continue; }
      if (km > 150) km /= 1000; // distance exportée en mètres
      const hr = iHr >= 0 ? num(r[iHr]) : null;
      const clock = String(r[iDate]).match(/(\d{1,2}):(\d{2})/);
      runs.push({
        id: `${d}T${clock ? clock[1].padStart(2, '0') + clock[2] : '0000'}-${Math.round(km * 100)}`,
        date: d, name: (iTitle >= 0 ? String(r[iTitle] || '').trim() : '') || 'Course',
        distance: Math.round(km * 1000), time: Math.round(t), hr: hr && hr > 40 && hr < 230 ? Math.round(hr) : null,
        ...readExtras(r, ix),
      });
    }
    return { kind: 'list', runs, skipped, total: all.length - 1 };
  }
  /* « 6 × 1000 m » ou « 800/1000/1200/1200/1000/800 m » */
  const repsLabel = r => r.list && r.list.length ? `${r.list.join('/')} m` : `${r.n} × ${r.m} m`;
  return { parse, rows, num, dur, date, reps, tempo, repsLabel };
})();
if (typeof module !== 'undefined') module.exports = GarminCSV;
