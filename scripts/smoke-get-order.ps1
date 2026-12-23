. "$PSScriptRoot\dev.ps1"

if (-not (Wait-Api)) { exit 1 }

$s = Get-Random
$body = '{"customer_name":"Asha","customer_email":"asha@x.com","items":[{"product_id":3,"quantity":1}]}'

$res = Post-Order "get-$s" $body
if ($res -notmatch '^201') { Write-Host "Could not create the order: $res"; exit 1 }
$id = ($res.Substring($res.IndexOf(' ') + 1) | ConvertFrom-Json).id
Write-Host "Created order $id"

Write-Host "--- right email (expect 200 with items)"
Get-Order $id "asha@x.com"

Write-Host "--- email in capitals (expect 200)"
Get-Order $id "ASHA@x.com"

Write-Host "--- wrong email (expect 404)"
Get-Order $id "other@x.com"

Write-Host "--- unknown id (expect 404)"
Get-Order "00000000-0000-4000-8000-000000000000" "asha@x.com"

Write-Host "--- not a uuid (expect 404)"
Get-Order "not-a-uuid" "asha@x.com"

Write-Host "--- replay of the same order (expect 200, same id, with items)"
Post-Order "get-$s" $body