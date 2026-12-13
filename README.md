# Prognose-Bot

Schlanker Bot für die Metaculus-Botturniere: [FutureEval](https://www.metaculus.com/futureeval/participate/)
und MiniBench. Bots ohne Mensch in der Schleife sind dort ausdrücklich zugelassen.

## Ablauf je Frage

1. Offene Fragen des Turniers über die Metaculus-API holen. Schon beantwortete Fragen werden übersprungen.
2. Recherche mit Claude und serverseitiger Websuche, höchstens 5 Suchen.
3. Drei unabhängige Prognosen mit festem JSON-Schema (binär, Mehrfachauswahl, numerisch, diskret).
4. Zusammenfassung:
   - binär: Median;
   - Mehrfachauswahl: Mittelwert;
   - numerisch und diskret: Median je Perzentil, daraus eine Metaculus-konforme CDF.
5. Prognose abgeben und den privaten Pflichtkommentar mit Recherche und Begründungen posten.
6. Protokoll ohne Prognosewerte in `protokoll/prognosen.jsonl` und Kosten je API-Aufruf in `protokoll/kosten.jsonl`.

## Modell

- **MiniBench:** `claude-sonnet-5-5` mit effort `high` (seit 13.12.2026, vorläufig). Grundlage ist der Modellvergleich
  vom 13.12.2026:

  | Modell und effort | Kosten je Frage | Websuchen je Frage |
  |---|---|---|
  | Sonnet, high | 0,17 USD | 5 |
  | Opus, medium | 0,32 USD | 5 |
  | Sonnet, medium | 0,12 USD | 2 |

  Sonnet mit `medium` recherchiert zu flach und wird nicht verwendet.
- **Probelauf:** Modell und effort sind wählbar. Ohne Angabe gelten `claude-opus-5-5` und `medium`.
- Beide Modelle denken immer adaptiv; die einzige Stellgröße ist `effort`. Denk-Tokens werden als Ausgabe abgerechnet
  und sind in der Kostenbuchung enthalten.

## Kosten und Schutz

- **API:**
  - Bezahlt wird nur aus vorhandenem API-Guthaben, ohne Zahlungsmittel und ohne automatische Aufladung. Ist das
    Guthaben leer, scheitern die Aufrufe.
  - **Kostenbremse im Code:** Monatsbudget `BUDGET_USD_MONAT`, Standard 20 USD. Vor jeder Frage muss eine Reserve
    frei sein: Sonnet 0,60 USD, Opus 1,20 USD (ungünstiger Fall). Grundlage sind die tatsächlichen Kosten in
    `protokoll/kosten.jsonl`.
  - **Ausgabenlimit des Arbeitsbereichs in der Claude Console:** gleich hoch wie das Monatsbudget.
- **Protokolle:**
  - `protokoll/*.jsonl` sind reine Anhängedateien mit `merge=union`. Parallele oder wartende Läufe verlieren so keine
    Kostenbuchungen.
  - Jeder Lauf checkt den neuesten Stand seines Zweigs aus.
- **Keine laufenden Prognosen im Repository oder im Log:**
  - Prognosewerte und Begründungen gehen nur an Metaculus, als Prognose und als privater Kommentar.
  - Das Protokoll enthält nur Frage, Status und Kosten. Fehlermeldungen enthalten keine Modellausgaben.
  - Die Umgebungsvariable `PROTOKOLL_WERTE=ja` schreibt Werte mit. Sie ist nur für lokale Auswertungen gedacht und
    wird von keinem Workflow gesetzt.
- **Actions:**
  - Ein Lauf ist auf 15 Minuten begrenzt. Nach 9 Minuten beginnt er keine neue Frage mehr.
  - Die Minutenbremse (`src/minutenbremse.mjs`) zählt die Minuten des Repositorys im Monat. Die Grenze ist im privaten
    Repository `MINUTEN_MONAT` (Standard 300) und im öffentlichen `MINUTEN_MONAT_OEFFENTLICH` (Standard 1500, dort nur
    Notbremse gegen Endlosläufe). Bei Erreichen schaltet sich der MiniBench-Workflow selbst ab.
- **MiniBench (`.github/workflows/minibench.yml`):**
  - Turnier `minibench`, Fragen jeweils 3 Stunden offen.
  - Zeitplan alle 2 Stunden, aktiv seit der Betreiberfreigabe vom 13.12.2026.
  - Jeder Lauf beginnt mit einer kostenlosen Sicherheitsprüfung (`src/vorpruefung.mjs`): Secrets vorhanden,
    Anthropic-Schlüssel und Metaculus-Token gültig. Fehlt etwas oder antwortet ein Anbieter nicht, endet der Lauf ohne
    Prognose. Ungültige Zugangsdaten schalten den Workflow ab; wieder eingeschaltet wird nur von Hand.
- **Ablehnungen:** Lehnt das Modell eine Frage ab, wird sie ausgelassen und protokolliert. Ausweichmodelle gibt es
  absichtlich nicht, damit die Kostenrechnung genau bleibt.
- **Zugangsdaten:** nur als GitHub-Secrets. Sie stehen nie im Code oder im Protokoll.
  - `ANTHROPIC_API_KEY`;
  - `METACULUS_TOKEN`;
  - `STEUERUNG_LESEN`: fein granuliertes Token, nur Lesen von Inhalten und Issues des Steuerungs-Repositorys.

## Anhalten

Alle Wege wirken auch dann, wenn das Actions-Kontingent der Organisation erschöpft ist. Keiner braucht einen Workflow.

| Weg | Wirkung |
|---|---|
| Issue mit dem Titel `STOPP` in diesem Repository, angelegt von jemandem mit Schreibrecht | Kein Lauf, keine weitere Frage. Issues von Fremden werden ignoriert. Aufheben: Issue schließen. Die API listet neue Issues erst nach einigen Sekunden (gemessen bis etwa 20 s). |
| Zentraler Not-Aus der Steuerung (`modus.json` auf stopp oder ein noch nicht verarbeitetes STOPP-Issue dort) | wie oben; gelesen mit `STEUERUNG_LESEN` |
| Repository-Variable `BOT_AKTIV=nein` | Lauf endet sofort |
| Workflow in Actions deaktivieren | keine Läufe mehr |
| API-Schlüssel in der Claude Console sperren oder Limit senken | keine API-Kosten mehr |

Die Stoppprüfung (`src/stopp.mjs`) läuft vor jedem Lauf und vor jeder weiteren Frage.
- Scheitert sie (Netz, Rechte, fehlendes Token), läuft nichts.
- Ein öffentliches Repository ohne `STEUERUNG_LESEN` läuft nie.

## Probelauf

`Actions → Probelauf → Run workflow`. Eingaben:

- `turnier`: `bot-testing-area` (Übungsfragen), `minibench` oder eine Turnier-ID;
- `max_fragen`: höchstens so viele Fragen;
- `trocken`: `ja` berechnet nur und sendet nichts. Bereits prognostizierte Fragen werden dabei neu berechnet.
- `modell` und `effort`;
- `nur`: kommagetrennte Post-IDs für einen Vergleich auf denselben Fragen. Eine ungültige Angabe wählt keine Frage.

Die Prognosen erscheinen nur im Bot-Konto (Metaculus → Einstellungen → My Forecasting Bots → Switch to bot account).

Lokal ohne Zugangsdaten: `npm test`, außerdem `npm run liste`. Das liest nur die offenen Übungsfragen und kostet
nichts.

## Quellen

- Turnierregeln Herbst 2026, Ankündigung vom 14.09.2026, Abschnitt „New Policies“:
  - Kommerzielle Bots (Firmen mit 3 oder mehr Gründern, Beschäftigten oder Auftragnehmern) bekommen kein Preisgeld,
    außer ihr Code ist bis Saisonende vollständig quelloffen.
  - Kommentare sind Pflicht.
- Gemessen am 11.12.2026: Fragen in MiniBench und im Herbstturnier sind jeweils 3 Stunden offen.
- Der Ablauf orientiert sich an der offiziellen Vorlage `Metaculus/metac-bot-template`. Code wurde nicht übernommen,
  weil die Vorlage keine Lizenz hat.
