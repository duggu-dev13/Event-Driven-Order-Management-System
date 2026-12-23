function Invoke-Api($method, $url, $headers, $body) {
  try {
    $params = @{ Method = $method; Uri = $url; UseBasicParsing = $true; Headers = $headers }
    if ($body) { $params.Body = $body; $params.ContentType = "application/json" }
    $r = Invoke-WebRequest @params
    return "$($r.StatusCode) $($r.Content)"
  } catch {
    $resp = $_.Exception.Response
    if ($null -eq $resp) { return "NO RESPONSE: $($_.Exception.Message)" }
    $code = [int]$resp.StatusCode
    $msg = $_.ErrorDetails.Message
    if (-not $msg) {
      try { $msg = (New-Object System.IO.StreamReader($resp.GetResponseStream())).ReadToEnd() } catch { $msg = "" }
    }
    return "$code $msg"
  }
}

function Post-Order($key, $json) {
  Invoke-Api "Post" "http://localhost:3000/orders" @{ "Idempotency-Key" = $key } $json
}

function Get-Order($id, $email) {
  $url = "http://localhost:3000/orders/${id}?email=$([uri]::EscapeDataString($email))"
  Invoke-Api "Get" $url @{} $null
}

function Wait-Api {
  for ($i = 0; $i -lt 30; $i++) {
    try {
      Invoke-WebRequest -Uri "http://localhost:3000/health" -UseBasicParsing | Out-Null
      return $true
    } catch { Start-Sleep -Seconds 1 }
  }
  Write-Host "API did not start within 30 seconds. Run: docker compose logs backend --tail 30"
  return $false
}