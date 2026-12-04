[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$BackupFile,
    [Parameter(Mandatory = $true)]
    [string]$TargetDatabaseUrl,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $BackupFile -PathType Leaf)) { throw "Backup file not found: $BackupFile" }
if ([IO.Path]::GetExtension($BackupFile).ToLowerInvariant() -ne '.dump') { throw 'Restore expects a pg_dump custom-format .dump file.' }
if (-not $Force) {
    throw 'Restore is destructive to the target database. Re-run with -Force only after confirming the target is a disposable or intentionally replaced database.'
}

function Resolve-PostgresRestore {
    $configured = [Environment]::GetEnvironmentVariable('PG_RESTORE_PATH')
    if ($configured -and (Test-Path -LiteralPath $configured)) { return $configured }
    $fromPath = Get-Command 'pg_restore.exe' -ErrorAction SilentlyContinue
    if ($fromPath) { return $fromPath.Source }
    $candidates = Get-ChildItem -Path 'C:\Program Files\PostgreSQL' -Filter 'pg_restore.exe' -Recurse -File -ErrorAction SilentlyContinue | Sort-Object FullName -Descending
    if ($candidates) { return $candidates[0].FullName }
    throw 'Could not find pg_restore.exe. Install PostgreSQL client tools or set PG_RESTORE_PATH.'
}

$uri = [Uri]$TargetDatabaseUrl
$parts = $uri.UserInfo.Split(':', 2)
$env:PGPASSWORD = if ($parts.Length -gt 1) { [Uri]::UnescapeDataString($parts[1]) } else { '' }
$restore = Resolve-PostgresRestore
$dbName = $uri.AbsolutePath.TrimStart('/')
$port = if ($uri.Port -gt 0) { $uri.Port.ToString() } else { '5432' }

try {
    & $restore '--clean' '--if-exists' '--no-owner' '--no-privileges' '--exit-on-error' '--host' $uri.Host '--port' $port '--username' ([Uri]::UnescapeDataString($parts[0])) '--dbname' $dbName $BackupFile
    if ($LASTEXITCODE -ne 0) { throw "pg_restore failed with exit code $LASTEXITCODE." }
    Write-Output "Restore completed into database '$dbName' on $($uri.Host):$port."
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
