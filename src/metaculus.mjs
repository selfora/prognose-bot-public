// Metaculus-API: offene Turnierfragen lesen, Prognose und privaten Pflichtkommentar abgeben.
// Endpunkte nach der öffentlichen API (https://www.metaculus.com/api/), eigene Umsetzung.

export const API = "https://www.metaculus.com/api";
export const TYPEN = ["binary", "multiple_choice", "numeric", "discrete"];

export function neuerClient({ token = "", fetchFn = fetch } = {}) {
  const kopf = { "User-Agent": "selfora-prognose-bot/0.1", Accept: "application/json" };
  if (token) kopf.Authorization = `Token ${token}`;

  async function anfrage(pfad, { methode = "GET", body } = {}) {
    const res = await fetchFn(`${API}${pfad}`, {
      method: methode,
      headers: body ? { ...kopf, "Content-Type": "application/json" } : kopf,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Metaculus ${methode} ${pfad}: HTTP ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  }

  return {
    async offeneFragen(turnier, { limit = 50 } = {}) {
      const q = new URLSearchParams({
        tournaments: String(turnier),
        statuses: "open",
        forecast_type: TYPEN.join(","),
        include_description: "true",
        order_by: "-open_time",
        limit: String(limit),
      });
      const daten = await anfrage(`/posts/?${q}`);
      const fragen = [];
      for (const post of daten?.results || []) {
        const frage = post.question;
        if (!frage || frage.status !== "open" || !TYPEN.includes(frage.type)) continue;
        fragen.push({ postId: post.id, frageId: frage.id, titel: frage.title, typ: frage.type, schliesst: frage.scheduled_close_time });
      }
      return fragen;
    },
    async post(postId) {
      return anfrage(`/posts/${postId}/`);
    },
    async prognoseSenden(frageId, nutzlast) {
      return anfrage("/questions/forecast/", { methode: "POST", body: [{ question: frageId, source: "api", ...nutzlast }] });
    },
    async kommentarSenden(postId, text) {
      return anfrage("/comments/create/", {
        methode: "POST",
        body: { text, parent: null, included_forecast: true, is_private: true, on_post: postId },
      });
    },
  };
}

export function schonPrognostiziert(post) {
  return post?.question?.my_forecasts?.latest?.forecast_values != null;
}

// Nur die Felder, die der Bot für Prompt und Prognose braucht.
export function frageAusPost(post) {
  const q = post.question;
  const s = q.scaling || {};
  return {
    postId: post.id,
    frageId: q.id,
    typ: q.type,
    titel: q.title,
    beschreibung: q.description || "",
    aufloesung: q.resolution_criteria || "",
    kleingedrucktes: q.fine_print || "",
    einheit: q.unit || "",
    optionen: q.options || [],
    schliesst: q.scheduled_close_time,
    loestAuf: q.scheduled_resolve_time,
    min: s.range_min,
    max: s.range_max,
    zeroPoint: s.zero_point ?? null,
    offenUnten: Boolean(q.open_lower_bound),
    offenOben: Boolean(q.open_upper_bound),
    punkte: q.type === "discrete" ? (s.inbound_outcome_count ?? 200) + 1 : 201,
  };
}

export function nutzlast(typ, prognose) {
  if (typ === "binary") return { probability_yes: prognose, probability_yes_per_category: null, continuous_cdf: null };
  if (typ === "multiple_choice") return { probability_yes: null, probability_yes_per_category: prognose, continuous_cdf: null };
  return { probability_yes: null, probability_yes_per_category: null, continuous_cdf: prognose };
}
