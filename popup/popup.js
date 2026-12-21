(function () {
  'use strict';

  const utils = globalThis.NotionClaudeUtils;
  const pagePicker = globalThis.NotionClaudePagePicker;
  const $ = (id) => document.getElementById(id);

  const DOT_COLORS = {
    yellow: '#f2be22',
    green: '#38a169',
    blue: '#4a8fe7',
    pink: '#e0578a',
    purple: '#9353d3',
    orange: '#ee7e30',
    red: '#e5484d',
    gray: '#8c8a84',
    default: '#f2be22'
  };

  let currentSettings = utils.sanitizeSettings(null);
  let activeAiProvider = utils.DEFAULT_AI_PROVIDER;
  let activeTab = null;
  let activeHost = '';
  let activeIsClaude = false;
  let activeIsGemini = false;
  let notionToken = '';
  let notionTarget = null;
  let notionColor = 'yellow';
  let cachedPages = [];
  let cacheFetchedAt = 0;
  let pinnedIds = [];
  let recentIds = [];
  let sortMode = 'alpha';
  let flatPickerItems = [];
  let activePickerIdx = 0;
  let searchDebounce = null;
  let pickerLoading = false;

  function sendMessage(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(resp || null);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  function sendToActiveTab(msg) {
    return new Promise((resolve) => {
      if (!activeTab || typeof activeTab.id !== 'number') {
        resolve(null);
        return;
      }
      try {
        chrome.tabs.sendMessage(activeTab.id, msg, { frameId: 0 }, (resp) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(resp || null);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  function queryActiveTab() {
    return new Promise((resolve) => {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (chrome.runtime.lastError || !tabs || !tabs[0]) {
            resolve(null);
            return;
          }
          resolve(tabs[0]);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  function switchTab(name) {
    const mainActive = name === 'main';
    $('tab-main').hidden = !mainActive;
    $('tab-settings').hidden = mainActive;
    $('tab-main-btn').classList.toggle('is-active', mainActive);
    $('tab-settings-btn').classList.toggle('is-active', !mainActive);
    $('tab-main-btn').setAttribute('aria-selected', String(mainActive));
    $('tab-settings-btn').setAttribute('aria-selected', String(!mainActive));
  }

  function renderAiProvider() {
    const isGemini = activeAiProvider === 'gemini';
    $('ai-btn-claude').classList.toggle('is-active', !isGemini);
    $('ai-btn-gemini').classList.toggle('is-active', isGemini);
    const dot = $('header-dot');
    if (dot) {
      dot.style.background = isGemini ? '#4a8fe7' : '';
    }
  }

  async function selectAiProvider(provider) {
    activeAiProvider = utils.normalizeAiProvider(provider);
    renderAiProvider();
    await sendMessage({ type: utils.MSG.SET_AI_PROVIDER, provider: activeAiProvider });
  }

  function renderHeaderAndToggles() {
    $('toggle-global').checked = currentSettings.enabled;
    const activeIsAi = activeIsClaude || activeIsGemini;

    if (!activeHost) {
      $('site-row').hidden = true;
      $('site-note').hidden = false;
      $('site-note').textContent = 'En páginas internas del navegador no se inyecta.';
    } else if (activeIsClaude) {
      $('site-row').hidden = true;
      $('site-note').hidden = false;
      $('site-note').textContent = 'En claude.ai recibe tus citas; usa Alt+Shift+H para guardar texto de Claude en Notion.';
    } else if (activeIsGemini) {
      $('site-row').hidden = true;
      $('site-note').hidden = false;
      $('site-note').textContent = 'En gemini.google.com recibe tus citas; usa Alt+Shift+H para guardar texto de Gemini en Notion.';
    } else {
      $('site-row').hidden = false;
      $('site-note').hidden = true;
      $('site-host').textContent = activeHost;
      const isMuted = currentSettings.mutedHosts.includes(activeHost);
      $('toggle-site').checked = !isMuted;
      $('toggle-site').disabled = !currentSettings.enabled;
    }

    const badge = $('status-badge');
    if (!currentSettings.enabled) {
      badge.textContent = 'Pausado';
      badge.classList.add('is-off');
    } else if (activeHost && !activeIsAi && currentSettings.mutedHosts.includes(activeHost)) {
      badge.textContent = 'Silenciado aquí';
      badge.classList.add('is-off');
    } else {
      badge.textContent = 'Activo';
      badge.classList.remove('is-off');
    }
  }

  function renderNotionSection() {
    const hasToken = Boolean(notionToken);
    $('notion-missing-box').hidden = hasToken;
    $('notion-ready-box').hidden = !hasToken;
    $('token-connected-row').hidden = !hasToken;
    $('token-setup-box').hidden = hasToken;
    $('default-color').value = notionColor;

    const targetEl = $('current-target');
    if (notionTarget && notionTarget.title) {
      targetEl.textContent = `${notionTarget.icon || '📄'} ${notionTarget.title}`;
      targetEl.classList.remove('is-empty');
    } else {
      targetEl.textContent = 'Ninguna seleccionada — pulsa «Cambiar»';
      targetEl.classList.add('is-empty');
    }
  }

  function renderMutedSites() {
    const section = $('muted-section');
    const list = $('muted-list');
    if (currentSettings.mutedHosts.length === 0) {
      section.hidden = true;
      list.textContent = '';
      return;
    }
    section.hidden = false;
    list.textContent = '';
    for (const host of currentSettings.mutedHosts) {
      const li = document.createElement('li');
      li.className = 'muted-item';
      const span = document.createElement('span');
      span.className = 'muted-host';
      span.textContent = host;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-x';
      btn.title = `Reactivar en ${host}`;
      btn.textContent = '✕';
      btn.addEventListener('click', () => saveSettings(utils.toggleMutedHost(currentSettings, host)));
      li.appendChild(span);
      li.appendChild(btn);
      list.appendChild(li);
    }
  }

  async function renderPageHighlights() {
    const section = $('highlights-section');
    const list = $('page-highlights');
    if (!notionToken || !activeHost || activeIsClaude || activeIsGemini || utils.isNotionHost(activeHost)) {
      section.hidden = true;
      return;
    }
    const resp = await sendToActiveTab({ type: utils.MSG.LIST_PAGE_HIGHLIGHTS });
    const items = resp && resp.ok && Array.isArray(resp.items) ? resp.items : [];
    section.hidden = items.length === 0;
    if (items.length === 0) {
      list.textContent = '';
      return;
    }

    $('highlights-count').textContent = `En esta web (${items.length})`;
    list.textContent = '';
    for (const item of items) {
      const li = document.createElement('li');
      li.title = item.found ? 'Ir al subrayado' : 'No localizado en el texto visible actual';

      const dot = document.createElement('span');
      dot.className = 'hl-dot';
      dot.style.background = DOT_COLORS[item.color] || DOT_COLORS.default;

      const body = document.createElement('div');
      body.className = item.found ? 'hl-body' : 'hl-body is-lost';
      const textDiv = document.createElement('div');
      textDiv.className = 'hl-text';
      textDiv.textContent = item.text;
      body.appendChild(textDiv);

      if (item.note) {
        const noteDiv = document.createElement('div');
        noteDiv.className = 'hl-note';
        noteDiv.textContent = `💬 ${item.note}`;
        body.appendChild(noteDiv);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-x';
      delBtn.title = 'Borrar subrayado';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        await sendToActiveTab({ type: utils.MSG.DELETE_PAGE_HIGHLIGHT, id: item.id });
        renderPageHighlights();
      });

      li.addEventListener('click', () => {
        sendToActiveTab({ type: utils.MSG.SCROLL_TO_HIGHLIGHT, id: item.id });
      });

      li.appendChild(dot);
      li.appendChild(body);
      li.appendChild(delBtn);
      list.appendChild(li);
    }
  }

  function updatePopupPickerFocus() {
    const rows = $('search-results').querySelectorAll('.picker-item');
    rows.forEach((row, idx) => {
      const focused = idx === activePickerIdx;
      row.classList.toggle('is-focused', focused);
      if (focused) {
        row.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  async function selectPopupPage(page) {
    notionTarget = page;
    recentIds = pagePicker.recordRecentPage(recentIds, page.id, 5);
    await chrome.storage.local.set({ notionTarget: page, notionRecentIds: recentIds });
    $('search-drawer').hidden = true;
    renderNotionSection();
  }

  function renderPopupPickerList(errorText = '') {
    const msgEl = $('search-msg');
    const list = $('search-results');
    $('picker-sort-btn').textContent = sortMode === 'alpha' ? 'A–Z' : 'Edit.';
    list.textContent = '';

    if (errorText && cachedPages.length === 0) {
      msgEl.className = 'msg is-error';
      msgEl.textContent = errorText;
      flatPickerItems = [];
      return;
    }

    const query = $('notion-search').value.trim();
    const { sections, flatItems } = pagePicker.buildPickerSections({
      pages: cachedPages,
      pinnedIds,
      recentIds,
      query,
      sortMode
    });
    flatPickerItems = flatItems;
    if (activePickerIdx >= flatItems.length) {
      activePickerIdx = 0;
    }

    if (flatItems.length === 0) {
      msgEl.className = 'msg';
      msgEl.textContent = pickerLoading
        ? 'Cargando páginas…'
        : query
          ? 'Sin coincidencias. Pulsa ↻ o revisa Conexiones en Notion.'
          : 'Sin resultados. Añade tu integración en ⋯ → Conexiones.';
      return;
    }

    msgEl.className = 'msg';
    msgEl.textContent = '';
    const pinnedSet = new Set(pinnedIds);
    let idx = 0;

    for (const sec of sections) {
      const header = document.createElement('li');
      header.className = 'picker-sec';
      header.textContent = sec.label;
      list.appendChild(header);

      for (const page of sec.items) {
        const myIdx = idx;
        idx += 1;
        const isSelected = Boolean(notionTarget && notionTarget.id === page.id);
        const isPinned = pinnedSet.has(page.id);

        const li = document.createElement('li');
        li.className = 'picker-item';
        if (isSelected) li.classList.add('is-selected');
        if (myIdx === activePickerIdx) li.classList.add('is-focused');
        li.title = page.parentPath ? `${page.title} — ${page.parentPath}` : page.title;

        const icon = document.createElement('span');
        icon.className = 'picker-icon';
        icon.textContent = page.icon || '📄';

        const body = document.createElement('div');
        body.className = 'picker-body';
        const titleEl = document.createElement('div');
        titleEl.className = 'picker-title';
        titleEl.textContent = page.title;
        body.appendChild(titleEl);
        if (page.parentPath) {
          const pathEl = document.createElement('div');
          pathEl.className = 'picker-path';
          pathEl.textContent = `↳ ${page.parentPath}`;
          body.appendChild(pathEl);
        }

        li.appendChild(icon);
        li.appendChild(body);

        if (isSelected) {
          const check = document.createElement('span');
          check.className = 'picker-check';
          check.textContent = '✓';
          li.appendChild(check);
        }

        const star = document.createElement('button');
        star.type = 'button';
        star.className = isPinned ? 'picker-star is-pinned' : 'picker-star';
        star.textContent = isPinned ? '★' : '☆';
        star.title = isPinned ? 'Quitar de fijadas' : 'Fijar arriba';
        star.addEventListener('click', (ev) => {
          ev.stopPropagation();
          pinnedIds = pagePicker.togglePinnedPage(pinnedIds, page.id);
          chrome.storage.local.set({ notionPinnedIds: pinnedIds });
          renderPopupPickerList();
        });
        li.appendChild(star);

        li.addEventListener('mouseenter', () => {
          activePickerIdx = myIdx;
          updatePopupPickerFocus();
        });
        li.addEventListener('click', () => selectPopupPage(page));

        list.appendChild(li);
      }
    }
  }

  async function searchNotionPages(query = '', force = false) {
    pickerLoading = true;
    $('picker-refresh-btn').textContent = '…';
    if (cachedPages.length === 0) {
      renderPopupPickerList();
    }
    const res = await sendMessage({ type: utils.MSG.NOTION_SEARCH_PAGES, query });
    pickerLoading = false;
    $('picker-refresh-btn').textContent = '↻';
    if (!res || !res.ok) {
      renderPopupPickerList((res && res.error) || 'Error conectando con Notion');
      return;
    }
    const fetched = Array.isArray(res.result) ? res.result : [];
    if (!query || force) {
      cachedPages = fetched;
      cacheFetchedAt = Date.now();
    } else if (fetched.length > 0) {
      const byId = new Map(cachedPages.map((p) => [p.id, p]));
      for (const p of fetched) byId.set(p.id, p);
      cachedPages = Array.from(byId.values());
    }
    renderPopupPickerList();
  }

  async function saveSettings(next) {
    currentSettings = utils.sanitizeSettings(next);
    renderHeaderAndToggles();
    renderMutedSites();
    const resp = await sendMessage({
      type: utils.MSG.UPDATE_SETTINGS,
      settings: currentSettings
    });
    if (resp && resp.ok && resp.settings) {
      currentSettings = utils.sanitizeSettings(resp.settings);
      renderHeaderAndToggles();
      renderMutedSites();
    }
  }

  async function savePageNote() {
    const input = $('page-note-input');
    const msg = $('page-note-msg');
    const btn = $('save-page-note-btn');
    const note = input.value.trim();
    if (!note) {
      input.focus();
      return;
    }
    msg.className = 'msg';
    msg.textContent = 'Guardando…';
    btn.disabled = true;
    const res = await sendMessage({
      type: utils.MSG.NOTION_SAVE_PAGE_NOTE,
      note,
      url: activeTab?.url || '',
      title: activeTab?.title || activeHost || 'Web'
    });
    btn.disabled = false;
    if (res && res.ok) {
      input.value = '';
      msg.textContent = `✓ Añadida a «${res.result.target.title}»`;
    } else {
      msg.className = 'msg is-error';
      msg.textContent = (res && res.error) || 'Error al guardar';
    }
  }

  // Event bindings
  $('tab-main-btn').addEventListener('click', () => switchTab('main'));
  $('tab-settings-btn').addEventListener('click', () => switchTab('settings'));
  $('go-setup-btn').addEventListener('click', () => {
    switchTab('settings');
    $('notion-token-input').focus();
  });

  $('toggle-global').addEventListener('change', () => {
    saveSettings({ ...currentSettings, enabled: $('toggle-global').checked });
  });

  $('ai-btn-claude').addEventListener('click', () => selectAiProvider('claude'));
  $('ai-btn-gemini').addEventListener('click', () => selectAiProvider('gemini'));

  $('toggle-site').addEventListener('change', () => {
    if (!activeHost || activeIsClaude || activeIsGemini) {
      return;
    }
    const wantActive = $('toggle-site').checked;
    const isMuted = currentSettings.mutedHosts.includes(activeHost);
    if ((wantActive && isMuted) || (!wantActive && !isMuted)) {
      saveSettings(utils.toggleMutedHost(currentSettings, activeHost));
    }
  });

  $('toggle-search-btn').addEventListener('click', () => {
    const drawer = $('search-drawer');
    drawer.hidden = !drawer.hidden;
    if (!drawer.hidden) {
      activePickerIdx = 0;
      $('notion-search').value = '';
      $('notion-search').focus();
      renderPopupPickerList();
      const isStale = Date.now() - cacheFetchedAt > 120000;
      if (cachedPages.length === 0 || isStale) {
        searchNotionPages('');
      }
    }
  });

  $('notion-search').addEventListener('input', () => {
    activePickerIdx = 0;
    renderPopupPickerList();
    const q = $('notion-search').value.trim();
    clearTimeout(searchDebounce);
    if (q && flatPickerItems.length === 0) {
      searchDebounce = setTimeout(() => searchNotionPages(q), 300);
    }
  });

  $('notion-search').addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (flatPickerItems.length > 0) {
        activePickerIdx = (activePickerIdx + 1) % flatPickerItems.length;
        updatePopupPickerFocus();
      }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (flatPickerItems.length > 0) {
        activePickerIdx = (activePickerIdx - 1 + flatPickerItems.length) % flatPickerItems.length;
        updatePopupPickerFocus();
      }
    } else if (ev.key === 'Enter' && !ev.isComposing) {
      ev.preventDefault();
      const chosen = flatPickerItems[activePickerIdx];
      if (chosen) {
        selectPopupPage(chosen);
      }
    }
  });

  $('picker-sort-btn').addEventListener('click', () => {
    sortMode = sortMode === 'alpha' ? 'edited' : 'alpha';
    chrome.storage.local.set({ notionPickerSort: sortMode });
    renderPopupPickerList();
  });

  $('picker-refresh-btn').addEventListener('click', () => {
    searchNotionPages($('notion-search').value.trim(), true);
  });

  $('save-page-note-btn').addEventListener('click', savePageNote);
  $('page-note-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      savePageNote();
    }
  });

  $('open-floating-note-btn').addEventListener('click', async () => {
    await sendToActiveTab({ type: utils.MSG.OPEN_PAGE_NOTE });
    window.close();
  });

  $('save-token-btn').addEventListener('click', async () => {
    const input = $('notion-token-input');
    const msg = $('token-msg');
    const candidate = input.value.trim();
    if (!candidate) {
      input.focus();
      return;
    }
    msg.className = 'msg';
    msg.textContent = 'Verificando…';
    await chrome.storage.local.set({ notionToken: candidate });
    const res = await sendMessage({ type: utils.MSG.NOTION_SEARCH_PAGES, query: '' });
    if (!res || !res.ok) {
      await chrome.storage.local.remove('notionToken');
      msg.className = 'msg is-error';
      msg.textContent = (res && res.error) || 'Token inválido';
      return;
    }
    notionToken = candidate;
    cachedPages = Array.isArray(res.result) ? res.result : [];
    cacheFetchedAt = Date.now();
    input.value = '';
    msg.textContent = '';
    renderNotionSection();
    switchTab('main');
    if (!notionTarget) {
      $('search-drawer').hidden = false;
      renderPopupPickerList();
    }
  });

  $('change-token-btn').addEventListener('click', async () => {
    await chrome.storage.local.remove(['notionToken', 'notionPagesCache']);
    notionToken = '';
    cachedPages = [];
    cacheFetchedAt = 0;
    renderNotionSection();
    $('notion-token-input').focus();
  });

  $('default-color').addEventListener('change', (ev) => {
    notionColor = ev.target.value;
    chrome.storage.local.set({ notionColor });
  });

  async function init() {
    const [tab, settingsResp, stateResp, local] = await Promise.all([
      queryActiveTab(),
      sendMessage({ type: utils.MSG.GET_SETTINGS }),
      sendMessage({ type: utils.MSG.GET_STATE }),
      chrome.storage.local.get([
        'notionToken',
        'notionTarget',
        'notionColor',
        'notionPagesCache',
        'notionPinnedIds',
        'notionRecentIds',
        'notionPickerSort',
        utils.ACTIVE_AI_KEY
      ])
    ]);

    activeTab = tab;
    if (tab && tab.url) {
      activeHost = utils.normalizeHostname(tab.url);
      activeIsClaude = utils.isClaudeHost(activeHost);
      activeIsGemini = utils.isGeminiHost(activeHost);
    }
    if (settingsResp && settingsResp.ok && settingsResp.settings) {
      currentSettings = utils.sanitizeSettings(settingsResp.settings);
    }
    if (stateResp && stateResp.ok && stateResp.activeAiProvider) {
      activeAiProvider = utils.normalizeAiProvider(stateResp.activeAiProvider);
    } else if (local[utils.ACTIVE_AI_KEY]) {
      activeAiProvider = utils.normalizeAiProvider(local[utils.ACTIVE_AI_KEY]);
    }
    notionToken = local.notionToken || '';
    notionTarget = local.notionTarget || null;
    notionColor = local.notionColor || 'yellow';
    pinnedIds = Array.isArray(local.notionPinnedIds) ? local.notionPinnedIds : [];
    recentIds = Array.isArray(local.notionRecentIds) ? local.notionRecentIds : [];
    sortMode = local.notionPickerSort === 'edited' ? 'edited' : 'alpha';
    if (local.notionPagesCache && Array.isArray(local.notionPagesCache.pages)) {
      cachedPages = local.notionPagesCache.pages;
      cacheFetchedAt = local.notionPagesCache.fetchedAt || 0;
    }

    renderAiProvider();
    renderHeaderAndToggles();
    renderNotionSection();
    renderMutedSites();
    renderPageHighlights();
  }

  init();
})();
