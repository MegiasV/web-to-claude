'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const utils = require('../shared/selection-utils.js');

test('exports expected constants and message types', () => {
  assert.equal(utils.MAX_SELECTION_LENGTH, 600);
  assert.equal(utils.CHIP_PREVIEW_LENGTH, 40);
  assert.equal(utils.HIGHLIGHT_NAME, 'notion-claude-sel');
  assert.equal(utils.GEMINI_HIGHLIGHT_NAME, 'notion-gemini-sel');
  assert.equal(utils.STORAGE_KEY, 'activeSelection');
  assert.equal(utils.QUEUED_STORAGE_KEY, 'queuedQuotes');
  assert.equal(utils.PENDING_SEND_KEY, 'pendingSend');
  assert.equal(utils.LAST_CLAUDE_KEY, 'lastActiveClaudeId');
  assert.equal(utils.ACTIVE_AI_KEY, 'activeAiProvider');
  assert.equal(utils.LAST_AI_TABS_KEY, 'lastActiveAiTabs');
  assert.equal(utils.SETTINGS_STORAGE_KEY, 'nccSettings');
  assert.equal(utils.ATTACHMENT_FILENAME, 'seleccion-web.txt');
  assert.deepEqual(utils.AI_PROVIDERS, ['claude', 'gemini']);
  assert.equal(utils.DEFAULT_AI_PROVIDER, 'claude');
  assert.deepEqual(utils.MSG, {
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
    REGISTER_AI_TAB: 'NCC_REGISTER_AI_TAB',
    SET_AI_PROVIDER: 'NCC_SET_AI_PROVIDER',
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
});

test('classifySelectionText handles empty, whitespace, boundary 600, 601, and internal newlines', () => {
  assert.deepEqual(utils.classifySelectionText(''), { status: 'empty' });
  assert.deepEqual(utils.classifySelectionText('   \n\t  '), { status: 'empty' });
  assert.deepEqual(utils.classifySelectionText(null), { status: 'empty' });

  const exact600 = 'a'.repeat(600);
  assert.deepEqual(utils.classifySelectionText(`  ${exact600}  `), {
    status: 'valid',
    text: exact600
  });

  const over600 = 'a'.repeat(601);
  assert.deepEqual(utils.classifySelectionText(over600), {
    status: 'too-long',
    length: 601
  });

  const multiline = '  Primera línea\nSegunda línea  ';
  assert.deepEqual(utils.classifySelectionText(multiline), {
    status: 'valid',
    text: 'Primera línea\nSegunda línea'
  });
});

test('formatChipPreview collapses whitespace, truncates at 40 code points, and preserves emoji surrogate pairs', () => {
  assert.equal(utils.formatChipPreview('Hola   mundo\n\tbonito'), 'Hola mundo bonito');

  const exact40 = 'a'.repeat(40);
  assert.equal(utils.formatChipPreview(exact40), exact40);

  const fortyOne = 'a'.repeat(41);
  assert.equal(utils.formatChipPreview(fortyOne), `${'a'.repeat(40)}…`);

  const spaceAtCut = `${'a'.repeat(39)} bcdef`;
  assert.equal(utils.formatChipPreview(spaceAtCut), `${'a'.repeat(39)}…`);

  const withEmojiAtBoundary = `${'a'.repeat(39)}😀tail`;
  const preview = utils.formatChipPreview(withEmojiAtBoundary);
  assert.equal(preview, `${'a'.repeat(39)}😀…`);
  assert.equal(Array.from(preview).length, 41);
  assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(preview), false);
});

test('buildChipLabel and buildQueuedChipLabel format labels cleanly', () => {
  assert.equal(utils.buildChipLabel('Concepto clave'), 'Selección: «Concepto clave»');
  assert.equal(utils.buildChipLabel('a'.repeat(45)), `Selección: «${'a'.repeat(40)}…»`);

  assert.equal(
    utils.buildQueuedChipLabel({ quote: 'Checks deterministas', note: 'Esto es lo que quiero que vea' }),
    'Esto es lo que quiero que vea'
  );
  assert.equal(
    utils.buildQueuedChipLabel({ quote: 'Checks deterministas', note: '   ' }),
    '«Checks deterministas»'
  );
});

test('buildPromptPrefix preserves internal newlines in trimmed selection', () => {
  const selected = 'Línea 1\nLínea 2';
  assert.equal(
    utils.buildPromptPrefix(selected),
    'TEXTO QUE HA SELECCIONADO: «Línea 1\nLínea 2»\n\n'
  );
});

test('hasPromptPrefix normalizes NBSP and ProseMirror double newlines so multiline web text matches', () => {
  const selected = 'Primera\u00A0línea\nSegunda línea';
  const proseMirrorInnerText = 'TEXTO QUE HA SELECCIONADO: «Primera línea\n\nSegunda línea»\n\n¿Qué significa?';
  assert.equal(utils.hasPromptPrefix(proseMirrorInnerText, selected), true);
  assert.equal(utils.hasPromptPrefix('¿Qué significa esto?', selected), false);
  assert.equal(utils.hasPromptPrefix('', selected), false);
});

test('formatContextPayload builds clean single-quote and neutral multi-quote payloads', () => {
  const singleNoNote = utils.formatContextPayload([{ quote: 'Ley de conservación', note: '' }]);
  assert.equal(singleNoNote, 'TEXTO QUE HA SELECCIONADO: «Ley de conservación»');

  const singleWithNote = utils.formatContextPayload([
    { quote: 'Ley de conservación', note: 'Dame un ejemplo cotidiano' }
  ]);
  assert.equal(
    singleWithNote,
    'TEXTO QUE HA SELECCIONADO: «Ley de conservación»\nNota sobre esta selección: Dame un ejemplo cotidiano'
  );

  const multi = utils.formatContextPayload([
    { quote: 'Punto A', note: 'Explica A' },
    { quote: 'Punto B', note: '' }
  ]);
  assert.equal(
    multi,
    'TEXTOS SELECCIONADOS:\n\n1. «Punto A»\n   Nota: Explica A\n\n2. «Punto B»'
  );
});

test('settings helpers normalize hostnames, enforce global/per-site mute, and always exclude claude.ai', () => {
  assert.equal(utils.normalizeHostname('https://ES.Wikipedia.org/wiki/IA'), 'es.wikipedia.org');
  assert.equal(utils.normalizeHostname('www.notion.so'), 'www.notion.so');
  assert.equal(utils.normalizeHostname('chrome://extensions'), '');
  assert.equal(utils.normalizeHostname('edge://settings'), '');
  assert.equal(utils.normalizeHostname('about:blank'), '');

  const sanitized = utils.sanitizeSettings({
    enabled: true,
    mutedHosts: ['MAIL.Google.com', 'https://mail.google.com/mail', 'chrome://newtab']
  });
  assert.deepEqual(sanitized, {
    enabled: true,
    mutedHosts: ['mail.google.com']
  });

  assert.equal(utils.isEnabledForHost(sanitized, 'es.wikipedia.org'), true);
  assert.equal(utils.isEnabledForHost(sanitized, 'mail.google.com'), false);
  assert.equal(utils.isEnabledForHost(sanitized, 'claude.ai'), false);
  assert.equal(utils.isEnabledForHost(sanitized, 'sub.claude.ai'), false);
  assert.equal(utils.isEnabledForHost({ enabled: false, mutedHosts: [] }, 'es.wikipedia.org'), false);
  assert.equal(utils.isNotionHost('www.notion.so'), true);
  assert.equal(utils.isNotionHost('myteam.notion.site'), true);
  assert.equal(utils.isNotionHost('app.notion.com'), true);
  assert.equal(utils.isNotionHost('es.wikipedia.org'), false);

  const muted = utils.toggleMutedHost(sanitized, 'es.wikipedia.org');
  assert.equal(utils.isEnabledForHost(muted, 'es.wikipedia.org'), false);
  const unmuted = utils.toggleMutedHost(muted, 'es.wikipedia.org');
  assert.equal(utils.isEnabledForHost(unmuted, 'es.wikipedia.org'), true);
});

test('shouldClearStoredSelection respects expectedId to prevent stale clear race', () => {
  const current = { id: 'id-2', text: 'nuevo', timestamp: 2, sourceInstanceId: 'tab-1' };

  assert.equal(utils.shouldClearStoredSelection(null, undefined), false);
  assert.equal(utils.shouldClearStoredSelection(null, 'id-2'), false);
  assert.equal(utils.shouldClearStoredSelection(current, undefined), true);
  assert.equal(utils.shouldClearStoredSelection(current, null), true);
  assert.equal(utils.shouldClearStoredSelection(current, 'id-2'), true);
  assert.equal(utils.shouldClearStoredSelection(current, 'id-1'), false);
});

test('createSelectionRecord and createQueuedQuoteRecord produce unique ids', () => {
  const rec1 = utils.createSelectionRecord('Texto A', 'tab-1', () => 1000);
  const rec2 = utils.createSelectionRecord('Texto A', 'tab-1', () => 1001);
  assert.notEqual(rec1.id, rec2.id);

  const q = utils.createQueuedQuoteRecord('Cita', '  Mi nota  ', 'tab-1', () => 2000);
  assert.equal(q.quote, 'Cita');
  assert.equal(q.note, 'Mi nota');
  assert.equal(q.sourceInstanceId, 'tab-1');
  assert.equal(q.timestamp, 2000);
  assert.equal(q.provider, 'claude');
  assert.ok(q.id.startsWith('quote-2000-'));

  const qGem = utils.createQueuedQuoteRecord('Cita G', 'Nota G', 'tab-1', () => 2001, 'gemini');
  assert.equal(qGem.provider, 'gemini');
});

test('AI provider helpers identify Claude/Gemini hosts, exclude both from web bar, and filter quotes by provider', () => {
  assert.equal(utils.normalizeAiProvider('gemini'), 'gemini');
  assert.equal(utils.normalizeAiProvider('GEMINI'), 'gemini');
  assert.equal(utils.normalizeAiProvider('claude'), 'claude');
  assert.equal(utils.normalizeAiProvider('unknown'), 'claude');
  assert.equal(utils.normalizeAiProvider(null), 'claude');

  assert.equal(utils.isGeminiHost('gemini.google.com'), true);
  assert.equal(utils.isGeminiHost('https://gemini.google.com/app/123'), true);
  assert.equal(utils.isGeminiHost('claude.ai'), false);
  assert.equal(utils.isAiHost('claude.ai'), true);
  assert.equal(utils.isAiHost('gemini.google.com'), true);
  assert.equal(utils.isAiHost('www.notion.so'), false);

  const settings = utils.sanitizeSettings({
    enabled: true,
    mutedHosts: ['gemini.google.com', 'claude.ai', 'example.com']
  });
  assert.deepEqual(settings.mutedHosts, ['example.com']);
  assert.equal(utils.isEnabledForHost(settings, 'gemini.google.com'), false);
  assert.equal(utils.isEnabledForHost(settings, 'https://gemini.google.com/app'), false);

  const mixed = [
    { id: '1', quote: 'A', provider: 'claude' },
    { id: '2', quote: 'B', provider: 'gemini' },
    { id: '3', quote: 'C' } // legacy record without provider defaults to claude
  ];
  assert.deepEqual(
    utils.filterQuotesForProvider(mixed, 'claude').map((x) => x.id),
    ['1', '3']
  );
  assert.deepEqual(
    utils.filterQuotesForProvider(mixed, 'gemini').map((x) => x.id),
    ['2']
  );
});
