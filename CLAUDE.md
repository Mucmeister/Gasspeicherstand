# Gasspeicher Deutschland – Projektanweisungen für Claude

Webseite/Web-App zum Füllstand der deutschen Gasspeicher. Gebaut von Claude für Christian (München, arbeitet in der Energiewirtschaft) und seine Freunde (Laien). Christian arbeitet meist am iPhone und programmiert nicht selbst: Claude macht alles selbst (Code, Prüfen, Pushen) und erklärt nur Schritte, die Christian selbst tun muss, Schritt für Schritt.

## Zugang
- Repository: **Mucmeister/Gasspeicherstand** (öffentlich, Branch `main`). In jeder neuen Sitzung mit `add_repo` (owner `Mucmeister`, repo `Gasspeicherstand`, access `push`) einbinden, klonen, arbeiten und direkt nach `main` pushen (mit `-c push.negotiate=true`).
- Live: https://mucmeister.github.io/Gasspeicherstand/ (GitHub Pages aus `main`, Root; Deploy ca. 1 Minute nach Push).
- Vor jeder Änderung `git pull --rebase --autostash origin main` – der Daten-Bot committet mehrmals täglich nach `main`.
- Commits als „Claude“ <noreply@anthropic.com> mit den Attributionszeilen aus dem System-Hinweis.
- Action-Status/Logs ohne Token lesbar: `https://api.github.com/repos/Mucmeister/Gasspeicherstand/actions/runs` (Logs: `/actions/runs/<id>/logs`, ZIP).
- GIE-API-Schlüssel nur als Repository-Secret `GIE_API_KEY` (nie in Code oder Chat; Christian trägt ihn selbst ein). agsi.gie.eu ist aus der Sandbox nicht erreichbar – Datenabfragen werden über die Action getestet (Push auf `tools/update.py` löst sie aus).

## Aufbau
- `index.html`, `style.css`, `app.js` – statische Seite, kein Build, keine externen Abhängigkeiten (CSP nur `'self'`), Vanilla-JS, Diagramme als selbst gezeichnetes SVG. Für Suchmaschinen ausgeblendet (`noindex` in `index.html`), weil Christian die Seite nur an Freunde schickt; kein `robots.txt`, das würde das `noindex` unwirksam machen.
- `manifest.json`, `apple-touch-icon.png`, `icon-192/512.png` – Home-Bildschirm-App „Gasspeicher“ (Name ≤ 12 Zeichen, sonst abgeschnitten). og:-Tags für die WhatsApp-Vorschau.
- `data/de.json` – `{updated, source, rows:[[Gastag, Füllstand %, Inhalt TWh, Einspeicherung GWh/d, Ausspeicherung GWh/d, Arbeitsgasvolumen TWh, Status E/C]]}`, ab 2011-01-01 (vollständige Meldung erst ab ~2013).
- `data/web.json` – schlanke Fassung von `de.json` für die Seite (Reihen ohne Datum ab `start`, letzter Tag vollständig), wird von `tools/update.py` mitgeschrieben; `de.json` ist die Rückfallebene.
- `data/status.json` – **von Hand gepflegt**: Notfallplan Gas (`stufe` 0–3, `seit`; aktuell 1 = Frühwarnstufe seit 1.7.2025, Quelle Bundesnetzagentur) und gesetzliche Füllstandsvorgaben (GasSpFüllstV: 1.11. rund 70 % [80 %, 45 % in 6 Porenspeichern], 1.2. 30 % [40 % in 4 bayerischen], gültig bis 31.3.2027). Außerdem `lage`: Einschätzung der Bundesnetzagentur mit Datum, steht im Hinweis „Rechenbeispiele, keine Prognose“ über den Szenarien und verschwindet nach 30 Tagen von selbst. Bei Änderungen der Rechtslage/Stufe anpassen – vorher recherchieren.
- `data/kalt.json` – Temperaturmodell-Szenarien (siehe unten).
- `tools/update.py` – holt GIE AGSI+ (`https://agsi.gie.eu/api?country=DE…`, Header `x-key`). Normal nur die letzten 60 Tage, Ergänzung in `de.json` (die Reihe wird nie gekürzt); sonntags früh (UTC < 8 Uhr) vollständig. Leere Seiten → Wiederholung, sonst Abbruch ohne Speichern.
- `tools/kaeltewinter.py` – Temperaturmodell (numpy), lädt DWD-Tageswerte (opendata.dwd.de, aus der Sandbox erreichbar) von 12 Stationen.
- `.github/workflows/update.yml` – Cron 05:10, 17:50, 18:50, 19:37, 20:33, 21:20, 22:25, 23:41 UTC; GitHub startet Zeitpläne oft Stunden verspätet, daher mehrere Läufe und auf der Seite nur ein Zeitfenster. Ein neuer Gastag erscheint bei GIE gegen 23 Uhr deutscher Zeit noch am selben Tag als vorläufiger Wert (E); um ~19:30 am Folgetag kommen Korrekturen (bis zu ±0,3 Prozentpunkte). Außerdem bei Push auf Tools/Workflow und manuell. `kaeltewinter.py` nur in den Abendläufen. Speichern mit bis zu 5 Push-Versuchen.

## Bei jeder Änderung an Seite/Stil
1. `APP_VERSION` in `app.js`, `version.txt` und die `?v=`-Parameter in `index.html` gemeinsam hochzählen (Stand: 15). Die Seite vergleicht `version.txt` und lädt sich bei neuer Version selbst neu (GitHub Pages cacht 10 min).
2. Lokal rendern und ansehen (Playwright/Chromium, `python3 -m http.server` in einer Kopie): hell und dunkel, 390 px und 360 px Breite, keine Konsolenfehler.
3. Pushen, nach ~1 min prüfen, dass `version.txt` live die neue Nummer hat.

## Seite – Inhalte (von oben)
1. Teilen-Knopf oben rechts (Web Share API, Text „Gasspeicher Deutschland: x % gefüllt (Bereich), Stand …“ + Link; sonst Link kopieren + Toast).
2. Kopf: Ring 270°, farbig unterteilt, Skala 0/15/30/50/75/100, Punkt am aktuellen Stand, grüne Querlinie = Ø dieses Kalendertags der letzten 10 Jahre; große Zahl, TWh, Name des Bereichs. Darunter Kasten „Veränderung am <Gastag>“ (orange getönt bei Entnahme, grün bei Befüllung; vorläufige Werte neutral und kleiner mit Hinweis auf Korrekturen): Veränderung in Prozentpunkten groß, Balken der letzten 14 Tage, netto GWh, Ø 7 Tage, „Bleibt es bei diesem Tempo: unter X % ab …“ (lineare Hochrechnung bis zur nächsten Schwelle; Oktober bis März nur bei sinkendem Stand). Der Ring bleibt das größte Element. Dann Gastag (ggf. vorläufig) / „Nächste Werte: meist abends zwischen 22 und 1 Uhr“; Legende der Bereiche + Ø.
3. Notfallplan Gas: drei antippbare Stufen mit Erläuterung, geltende Stufe farbig umrandet mit „gilt aktuell“.
4. „Im Vergleich zu früheren Jahren“: zwei Kacheln (Vor einem Jahr / Ø letzte 10 Jahre, jeweils „heute x Prozentpunkte weniger/mehr“), Satz zu Rekordtief und Tempo gegenüber Vorjahr, Diagramm Speicherjahr (1.4.–31.3.) mit Spanne/Mittel der letzten 10 Jahre, Vorjahr und aktuell; die Bereiche dort nur als schmaler Farbstreifen an der Achse (Flächen würden sich mit der Spanne zu Grau mischen).
5. „Wie weit reicht das Gas?“: ab heute gestrichelte Szenarien. Reale Jahre = tägliche Änderung in Prozentpunkten aus dem jeweiligen Jahr am selben Kalendertag (nur Jahre mit Arbeitsgasvolumen > 70 % des heutigen, also ab 2013/14). Bezeichnung „stärkste/mittlere/geringste Entnahme“ (nicht „kältester“ – die Entnahme hängt auch von Markt und Füllstand ab). Modell-Winter mit * markiert. Vorauswahl: stärkste und mittlere reale Entnahme, 2010/11*, 1962/63*; weitere unter „Andere Jahre vergleichen“ (max. 4 gleichzeitig). Ergebnis je Szenario als Satz („Am 1. Februar noch x %, rechnerisch leer ab …“). Im Sommer: Befüllung bis 1. November.
6. „Warum 20 % keine Reserve sind“: Druck sinkt unter ~50 % (Quelle Tagesspiegel Background), 15/30 % sind Orientierungswerte, keine technischen Grenzwerte.
7. Fußzeile: zuletzt abgerufen, Quelle GIE AGSI+ (Pflicht laut Nutzungsbedingungen), ohne Gewähr. Warnhinweis oben, wenn die Daten älter als 3,5 Tage sind.
- Home-Bildschirm-App: eigenes „Herunterziehen zum Aktualisieren“ (nur im Standalone-Modus; Test mit `?ptr`), automatisches Neuladen nach > 5 min im Hintergrund.

## Temperaturmodell (kalt.json)
Tägliche Änderung (Prozentpunkte) = a + b·Heizgrade + c·Wochenende; Heizgrade = max(0, Basis − T_eff), T_eff = 0,5·T + 0,3·T(−1) + 0,2·T(−2); Deutschland-Temperatur = Mittel von 12 DWD-Stationen (TMK). Gefittet auf die Winter ab 2022/23 (Basis ~10,5 °C, b ≈ −0,08 Prozentpunkte je Heizgrad, R² 0,68), Achsenabschnitt an die letzten 45 Tage des laufenden Winters angepasst. Winter: 1962/63, 1984/85, 1986/87, 1995/96, 1996/97, 2010/11, Ø 1991–2020. Nachrechnung (jeden Winter einmal weggelassen): Fehler am 31.3. im Mittel ~8,5 Prozentpunkte, max. ~12 – auf der Seite immer offen ausweisen. Kennt keine Preise, LNG-Mengen, Einsparungen und nicht die sinkende Ausspeicherleistung; „rechnerisch leer“ = Gas müsste anderswo herkommen oder eingespart werden.

## Gestaltung (festgelegt)
- Nicht wie Christians Wetterseite. Hell: Hintergrund #eef2f7, Karten weiß; dunkel (folgt iPhone-Einstellung): Schieferblau #1d2a3e, Karten #26364f. Akzentfarbe Blau.
- Bereiche: < 15 % kritisch (rot), 15–30 % erhöhtes Risiko (orange, rötlich), 30–50 % Ausspeicherleistung sinkt (zitronengelb), > 50 % normaler Bereich (blau). Gelb und Orange müssen klar unterscheidbar bleiben; eigene Textfarben `--s1t/--s2t/--s3t` (gelber Text im hellen Modus als dunkles Gold).
- Texte für Laien: kurz, „Prozentpunkte“ statt „Pkt.“, Prozentzeichen mit geschütztem Leerzeichen, Überschriften einzeilig (auch bei 360 px), Ø-Symbol statt „Durchschnitt“ wo Platz knapp ist. Szenarien nie als Prognose bezeichnen.

## Arbeitsweise mit Christian
- Antworten auf Deutsch, knapp und ehrlich; Unsicherheiten mit grober Sicherheit benennen; eine klare Empfehlung statt langer Optionslisten; widersprechen, wenn eine Idee schlecht ist.
- Änderungen direkt umsetzen und live schalten, dann kurz berichten, was sich geändert hat. Bei größeren Erweiterungen kurz nachfragen.
- Fehlermails von GitHub Actions schickt er als Screenshot: Log über die API lesen, Ursache beheben, kurz erklären.
- Verwandtes Projekt: Wetter-App im Repo Mucmeister/Wetter (eigene Regeln, nicht vermischen).
