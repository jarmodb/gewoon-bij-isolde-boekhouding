// Nieuwe serverversie publiceren op GitHub, zodat de NUC hem 's nachts automatisch installeert.
//
// Gebruik (in de map upload-server):
//   1. Verhoog VERSIE in server.js, commit en push.
//   2. npm run publiceer                      bouwt, ondertekent en maakt release "server-vX.Y.Z"
//      npm run publiceer -- --notities "..."  met eigen tekst bij de release
//      npm run publiceer -- --droog           alleen bouwen en ondertekenen, niets op GitHub
//
// Eenmalig: npm run publiceer -- --nieuwe-sleutel
//   Maakt het sleutelpaar. De privésleutel komt in %APPDATA%\IsoldeServer-ondertekening\ (NOOIT in git);
//   de publieke sleutel in update-sleutel.js (wel in git, zit in de exe).
//   Maak een reservekopie van de privésleutel (bijv. in je wachtwoordmanager). Kwijt = de NUC accepteert
//   geen updates meer tot er een keer handmatig een exe met een nieuwe sleutel is geïnstalleerd.

import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { spawnSync } from "child_process";
import { fileURLToPath, pathToFileURL } from "url";

const hier = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const heeft = (v) => args.includes(v);
const waarde = (v) => { const i = args.indexOf(v); return i === -1 ? null : args[i + 1]; };

const sleutelMap = path.join(process.env.APPDATA || os.homedir(), "IsoldeServer-ondertekening");
const priveSleutelPad = process.env.ISOLDE_PRIVE_SLEUTEL || path.join(sleutelMap, "prive-sleutel.pem");
const publiekBestand = path.join(hier, "update-sleutel.js");

const stop = (tekst) => { console.error("\nFOUT: " + tekst + "\n"); process.exit(1); };
const voer = (cmd, cmdArgs, opties = {}) => {
  const r = spawnSync(cmd, cmdArgs, { cwd: hier, encoding: "utf8", shell: false, ...opties });
  return { ok: r.status === 0, uit: (r.stdout || "").trim(), fout: (r.stderr || "").trim() || r.error?.message || "" };
};

// ── Sleutelpaar maken ───────────────────────────────────────────────────────
if (heeft("--nieuwe-sleutel")) {
  if (fs.existsSync(priveSleutelPad)) stop(`Er bestaat al een privésleutel: ${priveSleutelPad}\nVerwijder die eerst zelf als je echt een nieuwe wilt (dan accepteert de NUC je updates pas weer na een handmatige installatie).`);
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  fs.mkdirSync(path.dirname(priveSleutelPad), { recursive: true });
  fs.writeFileSync(priveSleutelPad, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  const pem = publicKey.export({ type: "spki", format: "pem" }).trim();
  fs.writeFileSync(publiekBestand,
    "// Publieke sleutel waarmee de server controleert dat een update echt van ons komt.\n" +
    "// Gemaakt met: npm run publiceer -- --nieuwe-sleutel  (de privésleutel staat NIET in git).\n" +
    `export const UPDATE_SLEUTEL = \`${pem}\n\`;\n`);
  console.log(`Sleutelpaar gemaakt.\n  Privé (geheim, reservekopie maken!): ${priveSleutelPad}\n  Publiek (gaat mee in git):          ${publiekBestand}`);
  process.exit(0);
}

// ── Controles vooraf ────────────────────────────────────────────────────────
const serverCode = fs.readFileSync(path.join(hier, "server.js"), "utf8");
const versie = /const VERSIE = "(\d+\.\d+\.\d+)"/.exec(serverCode)?.[1];
if (!versie) stop("VERSIE niet gevonden in server.js");
const tag = `server-v${versie}`;

if (!fs.existsSync(priveSleutelPad)) stop(`Geen privésleutel gevonden (${priveSleutelPad}).\nZet je reservekopie daar terug, of maak eenmalig een nieuw paar met: npm run publiceer -- --nieuwe-sleutel`);
const priveSleutel = crypto.createPrivateKey(fs.readFileSync(priveSleutelPad));
const { UPDATE_SLEUTEL } = await import(pathToFileURL(publiekBestand).href);
const verwachtePubliek = crypto.createPublicKey(priveSleutel).export({ type: "spki", format: "pem" }).trim();
if (String(UPDATE_SLEUTEL || "").trim() !== verwachtePubliek) stop("De privésleutel past niet bij de publieke sleutel in update-sleutel.js.");

const droog = heeft("--droog");
let commit = null;
if (!droog) {
  if (!voer("gh", ["--version"]).ok) stop("GitHub CLI (gh) niet gevonden. Installeer: winget install GitHub.cli, daarna: gh auth login");
  if (voer("gh", ["release", "view", tag]).ok) stop(`Release ${tag} bestaat al. Verhoog eerst VERSIE in server.js.`);
  const status = voer("git", ["status", "--porcelain", "--", "."]);
  if (!status.ok) stop("git werkt niet in deze map: " + status.fout);
  if (status.uit) stop("Er zijn niet-gecommitte wijzigingen in upload-server. Commit en push eerst, zodat de release bij de code op GitHub past:\n" + status.uit);
  commit = voer("git", ["rev-parse", "HEAD"]).uit;
  if (!voer("git", ["branch", "-r", "--contains", commit]).uit) stop("De huidige commit staat nog niet op GitHub. Eerst pushen (git push).");
}

// ── Bouwen ──────────────────────────────────────────────────────────────────
console.log(`Versie ${versie} bouwen...`);
const bouw = spawnSync(process.execPath, [path.join(hier, "bouw-exe.mjs")], { cwd: hier, stdio: "inherit" });
if (bouw.status !== 0) stop("Bouwen mislukt");

// ── Ondertekenen ────────────────────────────────────────────────────────────
const { handtekeningTekst, kloptHandtekening } = await import(pathToFileURL(path.join(hier, "updater.js")).href);
const exe = path.join(hier, "dist", "IsoldeServer.exe");
const sha256 = crypto.createHash("sha256").update(fs.readFileSync(exe)).digest("hex");
const handtekening = crypto.sign(null, Buffer.from(handtekeningTekst(versie, sha256)), priveSleutel).toString("base64");
if (!kloptHandtekening(versie, sha256, handtekening, UPDATE_SLEUTEL)) stop("Zelfcontrole van de handtekening mislukt");
const sigPad = exe + ".sig";
fs.writeFileSync(sigPad, handtekening + "\n");
console.log(`Ondertekend (sha256 ${sha256.slice(0, 16)}...)`);

if (droog) {
  console.log(`\nDroog: niets gepubliceerd. Bestanden:\n  ${exe}\n  ${sigPad}`);
  process.exit(0);
}

// ── Publiceren ──────────────────────────────────────────────────────────────
const notities = waarde("--notities") ||
  `Upload-server versie ${versie}. De NUC installeert deze versie vanzelf (controle kort na opstarten en elke nacht om 03:30).`;
console.log(`Release ${tag} maken op GitHub...`);
const rel = spawnSync("gh", ["release", "create", tag, exe, sigPad,
  "--target", commit, "--title", `Upload-server ${versie}`, "--notes", notities],
  { cwd: hier, stdio: "inherit" });
if (rel.status !== 0) stop("Release maken mislukt");
console.log(`\nKlaar: ${tag} staat op GitHub. De NUC pakt hem binnen een dag op (of direct na een herstart van de server + 5 minuten).`);
