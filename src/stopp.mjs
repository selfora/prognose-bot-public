// Stoppprüfung vor jedem Lauf und vor jeder Frage. Wirkt ohne Actions-Minuten der Organisation: Sie liest nur
// GitHub-Daten, die der Betreiber ohne Workflow setzen kann (Issue, Repository-Variable). Im Zweifel kein Lauf.
//
// Haltgründe:
//   1. Offenes Issue „STOPP“ oder „NOT-AUS“ in diesem Repository, eröffnet von jemandem mit Schreibrecht. In einem
//      öffentlichen Repository darf jeder Issues anlegen; Fremde werden deshalb ignoriert. Maßgeblich ist das
//      Schreibrecht laut API, nicht author_association: Ist die Mitgliedschaft in der Organisation nicht öffentlich,
//      meldet die API dem Workflow-Token selbst den Eigentümer nur als CONTRIBUTOR oder NONE (Live-Probe 13.12.2026).
//      Die Issue-Liste der API zeigt neue Issues erst nach einigen Sekunden (gemessen bis etwa 20 s).
//   2. Zentraler Not-Aus der Steuerung (selfora/selfora-steuerung), gelesen mit dem Secret STEUERUNG_LESEN
//      (fein granuliertes Token, nur Lesen von Inhalten und Issues dieses einen Repositorys):
//      a) betrieb/modus.json meldet „stopp“;
//      b) ein offenes STOPP-Issue dort ist jünger als der letzte Moduswechsel. Das deckt den Fall ab, dass der
//         Workflow der Steuerung das Issue nicht mehr verarbeiten kann, etwa weil das Actions-Kontingent leer ist.
//   3. Öffentliches Repository ohne STEUERUNG_LESEN: Ein öffentlicher Bot läuft auch bei leerem Kontingent weiter
//      und muss deshalb am zentralen Not-Aus hängen.
//   4. Jeder Fehler bei der Prüfung (Netz, Rechte, unerwartete Antwort).

export const STEUERUNG = "selfora/selfora-steuerung";
const STOPP_TITEL = /^\s*(stopp|not-aus)\s*$/i;
const SCHREIBRECHT = new Set(["admin", "maintain", "write"]);

async function api(pfad, token, fetchFn, { fehlendOk = false } = {}) {
  const res = await fetchFn(`https://api.github.com${pfad}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (fehlendOk && res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${pfad}: HTTP ${res.status}`);
  return res.json();
}

// Nur echte Issues (keine Pull Requests), offen, mit STOPP-Titel.
export function stoppIssues(issues) {
  return (issues || []).filter((i) => !i.pull_request && STOPP_TITEL.test(i.title || ""));
}

// Schreibrecht des Issue-Autors laut API (404 = kein Mitarbeiter). Andere Fehler werfen: Die Prüfung hält dann an.
async function hatSchreibrecht(repo, login, token, fetchFn) {
  if (!login) return false;
  const p = await api(`/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`, token, fetchFn, { fehlendOk: true });
  return Boolean(p && SCHREIBRECHT.has(p.permission));
}

export async function stoppPruefen({ env = process.env, fetchFn = fetch } = {}) {
  try {
    const repo = env.GITHUB_REPOSITORY;
    const token = env.GITHUB_TOKEN;
    if (!repo || !token) return { halt: true, grund: "Stoppprüfung nicht möglich: GITHUB_REPOSITORY oder GITHUB_TOKEN fehlt" };

    for (const i of stoppIssues(await api(`/repos/${repo}/issues?state=open&per_page=100`, token, fetchFn))) {
      if (await hatSchreibrecht(repo, i.user?.login, token, fetchFn)) return { halt: true, grund: `STOPP-Issue #${i.number} in ${repo}` };
    }

    const lesen = env.STEUERUNG_LESEN;
    if (!lesen) {
      const info = await api(`/repos/${repo}`, token, fetchFn);
      if (info.private === false) return { halt: true, grund: "Öffentliches Repository ohne Verbindung zum zentralen Not-Aus (Secret STEUERUNG_LESEN fehlt)" };
      return { halt: false, grund: "zentraler Not-Aus nicht verbunden (privates Repository: hält mit dem Actions-Kontingent an)" };
    }

    const datei = await api(`/repos/${STEUERUNG}/contents/betrieb/modus.json`, lesen, fetchFn);
    const modus = JSON.parse(Buffer.from(String(datei.content || ""), "base64").toString("utf8"));
    if (String(modus.modus).toLowerCase() === "stopp") return { halt: true, grund: `Zentraler Not-Aus aktiv (seit ${modus.seit})` };
    const seit = Date.parse(modus.seit);
    if (!Number.isFinite(seit)) throw new Error("modus.json ohne gültiges Datum „seit“");

    const zentral = stoppIssues(await api(`/repos/${STEUERUNG}/issues?state=open&per_page=100`, lesen, fetchFn))
      .filter((i) => Date.parse(i.created_at) > seit);
    if (zentral.length) return { halt: true, grund: `Unverarbeitetes STOPP-Issue #${zentral[0].number} in der Steuerung` };

    return { halt: false, grund: "kein Stopp" };
  } catch (err) {
    return { halt: true, grund: `Stoppprüfung fehlgeschlagen, daher kein Lauf: ${err.message}` };
  }
}
