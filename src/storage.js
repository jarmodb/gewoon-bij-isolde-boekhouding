// v3.0
import { createClient } from "@supabase/supabase-js";
import { maakOpslag } from "./opslag-kern.js";

const SUPABASE_URL = "https://djueprzazwzwskdrqtgm.supabase.co";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRqdWVwcnphend6d3NrZHJxdGdtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAzMzM3OTcsImV4cCI6MjA5NTkwOTc5N30.GvjNwW0yMQhGwaqdyeiLqlElhPQk3JMo0eix4Cd0nQw";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const lokaal = {
  lees: () => { try { return JSON.parse(localStorage.getItem("nagelsalon_backup") || "{}"); } catch { return {}; } },
  schrijf: (data) => { try { localStorage.setItem("nagelsalon_backup", JSON.stringify(data)); } catch {} },
};

export const { loadAll, saveAll, zetBekendeVersie } = maakOpslag(supabase, lokaal);

// Realtime-abonnement — callback(newData, versie) bij een wijziging door een ander apparaat.
// Geeft een unsubscribe-functie terug.
export function subscribeToChanges(callback) {
  const channel = supabase
    .channel("boekhouding_realtime")
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "boekhouding", filter: "id=eq.1" },
      (payload) => callback(payload.new?.data ?? {}, payload.new?.updated_at ?? null)
    )
    .subscribe();

  return () => supabase.removeChannel(channel);
}
