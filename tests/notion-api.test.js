'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  chunkText,
  extractPageTitle,
  extractPageIcon,
  buildHighlightBlock,
  buildSourceBlock,
  createNotionApiClient
} = require('../shared/notion-api.js');

test('chunkText splits long text into <= 2000 char segments and block builders match Notion schema', () => {
  const longText = 'x'.repeat(4500);
  const parts = chunkText(longText, 2000);
  assert.deepEqual(parts.map((p) => p.length), [2000, 2000, 500]);

  const hl = buildHighlightBlock({ text: 'Cita', color: 'yellow', note: 'Mi nota' });
  assert.equal(hl.type, 'paragraph');
  assert.equal(hl.paragraph.rich_text[0].annotations.color, 'yellow_background');
  assert.equal(hl.paragraph.children.length, 1);
  assert.equal(hl.paragraph.children[0].paragraph.rich_text[0].text.content, 'Mi nota');

  const src = buildSourceBlock('Wikipedia', 'https://es.wikipedia.org/wiki/IA');
  assert.equal(src.paragraph.rich_text[0].text.content, '— ');
  assert.equal(src.paragraph.rich_text[1].text.link.url, 'https://es.wikipedia.org/wiki/IA');

  const page = {
    icon: { type: 'emoji', emoji: '📚' },
    properties: { Name: { type: 'title', title: [{ plain_text: 'Apuntes' }] } }
  };
  assert.equal(extractPageTitle(page), 'Apuntes');
  assert.equal(extractPageIcon(page), '📚');
});

test('createNotionApiClient saves highlights in serial order, updates color/note, searches, and deletes', async () => {
  const localStore = {
    notionToken: 'ntn_test_token',
    notionTarget: { id: 'page-1', title: 'Estudio', icon: '📘' },
    notionColor: 'yellow'
  };
  const requests = [];

  const mockFetch = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    requests.push({ url, method: opts.method || 'GET', body, auth: opts.headers?.Authorization });

    if (url.endsWith('/search')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            results: [
              {
                object: 'database',
                id: 'db-root',
                title: [{ plain_text: 'Universidad' }],
                parent: { type: 'workspace', workspace: true }
              },
              {
                object: 'page',
                id: 'page-1',
                icon: { type: 'emoji', emoji: '📘' },
                parent: { type: 'database_id', database_id: 'db-root' },
                last_edited_time: '2026-12-21T10:00:00Z',
                properties: { title: { type: 'title', title: [{ plain_text: 'Estudio' }] } }
              }
            ]
          };
        }
      };
    }
    if (url.includes('/blocks/page-1/children') && opts.method === 'PATCH') {
      return {
        ok: true,
        status: 200,
        async json() {
          return { results: [{ id: 'blk-main-1' }, { id: 'blk-link-1' }] };
        }
      };
    }
    if (url.endsWith('/blocks/blk-main-1') && (!opts.method || opts.method === 'GET')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { id: 'blk-main-1', type: 'paragraph', archived: false, in_trash: false };
        }
      };
    }
    if (url.endsWith('/blocks/blk-main-1/children') && (!opts.method || opts.method === 'GET')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { results: [{ id: 'kid-old-1' }] };
        }
      };
    }
    if (url.endsWith('/blocks/blk-main-1/children') && opts.method === 'PATCH') {
      return { ok: true, status: 200, async json() { return { results: [{ id: 'kid-new-1' }] }; } };
    }
    return { ok: true, status: 200, async json() { return {}; } };
  };

  const storageLocal = {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (k in localStore) out[k] = localStore[k];
      }
      return out;
    },
    async set(obj) {
      Object.assign(localStore, obj);
    }
  };

  const client = createNotionApiClient({ fetchFn: mockFetch, storageLocal });

  const pages = await client.searchPages('');
  assert.equal(pages.length, 1);
  assert.equal(pages[0].id, 'page-1');
  assert.equal(pages[0].title, 'Estudio');
  assert.equal(pages[0].icon, '📘');
  assert.equal(pages[0].parentPath, 'Universidad');
  assert.equal(localStore.notionPagesCache.pages.length, 1);

  const saved = await client.saveHighlight({
    text: 'Concepto importante',
    note: 'Repasar',
    color: 'green',
    title: 'Artículo',
    url: 'https://example.com/art'
  });
  assert.equal(saved.blockId, 'blk-main-1');
  assert.equal(saved.linkId, 'blk-link-1');
  assert.equal(saved.color, 'green');
  assert.equal(localStore.notionSections['page-1'].tailId, 'blk-link-1');

  await client.updateColor({ blockId: 'blk-main-1', text: 'Concepto importante', color: 'blue' });
  const patchColorReq = requests.find((r) => r.method === 'PATCH' && r.url.endsWith('/blocks/blk-main-1'));
  assert.equal(patchColorReq.body.paragraph.rich_text[0].annotations.color, 'blue_background');

  await client.updateNote({ blockId: 'blk-main-1', note: 'Nota nueva' });
  assert.ok(requests.some((r) => r.method === 'DELETE' && r.url.endsWith('/blocks/kid-old-1')));
  assert.ok(requests.some((r) => r.method === 'PATCH' && r.url.endsWith('/blocks/blk-main-1/children')));

  await client.deleteHighlight({ blockId: 'blk-main-1', linkId: 'blk-link-1' });
  assert.ok(requests.some((r) => r.method === 'DELETE' && r.url.endsWith('/blocks/blk-main-1')));
  assert.ok(requests.some((r) => r.method === 'DELETE' && r.url.endsWith('/blocks/blk-link-1')));
});
