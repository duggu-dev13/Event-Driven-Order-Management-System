$envFile = Join-Path $PSScriptRoot "..\.env"
Get-Content $envFile | ForEach-Object {
  if ($_ -match '^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$') { Set-Item -Path "env:$($Matches[1])" -Value $Matches[2] }
}

$tok = Invoke-RestMethod -Method Post -Uri "$($env:SF_LOGIN_URL)/services/oauth2/token" -Body @{
  grant_type = "client_credentials"; client_id = $env:SF_CLIENT_ID; client_secret = $env:SF_CLIENT_SECRET }
Write-Host "Token OK for $($tok.instance_url)"

$h = @{ Authorization = "Bearer $($tok.access_token)" }
$api = "$($tok.instance_url)/services/data/$($env:SF_API_VERSION)"
$url = "$api/sobjects/Order__c/External_Id__c/smoke-001"

function Call($method, $uri, $body) {
  try {
    $p = @{ Method = $method; Uri = $uri; Headers = $h; UseBasicParsing = $true }
    if ($body) { $p.Body = $body; $p.ContentType = "application/json" }
    $r = Invoke-WebRequest @p
    "$($r.StatusCode) $($r.Content)"
  } catch {
    $resp = $_.Exception.Response
    if ($null -eq $resp) { return "NO RESPONSE: $($_.Exception.Message)" }
    "$([int]$resp.StatusCode) $($_.ErrorDetails.Message)"
  }
}

$good = '{"Customer_Name__c":"Smoke Test","Customer_Email__c":"smoke@x.com","Status__c":"PAID","Total_Amount__c":1299.00,"Placed_At__c":"2026-12-23T11:00:00.000Z"}'
$bad  = '{"Customer_Name__c":"Smoke Test","Status__c":"BOGUS"}'

Write-Host "--- first upsert (expect 201 created)";           Call "Patch" $url $good
Write-Host "--- same upsert again (expect 204 updated)";      Call "Patch" $url $good
Write-Host "--- invalid status (expect 400 restricted picklist)"; Call "Patch" $url $bad
Write-Host "--- query"; Call "Get" "$api/query?q=SELECT+Id,Name,Status__c+FROM+Order__c+WHERE+External_Id__c='smoke-001'" $null
Write-Host "--- cleanup (expect 204)";                        Call "Delete" $url $null