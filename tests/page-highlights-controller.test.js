'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createPageHighlightsController } = require('../shared/page-highlights-controller.js');

function makeHarness() {
  const colorSnapshots = [];
  const controller = createPageHighlightsController({
    applyColorHighlights: (colorMap) => {
      const copy = {};
      for (const [c, ranges] of Object.entries(colorMap)) {
        copy[c] = [...ranges];
      }
      colorSnapshots.push(copy);
    },
    isRangeConnected: (r) => Boolean(r && r.connected !== false)
  });
  return { controller, colorSnapshots };
}

test('groups persistent Notion highlights by color, updates color/note, removes, and hit-tests cleanly', () => {
  const h = makeHarness();
  const r1 = { id: 'r1', connected: true, rects: [{ left: 10, top: 100, right: 200, bottom: 120 }] };
  const r2 = { id: 'r2', connected: true, rects: [{ left: 10, top: 200, right: 200, bottom: 220 }] };

  h.controller.setSavedList([
    { id: 'h1', raw: 'Cita uno', color: 'yellow', note: 'N1', blockId: 'b1', targetId: 't1' },
    { id: 'h2', raw: 'Cita dos', color: 'green', note: '', blockId: 'b2', targetId: 't1' }
  ]);
  assert.deepEqual(
    h.controller.getMissingForRestore().map((x) => x.id),
    ['h1', 'h2']
  );

  h.controller.applyRestoredRanges(new Map([['h1', r1], ['h2', r2]]));
  assert.deepEqual(h.colorSnapshots.at(-1), { yellow: [r1], green: [r2] });
  assert.equal(h.controller.getMissingForRestore().length, 0);

  // Hit-test finds h1 with its metadata and live range
  const hit = h.controller.findAtPoint(80, 110, (r) => r.rects);
  assert.equal(hit.id, 'h1');
  assert.equal(hit.note, 'N1');
  assert.equal(hit.range, r1);
  assert.equal(h.controller.findAtPoint(80, 350, (r) => r.rects), null);

  // Change color of h1 -> moves r1 from yellow to blue
  h.controller.updateHighlight('h1', { color: 'blue', note: 'Editada' });
  assert.deepEqual(h.colorSnapshots.at(-1), { blue: [r1], green: [r2] });
  assert.equal(h.controller.findById('h1').note, 'Editada');

  // If r2 detaches in SPA DOM, ONLY h2 shows up in getMissingForRestore()
  r2.connected = false;
  assert.deepEqual(
    h.controller.getMissingForRestore().map((x) => x.id),
    ['h2']
  );

  // Remove h1 -> clears blue highlight
  h.controller.removeHighlight('h1');
  assert.deepEqual(h.colorSnapshots.at(-1), {});
  assert.equal(h.controller.findById('h1'), null);
});
