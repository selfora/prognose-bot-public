import { test } from "node:test";
import assert from "node:assert/strict";
import { vorpruefen, abschalten, bewerte, NOETIG } from "../src/vorpruefung.mjs";

const GEHEIM = { ANTHROPIC_API_KEY: "geheim-anthropic-123", METACULUS_TOKEN: "geheim-metaculus-456", STEUERUNG_LESEN: "geheim-lesen-789" };

// Attrappe: Antwortstatus je Anbieter, Aufrufe mit Kopfzeilen protokolliert.
function fake({ anthropic = 200, metaculus = 200, wirft = null } = {}) {
  const aufrufe = [];
  const fn = async (url, opt = {}) => {
    aufrufe.push({ url, headers: opt.headers || {}, method: opt.method || "GET" });
    if (wirft && url.includes(wirft)) { const e = new Error("weg"); e.name = "TimeoutError"; throw e; }
    const status = url.includes("api.anthropic.com") ? anthropic : url.includes("metaculus.com") ? metaculus : 204;
    return { ok: status >= 200 && status < 300, status };
  };
  return { fn, aufrufe };
}

function sammler() { const zeilen = []; return { log: (z) => zeilen.push(String(z)), zeilen }; }

test("bewerte: 2xx ok, 401 ungueltig, sonst unklar (auch 403, etwa Cloudflare)", () => {
  assert.equal(bewerte(200), "ok");
  assert.equal(bewerte(401), "ungueltig");
  assert.equal(bewerte(403), "unklar");
  for (const s of [0, 429, 500, 503, 404]) assert.equal(bewerte(s), "unklar");
});

test("fehlende Secrets: kein Lauf, kein Abschalten, keine Anfrage", async () => {
  for (const name of NOETIG) {
    const env = { ...GEHEIM, [name]: "" };
    const f = fake();
    const s = sammler();
    const r = await vorpruefen({ env, fetchFn: f.fn, log: s.log });
    assert.deepEqual([r.weiter, r.abschalten, r.grund], [false, false, "secrets-fehlen"]);
    assert.equal(f.aufrufe.length, 0);
    assert.match(s.zeilen.join("\n"), new RegExp(name));
  }
});

test("gültige Zugangsdaten: weiter, Kopfzeilen korrekt, Werte nie in der Ausgabe", async () => {
  const f = fake();
  const s = sammler();
  const r = await vorpruefen({ env: GEHEIM, fetchFn: f.fn, log: s.log });
  assert.deepEqual([r.weiter, r.abschalten], [true, false]);
  const a = f.aufrufe.find((x) => x.url.includes("api.anthropic.com"));
  const m = f.aufrufe.find((x) => x.url.includes("metaculus.com"));
  assert.equal(a.headers["x-api-key"], GEHEIM.ANTHROPIC_API_KEY);
  assert.equal(m.headers.Authorization, `Token ${GEHEIM.METACULUS_TOKEN}`);
  assert.ok(f.aufrufe.every((x) => x.method === "GET"), "nur lesende Anfragen");
  const text = s.zeilen.join("\n");
  for (const wert of Object.values(GEHEIM)) assert.ok(!text.includes(wert), "kein Geheimwert in der Ausgabe");
});

test("ungültiger Schlüssel bei einem Anbieter: abschalten", async () => {
  for (const [anthropic, metaculus] of [[401, 200], [200, 401]]) {
    const r = await vorpruefen({ env: GEHEIM, fetchFn: fake({ anthropic, metaculus }).fn, log: () => {} });
    assert.deepEqual([r.weiter, r.abschalten, r.grund], [false, true, "ungueltig"]);
  }
});

test("Netz- oder Anbieterfehler: kein Lauf, nicht abschalten", async () => {
  for (const opt of [{ anthropic: 500 }, { metaculus: 429 }, { metaculus: 403 }, { anthropic: 403 }, { wirft: "anthropic" }, { wirft: "metaculus" }]) {
    const s = sammler();
    const r = await vorpruefen({ env: GEHEIM, fetchFn: fake(opt).fn, log: s.log });
    assert.deepEqual([r.weiter, r.abschalten, r.grund], [false, false, "unklar"]);
  }
});

test("abschalten: PUT auf den eigenen Workflow mit GITHUB_TOKEN", async () => {
  const f = fake();
  await abschalten({ env: { GITHUB_REPOSITORY: "selfora/prognose-bot-public", GITHUB_TOKEN: "gh", WORKFLOW_DATEI: "minibench.yml" }, fetchFn: f.fn });
  assert.equal(f.aufrufe.length, 1);
  assert.equal(f.aufrufe[0].method, "PUT");
  assert.equal(f.aufrufe[0].url, "https://api.github.com/repos/selfora/prognose-bot-public/actions/workflows/minibench.yml/disable");
  await assert.rejects(abschalten({ env: {}, fetchFn: f.fn }), /fehlt/);
});
