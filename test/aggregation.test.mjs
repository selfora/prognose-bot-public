import { test } from "node:test";
import assert from "node:assert/strict";
import { median, binaer, mehrfachauswahl, perzentile } from "../src/aggregation.mjs";

test("Median gerade und ungerade", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.throws(() => median([]));
});

test("binär: Median, auf 1 bis 99 % begrenzt", () => {
  assert.equal(binaer([0.2, 0.3, 0.9]), 0.3);
  assert.equal(binaer([0, 0, 0.001]), 0.01);
  assert.equal(binaer([1, 1, 1]), 0.99);
});

test("Mehrfachauswahl: Summe 1, jede Option mindestens 0,5 %", () => {
  const p = mehrfachauswahl([{ A: 0.7, B: 0.3, C: 0 }, { A: 0.5, B: 0.5, C: 0 }], ["A", "B", "C"]);
  const summe = Object.values(p).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(summe - 1) < 1e-9, `Summe ${summe}`);
  assert.ok(p.C >= 0.0049);
  assert.ok(p.A > p.B);
});

test("Perzentile: Median je Perzentil, monoton", () => {
  const out = perzentile([
    [{ p: 0.1, wert: 1 }, { p: 0.5, wert: 5 }, { p: 0.9, wert: 9 }],
    [{ p: 0.1, wert: 3 }, { p: 0.5, wert: 4 }, { p: 0.9, wert: 11 }],
    [{ p: 0.1, wert: 2 }, { p: 0.5, wert: 6 }, { p: 0.9, wert: 10 }],
  ]);
  assert.deepEqual(out.map((x) => x.wert), [2, 5, 10]);
});
