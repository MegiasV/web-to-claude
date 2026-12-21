(function (root) {
  'use strict';

  const DEFAULT_CONTEXT = 40;

  function stripWhitespace(str) {
    return String(str ?? '').replace(/\s+/g, '');
  }

  function countNonWhitespaceBefore(raw, offset) {
    const limit = Math.max(0, Math.min(offset, raw.length));
    let count = 0;
    for (let i = 0; i < limit; i += 1) {
      if (!/\s/.test(raw[i])) {
        count += 1;
      }
    }
    return count;
  }

  function mapStrippedOffsetToRawOffset(raw, targetStrippedIndex, isEndInclusive) {
    let seen = 0;
    for (let i = 0; i < raw.length; i += 1) {
      if (/\s/.test(raw[i])) {
        continue;
      }
      if (seen === targetStrippedIndex) {
        return isEndInclusive ? i + 1 : i;
      }
      seen += 1;
    }
    return raw.length;
  }

  function buildNodeIndex(textNodes) {
    const entries = [];
    const chunks = [];
    let cursor = 0;

    for (const node of textNodes || []) {
      const raw = String(node?.nodeValue ?? '');
      if (!raw) {
        continue;
      }
      const stripped = stripWhitespace(raw);
      if (!stripped) {
        continue;
      }
      const start = cursor;
      cursor += stripped.length;
      entries.push({
        node,
        raw,
        strippedStart: start,
        strippedEnd: cursor
      });
      chunks.push(stripped);
    }

    return {
      entries,
      strippedText: chunks.join('')
    };
  }

  function findEntryForStrippedPos(entries, pos) {
    let lo = 0;
    let hi = entries.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const e = entries[mid];
      if (pos < e.strippedStart) {
        hi = mid - 1;
      } else if (pos >= e.strippedEnd) {
        lo = mid + 1;
      } else {
        return e;
      }
    }
    return null;
  }

  function createAnchorFromRangeBounds(index, startNode, startOffset, endNode, endOffset, contextLen = DEFAULT_CONTEXT) {
    if (!index || !index.entries.length) {
      return null;
    }
    let startPos = -1;
    let endPos = -1;

    for (const entry of index.entries) {
      if (entry.node === startNode) {
        startPos = entry.strippedStart + countNonWhitespaceBefore(entry.raw, startOffset);
      }
      if (entry.node === endNode) {
        endPos = entry.strippedStart + countNonWhitespaceBefore(entry.raw, endOffset);
      }
      if (startPos !== -1 && endPos !== -1) {
        break;
      }
    }

    if (startPos < 0 || endPos <= startPos) {
      return null;
    }

    return {
      text: index.strippedText.slice(startPos, endPos),
      prefix: index.strippedText.slice(Math.max(0, startPos - contextLen), startPos),
      suffix: index.strippedText.slice(endPos, endPos + contextLen)
    };
  }

  function createAnchorFromDomRange(index, range, contextLen = DEFAULT_CONTEXT) {
    if (!index || !index.entries.length || !range || typeof range.comparePoint !== 'function') {
      return null;
    }

    // Fast path when range endpoints are text nodes already in the index.
    const fast = createAnchorFromRangeBounds(
      index,
      range.startContainer,
      range.startOffset,
      range.endContainer,
      range.endOffset,
      contextLen
    );
    if (fast) {
      return fast;
    }

    // General DOM path when range endpoints are element nodes: binary search over node entries.
    const entries = index.entries;
    let startPos = -1;
    let endPos = -1;

    for (const entry of entries) {
      const cmpStart = range.comparePoint(entry.node, 0);
      const cmpEnd = range.comparePoint(entry.node, entry.raw.length);
      if (cmpEnd < 0) {
        continue;
      }
      if (cmpStart > 0) {
        break;
      }
      if (startPos === -1) {
        let localStart = 0;
        if (cmpStart < 0) {
          for (let i = 0; i < entry.raw.length; i += 1) {
            if (range.comparePoint(entry.node, i) >= 0) {
              localStart = i;
              break;
            }
          }
        }
        startPos = entry.strippedStart + countNonWhitespaceBefore(entry.raw, localStart);
      }
      if (cmpEnd <= 0) {
        endPos = entry.strippedEnd;
      } else {
        let localEnd = entry.raw.length;
        for (let i = 0; i <= entry.raw.length; i += 1) {
          if (range.comparePoint(entry.node, i) > 0) {
            localEnd = Math.max(0, i - 1);
            break;
          }
        }
        endPos = entry.strippedStart + countNonWhitespaceBefore(entry.raw, localEnd);
        break;
      }
    }

    if (startPos < 0 || endPos <= startPos) {
      return null;
    }

    return {
      text: index.strippedText.slice(startPos, endPos),
      prefix: index.strippedText.slice(Math.max(0, startPos - contextLen), startPos),
      suffix: index.strippedText.slice(endPos, endPos + contextLen)
    };
  }

  function matchFromEnd(a, b) {
    let k = 0;
    while (k < a.length && k < b.length && a[a.length - 1 - k] === b[b.length - 1 - k]) {
      k += 1;
    }
    return k;
  }

  function matchFromStart(a, b) {
    let k = 0;
    while (k < a.length && k < b.length && a[k] === b[k]) {
      k += 1;
    }
    return k;
  }

  function locateAnchorInIndex(index, anchor, contextLen = DEFAULT_CONTEXT) {
    if (!index || !index.entries.length || !anchor) {
      return null;
    }
    const needle = stripWhitespace(anchor.text);
    if (!needle) {
      return null;
    }

    const prefix = stripWhitespace(anchor.prefix);
    const suffix = stripWhitespace(anchor.suffix);
    const haystack = index.strippedText;

    let bestPos = -1;
    let bestScore = -1;

    for (let pos = haystack.indexOf(needle); pos !== -1; pos = haystack.indexOf(needle, pos + 1)) {
      const end = pos + needle.length;
      const score =
        matchFromEnd(haystack.slice(Math.max(0, pos - contextLen), pos), prefix) +
        matchFromStart(haystack.slice(end, end + contextLen), suffix);
      if (score > bestScore) {
        bestScore = score;
        bestPos = pos;
      }
    }

    if (bestPos === -1) {
      return null;
    }

    const lastPos = bestPos + needle.length - 1;
    const startEntry = findEntryForStrippedPos(index.entries, bestPos);
    const endEntry = findEntryForStrippedPos(index.entries, lastPos);
    if (!startEntry || !endEntry) {
      return null;
    }

    return {
      startNode: startEntry.node,
      startOffset: mapStrippedOffsetToRawOffset(startEntry.raw, bestPos - startEntry.strippedStart, false),
      endNode: endEntry.node,
      endOffset: mapStrippedOffsetToRawOffset(endEntry.raw, lastPos - endEntry.strippedStart, true)
    };
  }

  const api = {
    DEFAULT_CONTEXT,
    stripWhitespace,
    buildNodeIndex,
    createAnchorFromRangeBounds,
    createAnchorFromDomRange,
    locateAnchorInIndex
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.NotionClaudeTextAnchor = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
