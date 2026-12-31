$ErrorActionPreference = 'Stop'
$root = 'D:\Users\cc\Downloads\github'
$repo = Join-Path $root 'remove-bg'
$logs = Join-Path $repo 'qa\logs'
$profile = Join-Path $repo 'qa\chrome-profile'
New-Item -ItemType Directory -Force -Path $logs, $profile | Out-Null
function Test-Port([int]$port) {
  try { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $port); $ok = $c.Connected; $c.Close(); return $ok } catch { return $false }
}
if (-not (Test-Port 3100)) {
  $node = Join-Path $root '.tools\node-v22.24.0-win-x64\node.exe'
  $nextArgs = @('node_modules/next/dist/bin/next', 'dev', '-p', '3100')
  $env:NEXT_TELEMETRY_DISABLED = '1'
  Start-Process -FilePath $node -ArgumentList $nextArgs -WorkingDirectory $repo -RedirectStandardOutput (Join-Path $logs 'next.out.log') -RedirectStandardError (Join-Path $logs 'next.err.log') -WindowStyle Hidden | Out-Null
  Write-Output 'started next'
} else { Write-Output 'next already running' }
if (-not (Test-Port 9333)) {
  $chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
  $chromeArgs = @('--remote-debugging-port=9333', "--user-data-dir=$profile", '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--window-size=1280,900', '--remote-allow-origins=*', 'about:blank')
  Start-Process -FilePath $chrome -ArgumentList $chromeArgs -WindowStyle Normal | Out-Null
  Write-Output 'started chrome'
} else { Write-Output 'chrome already running' }
Write-Output 'start-env done'