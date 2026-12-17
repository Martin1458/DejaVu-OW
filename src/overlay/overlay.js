// Overlay Renderer (see DEJAVU_OW_PLAN.md §6.1, §7) — dumb display layer.
// All recognition/counting logic lives in the background window; this just
// re-renders the full player table whenever a 'players-update' message
// arrives with the current match's roster (background resends the whole list
// on any change rather than patching individual rows), and updates the
// current match's own result banner on 'match-result'.

(function () {
  var tableEl, headEl, rowsEl, emptyEl, matchResultEl, feedWarningEl;

  // Which optional columns are switched on, per the background's overlay
  // toggles. Defaults to everything on so a stale/older background window that
  // doesn't send `columns` yet still renders a complete table rather than
  // silently dropping columns — this app's windows can each be running their
  // own build until Overwolf is restarted per-window.
  var ALL_COLUMNS = { lastHero: true, matchKD: true, lifetimeKD: true, record: true };
  var columns = ALL_COLUMNS;
  // 'full' | 'compact' (DejaVuSettings.getOverlayLayout), sent with every
  // players-update. Same rule as `columns`: an older background window sends
  // none, and that means the full table.
  var layout = 'full';
  var hasPlayers = false;
  // The columns drawn for this lobby: switched on, and with something in them
  // for at least one row. Worked out on every render by pickColumns().
  var shown = {};
  var feedFailed = false;
  // Starts collapsed, and the background expands it at match_start. That way
  // round the window can be shown before any state has been sent without
  // flashing an empty "waiting for players" table over the game.
  var collapsed = true;
  // Mirrors the Settings toggle. The window is made clickthrough when this is
  // off, so mouse events should not arrive at all — this is belt and braces,
  // and it drives the move cursor.
  var movable = false;

  function init() {
    tableEl = document.getElementById('table');
    headEl = document.getElementById('head');
    rowsEl = document.getElementById('rows');
    emptyEl = document.getElementById('empty');
    matchResultEl = document.getElementById('match-result');
    feedWarningEl = document.getElementById('feed-warning');
    document.body.classList.add('collapsed');
    // Read once up front so the cursor is right before the first display-mode
    // message arrives; settings.js shares localStorage across every window.
    setMovable(DejaVuSettings.isOverlayMovable());
    DejaVuSupporter.watch(applyAppearance);
    DejaVuSupporter.start();
    applyAppearance();
    window.addEventListener('storage', applyAppearance);
    initDragging();
    // Rows are measured against the window when they are drawn, and opening from
    // the badge draws them while the window is still growing.
    window.addEventListener('resize', renderClippedNote);
    overwolf.windows.onMessageReceived.addListener(handleMessage);
    applyLiveHotkeys();
  }

  // The panel stays up for the whole match, so the hint has to name the key
  // that actually hides it — read live via DejaVuHotkeys rather than trusting
  // the manifest default, and re-read if the user rebinds it while the panel
  // is on screen.
  function applyLiveHotkeys() {
    DejaVuHotkeys.watch(function (keys) {
      var hintEl = document.getElementById('hide-hint');
      var hide = DejaVuHotkeys.label(keys, 'toggle_overlay');
      if (hide) {
        hintEl.innerHTML = 'Press <kbd id="hide-key"></kbd> to hide';
        document.getElementById('hide-key').textContent = hide;
      } else {
        // Deliberately unbound: there is no key to name, so say what to do.
        hintEl.textContent = 'Set a hide hotkey in Overwolf settings';
      }
      // The same key, named on the badge the user sees while collapsed.
      if (hide) document.getElementById('expand-key').textContent = hide;
      var openHistory = DejaVuHotkeys.label(keys, 'open_history');
      if (openHistory) document.getElementById('history-key').textContent = openHistory;
    });
  }

  // Theme and badge both depend on DejaVu+ access, so they are re-resolved
  // together whenever access or the saved choice changes.
  function applyAppearance() {
    DejaVuThemes.apply(DejaVuSettings.getEffectiveTheme());
    document.getElementById('title').textContent = DejaVuSupporter.hasAccess() ? 'DejaVu+' : 'DejaVu';
    applyBadgeIcon();
  }

  function applyBadgeIcon() {
    var logo = document.getElementById('collapsed-logo');
    var pasik = DejaVuSettings.getBadgeIcon() === 'pasik';
    var source = pasik ? '../../icons/pasik-icon.png' : '../../icons/IconMouseOver.png';
    if (logo.getAttribute('src') === source) return;
    logo.onerror = function () {
      // Clear before assigning the fallback so a missing default cannot loop.
      logo.onerror = null;
      logo.alt = 'DejaVu';
      logo.src = '../../icons/IconMouseOver.png';
    };
    logo.alt = pasik ? 'DejaVu: Pasik' : 'DejaVu';
    logo.src = source;
  }

  function handleMessage(message) {
    if (message.id === 'badge-icon-changed' || message.id === 'theme-changed') applyAppearance();
    if (message.id === 'supporter-refresh') DejaVuSupporter.refresh();
    if (message.id === 'players-update') {
      columns = message.content.columns || ALL_COLUMNS;
      layout = message.content.layout === 'compact' ? 'compact' : 'full';
      render(message.content.players || []);
    }
    if (message.id === 'match-result') {
      renderMatchResult(message.content.result);
    }
    // Alt+J: the background flips this rather than hiding the window.
    if (message.id === 'display-mode') {
      setCollapsed(message.content && message.content.collapsed);
      setMovable(message.content && message.content.movable);
    }
    // Sent by the History window the moment the toggle is flipped, so the
    // cursor stops promising a drag that will not happen.
    if (message.id === 'input-mode') {
      setMovable(message.content && message.content.movable);
    }
    // An older background window never sends this, in which case the warning
    // simply stays hidden and the panel behaves exactly as it did before —
    // same degrade-quietly rule the `columns` payload follows, since either
    // window can be running its own build until Overwolf is restarted.
    if (message.id === 'feed-state') {
      renderFeedState(message.content && message.content.failed);
    }
  }

  // Drag-to-move. The window is declared clickthrough:false so it receives
  // the mouse in game — though only where the game leaves a cursor to use
  // (menus, lobby, the scoreboard). During live play Overwatch holds the mouse
  // exclusively and nothing reaches this window, which is also what stops the
  // panel from swallowing clicks in a fight.
  //
  // The new position is read back from the window rather than from dragMove's
  // own result, whose shape differs between Overwolf versions, and is stored
  // per mode: the badge and the table are different shapes in different
  // corners, so one position cannot serve both.
  //
  // The window id is looked up once, up front, so dragMove starts on the press
  // itself. It used to be fetched inside the handler, which put an async
  // round-trip between the button going down and the drag starting — a quick
  // press could be released before dragMove ever ran, which read as the badge
  // "sometimes" refusing to move (2026-09-16).
  function initDragging() {
    var windowId = null;
    overwolf.windows.getCurrentWindow(function (result) {
      if (result && result.success && result.window) windowId = result.window.id;
    });

    document.getElementById('panel').addEventListener('mousedown', function (e) {
      if (e.button !== 0 || !movable || !windowId) return;
      // Otherwise the press also starts a text selection, which competes with
      // the drag.
      e.preventDefault();
      overwolf.windows.dragMove(windowId, function () {
        overwolf.windows.getCurrentWindow(function (after) {
          var bounds = after && after.window && after.window.logicalBounds;
          if (!bounds) return;
          DejaVuSettings.setOverlayPosition(collapsed ? 'collapsed' : 'expanded', bounds.left, bounds.top);
        });
      });
    });
  }

  function setMovable(next) {
    movable = !!next;
    document.body.classList.toggle('movable', movable);
  }

  function setCollapsed(next) {
    collapsed = !!next;
    document.body.classList.toggle('collapsed', collapsed);
  }

  // Shown when the background window reports GEP has stopped responding and
  // has exhausted its own recovery. Deliberately replaces the "waiting for
  // players" line rather than sitting alongside it: waiting is exactly what
  // this is not, and showing both would be the same ambiguity that made the
  // two logged failures invisible in the first place.
  function renderFeedState(failed) {
    feedFailed = !!failed;
    if (feedWarningEl) feedWarningEl.style.display = feedFailed ? 'block' : 'none';
    renderFootnote();
    renderEmptyState();
  }

  // It explains the table's columns, so without a table on screen (no players
  // yet, only new teammates, or a dead data feed) it is just noise.
  function renderFootnote() {
    var footnoteEl = document.getElementById('footnote');
    if (footnoteEl) footnoteEl.style.display = (feedFailed || !rowsEl.childNodes.length) ? 'none' : '';
  }

  // "Waiting for players" and the feed warning are alternatives, never both.
  // Kept in one place because either a feed-state message or a players-update
  // can be what last changed the answer, and the two arrive in no fixed order.
  function renderEmptyState() {
    if (!emptyEl) return;
    emptyEl.style.display = (hasPlayers || feedFailed) ? 'none' : '';
  }

  // result: "victory" | "defeat" | "draw" | null (confirmed against real
  // matches — GEP gives these as strings, not a boolean) — used only for the
  // top match-result banner now; the per-player badge below uses `record`.
  function resultBadge(result) {
    if (result === 'victory') return { text: 'W', className: 'victory' };
    if (result === 'defeat') return { text: 'L', className: 'defeat' };
    if (result === 'draw') return { text: 'D', className: 'draw' };
    return null;
  }

  // Formats one win-loss record (green if net-positive, red if net-negative,
  // yellow if level). Drawn matches are excluded entirely rather than shown as
  // a third number — they're rare in Overwatch and a "3-2-1" badge took real
  // effort to read at a glance.
  function recordBadge(record) {
    if (!record) return null;
    var className = record.wins > record.losses ? 'victory' :
      record.losses > record.wins ? 'defeat' : 'draw';
    return { text: record.wins + '-' + record.losses, className: className };
  }

  function buildRecordCell(record, title) {
    var cell = document.createElement('td');
    cell.className = 'result-cell';
    var badge = recordBadge(record);
    if (badge) {
      var pill = document.createElement('span');
      pill.className = 'result-badge ' + badge.className;
      pill.textContent = badge.text;
      pill.title = title + ': won ' + record.wins + ', lost ' + record.losses;
      cell.appendChild(pill);
    }
    return cell;
  }

  // "N matches ago" / "X days ago" (plan §11, 2026-09-06). Coarse buckets are
  // enough here — this is a glance-at-a-panel stat, not a precise clock.
  function formatRelativeTime(timestamp) {
    if (!timestamp) return null;
    var diff = Math.max(0, Date.now() - timestamp);
    var MIN = 60000, HOUR = 3600000, DAY = 86400000, WEEK = DAY * 7, MONTH = DAY * 30;
    if (diff < MIN) return 'just now';
    if (diff < HOUR) return Math.round(diff / MIN) + 'm ago';
    if (diff < DAY) return Math.round(diff / HOUR) + 'h ago';
    if (diff < WEEK) return Math.round(diff / DAY) + 'd ago';
    if (diff < MONTH) return Math.round(diff / WEEK) + 'w ago';
    return Math.round(diff / MONTH) + 'mo ago';
  }

  function recencyText(recency) {
    if (!recency) return null;
    var parts = [];
    if (recency.matchesAgo != null) {
      parts.push(recency.matchesAgo + (recency.matchesAgo === 1 ? ' match ago' : ' matches ago'));
    }
    var relative = formatRelativeTime(recency.lastSeen);
    if (relative) parts.push(relative);
    if (!parts.length) return null;
    // Game mode of that last match, when known — "3 matches ago, 2d ago · QP".
    return parts.join(', ') + (recency.mode ? ' · ' + recency.mode : '');
  }

  function renderMatchResult(result) {
    var badge = resultBadge(result);
    if (!badge) {
      matchResultEl.style.display = 'none';
      matchResultEl.className = '';
      matchResultEl.textContent = '';
      return;
    }
    // Must be an explicit value, not '': clearing the inline style just falls
    // back to the stylesheet, which hides this element by default — so the
    // match-result banner silently never appeared.
    matchResultEl.style.display = 'block';
    matchResultEl.className = badge.className;
    matchResultEl.textContent = result;
  }

  // Someone there is something to say about: met before, or (with game modes
  // left out of the count) someone you've written a note or tag on.
  function isKnown(player) {
    return player.times_played_together > 1 || !!player.note || !!(player.tags && player.tags.length);
  }

  // A column nobody in the lobby has anything for is left out, rather than
  // drawn as a heading over blanks: that was most of the table whenever the
  // lobby was all new people. K/D match always stays, because it fills as you
  // play, and a column appearing in the middle of a fight would move the rest.
  function pickColumns(rows) {
    function any(test) { return rows.some(test); }
    shown = {
      lastHero: columns.lastHero && any(function (p) {
        // The same two tests buildRow() uses to decide whether to draw an icon.
        var most = p.most_played_hero && p.most_played_hero.name;
        return (p.last_hero !== p.hero_name && DejaVuHeroIcons.resolve(p.last_hero)) ||
          (most && most !== p.last_hero && DejaVuHeroIcons.resolve(most));
      }),
      matchKD: columns.matchKD,
      lifetimeKD: columns.lifetimeKD && any(function (p) { return p.kills_on_them || p.deaths_to_them; }),
      recordWith: columns.record && any(function (p) { return p.record_with; }),
      recordAgainst: columns.record && any(function (p) { return p.record_against; })
    };
    var extra = shown.lastHero || shown.lifetimeKD || shown.recordWith || shown.recordAgainst;
    document.body.classList.toggle('few-columns', layout !== 'compact' && !extra);
  }

  function render(players) {
    var cardsEl = document.getElementById('cards');
    rowsEl.innerHTML = '';
    headEl.innerHTML = '';
    cardsEl.innerHTML = '';
    hasPlayers = !!players.length;
    var compact = layout === 'compact';
    document.body.classList.toggle('compact', compact);

    var known = players.filter(isKnown);
    document.getElementById('met-count').textContent = !hasPlayers ? '' :
      known.length === 0 ? 'Nobody you’ve met before' :
      known.length === 1 ? '1 player you’ve met' : known.length + ' players you’ve met';

    // Full: new enemies keep a row, because you still want to follow your K/D
    // against them; new teammates have nothing to show. Compact: rows for
    // people you've met and nobody else.
    var detailed = players.filter(function (p) { return isKnown(p) || (!compact && !p.is_teammate); });
    var brief = players.filter(function (p) { return detailed.indexOf(p) === -1; });

    pickColumns(detailed);
    if (compact) {
      detailed.forEach(function (player) { cardsEl.appendChild(buildCard(player)); });
    } else if (detailed.length) {
      headEl.appendChild(buildHeader());
      detailed.forEach(function (player) { rowsEl.appendChild(buildRow(player)); });
    }
    tableEl.style.display = !compact && detailed.length ? '' : 'none';
    renderNewPlayers(brief);
    renderFootnote();
    renderEmptyState();
    renderClippedNote();
  }

  // "New on your team: [hero] name  [hero] name", and the same for the enemy
  // team in the compact layout.
  function renderNewPlayers(players) {
    var box = document.getElementById('new-players');
    box.innerHTML = '';
    box.style.display = players.length ? 'grid' : 'none';
    [[true, 'New on your team', 'teammate'], [false, 'New on the enemy team', 'enemy']].forEach(function (side) {
      var list = players.filter(function (p) { return !!p.is_teammate === side[0]; });
      if (!list.length) return;
      var group = document.createElement('div');
      group.className = 'new-group';
      var label = document.createElement('span');
      label.className = 'new-label ' + side[2];
      label.textContent = side[1];
      group.appendChild(label);
      list.forEach(function (p) {
        var item = document.createElement('span');
        item.className = 'new-player';
        item.appendChild(buildIcon(p.hero_name));
        item.appendChild(document.createTextNode(p.display_name || ''));
        group.appendChild(item);
      });
      box.appendChild(group);
    });
  }

  // On a screen too short for the whole lobby the panel clips rows rather than
  // running off the monitor (see #table-wrap in overlay.html). Clickthrough
  // means the player cannot scroll to them, so silently dropping people would
  // make the panel quietly lie about who is in the match — say so instead.
  //
  // Measured after layout rather than calculated from row heights, which vary
  // with whether a row wrapped onto two lines.
  function renderClippedNote() {
    var note = document.getElementById('clipped-note');
    var wrap = document.getElementById('table-wrap');
    if (!note || !wrap) return;

    var limit = wrap.clientHeight;
    if (!limit) { note.style.display = 'none'; return; }

    var hidden = 0;
    var rows = layout === 'compact' ? document.getElementById('cards').children : rowsEl.children;
    for (var i = 0; i < rows.length; i++) {
      // offsetTop is relative to the nearest positioned ancestor; both the row
      // and the wrapper share the panel's coordinate space here, so comparing
      // the row's bottom against the wrapper's own top+height is what tells us
      // whether it actually landed inside the visible area.
      var cut = rows[i].offsetTop + rows[i].offsetHeight > wrap.offsetTop + limit;
      if (cut) hidden++;
      // All of it or none of it: half a name cut off at the edge reads as a bug.
      rows[i].style.visibility = cut ? 'hidden' : '';
    }

    if (hidden > 0) {
      note.textContent = '+' + hidden + ' more player' + (hidden === 1 ? '' : 's') +
        ' did not fit.' + (layout === 'compact' ? '' : ' Try the compact overlay in Settings.');
      note.style.display = 'block';
    } else {
      note.style.display = 'none';
    }
  }

  // The stats used to be labelled in place ("this match 2K 1D", "You 5 – Them
  // 7"); as bare columns they need a header instead, or "5–7" says nothing on
  // its own. Built here rather than in the HTML because the column set depends
  // on which toggles are on.
  function buildHeader() {
    var cells = [
      { className: 'icon-cell', text: '' },
      { className: 'name-cell', text: 'Player' }
    ];
    if (shown.lastHero) cells.push({ className: 'last-hero-cell', text: 'Last / Most', title: 'Left: hero they played the last time you met. Right: hero they pick most often, with how many times' });
    cells.push({ className: 'count-cell', text: 'Games', title: 'Matches you have played with or against them, counting this one' });
    if (shown.matchKD) cells.push({ className: 'kd-cell', text: 'K/D match', title: 'Kills and deaths between you two in this match' });
    if (shown.lifetimeKD) cells.push({ className: 'kd-cell', text: 'K/D total', title: 'Kills and deaths between you two before this match' });
    if (shown.recordWith) cells.push({ className: 'result-cell', text: 'W/L with', title: 'Wins and losses in matches where they were on your team' });
    if (shown.recordAgainst) cells.push({ className: 'result-cell', text: 'W/L against', title: 'Wins and losses in matches where they were on the enemy team' });

    var row = document.createElement('tr');
    cells.forEach(function (spec) {
      var th = document.createElement('th');
      th.className = spec.className;
      th.textContent = spec.text;
      if (spec.title) th.title = spec.title;
      row.appendChild(th);
    });
    return row;
  }

  // Both K/D columns render the same way: your kills on them, then your deaths
  // to them. Blank when nothing has happened either way — in a column layout an
  // empty cell reads better than a "0/0" that looks like real data.
  function buildKdCell(kills, deaths, whenLabel) {
    var cell = document.createElement('td');
    cell.className = 'kd-cell';
    if (!kills && !deaths) return cell;
    cell.textContent = kills + '/' + deaths;
    cell.title = 'You killed them ' + kills + ', they killed you ' + deaths + ', ' + whenLabel;
    return cell;
  }

  function subLine(text, className) {
    var line = document.createElement('div');
    line.className = 'sub-line' + (className ? ' ' + className : '');
    if (text) line.textContent = text;
    return line;
  }

  // Your own tags and note on them, from the History window. User text, so
  // built as text nodes only. Null when there is neither.
  function buildNotes(player) {
    var tags = player.tags || [];
    if (!tags.length && !player.note) return null;
    var line = subLine('', 'notes-line');
    tags.forEach(function (tag) {
      var chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.textContent = tag;
      line.appendChild(chip);
    });
    if (player.note) {
      var noteEl = document.createElement('span');
      noteEl.className = 'note-text';
      noteEl.textContent = player.note.short;
      noteEl.title = player.note.full;
      line.appendChild(noteEl);
    }
    return line;
  }

  function ordinal(n) {
    var tens = n % 100, ones = n % 10;
    if (tens >= 11 && tens <= 13) return n + 'th';
    return n + (ones === 1 ? 'st' : ones === 2 ? 'nd' : ones === 3 ? 'rd' : 'th');
  }

  // "8th game. You're 1–2 against them, 3–0 together." The side they're on
  // today comes first, because that is the record that matters right now.
  function gamesSentence(player) {
    if (player.times_played_together <= 1) return 'First game that counts.';
    var text = ordinal(player.times_played_together) + ' game.';
    var withYou = player.record_with && (player.record_with.wins + '–' + player.record_with.losses + ' together');
    var against = player.record_against && (player.record_against.wins + '–' + player.record_against.losses + ' against them');
    var parts = (player.is_teammate ? [withYou, against] : [against, withYou]).filter(Boolean);
    return parts.length ? text + ' You’re ' + parts.join(', ') + '.' : text;
  }

  // "K/D 6/12, this match 0/2." Totals include this match, so they are right at
  // the moment you read them.
  function killsSentence(player) {
    var kills = (player.kills_on_them || 0) + (player.match_kills || 0);
    var deaths = (player.deaths_to_them || 0) + (player.match_deaths || 0);
    if (!kills && !deaths) return '';
    var now = player.match_kills || player.match_deaths ? player.match_kills + '/' + player.match_deaths : '';
    // All-time totals are switched off in Settings: say only what is this match's.
    if (!columns.lifetimeKD) return now && 'K/D this match ' + now + '.';
    return 'K/D ' + kills + '/' + deaths + (now ? ', this match ' + now : '') + '.';
  }

  // "Last met 2 days ago, against you (Comp)."
  function lastMetSentence(player) {
    var ago = player.recency && formatLongAgo(player.recency.lastSeen);
    if (!ago) return '';
    return 'Last met ' + ago + (player.last_side === true ? ', on your team' : player.last_side === false ? ', against you' : '') +
      (player.recency.mode ? ' (' + player.recency.mode + ')' : '') + '.';
  }

  function formatLongAgo(timestamp) {
    if (!timestamp) return '';
    var minutes = Math.max(0, Math.round((Date.now() - timestamp) / 60000));
    function count(n, unit) { return n + ' ' + unit + (n === 1 ? '' : 's') + ' ago'; }
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    if (minutes < 24 * 60) return count(Math.round(minutes / 60), 'hour');
    var days = Math.round(minutes / (24 * 60));
    if (days < 14) return count(days, 'day');
    if (days < 60) return count(Math.round(days / 7), 'week');
    return count(Math.round(days / 30), 'month');
  }

  // One person you've met, for the compact layout.
  function buildCard(player) {
    var card = document.createElement('div');
    card.className = 'card ' + (player.is_teammate ? 'teammate' : 'enemy');

    var icon = document.createElement('div');
    icon.className = 'card-icon';
    icon.appendChild(buildIcon(player.hero_name));
    card.appendChild(icon);

    var body = document.createElement('div');
    var name = document.createElement('div');
    name.className = 'name-line';
    name.textContent = player.display_name;
    body.appendChild(name);
    body.appendChild(subLine(gamesSentence(player)));
    var kills = killsSentence(player);
    if (kills) body.appendChild(subLine(kills));
    var met = lastMetSentence(player);
    if (met) body.appendChild(subLine(met));
    var notes = buildNotes(player);
    if (notes) body.appendChild(notes);
    card.appendChild(body);

    // One other hero at most: what they played last time, or else their usual
    // one, and only when it isn't the hero they're already on.
    var usual = player.most_played_hero && player.most_played_hero.name;
    var other = player.last_hero && player.last_hero !== player.hero_name ? [player.last_hero, 'last time'] :
      usual && usual !== player.hero_name ? [usual, 'usually'] : null;
    if (other && DejaVuHeroIcons.resolve(other[0])) {
      var hero = document.createElement('div');
      hero.className = 'card-hero';
      hero.appendChild(buildIcon(other[0], other[0]));
      hero.appendChild(document.createTextNode(other[1]));
      card.appendChild(hero);
    }
    return card;
  }

  function buildRow(player) {
    var row = document.createElement('tr');
    row.className = player.is_teammate ? 'teammate' : 'enemy';

    var iconCell = document.createElement('td');
    iconCell.className = 'icon-cell';
    iconCell.appendChild(buildIcon(player.hero_name));
    row.appendChild(iconCell);

    var nameCell = document.createElement('td');
    nameCell.className = 'name-cell';
    var nameLine = document.createElement('div');
    nameLine.className = 'name-line';
    nameLine.textContent = player.display_name;
    nameCell.appendChild(nameLine);
    // Both K/D figures used to live here as sub-lines under the name; they have
    // their own columns now (2026-09-06 ask), leaving the name cell for the two
    // things that are prose rather than numbers.
    // "3 matches ago · 5d ago" (plan §11, 2026-09-06) — nothing to show on a
    // brand-new player (recency is null when there's no prior sighting at all).
    var recency = recencyText(player.recency);
    if (recency) {
      var recencyLine = document.createElement('div');
      recencyLine.className = 'sub-line';
      recencyLine.textContent = recency;
      nameCell.appendChild(recencyLine);
    }
    // Which side they were on last time (2026-09-06 ask). Sits where the
    // most-played hero used to: that moved into the hero column, where it
    // belongs next to the other hero it's compared against.
    if (player.last_side === true || player.last_side === false) {
      var sideLine = document.createElement('div');
      sideLine.className = 'sub-line';
      sideLine.textContent = player.last_side ? 'Last time: on your team' : 'Last time: against you';
      nameCell.appendChild(sideLine);
    }
    var notes = buildNotes(player);
    if (notes) nameCell.appendChild(notes);
    row.appendChild(nameCell);

    if (shown.lastHero) {
      var lastHeroCell = document.createElement('td');
      lastHeroCell.className = 'last-hero-cell';
      // only worth showing when it differs from what they're on right now —
      // "last time: same hero" isn't information. Unlike the main icon column, an
      // unresolvable name gets nothing rather than a "?" placeholder: there, "?"
      // usefully marks a player whose current hero we can't name; here it's just
      // a grey box that says less than empty space does.
      var lastHeroPath = player.last_hero && player.last_hero !== player.hero_name ?
        DejaVuHeroIcons.resolve(player.last_hero) : null;
      if (lastHeroPath) {
        lastHeroCell.appendChild(buildIcon(player.last_hero, 'Last time: ' + player.last_hero));
      } else {
        // Holds the slot open so the most-played icon below never slides left
        // into the last-played position. Without it the two are the same size
        // in the same cell and the only thing telling them apart is the count
        // label, which is easy to miss at a glance.
        var slot = document.createElement('span');
        slot.className = 'hero-slot-empty';
        lastHeroCell.appendChild(slot);
      }
      // Hero picked most often across every sighting including mid-match swaps
      // (2026-09-06 ask: moved here from under the name). It belongs beside the
      // last-played hero rather than in the name cell — both answer "which
      // hero", so putting them together lets you read one against the other,
      // and it keeps the name column to text. Rendered as its own icon with the
      // pick count beneath, and skipped when it's the same hero the last-played
      // icon is already showing, for the same reason that icon skips a repeat
      // of the current hero.
      var mostPlayed = player.most_played_hero;
      if (mostPlayed && DejaVuHeroIcons.resolve(mostPlayed.name) && mostPlayed.name !== player.last_hero) {
        var mostPlayedWrap = document.createElement('div');
        mostPlayedWrap.className = 'most-played';
        mostPlayedWrap.appendChild(buildIcon(mostPlayed.name,
          'Most often on ' + mostPlayed.name + ' (' + mostPlayed.count + ' picks)'));
        var countLabel = document.createElement('div');
        countLabel.className = 'most-played-count';
        countLabel.textContent = mostPlayed.count + 'x';
        mostPlayedWrap.appendChild(countLabel);
        lastHeroCell.appendChild(mostPlayedWrap);
      }
      row.appendChild(lastHeroCell);
    }

    var countCell = document.createElement('td');
    var firstTime = player.times_played_together <= 1;
    countCell.className = 'count-cell' + (firstTime ? ' is-new' : '');
    countCell.textContent = firstTime ? 'New' : player.times_played_together;
    row.appendChild(countCell);

    if (shown.matchKD) {
      row.appendChild(buildKdCell(player.match_kills, player.match_deaths, 'this match'));
    }
    if (shown.lifetimeKD) {
      row.appendChild(buildKdCell(player.kills_on_them, player.deaths_to_them, 'before this match'));
    }

    if (shown.recordWith) row.appendChild(buildRecordCell(player.record_with, 'With them on your team'));
    if (shown.recordAgainst) row.appendChild(buildRecordCell(player.record_against, 'Against them'));

    return row;
  }

  function buildIcon(heroName, title) {
    var path = DejaVuHeroIcons.resolve(heroName);
    if (path) {
      var img = document.createElement('img');
      img.src = path;
      img.alt = heroName;
      if (title) img.title = title;
      return img;
    }
    var placeholder = document.createElement('div');
    placeholder.className = 'icon-placeholder';
    placeholder.textContent = '?';
    if (title) placeholder.title = title;
    return placeholder;
  }

  init();
})();
