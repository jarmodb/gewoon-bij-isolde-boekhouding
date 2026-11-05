// Bouwt dist/IsoldeServer.exe: de server als een los programma, zonder Node of npm install op de NUC.
// Gebruik:  npm run bouw      (of dubbelklik bouw-exe.bat)
//
// Stappen: bundelen (esbuild) -> Node "single executable" maken -> exe zonder consolevenster
// en zonder (ongeldig geworden) handtekening van node.exe.

import { build } from "esbuild";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const hier = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(hier, "dist");
const bundel = path.join(dist, "server.cjs");
const blob = path.join(dist, "sea-prep.blob");
const exe = path.join(dist, "IsoldeServer.exe");

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

console.log("1/4 Bundelen...");
await build({
  entryPoints: [path.join(hier, "server.js")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: bundel,
  define: { "import.meta.url": '"file:///onbekend"' },
  logLevel: "warning",
});

console.log("2/4 Node-programma maken...");
const configPad = path.join(dist, "sea-config.json");
fs.writeFileSync(configPad, JSON.stringify({ main: bundel, output: blob, disableExperimentalSEAWarning: true }));
const prep = spawnSync(process.execPath, ["--experimental-sea-config", configPad], { stdio: "inherit" });
if (prep.status !== 0) throw new Error("SEA-blob maken mislukt");
fs.copyFileSync(process.execPath, exe);
const inject = spawnSync(process.execPath, [
  path.join(hier, "node_modules", "postject", "dist", "cli.js"),
  exe, "NODE_SEA_BLOB", blob,
  "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
], { stdio: "inherit" });
if (inject.status !== 0) throw new Error("Injecteren mislukt");

console.log("3/4 Consolevenster uitzetten en handtekening verwijderen...");
const buf = fs.readFileSync(exe);
const pe = buf.readUInt32LE(0x3c);
if (buf.toString("ascii", pe, pe + 4) !== "PE\0\0") throw new Error("Geen geldig exe-bestand");
const opt = pe + 24;
const plus = buf.readUInt16LE(opt) === 0x20b; // PE32+ (64-bit)
buf.writeUInt16LE(2, opt + 68); // subsystem 2 = Windows GUI (geen console)
const certEntry = opt + (plus ? 112 : 96) + 4 * 8;
const certOffset = buf.readUInt32LE(certEntry);
const certGrootte = buf.readUInt32LE(certEntry + 4);
let uit = buf;
if (certOffset && certOffset + certGrootte === buf.length) uit = buf.subarray(0, certOffset);
if (certOffset) { buf.writeUInt32LE(0, certEntry); buf.writeUInt32LE(0, certEntry + 4); }
fs.writeFileSync(exe, uit);

console.log("4/4 Klaar:", exe, `(${Math.round(fs.statSync(exe).size / 1048576)} MB)`);
