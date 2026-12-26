<#
.SYNOPSIS
    Uninstall Antigravity UI Tools plugins or restore from a backup directory.
#>
param(
    [string]$RestoreBackup = "",
    [switch]$RemoveBootAnimation,
    [string]$BootAnimationInstallDir = "",
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$geminiRoot = Join-Path $HOME '.gemini'
$configDir = Join-Path $geminiRoot 'config'
$pluginsDst = Join-Path $configDir 'plugins'
$configJsonPath = Join-Path $configDir 'config.json'
$pluginDataRoot = Join-Path $geminiRoot 'antigravity\plugin_data'
$bootCfgDst = Join-Path $env:APPDATA 'AIBootAnimations\settings.json'

if (-not $BootAnimationInstallDir) {
    if (Test-Path -LiteralPath 'D:\') {
        $BootAnimationInstallDir = 'D:\AIBootAnimations\AIBootAnimations'
    } else {
        $BootAnimationInstallDir = Join-Path $env:LOCALAPPDATA 'AIBootAnimations'
    }
}

function Write-Utf8NoBom {
    param([string]$Path, [string]$Text)
    $parent = Split-Path -Parent $Path
    if ($parent -and -not (Test-Path -LiteralPath $parent)) {
        New-Item -ItemType Directory -Force -Path $parent | Out-Null
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Text, $utf8NoBom)
}

function Assert-SuiteProcessesClosed {
    if ($DryRun) { return }
    $running = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0) {
        $pids = ($running | ForEach-Object { $_.Id }) -join ', '
        throw "Antigravity Desktop is currently running ($($running.Count) process(es), PID: $pids). Please exit Antigravity completely before running uninstall.ps1."
    }
    $lingering = @(
        Get-CimInstance Win32_Process -Filter "Name = 'python.exe' OR Name = 'pythonw.exe' OR Name = 'node.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and ($_.CommandLine -match 'gemini-catgirl-pet|obsidian-prism|desktop_overlay\.py') }
    )
    if ($lingering.Count -gt 0) {
        $details = ($lingering | ForEach-Object { "$($_.Name) (PID $($_.ProcessId))" }) -join ', '
        throw "Plugin sidecar/overlay process(es) are still running: $details. Please stop them before running uninstall.ps1."
    }
}

function Copy-DirAtomic {
    param([string]$Src, [string]$Dst)
    if ($DryRun) {
        Write-Host "[DryRun] Atomic restore directory: $Src -> $Dst"
        return
    }
    $parent = Split-Path -Parent $Dst
    if (-not (Test-Path -LiteralPath $parent)) {
        New-Item -ItemType Directory -Force -Path $parent | Out-Null
    }
    $stagingRoot = Join-Path $geminiRoot 'backups\.staging'
    if (-not (Test-Path -LiteralPath $stagingRoot)) {
        New-Item -ItemType Directory -Force -Path $stagingRoot | Out-Null
    }
    $leaf = Split-Path -Leaf $Dst
    $tag = [guid]::NewGuid().ToString('N').Substring(0, 8)
    $stage = Join-Path $stagingRoot "$leaf.restore-$tag"
    $old = Join-Path $stagingRoot "$leaf.old-$tag"
    $movedOld = $false
    try {
        Copy-Item -LiteralPath $Src -Destination $stage -Recurse -Force
        if (Test-Path -LiteralPath $Dst) {
            Move-Item -LiteralPath $Dst -Destination $old -Force
            $movedOld = $true
        }
        Move-Item -LiteralPath $stage -Destination $Dst -Force
        if ($movedOld -and (Test-Path -LiteralPath $old)) {
            try {
                Remove-Item -LiteralPath $old -Recurse -Force
            } catch {
                Write-Warning "Restored $Dst successfully, but failed to clean temporary folder $old : $($_.Exception.Message)"
            }
        }
    } catch {
        if (Test-Path -LiteralPath $stage) {
            Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
        }
        if ($movedOld -and -not (Test-Path -LiteralPath $Dst) -and (Test-Path -LiteralPath $old)) {
            Move-Item -LiteralPath $old -Destination $Dst -Force -ErrorAction SilentlyContinue
        }
        throw
    }
}

function Remove-DirSafe {
    param([string]$Target)
    if (-not (Test-Path -LiteralPath $Target)) { return }
    if ($DryRun) {
        Write-Host "[DryRun] Safely remove directory: $Target"
        return
    }
    $stagingRoot = Join-Path $geminiRoot 'backups\.staging'
    if (-not (Test-Path -LiteralPath $stagingRoot)) {
        New-Item -ItemType Directory -Force -Path $stagingRoot | Out-Null
    }
    $leaf = Split-Path -Leaf $Target
    $tag = [guid]::NewGuid().ToString('N').Substring(0, 8)
    $staging = Join-Path $stagingRoot "$leaf.removing-$tag"
    Move-Item -LiteralPath $Target -Destination $staging -Force
    try {
        Remove-Item -LiteralPath $staging -Recurse -Force
    } catch {
        Write-Warning "Moved $Target aside to $staging, but failed to delete immediately: $($_.Exception.Message)"
    }
}

function Restore-OrCleanupFile {
    param(
        [string]$BackupFile,
        [string]$TargetFile,
        [Nullable[bool]]$ExistedBefore
    )
    if (Test-Path -LiteralPath $BackupFile) {
        if ($DryRun) {
            Write-Host "[DryRun] Restore $BackupFile -> $TargetFile"
        } else {
            $parent = Split-Path -Parent $TargetFile
            if ($parent -and -not (Test-Path -LiteralPath $parent)) {
                New-Item -ItemType Directory -Force -Path $parent | Out-Null
            }
            Copy-Item -LiteralPath $BackupFile -Destination $TargetFile -Force
        }
    } elseif ($ExistedBefore -eq $false -and (Test-Path -LiteralPath $TargetFile)) {
        if ($DryRun) {
            Write-Host "[DryRun] Remove newly created file $TargetFile (absent before install)"
        } else {
            Remove-Item -LiteralPath $TargetFile -Force
        }
    }
}

Assert-SuiteProcessesClosed

if ($RestoreBackup) {
    if (-not (Test-Path -LiteralPath $RestoreBackup)) {
        throw "Backup directory not found: $RestoreBackup"
    }
    Write-Host "Restoring from backup: $RestoreBackup"

    $existedBefore = $null
    $manifestPath = Join-Path $RestoreBackup 'backup-manifest.json'
    if (Test-Path -LiteralPath $manifestPath) {
        $manifestObj = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($null -ne $manifestObj -and ($manifestObj.PSObject.Properties.Name -contains 'existedBefore')) {
            $existedBefore = $manifestObj.existedBefore
        }
    }

    $cfgExisted = if ($null -ne $existedBefore -and ($existedBefore.PSObject.Properties.Name -contains 'configJson')) { [Nullable[bool]][bool]$existedBefore.configJson } else { $null }
    Restore-OrCleanupFile -BackupFile (Join-Path $RestoreBackup 'config.json') -TargetFile $configJsonPath -ExistedBefore $cfgExisted

    foreach ($pName in @('gemini-catgirl-pet', 'obsidian-prism')) {
        $bakPlug = Join-Path $RestoreBackup "plugins\$pName"
        $dstPlug = Join-Path $pluginsDst $pName
        if (Test-Path -LiteralPath $bakPlug) {
            Copy-DirAtomic -Src $bakPlug -Dst $dstPlug
        } elseif (Test-Path -LiteralPath $dstPlug) {
            Remove-DirSafe -Target $dstPlug
        }
    }

    $dstPtDir = Join-Path $pluginDataRoot 'agy-powertools'
    $ptCssExisted = if ($null -ne $existedBefore -and ($existedBefore.PSObject.Properties.Name -contains 'agyPowertoolsCustomCss')) { [Nullable[bool]][bool]$existedBefore.agyPowertoolsCustomCss } else { $null }
    $ptSetExisted = if ($null -ne $existedBefore -and ($existedBefore.PSObject.Properties.Name -contains 'agyPowertoolsSettings')) { [Nullable[bool]][bool]$existedBefore.agyPowertoolsSettings } else { $null }
    Restore-OrCleanupFile -BackupFile (Join-Path $RestoreBackup 'plugin_data\agy-powertools\custom.css') -TargetFile (Join-Path $dstPtDir 'custom.css') -ExistedBefore $ptCssExisted
    Restore-OrCleanupFile -BackupFile (Join-Path $RestoreBackup 'plugin_data\agy-powertools\settings.json') -TargetFile (Join-Path $dstPtDir 'settings.json') -ExistedBefore $ptSetExisted

    $petExisted = if ($null -ne $existedBefore -and ($existedBefore.PSObject.Properties.Name -contains 'petSettings')) { [Nullable[bool]][bool]$existedBefore.petSettings } else { $null }
    Restore-OrCleanupFile -BackupFile (Join-Path $RestoreBackup 'plugin_data\gemini-catgirl-pet\settings.json') -TargetFile (Join-Path $pluginDataRoot 'gemini-catgirl-pet\settings.json') -ExistedBefore $petExisted

    $bootExisted = if ($null -ne $existedBefore -and ($existedBefore.PSObject.Properties.Name -contains 'bootSettings')) { [Nullable[bool]][bool]$existedBefore.bootSettings } else { $null }
    Restore-OrCleanupFile -BackupFile (Join-Path $RestoreBackup 'appdata\AIBootAnimations\settings.json') -TargetFile $bootCfgDst -ExistedBefore $bootExisted

    Write-Host "[OK] Restore finished. Start Antigravity Desktop."
    exit 0
}

# Standard uninstall: disable and remove suite plugins (and clean sidecars entries)
if (Test-Path -LiteralPath $configJsonPath) {
    if ($DryRun) {
        Write-Host "[DryRun] Remove gemini-catgirl-pet and obsidian-prism entries from $configJsonPath"
    } else {
        $cfgObj = Get-Content -LiteralPath $configJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cfgObj.PSObject.Properties.Name -contains 'plugins' -and ($cfgObj.plugins -is [PSCustomObject])) {
            foreach ($pName in @('gemini-catgirl-pet', 'obsidian-prism')) {
                if ($cfgObj.plugins.PSObject.Properties.Name -contains $pName) {
                    $cfgObj.plugins.PSObject.Properties.Remove($pName)
                }
            }
        }
        if ($cfgObj.PSObject.Properties.Name -contains 'sidecars' -and ($cfgObj.sidecars -is [PSCustomObject])) {
            foreach ($scKey in @('gemini-catgirl-pet/pet', 'obsidian-prism/daemon')) {
                if ($cfgObj.sidecars.PSObject.Properties.Name -contains $scKey) {
                    $cfgObj.sidecars.PSObject.Properties.Remove($scKey)
                }
            }
        }
        $jsonOut = ($cfgObj | ConvertTo-Json -Depth 32) + "`n"
        Write-Utf8NoBom -Path $configJsonPath -Text $jsonOut
        Write-Host "[OK] Removed suite plugins and sidecars from config.json"
    }
}

foreach ($pName in @('gemini-catgirl-pet', 'obsidian-prism')) {
    $target = Join-Path $pluginsDst $pName
    if (Test-Path -LiteralPath $target) {
        Remove-DirSafe -Target $target
        if (-not $DryRun) { Write-Host "[OK] Removed $target" }
    }
}

if ($RemoveBootAnimation) {
    $uninst = Join-Path $BootAnimationInstallDir 'uninstall.ps1'
    if (Test-Path -LiteralPath $uninst) {
        if ($DryRun) { Write-Host "[DryRun] Run $uninst" }
        else {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $uninst
            if ($LASTEXITCODE -ne 0) { throw "Boot animation uninstall failed with code $LASTEXITCODE" }
        }
    } else {
        Write-Warning "Boot animation uninstall script not found at $uninst"
    }
}

Write-Host "Uninstall complete. Start Antigravity Desktop."
