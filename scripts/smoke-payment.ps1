. "$PSScriptRoot\dev.ps1"

$s = Get-Random

Write-Host "--- paid order (expect 201 and PAID)"
Post-Order "p-ok-$s" '{"customer_name":"Asha","customer_email":"asha@x.com","items":[{"product_id":4,"quantity":1}]}'

Write-Host "--- declined order (expect 201 and PAYMENT_FAILED)"
Post-Order "p-fail-$s" '{"customer_name":"Fail Test","customer_email":"fail@x.com","items":[{"product_id":4,"quantity":2}]}'