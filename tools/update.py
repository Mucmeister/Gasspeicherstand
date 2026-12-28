#!/usr/bin/env python3
"""Holt den Füllstand der deutschen Gasspeicher von GIE AGSI+ und legt ihn unter data/de.json ab.

Benötigt die Umgebungsvariable GIE_API_KEY (GitHub-Secret).
Quelle: GIE (Gas Infrastructure Europe), AGSI+ – https://agsi.gie.eu
"""
import json
import os
import sys
import time
import datetime as dt
import urllib.parse
import urllib.request
import urllib.error

BASE = "https://agsi.gie.eu/api"
KEY = os.environ.get("GIE_API_KEY", "").strip()
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")
HIST_START = "2009-01-01"
PAUSE = 1.1  # GIE erlaubt max. 60 Abrufe pro Minute

_last = [0.0]


def get(params, tries=4):
    wait = PAUSE - (time.time() - _last[0])
    if wait > 0:
        time.sleep(wait)
    url = BASE + "?" + urllib.parse.urlencode(params)
    for attempt in range(tries):
        _last[0] = time.time()
        req = urllib.request.Request(url, headers={"x-key": KEY, "User-Agent": "gasspeicherstand (github.com/Mucmeister/Gasspeicherstand)"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 429:
                print("  429 – warte 65 s", flush=True)
                time.sleep(65)
                continue
            if e.code >= 500 and attempt < tries - 1:
                time.sleep(10 * (attempt + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError):
            if attempt < tries - 1:
                time.sleep(10 * (attempt + 1))
                continue
            raise
    raise RuntimeError("Abruf fehlgeschlagen: " + url)


def num(v):
    try:
        return None if v in (None, "", "-") else float(v)
    except (TypeError, ValueError):
        return None


def write_json(name, obj):
    tmp = os.path.join(OUT, name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, os.path.join(OUT, name))


def web(obj):
    """Schlanke Fassung für die Seite: Tagesreihen ohne Datum (Lücken = null), nur der letzte Tag vollständig."""
    rows = {r[0]: r for r in obj["rows"]}
    first, last = dt.date.fromisoformat(min(rows)), dt.date.fromisoformat(max(rows))
    days = [(first + dt.timedelta(days=i)).isoformat() for i in range((last - first).days + 1)]
    return {"updated": obj["updated"], "source": obj["source"], "start": days[0],
            "full": [rows[d][1] if d in rows else None for d in days],
            "wgv": [round(rows[d][5], 1) if d in rows and rows[d][5] is not None else None for d in days],
            "last": rows[days[-1]]}


def main():
    if not KEY:
        print("GIE_API_KEY fehlt – bitte als Repository-Secret anlegen.", file=sys.stderr)
        sys.exit(1)
    today = dt.datetime.utcnow().date().isoformat()
    # Bestehende Daten laden – neue Werte werden nur ergänzt bzw. überschrieben, nie wird die Reihe gekürzt
    path = os.path.join(OUT, "de.json")
    old = {}
    if os.path.exists(path):
        try:
            old = {r[0]: r for r in json.load(open(path, encoding="utf-8"))["rows"]}
        except Exception:
            old = {}
    full_run = len(old) < 1000 or dt.datetime.utcnow().weekday() == 6 and dt.datetime.utcnow().hour < 8
    if full_run:
        # Startdatum ermitteln: Zeiträume vor Datenbeginn liefern eine leere Antwort
        start = None
        for cand in (HIST_START, "2011-01-01", "2012-01-01", "2015-01-01"):
            probe = get({"country": "DE", "from": cand, "to": today, "page": 1, "size": 1})
            if probe.get("data"):
                start = cand
                break
        if start is None:
            raise RuntimeError("AGSI liefert keine Daten – Schlüssel prüfen")
    else:
        start = (dt.datetime.utcnow().date() - dt.timedelta(days=60)).isoformat()   # Korrekturen der letzten Wochen
    print("Abruf ab", start, "(vollständig)" if full_run else "(letzte 60 Tage)", flush=True)
    rows, page, last_page = [], 1, None
    while True:
        for attempt in range(4):
            d = get({"country": "DE", "from": start, "to": today, "page": page, "size": 300})
            data = d.get("data") or []
            last_page = int(d.get("last_page") or 1)
            if data or page > last_page:
                break
            print(f"  Seite {page} leer – neuer Versuch", flush=True)
            time.sleep(5 * (attempt + 1))
        if not data and page <= last_page:
            raise RuntimeError(f"Seite {page} von {last_page} blieb leer – Abbruch ohne Speichern")
        rows.extend(data)
        if page >= last_page:
            break
        page += 1

    seen, out = set(), []
    for r in rows:
        day = r.get("gasDayStart")
        gis, wgv, full = num(r.get("gasInStorage")), num(r.get("workingGasVolume")), num(r.get("full"))
        if not day or day in seen or gis is None:
            continue
        if full is None and wgv:
            full = gis / wgv * 100
        if full is None:
            continue
        seen.add(day)
        # [Gastag, Füllstand %, Inhalt TWh, Einspeicherung GWh/d, Ausspeicherung GWh/d, Arbeitsgasvolumen TWh, Status E/C]
        out.append([day, round(full, 2), round(gis, 4), num(r.get("injection")), num(r.get("withdrawal")),
                    None if wgv is None else round(wgv, 4), (r.get("status") or "")[:1]])
    merged = dict(old)
    for r in out:
        merged[r[0]] = r
    out = sorted(merged.values(), key=lambda x: x[0])
    if len(out) < 1000:
        raise RuntimeError(f"Zu wenige Daten: {len(out)} Tage")
    print(f"{len(out)} Tage, {out[0][0]} bis {out[-1][0]}, aktuell {out[-1][1]} %", flush=True)

    os.makedirs(OUT, exist_ok=True)
    obj = {"updated": dt.datetime.utcnow().replace(microsecond=0).isoformat() + "Z", "source": "GIE AGSI+", "rows": out}
    write_json("de.json", obj)
    write_json("web.json", web(obj))


if __name__ == "__main__":
    main()
