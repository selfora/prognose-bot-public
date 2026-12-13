// Mehrere unabhängige Prognosen zu einer zusammenfassen.

export function median(werte) {
  const s = werte.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) throw new Error("Keine Werte für den Median");
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function binaer(wahrscheinlichkeiten) {
  const m = median(wahrscheinlichkeiten);
  return Math.round(Math.min(0.99, Math.max(0.01, m)) * 1000) / 1000;
}

// laeufe: [{ "Option A": 0.2, ... }, ...] -> { "Option A": 0.21, ... } (Summe 1, jede Option mindestens 0,5 %)
export function mehrfachauswahl(laeufe, optionen) {
  const roh = optionen.map((o) => {
    const werte = laeufe.map((l) => Number(l[o])).filter(Number.isFinite);
    return werte.length ? werte.reduce((a, b) => a + b, 0) / werte.length : 0;
  });
  const summe = roh.reduce((a, b) => a + b, 0) || 1;
  let p = roh.map((x) => Math.max(0.005, x / summe));
  const s2 = p.reduce((a, b) => a + b, 0);
  p = p.map((x) => Math.round((x / s2) * 1e6) / 1e6);
  const rest = Math.round((1 - p.reduce((a, b) => a + b, 0)) * 1e6) / 1e6;
  const iMax = p.indexOf(Math.max(...p));
  p[iMax] = Math.round((p[iMax] + rest) * 1e6) / 1e6;
  return Object.fromEntries(optionen.map((o, i) => [o, p[i]]));
}

// laeufe: [[{ p, wert }, ...], ...] -> Median je Perzentil über die Läufe
export function perzentile(laeufe) {
  const nachP = new Map();
  for (const lauf of laeufe) {
    for (const { p, wert } of lauf) {
      if (!Number.isFinite(p) || !Number.isFinite(wert)) continue;
      const key = Math.round(p * 1000) / 1000;
      if (!nachP.has(key)) nachP.set(key, []);
      nachP.get(key).push(wert);
    }
  }
  const out = [...nachP.entries()].map(([p, werte]) => ({ p, wert: median(werte) })).sort((a, b) => a.p - b.p);
  for (let i = 1; i < out.length; i++) if (out[i].wert < out[i - 1].wert) out[i].wert = out[i - 1].wert;
  return out;
}
