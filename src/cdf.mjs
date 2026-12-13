// Numerische und diskrete Fragen: aus Perzentilen eine Metaculus-konforme CDF bauen.
// Regeln nach der Metaculus-API-Dokumentation („CDF generation details“), eigene Umsetzung:
// - keine Masse außerhalb geschlossener Grenzen, Mindestmasse außerhalb offener Grenzen;
// - Anstieg je Schritt mindestens 0,01 / (Punkte - 1);
// - Masse je Schritt höchstens 0,2 x 200 / (Punkte - 1) (mit 5 % Sicherheitsabstand).

export function ortVonWert(wert, { min, max, zeroPoint }) {
  if (zeroPoint === null || zeroPoint === undefined) return (wert - min) / (max - min);
  const r = (max - zeroPoint) / (min - zeroPoint);
  const w = wert === zeroPoint ? wert + 1e-10 : wert;
  return (Math.log((w - min) * (r - 1) + (max - min)) - Math.log(max - min)) / Math.log(r);
}

// perzentile: [{ p: 0.1, wert: 12 }, ...]; liefert die rohe CDF an den Stützstellen 0..1.
export function roheCdf(perzentile, frage) {
  const punkte = frage.punkte;
  const pts = perzentile
    .filter((x) => Number.isFinite(x.p) && Number.isFinite(x.wert) && x.p > 0 && x.p < 1)
    .map((x) => ({ p: x.p, ort: ortVonWert(x.wert, frage) }))
    .filter((x) => Number.isFinite(x.ort))
    .sort((a, b) => a.p - b.p);
  if (pts.length < 2) throw new Error("Zu wenige gültige Perzentile");
  // Orte streng steigend machen (gleiche Werte bei verschiedenen Perzentilen leicht auseinanderziehen)
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].ort <= pts[i - 1].ort) pts[i].ort = pts[i - 1].ort + 1e-6;
  }
  const n = pts.length;
  const steigungUnten = (pts[1].p - pts[0].p) / (pts[1].ort - pts[0].ort);
  const steigungOben = (pts[n - 1].p - pts[n - 2].p) / (pts[n - 1].ort - pts[n - 2].ort);
  const cdf = [];
  for (let i = 0; i < punkte; i++) {
    const x = i / (punkte - 1);
    let f;
    if (x <= pts[0].ort) f = pts[0].p - steigungUnten * (pts[0].ort - x);
    else if (x >= pts[n - 1].ort) f = pts[n - 1].p + steigungOben * (x - pts[n - 1].ort);
    else {
      let j = 1;
      while (pts[j].ort < x) j++;
      const a = pts[j - 1], b = pts[j];
      f = a.p + ((b.p - a.p) * (x - a.ort)) / (b.ort - a.ort);
    }
    cdf.push(Math.min(1, Math.max(0, f)));
  }
  for (let i = 1; i < cdf.length; i++) if (cdf[i] < cdf[i - 1]) cdf[i] = cdf[i - 1];
  return cdf;
}

export function maxMasseJeSchritt(punkte) {
  return 0.2 * (200 / (punkte - 1)) * 0.95;
}

export function standardisieren(rohe, { offenUnten, offenOben }) {
  const n = rohe.length;
  const unten = offenUnten ? 0 : rohe[0];
  const oben = offenOben ? 1 : rohe[n - 1];
  const spanne = oben - unten > 1e-9 ? oben - unten : 1;
  const a = offenUnten && offenOben ? 0.988 : offenUnten || offenOben ? 0.989 : 0.99;
  const c = offenUnten ? 0.001 : 0;
  let cdf = rohe.map((f, i) => {
    const r = Math.min(1, Math.max(0, (f - unten) / spanne));
    return a * r + 0.01 * (i / (n - 1)) + c;
  });

  // Masse je Schritt begrenzen: Innenmasse skalieren, bis die gekappte Summe wieder stimmt.
  const kappe = maxMasseJeSchritt(n);
  const anfang = cdf[0], ende = cdf[n - 1];
  const masse = [];
  for (let i = 1; i < n; i++) masse.push(cdf[i] - cdf[i - 1]);
  const ziel = ende - anfang;
  const gekappt = (s) => masse.reduce((acc, m) => acc + Math.min(kappe, s * m), 0);
  if (masse.some((m) => m > kappe)) {
    let lo = 1, hi = 1;
    while (gekappt(hi) < ziel && hi < 1e6) hi *= 1.2;
    for (let k = 0; k < 200 && hi - lo > 1e-9; k++) {
      const mitte = (lo + hi) / 2;
      if (gekappt(mitte) < ziel) lo = mitte; else hi = mitte;
    }
    const neu = masse.map((m) => Math.min(kappe, hi * m));
    const summe = neu.reduce((x, y) => x + y, 0);
    cdf = [anfang];
    for (const m of neu) cdf.push(cdf[cdf.length - 1] + (m * ziel) / summe);
  }
  return cdf.map((v) => Math.round(v * 1e10) / 1e10);
}

export function pruefeCdf(cdf, { offenUnten, offenOben, punkte }) {
  const fehler = [];
  if (cdf.length !== punkte) fehler.push(`Länge ${cdf.length} statt ${punkte}`);
  const minSchritt = 0.01 / (punkte - 1) - 1e-9;
  const kappe = 0.2 * (200 / (punkte - 1)) + 1e-9;
  for (let i = 1; i < cdf.length; i++) {
    const d = cdf[i] - cdf[i - 1];
    if (d < minSchritt) { fehler.push(`Schritt ${i} zu klein (${d})`); break; }
    if (d > kappe) { fehler.push(`Schritt ${i} zu groß (${d})`); break; }
  }
  if (!offenUnten && Math.abs(cdf[0]) > 1e-9) fehler.push("geschlossene Untergrenze: CDF beginnt nicht bei 0");
  if (offenUnten && cdf[0] < 0.001 - 1e-9) fehler.push("offene Untergrenze: zu wenig Masse unterhalb");
  if (!offenOben && Math.abs(cdf[cdf.length - 1] - 1) > 1e-9) fehler.push("geschlossene Obergrenze: CDF endet nicht bei 1");
  if (offenOben && cdf[cdf.length - 1] > 0.999 + 1e-9) fehler.push("offene Obergrenze: zu wenig Masse oberhalb");
  return fehler;
}

export function cdfAusPerzentilen(perzentile, frage) {
  const cdf = standardisieren(roheCdf(perzentile, frage), frage);
  const fehler = pruefeCdf(cdf, frage);
  if (fehler.length) throw new Error(`CDF ungültig: ${fehler.join("; ")}`);
  return cdf;
}
