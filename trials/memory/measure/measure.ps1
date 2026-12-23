# Memory of SpudDeck and every process it started. No admin needed. Writes memory-results.txt next to this file.
# -Once prints one JSON sample (used by the harness).
param(
  [string]$ProcessName = 'SpudDeckTrial.exe',
  [int[]]$RootId = @(),
  [string]$CommandLineMatch = '',
  [switch]$Once,
  [switch]$NoPrompt,
  [int]$IdleWait = 60
)
$ErrorActionPreference = 'Stop'

function Get-Sample {
  $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine, CreationDate
  $byId = @{}; foreach ($p in $all) { $byId[[int]$p.ProcessId] = $p }
  $mine = @{}
  foreach ($p in $all) {
    $hit = if ($RootId.Count -or $CommandLineMatch) {
      ($RootId -contains [int]$p.ProcessId) -or ($CommandLineMatch -and $p.CommandLine -and $p.CommandLine.Contains($CommandLineMatch) -and $p.ProcessId -ne $PID)
    } else { $p.Name -eq $ProcessName }
    if ($hit) { $mine[[int]$p.ProcessId] = $p }
  }
  do {
    $added = $false
    foreach ($p in $all) {
      $parent = $mine[[int]$p.ParentProcessId]
      # the date check stops a reused parent id from pulling in a stranger
      if ($parent -and -not $mine[[int]$p.ProcessId] -and $p.CreationDate -ge $parent.CreationDate -and $p.ProcessId -ne $PID) { $mine[[int]$p.ProcessId] = $p; $added = $true }
    }
  } while ($added)
  $ws = 0.0; $commit = 0.0; $ollama = 0.0; $rows = @()
  $perf = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess, Name, WorkingSetPrivate, PrivateBytes | Where-Object Name -ne '_Total'
  foreach ($q in $perf) {
    $id = [int]$q.IDProcess
    if ($mine[$id]) {
      $ws += $q.WorkingSetPrivate; $commit += $q.PrivateBytes
      $type = if ($mine[$id].CommandLine -match '--type=([\w-]+)') { $Matches[1] } else { 'main' }
      $rows += [pscustomobject]@{ id = $id; name = $mine[$id].Name; type = $type; wsMB = [math]::Round($q.WorkingSetPrivate / 1MB, 1); commitMB = [math]::Round($q.PrivateBytes / 1MB, 1) }
    } elseif ($byId[$id] -and $byId[$id].Name -match '^(ollama|llama-server)') { $ollama += $q.WorkingSetPrivate }
  }
  [pscustomobject]@{ wsMB = [math]::Round($ws / 1MB, 1); commitMB = [math]::Round($commit / 1MB, 1); count = $rows.Count
    ollamaMB = [math]::Round($ollama / 1MB, 0); freeRamMB = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1KB, 0); processes = $rows }
}

if ($Once) { Get-Sample | ConvertTo-Json -Depth 4 -Compress; return }

function Say($text) {
  Write-Host "`n$text"
  if (-not $NoPrompt) {
    Add-Type -AssemblyName System.Windows.Forms
    $top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
    [void][System.Windows.Forms.MessageBox]::Show($top, $text, 'SpudDeck memory test')
  }
}
function Median($values) {
  $s = @($values | Sort-Object); $n = $s.Count
  if ($n % 2) { $s[($n - 1) / 2] } else { [math]::Round(($s[$n / 2 - 1] + $s[$n / 2]) / 2, 1) }
}
function Collect($count, $gap) {
  1..$count | ForEach-Object {
    Write-Host "  sample $_ of $count"; $s = Get-Sample
    # no processes means it closed; summing nothing would report 0 MB, which reads as a pass
    if (-not $s.count) { Say "SpudDeck closed during the test, so there is no result. Please send back this file:`n$env:APPDATA\SpudDeckTrial\spuddeck-trial.log"; exit 1 }
    $s; Start-Sleep -Seconds $gap
  }
}
function Summary($label, $samples) {
  "$label (private memory, MB): median $(Median $samples.wsMB), highest $(($samples.wsMB | Measure-Object -Maximum).Maximum)"
  "$label (committed, MB):      median $(Median $samples.commitMB), highest $(($samples.commitMB | Measure-Object -Maximum).Maximum)"
  "$label processes: $(Median ($samples | ForEach-Object count)); Ollama (not counted above), MB: median $(Median $samples.ollamaMB); free RAM, MB: lowest $(($samples.freeRamMB | Measure-Object -Minimum).Minimum)"
}

if (-not (Get-Process ([IO.Path]::GetFileNameWithoutExtension($ProcessName)) -ErrorAction SilentlyContinue) -and -not $RootId.Count) {
  Say "SpudDeck is not running. Double-click SpudDeckTrial.exe first, then run this again."; exit 1
}
Say "Step 1 of 2: IDLE. Click OK, then do not touch anything for about $([math]::Ceiling(($IdleWait + 40) / 60)) minutes. A second box will appear."
Write-Host "Waiting $IdleWait seconds..."; Start-Sleep -Seconds $IdleWait
$idle = @(Collect 5 5)
Say "Step 2 of 2: ANSWERING. In SpudDeck, type:  Write a very long story about a potato.  Press Cast. As soon as words start appearing, click OK here."
$busy = @(Collect 12 3)

$os = Get-CimInstance Win32_OperatingSystem
$report = @(
  "SpudDeck memory test, $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
  "Windows build $($os.BuildNumber); RAM $([math]::Round($os.TotalVisibleMemorySize / 1MB, 1)) GB; graphics: $((Get-CimInstance Win32_VideoController).Name -join ', ')"
  ''
  Summary 'IDLE' $idle
  ''
  Summary 'ANSWERING' $busy
  ''
  'Pass mark (IDLE private memory median): under 400 MB good; over 600 MB fail.'
  ''
  'Processes during the last answering sample:'
  ($busy[-1].processes | Format-Table type, name, wsMB, commitMB -AutoSize | Out-String).Trim()
)
$out = Join-Path $PSScriptRoot 'memory-results.txt'
$report | Set-Content -Path $out -Encoding UTF8
Say "Done. Please send back this file:`n$out"
