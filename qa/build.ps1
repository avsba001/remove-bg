$ErrorActionPreference = 'Continue'
$repo = 'D:\Users\cc\Downloads\github\remove-bg'
Set-Location $repo
$log = Join-Path $repo 'qa\logs\build.log'
Set-Content -Path $log -Value '=== build start ===' -Encoding UTF8
$owner = Get-NetTCPConnection -LocalPort 3100 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess
if ($owner) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
  if ($proc) {
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.ParentProcessId)" -ErrorAction SilentlyContinue
    if ($parent -and $parent.Name -eq 'node.exe' -and $parent.CommandLine -like '*next*') {
      Stop-Process -Id $parent.ProcessId -Force -ErrorAction SilentlyContinue
      Add-Content $log "stopped next dev parent $($parent.ProcessId)"
    }
    Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    Add-Content $log "stopped next-server $($proc.ProcessId)"
  }
}
Start-Sleep -Seconds 2
$node = 'D:\Users\cc\Downloads\github\.tools\node-v22.24.0-win-x64\node.exe'
$env:PATH = (Split-Path $node) + ';' + $env:PATH
$env:NEXT_TELEMETRY_DISABLED = '1'
& $node scripts/prepare-models.mjs *>> $log
Add-Content $log "prepare-models exit=$LASTEXITCODE"
& $node scripts/prepare-runtime.mjs *>> $log
Add-Content $log "prepare-runtime exit=$LASTEXITCODE"
& $node node_modules/next/dist/bin/next build *>> $log
Add-Content $log "BUILD_EXIT=$LASTEXITCODE"
Write-Output 'build script done'
