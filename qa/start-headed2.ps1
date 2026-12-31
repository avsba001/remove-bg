$ErrorActionPreference = 'Stop'
$repo = 'D:\Users\cc\Downloads\github\remove-bg'
$p = Join-Path $repo 'qa\chrome-profile-lead2'
New-Item -ItemType Directory -Force -Path $p | Out-Null
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$a = @('--remote-debugging-port=9338', "--user-data-dir=$p", '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--window-size=1280,900', '--remote-allow-origins=*', 'about:blank')
Start-Process -FilePath $chrome -ArgumentList $a -WindowStyle Normal | Out-Null
Write-Output 'started headed 9338'