'use strict';

function createBackgroundHandler(chromeApi, utils, notionApi) {
  const URL_PATTERNS = ['https://*/*', 'http://*/*'];
  const claimedCommandIds = new Set();

  async function readSettings() {
    if (!chromeApi || !chromeApi.storage || !chromeApi.storage.local) {
      return utils.sanitizeSettings(null);
    }
    const data = (await chromeApi.storage.local.get(utils.SETTINGS_STORAGE_KEY)) || {};
    return utils.sanitizeSettings(data[utils.SETTINGS_STORAGE_KEY]);
  }

  async function syncBadge(settings) {
    if (!chromeApi || !chromeApi.action) {
      return;
    }
    try {
      if (typeof chromeApi.action.setBadgeText === 'function') {
        await chromeApi.action.setBadgeText({ text: settings.enabled ? '' : 'OFF' });
      }
      if (!settings.enabled && typeof chromeApi.action.setBadgeBackgroundColor === 'function') {
        await chromeApi.action.setBadgeBackgroundColor({ color: '#6b6863' });
      }
    } catch (_err) {
      // Ignore badge update errors.
    }
  }

  async function ensureAccessLevel() {
    if (
      chromeApi &&
      chromeApi.storage &&
      chromeApi.storage.session &&
      typeof chromeApi.storage.session.setAccessLevel === 'function'
    ) {
      await chromeApi.storage.session.setAccessLevel({
        accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS'
      });
    }
  }

  async function readFullState() {
    const keys = [
      utils.STORAGE_KEY,
      utils.QUEUED_STORAGE_KEY,
      utils.PENDING_SEND_KEY,
      utils.LAST_CLAUDE_KEY,
      utils.ACTIVE_AI_KEY,
      utils.LAST_AI_TABS_KEY
    ];
    const data = (await chromeApi.storage.session.get(keys)) || {};
    let activeAiProvider = data[utils.ACTIVE_AI_KEY];
    if (!activeAiProvider && chromeApi && chromeApi.storage && chromeApi.storage.local) {
      try {
        const localData = (await chromeApi.storage.local.get(utils.ACTIVE_AI_KEY)) || {};
        activeAiProvider = localData[utils.ACTIVE_AI_KEY];
      } catch (_err) {
        // Ignore local read errors.
      }
    }
    const rawTabs = data[utils.LAST_AI_TABS_KEY];
    const lastActiveAiTabs = {
      claude: (rawTabs && rawTabs.claude) || data[utils.LAST_CLAUDE_KEY] || null,
      gemini: (rawTabs && rawTabs.gemini) || null
    };
    return {
      selection: data[utils.STORAGE_KEY] || null,
      queuedQuotes: Array.isArray(data[utils.QUEUED_STORAGE_KEY]) ? data[utils.QUEUED_STORAGE_KEY] : [],
      pendingSend: data[utils.PENDING_SEND_KEY] || null,
      lastActiveClaudeId: lastActiveAiTabs.claude,
      activeAiProvider: utils.normalizeAiProvider(activeAiProvider),
      lastActiveAiTabs
    };
  }

  async function broadcast(payload) {
    if (!chromeApi || !chromeApi.tabs || typeof chromeApi.tabs.query !== 'function') {
      return;
    }
    try {
      const tabs = await chromeApi.tabs.query({ url: URL_PATTERNS });
      for (const tab of tabs || []) {
        if (!tab || typeof tab.id !== 'number') {
          continue;
        }
        try {
          const maybePromise = chromeApi.tabs.sendMessage(tab.id, payload);
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(() => {});
          }
        } catch (_err) {
          // Tab may not have content script injected yet.
        }
      }
    } catch (_err) {
      // Optional broadcast; chrome.storage.onChanged already syncs every context.
    }
  }

  async function broadcastState() {
    const state = await readFullState();
    await broadcast({
      type: utils.MSG.STATE_CHANGED,
      selection: state.selection,
      queuedQuotes: state.queuedQuotes,
      pendingSend: state.pendingSend,
      lastActiveClaudeId: state.lastActiveClaudeId,
      activeAiProvider: state.activeAiProvider,
      lastActiveAiTabs: state.lastActiveAiTabs
    });
    return state;
  }

  async function handleMessage(msg) {
    if (!msg || !msg.type) {
      return { ok: false, error: 'INVALID_MESSAGE' };
    }

    if (msg.type === utils.MSG.GET_SETTINGS) {
      const settings = await readSettings();
      await syncBadge(settings);
      return { ok: true, settings };
    }

    if (msg.type === utils.MSG.UPDATE_SETTINGS) {
      const settings = utils.sanitizeSettings(msg.settings);
      if (chromeApi && chromeApi.storage && chromeApi.storage.local) {
        await chromeApi.storage.local.set({ [utils.SETTINGS_STORAGE_KEY]: settings });
      }
      await syncBadge(settings);
      await broadcast({ type: utils.MSG.SETTINGS_CHANGED, settings });
      return { ok: true, settings };
    }

    // ---------- Notion API routes ----------
    if (notionApi) {
      try {
        if (msg.type === utils.MSG.NOTION_SEARCH_PAGES) {
          return { ok: true, result: await notionApi.searchPages(msg.query || '') };
        }
        if (msg.type === utils.MSG.NOTION_SAVE_HIGHLIGHT) {
          return { ok: true, result: await notionApi.saveHighlight(msg) };
        }
        if (msg.type === utils.MSG.NOTION_SAVE_PAGE_NOTE) {
          return { ok: true, result: await notionApi.savePageNote(msg) };
        }
        if (msg.type === utils.MSG.NOTION_UPDATE_COLOR) {
          await notionApi.updateColor(msg);
          return { ok: true };
        }
        if (msg.type === utils.MSG.NOTION_UPDATE_NOTE) {
          await notionApi.updateNote(msg);
          return { ok: true };
        }
        if (msg.type === utils.MSG.NOTION_DELETE_HIGHLIGHT) {
          await notionApi.deleteHighlight(msg);
          return { ok: true };
        }
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Error al conectar con Notion' };
      }
    }

    // ---------- Claude Context Session routes ----------
    if (msg.type === utils.MSG.GET_SELECTION) {
      const state = await readFullState();
      return { ok: true, selection: state.selection };
    }

    if (msg.type === utils.MSG.GET_STATE) {
      const state = await readFullState();
      return { ok: true, ...state };
    }

    if (msg.type === utils.MSG.REGISTER_CLAUDE_TAB || msg.type === utils.MSG.REGISTER_AI_TAB) {
      const provider =
        msg.type === utils.MSG.REGISTER_CLAUDE_TAB
          ? 'claude'
          : utils.normalizeAiProvider(msg.provider);
      const instanceId = String(msg.instanceId ?? msg.claudeInstanceId ?? '').trim();
      const state = await readFullState();
      const nextTabs = { ...state.lastActiveAiTabs };
      if (instanceId) {
        nextTabs[provider] = instanceId;
      }
      const sessionPatch = { [utils.LAST_AI_TABS_KEY]: nextTabs };
      if (provider === 'claude' && instanceId) {
        sessionPatch[utils.LAST_CLAUDE_KEY] = instanceId;
      }
      const shouldActivate = msg.activate !== false;
      const nextProvider = shouldActivate ? provider : state.activeAiProvider;
      if (shouldActivate) {
        sessionPatch[utils.ACTIVE_AI_KEY] = nextProvider;
        if (chromeApi && chromeApi.storage && chromeApi.storage.local) {
          await chromeApi.storage.local.set({ [utils.ACTIVE_AI_KEY]: nextProvider });
        }
      }
      await chromeApi.storage.session.set(sessionPatch);
      if (shouldActivate && nextProvider !== state.activeAiProvider) {
        await broadcastState();
      }
      return {
        ok: true,
        provider,
        activeAiProvider: nextProvider,
        lastActiveClaudeId: nextTabs.claude,
        lastActiveAiTabs: nextTabs
      };
    }

    if (msg.type === utils.MSG.SET_AI_PROVIDER) {
      const nextProvider = utils.normalizeAiProvider(msg.provider);
      await chromeApi.storage.session.set({ [utils.ACTIVE_AI_KEY]: nextProvider });
      if (chromeApi && chromeApi.storage && chromeApi.storage.local) {
        await chromeApi.storage.local.set({ [utils.ACTIVE_AI_KEY]: nextProvider });
      }
      await broadcastState();
      return { ok: true, activeAiProvider: nextProvider };
    }

    if (msg.type === utils.MSG.SET_SELECTION) {
      const classified = utils.classifySelectionText(msg.text);
      if (classified.status === 'valid') {
        const record = utils.createSelectionRecord(classified.text, msg.sourceInstanceId);
        await chromeApi.storage.session.set({ [utils.STORAGE_KEY]: record });
        await broadcast({ type: utils.MSG.SELECTION_CHANGED, selection: record });
        await broadcastState();
        return { ok: true, selection: record };
      }

      await chromeApi.storage.session.remove(utils.STORAGE_KEY);
      await broadcast({ type: utils.MSG.SELECTION_CHANGED, selection: null });
      await broadcastState();
      return { ok: true, selection: null };
    }

    if (msg.type === utils.MSG.CLEAR_SELECTION) {
      const state = await readFullState();
      if (!utils.shouldClearStoredSelection(state.selection, msg.expectedId)) {
        return { ok: true, cleared: false, selection: state.selection };
      }
      await chromeApi.storage.session.remove(utils.STORAGE_KEY);
      await broadcast({ type: utils.MSG.SELECTION_CHANGED, selection: null });
      await broadcastState();
      return { ok: true, cleared: true, selection: null };
    }

    if (msg.type === utils.MSG.ADD_QUEUED_QUOTE) {
      const classified = utils.classifySelectionText(msg.quote);
      if (classified.status !== 'valid') {
        return { ok: false, error: classified.status };
      }
      const state = await readFullState();
      const provider = utils.normalizeAiProvider(msg.provider || state.activeAiProvider);
      const record = utils.createQueuedQuoteRecord(
        classified.text,
        msg.note,
        msg.sourceInstanceId,
        Date.now,
        provider
      );
      const nextQueued = [...state.queuedQuotes, record];
      await chromeApi.storage.session.set({ [utils.QUEUED_STORAGE_KEY]: nextQueued });
      await chromeApi.storage.session.remove(utils.STORAGE_KEY);
      await broadcastState();
      return { ok: true, quote: record, queuedQuotes: nextQueued };
    }

    if (msg.type === utils.MSG.UPDATE_QUEUED_QUOTE) {
      const state = await readFullState();
      const targetId = String(msg.id ?? '');
      const nextNote = String(msg.note ?? '').trim();
      let updated = null;
      const nextQueued = state.queuedQuotes.map((q) => {
        if (q.id !== targetId) {
          return q;
        }
        updated = { ...q, note: nextNote };
        return updated;
      });
      if (!updated) {
        return { ok: false, error: 'NOT_FOUND', queuedQuotes: state.queuedQuotes };
      }
      await chromeApi.storage.session.set({ [utils.QUEUED_STORAGE_KEY]: nextQueued });
      await broadcastState();
      return { ok: true, quote: updated, queuedQuotes: nextQueued };
    }

    if (msg.type === utils.MSG.REMOVE_QUEUED_QUOTE) {
      const state = await readFullState();
      const nextQueued = state.queuedQuotes.filter((q) => q.id !== msg.id);
      if (nextQueued.length === 0) {
        await chromeApi.storage.session.remove(utils.QUEUED_STORAGE_KEY);
      } else {
        await chromeApi.storage.session.set({ [utils.QUEUED_STORAGE_KEY]: nextQueued });
      }
      await broadcastState();
      return { ok: true, queuedQuotes: nextQueued };
    }

    if (msg.type === utils.MSG.CLEAR_ALL_CONTEXT) {
      const state = await readFullState();
      let nextSelection = state.selection;
      if (
        nextSelection &&
        (msg.expectedSelectionId == null || nextSelection.id === msg.expectedSelectionId)
      ) {
        await chromeApi.storage.session.remove(utils.STORAGE_KEY);
        nextSelection = null;
      }

      let nextQueued = state.queuedQuotes;
      if (Array.isArray(msg.expectedQuoteIds)) {
        const consumed = new Set(msg.expectedQuoteIds);
        nextQueued = state.queuedQuotes.filter((q) => !consumed.has(q.id));
      } else {
        nextQueued = [];
      }

      if (nextQueued.length === 0) {
        await chromeApi.storage.session.remove(utils.QUEUED_STORAGE_KEY);
      } else {
        await chromeApi.storage.session.set({ [utils.QUEUED_STORAGE_KEY]: nextQueued });
      }

      await broadcastState();
      return { ok: true, selection: nextSelection, queuedQuotes: nextQueued };
    }

    if (msg.type === utils.MSG.SEND_NOW) {
      const classified = utils.classifySelectionText(msg.quote);
      if (classified.status !== 'valid') {
        return { ok: false, error: classified.status };
      }
      const state = await readFullState();
      if (msg.removeQueuedId) {
        const filtered = state.queuedQuotes.filter((q) => q.id !== msg.removeQueuedId);
        if (filtered.length === 0) {
          await chromeApi.storage.session.remove(utils.QUEUED_STORAGE_KEY);
        } else {
          await chromeApi.storage.session.set({ [utils.QUEUED_STORAGE_KEY]: filtered });
        }
      }
      const provider = utils.normalizeAiProvider(msg.provider || state.activeAiProvider);
      const preferredInstanceId =
        (state.lastActiveAiTabs && state.lastActiveAiTabs[provider]) ||
        (provider === 'claude' ? state.lastActiveClaudeId : null) ||
        null;
      const timestamp = Date.now();
      const commandId = `cmd-${timestamp}-${Math.random().toString(36).slice(2, 8)}`;
      const pendingSend = {
        commandId,
        provider,
        quote: classified.text,
        note: String(msg.note ?? '').trim(),
        sourceInstanceId: String(msg.sourceInstanceId ?? 'unknown'),
        preferredInstanceId,
        preferredClaudeId: provider === 'claude' ? preferredInstanceId : null,
        timestamp
      };
      await chromeApi.storage.session.set({ [utils.PENDING_SEND_KEY]: pendingSend });
      await chromeApi.storage.session.remove(utils.STORAGE_KEY);
      await broadcastState();
      return { ok: true, pendingSend };
    }

    if (msg.type === utils.MSG.CLAIM_PENDING_SEND) {
      const cmdId = String(msg.commandId ?? '');
      if (!cmdId || claimedCommandIds.has(cmdId)) {
        return { ok: true, claimed: false };
      }
      const state = await readFullState();
      if (!state.pendingSend || state.pendingSend.commandId !== cmdId) {
        return { ok: true, claimed: false };
      }
      if (msg.provider && !msg.force) {
        const expected = utils.normalizeAiProvider(state.pendingSend.provider);
        const claimer = utils.normalizeAiProvider(msg.provider);
        if (expected !== claimer) {
          return { ok: true, claimed: false };
        }
      }
      claimedCommandIds.add(cmdId);
      if (claimedCommandIds.size > 50) {
        const oldest = claimedCommandIds.values().next().value;
        claimedCommandIds.delete(oldest);
      }
      const claimedPayload = state.pendingSend;
      await chromeApi.storage.session.remove(utils.PENDING_SEND_KEY);
      await broadcastState();
      return { ok: true, claimed: true, pendingSend: claimedPayload };
    }

    return { ok: false, error: 'UNKNOWN_MESSAGE_TYPE' };
  }

  return {
    ensureAccessLevel,
    syncInitialBadge: async () => syncBadge(await readSettings()),
    handleMessage
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createBackgroundHandler };
} else if (typeof chrome !== 'undefined' && chrome.runtime) {
  importScripts('shared/selection-utils.js', 'shared/page-picker.js', 'shared/notion-api.js');
  const utils = globalThis.NotionClaudeUtils;
  const notionApi = globalThis.NotionClaudeNotionApi.createNotionApiClient({
    fetchFn: (...args) => fetch(...args),
    storageLocal: chrome.storage.local
  });
  const handler = createBackgroundHandler(chrome, utils, notionApi);

  handler.ensureAccessLevel().catch(() => {});
  handler.syncInitialBadge().catch(() => {});

  function registerContextMenus() {
    if (!chrome.contextMenus) {
      return;
    }
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'ncc-save-selection',
        title: 'Añadir subrayado a Notion',
        contexts: ['selection']
      });
      chrome.contextMenus.create({
        id: 'ncc-add-note',
        title: 'Añadir nota de esta web a Notion',
        contexts: ['page']
      });
    });
  }

  chrome.runtime.onInstalled.addListener(() => {
    handler.ensureAccessLevel().catch(() => {});
    handler.syncInitialBadge().catch(() => {});
    registerContextMenus();
  });

  chrome.runtime.onStartup.addListener(() => {
    handler.ensureAccessLevel().catch(() => {});
    handler.syncInitialBadge().catch(() => {});
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    handler
      .handleMessage(msg)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false, error: 'STORAGE_ERROR' }));
    return true;
  });

  async function triggerSaveInTab(tab, fallbackText, frameId) {
    if (!tab || typeof tab.id !== 'number') {
      return;
    }
    try {
      const opts = typeof frameId === 'number' ? { frameId } : undefined;
      await chrome.tabs.sendMessage(tab.id, { type: utils.MSG.TRIGGER_SAVE_NOTION }, opts);
    } catch (_err) {
      if (fallbackText) {
        await notionApi
          .saveHighlight({
            text: fallbackText,
            url: tab.url || '',
            title: tab.title || ''
          })
          .catch(() => {});
      }
    }
  }

  async function triggerPageNoteInTab(tab) {
    if (!tab || typeof tab.id !== 'number') {
      return;
    }
    try {
      await chrome.tabs.sendMessage(tab.id, { type: utils.MSG.OPEN_PAGE_NOTE }, { frameId: 0 });
    } catch (_err) {
      // Protected page without content script.
    }
  }

  if (chrome.contextMenus && chrome.contextMenus.onClicked) {
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId === 'ncc-save-selection') {
        triggerSaveInTab(tab, info.selectionText, info.frameId);
      } else if (info.menuItemId === 'ncc-add-note') {
        triggerPageNoteInTab(tab);
      }
    });
  }

  if (chrome.commands && chrome.commands.onCommand) {
    chrome.commands.onCommand.addListener(async (command) => {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
      const tab = tabs && tabs[0];
      if (!tab) {
        return;
      }
      if (command === 'save-selection') {
        triggerSaveInTab(tab);
      } else if (command === 'add-note') {
        triggerPageNoteInTab(tab);
      }
    });
  }
}
