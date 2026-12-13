import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lauf, argumente, kommentar } from "../src/main.mjs";
import { ladeConfig } from "../src/config.mjs";
import { monatVon } from "../src/budget.mjs";

const USAGE = { input_tokens: 10000, output_tokens: 1000, server_tool_use: { web_search_requests: 2 } };

function fakeClaude({ abgelehnt = false, antworten = {} } = {}) {
  const aufrufe = [];
  return {
    aufrufe,
    messages: {
      async create(req) {
        aufrufe.push(req);
        if (abgelehnt) return { content: [], stop_reason: "refusal", stop_details: { category: "bio" }, usage: USAGE };
        if (req.tools) return { content: [{ type: "text", text: "Recherche: Stand X am 10.12." }], stop_reason: "end_turn", usage: USAGE };
        const typ = req.output_config.format.schema.properties.probability ? "binary"
          : req.output_config.format.schema.properties.probabilities ? "multiple_choice" : "numeric";
        const daten = antworten[typ] ?? {
          binary: { rationale: "Basisrate niedrig", probability: 0.2 },
          multiple_choice: { rationale: "A führt", probabilities: [{ option: "A", probability: 0.6 }, { option: "B", probability: 0.4 }] },
          numeric: { rationale: "Trend", percentiles: { p5: 10, p10: 15, p20: 25, p30: 32, p40: 40, p50: 45, p60: 50, p70: 58, p80: 66, p90: 78, p95: 85 } },
        }[typ];
        return { content: [{ type: "text", text: JSON.stringify(daten) }], stop_reason: "end_turn", usage: { input_tokens: 3000, output_tokens: 800 } };
      },
    },
  };
}

function fakeMetaculus(posts) {
  const gesendet = { prognosen: [], kommentare: [] };
  return {
    gesendet,
    async offeneFragen() {
      return posts.map((p) => ({ postId: p.id, frageId: p.question.id, titel: p.question.title, typ: p.question.type }));
    },
    async post(id) { return posts.find((p) => p.id === id); },
    async prognoseSenden(frageId, nutzlast) { gesendet.prognosen.push({ frageId, nutzlast }); },
    async kommentarSenden(postId, text) { gesendet.kommentare.push({ postId, text }); },
  };
}

const POSTS = [
  { id: 1, question: { id: 11, type: "binary", title: "Binär?", description: "", resolution_criteria: "", fine_print: "" } },
  { id: 2, question: { id: 12, type: "multiple_choice", title: "Wahl?", options: ["A", "B"] } },
  { id: 3, question: { id: 13, type: "numeric", title: "Zahl?", scaling: { range_min: 0, range_max: 100, zero_point: null }, open_lower_bound: false, open_upper_bound: false } },
  { id: 4, question: { id: 14, type: "binary", title: "Schon erledigt", my_forecasts: { latest: { forecast_values: [0.5, 0.5] } } } },
];

function pfade() {
  const dir = mkdtempSync(join(tmpdir(), "pb-lauf-"));
  return { kosten: join(dir, "kosten.jsonl"), prognosen: join(dir, "prognosen.jsonl") };
}

const stumm = () => {};

test("voller Lauf: drei Fragetypen abgegeben, erledigte übersprungen, Kosten gebucht", async () => {
  const mc = fakeMetaculus(POSTS);
  const claude = fakeClaude();
  const p = pfade();
  const cfg = { ...ladeConfig({ METACULUS_TOKEN: "t", BUDGET_USD_MONAT: "10" }) };
  const r = await lauf({ args: argumente(["--turnier", "bot-testing-area", "--max-fragen", "5"]), cfg, mc, claude, pfade: p, log: stumm });
  assert.equal(r.prognosen, 3);
  assert.deepEqual(mc.gesendet.prognosen.map((x) => x.frageId), [11, 12, 13]);
  assert.equal(mc.gesendet.prognosen[0].nutzlast.probability_yes, 0.2);
  assert.ok(Math.abs(mc.gesendet.prognosen[1].nutzlast.probability_yes_per_category.A - 0.6) < 1e-6);
  assert.equal(mc.gesendet.prognosen[2].nutzlast.continuous_cdf.length, 201);
  assert.equal(mc.gesendet.kommentare.length, 3);
  // je Frage 1 Recherche + 3 Prognosen
  assert.equal(claude.aufrufe.length, 12);
  assert.equal(claude.aufrufe[0].model, "claude-opus-5-5");
  assert.equal(claude.aufrufe[0].tools[0].type, "web_search_20260209");
  const zeilen = readFileSync(p.prognosen, "utf8").trim().split("\n").map((z) => JSON.parse(z));
  assert.deepEqual(zeilen.map((z) => z.status), ["abgegeben", "abgegeben", "abgegeben"]);
  const kosten = readFileSync(p.kosten, "utf8").trim().split("\n").map((z) => JSON.parse(z));
  assert.equal(kosten.length, 12);
  assert.ok(kosten.every((k) => k.monat === monatVon() && k.usd > 0));
});

test("Trockenlauf sendet nichts", async () => {
  const mc = fakeMetaculus(POSTS.slice(0, 1));
  const r = await lauf({ args: argumente(["--trocken"]), cfg: ladeConfig({}), mc, claude: fakeClaude(), pfade: pfade(), log: stumm });
  assert.equal(r.prognosen, 1);
  assert.equal(mc.gesendet.prognosen.length, 0);
});

test("Kostenbremse stoppt vor der Frage", async () => {
  const p = pfade();
  writeFileSync(p.kosten, JSON.stringify({ monat: monatVon(), usd: 4.5 }) + "\n");
  const mc = fakeMetaculus(POSTS.slice(0, 1));
  const claude = fakeClaude();
  const r = await lauf({ args: argumente([]), cfg: ladeConfig({ METACULUS_TOKEN: "t", BUDGET_USD_MONAT: "5" }), mc, claude, pfade: p, log: stumm });
  assert.equal(r.status, "budget");
  assert.equal(claude.aufrufe.length, 0);
});

test("BOT_AKTIV=nein und fehlendes Token", async () => {
  const r = await lauf({ args: argumente([]), cfg: ladeConfig({ BOT_AKTIV: "nein" }), mc: fakeMetaculus(POSTS), claude: fakeClaude(), pfade: pfade(), log: stumm });
  assert.equal(r.status, "aus");
  await assert.rejects(
    lauf({ args: argumente([]), cfg: ladeConfig({}), mc: fakeMetaculus(POSTS), claude: fakeClaude(), pfade: pfade(), log: stumm }),
    /METACULUS_TOKEN fehlt/,
  );
});

test("Ablehnung durch das Modell: Frage übersprungen, protokolliert, nichts gesendet", async () => {
  const p = pfade();
  const mc = fakeMetaculus(POSTS.slice(0, 1));
  const r = await lauf({ args: argumente([]), cfg: ladeConfig({ METACULUS_TOKEN: "t" }), mc, claude: fakeClaude({ abgelehnt: true }), pfade: p, log: stumm });
  assert.equal(r.prognosen, 0);
  assert.equal(mc.gesendet.prognosen.length, 0);
  assert.equal(JSON.parse(readFileSync(p.prognosen, "utf8").trim()).status, "abgelehnt");
});

test("ungültige Antworten: keine Abgabe, Fehler protokolliert", async () => {
  const p = pfade();
  const mc = fakeMetaculus(POSTS.slice(0, 1));
  const claude = fakeClaude({ antworten: { binary: { rationale: "x", probability: 7 } } });
  const r = await lauf({ args: argumente([]), cfg: ladeConfig({ METACULUS_TOKEN: "t" }), mc, claude, pfade: p, log: stumm });
  assert.equal(r.prognosen, 0);
  assert.equal(mc.gesendet.prognosen.length, 0);
  assert.equal(JSON.parse(readFileSync(p.prognosen, "utf8").trim()).status, "fehler");
});

test("Zeitgrenze: nach Ablauf beginnt keine neue Frage", async () => {
  let t = 0;
  const uhr = () => t;
  const mc = fakeMetaculus(POSTS.slice(0, 2));
  const claude = fakeClaude();
  const original = claude.messages.create;
  claude.messages.create = async (req) => { t += 5 * 60_000; return original(req); };
  const r = await lauf({ args: argumente(["--max-fragen", "5", "--frist-min", "9"]), cfg: ladeConfig({ METACULUS_TOKEN: "t" }), mc, claude, pfade: pfade(), log: stumm, uhr });
  assert.equal(r.status, "frist");
  assert.equal(r.prognosen, 1);
  assert.equal(mc.gesendet.prognosen.length, 1);
});

test("Nur-Liste ruft keine KI auf", async () => {
  const p = pfade();
  const r = await lauf({ args: argumente(["--nur-liste"]), cfg: ladeConfig({}), mc: fakeMetaculus(POSTS), claude: null, pfade: p, log: stumm });
  assert.equal(r.status, "liste");
  assert.equal(existsSync(p.kosten), false);
});

test("Kommentar enthält Begründungen und Endprognose", () => {
  const t = kommentar({ typ: "binary" }, "Recherche", [{ begruendung: "B1" }, { begruendung: "B2" }], 0.25, "claude-opus-5-5");
  assert.match(t, /Forecaster 2: B2/);
  assert.match(t, /25\.0% Yes/);
});

test("Modellvergleich: Trockenlauf mit --nur berechnet auch bereits prognostizierte Fragen, sendet nichts", async () => {
  const mc = fakeMetaculus(POSTS);
  const claude = fakeClaude();
  const p = pfade();
  const cfg = ladeConfig({ MODELL: "claude-sonnet-5-5", PROTOKOLL_WERTE: "ja" });
  const r = await lauf({ args: argumente(["--trocken", "--nur", "4,2", "--max-fragen", "5"]), cfg, mc, claude, pfade: p, log: stumm });
  assert.equal(r.prognosen, 2);
  assert.equal(mc.gesendet.prognosen.length, 0);
  assert.equal(mc.gesendet.kommentare.length, 0);
  assert.ok(claude.aufrufe.every((a) => a.model === "claude-sonnet-5-5"));
  const zeilen = readFileSync(p.prognosen, "utf8").trim().split("\n").map((z) => JSON.parse(z));
  assert.deepEqual(zeilen.map((z) => z.postId).sort(), [2, 4]);
  assert.ok(zeilen.every((z) => z.modell === "claude-sonnet-5-5" && z.status === "berechnet" && Array.isArray(z.begruendungen)));
});

test("--nur mit ungültiger Angabe wählt keine Frage; echter Lauf überspringt weiter Erledigtes", async () => {
  const leer = await lauf({ args: argumente(["--trocken", "--nur", "abc"]), cfg: ladeConfig({}), mc: fakeMetaculus(POSTS), claude: fakeClaude(), pfade: pfade(), log: stumm });
  assert.equal(leer.prognosen, 0);
  const mc = fakeMetaculus(POSTS);
  const r = await lauf({ args: argumente(["--nur", "4"]), cfg: ladeConfig({ METACULUS_TOKEN: "t" }), mc, claude: fakeClaude(), pfade: pfade(), log: stumm });
  assert.equal(r.prognosen, 0);
  assert.equal(mc.gesendet.prognosen.length, 0);
});

test("Modell ohne hinterlegten Preis: Abbruch vor jedem Aufruf", async () => {
  const claude = fakeClaude();
  await assert.rejects(
    lauf({ args: argumente(["--trocken"]), cfg: ladeConfig({ MODELL: "claude-unbekannt" }), mc: fakeMetaculus(POSTS), claude, pfade: pfade(), log: stumm }),
    /Kein Preis/,
  );
  assert.equal(claude.aufrufe.length, 0);
});

test("Stopp vor dem Lauf: kein Aufruf, kein Protokoll; Stopp vor der zweiten Frage beendet den Lauf", async () => {
  const claude = fakeClaude();
  const p = pfade();
  const r = await lauf({ args: argumente(["--max-fragen", "5"]), cfg: ladeConfig({ METACULUS_TOKEN: "t" }), mc: fakeMetaculus(POSTS), claude, pfade: p, log: stumm, stopp: async () => ({ halt: true, grund: "Test" }) });
  assert.equal(r.status, "stopp");
  assert.equal(claude.aufrufe.length, 0);
  let n = 0;
  const mc = fakeMetaculus(POSTS);
  const r2 = await lauf({ args: argumente(["--max-fragen", "5"]), cfg: ladeConfig({ METACULUS_TOKEN: "t" }), mc, claude: fakeClaude(), pfade: pfade(), log: stumm, stopp: async () => ({ halt: ++n > 1, grund: "Test" }) });
  assert.deepEqual([r2.status, r2.prognosen, mc.gesendet.prognosen.length], ["stopp", 1, 1]);
});

test("Protokoll enthält ohne PROTOKOLL_WERTE keine Prognosewerte und Begründungen", async () => {
  const p = pfade();
  await lauf({ args: argumente(["--trocken", "--max-fragen", "5"]), cfg: ladeConfig({}), mc: fakeMetaculus(POSTS), claude: fakeClaude(), pfade: p, log: stumm });
  const zeilen = readFileSync(p.prognosen, "utf8").trim().split("\n").map((z) => JSON.parse(z));
  assert.ok(zeilen.length >= 3);
  for (const z of zeilen) for (const feld of ["prognose", "einzeln", "begruendungen"]) assert.equal(z[feld], undefined, feld);
  const p2 = pfade();
  await lauf({ args: argumente(["--trocken", "--nur", "1"]), cfg: ladeConfig({ PROTOKOLL_WERTE: "ja" }), mc: fakeMetaculus(POSTS), claude: fakeClaude(), pfade: p2, log: stumm });
  assert.notEqual(JSON.parse(readFileSync(p2.prognosen, "utf8").trim()).prognose, undefined);
});

test("Budget 20 USD Standard; Reserve je Modell (Sonnet 0,60, Opus 1,20)", async () => {
  assert.equal(ladeConfig({}).budgetUsdMonat, 20);
  const p = pfade();
  writeFileSync(p.kosten, JSON.stringify({ monat: monatVon(), usd: 19.3 }) + "\n");
  const sonnet = await lauf({ args: argumente(["--nur", "1"]), cfg: ladeConfig({ METACULUS_TOKEN: "t", MODELL: "claude-sonnet-5-5" }), mc: fakeMetaculus(POSTS), claude: fakeClaude(), pfade: p, log: stumm });
  assert.equal(sonnet.prognosen, 1);
  const p2 = pfade();
  writeFileSync(p2.kosten, JSON.stringify({ monat: monatVon(), usd: 19.3 }) + "\n");
  const opus = await lauf({ args: argumente(["--nur", "1"]), cfg: ladeConfig({ METACULUS_TOKEN: "t" }), mc: fakeMetaculus(POSTS), claude: fakeClaude(), pfade: p2, log: stumm });
  assert.equal(opus.status, "budget");
});
