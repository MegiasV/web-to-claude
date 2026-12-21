'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isSendButtonElement,
  isExcludedActionButton,
  shouldInterceptKeydown,
  insertTextWithStrategies,
  createClaudeController
} = require('../shared/claude-controller.js');

function makeEvent(overrides = {}) {
  const ev = {
    key: 'Enter',
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    prevented: false,
    stopped: false,
    preventDefault() {
      ev.prevented = true;
    },
    stopImmediatePropagation() {
      ev.stopped = true;
    },
    ...overrides
  };
  return ev;
}

function makeHarness({
  initialEditor = '¿Me explicas esto?',
  attachSucceeds = true,
  prependSucceeds = true,
  setEditorSucceeds = true
} = {}) {
  let editorText = initialEditor;
  const calls = {
    attachedFiles: [],
    prepended: [],
    setEditor: [],
    nativeSend: 0,
    uiUpdates: [],
    publishClearSelection: [],
    publishRemoveQuote: [],
    publishClearAll: []
  };

  const controller = createClaudeController({
    getEditorText: () => editorText,
    attachContextFile: async (content, filename) => {
      calls.attachedFiles.push({ content, filename });
      return attachSucceeds;
    },
    prependPrefixToEditor: (prefix) => {
      calls.prepended.push(prefix);
      if (!prependSucceeds) {
        return false;
      }
      editorText = `${prefix}${editorText}`;
      return true;
    },
    setEditorText: (text) => {
      calls.setEditor.push(text);
      if (!setEditorSucceeds) {
        return false;
      }
      editorText = text;
      return true;
    },
    triggerNativeSend: async () => {
      calls.nativeSend += 1;
      return true;
    },
    onStateUpdated: (snapshot) => calls.uiUpdates.push(snapshot),
    publishClearSelection: (id) => calls.publishClearSelection.push(id),
    publishRemoveQueuedQuote: (id) => calls.publishRemoveQuote.push(id),
    publishClearAllContext: (payload) => calls.publishClearAll.push(payload)
  });

  return {
    controller,
    calls,
    getEditorText: () => editorText,
    setEditorTextValue: (t) => {
      editorText = t;
    }
  };
}

test('isSendButtonElement and isExcludedActionButton handle EN/ES labels and toolbar exclusions', () => {
  assert.equal(isSendButtonElement({ ariaLabel: 'Send message' }), true);
  assert.equal(isSendButtonElement({ ariaLabel: 'Enviar mensaje' }), true);
  assert.equal(isSendButtonElement({ ariaLabel: 'Mandar mensaje' }), true);
  assert.equal(isSendButtonElement({ type: 'submit', ariaLabel: '' }), true);
  assert.equal(isSendButtonElement({ testId: 'send-button' }), true);

  assert.equal(isSendButtonElement({ ariaLabel: 'Send message', disabled: true }), false);
  assert.equal(isSendButtonElement({ ariaLabel: 'Enviar mensaje', ariaDisabled: 'true' }), false);
  assert.equal(isSendButtonElement({ ariaLabel: 'Stop response' }), false);
  assert.equal(isSendButtonElement({ ariaLabel: 'Detener respuesta' }), false);
  assert.equal(isSendButtonElement({ ariaLabel: 'Attach files' }), false);
  assert.equal(isSendButtonElement({ ariaLabel: 'Adjuntar archivo' }), false);
  assert.equal(isExcludedActionButton({ ariaLabel: 'Usar micrófono' }), true);
  assert.equal(isExcludedActionButton({ ariaLabel: 'Modo voz' }), true);
  assert.equal(isExcludedActionButton({ ariaLabel: '' }), false);
});

test('shouldInterceptKeydown handles passive selection, queued quotes with empty editor, and guards', () => {
  const passive = { id: 'sel-1', text: 'texto', timestamp: 1, sourceInstanceId: 'n1' };
  const queued = [{ id: 'q-1', quote: 'cita', note: 'mi nota', timestamp: 2, sourceInstanceId: 'n1' }];

  // Passive selection requires non-empty editor text
  assert.equal(
    shouldInterceptKeydown(makeEvent(), 'Pregunta', { activeSelection: passive, queuedQuotes: [], isBusy: false }),
    true
  );
  assert.equal(
    shouldInterceptKeydown(makeEvent(), '   ', { activeSelection: passive, queuedQuotes: [], isBusy: false }),
    false
  );

  // Queued quote-notes allow sending even if editor is empty
  assert.equal(
    shouldInterceptKeydown(makeEvent(), '', { activeSelection: null, queuedQuotes: queued, isBusy: false }),
    true
  );

  // Modifiers, IME, and busy state are never intercepted
  assert.equal(
    shouldInterceptKeydown(makeEvent({ shiftKey: true }), 'Pregunta', { activeSelection: passive, queuedQuotes: [], isBusy: false }),
    false
  );
  assert.equal(
    shouldInterceptKeydown(makeEvent({ isComposing: true }), 'Pregunta', { activeSelection: passive, queuedQuotes: [], isBusy: false }),
    false
  );
  assert.equal(
    shouldInterceptKeydown(makeEvent(), 'Pregunta', { activeSelection: passive, queuedQuotes: [], isBusy: true }),
    false
  );
});

test('handleKeydown attaches context as seleccion-notion.txt, clears context, and triggers send without cluttering editor', async () => {
  const h = makeHarness({ initialEditor: '¿Me das un ejemplo?', attachSucceeds: true });
  h.controller.syncState({
    selection: { id: 'sel-42', text: 'Segunda ley', timestamp: 10, sourceInstanceId: 'notion-1' },
    queuedQuotes: []
  });

  const ev = makeEvent();
  const intercepted = h.controller.handleKeydown(ev);
  assert.equal(intercepted, true);
  assert.equal(ev.prevented, true);
  assert.equal(ev.stopped, true);

  await h.controller.whenIdle();

  assert.equal(h.calls.attachedFiles.length, 1);
  assert.equal(h.calls.attachedFiles[0].filename, 'seleccion-web.txt');
  assert.equal(h.calls.attachedFiles[0].content, 'TEXTO QUE HA SELECCIONADO: «Segunda ley»');
  // Editor stays clean with only the user's question!
  assert.equal(h.getEditorText(), '¿Me das un ejemplo?');
  assert.equal(h.calls.prepended.length, 0);
  assert.equal(h.calls.nativeSend, 1);
  assert.deepEqual(h.calls.publishClearAll, [{ expectedSelectionId: 'sel-42', expectedQuoteIds: [] }]);
  assert.equal(h.controller.getState().activeSelection, null);
  assert.equal(h.controller.getState().isBusy, false);

  // Single-use: a second Enter passes through untouched
  const ev2 = makeEvent();
  assert.equal(h.controller.handleKeydown(ev2), false);
});

test('falls back cleanly to inline prepend when file attachment is unavailable and still sends', async () => {
  const h = makeHarness({ initialEditor: '¿Por qué?', attachSucceeds: false, prependSucceeds: true });
  h.controller.syncState({
    selection: { id: 'sel-9', text: 'Línea 1\nLínea 2', timestamp: 1, sourceInstanceId: 'n1' },
    queuedQuotes: []
  });

  const ev = makeEvent();
  assert.equal(h.controller.handleKeydown(ev), true);
  await h.controller.whenIdle();

  assert.equal(h.calls.attachedFiles.length, 1);
  assert.equal(h.calls.prepended.length, 1);
  assert.equal(h.getEditorText(), 'TEXTO QUE HA SELECCIONADO: «Línea 1\nLínea 2»\n\n¿Por qué?');
  assert.equal(h.calls.nativeSend, 1);
  assert.equal(h.controller.getState().activeSelection, null);
});

test('sending queued quotes combines all quotes into attachment and populates empty editor with note', async () => {
  const h = makeHarness({ initialEditor: '', attachSucceeds: true });
  h.controller.syncState({
    selection: null,
    queuedQuotes: [
      { id: 'q-1', quote: 'Checks deterministas', note: 'Esto es lo que quiero que vea', timestamp: 1, sourceInstanceId: 'n1' },
      { id: 'q-2', quote: 'Render desde varias vistas', note: '¿Cuántas vistas?', timestamp: 2, sourceInstanceId: 'n1' }
    ]
  });

  const ev = makeEvent();
  assert.equal(h.controller.handleSendButtonClick(ev, { ariaLabel: 'Enviar mensaje' }), true);
  await h.controller.whenIdle();

  assert.equal(h.calls.attachedFiles.length, 1);
  assert.match(h.calls.attachedFiles[0].content, /1\. «Checks deterministas»/);
  assert.match(h.calls.attachedFiles[0].content, /2\. «Render desde varias vistas»/);
  assert.match(h.getEditorText(), /Esto es lo que quiero que vea/);
  assert.equal(h.calls.nativeSend, 1);
  assert.deepEqual(h.calls.publishClearAll, [{ expectedSelectionId: undefined, expectedQuoteIds: ['q-1', 'q-2'] }]);
});

test('executeDirectSend (Ctrl+Intro from Notion) bundles queued quotes + direct quote, sets note, attaches file, and sends', async () => {
  const h = makeHarness({ initialEditor: '', attachSucceeds: true });
  h.controller.syncState({
    selection: null,
    queuedQuotes: [{ id: 'q-1', quote: 'Cita previa', note: 'Nota previa', timestamp: 1, sourceInstanceId: 'n1' }]
  });

  await h.controller.executeDirectSend({
    commandId: 'cmd-1',
    quote: 'Cita directa',
    note: 'Explícame ambas',
    sourceInstanceId: 'n1'
  });

  assert.equal(h.calls.attachedFiles.length, 1);
  assert.match(h.calls.attachedFiles[0].content, /1\. «Cita previa»/);
  assert.match(h.calls.attachedFiles[0].content, /2\. «Cita directa»/);
  assert.equal(h.getEditorText(), 'Explícame ambas');
  assert.equal(h.calls.nativeSend, 1);
  assert.deepEqual(h.calls.publishClearAll, [{ expectedSelectionId: undefined, expectedQuoteIds: ['q-1'] }]);
});

test('dismissing passive selection or individual queued quote updates state and publishes targeted clear', () => {
  const h = makeHarness();
  h.controller.syncState({
    selection: { id: 'sel-1', text: 'Pasiva', timestamp: 1, sourceInstanceId: 'n1' },
    queuedQuotes: [
      { id: 'q-1', quote: 'Uno', note: 'N1', timestamp: 2, sourceInstanceId: 'n1' },
      { id: 'q-2', quote: 'Dos', note: 'N2', timestamp: 3, sourceInstanceId: 'n1' }
    ]
  });

  h.controller.dismissSelection();
  assert.deepEqual(h.calls.publishClearSelection, ['sel-1']);
  assert.equal(h.controller.getState().activeSelection, null);
  assert.equal(h.controller.getState().queuedQuotes.length, 2);

  h.controller.removeQueuedQuote('q-1');
  assert.deepEqual(h.calls.publishRemoveQuote, ['q-1']);
  assert.equal(h.controller.getState().queuedQuotes.length, 1);
  assert.equal(h.controller.getState().queuedQuotes[0].id, 'q-2');

  // Updating note on an existing queued quote id MUST trigger onStateUpdated so the chip text refreshes live
  const updatesBefore = h.calls.uiUpdates.length;
  h.controller.syncState({
    selection: null,
    queuedQuotes: [{ id: 'q-2', quote: 'Dos', note: 'N2 editada', timestamp: 3, sourceInstanceId: 'n1' }]
  });
  assert.equal(h.calls.uiUpdates.length, updatesBefore + 1);
  assert.equal(h.controller.getState().queuedQuotes[0].note, 'N2 editada');
});

test('insertTextWithStrategies never duplicates text when paste handler commits asynchronously (hee -> hee, not heehee)', async () => {
  let editor = '';
  let execCalls = 0;
  let pasteCalls = 0;
  let domCalls = 0;

  // Case 1: execCommand succeeds synchronously -> paste & DOM fallback MUST NOT run
  const ok1 = await insertTextWithStrategies('Que te parece', {
    getEditorText: () => editor,
    tryExecCommand: (t) => {
      execCalls += 1;
      editor += t;
    },
    tryPaste: () => {
      pasteCalls += 1;
      return { defaultPrevented: true };
    },
    tryDomFallback: () => {
      domCalls += 1;
    },
    waitTick: async () => {}
  });
  assert.equal(ok1, true);
  assert.equal(editor, 'Que te parece');
  assert.equal(execCalls, 1);
  assert.equal(pasteCalls, 0);
  assert.equal(domCalls, 0);

  // Case 2: execCommand is a no-op, paste handler handles event asynchronously on next tick -> DOM fallback MUST NOT run
  editor = '';
  execCalls = 0;
  pasteCalls = 0;
  domCalls = 0;
  let pendingPasteCommit = null;

  const ok2 = await insertTextWithStrategies('hee', {
    getEditorText: () => editor,
    tryExecCommand: () => {
      execCalls += 1;
    },
    tryPaste: (t) => {
      pasteCalls += 1;
      pendingPasteCommit = () => {
        editor += t;
      };
      return { defaultPrevented: true };
    },
    tryDomFallback: (t) => {
      domCalls += 1;
      editor += t;
    },
    waitTick: async () => {
      if (pendingPasteCommit) {
        const fn = pendingPasteCommit;
        pendingPasteCommit = null;
        fn();
      }
    }
  });
  assert.equal(ok2, true);
  assert.equal(editor, 'hee');
  assert.equal(pasteCalls, 1);
  assert.equal(domCalls, 0);
});

test('isSendButtonElement recognizes Gemini send-button class and excludes Gemini toolbar actions', () => {
  assert.equal(isSendButtonElement({ className: 'mdc-icon-button send-button submit', ariaLabel: '' }), true);
  assert.equal(
    isSendButtonElement({ className: 'send-button', disabled: true, ariaLabel: 'Send message' }),
    false
  );
  assert.equal(
    isSendButtonElement({ className: 'send-button', ariaDisabled: 'true', ariaLabel: 'Enviar' }),
    false
  );
  assert.equal(isExcludedActionButton({ ariaLabel: 'Open upload file menu' }), true);
  assert.equal(isExcludedActionButton({ ariaLabel: 'Subir archivo' }), true);
  assert.equal(isExcludedActionButton({ ariaLabel: 'Microphone' }), true);
});

test('createClaudeController scopes queued quotes to its configured provider without affecting the other AI', async () => {
  const calls = { attachedFiles: [], publishClearAll: [], uiUpdates: [] };
  let editor = 'Explícamelo';
  const geminiCtrl = createClaudeController({
    provider: 'gemini',
    getEditorText: () => editor,
    attachContextFile: async (content, filename) => {
      calls.attachedFiles.push({ content, filename });
      return true;
    },
    prependPrefixToEditor: () => true,
    setEditorText: (t) => {
      editor = t;
      return true;
    },
    triggerNativeSend: async () => true,
    onStateUpdated: (snap) => calls.uiUpdates.push(snap),
    publishClearAllContext: (p) => calls.publishClearAll.push(p)
  });

  geminiCtrl.syncState({
    selection: null,
    queuedQuotes: [
      { id: 'c-1', quote: 'Solo Claude', note: 'Nota C', provider: 'claude' },
      { id: 'g-1', quote: 'Solo Gemini', note: 'Nota G', provider: 'gemini' }
    ]
  });

  assert.deepEqual(
    geminiCtrl.getState().queuedQuotes.map((q) => q.id),
    ['g-1']
  );

  const ev = makeEvent();
  assert.equal(geminiCtrl.handleKeydown(ev), true);
  await geminiCtrl.whenIdle();

  assert.equal(calls.attachedFiles.length, 1);
  assert.match(calls.attachedFiles[0].content, /Solo Gemini/);
  assert.doesNotMatch(calls.attachedFiles[0].content, /Solo Claude/);
  assert.deepEqual(calls.publishClearAll, [{ expectedSelectionId: undefined, expectedQuoteIds: ['g-1'] }]);
});

