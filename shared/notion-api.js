(function (root) {
  'use strict';

  const pickerUtils =
    typeof require === 'function' && typeof module !== 'undefined' && module.exports
      ? require('./page-picker.js')
      : root.NotionClaudePagePicker;

  const NOTION_VERSION = '2022-06-28';
  const MAX_TEXT = 2000;

  function chunkText(text, size = MAX_TEXT) {
    const str = String(text ?? '');
    const parts = [];
    for (let i = 0; i < str.length; i += size) {
      parts.push(str.slice(i, i + size));
    }
    return parts.length ? parts : [''];
  }

  function extractPageTitle(page) {
    const prop = Object.values(page?.properties || {}).find((p) => p && p.type === 'title');
    return prop?.title?.map((t) => t.plain_text).join('') || 'Sin título';
  }

  function extractDatabaseTitle(db) {
    return (db?.title || []).map((t) => t.plain_text).join('').trim() || '';
  }

  function extractParentId(obj) {
    const parent = obj?.parent;
    if (!parent) {
      return null;
    }
    return parent.page_id || parent.database_id || parent.data_source_id || null;
  }

  function extractPageIcon(page) {
    return page?.icon?.type === 'emoji' ? page.icon.emoji : '📄';
  }

  function buildQuoteRichText(text, color) {
    const annotations = color && color !== 'default' ? { color: `${color}_background` } : {};
    return chunkText(text).map((c) => ({
      type: 'text',
      text: { content: c },
      annotations
    }));
  }

  function buildPlainRichText(text) {
    return chunkText(text).map((c) => ({
      type: 'text',
      text: { content: c }
    }));
  }

  function buildNoteBlock(note) {
    return {
      object: 'block',
      type: 'paragraph',
      paragraph: { rich_text: buildPlainRichText(note) }
    };
  }

  function buildHighlightBlock({ text, color, note }) {
    const paragraph = { rich_text: buildQuoteRichText(text, color) };
    const cleanNote = String(note ?? '').trim();
    if (cleanNote) {
      paragraph.children = [buildNoteBlock(cleanNote)];
    }
    return { object: 'block', type: 'paragraph', paragraph };
  }

  function buildPageNoteBlock(note) {
    return buildNoteBlock(String(note ?? '').trim());
  }

  function buildSourceBlock(title, url) {
    const cleanUrl = String(url ?? '');
    const text = { content: String(title || cleanUrl || 'Web') };
    if (/^https?:\/\//.test(cleanUrl)) {
      text.link = { url: cleanUrl };
    }
    return {
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [{ type: 'text', text: { content: '— ' } }, { type: 'text', text }]
      }
    };
  }

  function sameId(a, b) {
    return Boolean(a && b && String(a).replace(/-/g, '') === String(b).replace(/-/g, ''));
  }

  function ignoreGone(err) {
    if (err && err.status !== 404 && err.status !== 400) {
      throw err;
    }
  }

  function createNotionApiClient({ fetchFn, storageLocal }) {
    const doFetch = fetchFn || ((...args) => fetch(...args));

    async function request(path, method = 'GET', body) {
      const stored = (await storageLocal.get(['notionToken'])) || {};
      const token = stored.notionToken;
      if (!token) {
        throw new Error('Falta el token de Notion. Configúralo en el icono de la extensión (Ajustes).');
      }

      const res = await doFetch(`https://api.notion.com/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Notion-Version': NOTION_VERSION,
          'Content-Type': 'application/json'
        },
        body: body ? JSON.stringify(body) : undefined
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.message || `Error ${res.status} de Notion`);
        err.status = res.status;
        throw err;
      }
      return data;
    }

    async function appendBlocks(parentId, children, after) {
      const body = after ? { children, after } : { children };
      const data = await request(`/blocks/${parentId}/children`, 'PATCH', body);
      return data.results || [];
    }

    async function isLiveChild(blockId, pageId) {
      if (!blockId) {
        return false;
      }
      const block = await request(`/blocks/${blockId}`).catch(() => null);
      if (!block || block.archived || block.in_trash) {
        return false;
      }
      return sameId(block.parent?.page_id || block.parent?.block_id, pageId);
    }

    async function saveEntry(msg, makeBlock) {
      const stored = (await storageLocal.get(['notionTarget', 'notionColor', 'notionSections'])) || {};
      const target = stored.notionTarget;
      const sections = stored.notionSections || {};
      const color = msg.color || stored.notionColor || 'yellow';

      if (!target || !target.id) {
        throw new Error('Elige una página destino de Notion desde el icono de la extensión.');
      }

      const sec = sections[target.id];
      const after = (await isLiveChild(sec?.tailId, target.id)) ? sec.tailId : undefined;
      const [main, link] = await appendBlocks(
        target.id,
        [makeBlock(color), buildSourceBlock(msg.title, msg.url)],
        after
      );
      sections[target.id] = { ...sec, tailId: link.id };
      const storedRecents = (await storageLocal.get(['notionRecentIds'])) || {};
      const nextRecents = pickerUtils
        ? pickerUtils.recordRecentPage(storedRecents.notionRecentIds, target.id, 5)
        : [target.id];
      await storageLocal.set({ notionSections: sections, notionRecentIds: nextRecents });

      return {
        target,
        color,
        blockId: main.id,
        linkId: link.id
      };
    }

    let saveQueue = Promise.resolve();
    function enqueue(fn, arg) {
      const run = saveQueue.then(() => fn(arg));
      saveQueue = run.catch(() => {});
      return run;
    }

    return {
      async searchPages(query = '') {
        const cleanQuery = String(query || '').trim();
        const body = {
          query: cleanQuery,
          sort: { direction: 'descending', timestamp: 'last_edited_time' },
          page_size: 100
        };
        if (cleanQuery) {
          body.filter = { property: 'object', value: 'page' };
        }
        const data = await request('/search', 'POST', body);
        const results = data.results || [];
        const rawPages = [];
        const containers = [];

        for (const item of results) {
          if (!item) {
            continue;
          }
          if (item.object === 'database') {
            containers.push({
              id: item.id,
              title: extractDatabaseTitle(item),
              parentId: extractParentId(item)
            });
          } else if (item.object === 'page' || !item.object) {
            rawPages.push({
              id: item.id,
              title: extractPageTitle(item),
              icon: extractPageIcon(item),
              parentId: extractParentId(item),
              lastEditedTime: item.last_edited_time || ''
            });
          }
        }

        const enriched = pickerUtils
          ? pickerUtils.resolveParentPaths(rawPages, containers)
          : rawPages.map((p) => ({ ...p, parentPath: '' }));

        if (!cleanQuery) {
          await storageLocal
            .set({
              notionPagesCache: {
                fetchedAt: Date.now(),
                pages: enriched
              }
            })
            .catch(() => {});
        }

        return enriched;
      },

      saveHighlight(msg) {
        return enqueue((m) => saveEntry(m, (color) => buildHighlightBlock({ ...m, color })), msg);
      },

      savePageNote(msg) {
        const clean = String(msg?.note ?? '').trim();
        if (!clean) {
          return Promise.reject(new Error('La nota está vacía.'));
        }
        return enqueue((m) => saveEntry(m, () => buildPageNoteBlock(m.note)), { ...msg, note: clean });
      },

      async updateColor(msg) {
        if (!msg?.blockId) {
          return;
        }
        const block = await request(`/blocks/${msg.blockId}`).catch(() => null);
        if (!block || block.archived || block.in_trash) {
          return;
        }
        const rich_text = buildQuoteRichText(msg.text, msg.color);
        await request(`/blocks/${msg.blockId}`, 'PATCH', { [block.type]: { rich_text } }).catch(ignoreGone);
      },

      async updateNote(msg) {
        if (!msg?.blockId) {
          return;
        }
        const kids = await request(`/blocks/${msg.blockId}/children`).catch(() => null);
        if (!kids) {
          return;
        }
        for (const kid of kids.results || []) {
          await request(`/blocks/${kid.id}`, 'DELETE').catch(ignoreGone);
        }
        const cleanNote = String(msg.note ?? '').trim();
        if (cleanNote) {
          await appendBlocks(msg.blockId, [buildNoteBlock(cleanNote)]);
        }
      },

      async deleteHighlight(msg) {
        for (const id of [msg?.blockId, msg?.linkId].filter(Boolean)) {
          await request(`/blocks/${id}`, 'DELETE').catch(ignoreGone);
        }
      }
    };
  }

  const api = {
    NOTION_VERSION,
    MAX_TEXT,
    chunkText,
    extractPageTitle,
    extractPageIcon,
    buildHighlightBlock,
    buildPageNoteBlock,
    buildSourceBlock,
    createNotionApiClient
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.NotionClaudeNotionApi = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
