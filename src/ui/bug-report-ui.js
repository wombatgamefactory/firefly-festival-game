/* ---------------------------------------------------------------------------
   Bug reporter — the player-facing half.

   `bug-report-capture.js` knows how to read the game; this module knows how to
   ask the player what went wrong, hand them a file, and keep a small local
   archive of what they have already sent.

   Two rules shape everything below.

   1. It must never touch the game. A player who opens this by accident, or
      who changes their mind halfway through typing, has to land back in
      exactly the game they left — same turn, same selection, same everything.
      So: no game imports, no state mutation, and key events are stopped at the
      modal so the game's own keyboard handling never sees them.

   2. It lives outside `#app`. The game re-renders by assigning
      `#app.innerHTML`, which would silently delete anything we parked inside
      it. The button and the modal are appended to `document.body` instead.
   --------------------------------------------------------------------------- */

import {
  REPORT_SCHEMA_VERSION,
  captureSnapshot,
  buildBugReport,
} from './bug-report-capture.js';

/* --- storage budget ------------------------------------------------------ */

/** localStorage key holding the archive: an array of full reports, newest first. */
const STORAGE_KEY = 'ff-bug-reports';

/** Where the player last dragged the dialog to, as an offset from centre. */
const POSITION_KEY = 'ff-bug-modal-pos';

/** Hard caps. Whichever bites first wins; the oldest reports are dropped. */
const MAX_REPORTS = 20;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

/* Where a report has to end up. The game is a static site with nowhere to POST
   to, so the browser can only drop the file in the player's own Downloads
   folder — the last hop is theirs to make. Most people filing a report are not
   us and have no idea the file is meant to go anywhere, so the confirmation
   screen has to say so plainly and hand them a pre-addressed email. */
const SUPPORT_EMAIL = 'info@wombatgamefactory.com';

/* The categories, in the order a confused player is most likely to need them.
   The label is stored verbatim in the report — a human triaging a stack of
   these files should not have to look up what `cat_3` meant. */
const CATEGORIES = [
  'Action not offered when it should be',
  'Action offered when it shouldn’t be',
  'Wrong scoring / rules result',
  'UI or display problem',
  'Crash or freeze',
  'Something else',
];

/* --- module state -------------------------------------------------------- */

let launchButton = null;
let overlay = null;
let cardEl = null;

/* The snapshot is taken the instant the modal opens, not at submit time: the
   player may spend a minute describing the problem, and a bot turn or an
   animation could move the state out from under them meanwhile. The board
   markup is stashed at the same moment and for the same reason. */
let stashedSnapshot = null;
let stashedBoardSvg = null;

/** Where focus was before we opened, so we can put it back on close. */
let previousFocus = null;

/* Drag state.

   The position is stored as an offset from wherever the CSS would have put the
   dialog on its own — dead centre. Storing an offset rather than an absolute
   corner is what makes re-centring and re-clamping trivial: zero is always
   "centred", at any viewport size, so a position saved on a desktop is still
   meaningful on a tablet once it has been clamped.

   `naturalBox` is that CSS resting position, measured with the placement
   stripped off. It is re-measured whenever the dialog opens or the viewport
   changes, and never during a drag. */
let dialogOffset = { x: 0, y: 0 };
let naturalBox = null;   // { left, top, width, headExtent }
let dragPointerId = null;
let dragStart = null;   // { pointerX, pointerY, offsetX, offsetY }
let lastTap = null;     // { at, x, y } — for double-tap-to-re-centre on touch

/* --- tiny DOM helpers ---------------------------------------------------- */

/* Everything here is built with createElement + textContent. The player's own
   words end up in the report, in the archive list and in a filename, and none
   of those paths should ever run through innerHTML. */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function button(className, text, onClick, { type = 'button' } = {}) {
  const node = el('button', className, text);
  node.type = type;
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/* --- public API ---------------------------------------------------------- */

/**
 * Create the floating button and the (empty) modal host and attach them to
 * `host`. Safe to call more than once — a second call is a no-op unless the
 * elements have somehow been detached, in which case they are re-attached.
 */
export function mountBugReporter(host = document.body) {
  const target = host || document.body;

  if (!launchButton) {
    launchButton = el('button', 'ff-bug-launch');
    launchButton.type = 'button';
    launchButton.setAttribute('aria-label', 'Report a bug');
    launchButton.title = 'Report a bug (Ctrl+Shift+B)';
    launchButton.appendChild(el('span', 'ff-bug-launch__glyph', '\u{1F41E}'));
    launchButton.appendChild(el('span', 'ff-bug-launch__label', 'Report a bug'));
    launchButton.addEventListener('click', () => openBugReportModal());
  }
  if (launchButton.parentNode !== target) target.appendChild(launchButton);

  ensureOverlay(target);

  /* One global shortcut, registered once. `mountBugReporter` is idempotent, so
     guard the listener too rather than stacking duplicates. */
  if (!mountBugReporter._bound) {
    window.addEventListener('keydown', onGlobalKeydown);
    mountBugReporter._bound = true;
  }

  startAnchorTracking();
  anchorLaunchButton();

  return launchButton;
}

/* --- anchoring the launcher to the map ----------------------------------- */
/* The button sits in the bottom-left corner of the board, over open water —
   the one patch of the screen that is never text. It cannot simply live inside
   `.ff-board-area` and be positioned there, because the game rebuilds
   `#app.innerHTML` on every render and would delete it, so it stays fixed on
   <body> and we measure the board instead. If there is no board on screen
   (title screen, a render in flight), we clear the inline position and let the
   CSS fall back to the viewport corner. */

const ANCHOR_INSET = 10;

let anchorFrame = 0;
let anchorResizeObserver = null;
let anchoredBoard = null;

/** Re-measure on the next frame; repeated calls in one frame collapse to one. */
function scheduleAnchor() {
  if (anchorFrame) return;
  anchorFrame = requestAnimationFrame(() => {
    anchorFrame = 0;
    anchorLaunchButton();
  });
}

function anchorLaunchButton() {
  if (!launchButton) return;

  const board = document.querySelector('.ff-board-area');

  /* The action strip under the board grows and shrinks with the menu, which
     moves the board's bottom edge without a resize or a re-render. Watch the
     board itself so those shifts are picked up too. */
  if (board !== anchoredBoard && anchorResizeObserver) {
    if (anchoredBoard) anchorResizeObserver.unobserve(anchoredBoard);
    if (board) anchorResizeObserver.observe(board);
    anchoredBoard = board;
  }

  const rect = board ? board.getBoundingClientRect() : null;

  /* A zero-sized rect means the board is mid-render or display:none — treat it
     the same as absent rather than pinning the button to the top-left. */
  if (!rect || rect.width < 1 || rect.height < 1) {
    launchButton.style.left = '';
    launchButton.style.right = '';
    launchButton.style.bottom = '';
    return;
  }

  /* Below 1400px the whole grid scrolls, so the board can be pushed part-way
     off the bottom of the screen. Clamp the button back into view rather than
     letting it ride out of reach with the corner it is tracking. */
  const height = launchButton.offsetHeight || 32;
  const fromBottom = window.innerHeight - rect.bottom + ANCHOR_INSET;
  const maxBottom = Math.max(0, window.innerHeight - height - ANCHOR_INSET);

  launchButton.style.right = 'auto';
  launchButton.style.left = `${Math.round(rect.left + ANCHOR_INSET)}px`;
  launchButton.style.bottom =
    `${Math.round(Math.min(Math.max(ANCHOR_INSET, fromBottom), maxBottom))}px`;
}

function startAnchorTracking() {
  if (startAnchorTracking._on) return;
  startAnchorTracking._on = true;

  window.addEventListener('resize', scheduleAnchor);
  window.addEventListener('orientationchange', scheduleAnchor);
  /* Capture phase: the scrolling element on tablets and phones is .ff-game,
     not the window, and scroll events do not bubble. */
  window.addEventListener('scroll', scheduleAnchor, { capture: true, passive: true });

  if (typeof ResizeObserver === 'function') {
    anchorResizeObserver = new ResizeObserver(scheduleAnchor);
  }

  /* Each render replaces #app's children wholesale, so a childList watch on
     #app alone catches every new board without walking the subtree. */
  const app = document.getElementById('app');
  if (app && typeof MutationObserver === 'function') {
    new MutationObserver(scheduleAnchor).observe(app, { childList: true });
  }
}

/** Freeze the state, then show the form. Also bound to Ctrl+Shift+B. */
export function openBugReportModal() {
  mountBugReporter(overlay ? overlay.parentNode || document.body : document.body);

  stashedSnapshot = safeCapture();
  stashedBoardSvg = readBoardSvg();

  showView(renderFormView());
}

/** Show the archive of previously filed reports. Usable on its own. */
export function openBugArchive() {
  mountBugReporter(overlay ? overlay.parentNode || document.body : document.body);
  showView(renderArchiveView());
}

/**
 * Summarise what is currently archived, without handing out the full reports.
 * @returns {Array<{id:string, createdAt:string, title:string, category:string, sizeBytes:number}>}
 */
export function listArchivedReports() {
  return readArchive().map((report) => ({
    id: report && report.id ? String(report.id) : '(no id)',
    createdAt: report && report.createdAt ? String(report.createdAt) : '',
    title: (report && report.report && report.report.title) || '(untitled)',
    category: (report && report.report && report.report.category) || '',
    sizeBytes: approxBytes(report),
  }));
}

/** Download every archived report as one combined file. */
export function exportAllReports() {
  const reports = readArchive();
  const bundle = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    count: reports.length,
    reports,
  };
  const filename = `firefly-bug-reports-${stampFor(new Date())}.json`;
  downloadJson(filename, bundle);
  return { filename, count: reports.length };
}

/* --- opening / closing --------------------------------------------------- */

function onGlobalKeydown(event) {
  if (!event.ctrlKey || !event.shiftKey) return;
  if (String(event.key).toLowerCase() !== 'b') return;
  event.preventDefault();
  openBugReportModal();
}

function ensureOverlay(host) {
  if (!overlay) {
    overlay = el('div', 'ff-bug-modal');
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Report a bug');

    cardEl = el('div', 'ff-bug-card');
    /* Focusable-but-not-tabbable, purely as a home for focus when it would
       otherwise fall out to <body>. That matters more than it sounds: the
       key-isolation and the Escape handler both hang off a listener on the
       overlay, and neither sees a thing once focus is on <body>, because the
       game's own keydown listener is on `document`. */
    cardEl.tabIndex = -1;
    overlay.appendChild(cardEl);

    /* Clicking the (now see-through) surround must not blur the field the
       player is typing in. Cancelling the pointerdown's default is the classic
       way to keep focus exactly where it is. */
    overlay.addEventListener('pointerdown', (event) => {
      if (event.target !== overlay) return;
      event.preventDefault();
      ensureFocusInside();
    });

    /* Belt to that brace: if focus escapes for any other reason — an element
       being re-rendered out from under it, say — pull it back into the card. */
    overlay.addEventListener('focusout', (event) => {
      if (event.relatedTarget && overlay.contains(event.relatedTarget)) return;
      window.setTimeout(ensureFocusInside, 0);
    });

    /* The surround is now barely tinted, so the player can read the map they
       are reporting on. That is exactly why clicking it must NOT dismiss: it
       reads as "the map", and the natural instinct is to click it to go and
       look at something — which used to silently bin everything they had
       typed. It still swallows the click (the overlay keeps its default
       pointer-events) so nothing reaches the board and no game action can fire
       while a report is open. All the click does now is nudge the dialog, so
       the player can see that something is in front of the game. */
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) nudgeCard();
    });

    /* Nothing typed in here is meant for the game. Escape closes; everything
       else stops dead at the modal so the game's shortcuts stay asleep. */
    overlay.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        /* A second Escape backs out of the discard prompt rather than
           confirming it — the safe direction for a double-tap. */
        const prompt = cardEl.querySelector('.ff-bug-discard');
        if (prompt) {
          prompt.remove();
          return;
        }
        requestClose();
        return;
      }
      if (event.key === 'Tab') trapTab(event);
    });

    /* A rotated tablet or a resized window can leave a saved position out in
       space; pull it back the moment the viewport changes. */
    window.addEventListener('resize', reclampDialog);
    window.addEventListener('orientationchange', reclampDialog);
  }
  if (overlay.parentNode !== host) host.appendChild(overlay);
  return overlay;
}

function showView(viewNode) {
  ensureOverlay(document.body);
  const opening = overlay.hidden;
  if (opening) {
    previousFocus = document.activeElement;
    /* Restore where the player last parked it. Clamped below, once the card is
       measurable — a position saved on a desktop must not strand the dialog
       off the side of a tablet. */
    dialogOffset = loadPosition();
  }
  clear(cardEl);
  cardEl.appendChild(viewNode);
  overlay.hidden = false;
  cardEl.scrollTop = 0;

  /* Every view carries its own header, and the header is the drag handle, so
     the wiring is redone per view. The listeners die with the old header. */
  const head = cardEl.querySelector('.ff-bug-head');
  if (head) attachDrag(head);

  reclampDialog();

  const autofocus = cardEl.querySelector('[data-autofocus]') || firstFocusable();
  if (autofocus) autofocus.focus();
}

/**
 * The polite close: if the player has typed anything into the form, ask before
 * throwing it away. Used by Escape and by Cancel; `closeModal` remains the
 * unconditional close for "Back to game" and for the discard confirmation.
 */
function requestClose() {
  if (!hasTypedInput()) {
    closeModal();
    return;
  }
  showDiscardPrompt();
}

function hasTypedInput() {
  const form = cardEl && cardEl.querySelector('.ff-bug-form');
  if (!form) return false;
  return ['title', 'description', 'expected'].some((name) => {
    const control = form.elements[name];
    return control && String(control.value).trim().length > 0;
  });
}

function showDiscardPrompt() {
  const form = cardEl.querySelector('.ff-bug-form');
  if (!form) {
    closeModal();
    return;
  }
  const existing = form.querySelector('.ff-bug-discard');
  if (existing) {
    const firstBtn = existing.querySelector('button');
    if (firstBtn) firstBtn.focus();
    return;
  }
  const bar = el('div', 'ff-bug-discard');
  bar.setAttribute('role', 'alertdialog');
  bar.appendChild(el('span', 'ff-bug-discard__text', 'Discard this report? What you have typed will be lost.'));
  /* Put focus somewhere real *before* removing the bar. Chromium does not fire
     focusout when the focused element is simply deleted, so without this the
     player is left focused on <body>, where neither Escape nor the key trap
     works and the game starts hearing keystrokes again. */
  const keep = button('ff-bug-btn ff-bug-btn--small', 'Keep editing', () => {
    const back = form.elements.title || firstFocusable();
    if (back && back.focus) back.focus();
    bar.remove();
  });
  const drop = button('ff-bug-btn ff-bug-btn--small ff-bug-btn--danger', 'Discard', () => closeModal());
  bar.appendChild(keep);
  bar.appendChild(drop);
  form.appendChild(bar);
  keep.focus();
}

function closeModal() {
  if (!overlay || overlay.hidden) return;
  endDrag();
  overlay.hidden = true;
  clear(cardEl);
  stashedSnapshot = null;
  stashedBoardSvg = null;

  /* Put the player back exactly where they were. If that element has since
     been re-rendered away, fall back to the launch button rather than leaving
     focus stranded on <body>. */
  const restore = previousFocus && previousFocus.isConnected ? previousFocus : launchButton;
  previousFocus = null;
  if (restore && typeof restore.focus === 'function') restore.focus();
}

/* --- dragging the dialog --------------------------------------------------
   The whole point of this is that the map is the evidence: to describe a bug
   you usually have to read the very islands the dialog is sitting on. So the
   header is a drag handle and the surround is nearly clear.

   Pointer Events rather than mouse + touch pairs, because Dean plays on a
   tablet and one code path for mouse, touch and pen is one path to get right.
   `setPointerCapture` means the drag survives the pointer leaving the header —
   including leaving the window — without any document-level listeners.
   --------------------------------------------------------------------------- */

function attachDrag(handle) {
  handle.classList.add('ff-bug-head--draggable');
  handle.title = 'Drag to move this window — double-click to re-centre it';
  handle.addEventListener('pointerdown', onDragPointerDown);
  handle.addEventListener('pointermove', onDragPointerMove);
  handle.addEventListener('pointerup', onDragPointerUp);
  handle.addEventListener('pointercancel', onDragPointerUp);
  handle.addEventListener('lostpointercapture', onDragPointerUp);
  /* Double-click / double-tap is the escape hatch if it ends up somewhere
     silly — cheaper than hunting for a reset button. */
  handle.addEventListener('dblclick', recentreDialog);
}

function onDragPointerDown(event) {
  /* Anything interactive in the header belongs to the header, not to the drag.
     Without this, a mouse-down on a future close button would move the window
     instead of pressing the button. */
  /* (Deliberately not `[tabindex]` — the card itself carries tabindex="-1" as
     a focus home, and `closest` would match it from anywhere in the header,
     which would disable dragging entirely.) */
  if (event.target.closest && event.target.closest('button, a, input, select, textarea, [contenteditable]')) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (dragPointerId !== null) return;

  /* Double-tap re-centres. Detected here rather than left to `dblclick` alone
     because touch does not reliably raise dblclick, and because preventing the
     pointerdown default (which we must, to stop text selection dragging) can
     swallow it. The dblclick listener stays as the mouse-side belt. */
  const now = Date.now();
  if (
    lastTap
    && now - lastTap.at < 350
    && Math.abs(event.clientX - lastTap.x) < 24
    && Math.abs(event.clientY - lastTap.y) < 24
  ) {
    lastTap = null;
    recentreDialog();
    event.preventDefault();
    return;
  }
  lastTap = { at: now, x: event.clientX, y: event.clientY };

  const handle = event.currentTarget;
  dragPointerId = event.pointerId;
  dragStart = {
    pointerX: event.clientX,
    pointerY: event.clientY,
    offsetX: dialogOffset.x,
    offsetY: dialogOffset.y,
  };
  try {
    handle.setPointerCapture(event.pointerId);
  } catch (err) {
    /* Capture is a nicety; the drag still works without it. */
  }
  handle.classList.add('is-grabbing');
  if (cardEl) cardEl.classList.add('ff-bug-card--dragging');
  event.preventDefault();
}

function onDragPointerMove(event) {
  if (dragPointerId === null || event.pointerId !== dragPointerId || !dragStart) return;
  event.preventDefault();
  dialogOffset = clampOffset({
    x: dragStart.offsetX + (event.clientX - dragStart.pointerX),
    y: dragStart.offsetY + (event.clientY - dragStart.pointerY),
  });
  applyPlacement();
}

function onDragPointerUp(event) {
  if (dragPointerId === null) return;
  if (event && event.pointerId !== undefined && event.pointerId !== dragPointerId) return;
  endDrag(event && event.currentTarget);
  savePosition();
}

function endDrag(handle) {
  const node = handle || (cardEl && cardEl.querySelector('.ff-bug-head'));
  if (node) {
    node.classList.remove('is-grabbing');
    if (dragPointerId !== null && node.hasPointerCapture && node.hasPointerCapture(dragPointerId)) {
      try {
        node.releasePointerCapture(dragPointerId);
      } catch (err) {
        /* already gone */
      }
    }
  }
  if (cardEl) cardEl.classList.remove('ff-bug-card--dragging');
  dragPointerId = null;
  dragStart = null;
  ensureFocusInside();
}

function recentreDialog() {
  dialogOffset = { x: 0, y: 0 };
  placeDialog();
  savePosition();
}

/**
 * Measure where the CSS puts the dialog when left alone, then clamp the saved
 * offset against that and pin the dialog there. Call on open and whenever the
 * viewport changes; not during a drag, which only needs `applyPlacement`.
 */
function placeDialog() {
  if (!overlay || overlay.hidden || !cardEl) return;
  naturalBox = measureNatural();
  dialogOffset = clampOffset(dialogOffset);
  applyPlacement();
}

/** Alias kept for the resize/orientation listeners, which read better as this. */
function reclampDialog() {
  placeDialog();
}

function measureNatural() {
  /* Strip the placement so the flex centring in the stylesheet is what we
     measure. Nothing paints between here and `applyPlacement`, so there is no
     flicker — the browser only reflows. */
  cardEl.classList.remove('ff-bug-card--placed');
  cardEl.style.left = '';
  cardEl.style.top = '';
  cardEl.style.width = '';
  cardEl.style.maxHeight = '';
  const rect = cardEl.getBoundingClientRect();
  const head = cardEl.querySelector('.ff-bug-head');
  /* How far down from the card's top edge the header finishes — measured, not
     assumed. The header is a sticky box with negative margins bleeding it into
     the card's padding, so working this out from its height alone gets it
     wrong by however much padding and border sit above it. */
  const headExtent = head
    ? head.getBoundingClientRect().bottom - rect.top
    : Math.min(rect.height, 64);
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    headExtent,
  };
}

/**
 * Pin the dialog at natural + offset, and cap its height to whatever is left
 * between its top edge and the bottom of the screen.
 *
 * That cap is the part that makes dragging genuinely usable rather than a
 * gimmick. Without it, dragging the dialog down to uncover the map also pushes
 * its own Send/Cancel buttons off the bottom of the screen, and the only way
 * to reach them again is to drag it back over the thing you were trying to
 * look at. With it, the dialog simply gets shorter and scrolls inside itself.
 */
function applyPlacement() {
  if (!cardEl || !naturalBox) return;
  const pad = overlayPadding();
  const viewH = window.innerHeight || document.documentElement.clientHeight || 0;
  const left = Math.round(naturalBox.left + dialogOffset.x);
  const top = Math.round(naturalBox.top + dialogOffset.y);

  cardEl.classList.add('ff-bug-card--placed');
  cardEl.style.width = `${Math.round(naturalBox.width)}px`;
  cardEl.style.left = `${left}px`;
  cardEl.style.top = `${top}px`;
  cardEl.style.maxHeight = `${Math.max(Math.round(naturalBox.headExtent), Math.round(viewH - pad.bottom - top))}px`;
}

/**
 * Keep the whole header row on screen, inside the same safe-area padding the
 * overlay already uses. Sideways the dialog stays entirely on screen; downward
 * it may run past the bottom, because that is the useful direction — it is how
 * you uncover the map — and the height cap above keeps the rest reachable.
 */
function clampOffset(offset) {
  const wanted = {
    x: Number.isFinite(offset && offset.x) ? offset.x : 0,
    y: Number.isFinite(offset && offset.y) ? offset.y : 0,
  };
  if (!naturalBox || !naturalBox.width) return wanted;

  /* Reuse the overlay's own padding as the safe margin: it is already written
     as max(spacing, env(safe-area-inset-*)), so the notch is handled in CSS
     and never has to be parsed here. */
  const pad = overlayPadding();
  const viewW = window.innerWidth || document.documentElement.clientWidth || 0;
  const viewH = window.innerHeight || document.documentElement.clientHeight || 0;

  return {
    x: within(wanted.x, pad.left - naturalBox.left, viewW - pad.right - (naturalBox.left + naturalBox.width)),
    y: within(wanted.y, pad.top - naturalBox.top, viewH - pad.bottom - (naturalBox.top + naturalBox.headExtent)),
  };
}

/* On a viewport too small to satisfy the clamp the range inverts. Rather than
   pick an arbitrary edge, drop back to centred — which is where the CSS puts
   it and the only position guaranteed to be sane. */
function within(value, lo, hi) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) return 0;
  return Math.min(Math.max(value, lo), hi);
}

function overlayPadding() {
  try {
    const style = window.getComputedStyle(overlay);
    return {
      top: parseFloat(style.paddingTop) || 0,
      right: parseFloat(style.paddingRight) || 0,
      bottom: parseFloat(style.paddingBottom) || 0,
      left: parseFloat(style.paddingLeft) || 0,
    };
  } catch (err) {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
}

function loadPosition() {
  try {
    const raw = window.localStorage.getItem(POSITION_KEY);
    if (!raw) return { x: 0, y: 0 };
    const parsed = JSON.parse(raw);
    return {
      x: Number.isFinite(Number(parsed && parsed.x)) ? Number(parsed.x) : 0,
      y: Number.isFinite(Number(parsed && parsed.y)) ? Number(parsed.y) : 0,
    };
  } catch (err) {
    return { x: 0, y: 0 };
  }
}

function savePosition() {
  try {
    window.localStorage.setItem(POSITION_KEY, JSON.stringify({
      x: Math.round(dialogOffset.x),
      y: Math.round(dialogOffset.y),
    }));
  } catch (err) {
    /* Position is a convenience; losing it costs the player nothing. */
  }
}

/* Clicking the see-through surround now does nothing destructive, which on its
   own feels broken. A one-shot nudge says "the thing in front is still the
   thing you are talking to" without touching the form. */
function nudgeCard() {
  if (!cardEl) return;
  cardEl.classList.remove('ff-bug-card--nudge');
  void cardEl.offsetWidth;   // restart the animation
  cardEl.classList.add('ff-bug-card--nudge');
  window.setTimeout(() => cardEl && cardEl.classList.remove('ff-bug-card--nudge'), 400);
}

function focusables() {
  if (!cardEl) return [];
  const nodes = cardEl.querySelectorAll(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
  );
  return Array.from(nodes).filter((n) => !n.disabled && n.offsetParent !== null);
}

function firstFocusable() {
  return focusables()[0] || null;
}

/** Keep focus somewhere inside the dialog while it is open. */
function ensureFocusInside() {
  if (!overlay || overlay.hidden || !cardEl) return;
  const active = document.activeElement;
  if (active && active !== document.body && overlay.contains(active)) return;
  /* The card itself, not the first field: if focus merely slipped, dumping the
     player back into the title box mid-sentence would be worse than the slip. */
  try {
    cardEl.focus({ preventScroll: true });
  } catch (err) {
    cardEl.focus();
  }
}

function trapTab(event) {
  const items = focusables();
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/* --- capture helpers ----------------------------------------------------- */

/* captureSnapshot() is documented never to throw, but a bug reporter that dies
   on a broken game is exactly the reporter you needed. Belt and braces. */
function safeCapture() {
  try {
    return captureSnapshot();
  } catch (err) {
    return {
      schemaVersion: REPORT_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      captureError: String((err && err.message) || err),
    };
  }
}

function readBoardSvg() {
  try {
    const node = document.querySelector('#boardSvg');
    return (node && node.innerHTML) || null;
  } catch (err) {
    return null;
  }
}

/**
 * The one-line "here is what we are recording" reassurance. Everything is
 * optional — a snapshot taken from the setup screen has no turn and no
 * players, and the line should simply get shorter rather than say "undefined".
 */
function describeSnapshot(snapshot) {
  const game = (snapshot && snapshot.game) || {};
  const state = game.state || {};
  const parts = [];

  if (Number.isFinite(game.turnCount)) parts.push(`turn ${game.turnCount}`);

  const currentName = (game.currentPlayer && game.currentPlayer.name) || null;
  if (currentName) parts.push(`${currentName}’s turn`);

  if (game.boardName) parts.push(`${game.boardName} board`);

  const islands = countOf(state.islands);
  if (islands !== null) parts.push(`${islands} islands`);

  const bridges = countOf(state.bridges);
  if (bridges !== null) parts.push(`${bridges} bridges`);

  const players = Number.isFinite(game.playerCount) ? game.playerCount : countOf(state.players);
  if (players !== null) parts.push(`${players} players`);

  if (parts.length === 0) return 'Capturing: the current screen (no game in progress)';
  return `Capturing: ${parts.join(' · ')}`;
}

function countOf(value) {
  if (Array.isArray(value)) return value.length;
  if (Number.isFinite(value)) return value;
  if (value && typeof value === 'object') return Object.keys(value).length;
  return null;
}

/* --- the form ------------------------------------------------------------ */

function renderFormView() {
  const form = el('form', 'ff-bug-form');
  form.noValidate = false;

  form.appendChild(viewHeader(
    'Report a bug',
    `Tell us what went wrong. We’ll save a file describing the game exactly as it is right now — nothing about your game changes, and you can carry on playing straight afterwards. You’ll then be asked to email that file to ${SUPPORT_EMAIL}. Drag the title bar above if this window is covering the part of the map you need to look at.`,
  ));

  const summary = el('p', 'ff-bug-summary', describeSnapshot(stashedSnapshot));
  summary.setAttribute('role', 'status');
  form.appendChild(summary);

  const title = el('input', 'ff-bug-input');
  title.type = 'text';
  title.name = 'title';
  title.required = true;
  title.maxLength = 120;
  title.placeholder = 'One line: what went wrong?';
  title.setAttribute('data-autofocus', '');
  form.appendChild(field('Title', title, { required: true }));

  const category = el('select', 'ff-bug-input ff-bug-select');
  category.name = 'category';
  CATEGORIES.forEach((label) => {
    const option = el('option', null, label);
    option.value = label;
    category.appendChild(option);
  });
  form.appendChild(field('Category', category));

  const description = el('textarea', 'ff-bug-input ff-bug-textarea');
  description.name = 'description';
  description.required = true;
  description.rows = 4;
  description.placeholder = 'What did you do, and what did the game do?';
  form.appendChild(field('What happened?', description, { required: true }));

  const expected = el('textarea', 'ff-bug-input ff-bug-textarea');
  expected.name = 'expected';
  expected.rows = 3;
  expected.placeholder = 'Optional — what you thought would happen instead.';
  form.appendChild(field('What did you expect?', expected));

  const includeSvg = el('input');
  includeSvg.type = 'checkbox';
  includeSvg.className = 'ff-bug-check';
  includeSvg.checked = true;
  includeSvg.name = 'includeBoardSvg';
  const checkLabel = el('label', 'ff-bug-checkline');
  checkLabel.appendChild(includeSvg);
  checkLabel.appendChild(el('span', null, 'Include a picture of the board'));
  form.appendChild(checkLabel);

  const error = el('p', 'ff-bug-error');
  error.hidden = true;
  error.setAttribute('role', 'alert');
  form.appendChild(error);

  const actions = el('div', 'ff-bug-actions');
  actions.appendChild(button('ff-bug-btn ff-bug-btn--ghost', 'Cancel', () => requestClose()));
  actions.appendChild(button('ff-bug-btn ff-bug-btn--primary', 'Send report', null, { type: 'submit' }));
  form.appendChild(actions);

  form.appendChild(archiveFooter());

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    /* Native validation gives the browser's own bubbles; the inline line is a
       second, always-visible statement for anyone who dismissed them. */
    if (!form.reportValidity()) {
      error.textContent = 'A title and a description of what happened are both needed.';
      error.hidden = false;
      return;
    }
    error.hidden = true;
    submitReport({
      title: title.value.trim(),
      category: category.value,
      description: description.value.trim(),
      expected: expected.value.trim(),
      actual: description.value.trim(),
      includeBoardSvg: includeSvg.checked,
    });
  });

  return form;
}

function field(labelText, control, { required = false } = {}) {
  const wrap = el('label', 'ff-bug-field');
  const label = el('span', 'ff-bug-label', labelText);
  if (required) label.appendChild(el('span', 'ff-bug-req', ' *'));
  wrap.appendChild(label);
  wrap.appendChild(control);
  return wrap;
}

function viewHeader(titleText, blurbText) {
  const head = el('div', 'ff-bug-head');

  /* The title bar doubles as the drag handle, so it says so: a grip glyph for
     the eye, a title attribute for the hover, and a spoken hint for anyone on
     a screen reader who cannot see either. */
  const bar = el('div', 'ff-bug-head__bar');
  const grip = el('span', 'ff-bug-grip', '⠿');
  grip.setAttribute('aria-hidden', 'true');
  bar.appendChild(grip);
  bar.appendChild(el('h2', 'ff-bug-title', titleText));
  head.appendChild(bar);

  if (blurbText) head.appendChild(el('p', 'ff-bug-blurb', blurbText));

  head.appendChild(el(
    'span',
    'ff-bug-sr',
    'This title bar can be dragged to move the window off the board; double-click it to re-centre.',
  ));
  return head;
}

function archiveFooter() {
  const foot = el('div', 'ff-bug-foot');
  const count = readArchive().length;
  foot.appendChild(button(
    'ff-bug-link',
    `Past reports (${count})`,
    () => showView(renderArchiveView()),
  ));
  return foot;
}

/* --- submitting ---------------------------------------------------------- */

function submitReport(userInput) {
  let report;
  try {
    report = buildBugReport(stashedSnapshot, userInput);
  } catch (err) {
    /* If the builder itself falls over the player still deserves a file, so
       assemble the barest possible report by hand rather than losing their
       typing. */
    report = {
      schemaVersion: REPORT_SCHEMA_VERSION,
      id: `ffbug-${stampFor(new Date()).replace(/-/g, '')}-local`,
      createdAt: new Date().toISOString(),
      buildError: String((err && err.message) || err),
      report: { ...userInput },
      game: (stashedSnapshot && stashedSnapshot.game) || null,
    };
  }

  /* The capture module deliberately leaves boardSvg null — attaching the
     markup is a UI decision, and it is ours to make. Prefer the copy stashed
     when the modal opened so the picture matches the frozen state. */
  if (userInput.includeBoardSvg) {
    report.boardSvg = stashedBoardSvg !== null ? stashedBoardSvg : readBoardSvg();
  } else {
    report.boardSvg = null;
  }

  const filename = buildFilename(report, userInput.title);
  const json = JSON.stringify(report, null, 2);

  /* Download first. The archive is a convenience; the file is the deliverable,
     and a full localStorage must not be allowed to cost the player their
     report. */
  let downloaded = true;
  try {
    downloadJson(filename, report);
  } catch (err) {
    downloaded = false;
  }

  const archiveResult = archiveReport(report);

  showView(renderConfirmationView({ report, filename, json, downloaded, archiveResult }));
}

function buildFilename(report, rawTitle) {
  const when = parseDate(report && report.createdAt) || new Date();
  return `firefly-bug-${stampFor(when)}-${slugify(rawTitle)}.json`;
}

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `YYYY-MM-DD-HHMM`, in the player's own local time — the time they will
    recognise when they go looking in Downloads. */
function stampFor(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    `${pad(date.getHours())}${pad(date.getMinutes())}`,
  ].join('-');
}

/** Filenames get whatever the player typed, so this has to be brutal. */
function slugify(text) {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug || 'report';
}

function downloadJson(filename, payload) {
  const json = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = el('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  /* Revoke on the next tick: revoking synchronously can beat the browser to
     the fetch in some engines. */
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return filename;
}

/* --- confirmation -------------------------------------------------------- */

/**
 * A mailto: for the finished report, pre-addressed and pre-titled.
 *
 * A mailto can carry a subject and a body but NOT an attachment, so the body's
 * job is to remind the sender to attach the file and to name it exactly. The
 * report ID goes in both subject and body so an email that arrives with the
 * attachment missing can still be matched against the player's local archive.
 */
function supportMailtoHref(report, filename) {
  const id = (report && report.id) || '(unknown)';
  const title = (report && report.report && report.report.title) || 'Bug report';
  const subject = `Firefly Festival bug report — ${title}`;
  const body = [
    'Please attach the report file before sending — it is the whole point of the email!',
    '',
    `File to attach:  ${filename}`,
    'Where to find it:  your Downloads folder',
    `Report ID:  ${id}`,
    '',
    'Anything else you remember about what happened:',
    '',
  ].join('\n');
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function renderConfirmationView({ report, filename, json, downloaded, archiveResult }) {
  const view = el('div', 'ff-bug-done');

  view.appendChild(viewHeader(
    'Thank you — report saved',
    downloaded
      ? 'Your report has been downloaded. Nothing in your game has changed; press Back to game and carry on.'
      : 'Your browser blocked the download. Use “Copy full report to clipboard” below and paste it somewhere safe.',
  ));

  const facts = el('dl', 'ff-bug-facts');
  addFact(facts, 'File', filename);
  addFact(facts, 'Saved to', downloaded ? 'your Downloads folder' : 'not saved — see above');
  addFact(facts, 'Report ID', (report && report.id) || '(none)');
  addFact(facts, 'Size', formatBytes(json.length));
  view.appendChild(facts);

  /* The last hop. Saving the file achieves nothing on its own — see the comment
     on SUPPORT_EMAIL. Built with createElement/textContent rather than a
     template string because `filename` contains the player's own typed title. */
  const callout = el('div', 'ff-bug-callout');
  callout.appendChild(el('p', 'ff-bug-callout__title', 'One last step — please email us the file'));

  const line = el('p', 'ff-bug-callout__body');
  line.appendChild(document.createTextNode('Attach '));
  line.appendChild(el('strong', 'ff-bug-callout__file', filename));
  line.appendChild(document.createTextNode(' from your Downloads folder and send it to '));
  const mail = el('a', 'ff-bug-callout__mail', SUPPORT_EMAIL);
  mail.href = supportMailtoHref(report, filename);
  line.appendChild(mail);
  line.appendChild(document.createTextNode(
    '. Without the file we only know that something went wrong, not what.'
  ));
  callout.appendChild(line);
  view.appendChild(callout);

  if (archiveResult.note) {
    view.appendChild(el('p', 'ff-bug-note', archiveResult.note));
  }

  const status = el('p', 'ff-bug-status');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const say = (message) => {
    status.textContent = message;
    status.hidden = false;
  };

  const actions = el('div', 'ff-bug-actions ff-bug-actions--wrap');

  /* An <a href="mailto:"> rather than a button calling window.location: it
     degrades honestly. A player with no mail client gets a link that does
     nothing much, instead of a button that appears to fail, and they can still
     right-click to copy the address. */
  const emailLink = el('a', 'ff-bug-btn ff-bug-btn--ghost', 'Email this report');
  emailLink.href = supportMailtoHref(report, filename);
  emailLink.addEventListener('click', () => {
    say(`Attach ${filename} from your Downloads folder before sending.`);
  });
  actions.appendChild(emailLink);

  actions.appendChild(button('ff-bug-btn ff-bug-btn--ghost', 'Copy report ID', async () => {
    const ok = await copyText((report && report.id) || '');
    say(ok ? 'Report ID copied.' : 'Copying isn’t available here — the ID is shown above.');
  }));
  actions.appendChild(button('ff-bug-btn ff-bug-btn--ghost', 'Copy full report to clipboard', async () => {
    const ok = await copyText(json);
    say(ok
      ? 'Full report copied to the clipboard.'
      : 'Copying isn’t available here — use the downloaded file instead.');
  }));
  const back = button('ff-bug-btn ff-bug-btn--primary', 'Back to game', closeModal);
  back.setAttribute('data-autofocus', '');
  actions.appendChild(back);

  view.appendChild(status);
  view.appendChild(actions);
  view.appendChild(archiveFooter());
  return view;
}

function addFact(list, term, value) {
  list.appendChild(el('dt', 'ff-bug-fact-term', term));
  list.appendChild(el('dd', 'ff-bug-fact-value', value));
}

/** Clipboard access needs a secure context and a permission; both can be
    absent, and neither is worth an exception the player can see. */
async function copyText(text) {
  try {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return false;
    await navigator.clipboard.writeText(String(text));
    return true;
  } catch (err) {
    return false;
  }
}

/* --- archive ------------------------------------------------------------- */

/* Every localStorage call is wrapped: Safari private mode throws on write,
   quota throws on a big report, and a hand-edited key can throw on parse.
   None of those are the player's problem. */

function readArchive() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function writeArchive(list) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch (err) {
    return false;
  }
}

/** Rough byte cost of one report. localStorage budgets in UTF-16 code units,
    which is what `String.length` counts, so this is the number that matters
    for the quota rather than the UTF-8 byte length. */
function approxBytes(value) {
  try {
    return JSON.stringify(value).length;
  } catch (err) {
    return 0;
  }
}

/**
 * Put a report at the front of the archive and trim back to budget.
 * @returns {{stored:boolean, evicted:number, note:(string|null)}}
 */
function archiveReport(report) {
  const list = readArchive();
  list.unshift(report);

  let evicted = 0;

  /* Count first — cheapest test. */
  while (list.length > MAX_REPORTS) {
    list.pop();
    evicted += 1;
  }

  /* Then size. Recomputed each pass because reports vary hugely: one report
     with an 18-island board SVG can outweigh ten without. */
  let total = list.reduce((sum, item) => sum + approxBytes(item), 0);
  while (list.length > 1 && total > MAX_TOTAL_BYTES) {
    total -= approxBytes(list.pop());
    evicted += 1;
  }

  let stored = writeArchive(list);

  /* A quota error can still land — other keys share the origin's budget. Shed
     the oldest and try again rather than giving up on the archive entirely. */
  while (!stored && list.length > 1) {
    list.pop();
    evicted += 1;
    stored = writeArchive(list);
  }

  let note = null;
  if (!stored) {
    note = 'This report could not be added to the local archive (storage is unavailable), but the downloaded file is complete.';
  } else if (evicted > 0) {
    note = evicted === 1
      ? 'The oldest archived report was removed to stay within the local storage budget.'
      : `The ${evicted} oldest archived reports were removed to stay within the local storage budget.`;
  }

  return { stored, evicted, note };
}

function deleteArchivedReport(id) {
  const list = readArchive().filter((item) => !item || item.id !== id);
  return writeArchive(list);
}

function clearArchive() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch (err) {
    return false;
  }
}

/* --- archive viewer ------------------------------------------------------ */

function renderArchiveView() {
  const view = el('div', 'ff-bug-archive');
  const reports = readArchive();

  view.appendChild(viewHeader(
    'Past reports',
    'Reports are kept in this browser only — at most 20 of them, and never more than about 4 MB. Downloading again gives you the same file.',
  ));

  if (reports.length === 0) {
    view.appendChild(el('p', 'ff-bug-empty', 'No reports have been filed from this browser yet.'));
  } else {
    const list = el('ul', 'ff-bug-list');
    reports.forEach((report) => list.appendChild(archiveRow(report)));
    view.appendChild(list);
  }

  const status = el('p', 'ff-bug-status');
  status.setAttribute('role', 'status');
  status.hidden = true;
  view.appendChild(status);

  const actions = el('div', 'ff-bug-actions ff-bug-actions--wrap');

  if (reports.length > 0) {
    actions.appendChild(button('ff-bug-btn ff-bug-btn--ghost', 'Export all', () => {
      const result = exportAllReports();
      status.textContent = `Exported ${result.count} report${result.count === 1 ? '' : 's'} as ${result.filename}.`;
      status.hidden = false;
    }));

    /* Clear all is the one irreversible control here, so it asks twice: the
       first click swaps the button for its own confirmation. */
    const clearBtn = button('ff-bug-btn ff-bug-btn--danger', 'Clear all', () => {
      clearBtn.textContent = 'Really clear all? Click again';
      clearBtn.classList.add('ff-bug-btn--armed');
      clearBtn.onclick = () => {
        clearArchive();
        showView(renderArchiveView());
      };
    });
    actions.appendChild(clearBtn);
  }

  actions.appendChild(button('ff-bug-btn ff-bug-btn--ghost', 'Report a new bug', () => {
    stashedSnapshot = safeCapture();
    stashedBoardSvg = readBoardSvg();
    showView(renderFormView());
  }));
  const back = button('ff-bug-btn ff-bug-btn--primary', 'Back to game', closeModal);
  back.setAttribute('data-autofocus', '');
  actions.appendChild(back);

  view.appendChild(actions);
  return view;
}

function archiveRow(report) {
  const row = el('li', 'ff-bug-row');
  const meta = (report && report.report) || {};

  const main = el('div', 'ff-bug-row__main');
  main.appendChild(el('span', 'ff-bug-row__title', meta.title || '(untitled)'));

  const sub = el('span', 'ff-bug-row__sub');
  const bits = [formatDate(report && report.createdAt)];
  if (meta.category) bits.push(meta.category);
  bits.push(formatBytes(approxBytes(report)));
  sub.textContent = bits.filter(Boolean).join(' · ');
  main.appendChild(sub);
  row.appendChild(main);

  const rowActions = el('div', 'ff-bug-row__actions');
  rowActions.appendChild(button('ff-bug-btn ff-bug-btn--small', 'Download again', () => {
    downloadJson(buildFilename(report, meta.title), report);
  }));

  const del = button('ff-bug-btn ff-bug-btn--small ff-bug-btn--danger', 'Delete', () => {
    deleteArchivedReport(report && report.id);
    showView(renderArchiveView());
  });
  rowActions.appendChild(del);
  row.appendChild(rowActions);

  return row;
}

function formatDate(value) {
  const date = parseDate(value);
  if (!date) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
