$ErrorActionPreference = 'Stop'
$repo = 'D:\Users\cc\Downloads\github\remove-bg'
$logs = Join-Path $repo 'qa\logs'
$node = 'D:\Users\cc\Downloads\github\.tools\node-v22.24.0-win-x64\node.exe'
$env:NEXT_TELEMETRY_DISABLED = '1'
Start-Process -FilePath $node -ArgumentList @('node_modules/next/dist/bin/next', 'start', '-p', '3100') -WorkingDirectory $repo -RedirectStandardOutput (Join-Path $logs 'next-prod.out.log') -RedirectStandardError (Join-Path $logs 'next-prod.err.log') -WindowStyle Hidden | Out-Null
Write-Output 'started production server'