'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeSearchText,
  resolveParentPaths,
  recordRecentPage,
  togglePinnedPage,
  buildPickerSections
} = require('../shared/page-picker.js');

test('normalizeSearchText strips Spanish accents and lowercases cleanly', () => {
  assert.equal(normalizeSearchText('Viaje a Córdoba — Atención!'), 'viaje a cordoba — atencion!');
  assert.equal(normalizeSearchText('  ÉXITO  '), 'exito');
});

test('resolveParentPaths resolves page and database parents up to 2 levels and avoids cycles', () => {
  const containers = [
    { id: 'db-1111', title: 'Diario', parentId: null },
    { id: 'root-2222', title: 'Estudio', parentId: null },
    { id: 'sub-3333', title: 'IA', parentId: 'root-2222' }
  ];
  const pages = [
    { id: 'p-1', title: '2026-12-21', icon: '📄', parentId: 'db1111', lastEditedTime: '2026-12-21T10:00:00Z' },
    { id: 'p-2', title: 'Self-Attention', icon: '📄', parentId: 'sub-3333', lastEditedTime: '2026-12-20T10:00:00Z' },
    { id: 'p-3', title: 'Viaje Cordoba', icon: '📄', parentId: null, lastEditedTime: '2026-12-19T10:00:00Z' },
    // Self-referential cycle safety check
    { id: 'p-cyc', title: 'Loop', icon: '📄', parentId: 'p-cyc', lastEditedTime: '2026-12-18T10:00:00Z' }
  ];

  const resolved = resolveParentPaths(pages, containers);
  assert.equal(resolved[0].parentPath, 'Diario');
  assert.equal(resolved[1].parentPath, 'Estudio › IA');
  assert.equal(resolved[2].parentPath, '');
  assert.equal(resolved[3].parentPath, '');
});

test('buildPickerSections groups Pinned, Recents, and All sorted A-Z or by lastEditedTime without duplicates', () => {
  const pages = [
    { id: 'p1', title: 'Viaje Cordoba', icon: '📄', parentPath: '', lastEditedTime: '2026-12-21T12:00:00Z' },
    { id: 'p2', title: 'FER', icon: '🤖', parentPath: '', lastEditedTime: '2026-12-10T12:00:00Z' },
    { id: 'p3', title: 'Self-Attention', icon: '📄', parentPath: 'Apuntes IA', lastEditedTime: '2026-12-15T12:00:00Z' },
    { id: 'p4', title: 'Árboles de decisión', icon: '📄', parentPath: 'Apuntes IA', lastEditedTime: '2026-12-19T12:00:00Z' },
    { id: 'p5', title: 'MOJACAR', icon: '📄', parentPath: '', lastEditedTime: '2026-12-20T12:00:00Z' }
  ];

  const alpha = buildPickerSections({
    pages,
    pinnedIds: ['p2'],
    recentIds: ['p3', 'p2'], // p2 is already pinned -> must NOT repeat in Recents
    query: '',
    sortMode: 'alpha'
  });

  assert.deepEqual(alpha.sections.map((s) => s.id), ['pinned', 'recent', 'all']);
  assert.deepEqual(alpha.sections[0].items.map((p) => p.id), ['p2']);
  assert.deepEqual(alpha.sections[1].items.map((p) => p.id), ['p3']);
  // Remaining in A-Z Spanish order: Árboles de decisión, MOJACAR, Viaje Cordoba
  assert.deepEqual(alpha.sections[2].items.map((p) => p.id), ['p4', 'p5', 'p1']);
  assert.equal(alpha.flatItems.length, 5);

  const edited = buildPickerSections({
    pages,
    pinnedIds: ['p2'],
    recentIds: ['p3'],
    query: '',
    sortMode: 'edited'
  });
  // Remaining in descending lastEditedTime: p1 (21), p5 (20), p4 (19)
  assert.deepEqual(edited.sections[2].items.map((p) => p.id), ['p1', 'p5', 'p4']);
});

test('buildPickerSections performs accent-insensitive multi-token search across title and parentPath', () => {
  const pages = [
    { id: 'p1', title: 'Viaje a Córdoba', icon: '📄', parentPath: 'Vacaciones', lastEditedTime: '2026-12-21T12:00:00Z' },
    { id: 'p2', title: 'Self-Attention y Multi-Head', icon: '📄', parentPath: 'Apuntes IA', lastEditedTime: '2026-12-20T12:00:00Z' },
    { id: 'p3', title: 'MOJACAR', icon: '📄', parentPath: 'Vacaciones', lastEditedTime: '2026-12-19T12:00:00Z' }
  ];

  const q1 = buildPickerSections({ pages, pinnedIds: [], recentIds: [], query: 'cordoba' });
  assert.deepEqual(q1.flatItems.map((p) => p.id), ['p1']);

  const q2 = buildPickerSections({ pages, pinnedIds: [], recentIds: [], query: 'self multi' });
  assert.deepEqual(q2.flatItems.map((p) => p.id), ['p2']);

  // Matches parentPath too (sorted A-Z: MOJACAR before Viaje a Córdoba)
  const q3 = buildPickerSections({ pages, pinnedIds: [], recentIds: [], query: 'vacaciones' });
  assert.deepEqual(q3.flatItems.map((p) => p.id), ['p3', 'p1']);
});

test('recordRecentPage and togglePinnedPage update lists cleanly without duplicates', () => {
  let recents = [];
  recents = recordRecentPage(recents, 'a', 3);
  recents = recordRecentPage(recents, 'b', 3);
  recents = recordRecentPage(recents, 'c', 3);
  recents = recordRecentPage(recents, 'a', 3);
  assert.deepEqual(recents, ['a', 'c', 'b']);
  recents = recordRecentPage(recents, 'd', 3);
  assert.deepEqual(recents, ['d', 'a', 'c']);

  let pinned = togglePinnedPage([], 'p1');
  assert.deepEqual(pinned, ['p1']);
  pinned = togglePinnedPage(pinned, 'p2');
  assert.deepEqual(pinned, ['p1', 'p2']);
  pinned = togglePinnedPage(pinned, 'p1');
  assert.deepEqual(pinned, ['p2']);
});
