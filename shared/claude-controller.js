(function (root) {
  'use strict';

  const utils =
    typeof require === 'function' && typeof module !== 'undefined' && module.exports
      ? require('./selection-utils.js')
      : root.NotionClaudeUtils;

  const EXCLUDED_BUTTON_RE =
    /\b(stop|detener|parar|cancel|cancelar|attach|adjuntar|upload|subir|tool|herramienta|model|modelo|research|investigar|style|estilo|voice|voz|dictat|dictado|mic|microphone|micrófono|microfono|record|grabar|screenshot|captura|add|añadir|agregar|menu|menú|more|más|mas|remove|eliminar|quitar|close|cerrar|search|buscar|think|pensar|extended|extendido|project|proyecto|canvas|imagen|image|video|live|directo)\b/i;

  const SEND_LABEL_RE = /\b(send|enviar|submit|mandar|publicar)\b/i;
  const SEND_TESTID_RE = /send|submit/i;
  const SEND_CLASS_RE = /\bsend-button\b/i;

  function isExcludedActionButton(btnLike) {
    if (!btnLike) {
      return true;
    }
    const ariaLabel = String(btnLike.ariaLabel ?? '');
    const testId = String(btnLike.testId ?? '');
    const textContent = String(btnLike.textContent ?? '').trim();
    if (ariaLabel && EXCLUDED_BUTTON_RE.test(ariaLabel)) {
      return true;
    }
    if (testId && EXCLUDED_BUTTON_RE.test(testId)) {
      return true;
    }
    if (textContent === '+' || textContent === '✕' || textContent === '×') {
      return true;
    }
    return false;
  }

  function isSendButtonElement(btnLike) {
    if (!btnLike || btnLike.disabled || btnLike.ariaDisabled === 'true') {
      return false;
    }
    if (isExcludedActionButton(btnLike)) {
      return false;
    }

    const ariaLabel = String(btnLike.ariaLabel ?? '');
    const testId = String(btnLike.testId ?? '');
    const className = String(btnLike.className ?? '');
    const type = String(btnLike.type ?? '').toLowerCase();

    return (
      SEND_LABEL_RE.test(ariaLabel) ||
      SEND_TESTID_RE.test(testId) ||
      SEND_CLASS_RE.test(className) ||
      type === 'submit'
    );
  }

  function hasAnyContext(state) {
    return Boolean(
      state &&
        (state.activeSelection || (Array.isArray(state.queuedQuotes) && state.queuedQuotes.length > 0))
    );
  }

  function shouldInterceptKeydown(eventLike, editorText, state) {
    if (!eventLike || !state || state.isBusy || !hasAnyContext(state)) {
      return false;
    }
    if (eventLike.key !== 'Enter') {
      return false;
    }
    if (
      eventLike.shiftKey ||
      eventLike.ctrlKey ||
      eventLike.altKey ||
      eventLike.metaKey ||
      eventLike.isComposing
    ) {
      return false;
    }
    const hasEditorText = String(editorText ?? '').trim().length > 0;
    const hasQueued = Array.isArray(state.queuedQuotes) && state.queuedQuotes.length > 0;
    // Passive selection requires a typed question; queued quote chips can be sent directly too.
    return hasEditorText || hasQueued;
  }

  function deriveFallbackMessageFromItems(items) {
    const notes = (items || [])
      .map((item) => String(item?.note ?? '').trim())
      .filter(Boolean);
    if (notes.length === 1) {
      return notes[0];
    }
    if (notes.length > 1) {
      return notes.map((n, i) => `${i + 1}. ${n}`).join('\n');
    }
    return 'Explícame este fragmento seleccionado.';
  }

  async function insertTextWithStrategies(text, deps) {
    const { getEditorText, tryExecCommand, tryPaste, tryDomFallback, waitTick } = deps;
    const target = utils.normalizeForCompare(text);
    if (!target) {
      return true;
    }

    const hasInserted = () => utils.normalizeForCompare(getEditorText()).includes(target);

    // Strategy 1: execCommand('insertText') is synchronous in Chromium ProseMirror and avoids async paste duplication.
    if (typeof tryExecCommand === 'function') {
      try {
        tryExecCommand(text);
      } catch (_err) {
        // Fall through.
      }
      if (hasInserted()) {
        return true;
      }
      if (typeof waitTick === 'function') {
        await waitTick();
      }
      if (hasInserted()) {
        return true;
      }
    }

    // Strategy 2: synthetic paste — wait a tick before deciding whether ProseMirror handled it asynchronously.
    if (typeof tryPaste === 'function') {
      let pasteResult = null;
      try {
        pasteResult = tryPaste(text);
      } catch (_err) {
        pasteResult = null;
      }
      if (hasInserted()) {
        return true;
      }
      if (typeof waitTick === 'function') {
        await waitTick();
      }
      if (hasInserted() || (pasteResult && pasteResult.defaultPrevented)) {
        return true;
      }
    }

    // Strategy 3: DOM <p> + InputEvent fallback only when neither execCommand nor paste accepted the text.
    if (typeof tryDomFallback === 'function') {
      try {
        tryDomFallback(text);
      } catch (_err) {
        return false;
      }
      return hasInserted();
    }

    return false;
  }

  function createClaudeController(deps) {
    const {
      provider = null,
      getEditorText,
      attachContextFile,
      prependPrefixToEditor,
      setEditorText,
      triggerNativeSend,
      onStateUpdated,
      publishClearSelection,
      publishRemoveQueuedQuote,
      publishClearAllContext
    } = deps;
    const scopedProvider = provider ? utils.normalizeAiProvider(provider) : null;

    let activeSelection = null;
    let queuedQuotes = [];
    let isBusy = false;
    let activeTask = Promise.resolve();

    function notifyUi() {
      if (typeof onStateUpdated === 'function') {
        onStateUpdated({
          activeSelection,
          queuedQuotes: [...queuedQuotes]
        });
      }
    }

    function buildStateSignature(sel, quotes) {
      const selId = sel ? sel.id : '';
      const qSig = (quotes || []).map((q) => `${q.id}:${q.note || ''}`).join(',');
      return `${selId}|${qSig}`;
    }

    let lastSignature = buildStateSignature(null, []);

    async function runDelivery({ extraItem = null, explicitMessage = null } = {}) {
      if (isBusy) {
        return;
      }

      const consumedSelection = activeSelection;
      const consumedQuotes = [...queuedQuotes];
      const items = [];

      for (const q of consumedQuotes) {
        items.push({ quote: q.quote, note: q.note });
      }
      if (extraItem && extraItem.quote) {
        items.push({ quote: extraItem.quote, note: extraItem.note || '' });
      } else if (consumedSelection && consumedSelection.text) {
        items.push({ quote: consumedSelection.text, note: '' });
      }

      if (items.length === 0) {
        return;
      }

      isBusy = true;
      try {
        const contextPayload = utils.formatContextPayload(items);
        const currentEditor = String(getEditorText() ?? '').trim();

        // Try native .txt attachment first so the Claude chat bubble stays clean.
        let attached = false;
        if (typeof attachContextFile === 'function') {
          try {
            attached = Boolean(await attachContextFile(contextPayload, utils.ATTACHMENT_FILENAME));
          } catch (_err) {
            attached = false;
          }
        }

        const desiredMessage =
          explicitMessage !== null
            ? String(explicitMessage).trim()
            : currentEditor || deriveFallbackMessageFromItems(items);

        if (attached) {
          if (!currentEditor && desiredMessage && typeof setEditorText === 'function') {
            await setEditorText(desiredMessage);
          }
        } else {
          // Automatic fallback to inline ProseMirror text if attachment did not register.
          const inlinePrefix = `${contextPayload}\n\n`;
          if (!currentEditor && typeof setEditorText === 'function') {
            await setEditorText(`${inlinePrefix}${desiredMessage}`);
          } else if (!utils.hasPromptPrefix(currentEditor, contextPayload)) {
            await prependPrefixToEditor(inlinePrefix, contextPayload);
          }
        }

        // Always clear consumed context before clicking Send so a follow-up Enter is never trapped.
        activeSelection = null;
        queuedQuotes = [];
        lastSignature = buildStateSignature(null, []);
        notifyUi();

        if (typeof publishClearAllContext === 'function') {
          publishClearAllContext({
            expectedSelectionId: consumedSelection ? consumedSelection.id : undefined,
            expectedQuoteIds: consumedQuotes.map((q) => q.id)
          });
        }

        await triggerNativeSend();
      } finally {
        isBusy = false;
      }
    }

    function launchDelivery(opts) {
      const p = runDelivery(opts);
      activeTask = p.catch(() => {});
      return p;
    }

    return {
      syncState(state) {
        if (!state) {
          return;
        }
        const nextSel = 'selection' in state ? state.selection || null : activeSelection;
        const rawQuotes =
          'queuedQuotes' in state && Array.isArray(state.queuedQuotes)
            ? state.queuedQuotes
            : queuedQuotes;
        const nextQuotes =
          scopedProvider && 'queuedQuotes' in state && Array.isArray(state.queuedQuotes)
            ? utils.filterQuotesForProvider(rawQuotes, scopedProvider)
            : rawQuotes;
        const sig = buildStateSignature(nextSel, nextQuotes);
        if (sig === lastSignature) {
          return;
        }
        activeSelection = nextSel;
        queuedQuotes = nextQuotes;
        lastSignature = sig;
        notifyUi();
      },

      dismissSelection() {
        if (!activeSelection) {
          return;
        }
        const id = activeSelection.id;
        activeSelection = null;
        lastSignature = buildStateSignature(activeSelection, queuedQuotes);
        notifyUi();
        if (typeof publishClearSelection === 'function') {
          publishClearSelection(id);
        }
      },

      removeQueuedQuote(id) {
        const beforeLen = queuedQuotes.length;
        queuedQuotes = queuedQuotes.filter((q) => q.id !== id);
        if (queuedQuotes.length === beforeLen) {
          return;
        }
        lastSignature = buildStateSignature(activeSelection, queuedQuotes);
        notifyUi();
        if (typeof publishRemoveQueuedQuote === 'function') {
          publishRemoveQueuedQuote(id);
        }
      },

      handleKeydown(eventLike) {
        if (
          !shouldInterceptKeydown(eventLike, getEditorText(), {
            activeSelection,
            queuedQuotes,
            isBusy
          })
        ) {
          return false;
        }
        eventLike.preventDefault();
        eventLike.stopImmediatePropagation();
        launchDelivery();
        return true;
      },

      handleSendButtonClick(eventLike, btnLike) {
        if (isBusy || !hasAnyContext({ activeSelection, queuedQuotes })) {
          return false;
        }
        if (!isSendButtonElement(btnLike)) {
          return false;
        }
        const hasEditorText = String(getEditorText() ?? '').trim().length > 0;
        const hasQueued = queuedQuotes.length > 0;
        if (!hasEditorText && !hasQueued) {
          return false;
        }
        eventLike.preventDefault();
        eventLike.stopImmediatePropagation();
        launchDelivery();
        return true;
      },

      executeDirectSend(pendingSend) {
        if (!pendingSend || !pendingSend.quote) {
          return Promise.resolve();
        }
        const noteText = String(pendingSend.note ?? '').trim();
        const explicitMessage = noteText || 'Explícame este fragmento seleccionado.';
        return launchDelivery({
          extraItem: { quote: pendingSend.quote, note: noteText },
          explicitMessage
        });
      },

      whenIdle() {
        return activeTask;
      },

      getState() {
        return {
          activeSelection,
          queuedQuotes: [...queuedQuotes],
          isBusy
        };
      }
    };
  }

  const api = {
    isExcludedActionButton,
    isSendButtonElement,
    shouldInterceptKeydown,
    insertTextWithStrategies,
    createClaudeController
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.NotionClaudeClaudeController = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
