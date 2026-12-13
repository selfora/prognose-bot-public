// Kostenbremse: summiert die tatsächlichen API-Kosten je Kalendermonat aus protokoll/kosten.jsonl.
import { readFileSync, appendFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { PREISE } from "./config.mjs";

export function monatVon(datum = new Date()) {
  return datum.toISOString().slice(0, 7);
}

export function kostenAusUsage(usage, modell) {
  const p = PREISE[modell];
  if (!p) throw new Error(`Kein Preis für Modell ${modell} hinterlegt`);
  const u = usage || {};
  const mio = 1_000_000;
  const tokens =
    ((u.input_tokens || 0) * p.eingabe +
      (u.output_tokens || 0) * p.ausgabe +
      (u.cache_read_input_tokens || 0) * p.cacheLesen +
      (u.cache_creation_input_tokens || 0) * p.cacheSchreiben) /
    mio;
  const suchen = (u.server_tool_use?.web_search_requests || 0) * PREISE.websucheJeAnfrage;
  return Math.round((tokens + suchen) * 1e6) / 1e6;
}

export function monatsSumme(pfad, monat = monatVon()) {
  if (!existsSync(pfad)) return 0;
  let summe = 0;
  for (const zeile of readFileSync(pfad, "utf8").split("\n")) {
    if (!zeile.trim()) continue;
    try {
      const e = JSON.parse(zeile);
      if (e.monat === monat && Number.isFinite(e.usd)) summe += e.usd;
    } catch {
      // beschädigte Zeile: lieber zu vorsichtig (nicht mitzählen wäre zu optimistisch)
      summe += 1;
    }
  }
  return Math.round(summe * 1e6) / 1e6;
}

export function buche(pfad, eintrag) {
  mkdirSync(dirname(pfad), { recursive: true });
  appendFileSync(pfad, JSON.stringify(eintrag) + "\n");
}

export function genugBudget({ budget, bisher, reserve }) {
  return bisher + reserve <= budget;
}
