"use strict";

/**
 * Version-agnostic runtime hook for Antigravity single-window native startup animation.
 * Loaded via a 1-line guarded require() injected into app.asar's entrypoint.
 *
 * Three-tier safety design:
 *  - Tier 1: Intercept languageServer.startAndMonitorLanguageServer to open the real
 *            centered 16:9 Hub window immediately and play Gemini-Startup.mp4 while LS boots.
 *  - Tier 2: If upstream refactors languageServer exports, fall back to intercepting the
 *            first local Hub utils.createWindow call with the same 16:9 overlay.
 *  - Tier 3: Any missing media, disabled.flag, or unexpected runtime error automatically
 *            unlocks the window, shows it, and delegates to vendor loadingOverlay.
 */

const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");

(function installGeminiBootHook() {
    if (globalThis.__geminiBootHookInstalled) {
        return;
    }
    if (process.platform !== "win32") {
        return;
    }
    if (process.env.ELECTRON_RUN_AS_NODE) {
        return;
    }
    if (process.type && process.type !== "browser") {
        return;
    }
    if (process.argv.includes("--headless")) {
        return;
    }

    const motionRoot = process.env.GEMINI_MOTION_ROOT
        ? path.resolve(process.env.GEMINI_MOTION_ROOT)
        : path.join(os.homedir(), ".gemini", "antigravity-launcher", "gemini-motion");
    const nativeDir = path.join(motionRoot, "native");

    let nekoObserverHost = null;
    try {
        const nekoHostPath = path.join(nativeDir, "neko-observer", "host.cjs");
        if (fs.existsSync(nekoHostPath)) {
            nekoObserverHost = require(nekoHostPath);
        }
    } catch {}

    const logPath = path.join(nativeDir, "native-startup.jsonl");
    function logHook(event, fields = {}) {
        try {
            if (fs.existsSync(logPath) && fs.statSync(logPath).size > 256 * 1024) {
                fs.writeFileSync(logPath, "");
            }
            fs.appendFileSync(
                logPath,
                JSON.stringify({
                    timestamp: new Date().toISOString(),
                    pid: process.pid,
                    event,
                    ...fields,
                }) + "\n"
            );
        } catch {
            // Diagnostic logging must never break application startup.
        }
    }

    let prismCdpGuardApplied = false;
    function isObsidianPrismEnabled() {
        try {
            if (process.env.AG_PRISM_DISABLE_NATIVE_CDP === "1") {
                return false;
            }
            const geminiConfigDir = path.join(os.homedir(), ".gemini", "config");
            const manifestPath = path.join(geminiConfigDir, "plugins", "obsidian-prism", "plugin.json");
            const configPath = path.join(geminiConfigDir, "config.json");
            if (!fs.existsSync(manifestPath) || !fs.existsSync(configPath)) {
                return false;
            }
            const raw = fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, "");
            const cfg = JSON.parse(raw);
            return cfg?.plugins?.["obsidian-prism"]?.enabled === true;
        } catch {
            return false;
        }
    }

    function isAgyPowertoolsEnabled() {
        try {
            const geminiConfigDir = path.join(os.homedir(), ".gemini", "config");
            const manifestPath = path.join(geminiConfigDir, "plugins", "agy-powertools", "plugin.json");
            const configPath = path.join(geminiConfigDir, "config.json");
            if (!fs.existsSync(manifestPath) || !fs.existsSync(configPath)) {
                return false;
            }
            const raw = fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, "");
            const cfg = JSON.parse(raw);
            return cfg?.plugins?.["agy-powertools"]?.enabled === true;
        } catch {
            return false;
        }
    }

    function shouldEnableNativeCdp() {
        return isObsidianPrismEnabled() || isAgyPowertoolsEnabled();
    }

    function ensurePrismCdpSwitchSafe(electronMod) {
        if (prismCdpGuardApplied) {
            return false;
        }
        prismCdpGuardApplied = true;
        try {
            if (!shouldEnableNativeCdp()) {
                return false;
            }
            const cmdLine = electronMod?.app?.commandLine;
            if (!cmdLine || typeof cmdLine.hasSwitch !== "function" || typeof cmdLine.appendSwitch !== "function") {
                return false;
            }
            if (cmdLine.hasSwitch("remote-debugging-port")) {
                return false;
            }
            cmdLine.appendSwitch("remote-debugging-port", "0");
            logHook("prism-cdp-switch-appended", { port: "0" });
            return true;
        } catch (error) {
            logHook("hook-error", { stage: "prism-cdp-switch", message: error?.message || String(error) });
            return false;
        }
    }

    function attachNekoObserverSafe(electronMod) {
        try {
            if (nekoObserverHost && typeof nekoObserverHost.attachElectron === "function") {
                nekoObserverHost.attachElectron(electronMod);
            }
        } catch {}
    }

    const disabledFlag = path.join(nativeDir, "disabled.flag");
    const requiredFiles = [
        path.join(nativeDir, "loadingOverlay.js"),
        path.join(nativeDir, "boot.html"),
        path.join(nativeDir, "boot.js"),
        path.join(nativeDir, "boot.css"),
        path.join(motionRoot, "Gemini-Startup.mp4"),
        path.join(motionRoot, "Gemini-Wait.mp4"),
        path.join(motionRoot, "Gemini-Preview.jpg"),
    ];
    const bootEnabled = !fs.existsSync(disabledFlag) && !requiredFiles.some((file) => !fs.existsSync(file));
    if (!bootEnabled) {
        const nekoEnabled = Boolean(
            nekoObserverHost && typeof nekoObserverHost.isEnabled === "function" && nekoObserverHost.isEnabled()
        );
        const prismEnabled = shouldEnableNativeCdp();
        if (nekoEnabled || prismEnabled) {
            let electronHooked = false;
            const origLoadOnly = Module._load;
            Module._load = function geminiElectronOnlyLoad(request, parent, isMain) {
                const loaded = origLoadOnly.apply(this, arguments);
                if (request === "electron" && !electronHooked) {
                    electronHooked = true;
                    ensurePrismCdpSwitchSafe(loaded);
                    if (nekoEnabled) {
                        attachNekoObserverSafe(loaded);
                    }
                }
                return loaded;
            };
            globalThis.__geminiBootHookInstalled = true;
        }
        return;
    }

    // Resolve the packaged app root strictly from the caller entrypoint (or main module),
    // so only Antigravity's own app modules are intercepted.
    function resolveAppRoot() {
        const candidates = [];
        if (module.parent?.filename) {
            candidates.push(module.parent.filename);
        }
        if (require.main?.filename) {
            candidates.push(require.main.filename);
        }
        for (const candidate of candidates) {
            const normalized = path.resolve(candidate);
            const lower = normalized.toLowerCase();
            const asarIdx = lower.lastIndexOf(".asar" + path.sep);
            if (asarIdx !== -1) {
                return normalized.slice(0, asarIdx + 5);
            }
            let dir = path.dirname(normalized);
            for (let i = 0; i < 4; i++) {
                if (fs.existsSync(path.join(dir, "package.json"))) {
                    return dir;
                }
                const parentDir = path.dirname(dir);
                if (parentDir === dir) {
                    break;
                }
                dir = parentDir;
            }
            return path.dirname(normalized);
        }
        return null;
    }

    const appRoot = resolveAppRoot();
    if (!appRoot) {
        return;
    }
    const appRootNorm = appRoot.toLowerCase().replace(/[\\/]+$/, "") + path.sep;

    function isInsideAppRoot(filename) {
        if (typeof filename !== "string" || !filename) {
            return false;
        }
        return path.resolve(filename).toLowerCase().startsWith(appRootNorm);
    }

    function normalizeRequest(request, parent) {
        if (typeof request !== "string") {
            return "";
        }
        if (request === "electron") {
            return "electron";
        }
        if (!request.startsWith(".") && !path.isAbsolute(request)) {
            return request;
        }
        try {
            const baseDir = parent?.filename ? path.dirname(parent.filename) : appRoot;
            const resolved = path.resolve(baseDir, request);
            if (!resolved.toLowerCase().startsWith(appRootNorm)) {
                return request;
            }
            let rel = path.relative(appRoot, resolved).replace(/\\/g, "/");
            rel = rel.replace(/\.js$/i, "");
            return rel;
        } catch {
            return request;
        }
    }

    function matchesTarget(rel, name) {
        return rel === name || rel === `dist/${name}` || rel.endsWith(`/${name}`);
    }

    const STARTUP_MAX_DIP_UNITS = 120; // 1920x1080 DIPs (exact 16:9)
    const STARTUP_WORKAREA_RATIO = 0.9;

    function alignUnitsForScale(units, scale) {
        // Keep physical pixel dimensions exact 16:9 integers on common fractional DPIs (125%, 150%, 175%).
        let step = 1;
        const quarter = Math.round(scale * 4);
        if (Math.abs(scale * 4 - quarter) < 1e-6) {
            if (quarter % 4 === 2) {
                step = 2; // 150%, 250%, ...
            } else if (quarter % 4 === 1 || quarter % 4 === 3) {
                step = 4; // 125%, 175%, 225%, ...
            }
        }
        if (step > 1 && units >= step) {
            return units - (units % step);
        }
        return Math.max(1, units);
    }

    function geminiStartupBounds(screenApi) {
        const display = screenApi.getDisplayNearestPoint(screenApi.getCursorScreenPoint());
        const work = display.workArea;
        const scale = display.scaleFactor || 1;
        const rawUnits = Math.max(
            1,
            Math.min(
                STARTUP_MAX_DIP_UNITS,
                Math.floor((work.width * STARTUP_WORKAREA_RATIO) / 16),
                Math.floor((work.height * STARTUP_WORKAREA_RATIO) / 9)
            )
        );
        const units = alignUnitsForScale(rawUnits, scale);
        const width = units * 16;
        const height = units * 9;
        return {
            x: work.x + Math.round((work.width - width) / 2),
            y: work.y + Math.round((work.height - height) / 2),
            width,
            height,
        };
    }

    function isLocalOriginUrl(url) {
        if (typeof url !== "string" || !url) {
            return false;
        }
        try {
            const parsed = new URL(url);
            return (
                (parsed.protocol === "https:" || parsed.protocol === "http:") &&
                (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
            );
        } catch {
            return false;
        }
    }

    function wrapModuleExports(mod, overrides) {
        if (!mod || (typeof mod !== "object" && typeof mod !== "function")) {
            return mod;
        }
        const keys = Object.keys(overrides);
        let allMutated = true;
        for (const key of keys) {
            try {
                const desc = Object.getOwnPropertyDescriptor(mod, key);
                if (!desc || desc.configurable) {
                    Object.defineProperty(mod, key, {
                        value: overrides[key],
                        writable: true,
                        enumerable: desc ? desc.enumerable : true,
                        configurable: true,
                    });
                } else if (desc.writable) {
                    mod[key] = overrides[key];
                } else {
                    allMutated = false;
                }
            } catch {
                allMutated = false;
            }
        }
        if (allMutated) {
            return mod;
        }
        return new Proxy(mod, {
            get(target, prop, receiver) {
                if (Object.prototype.hasOwnProperty.call(overrides, prop)) {
                    return overrides[prop];
                }
                return Reflect.get(target, prop, receiver);
            },
        });
    }

    const DEFERRED_SENTINEL_URL = "about:blank#gemini-deferred";

    let geminiBootOverlay = null;
    try {
        geminiBootOverlay = require(path.join(nativeDir, "loadingOverlay.js"));
    } catch (error) {
        logHook("hook-error", { stage: "load-overlay", message: error?.message || String(error) });
        return;
    }

    let origElectron = null;
    let electronProxy = null;
    let utilsMod = null;
    let origCreateWindow = null;
    let wslMod = null;
    let capturedStorageManager = null;

    let creatingBootWindow = false;
    let deferredLoadMode = false;
    let currentBootBounds = null;
    let bootShownOnce = false;
    let earlyBootAttempted = false;
    let earlyWin = null;
    let earlyWinConsumed = false;
    let earlyClosedBeforeReady = false;
    let earlyLoadedUrl = null;
    let realHubUrl = null;

    const bootWindows = new WeakSet();
    const bootMeta = new WeakMap();
    const bootControllers = new WeakMap();
    const wrappedModules = new WeakMap();

    function isWslActive() {
        try {
            return Boolean(wslMod?.getActiveWslDistro?.());
        } catch {
            return false;
        }
    }

    function createWindowClassProxy(OrigClass) {
        if (typeof OrigClass !== "function") {
            return OrigClass;
        }
        const ProxyClass = new Proxy(OrigClass, {
            construct(Target, argArray, newTarget) {
                const rawOpts = argArray && argArray[0] && typeof argArray[0] === "object" ? argArray[0] : {};
                if (!creatingBootWindow) {
                    return Reflect.construct(Target, argArray, newTarget === ProxyClass ? Target : newTarget);
                }

                const bounds = currentBootBounds || geminiStartupBounds(origElectron.screen);
                currentBootBounds = bounds;
                const origBg = rawOpts.backgroundColor;
                const patchedOpts = {
                    ...rawOpts,
                    x: bounds.x,
                    y: bounds.y,
                    width: bounds.width,
                    height: bounds.height,
                    useContentSize: true,
                    show: false,
                    fullscreen: false,
                    backgroundColor: "#000000",
                    minWidth: Math.min(typeof rawOpts.minWidth === "number" ? rawOpts.minWidth : 800, bounds.width),
                    minHeight: Math.min(typeof rawOpts.minHeight === "number" ? rawOpts.minHeight : 600, bounds.height),
                };

                const nextArgs = [patchedOpts, ...argArray.slice(1)];
                const win = Reflect.construct(Target, nextArgs, newTarget === ProxyClass ? Target : newTarget);

                try {
                    const origResizable = typeof win.isResizable === "function" ? win.isResizable() : true;
                    const origMaximizable = typeof win.isMaximizable === "function" ? win.isMaximizable() : true;
                    bootWindows.add(win);
                    bootMeta.set(win, {
                        bounds,
                        origResizable,
                        origMaximizable,
                        origBg,
                    });
                    if (typeof win.setContentBounds === "function") {
                        win.setContentBounds(bounds);
                    }
                    if (typeof win.setResizable === "function") {
                        win.setResizable(false);
                    }
                    if (typeof win.setMaximizable === "function") {
                        win.setMaximizable(false);
                    }
                    win.once("gemini-boot-released", () => {
                        if (win.isDestroyed?.()) {
                            return;
                        }
                        try {
                            win.setResizable?.(origResizable);
                        } catch {}
                        try {
                            win.setMaximizable?.(origMaximizable);
                        } catch {}
                        if (origBg) {
                            try {
                                win.setBackgroundColor?.(origBg);
                            } catch {}
                        }
                    });
                } catch (error) {
                    logHook("hook-error", { stage: "window-construct", message: error?.message || String(error) });
                }

                return win;
            },
        });
        return ProxyClass;
    }

    function getElectronProxy(loadedElectron) {
        if (electronProxy) {
            return electronProxy;
        }
        origElectron = loadedElectron;
        ensurePrismCdpSwitchSafe(loadedElectron);
        attachNekoObserverSafe(loadedElectron);
        const baseWindowProxy = createWindowClassProxy(loadedElectron.BaseWindow);
        const browserWindowProxy = createWindowClassProxy(loadedElectron.BrowserWindow);
        electronProxy = new Proxy(loadedElectron, {
            get(target, prop, receiver) {
                if (prop === "BaseWindow") {
                    return baseWindowProxy;
                }
                if (prop === "BrowserWindow") {
                    return browserWindowProxy;
                }
                return Reflect.get(target, prop, receiver);
            },
        });
        return electronProxy;
    }

    function wrapUtils(loaded) {
        if (wrappedModules.has(loaded)) {
            return wrappedModules.get(loaded);
        }
        utilsMod = loaded;
        if (typeof loaded.createWindow !== "function") {
            return loaded;
        }
        origCreateWindow = loaded.createWindow.bind(loaded);

        function wrappedCreateWindow(url, storageManager, options) {
            try {
                if (storageManager && !capturedStorageManager) {
                    capturedStorageManager = storageManager;
                }

                if (url === DEFERRED_SENTINEL_URL) {
                    const fallbackUrl =
                        realHubUrl ||
                        earlyLoadedUrl ||
                        utilsMod?.getHubWebContents?.(earlyWin)?.getURL?.();
                    if (!isLocalOriginUrl(fallbackUrl)) {
                        return undefined;
                    }
                    url = fallbackUrl;
                }

                if (earlyClosedBeforeReady && !earlyWinConsumed) {
                    earlyWinConsumed = true;
                    try {
                        origElectron?.app?.quit?.();
                    } catch {}
                    return earlyWin;
                }

                if (
                    earlyWin &&
                    !earlyWin.isDestroyed?.() &&
                    !earlyWinConsumed &&
                    !options?.cascade &&
                    !options?.partition &&
                    !options?.navigationPolicy &&
                    !options?.titleSuffix &&
                    isLocalOriginUrl(url)
                ) {
                    earlyWinConsumed = true;
                    realHubUrl = url;
                    const skippedDuplicateLoad = earlyLoadedUrl === url;
                    if (!skippedDuplicateLoad) {
                        earlyLoadedUrl = url;
                        try {
                            void earlyWin.loadURL(url);
                        } catch (error) {
                            logHook("hook-error", { stage: "reuse-loadURL", message: error?.message || String(error) });
                        }
                    }
                    logHook("early-window-reused", { windowId: earlyWin.id, sameUrlSkipped: skippedDuplicateLoad });
                    return earlyWin;
                }

                // Tier 2 fallback: if startAndMonitorLanguageServer was bypassed or renamed in future versions,
                // apply the 16:9 startup window + overlay to the very first local Hub window.
                const canFallbackBoot =
                    !earlyBootAttempted &&
                    !bootShownOnce &&
                    !options?.cascade &&
                    !options?.partition &&
                    !options?.navigationPolicy &&
                    !options?.titleSuffix &&
                    !options?.inactive &&
                    !utilsMod?.startInactive?.() &&
                    !isWslActive() &&
                    isLocalOriginUrl(url) &&
                    (utilsMod?.getLocalHubWindows?.()?.length ?? 0) === 0;

                if (canFallbackBoot) {
                    bootShownOnce = true;
                    realHubUrl = url;
                    const prevBounds = currentBootBounds;
                    creatingBootWindow = true;
                    currentBootBounds = origElectron?.screen ? geminiStartupBounds(origElectron.screen) : null;
                    try {
                        logHook("fallback-createWindow", { size: currentBootBounds ? [currentBootBounds.width, currentBootBounds.height] : null });
                        return origCreateWindow(url, storageManager, options);
                    } finally {
                        creatingBootWindow = false;
                        currentBootBounds = prevBounds;
                    }
                }
            } catch (error) {
                creatingBootWindow = false;
                deferredLoadMode = false;
                logHook("hook-error", { stage: "createWindow", message: error?.message || String(error) });
            }
            return origCreateWindow(url, storageManager, options);
        }

        const proxy = wrapModuleExports(loaded, { createWindow: wrappedCreateWindow });
        wrappedModules.set(loaded, proxy);
        return proxy;
    }

    function wrapLoadingOverlay(loaded) {
        if (wrappedModules.has(loaded)) {
            return wrappedModules.get(loaded);
        }
        const origAttach = typeof loaded.attachLoadingOverlay === "function" ? loaded.attachLoadingOverlay.bind(loaded) : null;

        function wrappedAttachLoadingOverlay(win, foregroundColor, backgroundColor) {
            if (!bootWindows.has(win)) {
                return origAttach ? origAttach(win, foregroundColor, backgroundColor) : undefined;
            }

            if (deferredLoadMode && typeof win.loadURL === "function") {
                const origLoadUrl = win.loadURL.bind(win);
                win.loadURL = (targetUrl, loadOptions) => {
                    if (targetUrl === DEFERRED_SENTINEL_URL) {
                        return Promise.resolve();
                    }
                    if (isLocalOriginUrl(targetUrl)) {
                        earlyLoadedUrl = targetUrl;
                        realHubUrl = targetUrl;
                    }
                    return origLoadUrl(targetUrl, loadOptions);
                };
            }

            let attached = false;
            try {
                const controller = geminiBootOverlay.attachLoadingOverlay(win, foregroundColor, backgroundColor, {
                    getHubWebContents: (targetWin) => utilsMod?.getHubWebContents?.(targetWin),
                });
                if (controller) {
                    bootControllers.set(win, controller);
                }
                attached = Boolean(controller);
            } catch (error) {
                logHook("hook-error", { stage: "attachOverlay", message: error?.message || String(error) });
            }

            if (!attached) {
                try {
                    win.emit("gemini-boot-released");
                } catch {}
                if (origAttach) {
                    origAttach(win, foregroundColor, backgroundColor);
                }
            }

            try {
                const inactive = Boolean(utilsMod?.startInactive?.());
                if (!inactive && !win.isDestroyed?.()) {
                    win.show();
                }
            } catch {}

            return undefined;
        }

        const proxy = wrapModuleExports(loaded, { attachLoadingOverlay: wrappedAttachLoadingOverlay });
        wrappedModules.set(loaded, proxy);
        return proxy;
    }

    function wrapWindowState(loaded) {
        if (wrappedModules.has(loaded)) {
            return wrappedModules.get(loaded);
        }
        if (typeof loaded.resolveInitialWindowState !== "function") {
            return loaded;
        }
        const origResolve = loaded.resolveInitialWindowState.bind(loaded);

        function wrappedResolveInitialWindowState(opts) {
            if (creatingBootWindow && currentBootBounds) {
                return {
                    x: currentBootBounds.x,
                    y: currentBootBounds.y,
                    width: currentBootBounds.width,
                    height: currentBootBounds.height,
                    isMaximized: false,
                    isFullScreen: false,
                };
            }
            return origResolve(opts);
        }

        const proxy = wrapModuleExports(loaded, { resolveInitialWindowState: wrappedResolveInitialWindowState });
        wrappedModules.set(loaded, proxy);
        return proxy;
    }

    function wrapStorage(loaded) {
        if (wrappedModules.has(loaded)) {
            return wrappedModules.get(loaded);
        }
        if (typeof loaded.StorageManager !== "function") {
            return loaded;
        }
        const OrigStorageManager = loaded.StorageManager;
        const StorageManagerProxy = new Proxy(OrigStorageManager, {
            construct(Target, argArray, newTarget) {
                const instance = Reflect.construct(Target, argArray, newTarget === StorageManagerProxy ? Target : newTarget);
                capturedStorageManager = instance;
                return instance;
            },
        });
        const proxy = wrapModuleExports(loaded, { StorageManager: StorageManagerProxy });
        wrappedModules.set(loaded, proxy);
        return proxy;
    }

    function wrapKeybindings(loaded) {
        if (wrappedModules.has(loaded)) {
            return wrappedModules.get(loaded);
        }
        if (typeof loaded.registerKeybindings !== "function") {
            return loaded;
        }
        const origRegister = loaded.registerKeybindings.bind(loaded);

        function wrappedRegisterKeybindings(win, handlers) {
            if (bootWindows.has(win) && handlers && typeof handlers.createNewWindow === "function") {
                const origNewWindow = handlers.createNewWindow;
                handlers = {
                    ...handlers,
                    createNewWindow: () => {
                        const nextUrl =
                            realHubUrl ||
                            earlyLoadedUrl ||
                            utilsMod?.getHubWebContents?.(win)?.getURL?.();
                        if (isLocalOriginUrl(nextUrl) && utilsMod?.createWindow) {
                            void utilsMod.createWindow(nextUrl, capturedStorageManager, { cascade: true });
                            return;
                        }
                        return origNewWindow();
                    },
                };
            }
            return origRegister(win, handlers);
        }

        const proxy = wrapModuleExports(loaded, { registerKeybindings: wrappedRegisterKeybindings });
        wrappedModules.set(loaded, proxy);
        return proxy;
    }

    function wrapLanguageServer(loaded) {
        if (wrappedModules.has(loaded)) {
            return wrappedModules.get(loaded);
        }
        if (typeof loaded.startAndMonitorLanguageServer !== "function") {
            return loaded;
        }
        const origStart = loaded.startAndMonitorLanguageServer.bind(loaded);

        async function wrappedStartAndMonitorLanguageServer(targetPort, csrf, options) {
            let onEarlyClosed = null;
            try {
                const inactive = Boolean(utilsMod?.startInactive?.());
                const canEarlyBoot =
                    !earlyBootAttempted &&
                    !bootShownOnce &&
                    !inactive &&
                    !options?.headless &&
                    !options?.wsl &&
                    !isWslActive() &&
                    typeof origCreateWindow === "function" &&
                    (utilsMod?.getLocalHubWindows?.()?.length ?? 0) === 0;

                if (canEarlyBoot) {
                    earlyBootAttempted = true;
                    bootShownOnce = true;
                    creatingBootWindow = true;
                    deferredLoadMode = true;
                    currentBootBounds = origElectron?.screen ? geminiStartupBounds(origElectron.screen) : null;
                    try {
                        earlyWin = origCreateWindow(DEFERRED_SENTINEL_URL, capturedStorageManager, {
                            geminiDeferredLoad: true,
                        });
                        logHook("early-window-created", {
                            windowId: earlyWin?.id ?? null,
                            size: currentBootBounds ? [currentBootBounds.width, currentBootBounds.height] : null,
                        });
                    } finally {
                        creatingBootWindow = false;
                        deferredLoadMode = false;
                        currentBootBounds = null;
                    }

                    if (earlyWin && !earlyWin.isDestroyed?.()) {
                        onEarlyClosed = () => {
                            earlyClosedBeforeReady = true;
                            try {
                                origElectron?.app?.quit?.();
                            } catch {}
                        };
                        earlyWin.once("closed", onEarlyClosed);
                    }
                }
            } catch (error) {
                creatingBootWindow = false;
                deferredLoadMode = false;
                currentBootBounds = null;
                logHook("hook-error", { stage: "early-boot", message: error?.message || String(error) });
            }

            try {
                const handle = await origStart(targetPort, csrf, options);
                if (earlyWin && onEarlyClosed) {
                    try {
                        earlyWin.off?.("closed", onEarlyClosed);
                    } catch {}
                }
                if (handle?.port && !realHubUrl) {
                    // Best-effort tracking in case onPortChanged already started loading.
                    realHubUrl = `https://127.0.0.1:${handle.port}/`;
                }
                return handle;
            } catch (error) {
                if (earlyWin && onEarlyClosed) {
                    try {
                        earlyWin.off?.("closed", onEarlyClosed);
                    } catch {}
                }
                // Release/dispose boot overlay & close early window so vendor Startup failed dialog is clear.
                if (earlyWin && !earlyWin.isDestroyed?.()) {
                    try {
                        bootControllers.get(earlyWin)?.dispose?.();
                    } catch {}
                    try {
                        earlyWin.emit("gemini-boot-released");
                    } catch {}
                    try {
                        earlyWin.destroy?.();
                    } catch {}
                }
                throw error;
            }
        }

        const proxy = wrapModuleExports(loaded, {
            startAndMonitorLanguageServer: wrappedStartAndMonitorLanguageServer,
        });
        wrappedModules.set(loaded, proxy);
        return proxy;
    }

    const origModuleLoad = Module._load;
    Module._load = function geminiPatchedLoad(request, parent, isMain) {
        const loaded = origModuleLoad.apply(this, arguments);
        if (!parent || !isInsideAppRoot(parent.filename)) {
            return loaded;
        }
        try {
            const target = normalizeRequest(request, parent);
            if (target === "electron") {
                return getElectronProxy(loaded);
            }
            if (matchesTarget(target, "utils")) {
                return wrapUtils(loaded);
            }
            if (matchesTarget(target, "loadingOverlay")) {
                return wrapLoadingOverlay(loaded);
            }
            if (matchesTarget(target, "windowState")) {
                return wrapWindowState(loaded);
            }
            if (matchesTarget(target, "storage")) {
                return wrapStorage(loaded);
            }
            if (matchesTarget(target, "languageServer")) {
                return wrapLanguageServer(loaded);
            }
            if (matchesTarget(target, "keybindings")) {
                return wrapKeybindings(loaded);
            }
            if (matchesTarget(target, "wsl")) {
                wslMod = loaded;
            }
        } catch (error) {
            logHook("hook-error", { stage: "module-load", request: String(request), message: error?.message || String(error) });
        }
        return loaded;
    };

    globalThis.__geminiBootHookInstalled = true;
    logHook("hook-init", { appRoot });
})();
