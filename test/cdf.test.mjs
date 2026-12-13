import { test } from "node:test";
import assert from "node:assert/strict";
import { ortVonWert, roheCdf, standardisieren, pruefeCdf, cdfAusPerzentilen, maxMasseJeSchritt } from "../src/cdf.mjs";

const PZ = (werte) => [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95].map((p, i) => ({ p, wert: werte[i] }));
const basis = { min: 0, max: 100, zeroPoint: null, offenUnten: false, offenOben: false, punkte: 201 };

test("geschlossene Grenzen: gültige CDF von 0 bis 1", () => {
  const cdf = cdfAusPerzentilen(PZ([10, 15, 25, 32, 40, 45, 50, 58, 66, 78, 85]), basis);
  assert.equal(cdf.length, 201);
  assert.equal(cdf[0], 0);
  assert.equal(cdf[200], 1);
  assert.deepEqual(pruefeCdf(cdf, basis), []);
});

test("offene Grenzen: Mindestmasse außerhalb", () => {
  const f = { ...basis, offenUnten: true, offenOben: true };
  const cdf = cdfAusPerzentilen(PZ([-5, 0, 10, 20, 30, 40, 50, 60, 80, 105, 120]), f);
  assert.ok(cdf[0] >= 0.001);
  assert.ok(cdf[200] <= 0.999);
  assert.deepEqual(pruefeCdf(cdf, f), []);
});

test("Median landet ungefähr am richtigen Ort", () => {
  const cdf = cdfAusPerzentilen(PZ([10, 15, 25, 32, 40, 45, 50, 58, 66, 78, 85]), basis);
  // Wert 45 entspricht Index 90 (Ort 0,45)
  assert.ok(Math.abs(cdf[90] - 0.5) < 0.03, `CDF bei 45: ${cdf[90]}`);
});

test("logarithmische Skala: Grenzen auf 0 und 1, steigend", () => {
  const f = { min: 1, max: 1000, zeroPoint: 0 };
  assert.ok(Math.abs(ortVonWert(1, f)) < 1e-9);
  assert.ok(Math.abs(ortVonWert(1000, f) - 1) < 1e-9);
  assert.ok(ortVonWert(10, f) < ortVonWert(100, f));
  const cdf = cdfAusPerzentilen(PZ([2, 3, 5, 8, 12, 20, 30, 50, 90, 200, 400]), { ...f, offenUnten: false, offenOben: true, punkte: 201 });
  assert.deepEqual(pruefeCdf(cdf, { offenUnten: false, offenOben: true, punkte: 201 }), []);
});

test("sehr schmale Verteilung wird gekappt", () => {
  const cdf = cdfAusPerzentilen(PZ([50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50.1]), basis);
  const kappe = 0.2 * (200 / 200);
  for (let i = 1; i < cdf.length; i++) assert.ok(cdf[i] - cdf[i - 1] <= kappe + 1e-9);
  assert.deepEqual(pruefeCdf(cdf, basis), []);
});

test("diskrete Frage mit 12 Punkten", () => {
  const f = { min: -0.5, max: 10.5, zeroPoint: null, offenUnten: false, offenOben: false, punkte: 12 };
  const cdf = cdfAusPerzentilen(PZ([1, 2, 2, 3, 3, 4, 4, 5, 6, 7, 8]), f);
  assert.equal(cdf.length, 12);
  assert.deepEqual(pruefeCdf(cdf, f), []);
  assert.ok(maxMasseJeSchritt(12) > maxMasseJeSchritt(201));
});

test("Werte außerhalb geschlossener Grenzen bleiben gültig", () => {
  const cdf = cdfAusPerzentilen(PZ([-20, -10, 5, 20, 40, 60, 80, 95, 110, 130, 150]), basis);
  assert.deepEqual(pruefeCdf(cdf, basis), []);
});

test("zu wenige Perzentile werden abgelehnt", () => {
  assert.throws(() => roheCdf([{ p: 0.5, wert: 3 }], basis));
});

test("standardisieren hält die Endpunkte", () => {
  const roh = Array.from({ length: 201 }, (_, i) => i / 200);
  const cdf = standardisieren(roh, { offenUnten: false, offenOben: false });
  assert.equal(cdf[0], 0);
  assert.equal(cdf[200], 1);
});
