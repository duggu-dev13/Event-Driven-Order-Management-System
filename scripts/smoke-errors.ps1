. "$PSScriptRoot\dev.ps1"

if (-not (Wait-Api)) { exit 1 }

Write-Host "--- broken JSON (expect 400 Invalid JSON body)"
Post-Order "err-$(Get-Random)" '{"customer_name": '

Write-Host "--- unknown route (expect 404 Not found)"
Invoke-Api "Get" "http://localhost:3000/nope" @{} $null

Write-Host "--- body over 100kb (expect 413)"
Post-Order "err-$(Get-Random)" ('{"customer_name":"' + ('a' * 200000) + '"}')

Write-Host "--- request id header (expect a uuid)"
(Invoke-WebRequest -Uri "http://localhost:3000/health" -UseBasicParsing).Headers["X-Request-Id"]