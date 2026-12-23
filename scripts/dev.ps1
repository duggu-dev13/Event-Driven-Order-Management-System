function Post-Order($key, $json) {
  try {
    $r = Invoke-WebRequest -Method Post -Uri "http://localhost:3000/orders" -ContentType "application/json" -Headers @{"Idempotency-Key"=$key} -Body $json -UseBasicParsing
    "$($r.StatusCode) $($r.Content)"
  } catch {
    $code = [int]$_.Exception.Response.StatusCode
    $msg = $_.ErrorDetails.Message
    if (-not $msg) {
      $msg = (New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd()
    }
    "$code $msg"
  }
}