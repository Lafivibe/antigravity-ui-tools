<#
.SYNOPSIS
    Sync live local Antigravity UI customizations back into the antigravity-ui-tools workspace.
.DESCRIPTION
    Invokes scripts/sync_from_local.py (UTF-8, strict allowlist preset sanitization,
    zero PowerShell 5.1 pipe encoding issues) and then runs scripts/verify-privacy.py
    plus git status.
#>
param(
    [switch]$SkipBootAnimation,
    [string]$BootAnimationInstallDir = "",
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$env:PYTHONDONTWRITEBYTECODE = '1'
$repoRoot = Split-Path -Parent $PSScriptRoot

$pyExe = $null
foreach ($cand in @('python', 'python3')) {
    $cmd = Get-Command $cand -ErrorAction SilentlyContinue
    if ($cmd) {
        $pyExe = $cmd.Source
        break
    }
}
if (-not $pyExe) {
    throw "Python 3.11+ is required to run sync-from-local.ps1 (not found in PATH)."
}

Write-Host "Antigravity UI Tools — Reverse Sync (Local -> Workspace)"
Write-Host "  RepoRoot : $repoRoot"
if ($DryRun) { Write-Host "  Mode     : DRY RUN (no workspace files will be modified)" }

$pyScriptPath = Join-Path $repoRoot 'scripts\sync_from_local.py'
$pyArgs = @($pyScriptPath, '--repo-root', $repoRoot)
if ($DryRun) { $pyArgs += '--dry-run' }
if ($SkipBootAnimation) { $pyArgs += '--skip-boot' }
if ($BootAnimationInstallDir) { $pyArgs += @('--boot-dir', $BootAnimationInstallDir) }

& $pyExe @pyArgs
if ($LASTEXITCODE -ne 0) {
    throw "sync_from_local.py failed with exit code $LASTEXITCODE"
}

Write-Host ""
Write-Host "=== Running Privacy & Artifact Gate ==="
& $pyExe (Join-Path $repoRoot 'scripts\verify-privacy.py')
if ($LASTEXITCODE -ne 0) {
    throw "Privacy gate failed! Review violations above before committing or pushing."
}

if (Get-Command git -ErrorAction SilentlyContinue) {
    Write-Host ""
    Write-Host "=== Git Status ==="
    $st = & git -C $repoRoot status --short
    if ($st) {
        $st | ForEach-Object { Write-Host "  $_" }
    } else {
        Write-Host "  Working tree clean."
    }
}
