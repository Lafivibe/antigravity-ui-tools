/**
 * Ultra-light native Antigravity Desktop top-right titlebar toggle button + SPA navigator.
 *
 * - Runs strictly in top window (window === window.top)
 * - Immediately cleans up any retired in-window #agy-gemini-pet-host element
 * - Pure DOM construction (ZERO innerHTML with untrusted data)
 * - Strict conversationId allowlist on SPA navigation
 */
(() => {
  if (typeof window === 'undefined' || window !== window.top) return;

  const VERSION = '3.1.1-hybrid';
  const BTN_ID = 'agy-gemini-pet-btn';
  const STYLE_ID = 'agy-gemini-pet-btn-style';
  const CID_RE = /^[A-Za-z0-9_-]{1,128}$/;
  const CHAR_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

  const SLOT_TO_CHARACTER = {
    grok: 'grok-q',
    kimi: 'kimi-q',
    qwen: 'qwen-q',
    gpt: 'xuelong-dragon',
    dragon: 'xuelong-dragon',
    claude: 'claude-q',
    cat: 'gemini',
    clawd: 'deepseek-whale-chan',
    whale: 'deepseek-whale-chan',
    glm: 'glm-q',
    hunyuan: 'hunyuan-q',
    minimax: 'minimax-q',
  };

  const LABEL_TO_CHARACTER = {
    'Grok 金发娘': 'grok-q',
    'Kimi 月娘': 'kimi-q',
    'Qwen 千问娘': 'qwen-q',
    'GPT 白龙娘': 'xuelong-dragon',
    'Claude 橙娘': 'claude-q',
    'Gemini 猫娘': 'gemini',
    'DeepSeek 鲸鱼娘': 'deepseek-whale-chan',
    'GLM 狐娘': 'glm-q',
    '混元娘': 'hunyuan-q',
    'MiniMax 海螺娘': 'minimax-q',
  };

  // Always dispose retired trapped in-window pet if still present!
  if (globalThis.__agyGeminiPet && typeof globalThis.__agyGeminiPet.dispose === 'function') {
    try { globalThis.__agyGeminiPet.dispose(); } catch {}
  }
  const oldHost = document.getElementById('agy-gemini-pet-host');
  if (oldHost) {
    try { oldHost.remove(); } catch {}
  }

  const prev = globalThis.__agyGeminiPetToggle;
  if (prev?.version === VERSION && prev?.mounted) {
    return;
  }
  if (prev && typeof prev.dispose === 'function') {
    try { prev.dispose(); } catch {}
  }

  const DOT_COLORS = {
    waiting: '#C28222',
    working: '#6258B8',
    review: '#5468A8',
    error: '#C44B5A',
    unread: '#3B8D68',
  };

  // Inject minimal native-matching stylesheet
  let styleEl = document.getElementById(STYLE_ID);
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = STYLE_ID;
    styleEl.textContent = `
      #${BTN_ID} {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        padding: 0;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: currentColor;
        opacity: 0.86;
        cursor: pointer;
        flex-shrink: 0;
        transition: background 0.14s ease, opacity 0.14s ease;
        -webkit-app-region: no-drag;
      }
      #${BTN_ID}:hover {
        background: rgba(128, 128, 140, 0.14);
        opacity: 1;
      }
      #${BTN_ID}[data-hidden="true"] {
        opacity: 0.42;
      }
      #${BTN_ID} .gp-btn-dot {
        position: absolute;
        right: 4px;
        bottom: 4px;
        width: 6px;
        height: 6px;
        border-radius: 50%;
        display: none;
        box-shadow: 0 0 0 1.5px var(--background, #FAF9F6);
      }
      html.dark #${BTN_ID} .gp-btn-dot {
        box-shadow: 0 0 0 1.5px var(--background, #18181B);
      }
      #${BTN_ID} .gp-btn-dot.show {
        display: block;
      }
    `;
    (document.head || document.documentElement).appendChild(styleEl);
  }

  // Build crisp 16x16 cat-eared Gemini star icon via pure DOM SVG
  const btn = document.createElement('button');
  btn.id = BTN_ID;
  btn.type = 'button';
  btn.title = '显示 / 隐藏 Gemini 猫娘桌宠';
  btn.setAttribute('aria-label', '切换 Gemini 猫娘桌宠');

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');

  const earL = document.createElementNS(SVG_NS, 'path');
  earL.setAttribute('d', 'M5 10.5 L6.2 4.4 C6.4 3.6 7.3 3.4 7.9 4.0 L10.6 6.8');
  earL.setAttribute('stroke', 'currentColor');
  earL.setAttribute('stroke-width', '1.7');
  earL.setAttribute('stroke-linecap', 'round');
  earL.setAttribute('stroke-linejoin', 'round');

  const earR = document.createElementNS(SVG_NS, 'path');
  earR.setAttribute('d', 'M19 10.5 L17.8 4.4 C17.6 3.6 16.7 3.4 16.1 4.0 L13.4 6.8');
  earR.setAttribute('stroke', 'currentColor');
  earR.setAttribute('stroke-width', '1.7');
  earR.setAttribute('stroke-linecap', 'round');
  earR.setAttribute('stroke-linejoin', 'round');

  const star = document.createElementNS(SVG_NS, 'path');
  star.setAttribute('d', 'M12 6 C12.8 10.6 13.8 11.6 18.4 12.4 C13.8 13.2 12.8 14.2 12 18.8 C11.2 14.2 10.2 13.2 5.6 12.4 C10.2 11.6 11.2 10.6 12 6 Z');
  star.setAttribute('fill', 'currentColor');

  svg.appendChild(earL);
  svg.appendChild(earR);
  svg.appendChild(star);

  const dot = document.createElement('span');
  dot.className = 'gp-btn-dot';
  btn.appendChild(svg);
  btn.appendChild(dot);

  btn.addEventListener('click', e => {
    e.stopPropagation();
    try {
      if (typeof globalThis.__agyGeminiPetRpc === 'function') {
        globalThis.__agyGeminiPetRpc(JSON.stringify({ action: 'toggleVisible' }));
      }
    } catch {}
  });

  function mountButton() {
    const auxBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
    if (auxBtn && auxBtn.parentElement) {
      btn.removeAttribute('data-fallback');
      if (btn.parentElement !== auxBtn.parentElement || btn.nextElementSibling !== auxBtn) {
        auxBtn.parentElement.insertBefore(btn, auxBtn);
      }
      return true;
    }
    if (btn.parentElement) {
      btn.remove();
    }
    return false;
  }

  let mountQueued = false;
  const observer = new MutationObserver(() => {
    if (mountQueued) return;
    mountQueued = true;
    requestAnimationFrame(() => {
      mountQueued = false;
      if (!document.getElementById(BTN_ID)) {
        mountButton();
      }
    });
  });

  if (document.body) {
    mountButton();
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function resolveCharacterFromActorEl(actorEl) {
    if (!actorEl || typeof actorEl.getAttribute !== 'function') return '';
    const ariaLabel = String(actorEl.getAttribute('aria-label') || '').trim();
    const rawId = String(actorEl.getAttribute('data-mascot-id') || '').trim().toLowerCase();
    const baseId = rawId.replace(/-\d+$/, '');
    let candidate = '';

    const manifestActors = window.__agPrismCustomMascotStore?.manifest?.actors;
    if (manifestActors && typeof manifestActors === 'object') {
      if (ariaLabel) {
        for (const entry of Object.values(manifestActors)) {
          if (entry && typeof entry === 'object' && String(entry.label || '').trim() === ariaLabel && typeof entry.id === 'string') {
            candidate = entry.id;
            break;
          }
        }
      }
      if (!candidate && rawId && manifestActors[rawId] && typeof manifestActors[rawId].id === 'string') {
        candidate = manifestActors[rawId].id;
      }
      if (!candidate && baseId && manifestActors[baseId] && typeof manifestActors[baseId].id === 'string') {
        candidate = manifestActors[baseId].id;
      }
    }

    if (!candidate && ariaLabel && Object.prototype.hasOwnProperty.call(LABEL_TO_CHARACTER, ariaLabel)) {
      candidate = LABEL_TO_CHARACTER[ariaLabel];
    }
    if (!candidate && rawId && Object.prototype.hasOwnProperty.call(SLOT_TO_CHARACTER, rawId)) {
      candidate = SLOT_TO_CHARACTER[rawId];
    }
    if (!candidate && baseId && Object.prototype.hasOwnProperty.call(SLOT_TO_CHARACTER, baseId)) {
      candidate = SLOT_TO_CHARACTER[baseId];
    }
    return CHAR_ID_RE.test(candidate) ? candidate : '';
  }

  let pendingBarClick = null;

  function onBarPointerDown(evt) {
    if (!evt || evt.button !== 0 || evt.altKey || evt.ctrlKey || evt.metaKey || evt.shiftKey) {
      pendingBarClick = null;
      return;
    }
    const target = evt.target;
    const actorEl = target && typeof target.closest === 'function' ? target.closest('.ag-v2-mascot-actor') : null;
    if (!actorEl) {
      pendingBarClick = null;
      return;
    }
    pendingBarClick = {
      pointerId: evt.pointerId,
      actorEl,
      downX: evt.clientX,
      downY: evt.clientY,
      moved: false,
    };
  }

  function onBarPointerMove(evt) {
    if (!pendingBarClick || !evt || evt.pointerId !== pendingBarClick.pointerId) return;
    if (Math.hypot(evt.clientX - pendingBarClick.downX, evt.clientY - pendingBarClick.downY) > 6) {
      pendingBarClick.moved = true;
    }
  }

  function onBarPointerUp(evt) {
    if (!pendingBarClick || !evt || evt.pointerId !== pendingBarClick.pointerId) return;
    const click = pendingBarClick;
    pendingBarClick = null;
    if (click.moved || !click.actorEl) return;
    const characterId = resolveCharacterFromActorEl(click.actorEl);
    if (characterId && typeof globalThis.__agyGeminiPetRpc === 'function') {
      try {
        globalThis.__agyGeminiPetRpc(JSON.stringify({ action: 'selectCharacter', characterId }));
      } catch {}
    }
  }

  function onBarPointerCancel() {
    pendingBarClick = null;
  }

  function onWindowBlur() {
    pendingBarClick = null;
  }

  document.addEventListener('pointerdown', onBarPointerDown, { capture: true });
  document.addEventListener('pointermove', onBarPointerMove, { capture: true });
  document.addEventListener('pointerup', onBarPointerUp, { capture: true });
  document.addEventListener('pointercancel', onBarPointerCancel, { capture: true });
  window.addEventListener('blur', onWindowBlur);

  function applyStatus(summary) {
    if (!summary || typeof summary !== 'object') return;
    const isHidden = summary.mode === 'hidden';
    const name = summary.characterLabel || 'Gemini 猫娘';
    btn.setAttribute('data-hidden', isHidden ? 'true' : 'false');
    if (summary.waitingCount > 0 || summary.mood === 'waiting') {
      dot.style.background = DOT_COLORS.waiting;
      dot.classList.add('show');
      btn.title = `${name} · 等待确认（点击显示/隐藏）`;
    } else if (summary.mood === 'error') {
      dot.style.background = DOT_COLORS.error;
      dot.classList.add('show');
      btn.title = `${name} · 执行异常（点击显示/隐藏）`;
    } else if (summary.runningCount > 0 || summary.mood === 'working' || summary.mood === 'review') {
      dot.style.background = summary.mood === 'review' ? DOT_COLORS.review : DOT_COLORS.working;
      dot.classList.add('show');
      btn.title = `${name} · 运行中 ${summary.runningCount || 1}（点击显示/隐藏）`;
    } else if (summary.hasUnread) {
      dot.style.background = DOT_COLORS.unread;
      dot.classList.add('show');
      btn.title = `${name} · 有已完成任务（点击显示/隐藏）`;
    } else {
      dot.classList.remove('show');
      btn.title = isHidden ? `显示 ${name}桌宠` : `隐藏 ${name}桌宠`;
    }
  }

  function navigateToConversation(cid) {
    if (typeof cid !== 'string' || !CID_RE.test(cid)) return false;
    try {
      const node = document.querySelector(`[data-cascade-id="${cid}"]`);
      if (node && typeof node.click === 'function') {
        node.click();
        return true;
      }
      const links = document.querySelectorAll('a[href]');
      for (const a of links) {
        const href = a.getAttribute('href') || '';
        if (href === `/c/${cid}` || href.startsWith(`/c/${cid}?`)) {
          a.click();
          return true;
        }
      }
      if (window.location.pathname !== `/c/${cid}`) {
        window.history.pushState({}, '', `/c/${cid}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
      return true;
    } catch {
      return false;
    }
  }

  const api = {
    version: VERSION,
    get mounted() { return Boolean(document.getElementById(BTN_ID)); },
    get inToolbar() { return this.mounted && btn.getAttribute('data-fallback') !== 'true'; },
    setStatus: applyStatus,
    navigate: navigateToConversation,
    dispose() {
      observer.disconnect();
      pendingBarClick = null;
      document.removeEventListener('pointerdown', onBarPointerDown, { capture: true });
      document.removeEventListener('pointermove', onBarPointerMove, { capture: true });
      document.removeEventListener('pointerup', onBarPointerUp, { capture: true });
      document.removeEventListener('pointercancel', onBarPointerCancel, { capture: true });
      window.removeEventListener('blur', onWindowBlur);
      btn.remove();
      styleEl?.remove();
      if (globalThis.__agyGeminiPetToggle === api) {
        try { delete globalThis.__agyGeminiPetToggle; } catch {}
      }
    },
  };
  globalThis.__agyGeminiPetToggle = api;
})();
