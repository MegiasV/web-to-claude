(function (root) {
  'use strict';

  function compactId(id) {
    return id ? String(id).replace(/-/g, '').toLowerCase() : '';
  }

  function normalizeSearchText(str) {
    return String(str ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function resolveParentPaths(rawPages, extraContainers = []) {
    const byId = new Map();
    for (const c of extraContainers || []) {
      const cid = compactId(c && c.id);
      if (cid) {
        byId.set(cid, {
          title: String(c.title || '').trim(),
          parentId: compactId(c.parentId)
        });
      }
    }
    for (const p of rawPages || []) {
      const pid = compactId(p && p.id);
      if (pid) {
        byId.set(pid, {
          title: String(p.title || '').trim(),
          parentId: compactId(p.parentId)
        });
      }
    }

    return (rawPages || []).map((page) => {
      const selfId = compactId(page.id);
      const visited = new Set([selfId]);
      const parts = [];
      let cur = compactId(page.parentId);

      while (cur && !visited.has(cur) && parts.length < 2) {
        visited.add(cur);
        const parentNode = byId.get(cur);
        if (!parentNode) {
          break;
        }
        if (parentNode.title) {
          parts.unshift(parentNode.title);
        }
        cur = parentNode.parentId;
      }

      return {
        ...page,
        parentPath: parts.join(' › ')
      };
    });
  }

  function recordRecentPage(recentIds, pageId, max = 5) {
    const clean = String(pageId ?? '').trim();
    if (!clean) {
      return Array.isArray(recentIds) ? [...recentIds] : [];
    }
    const filtered = (Array.isArray(recentIds) ? recentIds : []).filter((id) => id !== clean);
    return [clean, ...filtered].slice(0, max);
  }

  function togglePinnedPage(pinnedIds, pageId) {
    const clean = String(pageId ?? '').trim();
    const list = Array.isArray(pinnedIds) ? [...pinnedIds] : [];
    if (!clean) {
      return list;
    }
    return list.includes(clean) ? list.filter((id) => id !== clean) : [...list, clean];
  }

  function compareAlpha(a, b) {
    return String(a.title || '').localeCompare(String(b.title || ''), 'es', {
      sensitivity: 'base',
      numeric: true
    });
  }

  function compareEditedDesc(a, b) {
    return String(b.lastEditedTime || '').localeCompare(String(a.lastEditedTime || ''));
  }

  function scoreSearchMatch(page, tokens, pinnedSet) {
    const titleNorm = normalizeSearchText(page.title);
    const parentNorm = normalizeSearchText(page.parentPath);
    const combined = parentNorm ? `${titleNorm} ${parentNorm}` : titleNorm;

    for (const tok of tokens) {
      if (!combined.includes(tok)) {
        return -1;
      }
    }

    let score = 0;
    const joined = tokens.join(' ');
    if (titleNorm === joined) {
      score += 100;
    } else if (titleNorm.startsWith(joined)) {
      score += 60;
    } else if (tokens.every((t) => titleNorm.includes(t))) {
      score += 30;
    } else {
      score += 10;
    }

    if (pinnedSet.has(page.id)) {
      score += 5;
    }
    return score;
  }

  function buildPickerSections({ pages = [], pinnedIds = [], recentIds = [], query = '', sortMode = 'alpha' }) {
    const list = Array.isArray(pages) ? pages : [];
    const pinnedSet = new Set(Array.isArray(pinnedIds) ? pinnedIds : []);
    const byId = new Map(list.map((p) => [p.id, p]));
    const cleanQuery = normalizeSearchText(query);

    if (cleanQuery) {
      const tokens = cleanQuery.split(/\s+/).filter(Boolean);
      const scored = [];
      for (const page of list) {
        const s = scoreSearchMatch(page, tokens, pinnedSet);
        if (s >= 0) {
          scored.push({ page, score: s });
        }
      }
      scored.sort((a, b) => {
        if (b.score !== a.score) {
          return b.score - a.score;
        }
        return sortMode === 'edited' ? compareEditedDesc(a.page, b.page) : compareAlpha(a.page, b.page);
      });
      const items = scored.map((entry) => entry.page);
      const sections = items.length ? [{ id: 'results', label: `Resultados (${items.length})`, items }] : [];
      return { sections, flatItems: items };
    }

    const used = new Set();
    const sections = [];

    const pinnedItems = [];
    for (const id of pinnedIds || []) {
      const p = byId.get(id);
      if (p && !used.has(p.id)) {
        used.add(p.id);
        pinnedItems.push(p);
      }
    }
    if (pinnedItems.length > 0) {
      sections.push({ id: 'pinned', label: 'Fijadas', items: pinnedItems });
    }

    const recentItems = [];
    for (const id of recentIds || []) {
      const p = byId.get(id);
      if (p && !used.has(p.id)) {
        used.add(p.id);
        recentItems.push(p);
      }
    }
    if (recentItems.length > 0) {
      sections.push({ id: 'recent', label: 'Recientes', items: recentItems });
    }

    const rest = list.filter((p) => !used.has(p.id));
    rest.sort(sortMode === 'edited' ? compareEditedDesc : compareAlpha);
    if (rest.length > 0) {
      sections.push({
        id: 'all',
        label: sortMode === 'edited' ? 'Todas (editadas)' : 'Todas (A–Z)',
        items: rest
      });
    }

    const flatItems = sections.flatMap((s) => s.items);
    return { sections, flatItems };
  }

  const api = {
    compactId,
    normalizeSearchText,
    resolveParentPaths,
    recordRecentPage,
    togglePinnedPage,
    buildPickerSections
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.NotionClaudePagePicker = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
