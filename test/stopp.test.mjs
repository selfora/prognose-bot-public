import { test } from "node:test";
import assert from "node:assert/strict";
import { stoppPruefen, stoppIssues, STEUERUNG } from "../src/stopp.mjs";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

// Attrappe der GitHub-API: Antworten je Pfad, Aufrufe mit Token protokolliert.
function fakeGitHub({ eigeneIssues = [], rechte = { chef: "admin", helfer: "write", leser: "read" }, privat = true, modus = { modus: "normal", seit: "2026-12-06T22:41:34Z" }, zentraleIssues = [], fehler = {} } = {}) {
  const aufrufe = [];
  const fn = async (url, opt) => {
    const pfad = url.replace("https://api.github.com", "");
    aufrufe.push({ pfad, token: opt.headers.Authorization });
    if (fehler[pfad]) return { ok: false, status: fehler[pfad] };
    const antwort =
      pfad.startsWith("/repos/selfora/prognose-bot/issues") ? eigeneIssues
      : pfad.startsWith("/repos/selfora/prognose-bot/collaborators/") ? (rechte[pfad.split("/")[5]] ? { permission: rechte[pfad.split("/")[5]] } : null)
      : pfad === "/repos/selfora/prognose-bot" ? { private: privat }
      : pfad === `/repos/${STEUERUNG}/contents/betrieb/modus.json` ? { content: b64(modus) }
      : pfad.startsWith(`/repos/${STEUERUNG}/issues`) ? zentraleIssues
      : null;
    if (antwort === null) return { ok: false, status: 404 };
    return { ok: true, status: 200, json: async () => antwort };
  };
  return { fn, aufrufe };
}

const ENV = { GITHUB_REPOSITORY: "selfora/prognose-bot", GITHUB_TOKEN: "gh", STEUERUNG_LESEN: "lesen" };
// author_association absichtlich CONTRIBUTOR: So meldet die API den Eigentümer bei nicht öffentlicher Mitgliedschaft.
const issue = (nr, title, extra = {}) => ({ number: nr, title, author_association: "CONTRIBUTOR", user: { login: "chef" }, created_at: "2026-12-13T10:00:00Z", ...extra });

test("kein Stopp: alles frei, zentrale Prüfung mit dem Lesetoken", async () => {
  const { fn, aufrufe } = fakeGitHub();
  const r = await stoppPruefen({ env: ENV, fetchFn: fn });
  assert.equal(r.halt, false);
  assert.ok(aufrufe.filter((a) => a.pfad.includes(STEUERUNG)).every((a) => a.token === "Bearer lesen"));
  assert.ok(aufrufe.filter((a) => a.pfad.includes("prognose-bot")).every((a) => a.token === "Bearer gh"));
});

test("eigenes STOPP-Issue mit Schreibrecht hält an (auch als CONTRIBUTOR gemeldet); Fremde, Leser und Pull Requests nicht", async () => {
  assert.equal((await stoppPruefen({ env: ENV, fetchFn: fakeGitHub({ eigeneIssues: [issue(3, "STOPP")] }).fn })).halt, true);
  assert.equal((await stoppPruefen({ env: ENV, fetchFn: fakeGitHub({ eigeneIssues: [issue(4, " not-aus ", { user: { login: "helfer" } })] }).fn })).halt, true);
  const fremd = [issue(5, "STOPP", { user: { login: "fremd" } }), issue(8, "STOPP", { user: { login: "leser" } }), issue(6, "STOPP", { pull_request: {} }), issue(7, "Stopp bitte prüfen")];
  assert.equal((await stoppPruefen({ env: ENV, fetchFn: fakeGitHub({ eigeneIssues: fremd }).fn })).halt, false);
});

test("zentraler Not-Aus: modus.json auf stopp hält an", async () => {
  const r = await stoppPruefen({ env: ENV, fetchFn: fakeGitHub({ modus: { modus: "stopp", seit: "2026-12-13T09:00:00Z" } }).fn });
  assert.equal(r.halt, true);
  assert.match(r.grund, /Zentraler Not-Aus/);
});

test("zentrales STOPP-Issue, das die Steuerung nicht verarbeiten konnte (Kontingent leer), hält an; ältere nicht", async () => {
  const neu = await stoppPruefen({ env: ENV, fetchFn: fakeGitHub({ zentraleIssues: [issue(20, "STOPP")] }).fn });
  assert.equal(neu.halt, true);
  assert.match(neu.grund, /Unverarbeitetes STOPP-Issue #20/);
  const alt = await stoppPruefen({ env: ENV, fetchFn: fakeGitHub({ zentraleIssues: [issue(14, "STOPP", { created_at: "2026-12-06T20:00:00Z" })] }).fn });
  assert.equal(alt.halt, false);
});

test("öffentliches Repository ohne Lesetoken: kein Lauf; privates ohne Lesetoken: Lauf mit Hinweis", async () => {
  const { STEUERUNG_LESEN, ...ohne } = ENV;
  const oeff = await stoppPruefen({ env: ohne, fetchFn: fakeGitHub({ privat: false }).fn });
  assert.equal(oeff.halt, true);
  assert.match(oeff.grund, /STEUERUNG_LESEN fehlt/);
  const priv = await stoppPruefen({ env: ohne, fetchFn: fakeGitHub({ privat: true }).fn });
  assert.equal(priv.halt, false);
  assert.match(priv.grund, /nicht verbunden/);
});

test("jeder Prüffehler hält an (Netz, Rechte, kaputte Daten, fehlendes Token)", async () => {
  for (const fehler of [{ "/repos/selfora/prognose-bot/issues?state=open&per_page=100": 500 }, { [`/repos/${STEUERUNG}/contents/betrieb/modus.json`]: 401 }]) {
    const r = await stoppPruefen({ env: ENV, fetchFn: fakeGitHub({ fehler }).fn });
    assert.equal(r.halt, true);
    assert.match(r.grund, /fehlgeschlagen/);
  }
  assert.equal((await stoppPruefen({ env: ENV, fetchFn: fakeGitHub({ modus: { modus: "normal" } }).fn })).halt, true);
  assert.equal((await stoppPruefen({ env: { GITHUB_REPOSITORY: "x/y" }, fetchFn: fakeGitHub().fn })).halt, true);
  const wirft = async () => { throw new Error("offline"); };
  assert.equal((await stoppPruefen({ env: ENV, fetchFn: wirft })).halt, true);
});

test("stoppIssues: nur exakte Titel", () => {
  assert.deepEqual(stoppIssues([issue(1, "STOPP"), issue(2, "STOPPEN"), issue(3, "Not-Aus")]).map((i) => i.number), [1, 3]);
});

test("Fehler bei der Rechteabfrage (nicht 404) hält an", async () => {
  const r = await stoppPruefen({ env: ENV, fetchFn: fakeGitHub({ eigeneIssues: [issue(9, "STOPP")], fehler: { "/repos/selfora/prognose-bot/collaborators/chef/permission": 403 } }).fn });
  assert.equal(r.halt, true);
  assert.match(r.grund, /fehlgeschlagen/);
});
