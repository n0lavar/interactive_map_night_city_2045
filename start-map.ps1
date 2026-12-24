$ErrorActionPreference = 'Stop'

$projectRoot = $PSScriptRoot
$port = 5174
$vite = Join-Path $projectRoot 'node_modules\vite\bin\vite.js'
$realpathFallback = Join-Path $projectRoot 'scripts\windows-realpath.cjs'
$node = Get-Command node.exe -CommandType Application | Select-Object -First 1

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

function Test-MapServerRoot {
    # A relative Vite path alone cannot identify the working directory of another process.
    $name = "map-launch-$([Guid]::NewGuid()).txt"
    $path = Join-Path $projectRoot $name
    $token = [Guid]::NewGuid().ToString()
    [IO.File]::WriteAllText($path, $token)
    try {
        $request = [Net.WebRequest]::Create("http://26.162.33.140:$port/$name")
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 3000
        $request.ReadWriteTimeout = 3000
        $response = $request.GetResponse()
        try {
            $reader = [IO.StreamReader]::new($response.GetResponseStream())
            return $reader.ReadToEnd() -ceq $token
        } finally {
            $response.Dispose()
        }
    } catch {
        return $false
    } finally {
        Remove-Item -LiteralPath $path
    }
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
        } elseif ($argument.Replace('\', '/') -in @('./node_modules/vite/bin/vite.js', 'node_modules/vite/bin/vite.js') -and
            $listeners.Count -eq 1 -and (Test-MapServerRoot)) {
            $entryPoint = $vite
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
    # Stop-Process returns -1 for the old Vite process during a restart.
    if ($LASTEXITCODE -eq -1) {
        Write-Host 'Map server stopped.'
    } elseif ($LASTEXITCODE -ne 0) {
        throw "Vite exited with code $LASTEXITCODE."
    }
} finally {
    Pop-Location
}
