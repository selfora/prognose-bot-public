// Sicherheitsprüfung vor jedem MiniBench-Lauf (Betreiber 13.12.2026: „nach bestandener Sicherheitsprüfung MiniBench
// starten“). Prüft ohne Kosten, ob der Lauf beginnen darf, und schreibt weiter=ja|nein nach $GITHUB_OUTPUT.
//  - Secrets fehlen (vor dem Betreiberschritt A-0065): weiter=nein, Exit 0. Kein roter Lauf je Takt.
//  - Zugangsdaten ungültig (HTTP 401): Workflow abschalten, Exit 1. Einmal rot, danach kein Takt mehr;
//    Wiedereinschalten nur von Hand nach neuer Hinterlegung.
//  - Netz- oder Anbieterfehler (Zeitüberschreitung, 403, 429, 5xx): weiter=nein, Exit 0. Der nächste Takt prüft erneut.
//    403 zählt nicht als ungültig: Cloudflare vor metaculus.com antwortet so auch bei gültigem Token (Prüfbefund 13.12.).
// Anthropic: GET /v1/models?limit=1 (kostenlos, keine Tokens). Metaculus: GET /api/posts/?limit=1 mit Token; ein
// ungültiger Token ergibt dort 401. Werte von Zugangsdaten erscheinen nie in der Ausgabe.
// Aufruf im Workflow: node src/vorpruefung.mjs   (braucht nur Node, keine Abhängigkeiten)
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const NOETIG = ["ANTHROPIC_API_KEY", "METACULUS_TOKEN", "STEUERUNG_LESEN"];
const ANTHROPIC = "https://api.anthropic.com/v1/models?limit=1";
const METACULUS = "https://www.metaculus.com/api/posts/?limit=1";
const ZEITLIMIT_MS = 20_000;

export function bewerte(status) {
  if (status >= 200 && status < 300) return "ok";
  if (status === 401) return "ungueltig";
  return "unklar";
}

async function abfrage(url, headers, fetchFn) {
  try {
    const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(ZEITLIMIT_MS) });
    return { status: res.status, text: `HTTP ${res.status}` };
  } catch (err) {
    return { status: 0, text: err?.name === "TimeoutError" ? "Zeitüberschreitung" : "Netzfehler" };
  }
}

export async function vorpruefen({ env = process.env, fetchFn = fetch, log = console.log } = {}) {
  const fehlend = NOETIG.filter((n) => !env[n]);
  if (fehlend.length) {
    log(`Sicherheitsprüfung: Secrets fehlen (${fehlend.join(", ")}). Kein Lauf; Betreiberschritt A-0065.`);
    return { weiter: false, abschalten: false, grund: "secrets-fehlen" };
  }
  const a = await abfrage(ANTHROPIC, { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" }, fetchFn);
  const m = await abfrage(METACULUS, {
    Authorization: `Token ${env.METACULUS_TOKEN}`, Accept: "application/json", "User-Agent": "selfora-prognose-bot/0.1",
  }, fetchFn);
  const ea = bewerte(a.status);
  const em = bewerte(m.status);
  log(`Sicherheitsprüfung: Anthropic ${ea} (${a.text}), Metaculus ${em} (${m.text}).`);
  if (ea === "ungueltig" || em === "ungueltig") return { weiter: false, abschalten: true, grund: "ungueltig" };
  if (ea !== "ok" || em !== "ok") return { weiter: false, abschalten: false, grund: "unklar" };
  return { weiter: true, abschalten: false, grund: "ok" };
}

export async function abschalten({ env = process.env, fetchFn = fetch } = {}) {
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  const datei = env.WORKFLOW_DATEI || "minibench.yml";
  if (!repo || !token) throw new Error("GITHUB_REPOSITORY oder GITHUB_TOKEN fehlt");
  const res = await fetchFn(`https://api.github.com/repos/${repo}/actions/workflows/${datei}/disable`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!res.ok) throw new Error(`Workflow ${datei} abschalten: HTTP ${res.status}`);
}

const istEinstieg = process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (istEinstieg) {
  const ausgabe = (weiter) => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `weiter=${weiter ? "ja" : "nein"}\n`); };
  vorpruefen().then(
    async (r) => {
      ausgabe(r.weiter);
      if (r.abschalten) {
        await abschalten();
        console.error("Sicherheitsprüfung nicht bestanden: Zugangsdaten ungültig. Workflow abgeschaltet; Wiedereinschalten nur von Hand nach neuer Hinterlegung.");
        process.exitCode = 1;
      }
    },
    (err) => { ausgabe(false); console.error(`Sicherheitsprüfung: Abbruch: ${err.message}`); process.exitCode = 1; },
  ).catch((err) => { console.error(`Sicherheitsprüfung: Abschalten fehlgeschlagen: ${err.message}`); process.exitCode = 1; });
}
