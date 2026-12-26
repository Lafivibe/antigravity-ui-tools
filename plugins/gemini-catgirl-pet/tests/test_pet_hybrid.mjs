import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { PetStateEngine } from '../lib/state-engine.mjs';
import { CHARACTERS, CHARACTER_ORDER, DEFAULT_CHARACTER_ID, isValidCharacterId } from '../lib/characters.mjs';

const PLUGIN_ROOT = join(import.meta.dirname, '..');

test('hooks.json and hook_bridge.py are removed (zero-hook pure read-only mode)', () => {
  assert.ok(!existsSync(join(PLUGIN_ROOT, 'hooks.json')), 'hooks.json must not exist');
  assert.ok(!existsSync(join(PLUGIN_ROOT, 'scripts', 'hook_bridge.py')), 'hook_bridge.py must not exist');
});

test('sidecar main.mjs does not self-exit on non-TTY stdin EOF & rejects bare / localhost pages', () => {
  const src = readFileSync(join(PLUGIN_ROOT, 'sidecars', 'pet', 'main.mjs'), 'utf8');
  assert.ok(!src.includes("process.stdin.on('end'"), 'must not exit on stdin EOF (breaks AGY sidecar host)');
  const m = src.match(/const HUB_PATH_RE\s*=\s*(\/[^\n]+\/);/);
  assert.ok(m, 'HUB_PATH_RE must be defined');
  const re = new Function(`return ${m[1]}`)();
  assert.equal(re.test('/'), false, 'HUB_PATH_RE must NOT match bare / (prevents injecting into embedded localhost browser tabs)');
  assert.equal(re.test('/c/abc123'), true);
});

test('client-toggle.js parses cleanly, captures mascot bar clicks, & contains zero innerHTML injection', () => {
  const src = readFileSync(join(PLUGIN_ROOT, 'lib', 'client-toggle.js'), 'utf8');
  assert.doesNotThrow(() => new Function(src));
  assert.ok(!src.includes('.innerHTML'), 'must not use innerHTML');
  assert.ok(!src.includes('document.body.appendChild(btn)'), 'must NOT fall back to appending fixed button onto document.body');
  assert.ok(src.includes('window !== window.top'), 'must guard top-frame only');
  assert.ok(src.includes('.ag-v2-mascot-actor'), 'must target obsidian-prism mascot bar elements');
  assert.ok(src.includes('selectCharacter'), 'must dispatch selectCharacter RPC');
  assert.ok(src.includes('capture: true'), 'must use capture phase listeners');
  assert.ok(src.includes('removeEventListener'), 'must remove listeners in dispose');
});

test('characters.mjs exports all 10 characters matching obsidian-prism manifest', () => {
  assert.equal(DEFAULT_CHARACTER_ID, 'gemini');
  assert.equal(CHARACTER_ORDER.length, 10);
  const prismManifestPath = join(PLUGIN_ROOT, '..', 'obsidian-prism', 'assets', 'custom-mascots', 'manifest.json');
  if (existsSync(prismManifestPath)) {
    const pm = JSON.parse(readFileSync(prismManifestPath, 'utf8'));
    for (const slot of pm.order) {
      const actor = pm.actors[slot];
      assert.ok(isValidCharacterId(actor.id), `missing character ${actor.id}`);
      assert.equal(CHARACTERS[actor.id].slot, slot);
      assert.equal(CHARACTERS[actor.id].label, actor.label);
    }
  }
  assert.equal(isValidCharacterId('__proto__'), false);
  assert.equal(isValidCharacterId('../evil'), false);
});

test('state-engine: selectCharacter persists valid IDs, rejects invalid IDs, and exposes label', () => {
  const td = mkdtempSync(join(tmpdir(), 'gcp-char-'));
  try {
    const eng = new PetStateEngine({ dataDir: td, dbPath: join(td, 'missing.db'), udpPort: 0 });
    assert.equal(eng.getSettings().character, 'gemini');
    assert.equal(eng.selectCharacter('claude-q').character, 'claude-q');
    assert.equal(eng.getTitlebarSummary().character, 'claude-q');
    assert.equal(eng.getTitlebarSummary().characterLabel, 'Claude 橙娘');

    // Reject XSS / unknown / prototype keys without mutating state
    assert.equal(eng.selectCharacter('x"><img src=x>').character, 'claude-q');
    assert.equal(eng.selectCharacter('toString').character, 'claude-q');
    assert.equal(eng.selectCharacter('nonexistent-pet').character, 'claude-q');

    // Fresh instance reloads persisted character
    const eng2 = new PetStateEngine({ dataDir: td, dbPath: join(td, 'missing.db'), udpPort: 0 });
    assert.equal(eng2.getSettings().character, 'claude-q');
  } finally {
    rmSync(td, { recursive: true, force: true });
  }
});

test('desktop_overlay.py enforces stealth flags & removes cursor eye-tracking', () => {
  const src = readFileSync(join(PLUGIN_ROOT, 'scripts', 'desktop_overlay.py'), 'utf8');
  assert.ok(!/QSystemTrayIcon\s*\(/.test(src) && !/import[^\n]*QSystemTrayIcon/.test(src), 'must NOT import or create QSystemTrayIcon');
  assert.ok(!/\.setWindowIcon\s*\(/.test(src), 'must NOT call setWindowIcon');
  assert.ok(!src.includes('_compute_gaze'), 'must NOT include cursor eye-tracking');
  assert.ok(!src.includes('look_16'), 'must NOT reference look_16');
  assert.ok(!src.includes('focus_antigravity_window'), 'must NOT focus/open AGY on click');
  assert.ok(!src.includes('focusConversation'), 'must NOT switch AGY conversation on click');
  assert.ok(src.includes('dismiss_current'), 'must include corner minus dismiss button');
  assert.ok(src.includes('WS_EX_TOOLWINDOW'), 'must set WS_EX_TOOLWINDOW');
  assert.ok(src.includes('WS_EX_NOACTIVATE'), 'must set WS_EX_NOACTIVATE');
  assert.ok(src.includes('~WS_EX_APPWINDOW'), 'must clear WS_EX_APPWINDOW');

  const manifest = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'assets', 'sprites', 'manifest.json'), 'utf8'));
  assert.ok(!('look_16' in manifest.states), 'look_16 must be removed from manifest');
  assert.ok(!existsSync(join(PLUGIN_ROOT, 'assets', 'sprites', 'look_16.png')), 'look_16.png must be deleted');
});

test('state-engine: rejects XSS cid, enforces task cap, preserves requestFeedback waiting', () => {
  const td = mkdtempSync(join(tmpdir(), 'gcp-sec-'));
  try {
    const eng = new PetStateEngine({ dataDir: td, dbPath: join(td, 'missing.db'), udpPort: 0 });
    const now = Date.now();
    eng.handleHookEvent({ event: 'PreInvocation', conversationId: 'x"><img src=x onerror=alert(1)>' }, now);
    assert.equal(eng._tasks.size, 0);

    for (let i = 0; i < 80; i += 1) {
      eng.handleHookEvent({ event: 'SessionStart', conversationId: `cid_${i}` }, now + i);
    }
    assert.ok(eng._tasks.size <= 64);

    const eng2 = new PetStateEngine({ dataDir: td, dbPath: join(td, 'missing.db'), udpPort: 0 });
    eng2.handleHookEvent({ event: 'PreToolUse', conversationId: 'fb1', toolName: 'write_file', requestFeedback: true, stepIdx: 3 }, now + 500);
    assert.equal(eng2.getSnapshot(now + 500).mood, 'waiting');
    eng2.handleDbSnapshot([{ conversationId: 'fb1', title: 'Plan', running: true, waitingQuestion: false, stepCount: 3, lastModifiedMs: now + 600 }], now + 10000);
    assert.equal(eng2.getSnapshot(now + 10000).mood, 'waiting', 'must persist waiting until progress');
    eng2.handleDbSnapshot([{ conversationId: 'fb1', title: 'Plan', running: true, waitingQuestion: false, stepCount: 4, lastModifiedMs: now + 11000 }], now + 11000);
    assert.equal(eng2.getSnapshot(now + 11000).mood, 'working', 'must clear waiting when stepCount advances');
  } finally {
    rmSync(td, { recursive: true, force: true });
  }
});

test('state-engine: pure DB waitingFeedback & clears stale waiting notice when answered', () => {
  const td = mkdtempSync(join(tmpdir(), 'gcp-db-'));
  try {
    const eng = new PetStateEngine({ dataDir: td, dbPath: join(td, 'missing.db'), udpPort: 0 });
    const now = Date.now();
    eng._firstDbSync = false;
    eng.handleDbSnapshot([{ conversationId: 'wf1', title: 'Spec', running: true, waitingFeedback: true, stepCount: 5, lastModifiedMs: now }], now);
    const snap = eng.getSnapshot(now);
    assert.equal(snap.mood, 'waiting');
    assert.equal(snap.eventNotice?.kind, 'waiting');
    assert.equal(snap.eventNotice?.subtitle, '等你确认方案');

    // Once user answers (running, no longer waiting), stale waiting notice MUST clear!
    eng.handleDbSnapshot([{ conversationId: 'wf1', title: 'Spec', running: true, waitingFeedback: false, stepCount: 6, lastModifiedMs: now + 1000 }], now + 1000);
    const snap2 = eng.getSnapshot(now + 1000);
    assert.equal(snap2.mood, 'working');
    assert.equal(snap2.eventNotice, null, 'stale waiting notice must clear when waitingCount becomes 0');

    // bubbleEnabled persists
    assert.equal(eng.updateSettings({ bubbleEnabled: false }).bubbleEnabled, false);
  } finally {
    rmSync(td, { recursive: true, force: true });
  }
});

test('state-engine: toggleVisible restores last visible mode', () => {
  const td = mkdtempSync(join(tmpdir(), 'gcp-mode-'));
  try {
    const eng = new PetStateEngine({ dataDir: td, dbPath: join(td, 'missing.db'), udpPort: 0 });
    eng.updateSettings({ mode: 'mini' });
    assert.equal(eng.toggleVisible().mode, 'hidden');
    assert.equal(eng.toggleVisible().mode, 'mini');
  } finally {
    rmSync(td, { recursive: true, force: true });
  }
});

test('desktop_overlay.py exports QA snapshots cleanly', () => {
  const qaDir = join(PLUGIN_ROOT, 'assets', 'qa');
  const res = spawnSync('python', [join(PLUGIN_ROOT, 'scripts', 'desktop_overlay.py'), '--snapshot', qaDir], {
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  for (const name of ['ui_qa_codex_desktop_full.png', 'ui_qa_codex_desktop_running.png', 'ui_qa_codex_desktop_mini.png', 'ui_qa_codex_desktop_menu.png', 'ui_qa_character_switch_grid.png']) {
    assert.ok(existsSync(join(qaDir, name)), `missing QA image ${name}`);
  }
});
