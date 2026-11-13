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
  # Bestanden van een andere pc of download krijgen een "geblokkeerd"-markering; die geeft een beveiligingsvraag bij starten
  Unblock-File -Path $exe -ErrorAction SilentlyContinue
  Ok "IsoldeServer.exe staat klaar"

  # Eerst controleren dat de exe op deze computer start, voordat de oude server wordt aangeraakt
  $trayScript = Join-Path $doel "tray.ps1"
  Remove-Item $trayScript -Force -ErrorAction SilentlyContinue
  try {
    Start-Process $exe -ArgumentList "--schrijf-icoonscript", "`"$trayScript`"" -Wait
  } catch {
    throw "Windows of een virusscanner liet IsoldeServer.exe niet starten ($($_.Exception.Message)). De oude server is niet aangepast. Rechtsklik op $exe > Eigenschappen > vink 'Vrijgeven' aan (of laat je virusscanner het bestand toe) en start dit opnieuw."
  }
  if (-not (Test-Path $trayScript)) { throw "IsoldeServer.exe startte, maar maakte het icoonscript niet. De oude server is niet aangepast." }
  Ok "IsoldeServer.exe start op deze computer"

  # -- Oude server (Node) opruimen, zodat er niets dubbel draait ------------------
  Write-Host "   Oude Node-versie van de server zoeken en stoppen..."
  $oudeMap = $null
  $eapOud = $ErrorActionPreference
  $ErrorActionPreference = "Continue"

  # 1. PM2: de twee apps van deze server verwijderen en de opslag bijwerken, zodat ze niet terugkomen
  if (Get-Command pm2 -ErrorAction SilentlyContinue) {
    try {
      $json = (pm2 jlist 2>$null | Out-String)
      $begin = $json.IndexOf('[')
      if ($begin -ge 0) {
        $oud = ($json.Substring($begin) | ConvertFrom-Json) | Where-Object { $_.name -in 'isolde-upload','isolde-backup' } | Select-Object -First 1
        if ($oud) { $oudeMap = $oud.pm2_env.pm_cwd }
      }
    } catch { }
    pm2 delete isolde-upload 2>$null | Out-Null
    pm2 delete isolde-backup 2>$null | Out-Null
    pm2 save --force 2>$null | Out-Null
    Ok "PM2: oude apps isolde-upload en isolde-backup verwijderd (indien aanwezig)"
  }

  # 2. Geplande taken die de Node-server of de oude back-up starten
  $eigenTaken = @("Isolde Upload Server", "Isolde Server Icoon")
  foreach ($t in @(Get-ScheduledTask -ErrorAction SilentlyContinue)) {
    if ($eigenTaken -contains $t.TaskName) { continue }
    $tekst = (@($t.Actions) | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join " "
    if (($tekst -match 'node' -and $tekst -match '(server|backup)\.js') -or ($tekst -match 'start\.bat' -and $tekst -match 'upload-server|isolde')) {
      Stop-ScheduledTask -TaskName $t.TaskName -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskName $t.TaskName -Confirm:$false -ErrorAction SilentlyContinue
      Ok "Oude taak verwijderd: $($t.TaskName)"
    }
  }

  # 3. Opstartsnelkoppelingen naar start.bat van de oude server
  $startmappen = @("$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup")
  $wsh = New-Object -ComObject WScript.Shell
  foreach ($m in $startmappen) {
    if (-not (Test-Path $m)) { continue }
    foreach ($f in @(Get-ChildItem "$m\*" -Include *.lnk, *.bat, *.cmd -File -ErrorAction SilentlyContinue)) {
      $oudItem = $false
      if ($f.Extension -eq ".lnk") {
        $doelPad = $wsh.CreateShortcut($f.FullName).TargetPath
        if ($doelPad -match 'start\.bat$' -and (Test-Path (Join-Path (Split-Path $doelPad) "server.js"))) { $oudItem = $true; if (-not $oudeMap) { $oudeMap = Split-Path $doelPad } }
      } elseif ((Get-Content $f.FullName -Raw -ErrorAction SilentlyContinue) -match 'server\.js') { $oudItem = $true }
      if ($oudItem) { Remove-Item $f.FullName -Force; Ok "Oude opstartsnelkoppeling verwijderd: $($f.Name)" }
    }
  }

  # 4. Alles wat nu nog op de poort luistert en niet de nieuwe server is (bijv. een los draaiende node server.js)
  Start-Sleep -Seconds 2
  $luister = Get-NetTCPConnection -LocalPort $poort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($luister) {
    $proc = Get-Process -Id $luister.OwningProcess -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq "node") {
      Stop-Process -Id $proc.Id -Force
      Start-Sleep -Seconds 2
      Ok "Oude server (node, proces $($proc.Id)) op poort $poort gestopt"
    } elseif ($proc -and $proc.ProcessName -ne "IsoldeServer") {
      Waarschuw "Poort $poort wordt gebruikt door '$($proc.ProcessName)' (geen Node). Stop dat programma zelf, anders kan de nieuwe server niet starten."
    }
  }
  $ErrorActionPreference = $eapOud

  # De back-up zit voortaan in de server zelf
  if (Get-ScheduledTask -TaskName "Isolde Nachtelijke Backup" -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName "Isolde Nachtelijke Backup" -Confirm:$false
    Ok "Oude back-uptaak verwijderd (de server maakt nu zelf elke nacht een back-up)"
  }

  # -- 3. Instellingen (.env) -----------------------------------------------
  Stap "3/5  Instellingen"
  $envPad = Join-Path $doel ".env"
  $bronEnv = Join-Path $bron ".env"
  if (-not (Test-Path $envPad) -and (Test-Path $bronEnv)) { Copy-Item $bronEnv $envPad }
  if (-not (Test-Path $envPad) -and $oudeMap -and (Test-Path (Join-Path $oudeMap ".env"))) {
    Copy-Item (Join-Path $oudeMap ".env") $envPad
    Ok ".env van de oude server overgenomen (zelfde sleutels, zelfde uploadmap)"
  }
  if (Test-Path $envPad) {
    Ok ".env bestaat al en wordt gebruikt"
    if (-not (Select-String -Path $envPad -Pattern '^\s*BACKUP_EMAIL\s*=\s*\S' -Quiet)) {
      Waarschuw "In .env ontbreekt BACKUP_EMAIL/BACKUP_PASSWORD. Zonder die gegevens mislukt de nachtelijke back-up zodra de database dicht staat. Zet ze in $envPad."
    }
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
  Ok "Taak aangemaakt: de server start bij inloggen (het icoon herstart hem automatisch als hij uitvalt)"

  # Het taakbalkicoon krijgt een eigen taak, los van de server: zo blijft het staan (en wordt rood) als de server uitvalt
  $logPad = Join-Path $doel "IsoldeServer.log"
  $stopVlag = Join-Path $doel "stop.flag"
  $trayArg = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$trayScript`" -Port $poort -ProcessName IsoldeServer -ExePath `"$exe`" -LogPath `"$logPad`" -UploadMap `"$uploadMap`" -StopFlag `"$stopVlag`""
  $trayInst = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName "Isolde Server Icoon" -Action (New-ScheduledTaskAction -Execute "powershell.exe" -Argument $trayArg -WorkingDirectory $doel) `
    -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $gebruiker) -Settings $trayInst -Principal $principal -Force | Out-Null
  Stop-ScheduledTask -TaskName "Isolde Server Icoon" -ErrorAction SilentlyContinue
  Start-ScheduledTask -TaskName "Isolde Server Icoon"
  Ok "Taakbalkicoon-taak aangemaakt"

  powercfg /change standby-timeout-ac 0 | Out-Null
  powercfg /change hibernate-timeout-ac 0 | Out-Null
  Ok "Slaapstand uitgezet (netstroom)"

  # Toegang vanaf je network monitor in het lokale netwerk (alleen LAN; Tailscale Funnel loopt via localhost en is hier los van)
  $monIp = (Read-Host "   IP-adres van je network monitor (leeg = het hele lokale netwerk)").Trim()
  $remote = "LocalSubnet"
  if ($monIp) { $remote = $monIp }
  Remove-NetFirewallRule -DisplayName "Isolde Upload Server (LAN)" -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName "Isolde Upload Server (LAN)" -Direction Inbound -Protocol TCP -LocalPort $poort `
    -RemoteAddress $remote -Action Allow -Profile Any | Out-Null
  Ok "Windows Firewall: poort $poort toegestaan voor $remote"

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
  Write-Host "   Is dit dezelfde NUC als waar de oude server op draaide? Laat de naam dan leeg: het adres blijft gelijk."
  Write-Host "   Bij een andere NUC: verwijder de oude eerst op https://login.tailscale.com/admin/machines"
  Write-Host "   en geef deze computer dezelfde naam, als je hetzelfde adres wilt houden."
  $hn = (Read-Host "   Naam in Tailscale (leeg = niet wijzigen)").Trim()
  Write-Host "   Er opent zo nodig een inlogpagina in de browser. Log in en kom hier terug."
  if ($hn) { & $ts up --hostname=$hn } else { & $ts up }
  & $ts funnel --bg $poort
  Write-Host ""
  & $ts funnel status

  Write-Host ""
  Write-Host "Health-adres voor je network monitor (lokaal netwerk):" -ForegroundColor Cyan
  foreach ($a in @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.|100\.)' })) {
    Write-Host "   http://$($a.IPAddress):$poort/health"
  }
  Write-Host "   Geef deze computer een vast IP-adres of een DHCP-reservering in je router, zodat het adres niet verandert."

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
