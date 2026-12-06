// Namen bij het koppelen van bankmutaties.
// Wie er op het bankafschrift staat klopt vaak niet met de naam van de klant (partner betaalt, meisjesnaam,
// gezamenlijke rekening...). Daarom onthoudt de app bij elke handmatige koppeling welke betaler bij welke
// klant (of leverancier) hoort, en gebruikt dat bij de volgende import.

const KLEINE_WOORDEN = new Set([
  "mw", "mevr", "mevrouw", "hr", "dhr", "heer", "de", "van", "der", "den", "het", "ter", "ten", "te", "en", "in",
  "bv", "vof", "sp", "via", "order", "nagels",
]);

export const normaliseer = (s) => String(s || "")
  .toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();

// Wie betaalde / ontving er echt?
// Knab-betaalverzoek (iDEAL/Wero): tegenrekening heet "KNAB", de betaler staat in de omschrijving
// ("Nagels 04/12 van Mw YP Schoop"). Betalingen via Mollie e.d.: "De Nagelgarage via Stichting Mollie Payments".
export function betalerVan(m) {
  const naam = String(m?.naam || "").trim();
  const oms = String(m?.omschrijving || "").trim();
  if (/^knab$/i.test(naam)) {
    const x = /\bvan\s+(.+)$/i.exec(oms);
    if (x) return x[1].trim();
  }
  return naam.replace(/\s+via\s+.*$/i, "").trim() || oms;
}

const woorden = (s) => normaliseer(s).split(" ").filter(w => w.length >= 3 && !KLEINE_WOORDEN.has(w));

// Lijken twee namen op elkaar? (een achternaam of voornaam gemeen, initialen en tussenvoegsels tellen niet)
export function naamLijkt(a, b) {
  const wa = new Set(woorden(a));
  return wa.size > 0 && woorden(b).some(w => wa.has(w));
}

const soortVan = (m) => (m?.isBij ? "inkomst" : "uitgave");

// Namen die eerder aan deze betaler gekoppeld zijn (nieuwste eerst)
export function bekendeNamen(bankNamen, m) {
  const sleutel = normaliseer(betalerVan(m));
  if (!sleutel) return [];
  const r = (bankNamen || []).find(x => x.sleutel === sleutel && x.soort === soortVan(m));
  return r ? r.namen || [] : [];
}

// Hoe goed past de naam van een boeking bij deze mutatie? 2 = eerder zo gekoppeld, 1 = naam lijkt, 0 = niet
export function naamScore(bankNamen, m, naamBoeking) {
  const n = normaliseer(naamBoeking);
  if (!n) return 0;
  if (bekendeNamen(bankNamen, m).some(x => normaliseer(x) === n)) return 2;
  return naamLijkt(betalerVan(m), naamBoeking) ? 1 : 0;
}

// Onthoud dat deze betaler bij deze naam hoort. Geeft de nieuwe lijst, of null als er niets verandert.
export function onthoud(bankNamen, m, naamBoeking, maakId) {
  const naam = String(naamBoeking || "").trim();
  const betaler = betalerVan(m);
  const sleutel = normaliseer(betaler);
  if (!naam || !sleutel) return null;
  const lijst = bankNamen || [];
  const soort = soortVan(m);
  const oud = lijst.find(x => x.sleutel === sleutel && x.soort === soort);
  if (oud) {
    if (normaliseer(oud.namen?.[0]) === normaliseer(naam)) return null;
    const namen = [naam, ...(oud.namen || []).filter(x => normaliseer(x) !== normaliseer(naam))].slice(0, 5);
    return lijst.map(x => (x === oud ? { ...x, betaler, namen } : x));
  }
  return [...lijst, { id: maakId(), sleutel, betaler, soort, namen: [naam] }];
}

// "zelfde dag" / "3 dagen eerder" / "1 dag later" (boeking t.o.v. bankdatum)
export function dagenVerschil(boekingDatum, bankDatum) {
  const d = Math.round((new Date(boekingDatum + "T00:00:00") - new Date(bankDatum + "T00:00:00")) / 86400000);
  if (!isFinite(d)) return "";
  if (d === 0) return "zelfde dag";
  const n = Math.abs(d);
  return `${n} ${n === 1 ? "dag" : "dagen"} ${d < 0 ? "eerder" : "later"}`;
}
