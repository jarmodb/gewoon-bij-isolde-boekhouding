# Gewoon bij Isolde — Upload server

Draait op de NUC, bereikbaar via Tailscale Funnel.

## Snelle installatie (aanbevolen): IsoldeServer.exe

De server is één programma, `IsoldeServer.exe`. Op de NUC is geen Node.js, npm of PM2 nodig.

**Bouwen** (op de computer waar je aan de code werkt, eenmalig per wijziging):
dubbelklik `bouw-exe.bat`. Het resultaat staat in `dist\IsoldeServer.exe` (~90 MB, staat niet in git).

**Installeren op de NUC:** zet `IsoldeServer.exe`, `installeer-nuc.bat` en `installeer-nuc.ps1`
in één map en dubbelklik `installeer-nuc.bat`. Het script installeert Tailscale, zet de server in
`C:\IsoldeServer`, vraagt om de sleutels, laat de server starten bij inloggen en zet Tailscale Funnel aan.

**Bijwerken naar een nieuwe versie:** draai `installeer-nuc.bat` opnieuw met de nieuwe exe ernaast.
De `.env` en het logboek blijven staan.

Wat de exe zelf doet:
- schrijft een logboek naar `IsoldeServer.log` naast de exe (max ~2 MB, daarna `.log.old`)
- maakt elke nacht om 00:00 een back-up (en haalt die in bij opstarten als er vandaag nog geen is)
- maakt facturen als PDF met Chrome of Edge (Edge zit standaard in Windows)
- laat een icoon in de taakbalk zien: **groen** = alles goed, **oranje** = draait maar er is iets aan de
  hand (bijv. back-up te oud), **rood** = server draait niet of uploadmap/NAS niet bereikbaar.
  Rechtermuisknop: health-pagina, logbestand, bonnenmap, server starten of afsluiten.
  Staat het icoon in het ^-menu? Sleep het naar de taakbalk.
- `IsoldeServer.exe --backup` maakt één back-up (de uitkomst staat in het logboek)

## Monitoring (network monitor / Home Assistant)

`GET /health` vereist geen sleutel en geeft JSON:

```json
{"status":"ok","versie":"2.0.0","uptimeSeconden":1234,"uploadMapBereikbaar":true,
 "laatsteBackup":"2026-11-05T00:00:07.000Z","meldingen":[]}
```

| status | HTTP | betekenis |
|---|---|---|
| `ok` | 200 | alles in orde |
| `waarschuwing` | 200 | draait, maar er staat een melding in `meldingen` (back-up > 36 uur oud of mislukt) |
| `fout` | 503 | uploadmap/NAS niet bereikbaar, uploaden werkt niet |

Een monitor die alleen op HTTP-code let, ziet alleen `fout`. Gebruik een keyword-check op `"status":"ok"`
om ook waarschuwingen te melden. Monitor het **publieke** Funnel-adres vanaf een computer die niet in het
Tailscale-netwerk zit: zo zie je ook als alleen de Funnel stuk is.

## Handmatig draaien of ontwikkelen (met Node)

`npm install` en dan `node server.js` (voeg `--tray` toe voor het taakbalkicoon).

## Eerste keer instellen (handmatig, oude manier met Node en PM2)

### 1. Node.js installeren op de NUC
Download en installeer Node.js van https://nodejs.org (LTS versie)

### 2. Server installeren
Open PowerShell in deze map en voer uit:
```
npm install
```

### 3. Instellingen aanmaken
Kopieer `.env.voorbeeld` naar `.env` en vul in:
- `API_KEY` — verzin een wachtwoord, bijv. `nagels2026geheim`
- `UPLOAD_MAP` — map op de NUC of NAS, bijv. `Z:\nagelsalon\bewijsstukken`

### 4. Tailscale installeren
Download van https://tailscale.com/download en log in.

### 5. Server starten
```
node server.js
```

### 6. Tailscale Funnel starten
```
tailscale funnel --bg 3747
```
Je krijgt een URL zoals: `https://jouw-nuc.staartje-xxxxx.ts.net`

### 7. URL en API-key invullen in de app
Ga in de app naar **Meer → Bewijsstukken** en vul in:
- Server URL: `https://jouw-nuc.staartje-xxxxx.ts.net`
- API-key: het wachtwoord dat je in `.env` hebt ingevuld

## Bewijsstukken delen met de boekhouder

In de Excel-export voor de boekhouder ("Meer → Exporteren") staan bij elke
uitgave klikbare links om het bewijsstuk te bekijken of te downloaden. Om te
voorkomen dat de boekhouder daarmee ook bestanden zou kunnen uploaden, kun je
een aparte **alleen-lezen viewer-sleutel** instellen:

1. Verzin een eigen `VIEWER_KEY` (bijv. `boekhouder-bonnen-2026`) en zet die in `.env`
2. Herstart de server
3. Vul dezelfde sleutel in via de app: **Meer → Bewijsstukken (NUC) → Viewer-sleutel**

Vanaf dat moment gebruiken de links in de export deze sleutel — de boekhouder
kan bonnen bekijken en downloaden, maar nooit nieuwe bestanden plaatsen of
bestaande wijzigen. Laat je dit veld leeg, dan werken de links nog steeds,
maar dan via de gewone (volledige) API-key.

## Automatisch opstarten met Windows

Maak een snelkoppeling naar `start.bat` en zet die in:
`C:\Users\[gebruiker]\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup`

Of gebruik de Taakplanner van Windows.

## Map op NAS gebruiken

Als je de NAS als netwerkschijf hebt gemount (bijv. als Z:), kun je gewoon
`UPLOAD_MAP=Z:\nagelsalon\bewijsstukken` gebruiken in `.env`.
