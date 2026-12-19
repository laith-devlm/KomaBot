param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$Version
)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Run this installer smoke test on a disposable GitHub-hosted runner.'
}

$fixture = Join-Path $env:RUNNER_TEMP "komabot-install-$([guid]::NewGuid())"
$installDir = Join-Path $fixture 'installed'
$desktopData = Join-Path $fixture 'desktop-data'
$env:KOMABOT_DATA_DIR = Join-Path $fixture 'workspace'
New-Item -ItemType Directory -Path $desktopData | Out-Null

# NSIS requires an unquoted /D argument at the end of the command line.
$setup = Start-Process -FilePath (Resolve-Path -LiteralPath $Installer).Path -ArgumentList "/S /D=$installDir" -PassThru
if (-not $setup.WaitForExit(300000)) {
    $setup.Kill($true)
    throw 'The silent NSIS install timed out.'
}
if ($setup.ExitCode -ne 0) { throw "NSIS exited with code $($setup.ExitCode)." }

$exe = Get-Item -LiteralPath (Join-Path $installDir 'KomaBot.exe')
if ($exe.VersionInfo.ProductName -cne 'KomaBot' -or $exe.VersionInfo.FileVersion -ne $Version) {
    throw "Unexpected installed product or version in $($exe.FullName)."
}
Write-Host "Installed $($exe.VersionInfo.ProductName) $($exe.VersionInfo.FileVersion)."

$app = Start-Process -FilePath $exe.FullName -ArgumentList "--user-data-dir=`"$desktopData`"" -PassThru
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(120)
    do {
        if ($app.HasExited) { throw "Installed KomaBot exited with code $($app.ExitCode)." }
        $childPids = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($app.Id)" | Select-Object -ExpandProperty ProcessId)
        if ($childPids.Count -gt 0) {
            $listeners = Get-NetTCPConnection -OwningProcess $childPids -State Listen -ErrorAction SilentlyContinue |
                Where-Object { $_.LocalAddress -eq '127.0.0.1' }
            foreach ($listener in $listeners) {
                try {
                    $health = Invoke-WebRequest -Uri "http://127.0.0.1:$($listener.LocalPort)/api/health" -TimeoutSec 2 -SkipHttpErrorCheck
                } catch {
                    continue
                }
                if ($health.StatusCode -eq 200) {
                    Write-Host "Installed KomaBot launched and its bundled server answered /api/health."
                    return
                }
            }
        }
        Start-Sleep -Seconds 1
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'The installed KomaBot process never started a healthy embedded server.'
} finally {
    if (-not $app.HasExited) {
        $app.Kill($true)
        $app.WaitForExit()
    }
}
