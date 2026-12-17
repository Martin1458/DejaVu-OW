// The hints that appear when you point at something, drawn in the app's theme
// instead of the browser's plain white box.
//
// Pages keep writing ordinary `title` attributes. The first time the pointer or
// the keyboard reaches one, its text moves to `data-tip` (which is what stops
// the browser drawing its own) and is shown here. With several lines, the first
// is the headline.
(function () {
  var SHOW_DELAY_MS = 300;
  var GAP = 8;     // between the hint and what it describes
  var MARGIN = 6;  // from the window's edge

  var box = null, timer = null, current = null;

  var CSS =
    '#dv-tip{position:fixed;z-index:100;left:0;top:0;max-width:260px;padding:7px 10px;box-sizing:border-box;' +
      'background:var(--surface,rgb(var(--panel-rgb,12,13,20)));color:var(--text,#f4f4f6);' +
      'border:1px solid var(--border,rgba(255,255,255,.28));border-radius:6px;box-shadow:0 4px 14px rgba(0,0,0,.45);' +
      'font:12px/1.45 "Segoe UI",Arial,sans-serif;white-space:pre-line;overflow-wrap:anywhere;' +
      'pointer-events:none;opacity:0;visibility:hidden;transition:opacity .12s}' +
    '#dv-tip.on{opacity:1;visibility:visible}' +
    '#dv-tip b{display:block;font-size:13px;font-weight:600}' +
    '@media (prefers-reduced-motion:reduce){#dv-tip{transition:none}}';

  // `title` is re-read every time, because pages change or clear it.
  function textOf(el) {
    if (el.hasAttribute('title')) {
      var title = el.getAttribute('title');
      el.removeAttribute('title');
      if (title) el.setAttribute('data-tip', title); else el.removeAttribute('data-tip');
      // `title` also told screen readers about the element; keep that. An icon
      // with no text of its own gets it as its name, anything else as a note.
      if (title && !el.hasAttribute('aria-label') && !el.hasAttribute('alt')) {
        el.setAttribute(el.textContent.trim() ? 'aria-description' : 'aria-label', title.replace(/\n/g, ', '));
      }
    }
    return el.getAttribute('data-tip') || '';
  }

  function target(node) {
    return node && node.closest ? node.closest('[title], [data-tip]') : null;
  }

  function show(el, text) {
    if (!el.isConnected) return;
    if (!box) {
      var style = document.createElement('style');
      style.textContent = CSS;
      document.head.appendChild(style);
      box = document.createElement('div');
      box.id = 'dv-tip';
      box.setAttribute('role', 'tooltip');
      document.body.appendChild(box);
    }
    // Names and notes can be in here: text nodes only.
    box.textContent = '';
    var lines = text.split('\n');
    if (lines.length > 1) {
      var head = document.createElement('b');
      head.textContent = lines.shift();
      box.appendChild(head);
    }
    box.appendChild(document.createTextNode(lines.join('\n')));

    var at = el.getBoundingClientRect();
    var size = box.getBoundingClientRect();
    var left = at.left + at.width / 2 - size.width / 2;
    var top = at.bottom + GAP;
    if (top + size.height > window.innerHeight - MARGIN) top = at.top - GAP - size.height;
    box.style.left = Math.round(Math.max(MARGIN, Math.min(left, window.innerWidth - size.width - MARGIN))) + 'px';
    box.style.top = Math.round(Math.max(MARGIN, top)) + 'px';
    box.classList.add('on');
  }

  function hide() {
    clearTimeout(timer);
    current = null;
    if (box) box.classList.remove('on');
  }

  function reach(el) {
    if (el === current) return;
    var open = !!(box && box.classList.contains('on'));
    hide();
    if (!el) return;
    var text = textOf(el);
    if (!text) return;
    current = el;
    // Moving along a row of things that all have hints: no wait after the first.
    timer = setTimeout(function () { if (current === el) show(el, text); }, open ? 0 : SHOW_DELAY_MS);
  }

  document.addEventListener('mouseover', function (e) { reach(target(e.target)); });
  document.addEventListener('mouseleave', hide);
  // Only when the keyboard brought you there. Focus also moves by itself, back
  // to the button that opened a panel when the panel closes, and a hint popping
  // up then looks like it came from nowhere.
  var movedAt = 0;
  document.addEventListener('keydown', function (e) {
    if (['Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].indexOf(e.key) !== -1) movedAt = Date.now();
  }, true);
  document.addEventListener('focusin', function (e) {
    var el = target(e.target);
    if (el && Date.now() - movedAt < 100) reach(el);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('mousedown', hide);
  document.addEventListener('keydown', function (e) { if (Date.now() - movedAt >= 100 || e.key === 'Escape') hide(); });
  document.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
})();
