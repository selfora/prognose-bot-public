import { test } from "node:test";
import assert from "node:assert/strict";
import { uebertrag, pruefeInhalt } from "../werkzeuge/oeffentlich-export.mjs";

test("Übertrag: eine Summenzeile je Monat, ohne Frage-IDs", () => {
  const text = [
    { monat: "2026-11", usd: 1 }, { monat: "2026-12", usd: 0.25, postId: 7 }, { monat: "2026-12", usd: 0.5, postId: 8 },
  ].map((x) => JSON.stringify(x)).join("\n");
  const z = uebertrag(text).map((x) => JSON.parse(x));
  assert.deepEqual(z.map((x) => [x.monat, x.usd, x.postId]), [["2026-11", 1, null], ["2026-12", 0.75, null]]);
});

test("Prüfung erkennt Zugangsdaten und Prognosefelder im Protokoll", () => {
  // Attrappen erst zur Laufzeit zusammensetzen, damit diese Datei selbst kein Schlüsselmuster enthält.
  const anthropic = ["sk", "ant", "api03", "abcdefghijklmnop"].join("-");
  const pat = ["github", "pat", "11ABCDEFGHIJKLMNOPQRSTUV"].join("_");
  assert.equal(pruefeInhalt("src/a.mjs", `const k = '${anthropic}';`).length, 1);
  assert.equal(pruefeInhalt("src/a.mjs", pat).length, 1);
  assert.equal(pruefeInhalt("protokoll/prognosen.jsonl", '{"postId":1,"prognose":0.4}').length, 1);
  assert.equal(pruefeInhalt("protokoll/prognosen.jsonl", '{"postId":1,"status":"abgegeben"}').length, 0);
  assert.equal(pruefeInhalt("src/main.mjs", 'const { prognose, einzeln } = eintrag; // "prognose": nur im Code'.replace('"prognose":', "prognose")).length, 0);
});
