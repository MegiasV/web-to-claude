// Runs at document_start so sites that block copy/paste/selection cannot interfere with our UI inputs.
(function () {
  'use strict';

  if (window.__NCC_GUARD_LOADED__) {
    return;
  }
  window.__NCC_GUARD_LOADED__ = true;

  const isOurs = (event) => {
    try {
      return event.composedPath().some((node) => node && node.dataset && node.dataset.nccNotionUi !== undefined);
    } catch (_err) {
      return false;
    }
  };

  for (const type of ['copy', 'cut', 'paste', 'beforeinput', 'selectstart', 'contextmenu']) {
    window.addEventListener(
      type,
      (event) => {
        if (isOurs(event)) {
          event.stopImmediatePropagation();
        }
      },
      true
    );
  }
})();
