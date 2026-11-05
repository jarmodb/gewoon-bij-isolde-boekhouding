// PowerShell-script voor het taakbalkicoon. De server schrijft dit bij het opstarten
// naar %LOCALAPPDATA%\IsoldeServer\tray.ps1 en start het verborgen.
// Alleen ASCII gebruiken en geen backticks of ${ in dit bestand.

export const TRAY_SCRIPT = String.raw`
param(
  [int]$Port = 3747,
  [string]$ProcessName = 'IsoldeServer',
  [string]$ExePath = '',
  [string]$LogPath = '',
  [string]$UploadMap = '',
  [string]$StopFlag = ''
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Maar een icoon tegelijk
$isNieuw = $false
$mutex = New-Object System.Threading.Mutex($true, 'Global\IsoldeServerTray', [ref]$isNieuw)
if (-not $isNieuw) { exit }

function Maak-Icoon($r, $g, $b) {
  $bmp = New-Object System.Drawing.Bitmap 32, 32
  $gr = [System.Drawing.Graphics]::FromImage($bmp)
  $gr.SmoothingMode = 'AntiAlias'
  $gr.Clear([System.Drawing.Color]::Transparent)
  $kleur = [System.Drawing.Color]::FromArgb(255, $r, $g, $b)
  $gr.FillEllipse((New-Object System.Drawing.SolidBrush -ArgumentList $kleur), 3, 3, 26, 26)
  $rand = [System.Drawing.Color]::FromArgb(170, 255, 255, 255)
  $gr.DrawEllipse((New-Object System.Drawing.Pen -ArgumentList $rand, 2), 3, 3, 26, 26)
  $gr.Dispose()
  return [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}
$iconen = @{
  groen  = Maak-Icoon 34 197 94
  oranje = Maak-Icoon 251 146 60
  rood   = Maak-Icoon 248 113 113
}

$ni = New-Object System.Windows.Forms.NotifyIcon
$ni.Icon = $iconen.rood
$ni.Text = 'Isolde server: controleren...'
$ni.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$statusItem = $menu.Items.Add('Status: controleren...')
$statusItem.Enabled = $false
[void]$menu.Items.Add('-')

$mHealth = $menu.Items.Add('Health-pagina openen')
$mHealth.add_Click({ Start-Process ('http://localhost:' + $Port + '/health') })

$mLog = $menu.Items.Add('Logbestand openen')
$mLog.add_Click({ if ($LogPath -and (Test-Path $LogPath)) { Start-Process notepad.exe $LogPath } })

$mMap = $menu.Items.Add('Bonnenmap openen')
$mMap.add_Click({ if ($UploadMap -and (Test-Path $UploadMap)) { Start-Process explorer.exe $UploadMap } })

[void]$menu.Items.Add('-')

$mStart = $menu.Items.Add('Server starten')
$mStart.add_Click({ if ($ExePath -and (Test-Path $ExePath)) { Start-Process $ExePath } })

$mStop = $menu.Items.Add('Server afsluiten')
$mStop.add_Click({
  $antwoord = [System.Windows.Forms.MessageBox]::Show('Server afsluiten? Dan kunnen er geen bonnen meer worden geupload of bekeken.', 'Isolde server', 'YesNo', 'Question')
  if ($antwoord -eq 'Yes' -and $StopFlag) { Set-Content -Path $StopFlag -Value 'stop' }
})

[void]$menu.Items.Add('-')
$ctx = New-Object System.Windows.Forms.ApplicationContext
$mSluit = $menu.Items.Add('Dit icoon sluiten')
$mSluit.add_Click({ $ni.Visible = $false; $ctx.ExitThread() })

$ni.ContextMenuStrip = $menu

$script:laatsteToestand = ''

function Ververs {
  $toestand = 'rood'
  $tekst = 'Server draait niet'
  $detail = 'Server draait niet'
  try {
    $r = Invoke-WebRequest -Uri ('http://127.0.0.1:' + $Port + '/health') -UseBasicParsing -TimeoutSec 3
    $j = $r.Content | ConvertFrom-Json
    if ($j.status -eq 'ok') {
      $toestand = 'groen'; $tekst = 'Server online'; $detail = 'Alles in orde'
    } else {
      $toestand = 'oranje'; $tekst = 'Server online, let op'
      $detail = (@($j.meldingen) -join '; ')
    }
  } catch {
    if ($_.Exception.Response) {
      $toestand = 'rood'; $tekst = 'Server heeft een probleem'; $detail = 'Zie de health-pagina'
    }
  }

  $ni.Icon = $iconen[$toestand]
  $tip = 'Isolde server: ' + $tekst
  if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 63) }
  $ni.Text = $tip
  $statusItem.Text = $tekst + ' - ' + $detail
  $mStart.Enabled = ($toestand -eq 'rood')
  $mStop.Enabled = ($toestand -ne 'rood')

  if ($script:laatsteToestand -ne '' -and $script:laatsteToestand -ne $toestand) {
    if ($toestand -eq 'rood') {
      $ni.ShowBalloonTip(6000, 'Isolde server', 'De server is offline.', 'Error')
    } elseif ($script:laatsteToestand -eq 'rood') {
      $ni.ShowBalloonTip(4000, 'Isolde server', 'De server is weer online.', 'Info')
    }
  }
  $script:laatsteToestand = $toestand
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.add_Tick({ Ververs })
$timer.Start()
Ververs

[System.Windows.Forms.Application]::Run($ctx)

$timer.Stop()
$ni.Visible = $false
$ni.Dispose()
$mutex.ReleaseMutex()
`;
