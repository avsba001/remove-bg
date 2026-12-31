$ErrorActionPreference = 'Stop'
$repo = 'D:\Users\cc\Downloads\github\remove-bg'
$p = Join-Path $repo 'qa\chrome-profile-nogpu'
New-Item -ItemType Directory -Force -Path $p | Out-Null
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$a = @('--headless=new', '--remote-debugging-port=9337', "--user-data-dir=$p", '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--window-size=1280,900', '--remote-allow-origins=*', '--disable-gpu', '--disable-features=WebGPU', 'about:blank')
Start-Process -FilePath $chrome -ArgumentList $a -WindowStyle Hidden | Out-Null
Write-Output 'started nogpu 9337'