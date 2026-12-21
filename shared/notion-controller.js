(function (root) {
  'use strict';

  const utils =
    typeof require === 'function' && typeof module !== 'undefined' && module.exports
      ? require('./selection-utils.js')
      : root.NotionClaudeUtils;

  function createNotionController(deps) {
    const {
      hasFocus,
      getNativeSelection,
      getMultiBlockSelection,
      applyHighlight,
      clearHighlight,
      applyProviderHighlights,
      publishQueuedQuote,
      publishSendNow,
      onPopupTargetChanged
    } = deps;

    let enabled = true;
    let activeProvider = utils.DEFAULT_AI_PROVIDER;
    let pointerDown = false;
    let isPopupOpen = false;
    let activeText = null;
    let candidateRanges = [];
    let hasHighlight = false;
    const queuedEntriesById = new Map();
    const pendingQueuedRanges = new Map();

    function notifyPopupTarget(target) {
      if (typeof onPopupTargetChanged === 'function') {
        onPopupTargetChanged(target);
      }
    }

    function syncHighlights() {
      const byProvider = { claude: [], gemini: [] };
      const pushRanges = (ranges, provider) => {
        const key = utils.normalizeAiProvider(provider);
        for (const r of ranges || []) {
          byProvider[key].push(r);
        }
      };

      for (const entry of queuedEntriesById.values()) {
        pushRanges(entry.ranges, entry.provider);
      }
      for (const pending of pendingQueuedRanges.values()) {
        pushRanges(pending.ranges, pending.provider);
      }
      // Only highlight the current selection once the user explicitly clicked "Preguntar a Claude/Gemini".
      if (isPopupOpen) {
        pushRanges(candidateRanges, activeProvider);
      }

      const allRanges = [...byProvider.claude, ...byProvider.gemini];
      if (typeof applyProviderHighlights === 'function') {
        applyProviderHighlights(byProvider);
        hasHighlight = allRanges.length > 0;
        return;
      }

      if (allRanges.length > 0) {
        if (typeof applyHighlight === 'function') {
          applyHighlight(allRanges);
        }
        hasHighlight = true;
      } else if (hasHighlight) {
        if (typeof clearHighlight === 'function') {
          clearHighlight();
        }
        hasHighlight = false;
      }
    }

    function clearCandidate() {
      activeText = null;
      candidateRanges = [];
      isPopupOpen = false;
      notifyPopupTarget(null);
      syncHighlights();
    }

    function applyCandidate(candidate) {
      if (!enabled) {
        clearCandidate();
        return { handled: true, status: 'disabled' };
      }
      if (!candidate) {
        return { handled: false, status: 'empty' };
      }
      const classified = utils.classifySelectionText(candidate.text);
      if (classified.status === 'valid') {
        const ranges = Array.isArray(candidate.ranges) ? candidate.ranges : [];
        activeText = classified.text;
        candidateRanges = ranges;
        notifyPopupTarget({ text: classified.text, ranges });
        return { handled: true, status: 'valid' };
      }
      if (classified.status === 'too-long') {
        clearCandidate();
        return { handled: true, status: 'too-long' };
      }
      return { handled: false, status: 'empty' };
    }

    function evaluateCurrentSelection() {
      if (isPopupOpen) {
        return;
      }

      const nativeResult = applyCandidate(getNativeSelection());
      if (nativeResult.handled) {
        return;
      }

      const multiResult = applyCandidate(getMultiBlockSelection());
      if (multiResult.handled) {
        return;
      }

      if (hasFocus() && !pointerDown) {
        clearCandidate();
      }
    }

    return {
      onPointerDown() {
        pointerDown = true;
        if (!isPopupOpen && (activeText !== null || candidateRanges.length > 0)) {
          clearCandidate();
        }
      },

      onPointerCancel() {
        pointerDown = false;
      },

      onPointerUp() {
        pointerDown = false;
        evaluateCurrentSelection();
      },

      onKeyUp(key) {
        if (key === 'Escape') {
          clearCandidate();
          return;
        }
        if (pointerDown) {
          return;
        }
        evaluateCurrentSelection();
      },

      onSelectionChange() {
        if (isPopupOpen || pointerDown) {
          return;
        }
        const nativeResult = applyCandidate(getNativeSelection());
        if (nativeResult.handled) {
          return;
        }
        if (!hasFocus()) {
          return;
        }
        const multiResult = applyCandidate(getMultiBlockSelection());
        if (!multiResult.handled) {
          clearCandidate();
        }
      },

      setEnabled(nextEnabled) {
        enabled = Boolean(nextEnabled);
        if (!enabled) {
          clearCandidate();
        }
      },

      setActiveProvider(nextProvider) {
        const normalized = utils.normalizeAiProvider(nextProvider);
        if (normalized === activeProvider) {
          return;
        }
        activeProvider = normalized;
        if (isPopupOpen) {
          syncHighlights();
        }
      },

      setPopupOpen(open) {
        isPopupOpen = Boolean(open) && enabled;
        syncHighlights();
      },

      queueCurrentSelection(note, providerOverride) {
        if (!activeText || typeof publishQueuedQuote !== 'function') {
          return null;
        }
        const quote = activeText;
        const trimmedNote = String(note ?? '').trim();
        const provider = utils.normalizeAiProvider(providerOverride || activeProvider);
        const ranges = [...candidateRanges];
        const pendingKey = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        if (ranges.length > 0) {
          pendingQueuedRanges.set(pendingKey, { ranges, provider });
        }
        isPopupOpen = false;
        activeText = null;
        candidateRanges = [];
        notifyPopupTarget(null);
        publishQueuedQuote(quote, trimmedNote, ranges, pendingKey, provider);
        syncHighlights();
        return { quote, note: trimmedNote, ranges, pendingKey, provider };
      },

      registerQueuedQuoteRanges(id, ranges, pendingKey, meta) {
        if (pendingKey) {
          pendingQueuedRanges.delete(pendingKey);
        } else {
          pendingQueuedRanges.clear();
        }
        if (!id || !Array.isArray(ranges) || ranges.length === 0) {
          syncHighlights();
          return;
        }
        queuedEntriesById.set(id, {
          id,
          quote: String(meta?.quote ?? ''),
          note: String(meta?.note ?? ''),
          provider: utils.normalizeAiProvider(meta?.provider || activeProvider),
          ranges
        });
        syncHighlights();
      },

      sendCurrentSelectionNow(note, providerOverride) {
        if (!activeText || typeof publishSendNow !== 'function') {
          return null;
        }
        const quote = activeText;
        const provider = utils.normalizeAiProvider(providerOverride || activeProvider);
        const ranges = [...candidateRanges];
        isPopupOpen = false;
        activeText = null;
        candidateRanges = [];
        notifyPopupTarget(null);
        syncHighlights();
        publishSendNow(quote, String(note ?? '').trim(), ranges, provider);
        return { quote, ranges, provider };
      },

      syncQueuedQuotes(queuedQuotes) {
        const byId = new Map((queuedQuotes || []).map((q) => [q.id, q]));
        let changed = false;
        for (const [id, entry] of Array.from(queuedEntriesById.entries())) {
          if (!byId.has(id)) {
            queuedEntriesById.delete(id);
            changed = true;
          } else {
            const fresh = byId.get(id);
            entry.quote = String(fresh.quote ?? entry.quote);
            entry.note = String(fresh.note ?? entry.note);
            const nextProv = utils.normalizeAiProvider(fresh.provider || entry.provider);
            if (nextProv !== entry.provider) {
              entry.provider = nextProv;
              changed = true;
            }
          }
        }
        if (changed) {
          syncHighlights();
        }
      },

      updateQueuedEntryNote(id, note) {
        const entry = queuedEntriesById.get(id);
        if (!entry) {
          return false;
        }
        entry.note = String(note ?? '').trim();
        return true;
      },

      findQueuedEntryAtPoint(x, y, getRectsFn) {
        if (typeof getRectsFn !== 'function' || queuedEntriesById.size === 0) {
          return null;
        }
        const padY = 2;
        for (const entry of queuedEntriesById.values()) {
          for (const range of entry.ranges) {
            const rects = getRectsFn(range) || [];
            for (const r of rects) {
              if (
                r &&
                x >= r.left &&
                x <= r.right &&
                y >= r.top - padY &&
                y <= r.bottom + padY
              ) {
                return entry;
              }
            }
          }
        }
        return null;
      },

      getState() {
        return {
          enabled,
          activeProvider,
          pointerDown,
          activeText,
          hasHighlight,
          isPopupOpen,
          queuedCount: queuedEntriesById.size
        };
      }
    };
  }

  function classifyHoverPointer(x, y, highlightRect, cardRect) {
    if (cardRect && x >= cardRect.left && x <= cardRect.right && y >= cardRect.top && y <= cardRect.bottom) {
      return 'keep';
    }
    if (highlightRect && cardRect) {
      const bridgeLeft = Math.min(highlightRect.left, cardRect.left);
      const bridgeRight = Math.max(highlightRect.right, cardRect.right);
      const cardAbove = cardRect.bottom <= highlightRect.top;
      const bridgeTop = cardAbove ? cardRect.bottom : highlightRect.bottom;
      const bridgeBottom = cardAbove ? highlightRect.top : cardRect.top;
      if (x >= bridgeLeft && x <= bridgeRight && y >= bridgeTop && y <= bridgeBottom) {
        return 'grace';
      }
    }
    return 'hide';
  }

  const api = { createNotionController, classifyHoverPointer };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.NotionClaudeNotionController = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
