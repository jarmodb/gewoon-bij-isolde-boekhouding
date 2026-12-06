import { useState, useEffect, useRef, Component, Fragment } from "react";
import * as XLSX from "xlsx";
import { loadAll, saveAll, subscribeToChanges, supabase } from "./storage.js";
import { voegSamen } from "./opslag-kern.js";
import { betalerVan, bekendeNamen, naamScore, onthoud, dagenVerschil } from "./bank-namen.js";
import { maakStap, voegStapToe, terugdraaien, verschillen, beschrijfItem, veldVerschillen, apparaatNaam, ONDERDEEL, NIET_BIJHOUDEN } from "./geschiedenis.js";
import { uploadNaarNAS, getBewijsstukUrl, getDeelbareBewijsstukUrl, getNucConfig, setNucConfig } from "./webdav.js";

// ── Constants ────────────────────────────────────────────────────────────────
const TREATMENTS = [
  { naam: "Manicure (gewoon)", prijs: 0 },
  { naam: "Manicure + Gelvernis", prijs: 0 },
  { naam: "Pedicure (gewoon)", prijs: 0 },
  { naam: "Pedicure + Gelvernis", prijs: 0 },
  { naam: "Acryl nagels (set)", prijs: 0 },
  { naam: "Acryl bijwerken", prijs: 0 },
  { naam: "Gel nagels (set)", prijs: 0 },
  { naam: "Gel bijwerken", prijs: 0 },
  { naam: "Nagelverlenging", prijs: 0 },
  { naam: "Nail art (eenvoudig)", prijs: 0 },
  { naam: "Nail art (uitgebreid)", prijs: 0 },
  { naam: "Nagels verwijderen", prijs: 0 },
  { naam: "Cuticula behandeling", prijs: 0 },
  { naam: "Paraffine bad handen", prijs: 0 },
  { naam: "Paraffine bad voeten", prijs: 0 },
];

const CATEGORIES = [
  "Inkoop producten","Huur & ruimte","Verzekering",
  "Marketing & reclame","Apparatuur & gereedschap","Kleine aanschaffingen","Opleiding & cursussen","Bankkosten Knab",
  "Administratie & software","Telefoon & internet","Energie & water",
  "Vervoer","Overig",
];

const BETAALWIJZE = ["Pin","Contant","Tikkie","Overschrijving","Cadeau","Privérekening"];
// Deze betaalwijzen lopen niet via de Knab-rekening, dus daar hoort geen bankmutatie bij
const NIET_VIA_KNAB = ["Contant", "Cadeau", "Privérekening"];
const KLEUR_TYPES = ["Gelvernis","Gewone lak","Acryl","Builder gel","Polygel","Top coat","Base coat","Overig"];
const KLEUR_MERKEN = ["OPI","Essie","CND Shellac","Gelish","IBD","Orly","Sally Hansen","Depend","Kinetics","Morgan Taylor","Semilac","The Gel Bottle"];
const BEOORDELINGEN = ["⭐⭐⭐⭐⭐ Uitstekend","⭐⭐⭐⭐ Goed","⭐⭐⭐ Matig","⭐⭐ Slecht","❌ Niet meer bestellen"];

// Lokale datum (niet toISOString: dat is UTC, en tussen 00:00 en 01:00/02:00 zou "vandaag" dan gisteren zijn)
const lokaleDatum = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const TODAY = lokaleDatum();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Toont HTML (factuur, planning, visitekaartje) in een nieuw venster. Geeft een al geopend venster mee
// als er eerst nog iets moet gebeuren: telefoons blokkeren een venster dat pas na wachten wordt geopend.
const openHtmlVenster = (html, { breedte = 820, hoogte = 1000, venster = null } = {}) => {
  const win = venster || window.open("", "_blank", `width=${breedte},height=${hoogte}`);
  if (!win) {
    alert("Het venster werd geblokkeerd. Sta pop-ups toe voor deze app en probeer het opnieuw.");
    return false;
  }
  win.document.open(); win.document.write(html); win.document.close(); win.focus();
  return true;
};
const zestigDagenGeledenStr = () => { const d = new Date(); d.setDate(d.getDate() - 60); return lokaleDatum(d); };
const fmt = (n) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(n || 0);
const fmtDate = (d) => d ? new Date(d + "T00:00:00").toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" }) : "—";
const uid = () => Math.random().toString(36).slice(2, 9);
const duurTekst = (min) => {
  const m = parseInt(min) || 0;
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} u${m % 60 ? ` ${m % 60} min` : ""}`;
};

// ── Design tokens ─────────────────────────────────────────────────────────────
const C = {
  bg: "#0d0020",
  card: "rgba(255,255,255,0.07)",
  border: "rgba(255,255,255,0.12)",
  purple: "#a855f7",
  pink: "#e879f9",
  green: "#22c55e",
  red: "#f87171",
  orange: "#fb923c",
  text: "#fff",
  muted: "rgba(255,255,255,0.4)",
  label: "#c8a8e9",
};

// ── UI primitives ─────────────────────────────────────────────────────────────
const Badge = ({ color, children }) => (
  <span style={{ background: color + "22", color, border: `1px solid ${color}44`,
    borderRadius: 20, padding: "2px 10px", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>
    {children}
  </span>
);

const Card = ({ children, style, onClick }) => (
  <div onClick={onClick} style={{
    background: C.card, backdropFilter: "blur(12px)", borderRadius: 20,
    border: `1px solid ${C.border}`, padding: 18, marginBottom: 12,
    cursor: onClick ? "pointer" : "default", ...style,
  }}>{children}</div>
);

const SectionTitle = ({ children }) => (
  <div style={{ fontSize: 12, fontWeight: 800, color: C.label, letterSpacing: 1.5,
    textTransform: "uppercase", marginBottom: 12, marginTop: 4 }}>{children}</div>
);

const EmptyState = ({ icon, text }) => (
  <div style={{ textAlign: "center", padding: "50px 20px", color: C.muted }}>
    <div style={{ fontSize: 44, marginBottom: 12 }}>{icon}</div>
    <div style={{ fontSize: 14 }}>{text}</div>
  </div>
);

const Label = ({ children }) => (
  <div style={{ fontSize: 12, color: C.label, marginBottom: 5, fontWeight: 700, letterSpacing: 0.4 }}>{children}</div>
);

const Field = ({ label, children }) => (
  <div style={{ marginBottom: 14 }}>
    {label && <Label>{label}</Label>}
    {children}
  </div>
);

const inputStyle = {
  width: "100%", boxSizing: "border-box",
  background: "rgba(255,255,255,0.08)", border: "1.5px solid rgba(255,255,255,0.15)",
  borderRadius: 12, padding: "12px 14px", color: "#fff", fontSize: 15,
  outline: "none", fontFamily: "inherit",
};

const Input = ({ label, ...props }) => (
  <Field label={label}>
    <input {...props} style={{ ...inputStyle, ...props.style }}
      onFocus={e => e.target.style.borderColor = C.pink}
      onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
      onWheel={e => e.target.blur()} />
  </Field>
);

const Textarea = ({ label, ...props }) => (
  <Field label={label}>
    <textarea {...props} rows={3} style={{ ...inputStyle, resize: "vertical", ...props.style }}
      onFocus={e => e.target.style.borderColor = C.pink}
      onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"} />
  </Field>
);

const Select = ({ label, options, placeholder = "— Kies —", ...props }) => (
  <Field label={label}>
    <select {...props} style={{
      ...inputStyle, background: "#1a0635", appearance: "none",
      backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23c8a8e9' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`,
      backgroundRepeat: "no-repeat", backgroundPosition: "right 14px center",
    }}>
      <option value="">{placeholder}</option>
      {options.map(o => <option key={o.value ?? o} value={o.value ?? o}>{o.label ?? o}</option>)}
    </select>
  </Field>
);

const Btn = ({ children, onClick, variant = "primary", small, style, disabled, fullWidth }) => {
  const variants = {
    primary: { background: `linear-gradient(135deg, ${C.pink}, ${C.purple})`, color: "#fff" },
    secondary: { background: "rgba(255,255,255,0.09)", color: "#e2d0f8", border: "1px solid rgba(255,255,255,0.15)" },
    danger: { background: "rgba(239,68,68,0.15)", color: C.red, border: "1px solid rgba(239,68,68,0.25)" },
    success: { background: "linear-gradient(135deg,#22c55e,#16a34a)", color: "#fff" },
    ghost: { background: "none", color: C.muted, border: "none" },
  };
  return (
    <button onClick={onClick} disabled={disabled} style={{
      ...variants[variant], borderRadius: 12,
      padding: small ? "8px 16px" : "13px 22px",
      fontSize: small ? 13 : 15, fontWeight: 700, border: "none",
      cursor: disabled ? "not-allowed" : "pointer", fontFamily: "inherit",
      opacity: disabled ? 0.5 : 1, width: fullWidth ? "100%" : "auto",
      transition: "opacity 0.15s, transform 0.1s", ...style,
    }}
      onMouseDown={e => { if (!disabled) e.currentTarget.style.transform = "scale(0.97)"; }}
      onMouseUp={e => e.currentTarget.style.transform = "scale(1)"}
      onMouseLeave={e => e.currentTarget.style.transform = "scale(1)"}
    >{children}</button>
  );
};

// ── Modal (bottom sheet) ──────────────────────────────────────────────────────
const Modal = ({ open, onClose, title, children }) => {
  if (!open) return null;
  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)",
      zIndex: 100, display: "flex", alignItems: "flex-end",
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: "linear-gradient(160deg,#1a0635,#2d1547)",
        borderRadius: "24px 24px 0 0", width: "100%", maxHeight: "94vh",
        overflowY: "auto", border: "1px solid rgba(255,255,255,0.1)",
        paddingBottom: "env(safe-area-inset-bottom, 20px)",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
          padding: "18px 20px 14px", borderBottom: "1px solid rgba(255,255,255,0.08)", position: "sticky", top: 0,
          background: "linear-gradient(160deg,#1a0635,#2d1547)", zIndex: 10 }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: "#fff" }}>{title}</div>
          <button onClick={onClose} style={{ background: "rgba(255,255,255,0.1)", border: "none",
            color: "#fff", cursor: "pointer", width: 32, height: 32, borderRadius: 10,
            display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>✕</button>
        </div>
        <div style={{ padding: "20px 20px 0" }}>{children}</div>
      </div>
    </div>
  );
};

// ── Toast ─────────────────────────────────────────────────────────────────────
const Toast = ({ msg, type = "success" }) => msg ? (
  <div style={{
    position: "fixed", bottom: 90, left: "50%", transform: "translateX(-50%)",
    background: type === "error" ? "#ef4444" : "#22c55e",
    color: "#fff", borderRadius: 14, padding: "10px 22px",
    fontSize: 14, fontWeight: 700, zIndex: 300, textAlign: "center",
    boxShadow: "0 4px 24px rgba(0,0,0,0.5)", width: "max-content", maxWidth: "calc(100vw - 32px)",
    animation: "fadeIn 0.2s ease",
  }}>{msg}</div>
) : null;

// ── Sync status indicator ─────────────────────────────────────────────────────
const SyncDot = ({ status }) => {
  const colors = { idle: "#4ade80", saving: "#facc15", error: "#f87171" };
  const labels = { idle: "Gesynchroniseerd", saving: "Opslaan...", error: "Sync mislukt" };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
      <div style={{
        width: 8, height: 8, borderRadius: "50%",
        background: colors[status],
        boxShadow: `0 0 6px ${colors[status]}`,
        animation: status === "saving" ? "pulse 1s infinite" : "none",
      }} />
      <span style={{ fontSize: 10, color: colors[status] }}>{labels[status]}</span>
    </div>
  );
};

// ── Search bar ────────────────────────────────────────────────────────────────
const SearchBar = ({ value, onChange, placeholder }) => (
  <div style={{ position: "relative", marginBottom: 14 }}>
    <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)",
      fontSize: 16, color: C.muted }}>🔍</span>
    <input value={value} onChange={e => onChange(e.target.value)}
      placeholder={placeholder || "Zoeken..."}
      style={{ ...inputStyle, paddingLeft: 38, fontSize: 14 }} />
  </div>
);


// ── Bevestigingsdialoog ───────────────────────────────────────────────────────
function ConfirmDialog({ open, message, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <div onClick={onCancel} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)",
      zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center",
      padding: "0 24px",
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: "linear-gradient(160deg,#1a0635,#2d1547)",
        borderRadius: 20, padding: "28px 24px", maxWidth: 360, width: "100%",
        border: "1px solid rgba(255,255,255,0.12)",
        boxShadow: "0 20px 60px rgba(0,0,0,0.6)",
      }}>
        <div style={{ fontSize: 32, textAlign: "center", marginBottom: 12 }}>🗑️</div>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#fff", textAlign: "center", marginBottom: 8 }}>
          Weet je het zeker?
        </div>
        <div style={{ fontSize: 13, color: C.muted, textAlign: "center", marginBottom: 24, lineHeight: 1.6 }}>
          {message}
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={onCancel} style={{
            flex: 1, padding: "12px", borderRadius: 12, border: "1px solid rgba(255,255,255,0.15)",
            background: "rgba(255,255,255,0.07)", color: "#e2d0f8", fontWeight: 700,
            fontSize: 14, cursor: "pointer", fontFamily: "inherit",
          }}>Annuleren</button>
          <button onClick={onConfirm} style={{
            flex: 1, padding: "12px", borderRadius: 12, border: "none",
            background: "linear-gradient(135deg,#ef4444,#dc2626)", color: "#fff", fontWeight: 700,
            fontSize: 14, cursor: "pointer", fontFamily: "inherit",
          }}>Verwijderen</button>
        </div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// DASHBOARD
// ════════════════════════════════════════════════════════════════════════════
const MAAND_KORT = ["Jan","Feb","Mrt","Apr","Mei","Jun","Jul","Aug","Sep","Okt","Nov","Dec"];

function Dashboard({ inkomsten, uitgaven, kleuren, afspraken, onNavigate }) {
  const now = new Date();
  const jaar = now.getFullYear();
  const mnd = now.getMonth();

  const incVoorMaand = (m, j) => inkomsten
    .filter(x => { const d = new Date(x.datum); return d.getMonth() === m && d.getFullYear() === j; })
    .reduce((s, x) => s + (parseFloat(x.prijs) || 0), 0);
  const uitVoorMaand = (m, j) => uitgaven
    .filter(x => { const d = new Date(x.datum); return d.getMonth() === m && d.getFullYear() === j; })
    .reduce((s, x) => s + (parseFloat(x.bedragIncl) || 0), 0);

  const dezeInc = incVoorMaand(mnd, jaar);
  const dezeUit = uitVoorMaand(mnd, jaar);
  const vorigeInc = incVoorMaand(mnd === 0 ? 11 : mnd - 1, mnd === 0 ? jaar - 1 : jaar);
  // Winst altijd excl. BTW: de BTW op inkomsten is van de Belastingdienst, niet van de salon
  const inMaand = (x, m, j) => { const d = new Date(x.datum); return d.getMonth() === m && d.getFullYear() === j; };
  const winst = inkomsten.filter(x => inMaand(x, mnd, jaar)).reduce((s, x) => s + (parseFloat(x.exclBtw) || 0), 0)
    - uitgaven.filter(x => inMaand(x, mnd, jaar)).reduce((s, x) => s + (parseFloat(x.bedragExcl) || 0), 0);
  const allInc = inkomsten.filter(x => new Date(x.datum).getFullYear() === jaar).reduce((s, x) => s + (parseFloat(x.prijs) || 0), 0);
  const jaarWinst = inkomsten.filter(x => new Date(x.datum).getFullYear() === jaar).reduce((s, x) => s + (parseFloat(x.exclBtw) || 0), 0)
    - uitgaven.filter(x => new Date(x.datum).getFullYear() === jaar).reduce((s, x) => s + (parseFloat(x.bedragExcl) || 0), 0);

  // Maandvergelijking
  const groei = vorigeInc > 0 ? ((dezeInc - vorigeInc) / vorigeInc * 100) : null;

  // Laatste 6 maanden voor grafiek
  const grafiekData = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(jaar, mnd - 5 + i, 1);
    const inc = incVoorMaand(d.getMonth(), d.getFullYear());
    return { label: MAAND_KORT[d.getMonth()], inc };
  });
  const maxInc = Math.max(...grafiekData.map(d => d.inc), 1);

  // Slimme stats
  const dezeBehandelingen = inkomsten.filter(x => { const d = new Date(x.datum); return d.getMonth() === mnd && d.getFullYear() === jaar; });
  const gemiddeld = dezeBehandelingen.length > 0 ? dezeInc / dezeBehandelingen.length : 0;
  const zestigDagenGeleden = zestigDagenGeledenStr();
  const actieveKlanten = new Set(inkomsten.filter(x => x.datum >= zestigDagenGeleden && x.klant).map(x => x.klant)).size;
  const besteMaxInc = Math.max(...Array.from({length:12},(_,i) => incVoorMaand(i, jaar)));
  const besteMaand = Array.from({length:12},(_,i) => ({ naam: MAAND_KORT[i], inc: incVoorMaand(i,jaar) })).find(m => m.inc === besteMaxInc);

  // Vandaag afspraken — alleen nog komende (of nu lopende) afspraken tonen
  const nuMinuten = now.getHours() * 60 + now.getMinutes();
  const vandaagAfspraken = (afspraken || []).filter(a => {
    if (a.datum !== TODAY || a.status === "geannuleerd") return false;
    const [u, m] = (a.tijdstip || "00:00").split(":").map(Number);
    const eindMinuten = ((u || 0) * 60 + (m || 0)) + (parseInt(a.duurMinuten) || 60);
    return eindMinuten > nuMinuten;
  }).sort((a,b) => (a.tijdstip || "").localeCompare(b.tijdstip || ""));

  // BTW per kwartaal: wat moet er opzij, en wanneer moet de aangifte binnen zijn
  const btwVanKwartaal = (j, q) => {
    const inQ = (x) => { const d = new Date(x.datum); return d.getFullYear() === j && Math.floor(d.getMonth() / 3) === q; };
    const ontvangen = inkomsten.filter(inQ).reduce((s, x) => s + (parseFloat(x.btw) || 0), 0);
    const voorbelasting = uitgaven.filter(inQ).reduce((s, x) => s + ((parseFloat(x.bedragIncl) || 0) - (parseFloat(x.bedragExcl) || 0)), 0);
    return +(ontvangen - voorbelasting).toFixed(2);
  };
  const aangifteDeadline = (j, q) => new Date(j, q * 3 + 4, 0); // laatste dag van de maand na het kwartaal
  const huidigQ = Math.floor(mnd / 3);
  const vorigQ = huidigQ === 0 ? { j: jaar - 1, q: 3 } : { j: jaar, q: huidigQ - 1 };
  const vorigDeadline = aangifteDeadline(vorigQ.j, vorigQ.q);
  const dagenTotDeadline = Math.ceil((vorigDeadline - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  const vorigOpen = dagenTotDeadline >= 0;
  const vorigBedrag = btwVanKwartaal(vorigQ.j, vorigQ.q);
  const lopendBedrag = btwVanKwartaal(jaar, huidigQ);

  const behandelingCount = {};
  inkomsten.forEach(x => {
    (x.behandeling || "").split(" + ").map(b => b.trim()).filter(Boolean)
      .forEach(b => { behandelingCount[b] = (behandelingCount[b] || 0) + 1; });
  });
  const topBeh = Object.entries(behandelingCount).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const maandNaam = now.toLocaleDateString("nl-NL", { month: "long" });
  const nognietBeoordeeld = kleuren.filter(k => !k.beoordeling).length;

  return (
    <div>
      <div style={{ fontSize: 24, fontWeight: 900, color: "#fff", marginBottom: 2 }}>Hoi Isolde! 💅</div>
      <div style={{ color: C.muted, fontSize: 13, marginBottom: 18 }}>
        {now.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" })}
      </div>

      {/* Vandaag afspraken */}
      {vandaagAfspraken.length > 0 && (
        <Card style={{ background: "rgba(99,102,241,0.08)", border: "1px solid rgba(99,102,241,0.25)", marginBottom: 12 }}
          onClick={() => onNavigate?.("planning")}>
          <div style={{ fontSize: 11, fontWeight: 800, color: "#818cf8", letterSpacing: 1, textTransform: "uppercase", marginBottom: 8 }}>
            📅 Vandaag — {vandaagAfspraken.length} {vandaagAfspraken.length !== 1 ? "afspraken" : "afspraak"}
          </div>
          {vandaagAfspraken.slice(0, 3).map(a => (
            <div key={a.id} style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
              <span style={{ fontSize: 13, color: "#e2d0f8" }}>{a.tijdstip} · {a.klantNaam || a.behandeling}</span>
              {a.behandeling && a.klantNaam && <span style={{ fontSize: 11, color: C.muted }}>{a.behandeling}</span>}
            </div>
          ))}
        </Card>
      )}

      {/* BTW opzij zetten + aangifte-deadline */}
      <Card onClick={() => onNavigate?.("btw")} style={{
        background: vorigOpen && dagenTotDeadline <= 7 ? "rgba(251,146,60,0.10)" : "rgba(255,255,255,0.05)",
        border: `1px solid ${vorigOpen && dagenTotDeadline <= 7 ? "rgba(251,146,60,0.35)" : C.border}`, marginBottom: 12 }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: C.label, letterSpacing: 1, textTransform: "uppercase", marginBottom: 8 }}>
          🧾 BTW
        </div>
        {vorigOpen && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#fff" }}>Aangifte Q{vorigQ.q + 1} {vorigQ.j}</div>
              <div style={{ fontSize: 11, color: dagenTotDeadline <= 7 ? C.orange : C.muted }}>
                uiterlijk {vorigDeadline.toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "long" })}
                {" · "}{dagenTotDeadline === 0 ? "vandaag!" : `nog ${dagenTotDeadline} ${dagenTotDeadline === 1 ? "dag" : "dagen"}`}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 17, fontWeight: 900, color: vorigBedrag > 0 ? C.red : C.green }}>{fmt(Math.abs(vorigBedrag))}</div>
              <div style={{ fontSize: 10, color: C.muted }}>{vorigBedrag > 0 ? "te betalen" : "terug te krijgen"}</div>
            </div>
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10,
          paddingTop: vorigOpen ? 8 : 0, borderTop: vorigOpen ? "1px solid rgba(255,255,255,0.06)" : "none" }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#fff" }}>Lopend Q{huidigQ + 1} {jaar}</div>
            <div style={{ fontSize: 11, color: C.muted }}>
              aangifte uiterlijk {aangifteDeadline(jaar, huidigQ).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" })}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 17, fontWeight: 900, color: lopendBedrag > 0 ? C.orange : C.green }}>{fmt(Math.abs(lopendBedrag))}</div>
            <div style={{ fontSize: 10, color: C.muted }}>{lopendBedrag > 0 ? "zet opzij" : "verwachte teruggave"}</div>
          </div>
        </div>
      </Card>

      {/* Maand stats + vergelijking */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
        <div style={{ background: `${C.green}18`, border: `1px solid ${C.green}30`, borderRadius: 18, padding: "16px 14px" }}>
          <div style={{ fontSize: 11, color: C.green, fontWeight: 700, marginBottom: 4 }}>↑ Inkomsten</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>{fmt(dezeInc)}</div>
          {groei !== null && (
            <div style={{ fontSize: 10, color: groei >= 0 ? C.green : C.red, marginTop: 4, fontWeight: 700 }}>
              {groei >= 0 ? "▲" : "▼"} {Math.abs(groei).toFixed(0)}% vs vorige maand
            </div>
          )}
        </div>
        <div style={{ background: `${C.red}18`, border: `1px solid ${C.red}30`, borderRadius: 18, padding: "16px 14px" }}>
          <div style={{ fontSize: 11, color: C.red, fontWeight: 700, marginBottom: 4 }}>↓ Uitgaven</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>{fmt(dezeUit)}</div>
          <div style={{ fontSize: 10, color: C.muted, marginTop: 4 }}>{maandNaam}</div>
        </div>
      </div>

      {/* Winst */}
      <Card style={{
        background: winst >= 0 ? "linear-gradient(135deg,#a855f718,#e879f910)" : "linear-gradient(135deg,#f8717118,#dc262610)",
        border: `1px solid ${winst >= 0 ? "#a855f740" : "#f8717140"}`,
      }}>
        <div style={{ fontSize: 12, color: winst >= 0 ? C.purple : C.red, fontWeight: 700, marginBottom: 4 }}>
          {winst >= 0 ? "✨ Winst deze maand" : "⚠️ Verlies deze maand"} <span style={{ fontWeight: 400, opacity: 0.7 }}>(excl. BTW)</span>
        </div>
        <div style={{ fontSize: 34, fontWeight: 900, color: "#fff" }}>{fmt(winst)}</div>
      </Card>

      {/* 6-maanden grafiek */}
      <Card>
        <SectionTitle>Inkomsten — laatste 6 maanden</SectionTitle>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 80 }}>
          {grafiekData.map(({ label, inc }, i) => {
            const hoogte = maxInc > 0 ? Math.max(4, Math.round(inc / maxInc * 72)) : 4;
            const isHuidig = i === 5;
            return (
              <div key={label} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                <div style={{ fontSize: 9, color: isHuidig ? C.green : C.muted, fontWeight: isHuidig ? 800 : 400 }}>
                  {inc > 0 ? (inc >= 1000 ? `${(inc/1000).toFixed(1)}k` : fmt(inc).replace("€","").trim()) : ""}
                </div>
                <div style={{ width: "100%", height: hoogte, borderRadius: "4px 4px 0 0",
                  background: isHuidig ? `linear-gradient(180deg,${C.green},#16a34a)` : "rgba(168,85,247,0.4)",
                  minHeight: 4 }} />
                <div style={{ fontSize: 9, color: isHuidig ? "#fff" : C.muted, fontWeight: isHuidig ? 800 : 400 }}>{label}</div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Slimme stats */}
      <Card>
        <SectionTitle>Inzichten {jaar}</SectionTitle>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          {[
            { label: "Jaaromzet", value: fmt(allInc), color: C.green },
            { label: "Jaarwinst", value: fmt(jaarWinst), color: C.purple, sub: "excl. BTW" },
            { label: "Gem. per behandeling", value: gemiddeld > 0 ? fmt(gemiddeld) : "—", color: "#e2d0f8" },
            { label: "Actieve klanten", value: `${actieveKlanten} klant${actieveKlanten !== 1 ? "en" : ""}`, color: "#60a5fa", sub: "laatste 60 dagen" },
            ...(besteMaand && besteMaand.inc > 0 ? [{ label: "Beste maand", value: besteMaand.naam, color: C.orange, sub: fmt(besteMaand.inc) }] : []),
            { label: "Behandelingen", value: `${dezeBehandelingen.length}×`, color: C.pink, sub: `deze ${maandNaam}` },
          ].map(({ label, value, color, sub }) => (
            <div key={label}>
              <div style={{ fontSize: 10, color: C.muted, marginBottom: 2 }}>{label}</div>
              <div style={{ fontSize: 15, fontWeight: 800, color }}>{value}</div>
              {sub && <div style={{ fontSize: 10, color: C.muted }}>{sub}</div>}
            </div>
          ))}
        </div>
      </Card>

      {/* Top behandelingen */}
      {topBeh.length > 0 && (
        <Card>
          <SectionTitle>Populairste behandelingen</SectionTitle>
          {topBeh.map(([naam, count], i) => (
            <div key={naam} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: i < 2 ? 10 : 0 }}>
              <div style={{ width: 28, height: 28, borderRadius: 9, fontSize: 13, fontWeight: 900,
                background: ["#e879f920","#a855f720","#7c3aed20"][i],
                color: ["#e879f9","#a855f7","#c4b5fd"][i],
                display: "flex", alignItems: "center", justifyContent: "center" }}>{i + 1}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, color: "#e2d0f8" }}>{naam}</div>
                <div style={{ height: 3, background: "rgba(255,255,255,0.1)", borderRadius: 2, marginTop: 4 }}>
                  <div style={{ height: "100%", width: `${Math.round(count / (topBeh[0]?.[1]||1) * 100)}%`,
                    background: ["#e879f9","#a855f7","#c4b5fd"][i], borderRadius: 2 }} />
                </div>
              </div>
              <Badge color={C.purple}>{count}×</Badge>
            </div>
          ))}
        </Card>
      )}

      {/* Kleuren hint */}
      {nognietBeoordeeld > 0 && (
        <Card style={{ background: "#fb923c18", border: "1px solid #fb923c30" }}>
          <div style={{ fontSize: 13, color: C.orange }}>
            🎨 {nognietBeoordeeld} kleur{nognietBeoordeeld > 1 ? "en" : ""} nog niet beoordeeld
          </div>
        </Card>
      )}

      {/* Recente inkomsten */}
      {inkomsten.length > 0 && (
        <Card>
          <SectionTitle>Recente inkomsten</SectionTitle>
          {[...inkomsten].sort((a, b) => new Date(b.datum) - new Date(a.datum)).slice(0, 3).map(x => (
            <div key={x.id} style={{ display: "flex", justifyContent: "space-between",
              alignItems: "center", marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#fff" }}>{x.behandeling}</div>
                <div style={{ fontSize: 11, color: C.muted }}>{fmtDate(x.datum)}{x.klant ? ` · ${x.klant}` : ""}</div>
              </div>
              <div style={{ fontSize: 15, fontWeight: 800, color: C.green }}>{fmt(x.prijs)}</div>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// INKOMSTEN
// ════════════════════════════════════════════════════════════════════════════
// ── Foto's van het resultaat (op de NAS in fotos/jaar/maand) ─────────────────
// Telefoonfoto's verkleinen tot max. 1600 px JPEG; lukt dat niet (bijv. HEIC), dan het origineel uploaden
async function verkleinFoto(bestand) {
  try {
    const bitmap = await createImageBitmap(bestand);
    const schaal = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * schaal);
    canvas.height = Math.round(bitmap.height * schaal);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(r => canvas.toBlob(r, "image/jpeg", 0.85));
    if (!blob) return bestand;
    return new File([blob], (bestand.name || "foto").replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return bestand;
  }
}
const uploadFoto = async (bestand, datum, klant, behandeling) =>
  uploadNaarNAS(await verkleinFoto(bestand), "foto", datum, 0, klant, behandeling, "fotos");

function FotoDuim({ pad, grootte = 56, onVerwijder }) {
  const url = getBewijsstukUrl(pad);
  const [fout, setFout] = useState(false);
  return (
    <div style={{ position: "relative", width: grootte, height: grootte, flexShrink: 0 }}>
      {url && !fout
        ? <img src={url} alt="Foto van de behandeling" loading="lazy" onError={() => setFout(true)}
            onClick={() => window.open(url, "_blank")}
            style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: 8, cursor: "pointer", border: `1px solid ${C.border}` }} />
        : <div title="Foto niet bereikbaar (staat de NUC aan?)" style={{ width: "100%", height: "100%", borderRadius: 8,
            background: "rgba(255,255,255,0.06)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>📷</div>}
      {onVerwijder && (
        <button type="button" onClick={onVerwijder} aria-label="Foto weghalen" style={{ position: "absolute", top: -6, right: -6,
          width: 20, height: 20, borderRadius: 10, border: "none", background: C.red, color: "#fff", fontSize: 11,
          cursor: "pointer", lineHeight: "20px", padding: 0 }}>✕</button>
      )}
    </div>
  );
}

// ── Bon upload knop (gedeeld door Inkomsten en Uitgaven) ─────────────────────
function BonUpload({ onUploaded, datum, bedrag, type, uploading, setUploading, naam, omschrijving }) {
  const fileRef = useRef(null);

  const handleBestand = async (bestand) => {
    if (!bestand) return;
    setUploading(true);
    try {
      const pad = await uploadNaarNAS(bestand, type, datum, bedrag, naam, omschrijving);
      onUploaded(pad);
    } catch (e) {
      alert("Upload mislukt: " + e.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 12, color: C.label, marginBottom: 5, fontWeight: 700 }}>Bewijsstuk (optioneel)</div>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={() => fileRef.current?.click()} disabled={uploading}
          style={{ flex: 1, background: "rgba(255,255,255,0.07)", border: "1.5px dashed rgba(255,255,255,0.2)",
            borderRadius: 12, padding: "12px", color: C.muted, cursor: "pointer",
            fontSize: 13, fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          {uploading ? "⏳ Uploaden..." : "📎 Foto of PDF kiezen"}
        </button>
        {/* Geen capture-attribuut: dan biedt de telefoon camera, fotobibliotheek én bestanden (PDF) aan */}
        <input ref={fileRef} type="file" accept="image/*,application/pdf"
          style={{ display: "none" }}
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; handleBestand(f); }} />
      </div>
    </div>
  );
}

function Inkomsten({ data, prijslijst, klanten, onAdd, onDelete, onEdit, onMaakFactuur, onAddKlant }) {
  const [modal, setModal] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [search, setSearch] = useState("");
  const [uploading, setUploading] = useState(false);
  const [nieuweKlant, setNieuweKlant] = useState(null);
  const LEEG_INC = { datum: TODAY, behandeling: "", klant: "", betaalwijze: "", prijs: "", bonPad: "" };
  const [form, setForm] = useState(LEEG_INC);
  const [btwModus, setBtwModus] = useState("incl"); // "incl" of "excl"

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // Bereken altijd de drie waarden vanuit het ingevoerde bedrag + modus
  const berekenBtw = (invoer, modus) => {
    const n = parseFloat(invoer) || 0;
    if (modus === "excl") {
      return { prijs: +(n * 1.21).toFixed(2), btw: +(n * 0.21).toFixed(2), exclBtw: n };
    }
    return { prijs: n, btw: +(n / 1.21 * 0.21).toFixed(2), exclBtw: +(n / 1.21).toFixed(2) };
  };

  const openEdit = (item) => {
    setEditItem(item);
    setBtwModus("incl");
    setForm({ datum: item.datum, behandeling: item.behandeling, klant: item.klant || "",
      betaalwijze: item.betaalwijze || "", prijs: item.prijs, bonPad: item.bonPad || "" });
    setModal(true);
  };

  const handleBeh = (naam) => {
    const p = prijslijst.find(x => x.naam === naam);
    set("behandeling", naam);
    if (p?.prijs && !editItem) {
      setBtwModus("incl");
      set("prijs", p.prijs);
    }
  };

  const submit = () => {
    if (!form.behandeling || !form.prijs || !form.datum) return;
    const { prijs, btw, exclBtw } = berekenBtw(form.prijs, btwModus);
    const item = { datum: form.datum, behandeling: form.behandeling,
      klant: form.klant, betaalwijze: form.betaalwijze, bonPad: form.bonPad,
      prijs, btw, exclBtw };
    if (editItem) { onEdit({ ...editItem, ...item }); }
    else { onAdd({ id: uid(), ...item }); }
    // Check of ingevulde naam een nieuwe klant is
    if (form.klant && !klanten.some(k =>
      `${k.voornaam} ${k.achternaam}`.trim().toLowerCase() === form.klant.trim().toLowerCase()
    )) {
      setNieuweKlant(form.klant.trim());
    }
    setModal(false); setEditItem(null); setForm(LEEG_INC); setBtwModus("incl");
  };

  const filtered = [...data]
    .sort((a, b) => new Date(b.datum) - new Date(a.datum))
    .filter(x => !search || x.behandeling?.toLowerCase().includes(search.toLowerCase())
      || x.klant?.toLowerCase().includes(search.toLowerCase()));

  const totaal = filtered.reduce((s, x) => s + (parseFloat(x.prijs) || 0), 0);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>Inkomsten</div>
        <Btn onClick={() => { setEditItem(null); setForm(LEEG_INC); setModal(true); }} small>+ Toevoegen</Btn>
      </div>

      {/* Nieuwe klant melding */}
      {nieuweKlant && (
        <Card style={{ background: "rgba(251,146,60,0.1)", border: "1px solid rgba(251,146,60,0.3)", marginBottom: 12 }}>
          <div style={{ fontSize: 13, color: C.orange, marginBottom: 10 }}>
            👤 <strong>{nieuweKlant}</strong> staat nog niet in je relaties.
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Btn small onClick={() => {
              const delen = nieuweKlant.split(" ");
              onAddKlant({ id: uid(), voornaam: delen[0] || nieuweKlant, achternaam: delen.slice(1).join(" "), telefoon: "", email: "", vasteBeh: "", notities: "" });
              setNieuweKlant(null);
            }}>Toevoegen aan relaties</Btn>
            <Btn small variant="ghost" onClick={() => setNieuweKlant(null)}>Overslaan</Btn>
          </div>
        </Card>
      )}

      {data.length > 0 && (
        <>
          <SearchBar value={search} onChange={setSearch} placeholder="Zoek op behandeling of klant..." />
          <div style={{ fontSize: 13, color: C.muted, marginBottom: 12 }}>
            {filtered.length} boeking{filtered.length !== 1 ? "en" : ""} · totaal {fmt(totaal)}
          </div>
        </>
      )}

      {filtered.length === 0
        ? <EmptyState icon="💰" text="Nog geen inkomsten geregistreerd" />
        : filtered.map(item => (
          <Card key={item.id}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: "#fff", marginBottom: 3 }}>{item.behandeling}</div>
                <div style={{ fontSize: 12, color: C.muted, marginBottom: 8 }}>
                  {fmtDate(item.datum)}{item.klant ? ` · ${item.klant}` : ""}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {item.betaalwijze && <Badge color="#6366f1">{item.betaalwijze}</Badge>}
                  <Badge color="#84cc16">excl. {fmt(item.exclBtw)}</Badge>
                  {item.bonPad && (
                    <span onClick={() => { const u = getBewijsstukUrl(item.bonPad); if (u) window.open(u, "_blank"); }}
                      style={{ cursor: "pointer" }}>
                      <Badge color="#22c55e">📎 bon</Badge>
                    </span>
                  )}
                  {item.bankVerifieerd && <Badge color="#60a5fa">🏦 {item.bankDatum ? fmtDate(item.bankDatum) : "Knab"}</Badge>}
                </div>
              </div>
              <div style={{ textAlign: "right", flexShrink: 0 }}>
                <div style={{ fontSize: 20, fontWeight: 900, color: C.green }}>{fmt(item.prijs)}</div>
                <div style={{ fontSize: 10, color: C.muted }}>BTW {fmt(item.btw)}</div>
                <div style={{ display: "flex", gap: 8, marginTop: 4, justifyContent: "flex-end" }}>
                  <button onClick={() => onMaakFactuur(item)} title="Factuur maken"
                    style={{ background: "none", border: "none", color: "rgba(99,168,233,0.7)", cursor: "pointer", fontSize: 15 }}>🧾</button>
                  <button onClick={() => openEdit(item)}
                    style={{ background: "none", border: "none", color: "rgba(200,168,233,0.6)", cursor: "pointer", fontSize: 15 }}>✏️</button>
                  <button onClick={() => setConfirmId(item.id)}
                    style={{ background: "none", border: "none", color: "rgba(248,113,113,0.5)", cursor: "pointer", fontSize: 15 }}>🗑</button>
                </div>
              </div>
            </div>
          </Card>
        ))
      }

      <ConfirmDialog open={!!confirmId} message="Dit inkomen wordt permanent verwijderd."
        onCancel={() => setConfirmId(null)}
        onConfirm={() => { onDelete("inkomsten", confirmId); setConfirmId(null); }} />
      <Modal open={modal} onClose={() => { setModal(false); setEditItem(null); }} title={editItem ? "Inkomen bewerken" : "Inkomen toevoegen"}>
        <Input label="Datum" type="date" value={form.datum} onChange={e => set("datum", e.target.value)} />
        <Select label="Behandeling" value={form.behandeling} onChange={e => handleBeh(e.target.value)}
          options={[
            // Een behandeling die niet (meer) in de prijslijst staat, bijv. uit de bank of een afspraak met meerdere behandelingen
            ...(form.behandeling && !prijslijst.some(p => p.naam === form.behandeling) ? [{ value: form.behandeling, label: form.behandeling }] : []),
            ...prijslijst.filter(p => p.naam).map(p => ({
              value: p.naam, label: p.naam + (p.prijs ? ` — ${fmt(p.prijs)}` : ""),
            })),
          ]} />
        <Field label={`Prijs ${btwModus === "incl" ? "incl." : "excl."} BTW (€)`}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="number" step="0.01" min="0" value={form.prijs}
              onChange={e => set("prijs", e.target.value)} placeholder="0.00"
              style={{ ...inputStyle, flex: 1 }}
              onFocus={e => e.target.style.borderColor = C.pink}
              onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
              onWheel={e => e.target.blur()} />
            <div style={{ display: "flex", borderRadius: 10, overflow: "hidden", border: "1.5px solid rgba(255,255,255,0.15)", flexShrink: 0 }}>
              {["incl", "excl"].map(m => (
                <button key={m} onClick={() => setBtwModus(m)} type="button" style={{
                  padding: "8px 12px", fontSize: 12, fontWeight: 700, border: "none",
                  cursor: "pointer", fontFamily: "inherit",
                  background: btwModus === m ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.07)",
                  color: btwModus === m ? "#fff" : C.muted,
                }}>{m}</button>
              ))}
            </div>
          </div>
        </Field>
        {form.prijs > 0 && (() => {
          const { prijs, btw, exclBtw } = berekenBtw(form.prijs, btwModus);
          return (
            <div style={{ fontSize: 12, color: C.muted, marginTop: -10, marginBottom: 14, display: "flex", gap: 12 }}>
              <span>Incl.: <span style={{ color: C.green, fontWeight: 700 }}>{fmt(prijs)}</span></span>
              <span>Excl.: {fmt(exclBtw)}</span>
              <span>BTW: {fmt(btw)}</span>
            </div>
          );
        })()}
        <Field label="Klant (optioneel)">
          <input
            list="klant-suggesties"
            value={form.klant}
            onChange={e => set("klant", e.target.value)}
            placeholder="Typ of kies een klant..."
            style={{ ...inputStyle }}
            onFocus={e => e.target.style.borderColor = C.pink}
            onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
          />
          <datalist id="klant-suggesties">
            {klanten.map(k => {
              const naam = `${k.voornaam} ${k.achternaam}`.trim();
              return <option key={k.id} value={naam} />;
            })}
          </datalist>
        </Field>
        <Select label="Betaalwijze" value={form.betaalwijze} onChange={e => set("betaalwijze", e.target.value)}
          options={BETAALWIJZE} />
        <BonUpload type="inkomen" datum={form.datum} bedrag={form.prijs}
          naam={form.klant} omschrijving={form.behandeling}
          uploading={uploading} setUploading={setUploading}
          onUploaded={pad => set("bonPad", pad)} />
        {form.bonPad && (
          <div style={{ fontSize: 12, color: C.green, marginBottom: 14 }}>
            ✓ Bewijsstuk opgeslagen op NAS
          </div>
        )}
        <Btn onClick={submit} fullWidth disabled={!form.behandeling || !form.prijs || uploading} style={{ marginTop: 4 }}>
          Opslaan
        </Btn>
      </Modal>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// UITGAVEN
// ════════════════════════════════════════════════════════════════════════════
function Uitgaven({ data, leveranciers, onAdd, onDelete, onEdit }) {
  const [modal, setModal] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [search, setSearch] = useState("");
  const [uploading, setUploading] = useState(false);
  const LEEG_UIT = { datum: TODAY, categorie: "", omschrijving: "", leverancier: "", betaalwijze: "", bedrag: "", bonPad: "", notitie: "", btwVerlegd: false, btwVerlegdPerc: 21, btwVerlegdType: "4b", btwTarief: 21, eigenAuto: false };
  const [form, setForm] = useState(LEEG_UIT);
  // Op een bon staat bijna altijd het bedrag incl. BTW, dus daar beginnen we mee
  const [btwModus, setBtwModus] = useState("incl");
  const [kwartaal, setKwartaal] = useState("alle");
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // Op verzekeringen en bankkosten zit geen BTW (dus ook niets terug te vragen)
  const BTW_VRIJ = ["Verzekering", "Bankkosten Knab"];
  const kiesCategorie = (cat) => setForm(f => ({
    ...f, categorie: cat, eigenAuto: cat === "Vervoer" ? f.eigenAuto : false,
    btwTarief: BTW_VRIJ.includes(cat) ? 0 : (f.btwTarief === 0 ? 21 : f.btwTarief),
  }));

  const berekenUit = (invoer, modus, tarief = form.btwTarief) => {
    const n = parseFloat(invoer) || 0;
    const factor = 1 + (Number(tarief) || 0) / 100;
    if (modus === "incl") {
      return { bedragExcl: +(n / factor).toFixed(2), bedragIncl: n };
    }
    return { bedragExcl: n, bedragIncl: +(n * factor).toFixed(2) };
  };

  // Tarief van een bestaande uitgave: opgeslagen, of afgeleid uit incl/excl (oude boekingen)
  const tariefVan = (item) => {
    if (item.btwTarief !== undefined) return item.btwTarief;
    if (item.btwVerlegd || !item.bedragExcl) return 21;
    const pct = (item.bedragIncl / item.bedragExcl - 1) * 100;
    return [0, 9, 21].reduce((best, t) => Math.abs(t - pct) < Math.abs(best - pct) ? t : best, 21);
  };

  const openEdit = (item) => {
    setEditItem(item);
    setBtwModus("incl");
    setForm({ datum: item.datum, categorie: item.categorie, omschrijving: item.omschrijving || "",
      leverancier: item.leverancier || "", betaalwijze: item.betaalwijze || "",
      bedrag: item.btwVerlegd ? item.bedragExcl : item.bedragIncl, // verlegd: factuurbedrag = excl bonPad: item.bonPad || "", notitie: item.notitie || "",
      btwVerlegd: item.btwVerlegd || false, btwVerlegdPerc: item.btwVerlegdPerc || 21,
      btwVerlegdType: item.btwVerlegdType || "4b", btwTarief: tariefVan(item), eigenAuto: !!item.eigenAuto });
    setModal(true);
  };

  const submit = () => {
    if (!form.categorie || !form.bedrag || !form.datum) return;
    let bedragExcl, bedragIncl;
    if (form.btwVerlegd) {
      // EU-aankoop: leverancier rekent geen BTW — factuurprijs IS het excl. bedrag
      bedragExcl = parseFloat(form.bedrag) || 0;
      bedragIncl = bedragExcl; // geen BTW op de factuur
    } else if (editItem && btwModus === "incl" && parseFloat(form.bedrag) === editItem.bedragIncl && !editItem.btwVerlegd
      && Number(form.btwTarief) === tariefVan(editItem)) {
      // Bedrag en tarief niet aangepast: bedragen precies laten zoals ze waren (geen afrondingsverschil)
      ({ bedragExcl, bedragIncl } = editItem);
    } else {
      ({ bedragExcl, bedragIncl } = berekenUit(form.bedrag, btwModus));
    }
    const btwVerlegdBedrag = form.btwVerlegd ? +(bedragExcl * form.btwVerlegdPerc / 100).toFixed(2) : 0;
    const item = { datum: form.datum, categorie: form.categorie, omschrijving: form.omschrijving,
      leverancier: form.leverancier, betaalwijze: form.betaalwijze, bonPad: form.bonPad,
      notitie: form.notitie, btwVerlegd: form.btwVerlegd, btwVerlegdPerc: form.btwVerlegdPerc,
      btwVerlegdType: form.btwVerlegdType, btwVerlegdBedrag, bedragExcl, bedragIncl,
      btwTarief: form.btwVerlegd ? 0 : Number(form.btwTarief),
      eigenAuto: form.categorie === "Vervoer" && !!form.eigenAuto };
    if (editItem) { onEdit({ ...editItem, ...item }); }
    else { onAdd({ id: uid(), ...item }); }
    setModal(false); setEditItem(null); setForm(LEEG_UIT); setBtwModus("incl");
  };

  // Kwartaal van een datum, bijv. "2026-4" (sorteert goed en is makkelijk te tonen)
  const kwVan = (datum) => datum ? `${datum.slice(0, 4)}-${Math.floor((parseInt(datum.slice(5, 7)) - 1) / 3) + 1}` : "";
  const kwNaam = (kw) => { const [j, q] = kw.split("-"); return `Q${q} ${j}`; };
  const kwPeriode = (kw) => ["jan – mrt", "apr – jun", "jul – sep", "okt – dec"][Number(kw.split("-")[1]) - 1] || "";
  const kwartalen = [...new Set(data.map(x => kwVan(x.datum)).filter(Boolean))].sort().reverse();
  const btwVan = (x) => x.btwVerlegd ? 0 : (parseFloat(x.bedragIncl) || 0) - (parseFloat(x.bedragExcl) || 0);

  const filtered = [...data]
    .sort((a, b) => new Date(b.datum) - new Date(a.datum))
    .filter(x => kwartaal === "alle" || kwVan(x.datum) === kwartaal)
    .filter(x => !search || x.categorie?.toLowerCase().includes(search.toLowerCase())
      || x.omschrijving?.toLowerCase().includes(search.toLowerCase())
      || x.leverancier?.toLowerCase().includes(search.toLowerCase()));

  const totaal = filtered.reduce((s, x) => s + (parseFloat(x.bedragIncl) || 0), 0);
  const totaalBtw = filtered.reduce((s, x) => s + btwVan(x), 0);

  // Per kwartaal: aantal, totaal incl. en BTW die je terugkrijgt
  const perKwartaal = {};
  for (const x of filtered) {
    const kw = kwVan(x.datum);
    const t = perKwartaal[kw] || (perKwartaal[kw] = { aantal: 0, incl: 0, excl: 0, btw: 0 });
    t.aantal++; t.incl += parseFloat(x.bedragIncl) || 0; t.excl += parseFloat(x.bedragExcl) || 0; t.btw += btwVan(x);
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>Uitgaven</div>
        <Btn onClick={() => { setEditItem(null); setForm(LEEG_UIT); setBtwModus("incl"); setModal(true); }} small>+ Toevoegen</Btn>
      </div>

      {data.length > 0 && (
        <>
          <SearchBar value={search} onChange={setSearch} placeholder="Zoek op categorie, omschrijving..." />
          {kwartalen.length > 0 && (
            <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 4, marginBottom: 10 }}>
              {["alle", ...kwartalen].map(kw => (
                <button key={kw} type="button" onClick={() => setKwartaal(kw)} style={{
                  flexShrink: 0, padding: "6px 12px", borderRadius: 10, fontSize: 12, fontWeight: 700,
                  border: "none", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap",
                  background: kwartaal === kw ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.08)",
                  color: kwartaal === kw ? "#fff" : C.muted,
                }}>{kw === "alle" ? "Alles" : kwNaam(kw)}</button>
              ))}
            </div>
          )}
          <div style={{ fontSize: 13, color: C.muted, marginBottom: 12 }}>
            {filtered.length} uitgave{filtered.length !== 1 ? "n" : ""} · totaal {fmt(totaal)}
            {totaalBtw > 0 && <> · BTW terug {fmt(totaalBtw)}</>}
          </div>
        </>
      )}

      {filtered.length === 0
        ? <EmptyState icon="🧾" text={data.length ? "Geen uitgaven gevonden" : "Nog geen uitgaven geregistreerd"} />
        : filtered.map((item, i) => (
          <Fragment key={item.id}>
          {(i === 0 || kwVan(filtered[i - 1].datum) !== kwVan(item.datum)) && (() => {
            const kw = kwVan(item.datum), t = perKwartaal[kw];
            return (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10,
                margin: i === 0 ? "4px 2px 8px" : "18px 2px 8px", paddingBottom: 6, borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                <div>
                  <span style={{ fontSize: 15, fontWeight: 900, color: "#fff" }}>{kwNaam(kw)}</span>
                  <span style={{ fontSize: 11, color: C.muted, marginLeft: 6 }}>{kwPeriode(kw)} · {t.aantal} uitgave{t.aantal !== 1 ? "n" : ""}</span>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 800, color: C.red }}>{fmt(t.incl)}</div>
                  <div style={{ fontSize: 10, color: C.muted }}>excl. {fmt(t.excl)} · BTW {fmt(t.btw)}</div>
                </div>
              </div>
            );
          })()}
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: "#fff", marginBottom: 3 }}>
                  {item.omschrijving || item.categorie}
                </div>
                <div style={{ fontSize: 12, color: C.muted, marginBottom: 8 }}>
                  {fmtDate(item.datum)}{item.leverancier ? ` · ${item.leverancier}` : ""}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <Badge color={C.orange}>{item.categorie}</Badge>
                  {item.betaalwijze && <Badge color="#6366f1">{item.betaalwijze}</Badge>}
                  {item.bonPad && (
                    <span onClick={() => { const u = getBewijsstukUrl(item.bonPad); if (u) window.open(u, "_blank"); }}
                      style={{ cursor: "pointer" }}>
                      <Badge color="#22c55e">📎 bon</Badge>
                    </span>
                  )}
                  {item.bankVerifieerd && <Badge color="#60a5fa">🏦 {item.bankDatum ? fmtDate(item.bankDatum) : "Knab"}</Badge>}
                  {item.btwVerlegd && <Badge color="#f59e0b">🇧🇪 BTW verlegd {item.btwVerlegdPerc}%</Badge>}
                  {item.eigenAuto && <Badge color="#94a3b8">🚗 eigen auto</Badge>}
                </div>
                {item.notitie && <div style={{ fontSize: 12, color: C.muted, marginTop: 6 }}>{item.notitie}</div>}
              </div>
              <div style={{ textAlign: "right", flexShrink: 0 }}>
                <div style={{ fontSize: 20, fontWeight: 900, color: C.red }}>{fmt(item.bedragIncl)}</div>
                <div style={{ fontSize: 10, color: C.muted }}>excl. {fmt(item.bedragExcl)}</div>
                <div style={{ display: "flex", gap: 8, marginTop: 4, justifyContent: "flex-end" }}>
                  <button onClick={() => openEdit(item)}
                    style={{ background: "none", border: "none", color: "rgba(200,168,233,0.6)", cursor: "pointer", fontSize: 15 }}>✏️</button>
                  <button onClick={() => setConfirmId(item.id)}
                    style={{ background: "none", border: "none", color: "rgba(248,113,113,0.5)", cursor: "pointer", fontSize: 15 }}>🗑</button>
                </div>
              </div>
            </div>
          </Card>
          </Fragment>
        ))
      }

      <ConfirmDialog open={!!confirmId} message="Deze uitgave wordt permanent verwijderd."
        onCancel={() => setConfirmId(null)}
        onConfirm={() => { onDelete("uitgaven", confirmId); setConfirmId(null); }} />
      <Modal open={modal} onClose={() => { setModal(false); setEditItem(null); }} title={editItem ? "Uitgave bewerken" : "Uitgave toevoegen"}>
        <Input label="Datum" type="date" value={form.datum} onChange={e => set("datum", e.target.value)} />
        <Select label="Categorie" value={form.categorie} onChange={e => kiesCategorie(e.target.value)} options={CATEGORIES} />
        {form.categorie === "Vervoer" && (
          <div style={{ marginTop: -6, marginBottom: 14, background: "rgba(255,255,255,0.05)", borderRadius: 12, padding: 12 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
              <input type="checkbox" checked={!!form.eigenAuto} onChange={e => set("eigenAuto", e.target.checked)}
                style={{ width: 18, height: 18, accentColor: C.purple, cursor: "pointer" }} />
              <span style={{ fontSize: 13, color: "#fff", fontWeight: 600 }}>Kosten van mijn eigen auto (tanken, onderhoud, parkeren)</span>
            </label>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 6, lineHeight: 1.5 }}>
              Voor je eigen auto trek je € 0,23 per zakelijke km af (tabblad Kilometers). Deze kosten tellen dan niet
              nog eens mee in de winst voor de inkomstenbelasting. Trein, bus of taxi: niet aanvinken.
            </div>
          </div>
        )}
        <Input label="Omschrijving" value={form.omschrijving} onChange={e => set("omschrijving", e.target.value)} placeholder="Bijv. OPI gels besteld" />
        <Field label={`Bedrag ${btwModus === "incl" ? "incl." : "excl."} BTW (€)`}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="number" step="0.01" min="0" value={form.bedrag}
              onChange={e => set("bedrag", e.target.value)} placeholder="0.00"
              style={{ ...inputStyle, flex: 1 }}
              onFocus={e => e.target.style.borderColor = C.pink}
              onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
              onWheel={e => e.target.blur()} />
            <div style={{ display: "flex", borderRadius: 10, overflow: "hidden", border: "1.5px solid rgba(255,255,255,0.15)", flexShrink: 0 }}>
              {["incl", "excl"].map(m => (
                <button key={m} onClick={() => setBtwModus(m)} type="button" style={{
                  padding: "8px 12px", fontSize: 12, fontWeight: 700, border: "none",
                  cursor: "pointer", fontFamily: "inherit",
                  background: btwModus === m ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.07)",
                  color: btwModus === m ? "#fff" : C.muted,
                }}>{m}</button>
              ))}
            </div>
          </div>
        </Field>
        {!form.btwVerlegd && (
          <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: -6, marginBottom: 12, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: C.muted }}>BTW op de bon:</span>
            {[[21, "21%"], [9, "9%"], [0, "geen BTW"]].map(([t, l]) => (
              <button key={t} type="button" onClick={() => set("btwTarief", t)} style={{
                padding: "5px 11px", borderRadius: 9, fontSize: 12, fontWeight: 700, border: "none",
                cursor: "pointer", fontFamily: "inherit",
                background: Number(form.btwTarief) === t ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.08)",
                color: Number(form.btwTarief) === t ? "#fff" : C.muted,
              }}>{l}</button>
            ))}
          </div>
        )}
        {form.bedrag > 0 && (() => {
          if (form.btwVerlegd) {
            return <div style={{ fontSize: 12, color: C.muted, marginTop: -6, marginBottom: 14 }}>Geen BTW op de factuur (BTW verlegd), zie hieronder.</div>;
          }
          const { bedragExcl, bedragIncl } = berekenUit(form.bedrag, btwModus);
          return (
            <div style={{ fontSize: 12, color: C.muted, marginTop: -6, marginBottom: 14, display: "flex", gap: 12 }}>
              <span>Incl.: <span style={{ color: C.red, fontWeight: 700 }}>{fmt(bedragIncl)}</span></span>
              <span>Excl.: {fmt(bedragExcl)}</span>
              <span>BTW: {fmt(bedragIncl - bedragExcl)}</span>
            </div>
          );
        })()}
        <Field label="Leverancier (optioneel)">
          <input
            list="lev-suggesties"
            value={form.leverancier}
            onChange={e => set("leverancier", e.target.value)}
            placeholder="Typ of kies een leverancier..."
            style={{ ...inputStyle }}
            onFocus={e => e.target.style.borderColor = C.pink}
            onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
          />
          <datalist id="lev-suggesties">
            {leveranciers.map(l => <option key={l.id} value={l.bedrijf} />)}
          </datalist>
        </Field>
        <Select label="Betaalwijze" value={form.betaalwijze} onChange={e => set("betaalwijze", e.target.value)} options={BETAALWIJZE} />
        <Field label="Notitie (optioneel)">
          <textarea value={form.notitie} onChange={e => set("notitie", e.target.value)}
            placeholder="Bijv. voor welke klant, reden aankoop..." rows={2}
            style={{ ...inputStyle, resize: "vertical" }}
            onFocus={e => e.target.style.borderColor = C.pink}
            onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"} />
        </Field>
        <Field label="">
          <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
            <input type="checkbox" checked={form.btwVerlegd} onChange={e => set("btwVerlegd", e.target.checked)}
              style={{ width: 18, height: 18, accentColor: C.purple, cursor: "pointer" }} />
            <span style={{ fontSize: 14, color: "#fff", fontWeight: 600 }}>🇧🇪 EU-aankoop (BTW verlegd)</span>
          </label>
          {form.btwVerlegd && (
            <div style={{ marginTop: 10, background: "rgba(245,158,11,0.07)", borderRadius: 12, padding: 12, border: "1px solid rgba(245,158,11,0.2)" }}>
              <div style={{ fontSize: 12, color: "#f59e0b", fontWeight: 700, marginBottom: 8 }}>
                Leverancier rekent geen BTW — jij geeft het zelf op bij de Belastingdienst.
              </div>
              <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, color: C.muted, alignSelf: "center" }}>Soort:</span>
                {[["4b","Producten / goederen"],["4a","Diensten (cursus, software...)"]].map(([type, label]) => (
                  <button key={type} type="button" onClick={() => set("btwVerlegdType", type)}
                    style={{ padding: "6px 12px", borderRadius: 10, fontSize: 12, fontWeight: 700,
                      border: "none", cursor: "pointer", fontFamily: "inherit",
                      background: form.btwVerlegdType === type ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.1)",
                      color: form.btwVerlegdType === type ? "#fff" : C.muted }}>
                    {label}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, color: C.muted }}>BTW-tarief:</span>
                {[21, 9].map(p => (
                  <button key={p} type="button" onClick={() => set("btwVerlegdPerc", p)}
                    style={{ padding: "6px 14px", borderRadius: 10, fontSize: 13, fontWeight: 700,
                      border: "none", cursor: "pointer", fontFamily: "inherit",
                      background: form.btwVerlegdPerc === p ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.1)",
                      color: form.btwVerlegdPerc === p ? "#fff" : C.muted }}>
                    {p}%
                  </button>
                ))}
                {form.bedrag > 0 && (
                  <span style={{ fontSize: 12, color: "#f59e0b" }}>
                    → verlegd BTW: {fmt(parseFloat(form.bedrag || 0) * form.btwVerlegdPerc / 100)}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 11, color: C.muted, marginTop: 6 }}>
                Rubriek {form.btwVerlegdType} (verschuldigd) + 5b (aftrekbaar) = netto €0
              </div>
            </div>
          )}
        </Field>
        <BonUpload type="uitgave" datum={form.datum} bedrag={form.bedrag}
          naam={form.leverancier} omschrijving={form.omschrijving}
          uploading={uploading} setUploading={setUploading}
          onUploaded={pad => set("bonPad", pad)} />
        {form.bonPad && (
          <div style={{ fontSize: 12, color: C.green, marginBottom: 14 }}>
            ✓ Bewijsstuk opgeslagen op NAS
          </div>
        )}
        <Btn onClick={submit} fullWidth disabled={!form.categorie || !form.bedrag || uploading} style={{ marginTop: 4 }}>
          Opslaan
        </Btn>
      </Modal>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// RELATIES (klanten + leveranciers)
// ════════════════════════════════════════════════════════════════════════════
function Relaties({ klanten, leveranciers, prijslijst, onAddKlant, onDeleteKlant, onEditKlant, onAddLeverancier, onDeleteLeverancier, onEditLeverancier, inkomsten, afspraken, facturen, onStempel }) {
  const [tab, setTab] = useState("klanten");
  const [modal, setModal] = useState(null);
  const [editKlant, setEditKlant] = useState(null);
  const [geschiedenisKlant, setGeschiedenisKlant] = useState(null);
  const [editLev, setEditLev] = useState(null);
  const [confirmKlantId, setConfirmKlantId] = useState(null);
  const [confirmLevId, setConfirmLevId] = useState(null);
  const [search, setSearch] = useState("");
  const LEEG_K = { voornaam: "", achternaam: "", telefoon: "", email: "", vasteBeh: "", notities: "", stempels: 0, stempelDoel: 10, stempelBeloning: "" };
  const LEEG_L = { bedrijf: "", contact: "", telefoon: "", email: "", categorie: "", notities: "" };
  const [kForm, setKForm] = useState(LEEG_K);
  const [lForm, setLForm] = useState(LEEG_L);

  const openEditLev = (l) => {
    setEditLev(l);
    setLForm({ bedrijf: l.bedrijf, contact: l.contact || "", telefoon: l.telefoon || "",
      email: l.email || "", categorie: l.categorie || "", notities: l.notities || "" });
    setModal("leverancier");
  };

  const openEditKlant = (k) => {
    setEditKlant(k);
    setKForm({ voornaam: k.voornaam, achternaam: k.achternaam || "", telefoon: k.telefoon || "",
      email: k.email || "", vasteBeh: k.vasteBeh || "", notities: k.notities || "",
      stempels: k.stempels || 0, stempelDoel: k.stempelDoel || 10, stempelBeloning: k.stempelBeloning || "" });
    setModal("klant");
  };

  const submitKlant = () => {
    if (!kForm.voornaam) return;
    if (editKlant) { onEditKlant({ ...editKlant, ...kForm }); }
    else { onAddKlant({ id: uid(), ...kForm }); }
    setModal(null); setEditKlant(null); setKForm(LEEG_K);
  };

  const submitLev = () => {
    if (!lForm.bedrijf) return;
    if (editLev) { onEditLeverancier({ ...editLev, ...lForm }); }
    else { onAddLeverancier({ id: uid(), ...lForm }); }
    setModal(null); setEditLev(null); setLForm(LEEG_L);
  };

  const filteredK = klanten.filter(k => !search ||
    `${k.voornaam} ${k.achternaam}`.toLowerCase().includes(search.toLowerCase()) ||
    k.telefoon?.includes(search));
  const filteredL = leveranciers.filter(l => !search ||
    l.bedrijf?.toLowerCase().includes(search.toLowerCase()));

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>
          {tab === "klanten" ? "Klanten" : "Leveranciers"}
        </div>
        <Btn small onClick={() => setModal(tab === "klanten" ? "klant" : "leverancier")}>+ Toevoegen</Btn>
      </div>

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {[["klanten","👤 Klanten"], ["leveranciers","🚚 Leveranciers"]].map(([k, l]) => (
          <button key={k} onClick={() => { setTab(k); setSearch(""); }} style={{
            flex: 1, padding: "10px 0", borderRadius: 12, fontWeight: 700, fontSize: 13,
            border: "none", cursor: "pointer", fontFamily: "inherit",
            background: tab === k ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.07)",
            color: tab === k ? "#fff" : C.muted,
          }}>{l}</button>
        ))}
      </div>

      <SearchBar value={search} onChange={setSearch}
        placeholder={tab === "klanten" ? "Zoek op naam of telefoon..." : "Zoek op bedrijfsnaam..."} />

      {tab === "klanten" && (
        filteredK.length === 0 ? <EmptyState icon="👤" text="Nog geen klanten toegevoegd" /> :
        filteredK.map(k => (
          <Card key={k.id} onClick={() => setGeschiedenisKlant(k)} style={{ cursor: "pointer" }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: "#fff" }}>{k.voornaam} {k.achternaam}</div>
                {k.telefoon && <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>📞 {k.telefoon}</div>}
                {k.email && <div style={{ fontSize: 12, color: C.muted }}>✉️ {k.email}</div>}
                {k.vasteBeh && <div style={{ marginTop: 7 }}><Badge color={C.purple}>{k.vasteBeh}</Badge></div>}
                {k.notities && <div style={{ fontSize: 11, color: C.muted, marginTop: 6, fontStyle: "italic" }}>{k.notities}</div>}

                {/* Stempelkaart */}
                {k.stempelDoel > 0 && (() => {
                  const stempels = k.stempels || 0;
                  const doel = k.stempelDoel || 10;
                  const vol = stempels >= doel;
                  const rijen = Math.ceil(doel / 5);
                  return (
                    <div style={{ marginTop: 10 }} onClick={e => e.stopPropagation()}>
                      {vol && (
                        <div style={{ fontSize: 12, fontWeight: 800, color: C.orange, marginBottom: 6 }}>
                          🎉 Beloning behaald! {k.stempelBeloning ? `→ ${k.stempelBeloning}` : ""}
                        </div>
                      )}
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 6 }}>
                        {Array.from({ length: doel }, (_, i) => (
                          <span key={i} style={{ fontSize: 16, opacity: i < stempels ? 1 : 0.2 }}>💅</span>
                        ))}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 11, color: C.muted }}>{stempels}/{doel}</span>
                        {!vol && (
                          <button onClick={() => onStempel(k, 1)} style={{
                            background: `linear-gradient(135deg,${C.pink},${C.purple})`, border: "none",
                            borderRadius: 8, padding: "3px 10px", color: "#fff", fontSize: 11,
                            fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>+ Stempel</button>
                        )}
                        {vol && (
                          <button onClick={() => onStempel(k, -stempels)} style={{
                            background: "rgba(251,146,60,0.2)", border: "1px solid rgba(251,146,60,0.4)",
                            borderRadius: 8, padding: "3px 10px", color: C.orange, fontSize: 11,
                            fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>✓ Verzilverd</button>
                        )}
                        {stempels > 0 && !vol && (
                          <button onClick={() => onStempel(k, -1)} style={{
                            background: "none", border: "none", color: C.muted, fontSize: 11,
                            cursor: "pointer", fontFamily: "inherit" }}>−</button>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>
              <div style={{ display: "flex", gap: 8, flexShrink: 0, marginLeft: 8 }}>
                <button onClick={e => { e.stopPropagation(); openEditKlant(k); }}
                  style={{ background: "none", border: "none", color: "rgba(200,168,233,0.6)", cursor: "pointer", fontSize: 16 }}>✏️</button>
                <button onClick={e => { e.stopPropagation(); setConfirmKlantId(k.id); }}
                  style={{ background: "none", border: "none", color: "rgba(248,113,113,0.4)", cursor: "pointer", fontSize: 16 }}>🗑</button>
              </div>
            </div>
          </Card>
        ))
      )}

      {tab === "leveranciers" && (
        filteredL.length === 0 ? <EmptyState icon="🚚" text="Nog geen leveranciers toegevoegd" /> :
        filteredL.map(l => (
          <Card key={l.id}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 700, color: "#fff" }}>{l.bedrijf}</div>
                {l.contact && <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>{l.contact}</div>}
                {l.telefoon && <div style={{ fontSize: 12, color: C.muted }}>📞 {l.telefoon}</div>}
                {l.email && <div style={{ fontSize: 12, color: C.muted }}>✉️ {l.email}</div>}
                {l.categorie && <div style={{ marginTop: 7 }}><Badge color={C.orange}>{l.categorie}</Badge></div>}
                {l.notities && <div style={{ fontSize: 11, color: C.muted, marginTop: 6, fontStyle: "italic" }}>{l.notities}</div>}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => openEditLev(l)}
                  style={{ background: "none", border: "none", color: "rgba(200,168,233,0.6)", cursor: "pointer", fontSize: 16 }}>✏️</button>
                <button onClick={() => setConfirmLevId(l.id)}
                  style={{ background: "none", border: "none", color: "rgba(248,113,113,0.4)", cursor: "pointer", fontSize: 16 }}>🗑</button>
              </div>
            </div>
          </Card>
        ))
      )}

      <ConfirmDialog open={!!confirmKlantId} message="Deze klant wordt permanent verwijderd."
        onCancel={() => setConfirmKlantId(null)}
        onConfirm={() => { onDeleteKlant(confirmKlantId); setConfirmKlantId(null); }} />
      <ConfirmDialog open={!!confirmLevId} message="Deze leverancier wordt permanent verwijderd."
        onCancel={() => setConfirmLevId(null)}
        onConfirm={() => { onDeleteLeverancier(confirmLevId); setConfirmLevId(null); }} />
      <Modal open={modal === "klant"} onClose={() => { setModal(null); setEditKlant(null); }} title={editKlant ? "Klant bewerken" : "Klant toevoegen"}>
        <Input label="Voornaam *" value={kForm.voornaam} onChange={e => setKForm(f => ({ ...f, voornaam: e.target.value }))} />
        <Input label="Achternaam" value={kForm.achternaam} onChange={e => setKForm(f => ({ ...f, achternaam: e.target.value }))} />
        <Input label="Telefoon" type="tel" value={kForm.telefoon} onChange={e => setKForm(f => ({ ...f, telefoon: e.target.value }))} />
        <Input label="E-mail" type="email" value={kForm.email} onChange={e => setKForm(f => ({ ...f, email: e.target.value }))} />
        <Select label="Vaste behandeling" value={kForm.vasteBeh} onChange={e => setKForm(f => ({ ...f, vasteBeh: e.target.value }))}
          options={prijslijst.filter(p => p.naam).map(p => p.naam)} />
        <Textarea label="Notities / allergieën" value={kForm.notities} onChange={e => setKForm(f => ({ ...f, notities: e.target.value }))} />
        <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 14, marginTop: 4 }}>
          <SectionTitle>Stempelkaart</SectionTitle>
          <div style={{ display: "flex", gap: 10 }}>
            <div style={{ flex: 1 }}><Input label="Aantal stempels voor beloning" type="number" min="0" max="50"
              value={kForm.stempelDoel} onChange={e => setKForm(f => ({ ...f, stempelDoel: parseInt(e.target.value) || 0 }))} /></div>
          </div>
          <Input label="Beloning omschrijving" value={kForm.stempelBeloning}
            onChange={e => setKForm(f => ({ ...f, stempelBeloning: e.target.value }))}
            placeholder="Bijv. Gratis gellak behandeling" />
        </div>
        <Btn onClick={submitKlant} fullWidth disabled={!kForm.voornaam} style={{ marginTop: 4 }}>Opslaan</Btn>
      </Modal>

      <Modal open={modal === "leverancier"} onClose={() => { setModal(null); setEditLev(null); }} title={editLev ? "Leverancier bewerken" : "Leverancier toevoegen"}>
        <Input label="Bedrijfsnaam *" value={lForm.bedrijf} onChange={e => setLForm(f => ({ ...f, bedrijf: e.target.value }))} />
        <Input label="Contactpersoon" value={lForm.contact} onChange={e => setLForm(f => ({ ...f, contact: e.target.value }))} />
        <Input label="Telefoon" type="tel" value={lForm.telefoon} onChange={e => setLForm(f => ({ ...f, telefoon: e.target.value }))} />
        <Input label="E-mail" type="email" value={lForm.email} onChange={e => setLForm(f => ({ ...f, email: e.target.value }))} />
        <Select label="Categorie" value={lForm.categorie} onChange={e => setLForm(f => ({ ...f, categorie: e.target.value }))} options={CATEGORIES} />
        <Textarea label="Notities" value={lForm.notities} onChange={e => setLForm(f => ({ ...f, notities: e.target.value }))} />
        <Btn onClick={submitLev} fullWidth disabled={!lForm.bedrijf} style={{ marginTop: 4 }}>Opslaan</Btn>
      </Modal>

      {/* Klantgeschiedenis modal */}
      {geschiedenisKlant && (() => {
        const k = geschiedenisKlant;
        const naam = `${k.voornaam} ${k.achternaam}`.trim();
        const kInk = (inkomsten || []).filter(x => x.klant === naam).sort((a,b) => b.datum.localeCompare(a.datum));
        const kAfs = (afspraken || []).filter(x => x.klantNaam === naam).sort((a,b) => b.datum.localeCompare(a.datum));
        const kFac = (facturen || []).filter(x => x.klant === naam).sort((a,b) => b.datum.localeCompare(a.datum));
        const totaal = kInk.reduce((s,x) => s + (x.prijs||0), 0);
        const laatste = kInk[0]?.datum || kAfs.find(a => a.datum <= TODAY && a.status !== "geannuleerd")?.datum;
        const komend = kAfs.filter(a => a.datum >= TODAY && a.status !== "geannuleerd")
          .sort((a, b) => a.datum.localeCompare(b.datum) || (a.tijdstip || "").localeCompare(b.tijdstip || ""));
        return (
          <Modal open={true} onClose={() => setGeschiedenisKlant(null)} title={`👤 ${naam}`}>
            {/* Stats */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 16 }}>
              {[
                ["Bezoeken", kInk.length, C.green],
                ["Totaal", fmt(totaal), C.purple],
                ["Afspraken", kAfs.length, "#6366f1"],
              ].map(([l,v,c]) => (
                <div key={l} style={{ background: `${c}18`, border: `1px solid ${c}30`, borderRadius: 12, padding: "10px 8px", textAlign: "center" }}>
                  <div style={{ fontSize: 10, color: c, fontWeight: 700 }}>{l}</div>
                  <div style={{ fontSize: 15, fontWeight: 900, color: "#fff", marginTop: 2 }}>{v}</div>
                </div>
              ))}
            </div>
            {laatste && <div style={{ fontSize: 11, color: C.muted, marginBottom: 14 }}>Laatste bezoek: {fmtDate(laatste)}</div>}

            {/* Foto's van eerdere behandelingen, nieuwste eerst */}
            {(() => {
              const fotos = kAfs.flatMap(a => (a.fotos || []).map(p => ({ p, datum: a.datum, beh: a.behandeling }))).slice(0, 9);
              if (!fotos.length) return null;
              return (
                <div style={{ marginBottom: 14 }}>
                  <SectionTitle>Foto's</SectionTitle>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                    {fotos.map(f => (
                      <div key={f.p} style={{ minWidth: 0 }}>
                        <FotoDuim pad={f.p} grootte={92} />
                        <div style={{ fontSize: 10, color: C.muted, marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {fmtDate(f.datum)}{f.beh ? ` · ${f.beh}` : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Inkomsten */}
            {kInk.length > 0 && (
              <>
                <SectionTitle>Behandelingen</SectionTitle>
                {kInk.slice(0,5).map(x => (
                  <div key={x.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                    <div>
                      <div style={{ fontSize: 13, color: "#e2d0f8" }}>{x.behandeling}</div>
                      <div style={{ fontSize: 11, color: C.muted }}>{fmtDate(x.datum)}{x.betaalwijze ? ` · ${x.betaalwijze}` : ""}</div>
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: C.green }}>{fmt(x.prijs)}</div>
                  </div>
                ))}
                {kInk.length > 5 && <div style={{ fontSize: 11, color: C.muted, marginTop: 6 }}>+{kInk.length - 5} meer</div>}
              </>
            )}

            {/* Komende afspraken */}
            {komend.length > 0 && (
              <>
                <div style={{ marginTop: 14 }}><SectionTitle>Komende afspraken</SectionTitle></div>
                {komend.slice(0,3).map(a => (
                  <div key={a.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                    <div style={{ fontSize: 13, color: "#e2d0f8" }}>{fmtDate(a.datum)} {a.tijdstip}</div>
                    <Badge color={STATUS_KLEUR[a.status] || C.purple}>{a.status}</Badge>
                  </div>
                ))}
              </>
            )}

            {kInk.length === 0 && kAfs.length === 0 && (
              <div style={{ textAlign: "center", padding: "20px", color: C.muted, fontSize: 13 }}>Nog geen geschiedenis</div>
            )}
          </Modal>
        );
      })()}
    </div>
  );
}

// ── Merk invoer met geheugen (datalist suggesties) ───────────────────────────
function MerkInput({ value, onChange, bekendeMerken }) {
  const listId = "merken-lijst";
  return (
    <Field label="Merk *">
      <div style={{ position: "relative" }}>
        <input value={value} onChange={e => onChange(e.target.value)}
          list={listId} placeholder="Bijv. OPI, Essie, CND..."
          style={{ ...inputStyle }}
          onFocus={e => e.target.style.borderColor = C.pink}
          onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"} />
        <datalist id={listId}>
          {bekendeMerken.map(m => <option key={m} value={m} />)}
        </datalist>
      </div>
    </Field>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// KLEUREN ARCHIEF
// ════════════════════════════════════════════════════════════════════════════
function KleurenArchief({ data, onAdd, onDelete, onEdit }) {
  const [modal, setModal] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [filter, setFilter] = useState({ search: "", merk: "", type: "", beoordeling: "" });
  const [form, setForm] = useState({
    merk: "", kleurnaam: "", kleurnummer: "", type: "",
    aankoopdatum: TODAY, prijs: "", link: "", beoordeling: "", opmerking: "",
  });
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // Unieke merken uit bestaande data als suggesties
  const bekendeMerken = [...new Set(data.map(d => d.merk).filter(Boolean))].sort();

  // Vaste types + aangepaste types uit bestaande data
  const bekendeTypes = [...new Set([...KLEUR_TYPES, ...data.map(d => d.type).filter(Boolean)])].sort();

  const openEdit = (item) => {
    setEditItem(item);
    setForm({ merk: item.merk || "", kleurnaam: item.kleurnaam || "",
      kleurnummer: item.kleurnummer || "", type: item.type || "",
      aankoopdatum: item.aankoopdatum || TODAY, prijs: item.prijs || "",
      link: item.link || "", beoordeling: item.beoordeling || "", opmerking: item.opmerking || "" });
    setModal(true);
  };

  const submit = () => {
    if (!form.merk || !form.kleurnaam) return;
    if (editItem) {
      onEdit({ ...editItem, ...form, prijs: parseFloat(form.prijs) || 0 });
    } else {
      onAdd({ id: uid(), ...form, prijs: parseFloat(form.prijs) || 0 });
    }
    setModal(false);
    setEditItem(null);
    setForm({ merk: "", kleurnaam: "", kleurnummer: "", type: "", aankoopdatum: TODAY, prijs: "", link: "", beoordeling: "", opmerking: "" });
  };

  const filtered = data
    .filter(k =>
      (!filter.search || k.kleurnaam?.toLowerCase().includes(filter.search.toLowerCase()) || k.merk?.toLowerCase().includes(filter.search.toLowerCase()) || k.kleurnummer?.toLowerCase().includes(filter.search.toLowerCase()))
      && (!filter.merk || k.merk === filter.merk)
      && (!filter.type || k.type === filter.type)
      && (!filter.beoordeling || k.beoordeling === filter.beoordeling)
    )
    .sort((a, b) => (a.merk || "").localeCompare(b.merk || "") || (a.kleurnaam || "").localeCompare(b.kleurnaam || ""));

  const ratingColor = (r) => {
    if (!r) return C.muted;
    if (r.includes("Uitstekend")) return "#22c55e";
    if (r.includes("Goed")) return "#84cc16";
    if (r.includes("Matig")) return "#facc15";
    if (r.includes("Slecht")) return "#fb923c";
    return C.red;
  };

  const merkenInData = [...new Set(data.map(d => d.merk).filter(Boolean))].sort();

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>Kleuren</div>
        <Btn small onClick={() => { setEditItem(null); setForm({ merk: "", kleurnaam: "", kleurnummer: "", type: "", aankoopdatum: TODAY, prijs: "", link: "", beoordeling: "", opmerking: "" }); setModal(true); }}>+ Toevoegen</Btn>
      </div>

      {/* Filters */}
      <SearchBar value={filter.search} onChange={v => setFilter(f => ({ ...f, search: v }))}
        placeholder="Zoek op naam, nummer of merk..." />

      <div style={{ display: "flex", gap: 8, marginBottom: 14, overflowX: "auto", paddingBottom: 4 }}>
        {[
          { key: "merk", label: "Merk", options: merkenInData },
          { key: "type", label: "Type", options: KLEUR_TYPES },
          { key: "beoordeling", label: "Beoordeling", options: BEOORDELINGEN },
        ].map(({ key, label, options }) => (
          <select key={key} value={filter[key]} onChange={e => setFilter(f => ({ ...f, [key]: e.target.value }))}
            style={{ background: "#1a0635",
              border: `1px solid ${filter[key] ? C.pink : "rgba(255,255,255,0.18)"}`,
              borderRadius: 10, padding: "7px 12px", color: filter[key] ? C.pink : "#fff",
              fontSize: 12, fontWeight: 700, fontFamily: "inherit", cursor: "pointer",
              whiteSpace: "nowrap", flexShrink: 0, appearance: "none" }}>
            <option value="">{label}</option>
            {options.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        ))}
        {(filter.merk || filter.type || filter.beoordeling || filter.search) && (
          <button onClick={() => setFilter({ search: "", merk: "", type: "", beoordeling: "" })}
            style={{ background: "rgba(248,113,113,0.15)", border: "1px solid rgba(248,113,113,0.3)",
              borderRadius: 10, padding: "7px 12px", color: C.red, fontSize: 12,
              fontWeight: 700, fontFamily: "inherit", cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 }}>
            ✕ Wis
          </button>
        )}
      </div>

      <div style={{ fontSize: 13, color: C.muted, marginBottom: 12 }}>
        {filtered.length} kleur{filtered.length !== 1 ? "en" : ""}
        {data.length !== filtered.length ? ` van ${data.length}` : ""}
      </div>

      {filtered.length === 0
        ? <EmptyState icon="🎨" text="Nog geen kleuren toegevoegd" />
        : filtered.map(item => (
          <Card key={item.id}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <div style={{ fontSize: 15, fontWeight: 800, color: "#fff" }}>{item.kleurnaam}</div>
                  {item.kleurnummer && <Badge color={C.purple}>{item.kleurnummer}</Badge>}
                </div>
                <div style={{ fontSize: 12, color: C.muted, marginBottom: 8 }}>
                  {item.merk}{item.type ? ` · ${item.type}` : ""}
                  {item.aankoopdatum ? ` · ${fmtDate(item.aankoopdatum)}` : ""}
                  {item.prijs ? ` · ${fmt(item.prijs)}` : ""}
                </div>
                {item.beoordeling && (
                  <div style={{ fontSize: 13, color: ratingColor(item.beoordeling), fontWeight: 700, marginBottom: 6 }}>
                    {item.beoordeling}
                  </div>
                )}
                {item.opmerking && (
                  <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic", marginBottom: 6 }}>
                    {item.opmerking}
                  </div>
                )}
                {item.link && (
                  <a href={item.link} target="_blank" rel="noopener noreferrer"
                    style={{ fontSize: 12, color: "#60a5fa", textDecoration: "none" }}>
                    🔗 Webshop link
                  </a>
                )}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, flexShrink: 0 }}>
                <button onClick={() => openEdit(item)}
                  style={{ background: "none", border: "none", color: "rgba(200,168,233,0.6)", cursor: "pointer", fontSize: 16 }}>✏️</button>
                <button onClick={() => setConfirmId(item.id)}
                  style={{ background: "none", border: "none", color: "rgba(248,113,113,0.4)", cursor: "pointer", fontSize: 16 }}>🗑</button>
              </div>
            </div>
          </Card>
        ))
      }

      <ConfirmDialog open={!!confirmId} message="Deze kleur wordt permanent verwijderd uit het archief."
        onCancel={() => setConfirmId(null)}
        onConfirm={() => { onDelete("kleuren", confirmId); setConfirmId(null); }} />
      <Modal open={modal} onClose={() => setModal(false)} title={editItem ? "Kleur bewerken" : "Kleur toevoegen"}>
        <MerkInput value={form.merk} onChange={v => set("merk", v)} bekendeMerken={bekendeMerken} />
        <Input label="Kleurnaam *" value={form.kleurnaam} onChange={e => set("kleurnaam", e.target.value)} placeholder="Bijv. Bubble Bath" />
        <Input label="Kleurnummer" value={form.kleurnummer} onChange={e => set("kleurnummer", e.target.value)} placeholder="Bijv. NL 56" />
        <Field label="Type">
          <input
            list="type-suggesties"
            value={form.type}
            onChange={e => set("type", e.target.value)}
            placeholder="Typ of kies een type..."
            style={{ ...inputStyle }}
            onFocus={e => e.target.style.borderColor = C.pink}
            onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
          />
          <datalist id="type-suggesties">
            {bekendeTypes.map(t => <option key={t} value={t} />)}
          </datalist>
        </Field>
        <Input label="Aankoopdatum" type="date" value={form.aankoopdatum} onChange={e => set("aankoopdatum", e.target.value)} />
        <Input label="Prijs (€)" type="number" step="0.01" min="0" value={form.prijs} onChange={e => set("prijs", e.target.value)} placeholder="0.00" />
        <Input label="Link (webshop)" type="url" value={form.link} onChange={e => set("link", e.target.value)} placeholder="https://..." />
        <Select label="Beoordeling" value={form.beoordeling} onChange={e => set("beoordeling", e.target.value)} options={BEOORDELINGEN} />
        <Textarea label="Opmerking" value={form.opmerking} onChange={e => set("opmerking", e.target.value)} placeholder="Bijv. dekt goed, droogt snel..." />
        <Btn onClick={submit} fullWidth disabled={!form.merk || !form.kleurnaam} style={{ marginTop: 4 }}>
          Opslaan
        </Btn>
      </Modal>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// PLANNING
// ════════════════════════════════════════════════════════════════════════════
const PLAN_DAGEN = ["Ma","Di","Wo","Do","Vr","Za","Zo"];
const PLAN_MAANDEN = ["Januari","Februari","Maart","April","Mei","Juni","Juli","Augustus","September","Oktober","November","December"];
const STATUS_KLEUR = { gepland:"#6366f1", bevestigd:"#22c55e", voltooid:"#a855f7", geannuleerd:"#f87171" };

function dagStr(d) {
  // Gebruik lokale datum-onderdelen (NIET toISOString — die converteert naar UTC
  // waardoor in tijdzone UTC+1/+2 een lokale middernacht als gisteren wordt teruggegeven)
  const j = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dag = String(d.getDate()).padStart(2, "0");
  return `${j}-${m}-${dag}`;
}
function weekMaandag(d) {
  const r = new Date(d); const dw = r.getDay();
  r.setDate(r.getDate() - (dw === 0 ? 6 : dw - 1)); return r;
}

const BLOK_TYPES = ["Vakantie","Cursus","Ziek","Overig"];
const BLOK_KLEUR = { Vakantie:"#fb923c", Cursus:"#6366f1", Ziek:"#f87171", Overig:"#94a3b8" };

function Planning({ afspraken, klanten, prijslijst, onAdd, onDelete, onEdit, onVoltooien, onAddKlant, inkomsten, facturen, geblokkeerd, onAddBlok, onDeleteBlok }) {
  const [weergave, setWeergave] = useState("week");
  const [peildatum, setPeildatum] = useState(new Date(TODAY));
  const [modal, setModal] = useState(false);
  const [blokModal, setBlokModal] = useState(false);
  const [blokForm, setBlokForm] = useState({ van: TODAY, tot: TODAY, type: "Vakantie", reden: "" });
  const [editItem, setEditItem] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [nieuweKlant, setNieuweKlant] = useState(null);
  const LEEG = { datum: TODAY, tijdstip: "10:00", duurMinuten: 60, klantNaam: "", behandelingen: [], prijsIndicatie: "", notities: "", status: "gepland", fotos: [] };
  const [form, setForm] = useState(LEEG);
  const [fotoBezig, setFotoBezig] = useState(false);
  const [fotoVoor, setFotoVoor] = useState(null);
  const formFotoRef = useRef(null);
  const kaartFotoRef = useRef(null);

  const voegFotoToeAanForm = async (bestand) => {
    if (!bestand) return;
    setFotoBezig(true);
    try {
      const pad = await uploadFoto(bestand, form.datum, form.klantNaam, form.behandelingen.join(" + "));
      setForm(f => ({ ...f, fotos: [...(f.fotos || []), pad] }));
    } catch (e) {
      alert("Foto uploaden mislukt: " + e.message);
    } finally {
      setFotoBezig(false);
    }
  };
  const voegFotoToeAanAfspraak = async (bestand) => {
    const a = fotoVoor;
    setFotoVoor(null);
    if (!bestand || !a) return;
    setFotoBezig(true);
    try {
      const pad = await uploadFoto(bestand, a.datum, a.klantNaam, a.behandeling);
      onEdit({ ...a, fotos: [...(a.fotos || []), pad] });
    } catch (e) {
      alert("Foto uploaden mislukt: " + e.message);
    } finally {
      setFotoBezig(false);
    }
  };
  const sf = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const sbf = (k, v) => setBlokForm(f => ({ ...f, [k]: v }));

  // Geeft het blok-object terug als datum geblokkeerd is, anders null
  const getBlok = (str) => (geblokkeerd || []).find(b => str >= b.van && str <= b.tot) || null;

  const openBlokModal = (datum = TODAY) => {
    setBlokForm({ van: datum, tot: datum, type: "Vakantie", reden: "" });
    setBlokModal(true);
  };
  const submitBlok = () => {
    if (!blokForm.van || !blokForm.tot) return;
    const van = blokForm.van <= blokForm.tot ? blokForm.van : blokForm.tot;
    const tot = blokForm.van <= blokForm.tot ? blokForm.tot : blokForm.van;
    onAddBlok({ id: uid(), van, tot, type: blokForm.type, reden: blokForm.reden.trim() });
    setBlokModal(false);
  };

  const openNieuw = (datum = TODAY) => { setEditItem(null); setForm({ ...LEEG, datum }); setModal(true); };
  const openEdit = (a) => {
    setEditItem(a);
    setForm({ datum: a.datum, tijdstip: a.tijdstip, duurMinuten: a.duurMinuten,
      klantNaam: a.klantNaam || "",
      behandelingen: a.behandelingen || (a.behandeling ? a.behandeling.split(" + ").map(s => s.trim()).filter(Boolean) : []),
      prijsIndicatie: a.prijsIndicatie || "", notities: a.notities || "", status: a.status || "gepland",
      fotos: a.fotos || [] });
    setModal(true);
  };

  // Meerdere behandelingen: prijs en duur worden opgeteld uit de prijslijst (daarna nog met de hand aan te passen)
  const toggleBehandeling = (naam) => setForm(f => {
    const lijst = f.behandelingen.includes(naam) ? f.behandelingen.filter(n => n !== naam) : [...f.behandelingen, naam];
    const gekozen = lijst.map(n => prijslijst.find(p => p.naam === n)).filter(Boolean);
    const prijs = gekozen.reduce((s, p) => s + (parseFloat(p.prijs) || 0), 0);
    const duur = gekozen.reduce((s, p) => s + (parseInt(p.duur) || 0), 0);
    return {
      ...f,
      behandelingen: lijst,
      prijsIndicatie: prijs > 0 ? +prijs.toFixed(2) : (lijst.length ? f.prijsIndicatie : ""),
      duurMinuten: duur > 0 ? duur : f.duurMinuten,
    };
  });

  const submit = () => {
    if (!form.datum || !form.tijdstip) return;
    const item = { ...form, behandeling: form.behandelingen.join(" + "),
      duurMinuten: parseInt(form.duurMinuten) || 60, prijsIndicatie: parseFloat(form.prijsIndicatie) || 0 };
    if (editItem) onEdit({ ...editItem, ...item });
    else onAdd({ id: uid(), ...item });
    // Check of klant nieuw is
    if (form.klantNaam && !klanten.some(k => `${k.voornaam} ${k.achternaam}`.trim().toLowerCase() === form.klantNaam.trim().toLowerCase())) {
      setNieuweKlant(form.klantNaam.trim());
    }
    setModal(false); setEditItem(null); setForm(LEEG);
  };

  const voegNieuweKlantToe = () => {
    if (!nieuweKlant) return;
    const delen = nieuweKlant.split(" ");
    onAddKlant({ id: uid(), voornaam: delen[0] || nieuweKlant, achternaam: delen.slice(1).join(" "), telefoon: "", email: "", vasteBeh: "", notities: "" });
    setNieuweKlant(null);
  };

  const navPeriode = (dir) => {
    const d = new Date(peildatum);
    if (weergave === "maand") d.setMonth(d.getMonth() + dir);
    else if (weergave === "dag") d.setDate(d.getDate() + dir);
    else d.setDate(d.getDate() + 7 * dir);
    setPeildatum(d);
  };

  const openDag = (datum) => { setPeildatum(new Date(datum)); setWeergave("dag"); };

  const opDag = (str) => afspraken.filter(a => a.datum === str).sort((a, b) => (a.tijdstip || "").localeCompare(b.tijdstip || ""));

  const periodeLabel = weergave === "maand"
    ? `${PLAN_MAANDEN[peildatum.getMonth()]} ${peildatum.getFullYear()}`
    : weergave === "dag"
    ? `${PLAN_DAGEN[peildatum.getDay() === 0 ? 6 : peildatum.getDay() - 1]} ${peildatum.getDate()} ${PLAN_MAANDEN[peildatum.getMonth()]} ${peildatum.getFullYear()}`
    : (() => {
        const s = weekMaandag(peildatum); const e = new Date(s); e.setDate(e.getDate() + 6);
        return `${s.getDate()} ${PLAN_MAANDEN[s.getMonth()]} – ${e.getDate()} ${PLAN_MAANDEN[e.getMonth()]} ${e.getFullYear()}`;
      })();

  const printAfspraken = weergave === "maand"
    ? afspraken.filter(a => { const d = new Date(a.datum); return d.getMonth() === peildatum.getMonth() && d.getFullYear() === peildatum.getFullYear(); })
        .sort((a, b) => a.datum.localeCompare(b.datum) || (a.tijdstip || "").localeCompare(b.tijdstip || ""))
    : (() => {
        const s = dagStr(weekMaandag(peildatum)); const e = new Date(weekMaandag(peildatum)); e.setDate(e.getDate() + 6);
        return afspraken.filter(a => a.datum >= s && a.datum <= dagStr(e))
          .sort((a, b) => a.datum.localeCompare(b.datum) || (a.tijdstip || "").localeCompare(b.tijdstip || ""));
      })();

  const AfspraakKaart = ({ a }) => (
    <Card style={{ marginBottom: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
            <span style={{ fontSize: 14, fontWeight: 900, color: "#fff" }}>{a.tijdstip}</span>
            <span style={{ fontSize: 11, color: C.muted }}>{duurTekst(a.duurMinuten)}</span>
            <Badge color={STATUS_KLEUR[a.status] || C.purple}>{a.status}</Badge>
          </div>
          {a.klantNaam && <div style={{ fontSize: 14, fontWeight: 700, color: "#e2d0f8" }}>{a.klantNaam}</div>}
          {a.behandeling && <div style={{ fontSize: 12, color: C.muted }}>{a.behandeling}{a.prijsIndicatie ? ` · ${fmt(a.prijsIndicatie)}` : ""}</div>}
          {a.notities && <div style={{ fontSize: 11, color: C.muted, fontStyle: "italic", marginTop: 4 }}>{a.notities}</div>}
          {(a.fotos || []).length > 0 && (
            <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
              {a.fotos.slice(0, 4).map(p => <FotoDuim key={p} pad={p} grootte={48} />)}
              {a.fotos.length > 4 && <div style={{ fontSize: 11, color: C.muted, alignSelf: "center" }}>+{a.fotos.length - 4}</div>}
            </div>
          )}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2, marginLeft: 8, flexShrink: 0 }}>
          <button onClick={() => openEdit(a)} style={{ background: "none", border: "none", color: "rgba(200,168,233,0.6)", cursor: "pointer", fontSize: 15 }}>✏️</button>
          <button onClick={() => { setFotoVoor(a); kaartFotoRef.current?.click(); }} title="Foto toevoegen" disabled={fotoBezig}
            style={{ background: "none", border: "none", color: "rgba(200,168,233,0.6)", cursor: "pointer", fontSize: 15 }}>📷</button>
          {(a.status === "gepland" || a.status === "bevestigd") && (() => {
            const klant = klanten.find(k => `${k.voornaam} ${k.achternaam}`.trim() === a.klantNaam);
            const telRaw = klant?.telefoon?.replace(/\D/g, "") || "";
            if (!telRaw) return null;
            // Zet Nederlandse notatie om: 06... → 316...
            const tel = telRaw.startsWith("0") ? "31" + telRaw.slice(1) : telRaw;
            const tekst = encodeURIComponent(`Hoi ${klant.voornaam}! 💅 Herinnering: je afspraak is op ${fmtDate(a.datum)} om ${a.tijdstip}${a.behandeling ? ` voor ${a.behandeling}` : ""}. Tot dan!`);
            return (
              <button onClick={() => window.open(`https://wa.me/${tel}?text=${tekst}`, "_blank")}
                title="WhatsApp herinnering sturen"
                style={{ background: "none", border: "none", color: "rgba(37,211,102,0.8)", cursor: "pointer", fontSize: 15 }}>💬</button>
            );
          })()}
          {(a.status === "gepland" || a.status === "bevestigd") && (
            <button onClick={() => onVoltooien(a)} title="Voltooien + inkomen aanmaken"
              style={{ background: "none", border: "none", color: "rgba(34,197,94,0.8)", cursor: "pointer", fontSize: 15 }}>✅</button>
          )}
          <button onClick={() => setConfirmId(a.id)} style={{ background: "none", border: "none", color: "rgba(248,113,113,0.5)", cursor: "pointer", fontSize: 15 }}>🗑</button>
        </div>
      </div>
    </Card>
  );

  const DagView = () => {
    const s = dagStr(peildatum);
    const lijst = opDag(s);
    const blok = getBlok(s);
    return (
      <div>
        {/* Geblokkeerde dag banner */}
        {blok && (
          <Card style={{ background: `rgba(248,113,113,0.1)`, border: `1px solid rgba(248,113,113,0.35)`, marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: C.red, marginBottom: 2 }}>
                  🔒 {blok.type}{blok.reden ? ` — ${blok.reden}` : ""}
                </div>
                <div style={{ fontSize: 11, color: C.muted }}>
                  {blok.van === blok.tot ? "Dagblokkering" : `${fmtDate(blok.van)} t/m ${fmtDate(blok.tot)}`}
                </div>
              </div>
              <Btn small variant="danger" onClick={() => onDeleteBlok(blok.id)}>Verwijder</Btn>
            </div>
          </Card>
        )}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div style={{ fontSize: 13, color: C.muted }}>{lijst.length} {lijst.length !== 1 ? "afspraken" : "afspraak"}</div>
          <div style={{ display: "flex", gap: 8 }}>
            {!blok && <Btn small variant="secondary" onClick={() => openBlokModal(s)}>🔒 Blokkeren</Btn>}
            {!blok && <Btn small onClick={() => openNieuw(s)}>+ Afspraak</Btn>}
          </div>
        </div>
        {lijst.length === 0
          ? <EmptyState icon="📅" text="Geen afspraken op deze dag" />
          : lijst.map(a => <AfspraakKaart key={a.id} a={a} />)
        }
      </div>
    );
  };

  const WeekView = () => {
    const ma = weekMaandag(peildatum);
    const dagen = Array.from({ length: 7 }, (_, i) => { const d = new Date(ma); d.setDate(d.getDate() + i); return d; });
    return (
      <div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 4, marginBottom: 12 }}>
          {dagen.map(d => {
            const s = dagStr(d); const isVandaag = s === TODAY; const n = opDag(s).length;
            const blok = getBlok(s);
            return (
              <div key={s} onClick={() => openDag(s)} style={{ textAlign: "center", padding: "8px 2px", borderRadius: 12, cursor: "pointer",
                background: blok ? `rgba(248,113,113,0.12)` : isVandaag ? `linear-gradient(135deg,${C.pink}33,${C.purple}33)` : "rgba(255,255,255,0.04)",
                border: `1px solid ${blok ? "rgba(248,113,113,0.35)" : isVandaag ? C.pink + "66" : "rgba(255,255,255,0.08)"}` }}>
                <div style={{ fontSize: 9, color: blok ? C.red : C.muted, fontWeight: 700 }}>{PLAN_DAGEN[d.getDay() === 0 ? 6 : d.getDay() - 1]}</div>
                <div style={{ fontSize: 16, fontWeight: 900, color: blok ? C.red : isVandaag ? C.pink : "#fff" }}>{d.getDate()}</div>
                {blok ? <div style={{ fontSize: 8, color: C.red, fontWeight: 800 }}>🔒</div>
                  : n > 0 && <div style={{ fontSize: 9, color: C.purple, fontWeight: 800 }}>{n}×</div>}
              </div>
            );
          })}
        </div>
        {dagen.map(d => {
          const s = dagStr(d); const lijst = opDag(s); if (!lijst.length) return null;
          return (
            <div key={s} style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: C.label, letterSpacing: 1, textTransform: "uppercase", marginBottom: 8 }}>
                {PLAN_DAGEN[d.getDay() === 0 ? 6 : d.getDay() - 1]} {d.getDate()} {PLAN_MAANDEN[d.getMonth()]}
              </div>
              {lijst.map(a => <AfspraakKaart key={a.id} a={a} />)}
            </div>
          );
        })}
        {dagen.every(d => !opDag(dagStr(d)).length) && <EmptyState icon="📅" text="Geen afspraken — klik op een dag om toe te voegen" />}
      </div>
    );
  };

  const MaandView = () => {
    const isMobiel = window.innerWidth < 640;
    const j = peildatum.getFullYear(), m = peildatum.getMonth();
    const eersteWd = new Date(j, m, 1).getDay();
    const offset = eersteWd === 0 ? 6 : eersteWd - 1;
    const aantalDagen = new Date(j, m + 1, 0).getDate();
    const cellen = Array.from({ length: offset + aantalDagen }, (_, i) => i < offset ? null : new Date(j, m, i - offset + 1));
    return (
      <div>
        {/* Dagnamen header */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: isMobiel ? 1 : 2, marginBottom: isMobiel ? 2 : 4 }}>
          {PLAN_DAGEN.map(d => (
            <div key={d} style={{ textAlign: "center", fontSize: isMobiel ? 8 : 9, fontWeight: 800, color: C.muted, padding: isMobiel ? "2px 0" : "4px 0" }}>
              {isMobiel ? d.slice(0, 1) : d}
            </div>
          ))}
        </div>

        {/* Kalendercellen */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: isMobiel ? 1 : 2 }}>
          {cellen.map((d, i) => {
            if (!d) return <div key={`_${i}`} />;
            const s = dagStr(d); const lijst = opDag(s); const isVandaag = s === TODAY;
            const blok = getBlok(s);
            return (
              <div key={s} onClick={() => openDag(s)}
                style={{
                  minHeight: isMobiel ? 42 : 54,
                  borderRadius: isMobiel ? 6 : 8,
                  padding: isMobiel ? "4px 2px" : "5px 4px",
                  cursor: "pointer",
                  background: blok
                    ? "rgba(248,113,113,0.12)"
                    : isVandaag
                    ? `linear-gradient(135deg,${C.pink}22,${C.purple}22)`
                    : "rgba(255,255,255,0.04)",
                  border: `1px solid ${blok ? "rgba(248,113,113,0.35)" : isVandaag ? C.pink + "50" : "rgba(255,255,255,0.07)"}`,
                }}>
                {/* Dagnummer */}
                <div style={{
                  fontSize: isMobiel ? 10 : 11,
                  fontWeight: isVandaag ? 900 : 600,
                  color: blok ? C.red : isVandaag ? C.pink : "#fff",
                  marginBottom: 2,
                  textAlign: isMobiel ? "center" : "left",
                }}>{d.getDate()}</div>

                {/* Afspraken: op desktop tekst, op mobiel gekleurde stippen */}
                {isMobiel ? (
                  blok
                    ? <div style={{ textAlign: "center", fontSize: 10 }}>🔒</div>
                    : lijst.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 2, justifyContent: "center" }}>
                          {lijst.slice(0, 3).map(a => (
                            <div key={a.id} style={{
                              width: 6, height: 6, borderRadius: "50%",
                              background: STATUS_KLEUR[a.status] || C.purple,
                              flexShrink: 0,
                            }} />
                          ))}
                          {lijst.length > 3 && (
                            <div style={{ fontSize: 7, color: C.muted, lineHeight: "6px" }}>+{lijst.length - 3}</div>
                          )}
                        </div>
                      )
                ) : (
                  <>
                    {blok && (
                      <div style={{ fontSize: 8, fontWeight: 700, color: C.red,
                        background: "rgba(248,113,113,0.2)", borderRadius: 3,
                        padding: "1px 3px", marginBottom: 1, overflow: "hidden",
                        textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        🔒 {blok.type}
                      </div>
                    )}
                    {lijst.slice(0, blok ? 1 : 2).map(a => (
                      <div key={a.id} onClick={e => { e.stopPropagation(); openDag(s); }} style={{
                        fontSize: 8, fontWeight: 700, color: "#fff",
                        background: (STATUS_KLEUR[a.status] || C.purple) + "cc",
                        borderRadius: 3, padding: "1px 3px", marginBottom: 1,
                        overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                      }}>{a.tijdstip} {a.klantNaam || a.behandeling}</div>
                    ))}
                    {lijst.length > (blok ? 1 : 2) && <div style={{ fontSize: 8, color: C.muted }}>+{lijst.length - (blok ? 1 : 2)}</div>}
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* Mobiel: legenda */}
        {isMobiel && (
          <div style={{ marginTop: 12, display: "flex", gap: 10, flexWrap: "wrap" }}>
            {Object.entries(STATUS_KLEUR).map(([status, kleur]) => (
              <div key={status} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <div style={{ width: 8, height: 8, borderRadius: "50%", background: kleur }} />
                <span style={{ fontSize: 10, color: C.muted, textTransform: "capitalize" }}>{status}</span>
              </div>
            ))}
          </div>
        )}

        {/* Mobiel: tip */}
        {isMobiel && (
          <div style={{ marginTop: 8, fontSize: 11, color: C.muted, textAlign: "center" }}>
            Tik op een dag om afspraken te zien of toe te voegen
          </div>
        )}
      </div>
    );
  };

  const printOverzicht = () => {
    const rijen = printAfspraken.map((a, i) => `
      <tr style="background:${i % 2 === 0 ? '#fff' : '#faf7ff'}">
        <td>${fmtDate(a.datum)}</td><td>${a.tijdstip}</td><td>${duurTekst(a.duurMinuten)}</td>
        <td>${esc(a.klantNaam || '—')}</td><td>${esc(a.behandeling || '—')}</td>
        <td>${a.prijsIndicatie ? fmt(a.prijsIndicatie) : '—'}</td>
        <td>${esc(a.status)}</td><td>${esc(a.notities || '')}</td>
      </tr>`).join('');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Planning ${periodeLabel}</title>
      <style>body{font-family:sans-serif;padding:20px;color:#000}h2{margin-bottom:4px}
      p{color:#666;margin-bottom:16px}table{width:100%;border-collapse:collapse;font-size:12px}
      th{background:#e9d5ff;border:1px solid #bbb;padding:6px 8px;text-align:left}
      td{border:1px solid #bbb;padding:5px 8px}</style></head>
      <body><h2>💅 Gewoon bij Isolde — Planning</h2><p>${periodeLabel}</p>
      ${printAfspraken.length === 0 ? '<p>Geen afspraken in deze periode.</p>' :
        `<table><thead><tr>${["Datum","Tijd","Duur","Klant","Behandeling","Prijs","Status","Notities"]
          .map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rijen}</tbody></table>`}
      <div style="text-align:center;margin-top:24px" class="no-print">
        <button onclick="window.print()" style="background:#a855f7;color:#fff;border:none;padding:10px 28px;border-radius:20px;font-size:13px;cursor:pointer">🖨️ Afdrukken / Opslaan als PDF</button>
      </div>
      <style>@media print{.no-print{display:none}}</style>
      </body></html>`;
    openHtmlVenster(html, { breedte: 900, hoogte: 600 });
  };

  return (
    <div>
      {/* Nieuwe klant melding */}
      {nieuweKlant && (
        <Card style={{ background: "rgba(251,146,60,0.1)", border: "1px solid rgba(251,146,60,0.3)", marginBottom: 12 }}>
          <div style={{ fontSize: 13, color: C.orange, marginBottom: 10 }}>
            👤 <strong>{nieuweKlant}</strong> staat nog niet in je relaties.
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Btn small onClick={voegNieuweKlantToe}>Toevoegen aan relaties</Btn>
            <Btn small variant="ghost" onClick={() => setNieuweKlant(null)}>Overslaan</Btn>
          </div>
        </Card>
      )}

      <input ref={kaartFotoRef} type="file" accept="image/*" style={{ display: "none" }}
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; voegFotoToeAanAfspraak(f); }} />

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>
          Planning{fotoBezig && <span style={{ fontSize: 12, fontWeight: 600, color: C.muted, marginLeft: 10 }}>📷 foto uploaden…</span>}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Btn small variant="secondary" onClick={printOverzicht}>🖨️ Print</Btn>
          <Btn small variant="secondary" onClick={() => openBlokModal()}>🔒 Blokkeren</Btn>
          <Btn small onClick={() => openNieuw()}>+ Afspraak</Btn>
        </div>
      </div>

      {/* Periode navigatie + weergave toggle */}
      <div style={{ display: "flex", gap: 6, marginBottom: 10, alignItems: "center" }}>
        <button onClick={() => navPeriode(-1)} style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 10, padding: "8px 13px", color: "#fff", cursor: "pointer", fontSize: 16, fontWeight: 700 }}>‹</button>
        <div style={{ flex: 1, textAlign: "center", fontSize: 13, fontWeight: 800, color: "#fff" }}>{periodeLabel}</div>
        <button onClick={() => navPeriode(1)} style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 10, padding: "8px 13px", color: "#fff", cursor: "pointer", fontSize: 16, fontWeight: 700 }}>›</button>
        <div style={{ display: "flex", borderRadius: 10, overflow: "hidden", border: "1px solid rgba(255,255,255,0.12)" }}>
          {[["dag","Dag"],["week","Week"],["maand","Maand"]].map(([v, l]) => (
            <button key={v} onClick={() => setWeergave(v)} style={{ padding: "8px 11px", fontSize: 11, fontWeight: 700, border: "none", cursor: "pointer", fontFamily: "inherit",
              background: weergave === v ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.07)",
              color: weergave === v ? "#fff" : C.muted }}>{l}</button>
          ))}
        </div>
      </div>

      {/* Vandaag knop */}
      <div style={{ textAlign: "center", marginBottom: 14 }}>
        <button onClick={() => setPeildatum(new Date(TODAY))} style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, padding: "4px 14px", color: C.muted, fontSize: 11, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Vandaag</button>
      </div>

      {weergave === "dag" ? <DagView /> : weergave === "week" ? <WeekView /> : <MaandView />}

      <ConfirmDialog open={!!confirmId} message="Deze afspraak wordt permanent verwijderd."
        onCancel={() => setConfirmId(null)}
        onConfirm={() => { onDelete("afspraken", confirmId); setConfirmId(null); }} />

      {/* Dag blokkeren modal */}
      <Modal open={blokModal} onClose={() => setBlokModal(false)} title="Dag(en) blokkeren">
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}><Input label="Van" type="date" value={blokForm.van} onChange={e => sbf("van", e.target.value)} /></div>
          <div style={{ flex: 1 }}><Input label="Tot en met" type="date" value={blokForm.tot} onChange={e => sbf("tot", e.target.value)} /></div>
        </div>
        <Select label="Type" value={blokForm.type} onChange={e => sbf("type", e.target.value)} options={BLOK_TYPES} />
        <Input label="Reden (optioneel)" value={blokForm.reden} onChange={e => sbf("reden", e.target.value)} placeholder="Bijv. zomervakantie, nagelcursus OPI..." />
        <Btn fullWidth onClick={submitBlok} style={{ marginTop: 4 }}>🔒 Blokkeren</Btn>
      </Modal>

      <Modal open={modal} onClose={() => { setModal(false); setEditItem(null); }} title={editItem ? "Afspraak bewerken" : "Afspraak toevoegen"}>
        <Input label="Datum" type="date" value={form.datum} onChange={e => sf("datum", e.target.value)} />
        <Input label="Tijd" type="time" value={form.tijdstip} onChange={e => sf("tijdstip", e.target.value)} />
        <Field label="Klant">
          <input value={form.klantNaam} onChange={e => sf("klantNaam", e.target.value)}
            list="klanten-planning" placeholder="Naam klant (bestaand of nieuw)"
            style={{ ...inputStyle }}
            onFocus={e => e.target.style.borderColor = C.pink}
            onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"} />
          <datalist id="klanten-planning">
            {klanten.map(k => {
              const naam = `${k.voornaam} ${k.achternaam}`.trim();
              return <option key={k.id} value={naam} />;
            })}
          </datalist>
        </Field>
        <Field label="Behandelingen (tik er één of meer aan)">
          {(() => {
            const namen = [...prijslijst.filter(p => p.naam).map(p => p.naam),
              ...form.behandelingen.filter(n => !prijslijst.some(p => p.naam === n))];
            const zonderDuur = form.behandelingen.filter(n => !(parseInt(prijslijst.find(p => p.naam === n)?.duur) > 0));
            return (
              <>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {namen.map(naam => {
                    const p = prijslijst.find(x => x.naam === naam);
                    const aan = form.behandelingen.includes(naam);
                    return (
                      <button key={naam} type="button" onClick={() => toggleBehandeling(naam)} style={{
                        padding: "7px 10px", borderRadius: 10, cursor: "pointer", fontFamily: "inherit",
                        fontSize: 12, fontWeight: 700, textAlign: "left",
                        border: `1px solid ${aan ? C.pink + "99" : "rgba(255,255,255,0.12)"}`,
                        background: aan ? `linear-gradient(135deg,${C.pink}40,${C.purple}40)` : "rgba(255,255,255,0.05)",
                        color: aan ? "#fff" : C.muted,
                      }}>
                        {aan ? "✓ " : ""}{naam}
                        {p && (p.prijs || p.duur) ? (
                          <span style={{ fontWeight: 500, opacity: 0.8 }}>
                            {" · "}{[p.prijs ? fmt(p.prijs) : null, parseInt(p.duur) > 0 ? duurTekst(p.duur) : null].filter(Boolean).join(" · ")}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                {form.behandelingen.length > 1 && (
                  <div style={{ fontSize: 12, color: C.label, marginTop: 8 }}>
                    {form.behandelingen.length} behandelingen samen: {duurTekst(form.duurMinuten)}
                    {form.prijsIndicatie ? ` · ${fmt(form.prijsIndicatie)}` : ""}
                  </div>
                )}
                {zonderDuur.length > 0 && (
                  <div style={{ fontSize: 11, color: C.orange, marginTop: 6 }}>
                    Geen duur bekend voor: {zonderDuur.join(", ")}. Vul de duur in bij Meer → Prijslijst, of pas hieronder de duur aan.
                  </div>
                )}
              </>
            );
          })()}
        </Field>
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}>
            <Input label={`Duur (min) · ${duurTekst(form.duurMinuten)}`} type="number" min="5" step="5" value={form.duurMinuten}
              onChange={e => sf("duurMinuten", e.target.value)} />
          </div>
          <div style={{ flex: 1 }}>
            <Input label="Prijs indicatie (€)" type="number" step="0.01" value={form.prijsIndicatie}
              onChange={e => sf("prijsIndicatie", e.target.value)} placeholder="0.00" />
          </div>
        </div>
        <Select label="Status" value={form.status} onChange={e => sf("status", e.target.value)}
          options={["gepland","bevestigd","voltooid","geannuleerd"].map(s => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) }))} />
        <Textarea label="Notities" value={form.notities} onChange={e => sf("notities", e.target.value)} placeholder="Bijv. allergie voor acryl..." />
        <Field label="Foto's van het resultaat">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {(form.fotos || []).map(p => (
              <FotoDuim key={p} pad={p} onVerwijder={() => setForm(f => ({ ...f, fotos: f.fotos.filter(x => x !== p) }))} />
            ))}
            <button type="button" onClick={() => formFotoRef.current?.click()} disabled={fotoBezig} aria-label="Foto toevoegen"
              style={{ width: 56, height: 56, borderRadius: 8, border: "1.5px dashed rgba(255,255,255,0.25)",
                background: "rgba(255,255,255,0.05)", color: C.muted, cursor: "pointer", fontSize: fotoBezig ? 11 : 22, fontFamily: "inherit" }}>
              {fotoBezig ? "…" : "📷"}
            </button>
          </div>
          <input ref={formFotoRef} type="file" accept="image/*" style={{ display: "none" }}
            onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; voegFotoToeAanForm(f); }} />
        </Field>
        <Btn onClick={submit} fullWidth disabled={!form.datum || !form.tijdstip} style={{ marginTop: 4 }}>Opslaan</Btn>
      </Modal>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// BTW + INKOMSTENBELASTING OVERZICHT
// ════════════════════════════════════════════════════════════════════════════

// 2026 belastingschijven Box 1
const SCHIJVEN_2026 = [
  { tot: 38883,    tarief: 0.3575 },
  { tot: 78426,    tarief: 0.3756 },
  { tot: Infinity, tarief: 0.4950 },
];

function berekenBoxBelasting(inkomen) {
  let belasting = 0, rest = Math.max(0, inkomen);
  let vorigeGrens = 0;
  for (const { tot, tarief } of SCHIJVEN_2026) {
    const schijfBreedte = tot - vorigeGrens;
    const inSchijf = Math.min(rest, schijfBreedte);
    belasting += inSchijf * tarief;
    rest -= inSchijf;
    vorigeGrens = tot;
    if (rest <= 0) break;
  }
  return belasting;
}

function marginaalTarief(inkomen) {
  for (const { tot, tarief } of SCHIJVEN_2026) {
    if (inkomen <= tot) return tarief;
  }
  return 0.4950;
}

const KWARTALEN = [
  { q: "Q1", label: "Kwartaal 1", periode: "Jan – Mrt", maanden: [0,1,2] },
  { q: "Q2", label: "Kwartaal 2", periode: "Apr – Jun", maanden: [3,4,5] },
  { q: "Q3", label: "Kwartaal 3", periode: "Jul – Sep", maanden: [6,7,8] },
  { q: "Q4", label: "Kwartaal 4", periode: "Okt – Dec", maanden: [9,10,11] },
];

function BTWOverzicht({ inkomsten, uitgaven, ibInst, onUpdateIbInst, ritten }) {
  const huidigJaar = new Date().getFullYear();
  const jaren = [...new Set([
    ...inkomsten.map(x => new Date(x.datum).getFullYear()),
    ...uitgaven.map(x => new Date(x.datum).getFullYear()),
    huidigJaar,
  ])].filter(Boolean).sort((a,b) => b - a);

  const [jaar, setJaar] = useState(huidigJaar);
  const [openKwartaal, setOpenKwartaal] = useState(null);
  const [sectie, setSectie] = useState("btw"); // "btw" | "ib"

  // IB instellingen komen via props (gesynchroniseerd via Supabase)
  const setIbInst = (v) => onUpdateIbInst(v);
  const [editIb, setEditIb] = useState(false);
  const [ibForm, setIbForm] = useState(ibInst);
  // Sync ibForm als ibInst van buiten verandert (Realtime sync)
  useEffect(() => { if (!editIb) setIbForm(ibInst); }, [ibInst]);
  const ibf = (k, v) => setIbForm(f => ({ ...f, [k]: v }));

  const btwVoorPeriode = (maanden) => {
    const ontvangen = inkomsten
      .filter(x => { const d = new Date(x.datum); return d.getFullYear() === jaar && maanden.includes(d.getMonth()); })
      .reduce((s, x) => s + (x.btw || 0), 0);
    const betaald = uitgaven
      .filter(x => { const d = new Date(x.datum); return d.getFullYear() === jaar && maanden.includes(d.getMonth()); })
      .reduce((s, x) => s + ((x.bedragIncl - x.bedragExcl) || 0), 0);
    const verlegd4b = uitgaven
      .filter(x => { const d = new Date(x.datum); return x.btwVerlegd && (x.btwVerlegdType || "4b") === "4b" && d.getFullYear() === jaar && maanden.includes(d.getMonth()); })
      .reduce((s, x) => s + (x.btwVerlegdBedrag || 0), 0);
    const verlegd4a = uitgaven
      .filter(x => { const d = new Date(x.datum); return x.btwVerlegd && x.btwVerlegdType === "4a" && d.getFullYear() === jaar && maanden.includes(d.getMonth()); })
      .reduce((s, x) => s + (x.btwVerlegdBedrag || 0), 0);
    return { ontvangen, betaald, verlegd4a, verlegd4b, verlegd: verlegd4a + verlegd4b, teBetalen: ontvangen - betaald };
  };

  const btwPerMaand = (maand) => {
    const ontvangen = inkomsten
      .filter(x => { const d = new Date(x.datum); return d.getFullYear() === jaar && d.getMonth() === maand; })
      .reduce((s, x) => s + (x.btw || 0), 0);
    const betaald = uitgaven
      .filter(x => { const d = new Date(x.datum); return d.getFullYear() === jaar && d.getMonth() === maand; })
      .reduce((s, x) => s + ((x.bedragIncl - x.bedragExcl) || 0), 0);
    const verlegd = uitgaven
      .filter(x => { const d = new Date(x.datum); return x.btwVerlegd && d.getFullYear() === jaar && d.getMonth() === maand; })
      .reduce((s, x) => s + (x.btwVerlegdBedrag || 0), 0);
    return { ontvangen, betaald, verlegd, saldo: ontvangen - betaald };
  };

  const totaalJaar = btwVoorPeriode([0,1,2,3,4,5,6,7,8,9,10,11]);

  // IB berekening voor geselecteerd jaar
  const ibBerekening = (() => {
    const salaris = parseFloat(ibInst.salaris) || 0;
    const urenOk = ibInst.urencriterium === "ja";
    const isStarter = ibInst.starter === "ja";

    const omzet = inkomsten
      .filter(x => new Date(x.datum).getFullYear() === jaar)
      .reduce((s, x) => s + (x.exclBtw || 0), 0);
    // Kosten van de eigen auto zitten al in de km-aftrek (€0,23/km) en tellen hier niet nog eens mee
    const uitgavenJaar = uitgaven.filter(x => new Date(x.datum).getFullYear() === jaar);
    const kosten = uitgavenJaar.filter(x => !x.eigenAuto).reduce((s, x) => s + (x.bedragExcl || 0), 0);
    const eigenAutoKosten = uitgavenJaar.filter(x => x.eigenAuto).reduce((s, x) => s + (x.bedragExcl || 0), 0);

    // Zakelijke km-aftrek (€0,23/km forfaitair — dit vervangt werkelijke autokosten)
    const zakelijkeKm = (ritten || [])
      .filter(r => new Date(r.datum).getFullYear() === jaar && r.type === "Zakelijk")
      .reduce((s, r) => s + (r.km || 0), 0);
    const kmAftrek = +(zakelijkeKm * 0.23).toFixed(2);

    const brutoWinst = omzet - kosten - kmAftrek;

    const zelfstandigenaftrek = urenOk ? (jaar >= 2026 ? 1200 : 2470) : 0;
    const startersaftrek = (urenOk && isStarter) ? 2123 : 0;
    const winstNaOndAftrek = Math.max(0, brutoWinst - zelfstandigenaftrek - startersaftrek);
    const mkbVrijstelling = winstNaOndAftrek * 0.127;
    const belastbareWinst = Math.max(0, winstNaOndAftrek - mkbVrijstelling);

    const totaalBoxInkomen = salaris + belastbareWinst;
    const belastingTotaal = berekenBoxBelasting(totaalBoxInkomen);
    const belastingAlleen = berekenBoxBelasting(salaris);
    const belastingOpWinst = belastingTotaal - belastingAlleen;
    const margTarief = marginaalTarief(salaris + belastbareWinst / 2);
    const zvwBijdrage = belastbareWinst * 0.0485;

    return { omzet, kosten, eigenAutoKosten, kmAftrek, zakelijkeKm, brutoWinst, zelfstandigenaftrek, startersaftrek,
      winstNaOndAftrek, mkbVrijstelling, belastbareWinst,
      belastingOpWinst, margTarief, zvwBijdrage, totaalExtra: belastingOpWinst + zvwBijdrage };
  })();

  return (
    <div>
      {/* Header + jaar-selector */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>Belastingen</div>
        <div style={{ display: "flex", gap: 6 }}>
          {jaren.map(j => (
            <button key={j} onClick={() => setJaar(j)} style={{
              padding: "6px 14px", borderRadius: 10, fontSize: 13, fontWeight: 700,
              border: "none", cursor: "pointer", fontFamily: "inherit",
              background: j === jaar ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.07)",
              color: j === jaar ? "#fff" : C.muted,
            }}>{j}</button>
          ))}
        </div>
      </div>

      {/* Sectie toggle */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {[["btw","🧾 BTW-aangifte"],["ib","💶 Inkomstenbelasting"]].map(([s, l]) => (
          <button key={s} onClick={() => setSectie(s)} style={{
            flex: 1, padding: "10px 0", borderRadius: 12, fontWeight: 700, fontSize: 13,
            border: "none", cursor: "pointer", fontFamily: "inherit",
            background: sectie === s ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.07)",
            color: sectie === s ? "#fff" : C.muted,
          }}>{l}</button>
        ))}
      </div>

      {sectie === "ib" && (
        <div>
          {/* IB Instellingen */}
          <Card style={{ background: "rgba(99,102,241,0.07)", border: "1px solid rgba(99,102,241,0.2)", marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: editIb ? 12 : 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#818cf8" }}>⚙️ Persoonlijke instellingen</div>
              <Btn small variant="secondary" onClick={() => { if (editIb) { setIbInst(ibForm); } else { setIbForm(ibInst); } setEditIb(!editIb); }}>
                {editIb ? "✓ Opslaan" : "✏️"}
              </Btn>
            </div>
            {editIb ? (
              <>
                <Input label="Bruto jaarsalaris loondienst (€)" type="number" value={ibForm.salaris || ""}
                  onChange={e => ibf("salaris", e.target.value)} placeholder="bijv. 35000" />
                <Select label="Voldoe je aan het urencriterium? (≥1.225 uur/jaar in salon)"
                  value={ibForm.urencriterium || ""} onChange={e => ibf("urencriterium", e.target.value)}
                  options={[{value:"ja",label:"Ja (≥1.225 uur)"},{value:"nee",label:"Nee (<1.225 uur)"}]} />
                <Select label="Ben je starter? (max 5 jaar ondernemer)"
                  value={ibForm.starter || ""} onChange={e => ibf("starter", e.target.value)}
                  options={[{value:"ja",label:"Ja"},{value:"nee",label:"Nee"}]} />
              </>
            ) : (
              <div style={{ fontSize: 12, color: C.muted, marginTop: 6 }}>
                Salaris: <span style={{ color: "#fff" }}>{ibInst.salaris ? fmt(ibInst.salaris) : "niet ingevuld"}</span>
                {" · "}Urencriterium: <span style={{ color: "#fff" }}>{ibInst.urencriterium || "?"}</span>
                {" · "}Starter: <span style={{ color: "#fff" }}>{ibInst.starter || "?"}</span>
              </div>
            )}
          </Card>

          {/* Winstberekening */}
          <Card>
            <SectionTitle>Winstberekening {jaar}</SectionTitle>
            {[
              ["Omzet (excl. BTW)", ibBerekening.omzet, C.green],
              ["Zakelijke kosten (excl. BTW)", -ibBerekening.kosten, C.red],
              ibBerekening.kmAftrek > 0 ? [`Km-aftrek (${ibBerekening.zakelijkeKm.toFixed(0)} km × €0,23)`, -ibBerekening.kmAftrek, C.orange] : null,
              ["= Bruto winst", ibBerekening.brutoWinst, ibBerekening.brutoWinst >= 0 ? "#fff" : C.red],
            ].filter(Boolean).map(([label, val, color]) => (
              <div key={label} style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                <span style={{ fontSize: 13, color: C.muted }}>{label}</span>
                <span style={{ fontSize: 13, fontWeight: 700, color }}>{val < 0 ? `- ${fmt(Math.abs(val))}` : fmt(val)}</span>
              </div>
            ))}
            {ibBerekening.eigenAutoKosten > 0 && (
              <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>
                🚗 {fmt(ibBerekening.eigenAutoKosten)} aan kosten van je eigen auto telt hier niet mee: die zitten al in de km-aftrek.
              </div>
            )}
            {(ibBerekening.kmAftrek > 0 || ibBerekening.eigenAutoKosten > 0) && (
              <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>
                💡 Tank- of autokosten bij Uitgaven? Kies categorie Vervoer en vink "eigen auto" aan, dan worden ze niet dubbel afgetrokken.
              </div>
            )}
          </Card>

          {/* Aftrekposten */}
          <Card>
            <SectionTitle>Ondernemersaftrek {jaar}</SectionTitle>
            <div style={{ fontSize: 11, color: ibInst.urencriterium === "ja" ? C.green : C.orange, marginBottom: 10, fontWeight: 700 }}>
              {ibInst.urencriterium === "ja" ? "✓ Urencriterium gehaald" : ibInst.urencriterium === "nee" ? "⚠️ Urencriterium niet gehaald — aftrekken vervallen" : "⚠️ Stel urencriterium in"}
            </div>
            {[
              ["Zelfstandigenaftrek", -ibBerekening.zelfstandigenaftrek, ibBerekening.zelfstandigenaftrek === 0 ? C.muted : null],
              ibBerekening.startersaftrek > 0 ? ["Startersaftrek ⚡", -ibBerekening.startersaftrek, C.orange] : null,
              ["MKB-winstvrijstelling (12,7%)", -ibBerekening.mkbVrijstelling, null],
              ["= Belastbare winst", ibBerekening.belastbareWinst, "#fff"],
            ].filter(Boolean).map(([label, val, color]) => (
              <div key={label} style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                <span style={{ fontSize: 13, color: C.muted }}>{label}</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: color || C.green }}>
                  {val < 0 ? `- ${fmt(Math.abs(val))}` : fmt(val)}
                </span>
              </div>
            ))}
            {ibBerekening.startersaftrek > 0 && (
              <div style={{ fontSize: 11, color: C.orange, marginTop: 4 }}>
                ⚡ Startersaftrek verdwijnt per 1 januari 2027!
              </div>
            )}
          </Card>

          {/* Schatting belasting */}
          <Card style={{ background: "rgba(248,113,113,0.07)", border: "1px solid rgba(248,113,113,0.2)" }}>
            <SectionTitle>Geschatte belasting op ZZP-inkomen</SectionTitle>
            {!ibInst.salaris && (
              <div style={{ fontSize: 12, color: C.orange, marginBottom: 10 }}>⚠️ Vul je salaris in voor een nauwkeurige schatting</div>
            )}
            {[
              [`Marginaal tarief Box 1 (${(ibBerekening.margTarief * 100).toFixed(2).replace(".", ",")}%)`, ibBerekening.belastingOpWinst, C.red],
              ["ZVW-bijdrage (4,85%)", ibBerekening.zvwBijdrage, C.orange],
            ].map(([label, val]) => (
              <div key={label} style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                <span style={{ fontSize: 13, color: C.muted }}>{label}</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: C.red }}>{fmt(val)}</span>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 10, borderTop: "1px solid rgba(255,255,255,0.1)", marginTop: 4 }}>
              <span style={{ fontSize: 14, fontWeight: 800, color: "#fff" }}>Totaal te reserveren</span>
              <span style={{ fontSize: 20, fontWeight: 900, color: C.red }}>{fmt(ibBerekening.totaalExtra)}</span>
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 10, lineHeight: 1.6 }}>
              Dit is een schatting op basis van 2026-tarieven. Vraag je accountant voor de definitieve aangifte.
            </div>
          </Card>
        </div>
      )}

      {sectie === "btw" && (
        <div>

      {/* Jaartotaal */}
      <Card style={{
        background: totaalJaar.teBetalen > 0 ? "rgba(248,113,113,0.08)" : "rgba(34,197,94,0.08)",
        border: `1px solid ${totaalJaar.teBetalen > 0 ? "rgba(248,113,113,0.25)" : "rgba(34,197,94,0.25)"}`,
        marginBottom: 16,
      }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, marginBottom: 6 }}>TOTAAL {jaar}</div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
          <div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 2 }}>
              Ontvangen <span style={{ color: C.green, fontWeight: 700 }}>{fmt(totaalJaar.ontvangen)}</span>
              {" · "}Betaald <span style={{ color: C.orange, fontWeight: 700 }}>{fmt(totaalJaar.betaald)}</span>
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 11, color: C.muted }}>{totaalJaar.teBetalen > 0 ? "Te betalen" : "Teruggave"}</div>
            <div style={{ fontSize: 26, fontWeight: 900, color: totaalJaar.teBetalen > 0 ? C.red : C.green }}>
              {fmt(Math.abs(totaalJaar.teBetalen))}
            </div>
          </div>
        </div>
      </Card>

      {/* Per kwartaal */}
      {KWARTALEN.map(({ q, label, periode, maanden }) => {
        const { ontvangen, betaald, teBetalen } = btwVoorPeriode(maanden);
        const isOpen = openKwartaal === q;
        return (
          <Card key={q} style={{ marginBottom: 8 }}>
            {/* Header kwartaal */}
            <div onClick={() => setOpenKwartaal(isOpen ? null : q)}
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 15, fontWeight: 800, color: "#fff" }}>{q}</span>
                  <span style={{ fontSize: 12, color: C.muted }}>{periode}</span>
                </div>
                <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>
                  Ontvangen <span style={{ color: C.green }}>{fmt(ontvangen)}</span>
                  {" · "}Betaald <span style={{ color: C.orange }}>{fmt(betaald)}</span>
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <Badge color={teBetalen > 0 ? C.red : C.green}>
                  {teBetalen > 0 ? `▲ ${fmt(teBetalen)}` : `▼ ${fmt(Math.abs(teBetalen))}`}
                </Badge>
                <div style={{ fontSize: 10, color: C.muted, marginTop: 4 }}>{isOpen ? "▲" : "▼"} details</div>
              </div>
            </div>

            {/* Maandbreakdown */}
            {isOpen && (
              <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                {maanden.map(m => {
                  const { ontvangen: mo, betaald: mb, saldo } = btwPerMaand(m);
                  return (
                    <div key={m} style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
                      padding: "8px 0", borderBottom: m !== maanden[2] ? "1px solid rgba(255,255,255,0.05)" : "none" }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: "#e2d0f8" }}>{PLAN_MAANDEN[m]}</div>
                        <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
                          ↑ <span style={{ color: C.green }}>{fmt(mo)}</span>
                          {" · "}↓ <span style={{ color: C.orange }}>{fmt(mb)}</span>
                        </div>
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 800, color: saldo > 0 ? C.red : saldo < 0 ? C.green : C.muted }}>
                        {saldo === 0 ? "—" : (saldo > 0 ? "+" : "") + fmt(Math.abs(saldo))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        );
      })}

      {/* BTW verlegd sectie */}
      {totaalJaar.verlegd > 0 && (
        <Card style={{ background: "rgba(245,158,11,0.07)", border: "1px solid rgba(245,158,11,0.25)", marginTop: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: "#f59e0b", marginBottom: 10 }}>🇧🇪 BTW VERLEGD — EU-AANKOPEN {jaar}</div>
          <div style={{ fontSize: 11, color: C.muted, lineHeight: 1.9 }}>
            In de <strong style={{ color: "#fff" }}>BTW-aangifte</strong> opgeven als:
            {totaalJaar.verlegd4b > 0 && <>
              <br/><span style={{ color: "#fcd34d" }}>• Rubriek 4b</span> — goederen uit EU: <strong style={{ color: "#fff" }}>{fmt(totaalJaar.verlegd4b)}</strong>
            </>}
            {totaalJaar.verlegd4a > 0 && <>
              <br/><span style={{ color: "#fcd34d" }}>• Rubriek 4a</span> — diensten uit EU: <strong style={{ color: "#fff" }}>{fmt(totaalJaar.verlegd4a)}</strong>
            </>}
            <br/><span style={{ color: "#6ee7b7" }}>• Rubriek 5b</span> — voorbelasting (aftrek): <strong style={{ color: "#fff" }}>{fmt(totaalJaar.verlegd)}</strong>
            <br/><span style={{ color: C.muted }}>Netto effect = €0, maar verplicht te melden.</span>
          </div>
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid rgba(245,158,11,0.2)" }}>
            {KWARTALEN.map(({ q, maanden }) => {
              const { verlegd4a, verlegd4b } = btwVoorPeriode(maanden);
              if (!verlegd4a && !verlegd4b) return null;
              return (
                <div key={q} style={{ fontSize: 12, color: C.muted, marginBottom: 4 }}>
                  <span style={{ color: "#fff", fontWeight: 700 }}>{q}:</span>
                  {verlegd4b > 0 && <span> 4b {fmt(verlegd4b)}</span>}
                  {verlegd4a > 0 && <span> · 4a {fmt(verlegd4a)}</span>}
                  <span style={{ color: "#6ee7b7" }}> → 5b {fmt(verlegd4a + verlegd4b)}</span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <div style={{ fontSize: 11, color: C.muted, textAlign: "center", marginTop: 8, lineHeight: 1.6 }}>
        ▲ te betalen aan belastingdienst · ▼ teruggave · BTW 21%
      </div>
      </div>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// STEMPELKAART
// ════════════════════════════════════════════════════════════════════════════
function Stempelkaart({ klanten, onStempel }) {
  const [zoek, setZoek] = useState("");
  const metKaart = klanten.filter(k => (k.stempelDoel || 0) > 0);
  const gefilterd = metKaart.filter(k =>
    !zoek || `${k.voornaam} ${k.achternaam}`.toLowerCase().includes(zoek.toLowerCase())
  ).sort((a, b) => {
    // Klanten die doel bereikt hebben bovenaan
    const aVol = (a.stempels || 0) >= (a.stempelDoel || 10);
    const bVol = (b.stempels || 0) >= (b.stempelDoel || 10);
    if (aVol !== bVol) return aVol ? -1 : 1;
    return `${a.voornaam} ${a.achternaam}`.localeCompare(`${b.voornaam} ${b.achternaam}`);
  });

  return (
    <div>
      <div style={{ fontSize: 20, fontWeight: 900, color: "#fff", marginBottom: 16 }}>Stempelkaarten</div>

      {metKaart.length === 0 ? (
        <EmptyState icon="💳" text="Nog geen klanten met een stempelkaart — stel het in via Relaties → klant bewerken" />
      ) : (
        <>
          <SearchBar value={zoek} onChange={setZoek} placeholder="Zoek klant..." />
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 12 }}>
            {metKaart.filter(k => (k.stempels||0) >= (k.stempelDoel||10)).length} behaald · {metKaart.length} actief
          </div>
          {gefilterd.map(k => {
            const stempels = k.stempels || 0;
            const doel = k.stempelDoel || 10;
            const vol = stempels >= doel;
            const pct = Math.min(100, Math.round(stempels / doel * 100));
            return (
              <Card key={k.id} style={vol ? { border: `1px solid ${C.orange}40`, background: "rgba(251,146,60,0.06)" } : {}}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 }}>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: "#fff" }}>{k.voornaam} {k.achternaam}</div>
                    {k.stempelBeloning && <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>🎁 {k.stempelBeloning}</div>}
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 18, fontWeight: 900, color: vol ? C.orange : C.purple }}>{stempels}/{doel}</div>
                    {vol && <div style={{ fontSize: 11, color: C.orange, fontWeight: 700 }}>🎉 Behaald!</div>}
                  </div>
                </div>

                {/* Visuele stempels */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 10 }}>
                  {Array.from({ length: doel }, (_, i) => (
                    <span key={i} style={{ fontSize: doel > 15 ? 14 : 18, opacity: i < stempels ? 1 : 0.15,
                      filter: i < stempels ? "none" : "grayscale(1)" }}>💅</span>
                  ))}
                </div>

                {/* Progressiebalk */}
                <div style={{ height: 4, background: "rgba(255,255,255,0.1)", borderRadius: 2, marginBottom: 10 }}>
                  <div style={{ height: "100%", width: `${pct}%`, borderRadius: 2,
                    background: vol ? `linear-gradient(90deg,${C.orange},#f59e0b)` : `linear-gradient(90deg,${C.pink},${C.purple})`,
                    transition: "width 0.3s" }} />
                </div>

                {/* Acties */}
                <div style={{ display: "flex", gap: 8 }}>
                  {!vol && (
                    <Btn small onClick={() => onStempel(k, 1)}>+ Stempel geven</Btn>
                  )}
                  {vol && (
                    <Btn small variant="secondary" onClick={() => onStempel(k, -stempels)}
                      style={{ borderColor: `${C.orange}50`, color: C.orange }}>
                      ✓ Beloning verzilverd — reset
                    </Btn>
                  )}
                  {stempels > 0 && !vol && (
                    <Btn small variant="ghost" onClick={() => onStempel(k, -1)}>− Verwijder stempel</Btn>
                  )}
                </div>
              </Card>
            );
          })}
        </>
      )}
    </div>
  );
}

// ── Brand CSS + Factuur HTML generator (module-niveau) ───────────────────────
const BRAND_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,600;1,300;1,400&family=Montserrat:wght@300;400;500&display=swap');
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family:'Montserrat',sans-serif; background:#fff; color:#2a1f1f; }
  .serif { font-family:'Cormorant Garamond',serif; }
  .rose { color:#c4938a; }
  .muted { color:#888; }
`;

function genereerFactuurHtml(factuur, s) {
  const logoHtml = s?.logoBase64
    ? `<img src="${esc(s.logoBase64)}" style="max-height:80px;max-width:240px;object-fit:contain;" />`
    : `<div style="font-family:'Cormorant Garamond',serif;font-size:28px;font-weight:300;letter-spacing:2px;color:#2a1f1f">${esc(s?.naam || "Gewoon bij Isolde")}</div>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Factuur ${esc(factuur.nr)}</title><style>
  ${BRAND_CSS}
  body{padding:48px;max-width:800px;margin:0 auto}
  .header{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:28px;margin-bottom:32px;border-bottom:1px solid #e8d5d0}
  .salon-info{font-size:11px;color:#888;line-height:2;margin-top:10px}
  .factuur-label{font-family:'Cormorant Garamond',serif;font-size:38px;font-weight:300;letter-spacing:4px;color:#2a1f1f;text-align:right}
  .factuur-meta{font-size:11px;color:#888;line-height:2;text-align:right;margin-top:8px}
  .factuur-meta strong{color:#2a1f1f}
  .roze-balk{height:2px;background:linear-gradient(90deg,#e8d5d0,#c4938a,#e8d5d0);margin:0 0 28px}
  .klant-blok{background:#fdf8f7;border-left:3px solid #c4938a;padding:14px 18px;margin-bottom:28px}
  .klant-label{font-size:9px;letter-spacing:2px;text-transform:uppercase;color:#c4938a;margin-bottom:4px}
  .klant-naam{font-family:'Cormorant Garamond',serif;font-size:20px;font-weight:400}
  table{width:100%;border-collapse:collapse;margin-bottom:24px}
  thead tr{border-bottom:2px solid #e8d5d0}
  th{font-size:9px;letter-spacing:1.5px;text-transform:uppercase;color:#c4938a;padding:10px 12px;text-align:left;font-weight:500}
  td{padding:14px 12px;border-bottom:1px solid #f5eeec;font-size:13px}
  .totalen{margin-left:auto;width:260px}
  .totaal-rij{display:flex;justify-content:space-between;padding:5px 0;font-size:12px;color:#888}
  .totaal-rij.main{font-family:'Cormorant Garamond',serif;font-size:20px;font-weight:600;color:#2a1f1f;border-top:1px solid #e8d5d0;padding-top:12px;margin-top:6px}
  .betaling{margin-top:36px;padding:18px 20px;background:#fdf8f7;border:1px solid #e8d5d0;border-radius:4px;font-size:12px;line-height:2}
  .betaling-label{font-size:9px;letter-spacing:2px;text-transform:uppercase;color:#c4938a;margin-bottom:8px}
  .footer{margin-top:36px;text-align:center;font-family:'Cormorant Garamond',serif;font-size:14px;font-style:italic;color:#c4938a;border-top:1px solid #e8d5d0;padding-top:20px}
  @media print{body{padding:30px}}
  </style></head><body>
  <div class="header">
    <div>${logoHtml}<div class="salon-info">${[s?.adres,`${s?.postcode||""} ${s?.stad||""}`.trim(),s?.kvk?`KVK ${s.kvk}`:"",s?.btwNummer?`BTW ${s.btwNummer}`:"",s?.email,s?.telefoon].filter(Boolean).map(esc).join("<br>")}</div></div>
    <div><div class="factuur-label">FACTUUR</div><div class="factuur-meta">Nr. <strong>${esc(factuur.nr)}</strong><br>Datum <strong>${fmtDate(factuur.datum)}</strong><br>Vervaldatum <strong>${fmtDate(factuur.vervalDatum)}</strong></div></div>
  </div>
  <div class="roze-balk"></div>
  ${factuur.klant ? `<div class="klant-blok"><div class="klant-label">Factuur aan</div><div class="klant-naam">${esc(factuur.klant)}</div></div>` : ""}
  <table>
    <thead><tr><th>Omschrijving</th><th style="text-align:right">Excl. BTW</th><th style="text-align:right">BTW 21%</th><th style="text-align:right">Incl. BTW</th></tr></thead>
    <tbody><tr>
      <td style="font-size:14px">${esc(factuur.behandeling)}</td>
      <td style="text-align:right">${fmt(factuur.exclBtw||0)}</td>
      <td style="text-align:right">${fmt(factuur.btw||0)}</td>
      <td style="text-align:right;font-weight:500">${fmt(factuur.prijs||0)}</td>
    </tr></tbody>
  </table>
  <div class="totalen">
    <div class="totaal-rij"><span>Subtotaal excl. BTW</span><span>${fmt(factuur.exclBtw||0)}</span></div>
    <div class="totaal-rij"><span>BTW 21%</span><span>${fmt(factuur.btw||0)}</span></div>
    <div class="totaal-rij main"><span>Totaal</span><span>${fmt(factuur.prijs||0)}</span></div>
  </div>
  <div class="betaling">
    <div class="betaling-label">Betalingsinformatie</div>
    ${s?.iban ? `IBAN <strong>${esc(s.iban)}</strong> t.n.v. <strong>${esc(s.naam||"Gewoon bij Isolde")}</strong><br>` : ""}
    o.v.v. factuurnummer <strong>${esc(factuur.nr)}</strong> — betaling voor <strong>${fmtDate(factuur.vervalDatum)}</strong>
    ${factuur.betaalwijze && factuur.betaalwijze !== "Overschrijving" ? `<br><em style="color:#888">Reeds voldaan via ${esc(factuur.betaalwijze)}</em>` : ""}
    ${factuur.opmerkingen ? `<br><br>${esc(factuur.opmerkingen)}` : ""}
  </div>
  <div class="footer">Bedankt voor uw vertrouwen — ${esc(s?.naam||"Gewoon bij Isolde")} ${s?.tagline ? `· ${esc(s.tagline)}` : ""}</div>
  <div style="text-align:center;margin-top:32px;padding-top:20px" class="no-print">
    <button onclick="window.print()" style="background:linear-gradient(135deg,#c4938a,#a87a72);color:#fff;border:none;padding:12px 32px;border-radius:24px;font-size:14px;cursor:pointer;font-family:'Montserrat',sans-serif;letter-spacing:0.5px">🖨️ Afdrukken / Opslaan als PDF</button>
  </div>
  <style>.no-print { } @media print { .no-print { display:none; } }</style>
  </body></html>`;
}

// ════════════════════════════════════════════════════════════════════════════
// FACTUREN
// ════════════════════════════════════════════════════════════════════════════
const FACTUUR_STATUS = ["concept","verzonden","betaald","vervallen"];
const FACTUUR_STATUS_KLEUR = { concept: "#888", verzonden: "#6366f1", betaald: "#22c55e", vervallen: "#f87171" };

function Facturen({ facturen, salonInst, onDelete, onEdit, onDownload }) {
  const [confirmId, setConfirmId] = useState(null);
  const [editItem, setEditItem] = useState(null);
  const [modal, setModal] = useState(false);
  const [form, setForm] = useState({});
  const sf = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const openEdit = (f) => { setEditItem(f); setForm({ ...f }); setModal(true); };
  const submitEdit = () => { onEdit({ ...editItem, ...form }); setModal(false); setEditItem(null); };

  const gesorteerd = [...facturen].sort((a, b) => (b.datum || "").localeCompare(a.datum || ""));
  const totaalBedrag = facturen.reduce((s, f) => s + (f.prijs || 0), 0);
  const betaald = facturen.filter(f => f.status === "betaald").reduce((s, f) => s + (f.prijs || 0), 0);
  const openstaand = facturen.filter(f => f.status === "verzonden").reduce((s, f) => s + (f.prijs || 0), 0);

  return (
    <div>
      {/* Stats */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 16 }}>
        {[
          ["Totaal", totaalBedrag, C.purple],
          ["Betaald", betaald, C.green],
          ["Openstaand", openstaand, "#6366f1"],
        ].map(([l, v, c]) => (
          <div key={l} style={{ background: `${c}18`, border: `1px solid ${c}30`, borderRadius: 14, padding: "12px 10px", textAlign: "center" }}>
            <div style={{ fontSize: 10, color: c, fontWeight: 700, marginBottom: 3 }}>{l}</div>
            <div style={{ fontSize: 14, fontWeight: 900, color: "#fff" }}>{fmt(v)}</div>
          </div>
        ))}
      </div>

      {gesorteerd.length === 0
        ? <EmptyState icon="🧾" text="Nog geen facturen aangemaakt — klik op 🧾 bij een inkomen" />
        : gesorteerd.map(f => (
          <Card key={f.id}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 14, fontWeight: 800, color: "#fff" }}>{f.nr}</span>
                  <Badge color={FACTUUR_STATUS_KLEUR[f.status] || "#888"}>{f.status}</Badge>
                  {f.nasPad && <Badge color={C.green}>💾 NAS</Badge>}
                </div>
                {f.klant && <div style={{ fontSize: 13, color: "#e2d0f8", marginBottom: 2 }}>{f.klant}</div>}
                <div style={{ fontSize: 11, color: C.muted }}>{fmtDate(f.datum)}{f.behandeling ? ` · ${f.behandeling}` : ""}</div>
                {f.opmerkingen && <div style={{ fontSize: 11, color: C.muted, fontStyle: "italic", marginTop: 4 }}>{f.opmerkingen}</div>}
              </div>
              <div style={{ textAlign: "right", flexShrink: 0, marginLeft: 10 }}>
                <div style={{ fontSize: 18, fontWeight: 900, color: C.green, marginBottom: 4 }}>{fmt(f.prijs)}</div>
                <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                  {f.status !== "betaald" && (
                    <button onClick={() => onEdit({ ...f, status: "betaald" })} title="Markeer als betaald"
                      style={{ background: "none", border: "none", color: "rgba(34,197,94,0.8)", cursor: "pointer", fontSize: 15 }}>✅</button>
                  )}
                  <button onClick={() => onDownload(f)} title="Download/print"
                    style={{ background: "none", border: "none", color: "rgba(99,168,233,0.7)", cursor: "pointer", fontSize: 15 }}>⬇️</button>
                  <button onClick={() => openEdit(f)}
                    style={{ background: "none", border: "none", color: "rgba(200,168,233,0.6)", cursor: "pointer", fontSize: 15 }}>✏️</button>
                  <button onClick={() => setConfirmId(f.id)}
                    style={{ background: "none", border: "none", color: "rgba(248,113,113,0.5)", cursor: "pointer", fontSize: 15 }}>🗑</button>
                </div>
              </div>
            </div>
          </Card>
        ))
      }

      <ConfirmDialog open={!!confirmId} message="Deze factuur wordt permanent verwijderd."
        onCancel={() => setConfirmId(null)}
        onConfirm={() => { onDelete(confirmId); setConfirmId(null); }} />

      <Modal open={modal} onClose={() => { setModal(false); setEditItem(null); }} title="Factuur bewerken">
        <Input label="Factuurnummer" value={form.nr || ""} onChange={e => sf("nr", e.target.value)} />
        <Input label="Datum" type="date" value={form.datum || ""} onChange={e => sf("datum", e.target.value)} />
        <Input label="Vervaldatum" type="date" value={form.vervalDatum || ""} onChange={e => sf("vervalDatum", e.target.value)} />
        <Input label="Klant" value={form.klant || ""} onChange={e => sf("klant", e.target.value)} />
        <Input label="Behandeling / omschrijving" value={form.behandeling || ""} onChange={e => sf("behandeling", e.target.value)} />
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}><Input label="Excl. BTW (€)" type="number" step="0.01" value={form.exclBtw || ""} onChange={e => sf("exclBtw", parseFloat(e.target.value) || 0)} /></div>
          <div style={{ flex: 1 }}><Input label="BTW (€)" type="number" step="0.01" value={form.btw || ""} onChange={e => sf("btw", parseFloat(e.target.value) || 0)} /></div>
          <div style={{ flex: 1 }}><Input label="Incl. BTW (€)" type="number" step="0.01" value={form.prijs || ""} onChange={e => sf("prijs", parseFloat(e.target.value) || 0)} /></div>
        </div>
        <Select label="Status" value={form.status || "verzonden"} onChange={e => sf("status", e.target.value)}
          options={FACTUUR_STATUS.map(s => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) }))} />
        <Textarea label="Opmerkingen" value={form.opmerkingen || ""} onChange={e => sf("opmerkingen", e.target.value)} />
        <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
          <Btn onClick={submitEdit} fullWidth>Opslaan</Btn>
          <Btn variant="secondary" onClick={() => onDownload({ ...editItem, ...form })}>⬇️ Download</Btn>
        </div>
      </Modal>
    </div>
  );
}

// ── Salon Instellingen (voor facturen) ───────────────────────────────────────
function SalonInstellingen({ inst, onUpdate }) {
  const [bewerken, setBewerken] = useState(false);
  const [form, setForm] = useState(inst || {});
  useEffect(() => setForm(inst || {}), [inst]);
  const sf = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // Het logo wordt in de gegevens bewaard en bij elke wijziging opnieuw meegestuurd: daarom verkleinen
  // (max. 600 px, PNG zodat een transparante achtergrond blijft). Een telefoonfoto van 4 MB wordt zo ~100-300 kB.
  const handleLogo = async (e) => {
    const bestand = e.target.files?.[0];
    e.target.value = "";
    if (!bestand) return;
    try {
      const bitmap = await createImageBitmap(bestand);
      const schaal = Math.min(1, 600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * schaal);
      canvas.height = Math.round(bitmap.height * schaal);
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      sf("logoBase64", canvas.toDataURL("image/png"));
    } catch {
      alert("Dit bestand kon niet als logo worden gebruikt. Kies een PNG- of JPG-afbeelding.");
    }
  };

  return (
    <Card style={{ background: "rgba(232,121,249,0.06)", border: "1px solid rgba(232,121,249,0.2)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: bewerken ? 12 : 0 }}>
        <SectionTitle>Salon instellingen (facturen & kaartje)</SectionTitle>
        <Btn small variant="secondary" onClick={() => {
          if (bewerken) onUpdate({ ...inst, ...form });
          setBewerken(!bewerken);
        }}>{bewerken ? "✓ Opslaan" : "✏️ Bewerken"}</Btn>
      </div>
      {bewerken ? (
        <>
          {/* Logo upload */}
          <Field label="Logo">
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              {form.logoBase64 && <img src={form.logoBase64} alt="logo" style={{ height: 48, borderRadius: 8, background: "#fff", padding: 4 }} />}
              <label style={{ flex: 1, background: "rgba(255,255,255,0.07)", border: "1.5px dashed rgba(255,255,255,0.2)",
                borderRadius: 12, padding: "10px", color: C.muted, cursor: "pointer",
                fontSize: 13, textAlign: "center", display: "block" }}>
                {form.logoBase64 ? "📎 Ander logo kiezen" : "📎 Logo uploaden (PNG/JPG)"}
                <input type="file" accept="image/*" style={{ display: "none" }} onChange={handleLogo} />
              </label>
              {form.logoBase64 && <button onClick={() => sf("logoBase64", null)}
                style={{ background: "none", border: "none", color: C.red, cursor: "pointer", fontSize: 16 }}>✕</button>}
            </div>
          </Field>
          <Input label="Salonnaam" value={form.naam || ""} onChange={e => sf("naam", e.target.value)} />
          <Input label="Tagline" value={form.tagline || ""} onChange={e => sf("tagline", e.target.value)} placeholder="Nails & More" />
          <Input label="Adres" value={form.adres || ""} onChange={e => sf("adres", e.target.value)} placeholder="Straat en huisnummer" />
          <div style={{ display: "flex", gap: 10 }}>
            <div style={{ flex: 1 }}><Input label="Postcode" value={form.postcode || ""} onChange={e => sf("postcode", e.target.value)} /></div>
            <div style={{ flex: 2 }}><Input label="Stad" value={form.stad || ""} onChange={e => sf("stad", e.target.value)} /></div>
          </div>
          <Input label="Telefoon" type="tel" value={form.telefoon || ""} onChange={e => sf("telefoon", e.target.value)} />
          <Input label="E-mail" type="email" value={form.email || ""} onChange={e => sf("email", e.target.value)} />
          <Input label="Website" value={form.website || ""} onChange={e => sf("website", e.target.value)} placeholder="www.gewoonbijIsolde.nl" />
          <Input label="Instagram" value={form.instagram || ""} onChange={e => sf("instagram", e.target.value)} placeholder="@gewoonbijIsolde" />
          <Input label="KVK-nummer" value={form.kvk || ""} onChange={e => sf("kvk", e.target.value)} placeholder="12345678" />
          <Input label="BTW-nummer" value={form.btwNummer || ""} onChange={e => sf("btwNummer", e.target.value)} placeholder="NL123456789B01" />
          <Input label="IBAN" value={form.iban || ""} onChange={e => sf("iban", e.target.value)} placeholder="NL00 BANK 0000 0000 00" />
          <Input label="Betalingstermijn (dagen)" type="number" value={form.betalingstermijn || "14"} onChange={e => sf("betalingstermijn", e.target.value)} />
        </>
      ) : (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          {inst?.logoBase64 && <img src={inst.logoBase64} alt="logo" style={{ height: 44, borderRadius: 8, background: "#fff", padding: 4, flexShrink: 0 }} />}
          <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.8 }}>
            {[
              ["Naam", inst?.naam],
              ["Adres", inst?.adres ? `${inst.adres}, ${inst.postcode} ${inst.stad}` : null],
              ["KVK", inst?.kvk],
              ["IBAN", inst?.iban],
            ].filter(([, v]) => v).map(([k, v]) => (
              <div key={k}><span style={{ color: C.label }}>{k}: </span>{v}</div>
            ))}
            {!inst?.iban && <div style={{ color: C.orange }}>⚠️ Vul je gegevens in voor facturen</div>}
          </div>
        </div>
      )}
    </Card>
  );
}

// ── NUC Upload Instellingen ───────────────────────────────────────────────────
function NucInstellingen({ config, onUpdate }) {
  const [testStatus, setTestStatus] = useState(null);
  const [bewerken, setBewerken] = useState(false);
  const [form, setForm] = useState(config || {});

  useEffect(() => setForm(config || {}), [config]);

  const isIngesteld = config?.serverUrl && config?.apiKey;

  const opslaan = () => {
    onUpdate(form);
    setBewerken(false);
    setTestStatus(null);
  };

  // Controleert of de server bereikbaar is, of de API-key klopt (een niet-bestaand bestand opvragen:
  // 404 = sleutel goed, 401 = sleutel fout) en wat de server zelf over zijn toestand meldt.
  const testVerbinding = async () => {
    setTestStatus("bezig");
    const basis = config.serverUrl.replace(/\/$/, "");
    try {
      const health = await fetch(`${basis}/health`, { signal: AbortSignal.timeout(8000) });
      const info = await health.json().catch(() => ({}));
      const sleutel = await fetch(`${basis}/bestand/verbindingstest.txt`, {
        headers: { "x-api-key": config.apiKey }, signal: AbortSignal.timeout(8000),
      });
      if (sleutel.status === 401) setTestStatus({ fout: "Server bereikbaar, maar de API-key klopt niet" });
      else if (info.status === "fout") setTestStatus({ fout: (info.messages || []).join("; ") || "Server meldt een probleem" });
      else if (info.status === "waarschuwing") setTestStatus({ let: (info.messages || []).join("; ") });
      else setTestStatus("ok");
    } catch {
      setTestStatus({ fout: "Geen verbinding (staat de NUC aan?)" });
    }
  };

  return (
    <Card style={{ background: "rgba(99,102,241,0.07)", border: "1px solid rgba(99,102,241,0.2)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <SectionTitle>Bewijsstukken (NUC)</SectionTitle>
        <Btn small variant="secondary" onClick={() => { setForm(config); setBewerken(!bewerken); setTestStatus(null); }}>
          {bewerken ? "Annuleren" : "✏️ Bewerken"}
        </Btn>
      </div>

      {!bewerken ? (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <div style={{ width: 8, height: 8, borderRadius: "50%",
              background: isIngesteld ? C.green : C.orange,
              boxShadow: `0 0 6px ${isIngesteld ? C.green : C.orange}` }} />
            <span style={{ fontSize: 13, fontWeight: 700, color: isIngesteld ? C.green : C.orange }}>
              {isIngesteld ? "Server ingesteld" : "Nog niet ingesteld"}
            </span>
          </div>
          {isIngesteld && (
            <>
              <div style={{ fontSize: 11, color: C.muted, fontFamily: "monospace", marginBottom: 8, wordBreak: "break-all" }}>
                {config.serverUrl}
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <Btn small variant="secondary" onClick={testVerbinding} disabled={testStatus === "bezig"}>
                  {testStatus === "bezig" ? "⏳ Testen..." : "🔌 Test verbinding"}
                </Btn>
                {testStatus === "ok" && <span style={{ fontSize: 12, color: C.green, fontWeight: 700 }}>✓ Verbonden!</span>}
                {testStatus?.let && <span style={{ fontSize: 12, color: C.orange, fontWeight: 700 }}>✓ Verbonden, let op: {testStatus.let}</span>}
                {testStatus?.fout && <span style={{ fontSize: 12, color: C.red, fontWeight: 700 }}>✗ {testStatus.fout}</span>}
              </div>
            </>
          )}
          {!isIngesteld && (
            <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7 }}>
              Installeer de server op de NUC en vul hier de Tailscale URL en API-key in.
              Zie <span style={{ color: "#60a5fa" }}>upload-server/README.md</span> voor instructies.
            </div>
          )}
        </>
      ) : (
        <>
          <Input label="Server URL (Tailscale Funnel adres)"
            value={form.serverUrl || ""} onChange={e => setForm(f => ({ ...f, serverUrl: e.target.value }))}
            placeholder="https://jouw-nuc.staartje-xxxxx.ts.net" />
          <Input label="API-key (wachtwoord uit .env)"
            value={form.apiKey || ""} onChange={e => setForm(f => ({ ...f, apiKey: e.target.value }))}
            placeholder="nagels2026geheim" />
          <Input label="Viewer-sleutel (optioneel — alleen-lezen, voor delen met boekhouder, VIEWER_KEY uit .env)"
            value={form.viewerKey || ""} onChange={e => setForm(f => ({ ...f, viewerKey: e.target.value }))}
            placeholder="boekhouder-bonnen-2026" />
          <div style={{ fontSize: 11, color: C.muted, lineHeight: 1.6, margin: "-4px 0 12px" }}>
            Met een aparte viewer-sleutel kunnen bewijsstuk-links in de export
            geopend worden zonder dat de ontvanger ook kan uploaden. Laat je dit
            leeg, dan gebruiken die links de gewone API-key.
          </div>
          <Btn onClick={opslaan} fullWidth disabled={!form.serverUrl || !form.apiKey}>Opslaan</Btn>
        </>
      )}
    </Card>
  );
}

// ── Google Agenda koppeling ───────────────────────────────────────────────────
// Werkt volledig via Vercel (geen NUC/server nodig): de feed wordt gegenereerd
// door een serverless function op /api/agenda, beveiligd met een geheim token
// dat in Vercel als omgevingsvariabele AGENDA_TOKEN staat.
function GoogleAgendaKoppeling({ salonInst, onUpdate }) {
  const [bewerken, setBewerken] = useState(false);
  const [tokenInvoer, setTokenInvoer] = useState(salonInst?.agendaToken || "");
  const [gekopieerd, setGekopieerd] = useState(false);

  useEffect(() => setTokenInvoer(salonInst?.agendaToken || ""), [salonInst?.agendaToken]);

  const token = salonInst?.agendaToken || "";
  const agendaUrl = token
    ? `${window.location.origin}/api/agenda?token=${encodeURIComponent(token)}`
    : null;

  const opslaan = () => {
    onUpdate({ ...salonInst, agendaToken: tokenInvoer.trim() });
    setBewerken(false);
  };

  const kopieer = async () => {
    if (!agendaUrl) return;
    try {
      await navigator.clipboard.writeText(agendaUrl);
      setGekopieerd(true);
      setTimeout(() => setGekopieerd(false), 2000);
    } catch {}
  };

  return (
    <Card style={{ background: "rgba(99,102,241,0.07)", border: "1px solid rgba(99,102,241,0.2)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <SectionTitle>📅 Koppeling met Google Agenda</SectionTitle>
        <Btn small variant="secondary" onClick={() => { setTokenInvoer(token); setBewerken(!bewerken); }}>
          {bewerken ? "Annuleren" : token ? "✏️ Bewerken" : "Instellen"}
        </Btn>
      </div>

      {bewerken ? (
        <>
          <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7, marginBottom: 8 }}>
            Verzin een geheim wachtwoord (token) en zet <i>precies hetzelfde</i> woord
            ook als omgevingsvariabele <span style={{ color: "#60a5fa" }}>AGENDA_TOKEN</span> in
            de Vercel-projectinstellingen (Settings → Environment Variables).
          </div>
          <Input label="Agenda-token" value={tokenInvoer} onChange={e => setTokenInvoer(e.target.value)}
            placeholder="isolde-agenda-2026-geheim" />
          <Btn onClick={opslaan} fullWidth disabled={!tokenInvoer.trim()}>Opslaan</Btn>
        </>
      ) : !agendaUrl ? (
        <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7 }}>
          Stel een agenda-token in om automatisch een abonnee-link voor Google Agenda
          te krijgen — daarmee verschijnt de planning vanzelf in de agenda, zonder
          dat daar een server (zoals de NUC) bij nodig is.
        </div>
      ) : (
        <>
          <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7, marginBottom: 10 }}>
            Met onderstaande link kan Google Agenda zich automatisch abonneren op de
            planning. Nieuwe en gewijzigde afspraken verschijnen
            dan vanzelf in de agenda — Google ververst dit periodiek (kan tot enkele uren duren).
          </div>
          <div style={{ fontSize: 11, color: "#e2d0f8", fontFamily: "monospace", wordBreak: "break-all",
            background: "rgba(255,255,255,0.05)", padding: 10, borderRadius: 8, marginBottom: 10 }}>
            {agendaUrl}
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14 }}>
            <Btn small variant="secondary" onClick={kopieer}>📋 Link kopiëren</Btn>
            {gekopieerd && <span style={{ fontSize: 12, color: C.green, fontWeight: 700 }}>✓ Gekopieerd!</span>}
          </div>
          <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.8 }}>
            <b style={{ color: "#fff" }}>Zo voeg je 'm toe in Google Agenda:</b><br />
            1. Open <span style={{ color: "#60a5fa" }}>calendar.google.com</span> in de browser
            (op een computer, of op de telefoon via "Desktopsite")<br />
            2. Klik links bij "Andere agenda's" op <b>+</b> → <b>Op URL abonneren</b><br />
            3. Plak de gekopieerde link → <b>Agenda toevoegen</b><br />
            4. Klaar! De agenda verschijnt voortaan automatisch overal waar ze met
            dit Google-account is ingelogd, dus ook in de Google Agenda-app op de telefoon.
          </div>
        </>
      )}
    </Card>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// BANK (Knab mutaties + controle)
// ════════════════════════════════════════════════════════════════════════════
const BANK_BESTEMMINGEN = [
  { id: "bankkosten", icon: "🏦", label: "Rente & kosten Knab" },
  { id: "prive", icon: "👤", label: "Privé storting / opname" },
  { id: "btw", icon: "🧾", label: "BTW betaling / teruggaaf" },
  { id: "sparen", icon: "🐖", label: "Overboeking sparen" },
  { id: "ib", icon: "💶", label: "Inkomstenbelasting" },
  { id: "overig", icon: "📌", label: "Overig" },
];
const bestemmingTekst = (id) => {
  if (id === "inkomst") return "Inkomst";
  if (id === "uitgave") return "Uitgave";
  return BANK_BESTEMMINGEN.find(b => b.id === id)?.label || "";
};
const bestemmingLabel = (id) => {
  if (id === "inkomst") return "💰 Inkomst";
  if (id === "uitgave") return "🧾 Uitgave";
  const b = BANK_BESTEMMINGEN.find(x => x.id === id);
  return b ? `${b.icon} ${b.label}` : "";
};
const isKnabPotje = (omschrijving) =>
  /^(inkomstenverdeler transactie|btw sparen betaling)\b/i.test(String(omschrijving || "").trim());
const stripBank = (x) => {
  const { bankVerifieerd, bankDatum, bankOmschrijving, bankBedrag, bankMutatieId, ...rest } = x;
  return rest;
};

function Bank({ bankmutaties, inkomsten, uitgaven, bankNamen = [], onUpdate }) {
  const fileRef = useRef(null);
  const [filter, setFilter] = useState("open");
  const [actief, setActief] = useState(null);
  const [zoek, setZoek] = useState("");
  const [melding, setMelding] = useState("");
  const [toonZonderBank, setToonZonderBank] = useState(false);
  const [toonGenegeerd, setToonGenegeerd] = useState(false);

  const parseRegel = (regel, sep) => {
    const cols = [];
    let veld = "", inQ = false;
    for (const c of regel) {
      if (c === '"') { inQ = !inQ; }
      else if (c === sep && !inQ) { cols.push(veld); veld = ""; }
      else { veld += c; }
    }
    cols.push(veld);
    return cols;
  };

  // "04-12-2026", "2026-12-04" of "20261204" -> "2026-12-04"
  const leesDatum = (ruw) => {
    const t = String(ruw || "").trim();
    let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    m = /^(\d{4})(\d{2})(\d{2})$/.exec(t);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return null;
  };

  // "1.234,56" / "13,76" / "45" / "-12.50" -> getal
  const leesBedrag = (ruw) => {
    const t = String(ruw || "").trim().replace(/\s|€/g, "");
    if (t.includes(",")) return parseFloat(t.replace(/\./g, "").replace(",", ".")) || 0;
    if (/^[-+]?\d+\.\d{1,2}$/.test(t)) return parseFloat(t) || 0;
    return parseFloat(t.replace(/\./g, "")) || 0;
  };

  // Af of bij? Knab: "Afschrijvingen"/"Bijschrijvingen", ouder: "Af"/"Bij", soms "D"/"C" of "Debet"/"Credit"
  const leesBij = (ruw, bedrag) => {
    const t = String(ruw || "").trim().toLowerCase();
    if (t.startsWith("bij") || t === "c" || t.startsWith("credit")) return true;
    if (t.startsWith("af") || t === "d" || t.startsWith("debet")) return false;
    return bedrag > 0;
  };

  const parseCsv = (tekst) => {
    const regels = tekst.replace(/^﻿/, "").replace(/\r/g, "").split("\n").filter(r => r.trim());
    if (!regels.length) return [];
    const sep = regels[0].includes(";") ? ";" : regels[0].includes("\t") ? "\t" : ",";
    const kop = parseRegel(regels[0], sep).map(h => h.trim().toLowerCase());
    const kolom = (...namen) => {
      for (const n of namen) { const i = kop.indexOf(n); if (i >= 0) return i; }
      return -1;
    };

    // Nieuwe Knab-export (en andere bestanden met een kopregel): kolommen op naam zoeken
    const k = {
      datum: kolom("transactiedatum", "datum", "boekdatum", "valutadatum"),
      bedrag: kolom("bedrag", "bedrag (eur)"),
      afBij: kolom("creditdebet", "af bij", "af/bij", "debet/credit"),
      naam: kolom("tegenrekeninghouder", "naam tegenpartij", "naam / omschrijving", "naam"),
      omschrijving: kolom("omschrijving", "mededelingen", "omschrijving-1"),
    };
    const metKop = k.datum >= 0 && k.bedrag >= 0;

    const lijst = [];
    for (let i = 1; i < regels.length; i++) {
      const c = parseRegel(regels[i], sep);
      let datumRaw, naam, afBij, bedragRaw, mededelingen;
      if (metKop) {
        datumRaw = c[k.datum];
        bedragRaw = c[k.bedrag];
        afBij = k.afBij >= 0 ? c[k.afBij] : "";
        naam = k.naam >= 0 ? c[k.naam] : "";
        mededelingen = k.omschrijving >= 0 ? c[k.omschrijving] : "";
      } else {
        // Oude indeling: Datum;Naam;Rekening;Tegenrekening;Code;Af Bij;Bedrag;Mutatiesoort;Mededelingen...
        if (c.length < 7) continue;
        let rest;
        [datumRaw, naam, , , , afBij, bedragRaw, , ...rest] = c;
        mededelingen = rest.join(" ");
      }
      const datum = leesDatum(datumRaw);
      if (!datum) continue;
      const bedrag = leesBedrag(bedragRaw);
      if (bedrag === 0) continue;
      const isBij = leesBij(afBij, bedrag);
      naam = String(naam || "").trim();
      const omschrijving = (String(mededelingen || "").trim() || naam).replace(/\s+/g, " ").slice(0, 60);
      lijst.push({ datum, naam, bedrag: Math.abs(bedrag), isBij, omschrijving });
    }
    return lijst;
  };

  const handleFile = (e) => {
    const bestand = e.target.files?.[0];
    if (!bestand) return;
    e.target.value = "";
    const reader = new FileReader();
    reader.onload = ev => {
      const lijst = parseCsv(ev.target.result);
      if (!lijst.length) { setMelding("Geen transacties gevonden in dit bestand."); return; }
      const bestaand = new Set(bankmutaties.map(m => m.key));
      const teller = {};
      const nieuw = [];
      lijst.forEach(t => {
        const basis = `${t.datum}|${t.isBij ? "+" : "-"}${t.bedrag.toFixed(2)}|${t.naam}|${t.omschrijving}`;
        teller[basis] = (teller[basis] || 0) + 1;
        const key = `${basis}#${teller[basis]}`;
        if (bestaand.has(key)) return;
        // Knab zet bij elke ontvangst automatisch geld apart in de eigen potjes (inkomstenverdeler / BTW sparen):
        // dat is geen kosten maar sparen, dus meteen zo indelen
        const bestemming = !t.isBij && isKnabPotje(t.omschrijving) ? "sparen" : null;
        nieuw.push({ id: uid(), key, ...t, bestemming, koppelId: null });
      });
      if (nieuw.length) onUpdate({ bankmutaties: [...bankmutaties, ...nieuw] });
      const auto = nieuw.filter(m => m.bestemming).length;
      setMelding(`${nieuw.length} nieuwe mutaties toegevoegd, ${lijst.length - nieuw.length} stonden er al.` +
        (auto ? ` ${auto} automatische Knab-overboekingen naar je potjes zijn al ingedeeld als "Overboeking sparen".` : ""));
      setFilter("open");
    };
    reader.readAsText(bestand, "UTF-8");
  };

  const boekingVan = (m) => {
    if (!m.koppelId) return null;
    return (m.bestemming === "inkomst" ? inkomsten : (m.bestemming === "uitgave" || m.bestemming === "bankkosten") ? uitgaven : [])
      .find(x => x.id === m.koppelId) || null;
  };
  const isVerwerkt = (m) => !!m.bestemming &&
    ((m.bestemming !== "inkomst" && m.bestemming !== "uitgave") || !!boekingVan(m));

  // Volgorde: zelfde bedrag én passende naam, dan zelfde bedrag, dan passende naam, dan de rest; daarbinnen op datum.
  // "Passende naam": eerder aan deze betaler gekoppeld (onthouden), of de namen lijken op elkaar.
  const kandidaten = (m) => {
    const veld = m.isBij ? "prijs" : "bedragIncl";
    return (m.isBij ? inkomsten : uitgaven)
      .filter(k => !k.bankVerifieerd && !k.bankNegeren)
      .map(k => {
        const exact = Math.abs((parseFloat(k[veld]) || 0) - m.bedrag) < 0.02;
        const naam = naamScore(bankNamen, m, m.isBij ? k.klant : k.leverancier);
        return { k, exact, naam, score: (exact ? 2 : 0) + (naam ? 1 : 0),
          afstand: Math.abs(new Date(k.datum) - new Date(m.datum)) };
      })
      .sort((a, b) => (b.score - a.score) || (b.naam - a.naam) || (a.afstand - b.afstand));
  };

  const bankInfo = (m) => ({
    bankVerifieerd: true, bankDatum: m.datum, bankOmschrijving: m.omschrijving,
    bankBedrag: m.bedrag, bankMutatieId: m.id,
  });

  const ontkoppelUpdates = (m) => {
    const upd = {};
    const b = boekingVan(m);
    if (b && m.bestemming === "inkomst") upd.inkomsten = inkomsten.map(x => x.id === b.id ? stripBank(x) : x);
    if (b && m.bestemming === "uitgave") upd.uitgaven = uitgaven.map(x => x.id === b.id ? stripBank(x) : x);
    // Een automatisch aangemaakte bankkosten-uitgave hoort bij de mutatie en verdwijnt mee
    if (b && m.bestemming === "bankkosten") {
      upd.uitgaven = b.autoBank ? uitgaven.filter(x => x.id !== b.id) : uitgaven.map(x => x.id === b.id ? stripBank(x) : x);
    }
    return upd;
  };

  const sluit = () => { setActief(null); setZoek(""); };

  const koppel = (m, boeking) => {
    const soort = m.isBij ? "inkomst" : "uitgave";
    const upd = { bankmutaties: bankmutaties.map(x => x.id === m.id ? { ...x, bestemming: soort, koppelId: boeking.id } : x) };
    // Onthouden welke naam op het afschrift bij deze klant/leverancier hoort
    const namen = onthoud(bankNamen, m, m.isBij ? boeking.klant : boeking.leverancier, uid);
    if (namen) upd.bankNamen = namen;
    if (m.isBij) upd.inkomsten = inkomsten.map(x => x.id === boeking.id ? { ...x, ...bankInfo(m) } : x);
    else upd.uitgaven = uitgaven.map(x => x.id === boeking.id ? { ...x, ...bankInfo(m) } : x);
    onUpdate(upd);
    sluit();
  };

  const nieuweBoeking = (m) => {
    const id = uid();
    const soort = m.isBij ? "inkomst" : "uitgave";
    const upd = { bankmutaties: bankmutaties.map(x => x.id === m.id ? { ...x, bestemming: soort, koppelId: id } : x) };
    const bekend = bekendeNamen(bankNamen, m)[0];
    if (m.isBij) {
      upd.inkomsten = [...inkomsten, { id, datum: m.datum, behandeling: m.omschrijving, klant: bekend || "",
        betaalwijze: "Pin", bonPad: "", ...bankInfo(m), prijs: m.bedrag,
        btw: +(m.bedrag / 1.21 * 0.21).toFixed(2), exclBtw: +(m.bedrag / 1.21).toFixed(2) }];
    } else {
      upd.uitgaven = [...uitgaven, { id, datum: m.datum, categorie: "Overig", omschrijving: m.omschrijving,
        leverancier: bekend || betalerVan(m), betaalwijze: "Pin", bonPad: "", ...bankInfo(m),
        bedragExcl: +(m.bedrag / 1.21).toFixed(2), bedragIncl: m.bedrag }];
    }
    onUpdate(upd);
    sluit();
  };

  const zetCategorie = (m, bestemming) => {
    // Bankkosten zijn aftrekbare kosten: maak er meteen een uitgave van (zonder BTW), zodat ze in de winst meetellen
    if (bestemming === "bankkosten" && !m.isBij) {
      const id = uid();
      onUpdate({
        bankmutaties: bankmutaties.map(x => x.id === m.id ? { ...x, bestemming, koppelId: id } : x),
        uitgaven: [...uitgaven, { id, datum: m.datum, categorie: "Bankkosten Knab", omschrijving: m.omschrijving,
          leverancier: "Knab", betaalwijze: "Overschrijving", bonPad: "", ...bankInfo(m), autoBank: true,
          bedragExcl: m.bedrag, bedragIncl: m.bedrag, btwTarief: 0 }],
      });
    } else {
      onUpdate({ bankmutaties: bankmutaties.map(x => x.id === m.id ? { ...x, bestemming, koppelId: null } : x) });
    }
    sluit();
  };

  const ontkoppel = (m) => {
    onUpdate({
      bankmutaties: bankmutaties.map(x => x.id === m.id ? { ...x, bestemming: null, koppelId: null } : x),
      ...ontkoppelUpdates(m),
    });
  };

  const verwijder = (m) => {
    if (!window.confirm("Deze bankmutatie uit de app verwijderen? Bij een nieuwe import komt ze weer terug.")) return;
    onUpdate({ bankmutaties: bankmutaties.filter(x => x.id !== m.id), ...ontkoppelUpdates(m) });
    sluit();
  };

  const voorstellen = (() => {
    const gebruikt = new Set();
    const res = [];
    const teDoen = bankmutaties.filter(m => !isVerwerkt(m));
    const klaar = new Set();
    // Alleen voorstellen bij hetzelfde bedrag én dicht bij de datum (anders koppelt €35 in januari aan €35 in juni).
    // Eerst de mutaties waarbij ook de naam past, zodat die niet door een andere met hetzelfde bedrag worden weggekaapt.
    for (const metNaam of [true, false]) {
      teDoen.forEach(m => {
        if (klaar.has(m.id)) return;
        const c = kandidaten(m).find(x => x.exact && (!metNaam || x.naam) && x.afstand <= 14 * 86400000 && !gebruikt.has(x.k.id));
        if (c) { gebruikt.add(c.k.id); klaar.add(m.id); res.push({ m, k: c.k }); }
      });
    }
    return res;
  })();

  const autoKoppel = () => {
    if (!voorstellen.length) return;
    if (!window.confirm(`${voorstellen.length} mutaties automatisch koppelen aan de boeking met hetzelfde bedrag?`)) return;
    const perMutatie = Object.fromEntries(voorstellen.map(v => [v.m.id, v]));
    const perBoeking = Object.fromEntries(voorstellen.map(v => [v.k.id, v.m]));
    const upd = {
      bankmutaties: bankmutaties.map(x => perMutatie[x.id]
        ? { ...x, bestemming: x.isBij ? "inkomst" : "uitgave", koppelId: perMutatie[x.id].k.id } : x),
    };
    if (voorstellen.some(v => v.m.isBij)) {
      upd.inkomsten = inkomsten.map(x => perBoeking[x.id]?.isBij ? { ...x, ...bankInfo(perBoeking[x.id]) } : x);
    }
    if (voorstellen.some(v => !v.m.isBij)) {
      upd.uitgaven = uitgaven.map(x => perBoeking[x.id] && !perBoeking[x.id].isBij ? { ...x, ...bankInfo(perBoeking[x.id]) } : x);
    }
    onUpdate(upd);
  };

  const open = bankmutaties.filter(m => !isVerwerkt(m));
  const klaar = bankmutaties.filter(m => isVerwerkt(m));
  const lijst = (filter === "open" ? open : filter === "klaar" ? klaar : bankmutaties)
    .slice().sort((a, b) => (b.datum || "").localeCompare(a.datum || ""));

  const zonderBank = (arr, veld) => arr
    .filter(x => !x.bankVerifieerd && !x.bankNegeren && !NIET_VIA_KNAB.includes(x.betaalwijze) && (parseFloat(x[veld]) || 0) > 0)
    .sort((a, b) => (b.datum || "").localeCompare(a.datum || ""));
  const incZonder = zonderBank(inkomsten, "prijs");
  const uitZonder = zonderBank(uitgaven, "bedragIncl");
  const genegeerd = [...inkomsten.filter(x => x.bankNegeren).map(x => ["💰", x, "prijs"]),
    ...uitgaven.filter(x => x.bankNegeren).map(x => ["🧾", x, "bedragIncl"])]
    .sort((a, b) => (b[1].datum || "").localeCompare(a[1].datum || ""));

  // Boeking hoeft niet bij een Knab-mutatie (bijv. betaald vanaf een andere rekening): uit de controle halen of terugzetten
  const zetNegeren = (x, aan) => {
    const pas = (arr) => arr.map(y => {
      if (y.id !== x.id) return y;
      if (aan) return { ...y, bankNegeren: true };
      const { bankNegeren, ...rest } = y;
      return rest;
    });
    onUpdate(inkomsten.some(y => y.id === x.id) ? { inkomsten: pas(inkomsten) } : { uitgaven: pas(uitgaven) });
  };

  const m = bankmutaties.find(x => x.id === actief);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>🏦 Bankgegevens</div>
        <input ref={fileRef} type="file" accept=".csv" style={{ display: "none" }} onChange={handleFile} />
        <Btn small onClick={() => fileRef.current?.click()}>CSV importeren</Btn>
      </div>

      <div style={{ fontSize: 13, color: C.muted, marginBottom: 14, lineHeight: 1.7 }}>
        Download een CSV uit je Knab zakelijke rekening via <b>Transacties → Exporteren → CSV</b>.
        Elke mutatie moet gekoppeld worden aan een inkomst of uitgave, of een bestemming krijgen
        (privé, BTW, sparen, ...). Zo blijft er nooit een mutatie liggen.
      </div>

      {melding && (
        <div style={{ fontSize: 12, color: C.green, marginBottom: 12 }}>✓ {melding}</div>
      )}

      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <Card style={{ flex: 1, marginBottom: 0, padding: 12, textAlign: "center",
          border: `1px solid ${open.length ? C.orange + "66" : C.border}` }}>
          <div style={{ fontSize: 22, fontWeight: 900, color: open.length ? C.orange : C.green }}>{open.length}</div>
          <div style={{ fontSize: 11, color: C.muted }}>nog te verwerken</div>
        </Card>
        <Card style={{ flex: 1, marginBottom: 0, padding: 12, textAlign: "center" }}>
          <div style={{ fontSize: 22, fontWeight: 900, color: C.green }}>{klaar.length}</div>
          <div style={{ fontSize: 11, color: C.muted }}>verwerkt</div>
        </Card>
      </div>

      {voorstellen.length > 0 && (
        <Btn onClick={autoKoppel} fullWidth variant="secondary" style={{ marginBottom: 14 }}>
          🔗 Automatisch koppelen ({voorstellen.length} voorstellen op bedrag en datum)
        </Btn>
      )}

      <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
        {[["open", "Te verwerken"], ["klaar", "Verwerkt"], ["alle", "Alle"]].map(([f, l]) => (
          <button key={f} onClick={() => setFilter(f)} style={{
            flex: 1, padding: "8px 0", borderRadius: 10, fontSize: 12, fontWeight: 700,
            border: "none", cursor: "pointer", fontFamily: "inherit",
            background: filter === f ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.07)",
            color: filter === f ? "#fff" : C.muted,
          }}>{l}</button>
        ))}
      </div>

      {lijst.length === 0 ? (
        <EmptyState icon="🏦" text={bankmutaties.length === 0
          ? "Nog geen bankmutaties — importeer een Knab CSV"
          : filter === "open" ? "Alles is verwerkt 🎉" : "Geen mutaties"} />
      ) : lijst.map(t => {
        const verwerkt = isVerwerkt(t);
        return (
          <Card key={t.id} onClick={() => setActief(t.id)} style={{ padding: 14, marginBottom: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#fff", marginBottom: 2,
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.omschrijving}</div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>{fmtDate(t.datum)} · {t.naam}</div>
                {verwerkt
                  ? <Badge color={C.purple}>{bestemmingLabel(t.bestemming)}</Badge>
                  : <Badge color={C.orange}>⚠️ Nog te verwerken</Badge>}
              </div>
              <div style={{ fontSize: 15, fontWeight: 900, color: t.isBij ? C.green : C.red, flexShrink: 0 }}>
                {t.isBij ? "+" : "−"}{fmt(t.bedrag)}
              </div>
            </div>
          </Card>
        );
      })}

      {/* Omgekeerde controle: boekingen zonder bankmutatie */}
      {bankmutaties.length > 0 && (
        <Card style={{ marginTop: 16 }}>
          <SectionTitle>Boekingen zonder bankmutatie</SectionTitle>
          <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.7 }}>
            {incZonder.length} inkomsten en {uitZonder.length} uitgaven hebben nog geen bankmutatie
            (contant, cadeau en privérekening tellen niet mee). Is iets niet via de Knab betaald, bijvoorbeeld
            vanaf je eigen rekening? Tik dan op <b>Negeren</b>.
          </div>
          {(incZonder.length + uitZonder.length) > 0 && (
            <button onClick={() => setToonZonderBank(!toonZonderBank)} style={{
              marginTop: 8, background: "none", border: "none", color: C.label, cursor: "pointer",
              fontSize: 12, fontWeight: 700, fontFamily: "inherit", padding: 0 }}>
              {toonZonderBank ? "▲ Verbergen" : "▼ Tonen"}
            </button>
          )}
          {toonZonderBank && [["💰", incZonder, "prijs"], ["🧾", uitZonder, "bedragIncl"]].flatMap(([icon, arr, veld]) =>
            arr.slice(0, 50).map(x => (
              <div key={x.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10,
                fontSize: 12, color: "#fff", padding: "6px 0", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {icon} {fmtDate(x.datum)} · {x.behandeling || x.omschrijving || x.categorie}{x.leverancier ? ` · ${x.leverancier}` : x.klant ? ` · ${x.klant}` : ""}
                </span>
                <span style={{ color: C.muted }}>{fmt(x[veld])}</span>
                <Btn small variant="secondary" style={{ padding: "4px 10px", fontSize: 11 }} onClick={() => zetNegeren(x, true)}>Negeren</Btn>
              </div>
            ))
          )}
          {genegeerd.length > 0 && (
            <>
              <button onClick={() => setToonGenegeerd(!toonGenegeerd)} style={{
                marginTop: 12, background: "none", border: "none", color: C.muted, cursor: "pointer",
                fontSize: 12, fontWeight: 700, fontFamily: "inherit", padding: 0, display: "block" }}>
                {toonGenegeerd ? "▲" : "▼"} {genegeerd.length} genegeerd (niet via Knab)
              </button>
              {toonGenegeerd && genegeerd.map(([icon, x, veld]) => (
                <div key={x.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10,
                  fontSize: 12, color: C.muted, padding: "6px 0", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {icon} {fmtDate(x.datum)} · {x.behandeling || x.omschrijving || x.categorie}{x.leverancier ? ` · ${x.leverancier}` : x.klant ? ` · ${x.klant}` : ""}
                  </span>
                  <span>{fmt(x[veld])}</span>
                  <Btn small variant="ghost" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => zetNegeren(x, false)}>↩ Terugzetten</Btn>
                </div>
              ))}
            </>
          )}
        </Card>
      )}

      <Modal open={!!m} onClose={sluit} title="Mutatie verwerken">
        {m && (() => {
          const verwerkt = isVerwerkt(m);
          const boeking = boekingVan(m);
          const q = zoek.toLowerCase();
          const kand = kandidaten(m)
            .filter(({ k }) => !q
              || (k.behandeling || k.omschrijving || k.categorie || "").toLowerCase().includes(q)
              || (k.klant || k.leverancier || "").toLowerCase().includes(q)
              || String(k.prijs || k.bedragIncl || "").includes(q))
            .slice(0, 10);
          return (
            <div>
              <div style={{ background: "rgba(255,255,255,0.05)", borderRadius: 12, padding: "12px 14px", marginBottom: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#fff" }}>{m.omschrijving}</div>
                    <div style={{ fontSize: 11, color: C.muted }}>{fmtDate(m.datum)} · {betalerVan(m)}</div>
                    {bekendeNamen(bankNamen, m).length > 0 && (
                      <div style={{ fontSize: 11, color: C.label, marginTop: 2 }}>
                        Eerder gekoppeld aan: {bekendeNamen(bankNamen, m).join(", ")}
                      </div>
                    )}
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 900, color: m.isBij ? C.green : C.red, flexShrink: 0 }}>
                    {m.isBij ? "+" : "−"}{fmt(m.bedrag)}
                  </div>
                </div>
              </div>

              {verwerkt ? (
                <>
                  <div style={{ fontSize: 13, color: C.label, marginBottom: 6, fontWeight: 700 }}>
                    Verwerkt als {bestemmingLabel(m.bestemming)}
                  </div>
                  {boeking && (
                    <div style={{ fontSize: 13, color: "#fff", marginBottom: 12 }}>
                      {boeking.behandeling || boeking.omschrijving || boeking.categorie}
                      <span style={{ color: C.muted }}> · {fmtDate(boeking.datum)}{boeking.klant ? ` · ${boeking.klant}` : ""}{boeking.leverancier ? ` · ${boeking.leverancier}` : ""}</span>
                    </div>
                  )}
                  <Btn onClick={() => ontkoppel(m)} fullWidth variant="secondary">↩ Ontkoppelen / opnieuw verwerken</Btn>
                </>
              ) : (
                <>
                  <SectionTitle>Koppel aan {m.isBij ? "inkomst" : "uitgave"}</SectionTitle>
                  <input value={zoek} onChange={e => setZoek(e.target.value)}
                    placeholder="Zoek op naam, omschrijving, bedrag..."
                    style={{ ...inputStyle, fontSize: 13, marginBottom: 8 }} />
                  {kand.length === 0
                    ? <div style={{ fontSize: 12, color: C.muted, padding: "6px 0 12px" }}>Geen vrije boekingen gevonden</div>
                    : kand.map(({ k, exact, naam }) => (
                      <div key={k.id} onClick={() => koppel(m, k)} style={{
                        padding: "8px 10px", borderRadius: 8, marginBottom: 4, cursor: "pointer",
                        background: exact && naam ? C.green + "18" : exact ? C.purple + "20" : "rgba(255,255,255,0.05)",
                        border: `1px solid ${exact && naam ? C.green + "60" : exact ? C.purple + "60" : "rgba(255,255,255,0.08)"}`,
                      }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: "#fff" }}>
                              {k.behandeling || k.omschrijving || k.categorie}
                            </div>
                            <div style={{ fontSize: 11, color: C.muted }}>
                              {fmtDate(k.datum)} ({dagenVerschil(k.datum, m.datum)}){k.klant ? ` · ${k.klant}` : ""}{k.leverancier ? ` · ${k.leverancier}` : ""}
                            </div>
                            {(exact || naam > 0) && (
                              <div style={{ fontSize: 11, color: exact && naam ? C.green : C.label, fontWeight: 700, marginTop: 2 }}>
                                {[exact && "✓ zelfde bedrag", naam === 2 && "✓ bekende betaler", naam === 1 && "✓ naam lijkt"].filter(Boolean).join("  ")}
                              </div>
                            )}
                          </div>
                          <span style={{ fontSize: 13, fontWeight: 800, color: m.isBij ? C.green : C.red }}>
                            {fmt(k.prijs || k.bedragIncl)}
                          </span>
                        </div>
                      </div>
                    ))}
                  <div style={{ margin: "12px 0" }}>
                    <Btn onClick={() => nieuweBoeking(m)} fullWidth variant="secondary">
                      ➕ Nieuwe {m.isBij ? "inkomst" : "uitgave"} aanmaken
                    </Btn>
                  </div>

                  <SectionTitle>Of geef een bestemming</SectionTitle>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    {BANK_BESTEMMINGEN.map(b => (
                      <button key={b.id} onClick={() => zetCategorie(m, b.id)} style={{
                        padding: "10px 8px", borderRadius: 10, cursor: "pointer", fontFamily: "inherit",
                        fontSize: 12, fontWeight: 700, border: "1px solid rgba(255,255,255,0.12)",
                        background: "rgba(255,255,255,0.05)", color: "#fff" }}>
                        {b.icon} {b.label}
                      </button>
                    ))}
                  </div>
                </>
              )}

              <button onClick={() => verwijder(m)} style={{ marginTop: 16, background: "none", border: "none",
                color: "rgba(248,113,113,0.7)", cursor: "pointer", fontSize: 12, fontFamily: "inherit", padding: 0 }}>
                🗑 Mutatie verwijderen
              </button>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// DIPLOMAS & CURSUSSEN
// ════════════════════════════════════════════════════════════════════════════
const DIPLOMA_CATEGORIEEN = ["Diploma","Certificaat","Cursus","Opleiding","Workshop","Overig"];
const isPdf = (pad) => /\.pdf$/i.test(pad || "");
// Een PDF kan niet als <img> getoond worden: dan een knop die hem opent
const PdfKnop = ({ url }) => (
  <button type="button" onClick={() => window.open(url, "_blank")} style={{
    display: "inline-flex", alignItems: "center", gap: 8, padding: "10px 14px", borderRadius: 10,
    background: "rgba(255,255,255,0.07)", border: `1px solid ${C.border}`, color: "#fff",
    cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700 }}>
    📄 Certificaat (PDF) openen
  </button>
);

function Diplomas({ data, onAdd, onDelete, onEdit }) {
  const [modal, setModal] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [fotoPreview, setFotoPreview] = useState(null);
  const fileRef = useRef(null);

  const leeg = { naam: "", instelling: "", datum: TODAY, categorie: "Diploma", notities: "", fotoPad: "" };
  const [form, setForm] = useState(leeg);

  const openNieuw = () => { setForm(leeg); setEditItem(null); setFotoPreview(null); setModal(true); };
  const openEdit = (item) => { setForm({ ...leeg, ...item }); setEditItem(item); setFotoPreview(null); setModal(true); };
  const sluit = () => { setModal(false); setEditItem(null); setFotoPreview(null); };

  const opslaan = () => {
    if (!form.naam.trim()) return;
    const item = { ...form, id: editItem?.id || uid() };
    editItem ? onEdit(item) : onAdd(item);
    sluit();
  };

  const handleFoto = async (bestand) => {
    if (!bestand) return;
    setUploading(true);
    try {
      const pad = await uploadNaarNAS(bestand, "diplomas", form.datum, 0, form.naam, form.instelling);
      setForm(f => ({ ...f, fotoPad: pad }));
      if (!isPdf(pad)) {
        const reader = new FileReader();
        reader.onload = e => setFotoPreview(e.target.result);
        reader.readAsDataURL(bestand);
      } else {
        setFotoPreview(null);
      }
    } catch (e) {
      alert("Upload mislukt: " + e.message);
    } finally {
      setUploading(false);
    }
  };

  const gesorteerdOpdatum = [...data].sort((a, b) => (b.datum || "").localeCompare(a.datum || ""));

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <div>
          <div style={{ fontSize: 22, fontWeight: 900, color: "#fff" }}>🎓 Diploma's & Cursussen</div>
          <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>{data.length} {data.length === 1 ? "certificaat" : "certificaten"}</div>
        </div>
        <button onClick={openNieuw} style={{ background: `linear-gradient(135deg,${C.purple},${C.pink})`,
          border: "none", borderRadius: 14, padding: "10px 18px", color: "#fff",
          fontWeight: 800, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>
          + Toevoegen
        </button>
      </div>

      {gesorteerdOpdatum.length === 0 ? (
        <EmptyState icon="🎓" text="Nog geen diploma's of cursussen toegevoegd" />
      ) : (
        gesorteerdOpdatum.map(item => {
          const fotoUrl = item.fotoPad ? getBewijsstukUrl(item.fotoPad) : null;
          return (
            <Card key={item.id} style={{ cursor: "default" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                    <Badge color={C.purple}>{item.categorie || "Diploma"}</Badge>
                    <span style={{ fontSize: 12, color: C.muted }}>{fmtDate(item.datum)}</span>
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: "#fff", marginBottom: 2 }}>{item.naam}</div>
                  {item.instelling && <div style={{ fontSize: 13, color: C.label }}>{item.instelling}</div>}
                  {item.notities && <div style={{ fontSize: 12, color: C.muted, marginTop: 6 }}>{item.notities}</div>}
                  {fotoUrl && (
                    <div style={{ marginTop: 10 }}>
                      {isPdf(item.fotoPad)
                        ? <PdfKnop url={fotoUrl} />
                        : <img src={fotoUrl} alt="oorkonde" onClick={() => window.open(fotoUrl, "_blank")}
                            style={{ maxWidth: "100%", maxHeight: 180, borderRadius: 10, cursor: "pointer",
                              objectFit: "contain", border: `1px solid ${C.border}` }} />}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, flexShrink: 0 }}>
                  <button onClick={() => openEdit(item)}
                    style={{ background: "rgba(168,85,247,0.15)", border: `1px solid ${C.purple}44`,
                      borderRadius: 10, padding: "6px 12px", color: C.purple, cursor: "pointer",
                      fontSize: 12, fontWeight: 700, fontFamily: "inherit" }}>✏️ Bewerk</button>
                  <button onClick={() => setConfirmId(item.id)}
                    style={{ background: "rgba(248,113,113,0.12)", border: "1px solid rgba(248,113,113,0.3)",
                      borderRadius: 10, padding: "6px 12px", color: C.red, cursor: "pointer",
                      fontSize: 12, fontWeight: 700, fontFamily: "inherit" }}>🗑 Verwijder</button>
                </div>
              </div>
            </Card>
          );
        })
      )}

      {/* Bevestig verwijderen */}
      {confirmId && (
        <Modal open={!!confirmId} title="Verwijderen?" onClose={() => setConfirmId(null)}>
          <p style={{ color: C.muted, fontSize: 14 }}>Weet je zeker dat je dit wilt verwijderen?</p>
          <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
            <button onClick={() => { onDelete(confirmId); setConfirmId(null); }}
              style={{ flex: 1, background: C.red, border: "none", borderRadius: 12,
                padding: 12, color: "#fff", fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>
              Verwijderen
            </button>
            <button onClick={() => setConfirmId(null)}
              style={{ flex: 1, background: "rgba(255,255,255,0.08)", border: `1px solid ${C.border}`,
                borderRadius: 12, padding: 12, color: "#fff", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
              Annuleren
            </button>
          </div>
        </Modal>
      )}

      {/* Formulier modal */}
      {modal && (
        <Modal open={modal} title={editItem ? "Bewerken" : "Nieuw diploma / cursus"} onClose={sluit}>
          <Field label="Categorie">
            <select value={form.categorie} onChange={e => setForm(f => ({ ...f, categorie: e.target.value }))}
              style={{ ...inputStyle }}>
              {DIPLOMA_CATEGORIEEN.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Naam *">
            <input value={form.naam} onChange={e => setForm(f => ({ ...f, naam: e.target.value }))}
              placeholder="bijv. Gel nagels basis" style={inputStyle} />
          </Field>
          <Field label="Instelling / school">
            <input value={form.instelling} onChange={e => setForm(f => ({ ...f, instelling: e.target.value }))}
              placeholder="bijv. NailPro Academy" style={inputStyle} />
          </Field>
          <Field label="Datum">
            <input type="date" value={form.datum} onChange={e => setForm(f => ({ ...f, datum: e.target.value }))}
              style={inputStyle} />
          </Field>
          <Field label="Notities">
            <textarea value={form.notities} onChange={e => setForm(f => ({ ...f, notities: e.target.value }))}
              placeholder="Extra informatie..." rows={3}
              style={{ ...inputStyle, resize: "vertical" }} />
          </Field>
          <Field label="Foto oorkonde / certificaat">
            <button onClick={() => fileRef.current?.click()} disabled={uploading}
              style={{ width: "100%", background: "rgba(255,255,255,0.07)", border: "1.5px dashed rgba(255,255,255,0.2)",
                borderRadius: 12, padding: 14, color: C.muted, cursor: "pointer",
                fontSize: 13, fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
              {uploading ? "⏳ Uploaden..." : form.fotoPad ? "📷 Andere foto kiezen" : "📷 Foto kiezen"}
            </button>
            <input ref={fileRef} type="file" accept="image/*,application/pdf"
              style={{ display: "none" }} onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; handleFoto(f); }} />
            {isPdf(form.fotoPad) && getBewijsstukUrl(form.fotoPad) ? (
              <div style={{ marginTop: 10 }}><PdfKnop url={getBewijsstukUrl(form.fotoPad)} /></div>
            ) : (fotoPreview || (form.fotoPad && getBewijsstukUrl(form.fotoPad))) && (
              <img src={fotoPreview || getBewijsstukUrl(form.fotoPad)} alt="preview"
                style={{ marginTop: 10, maxWidth: "100%", maxHeight: 160, borderRadius: 10, objectFit: "contain" }} />
            )}
          </Field>
          <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
            <button onClick={opslaan} disabled={!form.naam.trim()}
              style={{ flex: 1, background: `linear-gradient(135deg,${C.purple},${C.pink})`,
                border: "none", borderRadius: 12, padding: 14, color: "#fff",
                fontWeight: 800, fontSize: 15, cursor: "pointer", fontFamily: "inherit",
                opacity: form.naam.trim() ? 1 : 0.4 }}>
              {editItem ? "Opslaan" : "Toevoegen"}
            </button>
            <button onClick={sluit}
              style={{ flex: 1, background: "rgba(255,255,255,0.08)", border: `1px solid ${C.border}`,
                borderRadius: 12, padding: 14, color: "#fff", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
              Annuleren
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// MEER (instellingen + export)
// ════════════════════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════════════════
// GESCHIEDENIS (wat is er wanneer veranderd + terugdraaien)
// ════════════════════════════════════════════════════════════════════════════
const SOORT_STIJL = {
  toegevoegd: { tekst: "Nieuw", kleur: C.green },
  gewijzigd: { tekst: "Gewijzigd", kleur: C.orange },
  verwijderd: { tekst: "Verwijderd", kleur: C.red },
};
const tijdTekst = (iso) => new Date(iso).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
const dagTekst = (iso) => {
  const d = new Date(iso);
  const dag = (x) => x.toLocaleDateString("nl-NL");
  const gister = new Date(); gister.setDate(gister.getDate() - 1);
  if (dag(d) === dag(new Date())) return "Vandaag";
  if (dag(d) === dag(gister)) return "Gisteren";
  return d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
};
const wijzigingTekst = (w) => w.geheel
  ? (ONDERDEEL[w.sleutel] || w.sleutel)
  : beschrijfItem(w.sleutel, w.na || w.voor);

function WijzigingRegel({ w, open, terugLabel = "↩ Terugdraaien", onTerug }) {
  const s = SOORT_STIJL[w.soort] || SOORT_STIJL.gewijzigd;
  const velden = w.soort === "gewijzigd" && !w.geheel ? veldVerschillen(w.voor, w.na) : [];
  return (
    <div style={{ padding: "8px 0", borderTop: open ? "1px solid rgba(255,255,255,0.06)" : "none" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
        <Badge color={s.kleur}>{s.tekst}</Badge>
        <span style={{ fontSize: 11, color: C.label, fontWeight: 700 }}>{ONDERDEEL[w.sleutel] || w.sleutel}</span>
        <span style={{ fontSize: 13, color: "#fff", flex: "1 1 160px", minWidth: 0, overflowWrap: "anywhere" }}>{wijzigingTekst(w)}</span>
      </div>
      {open && velden.length > 0 && (
        <div style={{ margin: "6px 0 0 4px", display: "grid", gap: 3 }}>
          {velden.map(v => (
            <div key={v.veld} style={{ fontSize: 12, color: C.muted, overflowWrap: "anywhere" }}>
              <span style={{ color: C.label }}>{v.veld}:</span>{" "}
              <span style={{ textDecoration: "line-through" }}>{v.voor}</span>{" → "}
              <span style={{ color: "#fff" }}>{v.na}</span>
            </div>
          ))}
        </div>
      )}
      {open && w.geheel && w.teGroot && (
        <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>Te groot om in detail te bewaren.</div>
      )}
      {open && onTerug && !w.teGroot && (
        <Btn small variant="secondary" style={{ marginTop: 8 }} onClick={e => { e.stopPropagation(); onTerug([w]); }}>{terugLabel}</Btn>
      )}
    </div>
  );
}

function Geschiedenis({ geschiedenis = [], onTerugdraaien, huidigeData }) {
  const [onderdeel, setOnderdeel] = useState("alle");
  const [zoek, setZoek] = useState("");
  const [open, setOpen] = useState(null);
  const [aantal, setAantal] = useState(40);
  const [backup, setBackup] = useState(null); // { wanneer, verschillen }

  const stappen = [...geschiedenis].sort((a, b) => String(b.tijd).localeCompare(String(a.tijd)));
  const onderdelen = [...new Set(stappen.flatMap(s => (s.wijzigingen || []).map(w => w.sleutel)))];
  const q = zoek.trim().toLowerCase();
  const pastBij = (w) => (onderdeel === "alle" || w.sleutel === onderdeel) &&
    (!q || (wijzigingTekst(w) + " " + JSON.stringify([w.voor ?? null, w.na ?? null])).toLowerCase().includes(q));
  const zichtbaar = stappen
    .map(s => ({ ...s, getoond: (s.wijzigingen || []).filter(pastBij) }))
    .filter(s => s.getoond.length || (!q && onderdeel === "alle" && !(s.wijzigingen || []).length));

  const terug = async (wijzigingen, actie) => {
    const wat = wijzigingen.length === 1 ? `"${wijzigingTekst(wijzigingen[0])}"` : `${wijzigingen.length} wijzigingen`;
    if (!window.confirm(`${wat} terugdraaien?`)) return false;
    const { gedaan, overgeslagen } = await onTerugdraaien(wijzigingen, actie);
    if (overgeslagen.length) {
      alert(`${gedaan} teruggedraaid. ${overgeslagen.length} niet, omdat:\n\n` +
        overgeslagen.slice(0, 8).map(o => `• ${wijzigingTekst(o.w)}: ${o.reden}`).join("\n"));
    }
    return gedaan > 0;
  };

  const leesBackup = async (e) => {
    const bestand = e.target.files?.[0];
    e.target.value = "";
    if (!bestand) return;
    try {
      const json = JSON.parse(await bestand.text());
      const data = json && typeof json.data === "object" && json.data ? json.data : json;
      if (!data || (!Array.isArray(data.inkomsten) && !Array.isArray(data.uitgaven))) throw new Error("Dit lijkt geen back-upbestand van deze app.");
      const nu = huidigeData();
      const sleutels = [...new Set([...Object.keys(data), ...Object.keys(nu)])].filter(k => !NIET_BIJHOUDEN.has(k) && ONDERDEEL[k]);
      const lijst = sleutels.flatMap(k => verschillen(k, data[k], nu[k]));
      setBackup({ wanneer: json.backup_datum ? new Date(json.backup_datum).toLocaleString("nl-NL") : bestand.name, verschillen: lijst });
    } catch (err) {
      alert("Kon de back-up niet lezen: " + err.message);
    }
  };

  const chip = (id, label) => (
    <button key={id} onClick={() => setOnderdeel(id)} style={{
      padding: "6px 12px", borderRadius: 20, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
      border: `1px solid ${onderdeel === id ? C.pink : "rgba(255,255,255,0.15)"}`,
      background: onderdeel === id ? C.pink + "22" : "transparent", color: onderdeel === id ? C.pink : C.muted,
    }}>{label}</button>
  );

  let vorigeDag = null;
  return (
    <div>
      <input value={zoek} onChange={e => setZoek(e.target.value)} placeholder="Zoek op naam, bedrag, omschrijving…"
        style={{ width: "100%", boxSizing: "border-box", padding: "11px 14px", borderRadius: 12, marginBottom: 10,
          background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.15)", color: "#fff", fontSize: 14, fontFamily: "inherit" }} />
      {onderdelen.length > 1 && (
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 8, marginBottom: 6 }}>
          {chip("alle", "Alles")}
          {onderdelen.map(k => chip(k, ONDERDEEL[k] || k))}
        </div>
      )}

      {!stappen.length && <EmptyState icon="🕘" text="Nog geen wijzigingen vastgelegd. Vanaf nu wordt elke wijziging hier bewaard." />}
      {stappen.length > 0 && !zichtbaar.length && <EmptyState icon="🔍" text="Niets gevonden" />}

      {zichtbaar.slice(0, aantal).map(s => {
        const dag = dagTekst(s.tijd);
        const kop = dag !== vorigeDag ? dag : null;
        vorigeDag = dag;
        const isOpen = open === s.id;
        const toon = isOpen ? s.getoond : s.getoond.slice(0, 3);
        return (
          <Fragment key={s.id}>
            {kop && <div style={{ fontSize: 12, fontWeight: 800, color: C.label, margin: "14px 0 6px", textTransform: "capitalize" }}>{kop}</div>}
            <div onClick={() => setOpen(isOpen ? null : s.id)} style={{ background: isOpen ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.05)",
              border: `1px solid ${isOpen ? C.pink + "55" : "rgba(255,255,255,0.08)"}`, borderRadius: 14, padding: "10px 12px", marginBottom: 8, cursor: "pointer" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: C.muted, marginBottom: 2 }}>
                <span>{tijdTekst(s.tijd)} · {s.apparaat === "computer" ? "💻" : "📱"} {s.apparaat}</span>
                {s.actie && <span style={{ color: C.purple, fontWeight: 700 }}>{s.actie}</span>}
              </div>
              {!(s.wijzigingen || []).length && (
                <div style={{ fontSize: 13, color: "#fff" }}>
                  Grote wijziging ({s.aantal} onderdelen), niet in detail bewaard
                </div>
              )}
              {toon.map((w, i) => (
                <WijzigingRegel key={i} w={w} open={isOpen} onTerug={isOpen ? (l) => terug(l, "Teruggedraaid") : null} />
              ))}
              {!isOpen && s.getoond.length > 3 && (
                <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>+ {s.getoond.length - 3} meer…</div>
              )}
              {isOpen && s.getoond.length > 1 && (
                <Btn small variant="danger" style={{ marginTop: 10 }}
                  onClick={e => { e.stopPropagation(); terug(s.getoond, "Teruggedraaid"); }}>
                  ↩ Alle {s.getoond.length} terugdraaien
                </Btn>
              )}
            </div>
          </Fragment>
        );
      })}
      {zichtbaar.length > aantal && (
        <Btn fullWidth variant="ghost" onClick={() => setAantal(a => a + 40)}>Meer laden…</Btn>
      )}

      {/* Vergelijken met de nachtelijke back-up: ook voor wijzigingen van vóór de geschiedenis bestond */}
      <div style={{ marginTop: 24, paddingTop: 16, borderTop: "1px solid rgba(255,255,255,0.1)" }}>
        <SectionTitle>Vergelijk met back-up</SectionTitle>
        <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.6, marginBottom: 10 }}>
          Kies een back-up uit <b>data-backups</b> op de NAS. Je ziet dan alles wat sinds die back-up anders is,
          en kunt losse dingen terugzetten zoals ze toen waren. De rest blijft gewoon staan.
        </div>
        <label style={{ display: "block", background: "rgba(255,255,255,0.07)", border: "1.5px dashed rgba(255,255,255,0.2)",
          borderRadius: 12, padding: 14, textAlign: "center", cursor: "pointer", fontSize: 13, color: C.muted }}>
          <input type="file" accept=".json,application/json" style={{ display: "none" }} onChange={leesBackup} />
          📂 Back-upbestand kiezen (.json)
        </label>
        {backup && (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 13, color: "#fff", marginBottom: 8 }}>
              {backup.verschillen.length
                ? <>Sinds <b>{backup.wanneer}</b> is dit veranderd ({backup.verschillen.length}):</>
                : <>Geen verschillen met de back-up van <b>{backup.wanneer}</b>.</>}
            </div>
            {backup.verschillen.filter(pastBij).map((w, i) => (
              <div key={i} style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.08)",
                borderRadius: 14, padding: "4px 12px", marginBottom: 8 }}>
                <WijzigingRegel w={w} open terugLabel="↩ Terugzetten zoals in back-up"
                  onTerug={async (l) => {
                    if (!(await terug(l, "Teruggezet uit back-up"))) return;
                    setBackup(b => b && { ...b, verschillen: b.verschillen.filter(x => x !== w) });
                  }} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Meer({ prijslijst, onUpdatePrijslijst, inkomsten, uitgaven, facturen, klanten, leveranciers, kleuren, ritten, syncStatus, onRestoreBackup, geschiedenis, onTerugdraaien, huidigeData, nucConfig, onUpdateNucConfig, salonInst, onUpdateSalonInst, onMaakVisitekaartje, bankmutaties, email, onUitloggen, indeelbareTabs = [], tabVerborgen = [], onUpdateTabIndeling, onNavigate }) {
  const [tabsBewerken, setTabsBewerken] = useState(false);
  const verschuifTab = (i, richting) => {
    const ids = indeelbareTabs.map(t => t.id);
    const j = i + richting;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    onUpdateTabIndeling(ids, tabVerborgen);
  };
  const wisselZichtbaar = (id) => onUpdateTabIndeling(indeelbareTabs.map(t => t.id),
    tabVerborgen.includes(id) ? tabVerborgen.filter(x => x !== id) : [...tabVerborgen, id]);
  const [editPrijzen, setEditPrijzen] = useState(false);
  const [localPrijzen, setLocalPrijzen] = useState(prijslijst);
  const [exporting, setExporting] = useState(false);
  const [exportModal, setExportModal] = useState(false);
  const [confirmVerwijder, setConfirmVerwijder] = useState(null);
  const [toonGeschiedenis, setToonGeschiedenis] = useState(false);
  useEffect(() => setLocalPrijzen(prijslijst), [prijslijst]);

  const huidigJaar = new Date().getFullYear();
  const vorigJaar = huidigJaar - 1;
  const huidigKwartaal = Math.floor(new Date().getMonth() / 3) + 1;

  const periodeOpties = [
    { label: `Q1 ${huidigJaar} (jan–mrt)`, maanden: [0,1,2], jaar: huidigJaar },
    { label: `Q2 ${huidigJaar} (apr–jun)`, maanden: [3,4,5], jaar: huidigJaar },
    { label: `Q3 ${huidigJaar} (jul–sep)`, maanden: [6,7,8], jaar: huidigJaar },
    { label: `Q4 ${huidigJaar} (okt–dec)`, maanden: [9,10,11], jaar: huidigJaar },
    { label: `Heel ${huidigJaar}`, maanden: null, jaar: huidigJaar },
    { label: `Heel ${vorigJaar}`, maanden: null, jaar: vorigJaar },
    { label: "Alle data", maanden: null, jaar: null },
  ];

  const styleHeader = (ws, cols) => {
    cols.forEach((_, i) => {
      const addr = XLSX.utils.encode_cell({ r: 0, c: i });
      if (!ws[addr]) return;
      ws[addr].s = {
        font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11 },
        fill: { fgColor: { rgb: "4A2C6E" } },
        alignment: { horizontal: "center", vertical: "center" },
      };
    });
  };

  // Maakt de cellen in een kolom klikbaar (hyperlink). `urls` is een array met
  // dezelfde lengte/volgorde als `rows` — `null`/`undefined` slaat die rij over.
  const voegLinksToe = (ws, rows, kolomNaam, urls) => {
    const kolomIndex = Object.keys(rows[0] || {}).indexOf(kolomNaam);
    if (kolomIndex === -1) return;
    rows.forEach((_, i) => {
      const url = urls[i];
      if (!url) return;
      const addr = XLSX.utils.encode_cell({ r: i + 1, c: kolomIndex });
      if (!ws[addr]) return;
      ws[addr].l = { Target: url, Tooltip: "Klik om te openen" };
      ws[addr].s = { font: { color: { rgb: "2563EB" }, underline: true } };
    });
  };

  const autoWidth = (ws, rows) => {
    if (!rows.length) return;
    ws["!cols"] = Object.keys(rows[0]).map(k => ({
      wch: Math.max(k.length, ...rows.map(r => String(r[k] ?? "").length)) + 2,
    }));
  };

  const downloadXlsx = (wb, filename) => {
    const buf = XLSX.write(wb, { bookType: "xlsx", type: "array", cellStyles: true });
    const blob = new Blob([buf], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  };

  const exportAlles = (periode) => {
    setExporting(true);
    setExportModal(false);
    try {
      const wb = XLSX.utils.book_new();
      const MONTHS = ["Januari","Februari","Maart","April","Mei","Juni","Juli","Augustus","September","Oktober","November","December"];

      const inPeriode = (datum) => {
        if (!datum) return false;
        if (!periode.jaar) return true;
        const d = new Date(datum);
        if (d.getFullYear() !== periode.jaar) return false;
        if (!periode.maanden) return true;
        return periode.maanden.includes(d.getMonth());
      };

      const incFiltered = inkomsten.filter(x => inPeriode(x.datum));
      const uitFiltered = uitgaven.filter(x => inPeriode(x.datum));
      const facFiltered = (facturen || []).filter(x => inPeriode(x.datum));
      const kmFiltered = (ritten || []).filter(x => inPeriode(x.datum));

      const bestandsnaam = periode.jaar
        ? periode.maanden
          ? `Nagelsalon_Q${Math.ceil((periode.maanden[0]+1)/3)}_${periode.jaar}.xlsx`
          : `Nagelsalon_${periode.jaar}.xlsx`
        : `Nagelsalon_AlleData.xlsx`;

      // Inkomsten
      const incSorted = [...incFiltered].sort((a, b) => new Date(a.datum) - new Date(b.datum));
      const incRows = incSorted.map((x, i) => ({
        "#": i + 1, "Datum": x.datum, "Behandeling": x.behandeling, "Klant": x.klant || "",
        "Betaalwijze": x.betaalwijze || "", "Prijs incl. BTW": x.prijs,
        "BTW-bedrag": x.btw, "Excl. BTW": x.exclBtw,
        "Betaald/ontvangen op": x.bankDatum || "", "Bank omschrijving": x.bankOmschrijving || "",
        "Bank bedrag": x.bankBedrag || "",
        "Bewijsstuk bekijken": x.bonPad ? "📎 Bekijk bon" : "",
        "Bewijsstuk downloaden": x.bonPad ? "⬇ Download bon" : "",
      }));
      const wsInc = XLSX.utils.json_to_sheet(incRows.length ? incRows : [{}]);
      if (incRows.length) {
        styleHeader(wsInc, Object.keys(incRows[0])); autoWidth(wsInc, incRows);
        voegLinksToe(wsInc, incRows, "Bewijsstuk bekijken", incSorted.map(x => getDeelbareBewijsstukUrl(x.bonPad)));
        voegLinksToe(wsInc, incRows, "Bewijsstuk downloaden", incSorted.map(x => getDeelbareBewijsstukUrl(x.bonPad, true)));
      }
      XLSX.utils.book_append_sheet(wb, wsInc, "Inkomsten");

      // Uitgaven
      const uitgavenSorted = [...uitFiltered].sort((a, b) => new Date(a.datum) - new Date(b.datum));
      const uitRows = uitgavenSorted.map((x, i) => ({
        "#": i + 1, "Datum": x.datum, "Categorie": x.categorie, "Omschrijving": x.omschrijving || "",
        "Leverancier": x.leverancier || "", "Betaalwijze": x.betaalwijze || "",
        "Excl. BTW": x.bedragExcl, "BTW": +((x.bedragIncl - x.bedragExcl) || 0).toFixed(2), "Incl. BTW": x.bedragIncl,
        "Notitie": x.notitie || "",
        "BTW verlegd": x.btwVerlegd ? `${x.btwVerlegdPerc}% (rubriek ${x.btwVerlegdType || "4b"})` : "",
        "BTW verlegd bedrag": x.btwVerlegd ? (x.btwVerlegdBedrag || 0) : "",
        "Eigen auto (in km-vergoeding)": x.eigenAuto ? "Ja" : "",
        "Betaald/ontvangen op": x.bankDatum || "", "Bank omschrijving": x.bankOmschrijving || "",
        "Bank bedrag": x.bankBedrag || "",
        "Bewijsstuk bekijken": x.bonPad ? "📎 Bekijk bon" : "",
        "Bewijsstuk downloaden": x.bonPad ? "⬇ Download bon" : "",
      }));
      const wsUit = XLSX.utils.json_to_sheet(uitRows.length ? uitRows : [{}]);
      if (uitRows.length) {
        styleHeader(wsUit, Object.keys(uitRows[0])); autoWidth(wsUit, uitRows);
        voegLinksToe(wsUit, uitRows, "Bewijsstuk bekijken", uitgavenSorted.map(x => getDeelbareBewijsstukUrl(x.bonPad)));
        voegLinksToe(wsUit, uitRows, "Bewijsstuk downloaden", uitgavenSorted.map(x => getDeelbareBewijsstukUrl(x.bonPad, true)));
      }
      XLSX.utils.book_append_sheet(wb, wsUit, "Uitgaven");

      // Facturen
      if (facFiltered.length) {
        const facturenSorted = [...facFiltered].sort((a, b) => new Date(a.datum) - new Date(b.datum));
        const factRows = facturenSorted.map((x, i) => ({
          "#": i + 1, "Factuurnr": x.nr, "Datum": x.datum, "Vervaldatum": x.vervalDatum || "",
          "Klant": x.klant || "", "Behandeling": x.behandeling || "", "Status": x.status || "",
          "Excl. BTW": x.exclBtw || 0, "BTW-bedrag": x.btw || 0, "Totaal incl. BTW": x.prijs || 0,
          "Betaalwijze": x.betaalwijze || "",
          "Factuur bekijken": x.nasPad ? "📎 Bekijk factuur" : "",
          "Factuur downloaden": x.nasPad ? "⬇ Download factuur" : "",
        }));
        const wsFact = XLSX.utils.json_to_sheet(factRows);
        styleHeader(wsFact, Object.keys(factRows[0])); autoWidth(wsFact, factRows);
        voegLinksToe(wsFact, factRows, "Factuur bekijken", facturenSorted.map(x => getDeelbareBewijsstukUrl(x.nasPad)));
        voegLinksToe(wsFact, factRows, "Factuur downloaden", facturenSorted.map(x => getDeelbareBewijsstukUrl(x.nasPad, true)));
        XLSX.utils.book_append_sheet(wb, wsFact, "Facturen");
      }

      // Maandoverzicht — alleen de maanden binnen de gekozen periode
      const jarenInPeriode = [...new Set(
        [...incFiltered, ...uitFiltered].map(x => x.datum && new Date(x.datum).getFullYear()).filter(Boolean)
      )].sort();
      const jarenMaand = jarenInPeriode.length ? jarenInPeriode : [huidigJaar];
      const maandFilter = (jr, mi) => {
        if (periode.jaar && jr !== periode.jaar) return false;
        if (periode.maanden && !periode.maanden.includes(mi)) return false;
        return true;
      };
      const maandRows = jarenMaand.flatMap(jr => MONTHS.map((m, mi) => {
        if (!maandFilter(jr, mi)) return null;
        const inMnd = (x) => x.datum && new Date(x.datum).getFullYear() === jr && new Date(x.datum).getMonth() === mi;
        const inc = incFiltered.filter(inMnd).reduce((s, x) => s + (x.prijs || 0), 0);
        const uit = uitFiltered.filter(inMnd).reduce((s, x) => s + (x.bedragIncl || 0), 0);
        const incEx = incFiltered.filter(inMnd).reduce((s, x) => s + (x.exclBtw || 0), 0);
        const uitEx = uitFiltered.filter(inMnd).reduce((s, x) => s + (x.bedragExcl || 0), 0);
        return { "Jaar": jr, "Maand": m, "Inkomsten incl. BTW (€)": +inc.toFixed(2), "Uitgaven incl. BTW (€)": +uit.toFixed(2),
          "Omzet excl. BTW (€)": +incEx.toFixed(2), "Kosten excl. BTW (€)": +uitEx.toFixed(2), "Winst/Verlies excl. BTW (€)": +(incEx - uitEx).toFixed(2) };
      }).filter(Boolean));
      if (maandRows.length) {
        const wsMaand = XLSX.utils.json_to_sheet(maandRows);
        styleHeader(wsMaand, Object.keys(maandRows[0])); autoWidth(wsMaand, maandRows);
        XLSX.utils.book_append_sheet(wb, wsMaand, "Maandoverzicht");
      }

      // BTW overzicht
      const btwRows = jarenMaand.flatMap(jr => MONTHS.map((m, mi) => {
        if (!maandFilter(jr, mi)) return null;
        const ontvangen = incFiltered.filter(x => x.datum && new Date(x.datum).getFullYear() === jr && new Date(x.datum).getMonth() === mi).reduce((s, x) => s + (x.btw || 0), 0);
        const betaald = uitFiltered.filter(x => x.datum && new Date(x.datum).getFullYear() === jr && new Date(x.datum).getMonth() === mi).reduce((s, x) => s + ((x.bedragIncl - x.bedragExcl) || 0), 0);
        const verlegd4b = uitFiltered.filter(x => x.datum && x.btwVerlegd && (x.btwVerlegdType||"4b")==="4b" && new Date(x.datum).getFullYear() === jr && new Date(x.datum).getMonth() === mi).reduce((s, x) => s + (x.btwVerlegdBedrag || 0), 0);
        const verlegd4a = uitFiltered.filter(x => x.datum && x.btwVerlegd && x.btwVerlegdType==="4a" && new Date(x.datum).getFullYear() === jr && new Date(x.datum).getMonth() === mi).reduce((s, x) => s + (x.btwVerlegdBedrag || 0), 0);
        return { "Jaar": jr, "Maand": m, "BTW ontvangen (1a)": +ontvangen.toFixed(2), "Voorbelasting (5b)": +betaald.toFixed(2), "Te betalen belastingdienst": +(ontvangen - betaald).toFixed(2), "BTW verlegd goederen (4b)": +verlegd4b.toFixed(2), "BTW verlegd diensten (4a)": +verlegd4a.toFixed(2) };
      }).filter(Boolean));
      if (btwRows.length) {
        const wsBtw = XLSX.utils.json_to_sheet(btwRows);
        styleHeader(wsBtw, Object.keys(btwRows[0])); autoWidth(wsBtw, btwRows);
        XLSX.utils.book_append_sheet(wb, wsBtw, "BTW overzicht");
      }

      // Kilometerregistratie
      if (kmFiltered.length) {
        const kmRows = [...kmFiltered].sort((a, b) => new Date(a.datum) - new Date(b.datum)).map((x, i) => ({
          "#": i + 1, "Datum": x.datum, "Van": x.van || "", "Naar": x.naar || "",
          "Omschrijving": x.omschrijving || "", "Type": x.type || "",
          "Retour": x.retour ? "Ja" : "Nee",
          "Km (enkele reis)": x.kmEnkelweg || "", "Km (totaal)": x.km || 0,
          "Aftrek (€)": x.type === "Zakelijk" ? +((x.km || 0) * KM_VERGOEDING).toFixed(2) : 0,
        }));
        const wsKm = XLSX.utils.json_to_sheet(kmRows);
        styleHeader(wsKm, Object.keys(kmRows[0])); autoWidth(wsKm, kmRows);
        XLSX.utils.book_append_sheet(wb, wsKm, "Kilometers");
      }

      // Bankoverzicht
      const bankFiltered = (bankmutaties || []).filter(x => inPeriode(x.datum));
      if (bankFiltered.length) {
        const boekingNaam = (mt) => {
          const b = (mt.bestemming === "inkomst" ? inkomsten : mt.bestemming === "uitgave" ? uitgaven : [])
            .find(x => x.id === mt.koppelId);
          if (!b) return "";
          const wie = b.klant || b.leverancier;
          return `${b.behandeling || b.omschrijving || b.categorie || ""}${wie ? ` (${wie})` : ""}`;
        };
        const bankRows = [...bankFiltered].sort((a, b) => (a.datum || "").localeCompare(b.datum || "")).map((mt, i) => ({
          "#": i + 1, "Datum": mt.datum, "Naam": mt.naam, "Omschrijving": mt.omschrijving,
          "Bij (€)": mt.isBij ? mt.bedrag : "", "Af (€)": mt.isBij ? "" : mt.bedrag,
          "Bestemming": mt.bestemming ? bestemmingTekst(mt.bestemming) : "NOG TE VERWERKEN",
          "Gekoppelde boeking": boekingNaam(mt),
        }));
        const wsBank = XLSX.utils.json_to_sheet(bankRows);
        styleHeader(wsBank, Object.keys(bankRows[0])); autoWidth(wsBank, bankRows);
        XLSX.utils.book_append_sheet(wb, wsBank, "Bankoverzicht");
      }

      downloadXlsx(wb, bestandsnaam);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div>
      <div style={{ fontSize: 20, fontWeight: 900, color: "#fff", marginBottom: 16 }}>Meer</div>

      {/* Sync status */}
      <Card style={{ background: "rgba(99,102,241,0.08)", border: "1px solid rgba(99,102,241,0.2)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#818cf8", marginBottom: 2 }}>Synchronisatie</div>
            <div style={{ fontSize: 12, color: C.muted }}>Data wordt opgeslagen via Supabase</div>
          </div>
          <SyncDot status={syncStatus} />
        </div>
      </Card>

      {/* Account */}
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: C.label, marginBottom: 2 }}>Ingelogd als</div>
            <div style={{ fontSize: 13, color: "#fff", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{email}</div>
          </div>
          <Btn small variant="secondary" onClick={onUitloggen}>Uitloggen</Btn>
        </div>
      </Card>

      {/* Verborgen tabbladen: hier blijven ze met één tik bereikbaar */}
      {tabVerborgen.length > 0 && (
        <Card>
          <SectionTitle>Verborgen tabbladen</SectionTitle>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {indeelbareTabs.filter(t => tabVerborgen.includes(t.id)).map(t => (
              <Btn key={t.id} small variant="secondary" onClick={() => onNavigate?.(t.id)}>{t.icon} {t.label}</Btn>
            ))}
          </div>
        </Card>
      )}

      {/* Tabbladen indelen */}
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: tabsBewerken ? 12 : 0 }}>
          <SectionTitle>Tabbladen indelen</SectionTitle>
          <Btn small variant="secondary" onClick={() => setTabsBewerken(!tabsBewerken)}>{tabsBewerken ? "✓ Klaar" : "✏️ Aanpassen"}</Btn>
        </div>
        {!tabsBewerken && (
          <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6 }}>
            Zet de tabbladen die je vaak gebruikt vooraan, en verberg wat je nooit gebruikt. Verborgen tabbladen staan hierboven.
          </div>
        )}
        {tabsBewerken && indeelbareTabs.map((t, i) => {
          const verborgen = tabVerborgen.includes(t.id);
          return (
            <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 0",
              borderBottom: "1px solid rgba(255,255,255,0.06)", opacity: verborgen ? 0.45 : 1 }}>
              <span style={{ flex: 1, fontSize: 14, color: "#fff" }}>{t.icon} {t.label}</span>
              <button onClick={() => verschuifTab(i, -1)} disabled={i === 0} aria-label={`${t.label} omhoog`}
                style={{ background: "rgba(255,255,255,0.07)", border: "none", borderRadius: 8, width: 32, height: 32,
                  color: "#fff", cursor: "pointer", opacity: i === 0 ? 0.3 : 1 }}>↑</button>
              <button onClick={() => verschuifTab(i, 1)} disabled={i === indeelbareTabs.length - 1} aria-label={`${t.label} omlaag`}
                style={{ background: "rgba(255,255,255,0.07)", border: "none", borderRadius: 8, width: 32, height: 32,
                  color: "#fff", cursor: "pointer", opacity: i === indeelbareTabs.length - 1 ? 0.3 : 1 }}>↓</button>
              <button onClick={() => wisselZichtbaar(t.id)} style={{ background: verborgen ? "rgba(255,255,255,0.07)" : `${C.purple}33`,
                border: "none", borderRadius: 8, padding: "0 10px", height: 32, color: "#fff", cursor: "pointer",
                fontSize: 12, fontWeight: 700, fontFamily: "inherit", minWidth: 82 }}>
                {verborgen ? "Verborgen" : "Zichtbaar"}
              </button>
            </div>
          );
        })}
      </Card>


      {/* Prijslijst */}
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <SectionTitle>Prijslijst behandelingen</SectionTitle>
          <Btn small variant="secondary" onClick={() => {
            if (editPrijzen) onUpdatePrijslijst(localPrijzen);
            setEditPrijzen(!editPrijzen);
          }}>{editPrijzen ? "✓ Opslaan" : "✏️ Bewerken"}</Btn>
        </div>
        {localPrijzen.map((item, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            {editPrijzen
              ? <>
                  <input value={item.naam}
                    onChange={e => { const u = [...localPrijzen]; u[i] = { ...item, naam: e.target.value }; setLocalPrijzen(u); }}
                    style={{ ...inputStyle, flex: 1, width: "auto", padding: "6px 10px", fontSize: 13 }} />
                  <input type="number" step="0.50" min="0" value={item.prijs} title="Prijs (€)"
                    onChange={e => { const u = [...localPrijzen]; u[i] = { ...item, prijs: parseFloat(e.target.value) || 0 }; setLocalPrijzen(u); }}
                    style={{ ...inputStyle, width: 76, flexShrink: 0, padding: "6px 8px", fontSize: 13 }} />
                  <input type="number" step="5" min="0" value={item.duur || ""} placeholder="min" title="Duur (minuten)"
                    onChange={e => { const u = [...localPrijzen]; u[i] = { ...item, duur: parseInt(e.target.value) || 0 }; setLocalPrijzen(u); }}
                    style={{ ...inputStyle, width: 64, flexShrink: 0, padding: "6px 8px", fontSize: 13 }} />
                  <button onClick={() => setConfirmVerwijder(i)}
                    style={{ background: "none", border: "none", color: "rgba(248,113,113,0.6)", cursor: "pointer", fontSize: 16, padding: "0 2px", flexShrink: 0 }}>🗑</button>
                </>
              : <>
                  <div style={{ flex: 1, fontSize: 13, color: "#e2d0f8" }}>{item.naam}</div>
                  {parseInt(item.duur) > 0 && <Badge color={C.purple}>{duurTekst(item.duur)}</Badge>}
                  <Badge color={C.green}>{item.prijs ? fmt(item.prijs) : "—"}</Badge>
                </>
            }
          </div>
        ))}
        {editPrijzen && (
          <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 8, fontWeight: 700 }}>NIEUWE BEHANDELING</div>
            <div style={{ display: "flex", gap: 8 }}>
              <input id="nieuwBehNaam" placeholder="Naam behandeling"
                style={{ ...inputStyle, flex: 1, width: "auto", padding: "8px 10px", fontSize: 13 }} />
              <input id="nieuwBehPrijs" type="number" step="0.50" min="0" placeholder="€"
                style={{ ...inputStyle, width: 70, flexShrink: 0, padding: "8px 8px", fontSize: 13 }} />
              <input id="nieuwBehDuur" type="number" step="5" min="0" placeholder="min"
                style={{ ...inputStyle, width: 64, flexShrink: 0, padding: "8px 8px", fontSize: 13 }} />
              <button onClick={() => {
                const naam = document.getElementById("nieuwBehNaam").value.trim();
                const prijs = parseFloat(document.getElementById("nieuwBehPrijs").value) || 0;
                const duur = parseInt(document.getElementById("nieuwBehDuur").value) || 0;
                if (!naam) return;
                setLocalPrijzen([...localPrijzen, { naam, prijs, duur }]);
                document.getElementById("nieuwBehNaam").value = "";
                document.getElementById("nieuwBehPrijs").value = "";
                document.getElementById("nieuwBehDuur").value = "";
              }} style={{ background: `linear-gradient(135deg,${C.pink},${C.purple})`, border: "none",
                borderRadius: 10, padding: "8px 14px", color: "#fff", cursor: "pointer",
                fontSize: 13, fontWeight: 700, fontFamily: "inherit", flexShrink: 0 }}>+ Toevoegen</button>
            </div>
          </div>
        )}
      </Card>

      {/* Export */}
      <Card>
        <SectionTitle>Exporteren voor boekhouder</SectionTitle>
        <div style={{ fontSize: 13, color: C.muted, marginBottom: 16, lineHeight: 1.7 }}>
          Kies een periode en download het Excel-bestand met inkomsten, uitgaven, facturen, BTW-overzicht en kilometers.
        </div>
        <Btn onClick={() => setExportModal(true)} disabled={exporting} variant="success" fullWidth>
          {exporting ? "⏳ Bezig..." : "📥 Download boekhouding (.xlsx)"}
        </Btn>

        <Modal open={exportModal} onClose={() => setExportModal(false)} title="Kies periode voor export">
          <div style={{ paddingBottom: 8 }}>
            {periodeOpties.map((opt, i) => {
              const isHuidigKwartaal = opt.maanden && opt.jaar === huidigJaar && Math.ceil((opt.maanden[0]+1)/3) === huidigKwartaal;
              return (
                <button key={i} onClick={() => exportAlles(opt)}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
                    width: "100%", background: isHuidigKwartaal ? "rgba(168,85,247,0.15)" : "rgba(255,255,255,0.05)",
                    border: `1.5px solid ${isHuidigKwartaal ? C.purple+"66" : "rgba(255,255,255,0.1)"}`,
                    borderRadius: 12, padding: "14px 16px", color: "#fff", cursor: "pointer",
                    fontFamily: "inherit", fontSize: 14, fontWeight: 600, marginBottom: 8, textAlign: "left" }}>
                  <span>{opt.label}</span>
                  {isHuidigKwartaal && <Badge color={C.purple}>huidig kwartaal</Badge>}
                  <span style={{ color: C.muted, fontSize: 12 }}>→</span>
                </button>
              );
            })}
          </div>
        </Modal>
        <div style={{ fontSize: 11, color: C.muted, textAlign: "center", marginTop: 10 }}>
          {inkomsten.length} inkomsten · {uitgaven.length} uitgaven · {(facturen || []).length} facturen · {(ritten || []).length} ritten
        </div>
        {nucConfig?.serverUrl && (nucConfig?.viewerKey || nucConfig?.apiKey) ? (
          <div style={{ fontSize: 11, color: C.muted, lineHeight: 1.6, marginTop: 10 }}>
            💡 In de tabbladen "Inkomsten", "Uitgaven" en "Facturen" staan klikbare links om
            bewijsstukken en facturen direct te bekijken of te downloaden —
            handig om in één keer naar de boekhouder te sturen.
          </div>
        ) : (
          <div style={{ fontSize: 11, color: C.orange, lineHeight: 1.6, marginTop: 10 }}>
            ⚠️ Stel hieronder bij <b>Bewijsstukken (NUC)</b> de server in om
            klikbare links naar bewijsstukken én facturen in de export op te nemen.
          </div>
        )}
      </Card>

      {/* Geschiedenis */}
      <Card>
        <SectionTitle>Geschiedenis</SectionTitle>
        <div style={{ fontSize: 13, color: C.muted, marginBottom: 14, lineHeight: 1.6 }}>
          Zie wat er wanneer is toegevoegd, gewijzigd of verwijderd (laatste 90 dagen) en draai een vergissing terug.
        </div>
        <Btn fullWidth variant="secondary" onClick={() => setToonGeschiedenis(true)}>🕘 Geschiedenis bekijken</Btn>
      </Card>
      <Modal open={toonGeschiedenis} onClose={() => setToonGeschiedenis(false)} title="Geschiedenis">
        <Geschiedenis geschiedenis={geschiedenis} onTerugdraaien={onTerugdraaien} huidigeData={huidigeData} />
        <div style={{ height: 24 }} />
      </Modal>

      {/* Backup terugzetten */}
      <Card>
        <SectionTitle>Backup terugzetten</SectionTitle>
        <div style={{ fontSize: 13, color: C.muted, marginBottom: 16, lineHeight: 1.7 }}>
          De server maakt elke nacht een volledige back-up: <b>backup_JJJJ-MM-DD.json</b> in de map
          <b> data-backups</b> naast de bonnenmap op de NAS. Kies zo'n bestand om alles terug te zetten naar die dag.
          Alles wat daarna is ingevoerd gaat verloren. (De Excel-export is géén back-up: die bevat maar een deel van de gegevens.)
        </div>
        <label style={{ display: "block", background: "rgba(255,255,255,0.07)", border: "1.5px dashed rgba(255,255,255,0.2)",
          borderRadius: 12, padding: "16px", textAlign: "center", cursor: "pointer", marginBottom: 8 }}>
          <input type="file" accept=".json,application/json" style={{ display: "none" }}
            onChange={async e => {
              const bestand = e.target.files?.[0];
              e.target.value = "";
              if (!bestand) return;
              try {
                const json = JSON.parse(await bestand.text());
                const data = json && typeof json.data === "object" && json.data ? json.data : json;
                if (!data || (!Array.isArray(data.inkomsten) && !Array.isArray(data.uitgaven))) {
                  throw new Error("Dit lijkt geen back-upbestand van deze app.");
                }
                const n = (k) => (Array.isArray(data[k]) ? data[k].length : 0);
                const wanneer = json.backup_datum ? new Date(json.backup_datum).toLocaleString("nl-NL") : "onbekende datum";
                if (!window.confirm(`Back-up van ${wanneer} terugzetten?\n\n${n("inkomsten")} inkomsten · ${n("uitgaven")} uitgaven · ${n("klanten")} klanten · ${n("afspraken")} afspraken · ${n("facturen")} facturen\n\nAlles wat sindsdien is ingevoerd gaat verloren.`)) return;
                await onRestoreBackup(data);
              } catch (err) {
                alert("Terugzetten mislukt: " + err.message);
              }
            }}
          />
          <div style={{ fontSize: 24, marginBottom: 6 }}>📂</div>
          <div style={{ fontSize: 13, color: C.muted }}>Kies een back-upbestand (.json)</div>
        </label>
      </Card>

      {/* Salon instellingen + visitekaartje */}
      <SalonInstellingen inst={salonInst} onUpdate={onUpdateSalonInst} />
      <Btn fullWidth variant="secondary" onClick={onMaakVisitekaartje} style={{ marginBottom: 12 }}>
        📇 Digitaal visitekaartje openen
      </Btn>

      {/* NUC bewijsstukken instellingen */}
      <NucInstellingen config={nucConfig} onUpdate={onUpdateNucConfig} />

      {/* Google Agenda koppeling (via Vercel serverless function, geen NUC nodig) */}
      <GoogleAgendaKoppeling salonInst={salonInst} onUpdate={onUpdateSalonInst} />

      <ConfirmDialog
        open={confirmVerwijder !== null}
        message={`"${localPrijzen[confirmVerwijder]?.naam}" verwijderen uit de prijslijst?`}
        onCancel={() => setConfirmVerwijder(null)}
        onConfirm={() => { setLocalPrijzen(localPrijzen.filter((_, j) => j !== confirmVerwijder)); setConfirmVerwijder(null); }}
      />
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// TODO LIJST
// ════════════════════════════════════════════════════════════════════════════
const TODO_PRIO = [
  { value: "hoog",   label: "🔴 Hoog",   color: "#f87171" },
  { value: "middel", label: "🟡 Middel",  color: "#fb923c" },
  { value: "laag",   label: "🟢 Laag",    color: "#22c55e" },
];

function TodoLijst({ todos, onAdd, onToggle, onDelete, onEdit }) {
  const [nieuweTekst, setNieuweTekst] = useState("");
  const [nieuwePrio, setNieuwePrio]   = useState("middel");
  const [bewerkId, setBewerkId]       = useState(null);
  const [bewerkTekst, setBewerkTekst] = useState("");
  const [bewerkPrio, setBewerkPrio]   = useState("middel");
  const [filter, setFilter]           = useState("open"); // "open" | "gedaan" | "alles"
  const [confirmId, setConfirmId]     = useState(null);

  const voegToe = () => {
    const t = nieuweTekst.trim();
    if (!t) return;
    onAdd({ tekst: t, prioriteit: nieuwePrio });
    setNieuweTekst("");
    setNieuwePrio("middel");
  };

  const startBewerk = (todo) => {
    setBewerkId(todo.id);
    setBewerkTekst(todo.tekst);
    setBewerkPrio(todo.prioriteit || "middel");
  };

  const slaBewerk = () => {
    const t = bewerkTekst.trim();
    if (!t) return;
    onEdit(bewerkId, { tekst: t, prioriteit: bewerkPrio });
    setBewerkId(null);
  };

  const gefilterdeItems = (todos || []).filter(todo => {
    if (filter === "open")  return !todo.gedaan;
    if (filter === "gedaan") return  todo.gedaan;
    return true;
  }).sort((a, b) => {
    // Hoog prioriteit bovenaan, dan op aanmaakdatum
    const prioOrder = { hoog: 0, middel: 1, laag: 2 };
    const pa = prioOrder[a.prioriteit] ?? 1;
    const pb = prioOrder[b.prioriteit] ?? 1;
    if (pa !== pb) return pa - pb;
    return (b.aangemaakt || "").localeCompare(a.aangemaakt || "");
  });

  const aantalOpen   = (todos || []).filter(t => !t.gedaan).length;
  const aantalGedaan = (todos || []).filter(t =>  t.gedaan).length;

  return (
    <div>
      <SectionTitle>📝 Taken & To-do lijst</SectionTitle>

      {/* Teller badges */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
        <Badge color={C.pink}>{aantalOpen} open</Badge>
        <Badge color={C.green}>{aantalGedaan} gedaan</Badge>
      </div>

      {/* Nieuwe taak invoer */}
      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 180 }}>
            <input
              placeholder="Nieuwe taak toevoegen..."
              value={nieuweTekst}
              onChange={e => setNieuweTekst(e.target.value)}
              onKeyDown={e => e.key === "Enter" && voegToe()}
              style={{ ...inputStyle, marginBottom: 0 }}
              onFocus={e => e.target.style.borderColor = C.pink}
              onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
            />
          </div>
          <div>
            <select
              value={nieuwePrio}
              onChange={e => setNieuwePrio(e.target.value)}
              style={{
                ...inputStyle, width: "auto", background: "#1a0635", marginBottom: 0,
                appearance: "none", paddingRight: 28,
                backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23c8a8e9' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`,
                backgroundRepeat: "no-repeat", backgroundPosition: "right 10px center",
              }}
            >
              {TODO_PRIO.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </div>
          <Btn onClick={voegToe} variant="primary">+ Toevoegen</Btn>
        </div>
      </Card>

      {/* Filter knoppen */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {[
          { id: "open",   label: "📋 Open" },
          { id: "gedaan", label: "✅ Gedaan" },
          { id: "alles",  label: "📁 Alles" },
        ].map(f => (
          <button key={f.id} onClick={() => setFilter(f.id)} style={{
            padding: "7px 16px", borderRadius: 20, fontSize: 13, fontWeight: 700,
            border: filter === f.id ? `1px solid ${C.pink}` : "1px solid rgba(255,255,255,0.12)",
            background: filter === f.id ? `rgba(232,121,249,0.15)` : "transparent",
            color: filter === f.id ? C.pink : C.muted, cursor: "pointer", fontFamily: "inherit",
          }}>{f.label}</button>
        ))}
      </div>

      {/* Taken lijst */}
      {gefilterdeItems.length === 0 ? (
        <EmptyState icon={filter === "gedaan" ? "✅" : "📝"} text={filter === "gedaan" ? "Nog niets afgerond" : "Geen open taken — goed bezig! 🎉"} />
      ) : (
        gefilterdeItems.map(todo => {
          const prioInfo = TODO_PRIO.find(p => p.value === (todo.prioriteit || "middel"));
          const isBewerk = bewerkId === todo.id;
          return (
            <Card key={todo.id} style={{ marginBottom: 8, opacity: todo.gedaan ? 0.6 : 1 }}>
              {isBewerk ? (
                <div>
                  <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
                    <input
                      value={bewerkTekst}
                      onChange={e => setBewerkTekst(e.target.value)}
                      onKeyDown={e => e.key === "Enter" && slaBewerk()}
                      style={{ ...inputStyle, flex: 1, minWidth: 140, marginBottom: 0 }}
                      autoFocus
                      onFocus={e => e.target.style.borderColor = C.pink}
                      onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
                    />
                    <select
                      value={bewerkPrio}
                      onChange={e => setBewerkPrio(e.target.value)}
                      style={{
                        ...inputStyle, width: "auto", background: "#1a0635", marginBottom: 0,
                        appearance: "none", paddingRight: 28,
                        backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23c8a8e9' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`,
                        backgroundRepeat: "no-repeat", backgroundPosition: "right 10px center",
                      }}
                    >
                      {TODO_PRIO.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                    </select>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <Btn small onClick={slaBewerk}>💾 Opslaan</Btn>
                    <Btn small variant="secondary" onClick={() => setBewerkId(null)}>Annuleer</Btn>
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                  {/* Checkbox */}
                  <button onClick={() => onToggle(todo.id)} style={{
                    flexShrink: 0, width: 26, height: 26, borderRadius: 8,
                    border: `2px solid ${todo.gedaan ? C.green : "rgba(255,255,255,0.25)"}`,
                    background: todo.gedaan ? C.green + "33" : "transparent",
                    cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
                    marginTop: 1,
                  }}>
                    {todo.gedaan && <span style={{ fontSize: 14, color: C.green }}>✓</span>}
                  </button>

                  {/* Tekst + metadata */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{
                      fontSize: 15, fontWeight: 600, color: todo.gedaan ? C.muted : C.text,
                      textDecoration: todo.gedaan ? "line-through" : "none",
                      wordBreak: "break-word",
                    }}>{todo.tekst}</div>
                    <div style={{ display: "flex", gap: 8, marginTop: 4, alignItems: "center", flexWrap: "wrap" }}>
                      <span style={{ fontSize: 12, color: prioInfo?.color, fontWeight: 700 }}>{prioInfo?.label}</span>
                      {todo.aangemaakt && (
                        <span style={{ fontSize: 11, color: C.muted }}>
                          {new Date(todo.aangemaakt).toLocaleDateString("nl-NL", { day: "numeric", month: "short" })}
                        </span>
                      )}
                      {todo.gedaan && todo.afgerondOp && (
                        <span style={{ fontSize: 11, color: C.green }}>
                          ✓ {new Date(todo.afgerondOp).toLocaleDateString("nl-NL", { day: "numeric", month: "short" })}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Acties */}
                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    {!todo.gedaan && (
                      <Btn small variant="secondary" onClick={() => startBewerk(todo)}>✏️</Btn>
                    )}
                    <Btn small variant="danger" onClick={() => setConfirmId(todo.id)}>🗑️</Btn>
                  </div>
                </div>
              )}
            </Card>
          );
        })
      )}

      <ConfirmDialog open={!!confirmId} message="Deze taak wordt permanent verwijderd."
        onCancel={() => setConfirmId(null)}
        onConfirm={() => { onDelete(confirmId); setConfirmId(null); }} />
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// BESTELLIJST
// ════════════════════════════════════════════════════════════════════════════
function Bestellijst({ items, onAdd, onToggle, onDelete, onEdit }) {
  const LEEG = { naam: "", link: "", prijs: "", notitie: "" };
  const [form, setForm]       = useState(LEEG);
  const [modal, setModal]     = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [filter, setFilter]   = useState("open"); // "open" | "besteld" | "alles"
  const [confirmId, setConfirmId] = useState(null);
  const sf = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const openNieuw = () => { setEditItem(null); setForm(LEEG); setModal(true); };
  const openEdit  = (item) => { setEditItem(item); setForm({ naam: item.naam, link: item.link || "", prijs: item.prijs || "", notitie: item.notitie || "" }); setModal(true); };

  const submit = () => {
    const naam = form.naam.trim();
    if (!naam) return;
    const data = { naam, link: form.link.trim(), prijs: parseFloat(form.prijs) || 0, notitie: form.notitie.trim() };
    if (editItem) onEdit(editItem.id, data);
    else onAdd(data);
    setModal(false);
  };

  const gefilterdeItems = (items || []).filter(x => {
    if (filter === "open")    return !x.besteld;
    if (filter === "besteld") return  x.besteld;
    return true;
  }).sort((a, b) => (b.aangemaakt || "").localeCompare(a.aangemaakt || ""));

  const aantalOpen    = (items || []).filter(x => !x.besteld).length;
  const aantalBesteld = (items || []).filter(x =>  x.besteld).length;
  const totaalOpen    = (items || []).filter(x => !x.besteld).reduce((s, x) => s + (x.prijs || 0), 0);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>Bestellijst</div>
        <Btn small onClick={openNieuw}>+ Toevoegen</Btn>
      </div>

      {/* Tellers */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
        <Badge color={C.orange}>{aantalOpen} te bestellen</Badge>
        <Badge color={C.green}>{aantalBesteld} besteld</Badge>
        {aantalOpen > 0 && <Badge color={C.purple}>≈ {fmt(totaalOpen)}</Badge>}
      </div>

      {/* Filter */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {[
          { id: "open",    label: "🛒 Te bestellen" },
          { id: "besteld", label: "✅ Besteld" },
          { id: "alles",   label: "📁 Alles" },
        ].map(f => (
          <button key={f.id} onClick={() => setFilter(f.id)} style={{
            padding: "7px 16px", borderRadius: 20, fontSize: 13, fontWeight: 700,
            border: filter === f.id ? `1px solid ${C.pink}` : "1px solid rgba(255,255,255,0.12)",
            background: filter === f.id ? `rgba(232,121,249,0.15)` : "transparent",
            color: filter === f.id ? C.pink : C.muted, cursor: "pointer", fontFamily: "inherit",
          }}>{f.label}</button>
        ))}
      </div>

      {/* Lijst */}
      {gefilterdeItems.length === 0
        ? <EmptyState icon="🛒" text={filter === "besteld" ? "Nog niets besteld" : "Bestellijst is leeg"} />
        : gefilterdeItems.map(item => (
          <Card key={item.id} style={{ opacity: item.besteld ? 0.6 : 1 }}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              {/* Afvink-knop */}
              <button onClick={() => onToggle(item.id)} style={{
                flexShrink: 0, width: 26, height: 26, borderRadius: 8, marginTop: 2,
                border: `2px solid ${item.besteld ? C.green : "rgba(255,255,255,0.25)"}`,
                background: item.besteld ? C.green + "33" : "transparent",
                cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
              }}>
                {item.besteld && <span style={{ fontSize: 14, color: C.green }}>✓</span>}
              </button>

              {/* Inhoud */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: item.besteld ? C.muted : "#fff",
                  textDecoration: item.besteld ? "line-through" : "none", marginBottom: 4 }}>
                  {item.naam}
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: item.notitie ? 6 : 0 }}>
                  {item.prijs > 0 && <Badge color={C.purple}>{fmt(item.prijs)}</Badge>}
                  {item.link && (
                    <a href={item.link.startsWith("http") ? item.link : "https://" + item.link}
                      target="_blank" rel="noopener noreferrer"
                      onClick={e => e.stopPropagation()}
                      style={{ fontSize: 12, color: C.pink, textDecoration: "none", fontWeight: 700,
                        display: "flex", alignItems: "center", gap: 3 }}>
                      🔗 Webshop
                    </a>
                  )}
                  {item.besteldOp && (
                    <span style={{ fontSize: 11, color: C.green }}>
                      ✓ besteld {new Date(item.besteldOp).toLocaleDateString("nl-NL", { day: "numeric", month: "short" })}
                    </span>
                  )}
                </div>
                {item.notitie && (
                  <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{item.notitie}</div>
                )}
              </div>

              {/* Acties */}
              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                {!item.besteld && <Btn small variant="secondary" onClick={() => openEdit(item)}>✏️</Btn>}
                <Btn small variant="danger" onClick={() => setConfirmId(item.id)}>🗑️</Btn>
              </div>
            </div>
          </Card>
        ))
      }

      <ConfirmDialog open={!!confirmId} message="Dit product wordt van de bestellijst verwijderd."
        onCancel={() => setConfirmId(null)}
        onConfirm={() => { onDelete(confirmId); setConfirmId(null); }} />

      {/* Modal */}
      <Modal open={modal} onClose={() => setModal(false)} title={editItem ? "Product bewerken" : "Product toevoegen"}>
        <Input label="Productnaam *" value={form.naam} onChange={e => sf("naam", e.target.value)} placeholder="Bijv. OPI Base Coat" />
        <Input label="Link (webshop)" type="url" value={form.link} onChange={e => sf("link", e.target.value)} placeholder="https://..." />
        <Input label="Prijs (€)" type="number" step="0.01" min="0" value={form.prijs} onChange={e => sf("prijs", e.target.value)} placeholder="0.00" />
        <Textarea label="Notitie" value={form.notitie} onChange={e => sf("notitie", e.target.value)} placeholder="Bijv. maat L, kleur nude..." />
        <Btn fullWidth onClick={submit} disabled={!form.naam.trim()} style={{ marginTop: 4 }}>
          {editItem ? "Opslaan" : "Toevoegen"}
        </Btn>
      </Modal>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// KILOMETERREGISTRATIE
// ════════════════════════════════════════════════════════════════════════════
const KM_VERGOEDING = 0.23; // €0,23 per zakelijke km (2026)
const KM_TYPES = ["Zakelijk", "Woon-werk", "Privé"];

function KilometerRegistratie({ ritten, onAdd, onDelete, onEdit }) {
  const LEEG = { datum: TODAY, van: "", naar: "", omschrijving: "", km: "", kmEnkelweg: "", retour: false, type: "Zakelijk" };
  const [form, setForm] = useState(LEEG);
  const [modal, setModal] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [filterJaar, setFilterJaar] = useState(new Date().getFullYear());
  const [berekenLoading, setBerekenLoading] = useState(false);
  const [berekenFout, setBerekenFout] = useState("");
  const sf = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const openNieuw = () => { setEditItem(null); setForm(LEEG); setBerekenFout(""); setModal(true); };
  const openEdit = (r) => {
    setEditItem(r);
    setBerekenFout("");
    setForm({ datum: r.datum, van: r.van || "", naar: r.naar || "", omschrijving: r.omschrijving || "",
      km: r.km, kmEnkelweg: r.kmEnkelweg || r.km, retour: r.retour || false, type: r.type || "Zakelijk" });
    setModal(true);
  };

  const toggleRetour = (val) => {
    setForm(f => {
      const enkel = parseFloat(f.kmEnkelweg) || parseFloat(f.km) || 0;
      return { ...f, retour: val, km: enkel ? (val ? +(enkel * 2).toFixed(1) : enkel) : f.km };
    });
  };

  // Bereken rijafstand via Nominatim (geocoding) + OSRM (routing)
  const berekenAfstand = async () => {
    if (!form.van.trim() || !form.naar.trim()) { setBerekenFout("Vul eerst vertrek- en aankomstadres in."); return; }
    setBerekenLoading(true); setBerekenFout("");
    try {
      const geocode = async (adres) => {
        const r = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(adres)}&format=json&limit=1`, { headers: { "Accept-Language": "nl" } });
        const d = await r.json();
        if (!d.length) throw new Error(`"${adres}" niet gevonden`);
        return { lat: d[0].lat, lon: d[0].lon };
      };
      const van  = await geocode(form.van);
      // Kleine pauze om Nominatim rate-limit te respecteren
      await new Promise(res => setTimeout(res, 1100));
      const naar = await geocode(form.naar);
      const routeRes = await fetch(`https://router.project-osrm.org/route/v1/driving/${van.lon},${van.lat};${naar.lon},${naar.lat}?overview=false`);
      const routeData = await routeRes.json();
      if (routeData.code !== "Ok") throw new Error("Route kon niet berekend worden");
      const kmEnkelweg = +(routeData.routes[0].distance / 1000).toFixed(1);
      const kmTotaal   = form.retour ? +(kmEnkelweg * 2).toFixed(1) : kmEnkelweg;
      setForm(f => ({ ...f, km: kmTotaal, kmEnkelweg }));
    } catch (e) {
      setBerekenFout(e.message);
    } finally {
      setBerekenLoading(false);
    }
  };

  const submit = () => {
    const km = parseFloat(form.km) || 0;
    if (!form.datum || !km) return;
    const data = { datum: form.datum, van: form.van.trim(), naar: form.naar.trim(),
      omschrijving: form.omschrijving.trim(), km, kmEnkelweg: parseFloat(form.kmEnkelweg) || km,
      retour: form.retour, type: form.type };
    if (editItem) onEdit(editItem.id, data);
    else onAdd(data);
    setModal(false);
  };

  const jaren = [...new Set((ritten || []).map(r => new Date(r.datum).getFullYear()))];
  if (!jaren.includes(new Date().getFullYear())) jaren.push(new Date().getFullYear());
  jaren.sort((a, b) => b - a);

  const rittenJaar = (ritten || [])
    .filter(r => new Date(r.datum).getFullYear() === filterJaar)
    .sort((a, b) => b.datum.localeCompare(a.datum));

  const totaalKm   = rittenJaar.reduce((s, r) => s + (r.km || 0), 0);
  const zakelijkKm = rittenJaar.filter(r => r.type === "Zakelijk").reduce((s, r) => s + (r.km || 0), 0);
  const aftrek     = zakelijkKm * KM_VERGOEDING;

  const TYPE_KLEUR = { Zakelijk: C.green, "Woon-werk": C.purple, Privé: C.muted };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: "#fff" }}>Kilometers</div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {jaren.map(j => (
            <button key={j} onClick={() => setFilterJaar(j)} style={{
              padding: "5px 12px", borderRadius: 10, fontSize: 12, fontWeight: 700,
              border: "none", cursor: "pointer", fontFamily: "inherit",
              background: j === filterJaar ? `linear-gradient(135deg,${C.pink},${C.purple})` : "rgba(255,255,255,0.07)",
              color: j === filterJaar ? "#fff" : C.muted,
            }}>{j}</button>
          ))}
          <Btn small onClick={openNieuw}>+ Rit toevoegen</Btn>
        </div>
      </div>

      {/* Statistieken */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10, marginBottom: 16 }}>
        {[
          { label: "Totaal km", waarde: `${totaalKm.toFixed(0)} km`, kleur: "#fff" },
          { label: "Zakelijk km", waarde: `${zakelijkKm.toFixed(0)} km`, kleur: C.green },
          { label: `Belastingaftrek (€${KM_VERGOEDING}/km)`, waarde: fmt(aftrek), kleur: C.purple },
        ].map(({ label, waarde, kleur }) => (
          <Card key={label} style={{ textAlign: "center", padding: "14px 8px" }}>
            <div style={{ fontSize: 18, fontWeight: 900, color: kleur, marginBottom: 4 }}>{waarde}</div>
            <div style={{ fontSize: 10, color: C.muted, fontWeight: 700 }}>{label}</div>
          </Card>
        ))}
      </div>

      <div style={{ fontSize: 11, color: C.muted, marginBottom: 14 }}>
        💡 Zakelijke kilometers zijn aftrekbaar à €{KM_VERGOEDING.toFixed(2).replace(".", ",")} per km in je aangifte inkomstenbelasting.
      </div>

      {/* Ritten lijst */}
      {rittenJaar.length === 0
        ? <EmptyState icon="🚗" text="Nog geen ritten geregistreerd" />
        : rittenJaar.map(r => (
          <Card key={r.id}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 15, fontWeight: 800, color: "#fff" }}>
                    {r.van && r.naar ? `${r.van} → ${r.naar}` : r.omschrijving || "Rit"}
                  </span>
                  <Badge color={TYPE_KLEUR[r.type] || C.muted}>{r.type}</Badge>
                </div>
                {r.van && r.naar && r.omschrijving && (
                  <div style={{ fontSize: 12, color: C.muted, marginBottom: 4 }}>{r.omschrijving}</div>
                )}
                <div style={{ fontSize: 12, color: C.muted }}>{fmtDate(r.datum)}</div>
              </div>
              <div style={{ textAlign: "right", flexShrink: 0 }}>
                <div style={{ fontSize: 20, fontWeight: 900, color: r.type === "Zakelijk" ? C.green : "#fff" }}>
                  {(r.km || 0).toFixed(1)} km
                </div>
                {r.retour && r.kmEnkelweg && (
                  <div style={{ fontSize: 11, color: C.muted }}>↩ {(Number(r.kmEnkelweg) || 0).toFixed(1)} × 2</div>
                )}
                {r.type === "Zakelijk" && (
                  <div style={{ fontSize: 11, color: C.purple }}>{fmt((r.km || 0) * KM_VERGOEDING)} aftrek</div>
                )}
                <div style={{ display: "flex", gap: 8, marginTop: 4, justifyContent: "flex-end" }}>
                  <button onClick={() => openEdit(r)} style={{ background: "none", border: "none", color: "rgba(200,168,233,0.6)", cursor: "pointer", fontSize: 15 }}>✏️</button>
                  <button onClick={() => setConfirmId(r.id)} style={{ background: "none", border: "none", color: "rgba(248,113,113,0.5)", cursor: "pointer", fontSize: 15 }}>🗑</button>
                </div>
              </div>
            </div>
          </Card>
        ))
      }

      <ConfirmDialog open={!!confirmId} message="Deze rit wordt permanent verwijderd."
        onCancel={() => setConfirmId(null)}
        onConfirm={() => { onDelete(confirmId); setConfirmId(null); }} />

      <Modal open={modal} onClose={() => setModal(false)} title={editItem ? "Rit bewerken" : "Rit toevoegen"}>
        <Input label="Datum" type="date" value={form.datum} onChange={e => sf("datum", e.target.value)} />

        {/* Van / Naar + bereken knop */}
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}><Input label="Van" value={form.van} onChange={e => { sf("van", e.target.value); setBerekenFout(""); }} placeholder="Bijv. Axel" /></div>
          <div style={{ flex: 1 }}><Input label="Naar" value={form.naar} onChange={e => { sf("naar", e.target.value); setBerekenFout(""); }} placeholder="Bijv. Goes" /></div>
        </div>

        {/* Retour toggle */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
          <button type="button" onClick={() => toggleRetour(!form.retour)} style={{
            width: 22, height: 22, borderRadius: 6, flexShrink: 0,
            border: `2px solid ${form.retour ? C.pink : "rgba(255,255,255,0.25)"}`,
            background: form.retour ? C.pink + "33" : "transparent",
            cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            {form.retour && <span style={{ fontSize: 12, color: C.pink }}>✓</span>}
          </button>
          <span style={{ fontSize: 13, color: form.retour ? C.pink : C.muted, fontWeight: 600 }}>Retour (heen + terug)</span>
        </div>

        {/* Bereken knop + km veld */}
        <Field label={`Kilometers${form.retour && form.kmEnkelweg ? ` (${form.kmEnkelweg} km × 2)` : ""}`}>
          <div style={{ display: "flex", gap: 8 }}>
            <input type="number" step="0.1" min="0" value={form.km}
              onChange={e => { sf("km", e.target.value); sf("kmEnkelweg", ""); }}
              placeholder="0.0" style={{ ...inputStyle, flex: 1 }}
              onFocus={e => e.target.style.borderColor = C.pink}
              onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
              onWheel={e => e.target.blur()} />
            <Btn variant="secondary" onClick={berekenAfstand} disabled={berekenLoading || !form.van || !form.naar}>
              {berekenLoading ? "⏳" : "📍 Bereken"}
            </Btn>
          </div>
          {berekenFout && <div style={{ fontSize: 12, color: C.red, marginTop: 6 }}>⚠️ {berekenFout}</div>}
          {form.kmEnkelweg && !berekenLoading && (
            <div style={{ fontSize: 12, color: C.green, marginTop: 6 }}>
              ✓ {form.kmEnkelweg} km enkel{form.retour ? ` → ${form.km} km retour` : ""}
            </div>
          )}
        </Field>

        <Input label="Omschrijving" value={form.omschrijving} onChange={e => sf("omschrijving", e.target.value)} placeholder="Bijv. inkopen materialen" />
        <Select label="Type" value={form.type} onChange={e => sf("type", e.target.value)} options={KM_TYPES} />
        <Btn fullWidth onClick={submit} disabled={!form.datum || !form.km} style={{ marginTop: 4 }}>
          {editItem ? "Opslaan" : "Toevoegen"}
        </Btn>
      </Modal>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// MAIN APP
// ════════════════════════════════════════════════════════════════════════════
function Boekhouding({ email, onUitloggen }) {
  const [tab, setTab] = useState("home");
  const [toast, setToast] = useState({ msg: "", type: "success" });
  const [loading, setLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState("idle");

  // ── Terugknop mobiel: History API ─────────────────────────────────────────
  const goToTab = (newTab) => {
    history.pushState({ tab: newTab }, "");
    setTab(newTab);
  };
  useEffect(() => {
    history.replaceState({ tab: "home" }, "");
    const onPop = (e) => setTab(e.state?.tab || "home");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // De geïnstalleerde app blijft vaak dagen open staan; is het intussen een nieuwe dag, dan opnieuw laden
  // zodat "vandaag" (planning, standaarddatums in formulieren) weer klopt.
  useEffect(() => {
    const check = () => { if (document.visibilityState === "visible" && lokaleDatum() !== TODAY) window.location.reload(); };
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);

  const [inkomsten, setInkomsten] = useState([]);
  const [uitgaven, setUitgaven] = useState([]);
  const [klanten, setKlanten] = useState([]);
  const [leveranciers, setLeveranciers] = useState([]);
  const [prijslijst, setPrijslijst] = useState(TREATMENTS);
  const [kleuren, setKleuren] = useState([]);
  const [afspraken, setAfspraken] = useState([]);
  const [nucConfig, setNucConfigState] = useState(() => getNucConfig());
  const [facturen, setFacturen] = useState([]);
  const [todos, setTodos] = useState([]);
  const [bestellijst, setBestellijst] = useState([]);
  const [geblokkeerd, setGeblokkeerd] = useState([]);
  const [ritten, setRitten] = useState([]);
  const [diplomas, setDiplomas] = useState([]);
  const [bankmutaties, setBankmutaties] = useState([]);
  const [geschiedenis, setGeschiedenis] = useState([]);
  const [bankNamen, setBankNamen] = useState([]);
  const IB_DEFAULTS = { salaris: "0", urencriterium: "ja", starter: "nee" };
  const [ibInst, setIbInstState] = useState(IB_DEFAULTS);
  const [salonInst, setSalonInst] = useState({
    naam: "Gewoon bij Isolde", adres: "", postcode: "", stad: "",
    kvk: "", btwNummer: "", iban: "", betalingstermijn: "14",
    volgendFactuurnr: 1,
  });

  const dbRef = useRef({});
  const isSavingRef = useRef(false);
  // Laatste stand die we van de server kenden (of zelf opsloegen): nodig om bij een conflict te zien
  // wat dit apparaat sindsdien veranderde
  const basisRef = useRef({});

  // ── Gegevens van de server in het scherm zetten ───────────────────────────
  const pasToe = (db) => {
    db = db || {};
    dbRef.current = db;
    basisRef.current = db;
    toonInScherm(db);
    setGeschiedenis(Array.isArray(db.geschiedenis) ? db.geschiedenis : []);
  };
  // Alleen het scherm bijwerken (de opgegeven onderdelen), zonder iets aan de bewaarde standen te doen
  const toonInScherm = (db) => {
    if (db.inkomsten) setInkomsten(db.inkomsten);
    if (db.uitgaven) setUitgaven(db.uitgaven.map(u => u.categorie === "Materialen & producten" ? { ...u, categorie: "Inkoop producten" } : u));
    if (db.klanten) setKlanten(db.klanten);
    if (db.leveranciers) setLeveranciers(db.leveranciers);
    if (db.prijslijst) setPrijslijst(db.prijslijst);
    if (db.kleuren) setKleuren(db.kleuren);
    if (db.afspraken) setAfspraken(db.afspraken);
    if (db.nucConfig) { setNucConfigState(db.nucConfig); setNucConfig(db.nucConfig); }
    if (db.salonInst) setSalonInst(s => ({ ...s, ...db.salonInst }));
    if (db.facturen) setFacturen(db.facturen);
    if (db.todos) setTodos(db.todos);
    if (db.bestellijst) setBestellijst(db.bestellijst);
    if (db.geblokkeerd) setGeblokkeerd(db.geblokkeerd);
    if (db.ritten) setRitten(db.ritten);
    if (db.diplomas) setDiplomas(db.diplomas);
    if (db.bankmutaties) setBankmutaties(db.bankmutaties);
    if (db.bankNamen) setBankNamen(db.bankNamen);
    if (db.ibInst) setIbInstState(s => ({ ...IB_DEFAULTS, ...s, ...db.ibInst }));
  };

  // ── Laad data + zet Realtime-abonnement op ────────────────────────────────
  useEffect(() => {
    (async () => {
      pasToe(await loadAll());
      setLoading(false);
    })();

    // Wijziging op een ander apparaat: de gegevens zelf ophalen. Het Realtime-bericht laat bij een grote
    // boekhouding velden weg, dus daar vertrouwen we niet op.
    const unsubscribe = subscribeToChanges(async () => {
      if (isSavingRef.current) return;
      const vers = await loadAll({ alleenServer: true });
      if (!vers || isSavingRef.current) return;
      if (JSON.stringify(vers) === JSON.stringify(dbRef.current)) return; // eigen wijziging, niets nieuws
      pasToe(vers);
      showToast("🔄 Data bijgewerkt");
    });

    // Telefoon weer gepakt na een tijd op de achtergrond: eerst de nieuwste gegevens ophalen,
    // want wijzigingen van andere apparaten kunnen in de tussentijd gemist zijn.
    const ververs = async () => {
      if (document.visibilityState !== "visible" || isSavingRef.current) return;
      if (lokaleDatum() !== TODAY) return; // dan laadt de app zelf opnieuw (zie hieronder)
      const vers = await loadAll({ alleenServer: true });
      if (vers && !isSavingRef.current) pasToe(vers);
    };
    document.addEventListener("visibilitychange", ververs);

    return () => { unsubscribe(); document.removeEventListener("visibilitychange", ververs); };
  }, []);

  // ── Persist helper ────────────────────────────────────────────────────────
  const persist = async (updates, { actie = "" } = {}) => {
    setSyncStatus("saving");
    isSavingRef.current = true;
    // Vastleggen wat er verandert (voor de geschiedenis in "Meer")
    const stap = maakStap(dbRef.current, updates, { id: uid(), apparaat: apparaatNaam(), actie });
    if (stap) {
      updates = { ...updates, geschiedenis: voegStapToe(dbRef.current.geschiedenis, stap) };
      setGeschiedenis(updates.geschiedenis);
    }
    dbRef.current = { ...dbRef.current, ...updates };
    const bewaar = async () => {
      let opgeslagen;
      await saveAll(() => (opgeslagen = dbRef.current));
      basisRef.current = opgeslagen;
    };
    try {
      await bewaar();
      setSyncStatus("idle");
    } catch (e) {
      if (e?.conflict) {
        // Op een ander apparaat is intussen iets gewijzigd. Niets overschrijven: de nieuwste gegevens
        // ophalen en de wijzigingen van dit apparaat daar bovenop zetten, dan opnieuw opslaan.
        const vers = await loadAll({ alleenServer: true });
        let gelukt = false;
        if (vers) {
          const samen = voegSamen(basisRef.current, dbRef.current, vers);
          pasToe(samen);
          basisRef.current = vers;
          try { await bewaar(); gelukt = true; } catch { /* hieronder gemeld */ }
          if (!gelukt) {
            const nieuwste = await loadAll({ alleenServer: true });
            if (nieuwste) pasToe(nieuwste);
          }
        }
        if (gelukt) {
          setSyncStatus("idle");
        } else if (vers) {
          setSyncStatus("idle");
          showToast("Er was intussen iets gewijzigd op een ander apparaat. De nieuwste gegevens zijn geladen: voer je laatste wijziging opnieuw in.", "error");
        } else {
          setSyncStatus("error");
          showToast("Opslaan mislukt. Controleer je internetverbinding.", "error");
        }
      } else {
        setSyncStatus("error");
        showToast("Opslaan mislukt. Controleer je internetverbinding.", "error");
      }
    } finally {
      setTimeout(() => { isSavingRef.current = false; }, 2000);
    }
  };

  // Een foutmelding blijft langer staan en wordt niet direct overschreven door een "✓ opgeslagen"
  // van dezelfde actie (de handlers tonen die na persist(), ook als het opslaan mislukte).
  const foutTotRef = useRef(0);
  const toastTimerRef = useRef(null);
  const showToast = (msg, type = "success") => {
    if (type !== "error" && Date.now() < foutTotRef.current) return;
    const duur = type === "error" ? 6000 : 2500;
    if (type === "error") foutTotRef.current = Date.now() + duur;
    setToast({ msg, type });
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast({ msg: "", type: "success" }), duur);
  };

  // ── CRUD ──────────────────────────────────────────────────────────────────
  const addInkomst = async (item) => {
    const updated = [...inkomsten, item];
    setInkomsten(updated);
    await persist({ inkomsten: updated });
    showToast("✓ Inkomen opgeslagen");
  };

  // Nieuwe leverancier bij een uitgave ingetypt: meteen ook in de leverancierslijst zetten
  const leveranciersMet = (naam, categorie) => {
    const n = (naam || "").trim();
    const huidige = dbRef.current.leveranciers || leveranciers;
    if (!n || huidige.some(l => (l.bedrijf || "").trim().toLowerCase() === n.toLowerCase())) return null;
    return [...huidige, { id: uid(), bedrijf: n, contact: "", telefoon: "", email: "", categorie: categorie || "", notities: "" }];
  };

  const addUitgave = async (item) => {
    const updated = [...uitgaven, item];
    setUitgaven(updated);
    const levs = leveranciersMet(item.leverancier, item.categorie);
    if (levs) setLeveranciers(levs);
    await persist({ uitgaven: updated, ...(levs ? { leveranciers: levs } : {}) });
    showToast(levs ? `✓ Uitgave opgeslagen, ${item.leverancier.trim()} toegevoegd aan leveranciers` : "✓ Uitgave opgeslagen");
  };

  const addKlant = async (item) => {
    const updated = [...klanten, item];
    setKlanten(updated);
    await persist({ klanten: updated });
    showToast("✓ Klant opgeslagen");
  };

  const addLeverancier = async (item) => {
    const updated = [...leveranciers, item];
    setLeveranciers(updated);
    await persist({ leveranciers: updated });
    showToast("✓ Leverancier opgeslagen");
  };

  const addKleur = async (item) => {
    const updated = [...kleuren, item];
    setKleuren(updated);
    await persist({ kleuren: updated });
    showToast("✓ Kleur opgeslagen");
  };

  const editInkomst = async (item) => {
    const updated = inkomsten.map(x => x.id === item.id ? item : x);
    setInkomsten(updated); await persist({ inkomsten: updated }); showToast("✓ Inkomen bijgewerkt");
  };

  const editUitgave = async (item) => {
    const updated = uitgaven.map(x => x.id === item.id ? item : x);
    setUitgaven(updated);
    const levs = leveranciersMet(item.leverancier, item.categorie);
    if (levs) setLeveranciers(levs);
    await persist({ uitgaven: updated, ...(levs ? { leveranciers: levs } : {}) });
    showToast("✓ Uitgave bijgewerkt");
  };

  const editKlant = async (item) => {
    const updated = klanten.map(x => x.id === item.id ? item : x);
    setKlanten(updated); await persist({ klanten: updated }); showToast("✓ Klant bijgewerkt");
  };

  const editKleur = async (item) => {
    const updated = kleuren.map(x => x.id === item.id ? item : x);
    setKleuren(updated); await persist({ kleuren: updated }); showToast("✓ Kleur bijgewerkt");
  };

  const deleteItem = async (type, id) => {
    if (type === "inkomsten") {
      const updated = inkomsten.filter(x => x.id !== id);
      setInkomsten(updated); await persist({ inkomsten: updated });
    } else if (type === "uitgaven") {
      const updated = uitgaven.filter(x => x.id !== id);
      setUitgaven(updated); await persist({ uitgaven: updated });
    } else if (type === "kleuren") {
      const updated = kleuren.filter(x => x.id !== id);
      setKleuren(updated); await persist({ kleuren: updated });
    }
    showToast("Verwijderd");
  };

  const deleteKlant = async (id) => {
    const updated = klanten.filter(x => x.id !== id);
    setKlanten(updated); await persist({ klanten: updated }); showToast("Klant verwijderd");
  };

  const deleteLeverancier = async (id) => {
    const updated = leveranciers.filter(x => x.id !== id);
    setLeveranciers(updated); await persist({ leveranciers: updated }); showToast("Leverancier verwijderd");
  };

  const geefStempel = async (klant, aantal) => {
    const nieuwAantal = Math.max(0, (klant.stempels || 0) + aantal);
    const bijgewerkt = { ...klant, stempels: nieuwAantal };
    const updated = klanten.map(x => x.id === klant.id ? bijgewerkt : x);
    setKlanten(updated);
    await persist({ klanten: updated });
    if (aantal > 0) showToast(`💅 Stempel gegeven! ${nieuwAantal}/${klant.stempelDoel || 10}`);
    else if (nieuwAantal === 0) showToast("✓ Stempelkaart gereset");
  };

  const editLeverancierHandler = async (item) => {
    const updated = leveranciers.map(x => x.id === item.id ? item : x);
    setLeveranciers(updated); await persist({ leveranciers: updated }); showToast("✓ Leverancier bijgewerkt");
  };

  const updatePrijslijst = async (lijst) => {
    setPrijslijst(lijst); await persist({ prijslijst: lijst }); showToast("✓ Prijslijst opgeslagen");
  };

  const addAfspraak = async (item) => {
    const updated = [...afspraken, item];
    setAfspraken(updated); await persist({ afspraken: updated }); showToast("✓ Afspraak ingepland");
  };
  const editAfspraak = async (item) => {
    const updated = afspraken.map(a => a.id === item.id ? item : a);
    setAfspraken(updated); await persist({ afspraken: updated }); showToast("✓ Afspraak bijgewerkt");
  };
  const deleteAfspraak = async (_, id) => {
    const updated = afspraken.filter(a => a.id !== id);
    setAfspraken(updated); await persist({ afspraken: updated }); showToast("Afspraak verwijderd");
  };
  const updateSalonInst = async (inst) => {
    setSalonInst(inst);
    await persist({ salonInst: inst });
    showToast("✓ Saloninstellingen opgeslagen");
  };

  const addFactuur = async (f) => {
    const updated = [...facturen, f];
    setFacturen(updated); await persist({ facturen: updated });
  };
  const editFactuurHandler = async (f) => {
    const updated = facturen.map(x => x.id === f.id ? f : x);
    setFacturen(updated); await persist({ facturen: updated }); showToast("✓ Factuur bijgewerkt");
  };
  const deleteFactuurHandler = async (id) => {
    const updated = facturen.filter(x => x.id !== id);
    setFacturen(updated); await persist({ facturen: updated }); showToast("Factuur verwijderd");
  };
  const downloadFactuur = (f, venster = null) => openHtmlVenster(genereerFactuurHtml(f, salonInst), { venster });

  const genereerFactuurNr = async () => {
    const jaar = new Date().getFullYear();
    const bestaande = dbRef.current.facturen || [];
    const hoogsteInLijst = bestaande
      .filter(f => f.nr?.startsWith(`F${jaar}-`))
      .map(f => parseInt(f.nr.split("-")[1]) || 0)
      .reduce((max, n) => Math.max(max, n), 0);
    // Ook nummers van verwijderde facturen tellen mee: een factuurnummer mag nooit opnieuw worden gebruikt
    const laatsteUitgegeven = (salonInst.laatsteFactuurnr || {})[jaar] || 0;
    const volgend = Math.max(hoogsteInLijst, laatsteUitgegeven) + 1;
    const label = `F${jaar}-${String(volgend).padStart(3, "0")}`;
    const bijgewerkt = { ...salonInst, laatsteFactuurnr: { ...(salonInst.laatsteFactuurnr || {}), [jaar]: volgend } };
    setSalonInst(bijgewerkt);
    await persist({ salonInst: bijgewerkt });
    return label;
  };

  const maakFactuur = async (item) => {
    const bestaand = (dbRef.current.facturen || []).find(f => f.inkomstId === item.id);
    if (bestaand) {
      downloadFactuur(bestaand);
      showToast(`Factuur ${bestaand.nr} bestond al`);
      return;
    }
    // Venster nu al openen (direct na de tik); na het opslaan en de PDF zou de telefoon het blokkeren
    const venster = window.open("", "_blank", "width=820,height=1000");
    if (venster) venster.document.write('<p style="font-family:sans-serif;padding:24px;color:#888">Factuur wordt gemaakt…</p>');
    const nr = await genereerFactuurNr();
    const s = salonInst;
    const verval = new Date(item.datum);
    verval.setDate(verval.getDate() + parseInt(s.betalingstermijn || 14));

    const factuurObj = {
      id: uid(), nr,
      datum: item.datum,
      vervalDatum: verval.toISOString().slice(0, 10),
      klant: item.klant || "",
      behandeling: item.behandeling || "",
      exclBtw: item.exclBtw || 0,
      btw: item.btw || 0,
      prijs: item.prijs || 0,
      betaalwijze: item.betaalwijze || "",
      status: (item.betaalwijze && item.betaalwijze !== "Overschrijving") ? "betaald" : "verzonden",
      inkomstId: item.id,
      nasPad: null,
      opmerkingen: "",
    };

    // Opslaan via dbRef (geen stale closure)
    const lijst1 = [...(dbRef.current.facturen || []), factuurObj];
    setFacturen(lijst1);
    await persist({ facturen: lijst1 });

    // HTML genereren en meteen tonen (de PDF op de NUC kan even duren)
    const html = genereerFactuurHtml(factuurObj, s);
    openHtmlVenster(html, { venster });
    showToast("✓ Factuur aangemaakt en opgeslagen");

    // NAS: HTML → PDF via Chrome/Edge op de NUC
    try {
      const { serverUrl, apiKey } = nucConfig || getNucConfig();
      if (serverUrl && apiKey) {
        const jaar = item.datum.slice(0, 4);
        const maand = item.datum.slice(5, 7);
        const bestandsnaam = `${nr}_${(item.klant||"factuur").replace(/[^a-zA-Z0-9]/g,"-")}.pdf`;
        const res = await fetch(`${serverUrl.replace(/\/$/, "")}/html-to-pdf`, {
          method: "POST",
          headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({ html, pad: `facturen/${jaar}/${maand}`, bestandsnaam }),
        });
        if (res.ok) {
          const data = await res.json();
          const lijst2 = (dbRef.current.facturen || []).map(x =>
            x.id === factuurObj.id ? { ...x, nasPad: data.pad } : x
          );
          setFacturen(lijst2);
          await persist({ facturen: lijst2 });
        }
      }
    } catch (e) { console.warn("NAS PDF factuur:", e); }
  };

  const maakVisitekaartje = () => {
    const s = salonInst;
    const logoHtml = s.logoBase64
      ? `<img src="${esc(s.logoBase64)}" style="max-height:100px;max-width:280px;object-fit:contain;" />`
      : `<div style="font-family:'Cormorant Garamond',serif;font-size:32px;font-weight:300;letter-spacing:3px;color:#2a1f1f">${esc(s.naam||"Gewoon bij Isolde")}</div>`;

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Visitekaartje</title><style>
    ${BRAND_CSS}
    body { background:#f5f0ee; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:20px; }
    .kaart { background:#fff; width:360px; border-radius:12px; overflow:hidden; box-shadow:0 20px 60px rgba(0,0,0,0.12); }
    .kaart-top { background:linear-gradient(135deg,#fdf8f7,#f5eeec); padding:36px 32px 28px; text-align:center; border-bottom:1px solid #e8d5d0; }
    .tagline { font-family:'Cormorant Garamond',serif; font-size:14px; font-style:italic; color:#c4938a; margin-top:8px; letter-spacing:1px; }
    .kaart-body { padding:24px 32px; }
    .info-rij { display:flex; align-items:center; gap:12px; padding:8px 0; border-bottom:1px solid #f5eeec; font-size:13px; color:#555; }
    .info-rij:last-child { border-bottom:none; }
    .info-icon { color:#c4938a; font-size:16px; width:20px; text-align:center; flex-shrink:0; }
    .kaart-bottom { background:linear-gradient(135deg,#2a1f1f,#3d2c2c); padding:16px 32px; text-align:center; }
    .kaart-bottom-tekst { font-family:'Cormorant Garamond',serif; font-size:12px; color:#c4938a; letter-spacing:2px; text-transform:uppercase; }
    .deel-btn { display:block; margin:20px auto 0; padding:10px 28px; background:linear-gradient(135deg,#c4938a,#a87a72); color:#fff; border:none; border-radius:20px; font-size:13px; cursor:pointer; font-family:'Montserrat',sans-serif; letter-spacing:0.5px; }
    @media print { body { background:#fff; } .deel-btn { display:none; } }
    </style></head><body>
    <div>
      <div class="kaart">
        <div class="kaart-top">
          ${logoHtml}
          ${s.tagline ? `<div class="tagline">${esc(s.tagline)}</div>` : ""}
        </div>
        <div class="kaart-body">
          ${s.adres ? `<div class="info-rij"><span class="info-icon">📍</span><span>${esc(s.adres)}, ${esc(s.postcode)} ${esc(s.stad)}</span></div>` : ""}
          ${s.telefoon ? `<div class="info-rij"><span class="info-icon">📞</span><span>${esc(s.telefoon)}</span></div>` : ""}
          ${s.email ? `<div class="info-rij"><span class="info-icon">✉️</span><span>${esc(s.email)}</span></div>` : ""}
          ${s.website ? `<div class="info-rij"><span class="info-icon">🌐</span><span>${esc(s.website)}</span></div>` : ""}
          ${s.instagram ? `<div class="info-rij"><span class="info-icon">📸</span><span>${esc(s.instagram)}</span></div>` : ""}
        </div>
        <div class="kaart-bottom">
          <div class="kaart-bottom-tekst">Nails & More</div>
        </div>
      </div>
      <button class="deel-btn" onclick="window.print()">🖨️ Afdrukken / Opslaan als PDF</button>
    </div>
    </body></html>`;
    openHtmlVenster(html, { breedte: 440, hoogte: 800 });
  };

  const updateNucConfig = async (config) => {
    setNucConfigState(config);
    setNucConfig(config); // ook lokaal opslaan als fallback
    await persist({ nucConfig: config });
    showToast("✓ NUC instellingen opgeslagen & gesynchroniseerd");
  };

  // ── Bestellijst handlers ─────────────────────────────────────────────────
  const addBestelling = async (data) => {
    const item = { id: uid(), ...data, besteld: false, aangemaakt: new Date().toISOString() };
    const updated = [...(dbRef.current.bestellijst || []), item];
    setBestellijst(updated);
    await persist({ bestellijst: updated });
    showToast("✓ Product toegevoegd");
  };

  const toggleBestelling = async (id) => {
    const now = new Date().toISOString();
    const updated = (dbRef.current.bestellijst || []).map(x =>
      x.id === id ? { ...x, besteld: !x.besteld, besteldOp: !x.besteld ? now : null } : x
    );
    setBestellijst(updated);
    await persist({ bestellijst: updated });
  };

  const deleteBestelling = async (id) => {
    const updated = (dbRef.current.bestellijst || []).filter(x => x.id !== id);
    setBestellijst(updated);
    await persist({ bestellijst: updated });
    showToast("Product verwijderd");
  };

  const editBestelling = async (id, data) => {
    const updated = (dbRef.current.bestellijst || []).map(x => x.id === id ? { ...x, ...data } : x);
    setBestellijst(updated);
    await persist({ bestellijst: updated });
    showToast("✓ Product bijgewerkt");
  };

  // ── Geblokkeerde dagen handlers ───────────────────────────────────────────
  const addBlok = async (item) => {
    const updated = [...(dbRef.current.geblokkeerd || []), item];
    setGeblokkeerd(updated);
    await persist({ geblokkeerd: updated });
    showToast("🔒 Dag(en) geblokkeerd");
  };

  const deleteBlok = async (id) => {
    const updated = (dbRef.current.geblokkeerd || []).filter(x => x.id !== id);
    setGeblokkeerd(updated);
    await persist({ geblokkeerd: updated });
    showToast("Blokkering verwijderd");
  };

  // ── Kilometer handlers ────────────────────────────────────────────────────
  const addRit = async (data) => {
    const item = { id: uid(), ...data };
    const updated = [...(dbRef.current.ritten || []), item];
    setRitten(updated);
    await persist({ ritten: updated });
    showToast("✓ Rit toegevoegd");
  };

  const deleteRit = async (id) => {
    const updated = (dbRef.current.ritten || []).filter(x => x.id !== id);
    setRitten(updated);
    await persist({ ritten: updated });
    showToast("Rit verwijderd");
  };

  const editRit = async (id, data) => {
    const updated = (dbRef.current.ritten || []).map(x => x.id === id ? { ...x, ...data } : x);
    setRitten(updated);
    await persist({ ritten: updated });
    showToast("✓ Rit bijgewerkt");
  };

  // ── Bank ──────────────────────────────────────────────────────────────────
  const updateBank = async ({ bankmutaties: bm, inkomsten: ink, uitgaven: uit, bankNamen: bn }) => {
    const upd = {};
    if (bn) { setBankNamen(bn); upd.bankNamen = bn; }
    if (bm) { setBankmutaties(bm); upd.bankmutaties = bm; }
    if (ink) { setInkomsten(ink); upd.inkomsten = ink; }
    if (uit) { setUitgaven(uit); upd.uitgaven = uit; }
    await persist(upd);
  };

  // ── Diplomas ──────────────────────────────────────────────────────────────
  const addDiploma = async (item) => {
    const updated = [...(dbRef.current.diplomas || []), item];
    setDiplomas(updated);
    await persist({ diplomas: updated });
    showToast("✓ Diploma opgeslagen");
  };

  const editDiploma = async (item) => {
    const updated = (dbRef.current.diplomas || []).map(x => x.id === item.id ? item : x);
    setDiplomas(updated);
    await persist({ diplomas: updated });
    showToast("✓ Diploma bijgewerkt");
  };

  const deleteDiploma = async (id) => {
    const updated = (dbRef.current.diplomas || []).filter(x => x.id !== id);
    setDiplomas(updated);
    await persist({ diplomas: updated });
    showToast("✓ Verwijderd");
  };

  // ── IB instellingen ───────────────────────────────────────────────────────
  const updateIbInst = async (inst) => {
    const bijgewerkt = { ...IB_DEFAULTS, ...inst };
    setIbInstState(bijgewerkt);
    await persist({ ibInst: bijgewerkt });
  };

  // ── Todo handlers ─────────────────────────────────────────────────────────
  const addTodo = async ({ tekst, prioriteit }) => {
    const item = { id: uid(), tekst, prioriteit, gedaan: false, aangemaakt: new Date().toISOString() };
    const updated = [...(dbRef.current.todos || []), item];
    setTodos(updated);
    await persist({ todos: updated });
    showToast("✓ Taak toegevoegd");
  };

  const toggleTodo = async (id) => {
    const now = new Date().toISOString();
    const updated = (dbRef.current.todos || []).map(t =>
      t.id === id ? { ...t, gedaan: !t.gedaan, afgerondOp: !t.gedaan ? now : null } : t
    );
    setTodos(updated);
    await persist({ todos: updated });
  };

  const deleteTodo = async (id) => {
    const updated = (dbRef.current.todos || []).filter(t => t.id !== id);
    setTodos(updated);
    await persist({ todos: updated });
    showToast("Taak verwijderd");
  };

  const editTodo = async (id, velden) => {
    const updated = (dbRef.current.todos || []).map(t => t.id === id ? { ...t, ...velden } : t);
    setTodos(updated);
    await persist({ todos: updated });
    showToast("✓ Taak bijgewerkt");
  };

  const voltooiAfspraak = async (afspraak) => {
    // Niet twee keer een inkomen maken bij een dubbele tik
    if ((dbRef.current.afspraken || []).find(a => a.id === afspraak.id)?.status === "voltooid") return;
    // Markeer als voltooid
    const bijgewerkt = { ...afspraak, status: "voltooid" };
    const updAfspraken = afspraken.map(a => a.id === afspraak.id ? bijgewerkt : a);
    setAfspraken(updAfspraken);
    // Maak direct een inkomen aan
    const prijs = parseFloat(afspraak.prijsIndicatie) || 0;
    const inkomen = { id: uid(), datum: afspraak.datum, behandeling: afspraak.behandeling || "Afspraak",
      klant: afspraak.klantNaam || "", betaalwijze: "", bonPad: "",
      prijs, btw: +(prijs / 1.21 * 0.21).toFixed(2), exclBtw: +(prijs / 1.21).toFixed(2) };
    const updInkomsten = [...inkomsten, inkomen];
    setInkomsten(updInkomsten);
    await persist({ afspraken: updAfspraken, inkomsten: updInkomsten });
    showToast("✅ Afspraak voltooid + inkomen aangemaakt");
  };

  // Wijzigingen ongedaan maken (uit de geschiedenis, of terug naar de stand van een back-up)
  const draaiTerug = async (wijzigingen, actie) => {
    const { updates, overgeslagen, gedaan } = terugdraaien(dbRef.current, wijzigingen);
    if (gedaan) {
      toonInScherm(updates);
      await persist(updates, { actie });
      showToast(`✓ ${gedaan === 1 ? "Teruggedraaid" : `${gedaan} wijzigingen teruggedraaid`}`);
    }
    return { gedaan, overgeslagen };
  };

  const restoreBackup = async (data) => {
    try {
      // De geschiedenis van nu bewaren (met het terugzetten als nieuwe stap), niet die uit de back-up
      const { geschiedenis: _oud, ...rest } = data;
      const stap = maakStap(dbRef.current, rest, { id: uid(), apparaat: apparaatNaam(), actie: "Back-up teruggezet" });
      const lijst = stap ? voegStapToe(dbRef.current.geschiedenis, stap) : (dbRef.current.geschiedenis || []);
      await saveAll({ ...dbRef.current, ...rest, geschiedenis: lijst }, { forceer: true });
    } catch {
      showToast("Terugzetten mislukt: kon niet opslaan", "error");
      return;
    }
    showToast("✓ Back-up teruggezet, de app wordt opnieuw geladen");
    setTimeout(() => window.location.reload(), 1200);
  };

  const TABS = [
    { id: "home",      icon: "🏠", label: "Home" },
    { id: "inkomsten", icon: "💰", label: "Inkomsten" },
    { id: "uitgaven",  icon: "🧾", label: "Uitgaven" },
    { id: "planning",  icon: "📅", label: "Planning" },
    { id: "relaties",  icon: "👥", label: "Relaties" },
    { id: "kleuren",   icon: "🎨", label: "Kleuren" },
    { id: "facturen",  icon: "🧾", label: "Facturen" },
    { id: "stempels",  icon: "💳", label: "Stempels" },
    { id: "todos",     icon: "✅", label: "Taken" },
    { id: "bestellen", icon: "🛒", label: "Bestellen" },
    { id: "kilometers", icon: "🚗", label: "Kilometers" },
    { id: "btw",       icon: "📊", label: "BTW" },
    { id: "bank",      icon: "🏦", label: "Bank" },
    { id: "diplomas",  icon: "🎓", label: "Diploma's" },
    { id: "meer",      icon: "⚙️", label: "Meer" },
  ];

  // Eigen indeling van de tabbladen (Meer → Tabbladen indelen). Home staat altijd voorop, Meer altijd achteraan.
  const tabVolgorde = salonInst.tabVolgorde || [];
  const tabVerborgen = salonInst.tabVerborgen || [];
  const indeelbareTabs = TABS.filter(t => t.id !== "home" && t.id !== "meer").sort((a, b) => {
    const ia = tabVolgorde.indexOf(a.id), ib = tabVolgorde.indexOf(b.id);
    return ((ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)) || (TABS.indexOf(a) - TABS.indexOf(b));
  });
  const zichtbareTabs = [TABS[0], ...indeelbareTabs.filter(t => !tabVerborgen.includes(t.id)), TABS[TABS.length - 1]];
  const updateTabIndeling = (volgorde, verborgen) =>
    updateSalonInst({ ...salonInst, tabVolgorde: volgorde, tabVerborgen: verborgen });

  // ── Responsive: JS-driven (no CSS classes, guaranteed to work) ──────────────
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  useEffect(() => {
    const handler = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, []);
  const isDesktop = windowWidth >= 768;
  const SIDEBAR_W = windowWidth >= 1200 ? 240 : 220;
  const CONTENT_PAD = windowWidth >= 1600 ? 80 : windowWidth >= 1200 ? 64 : 48;

  if (loading) return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column",
      alignItems: "center", justifyContent: "center",
      background: "linear-gradient(160deg,#0d0020,#1e0a3c,#2d1547)" }}>
      <div style={{ fontSize: 48, marginBottom: 12 }}>💅</div>
      <div style={{ fontSize: 18, fontWeight: 900, color: "#fff", marginBottom: 4 }}>Gewoon bij Isolde</div>
      <div style={{ color: C.muted, fontSize: 14 }}>Laden...</div>
    </div>
  );

  const pageProps = {
    home:      <Dashboard inkomsten={inkomsten} uitgaven={uitgaven} kleuren={kleuren} afspraken={afspraken} onNavigate={goToTab} />,
    inkomsten: <Inkomsten data={inkomsten} prijslijst={prijslijst} klanten={klanten} onAdd={addInkomst} onDelete={deleteItem} onEdit={editInkomst} onMaakFactuur={maakFactuur} onAddKlant={addKlant} />,
    uitgaven:  <Uitgaven data={uitgaven} leveranciers={leveranciers} onAdd={addUitgave} onDelete={deleteItem} onEdit={editUitgave} />,
    relaties:  <Relaties klanten={klanten} leveranciers={leveranciers} prijslijst={prijslijst}
                  onAddKlant={addKlant} onDeleteKlant={deleteKlant} onEditKlant={editKlant}
                  onAddLeverancier={addLeverancier} onDeleteLeverancier={deleteLeverancier}
                  onEditLeverancier={editLeverancierHandler}
                  inkomsten={inkomsten} afspraken={afspraken} facturen={facturen}
                  onStempel={geefStempel} />,
    planning:  <Planning afspraken={afspraken} klanten={klanten} prijslijst={prijslijst}
                  onAdd={addAfspraak} onDelete={deleteAfspraak} onEdit={editAfspraak}
                  onVoltooien={voltooiAfspraak} onAddKlant={addKlant}
                  inkomsten={inkomsten} facturen={facturen}
                  geblokkeerd={geblokkeerd} onAddBlok={addBlok} onDeleteBlok={deleteBlok} />,
    kleuren:   <KleurenArchief data={kleuren} onAdd={addKleur} onDelete={deleteItem} onEdit={editKleur} />,
    facturen:  <Facturen facturen={facturen} salonInst={salonInst}
                  onDelete={deleteFactuurHandler} onEdit={editFactuurHandler} onDownload={downloadFactuur} />,
    stempels:  <Stempelkaart klanten={klanten} onStempel={geefStempel} />,
    todos:     <TodoLijst todos={todos} onAdd={addTodo} onToggle={toggleTodo} onDelete={deleteTodo} onEdit={editTodo} />,
    bestellen: <Bestellijst items={bestellijst} onAdd={addBestelling} onToggle={toggleBestelling} onDelete={deleteBestelling} onEdit={editBestelling} />,
    kilometers: <KilometerRegistratie ritten={ritten} onAdd={addRit} onDelete={deleteRit} onEdit={editRit} />,
    btw:       <BTWOverzicht inkomsten={inkomsten} uitgaven={uitgaven} ibInst={ibInst} onUpdateIbInst={updateIbInst} ritten={ritten} />,
    bank:      <Bank bankmutaties={bankmutaties} inkomsten={inkomsten} uitgaven={uitgaven} bankNamen={bankNamen} onUpdate={updateBank} />,
    diplomas:  <Diplomas data={diplomas} onAdd={addDiploma} onEdit={editDiploma} onDelete={deleteDiploma} />,
    meer:      <Meer prijslijst={prijslijst} onUpdatePrijslijst={updatePrijslijst}
                  inkomsten={inkomsten} uitgaven={uitgaven} klanten={klanten}
                  leveranciers={leveranciers} kleuren={kleuren} ritten={ritten} facturen={facturen} syncStatus={syncStatus}
                  onRestoreBackup={restoreBackup}
                  geschiedenis={geschiedenis} onTerugdraaien={draaiTerug} huidigeData={() => dbRef.current}
                  nucConfig={nucConfig} onUpdateNucConfig={updateNucConfig}
                  salonInst={salonInst} onUpdateSalonInst={updateSalonInst}
                  onMaakVisitekaartje={maakVisitekaartje}
                  bankmutaties={bankmutaties} email={email} onUitloggen={onUitloggen}
                  indeelbareTabs={indeelbareTabs} tabVerborgen={tabVerborgen}
                  onUpdateTabIndeling={updateTabIndeling} onNavigate={goToTab} />,
  };

  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(160deg,#0d0020,#1e0a3c,#2d1547)", fontFamily: "'Nunito', sans-serif" }}>
      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: translateX(-50%) translateY(8px); } to { opacity: 1; transform: translateX(-50%) translateY(0); } }
        @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
        * { -webkit-tap-highlight-color: transparent; box-sizing: border-box; }
        ::-webkit-scrollbar { width: 4px; height: 0; }
        ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.15); border-radius: 4px; }
        input[type=number]::-webkit-outer-spin-button,
        input[type=number]::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        input[type=number] { -moz-appearance: textfield; }
        @media print {
          body * { visibility: hidden !important; }
          #print-planning, #print-planning * { visibility: visible !important; }
          #print-planning { position: fixed; inset: 0; padding: 20px; background: #fff; }
        }
      `}</style>

      {isDesktop ? (
        /* ── DESKTOP / TABLET ── */
        <div style={{ display: "flex", minHeight: "100vh" }}>
          {/* Zijbalk */}
          <div style={{
            width: SIDEBAR_W, flexShrink: 0, minHeight: "100vh",
            background: "rgba(8,0,22,0.98)", borderRight: "1px solid rgba(255,255,255,0.07)",
            position: "fixed", left: 0, top: 0, bottom: 0, zIndex: 40,
            display: "flex", flexDirection: "column",
          }}>
            <div style={{ padding: "28px 24px 20px", borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
              <div style={{ fontSize: 28, marginBottom: 8 }}>💅</div>
              <div style={{ fontSize: 16, fontWeight: 900, color: "#fff", lineHeight: 1.2 }}>Gewoon bij Isolde</div>
              <div style={{ fontSize: 11, color: "#c084fc", marginTop: 3 }}>Boekhouding</div>
            </div>
            <nav style={{ flex: 1, padding: "16px 12px", overflowY: "auto" }}>
              {zichtbareTabs.map(t => (
                <button key={t.id} onClick={() => goToTab(t.id)} style={{
                  width: "100%", display: "flex", alignItems: "center", gap: 12,
                  padding: "11px 14px", borderRadius: 12, marginBottom: 4,
                  background: tab === t.id ? "linear-gradient(135deg,rgba(232,121,249,0.15),rgba(168,85,247,0.15))" : "transparent",
                  border: tab === t.id ? "1px solid rgba(232,121,249,0.2)" : "1px solid transparent",
                  cursor: "pointer", fontFamily: "inherit", textAlign: "left", transition: "all 0.15s",
                }}>
                  <span style={{ fontSize: 20, lineHeight: 1, filter: tab === t.id ? "none" : "grayscale(1) opacity(0.4)" }}>{t.icon}</span>
                  <span style={{ fontSize: 14, fontWeight: tab === t.id ? 800 : 600,
                    color: tab === t.id ? "#fff" : "rgba(255,255,255,0.45)" }}>{t.label}</span>
                  {tab === t.id && <div style={{ marginLeft: "auto", width: 6, height: 6, borderRadius: "50%", background: C.pink }} />}
                </button>
              ))}
            </nav>
            <div style={{ padding: "16px 24px", borderTop: "1px solid rgba(255,255,255,0.07)" }}>
              <SyncDot status={syncStatus} />
            </div>
          </div>

          {/* Hoofdinhoud */}
          <div style={{ marginLeft: SIDEBAR_W, flex: 1, padding: `40px ${CONTENT_PAD}px`, minHeight: "100vh", overflowX: "hidden" }}>
            <div style={{ marginBottom: 32, paddingBottom: 24, borderBottom: "1px solid rgba(255,255,255,0.07)",
              display: "flex", alignItems: "center" }}>
              <div style={{ fontSize: 26, fontWeight: 900, color: "#fff" }}>
                {TABS.find(t => t.id === tab)?.icon} {TABS.find(t => t.id === tab)?.label}
              </div>
            </div>
            {pageProps[tab]}
          </div>
        </div>

      ) : (
        /* ── MOBIEL ── */
        <div style={{ display: "flex", flexDirection: "column", minHeight: "100vh" }}>
          <div style={{
            position: "sticky", top: 0, zIndex: 50,
            background: "rgba(13,0,32,0.92)", backdropFilter: "blur(20px)",
            borderBottom: "1px solid rgba(255,255,255,0.06)",
            padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between",
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ fontSize: 20 }}>💅</div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 900, color: "#fff", lineHeight: 1.1 }}>Gewoon bij Isolde</div>
                <div style={{ fontSize: 10, color: "#c084fc" }}>Boekhouding</div>
              </div>
            </div>
            <SyncDot status={syncStatus} />
          </div>
          <div style={{ padding: "20px 16px", paddingBottom: "calc(80px + env(safe-area-inset-bottom, 0px))", flex: 1 }}>
            {pageProps[tab]}
          </div>
          <div style={{
            position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 50,
            background: "rgba(13,0,32,0.96)", backdropFilter: "blur(24px)",
            borderTop: "1px solid rgba(255,255,255,0.07)",
            display: "flex", paddingBottom: "env(safe-area-inset-bottom, 0px)",
            overflowX: "auto", scrollbarWidth: "none",
          }}>
            {zichtbareTabs.map(t => (
              <button key={t.id} onClick={() => goToTab(t.id)} style={{
                flex: "0 0 auto", minWidth: 62, background: "none", border: "none", cursor: "pointer",
                display: "flex", flexDirection: "column", alignItems: "center", gap: 2,
                padding: "10px 0 8px", fontFamily: "inherit",
              }}>
                <div style={{ fontSize: 18, lineHeight: 1, filter: tab === t.id ? "none" : "grayscale(1) opacity(0.35)" }}>{t.icon}</div>
                <div style={{ fontSize: 9, fontWeight: tab === t.id ? 800 : 500, color: tab === t.id ? C.pink : "rgba(255,255,255,0.3)" }}>{t.label}</div>
                {tab === t.id && <div style={{ width: 3, height: 3, borderRadius: "50%", background: C.pink, marginTop: 1 }} />}
              </button>
            ))}
          </div>
        </div>
      )}

      <Toast msg={toast.msg} type={toast.type} />
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// INLOGGEN
// ════════════════════════════════════════════════════════════════════════════
function Login() {
  const [email, setEmail] = useState("");
  const [wachtwoord, setWachtwoord] = useState("");
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState("");

  const inloggen = async (e) => {
    e.preventDefault();
    setBezig(true);
    setFout("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: wachtwoord });
    if (error) {
      setFout(/invalid|credentials/i.test(error.message)
        ? "E-mailadres of wachtwoord klopt niet."
        : "Inloggen lukt nu niet. Controleer je verbinding en probeer het opnieuw.");
    }
    setBezig(false);
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center",
      justifyContent: "center", padding: 20, fontFamily: "'Nunito', sans-serif",
      background: "linear-gradient(160deg,#0d0020,#1e0a3c,#2d1547)" }}>
      <div style={{ fontSize: 48, marginBottom: 8 }}>💅</div>
      <div style={{ fontSize: 20, fontWeight: 900, color: "#fff", marginBottom: 4 }}>Gewoon bij Isolde</div>
      <div style={{ fontSize: 13, color: C.muted, marginBottom: 24 }}>Log in om verder te gaan</div>
      <form onSubmit={inloggen} style={{ width: "100%", maxWidth: 360 }}>
        <Card>
          <Field label="E-mailadres">
            <input type="email" value={email} onChange={e => setEmail(e.target.value)}
              autoComplete="username" required style={inputStyle} />
          </Field>
          <Field label="Wachtwoord">
            <input type="password" value={wachtwoord} onChange={e => setWachtwoord(e.target.value)}
              autoComplete="current-password" required style={inputStyle} />
          </Field>
          {fout && <div style={{ fontSize: 13, color: C.red, marginBottom: 12 }}>{fout}</div>}
          <button type="submit" disabled={bezig || !email || !wachtwoord} style={{
            width: "100%", padding: 14, border: "none", borderRadius: 12, cursor: "pointer",
            fontFamily: "inherit", fontSize: 15, fontWeight: 800, color: "#fff",
            background: `linear-gradient(135deg,${C.pink},${C.purple})`,
            opacity: bezig || !email || !wachtwoord ? 0.5 : 1 }}>
            {bezig ? "Bezig..." : "Inloggen"}
          </button>
        </Card>
      </form>
    </div>
  );
}

// Vangnet: een fout in één scherm mag niet de hele app wit laten worden
class FoutScherm extends Component {
  constructor(props) { super(props); this.state = { fout: null }; }
  static getDerivedStateFromError(fout) { return { fout }; }
  componentDidCatch(fout, info) { console.error("Fout in de app:", fout, info?.componentStack); }
  render() {
    if (!this.state.fout) return this.props.children;
    return (
      <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        padding: 24, textAlign: "center", fontFamily: "'Nunito', sans-serif", color: "#fff",
        background: "linear-gradient(160deg,#0d0020,#1e0a3c,#2d1547)" }}>
        <div style={{ fontSize: 44, marginBottom: 10 }}>😕</div>
        <div style={{ fontSize: 18, fontWeight: 900, marginBottom: 6 }}>Er ging iets mis</div>
        <div style={{ fontSize: 13, color: C.muted, maxWidth: 340, marginBottom: 18, lineHeight: 1.6 }}>
          Je gegevens zijn veilig opgeslagen. Laad de app opnieuw. Gebeurt dit vaker, geef dan deze melding door:
          <br /><span style={{ color: C.label }}>{String(this.state.fout?.message || this.state.fout)}</span>
        </div>
        <button onClick={() => window.location.reload()} style={{ padding: "12px 26px", borderRadius: 12, border: "none",
          cursor: "pointer", fontFamily: "inherit", fontSize: 15, fontWeight: 800, color: "#fff",
          background: `linear-gradient(135deg,${C.pink},${C.purple})` }}>Opnieuw laden</button>
      </div>
    );
  }
}

export default function App() {
  const [sessie, setSessie] = useState(undefined);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSessie(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSessie(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const uitloggen = async () => {
    try { localStorage.removeItem("nagelsalon_backup"); localStorage.removeItem("nuc_config"); } catch {}
    await supabase.auth.signOut();
  };

  if (sessie === undefined) return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center",
      background: "linear-gradient(160deg,#0d0020,#1e0a3c,#2d1547)", fontSize: 48 }}>💅</div>
  );
  if (!sessie) return <Login />;
  return <FoutScherm><Boekhouding email={sessie.user.email} onUitloggen={uitloggen} /></FoutScherm>;
}
