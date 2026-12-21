'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createNotionController, classifyHoverPointer } = require('../shared/notion-controller.js');

function makeHarness(overrides = {}) {
  const calls = {
    applyHighlight: [],
    clearHighlight: 0,
    publishQueuedQuote: [],
    publishSendNow: [],
    popupTargets: []
  };

  let focused = true;
  let nativeSel = null;
  let multiBlockSel = null;

  const controller = createNotionController({
    instanceId: overrides.instanceId || 'notion-1',
    hasFocus: () => focused,
    getNativeSelection: () => nativeSel,
    getMultiBlockSelection: () => multiBlockSel,
    applyHighlight: (ranges) => calls.applyHighlight.push([...ranges]),
    clearHighlight: () => {
      calls.clearHighlight += 1;
    },
    publishQueuedQuote: (quote, note, ranges, pendingKey) =>
      calls.publishQueuedQuote.push({ quote, note, ranges, pendingKey }),
    publishSendNow: (quote, note, ranges) => calls.publishSendNow.push({ quote, note, ranges }),
    onPopupTargetChanged: (target) => calls.popupTargets.push(target)
  });

  return {
    controller,
    calls,
    setFocused(val) {
      focused = val;
    },
    setNative(val) {
      nativeSel = val;
    },
    setMultiBlock(val) {
      multiBlockSel = val;
    }
  };
}

test('selecting text in Notion shows popup target WITHOUT applying amber highlight automatically', () => {
  const h = makeHarness();
  const fakeRange = { id: 'r1' };
  h.setNative({ text: '  Apunte importante  ', ranges: [fakeRange] });

  h.controller.onSelectionChange();
  assert.equal(h.calls.applyHighlight.length, 0);
  assert.equal(h.controller.getState().hasHighlight, false);
  assert.equal(h.controller.getState().activeText, 'Apunte importante');
  assert.deepEqual(h.calls.popupTargets.at(-1), { text: 'Apunte importante', ranges: [fakeRange] });
});

test('clicking Preguntar a Claude (setPopupOpen true) applies highlight and preserves it while typing; closing removes it', () => {
  const h = makeHarness();
  const fakeRange = { id: 'r1' };
  h.setNative({ text: 'Definición clave', ranges: [fakeRange] });
  h.controller.onSelectionChange();
  assert.equal(h.calls.applyHighlight.length, 0);

  // Opening the Responder card activates the amber highlight
  h.controller.setPopupOpen(true);
  assert.deepEqual(h.calls.applyHighlight.at(-1), [fakeRange]);
  assert.equal(h.controller.getState().hasHighlight, true);

  // Browser clears native blue selection when focus enters the card textarea -> amber highlight stays!
  h.setNative(null);
  h.controller.onSelectionChange();
  assert.equal(h.calls.clearHighlight, 0);
  assert.equal(h.controller.getState().hasHighlight, true);

  // Closing the card without queueing removes the temporary amber highlight
  h.controller.setPopupOpen(false);
  assert.equal(h.calls.clearHighlight, 1);
  assert.equal(h.controller.getState().hasHighlight, false);
});

test('queueing a quote keeps it highlighted while future passive selections stay unhighlighted until opted in', () => {
  const h = makeHarness();
  const r1 = { id: 'r1' };
  const r2 = { id: 'r2' };

  h.setNative({ text: 'Primera cita', ranges: [r1] });
  h.controller.onSelectionChange();
  h.controller.setPopupOpen(true);

  const queued = h.controller.queueCurrentSelection('Explicar la primera');
  assert.equal(h.calls.publishQueuedQuote.length, 1);
  assert.equal(h.calls.publishQueuedQuote[0].quote, 'Primera cita');
  assert.equal(h.calls.publishQueuedQuote[0].note, 'Explicar la primera');

  // Confirm from background -> still highlighted with zero flicker (clearHighlight never called)
  h.controller.registerQueuedQuoteRanges('quote-1', [r1], queued.pendingKey);
  assert.equal(h.calls.clearHighlight, 0);
  assert.deepEqual(h.calls.applyHighlight.at(-1), [r1]);

  // Making a second normal selection in Notion must NOT highlight r2 yet — only r1 stays highlighted!
  h.setNative({ text: 'Segunda cita', ranges: [r2] });
  h.controller.onSelectionChange();
  assert.deepEqual(h.calls.applyHighlight.at(-1), [r1]);

  // Clicking Preguntar a Claude on the second selection highlights BOTH r1 and r2
  h.controller.setPopupOpen(true);
  assert.deepEqual(h.calls.applyHighlight.at(-1), [r1, r2]);

  // Dismissing quote-1 from Claude leaves only r2 while popup is open, and none once closed
  h.controller.syncQueuedQuotes([]);
  assert.deepEqual(h.calls.applyHighlight.at(-1), [r2]);
  h.controller.setPopupOpen(false);
  assert.equal(h.calls.clearHighlight, 1);
});

test('sendCurrentSelectionNow clears the temporary highlight and closes popup', () => {
  const h = makeHarness();
  const r1 = { id: 'r1' };
  h.setNative({ text: 'Texto directo', ranges: [r1] });
  h.controller.onSelectionChange();
  h.controller.setPopupOpen(true);
  assert.equal(h.controller.getState().hasHighlight, true);

  h.controller.sendCurrentSelectionNow('¿Me das un ejemplo?');
  assert.equal(h.calls.publishSendNow.length, 1);
  assert.equal(h.controller.getState().isPopupOpen, false);
  assert.equal(h.controller.getState().hasHighlight, false);
  assert.equal(h.calls.clearHighlight, 1);
});

test('selecting > 600 chars hides popup pill without touching existing queued highlights', () => {
  const h = makeHarness();
  const rQueued = { id: 'rq' };
  h.controller.registerQueuedQuoteRanges('q-1', [rQueued]);

  h.setNative({ text: 'x'.repeat(601), ranges: [{ id: 'r2' }] });
  h.controller.onSelectionChange();

  assert.equal(h.calls.popupTargets.at(-1), null);
  assert.equal(h.calls.clearHighlight, 0);
  assert.deepEqual(h.calls.applyHighlight.at(-1), [rQueued]);
});

test('Escape closes open card and clears its temporary highlight while keeping queued quotes', () => {
  const h = makeHarness();
  const rQueued = { id: 'rq' };
  const rNew = { id: 'rn' };
  h.controller.registerQueuedQuoteRanges('q-1', [rQueued]);

  h.setNative({ text: 'Texto nuevo', ranges: [rNew] });
  h.controller.onSelectionChange();
  h.controller.setPopupOpen(true);
  assert.deepEqual(h.calls.applyHighlight.at(-1), [rQueued, rNew]);

  h.controller.onKeyUp('Escape');
  assert.equal(h.controller.getState().isPopupOpen, false);
  assert.deepEqual(h.calls.applyHighlight.at(-1), [rQueued]);
  assert.equal(h.calls.popupTargets.at(-1), null);
});

test('multi-block halo selection on pointerUp shows popup pill without auto-highlighting', () => {
  const h = makeHarness();
  h.controller.onPointerDown();
  h.setNative(null);
  const multiRanges = [{ id: 'b1' }, { id: 'b2' }];
  h.setMultiBlock({ text: 'Bloque uno\nBloque dos', ranges: multiRanges });
  h.controller.onPointerUp();

  assert.equal(h.calls.applyHighlight.length, 0);
  assert.deepEqual(h.calls.popupTargets.at(-1), {
    text: 'Bloque uno\nBloque dos',
    ranges: multiRanges
  });
});

test('findQueuedEntryAtPoint locates hovered queued highlight with its note and returns null outside', () => {
  const h = makeHarness();
  const r1 = { id: 'r1', rects: [{ left: 100, top: 200, right: 400, bottom: 224 }] };
  const r2 = { id: 'r2', rects: [{ left: 100, top: 300, right: 350, bottom: 324 }] };

  h.controller.registerQueuedQuoteRanges('q-1', [r1], null, { quote: 'Cita 1', note: 'hola' });
  h.controller.registerQueuedQuoteRanges('q-2', [r2], null, { quote: 'Cita 2', note: 'segunda nota' });

  const getRects = (range) => range.rects;

  const hit1 = h.controller.findQueuedEntryAtPoint(180, 210, getRects);
  assert.equal(hit1.id, 'q-1');
  assert.equal(hit1.note, 'hola');
  assert.equal(hit1.quote, 'Cita 1');

  const hit2 = h.controller.findQueuedEntryAtPoint(250, 315, getRects);
  assert.equal(hit2.id, 'q-2');
  assert.equal(hit2.note, 'segunda nota');

  const miss = h.controller.findQueuedEntryAtPoint(50, 50, getRects);
  assert.equal(miss, null);

  // Removing q-1 via syncQueuedQuotes means hover no longer hits it
  h.controller.syncQueuedQuotes([{ id: 'q-2', quote: 'Cita 2', note: 'nota actualizada' }]);
  assert.equal(h.controller.findQueuedEntryAtPoint(180, 210, getRects), null);
  assert.equal(h.controller.findQueuedEntryAtPoint(250, 315, getRects).note, 'nota actualizada');

  // Local inline edit updates entry note immediately
  assert.equal(h.controller.updateQueuedEntryNote('q-2', '  editada inline  '), true);
  assert.equal(h.controller.findQueuedEntryAtPoint(250, 315, getRects).note, 'editada inline');
});

test('classifyHoverPointer keeps card on highlight/card/bridge and hides immediately once pointer moves away', () => {
  const highlightRect = { left: 100, top: 200, right: 400, bottom: 240 };
  const cardRect = { left: 120, top: 140, right: 380, bottom: 190 };

  // Directly over the hover card -> keep
  assert.equal(classifyHoverPointer(200, 165, highlightRect, cardRect), 'keep');
  // Inside the 10px bridge directly between card bottom (190) and highlight top (200) -> grace
  assert.equal(classifyHoverPointer(200, 195, highlightRect, cardRect), 'grace');
  // Moved below the highlight -> hide immediately
  assert.equal(classifyHoverPointer(200, 260, highlightRect, cardRect), 'hide');
  // Moved far to the right of both -> hide immediately
  assert.equal(classifyHoverPointer(460, 215, highlightRect, cardRect), 'hide');
  // Moved above the card -> hide immediately
  assert.equal(classifyHoverPointer(200, 110, highlightRect, cardRect), 'hide');
});

test('setEnabled(false) suppresses popup pill on selections and clears open candidate without breaking queued highlights', () => {
  const h = makeHarness();
  const r1 = { id: 'r1' };
  h.controller.setEnabled(false);
  h.setNative({ text: 'Texto en web silenciada', ranges: [r1] });
  h.controller.onSelectionChange();

  assert.equal(h.controller.getState().activeText, null);
  assert.equal(h.calls.popupTargets.at(-1), null);

  // Re-enabling immediately allows selections again
  h.controller.setEnabled(true);
  h.controller.onSelectionChange();
  assert.equal(h.controller.getState().activeText, 'Texto en web silenciada');
  assert.deepEqual(h.calls.popupTargets.at(-1), { text: 'Texto en web silenciada', ranges: [r1] });
});

test('does not show popup while dragging (pointerDown) and reveals it only after pointerUp', () => {
  const h = makeHarness();
  const r1 = { id: 'r1' };
  const r2 = { id: 'r2' };

  // User presses mouse button and drags across text
  h.controller.onPointerDown();
  assert.equal(h.controller.getState().pointerDown, true);

  h.setNative({ text: 'Texto parcial', ranges: [r1] });
  h.controller.onSelectionChange();
  assert.equal(h.calls.popupTargets.length, 0);
  assert.equal(h.controller.getState().activeText, null);

  // Continues dragging to a longer selection -> still hidden
  h.setNative({ text: 'Texto parcial completo', ranges: [r2] });
  h.controller.onSelectionChange();
  assert.equal(h.calls.popupTargets.length, 0);
  assert.equal(h.controller.getState().activeText, null);

  // Releases mouse button -> popup appears with the final selection
  h.controller.onPointerUp();
  assert.equal(h.controller.getState().pointerDown, false);
  assert.equal(h.controller.getState().activeText, 'Texto parcial completo');
  assert.deepEqual(h.calls.popupTargets.at(-1), {
    text: 'Texto parcial completo',
    ranges: [r2]
  });

  // Starting a new drag hides the previous popup immediately
  h.controller.onPointerDown();
  assert.equal(h.calls.popupTargets.at(-1), null);
  assert.equal(h.controller.getState().activeText, null);

  // pointercancel resets pointerDown without showing a popup
  h.controller.onPointerCancel();
  assert.equal(h.controller.getState().pointerDown, false);
  assert.equal(h.calls.popupTargets.at(-1), null);
});

test('separates Claude and Gemini highlight ranges via applyProviderHighlights (warm amber vs soft blue)', () => {
  const providerHighlightCalls = [];
  const published = [];
  let nativeSel = null;

  const ctrl = createNotionController({
    hasFocus: () => true,
    getNativeSelection: () => nativeSel,
    getMultiBlockSelection: () => null,
    applyProviderHighlights: (byProvider) =>
      providerHighlightCalls.push({
        claude: [...byProvider.claude],
        gemini: [...byProvider.gemini]
      }),
    publishQueuedQuote: (quote, note, ranges, pendingKey, provider) =>
      published.push({ quote, note, ranges, pendingKey, provider })
  });

  const rClaude = { id: 'rc' };
  const rGemini = { id: 'rg' };

  // Active provider defaults to claude -> opening card highlights under claude
  nativeSel = { text: 'Texto para Claude', ranges: [rClaude] };
  ctrl.onSelectionChange();
  ctrl.setPopupOpen(true);
  assert.deepEqual(providerHighlightCalls.at(-1), { claude: [rClaude], gemini: [] });

  const q1 = ctrl.queueCurrentSelection('Pregunta Claude');
  assert.equal(published[0].provider, 'claude');
  ctrl.registerQueuedQuoteRanges('q-c', [rClaude], q1.pendingKey, {
    quote: 'Texto para Claude',
    note: 'Pregunta Claude',
    provider: 'claude'
  });

  // Switch active provider to gemini -> opening card highlights rGemini under gemini while rClaude stays under claude
  ctrl.setActiveProvider('gemini');
  nativeSel = { text: 'Texto para Gemini', ranges: [rGemini] };
  ctrl.onSelectionChange();
  ctrl.setPopupOpen(true);
  assert.deepEqual(providerHighlightCalls.at(-1), { claude: [rClaude], gemini: [rGemini] });

  const q2 = ctrl.queueCurrentSelection('Pregunta Gemini');
  assert.equal(published[1].provider, 'gemini');
  ctrl.registerQueuedQuoteRanges('q-g', [rGemini], q2.pendingKey, {
    quote: 'Texto para Gemini',
    note: 'Pregunta Gemini',
    provider: 'gemini'
  });
  assert.deepEqual(providerHighlightCalls.at(-1), { claude: [rClaude], gemini: [rGemini] });

  // Dismissing Gemini quote clears only gemini highlight; Claude highlight remains untouched
  ctrl.syncQueuedQuotes([{ id: 'q-c', quote: 'Texto para Claude', note: 'Pregunta Claude', provider: 'claude' }]);
  assert.deepEqual(providerHighlightCalls.at(-1), { claude: [rClaude], gemini: [] });
});




