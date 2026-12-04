# 在同一会话内完成：vite dev server + headless Chrome + e2e + 清理
# 用法：powershell -File run-e2e.ps1
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."

$vite = Start-Process -FilePath "node" -ArgumentList "node_modules\vite\bin\vite.js", "--port", "8647", "--strictPort", "--host", "127.0.0.1" -PassThru -WindowStyle Hidden
$chrome = Start-Process -FilePath "C:\Program Files\Google\Chrome\Application\chrome.exe" -ArgumentList '--headless=new', '--remote-debugging-port=9333', "--user-data-dir=$env:TEMP\gameui-e2e-profile", '--no-first-run', '--no-default-browser-check', 'about:blank' -PassThru -WindowStyle Hidden

function Wait-Port($url, $timeoutSec) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    try { Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2 | Out-Null; return $true } catch { Start-Sleep -Milliseconds 500 }
  }
  return $false
}

$okVite = Wait-Port 'http://127.0.0.1:8647' 30
$okCdp = Wait-Port 'http://127.0.0.1:9333/json' 30
Write-Host "vite=$okVite cdp=$okCdp"

$exit = 1
if ($okVite -and $okCdp) {
  node tests/e2e.mjs
  $exit = $LASTEXITCODE
}

Stop-Process -Id $chrome.Id -Force -ErrorAction SilentlyContinue
Stop-Process -Id $vite.Id -Force -ErrorAction SilentlyContinue
Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq '' } | Stop-Process -Force -ErrorAction SilentlyContinue
exit $exit
