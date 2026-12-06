// Wijzigingsgeschiedenis: bij elke opslag wordt vastgelegd wat er veranderde (vóór en na per item),
// zodat je later kunt zien wat er gebeurd is en een vergissing kunt terugdraaien.
// De geschiedenis staat in de boekhouding zelf (veld "geschiedenis") en wordt beperkt in omvang.

export const MAX_ITEMS = 400;           // zoveel wijzigingen bewaren
export const MAX_DAGEN = 90;            // en niet ouder dan dit
const MAX_PER_STAP = 150;               // grotere bulk-wijzigingen alleen samengevat
const MAX_WAARDE = 20000;               // tekens; grotere losse waarden (bijv. hele prijslijst) niet bewaren

export const NIET_BIJHOUDEN = new Set(["geschiedenis"]);

export const ONDERDEEL = {
  inkomsten: "Inkomsten", uitgaven: "Uitgaven", klanten: "Klanten", leveranciers: "Leveranciers",
  prijslijst: "Prijslijst", kleuren: "Kleuren", afspraken: "Afspraken", nucConfig: "Server-instellingen",
  salonInst: "Salongegevens", facturen: "Facturen", todos: "Taken", bestellijst: "Bestellijst",
  geblokkeerd: "Geblokkeerde tijden", ritten: "Ritten", diplomas: "Diploma's", bankmutaties: "Bank",
  ibInst: "Inkomstenbelasting-instellingen", bankNamen: "Bekende betalers",
};

const gelijk = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isLijstMetIds = (l) => Array.isArray(l) && l.every(x => x && typeof x === "object" && x.id != null);
const klein = (w) => { try { return JSON.stringify(w ?? null).length <= MAX_WAARDE; } catch { return false; } };

// Verschil tussen twee standen van één onderdeel, als lijst wijzigingen
export function verschillen(sleutel, voor, na) {
  if (gelijk(voor, na)) return [];
  if ((voor === undefined || isLijstMetIds(voor)) && isLijstMetIds(na)) {
    const oud = new Map((voor || []).map(x => [x.id, x]));
    const nieuw = new Map(na.map(x => [x.id, x]));
    const uit = [];
    for (const x of na) {
      if (!oud.has(x.id)) uit.push({ sleutel, soort: "toegevoegd", id: x.id, na: x });
      else if (!gelijk(oud.get(x.id), x)) uit.push({ sleutel, soort: "gewijzigd", id: x.id, voor: oud.get(x.id), na: x });
    }
    for (const x of voor || []) if (!nieuw.has(x.id)) uit.push({ sleutel, soort: "verwijderd", id: x.id, voor: x });
    return uit;
  }
  return [{ sleutel, soort: "gewijzigd", geheel: true,
    ...(klein(voor) ? { voor } : { teGroot: true }), ...(klein(na) ? { na } : { teGroot: true }) }];
}

// Eén geschiedenis-stap voor een opslag (null als er niets veranderde)
export function maakStap(oud, updates, { id, tijd = new Date().toISOString(), apparaat = "", actie = "" } = {}) {
  let wijzigingen = [];
  for (const sleutel of Object.keys(updates || {})) {
    if (NIET_BIJHOUDEN.has(sleutel)) continue;
    wijzigingen.push(...verschillen(sleutel, (oud || {})[sleutel], updates[sleutel]));
  }
  if (!wijzigingen.length) return null;
  const aantal = wijzigingen.length;
  const samenvatting = {};
  for (const w of wijzigingen) {
    const k = `${w.sleutel}|${w.soort}`;
    samenvatting[k] = (samenvatting[k] || 0) + 1;
  }
  if (aantal > MAX_PER_STAP) wijzigingen = []; // te groot om te bewaren; alleen de telling blijft
  return { id, tijd, apparaat, ...(actie ? { actie } : {}), aantal, samenvatting, wijzigingen };
}

// Nieuwe geschiedenislijst: stap erbij, oude en overtollige stappen eraf
export function voegStapToe(lijst, stap, nu = Date.now()) {
  const grens = nu - MAX_DAGEN * 86400000;
  const l = [...(Array.isArray(lijst) ? lijst : []), stap]
    .filter(s => s && new Date(s.tijd).getTime() >= grens);
  l.sort((a, b) => String(a.tijd).localeCompare(String(b.tijd)));
  return l.slice(-MAX_ITEMS);
}

// Terugdraaien: welke updates zijn nodig om deze wijzigingen ongedaan te maken?
// Items die sindsdien opnieuw veranderd zijn, worden niet aangeraakt (die komen in `overgeslagen`).
export function terugdraaien(db, wijzigingen) {
  const updates = {};
  const overgeslagen = [];
  let gedaan = 0;
  const huidig = (k) => (k in updates ? updates[k] : db[k]);
  for (const w of wijzigingen || []) {
    if (w.geheel) {
      if (w.teGroot) { overgeslagen.push({ w, reden: "te groot om te bewaren" }); continue; }
      if (!gelijk(huidig(w.sleutel), w.na)) { overgeslagen.push({ w, reden: "sindsdien opnieuw gewijzigd" }); continue; }
      updates[w.sleutel] = w.voor;
      gedaan++;
      continue;
    }
    const lijst = Array.isArray(huidig(w.sleutel)) ? huidig(w.sleutel) : [];
    const nu = lijst.find(x => x.id === w.id);
    if (w.soort === "toegevoegd") {
      if (!nu) { overgeslagen.push({ w, reden: "al verwijderd" }); continue; }
      if (!gelijk(nu, w.na)) { overgeslagen.push({ w, reden: "sindsdien opnieuw gewijzigd" }); continue; }
      updates[w.sleutel] = lijst.filter(x => x.id !== w.id);
    } else if (w.soort === "gewijzigd") {
      if (!nu) { overgeslagen.push({ w, reden: "inmiddels verwijderd" }); continue; }
      if (!gelijk(nu, w.na)) { overgeslagen.push({ w, reden: "sindsdien opnieuw gewijzigd" }); continue; }
      updates[w.sleutel] = lijst.map(x => (x.id === w.id ? w.voor : x));
    } else if (w.soort === "verwijderd") {
      if (nu) { overgeslagen.push({ w, reden: "staat er al weer" }); continue; }
      updates[w.sleutel] = [...lijst, w.voor];
    }
    gedaan++;
  }
  return { updates, overgeslagen, gedaan };
}

// ── Leesbare teksten ────────────────────────────────────────────────────────
const euro = (n) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(parseFloat(n) || 0);
const datum = (d) => {
  if (!d || !/^\d{4}-\d{2}-\d{2}/.test(d)) return d || "";
  return new Date(d.slice(0, 10) + "T00:00:00").toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
};
const delen = (...x) => x.filter(v => v !== undefined && v !== null && String(v).trim() !== "").join(" · ");

export function beschrijfItem(sleutel, x) {
  if (!x || typeof x !== "object") return ONDERDEEL[sleutel] || sleutel;
  switch (sleutel) {
    case "inkomsten": return delen(datum(x.datum), x.behandeling, x.klant, x.prijs != null && euro(x.prijs));
    case "uitgaven": return delen(datum(x.datum), x.leverancier || x.omschrijving, x.leverancier && x.omschrijving, x.bedragIncl != null && euro(x.bedragIncl));
    case "bankmutaties": return delen(datum(x.datum), (x.isBij ? "+" : "−") + euro(x.bedrag), x.naam, x.omschrijving);
    case "afspraken": return delen(datum(x.datum), x.tijdstip, x.klantNaam, x.behandeling);
    case "facturen": return delen(x.nr && `factuur ${x.nr}`, datum(x.datum), typeof x.klant === "string" ? x.klant : x.klant?.naam, x.prijs != null && euro(x.prijs));
    case "ritten": return delen(datum(x.datum), x.omschrijving || [x.van, x.naar].filter(Boolean).join(" → "), x.km && `${x.km} km`);
    case "klanten": return delen([x.voornaam, x.achternaam].filter(Boolean).join(" "), x.telefoon) || `#${x.id}`;
    case "leveranciers": return x.bedrijf || `#${x.id}`;
    case "bankNamen": return `${x.betaler} → ${(x.namen || []).join(", ")}`;
    case "kleuren": return delen(x.merk, x.kleurnaam, x.kleurnummer) || `#${x.id}`;
    default: return x.naam || x.omschrijving || x.titel || x.tekst || x.behandeling || x.merk || `#${x.id}`;
  }
}

const VELDNAAM = {
  datum: "datum", behandeling: "behandeling", klant: "klant", prijs: "prijs", btw: "btw", exclBtw: "excl. btw",
  betaalwijze: "betaalwijze", categorie: "categorie", omschrijving: "omschrijving", leverancier: "leverancier",
  bedragIncl: "bedrag incl.", bedragExcl: "bedrag excl.", btwTarief: "btw-tarief", btwVerlegd: "btw verlegd",
  bestemming: "ingedeeld als", koppelId: "koppeling", naam: "naam", tijdstip: "tijd", notities: "notities",
  telefoon: "telefoon", email: "e-mail", bonPad: "bon", bankVerifieerd: "bank gecontroleerd", bankNegeren: "niet via Knab",
  klantNaam: "klant", status: "status", voornaam: "voornaam", achternaam: "achternaam", bedrijf: "bedrijf",
  duurMinuten: "duur (min)", prijsIndicatie: "prijsindicatie",
};
const BEDRAG_VELDEN = new Set(["prijs", "btw", "exclBtw", "bedragIncl", "bedragExcl", "bedrag", "btwVerlegdBedrag", "prijsIndicatie"]);
const NIET_TONEN = new Set(["id", "bankDatum", "bankOmschrijving", "bankBedrag", "bankMutatieId", "key", "autoBank"]);

const toonWaarde = (w) => {
  if (w === undefined || w === null || w === "") return "(leeg)";
  if (typeof w === "boolean") return w ? "ja" : "nee";
  if (typeof w === "object") { const s = JSON.stringify(w); return s.length > 40 ? s.slice(0, 40) + "…" : s; }
  const s = String(w);
  return s.length > 60 ? s.slice(0, 60) + "…" : s;
};

// Welke velden veranderden: [{ veld, voor, na }]
export function veldVerschillen(voor, na) {
  if (!voor || !na || typeof voor !== "object" || typeof na !== "object" || Array.isArray(voor) || Array.isArray(na)) return [];
  const velden = [...new Set([...Object.keys(voor), ...Object.keys(na)])];
  const leeg = (w) => w === undefined || w === null || w === "" || w === false;
  const verlegd = voor.btwVerlegd || na.btwVerlegd;
  return velden
    .filter(v => !NIET_TONEN.has(v) && !gelijk(voor[v], na[v]) && !(leeg(voor[v]) && leeg(na[v])))
    .filter(v => verlegd || !/^btwVerlegd./.test(v))
    .map(v => {
      const toon = (w) => (BEDRAG_VELDEN.has(v) && w !== "" && w != null && !isNaN(parseFloat(w)) ? euro(w) : toonWaarde(w));
      return { veld: VELDNAAM[v] || v, voor: toon(voor[v]), na: toon(na[v]) };
    });
}

export function apparaatNaam() {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (/iPhone|Android.*Mobile|Mobile/i.test(ua)) return "telefoon";
  return "computer";
}
