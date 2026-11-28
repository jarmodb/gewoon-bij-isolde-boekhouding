// Laden en opslaan van de hele boekhouding (één rij in Supabase), met bescherming tegen
// "laatste schrijver wint": een apparaat dat oude gegevens heeft (bijv. een telefoon die uren
// op de achtergrond stond) mag niet alles overschrijven wat intussen elders is ingevoerd.
//
// Werkwijze: we onthouden de versie (updated_at) die we het laatst van de server kregen.
// Vóór elke opslag kijken we of de server nog op die versie staat. Zo niet, dan weigeren we
// (fout met .conflict = true) en moet de app eerst de nieuwe gegevens ophalen.
// Opslagen van dit apparaat lopen achter elkaar (wachtrij), zodat ze elkaar niet in de weg zitten.

const TABLE = "boekhouding";
const ROW_ID = 1;

const tijd = (v) => (v ? new Date(v).getTime() : null);

export function maakOpslag(client, lokaal) {
  let bekendeVersie;          // undefined = nog niet geladen, null = rij had geen versie
  let geladenVanServer = false;
  let wachtrij = Promise.resolve();

  // Met { alleenServer: true } geeft een mislukte poging null terug en blijft alles zoals het was
  // (voor het verversen op de achtergrond, zodat een tijdelijk wegvallende verbinding niets verandert).
  async function loadAll({ alleenServer = false } = {}) {
    let antwoord;
    try {
      antwoord = await client.from(TABLE).select("data, updated_at").eq("id", ROW_ID).maybeSingle();
    } catch (e) {
      antwoord = { error: e };
    }
    const { data, error } = antwoord;

    // Geen rij terug (bijv. sessie verlopen: dan verbergt de beveiliging de rij) telt ook als mislukt,
    // anders zou de app met een lege boekhouding verder kunnen en die later opslaan.
    if (error || !data) {
      console.error("Supabase laden mislukt:", error || "geen gegevens ontvangen (niet ingelogd?)");
      if (alleenServer) return null;
      geladenVanServer = false;
      return lokaal.lees();
    }

    geladenVanServer = true;
    bekendeVersie = data.updated_at ?? null;
    const result = data.data || {};
    lokaal.schrijf(result);
    return result;
  }

  async function slaOp(appData, forceer) {
    if (!forceer) {
      if (!geladenVanServer) {
        throw Object.assign(new Error("De gegevens zijn niet van de server geladen"), { conflict: true });
      }
      const { data, error } = await client
        .from(TABLE).select("updated_at").eq("id", ROW_ID).maybeSingle();
      if (error) throw error;
      if (!data || tijd(data.updated_at ?? null) !== tijd(bekendeVersie)) {
        throw Object.assign(new Error("Op een ander apparaat is intussen iets gewijzigd"), { conflict: true });
      }
    }

    lokaal.schrijf(appData);
    const { data, error } = await client
      .from(TABLE)
      .upsert({ id: ROW_ID, data: appData, updated_at: new Date().toISOString() })
      .select("updated_at")
      .maybeSingle();
    if (error) {
      console.error("Supabase opslaan mislukt:", error);
      throw error;
    }
    bekendeVersie = data?.updated_at ?? null;
    geladenVanServer = true;
  }

  // Opties: { forceer: true } slaat de versiecontrole over (alleen voor back-up terugzetten).
  // `appData` mag ook een functie zijn die pas bij de beurt in de wachtrij de actuele gegevens geeft.
  function saveAll(appData, { forceer = false } = {}) {
    const beurt = wachtrij.then(() => slaOp(typeof appData === "function" ? appData() : appData, forceer));
    wachtrij = beurt.catch(() => {});
    return beurt;
  }

  // Versie van een wijziging die via Realtime binnenkwam
  function zetBekendeVersie(versie) {
    if (versie) bekendeVersie = versie;
  }

  return { loadAll, saveAll, zetBekendeVersie };
}
