# Gewoon bij Isolde - installatie van IsoldeServer.exe op een (nieuwe) NUC.
# Start dit via installeer-nuc.bat (dubbelklik). IsoldeServer.exe moet in dezelfde map staan.
#
# Doet alles in een keer:
#   1. Tailscale installeren (via winget) als het er nog niet is
#   2. IsoldeServer.exe naar C:\IsoldeServer zetten
#   3. .env aanmaken (sleutels + uploadmap + back-upaccount)
#   4. De server automatisch laten starten bij inloggen (met taakbalkicoon)
#   5. Tailscale koppelen en Funnel aanzetten
# De nachtelijke back-up zit in de server zelf; Node en npm zijn niet nodig.

$ErrorActionPreference = "Stop"

function Stap($t)       { Write-Host ""; Write-Host "== $t" -ForegroundColor Magenta }
function Ok($t)         { Write-Host "   OK: $t" -ForegroundColor Green }
function Waarschuw($t)  { Write-Host "   LET OP: $t" -ForegroundColor Yellow }
function Ververs-Pad    { $env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User") }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  exit
}

try {
  Write-Host ""
  Write-Host "Gewoon bij Isolde - upload-server installeren" -ForegroundColor Magenta

  $doel = "C:\IsoldeServer"
  $exe = Join-Path $doel "IsoldeServer.exe"
  $poort = 3747
  $bron = (Resolve-Path $PSScriptRoot).Path.TrimEnd('\')
  $bronExe = Join-Path $bron "IsoldeServer.exe"
  if (-not (Test-Path $bronExe)) { $bronExe = Join-Path $bron "dist\IsoldeServer.exe" }
  if (-not (Test-Path $bronExe) -and -not (Test-Path $exe)) {
    throw "IsoldeServer.exe niet gevonden. Zet het bestand in dezelfde map als dit script."
  }

  # -- 1. Tailscale ----------------------------------------------------------
  Stap "1/5  Tailscale"
  Ververs-Pad
  $ts = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
  if (-not $ts -and -not (Test-Path "C:\Program Files\Tailscale\tailscale.exe")) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
      throw "winget niet gevonden. Installeer Tailscale handmatig van https://tailscale.com/download en start dit opnieuw."
    }
    winget install --id Tailscale.Tailscale -e --silent --accept-package-agreements --accept-source-agreements
    Ververs-Pad
  }
  if (-not $ts) { $ts = (Get-Command tailscale -ErrorAction SilentlyContinue).Source }
  if (-not $ts) { $ts = "C:\Program Files\Tailscale\tailscale.exe" }
  if (-not (Test-Path $ts)) { throw "Tailscale installeren is mislukt. Installeer het handmatig van https://tailscale.com/download en start dit opnieuw." }
  Ok "Tailscale gevonden"

  # -- 2. Programma ----------------------------------------------------------
  Stap "2/5  Server neerzetten in $doel"
  # Een draaiende (oude) server eerst stoppen, anders is het bestand in gebruik
  Stop-ScheduledTask -TaskName "Isolde Upload Server" -ErrorAction SilentlyContinue
  Get-Process IsoldeServer -ErrorAction SilentlyContinue | Stop-Process -Force
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*tray.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
  New-Item -ItemType Directory -Force $doel | Out-Null
  if (Test-Path $bronExe) { Copy-Item $bronExe $exe -Force }
  Ok "IsoldeServer.exe staat klaar"

  # De oude opzet (nachtelijke taak met Node) is niet meer nodig: de back-up zit nu in de server
  if (Get-ScheduledTask -TaskName "Isolde Nachtelijke Backup" -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName "Isolde Nachtelijke Backup" -Confirm:$false
    Ok "Oude back-uptaak verwijderd (de server maakt nu zelf elke nacht een back-up)"
  }
  if (Get-Command pm2 -ErrorAction SilentlyContinue) {
    Waarschuw "PM2 gevonden. Stop de oude server daarin met: pm2 delete all   (en pm2 save), anders botsen ze op poort $poort."
  }

  # -- 3. Instellingen (.env) -----------------------------------------------
  Stap "3/5  Instellingen"
  $envPad = Join-Path $doel ".env"
  $bronEnv = Join-Path $bron ".env"
  if (-not (Test-Path $envPad) -and (Test-Path $bronEnv)) { Copy-Item $bronEnv $envPad }
  if (Test-Path $envPad) {
    Ok ".env bestaat al en wordt gebruikt"
  } else {
    Write-Host "   Gebruik dezelfde sleutels als op de oude NUC: dan hoef je in de app niets aan te passen."
    $api = ""
    while (-not $api) { $api = (Read-Host "   API_KEY (verplicht)").Trim() }
    $viewer = (Read-Host "   VIEWER_KEY (alleen-lezen sleutel voor de boekhouder, leeg = uit)").Trim()
    $backupMail = (Read-Host "   BACKUP_EMAIL (Supabase-account voor de nachtelijke back-up, leeg = overslaan)").Trim()
    $backupWw = ""
    if ($backupMail) { $backupWw = (Read-Host "   BACKUP_PASSWORD").Trim() }
    $map = (Read-Host "   Map voor bonnetjes en facturen [C:\nagelsalon\bewijsstukken]").Trim()
    if (-not $map) { $map = "C:\nagelsalon\bewijsstukken" }
    $regels = @("API_KEY=$api", "VIEWER_KEY=$viewer", "UPLOAD_MAP=$map", "BACKUP_EMAIL=$backupMail", "BACKUP_PASSWORD=$backupWw")
    Set-Content -Path $envPad -Value $regels -Encoding ascii
    Ok ".env aangemaakt"
  }
  $uploadMap = ((Get-Content $envPad | Where-Object { $_ -match '^\s*UPLOAD_MAP\s*=' } | Select-Object -First 1) -replace '^\s*UPLOAD_MAP\s*=\s*','').Trim().Trim('"')
  if ($uploadMap) {
    try { New-Item -ItemType Directory -Force $uploadMap | Out-Null; Ok "Uploadmap: $uploadMap" }
    catch { Waarschuw "Uploadmap $uploadMap is nu niet bereikbaar (NAS niet gekoppeld?). De health-pagina meldt dit zolang het zo is." }
  }

  # -- 4. Automatisch starten -------------------------------------------------
  Stap "4/5  Automatisch starten bij inloggen"
  $gebruiker = "$env:USERDOMAIN\$env:USERNAME"
  $principal = New-ScheduledTaskPrincipal -UserId $gebruiker -LogonType Interactive -RunLevel Limited
  $inst = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
  $actie = New-ScheduledTaskAction -Execute $exe -WorkingDirectory $doel
  Register-ScheduledTask -TaskName "Isolde Upload Server" -Action $actie -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $gebruiker) `
    -Settings $inst -Principal $principal -Force | Out-Null
  Ok "Taak aangemaakt: de server start bij inloggen en herstart zichzelf na een crash"

  powercfg /change standby-timeout-ac 0 | Out-Null
  powercfg /change hibernate-timeout-ac 0 | Out-Null
  Ok "Slaapstand uitgezet (netstroom)"

  Start-ScheduledTask -TaskName "Isolde Upload Server"
  Start-Sleep -Seconds 6
  try {
    $h = Invoke-RestMethod "http://localhost:$poort/health" -TimeoutSec 5
    Ok "Server draait (status: $($h.status))"
    foreach ($m in @($h.meldingen)) { if ($m) { Waarschuw $m } }
  } catch {
    Waarschuw "Server reageert nog niet op poort $poort. Kijk in $doel\IsoldeServer.log"
  }

  # Test-back-up (de server schrijft de uitkomst naar het logboek)
  Write-Host "   Test-back-up uitvoeren..."
  Start-Process $exe -ArgumentList "--backup" -Wait
  $log = Join-Path $doel "IsoldeServer.log"
  if (Test-Path $log) { Get-Content $log -Encoding UTF8 -Tail 3 | ForEach-Object { Write-Host "   $_" } }

  # -- 5. Tailscale ------------------------------------------------------------
  Stap "5/5  Tailscale koppelen"
  Write-Host "   Wil je hetzelfde adres houden als de oude NUC? Verwijder de oude dan eerst op"
  Write-Host "   https://login.tailscale.com/admin/machines en geef deze computer dezelfde naam."
  $hn = (Read-Host "   Naam in Tailscale (leeg = niet wijzigen)").Trim()
  Write-Host "   Er opent zo nodig een inlogpagina in de browser. Log in en kom hier terug."
  if ($hn) { & $ts up --hostname=$hn } else { & $ts up }
  & $ts funnel --bg $poort
  Write-Host ""
  & $ts funnel status

  Write-Host ""
  Write-Host "Klaar!" -ForegroundColor Green
  Write-Host "  - Het icoon in de taakbalk laat zien of de server draait (groen/oranje/rood)."
  Write-Host "    Staat het in het ^-menu? Sleep het naar de taakbalk om het altijd te zien."
  Write-Host "  - Staat hierboven een adres (https://....ts.net)? Vul dat in de app in bij Meer > Bewijsstukken (NUC)"
  Write-Host "    als het anders is dan het oude adres. Dezelfde API_KEY betekent dat je die niet hoeft aan te passen."
  Write-Host "  - Zie je een melding over Funnel inschakelen? Open de link, sta het toe en start dit bestand opnieuw."
  Write-Host "  - Zet automatisch inloggen aan (netplwiz), anders start de server pas na handmatig inloggen."
  Write-Host "  - Vergeet niet de oude bonnetjes en data-backups naar de uploadmap te kopieren."
}
catch {
  Write-Host ""
  Write-Host "FOUT: $($_.Exception.Message)" -ForegroundColor Red
}
Write-Host ""
Read-Host "Druk op Enter om te sluiten"
