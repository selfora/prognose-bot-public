// Minutenbremse für Actions: zählt die Laufminuten dieses Repositorys im Kalendermonat (alle Workflows) und hält den
// Bot an, bevor seine Obergrenze erreicht ist. Bei Erreichen schaltet sie den MiniBench-Workflow selbst ab, damit ein
// künftiger Zeitplan keine weiteren Minuten verbraucht; Wiedereinschalten nur von Hand (Betreiber).
// Nur GITHUB_TOKEN (permissions: actions: write); keine weiteren Zugangsdaten.
// Aufruf im Workflow: node src/minutenbremse.mjs   (schreibt weiter=ja|nein nach $GITHUB_OUTPUT, Exit 0)
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const STANDARD_GRENZE = 300; // Minuten je Monat für dieses Repository, Variable MINUTEN_MONAT
// Öffentliches Repository: Standard-Runner kosten nichts und belasten das Kontingent der Organisation nicht. Die Grenze
// bleibt als Notbremse gegen Endlosläufe (Takt 2 h braucht etwa 750 Min. im Monat). Variable MINUTEN_MONAT_OEFFENTLICH.
export const STANDARD_GRENZE_OEFFENTLICH = 1500;
export const RESERVE_LAUF = 15; // Job-Limit eines Laufs: so viel kann der gerade startende Lauf höchstens verbrauchen

// Abgerechnet wird je Job auf volle Minuten aufgerundet; jeder Workflow hier hat genau einen Job.
export function minutenEinesLaufs(run) {
  const start = Date.parse(run.run_started_at || run.created_at);
  const ende = Date.parse(run.updated_at);
  if (!Number.isFinite(start) || !Number.isFinite(ende)) return 1;
  return Math.max(1, Math.ceil((ende - start) / 60_000));
}

export function minutenImMonat(runs, { monat, ohneRunId } = {}) {
  let summe = 0;
  for (const r of runs) {
    if (ohneRunId && String(r.id) === String(ohneRunId)) continue;
    if (monat && !String(r.created_at || "").startsWith(monat)) continue;
    if (r.status !== "completed") { summe += RESERVE_LAUF; continue; } // laufende Läufe vorsichtig voll zählen
    summe += minutenEinesLaufs(r);
  }
  return summe;
}

export function entscheide({ verbraucht, grenze }) {
  return { verbraucht, grenze, weiter: verbraucht + RESERVE_LAUF <= grenze };
}

async function api(pfad, { methode = "GET", token, fetchFn = fetch } = {}) {
  const res = await fetchFn(`https://api.github.com${pfad}`, {
    method: methode,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!res.ok) throw new Error(`GitHub ${methode} ${pfad}: HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

export async function pruefe({ env = process.env, fetchFn = fetch, jetzt = new Date() } = {}) {
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  if (!repo || !token) throw new Error("GITHUB_REPOSITORY oder GITHUB_TOKEN fehlt");
  const info = await api(`/repos/${repo}`, { token, fetchFn });
  const oeffentlich = info.private === false;
  const grenze = oeffentlich
    ? (Number(env.MINUTEN_MONAT_OEFFENTLICH) > 0 ? Number(env.MINUTEN_MONAT_OEFFENTLICH) : STANDARD_GRENZE_OEFFENTLICH)
    : (Number(env.MINUTEN_MONAT) > 0 ? Number(env.MINUTEN_MONAT) : STANDARD_GRENZE);
  const monat = jetzt.toISOString().slice(0, 7);
  const runs = [];
  for (let seite = 1; seite <= 20; seite++) {
    const d = await api(`/repos/${repo}/actions/runs?created=%3E%3D${monat}-01&per_page=100&page=${seite}`, { token, fetchFn });
    runs.push(...(d.workflow_runs || []));
    if ((d.workflow_runs || []).length < 100) break;
  }
  const e = { ...entscheide({ verbraucht: minutenImMonat(runs, { monat, ohneRunId: env.GITHUB_RUN_ID }), grenze }), oeffentlich };
  if (!e.weiter && env.WORKFLOW_DATEI) {
    await api(`/repos/${repo}/actions/workflows/${env.WORKFLOW_DATEI}/disable`, { methode: "PUT", token, fetchFn });
    e.abgeschaltet = env.WORKFLOW_DATEI;
  }
  return e;
}

const istEinstieg = process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (istEinstieg) {
  pruefe().then(
    (e) => {
      console.log(`Minutenbremse: ${e.verbraucht} von ${e.grenze} Min. in diesem Monat verbraucht (Reserve je Lauf ${RESERVE_LAUF}).`
        + (e.weiter ? " Lauf erlaubt." : ` Grenze erreicht: kein Lauf${e.abgeschaltet ? `, Workflow ${e.abgeschaltet} abgeschaltet` : ""}.`));
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `weiter=${e.weiter ? "ja" : "nein"}\n`);
    },
    (err) => {
      // Im Zweifel nicht laufen: ohne Messung keine Prognosen.
      console.error(`Minutenbremse: ${err.message}. Kein Lauf.`);
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "weiter=nein\n");
    },
  );
}
