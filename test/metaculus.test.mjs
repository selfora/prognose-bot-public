import { test } from "node:test";
import assert from "node:assert/strict";
import { neuerClient, schonPrognostiziert, frageAusPost, nutzlast, API } from "../src/metaculus.mjs";

function fakeFetch(antworten) {
  const aufrufe = [];
  const fn = async (url, opt) => {
    aufrufe.push({ url: String(url), opt });
    const body = antworten.shift();
    return { ok: true, status: 200, text: async () => JSON.stringify(body ?? {}) };
  };
  return { fn, aufrufe };
}

test("offene Fragen: Parameter, Token und Filter", async () => {
  const { fn, aufrufe } = fakeFetch([{
    results: [
      { id: 1, question: { id: 11, status: "open", type: "binary", title: "A", scheduled_close_time: "x" } },
      { id: 2, question: { id: 12, status: "closed", type: "binary", title: "B" } },
      { id: 3, question: { id: 13, status: "open", type: "date", title: "C" } },
      { id: 4, group_of_questions: {} },
    ],
  }]);
  const mc = neuerClient({ token: "tok", fetchFn: fn });
  const fragen = await mc.offeneFragen("minibench");
  assert.deepEqual(fragen.map((f) => f.postId), [1]);
  const u = new URL(aufrufe[0].url);
  assert.equal(u.origin + u.pathname, `${API}/posts/`);
  assert.equal(u.searchParams.get("tournaments"), "minibench");
  assert.equal(u.searchParams.get("statuses"), "open");
  assert.equal(aufrufe[0].opt.headers.Authorization, "Token tok");
});

test("Prognose und Kommentar: Format der Anfragen", async () => {
  const { fn, aufrufe } = fakeFetch([{}, {}]);
  const mc = neuerClient({ token: "tok", fetchFn: fn });
  await mc.prognoseSenden(11, nutzlast("binary", 0.3));
  await mc.kommentarSenden(1, "Begründung");
  assert.equal(aufrufe[0].url, `${API}/questions/forecast/`);
  assert.deepEqual(JSON.parse(aufrufe[0].opt.body), [{ question: 11, source: "api", probability_yes: 0.3, probability_yes_per_category: null, continuous_cdf: null }]);
  const k = JSON.parse(aufrufe[1].opt.body);
  assert.equal(k.on_post, 1);
  assert.equal(k.is_private, true);
  assert.equal(k.included_forecast, true);
});

test("HTTP-Fehler wird gemeldet", async () => {
  const mc = neuerClient({ fetchFn: async () => ({ ok: false, status: 403, text: async () => "Forbidden" }) });
  await assert.rejects(mc.post(5), /HTTP 403/);
});

test("Frage aus Post: diskrete Punktzahl, Grenzen, schon prognostiziert", () => {
  const post = { id: 9, question: { id: 99, type: "discrete", title: "T", scaling: { range_min: -0.5, range_max: 10.5, zero_point: null, inbound_outcome_count: 11 }, open_lower_bound: false, open_upper_bound: true, my_forecasts: { latest: { forecast_values: [0.1] } } } };
  const f = frageAusPost(post);
  assert.equal(f.punkte, 12);
  assert.equal(f.offenOben, true);
  assert.equal(schonPrognostiziert(post), true);
  assert.equal(schonPrognostiziert({ question: { my_forecasts: { latest: null } } }), false);
  assert.deepEqual(nutzlast("multiple_choice", { A: 1 }).probability_yes_per_category, { A: 1 });
  assert.deepEqual(nutzlast("numeric", [0, 1]).continuous_cdf, [0, 1]);
});
