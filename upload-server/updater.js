// ── Automatisch bijwerken via GitHub Releases ───────────────────────────────
// De server kijkt eens per dag of er op GitHub een nieuwere versie staat (tag "server-vX.Y.Z" met de
// bestanden IsoldeServer.exe en IsoldeServer.exe.sig). Een update wordt alleen geïnstalleerd als de
// handtekening klopt met de publieke sleutel in update-sleutel.js. De bijbehorende privésleutel staat
// alleen op de computer waar de releases worden gemaakt, dus ook iemand die het GitHub-account zou
// overnemen kan geen eigen programma op de NUC laten draaien.
//
// Installeren: nieuwe exe naast de oude downloaden, controleren, omwisselen, de nieuwe starten en
// wachten tot die via /health de nieuwe versie meldt. Lukt dat niet binnen een minuut, dan gaat de oude
// versie terug en wordt deze versie voortaan overgeslagen.

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { spawn } from "child_process";
import { UPDATE_SLEUTEL } from "./update-sleutel.js";

export const REPO = "jarmodb/gewoon-bij-isolde-boekhouding";
export const TAG_PREFIX = "server-v";
export const EXE_NAAM = "IsoldeServer.exe";
const UA = "IsoldeServer-updater";
const MAX_GROOTTE = 400 * 1024 * 1024;

// ── Hulpfuncties (los te testen) ─────────────────────────────────────────────
export function versieDelen(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? "").trim());
  return m ? m.slice(1).map(Number) : null;
}

// true als a nieuwer is dan b
export function isNieuwer(a, b) {
  const x = versieDelen(a), y = versieDelen(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// Wat er ondertekend wordt: versie + SHA-256 van de exe. Zo kan een oude (echte) exe niet als
// "nieuwe versie" opnieuw worden aangeboden.
export const handtekeningTekst = (versie, sha256) => `IsoldeServer-update|${versie}|${sha256}`;

export function kloptHandtekening(versie, sha256, handtekeningB64, publiekeSleutel = UPDATE_SLEUTEL) {
  try {
    const sig = Buffer.from(String(handtekeningB64 || "").trim(), "base64");
    if (sig.length !== 64) return false;
    return crypto.verify(null, Buffer.from(handtekeningTekst(versie, sha256)), publiekeSleutel, sig);
  } catch {
    return false;
  }
}

// Kies de nieuwste bruikbare release die nieuwer is dan de huidige versie
export function kiesRelease(releases, huidige, overslaan = []) {
  let beste = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    if (!r || r.draft || r.prerelease || typeof r.tag_name !== "string" || !r.tag_name.startsWith(TAG_PREFIX)) continue;
    const versie = r.tag_name.slice(TAG_PREFIX.length);
    if (!versieDelen(versie) || !isNieuwer(versie, huidige) || overslaan.includes(versie)) continue;
    const exe = (r.assets || []).find(a => a.name === EXE_NAAM);
    const sig = (r.assets || []).find(a => a.name === EXE_NAAM + ".sig");
    if (!exe || !sig) continue;
    if (!beste || isNieuwer(versie, beste.versie)) {
      beste = { versie, exeUrl: exe.browser_download_url, sigUrl: sig.browser_download_url, grootte: exe.size };
    }
  }
  return beste;
}

async function downloadNaarBestand(url, doel) {
  const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(20 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error(`Download mislukt (HTTP ${res.status})`);
  const hash = crypto.createHash("sha256");
  let grootte = 0;
  const teller = new Transform({
    transform(stuk, _enc, klaar) {
      grootte += stuk.length;
      if (grootte > MAX_GROOTTE) return klaar(new Error("Download is onverwacht groot"));
      hash.update(stuk);
      klaar(null, stuk);
    },
  });
  await pipeline(Readable.fromWeb(res.body), teller, fs.createWriteStream(doel));
  return hash.digest("hex");
}

const wacht = (ms) => new Promise(r => setTimeout(r, ms));

// ── De updater zelf ──────────────────────────────────────────────────────────
// opties:
//   huidigeVersie, baseDir, exePad, poort
//   stopServer: async () => void   (luisteren stoppen zodat de nieuwe versie de poort krijgt)
//   apiUrl: optioneel andere bron (alleen voor testen; de handtekening blijft verplicht)
export function maakUpdater({ huidigeVersie, baseDir, exePad, poort, stopServer, apiUrl }) {
  const releasesUrl = apiUrl || `https://api.github.com/repos/${REPO}/releases?per_page=20`;
  const overslaanPad = path.join(baseDir, "update-overgeslagen.json");
  const nieuwPad = exePad.replace(/\.exe$/i, ".nieuw.exe");
  const oudPad = exePad.replace(/\.exe$/i, ".old.exe");
  const misluktPad = exePad.replace(/\.exe$/i, ".mislukt.exe");
  let bezig = false;

  const leesOverslaan = () => {
    try { const l = JSON.parse(fs.readFileSync(overslaanPad, "utf8")); return Array.isArray(l) ? l.map(String) : []; }
    catch { return []; }
  };
  const voegOverslaanToe = (versie) => {
    try { fs.writeFileSync(overslaanPad, JSON.stringify([...new Set([...leesOverslaan(), versie])])); }
    catch (e) { console.warn("Kon overgeslagen versie niet opslaan:", e.message); }
  };
  const weg = (p) => { try { fs.unlinkSync(p); } catch { /* bestaat niet of in gebruik */ } };

  // Restanten van een vorige update opruimen (de oude exe kan nog heel even in gebruik zijn)
  function ruimOp() {
    weg(nieuwPad);
    weg(oudPad);
    setTimeout(() => { weg(oudPad); weg(misluktPad); }, 60000).unref();
  }

  function startExe() {
    const kind = spawn(exePad, ["--na-update"], { cwd: baseDir, detached: true, stdio: "ignore", windowsHide: true });
    kind.on("error", (e) => console.error("Starten van", exePad, "mislukt:", e.message));
    kind.unref();
    return kind;
  }

  async function draaitVersie(versie, ms) {
    const tot = Date.now() + ms;
    while (Date.now() < tot) {
      try {
        const r = await fetch(`http://127.0.0.1:${poort}/health`, { signal: AbortSignal.timeout(4000) });
        const j = await r.json();
        if (j && j.version === versie) return true;
      } catch { /* nog niet gestart */ }
      await wacht(1500);
    }
    return false;
  }

  // Nieuwe exe staat klaar en is gecontroleerd: omwisselen en herstarten
  async function installeer(versie) {
    weg(oudPad);
    fs.renameSync(exePad, oudPad);              // een draaiende exe mag op Windows wel hernoemd worden
    try { fs.renameSync(nieuwPad, exePad); }
    catch (e) { fs.renameSync(oudPad, exePad); throw e; }

    console.log(`Update ${huidigeVersie} -> ${versie}: server stoppen en nieuwe versie starten...`);
    await stopServer();
    const kind = startExe();

    if (await draaitVersie(versie, 60000)) {
      console.log(`Update naar ${versie} gelukt. Deze (oude) versie stopt nu.`);
      process.exit(0);
    }

    // Terugdraaien
    console.error(`Versie ${versie} start niet goed. Terug naar ${huidigeVersie}; deze versie wordt voortaan overgeslagen.`);
    voegOverslaanToe(versie);
    try { kind.kill(); } catch { /* al gestopt */ }
    await wacht(3000);
    weg(misluktPad);
    try { fs.renameSync(exePad, misluktPad); } catch (e) { console.error("Mislukte versie wegzetten lukte niet:", e.message); }
    try { fs.renameSync(oudPad, exePad); } catch (e) { console.error("Oude versie terugzetten lukte niet:", e.message); }
    startExe();
    process.exit(0);
  }

  async function controleer() {
    if (bezig) return;
    bezig = true;
    try {
      const res = await fetch(releasesUrl, {
        headers: { "User-Agent": UA, Accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`GitHub antwoordde met HTTP ${res.status}`);
      const keuze = kiesRelease(await res.json(), huidigeVersie, leesOverslaan());
      if (!keuze) { console.log(`Update-controle: ${huidigeVersie} is de nieuwste versie.`); return; }
      if (keuze.grootte && keuze.grootte > MAX_GROOTTE) throw new Error("Release is onverwacht groot");

      console.log(`Nieuwe versie ${keuze.versie} gevonden, downloaden...`);
      const sigRes = await fetch(keuze.sigUrl, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(60000) });
      if (!sigRes.ok) throw new Error(`Handtekening downloaden mislukt (HTTP ${sigRes.status})`);
      const handtekening = await sigRes.text();

      weg(nieuwPad);
      const sha256 = await downloadNaarBestand(keuze.exeUrl, nieuwPad);
      if (!kloptHandtekening(keuze.versie, sha256, handtekening)) {
        weg(nieuwPad);
        // Niet permanent overslaan: een afgebroken download geeft ook een andere hash. Volgende nacht opnieuw.
        throw new Error(`Handtekening van versie ${keuze.versie} klopt NIET (beschadigde download of niet van ons). Niet geïnstalleerd.`);
      }
      console.log(`Versie ${keuze.versie} gedownload en handtekening klopt.`);
      await installeer(keuze.versie);
    } catch (e) {
      weg(nieuwPad);
      console.warn("Update-controle mislukt:", e.message);
    } finally {
      bezig = false;
    }
  }

  // Eerste controle een paar minuten na het opstarten, daarna elke nacht om 03:30
  function plan({ eersteNaMs = 5 * 60 * 1000 } = {}) {
    ruimOp();
    setTimeout(controleer, eersteNaMs);
    const volgende = () => {
      const t = new Date();
      t.setHours(3, 30, 0, 0);
      if (t <= Date.now()) t.setDate(t.getDate() + 1);
      setTimeout(async () => { await controleer(); volgende(); }, t - Date.now());
    };
    volgende();
  }

  return { controleer, plan };
}
