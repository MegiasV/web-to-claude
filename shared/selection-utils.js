(function (root) {
  'use strict';

  const MAX_SELECTION_LENGTH = 600;
  const CHIP_PREVIEW_LENGTH = 40;
  const HIGHLIGHT_NAME = 'notion-claude-sel';
  const STORAGE_KEY = 'activeSelection';
  const QUEUED_STORAGE_KEY = 'queuedQuotes';
  const PENDING_SEND_KEY = 'pendingSend';
  const LAST_CLAUDE_KEY = 'lastActiveClaudeId';
  const SETTINGS_STORAGE_KEY = 'nccSettings';
  const ATTACHMENT_FILENAME = 'seleccion-web.txt';
  const NOTION_HL_PREFIX = 'ncc-hl-';
  const NOTION_HL_COLORS = Object.freeze([
    'yellow',
    'green',
    'blue',
    'pink',
    'purple',
    'orange',
    'red',
    'gray',
    'default'
  ]);
  const QUICK_NOTION_COLORS = Object.freeze(['yellow', 'green', 'blue', 'pink']);

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    mutedHosts: []
  });

  const MSG = Object.freeze({
    SET_SELECTION: 'NCC_SET_SELECTION',
    CLEAR_SELECTION: 'NCC_CLEAR_SELECTION',
    GET_SELECTION: 'NCC_GET_SELECTION',
    SELECTION_CHANGED: 'NCC_SELECTION_CHANGED',
    ADD_QUEUED_QUOTE: 'NCC_ADD_QUEUED_QUOTE',
    UPDATE_QUEUED_QUOTE: 'NCC_UPDATE_QUEUED_QUOTE',
    REMOVE_QUEUED_QUOTE: 'NCC_REMOVE_QUEUED_QUOTE',
    CLEAR_ALL_CONTEXT: 'NCC_CLEAR_ALL_CONTEXT',
    GET_STATE: 'NCC_GET_STATE',
    STATE_CHANGED: 'NCC_STATE_CHANGED',
    SEND_NOW: 'NCC_SEND_NOW',
    CLAIM_PENDING_SEND: 'NCC_CLAIM_PENDING_SEND',
    REGISTER_CLAUDE_TAB: 'NCC_REGISTER_CLAUDE_TAB',
    GET_SETTINGS: 'NCC_GET_SETTINGS',
    UPDATE_SETTINGS: 'NCC_UPDATE_SETTINGS',
    SETTINGS_CHANGED: 'NCC_SETTINGS_CHANGED',
    NOTION_SEARCH_PAGES: 'NCC_NOTION_SEARCH_PAGES',
    NOTION_SAVE_HIGHLIGHT: 'NCC_NOTION_SAVE_HIGHLIGHT',
    NOTION_SAVE_PAGE_NOTE: 'NCC_NOTION_SAVE_PAGE_NOTE',
    NOTION_UPDATE_COLOR: 'NCC_NOTION_UPDATE_COLOR',
    NOTION_UPDATE_NOTE: 'NCC_NOTION_UPDATE_NOTE',
    NOTION_DELETE_HIGHLIGHT: 'NCC_NOTION_DELETE_HIGHLIGHT',
    TRIGGER_SAVE_NOTION: 'NCC_TRIGGER_SAVE_NOTION',
    OPEN_PAGE_NOTE: 'NCC_OPEN_PAGE_NOTE',
    LIST_PAGE_HIGHLIGHTS: 'NCC_LIST_PAGE_HIGHLIGHTS',
    SCROLL_TO_HIGHLIGHT: 'NCC_SCROLL_TO_HIGHLIGHT',
    DELETE_PAGE_HIGHLIGHT: 'NCC_DELETE_PAGE_HIGHLIGHT'
  });

  function classifySelectionText(rawText) {
    const text = String(rawText ?? '').trim();
    if (text.length === 0) {
      return { status: 'empty' };
    }
    if (text.length > MAX_SELECTION_LENGTH) {
      return { status: 'too-long', length: text.length };
    }
    return { status: 'valid', text };
  }

  function normalizeForCompare(str) {
    return String(str ?? '')
      .replace(/\u00A0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function formatChipPreview(text, maxChars = CHIP_PREVIEW_LENGTH) {
    const collapsed = String(text ?? '').replace(/\s+/g, ' ').trim();
    const chars = Array.from(collapsed);
    if (chars.length <= maxChars) {
      return collapsed;
    }
    return `${chars.slice(0, maxChars).join('').trimEnd()}…`;
  }

  function buildChipLabel(text) {
    return `Selección: «${formatChipPreview(text)}»`;
  }

  function buildQueuedChipLabel(item, maxChars = CHIP_PREVIEW_LENGTH) {
    const note = String(item?.note ?? '').trim();
    if (note.length > 0) {
      return formatChipPreview(note, maxChars);
    }
    return `«${formatChipPreview(item?.quote ?? '', maxChars)}»`;
  }

  function buildPromptPrefix(selectedText) {
    return `TEXTO QUE HA SELECCIONADO: «${selectedText}»\n\n`;
  }

  function hasPromptPrefix(editorText, expectedPrefixBody) {
    const normalizedEditor = normalizeForCompare(editorText);
    const body = String(expectedPrefixBody ?? '');
    if (!normalizedEditor || !body.trim()) {
      return false;
    }
    const candidateHeader =
      body.startsWith('TEXTO QUE HA SELECCIONADO:') || body.startsWith('TEXTOS SELECCIONADOS:')
        ? normalizeForCompare(body)
        : normalizeForCompare(`TEXTO QUE HA SELECCIONADO: «${body}»`);
    return normalizedEditor.startsWith(candidateHeader);
  }

  function formatContextPayload(items) {
    const valid = (items || [])
      .map((item) => ({
        quote: String(item?.quote ?? '').trim(),
        note: String(item?.note ?? '').trim()
      }))
      .filter((item) => item.quote.length > 0);

    if (valid.length === 0) {
      return '';
    }

    if (valid.length === 1) {
      const only = valid[0];
      if (!only.note) {
        return `TEXTO QUE HA SELECCIONADO: «${only.quote}»`;
      }
      return `TEXTO QUE HA SELECCIONADO: «${only.quote}»\nNota sobre esta selección: ${only.note}`;
    }

    const blocks = valid.map((item, idx) => {
      const header = `${idx + 1}. «${item.quote}»`;
      return item.note ? `${header}\n   Nota: ${item.note}` : header;
    });
    return `TEXTOS SELECCIONADOS:\n\n${blocks.join('\n\n')}`;
  }

  function normalizeHostname(rawHostOrUrl) {
    const raw = String(rawHostOrUrl ?? '').trim();
    if (!raw) {
      return '';
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || raw.startsWith('about:') || raw.startsWith('javascript:')) {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return '';
        }
        return parsed.hostname.toLowerCase();
      } catch (_err) {
        return '';
      }
    }
    if (raw.includes(':') || raw.includes('/') || raw.includes(' ')) {
      return '';
    }
    return raw.toLowerCase();
  }

  function isClaudeHost(hostname) {
    const h = normalizeHostname(hostname);
    return h === 'claude.ai' || h.endsWith('.claude.ai');
  }

  function isNotionHost(hostname) {
    const h = normalizeHostname(hostname);
    return (
      h === 'notion.so' ||
      h.endsWith('.notion.so') ||
      h.endsWith('.notion.site') ||
      h === 'notion.com' ||
      h.endsWith('.notion.com')
    );
  }

  function sanitizeSettings(raw) {
    const enabled = raw && typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_SETTINGS.enabled;
    const seen = new Set();
    const mutedHosts = [];
    for (const entry of Array.isArray(raw?.mutedHosts) ? raw.mutedHosts : []) {
      const host = normalizeHostname(entry);
      if (host && !isClaudeHost(host) && !seen.has(host)) {
        seen.add(host);
        mutedHosts.push(host);
      }
    }
    return { enabled, mutedHosts };
  }

  function isEnabledForHost(settings, hostOrUrl) {
    const clean = sanitizeSettings(settings);
    if (!clean.enabled) {
      return false;
    }
    const host = normalizeHostname(hostOrUrl);
    if (!host || isClaudeHost(host)) {
      return false;
    }
    return !clean.mutedHosts.includes(host);
  }

  function toggleMutedHost(settings, hostOrUrl) {
    const clean = sanitizeSettings(settings);
    const host = normalizeHostname(hostOrUrl);
    if (!host || isClaudeHost(host)) {
      return clean;
    }
    const exists = clean.mutedHosts.includes(host);
    const mutedHosts = exists
      ? clean.mutedHosts.filter((h) => h !== host)
      : [...clean.mutedHosts, host];
    return { enabled: clean.enabled, mutedHosts };
  }

  function shouldClearStoredSelection(currentSelection, expectedId) {
    if (!currentSelection) {
      return false;
    }
    if (expectedId == null) {
      return true;
    }
    return currentSelection.id === expectedId;
  }

  function createSelectionRecord(text, sourceInstanceId, nowFn = Date.now) {
    const timestamp = nowFn();
    const rand = Math.random().toString(36).slice(2, 8);
    return {
      id: `sel-${timestamp}-${rand}`,
      text,
      timestamp,
      sourceInstanceId: String(sourceInstanceId ?? 'unknown')
    };
  }

  function createQueuedQuoteRecord(quote, note, sourceInstanceId, nowFn = Date.now) {
    const timestamp = nowFn();
    const rand = Math.random().toString(36).slice(2, 8);
    return {
      id: `quote-${timestamp}-${rand}`,
      quote: String(quote ?? '').trim(),
      note: String(note ?? '').trim(),
      timestamp,
      sourceInstanceId: String(sourceInstanceId ?? 'unknown')
    };
  }

  const api = {
    MAX_SELECTION_LENGTH,
    CHIP_PREVIEW_LENGTH,
    HIGHLIGHT_NAME,
    STORAGE_KEY,
    QUEUED_STORAGE_KEY,
    PENDING_SEND_KEY,
    LAST_CLAUDE_KEY,
    SETTINGS_STORAGE_KEY,
    ATTACHMENT_FILENAME,
    NOTION_HL_PREFIX,
    NOTION_HL_COLORS,
    QUICK_NOTION_COLORS,
    DEFAULT_SETTINGS,
    MSG,
    classifySelectionText,
    normalizeForCompare,
    formatChipPreview,
    buildChipLabel,
    buildQueuedChipLabel,
    buildPromptPrefix,
    hasPromptPrefix,
    formatContextPayload,
    normalizeHostname,
    isClaudeHost,
    isNotionHost,
    sanitizeSettings,
    isEnabledForHost,
    toggleMutedHost,
    shouldClearStoredSelection,
    createSelectionRecord,
    createQueuedQuoteRecord
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.NotionClaudeUtils = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
