import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const cdp = require(path.join(ROOT_DIR, 'cdp.js'));

const PLANNERS = [
  { value: 1534, modelId: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
  { value: 1533, modelId: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
  { value: 1532, modelId: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
  { value: 1535, modelId: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (Extra)' },
  { value: 1438, modelId: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)' },
  { value: 1437, modelId: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
  { value: 1427, modelId: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
];

const ORCH_OPT = {
  value: 1537,
  modelId: 'gemini-pro-orchestrator-neon',
  label: 'Orchestrator (Neon)',
};

function buildDeepFiber({ depth = 270, staleSelectorCtx, liveSelectorCtx }) {
  const mkChain = (selectorCtx) => {
    const leaf = { memoizedProps: {}, return: null };
    let cur = leaf;
    const provider = { memoizedProps: { value: selectorCtx }, return: null };
    cur.return = provider;
    cur = provider;
    for (let i = 0; i < depth; i += 1) {
      const parent = { memoizedProps: {}, return: null };
      cur.return = parent;
      cur = parent;
    }
    return { leaf, root: cur };
  };
  const stale = mkChain(staleSelectorCtx);
  const live = mkChain(liveSelectorCtx);
  const hostRootState = { current: live.root };
  stale.root.stateNode = hostRootState;
  live.root.stateNode = hostRootState;
  stale.leaf.alternate = live.leaf;
  live.leaf.alternate = stale.leaf;
  return stale.leaf;
}

function createMiniDom() {
  const makeClassList = (el) => ({
    add(...cls) {
      const set = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
      for (const c of cls) if (c) set.add(c);
      el.className = Array.from(set).join(' ');
    },
    remove(...cls) {
      const set = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
      for (const c of cls) set.delete(c);
      el.className = Array.from(set).join(' ');
    },
    contains(c) {
      return String(el.className || '').split(/\s+/).includes(c);
    },
    toggle(c, force) {
      const has = this.contains(c);
      const next = force === undefined ? !has : Boolean(force);
      if (next) this.add(c);
      else this.remove(c);
      return next;
    },
  });

  const makeStyle = () => {
    const map = new Map();
    return new Proxy(
      {
        setProperty(k, v) { map.set(k, String(v)); },
        getPropertyValue(k) { return map.get(k) || ''; },
        removeProperty(k) { map.delete(k); },
      },
      {
        get(t, prop) {
          if (prop in t) return t[prop];
          return map.get(String(prop)) || '';
        },
        set(t, prop, val) {
          map.set(String(prop), String(val));
          return true;
        },
      }
    );
  };

  function matchSingle(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    const s = sel.trim();
    if (!s) return false;
    if (s.includes(' ')) {
      const parts = s.split(/\s+/).filter(Boolean);
      if (!matchSingle(el, parts[parts.length - 1])) return false;
      let p = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        while (p && !matchSingle(p, parts[i])) p = p.parentElement;
        if (!p) return false;
        p = p.parentElement;
      }
      return true;
    }
    let rest = s;
    const tagM = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagM) {
      if (el.tagName !== tagM[0].toUpperCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    const toks = rest.match(/#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]|:not\([^)]+\)/g) || [];
    if (toks.join('') !== rest) return false;
    for (const tok of toks) {
      if (tok.startsWith(':not(') && tok.endsWith(')')) {
        if (matchSingle(el, tok.slice(5, -1))) return false;
      } else if (tok.startsWith('#')) {
        if (el.id !== tok.slice(1)) return false;
      } else if (tok.startsWith('.')) {
        if (!el.classList.contains(tok.slice(1))) return false;
      } else {
        const inner = tok.slice(1, -1);
        const eq = inner.indexOf('=');
        if (eq === -1) {
          if (!el.hasAttribute(inner.trim())) return false;
        } else {
          let attr = inner.slice(0, eq).trim();
          const want = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
          if (attr.endsWith('^')) {
            attr = attr.slice(0, -1);
            if (!(el.getAttribute(attr) || '').startsWith(want)) return false;
          } else if (attr.endsWith('*')) {
            attr = attr.slice(0, -1);
            if (!(el.getAttribute(attr) || '').includes(want)) return false;
          } else if (el.getAttribute(attr) !== want) {
            return false;
          }
        }
      }
    }
    return true;
  }

  function matches(el, selector) {
    return String(selector || '')
      .split(',')
      .some((part) => matchSingle(el, part));
  }

  let doc;
  function createElement(tag) {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      hidden: false,
      isConnected: true,
      parentNode: null,
      parentElement: null,
      childNodes: [],
      style: makeStyle(),
      get ownerDocument() { return doc; },
      get children() { return this.childNodes.filter((n) => n.nodeType === 1); },
      get firstChild() { return this.childNodes[0] || null; },
      get firstElementChild() { return this.children[0] || null; },
      get nextSibling() {
        if (!this.parentNode) return null;
        const arr = this.parentNode.childNodes;
        const i = arr.indexOf(this);
        return i >= 0 ? arr[i + 1] || null : null;
      },
      get nextElementSibling() {
        let cur = this.nextSibling;
        while (cur && cur.nodeType !== 1) cur = cur.nextSibling;
        return cur || null;
      },
      get textContent() {
        return this.childNodes.map((n) => (n.nodeType === 3 ? n.nodeValue : n.textContent)).join('');
      },
      set textContent(v) {
        this.childNodes = [];
        if (v !== null && v !== undefined && String(v) !== '') {
          this.appendChild(doc.createTextNode(String(v)));
        }
      },
      set innerHTML(v) {
        if (!v) this.childNodes = [];
      },
      get innerHTML() { return ''; },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
      },
      getAttribute(k) {
        if (k === 'id' && this.id) return this.id;
        if (k === 'class') return this.className;
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        child.parentElement = this;
        this.childNodes.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        child.parentElement = this;
        const idx = this.childNodes.indexOf(ref);
        if (idx === -1) this.childNodes.push(child);
        else this.childNodes.splice(idx, 0, child);
        return child;
      },
      removeChild(child) {
        const idx = this.childNodes.indexOf(child);
        if (idx !== -1) this.childNodes.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
        return child;
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      matches(sel) { return matches(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const ch of node.children) {
            if (matches(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(ev) {
        const e = Object.assign({ target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} }, ev);
        for (const fn of Array.from(listeners.get(e.type) || [])) fn(e);
        return true;
      },
      getBoundingClientRect() { return { left: 0, top: 0, right: 200, bottom: 28, width: 200, height: 28 }; },
      getContext() { return null; },
      focus() {},
      blur() {},
    };
    el.classList = makeClassList(el);
    return el;
  }

  const html = createElement('html');
  const head = createElement('head');
  const body = createElement('body');
  html.appendChild(head);
  html.appendChild(body);
  const docListeners = new Map();
  doc = {
    documentElement: html,
    head,
    body,
    readyState: 'complete',
    hidden: false,
    activeElement: null,
    createElement,
    createTextNode(text) {
      return { nodeType: 3, nodeValue: String(text ?? ''), parentNode: null, parentElement: null };
    },
    getElementById(id) {
      return html.querySelector(`#${id}`);
    },
    querySelector(sel) { return html.querySelector(sel); },
    querySelectorAll(sel) { return html.querySelectorAll(sel); },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };
  const win = {
    document: doc,
    navigator: { language: 'zh-CN' },
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle() { return { display: 'block', visibility: 'visible', color: '#fff' }; },
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; },
    requestAnimationFrame() { return 1; },
    cancelAnimationFrame() {},
    setTimeout,
    clearTimeout,
    localStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); },
      removeItem(k) { this._m.delete(k); },
    },
  };
  doc.defaultView = win;
  return { doc, win, body, head, html };
}

test('effort-slider resolves Orchestrator Carbon High via deep Fiber (>260) + data-model-label when orchPick.model === 0 and commits Neon High directly (not 0)', () => {
  const { doc, win, body } = createMiniDom();
  win.__agCodexEffortSliderDisableAutoBoot = true;

  const sandbox = {
    window: win,
    document: doc,
    navigator: win.navigator,
    localStorage: win.localStorage,
    setTimeout,
    clearTimeout,
    console,
    Map,
    Set,
    WeakMap,
    Promise,
    Date,
    Math,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    JSON,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(ROOT_DIR, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
  vm.runInContext(src, sandbox, { filename: 'upstream-client.js' });
  const api = sandbox.AntigravityCodexEffortSlider;
  assert.ok(api, 'AntigravityCodexEffortSlider must export');

  const idx = api.normalizeEffortIndex(new Map(), PLANNERS);
  const selectCalls = [];

  const staleCtx = {
    effortIndex: idx,
    modelOptions: [ORCH_OPT, ...PLANNERS],
    selectedModel: PLANNERS[2],
    orchestratorPlanners: PLANNERS,
    orchestratorPlannerIndex: idx,
    orchestratorDefaultPlanner: PLANNERS[2],
    orchestratorPick: { model: 1535, select: (v) => selectCalls.push(['stale', v]) },
  };
  const liveCtx = {
    effortIndex: idx,
    modelOptions: [ORCH_OPT, ...PLANNERS],
    selectedModel: ORCH_OPT,
    orchestratorPlanners: PLANNERS,
    orchestratorPlannerIndex: idx,
    orchestratorDefaultPlanner: PLANNERS[2], // Gemini 4 Neon (High) = 1532
    orchestratorPick: {
      model: 0,
      select(v) {
        selectCalls.push(['live', v]);
        this.model = v;
      },
    },
  };

  const trig = doc.createElement('button');
  trig.setAttribute('data-testid', 'model-selector-trigger');
  trig.setAttribute('data-model-label', 'Orchestrator Gemini 4 Carbon High');
  trig.setAttribute('aria-expanded', 'true');
  trig.textContent = 'Orchestrator Gemini 4 C...';
  trig.__reactFiber$test = buildDeepFiber({ depth: 270, staleSelectorCtx: staleCtx, liveSelectorCtx: liveCtx });
  body.appendChild(trig);

  const panel = doc.createElement('div');
  panel.setAttribute('data-testid', 'model-selector-panel');
  const listWrap = doc.createElement('div');
  panel.appendChild(listWrap);
  panel.__reactFiber$test = buildDeepFiber({ depth: 270, staleSelectorCtx: staleCtx, liveSelectorCtx: liveCtx });
  body.appendChild(panel);

  const obs = api.installAntigravityObserver({ document: doc, window: win, rememberEffort: false });
  try {
    const valEl = panel.querySelector('.ces-ag-effort-value');
    assert.ok(valEl, 'Effort slider value label must mount into panel');
    assert.equal(valEl.textContent, 'High', 'Active effort must reflect Carbon High');

    const ticks = panel.querySelectorAll('.ces-tick');
    assert.equal(ticks.length, 3, 'Carbon planner must render exactly 3 ticks (Low/Medium/High), NOT 4 ticks with Extra');

    // Keyboard step down from High -> Medium must commit Carbon Medium (1437)
    const sliderRoot = panel.querySelector('.ces-root');
    assert.ok(sliderRoot, 'Slider root must exist');
    sliderRoot.dispatchEvent({ type: 'keydown', key: 'ArrowLeft' });
    assert.deepEqual(selectCalls, [['live', 1437]], 'Stepping down from Carbon High must call live orchPick.select(1437)');
    obs.rescan(); // Reflect committed 1437 so optimistic override clears

    // Directly test resolving Neon (Extra) vs Neon (High) commit never resets to 0
    selectCalls.length = 0;
    liveCtx.orchestratorPick.model = 1535; // Neon Extra
    trig.setAttribute('data-model-label', 'Orchestrator Gemini 4 Neon Extra');
    obs.rescan();
    assert.equal(panel.querySelectorAll('.ces-tick').length, 4, 'Neon planner must render 4 ticks (Low/Medium/High/Extra)');
    const sliderRoot2 = panel.querySelector('.ces-root');
    sliderRoot2.dispatchEvent({ type: 'keydown', key: 'ArrowLeft' });
    assert.deepEqual(
      selectCalls,
      [['live', 1532]],
      'Selecting Neon High (1532 === orchDef.value) must pass 1532 directly and NEVER reset to 0'
    );
  } finally {
    obs.stop();
  }
});

test('periodic-picker never mounts .ag-pp-mini-keycap badge on composer model selector trigger', () => {
  const { doc, win, body } = createMiniDom();
  const sandbox = {
    window: win,
    document: doc,
    navigator: win.navigator,
    localStorage: win.localStorage,
    setTimeout,
    clearTimeout,
    console,
    Map,
    Set,
    WeakMap,
    Promise,
    Date,
    Math,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    JSON,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const name of ['pbr-grain-assets.js', 'audio-fx.js', 'model-catalog.js', 'host-bridge.js', 'oled-cyber-screen.js', 'keyboard-3d-gl.js', 'bento-ui.js', 'periodic-picker.js']) {
    const code = fs.readFileSync(path.join(ROOT_DIR, 'vendor', 'periodic-picker', name), 'utf8');
    vm.runInContext(code, sandbox, { filename: name });
  }

  const idx = new Map();
  const liveCtx = {
    effortIndex: idx,
    modelOptions: [ORCH_OPT, ...PLANNERS],
    selectedModel: ORCH_OPT,
    orchestratorPlanners: PLANNERS,
    orchestratorPlannerIndex: idx,
    orchestratorDefaultPlanner: PLANNERS[2],
    orchestratorPick: { model: 0, select: () => {} },
  };
  const staleCtx = {
    effortIndex: idx,
    modelOptions: [ORCH_OPT, ...PLANNERS],
    selectedModel: PLANNERS[2],
    orchestratorPlanners: PLANNERS,
    orchestratorPlannerIndex: idx,
    orchestratorDefaultPlanner: PLANNERS[2],
    orchestratorPick: { model: 1532, select: () => {} },
  };

  const trig = doc.createElement('button');
  trig.setAttribute('data-testid', 'model-selector-trigger');
  trig.setAttribute('data-model-label', 'Orchestrator Gemini 4 Carbon High');
  trig.textContent = 'Orchestrator Gemini 4 C...';
  trig.__reactFiber$pp = buildDeepFiber({ depth: 270, staleSelectorCtx: staleCtx, liveSelectorCtx: liveCtx });
  body.appendChild(trig);

  const inst = sandbox.__agPrismPeriodicPickerFactory.mountPeriodicPicker({ root: win, doc, mode: 'on' });
  try {
    assert.equal(trig.querySelector('.ag-pp-mini-keycap'), null, 'Mini keycap badge must NOT be mounted');
    inst.syncBadges();
    assert.equal(trig.querySelector('.ag-pp-mini-keycap'), null, 'syncBadges() must keep mini keycap removed');
  } finally {
    inst.destroy();
  }
});

test('host-workbench-enhancer fixes double-encoded Markdown image URIs, rescues fallback pills in sidebar preview, and restores cleanly on destroy', async () => {
  const { doc, win, body } = createMiniDom();
  const revokedUrls = [];
  let blobSeq = 0;
  win.Blob = class MockBlob {
    constructor(parts, opts) {
      this.parts = parts;
      this.type = opts?.type || '';
    }
  };
  win.URL = {
    createObjectURL(blob) {
      blobSeq += 1;
      return `blob:mock-${blobSeq}-${blob.type}`;
    },
    revokeObjectURL(url) {
      revokedUrls.push(url);
    },
  };

  const readCalls = [];
  const origReadFile = async (req) => {
    readCalls.push(req.uri);
    if (/%25/.test(req.uri)) throw new Error('ENOENT double-encoded');
    return { content: new Uint8Array([137, 80, 78, 71]) };
  };
  const agentSvc = {
    readFile: origReadFile,
    resolveArtifactUrl: () => undefined,
  };

  const sideBody = doc.createElement('div');
  sideBody.setAttribute('data-side-panel-body', '');
  sideBody.__reactFiber$md = buildDeepFiber({
    depth: 270,
    staleSelectorCtx: { readFile: async () => { throw new Error('stale'); }, resolveArtifactUrl: () => undefined },
    liveSelectorCtx: agentSvc,
  });
  const printRoot = doc.createElement('div');
  printRoot.setAttribute('data-print-root', 'file:///d%3A/study/%E6%96%B9%E6%A1%88%E4%BA%8C/01_doc.md');
  const fbBox = doc.createElement('div');
  fbBox.className = 'px-4 py-2';
  const pill = doc.createElement('span');
  pill.setAttribute('data-testid', 'entity-pill');
  pill.setAttribute('data-uri', 'file:///d%3A/study/%E6%96%B9%E6%A1%88%E4%BA%8C/02_%25E4%25BF%25A1%25E6%2581%25AF%2520flow.png');
  pill.textContent = '方案二示意图';
  fbBox.appendChild(pill);
  printRoot.appendChild(fbBox);
  sideBody.appendChild(printRoot);
  body.appendChild(sideBody);

  const enhMod = require(path.join(ROOT_DIR, 'host-workbench-enhancer.js'));
  const ctl = enhMod.createHostEnhancerController({
    doc,
    win,
    getLang: () => 'zh-CN',
    t: () => ({}),
    isDestroyed: () => false,
    isConvRunning: () => false,
    runGuardedMut: (fn) => fn(),
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    getConfig: () => ({}),
  });

  try {
    ctl.sync({ f: true });
    assert.notEqual(agentSvc.readFile, origReadFile, 'agentSvc.readFile must be wrapped');

    // Direct double-encoded readFile call should normalize on first attempt
    const directRes = await agentSvc.readFile({
      uri: 'file:///d%3A/study/%E6%96%B9%E6%A1%88%E4%BA%8C/02_%25E4%25BF%25A1%25E6%2581%25AF%2520flow.png',
    });
    assert.equal(directRes.content.byteLength, 4);
    assert.equal(
      readCalls.includes('file:///d%3A/study/%E6%96%B9%E6%A1%88%E4%BA%8C/02_%E4%BF%A1%E6%81%AF%20flow.png'),
      true,
      'Normalized single-encoded URI must be passed to original readFile'
    );

    // Wait microtasks for Rescue A DOM image insertion
    await new Promise((r) => setTimeout(r, 20));
    const rescuedImg = fbBox.querySelector('.ag-cs-md-inline-img');
    assert.ok(rescuedImg, 'Fallback pill block must be rescued into inline .ag-cs-md-inline-img');
    assert.match(rescuedImg.src, /^blob:mock-\d+-image\/png$/);
    assert.equal(pill.style.display, 'none', 'Fallback pill must be hidden while inline image is shown');
  } finally {
    ctl.destroy();
  }

  assert.equal(agentSvc.readFile, origReadFile, 'destroy() must restore original agentSvc.readFile');
  assert.equal(fbBox.querySelector('.ag-cs-md-inline-img'), null, 'destroy() must remove rescued inline image');
  assert.equal(pill.style.display, '', 'destroy() must restore fallback pill visibility');
  assert.ok(revokedUrls.length >= 1, 'destroy() must revoke created blob URLs');
});

test('style.css & cdp.js preserve Codex flat styling, hide .ag-pp-mini-keycap, style rescued MD images, and preserve AI mascot visibility', () => {
  const css = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
  assert.match(css, /&:not\(\[data-agy-compact\]\)\[data-ag-cs-cjk="1"\]/, 'CJK line-height must yield to agy-powertools data-agy-compact');
  assert.match(css, /&:not\(\[data-agy-user-bubble\]\) :is\(\[data-testid="user-message-bubble"\],\.agy-user-bubble\)/, 'User bubble rules must yield to data-agy-user-bubble');
  assert.match(css, /&\[data-ag-cs-has-crab="1"\] \.surface-composer-card\{position:relative !important;overflow:visible !important;\}/, 'Composer card must keep overflow:visible so AI mascots are never clipped when composerRestyle is off');
  assert.match(css, /& \.ag-pp-mini-keycap\{display:none !important;\}/, 'style.css must hide .ag-pp-mini-keycap');
  assert.match(css, /& \.ag-cs-md-inline-img\{/, 'style.css must style rescued .ag-cs-md-inline-img');
  assert.match(css, /&\[data-ag-cs-composer="off"\] :is\(\.surface-composer-card,\[data-testid="step-plan"\]\)>\.ag-cs-prism-rim-cv\{display:none !important;\}/, 'Prism rim canvas must stay hidden when composerRestyle is off');

  assert.match(cdp.ISOLATED_HOST_I18N_PAUSE_EXPRESSION, /g\.__agyLocalization\s*\|\|\s*g\.__agyPowertools/, 'cdp.js external host-i18n detector must recognize agy-powertools');
});

test('effort-slider supports 3-row preset Orchestrator (Argon / Carbon / Neon) without orchestratorPick and without hiding when composerRestyle is false', () => {
  const { doc, win, body } = createMiniDom();
  win.__agCodexEffortSliderDisableAutoBoot = true;

  const sandbox = {
    window: win,
    document: doc,
    navigator: win.navigator,
    localStorage: win.localStorage,
    setTimeout,
    clearTimeout,
    console,
    Map,
    Set,
    WeakMap,
    Promise,
    Date,
    Math,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    JSON,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(ROOT_DIR, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
  vm.runInContext(src, sandbox, { filename: 'upstream-client.js' });
  const api = sandbox.AntigravityCodexEffortSlider;
  assert.ok(api, 'AntigravityCodexEffortSlider must export');

  const ORCH_NEON = { value: 1537, modelId: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' };
  const ORCH_CARBON = { value: 1667, modelId: 'gemini-pro-orchestrator-carbon', label: 'Orchestrator (Carbon)' };
  const ORCH_ARGON = { value: 1668, modelId: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' };
  const modelOptions = [PLANNERS[3], ORCH_NEON, ORCH_CARBON, ORCH_ARGON, ...PLANNERS];
  const idx = api.normalizeEffortIndex(new Map(), modelOptions);

  const commits = [];
  const liveCtx = {
    effortIndex: idx,
    modelOptions,
    selectedModel: ORCH_CARBON,
    conversationId: 'conv-preset-1',
    setModelConfigByLabelForConversation(label, cid, keepOpen) {
      commits.push({ label, cid, keepOpen });
      const found = modelOptions.find((o) => o.label === label);
      if (found) liveCtx.selectedModel = found;
    },
  };

  const directProfile = api.resolveModelEffortProfile(liveCtx, ORCH_CARBON);
  assert.ok(directProfile);
  assert.equal(directProfile.isOrchestrator, true);
  assert.equal(directProfile.orchestratorTunable, false);
  assert.equal(directProfile.orchestratorPresetTunable, true);
  assert.equal(directProfile.locked, false);
  assert.deepEqual([...directProfile.levels.map((l) => l.label)], ['Argon', 'Carbon', 'Neon']);
  assert.equal(directProfile.currentIndex, 1);
  assert.equal(directProfile.currentEffort, 'carbon');
  assert.equal(directProfile.currentLabel, 'Carbon');

  const wrapWithConvProps = (leaf) => {
    const convNode = { memoizedProps: { conversationId: 'conv-preset-1', placement: 'top-start' }, return: leaf.return };
    leaf.return = convNode;
    if (leaf.alternate) {
      leaf.alternate.return = { memoizedProps: { conversationId: 'conv-preset-1', placement: 'top-start' }, return: leaf.alternate.return };
    }
    return leaf;
  };

  const trig = doc.createElement('button');
  trig.setAttribute('data-testid', 'model-selector-trigger');
  trig.setAttribute('data-model-label', 'Orchestrator (Carbon)');
  trig.setAttribute('aria-expanded', 'true');
  trig.textContent = 'Orchestrator (Carbon)';
  trig.__reactFiber$preset = wrapWithConvProps(buildDeepFiber({
    depth: 40,
    staleSelectorCtx: { ...liveCtx, selectedModel: ORCH_NEON },
    liveSelectorCtx: liveCtx,
  }));
  body.appendChild(trig);

  const panel = doc.createElement('div');
  panel.setAttribute('data-testid', 'model-selector-panel');
  const listWrap = doc.createElement('div');
  const mkItem = (label) => {
    const it = doc.createElement('div');
    it.setAttribute('role', 'menuitem');
    it.setAttribute('data-testid', 'model-selector-item');
    it.setAttribute('data-model-label', label);
    it.textContent = label;
    listWrap.appendChild(it);
    return it;
  };
  const neonItem = mkItem('Orchestrator (Neon)');
  const carbonItem = mkItem('Orchestrator (Carbon)');
  const argonItem = mkItem('Orchestrator (Argon)');
  panel.appendChild(listWrap);
  panel.__reactFiber$preset = wrapWithConvProps(buildDeepFiber({
    depth: 40,
    staleSelectorCtx: { ...liveCtx, selectedModel: ORCH_NEON },
    liveSelectorCtx: liveCtx,
  }));
  body.appendChild(panel);

  const obs = api.installAntigravityObserver({ document: doc, window: win, rememberEffort: false });
  try {
    const row = panel.querySelector('.ces-ag-effort-row');
    const valEl = panel.querySelector('.ces-ag-effort-value');
    assert.ok(row && valEl, 'Effort slider row and value label must be mounted');
    assert.equal(panel.hasAttribute('data-ag-cs-orch-active'), false, 'Panel must NOT set data-ag-cs-orch-active without orchestrator-effort-bar');
    assert.equal(row.getAttribute('data-row-hidden'), 'false', 'Effort slider row must stay visible when composerRestyle is off');
    assert.equal(valEl.textContent, 'Carbon');
    assert.equal(panel.querySelectorAll('.ces-tick').length, 3, 'Must render 3 preset ticks (Argon/Carbon/Neon)');
    assert.equal(carbonItem.getAttribute('data-ces-model-selected'), 'true');
    assert.equal(neonItem.getAttribute('data-ces-model-selected'), 'false');
    assert.equal(argonItem.getAttribute('data-ces-model-selected'), 'false');

    const sliderRoot = panel.querySelector('.ces-root');
    sliderRoot.dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
    assert.deepEqual(commits, [{ label: 'Orchestrator (Neon)', cid: 'conv-preset-1', keepOpen: true }]);
    trig.setAttribute('data-model-label', 'Orchestrator (Neon)');
    obs.rescan();
    assert.equal(valEl.textContent, 'Neon');
    assert.equal(neonItem.getAttribute('data-ces-model-selected'), 'true');
    assert.equal(carbonItem.getAttribute('data-ces-model-selected'), 'false');

    // Switching from a non-orchestrator model by clicking Orchestrator (Carbon) row must commit Carbon (not hijack to Neon)
    commits.length = 0;
    liveCtx.selectedModel = PLANNERS[3];
    trig.setAttribute('data-model-label', PLANNERS[3].label);
    obs.rescan();
    panel.dispatchEvent({ type: 'click', target: carbonItem, stopImmediatePropagation() {} });
    assert.deepEqual(commits, [{ label: 'Orchestrator (Carbon)', cid: 'conv-preset-1', keepOpen: true }]);
    assert.equal(valEl.textContent, 'Carbon');

    // Clicking another preset row (Argon) keeps menu open and moves slider; clicking active row again lets native close run
    commits.length = 0;
    panel.dispatchEvent({ type: 'click', target: argonItem, stopImmediatePropagation() {} });
    assert.deepEqual(commits, [{ label: 'Orchestrator (Argon)', cid: 'conv-preset-1', keepOpen: true }]);
    assert.equal(valEl.textContent, 'Argon');

    commits.length = 0;
    panel.dispatchEvent({ type: 'click', target: argonItem, stopImmediatePropagation() {} });
    assert.deepEqual(commits, [], 'Clicking already-active Orchestrator row must not intercept native close');
  } finally {
    obs.stop();
  }
});

test('effort-slider keeps single locked Orchestrator row visible (data-row-hidden=false) when orchestrator-effort-bar is absent', () => {
  const { doc, win, body } = createMiniDom();
  win.__agCodexEffortSliderDisableAutoBoot = true;
  const sandbox = {
    window: win, document: doc, navigator: win.navigator, localStorage: win.localStorage,
    setTimeout, clearTimeout, console, Map, Set, WeakMap, Promise, Date, Math, Object, Array,
    Number, String, Boolean, RegExp, JSON, parseInt, parseFloat, isNaN, isFinite,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8'), sandbox, { filename: 'upstream-client.js' });
  const api = sandbox.AntigravityCodexEffortSlider;

  const SINGLE_ORCH = { value: 1667, modelId: 'gemini-pro-orchestrator-carbon', label: 'Orchestrator (Carbon)' };
  const idx = api.normalizeEffortIndex(new Map(), PLANNERS);
  const liveCtx = { effortIndex: idx, modelOptions: [SINGLE_ORCH, ...PLANNERS], selectedModel: SINGLE_ORCH };

  const trig = doc.createElement('button');
  trig.setAttribute('data-testid', 'model-selector-trigger');
  trig.setAttribute('data-model-label', SINGLE_ORCH.label);
  trig.__reactFiber$single = buildDeepFiber({ depth: 20, staleSelectorCtx: liveCtx, liveSelectorCtx: liveCtx });
  body.appendChild(trig);

  const panel = doc.createElement('div');
  panel.setAttribute('data-testid', 'model-selector-panel');
  panel.appendChild(doc.createElement('div'));
  panel.__reactFiber$single = buildDeepFiber({ depth: 20, staleSelectorCtx: liveCtx, liveSelectorCtx: liveCtx });
  body.appendChild(panel);

  const obs = api.installAntigravityObserver({ document: doc, window: win, rememberEffort: false });
  try {
    const row = panel.querySelector('.ces-ag-effort-row');
    const valEl = panel.querySelector('.ces-ag-effort-value');
    assert.ok(row && valEl);
    assert.equal(panel.hasAttribute('data-ag-cs-orch-active'), false);
    assert.equal(row.getAttribute('data-row-hidden'), 'false');
    assert.equal(valEl.textContent, 'Carbon');
  } finally {
    obs.stop();
  }
});
