<#
.SYNOPSIS
    Install the consolidated Antigravity UI Tools on Windows.
.DESCRIPTION
    Requires Antigravity Desktop and plugin sidecar/overlay processes to be closed
    before replacing plugin folders so Windows file locks cannot leave partial installs.
    Backs up all overwritten configs and plugins (with a backup-manifest.json) before writing.
#>
param(
    [switch]$ForcePresets,
    [switch]$SkipPowertoolsPreset,
    [switch]$WithBootAnimation,
    [string]$BootAnimationInstallDir = "",
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$geminiRoot = Join-Path $HOME '.gemini'
$configDir = Join-Path $geminiRoot 'config'
$pluginsDst = Join-Path $configDir 'plugins'
$configJsonPath = Join-Path $configDir 'config.json'
$pluginDataRoot = Join-Path $geminiRoot 'antigravity\plugin_data'
$bootCfgDst = Join-Path $env:APPDATA 'AIBootAnimations\settings.json'
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $geminiRoot "backups\antigravity-ui-tools-$timestamp"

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
        throw "Antigravity Desktop is currently running ($($running.Count) process(es), PID: $pids). Please exit Antigravity completely before running install.ps1 so Sidecar/overlay handles are released."
    }
    $lingering = @(
        Get-CimInstance Win32_Process -Filter "Name = 'python.exe' OR Name = 'pythonw.exe' OR Name = 'node.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and ($_.CommandLine -match 'gemini-catgirl-pet|obsidian-prism|desktop_overlay\.py') }
    )
    if ($lingering.Count -gt 0) {
        $details = ($lingering | ForEach-Object { "$($_.Name) (PID $($_.ProcessId))" }) -join ', '
        throw "Plugin sidecar/overlay process(es) are still running: $details. Please stop them before running install.ps1."
    }
}

function Copy-PluginAtomic {
    param([string]$Src, [string]$Dst)
    if ($DryRun) {
        Write-Host "[DryRun] Atomic replace plugin: $Src -> $Dst"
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
    $stage = Join-Path $stagingRoot "$leaf.new-$tag"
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
                Write-Warning "Installed $Dst successfully, but failed to clean temporary backup folder $old : $($_.Exception.Message)"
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

Write-Host "Antigravity UI Tools Installer"
Write-Host "  RepoRoot  : $repoRoot"
Write-Host "  TargetDir : $pluginsDst"
Write-Host "  BackupDir : $backupDir"
if ($DryRun) { Write-Host "  Mode      : DRY RUN (no changes will be written)" }

Assert-SuiteProcessesClosed

# 1. Validate config.json parseability before touching any files
$cfgObj = $null
if (Test-Path -LiteralPath $configJsonPath) {
    $cfgObj = Get-Content -LiteralPath $configJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
} else {
    $cfgObj = [PSCustomObject]@{}
}

# 2. Create complete rollback backup (with pre-existence manifest) before writing
$ptDataDir = Join-Path $pluginDataRoot 'agy-powertools'
$ptCssExisting = Join-Path $ptDataDir 'custom.css'
$ptSettingsExisting = Join-Path $ptDataDir 'settings.json'
$petSettingsExisting = Join-Path $pluginDataRoot 'gemini-catgirl-pet\settings.json'

if (-not $DryRun) {
    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
    $manifest = [PSCustomObject]@{
        schema        = 1
        createdAt     = (Get-Date).ToUniversalTime().ToString('o')
        existedBefore = [PSCustomObject]@{
            configJson             = (Test-Path -LiteralPath $configJsonPath)
            plugins                = [PSCustomObject]@{
                'gemini-catgirl-pet' = (Test-Path -LiteralPath (Join-Path $pluginsDst 'gemini-catgirl-pet'))
                'obsidian-prism'     = (Test-Path -LiteralPath (Join-Path $pluginsDst 'obsidian-prism'))
            }
            agyPowertoolsCustomCss = (Test-Path -LiteralPath $ptCssExisting)
            agyPowertoolsSettings  = (Test-Path -LiteralPath $ptSettingsExisting)
            petSettings            = (Test-Path -LiteralPath $petSettingsExisting)
            bootSettings           = (Test-Path -LiteralPath $bootCfgDst)
        }
    }
    Write-Utf8NoBom -Path (Join-Path $backupDir 'backup-manifest.json') -Text (($manifest | ConvertTo-Json -Depth 8) + "`n")

    if (Test-Path -LiteralPath $configJsonPath) {
        Copy-Item -LiteralPath $configJsonPath -Destination (Join-Path $backupDir 'config.json') -Force
    }
    $bakPluginsDir = Join-Path $backupDir 'plugins'
    New-Item -ItemType Directory -Force -Path $bakPluginsDir | Out-Null
    foreach ($pName in @('gemini-catgirl-pet', 'obsidian-prism')) {
        $existingPlugin = Join-Path $pluginsDst $pName
        if (Test-Path -LiteralPath $existingPlugin) {
            Copy-Item -LiteralPath $existingPlugin -Destination (Join-Path $bakPluginsDir $pName) -Recurse -Force
        }
    }
    foreach ($f in @('custom.css', 'settings.json')) {
        $fp = Join-Path $ptDataDir $f
        if (Test-Path -LiteralPath $fp) {
            $ptBakDir = Join-Path $backupDir 'plugin_data\agy-powertools'
            New-Item -ItemType Directory -Force -Path $ptBakDir | Out-Null
            Copy-Item -LiteralPath $fp -Destination (Join-Path $ptBakDir $f) -Force
        }
    }
    if (Test-Path -LiteralPath $petSettingsExisting) {
        $petBakDir = Join-Path $backupDir 'plugin_data\gemini-catgirl-pet'
        New-Item -ItemType Directory -Force -Path $petBakDir | Out-Null
        Copy-Item -LiteralPath $petSettingsExisting -Destination (Join-Path $petBakDir 'settings.json') -Force
    }
    if (Test-Path -LiteralPath $bootCfgDst) {
        $bootBakDir = Join-Path $backupDir 'appdata\AIBootAnimations'
        New-Item -ItemType Directory -Force -Path $bootBakDir | Out-Null
        Copy-Item -LiteralPath $bootCfgDst -Destination (Join-Path $bootBakDir 'settings.json') -Force
    }
    Write-Host "[OK] Complete rollback backup saved to $backupDir"
}

# 3. Deploy plugins/gemini-catgirl-pet and plugins/obsidian-prism atomically
$existingPrismCfg = $null
$prismCfgPath = Join-Path $pluginsDst 'obsidian-prism\config.json'
if (-not $ForcePresets -and (Test-Path -LiteralPath $prismCfgPath)) {
    $existingPrismCfg = Get-Content -LiteralPath $prismCfgPath -Raw -Encoding UTF8
}

Copy-PluginAtomic -Src (Join-Path $repoRoot 'plugins\gemini-catgirl-pet') -Dst (Join-Path $pluginsDst 'gemini-catgirl-pet')
Copy-PluginAtomic -Src (Join-Path $repoRoot 'plugins\obsidian-prism') -Dst (Join-Path $pluginsDst 'obsidian-prism')

# Link obsidian-prism repo-meta.json back to this Monorepo workspace
$prismRepoMetaPath = Join-Path $pluginsDst 'obsidian-prism\repo-meta.json'
$prismSourceDir = Join-Path $repoRoot 'plugins\obsidian-prism'
if ($DryRun) {
    Write-Host "[DryRun] Write obsidian-prism repo-meta.json -> $prismRepoMetaPath (sourceRepoDir=$prismSourceDir)"
} else {
    $repoMetaObj = [PSCustomObject]@{
        sourceRepoDir = $prismSourceDir
        installedAt   = (Get-Date).ToUniversalTime().ToString('o')
    }
    Write-Utf8NoBom -Path $prismRepoMetaPath -Text (($repoMetaObj | ConvertTo-Json -Depth 4) + "`n")
    Write-Host "[OK] Linked obsidian-prism repo-meta.json -> $prismSourceDir"
}

$prismPresetSrc = Join-Path $repoRoot 'presets\obsidian-prism\config.preset.json'
if ($DryRun) {
    Write-Host "[DryRun] Sync obsidian-prism config.json (ForcePresets=$ForcePresets)"
} elseif ($null -ne $existingPrismCfg) {
    Write-Utf8NoBom -Path $prismCfgPath -Text $existingPrismCfg
    Write-Host "[OK] Preserved existing obsidian-prism config.json (use -ForcePresets to overwrite)"
} elseif (Test-Path -LiteralPath $prismPresetSrc) {
    Copy-Item -LiteralPath $prismPresetSrc -Destination $prismCfgPath -Force
    Write-Host "[OK] Applied presets/obsidian-prism/config.preset.json"
}

# 4. Apply gemini-catgirl-pet settings preset (if absent or -ForcePresets)
$petDataDir = Join-Path $pluginDataRoot 'gemini-catgirl-pet'
$petSettingsDst = Join-Path $petDataDir 'settings.json'
$petPresetSrc = Join-Path $repoRoot 'presets\gemini-catgirl-pet\settings.preset.json'
if (Test-Path -LiteralPath $petPresetSrc) {
    if ($DryRun) {
        Write-Host "[DryRun] Sync gemini-catgirl-pet settings.json -> $petSettingsDst"
    } elseif ($ForcePresets -or -not (Test-Path -LiteralPath $petSettingsDst)) {
        New-Item -ItemType Directory -Force -Path $petDataDir | Out-Null
        Copy-Item -LiteralPath $petPresetSrc -Destination $petSettingsDst -Force
        Write-Host "[OK] Applied presets/gemini-catgirl-pet/settings.preset.json"
    } else {
        Write-Host "[OK] Preserved existing gemini-catgirl-pet settings.json"
    }
}

# 5. Apply agy-powertools custom.css and settings.preset.json
if (-not $SkipPowertoolsPreset) {
    $ptPluginDir = Join-Path $pluginsDst 'agy-powertools'
    if (-not (Test-Path -LiteralPath $ptPluginDir)) {
        Write-Warning "agy-powertools plugin not detected at $ptPluginDir. Install WhiteBr1ck/agy-powertools first; presets will still be staged in $ptDataDir."
    }
    $cssSrc = Join-Path $repoRoot 'presets\agy-powertools\custom.css'
    $cssDst = Join-Path $ptDataDir 'custom.css'
    $ptSetSrc = Join-Path $repoRoot 'presets\agy-powertools\settings.preset.json'
    $ptSetDst = Join-Path $ptDataDir 'settings.json'

    if ($DryRun) {
        Write-Host "[DryRun] Copy $cssSrc -> $cssDst"
        Write-Host "[DryRun] Sync $ptSetSrc -> $ptSetDst (ForcePresets=$ForcePresets)"
    } else {
        New-Item -ItemType Directory -Force -Path $ptDataDir | Out-Null
        if ($ForcePresets -or -not (Test-Path -LiteralPath $cssDst)) {
            Copy-Item -LiteralPath $cssSrc -Destination $cssDst -Force
            Write-Host "[OK] Installed agy-powertools custom.css"
        } else {
            Write-Host "[OK] Preserved existing agy-powertools custom.css (use -ForcePresets to overwrite)"
        }
        if ($ForcePresets -or -not (Test-Path -LiteralPath $ptSetDst)) {
            Copy-Item -LiteralPath $ptSetSrc -Destination $ptSetDst -Force
            Write-Host "[OK] Installed agy-powertools settings.json preset"
        } else {
            Write-Host "[OK] Preserved existing agy-powertools settings.json (use -ForcePresets to overwrite)"
        }
    }
}

# 6. Merge enabled=true into ~/.gemini/config/config.json preserving existing plugin metadata
if ($DryRun) {
    Write-Host "[DryRun] Merge enabled=true for gemini-catgirl-pet & obsidian-prism into $configJsonPath"
} else {
    if (-not ($cfgObj.PSObject.Properties.Name -contains 'plugins') -or -not ($cfgObj.plugins -is [PSCustomObject])) {
        $cfgObj | Add-Member -MemberType NoteProperty -Name 'plugins' -Value ([PSCustomObject]@{}) -Force
    }
    foreach ($pName in @('gemini-catgirl-pet', 'obsidian-prism')) {
        if ($cfgObj.plugins.PSObject.Properties.Name -contains $pName -and ($cfgObj.plugins.$pName -is [PSCustomObject])) {
            $entry = $cfgObj.plugins.$pName
            if ($entry.PSObject.Properties.Name -contains 'enabled') {
                $entry.enabled = $true
            } else {
                $entry | Add-Member -MemberType NoteProperty -Name 'enabled' -Value $true -Force
            }
        } else {
            $cfgObj.plugins | Add-Member -MemberType NoteProperty -Name $pName -Value ([PSCustomObject]@{ enabled = $true }) -Force
        }
    }
    $jsonOut = ($cfgObj | ConvertTo-Json -Depth 32) + "`n"
    Write-Utf8NoBom -Path $configJsonPath -Text $jsonOut
    Write-Host "[OK] Enabled gemini-catgirl-pet and obsidian-prism in config.json (existing metadata preserved)"
}

# 7. Optional: deploy & build 4-in-1 boot animation (fetches upstream Release MP4s)
if ($WithBootAnimation) {
    $bootSrc = Join-Path $repoRoot 'boot-animation\ai-boot-animations'
    if (-not $BootAnimationInstallDir) {
        if (Test-Path -LiteralPath 'D:\') {
            $BootAnimationInstallDir = 'D:\AIBootAnimations\AIBootAnimations'
        } else {
            $BootAnimationInstallDir = Join-Path $env:LOCALAPPDATA 'AIBootAnimations'
        }
    }
    if ($DryRun) {
        Write-Host "[DryRun] Sync $bootSrc -> $BootAnimationInstallDir and invoke install.ps1"
    } else {
        New-Item -ItemType Directory -Force -Path $BootAnimationInstallDir | Out-Null
        foreach ($item in @('LICENSE', 'README.md', 'build.ps1', 'install.ps1', 'uninstall.ps1', 'src', 'assets')) {
            $s = Join-Path $bootSrc $item
            if (Test-Path -LiteralPath $s) {
                Copy-Item -LiteralPath $s -Destination $BootAnimationInstallDir -Recurse -Force
            }
        }
        $bootCfgDir = Split-Path -Parent $bootCfgDst
        $bootPreset = Join-Path $bootSrc 'settings.preset.json'
        if ((Test-Path -LiteralPath $bootPreset) -and ($ForcePresets -or -not (Test-Path -LiteralPath $bootCfgDst))) {
            New-Item -ItemType Directory -Force -Path $bootCfgDir | Out-Null
            Copy-Item -LiteralPath $bootPreset -Destination $bootCfgDst -Force
        }
        Write-Host "[INFO] Running ai-boot-animations install.ps1 (will download upstream Release videos if missing)..."
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $BootAnimationInstallDir 'install.ps1')
        if ($LASTEXITCODE -ne 0) {
            throw "ai-boot-animations install.ps1 exited with code $LASTEXITCODE"
        }
        Write-Host "[OK] Boot animation compiled and installed to $BootAnimationInstallDir"
    }
}

Write-Host ""
Write-Host "Installation complete. Start Antigravity Desktop to apply all UI changes."
