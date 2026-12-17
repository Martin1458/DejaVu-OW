// History Browser (see DEJAVU_OW_PLAN.md §6.2) — standalone window, no GEP
// dependency. Reads/writes the same IndexedDB database as the background
// window via storage.js (shared origin, so a second connection is fine).

(function () {
  var allPlayers = [];
  var allRecords = {}; // battlenet_tag -> win/loss summary from getAllRecords(), or absent
  var matchCount = 0;
  var sortKey = 'encounter_count';
  var sortDir = -1; // most games first by default

  // Which players the table lists. Most people are only ever met once, so it
  // opens on the ones you've met again.
  var KEY_PLAYERS_FILTER = 'dejavu.players.filter';
  var PLAYER_FILTERS = [
    { id: 'met', label: 'Met before', test: function (p) { return p.encounter_count > 1; } },
    { id: 'notes', label: 'With notes', test: function (p) { return !!(p.notes || (p.tags && p.tags.length)); } },
    { id: 'all', label: 'Everyone', test: function () { return true; } }
  ];
  var playersFilter = 'met';
  try { playersFilter = localStorage.getItem(KEY_PLAYERS_FILTER) || 'met'; } catch (e) {}
  // Rows drawn at a time. Drawing a whole history at once (4,000+ players) made
  // every keystroke in the search box stutter.
  var PLAYERS_PAGE = 100;
  var playersShown = PLAYERS_PAGE;

  var rowsEl, statusEl, searchEl, moreEl;
  var modalBackdrop, modalName, modalTag, modalRecord, modalFacts, modalMatches, modalNotes, modalStatus;
  var activeTag = null;

  // Separate log file from the background window's (each window is its own JS
  // context, so this is a distinct DejaVuFileLog instance/file, not shared) —
  // but until now this window logged nowhere at all, which was a real blind
  // spot when it froze with nothing to inspect afterward.
  function logDiag(line) {
    console.log('[DejaVuHistory] ' + line);
    if (window.DejaVuFileLog) DejaVuFileLog.log('[history] ' + line);
  }

  // The three panels (player, Settings, DejaVu+) as dialogs: focus moves into
  // the panel when it opens and back to whatever opened it when it closes,
  // Tab stays inside while it is up, and Esc closes it. Each panel calls
  // opened() after showing itself and closed() after hiding itself.
  var Dialogs = (function () {
    var stack = [];
    function focusables(panel) {
      return [].slice.call(panel.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'))
        .filter(function (node) { return !node.disabled && !node.hidden && node.getClientRects().length; });
    }
    function opened(panel, close, restore) {
      if (stack.some(function (entry) { return entry.panel === panel; })) return;
      stack.push({ panel: panel, close: close, opener: document.activeElement, restore: restore });
      panel.focus();
    }
    function closed(panel) {
      for (var i = stack.length - 1; i >= 0; i--) {
        if (stack[i].panel !== panel) continue;
        var entry = stack.splice(i, 1)[0];
        if (entry.opener && entry.opener !== document.body && document.contains(entry.opener)) entry.opener.focus();
        else if (entry.restore) entry.restore();
        return;
      }
    }
    document.addEventListener('keydown', function (e) {
      var top = stack[stack.length - 1];
      if (!top) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        top.close();
        return;
      }
      if (e.key !== 'Tab') return;
      var nodes = focusables(top.panel);
      var active = document.activeElement;
      if (!nodes.length) { e.preventDefault(); return; }
      var first = nodes[0], last = nodes[nodes.length - 1];
      if (!top.panel.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && (active === first || active === top.panel)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    });
    return { opened: opened, closed: closed };
  })();

  // Overwolf's product guidelines want the hotkeys discoverable from inside
  // the app, and Overwolf's own settings are the only place they can be
  // changed — so print what is actually bound, not the manifest defaults, and
  // follow along if the user rebinds one while this window is open.
  function renderHotkeys() {
    var el = document.getElementById('hotkey-list');
    var rows = [
      { name: 'toggle_overlay', text: 'show or hide the overlay during a match' },
      { name: 'open_history', text: 'open or close this window' }
    ];
    DejaVuHotkeys.watch(function (keys) {
      logDiag('hotkeys shown in settings: ' + JSON.stringify(keys));
      el.textContent = '';
      rows.forEach(function (row) {
        var line = document.createElement('div');
        var key = document.createElement('b');
        // Built as nodes rather than innerHTML: the binding string comes from
        // outside this window.
        key.textContent = DejaVuHotkeys.label(keys, row.name) || 'Not set';
        line.appendChild(key);
        line.appendChild(document.createTextNode(': ' + row.text));
        el.appendChild(line);
      });
    });
  }

  // Themes panel: colour themes, the overlay badge, and the DejaVu+ plan.
  // Free users can click a locked theme to preview it in this window; the
  // preview is dropped when the panel closes unless DejaVu+ is active.
  function initThemes() {
    var backdrop = document.getElementById('themes-backdrop');
    var grid = document.getElementById('theme-grid');
    var themeStatus = document.getElementById('theme-status');
    var amount = document.getElementById('supporter-amount');
    var buy = document.getElementById('supporter-buy');
    var buyBlock = document.getElementById('plus-buy');
    var restore = document.getElementById('supporter-refresh');
    var manage = document.getElementById('supporter-manage');
    var login = document.getElementById('supporter-login');
    var previewing = null;

    function notifyOverlay(id) {
      // The background makes the smart-open decision, so it hears these too.
      ['overlay', 'background'].forEach(function (name) {
        overwolf.windows.obtainDeclaredWindow(name, function (result) {
          if (result.success && result.window) overwolf.windows.sendMessage(result.window.id, id, {}, function () {});
        });
      });
    }
    function hasAccess() { return DejaVuSupporter.hasAccess(); }
    function applySaved() {
      previewing = null;
      DejaVuThemes.apply(DejaVuSettings.getEffectiveTheme());
    }

    var LOCK_ICON = document.querySelector('.badge-choice .lock-ico').outerHTML;
    var cards = DejaVuThemes.list.map(function (theme) {
      var card = document.createElement('button');
      card.className = 'theme-card';
      card.setAttribute('data-theme-id', theme.id);
      var swatch = document.createElement('div');
      swatch.className = 'theme-swatch';
      ['--bg', '--btn', '--border'].forEach(function (name) {
        var s = document.createElement('span');
        s.style.background = theme.vars[name];
        swatch.appendChild(s);
      });
      var accent = document.createElement('span');
      accent.style.background = 'rgb(' + theme.vars['--accent-rgb'] + ')';
      swatch.appendChild(accent);
      var name = document.createElement('span');
      name.className = 'choice-name';
      name.textContent = theme.name;
      card.appendChild(swatch);
      card.appendChild(name);
      if (!theme.free) {
        name.insertAdjacentHTML('beforeend', LOCK_ICON);
        card.title = 'Included with DejaVu+';
      }
      card.addEventListener('click', function () { chooseTheme(theme); });
      grid.appendChild(card);
      return card;
    });

    function chooseTheme(theme) {
      if (theme.free || hasAccess()) {
        DejaVuSettings.setTheme(theme.id);
        applySaved();
        themeStatus.textContent = '';
        notifyOverlay('theme-changed');
        logDiag('theme -> ' + theme.id);
      } else {
        previewing = theme.id;
        DejaVuThemes.apply(theme.id);
        themeStatus.textContent = 'Previewing ' + theme.name + '. Get DejaVu+ above to keep it and use it in game.';
      }
      renderChoices();
    }

    function renderChoices() {
      var access = hasAccess();
      var shown = previewing || DejaVuSettings.getEffectiveTheme();
      cards.forEach(function (card) {
        var theme = DejaVuThemes.get(card.getAttribute('data-theme-id'));
        card.classList.toggle('selected', theme.id === shown);
        card.setAttribute('aria-pressed', theme.id === shown ? 'true' : 'false');
        card.classList.toggle('unlocked', theme.free || access);
      });
      var mode = access ? DejaVuSettings.getOpenMode() : 'start';
      openModes.forEach(function (radio) {
        radio.disabled = !access;
        radio.checked = radio.value === mode;
        radio.closest('.tier-row').classList.toggle('disabled', !access);
      });
      ['smart-lock', 'theme-lock', 'theme-lock-hint', 'badge-lock'].forEach(function (id) {
        document.getElementById(id).classList.toggle('hidden', access);
      });
      var badge = DejaVuSettings.getBadgeIcon();
      document.querySelectorAll('.badge-choice').forEach(function (btn) {
        var id = btn.getAttribute('data-badge');
        btn.classList.toggle('selected', id === badge);
        btn.setAttribute('aria-pressed', id === badge ? 'true' : 'false');
        btn.classList.toggle('unlocked', id === 'default' || access);
        btn.disabled = id === 'pasik' && !access;
        btn.title = btn.disabled ? 'Included with DejaVu+' : '';
      });
    }

    var openModes = Array.prototype.slice.call(document.querySelectorAll('input[name="open-mode"]'));
    openModes.forEach(function (radio) {
      radio.addEventListener('change', function () {
        if (!radio.checked) return;
        DejaVuSettings.setOpenMode(radio.value);
        logDiag('open mode -> ' + radio.value);
      });
    });

    document.querySelectorAll('.badge-choice').forEach(function (btn) {
      btn.addEventListener('click', function () {
        DejaVuSettings.setPasikIconPreferred(btn.getAttribute('data-badge') === 'pasik');
        notifyOverlay('badge-icon-changed');
        renderChoices();
      });
    });

    var panel = document.getElementById('themes-modal');
    function open() {
      backdrop.classList.remove('hidden');
      themeStatus.textContent = '';
      renderChoices();
      DejaVuSupporter.refresh();
      Dialogs.opened(panel, close);
    }
    function close() {
      backdrop.classList.add('hidden');
      if (previewing) applySaved();
      themeStatus.textContent = '';
      Dialogs.closed(panel);
    }
    document.getElementById('themes-btn').addEventListener('click', open);
    document.getElementById('themes-close').addEventListener('click', close);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });

    login.addEventListener('click', function () { overwolf.profile.openLoginDialog(); });
    buy.addEventListener('click', function () {
      buy.disabled = true;
      amount.disabled = true;
      DejaVuSupporter.checkout(amount.value).catch(function () {
        document.getElementById('supporter-status').textContent = 'Could not open checkout. Please try again.';
      }).finally(function () {
        buy.disabled = !DejaVuSupporter.snapshot().canPurchase;
        amount.disabled = hasAccess();
      });
    });
    restore.addEventListener('click', function () {
      DejaVuSupporter.refresh();
      notifyOverlay('supporter-refresh');
    });
    manage.addEventListener('click', function () {
      overwolf.utils.openUrlInDefaultBrowser('https://portal.tebex.io/');
    });

    DejaVuSupporter.watch(function (state) {
      var messages = {
        setup: 'DejaVu+ is not available yet.',
        checking: 'Checking your subscription...',
        login: 'Sign in to Overwolf to get DejaVu+ or check your subscription.',
        ready: state.owned ? 'DejaVu+ is active.' : 'Get DejaVu+ to unlock all of this.',
        error: 'Could not check your subscription. Check your connection and try again.',
        'rate-limited': 'Subscription checks are temporarily limited. Wait ' + state.retryAfterSeconds + ' seconds, then try again.'
      };
      document.getElementById('supporter-status').textContent = messages[state.status];
      buy.disabled = !state.canPurchase;
      buyBlock.classList.toggle('hidden', state.owned);
      document.getElementById('plus-hero').classList.toggle('owned', state.owned);
      manage.classList.toggle('hidden', !state.owned);
      restore.disabled = state.status === 'checking' || state.status === 'setup';
      login.hidden = state.status !== 'login';
      document.getElementById('plus-btn-label').textContent = state.owned ? 'DejaVu+ ✓' : 'DejaVu+';
      amount.disabled = state.owned || state.status === 'checking';
      // Access can arrive after the window opened, or lapse: re-resolve the
      // saved theme unless the user is mid-preview.
      if (!previewing) applySaved();
      else if (hasAccess()) { DejaVuSettings.setTheme(previewing); applySaved(); notifyOverlay('theme-changed'); }
      renderChoices();
    });

    applySaved();
    DejaVuSupporter.start();
    window.addEventListener('storage', function (e) {
      if (e.key === DejaVuSettings.KEY_THEME && !previewing) applySaved();
      renderChoices();
    });
    DejaVuHotkeys.watch(function (keys) {
      var label = DejaVuHotkeys.label(keys, 'toggle_overlay') || 'Not set';
      document.querySelectorAll('[data-badge-hotkey]').forEach(function (el) {
        el.textContent = label;
      });
    });
  }

  // A row (or column) of tabs is one Tab stop; the arrow keys, Home and End move
  // along it and open what they land on.
  function arrowKeys(tablist) {
    var tabs = [].slice.call(tablist.querySelectorAll('[role="tab"]'));
    function paint() {
      tabs.forEach(function (tab) { tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1; });
    }
    tablist.addEventListener('click', paint);
    tablist.addEventListener('keydown', function (e) {
      var at = tabs.indexOf(document.activeElement);
      if (at === -1) return;
      var to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      var next = tabs[(to + tabs.length) % tabs.length];
      next.click();
      next.focus();
    });
    paint();
  }

  // Sessions (default) / Matches / Players / Stats. The sidebar stays on every tab.
  function initTabs() {
    function showTab(name) {
      document.querySelectorAll('.tab-btn').forEach(function (btn) {
        var active = btn.getAttribute('data-tab') === name;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      ['sessions', 'matches', 'players', 'stats'].forEach(function (tab) {
        document.getElementById('tab-' + tab).classList.toggle('hidden', tab !== name);
      });
      DejaVuInsightsView.tabShown(name);
      logDiag('tab -> ' + name);
    }
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { showTab(btn.getAttribute('data-tab')); });
    });
    arrowKeys(document.getElementById('tabs'));
    DejaVuInsightsView.init({
      openPlayer: openModal,
      showTab: showTab,
      setLevel: chooseLevel,
      openPlus: function () { document.getElementById('themes-btn').click(); }
    });
  }

  // One checkbox per game mode, built from game-modes.js's list so a new mode
  // only needs adding there. The overlay reads the setting fresh at each new
  // sighting, so it needs no message — it applies from the next match.
  function initModeFilter() {
    var container = document.getElementById('mode-filter');
    var excluded = DejaVuSettings.getExcludedModes();
    DejaVuGameModes.KEYS.forEach(function (key) {
      var row = document.createElement('div');
      row.className = 'tier-row';
      var label = document.createElement('label');
      var input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = excluded.indexOf(key) === -1;
      input.addEventListener('change', function () {
        DejaVuSettings.setModeCounted(key, input.checked);
        logDiag('game mode ' + key + ' ' + (input.checked ? 'counted' : 'excluded'));
        load();
      });
      label.appendChild(input);
      label.appendChild(document.createTextNode(' ' + DejaVuGameModes.label(key)));
      row.appendChild(label);
      container.appendChild(row);
    });
  }

  function init() {
    DejaVuFileLog.init('history');
    logDiag('history window init start');

    rowsEl = document.getElementById('rows');
    statusEl = document.getElementById('status');
    searchEl = document.getElementById('search');
    moreEl = document.getElementById('players-more');

    modalBackdrop = document.getElementById('modal-backdrop');
    modalName = document.getElementById('modal-name');
    modalTag = document.getElementById('modal-tag');
    modalRecord = document.getElementById('modal-record');
    modalFacts = document.getElementById('modal-facts');
    modalMatches = document.getElementById('modal-matches');
    modalNotes = document.getElementById('modal-notes');
    modalStatus = document.getElementById('modal-status');

    document.querySelectorAll('.th-btn[data-sort]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-sort');
        // Numbers and dates start from the top: whoever clicks "Games" is
        // looking for their regulars, not for a page of 1s. Names start at A.
        if (sortKey === key) sortDir = -sortDir;
        else { sortKey = key; sortDir = key === 'display_name' ? 1 : -1; }
        playersShown = PLAYERS_PAGE;
        render();
      });
    });

    searchEl.addEventListener('input', function () { playersShown = PLAYERS_PAGE; render(); });
    moreEl.addEventListener('click', function () { playersShown += PLAYERS_PAGE; render(); });
    document.getElementById('export-btn').addEventListener('click', exportJson);
    document.getElementById('import-btn').addEventListener('click', function () {
      document.getElementById('import-file').click();
    });
    document.getElementById('import-file').addEventListener('change', importJson);
    document.getElementById('modal-close').addEventListener('click', function () { closeModal(); });
    document.getElementById('modal-delete').addEventListener('click', deleteFromModal);
    modalNotes.addEventListener('input', queueSave);
    modalNotes.addEventListener('blur', saveNow);
    modalBackdrop.addEventListener('click', function (e) {
      if (e.target === modalBackdrop) closeModal();
    });

    initSettingsPanel();
    initClearDialog();
    initForgetDialog();

    var movableEl = document.getElementById('overlay-movable');
    movableEl.checked = DejaVuSettings.isOverlayMovable();
    movableEl.addEventListener('change', function () {
      var movable = movableEl.checked;
      DejaVuSettings.setOverlayMovable(movable);
      DejaVuWindows.applyOverlayMovable(movable);
      logDiag('overlay movable -> ' + movable);
    });

    document.getElementById('reset-overlay-position').addEventListener('click', function () {
      // A window dragged off a monitor that is no longer attached would
      // otherwise be unreachable, since the overlay only exists in game.
      DejaVuSettings.clearOverlayPositions();
      document.getElementById('reset-position-status').textContent =
        'Back to the default corners at the next match.';
      logDiag('overlay positions reset');
    });

    initThemes();
    initTabs();
    initModeFilter();
    initTierPicker();
    initOverlayTogglePicker();
    DejaVuLayoutPicker.mount(document.getElementById('layout-picker'), function (id) {
      logDiag('overlay layout -> ' + id);
    });
    renderHotkeys();
    initBackups();
    initRefreshOnFocus();
    logDiag('init complete, current tier = ' + DejaVuSettings.getDetailLevel());
    load();
  }

  // The background window keeps writing while this one is open, so a window
  // left open across a match used to show stale data until it was reopened.
  // Reloads whenever it regains focus — but not while a player is open, where
  // a reload could replace the record under unsaved notes. Debounced because
  // a single click into the window can deliver more than one focus event.
  var REFRESH_DEBOUNCE_MS = 1500;
  var lastFocusRefresh = 0;

  function initRefreshOnFocus() {
    window.addEventListener('focus', function () {
      if (activeTag) return;
      var now = Date.now();
      if (now - lastFocusRefresh < REFRESH_DEBOUNCE_MS) return;
      lastFocusRefresh = now;
      logDiag('window focused — reloading');
      load();
    });
  }

  // Settings is a panel with sections down the side. It opens on the section
  // last used while this window has been open.
  function initSettingsPanel() {
    var backdrop = document.getElementById('settings-backdrop');
    var panel = document.getElementById('settings-modal');
    var tabs = [].slice.call(document.querySelectorAll('.set-nav button'));
    function showSection(id) {
      tabs.forEach(function (tab) {
        var on = tab.getAttribute('data-section') === id;
        tab.setAttribute('aria-selected', on ? 'true' : 'false');
        document.getElementById(tab.getAttribute('aria-controls')).classList.toggle('hidden', !on);
      });
      document.querySelector('.set-panes').scrollTop = 0;
    }
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () { showSection(tab.getAttribute('data-section')); });
    });
    arrowKeys(document.querySelector('.set-nav'));
    function close() {
      backdrop.classList.add('hidden');
      Dialogs.closed(panel);
    }
    document.getElementById('settings-gear-btn').addEventListener('click', function () {
      backdrop.classList.remove('hidden');
      Dialogs.opened(panel, close);
    });
    document.getElementById('settings-close').addEventListener('click', close);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });
  }

  var LEVELS = DejaVuSettings.VALID_LEVELS; // ['basic', 'full'], least first

  // How much is saved. Moving up also switches on the overlay stats the new
  // level makes possible: that is what the old "quick presets" did, and without
  // it someone who started on the Simple preset would move up and see nothing
  // change. Moving down leaves the toggles alone; they grey out and come back.
  function chooseLevel(level) {
    var before = LEVELS.indexOf(DejaVuSettings.getDetailLevel());
    var after = LEVELS.indexOf(level);
    if (after === -1) return;
    DejaVuSettings.setDetailLevel(level);
    document.querySelectorAll('[data-toggle-row][data-requires]').forEach(function (row) {
      var needs = LEVELS.indexOf(row.getAttribute('data-requires'));
      if (needs > before && needs <= after) DejaVuSettings.setOverlayToggle(row.getAttribute('data-toggle-row'), true);
    });
    logDiag('level -> ' + level);
    paintLevel();
    // With no matches yet, what the empty tabs say depends on the level.
    if (!matchCount) DejaVuInsightsView.render();
  }

  function paintLevel() {
    var level = DejaVuSettings.getDetailLevel();
    document.querySelectorAll('input[name="tier"]').forEach(function (radio) {
      radio.checked = radio.value === level;
      radio.closest('.level').classList.toggle('selected', radio.checked);
    });
    document.querySelectorAll('input[data-toggle]').forEach(function (cb) {
      cb.checked = DejaVuSettings.getOverlayToggle(cb.getAttribute('data-toggle'));
    });
    refreshOverlayToggleAvailability();
  }

  function initTierPicker() {
    document.querySelectorAll('[data-level-size]').forEach(function (node) {
      node.textContent = DejaVuSettings.LEVEL_SIZES[node.getAttribute('data-level-size')];
    });
    document.querySelectorAll('input[name="tier"]').forEach(function (radio) {
      radio.addEventListener('change', function () { if (radio.checked) chooseLevel(radio.value); });
    });
    paintLevel();
  }

  // Independent of the tier picker above: what's tracked (tier) vs. what the
  // overlay actually shows out of it (these checkboxes) are separate
  // decisions. A toggle whose data isn't tracked at the current tier is
  // disabled rather than hidden — so its saved preference survives raising
  // the tier later without needing to be re-checked.
  function initOverlayTogglePicker() {
    var checkboxes = document.querySelectorAll('input[data-toggle]');
    checkboxes.forEach(function (cb) {
      var key = cb.getAttribute('data-toggle');
      cb.checked = DejaVuSettings.getOverlayToggle(key);
      cb.addEventListener('change', function () {
        DejaVuSettings.setOverlayToggle(key, cb.checked);
      });
    });
    refreshOverlayToggleAvailability();
  }

  function refreshOverlayToggleAvailability() {
    var tier = DejaVuSettings.getDetailLevel();
    document.querySelectorAll('[data-toggle-row]').forEach(function (rowEl) {
      var requires = rowEl.getAttribute('data-requires'); // absent, or 'full'
      var available = !requires || tier === 'full';
      rowEl.classList.toggle('disabled', !available);
      var cb = rowEl.querySelector('input[data-toggle]');
      if (cb) cb.disabled = !available;
    });
  }

  function load() {
    if (!allPlayers.length) showStatus('Loading...');
    logDiag('load: getAllPlayers + getAllRecords start');
    Promise.all([
      DejaVuStorage.getAllPlayers(),
      DejaVuStorage.getAllRecords(),
      DejaVuStorage.getAllExcludedTotals(),
      DejaVuStorage.getMatchData()
    ]).then(function (results) {
      // Excluded game modes taken back out of each player's running totals
      // (see common/game-modes.js). Someone only ever met in excluded modes
      // drops out of the list, unless you've written notes or tags on them.
      var excludedTotals = results[2];
      var players = results[0].map(DejaVuNames.withName);
      allPlayers = players.map(function (p) {
        return DejaVuGameModes.applyExclusions(p, excludedTotals[p.battlenet_tag]);
      }).filter(function (p) {
        return !p.only_excluded || p.notes || (p.tags && p.tags.length);
      });
      allRecords = results[1];
      logDiag('load: resolved with ' + allPlayers.length + ' player(s), ' + Object.keys(allRecords).length + ' record(s)');
      matchCount = results[3].encounters.length;
      render();
      renderPeople();
      refreshRestoreOffer();
      DejaVuInsightsView.setData(results[3], players);
      logDiag('load: ' + results[3].encounters.length + ' match(es) for Sessions/Matches');
      logDiag('load: render complete');
    }).catch(function (err) {
      logDiag('load: failed — ' + err);
      showStatus('Could not load your history: ' + err);
    });
  }

  // The sidebar: who you keep meeting, on each side. Both need at least two
  // matches, because a list of people met once says nothing.
  function renderPeople() {
    renderPeopleList('lb-regulars', 'as_teammate_count', 'Nobody has been on your team twice yet.', function (p, record) {
      if (!record || !(record.teammate_wins || record.teammate_losses)) return null;
      return { text: record.teammate_wins + '–' + record.teammate_losses + ' together',
        title: 'Won ' + record.teammate_wins + ', lost ' + record.teammate_losses + ' on your team' };
    });
    renderPeopleList('lb-rivals', 'as_enemy_count', 'Nobody has been against you twice yet.', function (p, record) {
      if (p.kills_on_them || p.deaths_to_them) {
        return { text: 'K/D ' + numCell(p.kills_on_them) + '/' + numCell(p.deaths_to_them),
          title: 'You killed them ' + numCell(p.kills_on_them) + ', they killed you ' + numCell(p.deaths_to_them) };
      }
      if (!record || !(record.enemy_wins || record.enemy_losses)) return null;
      return { text: record.enemy_wins + '–' + record.enemy_losses + ' against them',
        title: 'Won ' + record.enemy_wins + ', lost ' + record.enemy_losses + ' against them' };
    });
  }

  function renderPeopleList(elId, countKey, emptyText, detail) {
    var list = document.getElementById(elId);
    function fights(p) { return numCell(p.kills_on_them) + numCell(p.deaths_to_them); }
    var top = allPlayers.filter(function (p) { return p[countKey] > 1; })
      .sort(function (a, b) {
        return (b[countKey] - a[countKey]) || (fights(b) - fights(a)) || (numCell(b.last_seen) - numCell(a.last_seen));
      }).slice(0, 5);
    list.textContent = '';
    if (!top.length) {
      list.appendChild(node('li', 'people-empty', emptyText));
      return;
    }
    top.forEach(function (p) {
      var li = document.createElement('li');
      var button = node('button', 'person');
      button.type = 'button';
      button.appendChild(face(mainHero(p)));
      var who = node('span');
      who.style.minWidth = 0;
      who.appendChild(node('span', 'person-name', p.display_name));
      var info = detail(p, allRecords[p.battlenet_tag]);
      if (info) {
        var sub = node('span', 'person-sub', info.text);
        sub.title = info.title;
        who.appendChild(sub);
      }
      button.appendChild(who);
      button.appendChild(node('span', 'person-count', numCell(p[countKey]) + ' games'));
      button.addEventListener('click', function () { openModal(p.battlenet_tag); });
      li.appendChild(button);
      list.appendChild(li);
    });
  }

  function node(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function mainHero(p) {
    var counts = p.hero_counts || {};
    return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0] || null;
  }

  // A hero portrait, or an empty tile when the hero isn't known.
  function face(hero, className) {
    var path = hero && DejaVuHeroIcons.resolve(hero);
    var n = node(path ? 'img' : 'span', (className || 'face') + (path ? '' : ' hero-empty'));
    if (path) { n.src = path; n.alt = ''; n.title = hero; }
    return n;
  }

  // "20 min ago", "yesterday", "5 days ago"; a plain date after a month.
  function formatAgo(timestamp) {
    if (!timestamp) return '–';
    var minutes = Math.max(0, Math.round((Date.now() - timestamp) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    var then = new Date(timestamp), today = new Date();
    then.setHours(0, 0, 0, 0); today.setHours(0, 0, 0, 0);
    var days = Math.round((today - then) / 86400000);
    if (days === 0) return Math.round(minutes / 60) + ' h ago';
    if (days === 1) return 'yesterday';
    if (days <= 30) return days + ' days ago';
    var options = { month: 'short', day: 'numeric' };
    if (then.getFullYear() !== today.getFullYear()) options.year = 'numeric';
    return then.toLocaleDateString(undefined, options);
  }

  // Same shape as the Sessions and Matches tabs ("Dec 14, 09:04 PM"), with
  // the year only when it isn't this one. No seconds: they cost the Players
  // table enough width to push "Last seen" off a 1300px window.
  function formatDate(timestamp) {
    if (!timestamp) return '-';
    var date = new Date(timestamp);
    var options = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
    if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
    return date.toLocaleString(undefined, options);
  }

  // "41 20–19": matches on that side, then the record in them. The record is
  // left out when no result is known (Basic level, or unfinished matches).
  function sideCell(count, wins, losses) {
    if (!numCell(count)) return '<span class="none">–</span>';
    return numCell(count) + (wins || losses ? '<span class="wl">' + numCell(wins) + '–' + numCell(losses) + '</span>' : '');
  }

  function renderPlayersFilter(searching) {
    var box = document.getElementById('players-filter');
    var refocus = box.contains(document.activeElement);
    box.textContent = '';
    PLAYER_FILTERS.forEach(function (f) {
      // A search always covers everyone, and the row says so.
      var on = f.id === (searching ? 'all' : playersFilter);
      var b = node('button', 'seg-btn' + (on ? ' active' : ''), f.label + ' ' + allPlayers.filter(f.test).length.toLocaleString());
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', function () { setPlayersFilter(f.id); });
      box.appendChild(b);
      if (on && refocus) b.focus();
    });
  }

  function setPlayersFilter(id) {
    playersFilter = id;
    try { localStorage.setItem(KEY_PLAYERS_FILTER, id); } catch (e) {}
    searchEl.value = '';
    playersShown = PLAYERS_PAGE;
    render();
  }

  function render() {
    logDiag('render start, ' + allPlayers.length + ' player(s) in memory, sortKey=' + sortKey);
    var query = searchEl.value.trim().toLowerCase();
    var filter = PLAYER_FILTERS.filter(function (f) { return f.id === playersFilter; })[0] || PLAYER_FILTERS[0];
    // Notes and tags are searched too, so "toxic" or "duo" finds everyone
    // you've labelled that way.
    var filtered = allPlayers.filter(function (p) {
      if (!query) return filter.test(p);
      return [p.display_name, p.battlenet_tag, p.notes, (p.tags || []).join(' ')].some(function (field) {
        return typeof field === 'string' && field.toLowerCase().indexOf(query) !== -1;
      });
    });

    filtered.sort(function (a, b) {
      var av = a[sortKey], bv = b[sortKey];
      if (sortKey === 'display_name') { av = String(av || '').toLowerCase(); bv = String(bv || '').toLowerCase(); }
      else { av = numCell(av); bv = numCell(bv); }
      if (av < bv) return -1 * sortDir;
      if (av > bv) return 1 * sortDir;
      return numCell(b.last_seen) - numCell(a.last_seen);
    });

    renderPlayersFilter(!!query);
    document.querySelectorAll('.th-btn[data-sort]').forEach(function (btn) {
      btn.classList.toggle('sorted', btn.getAttribute('data-sort') === sortKey);
      btn.setAttribute('data-arrow', sortDir === 1 ? '▲' : '▼');
    });
    document.querySelectorAll('#table-wrap th').forEach(function (th) {
      if (th.querySelector('.sorted')) th.setAttribute('aria-sort', sortDir === 1 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });

    // A redraw (after a save, say) replaces every name button; keep keyboard
    // focus on the same player's instead of dropping it to the page.
    var focusedRow = rowsEl.contains(document.activeElement) && document.activeElement.closest('tr');
    var focusedTag = focusedRow ? focusedRow.getAttribute('data-tag') : null;

    rowsEl.innerHTML = '';
    filtered.slice(0, playersShown).forEach(function (p) {
      var record = allRecords[p.battlenet_tag] || {};
      var tr = document.createElement('tr');
      tr.setAttribute('data-tag', p.battlenet_tag);
      var number = String(p.battlenet_tag).split('#')[1];
      var kills = numCell(p.kills_on_them), deaths = numCell(p.deaths_to_them);
      // The name is a button so the keyboard can open the player; its click
      // bubbles to the row's handler below, which does the opening.
      tr.innerHTML =
        '<td><div class="who"><div><button type="button" class="cell-btn">' + escapeHtml(p.display_name) + '</button>' +
          (number ? '<span class="tag">#' + escapeHtml(number) + '</span>' : '') + '</div></div></td>' +
        '<td class="games">' + numCell(p.encounter_count) + '</td>' +
        '<td>' + sideCell(p.as_teammate_count, record.teammate_wins, record.teammate_losses) + '</td>' +
        '<td>' + sideCell(p.as_enemy_count, record.enemy_wins, record.enemy_losses) + '</td>' +
        '<td>' + (kills || deaths ? kills + ' / ' + deaths : '<span class="none">–</span>') + '</td>' +
        '<td>' + escapeHtml(formatAgo(p.last_seen)) + '</td>';
      var who = tr.querySelector('.who');
      who.insertBefore(face(mainHero(p)), who.firstChild);
      if (p.last_seen) tr.lastChild.title = formatDate(p.last_seen);
      tr.addEventListener('click', function () { openModal(p.battlenet_tag); });
      rowsEl.appendChild(tr);
      if (p.battlenet_tag === focusedTag) tr.querySelector('.cell-btn').focus();
    });

    var left = filtered.length - playersShown;
    moreEl.classList.toggle('hidden', left <= 0);
    if (left > 0) moreEl.textContent = 'Show ' + Math.min(left, PLAYERS_PAGE) + ' more of ' + filtered.length.toLocaleString();

    if (filtered.length) showStatus('');
    else if (!allPlayers.length) showStatus('Play a match and everyone you meet shows up here.');
    else if (query) showStatus('Nobody matches "' + searchEl.value.trim() + '".');
    else if (filter.id === 'notes') showStatus('No notes or tags yet. Open a player to add one, and you’ll see it in the overlay next time you meet.');
    else showStatus('You haven’t met anyone twice yet.', 'Show everyone', function () { setPlayersFilter('all'); });

    logDiag('render done, ' + Math.min(filtered.length, playersShown) + ' of ' + filtered.length + ' row(s) drawn');
  }

  function showStatus(text, action, onAction) {
    statusEl.textContent = '';
    statusEl.style.display = text ? '' : 'none';
    if (!text) return;
    statusEl.appendChild(node('div', 'empty-text', text));
    if (!action) return;
    var b = node('button', null, action);
    b.addEventListener('click', onAction);
    statusEl.appendChild(b);
  }

  function escapeHtml(str) {
    var div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
  }

  // The count columns below go into innerHTML unescaped because they're
  // supposed to be numbers this app wrote itself. importPlayers now guarantees
  // that for anything arriving from a file, but records imported before that
  // validation existed are already in the store, so coerce here too rather
  // than trusting the type — a non-numeric value renders as 0 instead of
  // reaching the DOM as markup.
  function numCell(value) {
    var n = Number(value);
    return isFinite(n) ? n : 0;
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function timestampForFilename(date) {
    return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) +
      '-' + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
  }

  function exportJson() {
    var statusEl = document.getElementById('data-status');
    var now = new Date();
    var filePath = overwolf.io.paths.documents + '\\DejaVu-OW\\exports\\players-' + timestampForFilename(now) + '.json';

    // A full backup since 0.4.0 (same format as the automatic ones, see
    // backup.js): the per-match rows travel with the players, so a restore
    // keeps W/L records and streaks.
    DejaVuBackup.build().then(function (backup) {
      logDiag('exportJson: ' + backup.players.length + ' player(s), ' + backup.encounters.length + ' match(es)');
      overwolf.io.writeFileContents(
        filePath,
        JSON.stringify(backup, null, 2),
        overwolf.io.enums.eEncoding.UTF8,
        false,
        function (result) {
          statusEl.textContent = result.success ? ('Saved to ' + filePath) : ('Could not save: ' + result.error);
        }
      );
    }).catch(function (err) {
      logDiag('exportJson: failed to read the database: ' + err);
      statusEl.textContent = 'Could not export: ' + err;
    });
  }

  // Plan §11 G3. Reads the picked file with the DOM File API (not overwolf.io —
  // <input type="file"> already gives us the file's contents directly, and
  // this window's Chromium context supports it same as any web page) rather
  // than asking the user to type a path. See DejaVuStorage.importPlayers for
  // the actual merge rule.
  function importJson(event) {
    var statusEl = document.getElementById('data-status');
    var file = event.target.files && event.target.files[0];
    event.target.value = ''; // allow re-selecting the same file next time
    if (!file) return;

    statusEl.textContent = 'Reading ' + file.name + '...';

    var reader = new FileReader();
    reader.onerror = function () {
      logDiag('importJson: failed to read ' + file.name);
      statusEl.textContent = 'Could not read that file.';
    };
    reader.onload = function () {
      var records;
      try {
        records = JSON.parse(reader.result);
      } catch (e) {
        logDiag('importJson: invalid JSON in ' + file.name + ': ' + e);
        statusEl.textContent = 'That file is not valid JSON.';
        return;
      }
      // Two shapes: a bare players array (every export before 0.4.0), or a
      // full backup object carrying the per-match rows too.
      var parsed = DejaVuBackup.parse(records);
      if (!parsed) {
        logDiag('importJson: ' + file.name + ' is neither a players array nor a backup');
        statusEl.textContent = 'That does not look like a DejaVu export.';
        return;
      }

      DejaVuBackup.restore(parsed).then(function (summary) {
        logDiag('importJson: ' + JSON.stringify(summary));
        statusEl.textContent = restoreMessage(summary);
        // Whatever was protected for a restore offer is superseded by this.
        DejaVuBackup.releaseProtection();
        load();
      }).catch(function (err) {
        logDiag('importJson: importPlayers failed: ' + err);
        statusEl.textContent = 'Could not import: ' + err;
      });
    };
    reader.readAsText(file);
  }

  // skipped covers records the store refused as unreadable (no usable battle
  // tag). It used to be counted and then dropped from the message, which
  // meant a half-unreadable file looked like a clean import — worth saying
  // out loud now that validation rejects more.
  function restoreMessage(summary) {
    var message = 'Added ' + summary.added + ' and updated ' + summary.replaced + '. Kept ' + summary.kept + ' you already had.';
    if (summary.matches) {
      message += ' Restored ' + summary.matches + ' match' + (summary.matches === 1 ? '' : 'es') + '.';
    }
    if (summary.skipped) message += ' Ignored ' + summary.skipped + ' unreadable entries.';
    return message;
  }

  // Backups section in Settings, plus the restore offer shown over an empty
  // history (see backup.js for when the background writes them).
  function initBackups() {
    var statusEl = document.getElementById('backup-status');
    document.getElementById('backup-open').addEventListener('click', DejaVuBackup.openFolder);
    document.getElementById('backup-now').addEventListener('click', function () {
      statusEl.textContent = 'Backing up...';
      DejaVuBackup.writeNow('manual', function (result) {
        statusEl.textContent = result ? backupLine(result) : 'Nothing to back up yet.';
      });
    });
    DejaVuBackup.findLatest(function (latest) {
      statusEl.textContent = latest ? backupLine(latest) :
        'No backup yet. One is saved after every match.';
    });

    document.getElementById('restore-yes').addEventListener('click', restoreFromOffer);
    document.getElementById('restore-no').addEventListener('click', function () {
      DejaVuBackup.releaseProtection();
      document.getElementById('restore-offer').classList.add('hidden');
      logDiag('restore offer dismissed, starting fresh');
    });
  }

  function backupLine(backup) {
    return 'Last backup: ' + formatDate(Date.parse(backup.at)) + ', ' + backup.players + ' players.';
  }

  var restoreOffer = null;

  // Only ever offered over an empty history — DejaVuBackup.findRestoreOffer
  // checks that itself, so this is safe to call on every load.
  function refreshRestoreOffer() {
    DejaVuBackup.findRestoreOffer(function (backup) {
      restoreOffer = backup;
      var el = document.getElementById('restore-offer');
      if (!backup) { el.classList.add('hidden'); return; }
      document.getElementById('restore-text').textContent =
        'Your history is empty, but there is a backup from ' + formatDate(Date.parse(backup.at)) +
        ' with ' + backup.players + ' players and ' + backup.matches + ' matches.';
      el.classList.remove('hidden');
    });
  }

  function restoreFromOffer() {
    if (!restoreOffer) return;
    var textEl = document.getElementById('restore-text');
    textEl.textContent = 'Restoring...';
    DejaVuBackup.restore(restoreOffer.data).then(function (summary) {
      logDiag('restore from ' + restoreOffer.path + ': ' + JSON.stringify(summary));
      DejaVuBackup.releaseProtection();
      document.getElementById('restore-offer').classList.add('hidden');
      document.getElementById('data-status').textContent = restoreMessage(summary);
      load();
    }).catch(function (err) {
      logDiag('restore failed: ' + err);
      textEl.textContent = 'Could not restore: ' + err;
    });
  }

  // Clearing asks in its own panel, because it has to say what happens to the
  // backups: they stay unless you say otherwise, and then can bring it all back.
  function initClearDialog() {
    var backdrop = document.getElementById('clear-backdrop');
    var panel = document.getElementById('clear-modal');
    var erase = document.getElementById('clear-erase');
    var confirmBtn = document.getElementById('clear-confirm');
    var status = document.getElementById('clear-status');

    function close() {
      backdrop.classList.add('hidden');
      Dialogs.closed(panel);
    }
    document.getElementById('clear-btn').addEventListener('click', function () {
      status.textContent = '';
      erase.checked = false;
      confirmBtn.disabled = false;
      document.getElementById('clear-text').textContent = 'This removes ' + allPlayers.length.toLocaleString() + ' players and ' +
        matchCount.toLocaleString() + ' matches from DejaVu, with your notes and tags.';
      var backups = document.getElementById('clear-backups');
      backups.classList.add('hidden');
      DejaVuBackup.findLatest(function (latest) {
        backups.classList.toggle('hidden', !latest);
        if (latest) {
          document.getElementById('clear-backups-text').textContent = 'Your backups stay in Documents\\DejaVu-OW\\backups, and DejaVu will offer to restore the newest one (' +
            formatDate(Date.parse(latest.at)) + ', ' + latest.players.toLocaleString() + ' players).';
        }
      });
      backdrop.classList.remove('hidden');
      Dialogs.opened(panel, close);
    });
    document.getElementById('clear-cancel').addEventListener('click', close);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });

    confirmBtn.addEventListener('click', function () {
      confirmBtn.disabled = true;
      var alsoBackups = erase.checked;
      DejaVuStorage.clearAllPlayers().then(function () {
        logDiag('history cleared, erase backups = ' + alsoBackups);
        if (!alsoBackups) {
          // Keep the newest backup out of the rotation, so playing on doesn't
          // overwrite the only way back.
          DejaVuBackup.protectNewestIfEmpty();
          finish('History cleared. Your backups are still there.');
          return;
        }
        DejaVuBackup.eraseAll(function (ok) {
          if (ok) { finish('History and backups cleared.'); return; }
          status.textContent = 'History cleared, but a backup could not be erased. Delete the files in Documents\\DejaVu-OW\\backups yourself.';
          load();
        });
      }).catch(function (err) {
        confirmBtn.disabled = false;
        status.textContent = 'Could not clear history: ' + err;
      });
    });

    function finish(message) {
      document.getElementById('data-status').textContent = message;
      close();
      load();
    }
  }

  // ---- the player popup -----------------------------------------------------

  function activePlayer() {
    return allPlayers.filter(function (p) { return p.battlenet_tag === activeTag; })[0] || null;
  }

  function openModal(tag) {
    logDiag('openModal: ' + tag);
    var player = allPlayers.filter(function (p) { return p.battlenet_tag === tag; })[0];
    if (!player) {
      logDiag('openModal: no matching player in memory for ' + tag);
      return;
    }

    activeTag = tag;
    activeTags = (player.tags || []).slice();
    modalStatus.textContent = 'Notes and tags save by themselves.';
    modalName.textContent = player.display_name;
    modalTag.textContent = player.battlenet_tag;
    modalNotes.value = player.notes || '';
    var faceEl = document.getElementById('modal-face');
    faceEl.textContent = '';
    faceEl.appendChild(face(mainHero(player)));

    renderTags();
    renderRecord(null, player);
    modalBackdrop.classList.remove('hidden');
    document.getElementById('modal').scrollTop = 0;
    // If saving redrew the table, the name button that opened this is gone;
    // focus goes back to the same player's new one.
    Dialogs.opened(document.getElementById('modal'), closeModal, function () {
      var row = [].slice.call(rowsEl.children).filter(function (tr) { return tr.getAttribute('data-tag') === tag; })[0];
      var button = row && row.querySelector('.cell-btn');
      if (button) button.focus();
    });

    DejaVuStorage.getRecordAgainst(tag).then(function (summary) {
      logDiag('openModal: getRecordAgainst resolved for ' + tag);
      if (activeTag === tag) renderRecord(summary, player);
    }).catch(function (err) {
      logDiag('openModal: getRecordAgainst failed for ' + tag + ': ' + err);
      if (activeTag === tag) modalFacts.textContent = 'Could not load your record: ' + err;
    });

    modalMatches.textContent = 'Loading...';
    DejaVuStorage.getMatchesWithPlayer(tag).then(function (matches) {
      if (activeTag !== tag) return; // another player was opened meanwhile
      renderMatches(matches, RECENT_MATCHES_SHOWN);
    }).catch(function (err) {
      logDiag('openModal: getMatchesWithPlayer failed for ' + tag + ': ' + err);
      if (activeTag === tag) modalMatches.textContent = 'Could not load: ' + err;
    });
  }

  var RECENT_MATCHES_SHOWN = 5;

  var RESULT_LABELS = {
    victory: { text: 'W', title: 'Won' },
    defeat: { text: 'L', title: 'Lost' },
    draw: { text: 'D', title: 'Draw' }
  };

  // Plan §11 B1: one line per shared match, newest first. Built as nodes, since
  // hero names come from GEP and an imported backup.
  function renderMatches(matches, limit) {
    modalMatches.textContent = '';
    if (!matches.length) {
      modalMatches.appendChild(node('div', 'none', DejaVuSettings.getDetailLevel() === 'basic' ?
        'Matches aren’t being saved on the Basic level.' : 'No saved matches together yet.'));
      return;
    }

    matches.slice(0, limit).forEach(function (m) {
      var row = node('div', 'match-row');
      var label = RESULT_LABELS[m.result];
      var result = node('span', 'match-result ' + (label ? m.result : 'unknown'), label ? label.text : '?');
      result.title = label ? label.title : 'No result recorded';
      row.appendChild(result);
      row.appendChild(face(m.hero_name, 'match-hero'));
      row.appendChild(node('span', 'match-date', formatDate(m.timestamp)));
      row.appendChild(node('span', 'match-mode', DejaVuGameModes.label(m.mode)));
      if (!m.counted) {
        row.classList.add('not-counted');
        row.title = 'Not counted in stats (game mode unticked in Settings)';
      }
      row.appendChild(node('span', 'match-side',
        m.was_teammate === true ? 'With you' : m.was_teammate === false ? 'Against you' : ''));
      if (m.kills || m.deaths) {
        var kd = node('span', 'match-kd', 'K/D ' + m.kills + '/' + m.deaths);
        kd.title = 'You killed them ' + m.kills + ', they killed you ' + m.deaths;
        row.appendChild(kd);
      }
      modalMatches.appendChild(row);
    });

    if (matches.length > limit) {
      var more = node('button', 'link-btn more', 'Show all ' + matches.length);
      more.type = 'button';
      more.style.marginTop = '6px';
      more.addEventListener('click', function () { renderMatches(matches, matches.length); });
      modalMatches.appendChild(more);
    }
  }

  // Totals as tiles. A side you've never met them on says "None" instead of
  // "won 0, lost 0"; one with no known results gives the number of matches.
  function renderRecord(summary, player) {
    modalRecord.textContent = '';
    function tile(value, label, title) {
      var box = node('div');
      box.appendChild(node('b', null, value));
      box.appendChild(node('span', null, label));
      if (title) box.title = title;
      modalRecord.appendChild(box);
    }
    function side(count, wins, losses, label) {
      if (wins || losses) tile(wins + '–' + losses, label, 'Won ' + wins + ', lost ' + losses);
      else tile(count ? count + (count === 1 ? ' game' : ' games') : 'None', label);
    }
    var s = summary || {};
    var games = numCell(player.encounter_count);
    tile(String(games), games === 1 ? 'game together' : 'games together');
    side(numCell(player.as_teammate_count), s.teammate_wins, s.teammate_losses, 'on your team');
    side(numCell(player.as_enemy_count), s.enemy_wins, s.enemy_losses, 'against you');
    var kills = numCell(player.kills_on_them), deaths = numCell(player.deaths_to_them);
    if (kills || deaths) tile(kills + '/' + deaths, 'your K/D on them', 'You killed them ' + kills + ', they killed you ' + deaths);

    modalFacts.textContent = '';
    function fact(text, className) {
      if (modalFacts.childNodes.length) modalFacts.appendChild(document.createTextNode(' · '));
      modalFacts.appendChild(node('span', className, text));
    }
    if (s.streak_count > 1) {
      if (s.streak_type === 'victory') fact('Won the last ' + s.streak_count, 'streak-win');
      else if (s.streak_type === 'defeat') fact('Lost the last ' + s.streak_count, 'streak-loss');
    }
    if (player.first_seen) fact('First met ' + formatDate(player.first_seen));
    var names = (player.name_history || []).map(function (entry) { return DejaVuNames.display(player.battlenet_tag, entry.name); })
      .filter(function (name, i, all) { return name && name !== player.display_name && all.indexOf(name) === i; });
    if (names.length) fact('Also known as ' + names.join(', '));
  }

  // ---- tags: chips you add and remove ----

  var activeTags = [];
  var TAG_SUGGESTIONS = 6;

  function renderTags(adding) {
    var box = document.getElementById('modal-tags');
    box.textContent = '';
    activeTags.forEach(function (tag) {
      var chip = node('span', 'chip', tag);
      var remove = node('button', null, '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove tag ' + tag);
      remove.addEventListener('click', function () {
        activeTags = activeTags.filter(function (t) { return t !== tag; });
        renderTags();
        box.querySelector('.chip-btn').focus();
        saveNow();
      });
      chip.appendChild(remove);
      box.appendChild(chip);
    });

    if (!adding) {
      var add = node('button', 'chip-btn', 'Add tag');
      add.type = 'button';
      add.addEventListener('click', function () { renderTags(true); });
      box.appendChild(add);
      renderSuggestions(null);
      return;
    }

    var input = node('input');
    input.id = 'tag-input';
    input.type = 'text';
    input.maxLength = 24;
    input.placeholder = 'e.g. Friend';
    input.setAttribute('aria-label', 'New tag');
    input.addEventListener('input', function () { renderSuggestions(input); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        // Ready for the next tag; Enter on an empty box means you're done.
        var typed = !!input.value.trim();
        addTags(input.value);
        finishInput(typed);
        if (!typed) box.querySelector('.chip-btn').focus();
      } else if (e.key === 'Escape') {
        // Closes the input only, not the whole popup.
        e.stopPropagation();
        e.preventDefault();
        finishInput(false);
        box.querySelector('.chip-btn').focus();
      }
    });
    // Redrawing the row removes the input, and that fires a blur of its own;
    // `finished` is what tells it apart from the user clicking away.
    var finished = false;
    function finishInput(keepAdding) {
      finished = true;
      renderTags(keepAdding);
    }
    input.finish = finishInput;
    input.addEventListener('blur', function () {
      if (finished || !activeTag) return;
      addTags(input.value);
      finishInput(false);
    });
    box.appendChild(input);
    renderSuggestions(input);
    input.focus();
  }

  // Adds one tag, or several separated by commas. False if nothing was new.
  function addTags(text) {
    var added = false;
    text.split(',').map(function (t) { return t.trim(); }).filter(Boolean).forEach(function (t) {
      if (activeTags.some(function (have) { return have.toLowerCase() === t.toLowerCase(); })) return;
      activeTags.push(t);
      added = true;
    });
    if (added) saveNow();
    return added;
  }

  // Tags you've put on other people, most used first, while you're adding one.
  function renderSuggestions(input) {
    var box = document.getElementById('tag-suggestions');
    box.textContent = '';
    var counts = {};
    if (input) {
      allPlayers.forEach(function (p) { (p.tags || []).forEach(function (t) { counts[t] = (counts[t] || 0) + 1; }); });
    }
    var typed = input ? input.value.trim().toLowerCase() : '';
    var have = activeTags.map(function (t) { return t.toLowerCase(); });
    var found = Object.keys(counts).filter(function (t) {
      return have.indexOf(t.toLowerCase()) === -1 && t.toLowerCase().indexOf(typed) !== -1;
    }).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, TAG_SUGGESTIONS);
    box.classList.toggle('hidden', !found.length);
    found.forEach(function (tag) {
      var b = node('button', 'chip-btn', tag);
      b.type = 'button';
      b.tabIndex = -1; // typing it and pressing Enter is the keyboard's way
      // mousedown would blur the input first and redraw this list away.
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', function () { addTags(tag); input.finish(true); });
      box.appendChild(b);
    });
  }

  // ---- saving: by itself, shortly after you stop typing ----

  var SAVE_DELAY_MS = 600;
  var saveTimer = null;

  function modalEdited() {
    var player = activePlayer();
    if (!player) return false;
    return modalNotes.value !== (player.notes || '') || activeTags.join('\n') !== (player.tags || []).join('\n');
  }

  function queueSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
  }

  // Writes the note and tags, then changes the same two fields on the player
  // already in memory. It must not swap in a fresh player list: those rows
  // still include game modes left out in Settings (load() takes them out), so
  // doing that used to put every excluded match back into the table.
  function saveNow() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (!activeTag || !modalEdited()) return;
    var tag = activeTag, player = activePlayer();
    var fields = { notes: modalNotes.value, tags: activeTags.slice() };
    DejaVuStorage.updatePlayerFields(tag, fields).then(function () {
      logDiag('saved notes/tags for ' + tag);
      player.notes = fields.notes;
      player.tags = fields.tags;
      if (activeTag === tag) modalStatus.textContent = 'Saved.';
      render();
    }).catch(function (err) {
      logDiag('saving notes/tags failed for ' + tag + ': ' + err);
      if (activeTag === tag) modalStatus.textContent = 'Could not save: ' + err;
    });
  }

  // However the popup is closed (×, Esc, a click outside), what was typed is
  // saved. Only a delete closes without saving.
  function closeModal(options) {
    logDiag('closeModal');
    if (options && options.discard) {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
    } else {
      var input = document.getElementById('tag-input');
      if (input) addTags(input.value);
      saveNow();
    }
    modalBackdrop.classList.add('hidden');
    activeTag = null;
    Dialogs.closed(document.getElementById('modal'));
  }

  // Asks in the app's own panel, on top of the popup it was opened from.
  function deleteFromModal() {
    if (!activeTag) return;
    var player = activePlayer();
    document.getElementById('forget-title').textContent = 'Forget ' + (player ? player.display_name : activeTag) + '?';
    document.getElementById('forget-status').textContent = '';
    document.getElementById('forget-confirm').disabled = false;
    document.getElementById('forget-backdrop').classList.remove('hidden');
    Dialogs.opened(document.getElementById('forget-modal'), closeForget);
  }

  function closeForget() {
    document.getElementById('forget-backdrop').classList.add('hidden');
    Dialogs.closed(document.getElementById('forget-modal'));
  }

  function initForgetDialog() {
    var backdrop = document.getElementById('forget-backdrop');
    var confirmBtn = document.getElementById('forget-confirm');
    document.getElementById('forget-cancel').addEventListener('click', closeForget);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) closeForget(); });
    confirmBtn.addEventListener('click', function () {
      if (!activeTag) return;
      confirmBtn.disabled = true;
      DejaVuStorage.deletePlayer(activeTag).then(function () {
        closeForget();
        closeModal({ discard: true });
        load();
      }).catch(function (err) {
        confirmBtn.disabled = false;
        document.getElementById('forget-status').textContent = 'Could not delete: ' + err;
      });
    });
  }

  init();
})();
