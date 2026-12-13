// Erzeugt den Inhalt für das öffentliche Repository: aktueller Stand (HEAD) ohne Git-Historie, ohne Prognosewerte.
// Schreibt nichts nach GitHub. Ablauf und Prüfliste: docs/VEROEFFENTLICHUNG.md.
//
//   node werkzeuge/oeffentlich-export.mjs <leerer Zielordner> [--lizenz MIT|Apache-2.0]
//
// - Übernimmt nur Dateien, die Git verfolgt (HEAD), außer protokoll/*.
// - protokoll/kosten.jsonl beginnt mit je einer Übertragszeile je Monat (Summe der bisherigen Kosten, ohne Frage-IDs),
//   damit die Kostenbremse im neuen Repository nicht bei 0 beginnt. protokoll/prognosen.jsonl beginnt leer.
// - Prüft das Ergebnis: keine Zugangsdatenmuster, keine Prognosefelder, keine Protokollwerte. Exit 1 bei Befund.
// - Ohne --lizenz kein Export: Die Lizenzwahl trifft der Betreiber.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => execFileSync("git", args, { cwd: WURZEL, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });

export const MUSTER = [
  /sk-ant-[A-Za-z0-9_-]{10,}/, /gh[pousr]_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /AKIA[0-9A-Z]{16}/, /xox[baprs]-[A-Za-z0-9-]{10,}/,
];
export const PROGNOSEFELDER = /"(prognose|einzeln|begruendungen|probability_yes|continuous_cdf)"\s*:/;

export function uebertrag(kostenText) {
  const summen = new Map();
  for (const zeile of kostenText.split("\n")) {
    if (!zeile.trim()) continue;
    const e = JSON.parse(zeile);
    summen.set(e.monat, (summen.get(e.monat) || 0) + (Number(e.usd) || 0));
  }
  return [...summen].map(([monat, usd]) =>
    JSON.stringify({ zeit: new Date().toISOString(), monat, postId: null, schritt: "uebertrag", modell: null, usd: Math.round(usd * 1e6) / 1e6, hinweis: "Summe aus dem privaten Vorgänger-Repository" }),
  );
}

export function pruefeInhalt(pfad, text) {
  const befunde = [];
  for (const m of MUSTER) if (m.test(text)) befunde.push(`${pfad}: Zugangsdatenmuster ${m}`);
  if (pfad.startsWith("protokoll/") && PROGNOSEFELDER.test(text)) befunde.push(`${pfad}: Prognosefelder im Protokoll`);
  return befunde;
}

function lizenzText(lizenz, jahr) {
  if (lizenz === "MIT") {
    return `MIT License\n\nCopyright (c) ${jahr} Selfora\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n`;
  }
  if (lizenz === "Apache-2.0") {
    return `Copyright ${jahr} Selfora\n\nLicensed under the Apache License, Version 2.0 (the "License");\nyou may not use this file except in compliance with the License.\nYou may obtain a copy of the License at\n\n    http://www.apache.org/licenses/LICENSE-2.0\n\nUnless required by applicable law or agreed to in writing, software\ndistributed under the License is distributed on an "AS IS" BASIS,\nWITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.\nSee the License for the specific language governing permissions and\nlimitations under the License.\n`;
  }
  throw new Error(`Lizenz „${lizenz}“ nicht vorgesehen (MIT oder Apache-2.0)`);
}

export function exportieren(ziel, { lizenz, jahr = new Date().getFullYear() }) {
  if (!lizenz) throw new Error("--lizenz fehlt: Die Lizenzwahl trifft der Betreiber (MIT oder Apache-2.0).");
  if (existsSync(ziel) && readdirSync(ziel).length) throw new Error(`Zielordner ist nicht leer: ${ziel}`);
  const befunde = [];
  const dateien = git("ls-tree", "-r", "--name-only", "HEAD").split("\n").filter(Boolean).filter((p) => !p.startsWith("protokoll/"));
  for (const p of dateien) {
    const inhalt = git("show", `HEAD:${p}`);
    befunde.push(...pruefeInhalt(p, inhalt));
    mkdirSync(dirname(join(ziel, p)), { recursive: true });
    writeFileSync(join(ziel, p), inhalt);
  }
  mkdirSync(join(ziel, "protokoll"), { recursive: true });
  const kosten = uebertrag(git("show", "HEAD:protokoll/kosten.jsonl")).join("\n") + "\n";
  befunde.push(...pruefeInhalt("protokoll/kosten.jsonl", kosten));
  writeFileSync(join(ziel, "protokoll", "kosten.jsonl"), kosten);
  writeFileSync(join(ziel, "protokoll", "prognosen.jsonl"), "");
  writeFileSync(join(ziel, "LICENSE"), lizenzText(lizenz, jahr));
  return { dateien: dateien.length + 3, befunde, kosten };
}

const istEinstieg = process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (istEinstieg) {
  const args = process.argv.slice(2);
  const ziel = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--lizenz");
  const lizenz = args.includes("--lizenz") ? args[args.indexOf("--lizenz") + 1] : undefined;
  try {
    if (!ziel) throw new Error("Zielordner fehlt");
    const r = exportieren(resolve(ziel), { lizenz });
    console.log(`Export: ${r.dateien} Dateien nach ${resolve(ziel)}. Kostenübertrag:\n${r.kosten.trim()}`);
    if (r.befunde.length) {
      console.error(`Befunde (${r.befunde.length}):\n${r.befunde.join("\n")}`);
      process.exitCode = 1;
    } else console.log("Prüfung: keine Zugangsdatenmuster, keine Prognosewerte.");
  } catch (err) {
    console.error(`Abbruch: ${err.message}`);
    process.exitCode = 1;
  }
}
