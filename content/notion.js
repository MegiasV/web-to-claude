(function () {
  'use strict';

  if (window.__NCC_NOTION_LOADED__) {
    return;
  }
  window.__NCC_NOTION_LOADED__ = true;

  const utils = globalThis.NotionClaudeUtils;
  const { createNotionController, classifyHoverPointer } = globalThis.NotionClaudeNotionController;
  const textAnchor = globalThis.NotionClaudeTextAnchor;
  const pageHlMod = globalThis.NotionClaudePageHighlightsController;
  const pagePicker = globalThis.NotionClaudePagePicker;

  if (!utils || !createNotionController) {
    return;
  }

  const instanceId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const UI_ATTR = 'data-ncc-notion-ui';
  const SKIP_TEXT_SELECTOR = 'script,style,noscript,textarea,input,select,[data-ncc-notion-ui]';
  const isNotionSite = utils.isNotionHost(location.hostname);

  const DOT_COLORS = {
    yellow: '#f2be22',
    green: '#38a169',
    blue: '#4a8fe7',
    pink: '#e0578a'
  };
  const DOT_NAMES = {
    yellow: 'Amarillo',
    green: 'Verde',
    blue: 'Azul',
    pink: 'Rosa'
  };

  let uiHost = null;
  let uiShadow = null;
  let barEl = null;
  let aiSplitEl = null;
  let claudePillBtn = null;
  let aiPillDotEl = null;
  let aiPillLabelEl = null;
  let aiSwitchBtn = null;
  let notionGroupEl = null;
  let destBtnEl = null;
  let pickerEl = null;
  let pickerInputEl = null;
  let pickerSortBtnEl = null;
  let pickerRefreshBtnEl = null;
  let pickerListEl = null;
  let pickerCachedPages = [];
  let pickerCacheFetchedAt = 0;
  let pickerPinnedIds = [];
  let pickerRecentIds = [];
  let pickerSortMode = 'alpha';
  let pickerFlatItems = [];
  let pickerActiveIdx = 0;
  let pickerRemoteTimer = null;
  let pickerLoading = false;
  let pickerError = '';

  let cardEl = null;
  let cardMode = 'claude'; // 'claude' | 'notion-new'
  let cardNotionColor = 'yellow';
  let cardColorRowEl = null;
  let quotePreviewEl = null;
  let noteInputEl = null;
  let cardHintEl = null;
  let cardAddBtn = null;
  let cardSendBtn = null;
  let statusEl = null;

  let hoverEl = null;
  let hoverInputEl = null;
  let hoverFooterEl = null;
  let hoverColorRowEl = null;
  let hoverClaudeBtn = null;
  let hoverOpenNotionBtn = null;
  let hoverSendClaudeBtn = null;
  let hoverTrashBtn = null;

  let pageNoteEl = null;
  let pageNoteInputEl = null;
  let toastEl = null;

  let currentTarget = null; // { text, ranges, allowClaude }
  let isCardOpen = false;
  let isPickerOpen = false;
  let isPageNoteOpen = false;
  let statusTimer = null;
  let toastTimer = null;
  let pickerDebounce = null;

  let hoveredItem = null; // { kind: 'claude' | 'notion', entry }
  let hoverHideTimer = null;
  let hoverSaveTimer = null;
  let isPointerOverHover = false;
  let isHoverEditing = false;
  let hoverMoveRaf = null;
  let lastMouseX = 0;
  let lastMouseY = 0;

  let currentNotionTarget = null;
  let currentDefaultColor = 'yellow';
  let activeAiProvider = utils.DEFAULT_AI_PROVIDER;
  let pageEnabled = true;

  function getAiMeta(provider) {
    const id = utils.normalizeAiProvider(provider || activeAiProvider);
    return utils.AI_PROVIDER_META[id] || utils.AI_PROVIDER_META.claude;
  }

  const pageUrlKey = () => `hl:${location.origin}${location.pathname}${location.search}`;
  const uid = () =>
    (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  function safeSendMessage(message, onResponse) {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          if (typeof onResponse === 'function') {
            onResponse(null);
          }
          return;
        }
        if (typeof onResponse === 'function') {
          onResponse(response);
        }
      });
    } catch (_err) {
      if (typeof onResponse === 'function') {
        onResponse(null);
      }
    }
  }

  function sendMessageAsync(message) {
    return new Promise((resolve) => safeSendMessage(message, resolve));
  }

  function isInsideOwnUi(target) {
    if (!uiHost || !target) {
      return false;
    }
    if (target === uiHost || uiHost.contains(target)) {
      return true;
    }
    if (typeof target.getRootNode === 'function') {
      return target.getRootNode() === uiShadow;
    }
    return false;
  }

  function isRangeConnected(range) {
    try {
      return Boolean(range && range.startContainer && range.startContainer.isConnected);
    } catch (_err) {
      return false;
    }
  }

  function setSingleHighlight(name, ranges) {
    if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') {
      return;
    }
    const validRanges = (ranges || []).filter(isRangeConnected);
    if (validRanges.length === 0) {
      CSS.highlights.delete(name);
      return;
    }
    try {
      CSS.highlights.set(name, new Highlight(...validRanges));
    } catch (_err) {
      // Ignore detached range errors.
    }
  }

  function applyProviderHighlights(byProvider) {
    setSingleHighlight(utils.HIGHLIGHT_NAME, byProvider && byProvider.claude);
    setSingleHighlight(utils.GEMINI_HIGHLIGHT_NAME, byProvider && byProvider.gemini);
  }

  function applyNotionColorHighlights(colorMap) {
    if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') {
      return;
    }
    for (const color of utils.NOTION_HL_COLORS) {
      const regName = `${utils.NOTION_HL_PREFIX}${color}`;
      const list = (colorMap && colorMap[color] ? colorMap[color] : []).filter(isRangeConnected);
      if (list.length === 0) {
        CSS.highlights.delete(regName);
      } else {
        try {
          CSS.highlights.set(regName, new Highlight(...list));
        } catch (_err) {
          // Ignore detached range errors.
        }
      }
    }
  }

  const pageHlController = pageHlMod
    ? pageHlMod.createPageHighlightsController({
        applyColorHighlights: applyNotionColorHighlights,
        isRangeConnected
      })
    : null;

  function isFormInputNode(node) {
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      return true;
    }
    const el = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!el || typeof el.closest !== 'function') {
      return false;
    }
    return Boolean(el.closest('input, textarea'));
  }

  function getNativeSelection() {
    if (isFormInputNode(null)) {
      return null;
    }
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      return null;
    }
    try {
      const range = sel.getRangeAt(0).cloneRange();
      if (isInsideOwnUi(range.startContainer) || isFormInputNode(range.startContainer)) {
        return null;
      }
      return {
        text: sel.toString(),
        ranges: [range]
      };
    } catch (_err) {
      return null;
    }
  }

  function getMultiBlockSelection() {
    const halos = document.querySelectorAll('.notion-selectable-halo');
    if (!halos || halos.length === 0) {
      return null;
    }
    const blockSet = new Set();
    const blocks = [];
    for (const halo of halos) {
      const block = halo.closest('[data-block-id]');
      if (block && !blockSet.has(block)) {
        blockSet.add(block);
        blocks.push(block);
      }
    }
    const topBlocks = blocks.filter(
      (candidate) => !blocks.some((other) => other !== candidate && other.contains(candidate))
    );
    if (topBlocks.length === 0) {
      return null;
    }
    const texts = [];
    const ranges = [];
    for (const block of topBlocks) {
      const text = String(block.innerText ?? block.textContent ?? '').trim();
      if (!text) {
        continue;
      }
      texts.push(text);
      try {
        const range = document.createRange();
        range.selectNodeContents(block);
        ranges.push(range);
      } catch (_err) {
        // Ignore.
      }
    }
    return texts.length ? { text: texts.join('\n'), ranges } : null;
  }

  function parseOpaqueBackgroundLuminance(el) {
    if (!el) {
      return null;
    }
    const bg = getComputedStyle(el).backgroundColor;
    const match = bg && bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!match) {
      return null;
    }
    const alpha = match[4] !== undefined ? Number(match[4]) : 1;
    if (alpha < 0.1) {
      return null;
    }
    return 0.299 * Number(match[1]) + 0.587 * Number(match[2]) + 0.114 * Number(match[3]);
  }

  function detectTheme() {
    const html = document.documentElement;
    const body = document.body;
    if (
      (body && body.classList.contains('dark')) ||
      (html && (html.classList.contains('dark') || html.getAttribute('data-theme') === 'dark'))
    ) {
      return 'dark';
    }
    const bodyLum = parseOpaqueBackgroundLuminance(body);
    if (bodyLum !== null) {
      return bodyLum < 128 ? 'dark' : 'light';
    }
    const htmlLum = parseOpaqueBackgroundLuminance(html);
    if (htmlLum !== null) {
      return htmlLum < 128 ? 'dark' : 'light';
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function getRangeClientRects(range) {
    if (!range) {
      return [];
    }
    try {
      const rects = range.getClientRects ? Array.from(range.getClientRects()) : [];
      if (rects.length > 0) {
        return rects;
      }
      const single = range.getBoundingClientRect ? range.getBoundingClientRect() : null;
      return single && (single.width > 0 || single.height > 0) ? [single] : [];
    } catch (_err) {
      return [];
    }
  }

  function getTargetRect(ranges) {
    if (!Array.isArray(ranges) || ranges.length === 0) {
      return null;
    }
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    let found = false;

    for (const range of ranges) {
      for (const r of getRangeClientRects(range)) {
        if (r && (r.width > 0 || r.height > 0)) {
          left = Math.min(left, r.left);
          top = Math.min(top, r.top);
          right = Math.max(right, r.right);
          bottom = Math.max(bottom, r.bottom);
          found = true;
        }
      }
    }
    return found ? { left, top, right, bottom, width: right - left, height: bottom - top } : null;
  }

  // ---------- Fast node-level DOM text indexing for persistent Notion highlights ----------
  function collectDocumentTextNodes() {
    if (!document.body) {
      return [];
    }
    const nodes = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) {
          return NodeFilter.FILTER_REJECT;
        }
        const parent = node.parentElement;
        if (parent && parent.closest(SKIP_TEXT_SELECTOR)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) {
      nodes.push(walker.currentNode);
    }
    return nodes;
  }

  function buildDomIndex() {
    if (!textAnchor) {
      return null;
    }
    return textAnchor.buildNodeIndex(collectDocumentTextNodes());
  }

  function createAnchorForRange(range) {
    if (!textAnchor || !range) {
      return null;
    }
    const idx = buildDomIndex();
    return textAnchor.createAnchorFromDomRange(idx, range);
  }

  function restoreMissingNotionHighlights() {
    if (!pageHlController || !textAnchor || !pageEnabled || isNotionSite) {
      return;
    }
    const missing = pageHlController.getMissingForRestore();
    if (missing.length === 0) {
      return;
    }
    const idx = buildDomIndex();
    if (!idx || idx.entries.length === 0) {
      return;
    }
    const restored = new Map();
    for (const h of missing) {
      const located = textAnchor.locateAnchorInIndex(idx, h);
      if (!located) {
        continue;
      }
      try {
        const range = document.createRange();
        range.setStart(located.startNode, located.startOffset);
        range.setEnd(located.endNode, located.endOffset);
        restored.set(h.id, range);
      } catch (_err) {
        // Ignore stale node offset errors.
      }
    }
    if (restored.size > 0) {
      pageHlController.applyRestoredRanges(restored);
    }
  }

  async function readPageHighlightsFromStorage() {
    if (isNotionSite) {
      return [];
    }
    try {
      const key = pageUrlKey();
      const data = await chrome.storage.local.get(key);
      return Array.isArray(data[key]) ? data[key] : [];
    } catch (_err) {
      return [];
    }
  }

  async function writePageHighlightsToStorage(list) {
    if (isNotionSite) {
      return;
    }
    try {
      const key = pageUrlKey();
      if (list.length > 0) {
        await chrome.storage.local.set({ [key]: list });
      } else {
        await chrome.storage.local.remove(key);
      }
    } catch (_err) {
      // Ignore storage errors.
    }
  }

  async function loadAndRestorePageHighlights() {
    if (!pageHlController || isNotionSite || !pageEnabled) {
      return;
    }
    const list = await readPageHighlightsFromStorage();
    pageHlController.setSavedList(list);
    restoreMissingNotionHighlights();
  }

  // ---------- Unified Shadow DOM UI (Claude aesthetic) ----------
  function ensureUiHostConnected() {
    if (uiHost && !uiHost.isConnected && document.documentElement) {
      document.documentElement.appendChild(uiHost);
    }
  }

  function showToast(text, { error = false, persist = false } = {}) {
    ensurePopupDom();
    ensureUiHostConnected();
    clearTimeout(toastTimer);
    toastEl.textContent = text;
    toastEl.classList.toggle('is-error', Boolean(error));
    toastEl.classList.add('is-visible');
    if (!persist) {
      toastTimer = setTimeout(() => {
        if (toastEl) {
          toastEl.classList.remove('is-visible');
        }
      }, 3000);
    }
  }

  function renderDestLabel() {
    if (!destBtnEl) {
      return;
    }
    if (currentNotionTarget && currentNotionTarget.title) {
      destBtnEl.textContent = `${currentNotionTarget.icon || '📄'} ${currentNotionTarget.title} ▾`;
      destBtnEl.title = `Guardar en «${currentNotionTarget.title}» (clic para cambiar)`;
    } else {
      destBtnEl.textContent = 'Notion ▾';
      destBtnEl.title = 'Elegir página destino de Notion';
    }
  }

  function renderAiProviderUi() {
    const meta = getAiMeta(activeAiProvider);
    const otherMeta = getAiMeta(activeAiProvider === 'claude' ? 'gemini' : 'claude');
    if (aiPillDotEl) {
      aiPillDotEl.style.background = meta.accent;
    }
    if (aiPillLabelEl) {
      aiPillLabelEl.textContent = `Preguntar a ${meta.name} ↩`;
    }
    if (claudePillBtn) {
      claudePillBtn.title = `Preguntar a ${meta.name} sobre este fragmento`;
    }
    if (aiSwitchBtn) {
      aiSwitchBtn.title = `Cambiar a ${otherMeta.name}`;
      aiSwitchBtn.setAttribute('aria-label', `Cambiar destino IA a ${otherMeta.name}`);
    }
    if (cardEl && cardMode === 'claude') {
      cardEl.setAttribute('data-provider', meta.id);
      if (cardSendBtn) {
        cardSendBtn.title = `Enviar a ${meta.name} ahora (Ctrl+Intro)`;
      }
    }
    if (hoverClaudeBtn) {
      hoverClaudeBtn.title = `Añadir cita al chat de ${meta.name}`;
      hoverClaudeBtn.setAttribute('aria-label', `Añadir cita al chat de ${meta.name}`);
    }
  }

  function setActiveAiProvider(nextProvider, { publish = false } = {}) {
    const normalized = utils.normalizeAiProvider(nextProvider);
    activeAiProvider = normalized;
    controller.setActiveProvider(normalized);
    renderAiProviderUi();
    if (publish) {
      safeSendMessage({ type: utils.MSG.SET_AI_PROVIDER, provider: normalized });
    }
  }

  function setDotRowActive(row, activeColor) {
    if (!row) {
      return;
    }
    row.querySelectorAll('.ncc-dot-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.color === activeColor);
    });
  }

  function buildColorDots(container, onPick) {
    for (const color of utils.QUICK_NOTION_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ncc-dot-btn';
      btn.dataset.color = color;
      btn.title = `Guardar en Notion (${DOT_NAMES[color]})`;
      btn.setAttribute('aria-label', DOT_NAMES[color]);
      btn.style.background = DOT_COLORS[color];
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onPick(color);
      });
      container.appendChild(btn);
    }
  }

  function ensurePopupDom() {
    if (uiHost && uiShadow) {
      ensureUiHostConnected();
      return;
    }

    uiHost = document.createElement('div');
    uiHost.setAttribute(UI_ATTR, '');
    uiHost.style.cssText = 'all: initial; position: fixed; z-index: 2147483645; pointer-events: none; left: 0; top: 0;';

    uiShadow = uiHost.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; }
      .ncc-bar, .ncc-card, .ncc-picker, .ncc-hover, .ncc-pagenote, .ncc-toast {
        position: fixed;
        pointer-events: auto;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      [hidden] { display: none !important; }

      /* Floating selection bar */
      .ncc-bar {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 8px;
        border-radius: 13px;
        border: 1px solid rgba(0, 0, 0, 0.09);
        box-shadow: 0 6px 22px rgba(0, 0, 0, 0.13), 0 1px 3px rgba(0, 0, 0, 0.05);
        user-select: none;
        white-space: nowrap;
      }
      .ncc-bar[data-theme="light"], .ncc-card[data-theme="light"], .ncc-picker[data-theme="light"], .ncc-pagenote[data-theme="light"] {
        background: #ffffff;
        color: #1f1e1b;
      }
      .ncc-bar[data-theme="dark"], .ncc-card[data-theme="dark"], .ncc-picker[data-theme="dark"], .ncc-pagenote[data-theme="dark"] {
        background: #262522;
        color: #f3efe6;
        border-color: rgba(255, 255, 255, 0.13);
        box-shadow: 0 8px 28px rgba(0, 0, 0, 0.5);
      }
      .ncc-bar-btn {
        all: unset;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 8px;
        border-radius: 8px;
        font-size: 12.5px;
        font-weight: 500;
        transition: background 110ms ease;
      }
      .ncc-bar-btn:hover { background: rgba(128, 128, 128, 0.13); }
      .ncc-ai-split {
        display: inline-flex;
        align-items: center;
        gap: 1px;
      }
      .ncc-ai-switch {
        padding: 4px 5px;
        font-size: 11px;
        opacity: 0.65;
      }
      .ncc-ai-switch:hover { opacity: 1; }
      .ncc-pill-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #d97757;
        flex: none;
        transition: background 140ms ease;
      }
      .ncc-sep {
        width: 1px;
        height: 16px;
        background: rgba(128, 128, 128, 0.22);
        margin: 0 1px;
      }
      .ncc-notion-group {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .ncc-dots {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 0 2px;
      }
      .ncc-dot-btn {
        all: unset;
        cursor: pointer;
        width: 15px;
        height: 15px;
        border-radius: 50%;
        border: 1.5px solid rgba(0, 0, 0, 0.12);
        transition: transform 110ms ease, box-shadow 110ms ease;
      }
      .ncc-dot-btn:hover { transform: scale(1.16); }
      .ncc-dot-btn.is-active {
        box-shadow: 0 0 0 2px #ffffff, 0 0 0 3.5px #c96442;
      }
      .ncc-dest-btn {
        max-width: 120px;
        overflow: hidden;
        text-overflow: ellipsis;
        font-size: 12px;
        opacity: 0.78;
      }
      .ncc-dest-btn:hover { opacity: 1; }

      /* Destination picker dropdown */
      .ncc-picker {
        width: 318px;
        max-width: calc(100vw - 20px);
        padding: 9px;
        border-radius: 14px;
        border: 1px solid rgba(0, 0, 0, 0.09);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.17), 0 1px 3px rgba(0, 0, 0, 0.05);
      }
      .ncc-picker-head {
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .ncc-picker-input {
        flex: 1 1 auto;
        min-width: 0;
        padding: 6px 9px;
        border-radius: 8px;
        border: 1px solid rgba(128, 128, 128, 0.25);
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 12.5px;
        outline: none;
      }
      .ncc-picker-input:focus { border-color: #c96442; }
      .ncc-picker-tool {
        all: unset;
        cursor: pointer;
        flex: none;
        height: 28px;
        padding: 0 7px;
        border-radius: 7px;
        border: 1px solid rgba(128, 128, 128, 0.22);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 11px;
        font-weight: 600;
        opacity: 0.78;
        transition: background 100ms ease, opacity 100ms ease;
      }
      .ncc-picker-tool:hover { background: rgba(128, 128, 128, 0.13); opacity: 1; }
      .ncc-picker-list {
        list-style: none;
        margin: 7px 0 0;
        padding: 0 2px 0 0;
        max-height: 260px;
        overflow-y: auto;
        scrollbar-width: thin;
        scrollbar-color: rgba(128, 128, 128, 0.35) transparent;
      }
      .ncc-picker-list::-webkit-scrollbar { width: 5px; }
      .ncc-picker-list::-webkit-scrollbar-thumb { background: rgba(128, 128, 128, 0.34); border-radius: 99px; }
      .ncc-picker-list::-webkit-scrollbar-track { background: transparent; }
      .ncc-picker-sec {
        padding: 6px 6px 3px;
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        opacity: 0.55;
        user-select: none;
      }
      .ncc-picker-sec:first-child { padding-top: 2px; }
      .ncc-picker-item {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 7px;
        border-radius: 8px;
        cursor: pointer;
        transition: background 90ms ease;
      }
      .ncc-picker-item:hover,
      .ncc-picker-item.is-focused { background: rgba(128, 128, 128, 0.13); }
      .ncc-picker-icon {
        flex: none;
        font-size: 13px;
        line-height: 1;
      }
      .ncc-picker-body {
        flex: 1 1 auto;
        min-width: 0;
      }
      .ncc-picker-title {
        font-size: 12.5px;
        line-height: 1.3;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .ncc-picker-item.is-selected .ncc-picker-title { font-weight: 600; }
      .ncc-picker-path {
        font-size: 10.5px;
        line-height: 1.25;
        opacity: 0.55;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 1px;
      }
      .ncc-picker-check {
        flex: none;
        font-size: 12px;
        color: #c96442;
        font-weight: 700;
      }
      .ncc-picker-star {
        all: unset;
        flex: none;
        cursor: pointer;
        width: 22px;
        height: 22px;
        border-radius: 6px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 13px;
        opacity: 0.32;
        transition: opacity 100ms ease, background 100ms ease, color 100ms ease;
      }
      .ncc-picker-item:hover .ncc-picker-star,
      .ncc-picker-item.is-focused .ncc-picker-star { opacity: 0.72; }
      .ncc-picker-star.is-pinned { opacity: 1; color: #e0a100; }
      .ncc-picker-star:hover { opacity: 1; background: rgba(128, 128, 128, 0.16); }
      .ncc-picker-msg {
        padding: 8px 6px;
        font-size: 12px;
        opacity: 0.65;
        line-height: 1.35;
      }
      .ncc-picker-msg.is-error { opacity: 1; color: #c94132; }

      /* Responder / Note card */
      .ncc-card {
        width: 345px;
        max-width: calc(100vw - 24px);
        padding: 11px 12px 9px;
        border-radius: 14px;
        border: 1px solid rgba(0, 0, 0, 0.1);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16);
      }
      .ncc-card-colors {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 8px;
      }
      .ncc-card-badge {
        font-size: 11px;
        font-weight: 500;
        opacity: 0.65;
      }
      .ncc-quote {
        border-left: 2px solid rgba(155, 150, 140, 0.55);
        padding-left: 9px;
        margin-bottom: 8px;
        font-size: 12px;
        line-height: 1.38;
        opacity: 0.72;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }
      .ncc-input {
        width: 100%;
        min-height: 38px;
        max-height: 100px;
        resize: none;
        border: none;
        outline: none;
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 13.5px;
        line-height: 1.42;
        padding: 2px 0;
      }
      .ncc-input::placeholder { opacity: 0.5; }
      .ncc-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 6px;
        padding-top: 6px;
        border-top: 1px solid rgba(128, 128, 128, 0.14);
      }
      .ncc-hint {
        font-size: 11px;
        opacity: 0.6;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .ncc-actions {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex: none;
      }
      .ncc-btn {
        all: unset;
        cursor: pointer;
        height: 26px;
        min-width: 26px;
        padding: 0 7px;
        border-radius: 7px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 13px;
        font-weight: 600;
        transition: background 100ms ease, opacity 100ms ease;
      }
      .ncc-btn-add:hover { background: rgba(128, 128, 128, 0.16); }
      .ncc-btn-send { background: #c96442; color: #ffffff; }
      .ncc-btn-send:hover { background: #b55737; }
      .ncc-card[data-provider="gemini"] .ncc-btn-send { background: #3b82f6; }
      .ncc-card[data-provider="gemini"] .ncc-btn-send:hover { background: #2563eb; }
      .ncc-status { margin-top: 6px; font-size: 11.5px; color: #c96442; }
      .ncc-card[data-provider="gemini"] .ncc-status { color: #3b82f6; }

      /* Smooth inline-editable hover card (for both Claude quotes & Notion highlights) */
      .ncc-hover {
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 270px;
        max-width: min(440px, calc(100vw - 24px));
        padding: 10px 12px 10px 15px;
        border-radius: 14px;
        border: 1px solid rgba(0, 0, 0, 0.08);
        box-shadow: 0 6px 24px rgba(0, 0, 0, 0.11), 0 1px 3px rgba(0, 0, 0, 0.05);
        opacity: 0;
        transform: translateY(4px) scale(0.985);
        visibility: hidden;
        pointer-events: none;
        transition:
          opacity 170ms cubic-bezier(0.22, 1, 0.36, 1),
          transform 170ms cubic-bezier(0.22, 1, 0.36, 1),
          border-color 160ms ease,
          box-shadow 160ms ease,
          visibility 0ms linear 170ms;
      }
      .ncc-hover.is-visible {
        opacity: 1;
        transform: translateY(0) scale(1);
        visibility: visible;
        pointer-events: auto;
        transition:
          opacity 170ms cubic-bezier(0.22, 1, 0.36, 1),
          transform 170ms cubic-bezier(0.22, 1, 0.36, 1),
          border-color 160ms ease,
          box-shadow 160ms ease,
          visibility 0ms linear 0ms;
      }
      .ncc-hover[data-theme="light"] { background: #ffffff; color: #1f1e1b; }
      .ncc-hover[data-theme="light"].is-editing {
        border-color: rgba(201, 100, 66, 0.42);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.14), 0 0 0 2px rgba(201, 100, 66, 0.1);
      }
      .ncc-hover[data-theme="light"][data-provider="gemini"].is-editing {
        border-color: rgba(66, 133, 244, 0.48);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.14), 0 0 0 2px rgba(66, 133, 244, 0.13);
      }
      .ncc-hover[data-theme="dark"] {
        background: #262522;
        color: #f3efe6;
        border-color: rgba(255, 255, 255, 0.13);
        box-shadow: 0 8px 28px rgba(0, 0, 0, 0.48);
      }
      .ncc-hover[data-theme="dark"].is-editing {
        border-color: rgba(224, 132, 98, 0.52);
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.56), 0 0 0 2px rgba(224, 132, 98, 0.14);
      }
      .ncc-hover[data-theme="dark"][data-provider="gemini"].is-editing {
        border-color: rgba(116, 174, 255, 0.56);
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.56), 0 0 0 2px rgba(116, 174, 255, 0.16);
      }
      .ncc-hover-top {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .ncc-hover-input {
        flex: 1 1 auto;
        min-width: 150px;
        width: 100%;
        min-height: 22px;
        max-height: 112px;
        margin: 0;
        padding: 1px 0;
        border: none;
        outline: none;
        resize: none;
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 14px;
        line-height: 1.42;
        overflow-y: auto;
        cursor: text;
      }
      .ncc-hover-input::placeholder { opacity: 0.48; }
      .ncc-hover-actions {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        flex: none;
      }
      .ncc-hover-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding-top: 6px;
        border-top: 1px solid rgba(128, 128, 128, 0.13);
      }
      .ncc-hover-btn {
        all: unset;
        cursor: pointer;
        width: 28px;
        height: 28px;
        border-radius: 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        opacity: 0.65;
        transition: opacity 100ms ease, background 100ms ease;
      }
      .ncc-hover-btn:hover { opacity: 1; background: rgba(128, 128, 128, 0.14); }
      .ncc-hover-btn svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.75;
        stroke-linecap: round;
        stroke-linejoin: round;
      }

      /* Draggable floating page note */
      .ncc-pagenote {
        width: 300px;
        max-width: calc(100vw - 24px);
        padding: 10px 12px;
        border-radius: 14px;
        border: 1px solid rgba(0, 0, 0, 0.1);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
      }
      .ncc-pagenote-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-bottom: 7px;
        margin-bottom: 6px;
        border-bottom: 1px solid rgba(128, 128, 128, 0.14);
        cursor: move;
        user-select: none;
        font-size: 12.5px;
        font-weight: 600;
      }
      .ncc-pagenote textarea {
        width: 100%;
        min-height: 76px;
        max-height: 180px;
        resize: vertical;
        border: none;
        outline: none;
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 13px;
        line-height: 1.42;
      }

      /* Toast */
      .ncc-toast {
        right: 14px;
        bottom: 14px;
        padding: 8px 13px;
        max-width: 300px;
        border-radius: 10px;
        font-size: 12.5px;
        font-weight: 500;
        background: #232220;
        color: #f8f6f2;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
        opacity: 0;
        transform: translateY(6px);
        pointer-events: none;
        visibility: hidden;
        transition: opacity 160ms ease, transform 160ms ease, visibility 0ms linear 160ms;
      }
      .ncc-toast.is-visible {
        opacity: 1;
        transform: translateY(0);
        visibility: visible;
        transition: opacity 160ms ease, transform 160ms ease, visibility 0ms linear 0ms;
      }
      .ncc-toast.is-error { background: #b9382c; color: #ffffff; }
    `;

    // 1. Unified Floating Selection Bar
    barEl = document.createElement('div');
    barEl.className = 'ncc-bar';
    barEl.hidden = true;
    barEl.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });

    aiSplitEl = document.createElement('div');
    aiSplitEl.className = 'ncc-ai-split';

    claudePillBtn = document.createElement('button');
    claudePillBtn.type = 'button';
    claudePillBtn.className = 'ncc-bar-btn';
    aiPillDotEl = document.createElement('span');
    aiPillDotEl.className = 'ncc-pill-dot';
    aiPillLabelEl = document.createElement('span');
    claudePillBtn.appendChild(aiPillDotEl);
    claudePillBtn.appendChild(aiPillLabelEl);
    claudePillBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openCard('claude');
    });

    aiSwitchBtn = document.createElement('button');
    aiSwitchBtn.type = 'button';
    aiSwitchBtn.className = 'ncc-bar-btn ncc-ai-switch';
    aiSwitchBtn.textContent = '▾';
    aiSwitchBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const next = activeAiProvider === 'claude' ? 'gemini' : 'claude';
      setActiveAiProvider(next, { publish: true });
    });

    aiSplitEl.appendChild(claudePillBtn);
    aiSplitEl.appendChild(aiSwitchBtn);

    notionGroupEl = document.createElement('div');
    notionGroupEl.className = 'ncc-notion-group';

    const sep = document.createElement('span');
    sep.className = 'ncc-sep';

    const barDots = document.createElement('div');
    barDots.className = 'ncc-dots';
    buildColorDots(barDots, (color) => {
      if (currentTarget) {
        saveCurrentTargetToNotion('', color);
      }
    });

    const notionNoteBtn = document.createElement('button');
    notionNoteBtn.type = 'button';
    notionNoteBtn.className = 'ncc-bar-btn';
    notionNoteBtn.textContent = 'Nota';
    notionNoteBtn.title = 'Guardar subrayado en Notion con nota';
    notionNoteBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openCard('notion-new');
    });

    destBtnEl = document.createElement('button');
    destBtnEl.type = 'button';
    destBtnEl.className = 'ncc-bar-btn ncc-dest-btn';
    destBtnEl.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (isPickerOpen) {
        closePicker();
      } else {
        openPicker();
      }
    });

    notionGroupEl.appendChild(sep);
    notionGroupEl.appendChild(barDots);
    notionGroupEl.appendChild(notionNoteBtn);
    notionGroupEl.appendChild(destBtnEl);

    barEl.appendChild(aiSplitEl);
    barEl.appendChild(notionGroupEl);

    // 2. Quick Destination Picker Dropdown
    pickerEl = document.createElement('div');
    pickerEl.className = 'ncc-picker';
    pickerEl.hidden = true;

    const pickerHead = document.createElement('div');
    pickerHead.className = 'ncc-picker-head';

    pickerInputEl = document.createElement('input');
    pickerInputEl.type = 'search';
    pickerInputEl.className = 'ncc-picker-input';
    pickerInputEl.placeholder = 'Buscar página de Notion…';
    pickerInputEl.addEventListener('input', () => {
      pickerActiveIdx = 0;
      renderPickerList();
      const q = pickerInputEl.value.trim();
      clearTimeout(pickerRemoteTimer);
      if (q && pickerFlatItems.length === 0) {
        pickerRemoteTimer = setTimeout(() => fetchPickerPages(q), 320);
      }
    });
    pickerInputEl.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closePicker();
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (pickerFlatItems.length > 0) {
          pickerActiveIdx = (pickerActiveIdx + 1) % pickerFlatItems.length;
          updatePickerHighlightRow();
        }
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (pickerFlatItems.length > 0) {
          pickerActiveIdx = (pickerActiveIdx - 1 + pickerFlatItems.length) % pickerFlatItems.length;
          updatePickerHighlightRow();
        }
      } else if (ev.key === 'Enter' && !ev.isComposing) {
        ev.preventDefault();
        const chosen = pickerFlatItems[pickerActiveIdx];
        if (chosen) {
          selectPickerPage(chosen);
        }
      }
    });

    pickerSortBtnEl = document.createElement('button');
    pickerSortBtnEl.type = 'button';
    pickerSortBtnEl.className = 'ncc-picker-tool';
    pickerSortBtnEl.title = 'Alternar orden alfabético / recién editadas';
    pickerSortBtnEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      pickerSortMode = pickerSortMode === 'alpha' ? 'edited' : 'alpha';
      chrome.storage.local.set({ notionPickerSort: pickerSortMode });
      renderPickerList();
    });

    pickerRefreshBtnEl = document.createElement('button');
    pickerRefreshBtnEl.type = 'button';
    pickerRefreshBtnEl.className = 'ncc-picker-tool';
    pickerRefreshBtnEl.title = 'Actualizar lista de páginas de Notion';
    pickerRefreshBtnEl.textContent = '↻';
    pickerRefreshBtnEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      fetchPickerPages(pickerInputEl.value.trim(), true);
    });

    pickerHead.appendChild(pickerInputEl);
    pickerHead.appendChild(pickerSortBtnEl);
    pickerHead.appendChild(pickerRefreshBtnEl);

    pickerListEl = document.createElement('ul');
    pickerListEl.className = 'ncc-picker-list';

    pickerEl.appendChild(pickerHead);
    pickerEl.appendChild(pickerListEl);

    // 3. Unified Responder / Notion Note Card
    cardEl = document.createElement('div');
    cardEl.className = 'ncc-card';
    cardEl.hidden = true;

    cardColorRowEl = document.createElement('div');
    cardColorRowEl.className = 'ncc-card-colors';
    cardColorRowEl.hidden = true;
    const cardDotsWrap = document.createElement('div');
    cardDotsWrap.className = 'ncc-dots';
    buildColorDots(cardDotsWrap, (color) => {
      cardNotionColor = color;
      setDotRowActive(cardColorRowEl, color);
    });
    const cardBadge = document.createElement('span');
    cardBadge.className = 'ncc-card-badge';
    cardBadge.textContent = 'Guardar en Notion';
    cardColorRowEl.appendChild(cardDotsWrap);
    cardColorRowEl.appendChild(cardBadge);

    quotePreviewEl = document.createElement('div');
    quotePreviewEl.className = 'ncc-quote';

    noteInputEl = document.createElement('textarea');
    noteInputEl.className = 'ncc-input';
    noteInputEl.rows = 2;
    noteInputEl.placeholder = 'Escribe tu pregunta o nota...';

    const footer = document.createElement('div');
    footer.className = 'ncc-footer';

    cardHintEl = document.createElement('span');
    cardHintEl.className = 'ncc-hint';

    const actions = document.createElement('div');
    actions.className = 'ncc-actions';

    cardAddBtn = document.createElement('button');
    cardAddBtn.type = 'button';
    cardAddBtn.className = 'ncc-btn ncc-btn-add';
    cardAddBtn.textContent = '+';
    cardAddBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (cardMode === 'claude') {
        submitClaudeQueue();
      } else {
        closeCard(false);
      }
    });

    cardSendBtn = document.createElement('button');
    cardSendBtn.type = 'button';
    cardSendBtn.className = 'ncc-btn ncc-btn-send';
    cardSendBtn.textContent = '↑';
    cardSendBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (cardMode === 'claude') {
        submitClaudeSendNow();
      } else {
        saveCurrentTargetToNotion(noteInputEl.value.trim(), cardNotionColor);
      }
    });

    actions.appendChild(cardAddBtn);
    actions.appendChild(cardSendBtn);
    footer.appendChild(cardHintEl);
    footer.appendChild(actions);

    statusEl = document.createElement('div');
    statusEl.className = 'ncc-status';
    statusEl.hidden = true;

    cardEl.appendChild(cardColorRowEl);
    cardEl.appendChild(quotePreviewEl);
    cardEl.appendChild(noteInputEl);
    cardEl.appendChild(footer);
    cardEl.appendChild(statusEl);

    noteInputEl.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeCard(false);
        return;
      }
      if (ev.key === 'Enter' && !ev.isComposing) {
        if (cardMode === 'claude') {
          if (ev.ctrlKey || ev.metaKey) {
            ev.preventDefault();
            submitClaudeSendNow();
            return;
          }
          if (!ev.shiftKey && !ev.altKey) {
            ev.preventDefault();
            submitClaudeQueue();
          }
        } else if (ev.ctrlKey || ev.metaKey || (!ev.shiftKey && !ev.altKey)) {
          ev.preventDefault();
          saveCurrentTargetToNotion(noteInputEl.value.trim(), cardNotionColor);
        }
      }
    });

    // 4. Unified Smooth Inline-Editable Hover Card
    hoverEl = document.createElement('div');
    hoverEl.className = 'ncc-hover';

    const hoverTop = document.createElement('div');
    hoverTop.className = 'ncc-hover-top';

    hoverInputEl = document.createElement('textarea');
    hoverInputEl.className = 'ncc-hover-input';
    hoverInputEl.rows = 1;
    hoverInputEl.placeholder = 'Añadir nota…';
    hoverInputEl.setAttribute('aria-label', 'Editar nota');

    const hoverTopActions = document.createElement('div');
    hoverTopActions.className = 'ncc-hover-actions';

    hoverTrashBtn = document.createElement('button');
    hoverTrashBtn.type = 'button';
    hoverTrashBtn.className = 'ncc-hover-btn';
    hoverTrashBtn.title = 'Eliminar';
    hoverTrashBtn.setAttribute('aria-label', 'Eliminar');
    hoverTrashBtn.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
    hoverTrashBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    hoverTrashBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      deleteHoveredItem();
    });

    hoverSendClaudeBtn = document.createElement('button');
    hoverSendClaudeBtn.type = 'button';
    hoverSendClaudeBtn.className = 'ncc-hover-btn';
    hoverSendClaudeBtn.title = 'Enviar a Claude ahora';
    hoverSendClaudeBtn.setAttribute('aria-label', 'Enviar a Claude ahora');
    hoverSendClaudeBtn.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>';
    hoverSendClaudeBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    hoverSendClaudeBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      sendHoveredClaudeItemNow();
    });

    hoverTopActions.appendChild(hoverTrashBtn);
    hoverTopActions.appendChild(hoverSendClaudeBtn);
    hoverTop.appendChild(hoverInputEl);
    hoverTop.appendChild(hoverTopActions);

    hoverFooterEl = document.createElement('div');
    hoverFooterEl.className = 'ncc-hover-footer';
    hoverFooterEl.hidden = true;

    hoverColorRowEl = document.createElement('div');
    hoverColorRowEl.className = 'ncc-dots';
    buildColorDots(hoverColorRowEl, (color) => {
      if (hoveredItem && hoveredItem.kind === 'notion') {
        changeNotionHighlightColor(hoveredItem.entry.id, color);
        setDotRowActive(hoverColorRowEl, color);
      }
    });

    const hoverNotionActions = document.createElement('div');
    hoverNotionActions.className = 'ncc-hover-actions';

    hoverClaudeBtn = document.createElement('button');
    hoverClaudeBtn.type = 'button';
    hoverClaudeBtn.className = 'ncc-hover-btn';
    hoverClaudeBtn.title = 'Añadir cita al chat de Claude';
    hoverClaudeBtn.setAttribute('aria-label', 'Añadir cita al chat de Claude');
    hoverClaudeBtn.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
    hoverClaudeBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    hoverClaudeBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      sendHoveredNotionHighlightToClaude();
    });

    hoverOpenNotionBtn = document.createElement('button');
    hoverOpenNotionBtn.type = 'button';
    hoverOpenNotionBtn.className = 'ncc-hover-btn';
    hoverOpenNotionBtn.title = 'Abrir en Notion';
    hoverOpenNotionBtn.setAttribute('aria-label', 'Abrir en Notion');
    hoverOpenNotionBtn.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14L21 3"/></svg>';
    hoverOpenNotionBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    hoverOpenNotionBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (hoveredItem && hoveredItem.kind === 'notion' && hoveredItem.entry.blockId && hoveredItem.entry.targetId) {
        const tId = hoveredItem.entry.targetId.replace(/-/g, '');
        const bId = hoveredItem.entry.blockId.replace(/-/g, '');
        window.open(`https://www.notion.so/${tId}#${bId}`, '_blank');
        hideHoverCard(false);
      }
    });

    hoverNotionActions.appendChild(hoverClaudeBtn);
    hoverNotionActions.appendChild(hoverOpenNotionBtn);
    hoverFooterEl.appendChild(hoverColorRowEl);
    hoverFooterEl.appendChild(hoverNotionActions);

    hoverEl.appendChild(hoverTop);
    hoverEl.appendChild(hoverFooterEl);

    hoverEl.addEventListener('click', (ev) => {
      if (ev.target === hoverEl || ev.target === hoverTop) {
        hoverInputEl.focus();
      }
    });
    hoverInputEl.addEventListener('focus', () => {
      isHoverEditing = true;
      cancelHoverHide();
      hoverEl.classList.add('is-editing');
    });
    hoverInputEl.addEventListener('blur', () => {
      commitHoverEdit();
      isHoverEditing = false;
      hoverEl.classList.remove('is-editing');
      if (!isPointerOverHover) {
        scheduleHoverHide();
      }
    });
    hoverInputEl.addEventListener('input', () => {
      autoResizeHoverInput();
      if (hoveredItem) {
        positionHoverCard(hoveredItem.entry.ranges);
        scheduleHoverSave();
      }
    });
    hoverInputEl.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        ev.preventDefault();
        commitHoverEdit();
        hoverInputEl.blur();
        hideHoverCard(false);
        return;
      }
      if (ev.key === 'Enter' && !ev.isComposing) {
        if ((ev.ctrlKey || ev.metaKey) && hoveredItem && hoveredItem.kind === 'claude') {
          ev.preventDefault();
          sendHoveredClaudeItemNow();
          return;
        }
        if (!ev.shiftKey && !ev.altKey) {
          ev.preventDefault();
          commitHoverEdit();
          hoverInputEl.blur();
          hideHoverCard(false);
        }
      }
    });
    hoverEl.addEventListener('mouseenter', () => {
      isPointerOverHover = true;
      cancelHoverHide();
    });
    hoverEl.addEventListener('mouseleave', () => {
      isPointerOverHover = false;
      if (!isHoverEditing) {
        scheduleHoverHide();
      }
    });

    // 5. Draggable Floating Page Note (Alt+Shift+N / context menu)
    pageNoteEl = document.createElement('div');
    pageNoteEl.className = 'ncc-pagenote';
    pageNoteEl.hidden = true;

    const pnHead = document.createElement('div');
    pnHead.className = 'ncc-pagenote-head';
    pnHead.innerHTML = '<span>💬 Nota sobre esta web</span>';
    const pnClose = document.createElement('button');
    pnClose.type = 'button';
    pnClose.className = 'ncc-btn ncc-btn-add';
    pnClose.textContent = '✕';
    pnClose.title = 'Cerrar';
    pnClose.addEventListener('click', () => closePageNote());
    pnHead.appendChild(pnClose);

    pageNoteInputEl = document.createElement('textarea');
    pageNoteInputEl.placeholder = 'Escribe una nota… Puedes seguir subrayando o copiando de la web.';
    pageNoteInputEl.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closePageNote();
      } else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        submitPageNote();
      }
    });

    const pnFooter = document.createElement('div');
    pnFooter.className = 'ncc-footer';
    const pnHint = document.createElement('span');
    pnHint.className = 'ncc-hint';
    pnHint.textContent = 'Ctrl+Intro guardar en Notion';
    const pnSave = document.createElement('button');
    pnSave.type = 'button';
    pnSave.className = 'ncc-btn ncc-btn-send';
    pnSave.textContent = 'Guardar';
    pnSave.addEventListener('click', () => submitPageNote());
    pnFooter.appendChild(pnHint);
    pnFooter.appendChild(pnSave);

    pageNoteEl.appendChild(pnHead);
    pageNoteEl.appendChild(pageNoteInputEl);
    pageNoteEl.appendChild(pnFooter);

    pnHead.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('button')) {
        return;
      }
      const r = pageNoteEl.getBoundingClientRect();
      const dx = ev.clientX - r.left;
      const dy = ev.clientY - r.top;
      pnHead.setPointerCapture(ev.pointerId);
      const onMove = (mev) => {
        pageNoteEl.style.left = `${Math.max(8, Math.min(mev.clientX - dx, window.innerWidth - r.width - 8))}px`;
        pageNoteEl.style.top = `${Math.max(8, Math.min(mev.clientY - dy, window.innerHeight - 48))}px`;
      };
      pnHead.addEventListener('pointermove', onMove);
      pnHead.addEventListener('pointerup', () => pnHead.removeEventListener('pointermove', onMove), { once: true });
    });

    // 6. Toast
    toastEl = document.createElement('div');
    toastEl.className = 'ncc-toast';

    // Isolate keyboard/clipboard events inside our UI boxes from aggressive site listeners.
    for (const box of [cardEl, pickerEl, hoverEl, pageNoteEl]) {
      for (const type of ['keydown', 'keyup', 'keypress', 'copy', 'cut', 'paste', 'beforeinput', 'input']) {
        box.addEventListener(type, (ev) => ev.stopPropagation());
      }
    }

    uiShadow.appendChild(style);
    uiShadow.appendChild(barEl);
    uiShadow.appendChild(pickerEl);
    uiShadow.appendChild(cardEl);
    uiShadow.appendChild(hoverEl);
    uiShadow.appendChild(pageNoteEl);
    uiShadow.appendChild(toastEl);

    if (document.documentElement) {
      document.documentElement.appendChild(uiHost);
    }
    renderDestLabel();
    renderAiProviderUi();
  }

  // ---------- Destination picker (cached, sectioned, fuzzy, keyboard-navigable) ----------
  function updatePickerHighlightRow() {
    if (!pickerListEl) {
      return;
    }
    const rows = pickerListEl.querySelectorAll('.ncc-picker-item');
    rows.forEach((row, idx) => {
      const focused = idx === pickerActiveIdx;
      row.classList.toggle('is-focused', focused);
      if (focused) {
        row.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  async function selectPickerPage(page) {
    currentNotionTarget = page;
    renderDestLabel();
    if (pagePicker) {
      pickerRecentIds = pagePicker.recordRecentPage(pickerRecentIds, page.id, 5);
    }
    await chrome.storage.local.set({
      notionTarget: page,
      notionRecentIds: pickerRecentIds
    });
    closePicker();
  }

  function renderPickerList() {
    if (!pickerListEl || !pagePicker) {
      return;
    }
    if (pickerSortBtnEl) {
      pickerSortBtnEl.textContent = pickerSortMode === 'alpha' ? 'A–Z' : 'Edit.';
    }
    pickerListEl.textContent = '';

    if (pickerError && pickerCachedPages.length === 0) {
      const li = document.createElement('li');
      li.className = 'ncc-picker-msg is-error';
      li.textContent = pickerError;
      pickerListEl.appendChild(li);
      pickerFlatItems = [];
      return;
    }

    const query = pickerInputEl ? pickerInputEl.value.trim() : '';
    const { sections, flatItems } = pagePicker.buildPickerSections({
      pages: pickerCachedPages,
      pinnedIds: pickerPinnedIds,
      recentIds: pickerRecentIds,
      query,
      sortMode: pickerSortMode
    });
    pickerFlatItems = flatItems;
    if (pickerActiveIdx >= flatItems.length) {
      pickerActiveIdx = 0;
    }

    if (flatItems.length === 0) {
      const li = document.createElement('li');
      li.className = 'ncc-picker-msg';
      li.textContent = pickerLoading
        ? 'Cargando páginas de Notion…'
        : query
          ? 'Sin coincidencias. Pulsa ↻ o revisa Conexiones en Notion.'
          : 'Sin páginas. Añade tu integración en ⋯ → Conexiones.';
      pickerListEl.appendChild(li);
      return;
    }

    const pinnedSet = new Set(pickerPinnedIds);
    let flatIdx = 0;
    for (const sec of sections) {
      const header = document.createElement('li');
      header.className = 'ncc-picker-sec';
      header.textContent = sec.label;
      pickerListEl.appendChild(header);

      for (const page of sec.items) {
        const myIdx = flatIdx;
        flatIdx += 1;
        const isSelected = Boolean(currentNotionTarget && currentNotionTarget.id === page.id);
        const isPinned = pinnedSet.has(page.id);

        const li = document.createElement('li');
        li.className = 'ncc-picker-item';
        if (isSelected) {
          li.classList.add('is-selected');
        }
        if (myIdx === pickerActiveIdx) {
          li.classList.add('is-focused');
        }
        li.title = page.parentPath ? `${page.title} — ${page.parentPath}` : page.title;

        const icon = document.createElement('span');
        icon.className = 'ncc-picker-icon';
        icon.textContent = page.icon || '📄';

        const body = document.createElement('div');
        body.className = 'ncc-picker-body';
        const titleEl = document.createElement('div');
        titleEl.className = 'ncc-picker-title';
        titleEl.textContent = page.title;
        body.appendChild(titleEl);
        if (page.parentPath) {
          const pathEl = document.createElement('div');
          pathEl.className = 'ncc-picker-path';
          pathEl.textContent = `↳ ${page.parentPath}`;
          body.appendChild(pathEl);
        }

        li.appendChild(icon);
        li.appendChild(body);

        if (isSelected) {
          const check = document.createElement('span');
          check.className = 'ncc-picker-check';
          check.textContent = '✓';
          li.appendChild(check);
        }

        const star = document.createElement('button');
        star.type = 'button';
        star.className = isPinned ? 'ncc-picker-star is-pinned' : 'ncc-picker-star';
        star.textContent = isPinned ? '★' : '☆';
        star.title = isPinned ? 'Quitar de fijadas' : 'Fijar arriba';
        star.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        star.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          pickerPinnedIds = pagePicker.togglePinnedPage(pickerPinnedIds, page.id);
          chrome.storage.local.set({ notionPinnedIds: pickerPinnedIds });
          renderPickerList();
        });
        li.appendChild(star);

        li.addEventListener('mouseenter', () => {
          pickerActiveIdx = myIdx;
          updatePickerHighlightRow();
        });
        li.addEventListener('click', (ev) => {
          ev.stopPropagation();
          selectPickerPage(page);
        });

        pickerListEl.appendChild(li);
      }
    }
  }

  async function fetchPickerPages(query = '', force = false) {
    pickerLoading = true;
    pickerError = '';
    if (pickerRefreshBtnEl) {
      pickerRefreshBtnEl.textContent = '…';
    }
    if (pickerCachedPages.length === 0) {
      renderPickerList();
    }
    const res = await sendMessageAsync({ type: utils.MSG.NOTION_SEARCH_PAGES, query });
    pickerLoading = false;
    if (pickerRefreshBtnEl) {
      pickerRefreshBtnEl.textContent = '↻';
    }
    if (!res || !res.ok) {
      pickerError = (res && res.error) || 'Configura tu token de Notion en el icono de la extensión.';
      renderPickerList();
      return;
    }
    const fetched = Array.isArray(res.result) ? res.result : [];
    if (!query || force) {
      pickerCachedPages = fetched;
      pickerCacheFetchedAt = Date.now();
    } else if (fetched.length > 0) {
      // Merge extra remote search matches into local cache so they display immediately.
      const byId = new Map(pickerCachedPages.map((p) => [p.id, p]));
      for (const p of fetched) {
        byId.set(p.id, p);
      }
      pickerCachedPages = Array.from(byId.values());
    }
    renderPickerList();
  }

  async function openPicker() {
    ensurePopupDom();
    isPickerOpen = true;
    pickerActiveIdx = 0;
    const rect = barEl.getBoundingClientRect();
    pickerEl.setAttribute('data-theme', detectTheme());
    pickerEl.hidden = false;
    positionElementNearRect(pickerEl, rect, 318, 300);
    pickerInputEl.value = '';
    pickerInputEl.focus();

    try {
      const stored = await chrome.storage.local.get([
        'notionPagesCache',
        'notionPinnedIds',
        'notionRecentIds',
        'notionPickerSort'
      ]);
      pickerPinnedIds = Array.isArray(stored.notionPinnedIds) ? stored.notionPinnedIds : [];
      pickerRecentIds = Array.isArray(stored.notionRecentIds) ? stored.notionRecentIds : [];
      pickerSortMode = stored.notionPickerSort === 'edited' ? 'edited' : 'alpha';
      if (stored.notionPagesCache && Array.isArray(stored.notionPagesCache.pages)) {
        pickerCachedPages = stored.notionPagesCache.pages;
        pickerCacheFetchedAt = stored.notionPagesCache.fetchedAt || 0;
      }
    } catch (_err) {
      // Ignore storage errors.
    }

    renderPickerList();
    const isStale = Date.now() - pickerCacheFetchedAt > 120000;
    if (pickerCachedPages.length === 0 || isStale) {
      fetchPickerPages('');
    }
  }

  function closePicker() {
    isPickerOpen = false;
    clearTimeout(pickerRemoteTimer);
    if (pickerEl) {
      pickerEl.hidden = true;
    }
  }

  // ---------- Floating Page Note ----------
  function openPageNote() {
    ensurePopupDom();
    isPageNoteOpen = true;
    pageNoteEl.setAttribute('data-theme', detectTheme());
    if (pageNoteEl.hidden) {
      pageNoteEl.style.top = '18px';
      pageNoteEl.style.left = `${Math.max(12, window.innerWidth - 320)}px`;
      pageNoteEl.hidden = false;
    }
    requestAnimationFrame(() => pageNoteInputEl.focus());
  }

  function closePageNote() {
    isPageNoteOpen = false;
    if (pageNoteEl) {
      pageNoteEl.hidden = true;
    }
  }

  async function submitPageNote() {
    const note = pageNoteInputEl ? pageNoteInputEl.value.trim() : '';
    if (!note) {
      pageNoteInputEl.focus();
      return;
    }
    showToast('Guardando nota en Notion…', { persist: true });
    const res = await sendMessageAsync({
      type: utils.MSG.NOTION_SAVE_PAGE_NOTE,
      note,
      url: location.href,
      title: document.title
    });
    if (res && res.ok) {
      pageNoteInputEl.value = '';
      closePageNote();
      showToast(`✓ Nota añadida a «${res.result.target.title}»`);
    } else {
      showToast((res && res.error) || 'No se pudo guardar la nota', { error: true });
    }
  }

  // ---------- Notion persistent highlight actions ----------
  async function saveCurrentTargetToNotion(note, pickedColor) {
    const target = currentTarget;
    if (!target || !target.text) {
      return;
    }
    const primaryRange = target.ranges && target.ranges[0];
    const anchor = primaryRange ? createAnchorForRange(primaryRange) : null;
    hideAllSelectionPopup();
    controller.setPopupOpen(false);
    showToast('Guardando en Notion…', { persist: true });

    const res = await sendMessageAsync({
      type: utils.MSG.NOTION_SAVE_HIGHLIGHT,
      text: target.text,
      note: String(note ?? '').trim(),
      color: pickedColor || currentDefaultColor || 'yellow',
      url: location.href,
      title: document.title
    });

    if (!res || !res.ok) {
      showToast((res && res.error) || 'Error guardando en Notion', { error: true });
      return;
    }

    const { target: page, color, blockId, linkId } = res.result;
    const record = {
      id: uid(),
      ...(anchor || {}),
      raw: target.text,
      color,
      note: String(note ?? '').trim(),
      blockId,
      linkId,
      targetId: page.id,
      created: Date.now()
    };

    if (pageHlController && !isNotionSite) {
      pageHlController.addHighlight(record, primaryRange || null);
      if (anchor) {
        const list = await readPageHighlightsFromStorage();
        await writePageHighlightsToStorage([...list, record]);
      }
    }

    try {
      window.getSelection()?.removeAllRanges();
    } catch (_err) {
      // Ignore.
    }

    showToast(
      anchor
        ? `✓ Añadido a «${page.title}»`
        : `✓ Añadido a «${page.title}»`
    );
  }

  async function changeNotionHighlightColor(id, color) {
    if (!pageHlController) {
      return;
    }
    const h = pageHlController.findById(id);
    if (!h) {
      return;
    }
    pageHlController.updateHighlight(id, { color });
    if (hoveredItem && hoveredItem.kind === 'notion' && hoveredItem.entry.id === id) {
      hoveredItem.entry.color = color;
    }
    const list = await readPageHighlightsFromStorage();
    await writePageHighlightsToStorage(list.map((x) => (x.id === id ? { ...x, color } : x)));
    if (h.blockId) {
      const res = await sendMessageAsync({
        type: utils.MSG.NOTION_UPDATE_COLOR,
        blockId: h.blockId,
        text: h.raw || h.text,
        color
      });
      if (res && res.ok) {
        showToast('✓ Color actualizado en Notion');
      } else if (res && res.error) {
        showToast(res.error, { error: true });
      }
    }
  }

  async function updateNotionHighlightNote(id, note) {
    if (!pageHlController) {
      return;
    }
    const h = pageHlController.findById(id);
    if (!h) {
      return;
    }
    const cleanNote = String(note ?? '').trim();
    if (cleanNote === String(h.note ?? '').trim()) {
      return;
    }
    pageHlController.updateHighlight(id, { note: cleanNote });
    if (hoveredItem && hoveredItem.kind === 'notion' && hoveredItem.entry.id === id) {
      hoveredItem.entry.note = cleanNote;
    }
    const list = await readPageHighlightsFromStorage();
    await writePageHighlightsToStorage(list.map((x) => (x.id === id ? { ...x, note: cleanNote } : x)));
    if (h.blockId) {
      const res = await sendMessageAsync({
        type: utils.MSG.NOTION_UPDATE_NOTE,
        blockId: h.blockId,
        note: cleanNote
      });
      if (res && !res.ok && res.error) {
        showToast(res.error, { error: true });
      }
    }
  }

  async function deleteNotionHighlight(id) {
    if (!pageHlController) {
      return;
    }
    const h = pageHlController.findById(id);
    pageHlController.removeHighlight(id);
    const list = await readPageHighlightsFromStorage();
    await writePageHighlightsToStorage(list.filter((x) => x.id !== id));
    if (h && h.blockId) {
      const res = await sendMessageAsync({
        type: utils.MSG.NOTION_DELETE_HIGHLIGHT,
        blockId: h.blockId,
        linkId: h.linkId
      });
      if (res && res.ok) {
        showToast('✓ Subrayado borrado');
      } else if (res && res.error) {
        showToast(res.error, { error: true });
      }
    } else {
      showToast('✓ Subrayado borrado');
    }
  }

  // ---------- Hover Card Helpers ----------
  function cancelHoverSave() {
    if (hoverSaveTimer !== null) {
      clearTimeout(hoverSaveTimer);
      hoverSaveTimer = null;
    }
  }

  function commitHoverEdit() {
    cancelHoverSave();
    if (!hoveredItem || !hoverInputEl) {
      return;
    }
    const nextNote = String(hoverInputEl.value ?? '').trim();
    if (hoveredItem.kind === 'claude') {
      if (nextNote === String(hoveredItem.entry.note ?? '').trim()) {
        return;
      }
      controller.updateQueuedEntryNote(hoveredItem.entry.id, nextNote);
      safeSendMessage({
        type: utils.MSG.UPDATE_QUEUED_QUOTE,
        id: hoveredItem.entry.id,
        note: nextNote
      });
    } else if (hoveredItem.kind === 'notion') {
      updateNotionHighlightNote(hoveredItem.entry.id, nextNote);
    }
  }

  function scheduleHoverSave() {
    cancelHoverSave();
    if (!hoveredItem || !hoverInputEl) {
      return;
    }
    const snapKind = hoveredItem.kind;
    const snapId = hoveredItem.entry.id;
    const rawValue = hoverInputEl.value;
    if (snapKind === 'claude') {
      controller.updateQueuedEntryNote(snapId, rawValue);
      hoverSaveTimer = setTimeout(() => {
        hoverSaveTimer = null;
        safeSendMessage({
          type: utils.MSG.UPDATE_QUEUED_QUOTE,
          id: snapId,
          note: String(rawValue ?? '').trim()
        });
      }, 180);
    } else if (snapKind === 'notion') {
      hoverSaveTimer = setTimeout(() => {
        hoverSaveTimer = null;
        updateNotionHighlightNote(snapId, rawValue);
      }, 450);
    }
  }

  function deleteHoveredItem() {
    if (!hoveredItem) {
      return;
    }
    const { kind, entry } = hoveredItem;
    cancelHoverSave();
    hideHoverCard(true);
    if (kind === 'claude') {
      safeSendMessage({ type: utils.MSG.REMOVE_QUEUED_QUOTE, id: entry.id });
    } else if (kind === 'notion') {
      deleteNotionHighlight(entry.id);
    }
  }

  function sendHoveredClaudeItemNow() {
    if (!hoveredItem || hoveredItem.kind !== 'claude') {
      return;
    }
    cancelHoverSave();
    const entry = hoveredItem.entry;
    const targetProvider = utils.normalizeAiProvider(entry.provider || activeAiProvider);
    const latestNote = hoverInputEl ? String(hoverInputEl.value ?? '').trim() : entry.note;
    hideHoverCard(true);
    safeSendMessage({
      type: utils.MSG.SEND_NOW,
      provider: targetProvider,
      quote: entry.quote,
      note: latestNote,
      removeQueuedId: entry.id,
      sourceInstanceId: instanceId
    });
  }

  function sendHoveredNotionHighlightToClaude() {
    if (!hoveredItem || hoveredItem.kind !== 'notion') {
      return;
    }
    commitHoverEdit();
    const targetProvider = utils.normalizeAiProvider(activeAiProvider);
    const meta = getAiMeta(targetProvider);
    const quote = String(hoveredItem.entry.raw || hoveredItem.entry.text || '').trim();
    const note = hoverInputEl ? String(hoverInputEl.value ?? '').trim() : String(hoveredItem.entry.note ?? '').trim();
    const trimmedForClaude = quote.length > utils.MAX_SELECTION_LENGTH ? `${quote.slice(0, utils.MAX_SELECTION_LENGTH - 1)}…` : quote;
    safeSendMessage(
      {
        type: utils.MSG.ADD_QUEUED_QUOTE,
        provider: targetProvider,
        quote: trimmedForClaude,
        note,
        sourceInstanceId: instanceId
      },
      (resp) => {
        if (resp && resp.ok) {
          hideHoverCard(false);
          showToast(`✓ Añadido al chat de ${meta.name}`);
        }
      }
    );
  }

  function autoResizeHoverInput() {
    if (!hoverInputEl) {
      return;
    }
    hoverInputEl.style.height = 'auto';
    const nextH = Math.min(112, Math.max(22, hoverInputEl.scrollHeight));
    hoverInputEl.style.height = `${nextH}px`;
  }

  function positionHoverCard(ranges) {
    if (!hoverEl || !ranges) {
      return;
    }
    const rect = getTargetRect(ranges);
    if (!rect) {
      return;
    }
    const cardRect = hoverEl.getBoundingClientRect();
    const cardW = cardRect.width || 280;
    const cardH = cardRect.height || 48;
    const margin = 10;

    let left = rect.left + (rect.width - cardW) / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - cardW - margin));

    let top = rect.top - cardH - 10;
    if (top < margin) {
      top = Math.min(window.innerHeight - cardH - margin, rect.bottom + 10);
    }

    hoverEl.style.left = `${Math.round(left)}px`;
    hoverEl.style.top = `${Math.round(top)}px`;
  }

  function isHoverVisible() {
    return Boolean(hoverEl && hoverEl.classList.contains('is-visible'));
  }

  function cancelHoverHide() {
    if (hoverHideTimer !== null) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
  }

  function hideHoverCard(skipCommit) {
    cancelHoverHide();
    if (!skipCommit) {
      commitHoverEdit();
    } else {
      cancelHoverSave();
    }
    hoveredItem = null;
    isPointerOverHover = false;
    isHoverEditing = false;
    if (hoverEl) {
      hoverEl.classList.remove('is-editing');
      hoverEl.classList.remove('is-visible');
    }
  }

  function scheduleHoverHide() {
    if (isHoverEditing || hoverHideTimer !== null) {
      return;
    }
    hoverHideTimer = setTimeout(() => {
      hoverHideTimer = null;
      if (!isPointerOverHover && !isHoverEditing) {
        hideHoverCard(false);
      }
    }, 180);
  }

  function showHoverCard(kind, entry) {
    if (!entry || isCardOpen) {
      return;
    }
    ensurePopupDom();
    cancelHoverHide();

    const rect = getTargetRect(entry.ranges);
    if (!rect) {
      hideHoverCard(true);
      return;
    }

    const switching = !hoveredItem || hoveredItem.kind !== kind || hoveredItem.entry.id !== entry.id;
    if (switching && hoveredItem) {
      commitHoverEdit();
    }

    hoveredItem = { kind, entry };
    hoverEl.setAttribute('data-theme', detectTheme());

    if (kind === 'claude') {
      const entryMeta = getAiMeta(entry.provider || activeAiProvider);
      hoverEl.setAttribute('data-provider', entryMeta.id);
      hoverSendClaudeBtn.hidden = false;
      hoverSendClaudeBtn.title = `Enviar a ${entryMeta.name} ahora`;
      hoverSendClaudeBtn.setAttribute('aria-label', `Enviar a ${entryMeta.name} ahora`);
      hoverFooterEl.hidden = true;
    } else {
      hoverEl.removeAttribute('data-provider');
      hoverSendClaudeBtn.hidden = true;
      hoverFooterEl.hidden = false;
      hoverOpenNotionBtn.hidden = !(entry.blockId && entry.targetId);
      setDotRowActive(hoverColorRowEl, entry.color || 'yellow');
      renderAiProviderUi();
    }

    if (switching || !isHoverEditing) {
      hoverInputEl.value = String(entry.note ?? '');
      autoResizeHoverInput();
    }

    positionHoverCard(entry.ranges);
    hoverEl.classList.add('is-visible');
  }

  // ---------- Selection Bar & Responder Card Helpers ----------
  function positionElementNearRect(el, rect, widthEstimate, heightEstimate) {
    const margin = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.left;
    if (left + widthEstimate > vw - margin) {
      left = Math.max(margin, vw - widthEstimate - margin);
    }
    if (left < margin) {
      left = margin;
    }

    let top = rect.bottom + 8;
    if (top + heightEstimate > vh - margin) {
      top = Math.max(margin, rect.top - heightEstimate - 8);
    }

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  function showCardStatus(message) {
    if (!statusEl) {
      return;
    }
    statusEl.textContent = message;
    statusEl.hidden = false;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      if (statusEl) {
        statusEl.hidden = true;
      }
    }, 2600);
  }

  function hideAllSelectionPopup() {
    isCardOpen = false;
    closePicker();
    if (barEl) {
      barEl.hidden = true;
    }
    if (cardEl) {
      cardEl.hidden = true;
    }
    if (statusEl) {
      statusEl.hidden = true;
    }
  }

  function renderSelectionBar(target) {
    if (!pageEnabled || !target || !target.text) {
      hideAllSelectionPopup();
      return;
    }
    const allowClaude = Boolean(target.allowClaude);
    const allowNotion = !isNotionSite;
    if (!allowClaude && !allowNotion) {
      hideAllSelectionPopup();
      return;
    }

    ensurePopupDom();
    if (isCardOpen) {
      return;
    }
    const rect = getTargetRect(target.ranges);
    if (!rect) {
      hideAllSelectionPopup();
      return;
    }

    barEl.setAttribute('data-theme', detectTheme());
    aiSplitEl.hidden = !allowClaude;
    notionGroupEl.hidden = !allowNotion;
    const sep = notionGroupEl.querySelector('.ncc-sep');
    if (sep) {
      sep.hidden = !allowClaude;
    }
    renderAiProviderUi();
    renderDestLabel();
    cardEl.hidden = true;
    barEl.hidden = false;
    const widthEst = allowNotion ? (allowClaude ? 435 : 245) : 205;
    positionElementNearRect(barEl, rect, widthEst, 40);
  }

  function openCard(mode) {
    if (!currentTarget || !currentTarget.text) {
      return;
    }
    ensurePopupDom();
    const rect = getTargetRect(currentTarget.ranges);
    if (!rect) {
      return;
    }
    cardMode = mode;
    isCardOpen = true;
    closePicker();
    hideHoverCard(false);
    if (mode === 'claude') {
      controller.setPopupOpen(true);
    }

    cardEl.setAttribute('data-theme', detectTheme());
    quotePreviewEl.textContent = currentTarget.text.replace(/\s+/g, ' ').trim();
    noteInputEl.value = '';
    statusEl.hidden = true;

    if (mode === 'claude') {
      const meta = getAiMeta(activeAiProvider);
      cardEl.setAttribute('data-provider', meta.id);
      cardColorRowEl.hidden = true;
      noteInputEl.placeholder = 'Escribe tu pregunta o nota...';
      cardHintEl.textContent = 'Intro añadir · Ctrl+Intro enviar';
      cardAddBtn.hidden = false;
      cardAddBtn.textContent = '+';
      cardAddBtn.title = 'Añadir al chat sin enviar (Intro)';
      cardSendBtn.textContent = '↑';
      cardSendBtn.title = `Enviar a ${meta.name} ahora (Ctrl+Intro)`;
    } else {
      cardEl.removeAttribute('data-provider');
      cardNotionColor = currentDefaultColor || 'yellow';
      cardColorRowEl.hidden = false;
      setDotRowActive(cardColorRowEl, cardNotionColor);
      noteInputEl.placeholder = 'Por qué te importa este fragmento…';
      cardHintEl.textContent = 'Intro guardar en Notion';
      cardAddBtn.hidden = true;
      cardSendBtn.textContent = 'Guardar';
      cardSendBtn.title = 'Guardar subrayado y nota en Notion';
    }

    barEl.hidden = true;
    cardEl.hidden = false;
    positionElementNearRect(cardEl, rect, 345, mode === 'claude' ? 148 : 178);
    requestAnimationFrame(() => noteInputEl.focus());
  }

  function closeCard(keepBar) {
    isCardOpen = false;
    controller.setPopupOpen(false);
    if (cardEl) {
      cardEl.hidden = true;
    }
    if (keepBar && currentTarget) {
      renderSelectionBar(currentTarget);
    } else if (barEl) {
      barEl.hidden = true;
    }
  }

  function submitClaudeQueue() {
    const note = noteInputEl ? noteInputEl.value : '';
    const res = controller.queueCurrentSelection(note);
    if (res) {
      hideAllSelectionPopup();
      try {
        window.getSelection()?.removeAllRanges();
      } catch (_err) {
        // Ignore.
      }
    }
  }

  function submitClaudeSendNow() {
    const note = noteInputEl ? noteInputEl.value : '';
    const capturedTarget = currentTarget;
    if (!capturedTarget || !capturedTarget.text) {
      return;
    }
    const sendProvider = utils.normalizeAiProvider(activeAiProvider);
    const meta = getAiMeta(sendProvider);
    showCardStatus(`Enviando a ${meta.name}…`);

    safeSendMessage(
      {
        type: utils.MSG.SEND_NOW,
        provider: sendProvider,
        quote: capturedTarget.text,
        note: String(note ?? '').trim(),
        sourceInstanceId: instanceId
      },
      (resp) => {
        if (!resp || !resp.ok || !resp.pendingSend) {
          showCardStatus('No se pudo enviar. Inténtalo de nuevo.');
          return;
        }
        const cmdId = resp.pendingSend.commandId;
        setTimeout(() => {
          safeSendMessage({ type: utils.MSG.GET_STATE }, (stateResp) => {
            const stillPending =
              stateResp &&
              stateResp.ok &&
              stateResp.pendingSend &&
              stateResp.pendingSend.commandId === cmdId;
            if (stillPending) {
              safeSendMessage({
                type: utils.MSG.CLAIM_PENDING_SEND,
                commandId: cmdId,
                provider: sendProvider,
                force: true,
                claudeInstanceId: 'web-fallback'
              });
              safeSendMessage(
                {
                  type: utils.MSG.ADD_QUEUED_QUOTE,
                  provider: sendProvider,
                  quote: capturedTarget.text,
                  note: String(note ?? '').trim(),
                  sourceInstanceId: instanceId
                },
                (addResp) => {
                  if (addResp && addResp.ok && addResp.quote) {
                    controller.registerQueuedQuoteRanges(addResp.quote.id, capturedTarget.ranges, null, {
                      quote: capturedTarget.text,
                      note: String(note ?? '').trim(),
                      provider: sendProvider
                    });
                  }
                }
              );
              controller.sendCurrentSelectionNow(note, sendProvider);
              showCardStatus(`Abre ${meta.host}: guardado como chip listo para enviar.`);
              setTimeout(() => hideAllSelectionPopup(), 1600);
            } else {
              controller.sendCurrentSelectionNow(note, sendProvider);
              hideAllSelectionPopup();
              try {
                window.getSelection()?.removeAllRanges();
              } catch (_err) {
                // Ignore.
              }
            }
          });
        }, 550);
      }
    );
  }

  // ---------- AI selection controller ----------
  const controller = createNotionController({
    instanceId,
    hasFocus: () => document.hasFocus(),
    getNativeSelection,
    getMultiBlockSelection,
    applyProviderHighlights,
    publishQueuedQuote(quote, note, ranges, pendingKey, provider) {
      const targetProvider = utils.normalizeAiProvider(provider || activeAiProvider);
      safeSendMessage(
        {
          type: utils.MSG.ADD_QUEUED_QUOTE,
          provider: targetProvider,
          quote,
          note,
          sourceInstanceId: instanceId
        },
        (resp) => {
          if (resp && resp.ok && resp.quote) {
            controller.registerQueuedQuoteRanges(resp.quote.id, ranges, pendingKey, {
              quote,
              note,
              provider: resp.quote.provider || targetProvider
            });
          } else {
            controller.registerQueuedQuoteRanges(null, [], pendingKey);
          }
        }
      );
    },
    publishSendNow() {},
    onPopupTargetChanged(target) {
      if (target) {
        currentTarget = { ...target, allowClaude: true };
        renderSelectionBar(currentTarget);
      } else {
        // Check if there is a >600-char selection valid for Notion on non-Notion sites.
        const rawSel =
          !isNotionSite && pageEnabled && !controller.getState().pointerDown
            ? getNativeSelection()
            : null;
        const trimmed = rawSel ? String(rawSel.text || '').trim() : '';
        if (trimmed.length > utils.MAX_SELECTION_LENGTH) {
          currentTarget = { text: trimmed, ranges: rawSel.ranges, allowClaude: false };
          renderSelectionBar(currentTarget);
        } else {
          currentTarget = null;
          hideAllSelectionPopup();
        }
      }
    }
  });

  // ---------- DOM event listeners ----------
  let selectionTimer = null;
  document.addEventListener(
    'selectionchange',
    () => {
      if (isCardOpen || isHoverEditing || isPickerOpen || controller.getState().pointerDown) {
        return;
      }
      if (selectionTimer !== null) {
        clearTimeout(selectionTimer);
      }
      selectionTimer = setTimeout(() => {
        selectionTimer = null;
        controller.onSelectionChange();
      }, 60);
    },
    false
  );

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (isInsideOwnUi(event.target)) {
        return;
      }
      if (selectionTimer !== null) {
        clearTimeout(selectionTimer);
        selectionTimer = null;
      }
      if (isPickerOpen) {
        closePicker();
      }
      if (isCardOpen) {
        closeCard(false);
      }
      if (hoveredItem) {
        hideHoverCard(false);
      }
      if (currentTarget) {
        currentTarget = null;
        hideAllSelectionPopup();
      }
      controller.onPointerDown();
    },
    true
  );

  window.addEventListener(
    'pointerup',
    (event) => {
      if (isInsideOwnUi(event.target)) {
        return;
      }
      if (selectionTimer !== null) {
        clearTimeout(selectionTimer);
        selectionTimer = null;
      }
      setTimeout(() => controller.onPointerUp(), 0);
    },
    true
  );

  window.addEventListener(
    'pointercancel',
    () => {
      controller.onPointerCancel();
    },
    true
  );

  document.addEventListener(
    'keyup',
    (event) => {
      if (isInsideOwnUi(event.target)) {
        return;
      }
      controller.onKeyUp(event.key);
    },
    true
  );

  window.addEventListener(
    'scroll',
    () => {
      if (currentTarget && !isCardOpen) {
        renderSelectionBar(currentTarget);
      }
      if (hoveredItem) {
        if (isHoverEditing) {
          positionHoverCard(hoveredItem.entry.ranges);
        } else {
          hideHoverCard(false);
        }
      }
    },
    true
  );

  document.addEventListener(
    'mousemove',
    (event) => {
      const hasAnyHoverables =
        controller.getState().queuedCount > 0 ||
        (pageHlController && pageHlController.getSavedList().length > 0);
      if (isCardOpen || !hasAnyHoverables) {
        if (hoveredItem) {
          hideHoverCard(false);
        }
        return;
      }
      if (isHoverEditing) {
        return;
      }
      lastMouseX = event.clientX;
      lastMouseY = event.clientY;
      if (hoverMoveRaf !== null) {
        return;
      }
      hoverMoveRaf = requestAnimationFrame(() => {
        hoverMoveRaf = null;
        if (isCardOpen || isHoverEditing) {
          return;
        }
        const claudeHit = controller.findQueuedEntryAtPoint(lastMouseX, lastMouseY, getRangeClientRects);
        if (claudeHit) {
          if (!hoveredItem || hoveredItem.kind !== 'claude' || hoveredItem.entry.id !== claudeHit.id || !isHoverVisible()) {
            showHoverCard('claude', claudeHit);
          } else {
            cancelHoverHide();
          }
          return;
        }
        const notionHit =
          !isNotionSite && pageHlController
            ? pageHlController.findAtPoint(lastMouseX, lastMouseY, getRangeClientRects)
            : null;
        if (notionHit) {
          if (!hoveredItem || hoveredItem.kind !== 'notion' || hoveredItem.entry.id !== notionHit.id || !isHoverVisible()) {
            showHoverCard('notion', notionHit);
          } else {
            cancelHoverHide();
          }
          return;
        }
        if (!hoveredItem) {
          return;
        }
        const cardRect = isHoverVisible() ? hoverEl.getBoundingClientRect() : null;
        const highlightRect = getTargetRect(hoveredItem.entry.ranges);
        const action = classifyHoverPointer(lastMouseX, lastMouseY, highlightRect, cardRect);
        if (action === 'keep') {
          cancelHoverHide();
        } else if (action === 'grace') {
          scheduleHoverHide();
        } else {
          hideHoverCard(false);
        }
      });
    },
    true
  );

  document.documentElement.addEventListener('mouseleave', () => {
    if (hoveredItem && !isHoverEditing) {
      hideHoverCard(false);
    }
  });

  window.addEventListener('blur', () => {
    if (hoveredItem) {
      hideHoverCard(false);
    }
  });

  // ---------- Settings, State Sync & Popup Commands ----------
  function applySettings(settings) {
    pageEnabled = utils.isEnabledForHost(settings, location.hostname);
    controller.setEnabled(pageEnabled);
    if (!pageEnabled) {
      hideAllSelectionPopup();
      hideHoverCard(false);
      closePageNote();
      if (pageHlController) {
        pageHlController.clearAllVisuals();
      }
    } else {
      loadAndRestorePageHighlights();
    }
  }

  function syncQueuedAndHover(queuedQuotes) {
    const list = queuedQuotes || [];
    controller.syncQueuedQuotes(list);
    if (hoveredItem && hoveredItem.kind === 'claude' && !list.some((q) => q.id === hoveredItem.entry.id)) {
      hideHoverCard(true);
    }
  }

  function scrollToSavedHighlight(id) {
    if (!pageHlController) {
      return false;
    }
    const range = pageHlController.getLiveRange(id);
    if (!range) {
      return false;
    }
    const rect = range.getBoundingClientRect();
    if (rect && (rect.width > 0 || rect.height > 0)) {
      window.scrollTo({
        top: Math.max(0, window.scrollY + rect.top - window.innerHeight / 3),
        behavior: 'smooth'
      });
    }
    if (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined') {
      try {
        CSS.highlights.set('ncc-hl-pulse', new Highlight(range));
        setTimeout(() => CSS.highlights.delete('ncc-hl-pulse'), 1300);
      } catch (_err) {
        // Ignore.
      }
    }
    return true;
  }

  try {
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'session') {
          if (changes[utils.QUEUED_STORAGE_KEY]) {
            syncQueuedAndHover(changes[utils.QUEUED_STORAGE_KEY].newValue || []);
          }
          if (changes[utils.ACTIVE_AI_KEY] && changes[utils.ACTIVE_AI_KEY].newValue) {
            setActiveAiProvider(changes[utils.ACTIVE_AI_KEY].newValue);
          }
        }
        if (areaName === 'local') {
          if (changes[utils.SETTINGS_STORAGE_KEY]) {
            applySettings(changes[utils.SETTINGS_STORAGE_KEY].newValue);
          }
          if (changes[utils.ACTIVE_AI_KEY] && changes[utils.ACTIVE_AI_KEY].newValue) {
            setActiveAiProvider(changes[utils.ACTIVE_AI_KEY].newValue);
          }
          if (changes.notionTarget) {
            currentNotionTarget = changes.notionTarget.newValue || null;
            renderDestLabel();
          }
          if (changes.notionColor) {
            currentDefaultColor = changes.notionColor.newValue || 'yellow';
          }
        }
      });
    }
    if (chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg) {
          return false;
        }
        if (msg.type === utils.MSG.STATE_CHANGED) {
          if ('queuedQuotes' in msg) {
            syncQueuedAndHover(msg.queuedQuotes || []);
          }
          if (msg.activeAiProvider) {
            setActiveAiProvider(msg.activeAiProvider);
          }
          return false;
        }
        if (msg.type === utils.MSG.SETTINGS_CHANGED) {
          applySettings(msg.settings);
          return false;
        }
        if (msg.type === utils.MSG.TRIGGER_SAVE_NOTION) {
          if (!pageEnabled) {
            sendResponse({ ok: false });
            return false;
          }
          const sel = getNativeSelection();
          const target = sel && String(sel.text || '').trim()
            ? { text: String(sel.text).trim(), ranges: sel.ranges, allowClaude: false }
            : currentTarget;
          if (target && target.text) {
            currentTarget = target;
            saveCurrentTargetToNotion('', currentDefaultColor);
            sendResponse({ ok: true });
          } else {
            showToast('Selecciona algo de texto primero', { error: true });
            sendResponse({ ok: false });
          }
          return false;
        }
        if (msg.type === utils.MSG.OPEN_PAGE_NOTE) {
          if (pageEnabled) {
            openPageNote();
          }
          sendResponse({ ok: true });
          return false;
        }
        if (msg.type === utils.MSG.LIST_PAGE_HIGHLIGHTS) {
          restoreMissingNotionHighlights();
          sendResponse({
            ok: true,
            items: pageHlController ? pageHlController.listForPopup() : []
          });
          return false;
        }
        if (msg.type === utils.MSG.SCROLL_TO_HIGHLIGHT) {
          sendResponse({ ok: true, found: scrollToSavedHighlight(msg.id) });
          return false;
        }
        if (msg.type === utils.MSG.DELETE_PAGE_HIGHLIGHT) {
          deleteNotionHighlight(msg.id).then(() => sendResponse({ ok: true }));
          return true;
        }
        return false;
      });
    }
  } catch (_err) {
    // Ignore.
  }

  // ---------- Lightweight restore observer (runs ONLY when saved highlights are missing) ----------
  let restoreTimer = null;
  let lastRestoreAt = 0;
  let lastPageKey = pageUrlKey();

  if (!isNotionSite && pageHlController) {
    const observer = new MutationObserver(() => {
      ensureUiHostConnected();
      if (!pageEnabled) {
        return;
      }
      if (pageUrlKey() !== lastPageKey) {
        lastPageKey = pageUrlKey();
        loadAndRestorePageHighlights();
        return;
      }
      if (pageHlController.getMissingForRestore().length === 0) {
        return;
      }
      clearTimeout(restoreTimer);
      const wait = Math.max(250, 1200 - (Date.now() - lastRestoreAt));
      restoreTimer = setTimeout(() => {
        lastRestoreAt = Date.now();
        restoreMissingNotionHighlights();
      }, wait);
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('popstate', () => {
      if (pageUrlKey() !== lastPageKey) {
        lastPageKey = pageUrlKey();
        loadAndRestorePageHighlights();
      }
    });
  }

  // Initial hydration
  chrome.storage.local
    .get(['notionTarget', 'notionColor', utils.SETTINGS_STORAGE_KEY, utils.ACTIVE_AI_KEY])
    .then((stored) => {
      currentNotionTarget = stored.notionTarget || null;
      currentDefaultColor = stored.notionColor || 'yellow';
      if (stored[utils.ACTIVE_AI_KEY]) {
        setActiveAiProvider(stored[utils.ACTIVE_AI_KEY]);
      }
      applySettings(stored[utils.SETTINGS_STORAGE_KEY]);
      renderDestLabel();
    })
    .catch(() => {});

  safeSendMessage({ type: utils.MSG.GET_STATE }, (resp) => {
    if (resp && resp.ok && resp.activeAiProvider) {
      setActiveAiProvider(resp.activeAiProvider);
    }
  });
  safeSendMessage({ type: utils.MSG.CLEAR_SELECTION });
})();
