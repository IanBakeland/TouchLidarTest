// ─── HUD toolbar & keyboard controls ─────────────────────────────────────────
// Binds the bottom toolbar buttons, global keyboard shortcuts, and toolbar
// arrow-key roving-tabindex fallback (for browsers without native focusgroup).

export function bindControls({ toolbar, toggleUi, rotVal, onAction }) {
  const mirrorBtn = toolbar.querySelector('[data-act="mirror"]');
  const learnBtn = toolbar.querySelector('[data-act="learn"]');
  const calibrateBtn = toolbar.querySelector('[data-act="calibrate"]');
  const projectionBtn = toolbar.querySelector('[data-act="projection"]');
  const toggleLabel = toggleUi.querySelector('span');

  toolbar.addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (btn) onAction(btn.dataset.act, e.shiftKey);
  });
  toggleUi.addEventListener('click', () => onAction('toggle-ui', false));

  // Only install manual roving-tabindex when the browser lacks native `focusgroup="toolbar wrap"`,
  // so keyboard users always get a single Tab stop and arrow-key navigation across toolbar buttons.
  if (!('focusGroup' in HTMLElement.prototype)) {
    const items = [...toolbar.querySelectorAll('button')];
    items.forEach((b, i) => (b.tabIndex = i ? -1 : 0));
    toolbar.addEventListener('focusin', ({ target }) => {
      if (items.includes(target)) items.forEach(b => (b.tabIndex = b === target ? 0 : -1));
    });
    toolbar.addEventListener('keydown', e => {
      const idx = items.indexOf(document.activeElement);
      if (idx < 0) return;
      const rtl = getComputedStyle(toolbar).direction === 'rtl';
      let next = -1;
      if (e.key === 'ArrowRight') next = (idx + (rtl ? -1 : 1) + items.length) % items.length;
      else if (e.key === 'ArrowLeft') next = (idx + (rtl ? 1 : -1) + items.length) % items.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = items.length - 1;
      if (next >= 0) { e.preventDefault(); items[next].focus(); }
    });
  }

  addEventListener('keydown', e => {
    // Leave browser/OS shortcuts alone (Cmd+M, Ctrl+−, …); Shift stays allowed for 10° rotation steps.
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    // Let ArrowLeft/ArrowRight navigate toolbar buttons when focus is inside the toolbar.
    if ((k === 'arrowleft' || k === 'arrowright') && e.target.closest('#toolbar')) return;
    if (k === 'b') onAction('learn', false);
    else if (k === 'c') onAction('calibrate', false);
    else if (k === 'p') onAction('projection', false);
    else if (k === 'escape') onAction('cancel', false);
    else if (k === 'h') onAction('toggle-ui', false);
    else if (k === 'arrowleft') onAction('rot-left', e.shiftKey);
    else if (k === 'arrowright') onAction('rot-right', e.shiftKey);
    else if (k === 'm') onAction('mirror', false);
    else if (k === '+' || k === '=') onAction('zoom-in', false);
    else if (k === '-') onAction('zoom-out', false);
  });

  // Sync ARIA attributes and labels in one place; style.css reads aria-pressed / aria-expanded directly
  // so visual state and screen-reader state can never drift out of sync.
  function sync(view, learning, calibrating) {
    rotVal.textContent = `${view.rotate}°`;
    mirrorBtn.setAttribute('aria-pressed', String(view.mirror));
    learnBtn.dataset.learning = String(learning);
    calibrateBtn.setAttribute('aria-pressed', String(calibrating));
    projectionBtn.setAttribute('aria-pressed', String(view.projection));
    toolbar.hidden = view.hideControls;
    toggleUi.setAttribute('aria-expanded', String(!view.hideControls));
    toggleLabel.textContent = view.hideControls ? 'Controls' : 'Hide';
  }

  return { sync };
}
