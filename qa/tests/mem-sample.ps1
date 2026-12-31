param([string]$OutFile = 'qa/results/mem-9334.csv', [int]$MaxSeconds = 220)
$ErrorActionPreference = 'SilentlyContinue'
$outPath = Join-Path (Get-Location) $OutFile
$stopPath = Join-Path (Get-Location) 'qa/results/mem-stop'
Remove-Item $stopPath -Force -ErrorAction SilentlyContinue
Set-Content -Path $outPath -Value 'timestamp_ms,memory_mb,process_count' -Encoding UTF8
$start = Get-Date
$max = 0
while (((Get-Date) - $start).TotalSeconds -lt $MaxSeconds) {
  if (Test-Path $stopPath) { break }
  $all = Get-CimInstance Win32_Process
  $set = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($p in $all) { if ($p.CommandLine -like '*chrome-profile-headless*') { [void]$set.Add([int]$p.ProcessId) } }
  $changed = $true
  while ($changed) {
    $changed = $false
    foreach ($p in $all) {
      if ($set.Contains([int]$p.ParentProcessId) -and -not $set.Contains([int]$p.ProcessId)) {
        [void]$set.Add([int]$p.ProcessId); $changed = $true
      }
    }
  }
  $sum = 0
  $count = 0
  foreach ($p in $all) { if ($set.Contains([int]$p.ProcessId)) { $sum += [int64]$p.WorkingSetSize; $count++ } }
  $mb = [math]::Round($sum / 1MB, 1)
  if ($mb -gt $max) { $max = $mb }
  $ms = [int]((Get-Date) - $start).TotalMilliseconds
  Add-Content -Path $outPath -Value "$ms,$mb,$count" -Encoding UTF8
  Start-Sleep -Milliseconds 1000
}
Add-Content -Path $outPath -Value "MAX,$max,0" -Encoding UTF8
Write-Output "mem peak ${max} MB"