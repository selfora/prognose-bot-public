import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kostenAusUsage, monatsSumme, buche, genugBudget, monatVon } from "../src/budget.mjs";

test("Kosten aus usage: Tokens und Websuchen", () => {
  const usd = kostenAusUsage(
    { input_tokens: 30000, output_tokens: 2000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 4 } },
    "claude-opus-5-5",
  );
  // 30000*4/1e6 + 2000*20/1e6 + 4*0.01 = 0.12 + 0.04 + 0.04
  assert.equal(usd, 0.2);
});

test("unbekanntes Modell ist ein Fehler, keine stillen 0 USD", () => {
  assert.throws(() => kostenAusUsage({ input_tokens: 1 }, "unbekannt"));
});

test("Monatssumme zählt nur den Monat, beschädigte Zeilen vorsichtig", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-"));
  const pfad = join(dir, "kosten.jsonl");
  writeFileSync(pfad, [
    JSON.stringify({ monat: "2026-12", usd: 0.5 }),
    JSON.stringify({ monat: "2026-11", usd: 9 }),
    "kaputt",
    "",
  ].join("\n"));
  assert.equal(monatsSumme(pfad, "2026-12"), 1.5);
  buche(pfad, { monat: "2026-12", usd: 0.25 });
  assert.equal(monatsSumme(pfad, "2026-12"), 1.75);
  assert.equal(monatsSumme(join(dir, "fehlt.jsonl"), "2026-12"), 0);
});

test("Budgetprüfung mit Reserve", () => {
  assert.equal(genugBudget({ budget: 5, bisher: 3.7, reserve: 1.2 }), true);
  assert.equal(genugBudget({ budget: 5, bisher: 3.9, reserve: 1.2 }), false);
  assert.match(monatVon(new Date("2026-12-11T10:00:00Z")), /^2026-12$/);
});
