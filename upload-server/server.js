// ── Gewoon bij Isolde — Bewijsstukken upload server ─────────────────────────
// Draait op de NUC (als IsoldeServer.exe of via `node server.js`), bereikbaar via Tailscale Funnel.
// Bestanden worden opgeslagen in UPLOAD_MAP (stel in via .env naast het programma).
//
// Opties:
//   --backup      één back-up maken en stoppen
//   --update      bij het starten meteen op updates controleren (normaal na 5 min en elke nacht)
//   --geen-tray   zonder taakbalkicoon starten
//   --tray        taakbalkicoon ook starten bij `node server.js`

import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import os from "os";
import util from "util";
import { fileURLToPath, pathToFileURL } from "url";
import { execFile, spawn } from "child_process";
import dotenv from "dotenv";
import sea from "node:sea";
import { runBackup, laatsteBackup } from "./backup-core.js";
import { TRAY_SCRIPT } from "./tray-script.js";
import { maakUpdater } from "./updater.js";

const VERSIE = "2.3.0";
const IS_EXE = sea.isSea();
const BASE_DIR = IS_EXE ? path.dirname(process.execPath) : path.dirname(fileURLToPath(import.meta.url));

dotenv.config({ path: path.join(BASE_DIR, ".env") });

// ── Logboek (als exe is er geen console, dus alles gaat naar een bestand) ────
const LOG_PAD = path.join(BASE_DIR, "IsoldeServer.log");
if (IS_EXE) {
  const schrijf = (niveau, args) => {
    try {
      if (fs.existsSync(LOG_PAD) && fs.statSync(LOG_PAD).size > 2_000_000) fs.renameSync(LOG_PAD, LOG_PAD + ".old");
      fs.appendFileSync(LOG_PAD, `${new Date().toISOString()} ${niveau} ${util.format(...args)}\n`);
    } catch { /* logboek mag nooit de server stoppen */ }
  };
  console.log = (...a) => schrijf("INFO ", a);
  console.warn = (...a) => schrijf("WARN ", a);
  console.error = (...a) => schrijf("FOUT ", a);
}

// ── Instellingen ─────────────────────────────────────────────────────────────
const PORT       = process.env.PORT       || 3747;
const API_KEY    = process.env.API_KEY    || "verander-dit-naar-een-geheim-wachtwoord";
const UPLOAD_MAP = process.env.UPLOAD_MAP || path.join(BASE_DIR, "uploads");
const STOP_FLAG  = path.join(BASE_DIR, "stop.flag");

// Aparte alleen-lezen sleutel voor het delen van bewijsstukken (bijv. met de boekhouder).
const VIEWER_KEY = process.env.VIEWER_KEY || "";

const scriptIdx = process.argv.indexOf("--schrijf-icoonscript");
if (scriptIdx !== -1) {
  // Voor het installatiescript: schrijft het taakbalkicoon-script naar schijf zodat het een eigen taak kan krijgen
  fs.writeFileSync(process.argv[scriptIdx + 1], "﻿" + TRAY_SCRIPT, "utf8");
  process.exit(0);
} else if (process.argv.includes("--backup")) {
  runBackup({ uploadMap: UPLOAD_MAP })
    .then(() => process.exit(0))
    .catch(e => { console.error("Backup mislukt:", e.message); process.exit(1); });
} else {
  startServer();
}

function startServer() {
  const startTijd = Date.now();
  const status = { backupFout: null };

  try {
    fs.mkdirSync(UPLOAD_MAP, { recursive: true });
  } catch {
    console.warn("Uploadmap nog niet bereikbaar bij start (NAS waarschijnlijk nog niet gemount).");
  }
  try { fs.unlinkSync(STOP_FLAG); } catch { /* geen oude vlag */ }

  const app = express();

  // CORS — sta verzoeken toe van de app
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Headers", "x-api-key, Content-Type");
    res.header("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
    if (req.method === "OPTIONS") return res.sendStatus(200);
    next();
  });

  // ── Health (publiek, geen auth) — voor taakbalkicoon en network monitor ────
  // HTTP 200 + "status":"ok"           alles in orde
  // HTTP 200 + "status":"waarschuwing" draait, maar er is iets aan de hand (bijv. back-up te oud)
  // HTTP 503 + "status":"fout"         uploadmap/NAS niet schrijfbaar of schijf bijna vol
  // Geen paden, bestandsnamen of aantallen in het antwoord. Goedkoop: resultaat wordt 10 sec bewaard
  // en elke controle heeft een time-out, zodat een hangende NAS de server niet blokkeert.
  const MIN_VRIJ_MB = Number(process.env.MIN_VRIJE_RUIMTE_MB) || 1024;
  const metTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms))]);
  // Ruime time-outs: als de NUC het druk heeft (Plex) kan de NAS trager antwoorden zonder dat er iets mis is
  const CHECK_TIMEOUT = 10000;
  let gezondheidCache = { t: 0, data: null };
  let gezondheidBezig = null;

  async function bepaalGezondheid() {
    const meldingen = [];

    let mapOk = true;
    try { await metTimeout(fs.promises.access(UPLOAD_MAP, fs.constants.W_OK), CHECK_TIMEOUT); } catch { mapOk = false; }
    if (!mapOk) meldingen.push("Uploadmap niet bereikbaar of niet schrijfbaar (NAS offline?)");

    let ruimteOk = true;
    if (mapOk) {
      try {
        const s = await metTimeout(fs.promises.statfs(UPLOAD_MAP), CHECK_TIMEOUT);
        if (s.bavail * s.bsize < MIN_VRIJ_MB * 1048576) { ruimteOk = false; meldingen.push("Schijf bijna vol"); }
      } catch { /* ruimte niet te bepalen: geen reden voor een fout */ }
    }

    let laatste = null;
    try { laatste = await metTimeout(laatsteBackup(UPLOAD_MAP), CHECK_TIMEOUT); } catch { /* onbekend */ }
    const uurGeleden = laatste ? (Date.now() - laatste.getTime()) / 3600000 : null;
    const waarschuwingen = [];
    if (status.backupFout) waarschuwingen.push("Laatste back-up mislukt: " + status.backupFout);
    else if (uurGeleden === null) waarschuwingen.push("Nog geen back-up gemaakt");
    else if (uurGeleden > 36) waarschuwingen.push(`Laatste back-up is ${Math.floor(uurGeleden / 24)} dagen oud`);

    const alles = [...meldingen, ...waarschuwingen];
    const toestand = (!mapOk || !ruimteOk) ? "fout" : alles.length ? "waarschuwing" : "ok";
    const data = {
      code: toestand === "fout" ? 503 : 200,
      body: {
        status: toestand,
        server: "Gewoon bij Isolde upload server",
        version: VERSIE,
        uptimeSeconds: Math.round((Date.now() - startTijd) / 1000),
        uploadFolderWritable: mapOk,
        diskSpaceOk: ruimteOk,
        lastBackup: laatste ? laatste.toISOString() : null,
        messages: alles,
      },
    };
    gezondheidCache = { t: Date.now(), data };
    return data;
  }

  // Eén controle tegelijk; de rest wacht op dezelfde uitkomst
  const ververs = () => {
    if (!gezondheidBezig) gezondheidBezig = bepaalGezondheid().finally(() => { gezondheidBezig = null; });
    return gezondheidBezig;
  };

  // /health antwoordt meteen met de laatste uitkomst en ververst die op de achtergrond.
  // Zo blijft het antwoord snel, ook als de computer het druk heeft of de NAS traag reageert.
  app.get("/health", async (req, res) => {
    let data = gezondheidCache.data;
    if (!data) data = await ververs();
    else if (Date.now() - gezondheidCache.t > 10000) ververs().catch(() => {});
    res.status(data.code).json({ ...data.body, uptimeSeconds: Math.round((Date.now() - startTijd) / 1000) });
  });

  // API-key authenticatie (header voor uploads, query param voor bestandsweergave)
  app.use((req, res, next) => {
    const keyHeader = req.headers["x-api-key"];
    const keyQuery  = req.query.key;

    if (req.path.startsWith("/bestand/") && VIEWER_KEY && (keyHeader === VIEWER_KEY || keyQuery === VIEWER_KEY)) {
      return next();
    }
    if (keyHeader !== API_KEY && keyQuery !== API_KEY) {
      return res.status(401).json({ error: "Ongeldige API-key" });
    }
    next();
  });

  // ── Paden altijd binnen de uploadmap houden ────────────────────────────────
  // De server hangt via Tailscale Funnel aan internet. Een pad als "../../IsoldeServer/.env" mag nooit
  // buiten de uploadmap uitkomen: niet bij opvragen en niet bij opslaan.
  const UPLOAD_BASIS = path.resolve(UPLOAD_MAP);
  function binnenUploadMap(...delen) {
    const vol = path.resolve(UPLOAD_BASIS, ...delen.map(d => String(d || "")));
    const rel = path.relative(UPLOAD_BASIS, vol);
    if (rel.startsWith("..") || path.isAbsolute(rel)) throw Object.assign(new Error("Ongeldig pad"), { status: 400 });
    return vol;
  }
  // Alleen een bestandsnaam, zonder mappen of tekens die Windows niet toestaat
  const veiligeNaam = (n) => path.basename(String(n || "")).replace(/[<>:"|?*\u0000-\u001f]/g, "_") || "bestand";

  // ── Multer: bestanden opslaan per jaar/maand ───────────────────────────────
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      try {
        const volledigeMap = binnenUploadMap(req.body.pad);
        fs.mkdirSync(volledigeMap, { recursive: true });
        cb(null, volledigeMap);
      } catch (e) {
        cb(e);
      }
    },
    filename: (req, file, cb) => cb(null, veiligeNaam(req.body.bestandsnaam || file.originalname)),
  });

  const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const toegestaan = ["image/jpeg","image/jpg","image/png","image/webp","image/heic","application/pdf","text/html","application/octet-stream"];
      cb(null, toegestaan.includes(file.mimetype));
    },
  });

  app.post("/upload", (req, res, next) => upload.single("bestand")(req, res, (err) => {
    if (err) return res.status(err.status || 400).json({ error: err.message });
    next();
  }), (req, res) => {
    if (!req.file) return res.status(400).json({ error: "Geen bestand ontvangen" });
    const relativePad = path.relative(UPLOAD_BASIS, req.file.path).replace(/\\/g, "/");
    console.log(`Opgeslagen: ${relativePad}`);
    res.json({ pad: relativePad, ok: true });
  });

  // ── HTML → PDF via Chrome of Edge (Edge zit standaard in Windows) ──────────
  function vindBrowser() {
    for (const p of [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    ]) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  function maakPdf(html, doelPad) {
    return new Promise((resolve, reject) => {
      const browser = vindBrowser();
      if (!browser) return reject(new Error("Geen Chrome of Edge gevonden op deze computer."));
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "isolde-pdf-"));
      const htmlPad = path.join(tmp, "factuur.html");
      const pdfPad = path.join(tmp, "uit.pdf");
      const marge = "<style>@page{size:A4;margin:15mm}</style>";
      fs.writeFileSync(htmlPad, html.includes("</head>") ? html.replace("</head>", marge + "</head>") : marge + html, "utf8");
      const args = [
        "--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run",
        "--no-pdf-header-footer", "--virtual-time-budget=10000",
        `--user-data-dir=${path.join(tmp, "profiel")}`,
        `--print-to-pdf=${pdfPad}`,
        pathToFileURL(htmlPad).href,
      ];
      execFile(browser, args, { timeout: 45000, windowsHide: true }, (err) => {
        try {
          if (!fs.existsSync(pdfPad)) throw err || new Error("Browser maakte geen PDF");
          fs.copyFileSync(pdfPad, doelPad);
          resolve();
        } catch (e) {
          reject(e);
        } finally {
          try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* opruimen mag falen */ }
        }
      });
    });
  }

  app.post("/html-to-pdf", express.json({ limit: "8mb" }), async (req, res) => {
    const { html, pad, bestandsnaam } = req.body;
    if (!html || !pad || !bestandsnaam) return res.status(400).json({ error: "Ontbrekende velden" });

    let volledigeMap, naam;
    try { volledigeMap = binnenUploadMap(pad); naam = veiligeNaam(bestandsnaam); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    try { fs.mkdirSync(volledigeMap, { recursive: true }); } catch { /* fout volgt bij schrijven */ }
    try {
      await maakPdf(html, path.join(volledigeMap, naam));
      const relativePad = path.relative(UPLOAD_BASIS, path.join(volledigeMap, naam)).replace(/\\/g, "/");
      console.log(`PDF opgeslagen: ${relativePad}`);
      res.json({ pad: relativePad, ok: true });
    } catch (e) {
      console.error("PDF generatie mislukt:", e.message);
      res.status(500).json({ error: "PDF generatie mislukt: " + e.message });
    }
  });

  // Bestand opvragen (?download=1 dwingt opslaan af)
  app.get("/bestand/*", (req, res) => {
    let volledigPad;
    try { volledigPad = binnenUploadMap(req.params[0]); }
    catch { return res.status(400).json({ error: "Ongeldig pad" }); }
    if (!fs.existsSync(volledigPad) || !fs.statSync(volledigPad).isFile()) return res.status(404).json({ error: "Niet gevonden" });
    if (req.query.download) return res.download(volledigPad);
    res.sendFile(volledigPad);
  });

  // ── Start ──────────────────────────────────────────────────────────────────
  // Iets hogere prioriteit dan normaal: de server doet bijna nooit iets, maar als Plex de processor
  // volledig gebruikt moet een upload of controle toch snel antwoord krijgen. Kost Plex vrijwel niets.
  try { os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL); }
  catch (e) { console.warn("Prioriteit verhogen lukte niet:", e.message); }

  const server = app.listen(PORT, () => {
    console.log(`Gewoon bij Isolde upload server v${VERSIE} gestart — poort ${PORT}, map ${UPLOAD_MAP}`);
    if (API_KEY === "verander-dit-naar-een-geheim-wachtwoord") console.warn("API_KEY is nog niet ingesteld in .env!");
    if (!IS_EXE) console.log(`Tailscale Funnel starten: tailscale funnel --bg ${PORT}`);
  });

  server.on("error", (e) => {
    if (e.code === "EADDRINUSE") {
      console.warn(`Poort ${PORT} is al in gebruik — de server draait waarschijnlijk al.`);
      process.exit(0);
    }
    console.error("Serverfout:", e.message);
    process.exit(1);
  });

  // ── Automatisch bijwerken via GitHub (alleen als exe; uit te zetten met AUTO_UPDATE=uit in .env) ──
  if (IS_EXE && String(process.env.AUTO_UPDATE || "").toLowerCase() !== "uit") {
    const stopServer = () => new Promise((klaar) => {
      server.close(() => klaar());
      server.closeIdleConnections?.();
      // Lopende uploads krijgen even de tijd, daarna gaat alles dicht
      setTimeout(() => { server.closeAllConnections?.(); }, 10000).unref();
      setTimeout(klaar, 15000).unref();
    });
    const updater = maakUpdater({
      huidigeVersie: VERSIE, baseDir: BASE_DIR, exePad: process.execPath, poort: PORT, stopServer,
      apiUrl: process.env.UPDATE_BRON || undefined, // alleen voor testen; handtekening blijft verplicht
    });
    const eersteSec = Number(process.env.UPDATE_EERSTE_CONTROLE_SEC);
    // Net na een update (of terugzetten) niet meteen weer zoeken: de vorige versie kijkt nog of deze goed start
    const naUpdate = process.argv.includes("--na-update");
    updater.plan({ eersteNaMs: (process.argv.includes("--update") ? 5 : naUpdate ? 1800 : eersteSec > 0 ? eersteSec : 300) * 1000 });
  }

  // ── Nachtelijke back-up (00:00) + inhalen bij opstarten ────────────────────
  const doeBackup = async () => {
    try {
      await runBackup({ uploadMap: UPLOAD_MAP });
      status.backupFout = null;
    } catch (e) {
      status.backupFout = e.message;
      console.error("Backup mislukt:", e.message);
    }
  };
  const planVolgende = () => {
    const volgende = new Date();
    volgende.setHours(24, 0, 5, 0);
    setTimeout(async () => { await doeBackup(); planVolgende(); }, volgende - Date.now());
  };
  laatsteBackup(UPLOAD_MAP).then((laatste) => {
    if (!laatste || laatste.toDateString() !== new Date().toDateString()) setTimeout(doeBackup, 30000);
  });
  planVolgende();

  // ── Afsluiten (via signaal of via het taakbalkicoon) ───────────────────────
  const shutdown = () => {
    console.log("Server wordt afgesloten...");
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  process.on("exit", (code) => console.log(`Server gestopt (code ${code})`));
  process.on("uncaughtException", (e) => { console.error("Onverwachte fout:", e.stack || e.message); process.exit(1); });
  process.on("unhandledRejection", (e) => console.error("Onverwachte afgewezen belofte:", (e && e.stack) || e));
  // De marker vertelt het taakbalkicoon dat de server bewust is afgesloten en dus niet automatisch herstart moet worden
  const BEWUST_MARKER = path.join(BASE_DIR, "bewust-gestopt");
  try { fs.unlinkSync(BEWUST_MARKER); } catch { /* geen marker */ }
  setInterval(() => {
    if (!fs.existsSync(STOP_FLAG)) return;
    try { fs.unlinkSync(STOP_FLAG); } catch { /* al weg */ }
    try { fs.writeFileSync(BEWUST_MARKER, new Date().toISOString()); } catch { /* marker is een extraatje */ }
    shutdown();
  }, 2000);

  // ── Taakbalkicoon ──────────────────────────────────────────────────────────
  // Na een automatische update kan het icoonscript veranderd zijn. Het geïnstalleerde icoon (eigen
  // Windows-taak) gebruikt tray.ps1 naast de exe: die bijwerken en het icoon herstarten.
  if (IS_EXE && process.platform === "win32") {
    const taakScript = path.join(BASE_DIR, "tray.ps1");
    try {
      const gewenst = "﻿" + TRAY_SCRIPT;
      if (fs.existsSync(taakScript) && fs.readFileSync(taakScript, "utf8") !== gewenst) {
        fs.writeFileSync(taakScript, gewenst, "utf8");
        console.log("Icoonscript bijgewerkt, taakbalkicoon wordt herstart.");
        const ps = [
          "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*tray.ps1*' } |",
          "  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
          "Start-Sleep -Seconds 1",
          "try { Start-ScheduledTask -TaskName 'Isolde Server Icoon' -ErrorAction Stop } catch { Write-Output 'geen-taak' }",
        ].join("\n");
        execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")],
          { windowsHide: true, timeout: 60000 }, (e, uit) => {
            if (e) console.warn("Icoon herstarten mislukt:", e.message);
            else if (String(uit).includes("geen-taak")) console.warn("Taak 'Isolde Server Icoon' niet gevonden; het icoon start via de server zelf.");
          });
      }
    } catch (e) {
      console.warn("Icoonscript bijwerken mislukt:", e.message);
    }
  }
  const wilTray = process.platform === "win32" && !process.argv.includes("--geen-tray") && (IS_EXE || process.argv.includes("--tray"));
  if (wilTray) {
    try {
      const dir = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "IsoldeServer");
      fs.mkdirSync(dir, { recursive: true });
      const scriptPad = path.join(dir, "tray.ps1");
      fs.writeFileSync(scriptPad, "\uFEFF" + TRAY_SCRIPT, "utf8");
      const kind = spawn("powershell.exe", [
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", scriptPad,
        "-Port", String(PORT),
        "-ProcessName", path.basename(process.execPath, ".exe"),
        "-ExePath", IS_EXE ? process.execPath : "",
        "-LogPath", IS_EXE ? LOG_PAD : "",
        "-UploadMap", UPLOAD_MAP,
        "-StopFlag", STOP_FLAG,
      ], { windowsHide: true, detached: true, stdio: ["ignore", "ignore", "pipe"] });
      kind.stderr.on("data", (d) => console.warn("Taakbalkicoon:", String(d).trim()));
      kind.on("error", (e) => console.warn("Taakbalkicoon starten mislukt:", e.message));
      kind.on("exit", (code) => { if (code) console.warn("Taakbalkicoon gestopt met code", code); });
      kind.unref();
    } catch (e) {
      console.warn("Taakbalkicoon starten mislukt:", e.message);
    }
  }
}
