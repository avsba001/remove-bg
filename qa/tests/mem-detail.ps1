param([string]$OutFile = 'qa/results/mem-detail-9334.csv', [int]$MaxSeconds = 110)
$ErrorActionPreference = 'SilentlyContinue'
$outPath = Join-Path (Get-Location) $OutFile
$stopPath = Join-Path (Get-Location) 'qa/results/mem-detail-stop'
Remove-Item $stopPath -Force -ErrorAction SilentlyContinue
Set-Content -Path $outPath -Value 'timestamp_ms,ws_mb,private_mb,chrome_processes,top_process,top_mb' -Encoding UTF8
$start = Get-Date
while (((Get-Date) - $start).TotalSeconds -lt $MaxSeconds) {
  if (Test-Path $stopPath) { break }
  $all = Get-CimInstance Win32_Process
  $set = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($p in $all) { if ($p.Name -eq 'chrome.exe' -and $p.CommandLine -like '*chrome-profile-headless*') { [void]$set.Add([int]$p.ProcessId) } }
  $changed = $true
  while ($changed) {
    $changed = $false
    foreach ($p in $all) {
      if ($set.Contains([int]$p.ParentProcessId) -and -not $set.Contains([int]$p.ProcessId)) {
        [void]$set.Add([int]$p.ProcessId); $changed = $true
      }
    }
  }
  $ws = 0; $priv = 0; $count = 0; $topName = ''; $topMb = 0
  foreach ($p in $all) {
    if (-not $set.Contains([int]$p.ProcessId)) { continue }
    $proc = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
    if (-not $proc) { continue }
    $wsmb = [math]::Round($proc.WorkingSet64 / 1MB, 1)
    $ws += $proc.WorkingSet64; $priv += $proc.PrivateMemorySize64; $count++
    if ($wsmb -gt $topMb) { $topMb = $wsmb; $topName = ($p.CommandLine -replace '.*--type=([a-z-]+).*', '$1') }
  }
  $ms = [int]((Get-Date) - $start).TotalMilliseconds
  Add-Content -Path $outPath -Value "$ms,$([math]::Round($ws/1MB,1)),$([math]::Round($priv/1MB,1)),$count,$topName,$topMb" -Encoding UTF8
  Start-Sleep -Milliseconds 500
}