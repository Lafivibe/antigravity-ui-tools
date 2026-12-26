import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function makeEventBus() {
  const map = new Map();
  return {
    add(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    remove(type, fn) {
      map.get(type)?.delete(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(map.get(type) || [])]) fn(ev);
    },
    count(type) {
      return (map.get(type) || new Set()).size;
    },
  };
}

function makeFakeTimerEnv(initialNow = 1000) {
  let now = initialNow;
  let seq = 1;
  const timers = new Map();
  const rafs = new Map();
  return {
    get now() { return now; },
    set now(v) { now = v; },
    timers,
    rafs,
    performance: { now: () => now },
    setTimeout(fn, ms = 0) {
      const id = seq++;
      timers.set(id, { fn, ms: Number(ms) || 0, due: now + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) {
      const id = seq++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { rafs.delete(id); },
    flushRafs(stepMs = 16) {
      now += stepMs;
      const list = [...rafs.entries()];
      rafs.clear();
      for (const [, fn] of list) fn(now);
      return list.length;
    },
    advanceTimers(deltaMs) {
      const target = now + deltaMs;
      while (true) {
        let next = null;
        for (const [id, t] of timers.entries()) {
          if (t.due <= target && (!next || t.due < next.t.due)) next = { id, t };
        }
        if (!next) break;
        now = next.t.due;
        timers.delete(next.id);
        next.t.fn();
      }
      now = target;
    },
  };
}

function createMiniDom() {
  function matchAtom(el, sel) {
    let rest = sel.trim();
    if (!rest || rest === '*') return true;
    const tagM = rest.match(/^([a-zA-Z0-9_-]+)/);
    if (tagM) {
      if (el.tagName.toLowerCase() !== tagM[1].toLowerCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    const idM = rest.match(/#([a-zA-Z0-9_-]+)/);
    if (idM && el.getAttribute('id') !== idM[1]) return false;
    for (const cm of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      const cls = (el.className || '').split(/\s+/);
      if (!cls.includes(cm[1])) return false;
    }
    for (const am of rest.matchAll(/\[([^\]=]+)(?:=["']?([^"'\]]*)["']?)?\]/g)) {
      const val = el.getAttribute(am[1]);
      if (am[2] === undefined) {
        if (val === null) return false;
      } else if (val !== am[2]) {
        return false;
      }
    }
    return true;
  }

  function matches(el, selector) {
    return String(selector || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .some((part) => {
        const toks = part.split(/\s+/);
        if (!matchAtom(el, toks[toks.length - 1])) return false;
        let p = el.parentElement;
        let idx = toks.length - 2;
        while (p && idx >= 0) {
          if (matchAtom(p, toks[idx])) idx -= 1;
          p = p.parentElement;
        }
        return idx < 0;
      });
  }

  const root = { tagName: 'DOCUMENT', nodeType: 9, children: [] };

  function makeEl(tag, attrs = {}, size = null) {
    const attrMap = new Map();
    for (const [k, v] of Object.entries(attrs)) attrMap.set(k, String(v));
    const styleProps = new Map();
    const style = {
      setProperty(k, v) { styleProps.set(k, String(v)); this[k] = String(v); },
      getPropertyValue(k) { return styleProps.get(k) || ''; },
      removeProperty(k) { styleProps.delete(k); delete this[k]; },
    };
    const children = [];
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      parentNode: null,
      get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; },
      children,
      get firstChild() { return children[0] || null; },
      get firstElementChild() { return children[0] || null; },
      hidden: false,
      style,
      width: tag === 'canvas' ? 300 : undefined,
      height: tag === 'canvas' ? 150 : undefined,
      clientWidth: size?.w ?? 900,
      clientHeight: size?.h ?? 1000,
      get className() { return attrMap.get('class') || ''; },
      set className(v) { attrMap.set('class', String(v || '')); },
      get isConnected() {
        let c = this;
        while (c) {
          if (c === root) return true;
          c = c.parentNode;
        }
        return false;
      },
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      hasAttribute(k) { return attrMap.has(k); },
      removeAttribute(k) { attrMap.delete(k); },
      appendChild(c) {
        if (c.parentNode) c.remove();
        c.parentNode = this;
        children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentNode) c.remove();
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      remove() {
        if (!this.parentNode) return;
        const arr = this.parentNode.children;
        const i = arr.indexOf(this);
        if (i >= 0) arr.splice(i, 1);
        this.parentNode = null;
      },
      contains(other) {
        let c = other;
        while (c) {
          if (c === this) return true;
          c = c.parentNode;
        }
        return false;
      },
      matches(sel) { return matches(this, sel); },
      closest(sel) {
        let c = this;
        while (c && c.nodeType === 1) {
          if (matches(c, sel)) return c;
          c = c.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (matches(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
    return el;
  }

  const html = makeEl('html');
  const body = makeEl('body');
  html.parentNode = root;
  root.children.push(html);
  html.appendChild(body);
  return { root, html, body, makeEl };
}

test('side-question aura supports empty home-like gradient, active conv transition, main isolation, browser-hole parking, VRAM reclaim, and clean teardown', () => {
  const src = fs.readFileSync(path.join(ROOT, 'conv-aura.js'), 'utf8');
  const env = makeFakeTimerEnv(1000);
  const docBus = makeEventBus();
  const winBus = makeEventBus();
  const { html, body, makeEl } = createMiniDom();
  let roActive = 0;

  const fakeDoc = {
    hidden: false,
    documentElement: html,
    body,
    activeElement: null,
    hasFocus: () => true,
    createElement: (tag) => makeEl(tag),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener: (t, fn) => docBus.add(t, fn),
    removeEventListener: (t, fn) => docBus.remove(t, fn),
  };

  const sb = {
    document: fakeDoc,
    devicePixelRatio: 1,
    performance: env.performance,
    requestAnimationFrame: env.requestAnimationFrame,
    cancelAnimationFrame: env.cancelAnimationFrame,
    setTimeout: env.setTimeout,
    clearTimeout: env.clearTimeout,
    ResizeObserver: class {
      observe() { roActive += 1; }
      disconnect() { roActive = Math.max(0, roActive - 1); }
    },
    addEventListener: (t, fn) => winBus.add(t, fn),
    removeEventListener: (t, fn) => winBus.remove(t, fn),
    WeakSet, Set, Map, Array, Object, Math, Number, String, Boolean,
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(src, sb);

  let disposeCount = 0;
  let drawCount = 0;
  const mockRippleCore = {
    resolveHorizonDpr: (raw, scale) => Math.min(raw, 2) * scale,
    mountBrandHorizonGlow(cv) {
      return {
        mode: 'webgl2',
        resize(w, h, dpr) {
          cv.width = Math.max(1, Math.round(w * dpr));
          cv.height = Math.max(1, Math.round(h * dpr));
        },
        releaseBackingStore() { cv.width = 0; cv.height = 0; },
        invalidate() {},
        clear() {},
        draw() {
          if (cv.width <= 0 || cv.height <= 0) throw new Error('draw at 0x0');
          drawCount += 1;
        },
        drawStaticSnapshot() {
          if (cv.width <= 0 || cv.height <= 0) throw new Error('snapshot at 0x0');
          drawCount += 1;
        },
        dispose() { disposeCount += 1; },
      };
    },
  };

  // 1) Main pane is on .agy-home while right side panel has an EMPTY side conversation (新建侧边对话)
  const homeEl = makeEl('div', { class: 'agy-home' });
  body.appendChild(homeEl);

  const sidePanelBody = makeEl('div', { 'data-side-panel-body': 'true' }, { w: 1200, h: 1000 });
  const sideContent = makeEl('div', { 'data-testid': 'side-question-tab-content' }, { w: 1200, h: 1000 });
  const sideSeat = makeEl('div', { class: 'relative flex flex-col h-full w-full min-h-0' }, { w: 1200, h: 1000 });
  const sideConv = makeEl('div', { 'data-testid': 'side-question-tab-conversation' }, { w: 1200, h: 900 });
  const sideEmpty = makeEl('div', { 'data-testid': 'side-question-tab-empty' }, { w: 1200, h: 900 });
  const sideComposer = makeEl('div', { 'data-testid': 'side-question-tab-composer' }, { w: 1200, h: 100 });
  sideConv.appendChild(sideEmpty);
  sideSeat.appendChild(sideConv);
  sideSeat.appendChild(sideComposer);
  sideContent.appendChild(sideSeat);
  sidePanelBody.appendChild(sideContent);
  body.appendChild(sidePanelBody);

  const ctl = sb.__agPrismConvAura.createConvAuraController({
    isDestroyed: () => false,
    isHomeRippleEnabled: () => true,
    isMotionStandardOrUltra: () => true,
    isDarkTheme: () => false,
    getMinFrameGapMs: () => 16,
    getAmbientIntensity: () => 1,
    getSpectrumMode: () => 'default',
    isWindowFocused: () => true,
    rippleCore: mockRippleCore,
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    runGuardedMut: (fn) => fn(),
  });

  ctl.sync();
  assert.equal(ctl.getInstance(), null, 'Main convAura stays unmounted while .agy-home is active');
  const sideInst = ctl.getSideInstance();
  assert.ok(sideInst, 'Side aura mounts even when .agy-home is active');
  assert.equal(sideInst.mode, 'empty');
  assert.equal(sideInst.host.className, 'ag-cs-side-aura-host');
  assert.equal(sideInst.host.getAttribute('data-side-aura-mode'), 'empty');
  assert.equal(sideSeat.getAttribute('data-ag-cs-side-aura-seat'), '1');
  assert.equal(sideInst.height, 1000, 'Empty side conversation uses full 100% height matching .agy-home');
  assert.equal(sideInst.lastOptics.reach, 0.47, 'Empty side conversation uses .agy-home 0.47 reach');
  assert.equal(sideInst.lastOptics.strength, 1.0, 'Empty side conversation uses .agy-home 1.0 strength');
  assert.equal(sideInst.sleeping, false, 'Empty side aura flows gently during 1600ms intro');

  // Settle after 1600ms intro -> 0fps sleep
  env.advanceTimers(1700);
  env.flushRafs(16);
  assert.equal(sideInst.sleeping, true, 'Empty side aura settles to 0fps after intro');
  assert.equal(sideInst.sleepReason, 'settled');

  // 2) Transition empty -> active side chat while main conversation is also mounted simultaneously
  homeEl.remove();
  const mainSeat = makeEl('div', {}, { w: 900, h: 1000 });
  const mainConv = makeEl('div', { 'data-testid': 'conversation-view' }, { w: 900, h: 1000 });
  mainSeat.appendChild(mainConv);
  body.appendChild(mainSeat);

  ctl.triggerSideStart(sideContent);
  sideEmpty.remove();
  const sideStopBtn = makeEl('button', { 'data-testid': 'stop-button' });
  sideComposer.appendChild(sideStopBtn);

  ctl.sync();
  const mainInst = ctl.getInstance();
  assert.ok(mainInst && mainInst.host.isConnected, 'Main convAura mounts simultaneously with sideAura');
  assert.equal(mainInst.phase, 'idle', 'Side conversation stop-button must NOT contaminate main convAura running state');
  assert.equal(sideInst.mode, 'conv', 'Side aura switches from empty to conv mode');
  assert.equal(sideInst.host.getAttribute('data-side-aura-mode'), 'conv');
  assert.equal(sideInst.height, Math.round(1000 * 0.32), 'Active side conversation uses 32% height matching main conversation');
  assert.equal(sideInst.phase, 'running', 'Side aura reflects its own running state');
  assert.ok(sideInst.liftoffAt > 0, 'Empty->active transition carries smooth liftoff ebb');

  // Main stop button must NOT contaminate side aura when side completes & returns to idle
  sideStopBtn.remove();
  ctl.sync();
  assert.equal(sideInst.phase, 'complete', 'Removing side stop-button transitions sideAura to complete chime');
  env.advanceTimers(1500);
  env.flushRafs(16);
  ctl.sync();
  assert.equal(sideInst.phase, 'idle', 'Side aura settles to idle after complete chime');
  const mainStopBtn = makeEl('button', { 'data-testid': 'stop-button' });
  mainConv.appendChild(mainStopBtn);
  ctl.sync();
  assert.equal(mainInst.phase, 'start');
  assert.equal(sideInst.phase, 'idle', 'Main running indicator must NOT leak into sideAura');

  // 3) Hidden document releases both backing stores cleanly
  fakeDoc.hidden = true;
  docBus.dispatch('visibilitychange');
  assert.equal(sideInst.canvas.width, 0);
  assert.equal(sideInst.canvas.height, 0);
  assert.equal(sideInst.backingReleased, true);
  fakeDoc.hidden = false;
  docBus.dispatch('visibilitychange');
  assert.ok(sideInst.canvas.width > 0 && sideInst.canvas.height > 0);

  // 4) Browser hole on side panel parks sideAura; window.focus / visibilitychange / refreshTheme MUST NOT wake parked aura or reallocate backing store
  mainStopBtn.remove();
  body.appendChild(homeEl); // Also park main convAura so both parked paths are verified
  sidePanelBody.setAttribute('data-has-browser-hole', 'true');
  ctl.sync();
  assert.equal(sideInst.parked, true);
  assert.equal(mainInst.parked, true);
  assert.equal(sideSeat.hasAttribute('data-ag-cs-side-aura-seat'), false);
  assert.equal(sideInst.canvas.width, 0);
  assert.equal(mainInst.canvas.width, 0);
  const drawsWhileParked = drawCount;
  winBus.dispatch('focus');
  docBus.dispatch('visibilitychange');
  ctl.refreshTheme();
  ctl.wake(true);
  assert.equal(sideInst.canvas.width, 0, 'Parked sideAura must NOT reallocate backing store on focus/vis/theme');
  assert.equal(mainInst.canvas.width, 0, 'Parked main convAura must NOT reallocate backing store on focus/vis/theme');
  assert.equal(env.rafs.size, 0, 'Parked auras must NOT schedule rAFs on focus');
  assert.equal(env.timers.size, 0, 'Parked auras must NOT schedule timers on focus');
  assert.equal(drawCount, drawsWhileParked, 'Parked auras must draw 0 frames on focus/vis/theme');

  // Remove browser hole & home -> both reattach cleanly
  homeEl.remove();
  sidePanelBody.removeAttribute('data-has-browser-hole');
  ctl.sync();
  assert.equal(sideInst.parked, false);
  assert.equal(sideSeat.getAttribute('data-ag-cs-side-aura-seat'), '1');
  assert.ok(sideInst.host.isConnected);
  assert.ok(sideInst.canvas.width > 0);
  assert.equal(mainInst.parked, false);
  assert.ok(mainInst.host.isConnected);

  // 5) Multi-tab triggerSideStart switches sideAura to target tab and persists across subsequent hint-less sync()
  const sideContentB = makeEl('div', { 'data-testid': 'side-question-tab-content' }, { w: 1100, h: 900 });
  const sideSeatB = makeEl('div', { class: 'relative flex flex-col h-full w-full min-h-0' }, { w: 1100, h: 900 });
  const sideConvB = makeEl('div', { 'data-testid': 'side-question-tab-conversation' }, { w: 1100, h: 800 });
  sideSeatB.appendChild(sideConvB);
  sideContentB.appendChild(sideSeatB);
  sidePanelBody.appendChild(sideContentB);
  ctl.triggerSideStart(sideConvB);
  assert.equal(ctl.getSideInstance().content, sideContentB, 'triggerSideStart switches sideAura to target tab content');
  assert.equal(sideSeatB.getAttribute('data-ag-cs-side-aura-seat'), '1');
  assert.equal(sideSeat.hasAttribute('data-ag-cs-side-aura-seat'), false);
  ctl.sync();
  assert.equal(ctl.getSideInstance().content, sideContentB, 'Subsequent hint-less sync() preserves preferredSideContent on tab B');

  // 6) Completely closing all side conversations disposes WebGL2 context & listeners instead of parking forever
  const disposesBeforeClose = disposeCount;
  sideContent.remove();
  sideContentB.remove();
  ctl.sync();
  assert.equal(ctl.getSideInstance(), null, 'Closing all side conversations unmounts sideAura cleanly');
  assert.equal(disposeCount, disposesBeforeClose + 1, 'WebGL2 glow renderer must be disposed on full side close');
  assert.equal(docBus.count('visibilitychange'), 1, 'Only main convAura visibilitychange listener remains');

  // 7) Full unmount cleans remaining main instance, DOM attributes, listeners, timers, rAFs
  ctl.unmount();
  assert.equal(ctl.getInstance(), null);
  assert.equal(ctl.getSideInstance(), null);
  assert.equal(sideSeat.hasAttribute('data-ag-cs-side-aura-seat'), false);
  assert.equal(sideSeatB.hasAttribute('data-ag-cs-side-aura-seat'), false);
  assert.equal(html.querySelector('.ag-cs-side-aura-host'), null);
  assert.equal(docBus.count('visibilitychange'), 0);
  assert.equal(winBus.count('blur'), 0);
  assert.equal(winBus.count('focus'), 0);
  assert.equal(env.timers.size, 0);
  assert.equal(env.rafs.size, 0);
});

test('style.css and cdp.js REMOVE_EXPRESSION include side-question aura styling and runtime cleanup', () => {
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.ok(css.includes('.ag-cs-side-aura-host'), 'style.css must style .ag-cs-side-aura-host');
  assert.ok(css.includes('[data-side-aura-mode="empty"]'), 'style.css must style empty full-height side aura');
  assert.ok(css.includes('[data-ag-cs-side-aura-seat="1"]'), 'style.css must isolate side aura seat');
  assert.ok(
    css.includes('[data-testid="side-question-tab-conversation"],[data-testid="subagent-tab-conversation"]'),
    'style.css must support both side-question and subagent conversation tabs'
  );
  assert.ok(
    css.includes('[data-testid="subagent-tab-conversation"] div.pointer-events-none[class*="bottom-0"]'),
    'style.css must hide opaque bottom fade overlay inside subagent-tab-conversation'
  );
  const { REMOVE_EXPRESSION } = require(path.join(ROOT, 'cdp.js'));
  const { html, body, makeEl } = createMiniDom();
  const seat = makeEl('div', { 'data-ag-cs-side-aura-seat': '1' });
  const host = makeEl('div', { class: 'ag-cs-side-aura-host' });
  seat.appendChild(host);
  body.appendChild(seat);
  const doc = {
    documentElement: html,
    body,
    getElementById: () => null,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
  };
  const sb = { document: doc, window: {}, globalThis: null, Array, Object, Set, Map };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(REMOVE_EXPRESSION, sb);
  assert.equal(seat.hasAttribute('data-ag-cs-side-aura-seat'), false, 'REMOVE_EXPRESSION must strip data-ag-cs-side-aura-seat at runtime');
  assert.equal(html.querySelector('.ag-cs-side-aura-host'), null, 'REMOVE_EXPRESSION must remove .ag-cs-side-aura-host at runtime');
});


test('subagent-tab-conversation mounts independent gradient aura for nested conversation-view and sibling-composer layouts with strict main isolation', () => {
  const src = fs.readFileSync(path.join(ROOT, 'conv-aura.js'), 'utf8');
  const env = makeFakeTimerEnv(2000);
  const docBus = makeEventBus();
  const winBus = makeEventBus();
  const { html, body, makeEl } = createMiniDom();

  const fakeDoc = {
    hidden: false,
    documentElement: html,
    body,
    activeElement: null,
    hasFocus: () => true,
    createElement: (tag) => makeEl(tag),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener: (t, fn) => docBus.add(t, fn),
    removeEventListener: (t, fn) => docBus.remove(t, fn),
  };

  const sb = {
    document: fakeDoc,
    devicePixelRatio: 1,
    performance: env.performance,
    requestAnimationFrame: env.requestAnimationFrame,
    cancelAnimationFrame: env.cancelAnimationFrame,
    setTimeout: env.setTimeout,
    clearTimeout: env.clearTimeout,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    addEventListener: (t, fn) => winBus.add(t, fn),
    removeEventListener: (t, fn) => winBus.remove(t, fn),
    WeakSet, Set, Map, Array, Object, Math, Number, String, Boolean,
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(src, sb);

  let disposeCount = 0;
  const mockRippleCore = {
    resolveHorizonDpr: (raw, scale) => Math.min(raw, 2) * scale,
    mountBrandHorizonGlow(cv) {
      return {
        mode: 'webgl2',
        resize(w, h, dpr) {
          cv.width = Math.max(1, Math.round(w * dpr));
          cv.height = Math.max(1, Math.round(h * dpr));
        },
        releaseBackingStore() { cv.width = 0; cv.height = 0; },
        invalidate() {},
        clear() {},
        draw() { if (cv.width <= 0 || cv.height <= 0) throw new Error('draw at 0x0'); },
        drawStaticSnapshot() { if (cv.width <= 0 || cv.height <= 0) throw new Error('snapshot at 0x0'); },
        dispose() { disposeCount += 1; },
      };
    },
  };

  // Layout A: main conversation-view on left, subagent-tab-conversation wrapping inner conversation-view on right
  const mainSeat = makeEl('div', {}, { w: 900, h: 1000 });
  const mainConv = makeEl('div', { 'data-testid': 'conversation-view' }, { w: 900, h: 1000 });
  mainSeat.appendChild(mainConv);
  body.appendChild(mainSeat);

  const sidePanelBody = makeEl('div', { 'data-side-panel-body': 'true' }, { w: 1200, h: 1000 });
  const subTab = makeEl('div', { 'data-testid': 'subagent-tab-conversation' }, { w: 1000, h: 1000 });
  const subInnerCv = makeEl('div', { 'data-testid': 'conversation-view' }, { w: 1000, h: 1000 });
  const subStop = makeEl('button', { 'data-testid': 'subagent-stop' });
  subInnerCv.appendChild(subStop);
  subTab.appendChild(subInnerCv);
  sidePanelBody.appendChild(subTab);
  body.appendChild(sidePanelBody);

  const ctl = sb.__agPrismConvAura.createConvAuraController({
    isDestroyed: () => false,
    isHomeRippleEnabled: () => true,
    isMotionStandardOrUltra: () => true,
    isDarkTheme: () => false,
    getMinFrameGapMs: () => 16,
    getAmbientIntensity: () => 1,
    getSpectrumMode: () => 'default',
    isWindowFocused: () => true,
    rippleCore: mockRippleCore,
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    runGuardedMut: (fn) => fn(),
  });

  ctl.sync();
  const mainInst = ctl.getInstance();
  const sideInst = ctl.getSideInstance();
  assert.ok(mainInst && mainInst.convView === mainConv, 'Main convAura remains strictly on main conversation-view');
  assert.equal(mainInst.phase, 'idle', 'Subagent stop indicator must NOT leak into main convAura');
  assert.ok(sideInst && sideInst.host.isConnected, 'Side aura mounts on subagent-tab-conversation');
  assert.equal(sideInst.mode, 'conv');
  assert.equal(sideInst.seatParent, subTab);
  assert.equal(subTab.getAttribute('data-ag-cs-side-aura-seat'), '1');
  assert.equal(sideInst.height, Math.round(1000 * 0.32), 'Subagent aura uses 32% conversation height');
  assert.equal(sideInst.phase, 'running', 'Subagent aura detects [data-testid="subagent-stop"] as running');

  // Layout B: subagent-tab-conversation with sibling composer wrapped in a column container
  subTab.remove();
  const colWrap = makeEl('div', { class: 'relative flex flex-col h-full w-full min-h-0' }, { w: 1000, h: 1000 });
  const subConvOnly = makeEl('div', { 'data-testid': 'subagent-tab-conversation' }, { w: 1000, h: 900 });
  const subComposerWrap = makeEl('div', { 'data-side-panel-composer': '' }, { w: 1000, h: 100 });
  const subInputBox = makeEl('div', { 'data-testid': 'agent-input-box' }, { w: 760, h: 80 });
  const subStopBtn = makeEl('button', { 'data-testid': 'stop-button' });
  subInputBox.appendChild(subStopBtn);
  subComposerWrap.appendChild(subInputBox);
  colWrap.appendChild(subConvOnly);
  colWrap.appendChild(subComposerWrap);
  sidePanelBody.appendChild(colWrap);

  ctl.sync();
  assert.equal(ctl.getSideInstance().seatParent, colWrap, 'Sibling-composer subagent mounts aura on parent column wrapper covering composer');
  assert.equal(colWrap.getAttribute('data-ag-cs-side-aura-seat'), '1');
  assert.equal(ctl.getSideInstance().phase, 'running', 'Subagent aura sees stop-button inside sibling composer');
  assert.equal(ctl.getInstance().phase, 'idle', 'Sibling subagent stop-button must NOT contaminate main convAura');

  // Triggering send from sibling composer routes cleanly to sideAura
  subStopBtn.remove();
  ctl.sync();
  env.advanceTimers(1500);
  env.flushRafs(16);
  ctl.sync();
  assert.equal(ctl.getSideInstance().phase, 'idle');
  ctl.triggerSideStart(subInputBox);
  assert.equal(ctl.getSideInstance().phase, 'start', 'triggerSideStart from sibling composer fires start on subagent aura');
  assert.equal(ctl.getInstance().phase, 'idle', 'triggerSideStart does not fire start on main convAura');

  // Closing subagent tab completely disposes WebGL2 context
  const disposesBefore = disposeCount;
  colWrap.remove();
  ctl.sync();
  assert.equal(ctl.getSideInstance(), null);
  assert.equal(disposeCount, disposesBefore + 1, 'Closing subagent tab disposes WebGL2 renderer');
  assert.equal(colWrap.hasAttribute('data-ag-cs-side-aura-seat'), false);

  // Layout C (negative test): horizontal flex-row split holding subagent-tab-conversation alongside a subagent list & another conversation-view/composer
  // MUST NOT climb onto the horizontal row container!
  const rowSplit = makeEl('div', { class: 'flex flex-row h-full w-full' }, { w: 1400, h: 1000 });
  const subAlone = makeEl('div', { 'data-testid': 'subagent-tab-conversation' }, { w: 1000, h: 1000 });
  const subListRail = makeEl('div', { class: 'w-48' }, { w: 200, h: 1000 });
  const subListNode = makeEl('div', { 'data-testid': 'subagent-node' });
  subListRail.appendChild(subListNode);
  const otherConv = makeEl('div', { 'data-testid': 'conversation-view' }, { w: 400, h: 1000 });
  const otherComposer = makeEl('div', { 'data-testid': 'agent-input-box' });
  const otherStop = makeEl('button', { 'data-testid': 'stop-button' });
  otherComposer.appendChild(otherStop);
  otherConv.appendChild(otherComposer);
  rowSplit.appendChild(subAlone);
  rowSplit.appendChild(subListRail);
  rowSplit.appendChild(otherConv);
  sidePanelBody.appendChild(rowSplit);

  ctl.sync();
  assert.equal(ctl.getSideInstance().seatParent, subAlone, 'Must NOT climb onto horizontal flex-row / multi-pane split container');
  assert.equal(rowSplit.hasAttribute('data-ag-cs-side-aura-seat'), false);
  assert.equal(ctl.getSideInstance().phase, 'idle', 'Other pane stop-button inside horizontal parent must NOT contaminate subagent aura');

  // Layout D: nested wrapper inside subagent-tab-conversation wrapping inner conversation-view
  rowSplit.remove();
  const subDeep = makeEl('div', { 'data-testid': 'subagent-tab-conversation' }, { w: 1000, h: 1000 });
  const innerWrap = makeEl('div', { class: 'relative flex-1' }, { w: 1000, h: 1000 });
  const deepInnerCv = makeEl('div', { 'data-testid': 'conversation-view' }, { w: 1000, h: 1000 });
  innerWrap.appendChild(deepInnerCv);
  subDeep.appendChild(innerWrap);
  sidePanelBody.appendChild(subDeep);
  ctl.sync();
  assert.equal(ctl.getSideInstance().seatParent, innerWrap, 'Nested inner conversation-view mounts aura on its inner wrapper inside subagent-tab-conversation');
  assert.equal(innerWrap.getAttribute('data-ag-cs-side-aura-seat'), '1');

  ctl.unmount();
  assert.equal(docBus.count('visibilitychange'), 0);
  assert.equal(winBus.count('blur'), 0);
  assert.equal(winBus.count('focus'), 0);
});
