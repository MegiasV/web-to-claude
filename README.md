# Web-to-claude

**Highlight anywhere on the web. Ask Claude or Gemini (zero AI APIs) or save straight to Notion.**

[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-2ea44f?style=flat-square)](package.json)
[![Tests](https://img.shields.io/badge/Tests-51%20passing%20(node%20--test)-2ea44f?style=flat-square)](tests/)
[![License: MIT](https://img.shields.io/badge/License-MIT-e0a100?style=flat-square)](LICENSE)

Web-to-claude is a lightweight, zero-dependency Chromium extension (Chrome, Edge, Brave, Arc) built for studying and researching across the web alongside **claude.ai**, **gemini.google.com**, and **Notion**.

It brings Claude's native inline *Reply* UX to **any web page**—letting you highlight text, write a note, stack multiple quotes into `claude.ai` or `gemini.google.com` using your existing web subscriptions (**no Anthropic or Gemini API keys or extra billing**), or persist color-coded highlights and notes to Notion without mutating the host page's DOM.

---

## Why I Built This

Studying technical documentation, articles, and Notion notes with an AI tutor usually means constant copy-pasting, cluttered chat bubbles, and fragile browser highlighters that inject `<mark>` tags into React/Next.js pages (breaking hydration and causing lag).

Web-to-claude solves both problems in one cohesive, native-feeling extension:

- **Zero DOM mutation:** All highlights—warm cream for Claude quotes, soft blue for Gemini quotes, and persistent multi-color Notion highlights—are rendered with the browser's **CSS Custom Highlight API** (`CSS.highlights`).
- **Zero AI APIs:** Context is delivered directly into your open `claude.ai` or `gemini.google.com` tab as a clean native `.txt` attachment (`seleccion-web.txt`, with automatic inline fallback), keeping your chat history readable and using your existing web subscriptions.
- **Zero runtime dependencies & zero build step:** Pure ES2022 JavaScript with UMD-lite modules that run directly in Chrome MV3 and are unit-tested with Node's built-in test runner (`node --test`).

---

## Key Features

### 1. Web → Claude & Gemini Study Bridge (No API Required)
- **Smart auto-detected AI target + 1-click switch:** Automatically targets whichever AI tab (`claude.ai` or `gemini.google.com`) you focused last, and lets you switch in 1 click directly from the floating bar (`▾`) or the toolbar popup.
- **Discreet floating action bar** below any text selection (never overlaps Notion's top formatting bar, hides while dragging, and ignores `<input>` / `<textarea>` form fields).
- **Opt-in highlighting with per-AI tint:** Selecting text never auto-highlights until you click **Preguntar a Claude ↩** (warm `#FEF0D0` tint) or **Preguntar a Gemini ↩** (soft bluish tint).
- **Provider-isolated stackable quote chips (`Enter` / `+`):** Queue multiple quotes and notes—even across different websites—into `claude.ai` or `gemini.google.com` as dismissible chips above the composer (`💬 … ✕`), isolated cleanly per AI when both are open side by side.
- **Direct send (`Ctrl + Enter` / `↑`):** Send a highlighted passage and note straight to your active Claude or Gemini tab without switching windows.
- **Clean `.txt` attachment delivery with automatic fallback:** Attempts native `seleccion-web.txt` attachment via file input / paste / drag-and-drop and seamlessly falls back to inline ProseMirror / Quill insertion when needed.

### 2. Persistent Web → Notion Highlighter
- **4 quick highlight colors** (warm amber, green, blue, pink) + optional note, synced to your chosen Notion page via the official Notion API (`ntn_…` integration token).
- **Smooth inline-editable hover card:** Hover any highlight to view or click-to-edit your note in place with live sync to Claude/Notion, change highlight color, jump to the Notion block (`↗`), send a saved Notion highlight to Claude (`💬`), or delete (`🗑`).
- **Fast destination page picker:** Cached index of up to 100 pages + database/page parent breadcrumbs (`↳ Parent`), **Pinned (`★`)** and **Recent** sections, A–Z / Last Edited toggle, accent-insensitive multi-token search, and full keyboard navigation (`↑` / `↓` / `Enter`).
- **Floating draggable page note (`Alt + Shift + N`):** Jot down page-level thoughts while continuing to read and copy from the page.
- **Copy-block protection (`guard.js`):** Runs at `document_start` to keep extension inputs working on sites that hijack clipboard/selection events.

### 3. Privacy & Minimal Permissions
- Global pause switch (with `OFF` toolbar badge) and persistent per-domain mute list from the 2-tab toolbar popup.
- Minimal MV3 permissions: `storage`, `activeTab`, `contextMenus`, and `host_permissions` scoped strictly to `https://api.notion.com/*`.

---

## Architecture & Engineering Highlights

```mermaid
flowchart LR
  subgraph Web["Any Web Page (http/https, excl. claude.ai & gemini.google.com)"]
    G["content/guard.js (document_start)"]
    W["content/notion.js (Shadow DOM UI)"]
    NC["shared/notion-controller.js"]
    PH["shared/page-highlights-controller.js"]
    TA["shared/text-anchor.js"]
    CSSH["CSS.highlights API (Claude warm / Gemini blue / Notion colors)"]
    W --> NC
    W --> PH
    PH --> TA
    W --> CSSH
  end

  subgraph SW["background.js (MV3 Service Worker)"]
    SS["chrome.storage.session (Provider-scoped quotes & atomic pendingSend)"]
    SL["chrome.storage.local (Settings, active AI, Notion cache, page anchors)"]
    NA["shared/notion-api.js (Serial save queue)"]
  end

  subgraph Claude["claude.ai"]
    C["content/claude.js (Shadow DOM chips)"]
    CC["shared/claude-controller.js"]
    PM["ProseMirror + Native File Input"]
    C --> CC --> PM
  end

  subgraph Gemini["gemini.google.com"]
    GM["content/gemini.js (Shadow DOM chips)"]
    GC["shared/claude-controller.js"]
    QL["Quill (.ql-editor) + Attachment / Inline Fallback"]
    GM --> GC --> QL
  end

  W <-->|Messages + storage.onChanged| SW
  SW <-->|Messages + storage.onChanged| C
  SW <-->|Messages + storage.onChanged| GM
  NA <-->|HTTPS| NotionAPI["api.notion.com/v1"]
```

### Notable Technical Decisions
1. **CSS Custom Highlight API over `<mark>` DOM wrapping:** Injecting `<mark>` tags into arbitrary SPAs breaks React/Next.js hydration and Notion's own `contenteditable` blocks. Using per-color `Highlight` registries (`CSS.highlights.set(...)`) keeps the host DOM completely untouched.
2. **Compact node-level text anchoring ([shared/text-anchor.js](shared/text-anchor.js)):** Instead of allocating per-character arrays across the entire DOM (`O(chars)` memory), the indexer stores one entry per non-empty text node and resolves boundary offsets via binary search only for the winning prefix/suffix match. Restoration only runs when a saved highlight's `Range` is missing or disconnected.
3. **Race-safe cross-tab orchestration ([background.js](background.js)):**
   - Stale clear protection (`expectedId`) prevents an older clear from wiping a newer selection.
   - Atomic single-winner `CLAIM_PENDING_SEND` scoped by provider ensures `Ctrl + Enter` from any web page executes in **at most one** matching `claude.ai` or `gemini.google.com` tab even when multiple AI tabs are open.
4. **Synchronous-first ProseMirror / Quill insertion ([shared/claude-controller.js](shared/claude-controller.js)):** Avoids async paste-handler text duplication by prioritizing synchronous `execCommand('insertText')`, awaiting a tick before falling back to synthetic `ClipboardEvent('paste')`, and verifying with whitespace/NBSP-normalized comparison.
5. **Testable UMD-lite architecture:** All core state machines and pure logic live in `shared/` with zero browser globals required, enabling a fast 51-test suite via Node's native `node --test`.

---

## Project Structure

```text
.
├── manifest.json                         # Chrome / Edge Manifest V3 definition
├── background.js                         # Service worker: session sync, settings, context menus, Notion API bridge
├── shared/
│   ├── selection-utils.js                # Validation, Unicode-safe chip formatting, settings & host normalization
│   ├── notion-controller.js              # Opt-in selection, multi-highlight & hover pointer state machine
│   ├── page-highlights-controller.js     # Persistent per-color Notion highlight manager
│   ├── text-anchor.js                    # Node-level text indexer & prefix/suffix disambiguation
│   ├── page-picker.js                    # Parent breadcrumb resolver, sections, accent-insensitive search
│   ├── notion-api.js                     # Notion REST API client, block builders & serial write queue
│   └── claude-controller.js              # Send interception, EN/ES button detection & ProseMirror insertion strategies
├── content/
│   ├── guard.js                          # document_start event isolation for extension inputs
│   ├── notion.js / notion.css            # Unified Shadow DOM bar, Responder card, hover editor & CSS.highlights
│   ├── claude.js / claude.css            # claude.ai Shadow DOM chip tray, .txt attachment injector & Send polling
│   └── gemini.js / gemini.css            # gemini.google.com Shadow DOM chip tray, Quill insertion & Send polling
├── popup/
│   └── popup.html / popup.css / popup.js # 2-tab toolbar popup (AI switcher, controls, page picker, highlights, settings)
├── tests/                                # 51 unit tests using built-in node:test (zero dependencies)
└── .github/workflows/ci.yml              # GitHub Actions CI (node --test + syntax check)
```

---

## Getting Started

### Load Unpacked in Chrome / Edge / Brave / Arc
1. Clone or download this repository.
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. *(Optional, for Notion sync)* Click the extension icon → **Ajustes** → paste your Notion Internal Integration Secret (`ntn_…`), share your target Notion pages with the integration (`⋯ → Connections`), and pick a destination page.
5. Reload any already-open tabs once.

### Keyboard Shortcuts
| Shortcut | Action |
| --- | --- |
| `Enter` (in floating card) | Queue quote + note as chip in `claude.ai` or `gemini.google.com` without sending |
| `Ctrl + Enter` (in floating card) | Send quote + note directly to your active AI tab |
| `Alt + Shift + H` | Save current text selection to Notion (works on `claude.ai` and `gemini.google.com` too) |
| `Alt + Shift + N` | Open draggable floating page note for Notion |
| `↑` / `↓` / `Enter` (in page picker) | Navigate and select Notion destination page |

*(Global shortcuts can be customized at `chrome://extensions/shortcuts`.)*

---

## Running Tests

Requires **Node.js 20+** (no `npm install` needed):

```bash
npm test
# or directly:
node --test
```

Syntax-check every JavaScript file:

```bash
npm run check
```

---

## License

[MIT](LICENSE)
