/**
 * Hardened zero-dependency Node 24 dual-track state engine for the Codex-style
 * Antigravity-owned Gemini Catgirl desktop companion.
 *
 * Security & reliability guarantees:
 *  - Strict conversationId allowlist (^[A-Za-z0-9_-]{1,128}$)
 *  - Bounded task map (max 64) + truncated hook strings
 *  - Session random controlToken required for SHUTDOWN & TEST_NOTIFY
 *  - Async exclusive UDP bind acts as TOCTOU-free singleton gate
 *  - Per-entry waiting deduplication (immune to stepIdx vs step_count drift)
 *  - Preserves Hook requestFeedback waiting state when DB lags
 *  - LRU _tailCache eviction so active conversations stay cached
 */
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_CHARACTER_ID, getCharacterMeta, isValidCharacterId } from './characters.mjs';

export const UDP_HOST = '127.0.0.1';
export const UDP_PORT = 47629;
export const CID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const AGY_ROOT = join(homedir(), '.gemini', 'antigravity');
const DEFAULT_DB_PATH = join(AGY_ROOT, 'conversation_summaries.db');
const DEFAULT_BRAIN_DIR = join(AGY_ROOT, 'brain');
const DEFAULT_DATA_DIR = join(AGY_ROOT, 'plugin_data', 'gemini-catgirl-pet');

const REVIEW_TOOLS = new Set([
  'read_file', 'search_web', 'list_resources', 'read_resource',
  'search_marketplace', 'list_plugin_accounts', 'manage_subagents', 'manage_task',
]);

const TOOL_LABELS = {
  read_file: '查阅文件',
  edit_file: '编辑代码',
  write_file: '写入文件',
  run_command: '执行命令',
  search_web: '检索资料',
  invoke_subagent: '调度子代理',
  call_mcp_tool: '调用工具',
  ask_question: '等你回答',
  update_focus: '推进步骤',
  send_message: '传递消息',
  exit_plan_mode: '开始执行',
  enter_plan_mode: '重新规划',
};

const MAX_TASKS = 64;
const GRACE_COMPLETE_MS = 4500;
const MIN_COMPLETE_ELAPSED_MS = 3000;
const MIN_COMPLETE_STEPS_DELTA = 2;
const STALE_ACTIVE_TIMEOUT_MS = 600_000;
const ERROR_DISPLAY_MS = 6500;
const CELEBRATE_DISPLAY_MS = 5000;
const NOTICE_COMPLETE_MS = 6500;
const NOTICE_ERROR_MS = 7500;

export const DEFAULT_SETTINGS = Object.freeze({
  character: DEFAULT_CHARACTER_ID,
  mode: 'full',       // 'full' | 'mini' | 'hidden'
  size: 'md',         // 'sm' | 'md' | 'lg'
  soundEnabled: true,
  bubbleEnabled: true,
  posX: null,         // desktop logical coords (null = default bottom-right)
  posY: null,
});

function sanitizeSettings(raw, fallback = DEFAULT_SETTINGS) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const character = isValidCharacterId(src.character) ? src.character : fallback.character;
  const mode = ['full', 'mini', 'hidden'].includes(src.mode) ? src.mode : fallback.mode;
  const size = ['sm', 'md', 'lg'].includes(src.size) ? src.size : fallback.size;
  const soundEnabled = typeof src.soundEnabled === 'boolean' ? src.soundEnabled : fallback.soundEnabled;
  const bubbleEnabled = typeof src.bubbleEnabled === 'boolean' ? src.bubbleEnabled : fallback.bubbleEnabled;
  const normCoord = (v, def) => {
    if (v === null) return null;
    if (v === undefined) return def;
    const n = Number(v);
    if (!Number.isFinite(n) || n < -4096 || n > 16384) return def;
    return Math.round(n);
  };
  return {
    character,
    mode,
    size,
    soundEnabled,
    bubbleEnabled,
    posX: normCoord(src.posX, fallback.posX),
    posY: normCoord(src.posY, fallback.posY),
  };
}

function atomicWriteJson(filePath, data, mode = 0o600) {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${randomUUID()}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode });
    try {
      renameSync(tmp, filePath);
    } catch {
      try { unlinkSync(tmp); } catch {}
      writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode });
    }
  } catch {}
}

function cleanSnippet(text, maxLen = 60) {
  if (!text) return '';
  const cleaned = String(text).replace(/[`*_#>\[\]]+/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length > maxLen) return cleaned.slice(0, maxLen - 1).trimEnd() + '…';
  return cleaned;
}

function isValidCid(cid) {
  return typeof cid === 'string' && CID_RE.test(cid);
}

function extractWorkspaceName(raw) {
  if (!raw) return '';
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr) && arr.length > 0) {
      let decoded = decodeURIComponent(String(arr[0]));
      if (decoded.startsWith('file:///')) decoded = decoded.slice(8);
      const parts = decoded.replace(/[/\\]+$/, '').split(/[/\\]/);
      return (parts.at(-1) || '').slice(0, 28);
    }
  } catch {}
  return '';
}

function parseIsoMs(raw) {
  if (!raw) return 0;
  let text = String(raw).trim().replace(' ', 'T');
  if (text.endsWith('Z')) text = text.slice(0, -1) + '+00:00';
  const dot = text.indexOf('.');
  if (dot >= 0) {
    const after = text.slice(dot + 1);
    const tzIdx = Math.max(after.indexOf('+'), after.indexOf('-'));
    if (tzIdx >= 0) {
      const ms = after.slice(0, tzIdx).slice(0, 3).padEnd(3, '0');
      text = `${text.slice(0, dot)}.${ms}${after.slice(tzIdx)}`;
    } else {
      text = `${text.slice(0, dot)}.${after.slice(0, 3).padEnd(3, '0')}`;
    }
  }
  const t = Date.parse(text);
  return Number.isFinite(t) ? t : 0;
}

function inspectTranscriptTail(brainDir, cid, maxBytes = 32768) {
  const info = {
    focus: '',
    lastTool: '',
    waitingQuestion: false,
    waitingFeedback: false,
    questionPreview: '',
    lastReply: '',
    lastError: '',
  };
  if (!isValidCid(cid)) return info;
  const tpath = join(brainDir, cid, '.system_generated', 'logs', 'transcript.jsonl');
  if (!existsSync(tpath)) return info;
  let fd = -1;
  let rawText = '';
  try {
    const size = statSync(tpath).size;
    if (size <= 0) return info;
    const readLen = Math.min(size, maxBytes);
    const startPos = size - readLen;
    const buf = Buffer.allocUnsafe(readLen);
    fd = openSync(tpath, 'r');
    const bytesRead = readSync(fd, buf, 0, readLen, startPos);
    let slice = buf.subarray(0, bytesRead);
    if (startPos > 0) {
      const nl = slice.indexOf(10);
      if (nl >= 0) slice = slice.subarray(nl + 1);
    }
    rawText = slice.toString('utf8');
  } catch {
    return info;
  } finally {
    if (fd >= 0) {
      try { closeSync(fd); } catch {}
    }
  }

  const lines = rawText.split(/\r?\n/);
  let lastUserIdx = -1;
  let lastAskIdx = -1;
  let lastFeedbackIdx = -1;
  let lastPostAskProgressIdx = -1;
  let lastPostFeedbackIdx = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    const typ = d.type || '';
    if (typ === 'USER_INPUT') {
      lastUserIdx = i;
      continue;
    }
    if (typ === 'GENERIC') {
      if (lastAskIdx >= 0) lastPostAskProgressIdx = i;
      if (d.error) info.lastError = cleanSnippet(String(d.error), 80);
      continue;
    }
    if (typ === 'PLANNER_RESPONSE') {
      if (lastAskIdx >= 0 && i > lastAskIdx) lastPostAskProgressIdx = i;
      if (lastFeedbackIdx >= 0 && i > lastFeedbackIdx) lastPostFeedbackIdx = i;
      const tcs = Array.isArray(d.tool_calls) ? d.tool_calls : [];
      if (tcs.length > 0) {
        for (const tc of tcs) {
          if (!tc || typeof tc !== 'object') continue;
          const tname = String(tc.name || '');
          const targs = tc.args && typeof tc.args === 'object' ? tc.args : {};
          if (tname === 'update_focus' && targs.focus) {
            info.focus = cleanSnippet(String(targs.focus).replace(/^"|"$/g, ''), 48);
          } else if (tname === 'ask_question') {
            lastAskIdx = i;
            lastPostAskProgressIdx = -1;
            const qs = Array.isArray(targs.questions) ? targs.questions : [];
            if (qs[0] && typeof qs[0] === 'object' && qs[0].question) {
              info.questionPreview = cleanSnippet(String(qs[0].question), 48);
            }
          } else if ((tname === 'write_file' || tname === 'edit_file') && targs.ArtifactMetadata?.RequestFeedback === true) {
            lastFeedbackIdx = i;
            lastPostFeedbackIdx = -1;
          }
          if (tname && tname !== 'update_focus' && tname !== 'update_steps') {
            info.lastTool = tname.slice(0, 48);
          }
        }
      } else if (typeof d.content === 'string' && d.content.trim()) {
        info.lastReply = cleanSnippet(d.content, 58);
      }
    }
  }

  if (lastAskIdx >= 0 && lastAskIdx > lastUserIdx && lastPostAskProgressIdx <= lastAskIdx) {
    info.waitingQuestion = true;
  }
  if (lastFeedbackIdx >= 0 && lastFeedbackIdx > lastUserIdx && lastPostFeedbackIdx <= lastFeedbackIdx) {
    info.waitingFeedback = true;
  }
  return info;
}

export class PetStateEngine extends EventEmitter {
  constructor(options = {}) {
    super();
    this.dbPath = options.dbPath || DEFAULT_DB_PATH;
    this.brainDir = options.brainDir || DEFAULT_BRAIN_DIR;
    this.dataDir = options.dataDir || process.env.PLUGIN_DATA || DEFAULT_DATA_DIR;
    this.settingsPath = join(this.dataDir, 'settings.json');
    this.runtimePath = join(this.dataDir, 'runtime.json');
    this.udpHost = options.udpHost || UDP_HOST;
    this.udpPort = options.udpPort ?? UDP_PORT;
    this.pollIntervalMs = options.pollIntervalMs || 800;
    this.controlToken = options.controlToken || randomUUID();

    mkdirSync(this.dataDir, { recursive: true });
    this._settings = this._loadSettings();
    this._lastVisibleMode = this._settings.mode === 'mini' ? 'mini' : 'full';

    this._tasks = new Map();
    this._waitNotifiedCids = new Set();
    this._lastCompleteNotify = new Map();
    this._lastErrorNotify = new Map();
    this._recentHookStop = new Map();
    this._lastHookMs = new Map();
    this._tailCache = new Map();

    this._firstDbSync = true;
    this._transientMood = '';
    this._transientUntilMs = 0;
    this._unreadCompleted = null;
    this._eventNotice = null;
    this._lastEmittedSig = '';

    this._pollTimer = null;
    this._tickTimer = null;
    this._udpSocket = null;
    this._getRuntimeMeta = options.getRuntimeMeta || (() => ({}));
  }

  _loadSettings() {
    try {
      if (existsSync(this.settingsPath)) {
        const raw = JSON.parse(readFileSync(this.settingsPath, 'utf8'));
        return sanitizeSettings(raw, DEFAULT_SETTINGS);
      }
    } catch {}
    return { ...DEFAULT_SETTINGS };
  }

  getSettings() {
    return { ...this._settings };
  }

  updateSettings(patch) {
    this._settings = sanitizeSettings({ ...this._settings, ...(patch || {}) }, this._settings);
    if (this._settings.mode === 'full' || this._settings.mode === 'mini') {
      this._lastVisibleMode = this._settings.mode;
    }
    atomicWriteJson(this.settingsPath, this._settings);
    this._maybeEmit(true);
    return this.getSettings();
  }

  selectCharacter(characterId) {
    if (!isValidCharacterId(characterId) || this._settings.character === characterId) {
      return this.getSettings();
    }
    return this.updateSettings({ character: characterId });
  }

  toggleVisible() {
    const nextMode = this._settings.mode === 'hidden' ? this._lastVisibleMode : 'hidden';
    return this.updateSettings({ mode: nextMode });
  }

  resetPosition() {
    return this.updateSettings({ posX: null, posY: null });
  }

  clearUnread() {
    if (this._unreadCompleted || (this._eventNotice && this._eventNotice.kind !== 'waiting')) {
      this._unreadCompleted = null;
      if (this._eventNotice && (this._eventNotice.kind === 'completed' || this._eventNotice.kind === 'error')) {
        this._eventNotice = null;
      }
      this._maybeEmit(true);
    }
  }

  _enforceTaskCap() {
    if (this._tasks.size <= MAX_TASKS) return;
    const entries = [...this._tasks.entries()].sort((a, b) => {
      const activeA = a[1].status === 'waiting' || a[1].status === 'running' ? 1 : 0;
      const activeB = b[1].status === 'waiting' || b[1].status === 'running' ? 1 : 0;
      if (activeA !== activeB) return activeA - activeB;
      return a[1].lastUpdateMs - b[1].lastUpdateMs;
    });
    const toRemove = this._tasks.size - MAX_TASKS;
    for (let i = 0; i < toRemove; i += 1) {
      const [cid] = entries[i];
      this._tasks.delete(cid);
      this._waitNotifiedCids.delete(cid);
    }
  }

  _getOrCreateTask(cid) {
    let t = this._tasks.get(cid);
    if (!t) {
      t = {
        conversationId: cid,
        title: '',
        workspace: '',
        status: 'idle',
        stepCount: 0,
        stepStart: 0,
        startedMs: 0,
        lastUpdateMs: Date.now(),
        completedMs: 0,
        currentTool: '',
        currentTarget: '',
        focusText: '',
        lastReply: '',
        lastError: '',
        parentConversationId: '',
        nestingDepth: 0,
        agentName: '',
        waitingReason: '',
        waitingFromFeedback: false,
        waitingEnteredMs: 0,
        activeFromHook: false,
        isSubagent: false,
      };
      this._tasks.set(cid, t);
      this._enforceTaskCap();
    }
    return t;
  }

  _displayTitle(task) {
    if (task.title) return task.title;
    if (task.isSubagent && task.agentName) return `子代理 · ${task.agentName}`;
    if (task.workspace) return `${task.workspace} 对话`;
    return `对话 ${task.conversationId.slice(0, 8)}`;
  }

  _actionSummary(task) {
    if (task.status === 'waiting') return task.waitingReason || '等你确认后继续';
    if (task.status === 'error') return task.lastError || '执行遇到异常';
    if (task.focusText) return task.focusText;
    if (task.currentTool) {
      const label = TOOL_LABELS[task.currentTool.toLowerCase()] || task.currentTool;
      return task.currentTarget ? `${label} · ${task.currentTarget}` : label;
    }
    if (task.status === 'completed') return task.lastReply || '已完成本轮任务';
    return '';
  }

  _elapsedSec(task, nowMs) {
    if ((task.status === 'running' || task.status === 'waiting') && task.startedMs > 0) {
      return Math.max(0, Math.floor((nowMs - task.startedMs) / 1000));
    }
    if (task.status === 'completed' && task.startedMs > 0 && task.completedMs >= task.startedMs) {
      return Math.max(0, Math.floor((task.completedMs - task.startedMs) / 1000));
    }
    return 0;
  }

  _setNotice(kind, title, subtitle, conversationId, ttlMs, sound) {
    this._eventNotice = {
      id: randomUUID().slice(0, 10),
      kind,
      title: cleanSnippet(title, 36),
      subtitle: cleanSnippet(subtitle, 46),
      conversationId: isValidCid(conversationId) ? conversationId : '',
      expiresAt: ttlMs > 0 ? Date.now() + ttlMs : 0,
      sound: sound || '',
    };
  }

  _setTransientMood(mood, durationMs, nowMs = Date.now()) {
    const prev = this._transientMood;
    const prevUntil = this._transientUntilMs;
    this._transientMood = mood;
    if (prev === mood && prevUntil > nowMs) {
      this._transientUntilMs = Math.max(prevUntil, nowMs + durationMs);
    } else {
      this._transientUntilMs = nowMs + durationMs;
    }
  }

  _maybeEmitWaiting(task) {
    const cid = task.conversationId;
    if (this._waitNotifiedCids.has(cid)) return;
    this._waitNotifiedCids.add(cid);
    this._setNotice(
      'waiting',
      this._displayTitle(task),
      task.waitingReason || '等你确认后继续',
      cid,
      0,
      'waiting',
    );
  }

  _maybeEmitError(task, nowMs, message) {
    const cid = task.conversationId;
    if (nowMs - (this._lastErrorNotify.get(cid) || 0) < 8000) return;
    this._lastErrorNotify.set(cid, nowMs);
    this._setTransientMood('error', ERROR_DISPLAY_MS, nowMs);
    this._setNotice('error', this._displayTitle(task), message || '执行遇到异常', cid, NOTICE_ERROR_MS, 'error');
  }

  _markCompleted(task, wasStatus, nowMs, source) {
    task.status = 'completed';
    task.completedMs = nowMs;
    task.waitingReason = '';
    task.waitingFromFeedback = false;
    task.activeFromHook = false;
    const cid = task.conversationId;
    this._waitNotifiedCids.delete(cid);

    if (nowMs - (this._lastCompleteNotify.get(cid) || 0) <= GRACE_COMPLETE_MS) return;
    const elapsedMs = task.startedMs > 0 ? Math.max(0, nowMs - task.startedMs) : 0;
    const deltaSteps = Math.max(0, task.stepCount - task.stepStart);
    if (wasStatus === 'idle' && source === 'hook' && deltaSteps < 1) return;
    if (elapsedMs < MIN_COMPLETE_ELAPSED_MS && deltaSteps < MIN_COMPLETE_STEPS_DELTA) return;

    this._lastCompleteNotify.set(cid, nowMs);
    if (task.isSubagent) return;

    const secs = Math.floor(elapsedMs / 1000);
    const detail = task.lastReply || (secs > 0 ? `耗时 ${secs}s · 点击查看` : `${task.stepCount} 步 · 点击查看`);
    const title = this._displayTitle(task);
    this._unreadCompleted = { conversationId: cid, title, detail, ts: nowMs };
    this._setTransientMood('celebrate', CELEBRATE_DISPLAY_MS, nowMs);
    this._setNotice('completed', title, detail, cid, NOTICE_COMPLETE_MS, 'complete');
  }

  handleHookEvent(payload, nowMs = Date.now()) {
    if (!payload || typeof payload !== 'object') return;
    const event = String(payload.event || '').slice(0, 32);
    const cid = String(payload.conversationId || '');
    if (!isValidCid(cid)) return;

    const task = this._getOrCreateTask(cid);
    const wasStatus = task.status;
    task.lastUpdateMs = nowMs;
    this._lastHookMs.set(cid, nowMs);

    if (payload.workspace) task.workspace = cleanSnippet(String(payload.workspace), 32);
    const step = Number(payload.stepIdx || 0);
    if (Number.isFinite(step) && step > task.stepCount) task.stepCount = Math.floor(step);

    const toolName = String(payload.toolName || '').slice(0, 48);
    const toolTarget = cleanSnippet(String(payload.toolTarget || ''), 56);

    if (event === 'SessionStart' || event === 'PreInvocation') {
      if (task.status !== 'running' && task.status !== 'waiting') {
        task.startedMs = nowMs;
        task.stepStart = task.stepCount;
      }
      task.status = 'running';
      task.activeFromHook = true;
      task.waitingReason = '';
      task.waitingFromFeedback = false;
      task.lastError = '';
      this._waitNotifiedCids.delete(cid);
      if (this._unreadCompleted?.conversationId === cid) this._unreadCompleted = null;
    } else if (event === 'PreToolUse') {
      if (task.status !== 'running' && task.status !== 'waiting') {
        task.startedMs = nowMs;
        task.stepStart = task.stepCount;
      }
      task.activeFromHook = true;
      task.currentTool = toolName;
      task.currentTarget = toolTarget;
      if (toolName === 'update_focus' && toolTarget) task.focusText = toolTarget;
      if (toolName === 'ask_question') {
        task.status = 'waiting';
        task.waitingReason = '等你回答问题';
        task.waitingFromFeedback = false;
        this._maybeEmitWaiting(task);
      } else if (payload.requestFeedback) {
        task.status = 'waiting';
        task.waitingReason = '等你确认方案';
        task.waitingFromFeedback = true;
        task.waitingEnteredMs = nowMs;
        this._maybeEmitWaiting(task);
      } else {
        task.status = 'running';
        task.waitingReason = '';
        task.waitingFromFeedback = false;
        this._waitNotifiedCids.delete(cid);
      }
    } else if (event === 'PostToolUse') {
      const err = String(payload.error || '').trim();
      if (err) {
        task.lastError = cleanSnippet(err, 80);
        this._maybeEmitError(task, nowMs, `${TOOL_LABELS[toolName.toLowerCase()] || toolName}失败`);
      } else if (task.status === 'waiting' && toolName === 'ask_question') {
        task.status = 'running';
        task.waitingReason = '';
        task.waitingFromFeedback = false;
        this._waitNotifiedCids.delete(cid);
      }
    } else if (event === 'PostInvocation') {
      if (task.status !== 'waiting') task.status = 'running';
    } else if (event === 'Stop') {
      const reason = String(payload.stopReason || '').slice(0, 40);
      task.activeFromHook = false;
      this._recentHookStop.set(cid, nowMs);
      this._waitNotifiedCids.delete(cid);
      task.waitingFromFeedback = false;
      if (reason === 'ERROR') {
        task.status = 'error';
        task.completedMs = nowMs;
        this._maybeEmitError(task, nowMs, task.lastError || '执行中途发生错误');
      } else if (reason === 'USER_CANCELED') {
        task.status = 'idle';
        task.waitingReason = '';
      } else {
        this._markCompleted(task, wasStatus, nowMs, 'hook');
      }
    }

    this._maybeEmit();
  }

  handleDbSnapshot(records, nowMs = Date.now()) {
    const seen = new Set();
    for (const rec of records || []) {
      const cid = String(rec.conversationId || '');
      if (!isValidCid(cid)) continue;
      seen.add(cid);
      const task = this._getOrCreateTask(cid);
      const wasStatus = task.status;

      if (rec.title) task.title = cleanSnippet(String(rec.title), 64);
      if (rec.workspace) task.workspace = cleanSnippet(String(rec.workspace), 32);
      task.parentConversationId = isValidCid(rec.parentConversationId) ? String(rec.parentConversationId) : '';
      task.nestingDepth = Number(rec.nestingDepth || 0);
      task.agentName = cleanSnippet(String(rec.agentName || ''), 32);
      task.isSubagent = Boolean(task.parentConversationId || task.nestingDepth > 0 || task.agentName);

      const prevSteps = task.stepCount;
      const steps = Number(rec.stepCount || 0);
      if (steps > task.stepCount) task.stepCount = steps;
      if (rec.focus) task.focusText = cleanSnippet(String(rec.focus), 56);
      if (rec.lastTool) task.currentTool = String(rec.lastTool).slice(0, 48);
      if (rec.lastReply) task.lastReply = cleanSnippet(String(rec.lastReply), 60);
      if (rec.lastError) task.lastError = cleanSnippet(String(rec.lastError), 80);

      const running = Boolean(rec.running);
      const waitingQ = Boolean(rec.waitingQuestion || rec.waitingFeedback);
      const modMs = Number(rec.lastModifiedMs || 0);
      const userMs = Number(rec.lastUserMs || 0);
      if (modMs > task.lastUpdateMs) task.lastUpdateMs = modMs;

      const hookRecent = nowMs - (this._lastHookMs.get(cid) || 0) < 4000;
      const hasProgressAfterWait = (
        (userMs > 0 && task.waitingEnteredMs > 0 && userMs > task.waitingEnteredMs + 500) ||
        (task.waitingFromFeedback && steps > prevSteps)
      );
      if (waitingQ) {
        if (hookRecent && task.activeFromHook && task.status === 'running' && task.currentTool === 'ask_question') {
          // Respect fresher PostToolUse->running transition
        } else {
          task.status = 'waiting';
          task.waitingReason = rec.waitingFeedback
            ? '等你确认方案'
            : cleanSnippet(String(rec.questionPreview || '等你回答问题'), 48);
          if (!this._firstDbSync) this._maybeEmitWaiting(task);
        }
      } else if (task.waitingFromFeedback && task.status === 'waiting' && !hasProgressAfterWait) {
        // Keep waiting for user feedback until new Hook, newer user input, or step progression arrives
        continue;
      } else if (running) {
        if (wasStatus !== 'running' && wasStatus !== 'waiting') {
          task.startedMs = userMs > 0 && nowMs - userMs < 7_200_000 ? userMs : nowMs;
          task.stepStart = Math.max(0, task.stepCount - 1);
        }
        task.status = 'running';
        task.waitingReason = '';
        task.waitingFromFeedback = false;
        this._waitNotifiedCids.delete(cid);
        if (this._unreadCompleted?.conversationId === cid) this._unreadCompleted = null;
      } else {
        this._waitNotifiedCids.delete(cid);
        task.waitingFromFeedback = false;
        const stopMs = this._recentHookStop.get(cid) || 0;
        if (wasStatus === 'running' && !this._firstDbSync) {
          if (nowMs - stopMs <= GRACE_COMPLETE_MS) {
            task.status = 'completed';
            task.activeFromHook = false;
          } else {
            this._markCompleted(task, wasStatus, nowMs, 'db');
          }
        } else if (wasStatus === 'waiting' && !waitingQ) {
          task.status = 'idle';
          task.waitingReason = '';
        } else if (wasStatus === 'running' && this._firstDbSync) {
          task.status = 'idle';
        } else if (wasStatus === 'completed' && nowMs - task.completedMs > 180_000) {
          task.status = 'idle';
        } else if (wasStatus === 'error' && nowMs - task.lastUpdateMs > 60_000) {
          task.status = 'idle';
        }
      }
    }

    this._firstDbSync = false;

    for (const [cid, t] of this._tasks) {
      const age = nowMs - t.lastUpdateMs;
      if (!seen.has(cid)) {
        if ((t.status === 'running' || t.status === 'waiting' || t.status === 'error') && age > STALE_ACTIVE_TIMEOUT_MS) {
          t.status = 'idle';
          t.waitingReason = '';
          t.waitingFromFeedback = false;
          t.activeFromHook = false;
          this._waitNotifiedCids.delete(cid);
        } else if ((t.status === 'idle' || t.status === 'completed') && age > STALE_ACTIVE_TIMEOUT_MS) {
          this._tasks.delete(cid);
          this._waitNotifiedCids.delete(cid);
        }
      } else if (t.status === 'error' && age > 60_000) {
        t.status = 'idle';
        this._waitNotifiedCids.delete(cid);
      }
    }

    const cutoff = nowMs - 3_600_000;
    for (const mp of [this._lastCompleteNotify, this._lastErrorNotify, this._recentHookStop, this._lastHookMs]) {
      for (const [k, v] of mp) {
        if (v < cutoff && !this._tasks.has(k)) mp.delete(k);
      }
    }
    for (const cid of this._waitNotifiedCids) {
      if (!this._tasks.has(cid)) this._waitNotifiedCids.delete(cid);
    }

    this._maybeEmit();
  }

  _pollDbOnce() {
    if (!existsSync(this.dbPath)) return;
    let db = null;
    let rows = [];
    try {
      db = new DatabaseSync(this.dbPath, { readOnly: true });
      rows = db.prepare(`
        SELECT conversation_id, title, status, not_fully_idle, step_count,
               last_modified_time, workspace_uris, parent_conversation_id,
               nesting_depth, agent_name, last_user_input_time
        FROM conversation_summaries
        WHERE killed = 0
        ORDER BY (status = 'CASCADE_RUN_STATUS_RUNNING' OR not_fully_idle = 1) DESC,
                 last_modified_time DESC
        LIMIT 24
      `).all();
    } catch {
      return;
    } finally {
      try { db?.close(); } catch {}
    }

    const nowMs = Date.now();
    const recs = [];
    for (const r of rows) {
      const cid = String(r.conversation_id || '');
      if (!isValidCid(cid)) continue;
      const status = String(r.status || '');
      const running = status === 'CASCADE_RUN_STATUS_RUNNING' || Boolean(r.not_fully_idle);
      const stepCount = Number(r.step_count || 0);
      const lastModifiedMs = parseIsoMs(r.last_modified_time);
      const lastUserMs = parseIsoMs(r.last_user_input_time);

      let tail = { focus: '', lastTool: '', waitingQuestion: false, waitingFeedback: false, questionPreview: '', lastReply: '', lastError: '' };
      const isFresh = running || (lastModifiedMs > 0 && nowMs - lastModifiedMs < 180_000);
      if (isFresh) {
        const cached = this._tailCache.get(cid);
        if (cached && cached.stepCount === stepCount && nowMs - cached.ts < 1800) {
          this._tailCache.delete(cid);
          this._tailCache.set(cid, cached);
          tail = cached.tail;
        } else {
          tail = inspectTranscriptTail(this.brainDir, cid);
          this._tailCache.delete(cid);
          this._tailCache.set(cid, { stepCount, ts: nowMs, tail });
        }
      } else if (this._tailCache.has(cid)) {
        tail = { ...this._tailCache.get(cid).tail, waitingQuestion: false, waitingFeedback: false };
      }

      recs.push({
        conversationId: cid,
        title: String(r.title || '').trim(),
        workspace: extractWorkspaceName(r.workspace_uris),
        running,
        stepCount,
        lastModifiedMs,
        lastUserMs,
        parentConversationId: String(r.parent_conversation_id || ''),
        nestingDepth: Number(r.nesting_depth || 0),
        agentName: String(r.agent_name || ''),
        ...tail,
      });
    }

    while (this._tailCache.size > 64) {
      const oldest = this._tailCache.keys().next().value;
      if (oldest === undefined) break;
      this._tailCache.delete(oldest);
    }

    this.handleDbSnapshot(recs, nowMs);
  }

  injectDemoNotice(kind = 'completed') {
    const nowMs = Date.now();
    const charLabel = getCharacterMeta(this._settings.character).label;
    if (kind === 'waiting') {
      this._setNotice('waiting', `${charLabel} · 预览提醒`, '点击气泡切回 Antigravity 对话', '', 6500, 'waiting');
    } else {
      this._unreadCompleted = {
        conversationId: '',
        title: `${charLabel}已就绪`,
        detail: '全桌面自由拖拽 · 顶栏一键显隐',
        ts: nowMs,
      };
      this._setTransientMood('celebrate', CELEBRATE_DISPLAY_MS, nowMs);
      this._setNotice('completed', `${charLabel}已就绪`, '全桌面自由拖拽 · 顶栏一键显隐', '', 6500, 'complete');
    }
    this._maybeEmit(true);
  }

  getSnapshot(nowMs = Date.now()) {
    if (this._eventNotice && this._eventNotice.expiresAt > 0 && nowMs >= this._eventNotice.expiresAt) {
      this._eventNotice = null;
    }

    const top = [];
    let runningCount = 0;
    let waitingCount = 0;
    let subagentRunning = 0;

    for (const t of this._tasks.values()) {
      if (t.status === 'running') {
        if (t.isSubagent) subagentRunning += 1;
        else runningCount += 1;
      } else if (t.status === 'waiting' && !t.isSubagent) {
        waitingCount += 1;
      }
      if (!t.isSubagent && (t.status === 'waiting' || t.status === 'running' || t.status === 'error')) {
        top.push(t);
      }
    }

    const prio = { waiting: 0, running: 1, error: 2 };
    top.sort((a, b) => (prio[a.status] ?? 9) - (prio[b.status] ?? 9) || b.lastUpdateMs - a.lastUpdateMs);

    // Clear stale waiting notice automatically once no conversation is waiting
    if (this._eventNotice && this._eventNotice.kind === 'waiting' && waitingCount === 0 && this._eventNotice.expiresAt === 0) {
      this._eventNotice = null;
    }

    let mood = 'idle';
    if (this._transientMood === 'error' && nowMs < this._transientUntilMs) {
      mood = 'error';
    } else if (waitingCount > 0) {
      mood = 'waiting';
    } else if (runningCount > 0 || subagentRunning > 0) {
      const p = top.find(x => x.status === 'running');
      mood = p && REVIEW_TOOLS.has((p.currentTool || '').toLowerCase()) ? 'review' : 'working';
    } else if (this._transientMood === 'celebrate' && nowMs < this._transientUntilMs) {
      mood = 'celebrate';
    }

    const primary = top[0]
      ? {
          conversationId: top[0].conversationId,
          title: this._displayTitle(top[0]),
          action: this._actionSummary(top[0]),
          status: top[0].status,
          elapsedSec: this._elapsedSec(top[0], nowMs),
        }
      : null;

    const activeTasks = top.slice(0, 3).map(t => ({
      conversationId: t.conversationId,
      title: this._displayTitle(t),
      status: t.status,
      elapsedSec: this._elapsedSec(t, nowMs),
    }));

    return {
      mood,
      runningCount,
      waitingCount,
      subagentRunning,
      unreadCompleted: this._unreadCompleted ? { ...this._unreadCompleted } : null,
      primaryTask: primary,
      activeTasks,
      eventNotice: this._eventNotice ? { ...this._eventNotice } : null,
      settings: this.getSettings(),
    };
  }

  getTitlebarSummary() {
    const snap = this.getSnapshot();
    return {
      character: snap.settings.character,
      characterLabel: getCharacterMeta(snap.settings.character).label,
      mode: snap.settings.mode,
      mood: snap.mood,
      runningCount: snap.runningCount,
      waitingCount: snap.waitingCount,
      hasUnread: Boolean(snap.unreadCompleted),
    };
  }

  _maybeEmit(force = false) {
    const snap = this.getSnapshot();
    const sig = JSON.stringify(snap);
    if (force || sig !== this._lastEmittedSig) {
      this._lastEmittedSig = sig;
      this.emit('state', snap);
    }
  }

  _bindUdpExclusive() {
    if (this.udpPort === 0) {
      return Promise.resolve(true);
    }
    return new Promise(resolve => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: false });
      let settled = false;
      const done = ok => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      sock.once('error', err => {
        if (!settled) {
          try { sock.close(); } catch {}
          done(err.code !== 'EADDRINUSE' ? false : false);
        }
      });
      sock.on('message', (buf, rinfo) => {
        let msg;
        try { msg = JSON.parse(buf.toString('utf8')); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'hook_event') {
          this.handleHookEvent(msg);
          return;
        }
        if (msg.type === 'cmd') {
          const cmd = String(msg.cmd || '').toUpperCase();
          if (cmd === 'PING') {
            const snap = this.getSnapshot();
            const reply = Buffer.from(JSON.stringify({
              ok: true,
              app: 'gemini-catgirl-pet',
              character: snap.settings.character,
              mood: snap.mood,
              running: snap.runningCount,
              waiting: snap.waitingCount,
              mode: snap.settings.mode,
              ...this._getRuntimeMeta(),
            }));
            sock.send(reply, rinfo.port, rinfo.address);
          } else if (cmd === 'SET_CHARACTER') {
            if (msg.token !== this.controlToken) {
              sock.send(Buffer.from('{"ok":false,"error":"unauthorized"}'), rinfo.port, rinfo.address);
              return;
            }
            if (!isValidCharacterId(msg.character)) {
              sock.send(Buffer.from('{"ok":false,"error":"invalid_character"}'), rinfo.port, rinfo.address);
              return;
            }
            this.selectCharacter(msg.character);
            sock.send(Buffer.from(JSON.stringify({ ok: true, character: msg.character })), rinfo.port, rinfo.address);
          } else if (cmd === 'TEST_NOTIFY') {
            if (msg.token !== this.controlToken) {
              sock.send(Buffer.from('{"ok":false,"error":"unauthorized"}'), rinfo.port, rinfo.address);
              return;
            }
            this.injectDemoNotice(msg.kind === 'waiting' ? 'waiting' : 'completed');
            sock.send(Buffer.from('{"ok":true}'), rinfo.port, rinfo.address);
          } else if (cmd === 'SHUTDOWN') {
            if (msg.token !== this.controlToken) {
              sock.send(Buffer.from('{"ok":false,"error":"unauthorized"}'), rinfo.port, rinfo.address);
              return;
            }
            sock.send(Buffer.from('{"ok":true,"bye":true}'), rinfo.port, rinfo.address);
            this.emit('shutdown');
          }
        }
      });
      sock.bind(this.udpPort, this.udpHost, () => {
        sock.on('error', () => {
          try { sock.close(); } catch {}
          this._udpSocket = null;
        });
        this._udpSocket = sock;
        done(true);
      });
    });
  }

  async start() {
    const bound = await this._bindUdpExclusive();
    if (!bound) return false;

    atomicWriteJson(this.runtimePath, {
      pid: process.pid,
      host: this.udpHost,
      port: this.udpPort,
      token: this.controlToken,
      startedAt: new Date().toISOString(),
    }, 0o600);

    this._pollDbOnce();
    this._pollTimer = setInterval(() => this._pollDbOnce(), this.pollIntervalMs);
    this._tickTimer = setInterval(() => {
      const now = Date.now();
      const hasTransient = this._eventNotice?.expiresAt > 0 && now >= this._eventNotice.expiresAt;
      const hasMoodExpire = this._transientMood && now >= this._transientUntilMs;
      const hasRunning = [...this._tasks.values()].some(t => t.status === 'running' || t.status === 'waiting');
      if (hasTransient || hasMoodExpire || hasRunning) {
        this._maybeEmit();
      }
    }, 1000);
    return true;
  }

  stop() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
    if (this._udpSocket) {
      try { this._udpSocket.close(); } catch {}
      this._udpSocket = null;
    }
    try {
      const rt = JSON.parse(readFileSync(this.runtimePath, 'utf8'));
      if (rt.pid === process.pid) unlinkSync(this.runtimePath);
    } catch {}
  }
}
