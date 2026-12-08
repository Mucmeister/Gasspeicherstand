#!/usr/bin/env python3
"""Szenarien „sehr kalter Winter“ über ein Temperaturmodell → data/kalt.json

Die AGSI-Daten reichen für Deutschland nur bis 2011 zurück (vollständig erst ab ~2013), sehr kalte Winter wie
1962/63, 1995/96, 1996/97 oder 2010/11 fehlen also. Deshalb:

1. Deutschland-Temperatur je Tag = Mittel aus 12 DWD-Stationen mit langen Reihen (Tagesmittel TMK).
2. Modell aus den Wintern seit 2022/23 (heutige Versorgungslage ohne russisches Pipelinegas), jeweils 1.10.–30.4.:
   tägliche Füllstandsänderung (Prozentpunkte) = a + b · Heizgrade + c · Wochenende
   Heizgrade = max(0, Basis − T_eff), T_eff = 0,5·T(heute) + 0,3·T(gestern) + 0,2·T(vorgestern); Basis per Gittersuche.
3. Mit diesem Modell und den Temperaturen der historischen Winter wird für jeden Kalendertag eine Änderung berechnet.
4. Prüfung: jeden der Winter einmal weglassen, Modell aus den anderen, Verlauf 1.12.–31.3. nachrechnen → Fehler.

Grenzen: Das Modell kennt weder Preise noch LNG-Mengen noch die mit sinkendem Füllstand fallende Ausspeicherleistung.
"""
import io
import json
import os
import zipfile
import urllib.request
import datetime as dt
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "kalt.json")
DE_JSON = os.path.join(HERE, "..", "data", "de.json")
CACHE = "/tmp/kalt-cache"
B = "https://opendata.dwd.de/climate_environment/CDC/observations_germany/climate/daily/kl/"
STATIONS = ["00433", "00691", "01048", "01078", "01420", "01975", "02014", "02667", "02932", "03379", "03668", "04931"]
# Hamburg, Berlin, Bremen, Dresden, Düsseldorf, Frankfurt, Hannover, Köln/Bonn, Leipzig, München, Nürnberg, Stuttgart
FIT_WINTERS = [2022, 2023, 2024, 2025]          # Winter = Jahr des 1. Oktober
COLD = {"1962/63": 1962, "1984/85": 1984, "1986/87": 1986, "1995/96": 1995, "1996/97": 1996, "2010/11": 2010}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "gasspeicherstand"}), timeout=120) as r:
        return r.read()


def listing(sub):
    return get(B + sub).decode("utf-8", "replace")


def read_zip(b):
    z = zipfile.ZipFile(io.BytesIO(b))
    name = next(n for n in z.namelist() if n.startswith("produkt_"))
    out = {}
    lines = z.read(name).decode("latin-1").splitlines()
    head = [x.strip() for x in lines[0].split(";")]
    it = head.index("TMK")
    for line in lines[1:]:
        p = [x.strip() for x in line.split(";")]
        try:
            t = float(p[it])
        except (ValueError, IndexError):
            continue
        if t > -999:
            out[p[1]] = t
    return out


def station_temps():
    os.makedirs(CACHE, exist_ok=True)
    hist, rec = listing("historical/"), listing("recent/")
    temps = {}
    for sid in STATIONS:
        f = os.path.join(CACHE, sid + ".json")
        if os.path.exists(f):
            temps[sid] = json.load(open(f))
            continue
        d = {}
        hn = [x for x in hist.split('"') if x.startswith(f"tageswerte_KL_{sid}_") and x.endswith("_hist.zip")]
        if hn:
            d.update(read_zip(get(B + "historical/" + hn[0])))
        if f"tageswerte_KL_{sid}_akt.zip" in rec:
            d.update(read_zip(get(B + "recent/tageswerte_KL_" + sid + "_akt.zip")))
        json.dump(d, open(f, "w"))
        temps[sid] = d
        print(f"  Station {sid}: {len(d)} Tage", flush=True)
    return temps


def main():
    temps = station_temps()
    days = sorted(set().union(*[set(v) for v in temps.values()]))
    T = {}
    for d in days:
        v = [temps[s][d] for s in STATIONS if d in temps[s]]
        if len(v) >= 8:
            T[dt.date(int(d[:4]), int(d[4:6]), int(d[6:]))] = sum(v) / len(v)

    rows = json.load(open(DE_JSON))["rows"]
    full = {dt.date.fromisoformat(r[0]): r[1] for r in rows}

    def teff(d):
        a, b, c = T.get(d), T.get(d - dt.timedelta(1)), T.get(d - dt.timedelta(2))
        if a is None or b is None or c is None:
            return None
        return 0.5 * a + 0.3 * b + 0.2 * c

    def winter_days(y):
        d = dt.date(y, 10, 1)
        while d <= dt.date(y + 1, 4, 30):
            yield d
            d += dt.timedelta(1)

    def samples(winters):
        X, Y = [], []
        for y in winters:
            for d in winter_days(y):
                p = d - dt.timedelta(1)
                te = teff(d)
                if d in full and p in full and te is not None:
                    X.append((te, 1.0 if d.weekday() >= 5 else 0.0))
                    Y.append(full[d] - full[p])
        return np.array(X), np.array(Y)

    def fit(winters):
        X, Y = samples(winters)
        best = None
        for base in np.arange(10, 20.01, 0.5):
            hdd = np.maximum(0, base - X[:, 0])
            A = np.column_stack([np.ones(len(Y)), hdd, X[:, 1]])
            coef, *_ = np.linalg.lstsq(A, Y, rcond=None)
            res = Y - A @ coef
            sse = float(res @ res)
            if best is None or sse < best[0]:
                r2 = 1 - sse / float(((Y - Y.mean()) ** 2).sum())
                best = (sse, float(base), [float(c) for c in coef], r2, len(Y))
        return {"base": best[1], "a": best[2][0], "b": best[2][1], "we": best[2][2], "r2": best[3], "n": best[4]}

    def pred(m, d):
        te = teff(d)
        if te is None:
            return None
        return m["a"] + m["b"] * max(0, m["base"] - te) + (m["we"] if d.weekday() >= 5 else 0)

    def calibrate(mm, y, until, days=45):
        """Achsenabschnitt an die letzten `days` Tage des laufenden Winters anpassen (Marktverhalten dieses Winters)."""
        res = []
        d = max(dt.date(y, 10, 1), until - dt.timedelta(days))
        while d <= until:
            p, q = pred(mm, d), d - dt.timedelta(1)
            if p is not None and d in full and q in full:
                res.append((full[d] - full[q]) - p)
            d += dt.timedelta(1)
        if len(res) < 20:
            return mm
        k = dict(mm); k["a"] = mm["a"] + sum(res) / len(res); k["shift"] = round(sum(res) / len(res), 3)
        return k

    avail = [y for y in FIT_WINTERS if dt.date(y, 12, 1) in full]
    m = fit(avail)
    print(f"Modell: Basis {m['base']} °C, a={m['a']:+.3f}, b={m['b']:+.4f} Pkt./Heizgrad, Wochenende {m['we']:+.3f}, R²={m['r2']:.2f}, n={m['n']}")

    # Prüfung: Winter weglassen, Verlauf 1.12.–31.3. nachrechnen
    checks = []
    for y in avail:
        mm = fit([w for w in avail if w != y])
        d0, d1 = dt.date(y, 12, 1), dt.date(y + 1, 3, 31)
        if d0 not in full or d1 not in full:
            continue
        mm = calibrate(mm, y, d0)
        lvl, d = full[d0], d0
        while d < d1:
            d += dt.timedelta(1)
            p = pred(mm, d)
            lvl = max(0.0, lvl + (p or 0))
        checks.append({"winter": f"{y}/{str(y + 1)[2:]}", "ist": round(full[d1], 1), "modell": round(lvl, 1), "fehler": round(lvl - full[d1], 1)})
        print(f"  Prüfung {y}/{y + 1}: am 31.3. gemessen {full[d1]:.1f} %, Modell {lvl:.1f} % ({lvl - full[d1]:+.1f})")

    # Modell an das Verhalten des laufenden Winters anpassen (letzte 45 Tage)
    today = max(full)
    cy = today.year if today.month >= 10 else today.year - 1
    mc = calibrate(m, cy, today) if dt.date(cy, 10, 1) <= today <= dt.date(cy + 1, 4, 30) else dict(m)
    print(f"Anpassung an Winter {cy}/{cy + 1}: {mc.get('shift', 0):+.3f} Pkt./Tag")

    def series_for(tfun, y):
        out = {}
        for d in winter_days(y):
            te = tfun(d)
            if te is None:
                continue
            out[f"{d.month:02d}-{d.day:02d}"] = round(mc["a"] + mc["b"] * max(0, mc["base"] - te) + (mc["we"] if d.weekday() >= 5 else 0), 3)
        return out

    winters = {}
    for name, y in COLD.items():
        ser = series_for(teff, y)
        hdd = sum(max(0, m["base"] - teff(d)) for d in winter_days(y) if d.month in (12, 1, 2) and teff(d) is not None)
        if len(ser) > 200:
            winters[name] = {"d": ser, "hdd": round(hdd)}
    # Durchschnittswinter 1991–2020: mittlere Temperatur je Kalendertag
    norm = {}
    for d, t in T.items():
        if 1991 <= d.year <= 2020:
            norm.setdefault((d.month, d.day), []).append(t)
    normT = {k: sum(v) / len(v) for k, v in norm.items()}
    def teff_norm(d):
        g = lambda x: normT.get((x.month, x.day)) if (x.month, x.day) != (2, 29) else normT.get((2, 28))
        v = [g(d), g(d - dt.timedelta(1)), g(d - dt.timedelta(2))]
        return None if None in v else 0.5 * v[0] + 0.3 * v[1] + 0.2 * v[2]
    winters["Ø 1991–2020"] = {"d": series_for(teff_norm, cy), "hdd": round(sum(max(0, m["base"] - teff_norm(d)) for d in winter_days(cy) if d.month in (12, 1, 2))), "normal": True}
    for y in avail:
        hs = sum(max(0, m["base"] - teff(d)) for d in winter_days(y) if d.month in (12, 1, 2) and teff(d) is not None)
        print(f"  Heizgrade Dez–Feb {y}/{y + 1}: {hs:.0f}")
    for k, v in winters.items():
        print(f"  Heizgrade Dez–Feb {k}: {v['hdd']}")
    mae = sum(abs(c["fehler"]) for c in checks) / len(checks) if checks else None
    json.dump({"_info": "Temperaturmodell für sehr kalte Winter, erzeugt von tools/kaeltewinter.py. d = modellierte tägliche Füllstandsänderung in Prozentpunkten je Kalendertag (MM-TT).",
               "created": dt.date.today().isoformat(), "model": mc, "checks": checks, "mae": None if mae is None else round(mae, 1),
               "fit": [f"{y}/{str(y + 1)[2:]}" for y in avail], "winters": winters}, open(OUT, "w"), ensure_ascii=False, separators=(",", ":"))
    print(f"→ data/kalt.json (mittlerer Fehler bis 31.3.: {mae:.1f} Prozentpunkte)")


if __name__ == "__main__":
    main()
