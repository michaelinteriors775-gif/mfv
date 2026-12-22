# Minimal static file server for local testing of MFV (Windows PowerShell, no installs needed).
# Usage:  powershell -ExecutionPolicy Bypass -File serve.ps1 [-Port 8080] [-Dir admin]   then open http://localhost:8080/
param([int]$Port = 8080, [string]$Dir = ".")
$root = [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) $Dir))
$types = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript; charset=utf-8'; '.mjs'='text/javascript; charset=utf-8'; '.css'='text/css; charset=utf-8';
  '.svg'='image/svg+xml'; '.png'='image/png'; '.jpg'='image/jpeg'; '.json'='application/json'; '.pdf'='application/pdf'; '.ico'='image/x-icon'; '.md'='text/plain; charset=utf-8' }
# Send the same site-wide headers as production, so security rules are tested locally too.
$siteHeaders = ((Get-Content -Raw (Join-Path $root "vercel.json")) | ConvertFrom-Json).headers | Where-Object { $_.source -eq "/(.*)" } | ForEach-Object { $_.headers } | Where-Object { $_.key -ne "Strict-Transport-Security" }
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
$listener.Start()
Write-Host "MFV running at http://localhost:$Port/  (Ctrl+C to stop)"
try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $res = $ctx.Response
    try {
      $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/'))
      if ($path -eq '') { $path = 'index.html' }
      $full = [IO.Path]::GetFullPath((Join-Path $root $path))
      if ($full.StartsWith($root) -and (Test-Path -LiteralPath $full -PathType Leaf)) {
        [byte[]]$bytes = [IO.File]::ReadAllBytes($full)
        $ext = [IO.Path]::GetExtension($full).ToLower()
        $res.ContentType = $(if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' })
        $res.Headers.Add('Cache-Control', 'no-cache')
        foreach ($h in $siteHeaders) { $res.Headers.Add($h.key, $h.value) }
        $res.SendChunked = $true
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else { $res.StatusCode = 404 }
    } catch { Write-Host "Request error: $($_.Exception.Message)" }
    finally { try { $res.Close() } catch {} }
  }
} finally { $listener.Stop() }
