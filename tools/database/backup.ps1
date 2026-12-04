[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$DatabaseUrl = $env:DATABASE_URL,
    [string]$OutputDirectory = (Join-Path (Get-Location) 'backups/database'),
    [int]$RetentionDays = 30,
    [switch]$IncludePlainSql
)

$ErrorActionPreference = 'Stop'

function Read-DotEnvValue {
    param([string]$Name)

    $envFile = Join-Path (Get-Location) '.env'
    if (-not (Test-Path -LiteralPath $envFile)) { return $null }

    foreach ($line in Get-Content -LiteralPath $envFile) {
        if ($line -match "^\s*$([regex]::Escape($Name))\s*=\s*(.*)\s*$") {
            $value = $Matches[1].Trim()
            if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
                return $value.Substring(1, $value.Length - 2)
            }
            return $value
        }
    }
    return $null
}

function Resolve-PostgresBinary {
    param([string]$Name)

    $configured = [Environment]::GetEnvironmentVariable(("{0}_PATH" -f $Name.ToUpperInvariant()))
    if ($configured -and (Test-Path -LiteralPath $configured)) { return $configured }

    $candidates = @()
    $fromPath = Get-Command "$Name.exe" -All -ErrorAction SilentlyContinue
    if ($fromPath) { $candidates += @($fromPath | ForEach-Object { $_.Source }) }
    $candidates += @(Get-ChildItem -Path 'C:\Program Files\PostgreSQL' -Filter "$Name.exe" -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
    $ranked = $candidates | Select-Object -Unique | ForEach-Object {
        $version = 0
        if ($_ -match '\\PostgreSQL\\(\d+)\\') { $version = [int]$Matches[1] }
        [PSCustomObject]@{ Path = $_; Version = $version }
    } | Sort-Object Version, Path -Descending
    if ($ranked) { return $ranked[0].Path }

    throw "Could not find $Name.exe. Install PostgreSQL client tools or set $($Name.ToUpperInvariant())_PATH."
}

function Get-ConnectionParts {
    param([string]$Url)

    if ([string]::IsNullOrWhiteSpace($Url)) {
        $Url = Read-DotEnvValue -Name 'DATABASE_URL'
    }
    if ([string]::IsNullOrWhiteSpace($Url)) { throw 'DATABASE_URL is required.' }

    $uri = [Uri]$Url
    if ($uri.Scheme -notin @('postgresql', 'postgres')) { throw 'DATABASE_URL must use postgresql:// or postgres://.' }

    $userInfo = $uri.UserInfo.Split(':', 2)
    $user = if ($userInfo.Length -gt 0) { [Uri]::UnescapeDataString($userInfo[0]) } else { '' }
    $password = if ($userInfo.Length -gt 1) { [Uri]::UnescapeDataString($userInfo[1]) } else { '' }
    $database = $uri.AbsolutePath.TrimStart('/')
    if ([string]::IsNullOrWhiteSpace($database)) { throw 'DATABASE_URL does not contain a database name.' }

    return @{
        Host = $uri.Host
        Port = if ($uri.Port -gt 0) { $uri.Port.ToString() } else { '5432' }
        User = $user
        Password = $password
        Database = $database
    }
}

function Get-Sha256 {
    param([string]$Path)

    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($Path)
    try { return ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '') }
    finally { $stream.Dispose(); $sha.Dispose() }
}

if ($RetentionDays -lt 1) { throw 'RetentionDays must be at least 1.' }

$parts = Get-ConnectionParts -Url $DatabaseUrl
$pgDump = Resolve-PostgresBinary -Name 'pg_dump'
$pgRestore = Resolve-PostgresBinary -Name 'pg_restore'
$null = New-Item -ItemType Directory -Path $OutputDirectory -Force

$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$baseName = "sales-agent-team-$timestamp"
$dumpPath = Join-Path $OutputDirectory "$baseName.dump"
$tempDumpPath = "$dumpPath.partial"
$listPath = Join-Path $OutputDirectory "$baseName.restore-list.txt"
$tempSqlPath = $null

$previousPassword = $env:PGPASSWORD
$env:PGPASSWORD = $parts.Password
try {
    $dumpArgs = @('--format=custom', '--no-owner', '--no-privileges', '--file', $tempDumpPath, '--host', $parts.Host, '--port', $parts.Port, '--username', $parts.User, $parts.Database)
    if ($PSCmdlet.ShouldProcess($dumpPath, 'Create PostgreSQL custom-format backup')) {
        & $pgDump @dumpArgs
        if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE." }
        Move-Item -LiteralPath $tempDumpPath -Destination $dumpPath -Force

        & $pgRestore --list $dumpPath | Set-Content -LiteralPath $listPath -Encoding utf8
        if ($LASTEXITCODE -ne 0) { throw "pg_restore validation failed with exit code $LASTEXITCODE." }

        $hash = Get-Sha256 -Path $dumpPath
        Set-Content -LiteralPath "$dumpPath.sha256" -Value "$hash  $(Split-Path -Leaf $dumpPath)" -Encoding ascii

        if ($IncludePlainSql) {
            $sqlPath = Join-Path $OutputDirectory "$baseName.sql"
            $tempSqlPath = "$sqlPath.partial"
            & $pgDump --format=plain --no-owner --no-privileges --file $tempSqlPath --host $parts.Host --port $parts.Port --username $parts.User $parts.Database
            if ($LASTEXITCODE -ne 0) { throw "Plain SQL pg_dump failed with exit code $LASTEXITCODE." }
            Move-Item -LiteralPath $tempSqlPath -Destination $sqlPath -Force
            $sqlHash = Get-Sha256 -Path $sqlPath
            Set-Content -LiteralPath "$sqlPath.sha256" -Value "$sqlHash  $(Split-Path -Leaf $sqlPath)" -Encoding ascii
        }

        $cutoff = (Get-Date).AddDays(-$RetentionDays)
        Get-ChildItem -LiteralPath $OutputDirectory -File |
            Where-Object { $_.LastWriteTime -lt $cutoff -and $_.Name -notlike '*.partial' } |
            Remove-Item -Force

        Write-Output "Backup created: $dumpPath"
        Write-Output "SHA256: $hash"
        Write-Output "Retention: files older than $RetentionDays days removed."
    }
}
finally {
    if ($null -eq $previousPassword) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
    else { $env:PGPASSWORD = $previousPassword }
    if (Test-Path -LiteralPath $tempDumpPath) { Remove-Item -LiteralPath $tempDumpPath -Force -ErrorAction SilentlyContinue }
    if ($tempSqlPath -and (Test-Path -LiteralPath $tempSqlPath)) { Remove-Item -LiteralPath $tempSqlPath -Force -ErrorAction SilentlyContinue }
}
