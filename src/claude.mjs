// Claude-API: Recherche mit Websuche und unabhängige Prognosen mit festem JSON-Schema.
// claude-opus-5-5 denkt immer adaptiv (abschalten nicht möglich); Stellgröße ist effort. Denk-Tokens zählen als
// Ausgabe, daher max_tokens mit Reserve (unter 21.333, sonst verlangt das SDK Streaming).
import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM, rechercheAuftrag, prognoseAuftrag, schema, auswerten } from "./prompts.mjs";
import { kostenAusUsage } from "./budget.mjs";

export class AbgelehntFehler extends Error {}

export function neuerClaudeClient() {
  // Liest ANTHROPIC_API_KEY aus der Umgebung (GitHub-Secret). Kein Schlüssel im Code.
  return new Anthropic({ maxRetries: 1, timeout: 4 * 60 * 1000 });
}

function textAus(antwort) {
  return antwort.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
}

function pruefeStopp(antwort) {
  if (antwort.stop_reason === "refusal") {
    throw new AbgelehntFehler(`Anfrage abgelehnt (${antwort.stop_details?.category ?? "ohne Kategorie"})`);
  }
}

// Recherche: Websuche läuft serverseitig; bei pause_turn wird die Runde fortgesetzt (höchstens 2-mal).
export async function recherche(client, frage, cfg, buchen) {
  const messages = [{ role: "user", content: rechercheAuftrag(frage) }];
  let antwort;
  for (let runde = 0; runde < 3; runde++) {
    antwort = await client.messages.create({
      model: cfg.modell,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: cfg.effortRecherche },
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: cfg.suchenJeFrage }],
      messages,
    });
    buchen("recherche", antwort.usage, kostenAusUsage(antwort.usage, cfg.modell));
    pruefeStopp(antwort);
    if (antwort.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: antwort.content });
  }
  return textAus(antwort);
}

export async function einePrognose(client, frage, rechercheText, cfg, buchen) {
  const antwort = await client.messages.create({
    model: cfg.modell,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: cfg.effortPrognose, format: { type: "json_schema", schema: schema(frage) } },
    messages: [{ role: "user", content: prognoseAuftrag(frage, rechercheText) }],
  });
  buchen("prognose", antwort.usage, kostenAusUsage(antwort.usage, cfg.modell));
  pruefeStopp(antwort);
  if (antwort.stop_reason === "max_tokens") throw new Error("Antwort abgeschnitten (max_tokens)");
  let roh;
  try {
    roh = JSON.parse(textAus(antwort));
  } catch {
    // Keine Textauszüge in der Meldung: Sie landet im Protokoll und im Actions-Log und könnte Prognosewerte enthalten.
    throw new Error("Antwort ist kein gültiges JSON");
  }
  return auswerten(frage, roh);
}

// Mehrere unabhängige Prognosen parallel; einzelne Fehlschläge werden ausgelassen.
export async function prognosen(client, frage, rechercheText, cfg, buchen) {
  const ergebnisse = await Promise.allSettled(
    Array.from({ length: cfg.prognosenJeFrage }, () => einePrognose(client, frage, rechercheText, cfg, buchen)),
  );
  const ok = ergebnisse.filter((e) => e.status === "fulfilled").map((e) => e.value);
  const fehler = ergebnisse.filter((e) => e.status === "rejected").map((e) => String(e.reason?.message || e.reason));
  return { ok, fehler };
}
