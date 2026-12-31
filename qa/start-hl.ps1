$ErrorActionPreference = 'Stop'
$repo = 'D:\Users\cc\Downloads\github\remove-bg'
$profile = Join-Path $repo 'qa\chrome-profile-headless'
New-Item -ItemType Directory -Force -Path $profile | Out-Null
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$args = @('--headless=new', '--remote-debugging-port=9334', "--user-data-dir=$profile", '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--window-size=1280,900', '--remote-allow-origins=*', 'about:blank')
Start-Process -FilePath $chrome -ArgumentList $args -WindowStyle Hidden | Out-Null
Write-Output 'started headless chrome 9334'