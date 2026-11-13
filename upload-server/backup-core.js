// ── Gewoon bij Isolde — back-uplogica (gedeeld door server.js en backup.js) ──
// Haalt alle data op uit Supabase en slaat het op als JSON naast de uploadmap.
// Bewaart de laatste 90 dagen, oudere worden automatisch verwijderd.

import fs from "fs";
import path from "path";

const SUPABASE_URL = "https://djueprzazwzwskdrqtgm.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRqdWVwcnphend6d3NrZHJxdGdtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAzMzM3OTcsImV4cCI6MjA5NTkwOTc5N30.GvjNwW0yMQhGwaqdyeiLqlElhPQk3JMo0eix4Cd0nQw";
const BEWAAR_DAGEN = 90;

export const backupMap = (uploadMap) => path.join(path.dirname(uploadMap), "data-backups");

// Datum van de nieuwste back-up (Date) of null
export async function laatsteBackup(uploadMap) {
  try {
    const nieuwste = (await fs.promises.readdir(backupMap(uploadMap)))
      .filter(n => /^backup_.*\.json$/.test(n)).sort().pop();
    return nieuwste ? (await fs.promises.stat(path.join(backupMap(uploadMap), nieuwste))).mtime : null;
  } catch { return null; }
}

// Inloggen met het back-upaccount (BACKUP_EMAIL / BACKUP_PASSWORD in .env).
// Zonder die gegevens wordt de anonieme sleutel gebruikt (werkt alleen zolang de database open staat).
async function haalToken() {
  if (!process.env.BACKUP_EMAIL || !process.env.BACKUP_PASSWORD) return SUPABASE_KEY;
  const login = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { "apikey": SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env.BACKUP_EMAIL, password: process.env.BACKUP_PASSWORD }),
  });
  if (!login.ok) throw new Error(`Inloggen voor back-up mislukt: ${login.status}`);
  return (await login.json()).access_token;
}

export async function runBackup({ uploadMap }) {
  const nu = new Date();
  const datum = nu.toISOString().slice(0, 10);
  console.log(`💾 Backup gestart: ${datum} ${nu.toLocaleTimeString("nl-NL")}`);

  const token = await haalToken();
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/boekhouding?id=eq.1&select=data,updated_at`,
    { headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}` } }
  );
  if (!res.ok) throw new Error(`Supabase fout: ${res.status}`);
  const rows = await res.json();
  if (!rows.length) throw new Error("Geen data gevonden in Supabase (staat de database dicht en ontbreekt BACKUP_EMAIL?)");

  const { data, updated_at } = rows[0];
  const stats = {
    inkomsten:    (data.inkomsten    || []).length,
    uitgaven:     (data.uitgaven     || []).length,
    klanten:      (data.klanten      || []).length,
    leveranciers: (data.leveranciers || []).length,
    kleuren:      (data.kleuren      || []).length,
    afspraken:    (data.afspraken    || []).length,
    bankmutaties: (data.bankmutaties || []).length,
  };

  const map = backupMap(uploadMap);
  fs.mkdirSync(map, { recursive: true });
  const volledigPad = path.join(map, `backup_${datum}.json`);
  fs.writeFileSync(volledigPad, JSON.stringify({
    backup_datum: nu.toISOString(),
    supabase_updated_at: updated_at,
    statistieken: stats,
    data,
  }, null, 2), "utf8");
  console.log(`✓ Opgeslagen: ${volledigPad} (${stats.inkomsten} inkomsten · ${stats.uitgaven} uitgaven · ${stats.klanten} klanten · ${stats.afspraken} afspraken · ${stats.bankmutaties} bankmutaties)`);

  const grens = new Date();
  grens.setDate(grens.getDate() - BEWAAR_DAGEN);
  let verwijderd = 0;
  for (const bestand of fs.readdirSync(map)) {
    if (!/^backup_.*\.json$/.test(bestand)) continue;
    if (new Date(bestand.replace("backup_", "").replace(".json", "")) < grens) {
      fs.unlinkSync(path.join(map, bestand));
      verwijderd++;
    }
  }
  if (verwijderd > 0) console.log(`  ${verwijderd} oude backup(s) opgeruimd`);
  console.log("✅ Backup voltooid");
  return stats;
}
