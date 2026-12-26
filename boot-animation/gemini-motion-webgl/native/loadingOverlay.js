"use strict";

// Replaces Antigravity's dist/loadingOverlay.js behavior at runtime. No separate application window is created.
const { WebContentsView } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const overlays = new WeakMap();
const completed = new WeakSet();
const root = path.join(os.homedir(), ".gemini", "antigravity-launcher", "gemini-motion");
const page = path.join(root, "native", "boot.html");
const pageUrl = pathToFileURL(page).href;
const logPath = path.join(root, "native", "native-startup.jsonl");

// The expression returns structural flags only, never page text or input values.
function readJsonSafe(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

function resolveExpectedUiPlugins(geminiHome = path.join(os.homedir(), ".gemini")) {
    const fallback = { expectPowertools: false, expectPrism: false, expectPrismMascot: false };
    try {
        const configDir = path.join(geminiHome, "config");
        const pluginsDir = path.join(configDir, "plugins");
        const hostCfg = readJsonSafe(path.join(configDir, "config.json"));
        if (!hostCfg || typeof hostCfg !== "object") return fallback;

        let expectPowertools =
            hostCfg?.plugins?.["agy-powertools"]?.enabled === true &&
            fs.existsSync(path.join(pluginsDir, "agy-powertools", "plugin.json"));
        if (expectPowertools) {
            const ptSettings = readJsonSafe(
                path.join(geminiHome, "antigravity", "plugin_data", "agy-powertools", "settings.json")
            );
            if (ptSettings && ptSettings.enabled === false) {
                expectPowertools = false;
            }
        }

        const expectPrism =
            hostCfg?.plugins?.["obsidian-prism"]?.enabled === true &&
            fs.existsSync(path.join(pluginsDir, "obsidian-prism", "plugin.json"));
        let expectPrismMascot = false;
        if (expectPrism) {
            const prismCfg =
                readJsonSafe(path.join(pluginsDir, "obsidian-prism", "config.json")) ??
                readJsonSafe(path.join(geminiHome, "antigravity", "obsidian-prism", "config.json"));
            expectPrismMascot = prismCfg ? prismCfg.mascot !== "off" && prismCfg.mascot !== false : false;
        }

        return { expectPowertools, expectPrism, expectPrismMascot };
    } catch {
        return fallback;
    }
}

function buildReadinessExpression(expected = {}) {
    const expectPowertools = Boolean(expected?.expectPowertools);
    const expectPrism = Boolean(expected?.expectPrism);
    const expectPrismMascot = Boolean(expected?.expectPrismMascot);
    return `(() => {
    const expectPowertools = ${JSON.stringify(expectPowertools)};
    const expectPrism = ${JSON.stringify(expectPrism)};
    const expectPrismMascot = ${JSON.stringify(expectPrismMascot)};
    function visible(element) {
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden'
            && style.display !== 'none' && style.opacity !== '0';
    }
    function usable(element) {
        return visible(element) && !element.disabled && element.getAttribute('aria-disabled') !== 'true'
            && !element.closest('[inert]');
    }
    function any(selector) { return Array.from(document.querySelectorAll(selector)).some(usable); }
    const composer = any('[data-testid=agent-input-box] [contenteditable=true], [data-testid=agent-input-box] textarea');
    const model = any('[data-testid=model-selector-trigger]');
    const workbench = any('.monaco-workbench .part.editor')
        && any('.monaco-workbench .part.activitybar, .monaco-workbench .part.sidebar');
    const blocking = Array.from(document.querySelectorAll('[aria-busy=true],[role=progressbar]')).some(element => {
        if (!visible(element)) return false;
        const rect = element.getBoundingClientRect();
        return element === document.body || element.id === 'root'
            || rect.width * rect.height > innerWidth * innerHeight * .45;
    });
    const workspaceReady = document.readyState === 'complete' && ((composer && model) || workbench) && !blocking;
    const pt = globalThis.__agyPowertools;
    const hasComposerModel = Boolean(document.querySelector('.surface-composer-card [data-testid="model-selector-trigger"]'));
    const wantsComposerIndicators = Boolean(pt?.settings?.contextRing || pt?.settings?.composerQuota);
    const powertoolsReady = !expectPowertools
        ? true
        : Boolean(
            pt &&
            (pt.settings?.enabled === false ||
                (hasComposerModel && wantsComposerIndicators
                    ? document.querySelector('.surface-composer-card [data-agy-powertools-root], [data-testid="agy-context-ring-trigger"], [data-testid="agy-composer-quota-trigger"]')
                    : (document.querySelector('[data-agy-powertools-root], #agy-powertools-density') || pt.status?.healthy === true)))
        );
    const prismApi = (typeof window !== 'undefined' ? (window.__agPrism || window.__agClaudeStyle) : null) || globalThis.__agPrism || globalThis.__agClaudeStyle;
    const prismStyleReady = Boolean(document.documentElement?.hasAttribute?.('data-ag-cs-style') || document.getElementById('ag-codex-effort-slider-styles'));
    const prismMascotReady = !expectPrismMascot || !composer
        ? true
        : Boolean(document.querySelector('.ag-cs-crab canvas, .ag-v2-mascot-canvas, .ag-cs-crab[data-ready]'));
    const prismReady = !expectPrism ? true : Boolean(prismApi && prismStyleReady && prismMascotReady);
    const pluginsReady = powertoolsReady && prismReady;
    const ready = workspaceReady && pluginsReady;
    return {
        complete: document.readyState === 'complete',
        workspaceReady,
        powertoolsReady,
        prismReady,
        pluginsReady,
        ready,
        login: any('input[type=password],input[autocomplete=username],input[autocomplete=current-password]'),
        error: document.documentURI.startsWith('chrome-error:')
    };
})()`;
}

const readinessExpression = buildReadinessExpression({});

function appUrl(url) {
    try {
        const parsed = new URL(url);
        return (parsed.protocol === "https:" || parsed.protocol === "http:")
            && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
    } catch { return false; }
}

function attachLoadingOverlay(win, _foregroundColor, _backgroundColor, helpers) {
    if (!win || win.isDestroyed()) return;
    if (completed.has(win)) { win.emit("gemini-boot-released"); return; }
    const existing = overlays.get(win);
    if (existing) return existing;
    const started = Date.now();
    let view;
    let viewId;
    function log(event, fields = {}) {
        try {
            if (fs.existsSync(logPath) && fs.statSync(logPath).size > 256 * 1024) fs.writeFileSync(logPath, "");
            fs.appendFileSync(logPath, JSON.stringify({ timestamp: new Date().toISOString(), pid: process.pid,
                windowId: win.id, viewId, event, elapsedMs: Date.now() - started, ...fields }) + "\n");
        } catch { /* Diagnostic storage must not affect application startup. */ }
    }
    const required = [page, path.join(root, "native", "boot.js"), path.join(root, "native", "boot.css"),
        path.join(root, "Gemini-Startup.mp4"), path.join(root, "Gemini-Wait.mp4"), path.join(root, "Gemini-Preview.jpg")];
    if (required.some(file => !fs.existsSync(file))) {
        completed.add(win);
        log("resource-failed");
        win.emit("gemini-boot-released");
        return;
    }
    // Resolve hubContents via injected helpers first (when loaded from external runtime-hook), then fallback.
    const expectedPlugins = helpers?.expectedUiPlugins ?? resolveExpectedUiPlugins();
    const pluginWaitTimeoutMs = Number.isFinite(helpers?.pluginWaitTimeoutMs)
        ? Math.max(0, helpers.pluginWaitTimeoutMs)
        : 4500;
    const probeExpression = buildReadinessExpression(expectedPlugins);
    let hubContents;
    let prevBackgroundThrottling = null;
    try {
        let resolvedHub = helpers?.getHubWebContents?.(win);
        if (!resolvedHub) {
            try { resolvedHub = require("./utils").getHubWebContents?.(win); } catch { /* ignore when loaded externally */ }
        }
        hubContents = resolvedHub ?? win.webContents;
        if (!hubContents || hubContents.isDestroyed()) throw new Error("Workspace unavailable");
        try {
            if (typeof hubContents.getBackgroundThrottling === "function") {
                prevBackgroundThrottling = hubContents.getBackgroundThrottling();
            }
            hubContents.setBackgroundThrottling?.(false);
        } catch { /* Ignore when WebContents mock omits throttling controls. */ }
        view = new WebContentsView({ webPreferences: {
            nodeIntegration: false, contextIsolation: true, sandbox: true,
            autoplayPolicy: "no-user-gesture-required", backgroundThrottling: false,
        } });
        view.setBackgroundColor("#00000000");
    } catch {
        if (prevBackgroundThrottling !== null && hubContents && !hubContents.isDestroyed()) {
            try { hubContents.setBackgroundThrottling?.(prevBackgroundThrottling); } catch {}
        }
        if (view && !view.webContents.isDestroyed()) view.webContents.close();
        completed.add(win);
        log("view-create-failed");
        win.emit("gemini-boot-released");
        return;
    }
    const contents = view.webContents;
    viewId = contents.id;
    const subscriptions = [];
    let disposed = false;
    let releasing = false;
    let busy = false;
    let readySamples = 0;
    let unknownSince = 0;
    let workspaceReadySince = 0;
    let revealTimer;
    let lastProbe = "";
    let pollTimer;
    let deadline;
    let mediaTimer;
    let mediaBusy = false;
    let mediaPhase = "";
    let previousMediaTime = 0;

    function listen(emitter, event, handler) {
        emitter.on(event, handler);
        subscriptions.push(() => emitter.off(event, handler));
    }

    function remove(reason) {
        if (disposed) return;
        disposed = true;
        clearInterval(pollTimer);
        clearTimeout(deadline);
        clearTimeout(revealTimer);
        clearInterval(mediaTimer);
        for (const unsubscribe of subscriptions) unsubscribe();
        if (prevBackgroundThrottling !== null && !hubContents.isDestroyed()) {
            try { hubContents.setBackgroundThrottling?.(prevBackgroundThrottling); } catch {}
        }
        const restoreInput = !win.isDestroyed() && win.isFocused() && !contents.isDestroyed() && contents.isFocused();
        if (!win.isDestroyed()) {
            try { win.contentView.removeChildView(view); } catch { }
        }
        if (!contents.isDestroyed()) contents.close();
        overlays.delete(win);
        completed.add(win);
        if (!win.isDestroyed()) win.emit("gemini-boot-released");
        if (restoreInput && !hubContents.isDestroyed()) hubContents.focus();
        log("removed", { reason });
    }

    function release(reason, animate = true) {
        if (disposed || releasing) return;
        releasing = true;
        clearInterval(pollTimer);
        clearTimeout(deadline);
        log("release-request", { reason });
        if (!animate || contents.isDestroyed() || win.isDestroyed()) { remove(reason); return; }
        // The page fades its opaque scene to transparent, exposing the hub in this same HWND.
        void contents.executeJavaScript("window.geminiBootReveal?.()", false).catch(() => remove(reason));
        revealTimer = setTimeout(() => remove(reason), 220);
    }

    function updateBounds() {
        if (disposed || win.isDestroyed() || contents.isDestroyed()) return;
        const [width, height] = win.getContentSize();
        view.setBounds({ x: 0, y: 0, width, height });
    }

    async function probe() {
        if (busy || disposed || releasing || hubContents.isDestroyed() || win.isDestroyed()) return;
        const url = hubContents.getURL();
        if (!appUrl(url)) {
            if (url && url !== "about:blank" && !url.startsWith("about:blank#")) {
                release("non-workspace-page");
            }
            return;
        }
        busy = true;
        try {
            const result = await hubContents.executeJavaScript(probeExpression, false);
            if (disposed || releasing) return;
            const workspaceReady = Boolean(result?.workspaceReady ?? result?.ready);
            const powertoolsReady = result?.powertoolsReady !== false;
            const prismReady = result?.prismReady !== false;
            const pluginsReady = result?.pluginsReady !== false && powertoolsReady && prismReady;
            const fullyReady = Boolean(result?.ready === true && workspaceReady && pluginsReady);
            readySamples = fullyReady ? readySamples + 1 : 0;
            if (workspaceReady && !pluginsReady) {
                if (!workspaceReadySince) workspaceReadySince = Date.now();
            } else {
                workspaceReadySince = 0;
            }
            const state = result?.error
                ? "error"
                : result?.login
                    ? "login"
                    : fullyReady
                        ? "ready"
                        : workspaceReady
                            ? "waiting-plugins"
                            : "loading";
            if (state !== lastProbe) {
                lastProbe = state;
                if (state === "waiting-plugins") log("ready-probe", { state, powertoolsReady, prismReady });
                else log("ready-probe", { state });
            }
            if (result?.error || result?.login) { release(state); return; }
            if (readySamples >= 2) { release("workspace-ready"); return; }
            if (workspaceReady && !pluginsReady && workspaceReadySince && Date.now() - workspaceReadySince >= pluginWaitTimeoutMs) {
                log("plugin-ready-timeout", { powertoolsReady, prismReady, waitedMs: Date.now() - workspaceReadySince });
                release("workspace-plugin-timeout");
                return;
            }
            if (result?.complete) {
                if (!unknownSince) unknownSince = Date.now();
                if (Date.now() - unknownSince >= 15000) release("unknown-page-timeout");
            } else unknownSince = 0;
        } catch { readySamples = 0; workspaceReadySince = 0; }
        finally { busy = false; }
    }

    async function observeMedia() {
        if (mediaBusy || disposed || releasing || contents.isDestroyed()) return;
        mediaBusy = true;
        try {
            const state = await contents.executeJavaScript("window.__geminiBootState", false);
            if (disposed || releasing || !state || !Number.isFinite(state.mediaTime)) return;
            if ((state.phase === "intro" || state.phase === "wait") && state.mediaTime > .025 && state.mediaReadyState >= 2) {
                if (state.phase !== mediaPhase) {
                    mediaPhase = state.phase;
                    log("media-playing", { phase: mediaPhase, decoded: true });
                } else if (mediaPhase === "wait" && state.mediaTime + .5 < previousMediaTime) log("media-loop", { phase: "wait" });
                previousMediaTime = state.mediaTime;
            }
        } catch { /* The page can be navigating or closing during a sample. */ }
        finally { mediaBusy = false; }
    }

    const controller = { release: () => release("requested"), dispose: () => remove("disposed") };
    overlays.set(win, controller);
    try {
        win.contentView.addChildView(view);
        updateBounds();
    } catch {
        remove("view-attach-failed");
        return;
    }
    listen(win, "resize", updateBounds);
    listen(win, "closed", () => remove("window-closed"));
    listen(hubContents, "destroyed", () => remove("workspace-destroyed"));
    listen(hubContents, "render-process-gone", () => release("workspace-renderer-exited", false));
    listen(hubContents, "did-fail-load", (_event, code, _description, _url, isMainFrame) => {
        if (isMainFrame !== false && code !== -3) release("workspace-load-failed", false);
    });
    listen(hubContents, "did-start-navigation", (_event, _url, inPlace, isMainFrame) => {
        if (isMainFrame !== false && !inPlace) { readySamples = 0; unknownSince = 0; workspaceReadySince = 0; }
    });
    listen(hubContents, "did-finish-load", () => { void probe(); });
    const onKey = (event, input) => {
        if (input.type === "keyDown" && input.key === "Escape") { event.preventDefault(); release("escape"); }
    };
    listen(hubContents, "before-input-event", onKey);
    listen(contents, "before-input-event", onKey);
    listen(contents, "did-fail-load", (_event, code) => {
        if (code !== -3) release("animation-load-failed", false);
    });
    listen(contents, "render-process-gone", () => release("animation-renderer-exited", false));
    listen(contents, "destroyed", () => remove("animation-destroyed"));
    listen(contents, "did-navigate-in-page", (_event, url, isMainFrame) => {
        if (isMainFrame !== false && (url === pageUrl + "#skip" || url === pageUrl + "#media-failed"))
            release(url.endsWith("#skip") ? "user-skip" : "animation-media-failed");
    });
    listen(contents, "will-navigate", (event, url) => {
        if (url !== pageUrl) event.preventDefault();
    });
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    listen(contents, "dom-ready", () => {
        if (!disposed && !win.isDestroyed() && win.isFocused()) contents.focus();
    });
    pollTimer = setInterval(() => { void probe(); }, 150);
    mediaTimer = setInterval(() => { void observeMedia(); }, 500);
    deadline = setTimeout(() => release("startup-timeout"), 60000);
    log("attach", { size: win.getContentSize(), singleWindow: true });
    void contents.loadFile(page).catch(() => release("animation-load-failed", false));
    return controller;
}

exports.attachLoadingOverlay = attachLoadingOverlay;
exports.buildReadinessExpression = buildReadinessExpression;
exports.resolveExpectedUiPlugins = resolveExpectedUiPlugins;
