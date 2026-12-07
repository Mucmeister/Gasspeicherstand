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
  const pct = v => NF1.format(v) + ' %';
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

  async function main() {
    let de, st;
    try {
      [de, st] = await Promise.all([getJSON('data/de.json'), getJSON('data/status.json').catch(() => null)]);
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
    const winter = lm >= 9 || lm <= 3;
    const sy = winter ? (lm >= 9 ? ly : ly - 1) : ly; // Jahr des Saisonbeginns
    const S0 = winter ? Date.UTC(sy, 9, 1) : Date.UTC(sy, 3, 1);
    const S1 = winter ? Date.UTC(sy + 1, 3, 30) : Date.UTC(sy, 10, 15);
    const seasonName = winter ? `Winter ${sy}/${String(sy + 1).slice(2)}` : `Sommer ${sy}`;

    // ---------- Szenarien: Netto-Gasbewegungen früherer Jahre ab heute ----------
    function scenario(offsetYears, fromT, toT, startTwh) {
      const pts = [[fromT, startTwh / wgvNow * 100]];
      let L = startTwh, have = 0, need = 0, empty = null, crit = null, risk = null, min = { t: fromT, v: pts[0][1] };
      for (let t = fromT + DAY; t <= toT; t += DAY) {
        need++;
        const a = at(shiftYears(t, offsetYears)), b = at(shiftYears(t - DAY, offsetYears));
        let dlt = 0;
        if (a && b) { dlt = a.twh - b.twh; have++; }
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
    // Einordnung: im Winter nach Tiefpunkt, im Sommer nach Endstand
    const metric = s => winter ? s.min.v : s.end;
    const sorted = refs.slice().sort((a, b) => metric(a) - metric(b));
    const sel = new Set();
    if (sorted.length) {
      const named = refs.find(r => r.name === '2010/11');
      sel.add((named || sorted[0]).name);
      sel.add(sorted[Math.floor(sorted.length / 2)].name);
      sel.add(sorted[sorted.length - 1].name);
    }
    if (winter) sorted.forEach(s => {
      s.tag = s === sorted[0] ? 'kältester' : s === sorted[sorted.length - 1] ? 'mildester' : s === sorted[Math.floor(sorted.length / 2)] ? 'mittlerer' : '';
    });
    const colorOf = new Map();
    sorted.forEach((s, i) => colorOf.set(s.name, i === 0 ? SC_COLORS[0] : i === sorted.length - 1 ? SC_COLORS[2] : i === Math.floor(sorted.length / 2) ? SC_COLORS[1] : SC_COLORS[3 + (i % 3)]));

    // ---------- Kopf ----------
    const zoneCol = v => v < ZONE_CRIT ? 'var(--s3)' : v < ZONE_RISK ? 'var(--s2)' : 'var(--accent)';
    const dPts = prev ? last.full - prev.full : null;
    const net = (last.inj != null && last.wdr != null) ? last.inj - last.wdr : null;
    const ya = near(shiftYears(last.t, -1));
    const heroChips = [];
    if (dPts != null) {
      const down = dPts < 0;
      heroChips.push(`<span class="chip ${down ? 'down' : 'up'}"><span class="ar">${down ? '↓' : '↑'}</span><b>${NF2.format(Math.abs(dPts))} Pkt.</b> zum Vortag</span>`);
    }
    if (ya) heroChips.push(`<span class="chip">Vor einem Jahr <b>${pct(ya.full)}</b></span>`);

    const gauge = (() => {
      const r = 92, cx = 110, cy = 110, a0 = 135, sweep = 270;
      const pt = a => [cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)];
      const arc = (from, to) => { const [x0, y0] = pt(from), [x1, y1] = pt(to); return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
      const v = Math.max(0.5, Math.min(100, last.full));
      const tick = p => { const a = a0 + sweep * p / 100; const [x0, y0] = [cx + (r - 15) * Math.cos(a * Math.PI / 180), cy + (r - 15) * Math.sin(a * Math.PI / 180)]; const [x1, y1] = [cx + (r + 15) * Math.cos(a * Math.PI / 180), cy + (r + 15) * Math.sin(a * Math.PI / 180)]; return `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="var(--ink3)" stroke-width="1.5" opacity=".55"/>`; };
      return `<svg viewBox="0 0 220 200" aria-hidden="true">
        <path d="${arc(a0, a0 + sweep)}" fill="none" stroke="var(--line)" stroke-width="16" stroke-linecap="round"/>
        <path d="${arc(a0, a0 + sweep * ZONE_RISK / 100)}" fill="none" stroke="var(--s2)" stroke-opacity=".18" stroke-width="16" stroke-linecap="round"/>
        <path d="${arc(a0, a0 + sweep * ZONE_CRIT / 100)}" fill="none" stroke="var(--s3)" stroke-opacity=".22" stroke-width="16" stroke-linecap="round"/>
        <path d="${arc(a0, a0 + sweep * v / 100)}" fill="none" stroke="${zoneCol(last.full)}" stroke-width="16" stroke-linecap="round"/>
        
      </svg>`;
    })();

    let html = `<header class="hero">
      <h1>Gasspeicher Deutschland</h1>
      <div class="gauge">${gauge}<div class="c"><div class="v">${NF1.format(last.full)}<small>%</small></div>
        <div class="t">${NF0.format(last.twh)} von ${NF0.format(wgvNow)} TWh</div></div></div>
      <div class="chips">${heroChips.join('')}</div>
      <div class="stand">Stand: Gastag ${dYear(last.t)}${last.st === 'E' ? ' (vorläufig)' : ''}${net != null ? ` · ${net < 0 ? 'Ausspeicherung' : 'Einspeicherung'} ${NF0.format(Math.abs(net))} GWh/Tag` : ''}</div>
    </header>`;

    // ---------- Warnstufe ----------
    if (st && st.stufe != null) {
      const names = ['Frühwarnstufe', 'Alarmstufe', 'Notfallstufe'];
      const meaning = [
        'Keine Warnstufe ausgerufen.',
        'Es gibt ernstzunehmende Hinweise auf eine mögliche Verschlechterung der Versorgung. Ein Krisenteam beobachtet die Lage, der Staat greift nicht in den Markt ein.',
        'Die Versorgung ist gestört oder die Nachfrage außergewöhnlich hoch. Der Markt soll die Lage noch selbst bewältigen, der Staat kann aber z. B. zusätzliche Gasbeschaffung anordnen.',
        'Die Marktmittel reichen nicht mehr aus. Die Bundesnetzagentur verteilt Gas als Bundeslastverteiler; geschützte Kunden wie Haushalte werden bevorzugt versorgt.'
      ];
      const s = +st.stufe;
      html += `<section class="card"><div class="hd"><h2>Notfallplan Gas</h2>${st.seit ? `<span>seit ${dYear(T(st.seit))}</span>` : ''}</div><div class="bd">
        <div class="steps">${names.map((n, i) => `<div class="step s${i + 1}${s === i + 1 ? ' on' : ''}"><i>Stufe ${i + 1}</i>${n}</div>`).join('')}</div>
        <p class="p">${s ? `Aktuell gilt die <b>${names[s - 1]}</b>. ` : ''}${meaning[s] || ''}</p>
        ${st.quelle ? `<p class="small">Quelle: <a href="${esc(st.quelle)}" rel="noopener">Bundesnetzagentur</a></p>` : ''}
      </div></section>`;
    }

    // ---------- Hauptgrafik: Szenarien ----------
    html += `<section class="card"><div class="hd"><h2>${winter ? 'Was, wenn der Winter wird wie …' : 'Was, wenn der Sommer wird wie …'}</h2><span>${seasonName}</span></div><div class="bd">
      <div class="readout" id="ro1"></div>
      <div id="c1"></div>
      <div class="legend" id="lg1"></div>
      <div class="wins" id="wins" style="margin-top:12px"></div>
      <div id="sctab"></div>
      <p class="small">Jede gestrichelte Linie zeigt, wie sich der Füllstand ab heute entwickeln würde, wenn täglich genauso viel Gas ein- und ausgespeichert wird wie am selben Tag im jeweiligen Vergleichsjahr. ${winter ? 'Kalte Winter mit hohem Verbrauch führen zu steilen Linien.' : ''} Das ist ein Rechenbeispiel, keine Prognose: Verbrauch, Importe und Preise sind heute anders als damals.</p>
    </div></section>`;

    // ---------- Vergleich mit dem Vorjahr ----------
    const cmpStart = winter ? (last.t >= Date.UTC(sy, 10, 1) ? Date.UTC(sy, 10, 1) : S0) : S0;
    const cmpEnd = winter ? Date.UTC(sy + 1, 2, 31) : Date.UTC(sy, 10, 1);
    const cur0 = at(cmpStart), prv0 = near(shiftYears(cmpStart, -1)), prvNow = near(shiftYears(last.t, -1));
    let cmpHead = '';
    if (cur0 && prv0 && prvNow && last.t > cmpStart) {
      const dropNow = cur0.full - last.full, dropPrev = prv0.full - prvNow.full;
      if (Math.abs(dropPrev) > 0.5) {
        const ratio = dropNow / dropPrev - 1;
        const verb = winter ? 'Entleerung' : (dropNow < 0 ? 'Befüllung' : 'Entleerung');
        const faster = winter ? ratio > 0 : ratio < 0;
        cmpHead = `${verb} seit ${dShort(cmpStart)} bislang <b class="${faster ? 'warnc' : ''}">${NF0.format(Math.abs(ratio * 100))} % ${ratio > 0 ? 'schneller' : 'langsamer'}</b> als im Vorjahr`;
      }
    }
    html += `<section class="card"><div class="hd"><h2>Vergleich mit dem Vorjahr</h2><span>ab ${dShort(cmpStart)}</span></div><div class="bd">
      ${cmpHead ? `<p class="p" style="margin-bottom:8px">${cmpHead}.</p>` : ''}
      <div class="readout" id="ro2"></div>
      <div id="c2"></div>
      <div class="legend">
        <span><i style="border-color:var(--ink3)"></i>Vorjahr</span>
        <span><i style="border-color:var(--accent)"></i>${seasonName}</span>
        <span><i class="d" style="border-color:var(--accent2)"></i>erwartet nach Vorjahr</span>
        <span><i class="d" style="border-color:var(--cold)"></i>ab heute wie Vorjahr</span>
      </div>
      <p class="small">„Erwartet nach Vorjahr“: Verlauf des Vorjahres, verschoben um den Unterschied am ${dShort(cmpStart)}. „Ab heute wie Vorjahr“: heutiger Stand plus die täglichen Netto-Gasbewegungen des Vorjahres. Arbeitsgasvolumen gleich dem heutigen.</p>
    </div></section>`;

    // ---------- Hinweis Ausspeicherung ----------
    html += `<section class="card"><div class="hd"><h2>Warum 20 % nicht „noch 20 % Reserve“ heißt</h2></div><div class="bd">
      <p class="p">Je leerer ein Speicher ist, desto geringer ist der Druck darin – und desto langsamer lässt sich Gas entnehmen. Bei niedrigen Füllständen kann die Ausspeicherleistung an kalten Tagen nicht mehr reichen, obwohl noch Gas im Speicher ist.</p>
      <p class="p">Die farbigen Bereiche dienen deshalb zur Orientierung: <b style="color:var(--s2)">unter 30 %</b> erhöhtes Risiko, <b style="color:var(--s3)">unter 15 %</b> kritischer Bereich. Das sind keine technischen Grenzwerte – sie unterscheiden sich je nach Speicher.</p>
      ${st && st.vorgaben ? `<p class="small">Gesetzliche Vorgaben (bis ${dYear(T(st.vorgaben_bis))}): ${st.vorgaben.map(v => esc(v.text)).join(' · ')}</p>` : ''}
    </div></section>`;

    html += `<footer class="foot">Daten: <a href="https://agsi.gie.eu" rel="noopener">GIE AGSI+</a> (Gas Infrastructure Europe), täglich aktualisiert. Ein Gastag läuft von 6 bis 6 Uhr; Werte der letzten Tage können noch korrigiert werden.<br>Alle Angaben ohne Gewähr.</footer>`;
    $app.innerHTML = html;

    // ---------- Diagramm-Baustein ----------
    function chart(host, ro, cfg) {
      const W = 340, H = 230, L = 30, R = 8, Tp = 8, B = 22;
      const x = t => L + (t - cfg.x0) / (cfg.x1 - cfg.x0) * (W - L - R);
      const y = v => Tp + (1 - v / 100) * (H - Tp - B);
      let s = `<svg class="chart" viewBox="0 0 ${W} ${H}">`;
      s += `<rect x="${L}" y="${y(ZONE_RISK)}" width="${W - L - R}" height="${y(ZONE_CRIT) - y(ZONE_RISK)}" fill="var(--s2)" opacity=".10"/>`;
      s += `<rect x="${L}" y="${y(ZONE_CRIT)}" width="${W - L - R}" height="${y(0) - y(ZONE_CRIT)}" fill="var(--s3)" opacity=".12"/>`;
      for (let v = 0; v <= 100; v += 20) s += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 5}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`;
      s += `<text x="${L + 4}" y="${y(ZONE_RISK) + 11}" class="zl">erhöhtes Risiko</text>`;
      s += `<text x="${L + 4}" y="${y(ZONE_CRIT) + 11}" class="zl" style="fill:var(--s3)">kritisch</text>`;
      // Monatsmarken
      const d0 = new Date(cfg.x0);
      for (let m = 0; m < 14; m++) {
        const t = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + m, 1);
        if (t < cfg.x0 || t > cfg.x1) continue;
        s += `<line class="gl" x1="${x(t)}" x2="${x(t)}" y1="${Tp}" y2="${H - B}" opacity=".6"/><text x="${x(t) + 2}" y="${H - 7}">${MON[new Date(t).getUTCMonth()]}</text>`;
      }
      (cfg.marks || []).forEach(mk => {
        if (mk.t < cfg.x0 || mk.t > cfg.x1) return;
        s += `<circle cx="${x(mk.t)}" cy="${y(mk.v)}" r="3.5" fill="var(--card)" stroke="var(--ink2)" stroke-width="1.5"/><text x="${x(mk.t) + 6}" y="${y(mk.v) - 5}" style="fill:var(--ink2);font-weight:600">${esc(mk.label)}</text>`;
      });
      cfg.series.forEach(se => {
        const p = se.pts.filter(q => q[0] >= cfg.x0 && q[0] <= cfg.x1);
        if (p.length < 2) return;
        s += `<path d="${p.map((q, i) => (i ? 'L' : 'M') + x(q[0]).toFixed(1) + ' ' + y(q[1]).toFixed(1)).join('')}" fill="none" stroke="${se.color}" stroke-width="${se.w || 2}" ${se.dash ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round" stroke-linecap="round" ${se.op ? `opacity="${se.op}"` : ''}/>`;
      });
      if (cfg.today) s += `<line x1="${x(cfg.today)}" x2="${x(cfg.today)}" y1="${Tp}" y2="${H - B}" stroke="var(--ink3)" stroke-dasharray="2 3"/><text x="${x(cfg.today)}" y="${Tp + 9}" text-anchor="middle" style="font-weight:600;fill:var(--ink2);paint-order:stroke;stroke:var(--card);stroke-width:3px">heute</text>`;
      s += `<g id="cur" style="display:none"><line y1="${Tp}" y2="${H - B}" stroke="var(--ink)" stroke-width="1" opacity=".5"/></g></svg>`;
      host.innerHTML = s;
      const svg = host.querySelector('svg'), cur = svg.querySelector('#cur'), line = cur.querySelector('line');
      const valAt = (se, t) => { for (const q of se.pts) if (q[0] === t) return q[1]; return null; };
      const show = t => {
        const parts = cfg.series.filter(se => se.label).map(se => { const v = valAt(se, t); return v == null ? '' : `<span class="sw" style="background:${se.color}"></span>${esc(se.label)} <b>${pct(v)}</b>`; }).filter(Boolean);
        ro.innerHTML = `<b>${dYear(t)}</b><br>${parts.join(' ') || '–'}`;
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
        chosen.map(r => `<span><i class="d" style="border-color:${colorOf.get(r.name)}"></i>wie ${r.name}</span>`).join('');
      document.getElementById('wins').innerHTML = refs.slice().sort((a, b) => a.k - b.k).map(r =>
        `<button class="win${sel.has(r.name) ? ' on' : ''}" data-n="${r.name}" style="${sel.has(r.name) ? 'background:' + colorOf.get(r.name) : ''}">${r.name}</button>`).join('');
      const feb1 = winter ? Date.UTC(sy + 1, 1, 1) : Date.UTC(sy, 10, 1);
      const rowsH = chosen.slice().sort((a, b) => metric(a) - metric(b)).map(r => {
        const f = r.pts.find(q => q[0] === feb1);
        const critTxt = r.empty ? `<span class="bad">leer ${dShort(r.empty)}</span>` : r.crit ? `<span class="bad">${dShort(r.crit)}</span>` : r.risk ? `<span class="warnc">&lt;30 % ${dShort(r.risk)}</span>` : '–';
        return `<div class="sc"><div class="n"><span class="dot" style="background:${colorOf.get(r.name)}"></span>wie ${r.name}${r.tag ? `<small>${r.tag} Winter seit ${refs[refs.length - 1].name}</small>` : ''}</div>
          <div>${f ? pct(f[1]) : '–'}</div><div>${winter ? pct(r.min.v) : pct(r.end)}</div><div>${winter ? critTxt : ''}</div></div>`;
      }).join('');
      document.getElementById('sctab').innerHTML = chosen.length ? `<div class="sc h"><div>Szenario</div><div>${winter ? '1. Feb.' : '1. Nov.'}</div><div>${winter ? 'Tiefst' : 'Ende'}</div><div>${winter ? 'unter 15 %' : ''}</div></div>${rowsH}` : '<p class="small">Oben ein oder mehrere Vergleichsjahre antippen.</p>';
    }
    document.getElementById('wins').addEventListener('click', e => {
      const b = e.target.closest('.win'); if (!b) return;
      const n = b.dataset.n;
      if (sel.has(n)) sel.delete(n); else { if (sel.size >= 4) sel.delete(sel.values().next().value); sel.add(n); }
      renderMain();
    });
    renderMain();

    // ---------- Vorjahresvergleich ----------
    const prevPts = [], expPts = [];
    const off = cur0 && prv0 ? cur0.full - prv0.full : 0;
    for (let t = cmpStart; t <= cmpEnd; t += DAY) {
      const p = at(shiftYears(t, -1));
      if (p) { prevPts.push([t, p.full]); if (cur0 && prv0) expPts.push([t, Math.max(0, p.full + off)]); }
    }
    const likePrev = scenario(-1, last.t, cmpEnd, last.twh);
    const endTxt = (() => {
      if (!likePrev.ok) return '';
      const m = likePrev.min;
      return `<span style="color:var(--ink3)">Ab heute wie Vorjahr: Tiefststand <b style="color:var(--ink)">${pct(m.v)}</b> am ${dLong(m.t)}${likePrev.crit ? `, unter 15 % ab ${dLong(likePrev.crit)}` : ''}.</span>`;
    })();
    chart(document.getElementById('c2'), document.getElementById('ro2'), {
      x0: cmpStart, x1: cmpEnd, today: last.t,
      defaultText: endTxt,
      marks: likePrev.ok ? [{ t: likePrev.min.t, v: likePrev.min.v, label: pct(likePrev.min.v) }] : [],
      series: [
        { label: 'Vorjahr', color: 'var(--ink3)', w: 2.2, pts: prevPts },
        { label: 'erwartet', color: 'var(--accent2)', w: 2, dash: true, pts: expPts },
        ...(likePrev.ok ? [{ label: 'wie Vorjahr', color: 'var(--cold)', w: 2.2, dash: true, pts: likePrev.pts }] : []),
        { label: 'aktuell', color: 'var(--accent)', w: 3, pts: rows.filter(r => r.t >= cmpStart && r.t <= last.t).map(r => [r.t, r.full]) }
      ]
    });
  }

  main().catch(e => { console.error(e); $app.innerHTML = '<div class="err">Beim Anzeigen ist ein Fehler aufgetreten. Bitte die Seite neu laden.</div>'; });
})();
