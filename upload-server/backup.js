// ── Gewoon bij Isolde — losse back-up (voor PM2 / handmatig: node backup.js) ──
// De logica staat in backup-core.js; de server voert zelf ook elke nacht een back-up uit.

import dotenv from "dotenv";
import { runBackup } from "./backup-core.js";

dotenv.config();

runBackup({ uploadMap: process.env.UPLOAD_MAP || "C:\\nagelsalon\\bewijsstukken" }).catch(err => {
  console.error("❌ Backup mislukt:", err.message);
  process.exit(1);
});
