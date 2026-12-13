// Einstellungen aus der Umgebung. Zugangsdaten kommen nur aus GitHub-Secrets (ANTHROPIC_API_KEY, METACULUS_TOKEN).

export const PREISE = {
  // USD je 1 Mio. Tokens, Claude-API-Preisliste (Stand 06.10.2026, Skill claude-api).
  // Cache-Schreiben = 1,25 x Eingabe (5-Minuten-Cache). Websuche: 10 USD je 1.000 Suchen.
  "claude-opus-5-5": { eingabe: 4, ausgabe: 20, cacheLesen: 0.2, cacheSchreiben: 5 },
  "claude-sonnet-5-5": { eingabe: 2, ausgabe: 10, cacheLesen: 0.2, cacheSchreiben: 2.5 },
  websucheJeAnfrage: 0.01,
};

// Obergrenze, die vor jeder Frage frei sein muss (ungünstigster Fall je Frage, siehe README „Kosten“).
// Opus: gemessen höchstens 0,46 USD je Frage. Sonnet kostet je Token die Hälfte (gemessen höchstens 0,19 USD bei effort high).
export const RESERVE_JE_FRAGE_USD = 1.2;
export const RESERVE_JE_MODELL = { "claude-opus-5-5": 1.2, "claude-sonnet-5-5": 0.6 };
export function reserveJeFrage(modell) {
  return RESERVE_JE_MODELL[modell] ?? RESERVE_JE_FRAGE_USD;
}

function zahl(wert, standard) {
  const n = Number(wert);
  return Number.isFinite(n) && n > 0 ? n : standard;
}

export function ladeConfig(env = process.env) {
  return {
    modell: env.MODELL || "claude-opus-5-5",
    effortRecherche: env.EFFORT_RECHERCHE || "medium",
    effortPrognose: env.EFFORT_PROGNOSE || "medium",
    prognosenJeFrage: Math.min(zahl(env.PROGNOSEN_JE_FRAGE, 3), 5),
    suchenJeFrage: Math.min(zahl(env.SUCHEN_JE_FRAGE, 5), 10),
    budgetUsdMonat: zahl(env.BUDGET_USD_MONAT, 20), // Betreiber 13.12.2026: 20 USD, nur aus vorhandenem Guthaben
    botAktiv: (env.BOT_AKTIV || "ja").toLowerCase() !== "nein",
    protokollWerte: (env.PROTOKOLL_WERTE || "").toLowerCase() === "ja",
    metaculusToken: env.METACULUS_TOKEN || "",
  };
}
