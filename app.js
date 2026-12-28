'use strict';
/* Gasspeicher Deutschland – Daten: GIE AGSI+ (agsi.gie.eu) */
(function () {
  const $app = document.getElementById('app');
  const NF1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const NF2 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const NF0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
  const MON = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'];
  const MONL = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const DAY = 86400000;
  const ZONE_RISK = 30, ZONE_CRIT = 15;
  const SC_COLORS = ['var(--cold)', 'var(--mid)', 'var(--mild)', '#d48a00', '#1f9bb5', '#c2417f'];

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const T = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const dLong = t => { const d = new Date(t); return d.getUTCDate() + '. ' + MONL[d.getUTCMonth()]; };
  const dShort = t => { const d = new Date(t); return d.getUTCDate() + '. ' + MON[d.getUTCMonth()]; };
  const dYear = t => dLong(t) + ' ' + new Date(t).getUTCFullYear();
  const pct = v => NF1.format(v) + '\u00a0%';
  // Datum um n Jahre verschieben (29. Feb. → 28. Feb.)
  function shiftYears(t, n) {
    const d = new Date(t), y = d.getUTCFullYear() + n, m = d.getUTCMonth();
    let day = d.getUTCDate();
    if (m === 1 && day === 29 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) day = 28;
    return Date.UTC(y, m, day);
  }

  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
    return r.json();
  }

  // Neue Version erkennen: index.html wird vom Browser bis zu 10 Minuten zwischengespeichert
  const APP_VERSION = '15';
  fetch('version.txt', { cache: 'no-store' }).then(r => r.ok ? r.text() : null).then(v => {
    v = (v || '').trim();
    if (v && v !== APP_VERSION && !location.search.includes('v=' + v)) location.replace(location.pathname + '?v=' + v);
  }).catch(() => {});

  // web.json: Füllstand und Arbeitsgasvolumen als lückenlose Tagesreihen ab „start“, dazu der letzte Tag vollständig
  function unpack(w) {
    const t0 = T(w.start), rows = [];
    w.full.forEach((f, i) => { if (f != null) rows.push([iso(t0 + i * DAY), f, null, null, null, w.wgv[i], '']); });
    if (!rows.length || rows[rows.length - 1][0] !== w.last[0]) throw new Error('web.json unvollständig');
    rows[rows.length - 1] = w.last;
    return { updated: w.updated, rows };
  }

  async function main() {
    let de, st, kalt;
    try {
      // web.json ist die schlanke Fassung für die Seite; de.json (vollständig) dient als Rückfallebene
      [de, st, kalt] = await Promise.all([getJSON('data/web.json').then(unpack).catch(() => getJSON('data/de.json')), getJSON('data/status.json').catch(() => null), getJSON('data/kalt.json').catch(() => null)]);
    } catch (e) {
      $app.innerHTML = '<div class="err">Die Daten sind gerade nicht verfügbar. Bitte später noch einmal versuchen.</div>';
      return;
    }
    const rows = de.rows.map(r => ({ t: T(r[0]), full: r[1], twh: r[2], inj: r[3], wdr: r[4], wgv: r[5], st: r[6] }));
    const byT = new Map(rows.map(r => [r.t, r]));
    const at = t => byT.get(t);
    const near = t => at(t) || at(t - DAY) || at(t + DAY) || at(t - 2 * DAY);
    const last = rows[rows.length - 1];
    const prev = at(last.t - DAY);
    const wgvNow = last.wgv || (last.twh / last.full * 100);

    // Saison: Winter (1. Okt. – 30. Apr.) oder Sommer (1. Apr. – 15. Nov.)
    const ld = new Date(last.t), ly = ld.getUTCFullYear(), lm = ld.getUTCMonth();
    const winter = lm >= 9 || lm <= 2 || (lm === 3 && ld.getUTCDate() < 30);
    const sy = winter ? (lm >= 9 ? ly : ly - 1) : ly; // Jahr des Saisonbeginns
    const S0 = winter ? Date.UTC(sy, 9, 1) : Date.UTC(sy, 3, 1);
    const S1 = winter ? Date.UTC(sy + 1, 3, 30) : Date.UTC(sy, 10, 15);
    const seasonName = winter ? `Winter ${sy}/${String(sy + 1).slice(2)}` : `Sommer ${sy}`;

    // ---------- Szenarien: Netto-Gasbewegungen früherer Jahre ab heute ----------
    // Szenario aus einer Funktion, die je Tag die Änderung in Prozentpunkten liefert (oder null)
    function scenarioBy(deltaPct, fromT, toT, startTwh) {
      const pts = [[fromT, startTwh / wgvNow * 100]];
      let L = startTwh, have = 0, need = 0, empty = null, crit = null, risk = null, min = { t: fromT, v: pts[0][1] };
      for (let t = fromT + DAY; t <= toT; t += DAY) {
        need++;
        const p = deltaPct(t);
        if (p != null) have++;
        L = Math.min(wgvNow, Math.max(0, L + (p || 0) / 100 * wgvNow));
        const v = L / wgvNow * 100;
        pts.push([t, v]);
        if (v < min.v) min = { t, v };
        if (risk === null && v < ZONE_RISK) risk = t;
        if (crit === null && v < ZONE_CRIT) crit = t;
        if (empty === null && L <= 0.05) empty = t;
      }
      return { pts, ok: need === 0 || have / need > 0.95, empty, crit, risk, min };
    }
    function scenario(offsetYears, fromT, toT, startTwh) {
      const pts = [[fromT, startTwh / wgvNow * 100]];
      let L = startTwh, have = 0, need = 0, empty = null, crit = null, risk = null, min = { t: fromT, v: pts[0][1] };
      for (let t = fromT + DAY; t <= toT; t += DAY) {
        need++;
        const a = at(shiftYears(t, offsetYears)), b = at(shiftYears(t - DAY, offsetYears));
        let dlt = 0;
        // Änderung in Prozentpunkten des damaligen Arbeitsgasvolumens, umgerechnet auf heute
        // (in den ersten Jahren meldeten noch nicht alle Speicher an AGSI)
        if (a && b && a.wgv && a.wgv > 0.7 * wgvNow) { dlt = (a.full - b.full) / 100 * wgvNow; have++; }
        L = Math.min(wgvNow, Math.max(0, L + dlt));
        const v = L / wgvNow * 100;
        pts.push([t, v]);
        if (v < min.v) min = { t, v };
        if (risk === null && v < ZONE_RISK) risk = t;
        if (crit === null && v < ZONE_CRIT) crit = t;
        if (empty === null && L <= 0.05) empty = t;
      }
      return { pts, ok: need === 0 || have / need > 0.95, empty, crit, risk, min };
    }

    const refs = [];
    for (let k = 1; k <= 20; k++) {
      const sc = scenario(-k, last.t, S1, last.twh);
      if (!sc.ok) continue;
      const y = sy - k;
      sc.name = winter ? `${y}/${String(y + 1).slice(2)}` : String(y);
      sc.k = k;
      sc.end = sc.pts[sc.pts.length - 1][1];
      refs.push(sc);
    }
    // Sehr kalte Winter (vor Beginn der AGSI-Daten) über das Temperaturmodell, nur im Winterhalbjahr
    const md = t => { const d = new Date(t); return String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); };
    if (winter && kalt && kalt.winters) Object.entries(kalt.winters).forEach(([name, w], i) => {
      const sc = scenarioBy(t => w.d[md(t)] != null ? w.d[md(t)] : (md(t) === '02-29' ? w.d['02-28'] : null), last.t, S1, last.twh);
      if (!sc.ok) return;
      sc.name = name; sc.model = true; sc.normal = !!w.normal; sc.k = 100 + i; sc.end = sc.pts[sc.pts.length - 1][1];
      refs.push(sc);
    });
    // Einordnung: im Winter nach Tiefpunkt, im Sommer nach Endstand
    const metric = s => winter ? s.min.v : s.end;
    const sorted = refs.filter(r => !r.model).sort((a, b) => metric(a) - metric(b));
    const sel = new Set();
    if (sorted.length) {
      sel.add(sorted[0].name);
      sel.add(sorted[Math.floor(sorted.length / 2)].name);
      if (!refs.some(r => r.model)) sel.add(sorted[sorted.length - 1].name);
    }
    ['2010/11', '1962/63'].forEach(n => { if (refs.some(r => r.model && r.name === n)) sel.add(n); });
    if (winter) sorted.forEach(s => {
      s.tag = s === sorted[0] ? 'stärkste Entnahme' : s === sorted[sorted.length - 1] ? 'geringste Entnahme' : s === sorted[Math.floor(sorted.length / 2)] ? 'mittlere Entnahme' : '';
    });
    const colorOf = new Map();
    const MODEL_COLORS = { '1962/63': '#e8368f', '2010/11': '#00a3c4', '1995/96': '#c2417f', '1996/97': '#d48a00', '1984/85': '#8a8f98', '1986/87': '#5f8f3e', 'Ø 1991–2020': '#8a93a3' };
    refs.filter(r => r.model).forEach(r => { r.tag = r.normal ? 'Temperaturmodell, Durchschnittswinter' : 'Temperaturmodell'; colorOf.set(r.name, MODEL_COLORS[r.name] || '#888'); });
    sorted.forEach((s, i) => colorOf.set(s.name, i === 0 ? SC_COLORS[0] : i === sorted.length - 1 ? SC_COLORS[2] : i === Math.floor(sorted.length / 2) ? SC_COLORS[1] : SC_COLORS[3 + (i % 3)]));

    // ---------- Kopf ----------
    const BANDS = [
      { lo: 0, hi: 15, c: 'var(--s3)', tc: 'var(--s3t)', t: 'kritisch' },
      { lo: 15, hi: 30, c: 'var(--s2)', tc: 'var(--s2t)', t: 'erhöhtes Risiko' },
      { lo: 30, hi: 50, c: 'var(--s1)', tc: 'var(--s1t)', t: 'Ausspeicherleistung sinkt' },
      { lo: 50, hi: 100, c: 'var(--accent)', t: 'normaler Bereich' }
    ];
    const dPts = prev ? last.full - prev.full : null;
    const net = (last.inj != null && last.wdr != null) ? last.inj - last.wdr : null;
    const ya = near(shiftYears(last.t, -1));
    const avgVals = []; for (let k = 1; k <= 10; k++) { const r = at(shiftYears(last.t, -k)); if (r) avgVals.push(r.full); }
    const avgDay = avgVals.length >= 6 ? avgVals.reduce((p, c) => p + c, 0) / avgVals.length : null;
    const avgSpan = `${ly - 10}–${ly - 1}`;
    const heroChips = [];
    if (dPts != null) {
      const down = dPts < 0;
      heroChips.push(`<span class="chip ${down ? 'down' : 'up'}"><span class="ar">${down ? '↓' : '↑'}</span><b>${NF2.format(Math.abs(dPts))} Prozentpunkte</b> zum Vortag</span>`);
    }

    const gauge = (() => {
      const r = 92, cx = 120, cy = 112, a0 = 135, sweep = 270, sw = 16;
      const ang = p => a0 + sweep * p / 100;
      const P = (a, rr) => [cx + rr * Math.cos(a * Math.PI / 180), cy + rr * Math.sin(a * Math.PI / 180)];
      const arc = (p0, p1) => { const a = ang(p0), b = ang(p1); const [x0, y0] = P(a, r), [x1, y1] = P(b, r); return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
      const v = Math.max(0.3, Math.min(100, last.full));
      const gap = 0.35; // kleine Fuge zwischen den Bereichen (in %)
      let g = '';
      BANDS.forEach((bd, i) => {
        const p0 = bd.lo + (i ? gap : 0), p1 = bd.hi - (i < BANDS.length - 1 ? gap : 0);
        g += `<path d="${arc(p0, p1)}" fill="none" stroke="${bd.c}" stroke-opacity=".16" stroke-width="${sw}"/>`;
        if (v > p0) g += `<path d="${arc(p0, Math.min(v, p1))}" fill="none" stroke="${bd.c}" stroke-width="${sw}"/>`;
      });
      // Schwellen beschriften
      [0, 15, 30, 50, 75, 100].forEach(p => { const [x, y] = P(ang(p), r + sw / 2 + 9); g += `<text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" class="gt">${p}</text>`; });
      // Ende des Füllstands markieren
      { const [x, y] = P(ang(v), r); g += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="var(--card)" stroke="var(--ink)" stroke-width="2.5"/>`; }
      // langjähriger Durchschnitt an diesem Tag
      if (avgDay != null) {
        const [x0, y0] = P(ang(avgDay), r - sw / 2 - 5), [x1, y1] = P(ang(avgDay), r + sw / 2 + 5);
        g += `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="var(--card)" stroke-width="7" stroke-linecap="round"/>`;
        g += `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="var(--avg)" stroke-width="4" stroke-linecap="round"/>`;
      }
      return `<svg viewBox="0 -8 240 204" aria-hidden="true">${g}</svg>`;
    })();
    const bandNow = BANDS.find(bd => last.full < bd.hi) || BANDS[BANDS.length - 1];
    const legend = BANDS.slice().reverse().map(bd => `<span class="${bd === bandNow ? 'cur' : ''}"><i style="background:${bd.c}"></i><b>${bd.lo === 0 ? 'unter ' + bd.hi : bd.hi === 100 ? 'über ' + bd.lo : bd.lo + '–' + bd.hi} %</b>${bd.t}</span>`).join('') +
      (avgDay != null ? `<span class="avg"><i></i><b>${pct(avgDay)}</b> Ø an diesem Tag ${avgSpan}</span>` : '');

    // ---------- Nächste Werte ----------
    // Ein neuer Gastag erscheint bei GIE gegen 23 Uhr; die GitHub-Zeitpläne starten oft Stunden verspätet.
    // Deshalb bewusst ein Zeitfenster statt einer genauen Uhrzeit.
    const nextTxt = 'meist abends zwischen 22 und 1 Uhr';

    // ---------- Veränderung am letzten Gastag ----------
    const todayBox = (() => {
      if (dPts == null) return '';
      const down = dPts < 0, flat = Math.abs(dPts) < 0.005, prelim = last.st === 'E';
      const w7 = at(last.t - 7 * DAY), avg7 = w7 ? (last.full - w7.full) / 7 : null;
      // Balken der letzten 14 Tage
      const bars = [];
      for (let k = 13; k >= 0; k--) { const a = at(last.t - k * DAY), b = at(last.t - (k + 1) * DAY); bars.push(a && b ? a.full - b.full : null); }
      const vs = bars.filter(v => v != null);
      const mxP = Math.max(0, ...vs), mxN = Math.max(0, ...vs.map(v => -v)), span = Math.max(0.3, mxP + mxN);
      const BW = 14, GAP = 5, H = 40, mid = 1 + (H - 2) * mxP / span;   // Nulllinie dort, wo Platz gebraucht wird
      let sp = `<svg class="spark" preserveAspectRatio="none" viewBox="0 0 ${14 * (BW + GAP) - GAP} ${H}" aria-hidden="true"><line x1="0" x2="${14 * (BW + GAP)}" y1="${mid}" y2="${mid}" stroke="var(--ink3)" stroke-opacity=".35" stroke-width="1"/>`;
      bars.forEach((v, i) => {
        if (v == null) return;
        const h = Math.max(1.5, Math.abs(v) / span * (H - 2)), x = i * (BW + GAP);
        sp += `<rect x="${x}" y="${v < 0 ? mid : mid - h}" width="${BW}" height="${h}" rx="1.5" fill="${v < 0 ? 'var(--s2)' : 'var(--mild)'}" opacity="${i === 13 ? 1 : .4}"/>`;
      });
      sp += '</svg>';
      // Hochrechnung bis zur nächsten Schwelle bei gleichem Tempo
      let proj = '';
      // Im Winterhalbjahr keine steigende Hochrechnung: kurze Einspeicherphasen (z. B. Feiertage) setzen sich nicht fort
      if (avg7 != null && Math.abs(avg7) > 0.02 && !(avg7 > 0 && (lm >= 9 || lm <= 2))) {
        const ths = avg7 < 0 ? [50, 30, 15].filter(x => x < last.full) : [30, 50, 75, 90].filter(x => x > last.full);
        const th = avg7 < 0 ? ths[0] : ths[0];
        if (th != null) {
          const days = Math.ceil((last.full - th) / -avg7);
          if (days > 0 && days <= 150) proj = `Bleibt es bei diesem Tempo: <b>${avg7 < 0 ? 'unter' : 'über'} ${th}&nbsp;% ab ${dLong(last.t + days * DAY)}</b>`;
        }
      }
      const amount = net != null ? `netto ${NF0.format(Math.abs(net))} GWh ${net < 0 ? 'entnommen' : 'eingespeichert'}` : '';
      const avgTxt = avg7 != null ? `Ø 7 Tage ${avg7 < 0 ? '−' : '+'}${NF2.format(Math.abs(avg7))} pro Tag` : '';
      return `<section class="today ${prelim ? 'prelim ' : ''}${flat ? '' : down ? 'down' : 'up'}">
        <div class="tl">Veränderung am ${dLong(last.t)}${prelim ? '<span>vorläufig</span>' : ''}</div>
        <div class="big"><span class="ar">${flat ? '→' : down ? '↓' : '↑'}</span>${NF2.format(Math.abs(dPts))}<small>Prozentpunkte ${flat ? 'unverändert' : down ? 'weniger' : 'mehr'}</small></div>
        <div class="sp">${sp}<div class="spl"><span>Veränderung je Tag, letzte 14 Tage</span><span>zuletzt</span></div></div>
        <div class="ts">${[amount, avgTxt].filter(Boolean).join(' · ')}</div>
        ${prelim ? '<div class="ts">Vorläufige Meldung: Der Wert wird oft noch korrigiert, dabei kann sich auch die Richtung ändern.</div>' : ''}
        ${proj ? `<div class="tp">${proj}</div>` : ''}
      </section>`;
    })();

    const SHARE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5H16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    let html = `<button class="share" id="share" aria-label="Seite teilen">${SHARE_ICON}</button><header class="hero">
      <h1>Gasspeicher Deutschland</h1>
      <div class="gauge">${gauge}<div class="c"><div class="v">${NF1.format(last.full)}<small>%</small></div>
        <div class="t">${NF0.format(last.twh)} von ${NF0.format(wgvNow)} TWh</div>
        <div class="zn" style="color:${bandNow.tc || bandNow.c}">${bandNow.t}</div></div></div>
      ${todayBox}
      <div class="stand">Stand: Gastag ${dYear(last.t)}${last.st === 'E' ? ' (vorläufig)' : ''}${nextTxt ? `<br>Nächste Werte: ${nextTxt}` : ''}</div>
      <div class="glegend">${legend}</div>
    </header>`;

    // ---------- Warnstufe ----------
    if (st && st.stufe != null) {
      const names = ['Frühwarnstufe', 'Alarmstufe', 'Notfallstufe'];
      const meaning = [
        'Es liegen ernstzunehmende Hinweise vor, dass sich die Versorgungslage erheblich verschlechtern könnte. Ein Krisenteam aus Behörden und Energieversorgern beobachtet die Lage. Der Staat greift nicht in den Markt ein; Verträge und Lieferungen laufen normal weiter.',
        'Die Versorgung ist gestört oder die Nachfrage außergewöhnlich hoch. Der Markt soll die Lage noch selbst bewältigen. Der Staat kann aber zum Beispiel zusätzliche Gasbeschaffung und Einspeicherung anordnen; unter bestimmten Bedingungen dürfen Versorger Preissteigerungen schneller weitergeben.',
        'Die Marktmittel reichen nicht mehr aus. Die Bundesnetzagentur wird zum Bundeslastverteiler und entscheidet, wer wie viel Gas bekommt. Geschützte Kunden – vor allem Haushalte, Krankenhäuser und soziale Einrichtungen – werden bevorzugt versorgt, Industriebetriebe zuerst gedrosselt.'
      ];
      const s = +st.stufe;
      html += `<section class="card"><div class="hd"><h2>Notfallplan Gas</h2>${st.seit && s ? `<span>Stufe ${s} seit ${dYear(T(st.seit))}</span>` : ''}</div><div class="bd">
        <div class="steps" id="steps">${names.map((n, i) => `<button class="step s${i + 1}${s === i + 1 ? ' cur sel' : ''}" data-i="${i}"><i>${s === i + 1 ? 'gilt aktuell' : 'Stufe ' + (i + 1)}</i>${n}</button>`).join('')}</div>
        <p class="p" id="stepTxt"></p>
        <p class="small">Zum Lesen der Erläuterung eine Stufe antippen. Quelle: ${st.quelle ? `<a href="${esc(st.quelle)}" rel="noopener">Bundesnetzagentur</a>` : 'Bundesnetzagentur'}</p>
      </div></section>`;
      setTimeout(() => {
        const box = document.getElementById('steps'), txt = document.getElementById('stepTxt');
        if (!box) return;
        const showStep = i => {
          box.querySelectorAll('.step').forEach(b => b.classList.toggle('sel', +b.dataset.i === i));
          txt.innerHTML = `<b>${names[i]}${s === i + 1 ? ' – gilt aktuell' : ''}.</b> ${meaning[i]}`;
        };
        box.addEventListener('click', e => { const b = e.target.closest('.step'); if (b) showStep(+b.dataset.i); });
        showStep(s ? s - 1 : 0);
      });
    }

    // ---------- Saisonverlauf: aktuelles Speicherjahr im Vergleich ----------
    const gy = lm >= 3 ? ly : ly - 1;                       // Speicherjahr beginnt am 1. April
    const G0 = Date.UTC(gy, 3, 1), G1 = Date.UTC(gy + 1, 2, 31);
    const refYears = []; for (let k = 1; k <= 10; k++) refYears.push(k);
    const bandLo = [], bandHi = [], meanPts = [], prevYearPts = [];
    for (let t = G0; t <= G1; t += DAY) {
      const vals = refYears.map(k => at(shiftYears(t, -k))).filter(Boolean).map(r => r.full);
      if (vals.length >= 6) {
        bandLo.push([t, Math.min(...vals)]); bandHi.push([t, Math.max(...vals)]);
        meanPts.push([t, vals.reduce((p, c) => p + c, 0) / vals.length]);
      }
      const p = at(shiftYears(t, -1)); if (p) prevYearPts.push([t, p.full]);
    }
    const meanNow = (meanPts.find(q => q[0] === last.t) || [])[1];
    const span = `${gy - 10}–${gy - 1}`;
    // Rang: wie viele Jahre hatten an diesem Kalendertag weniger Gas?
    let lower = 0, total = 0, first = null;
    for (let k = 1; k <= 25; k++) { const r = at(shiftYears(last.t, -k)); if (!r) continue; total++; first = new Date(r.t).getUTCFullYear(); if (r.full < last.full) lower++; }
    const rankTxt = total >= 5 ? (lower === 0 ? `Niedrigster Stand an diesem Tag seit Beginn der Daten (${first}).` : lower === total ? `Höchster Stand an diesem Tag seit ${first}.` : '') : '';
    // Tempo gegenüber Vorjahr
    const cmpStart = winter ? (last.t >= Date.UTC(sy, 10, 1) ? Date.UTC(sy, 10, 1) : S0) : G0;
    const cur0 = at(cmpStart), prv0 = near(shiftYears(cmpStart, -1)), prvNow = near(shiftYears(last.t, -1));
    let paceTxt = '';
    if (cur0 && prv0 && prvNow && last.t - cmpStart > 6 * DAY) {
      const chNow = last.full - cur0.full, chPrev = prvNow.full - prv0.full;
      if (Math.abs(chPrev) > 0.5 && Math.sign(chNow) === Math.sign(chPrev)) {
        const ratio = chNow / chPrev - 1, out = chNow < 0;
        const bad = out ? ratio > 0 : ratio < 0;
        paceTxt = `${out ? 'Entleerung' : 'Befüllung'} seit ${dShort(cmpStart)} <b class="${bad ? 'warnc' : ''}">${NF0.format(Math.abs(ratio * 100))}&nbsp;% ${ratio > 0 ? 'schneller' : 'langsamer'}</b> als im Vorjahr.`;
      }
    }
    const tile = (lbl, ref) => {
      if (ref == null) return '';
      const d = last.full - ref;
      return `<div class="tile"><span class="l">${lbl}</span><b>${pct(ref)}</b><span class="d ${d < 0 ? 'neg' : 'pos'}">heute ${NF1.format(Math.abs(d))} Prozent&shy;punkte ${d < 0 ? 'weniger' : 'mehr'}</span></div>`;
    };
    html += `<section class="card"><div class="hd"><h2 class="one">Vergleich mit früheren Jahren</h2></div><div class="bd">
      <div class="tiles">${tile('Vor einem Jahr', ya ? ya.full : null)}${tile('Ø ' + (gy - 10) + '–' + String(gy - 1).slice(2), meanNow)}</div>
      ${rankTxt || paceTxt ? `<p class="p" style="margin:2px 0 8px">${[rankTxt, paceTxt].filter(Boolean).join(' ')}</p>` : ''}
      <div class="readout" id="ro2"></div>
      <div id="c2"></div>
      <div class="legend">
        <span><i style="border-color:var(--accent)"></i>${gy}/${String(gy + 1).slice(2)}</span>
        <span><i style="border-color:var(--prev)"></i>Vorjahr</span>
        <span><i class="d" style="border-color:var(--ink2)"></i>Mittel ${span}</span>
        <span><i class="b"></i>Spanne ${span}</span>
      </div>
    </div></section>`;

    // ---------- Szenarien ----------
    // Einschätzung der Bundesnetzagentur (von Hand gepflegt); nach 30 Tagen ausgeblendet, damit nichts Veraltetes stehen bleibt
    const lage = st && st.lage;
    const lageTxt = lage && Date.now() - T(lage.datum) < 30 * DAY ? ` ${esc(lage.text)} (<a href="${esc(lage.quelle)}" rel="noopener">Bundesnetzagentur, ${dLong(T(lage.datum))}</a>)` : '';
    html += `<section class="card"><div class="hd"><h2 class="one">${winter ? 'Wie weit reicht das Gas?' : 'Wie voll bis November?'}</h2><span>${seasonName}</span></div><div class="bd">
      <p class="p" style="margin-bottom:8px">${winter ? 'Gestrichelt: So ginge es ab heute weiter, wenn der Rest des Winters so verläuft wie in einem früheren Jahr.' : 'Gestrichelt: So ginge es ab heute weiter, wenn so viel eingespeichert wird wie in einem früheren Jahr.'}</p>
      <div class="note"><b>Rechenbeispiele, keine Prognose.</b> ${winter ? 'Zusätzliche Importe, Einsparungen und Preise sind nicht berücksichtigt.' : 'Preise und Marktlage sind nicht berücksichtigt.'}${lageTxt}</div>
      <div class="readout" id="ro1"></div>
      <div id="c1"></div>
      <div class="legend" id="lg1"></div>
      <div id="sctab"></div>
      <details class="more"><summary>Andere Jahre vergleichen</summary><div class="wins" id="wins"></div></details>
      <p class="small">Jede gestrichelte Linie zeigt, wie sich der Füllstand ab heute entwickeln würde, wenn täglich genauso viel Gas ein- und ausgespeichert wird wie am selben Tag im jeweiligen Vergleichsjahr. ${winter ? 'Steile Linien entstehen durch kalte Winter, aber auch durch Marktlage und Speicherstand im jeweiligen Jahr. ' : ''}Das ist ein Rechenbeispiel, keine Prognose: Vor 2022 lag der Verbrauch höher, und volle Speicher konnten schneller ausspeichern als heutige.</p>
    </div></section>`;

    // ---------- Hinweis Ausspeicherung ----------
    html += `<section class="card"><div class="hd"><h2 class="one">Warum 20&nbsp;% keine Reserve sind</h2></div><div class="bd">
      <p class="p">Je leerer ein Speicher ist, desto geringer ist der Druck darin – und desto langsamer lässt sich Gas entnehmen. Bei niedrigen Füllständen kann die Ausspeicherleistung an kalten Tagen nicht mehr reichen, obwohl noch Gas im Speicher ist.</p>
      <p class="p">Der Druck nimmt schon unter etwa <b style="color:var(--s1t)">50 %</b> spürbar ab. Die farbigen Bereiche dienen zur Orientierung: <b style="color:var(--s2t)">unter 30 %</b> erhöhtes Risiko, <b style="color:var(--s3t)">unter 15 %</b> kritischer Bereich. Das sind keine technischen Grenzwerte – sie unterscheiden sich je nach Speicher.</p>
      ${st && st.vorgaben ? `<p class="small">Gesetzliche Vorgaben (bis ${dYear(T(st.vorgaben_bis))}): ${st.vorgaben.map(v => esc(v.text)).join(' · ')}</p>` : ''}
    </div></section>`;

    const upd = de.updated ? new Date(de.updated) : null;
    const updTxt = upd && !isNaN(upd) ? upd.toLocaleString('de-DE', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }) + ' Uhr' : '';
    html += `<footer class="foot">${updTxt ? `Zuletzt abgerufen: ${updTxt}<br>` : ''}Daten: <a href="https://agsi.gie.eu" rel="noopener">GIE AGSI+</a> (Gas Infrastructure Europe), täglich aktualisiert. Ein Gastag läuft von 6 bis 6 Uhr; Werte der letzten Tage können noch korrigiert werden.<br>Alle Angaben ohne Gewähr.</footer>`;
    // Warnung, falls die Daten veraltet sind (GIE veröffentlicht täglich gegen 19:30 Uhr den Vortag)
    const ageDays = (Date.now() - last.t) / DAY;
    if (ageDays > 3.5) html = `<div class="stale">Hinweis: Die neuesten verfügbaren Daten sind vom ${dYear(last.t)}. Die Datenquelle hat seitdem nichts Neues veröffentlicht oder der Abruf ist gestört.</div>` + html;
    $app.innerHTML = html;

    // ---------- Teilen ----------
    document.getElementById('share').addEventListener('click', async () => {
      const url = 'https://mucmeister.github.io/Gasspeicherstand/';
      const text = `Gasspeicher Deutschland: ${pct(last.full)} gefüllt (${bandNow.t}), Stand ${dLong(last.t)}.`;
      if (navigator.share) {
        try { await navigator.share({ title: 'Gasspeicher Deutschland', text, url }); } catch (e) { /* abgebrochen */ }
        return;
      }
      try { await navigator.clipboard.writeText(text + ' ' + url); toast('Link kopiert'); }
      catch (e) { toast(url); }
    });
    function toast(msg) {
      const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
      setTimeout(() => t.classList.add('show'), 10); setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2200);
    }

    // ---------- Diagramm-Baustein ----------
    function chart(host, ro, cfg) {
      const W = 340, H = 230, L = 30, R = 8, Tp = 8, B = 22;
      const x = t => L + (t - cfg.x0) / (cfg.x1 - cfg.x0) * (W - L - R);
      const y = v => Tp + (1 - v / 100) * (H - Tp - B);
      let s = `<svg class="chart" viewBox="0 0 ${W} ${H}">`;
      if (cfg.zoneStrip) {
        // nur ein schmaler Farbstreifen an der Achse – sonst vermischen sich Zonen und Spanne zu Grautönen
        [[50, 100, 'var(--accent)'], [ZONE_RISK, 50, 'var(--s1)'], [ZONE_CRIT, ZONE_RISK, 'var(--s2)'], [0, ZONE_CRIT, 'var(--s3)']].forEach(([a, b, c]) => {
          s += `<rect x="${L - 4}" y="${y(b) + 0.5}" width="4" height="${y(a) - y(b) - 1}" fill="${c}" rx="1"/>`;
        });
      } else {
        s += `<rect x="${L}" y="${y(50)}" width="${W - L - R}" height="${y(ZONE_RISK) - y(50)}" fill="var(--s1)" opacity=".07"/>`;
        s += `<rect x="${L}" y="${y(ZONE_RISK)}" width="${W - L - R}" height="${y(ZONE_CRIT) - y(ZONE_RISK)}" fill="var(--s2)" opacity=".10"/>`;
        s += `<rect x="${L}" y="${y(ZONE_CRIT)}" width="${W - L - R}" height="${y(0) - y(ZONE_CRIT)}" fill="var(--s3)" opacity=".12"/>`;
      }
      for (let v = 0; v <= 100; v += 20) s += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - (cfg.zoneStrip ? 8 : 5)}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`;
      if (cfg.zoneLabels !== false) s += `<text x="${L + 4}" y="${y(ZONE_RISK) + 11}" class="zl" style="paint-order:stroke;stroke:var(--card);stroke-width:3px">erhöhtes Risiko</text>`;
      if (cfg.zoneLabels !== false) s += `<text x="${L + 4}" y="${y(ZONE_CRIT) + 11}" class="zl" style="fill:var(--s3t);paint-order:stroke;stroke:var(--card);stroke-width:3px">kritisch</text>`;
      // Monatsmarken
      const d0 = new Date(cfg.x0);
      for (let m = 0; m < 14; m++) {
        const t = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + m, 1);
        if (t < cfg.x0 || t > cfg.x1) continue;
        const every = (cfg.x1 - cfg.x0) > 200 * DAY ? 2 : 1;
        const lbl = (new Date(t).getUTCMonth() - d0.getUTCMonth() + 12) % every === 0;
        if (!lbl) { s += `<line class="gl" x1="${x(t)}" x2="${x(t)}" y1="${Tp}" y2="${H - B}" opacity=".6"/>`; continue; }
        s += `<line class="gl" x1="${x(t)}" x2="${x(t)}" y1="${Tp}" y2="${H - B}" opacity=".6"/><text x="${x(t) + 2}" y="${H - 7}">${MON[new Date(t).getUTCMonth()]}</text>`;
      }
      (cfg.marks || []).forEach(mk => {
        if (mk.t < cfg.x0 || mk.t > cfg.x1) return;
        s += `<circle cx="${x(mk.t)}" cy="${y(mk.v)}" r="3.5" fill="var(--card)" stroke="var(--ink2)" stroke-width="1.5"/><text x="${x(mk.t) + 6}" y="${y(mk.v) - 5}" style="fill:var(--ink2);font-weight:600">${esc(mk.label)}</text>`;
      });
      if (cfg.band) {
        const lo = cfg.band.lo.filter(q => q[0] >= cfg.x0 && q[0] <= cfg.x1), hi = cfg.band.hi.filter(q => q[0] >= cfg.x0 && q[0] <= cfg.x1);
        if (lo.length > 1) s += `<path d="${hi.map((q, i) => (i ? 'L' : 'M') + x(q[0]).toFixed(1) + ' ' + y(q[1]).toFixed(1)).join('')}${lo.slice().reverse().map(q => 'L' + x(q[0]).toFixed(1) + ' ' + y(q[1]).toFixed(1)).join('')}Z" fill="var(--band)"/>`;
      }
      cfg.series.forEach(se => {
        const p = se.pts.filter(q => q[0] >= cfg.x0 && q[0] <= cfg.x1);
        if (p.length < 2) return;
        s += `<path d="${p.map((q, i) => (i ? 'L' : 'M') + x(q[0]).toFixed(1) + ' ' + y(q[1]).toFixed(1)).join('')}" fill="none" stroke="${se.color}" stroke-width="${se.w || 2}" ${se.dash ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round" stroke-linecap="round" ${se.op ? `opacity="${se.op}"` : ''}/>`;
      });
      cfg.series.filter(se => se.main && cfg.endLabel).forEach(se => {
        const q = se.pts[se.pts.length - 1]; if (!q) return;
        s += `<circle cx="${x(q[0])}" cy="${y(q[1])}" r="4.5" fill="${se.color}" stroke="var(--card)" stroke-width="2"/><text x="${x(q[0]) + 7}" y="${y(q[1]) + 4}" style="font-weight:700;font-size:12px;fill:var(--ink);paint-order:stroke;stroke:var(--card);stroke-width:3px">${pct(q[1])}</text>`;
      });
      if (cfg.today) s += `<line x1="${x(cfg.today)}" x2="${x(cfg.today)}" y1="${Tp}" y2="${H - B}" stroke="var(--ink3)" stroke-dasharray="2 3"/><text x="${x(cfg.today)}" y="${Tp + 9}" text-anchor="middle" style="font-weight:600;fill:var(--ink2);paint-order:stroke;stroke:var(--card);stroke-width:3px">heute</text>`;
      s += `<g id="cur" style="display:none"><line y1="${Tp}" y2="${H - B}" stroke="var(--ink)" stroke-width="1" opacity=".5"/></g></svg>`;
      host.innerHTML = s;
      const svg = host.querySelector('svg'), cur = svg.querySelector('#cur'), line = cur.querySelector('line');
      const valAt = (se, t) => { for (const q of se.pts) if (q[0] === t) return q[1]; return null; };
      const show = t => {
        const parts = cfg.series.filter(se => se.label).map(se => { const v = valAt(se, t); return v == null ? '' : `<span class="sw" style="background:${se.color}"></span>${esc(se.label)} <b>${pct(v)}</b>`; }).filter(Boolean);
        if (cfg.band) { const lo = cfg.band.lo.find(q => q[0] === t), hi = cfg.band.hi.find(q => q[0] === t); if (lo && hi) parts.push(`<span class="sw" style="background:var(--band2)"></span>Spanne <b>${NF0.format(lo[1])}–${NF0.format(hi[1])} %</b>`); }
        ro.innerHTML = `<b>${dLong(t)}</b><br>${parts.join(' ') || '–'}`;
      };
      const reset = () => { cur.style.display = 'none'; ro.innerHTML = cfg.defaultText || ''; };
      const move = e => {
        const r = svg.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width * W;
        let t = cfg.x0 + (px - L) / (W - L - R) * (cfg.x1 - cfg.x0);
        t = Math.round(t / DAY) * DAY;
        t = Math.max(cfg.x0, Math.min(cfg.x1, t));
        cur.style.display = '';
        line.setAttribute('x1', x(t)); line.setAttribute('x2', x(t));
        show(t);
      };
      svg.addEventListener('pointerdown', e => { move(e); });
      svg.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' || e.buttons) move(e); });
      svg.addEventListener('pointerleave', reset);
      svg.addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') setTimeout(reset, 2500); });
      reset();
    }

    const curSeries = { label: 'aktuell', color: 'var(--accent)', w: 3, pts: rows.filter(r => r.t >= S0 && r.t <= last.t).map(r => [r.t, r.full]) };
    const marks = [];
    if (st && st.vorgaben && last.t <= T(st.vorgaben_bis)) st.vorgaben.forEach(v => {
      for (const yy of [sy, sy + 1]) { const t = T(yy + '-' + v.datum); if (t >= S0 && t <= S1) marks.push({ t, v: v.prozent, label: 'Vorgabe ' + v.prozent + ' %' }); }
    });

    function renderMain() {
      const chosen = refs.filter(r => sel.has(r.name));
      chart(document.getElementById('c1'), document.getElementById('ro1'), {
        x0: S0, x1: S1, today: last.t, marks,
        defaultText: '<span style="color:var(--ink3)">Zum Ablesen auf die Grafik tippen.</span>',
        series: [...chosen.map(r => ({ label: r.name, color: colorOf.get(r.name), w: 2.2, dash: true, pts: r.pts })), curSeries]
      });
      document.getElementById('lg1').innerHTML = `<span><i style="border-color:var(--accent)"></i>${seasonName} bisher</span>` +
        chosen.map(r => `<span><i class="d" style="border-color:${colorOf.get(r.name)}"></i>${r.normal ? 'Ø-Winter' : 'wie ' + r.name}${r.model && !r.normal ? '*' : ''}</span>`).join('');
      document.getElementById('wins').innerHTML = refs.slice().sort((a, b) => a.k - b.k).map(r =>
        `<button class="win${sel.has(r.name) ? ' on' : ''}" data-n="${r.name}" style="${sel.has(r.name) ? 'background:' + colorOf.get(r.name) : ''}">${r.normal ? 'Ø-Winter' : r.name}${r.model && !r.normal ? '*' : ''}</button>`).join('') + '<p class="small" style="flex-basis:100%;margin-top:4px">Bis zu vier Jahre gleichzeitig. * = berechnet aus den Temperaturen des Winters (Temperaturmodell), weil es dafür keine vollständigen Speicherdaten gibt.</p>';
      const feb1 = winter ? Date.UTC(sy + 1, 1, 1) : Date.UTC(sy, 10, 1);
      const p0 = v => NF0.format(v) + '\u00a0%';
      const oldestReal = (refs.filter(r => !r.model).sort((a, b) => b.k - a.k)[0] || {}).name || '';
      const rowsH = chosen.slice().sort((a, b) => metric(a) - metric(b)).map(r => {
        const f = r.pts.find(q => q[0] === feb1);
        let txt;
        if (winter) {
          const parts = [];
          if (f && feb1 > last.t && !(r.empty && r.empty < feb1)) parts.push(`am 1. Februar noch ${p0(f[1])}`);
          if (r.empty) parts.push(`<span class="bad">rechnerisch leer ab ${dLong(r.empty)}</span>`);
          else if (r.crit) parts.push(`<span class="bad">${last.full < ZONE_CRIT ? 'bereits kritisch (unter 15&nbsp;%)' : `kritisch (unter 15&nbsp;%) ab ${dLong(r.crit)}`}</span>`, `Tiefststand ${p0(r.min.v)}`);
          else parts.push(`Tiefststand ${p0(r.min.v)} um den ${dLong(r.min.t)}`, last.full < ZONE_RISK ? '<span class="warnc">bereits unter 30&nbsp;%</span>' : r.risk ? `<span class="warnc">unter 30&nbsp;% ab ${dLong(r.risk)}</span>` : 'bleibt über 30&nbsp;%');
          txt = parts.join(', ');
        } else txt = `am 1. November ${p0(f ? f[1] : r.end)}`;
        return `<div class="scr"><span class="dot" style="background:${colorOf.get(r.name)}"></span><div><b>${r.normal ? 'Durchschnittlicher Winter' : 'Wie ' + r.name}</b>${r.tag ? ` <span class="tg">${r.model ? (r.normal ? 'Temperaturmodell, Ø 1991–2020' : 'Temperaturmodell') : r.tag + ' seit ' + oldestReal}</span>` : ''}<br>${txt.replace(/^((?:<[^>]+>)?)(\S)/, (m, a, b) => a + b.toUpperCase())}.</div></div>`;
      }).join('');
      const modelNote = chosen.some(r => r.model) && kalt ? `<p class="small">Temperaturmodell: Winter vor ${oldestReal || '2013'} fehlen in den Speicherdaten. Für sie wird berechnet, wie viel Gas bei den damaligen Temperaturen nach dem heutigen Verbrauchsverhalten (Winter ${kalt.fit.join(', ')}) ausgespeichert würde. Nachgerechnet lag das Modell bis Ende März im Mittel um ${NF0.format(kalt.mae)} Prozentpunkte daneben. Es kennt keine Preise, keine LNG-Mengen und nicht die sinkende Ausspeicherleistung bei leeren Speichern – „rechnerisch leer“ heißt in der Praxis: Gas müsste anderswo herkommen oder eingespart werden.</p>` : '';
      document.getElementById('sctab').innerHTML = chosen.length ? rowsH + modelNote : '<p class="small">Unten ein oder mehrere Vergleichsjahre auswählen.</p>';
    }
    document.getElementById('wins').addEventListener('click', e => {
      const b = e.target.closest('.win'); if (!b) return;
      const n = b.dataset.n;
      if (sel.has(n)) sel.delete(n); else { if (sel.size >= 4) sel.delete(sel.values().next().value); sel.add(n); }
      renderMain();
    });
    renderMain();

    // ---------- Saisonverlauf zeichnen ----------
    chart(document.getElementById('c2'), document.getElementById('ro2'), {
      x0: G0, x1: G1, today: last.t, zoneLabels: false, zoneStrip: true, band: { lo: bandLo, hi: bandHi, label: 'Spanne' },
      defaultText: '<span style="color:var(--ink3)">Zum Ablesen auf die Grafik tippen.</span>',
      endLabel: true,
      series: [
        { label: 'Mittel', color: 'var(--ink2)', w: 1.5, dash: true, pts: meanPts, op: .8 },
        { label: 'Vorjahr', color: 'var(--prev)', w: 2, pts: prevYearPts },
        { label: String(gy) + '/' + String(gy + 1).slice(2), color: 'var(--accent)', w: 3, pts: rows.filter(r => r.t >= G0).map(r => [r.t, r.full]), main: true }
      ]
    });
  }


  // ---------- Aktualisieren in der Home-Bildschirm-App ----------
  // Als App gestartet gibt es kein „Herunterziehen zum Aktualisieren“ von iOS – daher selbst gebaut.
  const standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  const loadedAt = Date.now();
  // Beim Zurückkehren in die App nach mehr als 5 Minuten automatisch neu laden
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - loadedAt > 5 * 60 * 1000) location.reload();
  });
  if (standalone || /[?&]ptr\b/.test(location.search)) {
    const ind = document.createElement('div');
    ind.className = 'ptr';
    ind.innerHTML = '<span class="ptr-i">↓</span><span class="ptr-t">Zum Aktualisieren ziehen</span>';
    document.body.appendChild(ind);
    const TH = 70;
    let y0 = null, dy = 0, busy = false;
    const set = d => {
      const h = Math.min(d, 110);
      ind.style.transform = `translate(-50%, ${h - 50}px)`;
      ind.style.opacity = Math.min(1, d / TH);
      const ready = d >= TH;
      ind.classList.toggle('ready', ready);
      ind.querySelector('.ptr-t').textContent = ready ? 'Loslassen zum Aktualisieren' : 'Zum Aktualisieren ziehen';
    };
    window.addEventListener('touchstart', e => {
      if (busy || window.scrollY > 0 || e.touches.length !== 1) { y0 = null; return; }
      y0 = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    window.addEventListener('touchmove', e => {
      if (y0 === null) return;
      dy = (e.touches[0].clientY - y0) * 0.6;
      if (dy > 0 && window.scrollY <= 0) set(dy); else { dy = 0; set(0); }
    }, { passive: true });
    window.addEventListener('touchend', () => {
      if (y0 === null) return;
      y0 = null;
      if (dy >= TH) {
        busy = true;
        ind.classList.add('busy'); ind.querySelector('.ptr-i').textContent = '↻';
        ind.querySelector('.ptr-t').textContent = 'Wird aktualisiert …';
        ind.style.transform = 'translate(-50%, 30px)';
        setTimeout(() => location.reload(), 250);
      } else { ind.style.transition = 'transform .2s, opacity .2s'; set(0); setTimeout(() => { ind.style.transition = ''; }, 220); }
    });
  }

  main().catch(e => { console.error(e); $app.innerHTML = '<div class="err">Beim Anzeigen ist ein Fehler aufgetreten. Bitte die Seite neu laden.</div>'; });
})();
