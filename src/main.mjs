// Ablauf eines Laufs: offene Fragen holen, je Frage recherchieren, prognostizieren, abgeben, protokollieren.
// Aufruf: node src/main.mjs --turnier <bot-testing-area|minibench|ID> [--max-fragen N] [--trocken] [--nur-liste]
//         [--nur <postId,postId>]   nur diese Fragen (Modellvergleich auf denselben Fragen)
import { fileURLToPath } from "node:url";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ladeConfig, reserveJeFrage, PREISE } from "./config.mjs";
import { stoppPruefen } from "./stopp.mjs";
import { neuerClient, schonPrognostiziert, frageAusPost, nutzlast } from "./metaculus.mjs";
import { neuerClaudeClient, recherche, prognosen, AbgelehntFehler } from "./claude.mjs";
import { monatVon, monatsSumme, buche, genugBudget } from "./budget.mjs";
import { binaer, mehrfachauswahl, perzentile } from "./aggregation.mjs";
import { cdfAusPerzentilen } from "./cdf.mjs";

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), "..");

export function argumente(argv) {
  // fristMin: nach so vielen Minuten keine neue Frage mehr beginnen (Job-Zeitlimit 15 Min., Protokoll muss gesichert werden)
  const a = { turnier: "bot-testing-area", maxFragen: 3, trocken: false, nurListe: false, fristMin: 9, nur: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--turnier") a.turnier = argv[++i];
    else if (argv[i] === "--max-fragen") a.maxFragen = Math.max(1, Math.min(20, Number(argv[++i]) || 3));
    else if (argv[i] === "--frist-min") a.fristMin = Math.max(1, Math.min(60, Number(argv[++i]) || 9));
    else if (argv[i] === "--trocken") a.trocken = true;
    else if (argv[i] === "--nur-liste") a.nurListe = true;
    else if (argv[i] === "--nur") {
      const ids = String(argv[++i] || "").split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0);
      a.nur = new Set(ids); // ungültige Angabe: leere Auswahl, also keine Frage (nie stillschweigend alle)
    }
  }
  return a;
}

export function zusammenfassen(f, ok) {
  if (f.typ === "binary") return binaer(ok.map((x) => x.wert));
  if (f.typ === "multiple_choice") return mehrfachauswahl(ok.map((x) => x.wert), f.optionen);
  return cdfAusPerzentilen(perzentile(ok.map((x) => x.wert)), f);
}

function kurz(text, n) {
  return text.length > n ? `${text.slice(0, n)} …` : text;
}

export function kommentar(f, rechercheText, ok, prognose, modell) {
  const ende =
    f.typ === "binary" ? `Final forecast: ${(prognose * 100).toFixed(1)}% Yes`
    : f.typ === "multiple_choice" ? `Final forecast: ${Object.entries(prognose).map(([o, p]) => `${o}: ${(p * 100).toFixed(1)}%`).join("; ")}`
    : `Final forecast: median of ${ok.length} percentile sets, converted to a CDF`;
  return [
    `Automated forecast by a bot (model: ${modell}). Process: web research, ${ok.length} independent forecasts, aggregated (median/mean).`,
    `Research summary:\n${kurz(rechercheText || "(none)", 2500)}`,
    ...ok.map((x, i) => `Forecaster ${i + 1}: ${kurz(x.begruendung, 700)}`),
    ende,
  ].join("\n\n");
}

// Werte (Prognosen, Begründungen) nur mit PROTOKOLL_WERTE=ja ins Protokoll. Die Workflows setzen das nie: Das Protokoll
// wird ins Repository geschrieben, und laufende Prognosen dürfen nicht öffentlich werden.
export function protokollEintrag(eintrag, { werte }) {
  if (werte) return eintrag;
  const { prognose, einzeln, begruendungen, ...rest } = eintrag;
  return rest;
}

// stopp: Prüfung vor dem Lauf und vor jeder weiteren Frage (src/stopp.mjs). Tests übergeben eine Attrappe.
export async function lauf({ args, cfg, mc, claude, pfade, log = console.log, uhr = Date.now, stopp = async () => ({ halt: false }) }) {
  const beginn = uhr();
  if (!cfg.botAktiv) {
    log("BOT_AKTIV=nein: Lauf übersprungen.");
    return { status: "aus", prognosen: 0, kosten: 0 };
  }
  if (!args.nurListe) {
    const st = await stopp();
    if (st.halt) {
      log(`Halt: ${st.grund}. Kein Lauf.`);
      return { status: "stopp", prognosen: 0, kosten: 0, grund: st.grund };
    }
    log(`Stoppprüfung: ${st.grund || "kein Stopp"}.`);
  }
  // Vor jedem bezahlten Aufruf: Ohne hinterlegten Preis wäre die Kostenbremse blind.
  if (!args.nurListe && !PREISE[cfg.modell]) throw new Error(`Kein Preis für Modell ${cfg.modell} hinterlegt (config.mjs).`);
  const alle = await mc.offeneFragen(args.turnier);
  const fragen = args.nur ? alle.filter((q) => args.nur.has(q.postId)) : alle;
  log(`${fragen.length} offene Frage(n) in ${args.turnier}.`);
  if (args.nurListe) {
    for (const q of fragen) log(`- ${q.postId} ${q.typ} schliesst ${q.schliesst}: ${q.titel}`);
    return { status: "liste", prognosen: 0, kosten: 0, fragen: fragen.length };
  }
  if (!args.trocken && !cfg.metaculusToken) throw new Error("METACULUS_TOKEN fehlt (Secret im Repository).");

  let anzahl = 0;
  let laufKosten = 0;
  for (const q of fragen) {
    if (anzahl >= args.maxFragen) break;
    if (uhr() - beginn > args.fristMin * 60_000) {
      log(`Zeitgrenze ${args.fristMin} Min. erreicht: keine weitere Frage in diesem Lauf.`);
      log(`Lauf fertig: ${anzahl} Prognose(n), ${laufKosten.toFixed(3)} USD.`);
      return { status: "frist", prognosen: anzahl, kosten: laufKosten };
    }
    if (anzahl > 0) {
      const st = await stopp();
      if (st.halt) {
        log(`Halt: ${st.grund}. Keine weitere Frage.`);
        log(`Lauf fertig: ${anzahl} Prognose(n), ${laufKosten.toFixed(3)} USD.`);
        return { status: "stopp", prognosen: anzahl, kosten: laufKosten, grund: st.grund };
      }
    }
    const post = await mc.post(q.postId);
    // Trockenläufe senden nichts; sie dürfen bereits prognostizierte Fragen neu berechnen (Modellvergleich).
    if (!args.trocken && schonPrognostiziert(post)) {
      log(`- ${q.postId}: schon prognostiziert, übersprungen.`);
      continue;
    }
    const bisher = monatsSumme(pfade.kosten, monatVon());
    if (!genugBudget({ budget: cfg.budgetUsdMonat, bisher, reserve: reserveJeFrage(cfg.modell) })) {
      log(`Budget erreicht: ${bisher.toFixed(2)} von ${cfg.budgetUsdMonat} USD im Monat ${monatVon()}. Lauf beendet.`);
      return { status: "budget", prognosen: anzahl, kosten: laufKosten };
    }
    const f = frageAusPost(post);
    let frageKosten = 0;
    const buchen = (schritt, usage, usd) => {
      frageKosten += usd;
      buche(pfade.kosten, {
        zeit: new Date().toISOString(), monat: monatVon(), postId: f.postId, schritt, modell: cfg.modell, usd,
        ein: usage?.input_tokens || 0, aus: usage?.output_tokens || 0,
        cacheLesen: usage?.cache_read_input_tokens || 0, cacheSchreiben: usage?.cache_creation_input_tokens || 0,
        suchen: usage?.server_tool_use?.web_search_requests || 0,
      });
    };
    const eintrag = { zeit: new Date().toISOString(), turnier: args.turnier, postId: f.postId, frageId: f.frageId, typ: f.typ, titel: f.titel, schliesst: f.schliesst, trocken: args.trocken, modell: cfg.modell, effort: cfg.effortPrognose };
    try {
      const rechercheText = await recherche(claude, f, cfg, buchen);
      const { ok, fehler } = await prognosen(claude, f, rechercheText, cfg, buchen);
      if (!ok.length) throw new Error(`keine gültige Prognose (${fehler.join(" | ")})`);
      const prognose = zusammenfassen(f, ok);
      if (!args.trocken) {
        await mc.prognoseSenden(f.frageId, nutzlast(f.typ, prognose));
        await mc.kommentarSenden(f.postId, kommentar(f, rechercheText, ok, prognose, cfg.modell));
      }
      anzahl++;
      Object.assign(eintrag, {
        status: args.trocken ? "berechnet" : "abgegeben",
        laeufe: ok.length, fehlschlaege: fehler.length,
        prognose: f.typ === "numeric" || f.typ === "discrete" ? { perzentile: perzentile(ok.map((x) => x.wert)) } : prognose,
      });
      // Trockenlauf: kein Kommentar auf Metaculus, daher Einzelwerte und gekürzte Begründungen für den Vergleich behalten.
      if (args.trocken) {
        eintrag.einzeln = ok.map((x) => (f.typ === "numeric" || f.typ === "discrete" ? undefined : x.wert)).filter((x) => x !== undefined);
        eintrag.begruendungen = ok.map((x) => kurz(String(x.begruendung || ""), 400));
      }
      log(`- ${f.postId} ${f.typ}: ${eintrag.status} (${ok.length} Läufe, ${frageKosten.toFixed(3)} USD)`);
    } catch (err) {
      Object.assign(eintrag, { status: err instanceof AbgelehntFehler ? "abgelehnt" : "fehler", fehler: String(err.message).slice(0, 500) });
      log(`- ${f.postId}: ${eintrag.status}: ${eintrag.fehler}`);
    }
    eintrag.usd = Math.round(frageKosten * 1e6) / 1e6;
    laufKosten += frageKosten;
    mkdirSync(dirname(pfade.prognosen), { recursive: true });
    appendFileSync(pfade.prognosen, JSON.stringify(protokollEintrag(eintrag, { werte: cfg.protokollWerte })) + "\n");
  }
  log(`Lauf fertig: ${anzahl} Prognose(n), ${laufKosten.toFixed(3)} USD; Monat ${monatVon()}: ${monatsSumme(pfade.kosten).toFixed(3)} von ${cfg.budgetUsdMonat} USD.`);
  return { status: "ok", prognosen: anzahl, kosten: laufKosten };
}

const istEinstieg = process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (istEinstieg) {
  const args = argumente(process.argv.slice(2));
  const cfg = ladeConfig();
  const pfade = { kosten: join(WURZEL, "protokoll", "kosten.jsonl"), prognosen: join(WURZEL, "protokoll", "prognosen.jsonl") };
  const mc = neuerClient({ token: cfg.metaculusToken });
  const claude = args.nurListe ? null : neuerClaudeClient();
  lauf({ args, cfg, mc, claude, pfade, stopp: () => stoppPruefen() }).then(
    (r) => { if (r.status === "fehler") process.exitCode = 1; },
    (err) => { console.error(`Abbruch: ${err.message}`); process.exitCode = 1; },
  );
}
