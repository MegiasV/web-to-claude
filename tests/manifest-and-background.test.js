'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');
const utils = require('../shared/selection-utils.js');
const { createBackgroundHandler } = require('../background.js');

function readPngHeader(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = buf.subarray(0, 8);
  const expected = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return {
    validSignature: sig.equals(expected),
    ihdrType: buf.subarray(12, 16).toString('ascii'),
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    hasIend: buf.subarray(buf.length - 8, buf.length - 4).toString('ascii') === 'IEND'
  };
}

function makeMockChrome() {
  const store = {};
  const localStore = {};
  const accessLevels = [];
  const broadcasts = [];
  const badges = [];

  return {
    accessLevels,
    broadcasts,
    store,
    localStore,
    badges,
    api: {
      action: {
        async setBadgeText(opts) {
          badges.push({ kind: 'text', ...opts });
        },
        async setBadgeBackgroundColor(opts) {
          badges.push({ kind: 'color', ...opts });
        }
      },
      storage: {
        local: {
          async get(key) {
            if (typeof key === 'string') {
              return key in localStore ? { [key]: localStore[key] } : {};
            }
            return { ...localStore };
          },
          async set(obj) {
            Object.assign(localStore, obj);
          }
        },
        session: {
          async setAccessLevel(opts) {
            accessLevels.push(opts);
          },
          async get(keys) {
            if (typeof keys === 'string') {
              return keys in store ? { [keys]: store[keys] } : {};
            }
            if (Array.isArray(keys)) {
              const out = {};
              for (const k of keys) {
                if (k in store) out[k] = store[k];
              }
              return out;
            }
            return { ...store };
          },
          async set(obj) {
            Object.assign(store, obj);
          },
          async remove(keys) {
            for (const k of Array.isArray(keys) ? keys : [keys]) {
              delete store[k];
            }
          }
        }
      },
      tabs: {
        async query() {
          return [{ id: 10 }, { id: 20 }];
        },
        sendMessage(tabId, message) {
          broadcasts.push({ tabId, message });
          return Promise.resolve();
        }
      }
    }
  };
}

test('manifest.json is valid MV3 for all web pages (excluding claude.ai) with Notion API host permission, commands, guard, and popup', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['storage', 'activeTab', 'contextMenus']);
  assert.deepEqual(manifest.host_permissions, ['https://api.notion.com/*']);
  assert.ok(fs.existsSync(path.join(rootDir, manifest.background.service_worker)));
  assert.ok(manifest.action && manifest.action.default_popup);
  assert.ok(fs.existsSync(path.join(rootDir, manifest.action.default_popup)));
  assert.ok(manifest.commands['save-selection'] && manifest.commands['add-note']);

  for (const [size, iconPath] of Object.entries(manifest.icons)) {
    const full = path.join(rootDir, iconPath);
    assert.ok(fs.existsSync(full), `Missing icon: ${iconPath}`);
    const info = readPngHeader(full);
    assert.equal(info.validSignature, true, `Bad PNG signature: ${iconPath}`);
    assert.equal(info.ihdrType, 'IHDR', `Missing IHDR: ${iconPath}`);
    assert.equal(info.width, Number(size), `Width mismatch: ${iconPath}`);
    assert.equal(info.height, Number(size), `Height mismatch: ${iconPath}`);
    assert.equal(info.hasIend, true, `Missing IEND: ${iconPath}`);
  }

  assert.equal(manifest.content_scripts.length, 4);
  const guardScript = manifest.content_scripts[0];
  const webScript = manifest.content_scripts[1];
  const claudeScript = manifest.content_scripts[2];
  const geminiScript = manifest.content_scripts[3];
  assert.equal(guardScript.run_at, 'document_start');
  assert.deepEqual(guardScript.js, ['content/guard.js']);
  assert.ok(Array.isArray(guardScript.exclude_matches) && guardScript.exclude_matches.includes('https://gemini.google.com/*'));
  assert.ok(webScript.matches.includes('https://*/*'));
  assert.ok(webScript.matches.includes('http://*/*'));
  assert.ok(Array.isArray(webScript.exclude_matches) && webScript.exclude_matches.includes('https://claude.ai/*'));
  assert.ok(webScript.exclude_matches.includes('https://gemini.google.com/*'));
  assert.ok(claudeScript.matches.includes('https://claude.ai/*'));
  assert.ok(geminiScript.matches.includes('https://gemini.google.com/*'));

  for (const cs of manifest.content_scripts) {
    for (const jsPath of cs.js) {
      assert.ok(fs.existsSync(path.join(rootDir, jsPath)), `Missing JS: ${jsPath}`);
    }
    for (const cssPath of cs.css || []) {
      assert.ok(fs.existsSync(path.join(rootDir, cssPath)), `Missing CSS: ${cssPath}`);
    }
  }
});

test('background handler manages passive selection, stale expectedId, and > 600 chars clear', async () => {
  const mock = makeMockChrome();
  const handler = createBackgroundHandler(mock.api, utils);

  await handler.ensureAccessLevel();
  assert.deepEqual(mock.accessLevels, [{ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' }]);

  assert.deepEqual(await handler.handleMessage({ type: utils.MSG.GET_SELECTION }), {
    ok: true,
    selection: null
  });

  const setRes1 = await handler.handleMessage({
    type: utils.MSG.SET_SELECTION,
    text: '  Primer concepto  ',
    sourceInstanceId: 'notion-1'
  });
  assert.equal(setRes1.ok, true);
  assert.equal(setRes1.selection.text, 'Primer concepto');

  const setRes2 = await handler.handleMessage({
    type: utils.MSG.SET_SELECTION,
    text: 'Segundo concepto',
    sourceInstanceId: 'notion-2'
  });

  // Stale expectedId must not clear newer selection
  const staleClear = await handler.handleMessage({
    type: utils.MSG.CLEAR_SELECTION,
    expectedId: setRes1.selection.id
  });
  assert.equal(staleClear.cleared, false);
  assert.equal(staleClear.selection.id, setRes2.selection.id);

  // Too-long text clears previous selection
  const tooLongRes = await handler.handleMessage({
    type: utils.MSG.SET_SELECTION,
    text: 'x'.repeat(601),
    sourceInstanceId: 'notion-1'
  });
  assert.deepEqual(tooLongRes, { ok: true, selection: null });
  assert.equal(mock.store[utils.STORAGE_KEY], undefined);
});

test('background handler queues multiple quotes, removes individually, and clears consumed context cleanly', async () => {
  const mock = makeMockChrome();
  const handler = createBackgroundHandler(mock.api, utils);

  // Passive selection gets cleared when promoted to a queued quote
  await handler.handleMessage({
    type: utils.MSG.SET_SELECTION,
    text: 'Cita 1',
    sourceInstanceId: 'notion-1'
  });

  const add1 = await handler.handleMessage({
    type: utils.MSG.ADD_QUEUED_QUOTE,
    quote: 'Cita 1',
    note: 'Explicar esto',
    sourceInstanceId: 'notion-1'
  });
  assert.equal(add1.ok, true);
  assert.equal(add1.queuedQuotes.length, 1);
  assert.equal(add1.queuedQuotes[0].quote, 'Cita 1');
  assert.equal(add1.queuedQuotes[0].note, 'Explicar esto');
  assert.equal(mock.store[utils.STORAGE_KEY], undefined);

  const add2 = await handler.handleMessage({
    type: utils.MSG.ADD_QUEUED_QUOTE,
    quote: 'Cita 2',
    note: '',
    sourceInstanceId: 'notion-1'
  });
  assert.equal(add2.queuedQuotes.length, 2);

  // Edit note on first quote in place
  const edited = await handler.handleMessage({
    type: utils.MSG.UPDATE_QUEUED_QUOTE,
    id: add1.quote.id,
    note: '  Explicar con más detalle  '
  });
  assert.equal(edited.ok, true);
  assert.equal(edited.queuedQuotes[0].note, 'Explicar con más detalle');
  assert.equal(edited.queuedQuotes[1].id, add2.quote.id);

  // Remove only the first quote
  const rem = await handler.handleMessage({
    type: utils.MSG.REMOVE_QUEUED_QUOTE,
    id: add1.quote.id
  });
  assert.equal(rem.ok, true);
  assert.equal(rem.queuedQuotes.length, 1);
  assert.equal(rem.queuedQuotes[0].id, add2.quote.id);

  // Clear consumed context by IDs without wiping a freshly added quote
  const add3 = await handler.handleMessage({
    type: utils.MSG.ADD_QUEUED_QUOTE,
    quote: 'Cita 3 nueva',
    note: 'Después',
    sourceInstanceId: 'notion-1'
  });
  const clearConsumed = await handler.handleMessage({
    type: utils.MSG.CLEAR_ALL_CONTEXT,
    expectedQuoteIds: [add2.quote.id]
  });
  assert.equal(clearConsumed.ok, true);
  assert.equal(clearConsumed.queuedQuotes.length, 1);
  assert.equal(clearConsumed.queuedQuotes[0].id, add3.quote.id);
});

test('background handler handles SEND_NOW with atomic single-winner CLAIM_PENDING_SEND', async () => {
  const mock = makeMockChrome();
  const handler = createBackgroundHandler(mock.api, utils);

  await handler.handleMessage({
    type: utils.MSG.REGISTER_CLAUDE_TAB,
    claudeInstanceId: 'claude-tab-2'
  });

  const sendRes = await handler.handleMessage({
    type: utils.MSG.SEND_NOW,
    quote: 'Malla cerrada',
    note: '¿Qué significa?',
    sourceInstanceId: 'notion-1'
  });
  assert.equal(sendRes.ok, true);
  assert.equal(sendRes.pendingSend.quote, 'Malla cerrada');
  assert.equal(sendRes.pendingSend.note, '¿Qué significa?');
  assert.equal(sendRes.pendingSend.preferredClaudeId, 'claude-tab-2');

  // First Claude tab claims atomically
  const claim1 = await handler.handleMessage({
    type: utils.MSG.CLAIM_PENDING_SEND,
    commandId: sendRes.pendingSend.commandId,
    claudeInstanceId: 'claude-tab-2'
  });
  assert.equal(claim1.claimed, true);
  assert.equal(claim1.pendingSend.quote, 'Malla cerrada');

  // Second Claude tab racing on the same commandId MUST fail to claim
  const claim2 = await handler.handleMessage({
    type: utils.MSG.CLAIM_PENDING_SEND,
    commandId: sendRes.pendingSend.commandId,
    claudeInstanceId: 'claude-tab-1'
  });
  assert.equal(claim2.claimed, false);

  // SEND_NOW with removeQueuedId atomically drops that queued quote so it isn't sent twice
  const q1 = await handler.handleMessage({
    type: utils.MSG.ADD_QUEUED_QUOTE,
    quote: 'El santuario',
    note: 'hola',
    sourceInstanceId: 'notion-1'
  });
  const hoverSend = await handler.handleMessage({
    type: utils.MSG.SEND_NOW,
    quote: 'El santuario',
    note: 'hola',
    removeQueuedId: q1.quote.id,
    sourceInstanceId: 'notion-1'
  });
  assert.equal(hoverSend.ok, true);
  const stateAfter = await handler.handleMessage({ type: utils.MSG.GET_STATE });
  assert.equal(stateAfter.queuedQuotes.length, 0);
});

test('background handler persists global/per-site settings and updates OFF badge', async () => {
  const mock = makeMockChrome();
  const handler = createBackgroundHandler(mock.api, utils);

  const initial = await handler.handleMessage({ type: utils.MSG.GET_SETTINGS });
  assert.deepEqual(initial, { ok: true, settings: { enabled: true, mutedHosts: [] } });

  const paused = await handler.handleMessage({
    type: utils.MSG.UPDATE_SETTINGS,
    settings: { enabled: false, mutedHosts: ['mail.google.com'] }
  });
  assert.deepEqual(paused, {
    ok: true,
    settings: { enabled: false, mutedHosts: ['mail.google.com'] }
  });
  assert.ok(mock.badges.some((b) => b.kind === 'text' && b.text === 'OFF'));

  const resumed = await handler.handleMessage({
    type: utils.MSG.UPDATE_SETTINGS,
    settings: { enabled: true, mutedHosts: ['mail.google.com'] }
  });
  assert.equal(resumed.settings.enabled, true);
  assert.equal(mock.badges.filter((b) => b.kind === 'text').at(-1).text, '');
});

test('background handler delegates Notion API messages cleanly', async () => {
  const mock = makeMockChrome();
  const fakeNotionApi = {
    async searchPages(q) { return [{ id: 'p1', title: `Match ${q}`, icon: '📄' }]; },
    async saveHighlight(m) { return { blockId: 'b1', linkId: 'l1', color: m.color || 'yellow', target: { id: 'p1', title: 'Estudio' } }; },
    async savePageNote() { return { blockId: 'b2', linkId: 'l2', target: { id: 'p1', title: 'Estudio' } }; },
    async updateColor() {},
    async updateNote() {},
    async deleteHighlight() {}
  };
  const handler = createBackgroundHandler(mock.api, utils, fakeNotionApi);

  const search = await handler.handleMessage({ type: utils.MSG.NOTION_SEARCH_PAGES, query: 'IA' });
  assert.equal(search.ok, true);
  assert.equal(search.result[0].title, 'Match IA');

  const saved = await handler.handleMessage({ type: utils.MSG.NOTION_SAVE_HIGHLIGHT, text: 'Hola', color: 'green' });
  assert.equal(saved.ok, true);
  assert.equal(saved.result.blockId, 'b1');
});

test('background handler auto-detects active AI provider, supports manual switching, and isolates CLAIM_PENDING_SEND by provider', async () => {
  const mock = makeMockChrome();
  const handler = createBackgroundHandler(mock.api, utils);

  const initial = await handler.handleMessage({ type: utils.MSG.GET_STATE });
  assert.equal(initial.activeAiProvider, 'claude');

  // Focusing a Gemini tab auto-switches activeAiProvider to gemini
  const regGem = await handler.handleMessage({
    type: utils.MSG.REGISTER_AI_TAB,
    provider: 'gemini',
    instanceId: 'gemini-tab-1'
  });
  assert.equal(regGem.ok, true);
  assert.equal(regGem.activeAiProvider, 'gemini');

  // Queueing a quote without explicit provider inherits activeAiProvider ('gemini')
  const qGem = await handler.handleMessage({
    type: utils.MSG.ADD_QUEUED_QUOTE,
    quote: 'Cita para Gemini',
    note: 'Resume esto',
    sourceInstanceId: 'web-1'
  });
  assert.equal(qGem.ok, true);
  assert.equal(qGem.quote.provider, 'gemini');

  // Manual switch back to Claude updates activeAiProvider and persists to local storage
  const switched = await handler.handleMessage({
    type: utils.MSG.SET_AI_PROVIDER,
    provider: 'claude'
  });
  assert.equal(switched.ok, true);
  assert.equal(switched.activeAiProvider, 'claude');
  assert.equal(mock.localStore[utils.ACTIVE_AI_KEY], 'claude');

  // Direct send to Gemini cannot be stolen by a Claude tab!
  const sendGem = await handler.handleMessage({
    type: utils.MSG.SEND_NOW,
    provider: 'gemini',
    quote: 'Pregunta directa Gemini',
    note: 'Dame un ejemplo',
    sourceInstanceId: 'web-1'
  });
  assert.equal(sendGem.ok, true);
  assert.equal(sendGem.pendingSend.provider, 'gemini');
  assert.equal(sendGem.pendingSend.preferredInstanceId, 'gemini-tab-1');

  const wrongProviderClaim = await handler.handleMessage({
    type: utils.MSG.CLAIM_PENDING_SEND,
    commandId: sendGem.pendingSend.commandId,
    provider: 'claude',
    instanceId: 'claude-tab-1'
  });
  assert.equal(wrongProviderClaim.claimed, false);

  const rightProviderClaim = await handler.handleMessage({
    type: utils.MSG.CLAIM_PENDING_SEND,
    commandId: sendGem.pendingSend.commandId,
    provider: 'gemini',
    instanceId: 'gemini-tab-1'
  });
  assert.equal(rightProviderClaim.claimed, true);
  assert.equal(rightProviderClaim.pendingSend.quote, 'Pregunta directa Gemini');
});



