'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  stripWhitespace,
  buildNodeIndex,
  createAnchorFromRangeBounds,
  locateAnchorInIndex
} = require('../shared/text-anchor.js');

function fakeTextNode(id, value) {
  return { id, nodeValue: value };
}

test('buildNodeIndex creates compact per-node entries and locates exact substring across multiple nodes', () => {
  const n1 = fakeTextNode('n1', '  Hola   mundo ');
  const n2 = fakeTextNode('n2', 'cruel y ');
  const n3 = fakeTextNode('n3', 'maravilloso!\n');

  const idx = buildNodeIndex([n1, n2, n3]);
  assert.equal(idx.entries.length, 3);
  assert.equal(idx.strippedText, 'Holamundocruelymaravilloso!');

  // Create anchor for "mundo cruel" starting at 'm' in n1 (offset 9) through 'l' in n2 (offset 5)
  const anchor = createAnchorFromRangeBounds(idx, n1, 9, n2, 5, 10);
  assert.equal(anchor.text, 'mundocruel');
  assert.equal(anchor.prefix, 'Hola');
  assert.equal(anchor.suffix, 'ymaravillo');

  const located = locateAnchorInIndex(idx, anchor, 10);
  assert.ok(located);
  assert.equal(located.startNode, n1);
  assert.equal(located.startOffset, 9);
  assert.equal(located.endNode, n2);
  assert.equal(located.endOffset, 5);
});

test('locateAnchorInIndex disambiguates duplicate occurrences using prefix and suffix context', () => {
  const n1 = fakeTextNode('n1', 'Primero: concepto clave en física. ');
  const n2 = fakeTextNode('n2', 'Segundo: concepto clave en biología.');
  const idx = buildNodeIndex([n1, n2]);

  // Anchor the second "concepto clave" (in n2, offsets 9..23)
  const anchor = createAnchorFromRangeBounds(idx, n2, 9, n2, 23, 15);
  assert.equal(anchor.text, 'conceptoclave');
  assert.ok(anchor.prefix.endsWith('Segundo:'));
  assert.ok(anchor.suffix.startsWith('enbiología'));

  const located = locateAnchorInIndex(idx, anchor, 15);
  assert.ok(located);
  assert.equal(located.startNode, n2);
  assert.equal(located.startOffset, 9);
  assert.equal(located.endNode, n2);
  assert.equal(located.endOffset, 23);
});

test('locateAnchorInIndex tolerates legacy anchors containing spaces and returns null when missing', () => {
  const n1 = fakeTextNode('n1', 'Un texto de ejemplo.');
  const idx = buildNodeIndex([n1]);

  const found = locateAnchorInIndex(idx, {
    text: 'texto de',
    prefix: 'Un ',
    suffix: ' ejemplo'
  });
  assert.ok(found);
  assert.equal(found.startNode, n1);
  assert.equal(found.startOffset, 3);
  assert.equal(found.endOffset, 11);

  assert.equal(locateAnchorInIndex(idx, { text: 'no existe', prefix: '', suffix: '' }), null);
  assert.equal(stripWhitespace(' a \n\t b '), 'ab');
});
