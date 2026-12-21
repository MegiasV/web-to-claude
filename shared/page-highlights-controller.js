(function (root) {
  'use strict';

  function createPageHighlightsController(deps) {
    const { applyColorHighlights, isRangeConnected } = deps;

    let saved = [];
    const liveRanges = new Map();

    function connectedCheck(r) {
      if (!r) {
        return false;
      }
      return typeof isRangeConnected === 'function' ? Boolean(isRangeConnected(r)) : true;
    }

    function syncVisuals() {
      const byColor = {};
      for (const h of saved) {
        const r = liveRanges.get(h.id);
        if (!connectedCheck(r)) {
          liveRanges.delete(h.id);
          continue;
        }
        const color = h.color || 'yellow';
        if (!byColor[color]) {
          byColor[color] = [];
        }
        byColor[color].push(r);
      }
      applyColorHighlights(byColor);
    }

    return {
      setSavedList(list) {
        saved = Array.isArray(list) ? list.map((item) => ({ ...item })) : [];
        const validIds = new Set(saved.map((h) => h.id));
        for (const id of Array.from(liveRanges.keys())) {
          if (!validIds.has(id)) {
            liveRanges.delete(id);
          }
        }
        syncVisuals();
      },

      addHighlight(item, range) {
        saved = [...saved.filter((h) => h.id !== item.id), { ...item }];
        if (range) {
          liveRanges.set(item.id, range);
        }
        syncVisuals();
      },

      updateHighlight(id, patch) {
        let found = false;
        saved = saved.map((h) => {
          if (h.id !== id) {
            return h;
          }
          found = true;
          return { ...h, ...patch };
        });
        if (found) {
          syncVisuals();
        }
        return found;
      },

      removeHighlight(id) {
        const before = saved.length;
        saved = saved.filter((h) => h.id !== id);
        liveRanges.delete(id);
        if (saved.length !== before) {
          syncVisuals();
          return true;
        }
        return false;
      },

      getMissingForRestore() {
        return saved.filter((h) => !connectedCheck(liveRanges.get(h.id)));
      },

      applyRestoredRanges(rangeMap) {
        if (rangeMap) {
          for (const [id, range] of rangeMap.entries()) {
            if (range) {
              liveRanges.set(id, range);
            }
          }
        }
        syncVisuals();
      },

      findById(id) {
        return saved.find((h) => h.id === id) || null;
      },

      getLiveRange(id) {
        const r = liveRanges.get(id);
        return connectedCheck(r) ? r : null;
      },

      findAtPoint(x, y, getRectsFn) {
        if (typeof getRectsFn !== 'function' || saved.length === 0) {
          return null;
        }
        const padY = 2;
        for (const h of saved) {
          const range = liveRanges.get(h.id);
          if (!connectedCheck(range)) {
            continue;
          }
          const rects = getRectsFn(range) || [];
          for (const r of rects) {
            if (r && x >= r.left && x <= r.right && y >= r.top - padY && y <= r.bottom + padY) {
              return { ...h, range, ranges: [range] };
            }
          }
        }
        return null;
      },

      listForPopup() {
        return saved.map((h) => ({
          id: h.id,
          text: h.raw || h.text || '',
          note: h.note || '',
          color: h.color || 'yellow',
          blockId: h.blockId || '',
          targetId: h.targetId || '',
          found: connectedCheck(liveRanges.get(h.id))
        }));
      },

      clearAllVisuals() {
        liveRanges.clear();
        applyColorHighlights({});
      },

      getSavedList() {
        return saved.map((h) => ({ ...h }));
      }
    };
  }

  const api = { createPageHighlightsController };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.NotionClaudePageHighlightsController = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
