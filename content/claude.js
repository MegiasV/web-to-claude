(function () {
  'use strict';

  if (window.__NCC_CLAUDE_LOADED__) {
    return;
  }
  window.__NCC_CLAUDE_LOADED__ = true;

  const utils = globalThis.NotionClaudeUtils;
  const {
    isExcludedActionButton,
    isSendButtonElement,
    insertTextWithStrategies,
    createClaudeController
  } = globalThis.NotionClaudeClaudeController;

  if (!utils || !isSendButtonElement || !createClaudeController) {
    return;
  }

  const claudeInstanceId = `claude-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const HOST_ATTR = 'data-ncc-chip-host';

  let chipHost = null;
  let chipShadow = null;
  let chipTray = null;
  let chipMode = 'inline';
  let rafAnchor = null;
  const seenCommandIds = new Set();

  function safeSendMessage(message, onResponse) {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          return;
        }
        if (typeof onResponse === 'function') {
          onResponse(response);
        }
      });
    } catch (_err) {
      // Extension context may be invalidated after reload.
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findMainEditor() {
    const selectors = [
      'fieldset div.ProseMirror[contenteditable="true"]',
      '[data-testid="chat-input"]',
      'div.ProseMirror[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]'
    ];
    for (const selector of selectors) {
      const candidates = Array.from(document.querySelectorAll(selector)).filter(isVisible);
      if (candidates.length > 0) {
        return candidates[candidates.length - 1];
      }
    }
    return null;
  }

  function describeButton(btn) {
    if (!btn) {
      return null;
    }
    return {
      disabled: Boolean(btn.disabled),
      ariaDisabled: btn.getAttribute('aria-disabled'),
      ariaLabel: btn.getAttribute('aria-label') || btn.getAttribute('title') || '',
      testId: btn.getAttribute('data-testid') || '',
      className: typeof btn.className === 'string' ? btn.className : '',
      type: btn.getAttribute('type') || '',
      textContent: btn.textContent || ''
    };
  }

  function findComposerCard(editor) {
    if (!editor) {
      return null;
    }
    const fieldset = editor.closest('fieldset');
    if (fieldset) {
      return fieldset;
    }
    const form = editor.closest('form');
    if (form) {
      return form;
    }
    let node = editor.parentElement;
    for (let depth = 0; node && depth < 12; depth += 1) {
      const buttons = node.querySelectorAll('button');
      for (const btn of buttons) {
        if (isSendButtonElement(describeButton(btn))) {
          return node;
        }
      }
      node = node.parentElement;
    }
    // Fallback to the rounded composer wrapper around the editor
    node = editor.parentElement;
    for (let depth = 0; node && depth < 8; depth += 1) {
      const style = getComputedStyle(node);
      if (parseFloat(style.borderRadius) >= 12 && node.querySelectorAll('button').length >= 2) {
        return node;
      }
      node = node.parentElement;
    }
    return editor.parentElement;
  }

  function findSendButton(editor, { allowDisabled = false } = {}) {
    if (!editor) {
      return null;
    }

    const roots = [];
    const card = findComposerCard(editor);
    if (card) {
      roots.push(card);
    }
    let node = editor.parentElement;
    for (let depth = 0; node && depth < 14; depth += 1) {
      if (!roots.includes(node)) {
        roots.push(node);
      }
      node = node.parentElement;
    }

    // Pass 1: explicit Send/Enviar/Submit button match.
    for (const root of roots) {
      const buttons = root.querySelectorAll('button');
      for (const btn of buttons) {
        if (chipHost && chipHost.contains(btn)) {
          continue;
        }
        const desc = describeButton(btn);
        if (allowDisabled) {
          desc.disabled = false;
          desc.ariaDisabled = null;
        }
        if (isSendButtonElement(desc) && isVisible(btn)) {
          return btn;
        }
      }
    }

    // Pass 2: structural fallback for Claude's rightmost orange ↑ SVG button inside the composer.
    const editorRect = editor.getBoundingClientRect();
    const searchRoot = card || roots[Math.min(5, roots.length - 1)];
    if (searchRoot) {
      const candidates = Array.from(searchRoot.querySelectorAll('button')).filter((btn) => {
        if (chipHost && chipHost.contains(btn)) {
          return false;
        }
        if (!isVisible(btn)) {
          return false;
        }
        if (!allowDisabled && (btn.disabled || btn.getAttribute('aria-disabled') === 'true')) {
          return false;
        }
        if (!btn.querySelector('svg')) {
          return false;
        }
        const desc = describeButton(btn);
        if (isExcludedActionButton(desc)) {
          return false;
        }
        const rect = btn.getBoundingClientRect();
        return rect.top >= editorRect.top - 40 && rect.width <= 64 && rect.height <= 64;
      });
      if (candidates.length > 0) {
        candidates.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
        return candidates[0];
      }
    }

    return null;
  }

  function findFileInput(editor) {
    if (editor) {
      let node = editor.parentElement;
      for (let depth = 0; node && depth < 14; depth += 1) {
        const input = node.querySelector('input[type="file"]');
        if (input) {
          return input;
        }
        node = node.parentElement;
      }
    }
    return document.querySelector('input[type="file"]');
  }

  function countAttachmentIndicators(scope, filename) {
    if (!scope) {
      return { count: 0, hasFilename: false };
    }
    const text = String(scope.innerText ?? '');
    const stem = String(filename || '').replace(/\.[^.]+$/, '');
    const hasFilename = text.includes(filename) || (stem && text.includes(stem));
    const nodes = scope.querySelectorAll(
      '[data-testid*="file"], [data-testid*="attachment"], button[aria-label*="Remove" i], button[aria-label*="Eliminar" i], button[aria-label*="Quitar" i]'
    );
    return { count: nodes.length, hasFilename };
  }

  async function attachContextFile(content, filename) {
    const editor = findMainEditor();
    if (!editor || typeof File === 'undefined' || typeof DataTransfer === 'undefined') {
      return false;
    }

    const card = findComposerCard(editor) || editor.parentElement;
    const attachScope = (card && card.parentElement) || card || document.body;
    const file = new File([content], filename, { type: 'text/plain' });
    const before = countAttachmentIndicators(attachScope, filename);

    // Tier 1: Claude's native <input type="file"> inside composer.
    const fileInput = findFileInput(editor);
    if (fileInput) {
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('input', { bubbles: true }));
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));

        for (let elapsed = 0; elapsed < 500; elapsed += 50) {
          await sleep(50);
          const after = countAttachmentIndicators(attachScope, filename);
          if (after.hasFilename || after.count > before.count) {
            return true;
          }
          if (elapsed >= 150 && fileInput.value === '' && fileInput.files.length === 0) {
            const afterDelay = countAttachmentIndicators(attachScope, filename);
            if (afterDelay.hasFilename || afterDelay.count > before.count) {
              return true;
            }
          }
        }
      } catch (_err) {
        // Fall through to Tier 2.
      }
    }

    // Tier 2: Synthetic paste with File object on ProseMirror editor.
    try {
      editor.focus();
      const dt = new DataTransfer();
      dt.items.add(file);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      });
      editor.dispatchEvent(pasteEvent);

      for (let elapsed = 0; elapsed < 400; elapsed += 50) {
        await sleep(50);
        const after = countAttachmentIndicators(attachScope, filename);
        if (after.hasFilename || after.count > before.count) {
          return true;
        }
      }
    } catch (_err) {
      // Fall through to inline fallback in controller.
    }

    return false;
  }

  function getEditorText(editor) {
    if (!editor) {
      return '';
    }
    return String(editor.innerText ?? editor.textContent ?? '');
  }

  function positionEditorSelection(editor, replaceAll) {
    editor.focus();
    const sel = window.getSelection();
    if (!sel) {
      return;
    }
    const range = document.createRange();
    if (replaceAll) {
      range.selectNodeContents(editor);
    } else {
      const startNode = editor.firstChild || editor;
      range.setStart(startNode, 0);
      range.collapse(true);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  }

  async function insertTextIntoProseMirror(editor, text, { replaceAll = false } = {}) {
    if (!editor) {
      return false;
    }

    return insertTextWithStrategies(text, {
      getEditorText: () => getEditorText(editor),
      tryExecCommand: (t) => {
        positionEditorSelection(editor, replaceAll);
        if (typeof document.execCommand === 'function') {
          document.execCommand('insertText', false, t);
        }
      },
      tryPaste: (t) => {
        positionEditorSelection(editor, replaceAll);
        const dt = new DataTransfer();
        dt.setData('text/plain', t);
        const pasteEvent = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        });
        editor.dispatchEvent(pasteEvent);
        return pasteEvent;
      },
      tryDomFallback: (t) => {
        if (replaceAll) {
          editor.textContent = '';
        }
        const lines = String(t).replace(/\n\n$/, '').split('\n');
        const frag = document.createDocumentFragment();
        for (const line of lines) {
          const p = document.createElement('p');
          p.textContent = line;
          frag.appendChild(p);
        }
        editor.insertBefore(frag, editor.firstChild);
        editor.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            cancelable: false,
            inputType: 'insertText',
            data: t
          })
        );
      },
      waitTick: () => sleep(60)
    });
  }

  async function prependPrefixToEditor(prefix, expectedHeader) {
    const editor = findMainEditor();
    if (!editor) {
      return false;
    }
    const ok = await insertTextIntoProseMirror(editor, prefix, { replaceAll: false });
    return ok || utils.hasPromptPrefix(getEditorText(editor), expectedHeader || prefix);
  }

  async function setEditorText(text) {
    const editor = findMainEditor();
    if (!editor) {
      return false;
    }
    return insertTextIntoProseMirror(editor, text, { replaceAll: true });
  }

  async function triggerNativeSend() {
    // Poll up to 1800ms until Claude enables its orange ↑ Send button after attachment/text updates.
    for (let elapsed = 0; elapsed < 1800; elapsed += 60) {
      const editor = findMainEditor();
      const sendBtn = findSendButton(editor, { allowDisabled: false });
      if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
        sendBtn.click();
        return true;
      }
      await sleep(60);
    }

    // Last resort: Enter keydown on editor.
    const editor = findMainEditor();
    if (editor) {
      editor.focus();
      editor.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true
        })
      );
    }
    return false;
  }

  function detectTheme() {
    const html = document.documentElement;
    const body = document.body;
    if (
      html.classList.contains('dark') ||
      html.getAttribute('data-theme') === 'dark' ||
      (body && body.getAttribute('data-theme') === 'dark')
    ) {
      return 'dark';
    }
    if (html.classList.contains('light') || html.getAttribute('data-theme') === 'light') {
      return 'light';
    }
    if (body) {
      const bg = getComputedStyle(body).backgroundColor;
      const match = bg && bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (match) {
        const lum = 0.299 * Number(match[1]) + 0.587 * Number(match[2]) + 0.114 * Number(match[3]);
        return lum < 128 ? 'dark' : 'light';
      }
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function ensureChipDom() {
    if (chipHost && chipShadow && chipTray) {
      return;
    }
    chipHost = document.createElement('div');
    chipHost.setAttribute(HOST_ATTR, 'true');
    chipShadow = chipHost.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        display: block;
        box-sizing: border-box;
        width: 100%;
        pointer-events: auto;
      }
      .ncc-tray {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin: 0 0 6px 2px;
        max-width: 100%;
      }
      .ncc-chip {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        max-width: 100%;
        box-sizing: border-box;
        padding: 5px 8px 5px 10px;
        border-radius: 10px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 12.5px;
        line-height: 1.3;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.07);
      }
      .ncc-chip-quote[data-theme="light"] {
        background: #f3f2ee;
        color: #2b2926;
        border: 1px solid rgba(0, 0, 0, 0.1);
      }
      .ncc-chip-quote[data-theme="dark"] {
        background: #31302c;
        color: #ece9e1;
        border: 1px solid rgba(255, 255, 255, 0.14);
      }
      .ncc-chip-passive[data-theme="light"] {
        background: rgba(255, 246, 214, 0.96);
        color: #3d2e05;
        border: 1px solid rgba(217, 155, 16, 0.42);
      }
      .ncc-chip-passive[data-theme="dark"] {
        background: rgba(66, 51, 14, 0.94);
        color: #fde8a8;
        border: 1px solid rgba(255, 200, 61, 0.35);
      }
      .ncc-icon {
        flex: 0 0 auto;
        font-size: 12px;
        opacity: 0.78;
      }
      .ncc-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #e0a100;
        flex: 0 0 auto;
      }
      .ncc-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
        max-width: 320px;
      }
      .ncc-close {
        all: unset;
        cursor: pointer;
        flex: 0 0 auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        border-radius: 5px;
        font-size: 12px;
        opacity: 0.7;
        transition: opacity 100ms ease, background 100ms ease;
      }
      .ncc-close:hover {
        opacity: 1;
        background: rgba(128, 128, 128, 0.22);
      }
      .ncc-close:focus-visible {
        outline: 2px solid #e0a100;
        outline-offset: 1px;
      }
    `;

    chipTray = document.createElement('div');
    chipTray.className = 'ncc-tray';
    chipShadow.appendChild(style);
    chipShadow.appendChild(chipTray);
  }

  function positionFixedChip(card) {
    if (!chipHost || !card) {
      return;
    }
    const rect = card.getBoundingClientRect();
    chipHost.style.position = 'fixed';
    chipHost.style.left = `${Math.max(8, Math.round(rect.left))}px`;
    chipHost.style.bottom = `${Math.max(8, Math.round(window.innerHeight - rect.top + 6))}px`;
    chipHost.style.maxWidth = `${Math.max(180, Math.round(rect.width))}px`;
    chipHost.style.width = 'auto';
  }

  function renderChips(snapshot) {
    const activeSel = snapshot?.activeSelection || null;
    const queued = Array.isArray(snapshot?.queuedQuotes) ? snapshot.queuedQuotes : [];

    if (!activeSel && queued.length === 0) {
      if (chipHost && chipHost.parentNode) {
        chipHost.parentNode.removeChild(chipHost);
      }
      return;
    }

    ensureChipDom();
    const theme = detectTheme();
    chipTray.textContent = '';

    for (const q of queued) {
      const chip = document.createElement('div');
      chip.className = 'ncc-chip ncc-chip-quote';
      chip.setAttribute('data-theme', theme);
      chip.title = q.note ? `«${q.quote}»\n\nNota: ${q.note}` : `«${q.quote}»`;

      const icon = document.createElement('span');
      icon.className = 'ncc-icon';
      icon.textContent = '💬';
      icon.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.className = 'ncc-label';
      label.textContent = utils.buildQueuedChipLabel(q);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ncc-close';
      closeBtn.setAttribute('aria-label', 'Quitar cita');
      closeBtn.title = 'Quitar cita';
      closeBtn.textContent = '✕';
      closeBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        controller.removeQueuedQuote(q.id);
      });

      chip.appendChild(icon);
      chip.appendChild(label);
      chip.appendChild(closeBtn);
      chipTray.appendChild(chip);
    }

    if (activeSel) {
      const chip = document.createElement('div');
      chip.className = 'ncc-chip ncc-chip-passive';
      chip.setAttribute('data-theme', theme);
      chip.title = activeSel.text;

      const dot = document.createElement('span');
      dot.className = 'ncc-dot';
      dot.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.className = 'ncc-label';
      label.textContent = utils.buildChipLabel(activeSel.text);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ncc-close';
      closeBtn.setAttribute('aria-label', 'Quitar selección');
      closeBtn.title = 'Quitar selección';
      closeBtn.textContent = '✕';
      closeBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        controller.dismissSelection();
      });

      chip.appendChild(dot);
      chip.appendChild(label);
      chip.appendChild(closeBtn);
      chipTray.appendChild(chip);
    }

    const editor = findMainEditor();
    const card = findComposerCard(editor);
    if (!card) {
      if (chipHost.parentNode) {
        chipHost.parentNode.removeChild(chipHost);
      }
      return;
    }

    const parent = card.parentElement;
    const parentStyle = parent ? getComputedStyle(parent) : null;
    const isRowFlex =
      parentStyle &&
      parentStyle.display.includes('flex') &&
      (parentStyle.flexDirection === 'row' || parentStyle.flexDirection === 'row-reverse');

    if (parent && !isRowFlex) {
      chipMode = 'inline';
      chipHost.style.position = 'static';
      chipHost.style.left = '';
      chipHost.style.bottom = '';
      chipHost.style.maxWidth = '';
      chipHost.style.width = '100%';
      if (chipHost.nextElementSibling !== card || chipHost.parentElement !== parent) {
        parent.insertBefore(chipHost, card);
      }
    } else {
      chipMode = 'fixed';
      if (chipHost.parentElement !== document.body) {
        document.body.appendChild(chipHost);
      }
      positionFixedChip(card);
    }
  }

  function scheduleReanchor() {
    if (rafAnchor !== null) {
      return;
    }
    rafAnchor = requestAnimationFrame(() => {
      rafAnchor = null;
      const st = controller.getState();
      if (st.activeSelection || st.queuedQuotes.length > 0) {
        renderChips(st);
      }
    });
  }

  const controller = createClaudeController({
    provider: 'claude',
    getEditorText: () => getEditorText(findMainEditor()),
    attachContextFile,
    prependPrefixToEditor,
    setEditorText,
    triggerNativeSend,
    onStateUpdated: (snapshot) => renderChips(snapshot),
    publishClearSelection: (expectedId) => {
      safeSendMessage({
        type: utils.MSG.CLEAR_SELECTION,
        expectedId: expectedId || undefined
      });
    },
    publishRemoveQueuedQuote: (id) => {
      safeSendMessage({
        type: utils.MSG.REMOVE_QUEUED_QUOTE,
        id
      });
    },
    publishClearAllContext: (payload) => {
      safeSendMessage({
        type: utils.MSG.CLEAR_ALL_CONTEXT,
        expectedSelectionId: payload?.expectedSelectionId,
        expectedQuoteIds: payload?.expectedQuoteIds
      });
    }
  });

  function maybeHandlePendingSend(pendingSend) {
    if (!pendingSend || !pendingSend.commandId || seenCommandIds.has(pendingSend.commandId)) {
      return;
    }
    if (pendingSend.provider && utils.normalizeAiProvider(pendingSend.provider) !== 'claude') {
      return;
    }
    if (!findMainEditor()) {
      return;
    }
    seenCommandIds.add(pendingSend.commandId);
    const preferred = pendingSend.preferredInstanceId || pendingSend.preferredClaudeId;
    const isPreferred = !preferred || preferred === claudeInstanceId;
    const delay = isPreferred ? 0 : 180;

    setTimeout(() => {
      safeSendMessage(
        {
          type: utils.MSG.CLAIM_PENDING_SEND,
          commandId: pendingSend.commandId,
          provider: 'claude',
          instanceId: claudeInstanceId,
          claudeInstanceId
        },
        (resp) => {
          if (resp && resp.ok && resp.claimed && resp.pendingSend) {
            controller.executeDirectSend(resp.pendingSend);
          }
        }
      );
    }, delay);
  }

  function registerActiveClaudeTab(activate = true) {
    safeSendMessage({
      type: utils.MSG.REGISTER_AI_TAB,
      provider: 'claude',
      instanceId: claudeInstanceId,
      claudeInstanceId,
      activate
    });
  }

  function hydrateState() {
    safeSendMessage({ type: utils.MSG.GET_STATE }, (resp) => {
      if (resp && resp.ok) {
        controller.syncState(resp);
        if (resp.pendingSend) {
          maybeHandlePendingSend(resp.pendingSend);
        }
      }
    });
  }

  document.addEventListener(
    'keydown',
    (event) => {
      const editor = findMainEditor();
      if (!editor || !editor.contains(event.target)) {
        return;
      }
      controller.handleKeydown(event);
    },
    true
  );

  document.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') {
        return;
      }
      const btn = target.closest('button');
      if (!btn || (chipHost && chipHost.contains(btn))) {
        return;
      }
      const editor = findMainEditor();
      const sendBtn = findSendButton(editor, { allowDisabled: true });
      const desc = describeButton(btn);
      if (sendBtn && btn === sendBtn) {
        // Ensure structural fallback Send button also triggers our send handler.
        desc.type = 'submit';
      }
      const card = findComposerCard(editor);
      if (card && !card.contains(btn) && btn !== sendBtn) {
        return;
      }
      controller.handleSendButtonClick(event, desc);
    },
    true
  );

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      registerActiveClaudeTab();
      hydrateState();
    }
  });

  window.addEventListener('focus', () => {
    registerActiveClaudeTab();
    hydrateState();
  });

  window.addEventListener('resize', () => {
    const st = controller.getState();
    if (chipMode === 'fixed' && (st.activeSelection || st.queuedQuotes.length > 0)) {
      scheduleReanchor();
    }
  });

  window.addEventListener(
    'scroll',
    () => {
      const st = controller.getState();
      if (chipMode === 'fixed' && (st.activeSelection || st.queuedQuotes.length > 0)) {
        scheduleReanchor();
      }
    },
    true
  );

  const observer = new MutationObserver(() => {
    const st = controller.getState();
    if (st.activeSelection || st.queuedQuotes.length > 0) {
      scheduleReanchor();
    }
  });
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  let claudeToastEl = null;
  let claudeToastTimer = null;
  function showClaudeToast(message, isError) {
    if (!claudeToastEl && document.body) {
      claudeToastEl = document.createElement('div');
      claudeToastEl.style.cssText =
        'position:fixed;right:14px;bottom:14px;z-index:2147483645;padding:8px 13px;border-radius:10px;font:500 12.5px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,0.22);transition:opacity 150ms ease;pointer-events:none;';
      document.body.appendChild(claudeToastEl);
    }
    if (!claudeToastEl) {
      return;
    }
    clearTimeout(claudeToastTimer);
    claudeToastEl.textContent = message;
    claudeToastEl.style.background = isError ? '#b9382c' : '#232220';
    claudeToastEl.style.color = '#ffffff';
    claudeToastEl.style.opacity = '1';
    claudeToastTimer = setTimeout(() => {
      if (claudeToastEl) {
        claudeToastEl.style.opacity = '0';
      }
    }, 3000);
  }

  try {
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'session') {
          return;
        }
        const patch = {};
        if (changes[utils.STORAGE_KEY]) {
          patch.selection = changes[utils.STORAGE_KEY].newValue || null;
        }
        if (changes[utils.QUEUED_STORAGE_KEY]) {
          patch.queuedQuotes = Array.isArray(changes[utils.QUEUED_STORAGE_KEY].newValue)
            ? changes[utils.QUEUED_STORAGE_KEY].newValue
            : [];
        }
        if ('selection' in patch || 'queuedQuotes' in patch) {
          controller.syncState(patch);
        }
        if (changes[utils.PENDING_SEND_KEY] && changes[utils.PENDING_SEND_KEY].newValue) {
          maybeHandlePendingSend(changes[utils.PENDING_SEND_KEY].newValue);
        }
      });
    }
    if (chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg) {
          return false;
        }
        if (msg.type === utils.MSG.SELECTION_CHANGED) {
          controller.syncState({ selection: msg.selection || null });
          return false;
        }
        if (msg.type === utils.MSG.STATE_CHANGED) {
          controller.syncState(msg);
          if (msg.pendingSend) {
            maybeHandlePendingSend(msg.pendingSend);
          }
          return false;
        }
        if (msg.type === utils.MSG.TRIGGER_SAVE_NOTION) {
          const sel = window.getSelection();
          const text = sel ? sel.toString().trim() : '';
          if (!text) {
            sendResponse({ ok: false });
            return false;
          }
          safeSendMessage(
            {
              type: utils.MSG.NOTION_SAVE_HIGHLIGHT,
              text,
              url: location.href,
              title: document.title
            },
            (res) => {
              showClaudeToast(
                res && res.ok
                  ? `✓ Guardado en «${res.result.target.title}»`
                  : (res && res.error) || 'No se pudo guardar en Notion',
                !(res && res.ok)
              );
              sendResponse({ ok: Boolean(res && res.ok) });
            }
          );
          return true;
        }
        return false;
      });
    }
  } catch (_err) {
    // Ignore if storage/runtime listeners are unavailable.
  }

  registerActiveClaudeTab(document.visibilityState === 'visible');
  hydrateState();
})();
