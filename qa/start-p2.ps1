$ErrorActionPreference = 'Stop'
$repo = 'D:\Users\cc\Downloads\github\remove-bg'
$logs = Join-Path $repo 'qa\logs'
$node = 'D:\Users\cc\Downloads\github\.tools\node-v22.24.0-win-x64\node.exe'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$listener = Get-NetTCPConnection -LocalPort 3100 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) { Stop-Process -Id $listener.OwningProcess -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800; Write-Output ('stopped 3100 pid ' + $listener.OwningProcess) }
if (Test-Path (Join-Path $repo '.next')) { Remove-Item -LiteralPath (Join-Path $repo '.next') -Recurse -Force -ErrorAction SilentlyContinue; Write-Output 'cleared .next' }
$env:NEXT_TELEMETRY_DISABLED = '1'
Start-Process -FilePath $node -ArgumentList @('node_modules/next/dist/bin/next', 'dev', '-p', '3100') -WorkingDirectory $repo -RedirectStandardOutput (Join-Path $logs 'next.out.log') -RedirectStandardError (Join-Path $logs 'next.err.log') -WindowStyle Hidden | Out-Null
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$profile = Join-Path $repo 'qa\chrome-profile-p2'
New-Item -ItemType Directory -Force -Path $profile | Out-Null
$up = $false
try { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 9339); $up = $c.Connected; $c.Close() } catch { $up = $false }
if (-not $up) { Start-Process -FilePath $chrome -ArgumentList @('--headless=new', '--remote-debugging-port=9339', "--user-data-dir=$profile", '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--window-size=1280,900', '--remote-allow-origins=*', 'about:blank') -WindowStyle Hidden | Out-Null }
Start-Sleep -Seconds 4
Write-Output 'started dev 3100 and headless 9339'
