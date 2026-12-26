# One-time installation of the already-verified Antigravity 2.32.2 resource package.
param([switch]$Queue, [switch]$Restore)
$ErrorActionPreference = 'Stop'
$archive = Join-Path $env:LOCALAPPDATA 'Programs/antigravity/resources/app.asar'
$stock = Join-Path $PSScriptRoot '../backup/before-single-task-20261118-202436/app.asar'
$staged = Join-Path $PSScriptRoot 'Antigravity-2.32.2.asar'
$stockHash = '056BA838FAF9B75C1382A6A0AE003C4B051A3C3E50060A9E5B34987313492D77'
$newHash = '7F6DA555575A6F6321DDBA5F272D63025E12039180606FEE6C6DA932F3C794DA'
$status = Join-Path $PSScriptRoot 'install-status.json'
$cancel = Join-Path $PSScriptRoot 'restore-requested.flag'
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
$valueName = 'Antigravity - finish native startup animation update'
$powershell = Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -File "' + $PSCommandPath + '"'
$command = '"' + $powershell + '" ' + $arguments

function Write-State($state, $detail) {
    $record = [ordered]@{ state=$state; detail=$detail; timestamp=[DateTimeOffset]::Now.ToString('o'); original=$stockHash; candidate=$newHash }
    $temp = $status + '.' + $PID + '.tmp'
    [IO.File]::WriteAllText($temp, ($record | ConvertTo-Json))
    if ([IO.File]::Exists($status)) {
        $priorState = $temp + '.old'
        [IO.File]::Replace($temp,$status,$priorState)
        [IO.File]::Delete($priorState)
    }
    else { [IO.File]::Move($temp,$status) }
}

function Clear-Resume {
    $saved = if (Test-Path -LiteralPath $runKey) { (Get-Item -LiteralPath $runKey).GetValue($valueName,$null) }
    if ($saved -eq $command) { Remove-ItemProperty -LiteralPath $runKey -Name $valueName }
}

if ($Restore) {
    if ((Get-FileHash -LiteralPath $stock).Hash -ne $stockHash) { throw 'Original backup did not pass verification.' }
    [IO.File]::WriteAllText($cancel,'Restore the verified original package.')
    Clear-Resume
    $restoreLock = New-Object Threading.Mutex($false, 'Local\AntigravityNativeStartupInstall_2322')
    $ownRestore = $false
    try {
        try { $ownRestore = $restoreLock.WaitOne(3000) } catch [Threading.AbandonedMutexException] { $ownRestore = $true }
        if (-not $ownRestore) { throw 'The installer is finishing an operation. Run restore again shortly.' }
        $current = (Get-FileHash -LiteralPath $archive).Hash
        if ($current -eq $stockHash) { Write-State 'stock' 'The original startup is active.'; return }
        if ($current -ne $newHash) { throw 'Antigravity was updated. Its current version was left intact.' }
        $sameFolder = Split-Path $archive
        $restoring = Join-Path $sameFolder ('restore-verified-' + $PID + '.tmp')
        $replaced = Join-Path $sameFolder ('before-restore-' + $PID + '.tmp')
        [IO.File]::Copy($stock,$restoring)
        try { [IO.File]::Replace($restoring,$archive,$replaced) } catch {
            [IO.File]::Delete($restoring)
            throw 'Close Antigravity normally, then run restore again.'
        }
        if ((Get-FileHash -LiteralPath $archive).Hash -ne $stockHash -or (Get-FileHash -LiteralPath $replaced).Hash -ne $newHash) {
            [IO.File]::Replace($replaced,$archive,$restoring)
            throw 'Restoration validation failed. The previous resource was put back.'
        }
        [IO.File]::Delete($replaced)
        Write-State 'stock' 'The original startup is active.'
    } finally {
        if ($ownRestore) { $restoreLock.ReleaseMutex() }
        $restoreLock.Dispose()
    }
    return
}

if ((Get-FileHash -LiteralPath $stock).Hash -ne $stockHash -or (Get-FileHash -LiteralPath $staged).Hash -ne $newHash) {
    throw 'Original backup or staged animation package did not pass verification.'
}
if ($Queue) {
    if ((Get-FileHash -LiteralPath $archive).Hash -notin @($stockHash,$newHash)) { throw 'Application version changed.' }
    if (-not (Test-Path -LiteralPath $runKey)) { New-Item -Path $runKey -Force | Out-Null }
    $saved = (Get-Item -LiteralPath $runKey).GetValue($valueName,$null)
    if ($saved -and $saved -ne $command) { throw 'An unrelated RunOnce entry already uses this name.' }
    if ([IO.File]::Exists($cancel)) { [IO.File]::Delete($cancel) }
    New-ItemProperty -LiteralPath $runKey -Name $valueName -Value $command -PropertyType String -Force | Out-Null
    Write-State 'queued' 'Waiting for the current application to release its original resource archive.'
    $job = Start-Process -FilePath $powershell -ArgumentList $arguments -WindowStyle Hidden -PassThru
    Write-Output ("Queued single-use installer PID " + $job.Id)
    return
}
$mutex = New-Object Threading.Mutex($false, 'Local\AntigravityNativeStartupInstall_2322')
$owned = $false
$tempArchive = Join-Path (Split-Path $archive) ('native-startup-' + $PID + '.tmp')
$previous = Join-Path (Split-Path $archive) ('native-startup-previous-' + $PID + '.tmp')
try {
    try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
    if (-not $owned) { return }
    Write-State 'waiting-for-exit' 'The open application stays running. Installation resumes when Windows releases the archive.'
    while ($true) {
        if ([IO.File]::Exists($cancel)) { Clear-Resume; return }
        try {
            $handle = [IO.File]::Open($archive, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
            $handle.Dispose()
        } catch [IO.IOException] {
            $code = $_.Exception.GetBaseException().HResult -band 65535
            if ($code -notin @(32,33)) { throw }
            Start-Sleep -Milliseconds 450
            continue
        }
        $current = (Get-FileHash -LiteralPath $archive).Hash
        if ($current -eq $newHash) { break }
        if ($current -ne $stockHash) {
            Write-State 'stopped-version-changed' 'The installed resource is different. The application was left as found.'
            Clear-Resume
            return
        }
        if (-not [IO.File]::Exists($tempArchive)) {
            [IO.File]::Copy($staged,$tempArchive)
            if ((Get-FileHash -LiteralPath $tempArchive).Hash -ne $newHash) { throw 'Staged package changed since queueing.' }
        }
        try { [IO.File]::Replace($tempArchive,$archive,$previous) } catch [IO.IOException] {
            $code = $_.Exception.GetBaseException().HResult -band 65535
            if ($code -notin @(32,33)) { throw }
            Start-Sleep -Milliseconds 450
            continue
        }
        if ((Get-FileHash -LiteralPath $archive).Hash -ne $newHash -or (Get-FileHash -LiteralPath $previous).Hash -ne $stockHash) {
            [IO.File]::Replace($previous,$archive,$tempArchive)
            throw 'The atomic replacement changed unexpectedly and was rolled back.'
        }
        [IO.File]::Delete($previous)
        break
    }
    Write-State 'installed' 'The verified resource package is installed. The dock directly opens Antigravity.'
    Clear-Resume
} catch {
    Write-State 'failed' ($_.Exception.GetBaseException().Message)
    Clear-Resume
    throw
} finally {
    if ($owned) {
        if ([IO.File]::Exists($tempArchive)) { [IO.File]::Delete($tempArchive) }
        $mutex.ReleaseMutex()
    }
    $mutex.Dispose()
}
