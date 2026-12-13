// Prompts und Antwortschemata. Englisch, weil Fragen und Quellen englisch sind.

export const SYSTEM = `You are a careful, calibrated forecaster competing in a forecasting tournament scored by proper scoring rules.
Principles:
- Read the resolution criteria and fine print exactly; they decide the outcome, not the title.
- Do not assume the question has already resolved unless the research shows it clearly.
- Start from base rates and the status quo, then adjust for specific evidence; the world changes slowly more often than not.
- Mind the time left until the question closes and resolves.
- Avoid overconfidence: extreme probabilities are justified only by strong evidence.
- Be concise and concrete in your reasoning.`;

function heute() {
  return new Date().toISOString().slice(0, 10);
}

export function frageText(f) {
  const teile = [
    `Question: ${f.titel}`,
    `Type: ${f.typ}`,
    f.typ === "multiple_choice" ? `Options (exact labels): ${JSON.stringify(f.optionen)}` : "",
    f.typ === "numeric" || f.typ === "discrete"
      ? `Range: ${f.min} to ${f.max}${f.einheit ? ` (unit: ${f.einheit})` : ""}. ` +
        `${f.offenUnten ? "Values below the lower bound are possible." : `The outcome cannot be lower than ${f.min}.`} ` +
        `${f.offenOben ? "Values above the upper bound are possible." : `The outcome cannot be higher than ${f.max}.`}`
      : "",
    `Background: ${f.beschreibung}`,
    `Resolution criteria: ${f.aufloesung}`,
    `Fine print: ${f.kleingedrucktes}`,
    `Question closes: ${f.schliesst}. Scheduled resolution: ${f.loestAuf}. Today: ${heute()}.`,
  ];
  return teile.filter(Boolean).join("\n\n");
}

export function rechercheAuftrag(f) {
  return `${frageText(f)}

Task: Research this question with web search. Find the most recent and most relevant facts: current status, latest numbers, scheduled events and dates, expert or market expectations, and historical base rates for similar situations.
Do NOT give a forecast. Write a factual research brief of at most 400 words with dates and sources (domain names are enough).`;
}

export function prognoseAuftrag(f, recherche) {
  const format = {
    binary: "Give the probability (0 to 1) that the question resolves Yes.",
    multiple_choice: "Give a probability (0 to 1) for every option, using the exact option labels; they must sum to 1.",
    numeric: "Give your distribution as values for the percentiles 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95 (strictly increasing values, in the question's unit).",
    discrete: "Give your distribution as values for the percentiles 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95 (non-decreasing values, in the question's unit).",
  }[f.typ];
  return `${frageText(f)}

Research brief (from a research assistant, may be incomplete):
${recherche || "(no research available)"}

Think it through, then answer. ${format}
Keep the rationale under 150 words.`;
}

const PERZENTILE = [5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95];

export function schema(f) {
  if (f.typ === "binary") {
    return {
      type: "object",
      properties: { rationale: { type: "string" }, probability: { type: "number" } },
      required: ["rationale", "probability"],
      additionalProperties: false,
    };
  }
  if (f.typ === "multiple_choice") {
    return {
      type: "object",
      properties: {
        rationale: { type: "string" },
        probabilities: {
          type: "array",
          items: {
            type: "object",
            properties: { option: { type: "string" }, probability: { type: "number" } },
            required: ["option", "probability"],
            additionalProperties: false,
          },
        },
      },
      required: ["rationale", "probabilities"],
      additionalProperties: false,
    };
  }
  const props = Object.fromEntries(PERZENTILE.map((p) => [`p${p}`, { type: "number" }]));
  return {
    type: "object",
    properties: {
      rationale: { type: "string" },
      percentiles: { type: "object", properties: props, required: Object.keys(props), additionalProperties: false },
    },
    required: ["rationale", "percentiles"],
    additionalProperties: false,
  };
}

// Antwort des Modells in das interne Format übersetzen und prüfen.
export function auswerten(f, daten) {
  if (!daten || typeof daten.rationale !== "string") throw new Error("Antwort ohne Begründung");
  if (f.typ === "binary") {
    const p = Number(daten.probability);
    if (!(p >= 0 && p <= 1)) throw new Error(`Ungültige Wahrscheinlichkeit ${daten.probability}`);
    return { wert: p, begruendung: daten.rationale };
  }
  if (f.typ === "multiple_choice") {
    const map = {};
    for (const e of daten.probabilities || []) if (f.optionen.includes(e.option)) map[e.option] = Number(e.probability);
    const fehlend = f.optionen.filter((o) => !Number.isFinite(map[o]));
    if (fehlend.length) throw new Error(`Optionen fehlen: ${fehlend.join(", ")}`);
    return { wert: map, begruendung: daten.rationale };
  }
  const pz = PERZENTILE.map((p) => ({ p: p / 100, wert: Number(daten.percentiles?.[`p${p}`]) }));
  if (pz.some((x) => !Number.isFinite(x.wert))) throw new Error("Perzentile unvollständig");
  return { wert: pz, begruendung: daten.rationale };
}
