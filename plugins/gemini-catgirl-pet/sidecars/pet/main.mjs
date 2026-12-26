/**
 * Unified Node 24 Antigravity Sidecar owning:
 *  1) Hardened dual-track state engine (Hook UDP + read-only SQLite + transcript tail)
 *  2) Native Antigravity Desktop top-right titlebar toggle button (via CDP)
 *  3) Stealth full-desktop floating overlay child process (desktop_overlay.py)
 */
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { CID_RE, PetStateEngine } from '../../lib/state-engine.mjs';

const VERSION = '3.1.1-hybrid';
const POLL_MS = 3500;
const CDP_TIMEOUT_MS = 4500;

function isUsableBinary(filePath) {
  if (!filePath) return false;
  try {
    const st = statSync(filePath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

function resolvePythonBinary(preferWindowless = process.platform === 'win32') {
  const envCandidates = preferWindowless
    ? [process.env.GEMINI_PET_PYTHONW, process.env.GEMINI_PET_PYTHON]
    : [process.env.GEMINI_PET_PYTHON, process.env.GEMINI_PET_PYTHONW];
  for (const envBin of envCandidates) {
    if (envBin && isUsableBinary(envBin)) return envBin;
  }

  const isWin = process.platform === 'win32';
  const names = isWin
    ? (preferWindowless ? ['pythonw.exe', 'python.exe'] : ['python.exe', 'pythonw.exe'])
    : ['python3', 'python'];

  // 1. Respect PATH first (supports venv / user-selected Python with PySide6)
  const pathEntries = (process.env.PATH || '').split(delimiter).filter(Boolean);
  let windowsAppsFallback = '';
  for (const dir of pathEntries) {
    for (const exe of names) {
      const candidate = join(dir, exe);
      if (!isUsableBinary(candidate)) continue;
      if (isWin && /\\Microsoft\\WindowsApps(?:\\|$)/i.test(dir)) {
        if (!windowsAppsFallback) windowsAppsFallback = candidate;
        continue;
      }
      return candidate;
    }
  }

  // 2. Fallback to standard Windows per-user & system Python install locations
  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
    const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const searchRoots = [
      { dir: join(localAppData, 'Programs', 'Python'), re: /^Python3\d+$/i },
      { dir: join(localAppData, 'Python'), re: /^(?:Python3\d+|pythoncore-\d+\.\d+.*)$/i },
      { dir: join(progFiles, 'Python'), re: /^Python3\d+$/i },
      { dir: progFiles, re: /^Python3\d+$/i },
    ];
    for (const { dir, re } of searchRoots) {
      if (!existsSync(dir)) continue;
      try {
        const subdirs = readdirSync(dir)
          .filter(d => re.test(d))
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const sub of subdirs) {
          for (const exe of names) {
            const candidate = join(dir, sub, exe);
            if (isUsableBinary(candidate)) return candidate;
          }
        }
      } catch {}
    }
  }

  if (windowsAppsFallback) return windowsAppsFallback;
  return isWin ? (preferWindowless ? 'pythonw' : 'python') : 'python3';
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(__dirname, '..', '..');
const TOGGLE_SCRIPT_PATH = join(PLUGIN_ROOT, 'lib', 'client-toggle.js');
const OVERLAY_SCRIPT_PATH = join(PLUGIN_ROOT, 'scripts', 'desktop_overlay.py');
const DATA_DIR = process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'gemini-catgirl-pet');
const STATUS_FILE = join(DATA_DIR, 'status.json');

const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?|(?:\s|^)(?:\((?:SSH|WSL):\s*[^)]+\)|\[(?:SSH|WSL):\s*[^\]]+\]))$/;
const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|automations)(?:\/|$)/;

function resolveUserDataDir() {
  if (process.env.ANTIGRAVITY_USER_DATA_DIR) return process.env.ANTIGRAVITY_USER_DATA_DIR;
  if (process.platform === 'win32') return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Antigravity');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Antigravity');
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Antigravity');
}

function resolveDevToolsPortFile() {
  return (
    process.env.ANTIGRAVITY_CDP_PORT_FILE ||
    process.env.AGY_BROWSER_ACTIVE_PORT_FILE ||
    join(resolveUserDataDir(), 'DevToolsActivePort')
  );
}

function isLoopbackHubTarget(target) {
  if (!target || target.type !== 'page' || !target.url || !target.webSocketDebuggerUrl) return false;
  try {
    const url = new URL(target.url);
    const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && !url.username && !url.password;
    const okProto = url.protocol === 'https:' || (url.protocol === 'http:' && Number(url.port) > 0);
    if (!isLoopback || !okProto) return false;
    return HUB_TITLE_RE.test(target.title || '') || HUB_PATH_RE.test(url.pathname);
  } catch {
    return false;
  }
}

function writeJsonAtomic(filePath, obj) {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${randomUUID()}.tmp`;
    writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    try {
      renameSync(tmp, filePath);
    } catch {
      try { unlinkSync(tmp); } catch {}
      writeFileSync(filePath, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    }
  } catch {}
}

function connectCdp(wsUrl, onBindingCalled) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    let seq = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { socket.close(); } catch {}
        reject(new Error('CDP connect timeout'));
      }
    }, CDP_TIMEOUT_MS);

    const failAll = err => {
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(err);
      }
      pending.clear();
    };

    socket.addEventListener('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('CDP socket error'));
      }
    });
    socket.addEventListener('close', () => failAll(new Error('CDP socket closed')));
    socket.addEventListener('message', event => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.method === 'Runtime.bindingCalled' && typeof onBindingCalled === 'function') {
        try { onBindingCalled(msg.params); } catch {}
        return;
      }
      const entry = pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(msg.id);
      if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
      else entry.resolve(msg.result);
    });

    socket.addEventListener('open', () => {
      settled = true;
      clearTimeout(timer);
      resolve({
        socket,
        send(method, params = {}, timeoutMs = CDP_TIMEOUT_MS) {
          if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP closed'));
          const id = ++seq;
          return new Promise((res, rej) => {
            const ct = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`CDP timeout: ${method}`));
            }, timeoutMs);
            pending.set(id, { resolve: res, reject: rej, timer: ct });
            try {
              socket.send(JSON.stringify({ id, method, params }));
            } catch (err) {
              clearTimeout(ct);
              pending.delete(id);
              rej(err);
            }
          });
        },
        close() {
          try { socket.close(); } catch {}
        },
      });
    });
  });
}

async function listHubTargets() {
  const raw = readFileSync(resolveDevToolsPortFile(), 'utf8');
  const port = Number(raw.split(/\r?\n/)[0]?.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid DevToolsActivePort');
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(CDP_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`CDP HTTP ${res.status}`);
  const targets = await res.json();
  if (!Array.isArray(targets)) throw new Error('Invalid CDP list');
  return targets.filter(isLoopbackHubTarget);
}

async function runDaemon() {
  mkdirSync(DATA_DIR, { recursive: true });
  const clients = new Map();
  let buttonMountedTargets = 0;
  let overlayProc = null;
  let overlayStdoutBuf = '';
  let overlayError = '';
  let overlayRestartTimer = null;
  let overlayBackoffMs = 2500;
  let overlayStartedAt = 0;
  let stopped = false;
  let polling = false;
  let lastError = '';

  const engine = new PetStateEngine({
    dataDir: DATA_DIR,
    getRuntimeMeta: () => ({
      version: VERSION,
      connectedTargets: clients.size,
      buttonMountedTargets,
      overlayPid: overlayProc?.pid || 0,
    }),
  });

  // Atomic TOCTOU-free singleton via exclusive UDP 47629 bind!
  const started = await engine.start();
  if (!started) {
    process.exit(0);
  }

  const pushToOverlay = snap => {
    if (!overlayProc || !overlayProc.stdin || overlayProc.stdin.destroyed) return;
    try {
      overlayProc.stdin.write(JSON.stringify(snap) + '\n');
    } catch {}
  };

  const broadcastTitlebar = () => {
    const summary = engine.getTitlebarSummary();
    const expr = `globalThis.__agyGeminiPetToggle?.setStatus?.(${JSON.stringify(summary)});`;
    for (const [id, client] of clients) {
      if (client.socket.readyState !== WebSocket.OPEN) {
        clients.delete(id);
        continue;
      }
      client.send('Runtime.evaluate', { expression: expr }, 2000).catch(() => {});
    }
  };

  const navigateInHub = cid => {
    if (!CID_RE.test(String(cid || ''))) return;
    const expr = `globalThis.__agyGeminiPetToggle?.navigate?.(${JSON.stringify(cid)});`;
    for (const client of clients.values()) {
      if (client.socket.readyState === WebSocket.OPEN) {
        client.send('Runtime.evaluate', { expression: expr }, 2000).catch(() => {});
      }
    }
  };

  const spawnOverlay = () => {
    if (stopped || overlayProc) return;
    const pyBin = resolvePythonBinary(process.platform === 'win32');
    try {
      const child = spawn(pyBin, [OVERLAY_SCRIPT_PATH], {
        cwd: join(PLUGIN_ROOT, 'scripts'),
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      });
      overlayProc = child;
      overlayStdoutBuf = '';
      overlayError = '';
      overlayStartedAt = Date.now();
      child.stdin.on('error', () => {});
      child.stdout.on('error', () => {});
      child.stderr.on('error', () => {});
      child.stderr.on('data', chunk => {
        overlayError = (overlayError + chunk.toString('utf8')).slice(-400);
      });

      child.stdout.on('data', chunk => {
        overlayStdoutBuf += chunk.toString('utf8');
        let nl;
        while ((nl = overlayStdoutBuf.indexOf('\n')) >= 0) {
          const line = overlayStdoutBuf.slice(0, nl).trim();
          overlayStdoutBuf = overlayStdoutBuf.slice(nl + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.action === 'updateSettings' && msg.patch) engine.updateSettings(msg.patch);
            else if (msg.action === 'selectCharacter' && typeof msg.characterId === 'string') engine.selectCharacter(msg.characterId);
            else if (msg.action === 'clearUnread') engine.clearUnread();
            else if (msg.action === 'resetPos') engine.resetPosition();
          } catch {}
        }
      });

      child.on('exit', () => {
        if (overlayProc === child) overlayProc = null;
        if (!stopped) {
          overlayBackoffMs = Date.now() - overlayStartedAt >= 20000 ? 2500 : Math.min(30000, overlayBackoffMs * 2);
          clearTimeout(overlayRestartTimer);
          overlayRestartTimer = setTimeout(spawnOverlay, overlayBackoffMs);
        }
      });

      child.on('error', () => {
        if (overlayProc === child) overlayProc = null;
      });

      // Hydrate initial state immediately
      pushToOverlay(engine.getSnapshot());
    } catch (err) {
      lastError = err.message;
    }
  };

  engine.on('state', snap => {
    pushToOverlay(snap);
    broadcastTitlebar();
  });

  const handleRpc = params => {
    if (params?.name !== '__agyGeminiPetRpc') return;
    let msg;
    try { msg = JSON.parse(params.payload || '{}'); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.action === 'toggleVisible') engine.toggleVisible();
    else if (msg.action === 'selectCharacter' && typeof msg.characterId === 'string') engine.selectCharacter(msg.characterId);
    else if (msg.action === 'updateSettings' && msg.patch) engine.updateSettings(msg.patch);
    else if (msg.action === 'clearUnread') engine.clearUnread();
  };

  const attachTarget = async (target, toggleSrc) => {
    const client = await connectCdp(target.webSocketDebuggerUrl, handleRpc);
    try {
      client.endpoint = target.webSocketDebuggerUrl;
      client.origin = new URL(target.url).origin;
      await client.send('Runtime.enable');
      await client.send('Runtime.addBinding', { name: '__agyGeminiPetRpc' });
      const ev = await client.send('Runtime.evaluate', { expression: toggleSrc }, 6000);
      if (ev?.exceptionDetails) throw new Error(ev.exceptionDetails.text || 'Toggle eval error');
      const summary = engine.getTitlebarSummary();
      await client.send('Runtime.evaluate', {
        expression: `globalThis.__agyGeminiPetToggle?.setStatus?.(${JSON.stringify(summary)});`,
      }, 2000);
      clients.set(target.id, client);
      return client;
    } catch (err) {
      client.close();
      throw err;
    }
  };

  const readToggleInfo = async client => {
    const res = await client.send('Runtime.evaluate', {
      expression: 'globalThis.__agyGeminiPetToggle ? { version: globalThis.__agyGeminiPetToggle.version, mounted: globalThis.__agyGeminiPetToggle.mounted, inToolbar: globalThis.__agyGeminiPetToggle.inToolbar } : null',
      returnByValue: true,
    });
    return res?.result?.value || null;
  };

  const poll = async () => {
    if (stopped || polling) return;
    polling = true;
    try {
      const toggleSrc = readFileSync(TOGGLE_SCRIPT_PATH, 'utf8');
      const hubs = await listHubTargets();
      const liveIds = new Set(hubs.map(t => t.id));

      for (const [id, client] of clients) {
        if (!liveIds.has(id)) {
          client.close();
          clients.delete(id);
        }
      }

      let mounted = 0;
      for (const target of hubs) {
        let client = clients.get(target.id);
        try {
          const origin = new URL(target.url).origin;
          if (client && (client.origin !== origin || client.endpoint !== target.webSocketDebuggerUrl || client.socket.readyState !== WebSocket.OPEN)) {
            client.close();
            clients.delete(target.id);
            client = null;
          }
          if (!client) {
            client = await attachTarget(target, toggleSrc);
          } else {
            const info = await readToggleInfo(client);
            if (!info || info.version !== VERSION || !info.mounted) {
              await client.send('Runtime.evaluate', { expression: toggleSrc }, 6000);
              await client.send('Runtime.evaluate', {
                expression: `globalThis.__agyGeminiPetToggle?.setStatus?.(${JSON.stringify(engine.getTitlebarSummary())});`,
              }, 2000);
            }
          }
          const finalInfo = await readToggleInfo(client);
          if (finalInfo?.mounted) mounted += 1;
        } catch (err) {
          lastError = err.message;
          clients.get(target.id)?.close();
          clients.delete(target.id);
        }
      }
      buttonMountedTargets = mounted;
      lastError = '';
      writeJsonAtomic(STATUS_FILE, {
        version: VERSION,
        pid: process.pid,
        overlayPid: overlayProc?.pid || 0,
        overlayError,
        updatedAt: new Date().toISOString(),
        connectedTargets: clients.size,
        buttonMountedTargets,
        lastError,
      });
    } catch (err) {
      lastError = err.message;
      writeJsonAtomic(STATUS_FILE, {
        version: VERSION,
        pid: process.pid,
        overlayPid: overlayProc?.pid || 0,
        overlayError,
        updatedAt: new Date().toISOString(),
        connectedTargets: clients.size,
        buttonMountedTargets: 0,
        lastError,
      });
    } finally {
      polling = false;
    }
  };

  let timer = null;
  const shutdown = async () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(overlayRestartTimer);
    if (timer) clearInterval(timer);
    engine.stop();
    if (overlayProc) {
      const child = overlayProc;
      overlayProc = null;
      await new Promise(resolve => {
        const done = () => { clearTimeout(kt); resolve(); };
        child.once('exit', done);
        const kt = setTimeout(() => { try { child.kill(); } catch {} resolve(); }, 800);
        try { child.stdin.write('{"_cmd":"quit"}\n'); } catch {}
        try { child.stdin.end(); } catch {}
      });
    }
    await Promise.allSettled(
      [...clients.values()].map(async client => {
        try {
          await client.send('Runtime.evaluate', {
            expression: 'try { globalThis.__agyGeminiPetToggle?.dispose?.(); } catch {}',
          }, 1000);
        } catch {}
        client.close();
      }),
    );
    clients.clear();
    process.exit(0);
  };

  engine.on('shutdown', () => { void shutdown(); });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { void shutdown(); });
  }

  spawnOverlay();
  await poll();
  timer = setInterval(() => { void poll(); }, POLL_MS);
}

void runDaemon();
