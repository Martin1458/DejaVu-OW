// Full or compact overlay, as two cards with a small picture of each. Used by
// Settings and by the welcome screen, so a new player sees what the overlay
// looks like before their first match. The pictures are drawn with the app's own
// theme variables and hero art, with invented players.
//
// Needs settings.js and hero-icons.js on the page.
var DejaVuLayoutPicker = (function () {
  var LAYOUTS = [
    { id: 'full', name: 'Full overlay', text: 'A table with every stat. All enemies stay in it, so you can follow your kills and deaths against them.' },
    { id: 'compact', name: 'Compact overlay', text: 'Only people you’ve met, with your record in words. Everyone else shares a line.' }
  ];

  var CSS =
    '.lp{display:grid;grid-template-columns:1fr 1fr;gap:10px}' +
    '.lp-card{display:flex;flex-direction:column;gap:8px;width:auto;margin:0;padding:10px;text-align:left;font:inherit;font-size:12px;line-height:1.4;' +
      'color:var(--text,#eee);background:var(--input,#221f2e);border:1px solid var(--border,#383349);border-radius:6px;cursor:pointer}' +
    '.lp-card:hover{background:var(--btn-hover,#352e50)}' +
    '.lp-card[aria-checked=true]{border-color:rgb(var(--accent-rgb,255,196,77));box-shadow:0 0 0 1px rgb(var(--accent-rgb,255,196,77))}' +
    '.lp-name{font-size:13px;font-weight:600}.lp-text{opacity:.8}' +
    '.lp-pic{height:98px;padding:7px 8px;border-radius:5px;overflow:hidden;box-sizing:border-box;background:rgb(var(--panel-rgb,12,13,20));border:1px solid var(--panel-border,rgba(255,255,255,.12));font-size:10px;line-height:1.3;color:#f4f4f6}' +
    '.lp-pic img{width:16px;height:16px;border-radius:3px;object-fit:cover;display:block}' +
    '.lp-row{display:grid;grid-template-columns:16px 1fr 22px 26px;gap:6px;align-items:center;padding:2px 0;border-bottom:1px solid rgba(255,255,255,.1);font-weight:600}' +
    '.lp-row span:nth-child(n+3){text-align:center}' +
    '.lp-big{display:grid;grid-template-columns:28px 1fr;gap:8px;padding:1px 0 6px;border-bottom:1px solid rgba(255,255,255,.1);font-weight:400}' +
    '.lp-big img{width:28px;height:28px}.lp-big b{display:block;font-size:11px}' +
    '.lp-new{display:flex;gap:5px;align-items:center;padding-top:4px;white-space:nowrap}' +
    '.lp .tm{color:#2ee87f}.lp .en{color:#ff5a4f}';

  function img(hero) {
    var path = DejaVuHeroIcons.resolve(hero);
    return path ? '<img src="' + path + '" alt="">' : '<i></i>';
  }
  function row(hero, name, side, games, kd) {
    return '<div class="lp-row">' + img(hero) + '<span class="' + side + '">' + name + '</span><span>' + games + '</span><span>' + kd + '</span></div>';
  }
  function big(hero, name, side, text) {
    return '<div class="lp-big">' + img(hero) + '<span><b class="' + side + '">' + name + '</b>' + text + '</span></div>';
  }
  function fresh(label, side, heroes) {
    return '<div class="lp-new"><span class="' + side + '">' + label + '</span>' + heroes.map(img).join('') + '</div>';
  }
  // Fixed markup with no outside values in it, so innerHTML is safe here.
  var PICTURES = {
    full: function () {
      return row('MERCY', 'NovaSpark', 'tm', '34', '') + row('ORISA', 'StarKnight', 'en', '8', '0/2') +
        row('ASHE', 'MangoFish', 'en', 'New', '2/1') + fresh('New', 'tm', ['ANA', 'REINHARDT', 'TRACER']);
    },
    compact: function () {
      return big('MERCY', 'NovaSpark', 'tm', '34th game, 19–13 together') +
        fresh('New', 'tm', ['ANA', 'REINHARDT', 'TRACER']) + fresh('New', 'en', ['ASHE', 'LUCIO', 'KIRIKO']);
    }
  };

  // Tells the background page, which owns the overlay window's size, and which
  // passes the new layout on to the overlay if one is up.
  function notify() {
    overwolf.windows.obtainDeclaredWindow('background', function (result) {
      if (result.success && result.window) {
        overwolf.windows.sendMessage(result.window.id, 'overlay-layout-changed', {}, function () {});
      }
    });
  }

  function mount(container, onPick) {
    if (!document.getElementById('lp-style')) {
      var style = document.createElement('style');
      style.id = 'lp-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    container.className = 'lp';
    container.setAttribute('role', 'radiogroup');
    container.setAttribute('aria-label', 'Overlay layout');
    var cards = LAYOUTS.map(function (layout) {
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'lp-card';
      card.setAttribute('role', 'radio');
      card.setAttribute('data-layout', layout.id);
      card.innerHTML = '<div class="lp-pic" aria-hidden="true">' + PICTURES[layout.id]() + '</div>' +
        '<span class="lp-name">' + layout.name + '</span><span class="lp-text">' + layout.text + '</span>';
      card.addEventListener('click', function () { pick(layout.id); });
      container.appendChild(card);
      return card;
    });
    function paint() {
      var current = DejaVuSettings.getOverlayLayout();
      cards.forEach(function (card) {
        var on = card.getAttribute('data-layout') === current;
        card.setAttribute('aria-checked', on ? 'true' : 'false');
        card.tabIndex = on ? 0 : -1;
      });
    }
    function pick(id) {
      if (DejaVuSettings.getOverlayLayout() !== id) {
        DejaVuSettings.setOverlayLayout(id);
        notify();
        if (onPick) onPick(id);
      }
      paint();
    }
    // A radio group is one Tab stop; the arrow keys move inside it.
    container.addEventListener('keydown', function (e) {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(e.key) === -1) return;
      e.preventDefault();
      var next = cards[(cards.indexOf(document.activeElement) + 1) % cards.length];
      pick(next.getAttribute('data-layout'));
      next.focus();
    });
    paint();
  }

  return { mount: mount };
})();
