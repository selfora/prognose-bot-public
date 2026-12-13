import { test } from "node:test";
import assert from "node:assert/strict";
import { minutenEinesLaufs, minutenImMonat, entscheide, pruefe, RESERVE_LAUF, STANDARD_GRENZE, STANDARD_GRENZE_OEFFENTLICH } from "../src/minutenbremse.mjs";

const lauf = (id, start, sek, status = "completed", created = start) => ({
  id, status, created_at: created, run_started_at: start,
  updated_at: new Date(Date.parse(start) + sek * 1000).toISOString(),
});

test("ein Lauf: auf volle Minuten aufgerundet, mindestens 1", () => {
  assert.equal(minutenEinesLaufs(lauf(1, "2026-12-11T20:00:00Z", 40)), 1);
  assert.equal(minutenEinesLaufs(lauf(1, "2026-12-11T20:00:00Z", 132)), 3);
  assert.equal(minutenEinesLaufs({ updated_at: "kaputt" }), 1);
});

test("Monatssumme: nur der Monat, ohne den laufenden eigenen Lauf, fremde laufende voll", () => {
  const runs = [
    lauf(1, "2026-12-11T20:00:00Z", 50),
    lauf(2, "2026-12-11T21:00:00Z", 132),
    lauf(3, "2026-11-30T23:00:00Z", 600),
    lauf(4, "2026-12-12T08:00:00Z", 10, "in_progress"),
    lauf(5, "2026-12-12T10:00:00Z", 10, "in_progress"),
  ];
  assert.equal(minutenImMonat(runs, { monat: "2026-12", ohneRunId: 5 }), 1 + 3 + RESERVE_LAUF);
});

test("Entscheidung: Reserve für den startenden Lauf eingerechnet", () => {
  assert.equal(entscheide({ verbraucht: 285, grenze: 300 }).weiter, true);
  assert.equal(entscheide({ verbraucht: 286, grenze: 300 }).weiter, false);
});

function fakeFetch(runs, { privat = true } = {}) {
  const aufrufe = [];
  const fn = async (url, opt) => {
    aufrufe.push(`${opt.method} ${url}`);
    if (opt.method === "PUT") return { ok: true, status: 204 };
    if (/\/repos\/[^/]+\/[^/]+$/.test(url)) return { ok: true, status: 200, json: async () => ({ private: privat }) };
    return { ok: true, status: 200, json: async () => ({ workflow_runs: runs }) };
  };
  return { fn, aufrufe };
}

test("Grenze erreicht: Workflow wird abgeschaltet, kein Lauf", async () => {
  const runs = Array.from({ length: 30 }, (_, i) => lauf(i + 1, `2026-12-${String(10 + (i % 15)).padStart(2, "0")}T10:00:00Z`, 590));
  const { fn, aufrufe } = fakeFetch(runs);
  const e = await pruefe({
    env: { GITHUB_REPOSITORY: "selfora/prognose-bot", GITHUB_TOKEN: "t", WORKFLOW_DATEI: "minibench.yml" },
    fetchFn: fn, jetzt: new Date("2026-12-20T00:00:00Z"),
  });
  assert.equal(e.verbraucht, 300);
  assert.equal(e.grenze, STANDARD_GRENZE);
  assert.equal(e.weiter, false);
  assert.equal(e.abgeschaltet, "minibench.yml");
  assert.ok(aufrufe.some((a) => a.includes("created=%3E%3D2026-12-01")));
  assert.ok(aufrufe.some((a) => a.startsWith("PUT ") && a.endsWith("/actions/workflows/minibench.yml/disable")));
});

test("unter der Grenze: Lauf erlaubt, nichts abgeschaltet; Grenze aus MINUTEN_MONAT", async () => {
  const { fn, aufrufe } = fakeFetch([lauf(1, "2026-12-11T20:00:00Z", 50)]);
  const e = await pruefe({
    env: { GITHUB_REPOSITORY: "r/r", GITHUB_TOKEN: "t", WORKFLOW_DATEI: "minibench.yml", MINUTEN_MONAT: "120" },
    fetchFn: fn, jetzt: new Date("2026-12-20T00:00:00Z"),
  });
  assert.deepEqual([e.verbraucht, e.grenze, e.weiter], [1, 120, true]);
  assert.equal(aufrufe.filter((a) => a.startsWith("PUT")).length, 0);
});

test("ohne Token: Fehler (der Aufruf im Workflow wertet das als kein Lauf)", async () => {
  await assert.rejects(pruefe({ env: { GITHUB_REPOSITORY: "r/r" } }));
});

test("öffentliches Repository: Notbremse 1500 statt 300, Lauf erlaubt", async () => {
  const runs = Array.from({ length: 30 }, (_, i) => lauf(i + 1, "2026-12-12T10:00:00Z", 590));
  const { fn, aufrufe } = fakeFetch(runs, { privat: false });
  const e = await pruefe({
    env: { GITHUB_REPOSITORY: "selfora/prognose-bot", GITHUB_TOKEN: "t", WORKFLOW_DATEI: "minibench.yml", MINUTEN_MONAT: "300" },
    fetchFn: fn, jetzt: new Date("2026-12-20T00:00:00Z"),
  });
  assert.deepEqual([e.verbraucht, e.grenze, e.weiter, e.oeffentlich], [300, STANDARD_GRENZE_OEFFENTLICH, true, true]);
  assert.equal(aufrufe.filter((a) => a.startsWith("PUT")).length, 0);
});
