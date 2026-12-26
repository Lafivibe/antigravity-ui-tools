(() => {
    "use strict";
    const scene = document.getElementById("scene");
    const intro = document.getElementById("intro");
    const waiting = document.getElementById("waiting");
    const poster = document.getElementById("poster");
    let phase = "intro";
    let active = intro;
    let introFinished = false;
    let waitingStarted = false;
    let lastTime = 0;
    let lastMovement = performance.now();
    let waitingRequested = false;
    let closed = false;

    Object.defineProperty(window, "__geminiBootState", { get: () => ({
        phase, mediaTime: active.currentTime, mediaReadyState: active.readyState,
        width: innerWidth, height: innerHeight,
    }) });

    function releaseForMediaError() {
        if (closed) return;
        phase = "fallback";
        poster.style.opacity = "1";
        location.hash = "media-failed";
    }

    function preloadWaiting() {
        if (waitingRequested || closed) return;
        waitingRequested = true;
        waiting.preload = "auto";
        waiting.load();
    }

    function showWaiting() {
        if (closed || waitingStarted) return;
        waitingStarted = true;
        introFinished = true;
        intro.pause();
        poster.style.opacity = "1";
        preloadWaiting();
        active = waiting;
        lastTime = 0;
        lastMovement = performance.now();
        phase = "wait";
        waiting.play().catch(releaseForMediaError);
    }

    intro.addEventListener("playing", () => { if (!introFinished) intro.style.opacity = "1"; });
    intro.addEventListener("timeupdate", () => {
        if (Number.isFinite(intro.duration) && intro.currentTime >= intro.duration - 2) preloadWaiting();
    });
    intro.addEventListener("ended", showWaiting);
    intro.addEventListener("error", () => {
        intro.style.opacity = "0";
        showWaiting();
    });
    waiting.addEventListener("error", () => {
        if (introFinished) releaseForMediaError();
    });
    const skipTimer = setTimeout(() => { document.getElementById("skip").hidden = false; }, 20000);
    document.getElementById("skip").addEventListener("click", () => { location.hash = "skip"; });
    const monitor = setInterval(() => {
        if (closed) return;
        const now = performance.now();
        if (Math.abs(active.currentTime - lastTime) > .025) {
            lastTime = active.currentTime;
            lastMovement = now;
            if (introFinished && active.currentTime > .025) waiting.classList.add("visible");
        }
        if (now - lastMovement > 8000) {
            if (!introFinished) showWaiting();
            else releaseForMediaError();
        }
    }, 100);
    function stop() {
        closed = true;
        clearTimeout(skipTimer);
        clearInterval(monitor);
        intro.pause();
        waiting.pause();
    }
    window.geminiBootReveal = () => {
        if (closed) return;
        phase = "revealing";
        scene.classList.add("revealing");
        stop();
    };
    window.addEventListener("pagehide", stop, { once: true });
    intro.play().catch(() => { intro.style.opacity = "0"; showWaiting(); });
})();
