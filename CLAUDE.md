# Gasspeicherstand – Hinweise für Claude

Webseite zum Füllstand der deutschen Gasspeicher für Christian und seine Freunde (Laien).
Live: https://mucmeister.github.io/Gasspeicherstand/ (GitHub Pages, Branch `main`, Root).

## Aufbau
- `index.html`, `style.css`, `app.js` – statische Seite, kein Build, keine externen Abhängigkeiten (CSP: nur `'self'`).
- `data/de.json` – wird von der GitHub Action `.github/workflows/update.yml` (Skript `tools/update.py`) 3× täglich von GIE AGSI+ geholt.
  Zeilen: `[Gastag, Füllstand %, Inhalt TWh, Einspeicherung GWh/d, Ausspeicherung GWh/d, Arbeitsgasvolumen TWh, Status E/C]`.
  API-Schlüssel liegt als Repository-Secret `GIE_API_KEY` (nie in Code oder Chat).
- `data/status.json` – von Hand gepflegt: Stufe des Notfallplans Gas (seit 1.7.2025 Frühwarnstufe) und gesetzliche Füllstandsvorgaben (GasSpFüllstV, gültig bis 31.3.2027). Bei Änderungen der Rechtslage anpassen.

## Bei jeder Änderung an Seite/Stil
- `APP_VERSION` in `app.js`, `version.txt` und die `?v=`-Parameter in `index.html` gemeinsam hochzählen – sonst sehen Nutzer wegen Browser-Cache (10 min) die alte Version.
- Vor dem Push im Browser rendern (hell und dunkel, auch 360 px Breite).

## Inhaltliche Festlegungen
- Farben: hell (#eef2f7) / dunkel (Schieferblau #1d2a3e), folgt iPhone-Einstellung. Nicht wie die Wetterseite.
- Bereiche: <15 % kritisch (rot), 15–30 % erhöhtes Risiko (orange), 30–50 % Ausspeicherleistung sinkt (gelb), >50 % normal (blau). 15/30 sind Orientierungswerte, keine technischen Grenzwerte – so kennzeichnen.
- Grüne Marke im Ring = Ø des Kalendertags der letzten 10 Jahre.
- Szenarien: tägliche Änderung in Prozentpunkten aus früheren Wintern ab heute; nur Jahre mit vollständiger Meldung (Arbeitsgasvolumen > 70 % des heutigen, also ab 2013/14). Immer als Rechenbeispiel, nicht als Prognose bezeichnen.
- Texte für Laien: kurz, „Prozentpunkte“ statt „Pkt.“, Überschriften einzeilig.
- Quelle GIE AGSI+ muss sichtbar genannt sein (Nutzungsbedingung).
- Sehr kalte Winter (1962/63, 1984/85, 1986/87, 1995/96, 1996/97, 2010/11, Ø 1991–2020) über Temperaturmodell `tools/kaeltewinter.py` → `data/kalt.json` (läuft abends in der Action). Modell: tägliche Änderung = a + b·Heizgrade + Wochenende, gefittet auf die Winter ab 2022/23, Achsenabschnitt an die letzten 45 Tage des laufenden Winters angepasst. Nachrechnung: Fehler bis 31.3. im Mittel ~9 Prozentpunkte – immer so offen ausweisen. In der Seite mit * markiert.
- `tools/update.py` holt normalerweise nur die letzten 60 Tage und ergänzt `de.json` (nie kürzen); sonntags früh vollständiger Abruf.
