#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  AlreadyPatchedError,
  buildPatchedAsar,
  inspectAsar,
  inspectElectronFuses,
  sha256File,
} from "./asar-patcher.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const NATIVE_DIR = process.env.GEMINI_NATIVE_DIR
  ? path.resolve(process.env.GEMINI_NATIVE_DIR)
  : __dirname;
const ANTIGRAVITY_DIR = process.env.GEMINI_ANTIGRAVITY_DIR
  ? path.resolve(process.env.GEMINI_ANTIGRAVITY_DIR)
  : path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
      "Programs",
      "antigravity"
    );
const EXE_PATH = path.join(ANTIGRAVITY_DIR, "Antigravity.exe");
const RESOURCES_DIR = path.join(ANTIGRAVITY_DIR, "resources");
const ASAR_PATH = path.join(RESOURCES_DIR, "app.asar");

const BACKUPS_DIR = path.join(NATIVE_DIR, "backups");
const BACKUPS_MANIFEST = path.join(BACKUPS_DIR, "manifest.json");
const STAGED_DIR = path.join(NATIVE_DIR, "staged");
const STATUS_PATH = path.join(NATIVE_DIR, "install-status.json");
const LOG_PATH = path.join(NATIVE_DIR, "guardian.log");
const PID_PATH = path.join(NATIVE_DIR, "guardian.pid");
const DISABLED_FLAG = path.join(NATIVE_DIR, "disabled.flag");
const VBS_PATH = path.join(NATIVE_DIR, "AntigravityStartupGuardian.vbs");
const TASK_NAME = "AntigravityStartupGuardian";

const MAX_LOG_BYTES = 256 * 1024;
const MAX_BACKUPS_TO_KEEP = 3;
const RETRY_UNLOCK_MS = 400;
const POLL_FALLBACK_MS = 60_000;
const WATCH_DEBOUNCE_MS = 800;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function appendLog(level, message) {
  const line = `[${new Date().toISOString()}] [${level}] [pid=${process.pid}] ${message}\n`;
  try {
    ensureDir(NATIVE_DIR);
    if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > MAX_LOG_BYTES) {
      const old = fs.readFileSync(LOG_PATH, "utf8");
      fs.writeFileSync(LOG_PATH, old.slice(-Math.floor(MAX_LOG_BYTES / 2)), "utf8");
    }
    fs.appendFileSync(LOG_PATH, line, "utf8");
  } catch {}
}

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeStatus(state, detail, extra = {}) {
  try {
    writeJsonAtomic(STATUS_PATH, {
      state,
      detail,
      timestamp: new Date().toISOString(),
      ...extra,
    });
  } catch (err) {
    appendLog("WARN", `Failed to write status: ${err?.message || err}`);
  }
}

function isLockError(err) {
  const code = err?.code;
  return code === "EBUSY" || code === "EPERM" || code === "EACCES";
}

function cleanupStaleTempFiles() {
  for (const dir of [RESOURCES_DIR, BACKUPS_DIR, STAGED_DIR]) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith("gemini-boot-") && name.endsWith(".tmp")) {
          try {
            fs.unlinkSync(path.join(dir, name));
          } catch {}
        }
      }
    } catch {}
  }
}

function loadManifest() {
  const raw = readJsonSafe(BACKUPS_MANIFEST, { backups: [] });
  const backups = Array.isArray(raw?.backups) ? raw.backups : [];
  return { backups };
}

function saveManifest(manifest) {
  writeJsonAtomic(BACKUPS_MANIFEST, manifest);
}

function ensureStockBackup(info) {
  ensureDir(BACKUPS_DIR);
  const manifest = loadManifest();
  const shortSha = info.sha256.slice(0, 8);
  const safeVer = String(info.version || "unknown").replace(/[^A-Za-z0-9._-]/g, "_");
  const stockFileName = `stock-${safeVer}-${shortSha}.asar`;
  const stockPath = path.join(BACKUPS_DIR, stockFileName);

  const validExisting =
    fs.existsSync(stockPath) && sha256File(stockPath).toLowerCase() === info.sha256.toLowerCase();

  if (!validExisting) {
    const tmpBackup = path.join(BACKUPS_DIR, `${stockFileName}.${process.pid}.tmp`);
    fs.copyFileSync(ASAR_PATH, tmpBackup);
    const copiedHash = sha256File(tmpBackup);
    if (copiedHash.toLowerCase() !== info.sha256.toLowerCase()) {
      try {
        fs.unlinkSync(tmpBackup);
      } catch {}
      throw new Error("Stock ASAR backup hash verification failed.");
    }
    fs.renameSync(tmpBackup, stockPath);
    appendLog("INFO", `Backed up stock ASAR v${info.version} (${shortSha}) -> ${stockFileName}`);
  }

  let entry = manifest.backups.find((b) => b.stockSha256 === info.sha256);
  if (!entry) {
    entry = {
      version: info.version,
      stockSha256: info.sha256,
      patchedSha256: null,
      stockFile: stockFileName,
      createdAt: new Date().toISOString(),
    };
    manifest.backups.push(entry);
  } else {
    entry.version = info.version;
    entry.stockFile = stockFileName;
  }

  // Prune older stock backups while always keeping current stock backup and latest 3.
  const sorted = [...manifest.backups].sort((a, b) =>
    String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
  );
  const keepSet = new Set([info.sha256]);
  for (const item of sorted) {
    if (keepSet.size >= MAX_BACKUPS_TO_KEEP) break;
    keepSet.add(item.stockSha256);
  }
  manifest.backups = manifest.backups.filter((item) => {
    if (keepSet.has(item.stockSha256)) return true;
    const oldFile = path.join(BACKUPS_DIR, item.stockFile || "");
    try {
      if (item.stockFile && fs.existsSync(oldFile)) {
        fs.unlinkSync(oldFile);
      }
    } catch {}
    return false;
  });

  saveManifest(manifest);
  return { stockPath, entry, manifest };
}

function recordPatchedHash(stockSha256, patchedSha256) {
  const manifest = loadManifest();
  const entry = manifest.backups.find((b) => b.stockSha256 === stockSha256);
  if (entry) {
    entry.patchedSha256 = patchedSha256;
    entry.patchedAt = new Date().toISOString();
    saveManifest(manifest);
  }
}

function ensureStagedPackage(stockPath, info) {
  ensureDir(STAGED_DIR);
  const shortSha = info.sha256.slice(0, 8);
  const safeVer = String(info.version || "unknown").replace(/[^A-Za-z0-9._-]/g, "_");
  const stagedPath = path.join(STAGED_DIR, `patched-${safeVer}-${shortSha}.asar`);

  if (fs.existsSync(stagedPath)) {
    try {
      const stagedInfo = inspectAsar(stagedPath);
      if (stagedInfo.patched && stagedInfo.version === info.version) {
        return {
          stagedPath,
          patchedSha256: stagedInfo.sha256,
          mainEntry: stagedInfo.mainEntry,
        };
      }
    } catch {}
    try {
      fs.unlinkSync(stagedPath);
    } catch {}
  }

  const report = buildPatchedAsar(stockPath, stagedPath);
  appendLog(
    "INFO",
    `Built staged patched ASAR v${report.version} (${report.patchedSha256.slice(0, 8)}), modified=[${report.modified.join(", ")}]`
  );
  return {
    stagedPath,
    patchedSha256: report.patchedSha256,
    mainEntry: report.mainEntry,
  };
}

function tryAtomicReplaceAsar(sourceFile, expectedSourceHash, expectedCurrentHash) {
  // Fast lock precheck with zero temp-file writes: if opened exclusively by Antigravity, fails immediately.
  try {
    const fd = fs.openSync(ASAR_PATH, "r+");
    fs.closeSync(fd);
  } catch (err) {
    if (isLockError(err)) {
      return { replaced: false, reason: "locked" };
    }
    throw err;
  }

  const currentHash = sha256File(ASAR_PATH);
  if (expectedCurrentHash && currentHash.toLowerCase() !== expectedCurrentHash.toLowerCase()) {
    return { replaced: false, reason: "changed", currentHash };
  }

  const tempTarget = path.join(RESOURCES_DIR, `gemini-boot-next.${process.pid}.tmp`);
  const tempPrev = path.join(RESOURCES_DIR, `gemini-boot-prev.${process.pid}.tmp`);
  let movedCurrentToPrev = false;

  try {
    fs.copyFileSync(sourceFile, tempTarget);
    const copiedHash = sha256File(tempTarget);
    if (copiedHash.toLowerCase() !== expectedSourceHash.toLowerCase()) {
      throw new Error("Staged ASAR verification failed before replacement.");
    }

    // Rename current app.asar -> tempPrev: on Windows, this fails atomically with EBUSY/EPERM
    // if ANY process has an active handle without FILE_SHARE_DELETE.
    fs.renameSync(ASAR_PATH, tempPrev);
    movedCurrentToPrev = true;

    fs.renameSync(tempTarget, ASAR_PATH);
    const liveHash = sha256File(ASAR_PATH);
    if (liveHash.toLowerCase() !== expectedSourceHash.toLowerCase()) {
      throw new Error("Post-replace ASAR hash mismatch.");
    }

    try {
      fs.unlinkSync(tempPrev);
    } catch {}
    return { replaced: true, liveHash };
  } catch (err) {
    if (movedCurrentToPrev && !fs.existsSync(ASAR_PATH) && fs.existsSync(tempPrev)) {
      try {
        fs.renameSync(tempPrev, ASAR_PATH);
      } catch {}
    }
    try {
      if (fs.existsSync(tempTarget)) fs.unlinkSync(tempTarget);
    } catch {}
    if (isLockError(err)) {
      try {
        if (movedCurrentToPrev && fs.existsSync(tempPrev) && !fs.existsSync(ASAR_PATH)) {
          fs.renameSync(tempPrev, ASAR_PATH);
        }
      } catch {}
      return { replaced: false, reason: "locked" };
    }
    throw err;
  }
}

function cleanupStagedDirectory(keepFile = null) {
  try {
    if (!fs.existsSync(STAGED_DIR)) return;
    for (const name of fs.readdirSync(STAGED_DIR)) {
      const full = path.join(STAGED_DIR, name);
      if (keepFile && path.resolve(full) === path.resolve(keepFile)) continue;
      try {
        fs.unlinkSync(full);
      } catch {}
    }
  } catch {}
}

let isDaemonMode = false;
let unlockRetryTimer = null;
let reconciling = false;
let pendingReconcileTrigger = null;

function stopUnlockRetry() {
  if (unlockRetryTimer) {
    clearInterval(unlockRetryTimer);
    unlockRetryTimer = null;
  }
}

function startUnlockRetry() {
  if (!isDaemonMode || unlockRetryTimer) return;
  unlockRetryTimer = setInterval(() => {
    void reconcile("unlock-retry");
  }, RETRY_UNLOCK_MS);
}

export async function reconcile(trigger = "manual") {
  if (reconciling) {
    pendingReconcileTrigger = trigger;
    return null;
  }
  reconciling = true;
  try {
    cleanupStaleTempFiles();

    if (fs.existsSync(DISABLED_FLAG)) {
      stopUnlockRetry();
      writeStatus("disabled", "Native startup animation is disabled (disabled.flag present).");
      return { state: "disabled" };
    }

    if (!fs.existsSync(EXE_PATH) || !fs.existsSync(ASAR_PATH)) {
      writeStatus("waiting-for-app", "Antigravity installation files are temporarily absent (update in progress).");
      return { state: "waiting-for-app" };
    }

    const fuses = inspectElectronFuses(EXE_PATH);
    if (fuses.enableEmbeddedAsarIntegrityValidation) {
      stopUnlockRetry();
      appendLog("WARN", `Detected EnableEmbeddedAsarIntegrityValidation=1 (wire=${fuses.wire}); aborting ASAR patch.`);
      writeStatus(
        "fuse-blocked",
        "Antigravity enabled embedded ASAR integrity validation; guardian left app.asar untouched.",
        { fuses }
      );
      return { state: "fuse-blocked", fuses };
    }

    const info = inspectAsar(ASAR_PATH);
    if (info.patched) {
      stopUnlockRetry();
      cleanupStagedDirectory();
      const manifest = loadManifest();
      const linked = manifest.backups.find((b) => b.patchedSha256 === info.sha256);
      writeStatus("installed", `Antigravity v${info.version} native startup hook is active.`, {
        version: info.version,
        mainEntry: info.mainEntry,
        patchedSha256: info.sha256,
        stockSha256: linked?.stockSha256 || null,
        hookVersion: "V1",
        trigger,
      });
      return { state: "installed", info };
    }

    // Current app.asar is stock (unpatched) -> ensure backup, build staged package, attempt replacement.
    const { stockPath } = ensureStockBackup(info);
    const staged = ensureStagedPackage(stockPath, info);
    recordPatchedHash(info.sha256, staged.patchedSha256);
    cleanupStagedDirectory(staged.stagedPath);

    const outcome = tryAtomicReplaceAsar(staged.stagedPath, staged.patchedSha256, info.sha256);
    if (outcome.replaced) {
      stopUnlockRetry();
      cleanupStagedDirectory();
      appendLog("INFO", `Installed native startup hook for v${info.version} (${trigger})`);
      writeStatus("installed", `Antigravity v${info.version} native startup hook is active.`, {
        version: info.version,
        mainEntry: staged.mainEntry,
        stockSha256: info.sha256,
        patchedSha256: outcome.liveHash,
        hookVersion: "V1",
        trigger,
      });
      return { state: "installed", version: info.version };
    }

    if (outcome.reason === "locked") {
      startUnlockRetry();
      writeStatus(
        "waiting-for-exit",
        `Antigravity v${info.version} is running and holds app.asar. Hook will apply automatically once exited.`,
        {
          version: info.version,
          mainEntry: staged.mainEntry,
          stockSha256: info.sha256,
          patchedSha256: staged.patchedSha256,
          hookVersion: "V1",
          trigger,
        }
      );
      return { state: "waiting-for-exit", version: info.version };
    }

    return { state: outcome.reason };
  } catch (err) {
    if (err instanceof AlreadyPatchedError) {
      stopUnlockRetry();
      return { state: "installed" };
    }
    if (isLockError(err)) {
      startUnlockRetry();
      writeStatus(
        "waiting-for-exit",
        "Antigravity or updater currently holds an exclusive lock on app.asar. Waiting for release.",
        { trigger }
      );
      return { state: "waiting-for-exit" };
    }
    appendLog("ERROR", `reconcile(${trigger}) failed: ${err?.stack || err?.message || err}`);
    writeStatus("error", err?.message || String(err), { trigger });
    return { state: "error", error: err?.message || String(err) };
  } finally {
    reconciling = false;
    if (pendingReconcileTrigger) {
      const next = pendingReconcileTrigger;
      pendingReconcileTrigger = null;
      setImmediate(() => {
        void reconcile(next);
      });
    }
  }
}

function isGuardianPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
  } catch (err) {
    if (!err || err.code !== "EPERM") return false;
  }
  if (process.platform !== "win32") return true;

  const tl = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 3000,
  });
  if (tl.status === 0 && !String(tl.stdout || "").toLowerCase().includes("node.exe")) {
    return false;
  }
  const cim = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" -ErrorAction SilentlyContinue).CommandLine`,
    ],
    { encoding: "utf8", windowsHide: true, timeout: 4000 }
  );
  const cmd = String(cim.stdout || "");
  if (cmd.includes("startup-guardian.mjs") && cmd.includes("--daemon")) return true;
  if (cmd.trim().length > 0) return false;
  return tl.status === 0 && cim.status !== 0;
}

function readGuardianPid() {
  try {
    if (!fs.existsSync(PID_PATH)) return 0;
    const val = Number.parseInt(fs.readFileSync(PID_PATH, "utf8").trim(), 10);
    return Number.isInteger(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

function stopRunningGuardian() {
  const pid = readGuardianPid();
  if (pid && isGuardianPidAlive(pid)) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline && isGuardianPidAlive(pid)) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80);
    }
    if (isGuardianPidAlive(pid) && process.platform === "win32") {
      try {
        spawnSync("taskkill", ["/PID", String(pid), "/F"], { windowsHide: true, stdio: "ignore", timeout: 3000 });
      } catch {}
    }
  }
  try {
    if (fs.existsSync(PID_PATH)) fs.unlinkSync(PID_PATH);
  } catch {}
}

function clearLegacyRunOnce() {
  if (process.platform !== "win32" || process.env.GEMINI_ANTIGRAVITY_DIR) return;
  try {
    spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Remove-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' -Name 'Antigravity - finish native startup animation update' -ErrorAction SilentlyContinue",
      ],
      { windowsHide: true, stdio: "ignore", timeout: 3000 }
    );
  } catch {}
}

function unregisterScheduledTask() {
  if (process.platform !== "win32" || process.env.GEMINI_ANTIGRAVITY_DIR) return;
  try {
    spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Unregister-ScheduledTask -TaskName '${TASK_NAME}' -Confirm:$false -ErrorAction SilentlyContinue`,
      ],
      { windowsHide: true, stdio: "ignore", timeout: 5000 }
    );
  } catch {}
}

export function registerScheduledTask() {
  if (process.platform !== "win32" || process.env.GEMINI_ANTIGRAVITY_DIR) return;
  const cmd = [
    `$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '//B //NoLogo "${VBS_PATH}"'`,
    "$t1 = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME",
    "$t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 10)",
    "$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew",
    `Register-ScheduledTask -TaskName '${TASK_NAME}' -Action $action -Trigger @($t1,$t2) -Settings $settings -Force | Out-Null`,
  ].join("; ");
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd], {
    windowsHide: true,
    stdio: "pipe",
  });
}

function startViaScheduledTask() {
  if (process.platform !== "win32" || process.env.GEMINI_ANTIGRAVITY_DIR) {
    runEnsure();
    return;
  }
  const existingPid = readGuardianPid();
  if (existingPid && isGuardianPidAlive(existingPid)) {
    return;
  }
  execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", `Start-ScheduledTask -TaskName '${TASK_NAME}'`],
    { windowsHide: true, stdio: "pipe" }
  );
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const newPid = readGuardianPid();
    if (newPid && newPid !== existingPid && isGuardianPidAlive(newPid)) {
      return;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80);
  }
}

function runEnsure() {
  const existingPid = readGuardianPid();
  if (existingPid && isGuardianPidAlive(existingPid)) {
    return;
  }
  ensureDir(NATIVE_DIR);
  const child = spawn(process.execPath, [__filename, "--daemon"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: process.env,
  });
  child.unref();

  const deadline = Date.now() + 3500;
  while (Date.now() < deadline) {
    const newPid = readGuardianPid();
    if (newPid && newPid !== existingPid && isGuardianPidAlive(newPid)) {
      break;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
  }
}

async function runDaemon() {
  isDaemonMode = true;
  stopRunningGuardian();
  ensureDir(NATIVE_DIR);
  fs.writeFileSync(PID_PATH, String(process.pid), "utf8");
  clearLegacyRunOnce();

  const cleanup = () => {
    stopUnlockRetry();
    try {
      if (fs.existsSync(PID_PATH) && fs.readFileSync(PID_PATH, "utf8").trim() === String(process.pid)) {
        fs.unlinkSync(PID_PATH);
      }
    } catch {}
  };
  process.on("SIGINT", () => {
    cleanup();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(0);
  });
  process.on("exit", cleanup);

  appendLog("INFO", `Startup guardian daemon started (target=${ASAR_PATH})`);
  await reconcile("startup");

  let debounceTimer = null;
  let resWatcher = null;
  let parentWatcher = null;
  let lastSig = "";

  function currentAsarSig() {
    try {
      const st = fs.statSync(ASAR_PATH);
      return `${st.size}:${Math.trunc(st.mtimeMs)}`;
    } catch {
      return "missing";
    }
  }
  lastSig = currentAsarSig();

  function scheduleWatchReconcile(reason) {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      lastSig = currentAsarSig();
      void reconcile(reason);
    }, WATCH_DEBOUNCE_MS);
  }

  function attachResourceWatcher() {
    if (resWatcher) {
      try {
        resWatcher.close();
      } catch {}
      resWatcher = null;
    }
    if (!fs.existsSync(RESOURCES_DIR)) return;
    try {
      resWatcher = fs.watch(RESOURCES_DIR, (_eventType, filename) => {
        if (!filename || String(filename).toLowerCase() === "app.asar") {
          scheduleWatchReconcile("fs-watch");
        }
      });
      resWatcher.on("error", () => {
        try {
          resWatcher?.close();
        } catch {}
        resWatcher = null;
      });
    } catch {}
  }

  function attachParentWatcher() {
    if (!fs.existsSync(ANTIGRAVITY_DIR)) return;
    try {
      parentWatcher = fs.watch(ANTIGRAVITY_DIR, (_eventType, filename) => {
        if (!filename || String(filename).toLowerCase() === "resources") {
          setTimeout(() => {
            attachResourceWatcher();
            scheduleWatchReconcile("parent-watch");
          }, 500);
        }
      });
      parentWatcher.on("error", () => {
        try {
          parentWatcher?.close();
        } catch {}
        parentWatcher = null;
      });
    } catch {}
  }

  attachResourceWatcher();
  attachParentWatcher();

  setInterval(() => {
    if (!resWatcher && fs.existsSync(RESOURCES_DIR)) {
      attachResourceWatcher();
    }
    const sig = currentAsarSig();
    if (sig !== lastSig) {
      lastSig = sig;
      void reconcile("poll");
    }
  }, POLL_FALLBACK_MS);
}

function runRestore() {
  ensureDir(NATIVE_DIR);
  fs.writeFileSync(DISABLED_FLAG, `Disabled at ${new Date().toISOString()}\n`, "utf8");
  stopRunningGuardian();
  unregisterScheduledTask();
  clearLegacyRunOnce();
  cleanupStaleTempFiles();
  cleanupStagedDirectory();

  if (!fs.existsSync(ASAR_PATH)) {
    writeStatus("stock", "Antigravity app.asar not found; guardian disabled.");
    return { state: "stock" };
  }

  const info = inspectAsar(ASAR_PATH);
  if (!info.patched) {
    writeStatus("stock", `Antigravity v${info.version} is already running stock startup.`);
    return { state: "stock", version: info.version };
  }

  const manifest = loadManifest();
  const match =
    manifest.backups.find((b) => b.patchedSha256 === info.sha256) ||
    manifest.backups.find((b) => b.version === info.version);
  if (!match || !match.stockFile) {
    throw new Error(`No matching stock backup found for patched ASAR v${info.version} (${info.sha256.slice(0, 8)}).`);
  }
  const stockPath = path.join(BACKUPS_DIR, match.stockFile);
  if (!fs.existsSync(stockPath)) {
    throw new Error(`Missing stock backup file: ${stockPath}`);
  }
  const actualStockHash = sha256File(stockPath);
  if (actualStockHash.toLowerCase() !== match.stockSha256.toLowerCase()) {
    throw new Error(`Stock backup integrity verification failed: ${stockPath}`);
  }

  const outcome = tryAtomicReplaceAsar(stockPath, match.stockSha256, info.sha256);
  if (!outcome.replaced) {
    if (outcome.reason === "locked") {
      throw new Error("Antigravity is still running and locks app.asar. Close Antigravity normally, then run restore again.");
    }
    throw new Error(`Unable to restore app.asar (${outcome.reason}).`);
  }

  appendLog("INFO", `Restored stock ASAR v${info.version} (${match.stockSha256.slice(0, 8)})`);
  writeStatus("restored-stock", `Restored stock Antigravity v${info.version} startup.`, {
    version: info.version,
    stockSha256: match.stockSha256,
  });
  return { state: "restored-stock", version: info.version, stockSha256: match.stockSha256 };
}

async function runEnable() {
  if (fs.existsSync(DISABLED_FLAG)) {
    fs.unlinkSync(DISABLED_FLAG);
  }
  const res = await reconcile("enable");
  if (process.platform === "win32" && !process.env.GEMINI_ANTIGRAVITY_DIR) {
    registerScheduledTask();
    startViaScheduledTask();
  } else {
    runEnsure();
  }
  return res;
}

function printStatus() {
  const pid = readGuardianPid();
  const guardianRunning = Boolean(pid && isGuardianPidAlive(pid));
  const disabled = fs.existsSync(DISABLED_FLAG);
  const exeExists = fs.existsSync(EXE_PATH);
  const asarExists = fs.existsSync(ASAR_PATH);
  const fuses = exeExists ? inspectElectronFuses(EXE_PATH) : null;
  const asarInfo = asarExists ? inspectAsar(ASAR_PATH) : null;
  const statusFile = readJsonSafe(STATUS_PATH, null);
  const manifest = loadManifest();

  let taskInfo = null;
  if (process.platform === "win32" && !process.env.GEMINI_ANTIGRAVITY_DIR) {
    try {
      const res = spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `$t = Get-ScheduledTask -TaskName '${TASK_NAME}' -ErrorAction SilentlyContinue; if ($t) { @{ TaskName=$t.TaskName; State=[string]$t.State } | ConvertTo-Json -Compress }`,
        ],
        { encoding: "utf8", windowsHide: true, timeout: 4000 }
      );
      if (res.stdout && res.stdout.trim()) {
        taskInfo = JSON.parse(res.stdout.trim());
      }
    } catch {}
  }

  const out = {
    guardianRunning,
    guardianPid: guardianRunning ? pid : null,
    disabled,
    scheduledTask: taskInfo,
    fuses,
    asar: asarInfo,
    installStatus: statusFile,
    backupCount: manifest.backups.length,
    backups: manifest.backups,
  };
  console.log(JSON.stringify(out, null, 2));
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--daemon")) {
    await runDaemon();
    return;
  }
  if (args.has("--ensure")) {
    runEnsure();
    return;
  }
  if (args.has("--reconcile")) {
    const res = await reconcile("cli");
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (args.has("--enable")) {
    const res = await runEnable();
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (args.has("--restore")) {
    const res = runRestore();
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (args.has("--register-task")) {
    registerScheduledTask();
    console.log(JSON.stringify({ registered: true, taskName: TASK_NAME }, null, 2));
    return;
  }
  if (args.has("--status") || args.size === 0) {
    printStatus();
    return;
  }
  console.error("Unknown arguments. Supported: --daemon | --ensure | --reconcile | --enable | --restore | --register-task | --status");
  process.exitCode = 1;
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();

if (isCli) {
  main().catch((err) => {
    console.error(err?.message || err);
    process.exitCode = 1;
  });
}
