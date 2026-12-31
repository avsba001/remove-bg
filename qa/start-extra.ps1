$ErrorActionPreference = 'Stop'
$repo = 'D:\Users\cc\Downloads\github\remove-bg'
function Test-Port([int]$port) {
  try { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $port); $ok = $c.Connected; $c.Close(); return $ok } catch { return $false }
}
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
if (-not (Test-Port 9334)) {
  $p = Join-Path $repo 'qa\chrome-profile-headless'
  New-Item -ItemType Directory -Force -Path $p | Out-Null
  $a = @('--headless=new', '--remote-debugging-port=9334', "--user-data-dir=$p", '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--window-size=1280,900', '--remote-allow-origins=*', 'about:blank')
  Start-Process -FilePath $chrome -ArgumentList $a -WindowStyle Hidden | Out-Null
  Write-Output 'started headless 9334'
} else { Write-Output '9334 already up' }
if (-not (Test-Port 9336)) {
  $p = Join-Path $repo 'qa\chrome-profile-lead'
  New-Item -ItemType Directory -Force -Path $p | Out-Null
  $a = @('--remote-debugging-port=9336', "--user-data-dir=$p", '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--window-size=1280,900', '--remote-allow-origins=*', 'about:blank')
  Start-Process -FilePath $chrome -ArgumentList $a -WindowStyle Normal | Out-Null
  Write-Output 'started headed 9336'
} else { Write-Output '9336 already up' }