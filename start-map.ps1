$ErrorActionPreference = 'Stop'

$projectRoot = $PSScriptRoot
$port = 5174
$vite = Join-Path $projectRoot 'node_modules\vite\bin\vite.js'
$realpathFallback = Join-Path $projectRoot 'scripts\windows-realpath.cjs'
$node = Get-Command node.exe -CommandType Application

if (-not (Test-Path -LiteralPath $vite -PathType Leaf)) {
    throw 'Run pnpm install in the project directory before starting the map.'
}

function Get-MapPortOwners {
    $connections = & netstat.exe -ano
    if ($LASTEXITCODE -ne 0) {
        throw 'Could not inspect local TCP listeners.'
    }

    $connections | ForEach-Object {
        if ($_ -match "^\s*TCP\s+\S+:${port}\s+\S+:0\s+\S+\s+(\d+)\s*$") {
            [int]$Matches[1]
        }
    } | Sort-Object -Unique
}

$listeners = @(Get-MapPortOwners)
$dependencies = (Join-Path $projectRoot 'node_modules') + '\'
$servers = foreach ($owner in $listeners) {
    try {
        $process = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $owner"
    } catch {
        throw "Port $port is in use by PID $owner. Its command line could not be verified."
    }

    $entryPoint = $null
    if ($process.Name -eq 'node.exe' -and
        $process.CommandLine -match '^\s*(?:"[^"]+"|\S+)\s+(?:--require\s+(?:"[^"]+"|\S+)\s+)?(?:"(?<entry>[^"]+)"|(?<entry>\S+))') {
        $argument = $Matches['entry']
        if ([IO.Path]::IsPathRooted($argument)) {
            $entryPoint = [IO.Path]::GetFullPath($argument)
        }
    }

    if (-not $entryPoint -or
        -not $entryPoint.StartsWith($dependencies, [StringComparison]::OrdinalIgnoreCase) -or
        -not $entryPoint.EndsWith('\vite\bin\vite.js', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Port $port is in use by another service (PID $owner)."
    }

    $server = Get-Process -Id $owner
    $ageDifference = $server.StartTime.ToUniversalTime() - $process.CreationDate.ToUniversalTime()
    if ([Math]::Abs($ageDifference.TotalMilliseconds) -ge 1) {
        throw "The owner of port $port changed. Run the launcher again."
    }
    $server
}

foreach ($server in $servers) {
    Stop-Process -InputObject $server
    if (-not $server.WaitForExit(5000)) {
        throw "The previous map server did not exit."
    }
}

Push-Location -LiteralPath $projectRoot
try {
    & $node.Source 'scripts/prepare-map.mjs'
    if ($LASTEXITCODE -ne 0) {
        throw 'Map preparation failed.'
    }

    & $node.Source --require $realpathFallback $vite --host 26.162.33.140 --port $port --strictPort
    if ($LASTEXITCODE -ne 0) {
        throw "Vite exited with code $LASTEXITCODE."
    }
} finally {
    Pop-Location
}
