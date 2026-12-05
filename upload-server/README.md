# Gewoon bij Isolde — Upload server

Draait op de NUC, bereikbaar via Tailscale Funnel.

## Snelle installatie (aanbevolen): IsoldeServer.exe

De server is één programma, `IsoldeServer.exe`. Op de NUC is geen Node.js, npm of PM2 nodig.

**Bouwen** (op de computer waar je aan de code werkt, eenmalig per wijziging):
dubbelklik `bouw-exe.bat`. Het resultaat staat in `dist\IsoldeServer.exe` (~90 MB, staat niet in git).

**Installeren op de NUC:** zet `IsoldeServer.exe`, `installeer-nuc.bat` en `installeer-nuc.ps1`
in één map en dubbelklik `installeer-nuc.bat`. Het script installeert Tailscale, zet de server in
`C:\IsoldeServer`, vraagt om de sleutels, maakt twee Windows-taken (de server en het taakbalkicoon, beide
bij inloggen) en zet Tailscale Funnel aan. Het icoon draait los van de server en start hem automatisch opnieuw
als hij ongevraagd uitvalt (na ~15 seconden); na "Server afsluiten" via het icoon blijft hij uit.
Alleen dubbelklikken op `IsoldeServer.exe` start de server wel, maar installeert niets: dan start hij niet vanzelf
na een herstart en moet er een `.env` naast de exe staan.

**Bijwerken gaat vanzelf (vanaf versie 2.3.0).** De server kijkt 5 minuten na het opstarten en daarna elke
nacht om 03:30 op GitHub of er een nieuwere versie is (release `server-vX.Y.Z`). Die wordt alleen geïnstalleerd
als de digitale handtekening klopt. Daarna wisselt de server zichzelf om (een paar seconden onbereikbaar) en
controleert of de nieuwe versie goed start; zo niet, dan zet hij binnen een minuut de oude versie terug en slaat
hij die versie voortaan over. Alles staat in `IsoldeServer.log`. Uitzetten: `AUTO_UPDATE=uit` in `.env`.
Een versie ouder dan 2.3.0 moet één keer met de hand worden bijgewerkt: draai `installeer-nuc.bat` opnieuw met de
nieuwe exe ernaast (download `IsoldeServer.exe` bij de nieuwste release op
https://github.com/jarmodb/gewoon-bij-isolde-boekhouding/releases). De `.env` en het logboek blijven staan.

**Nieuwe versie uitbrengen** (op de computer met de code):
1. Pas de code aan, verhoog `VERSIE` bovenin `server.js`, commit en push.
2. `npm run publiceer` (in de map `upload-server`). Dit bouwt de exe, ondertekent hem en maakt de release
   op GitHub (vraagt de GitHub CLI: `winget install GitHub.cli`, daarna `gh auth login`).
   `npm run publiceer -- --droog` bouwt en ondertekent alleen, zonder iets te publiceren.

De handtekening gebruikt een privésleutel in `%APPDATA%\IsoldeServer-ondertekening\prive-sleutel.pem`. Die staat
niet in git en hoort daar ook nooit in. **Maak er een reservekopie van** (bijv. in je wachtwoordmanager): zonder die
sleutel accepteert de NUC geen updates meer tot je een keer met de hand een exe met een nieuwe sleutel installeert
(`npm run publiceer -- --nieuwe-sleutel`, nadat je de oude hebt verwijderd). Op een andere computer werken: zet
de sleutel op dezelfde plek terug.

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
{"status":"ok","server":"Gewoon bij Isolde upload server","version":"2.3.0","uptimeSeconds":1234,
 "uploadFolderWritable":true,"diskSpaceOk":true,"lastBackup":"2026-11-05T00:00:07.000Z","messages":[]}
```

| status | HTTP | betekenis |
|---|---|---|
| `ok` | 200 | alles in orde |
| `waarschuwing` | 200 | draait, maar er staat een melding in `messages` (back-up > 36 uur oud of mislukt) |
| `fout` | 503 | uploadmap/NAS niet schrijfbaar, of minder dan 1 GB vrij (instelbaar met `MIN_VRIJE_RUIMTE_MB` in `.env`) |

Het antwoord bevat nooit paden, bestandsnamen, namen of aantallen uploads. Het resultaat wordt 10 seconden
bewaard en elke controle heeft een time-out van 10 seconden, zodat een hangende NAS de server niet blokkeert.
Start en stop van de server staan met tijdstip in `IsoldeServer.log`.

Een monitor die alleen op de HTTP-code let, ziet alleen `fout`. Gebruik een keyword-check op `"status":"ok"`
om ook waarschuwingen te melden.

**Adres voor een monitor in het lokale netwerk:** `http://<IP van deze NUC>:3747/health`. Het installatiescript
zet hiervoor een Windows Firewall-regel (alleen het lokale netwerk, of alleen het IP van je monitor) en toont
het adres aan het eind. Geef de NUC een vast IP of een DHCP-reservering in je router.

Let op: de Tailscale Funnel maakt deze server (en dus ook `/health`) bereikbaar vanaf internet, omdat de app
op telefoons buiten het netwerk bonnen moet uploaden. Gebruik voor monitoring het LAN-adres. Wil je ook weten of
de Funnel zelf werkt, monitor dan het publieke adres vanaf een computer die niet in het Tailscale-netwerk zit.

## Oude Node-versie op dezelfde NUC

`installeer-nuc.bat` ruimt de oude Node-opzet zelf op, zodat er niets dubbel draait: de PM2-apps
`isolde-upload` en `isolde-backup`, geplande taken die `server.js`/`backup.js` of `start.bat` starten,
opstartsnelkoppelingen naar `start.bat`, en een los draaiende `node` op poort 3747. De `.env` van de oude
server wordt overgenomen (zelfde sleutels en uploadmap). De bonnen en back-ups staan op de NAS en blijven staan.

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
