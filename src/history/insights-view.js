// History's Sessions, Matches and Stats tabs (0.5.0). The numbers come from
// common/insights.js; this file only draws them. history.js owns loading and
// calls setData() after every load (including refresh-on-focus).
var DejaVuInsightsView = (function () {
  var KEY_GROUP = 'dejavu.insights.group';
  var KEY_RANGE = 'dejavu.insights.range';
  var RANGES = [{ id: '7', label: '7 days', days: 7 }, { id: '30', label: '30 days', days: 30 }, { id: 'all', label: 'All time', days: 0 }];
  var PAGE = 100;
  var RESULT = { victory: { text: 'W', title: 'Victory' }, defeat: { text: 'L', title: 'Defeat' }, draw: { text: 'D', title: 'Draw' } };

  var deps = {};
  var data = null; // { encounters (visible only), byEnc, players: {tag: row} }
  var state = {
    group: read(KEY_GROUP, 'all'),
    range: read(KEY_RANGE, '30'),
    openSessions: {},   // session id -> true
    openMatches: {},    // encounter_id -> true
    openParties: {},    // party key -> true
    allParties: false,
    matchFilter: { result: 'all', date: '', playerQuery: '', session: null },
    shown: PAGE
  };

  function read(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
  }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function $(id) { return document.getElementById(id); }

  // ---- formatting -------------------------------------------------------

  function fmtDay(ts) {
    return new Date(ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  // "Today", "Yesterday", then the date.
  function fmtSessionDay(ts) {
    var day = new Date(ts), now = new Date();
    if (day.toDateString() === now.toDateString()) return 'Today';
    now.setDate(now.getDate() - 1);
    return day.toDateString() === now.toDateString() ? 'Yesterday' : fmtDay(ts);
  }
  function fmtShortDay(ts) {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function fmtTime(ts) {
    return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  function fmtDuration(ms) {
    if (!ms || ms < 0) return '';
    var min = Math.round(ms / 60000);
    if (min < 60) return min + ' min';
    var h = Math.floor(min / 60), m = min % 60;
    return h + ' h' + (m ? ' ' + m + ' min' : '');
  }
  function pct(rate) {
    return rate === null || rate === undefined ? '–' : Math.round(rate * 100) + '%';
  }
  function record(s) {
    return s.wins + '–' + s.losses + (s.draws ? '–' + s.draws : '');
  }
  function nameOf(tag) {
    var p = data && data.players[tag];
    return (p && p.display_name) || String(tag).split('#')[0];
  }
  function heroImg(hero, cls) {
    var path = hero && DejaVuHeroIcons.resolve(hero);
    if (!path) return el('span', (cls || '') + ' hero-empty');
    var img = el('img', cls);
    img.src = path;
    img.alt = img.title = hero;
    return img;
  }
  function resultPill(result) {
    var r = RESULT[result];
    var pill = el('span', 'match-result ' + (r ? result : 'unknown'), r ? r.text : '?');
    pill.title = r ? r.title : 'No result recorded';
    return pill;
  }
  function playerLink(tag) {
    var a = el('button', 'link-btn', nameOf(tag));
    a.title = tag;
    a.addEventListener('click', function (e) { e.stopPropagation(); if (deps.openPlayer) deps.openPlayer(tag); });
    return a;
  }

  // ---- shared controls ----------------------------------------------------

  function segmented(container, options, current, onPick) {
    // Picking an option redraws the row; keep keyboard focus on the new one.
    var refocus = container.contains(document.activeElement);
    container.textContent = '';
    options.forEach(function (opt) {
      var on = opt.id === current;
      var b = el('button', 'seg-btn' + (on ? ' active' : ''), opt.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', function () { onPick(opt.id); });
      container.appendChild(b);
      if (on && refocus) b.focus();
    });
  }
  function groupOptions() {
    return DejaVuInsights.GROUPS.map(function (g) { return { id: g, label: DejaVuInsights.groupLabel(g) }; });
  }
  function setRange(id) {
    state.range = id;
    write(KEY_RANGE, id);
    renderSessions();
    renderStats();
  }
  function setGroup(g) {
    state.group = g;
    write(KEY_GROUP, g);
    state.shown = PAGE;
    renderAll();
  }

  // ---- data ---------------------------------------------------------------

  function setData(matchData, playerRows) {
    var excluded = DejaVuSettings.getExcludedModes();
    var players = {};
    (playerRows || []).forEach(function (p) { players[p.battlenet_tag] = p; });
    var byEnc = DejaVuInsights.indexParticipants(matchData.participants);
    data = {
      encounters: DejaVuInsights.visible(matchData.encounters || [], excluded, byEnc),
      byEnc: byEnc,
      players: players
    };
    data.groups = DejaVuInsights.detectGroups(data.encounters, data.byEnc);
    renderAll();
  }

  function renderAll() {
    if (!data) return;
    renderSessions();
    renderMatches();
    renderStats();
  }

  function emptyNote(container, text, action, onAction) {
    var box = el('div', 'insights-empty');
    box.appendChild(el('div', 'empty-text', text));
    if (action) {
      var b = el('button', null, action);
      b.addEventListener('click', onAction);
      box.appendChild(b);
    }
    container.appendChild(box);
  }
  // No matches at all. On Basic that will never change by itself, so say why
  // and offer the fix; on the other levels there is nothing to do but play.
  function noData(container) {
    if (DejaVuSettings.getDetailLevel() === 'basic') {
      emptyNote(container, 'Matches aren’t being saved. Switch to Full to record them.', 'Switch to Full', function () {
        if (deps.setLevel) deps.setLevel('full');
      });
    } else {
      emptyNote(container, 'Play a match and it shows up here.');
    }
  }

  // ---- Sessions tab ---------------------------------------------------------

  function currentSessions() {
    var range = RANGES.filter(function (r) { return r.id === state.range; })[0] || RANGES[1];
    return DejaVuInsights.sessionsFor(data.encounters, data.byEnc, { group: state.group, rangeDays: range.days });
  }

  function renderSessions() {
    segmented($('sessions-group'), groupOptions(), state.group, setGroup);
    segmented($('sessions-range'), RANGES, state.range, setRange);
    var recap = $('session-recap'), graph = $('session-graph'), list = $('session-list');
    // The window reloads its data every time it gets focus, and everything here
    // is emptied and refilled. If anything is measured while the page is short,
    // the browser scrolls it to the top: put the place back at the end.
    var tab = $('tab-sessions'), place = tab.scrollTop;
    recap.textContent = ''; list.textContent = '';
    var sessions = currentSessions();
    // Nothing to plot: hide the graph's frame too, not just its contents.
    if (!data.encounters.length) { clearGraph(graph); noData(list); return; }
    if (!sessions.length) { clearGraph(graph); emptyNote(list, 'No ' + DejaVuInsights.groupLabel(state.group) + ' sessions in this time range.'); return; }
    renderRecap(recap, sessions[0]);
    shownSessions = {};
    sessions.forEach(function (s) { shownSessions[s.id] = s; list.appendChild(sessionRow(s)); });
    // After the list, not before: the graph measures its width, and the list is
    // what makes the page long enough to have a scrollbar.
    renderGraph(graph, sessions.slice().reverse());
    if (place) tab.scrollTop = place;
  }

  // Sessions currently in the list, by id, so a row can be redrawn on its own
  // (redrawing the whole tab empties it for a moment and loses the scroll position).
  var shownSessions = {};

  function redrawRow(id) {
    var old = document.querySelector('.session-row[data-session-id="' + id + '"]');
    if (old && shownSessions[id]) swap(old, sessionRow(shownSessions[id]), '.session-head');
  }

  // Rows redraw by replacing their node; a keyboard user who toggled one keeps
  // focus on the same control in the new node instead of dropping to <body>.
  function swap(oldNode, freshNode, focusSelector) {
    var refocus = oldNode.contains(document.activeElement);
    oldNode.parentNode.replaceChild(freshNode, oldNode);
    if (refocus) {
      var target = freshNode.querySelector(focusSelector);
      if (target) target.focus();
    }
  }

  // A whole row that opens and closes its details: a real button, so Tab and
  // Enter reach it, styled to look like the row it always was.
  function rowButton(cls, open) {
    var b = el('button', cls + ' row-btn');
    b.type = 'button';
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
    return b;
  }

  function markBars() {
    var bars = document.querySelectorAll('#session-graph .graph-col');
    for (var i = 0; i < bars.length; i++) {
      bars[i].classList.toggle('selected', !!state.openSessions[bars[i].getAttribute('data-bar-id')]);
    }
  }

  // The latest session in one row: the score, how it went match by match, and
  // who you played. The list right under it opens the details.
  var RUN_SHOWN = 20;

  function renderRecap(container, s) {
    var st = s.stats;
    var card = el('div', 'recap-card');
    var score = el('div', 'recap-score', record(st));
    score.title = 'Wins–losses' + (st.draws ? '–draws' : '');
    card.appendChild(score);

    var mid = el('div');
    mid.appendChild(el('div', 'recap-title', (s.current ? 'This session' : 'Last session, ' + fmtSessionDay(s.start).replace(/^(Today|Yesterday)$/, function (d) { return d.toLowerCase(); })) + ': ' +
      st.matches + (st.matches === 1 ? ' match' : ' matches') + (s.end > s.start ? ' in ' + fmtDuration(s.end - s.start) : '')));
    var run = el('div', 'recap-run');
    s.matches.slice(0, RUN_SHOWN).reverse().forEach(function (enc) { run.appendChild(resultPill(enc.result)); });
    mid.appendChild(run);
    var sub = el('div', 'recap-sub');
    if (st.kills !== null) {
      var kd = el('span', null, 'K/D ' + st.kills + '/' + st.deaths);
      kd.title = 'Your kills and deaths, from matches recorded since 0.5.0 (Full level)';
      sub.appendChild(kd);
    }
    if (st.bestTeammates.length) {
      var best = st.bestTeammates[0];
      sub.appendChild(el('span', null, (sub.childNodes.length ? ' · ' : '') + 'Best with '));
      sub.appendChild(playerLink(best.tag));
      sub.appendChild(el('span', null, ', ' + record(best) + ' together'));
    }
    if (sub.childNodes.length) mid.appendChild(sub);
    card.appendChild(mid);

    var heroes = el('div', 'recap-heroes');
    st.heroes.slice(0, 4).forEach(function (h) {
      var face = heroImg(h.hero, 'hero-icon');
      face.title = h.hero + ', ' + h.matches + (h.matches === 1 ? ' match' : ' matches');
      heroes.appendChild(face);
    });
    card.appendChild(heroes);
    var people = lastMatchPeople(s.matches[0]);
    if (people) card.appendChild(people);
    container.appendChild(card);
  }

  // Everyone from the latest match, one click from their popup: right after a
  // match is when there is something to write down about someone.
  var PEOPLE_PER_SIDE = 6;
  function lastMatchPeople(enc) {
    var parts = (enc && data.byEnc[enc.encounter_id]) || [];
    if (!parts.length) return null;
    var box = el('div', 'recap-people');
    box.setAttribute('aria-label', 'Players in your latest match');
    [['Last team', true], ['Last enemies', false]].forEach(function (side) {
      var list = parts.filter(function (p) { return p.was_teammate === side[1]; });
      if (!list.length) return;
      var row = el('div', 'recap-side');
      row.appendChild(el('span', 'recap-side-name', side[0]));
      var names = el('div', 'recap-names');
      list.slice(0, PEOPLE_PER_SIDE).forEach(function (p) {
        var b = el('button', 'recap-person');
        b.type = 'button';
        b.appendChild(heroImg(p.hero_name, 'recap-face'));
        b.appendChild(el('span', null, nameOf(p.battlenet_tag)));
        var games = (data.players[p.battlenet_tag] || {}).encounter_count || 1;
        b.title = (games > 1 ? plural(games, 'game') + ' together' : 'First time you met') + '\nOpen to add a note or tag';
        b.addEventListener('click', function () { if (deps.openPlayer) deps.openPlayer(p.battlenet_tag); });
        names.appendChild(b);
      });
      if (list.length > PEOPLE_PER_SIDE) names.appendChild(el('span', 'recap-side-name', '+' + (list.length - PEOPLE_PER_SIDE)));
      row.appendChild(names);
      box.appendChild(row);
    });
    return box.childNodes.length ? box : null;
  }

  // ---- Stats tab: roles and groups (DejaVu+) --------------------------------

  var statsMatches = [];

  // Same mode switch and date range as Sessions, and they share the setting.
  function renderStats() {
    segmented($('stats-group'), groupOptions(), state.group, setGroup);
    segmented($('stats-range'), RANGES, state.range, setRange);
    var empty = $('stats-empty');
    empty.textContent = '';
    statsMatches = [];
    currentSessions().forEach(function (s) { statsMatches = statsMatches.concat(s.matches); });
    if (!data.encounters.length) noData(empty);
    else if (!statsMatches.length) emptyNote(empty, 'No ' + DejaVuInsights.groupLabel(state.group) + ' matches in this time range.');
    renderRoles();
    renderGroups();
  }

  var ROLE_LABELS = { TANK: 'Tank', DAMAGE: 'Damage', SUPPORT: 'Support' };
  var lastAccess = null;

  function hasPlus() {
    return typeof DejaVuSupporter !== 'undefined' && DejaVuSupporter.hasAccess();
  }

  // Win rate per role over the matches shown.
  function renderRoles() {
    var box = $('role-stats');
    box.textContent = '';
    var access = hasPlus();
    lastAccess = access;
    $('stats-plus-mark').classList.toggle('hidden', access);
    if (!statsMatches.length) return;
    var head = el('h2', 'panel-heading', 'Your roles ');
    if (!access) head.appendChild(el('span', 'lock', 'DejaVu+'));
    box.appendChild(head);
    var rs = DejaVuInsights.roleStats(statsMatches);
    var grid = el('div', 'role-grid' + (access ? '' : ' locked'));
    rs.roles.forEach(function (r) {
      var tile = el('div', 'role-tile role-' + r.role.toLowerCase());
      var top = el('div', 'role-top');
      top.appendChild(el('span', 'role-name', ROLE_LABELS[r.role]));
      top.appendChild(el('span', 'role-rate', access ? pct(r.winRate) : '–'));
      tile.appendChild(top);
      var bar = el('div', 'winbar role-bar');
      var fill = el('span', 'winbar-fill');
      fill.style.width = (access && r.winRate !== null ? Math.round(r.winRate * 100) : 0) + '%';
      bar.appendChild(fill);
      tile.appendChild(bar);
      if (access) {
        tile.appendChild(el('div', 'role-sub', r.matches ?
          record(r) + ' · ' + r.matches + (r.matches === 1 ? ' match' : ' matches') +
          (r.kills !== null ? ' · K/D\u00a0' + r.kills + '/' + r.deaths : '') : 'No matches'));
        if (r.heroes.length) {
          var heroes = el('div', 'role-heroes');
          r.heroes.slice(0, 4).forEach(function (h) {
            var chip = el('span', 'hero-chip');
            chip.appendChild(heroImg(h.hero, 'hero-icon'));
            chip.appendChild(el('span', null, '×' + h.matches));
            heroes.appendChild(chip);
          });
          tile.appendChild(heroes);
        }
      }
      grid.appendChild(tile);
    });
    box.appendChild(grid);
    if (!access) {
      box.appendChild(plusPitch('See your win rate, K/D and heroes as Tank, Damage and Support. '));
    } else if (rs.unrecorded) {
      box.appendChild(el('div', 'insights-empty small', rs.unrecorded + (rs.unrecorded === 1 ? ' match' : ' matches') +
        ' here have no role. DejaVu records your role from 0.5.0 on.'));
    }
  }

  function plusPitch(text) {
    var pitch = el('div', 'role-pitch');
    pitch.appendChild(el('span', null, text));
    var get = el('button', 'link-btn plus', 'Get DejaVu+ ›');
    get.addEventListener('click', function () { if (deps.openPlus) deps.openPlus(); });
    pitch.appendChild(get);
    return pitch;
  }

  function winbar(rate, show) {
    var bar = el('span', 'winbar');
    var fill = el('span', 'winbar-fill');
    fill.style.width = (show && rate !== null ? Math.round(rate * 100) : 0) + '%';
    bar.appendChild(fill);
    return bar;
  }

  // Solo vs duo vs trio vs stack, then every friend group you played in,
  // most games first (see DejaVuInsights.detectGroups/groupStats).
  var PARTIES_SHOWN = 6;
  var LOW_SAMPLE = 5;
  var SIZE_NAMES = { 1: 'Duo', 2: 'Trio', 3: '4-stack', 4: '5-stack' };

  function renderGroups() {
    var box = $('group-stats');
    box.textContent = '';
    if (!statsMatches.length) return;
    var access = hasPlus();
    var head = el('h2', 'panel-heading', 'Your groups ');
    if (!access) head.appendChild(el('span', 'lock', 'DejaVu+'));
    box.appendChild(head);
    var gs = DejaVuInsights.groupStats(statsMatches, data.groups || {});
    var grid = el('div', 'role-grid group-grid' + (access ? '' : ' locked'));
    gs.sizes.forEach(function (g) {
      var tile = el('div', 'role-tile');
      var top = el('div', 'role-top');
      top.appendChild(el('span', 'role-name', g.label));
      top.appendChild(el('span', 'role-rate', access ? pct(g.winRate) : '–'));
      tile.appendChild(top);
      var bar = winbar(g.winRate, access);
      bar.className += ' role-bar';
      tile.appendChild(bar);
      if (access) tile.appendChild(el('div', 'role-sub', g.matches ?
        record(g) + ' · ' + g.matches + (g.matches === 1 ? ' match' : ' matches') : 'No matches'));
      grid.appendChild(tile);
    });
    box.appendChild(grid);
    if (!access) {
      box.appendChild(plusPitch('See how you do solo or in a group, and which friend groups you win most with. '));
      return;
    }
    var title = el('h4', 'party-title', 'Your friend groups');
    box.appendChild(title);
    if (!gs.parties.length) {
      box.appendChild(el('div', 'insights-empty small', 'No friend groups here yet. Play 2 or more matches in a row with the same friends and they show up.'));
      return;
    }
    var list = el('div', 'party-list');
    var shown = state.allParties ? gs.parties : gs.parties.slice(0, PARTIES_SHOWN);
    shown.forEach(function (p) { list.appendChild(partyRow(p)); });
    box.appendChild(list);
    if (gs.parties.length > PARTIES_SHOWN) {
      var more = el('button', 'link-btn more party-more', state.allParties ? 'Show fewer' : 'Show all ' + gs.parties.length + ' groups');
      more.addEventListener('click', function () { state.allParties = !state.allParties; renderGroups(); });
      box.appendChild(more);
    }
    box.appendChild(el('div', 'insights-empty small', 'A friend group is everyone who stayed on your team with you from one match to the next. Each match counts for one group only.'));
  }

  function mainHero(tag) {
    var counts = (data.players[tag] && data.players[tag].hero_counts) || {};
    var best = null;
    Object.keys(counts).forEach(function (h) { if (!best || counts[h] > counts[best]) best = h; });
    return best;
  }

  function partyRow(p) {
    var open = !!state.openParties[p.key];
    var wrap = el('div', 'party-row' + (open ? ' open' : ''));
    wrap.setAttribute('data-party', p.key);
    var head = el('div', 'party-head');
    var faces = el('span', 'party-faces');
    p.members.forEach(function (tag) { faces.appendChild(heroImg(mainHero(tag), 'party-face')); });
    head.appendChild(faces);
    var who = el('span', 'party-who');
    p.members.forEach(function (tag, i) {
      if (i) who.appendChild(el('span', 'group-plus', ' + '));
      who.appendChild(playerLink(tag));
    });
    head.appendChild(who);
    // The names are buttons of their own and buttons can't nest, so the
    // keyboard toggle is the stats half of the row. A click anywhere on the
    // row still toggles it, as before.
    var toggle = el('button', 'party-toggle');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.appendChild(el('span', 'party-size', SIZE_NAMES[p.members.length] || (p.members.length + 1) + '-stack'));
    toggle.appendChild(el('span', 'party-games', p.matches + (p.matches === 1 ? ' game' : ' games')));
    toggle.appendChild(el('span', 'party-record', record(p)));
    toggle.appendChild(winbar(p.winRate, true));
    var rate = el('span', 'party-rate' + (p.matches < LOW_SAMPLE ? ' low-sample' : ''), pct(p.winRate));
    if (p.matches < LOW_SAMPLE) rate.title = 'Only ' + p.matches + ' games together, too few to say much';
    toggle.appendChild(rate);
    head.appendChild(toggle);
    head.addEventListener('click', function () {
      if (state.openParties[p.key]) delete state.openParties[p.key]; else state.openParties[p.key] = true;
      swap(wrap, partyRow(p), '.party-toggle');
    });
    wrap.appendChild(head);
    if (open) {
      var games = el('div', 'match-list party-matches');
      p.list.forEach(function (enc) { games.appendChild(matchRow(enc)); });
      wrap.appendChild(games);
    }
    return wrap;
  }

  function clearGraph(container) {
    container.textContent = '';
    container.classList.add('hidden');
  }

  // One column per session, oldest left, newest right: wins go up from the
  // middle line, losses go down. Nothing else, because the one question here is
  // "did I win more than I lost?", and which side sticks out answers it without
  // a legend or a second scale. Draws, the win rate and matches without a
  // result are in each column's hint, and in the list below.
  //
  // Plain elements rather than SVG, so columns share whatever width there is.
  var COL_MIN = 16;      // below this a long range scrolls sideways instead
  var HALF_H = 40;       // height of the tallest bar on either side of the line
  var LABEL_W = 54;      // room one date needs
  var PLOT_PAD = 26;     // .graph-plot's own side padding, so no date is cut at an end
  var graphSessions = [];

  function renderGraph(container, sessions) {
    graphSessions = sessions;
    var old = container.querySelector('.graph-scroll');
    var keepScroll = old ? old.scrollLeft : 0;
    // A graph drawn in a hidden tab never had a position: open on the newest.
    var atEnd = !old || redrawOnShow || old.scrollLeft + old.clientWidth >= old.scrollWidth - 4;
    container.textContent = '';
    container.classList.remove('hidden');

    container.appendChild(graphHeadline(sessions));

    var most = 1;
    sessions.forEach(function (s) { most = Math.max(most, s.stats.wins, s.stats.losses); });
    // One guide line either side, on a round number, to give the bars a scale.
    var tick = [1, 2, 5, 10, 20, 50].filter(function (n) { return n <= most; }).pop();
    function px(count) { return Math.round(count / most * HALF_H); }

    var body = el('div', 'graph-body');
    body.style.setProperty('--half', HALF_H + 'px');
    body.style.setProperty('--tick', px(tick) + 'px');
    var axis = el('div', 'graph-axis');
    [['up', 'Wins', 'w'], ['down', 'Losses', 'l']].forEach(function (side) {
      var label = el('span', 'graph-side ' + side[0]);
      label.appendChild(el('i', 'key-' + side[2]));
      label.appendChild(document.createTextNode(side[1]));
      axis.appendChild(label);
      axis.appendChild(el('span', 'graph-tick ' + side[0], String(tick)));
    });
    body.appendChild(axis);

    var scroller = el('div', 'graph-scroll');
    var plot = el('div', 'graph-plot');
    plot.style.minWidth = sessions.length * COL_MIN + PLOT_PAD + 'px';
    plot.setAttribute('role', 'img');
    plot.setAttribute('aria-label', 'Wins and losses per session. The Sessions list below has the same numbers.');
    scroller.appendChild(plot);
    body.appendChild(scroller);
    container.appendChild(body);

    // Dates go on every nth column, counted back from the newest so that one is
    // always named, and only where the day changes.
    var room = (scroller.clientWidth || 520) - PLOT_PAD;
    var width = Math.max(COL_MIN, Math.min(56, room / sessions.length));
    var step = Math.ceil(LABEL_W / width);
    var lastLabel = null;

    sessions.forEach(function (s, i) {
      var st = s.stats;
      var col = el('div', 'graph-col' + (state.openSessions[s.id] ? ' selected' : ''));
      col.setAttribute('data-bar-id', s.id);
      col.setAttribute('data-tip', graphHint(s));
      var up = el('div', 'graph-half up'), down = el('div', 'graph-half down');
      if (st.wins) up.appendChild(graphBar('w', px(st.wins)));
      if (st.losses) down.appendChild(graphBar('l', px(st.losses)));
      // Played, but nothing won or lost: a mark on the line, not a gap.
      if (!st.wins && !st.losses) col.classList.add('even');
      col.appendChild(up);
      col.appendChild(down);
      var day = fmtShortDay(s.start);
      var date = el('div', 'graph-date');
      if ((sessions.length - 1 - i) % step === 0 && day !== lastLabel) {
        date.appendChild(el('span', null, day));
        lastLabel = day;
      }
      col.appendChild(date);
      col.addEventListener('click', function () { selectSession(s.id); });
      plot.appendChild(col);
    });

    scroller.scrollLeft = atEnd ? scroller.scrollWidth : keepScroll;
    // Redrawn while another tab is showing (a refresh, or the mode switched
    // there): nothing can be measured or scrolled in a hidden tab, so the graph
    // is drawn once more when it is shown.
    redrawOnShow = !scroller.clientWidth;
  }

  function graphBar(kind, height) {
    var bar = el('div', 'graph-bar ' + kind);
    bar.style.height = Math.max(3, height) + 'px';
    return bar;
  }

  // "You won 52% of your matches in the last 30 days", then the counts.
  function graphHeadline(sessions) {
    var sum = { wins: 0, losses: 0, draws: 0 };
    sessions.forEach(function (s) { ['wins', 'losses', 'draws'].forEach(function (k) { sum[k] += s.stats[k]; }); });
    var decided = sum.wins + sum.losses + sum.draws;
    var when = state.range === 'all' ? 'so far' : 'in the last ' + state.range + ' days';
    var head = el('div', 'graph-head');
    head.appendChild(el('b', null, decided ? 'You won ' + pct(sum.wins / decided) + ' of your matches ' + when : 'No finished matches ' + when));
    if (decided) {
      head.appendChild(el('span', null, plural(sum.wins, 'win') + ', ' + plural(sum.losses, 'loss', 'losses') +
        (sum.draws ? ', ' + plural(sum.draws, 'draw') : '')));
    }
    return head;
  }

  function graphHint(s) {
    var st = s.stats;
    var lines = [plural(st.wins, 'win') + ', ' + plural(st.losses, 'loss', 'losses') + (st.draws ? ', ' + plural(st.draws, 'draw') : '')];
    if (st.winRate !== null) lines[0] += ' (' + pct(st.winRate) + ')';
    lines.push(fmtDay(s.start) + ', ' + fmtTime(s.start) + '–' + fmtTime(s.end));
    if (st.unknown) lines.push(plural(st.unknown, 'match', 'matches') + (s.current ? ' without a result yet' : ' without a result'));
    return lines.join('\n');
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many || one + 's');
  }

  var redrawOnShow = false;
  function tabShown(name) {
    if (name === 'sessions' && redrawOnShow && graphSessions.length) renderGraph($('session-graph'), graphSessions);
  }
  // Which dates fit depends on the width.
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      var graph = $('session-graph');
      if (graph.clientWidth && graph.firstChild && graphSessions.length) renderGraph(graph, graphSessions);
    }, 120);
  });

  function selectSession(id) {
    var wasOpen = Object.keys(state.openSessions);
    state.openSessions = {};
    state.openSessions[id] = true;
    wasOpen.forEach(redrawRow);
    redrawRow(id);
    markBars();
    var row = document.querySelector('.session-row[data-session-id="' + id + '"]');
    if (row) row.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function sessionRow(s) {
    var wrap = el('div', 'session-row' + (state.openSessions[s.id] ? ' open' : ''));
    wrap.setAttribute('data-session-id', s.id);
    var head = rowButton('session-head', state.openSessions[s.id]);
    var day = el('span', 'session-day', fmtSessionDay(s.start));
    day.title = fmtDay(s.start) + ', ' + fmtTime(s.start) + '–' + fmtTime(s.end);
    day.appendChild(el('span', 'session-time', fmtTime(s.start)));
    if (s.current) day.appendChild(el('span', 'now-chip', 'now'));
    head.appendChild(day);
    head.appendChild(el('span', 'session-dur', fmtDuration(s.end - s.start)));
    var count = el('span', 'session-count', plural(s.stats.matches, 'match', 'matches'));
    if (s.stats.unknown) {
      count.appendChild(el('span', 'session-unknown', ', ' + s.stats.unknown + ' no result'));
      count.title = s.current ? 'No result yet for ' + plural(s.stats.unknown, 'match', 'matches') :
        'The game never sent a result for ' + plural(s.stats.unknown, 'match', 'matches');
    }
    head.appendChild(count);
    head.appendChild(el('span', 'session-record', record(s.stats)));
    var bar = el('span', 'winbar');
    var fill = el('span', 'winbar-fill');
    fill.style.width = (s.stats.winRate === null ? 0 : Math.round(s.stats.winRate * 100)) + '%';
    bar.appendChild(fill);
    head.appendChild(bar);
    head.appendChild(el('span', 'session-rate', pct(s.stats.winRate)));
    head.addEventListener('click', function () {
      if (state.openSessions[s.id]) delete state.openSessions[s.id]; else state.openSessions[s.id] = true;
      redrawRow(s.id);
      markBars();
    });
    wrap.appendChild(head);
    if (state.openSessions[s.id]) wrap.appendChild(sessionDetail(s));
    return wrap;
  }

  function teammateList(title, rows) {
    var box = el('div', 'mates');
    box.appendChild(el('h4', null, title));
    if (!rows.length) {
      box.appendChild(el('div', 'insights-empty small', 'Nobody you played 2+ matches with.'));
      return box;
    }
    rows.forEach(function (r) {
      var line = el('div', 'mate-row');
      line.appendChild(playerLink(r.tag));
      line.appendChild(el('span', 'mate-rec', record(r) + ' · ' + pct(r.winRate)));
      box.appendChild(line);
    });
    return box;
  }

  function sessionDetail(s) {
    var body = el('div', 'session-body');
    var mates = el('div', 'mates-wrap');
    mates.appendChild(teammateList('Best teammates', s.stats.bestTeammates));
    mates.appendChild(teammateList('Worst teammates', s.stats.worstTeammates));
    body.appendChild(mates);
    var list = el('div', 'match-list');
    s.matches.forEach(function (enc) { list.appendChild(matchRow(enc)); });
    body.appendChild(list);
    var link = el('button', 'link-btn more', 'Show in Matches');
    link.addEventListener('click', function () {
      state.matchFilter = { result: 'all', date: '', playerQuery: '', session: { id: s.id, from: s.start, to: s.end + 1, label: fmtDay(s.start) + ' ' + fmtTime(s.start) } };
      state.shown = PAGE;
      renderMatches();
      if (deps.showTab) deps.showTab('matches');
    });
    body.appendChild(link);
    return body;
  }

  // ---- match rows (used by both tabs) --------------------------------------

  function matchRow(enc) {
    var wrap = el('div', 'mrow' + (state.openMatches[enc.encounter_id] ? ' open' : ''));
    var head = rowButton('mrow-head', state.openMatches[enc.encounter_id]);
    head.appendChild(resultPill(enc.result));
    head.appendChild(heroImg(enc.self_hero, 'hero-icon'));
    head.appendChild(el('span', 'mrow-date', fmtShortDay(enc.timestamp) + ' ' + fmtTime(enc.timestamp)));
    head.appendChild(el('span', 'mrow-mode', DejaVuGameModes.label(DejaVuGameModes.classify(enc)) || 'Unknown mode'));
    head.appendChild(el('span', 'mrow-dur', enc.ended_at ? fmtDuration(enc.ended_at - enc.timestamp) : ''));
    var parts = data.byEnc[enc.encounter_id] || [];
    var known = parts.filter(function (p) { return data.players[p.battlenet_tag] && data.players[p.battlenet_tag].encounter_count > 1; }).length;
    head.appendChild(el('span', 'mrow-people', parts.length + ' players' + (known ? ' · ' + known + ' repeat' : '')));
    if (typeof enc.self_kills === 'number' || typeof enc.self_deaths === 'number') {
      var kd = el('span', 'mrow-kd', 'K/D ' + (enc.self_kills || 0) + '/' + (enc.self_deaths || 0));
      kd.title = 'Your kills and deaths this match';
      head.appendChild(kd);
    }
    head.addEventListener('click', function () {
      if (state.openMatches[enc.encounter_id]) delete state.openMatches[enc.encounter_id];
      else state.openMatches[enc.encounter_id] = true;
      // Swap just this row so the page keeps its scroll position.
      if (wrap.parentNode) swap(wrap, matchRow(enc), '.mrow-head');
    });
    wrap.appendChild(head);
    if (state.openMatches[enc.encounter_id]) wrap.appendChild(teams(enc, parts));
    return wrap;
  }

  function teams(enc, parts) {
    var box = el('div', 'teams');
    var groups = [
      { title: 'Your team', rows: parts.filter(function (p) { return p.was_teammate === true; }), you: true },
      { title: 'Enemy team', rows: parts.filter(function (p) { return p.was_teammate === false; }) }
    ];
    var unknown = parts.filter(function (p) { return p.was_teammate !== true && p.was_teammate !== false; });
    if (unknown.length) groups.push({ title: 'Team not recorded', rows: unknown });
    groups.forEach(function (g) {
      var col = el('div', 'team');
      col.appendChild(el('h4', null, g.title));
      if (g.you) {
        var me = el('div', 'team-row you');
        me.appendChild(heroImg(enc.self_hero, 'hero-icon'));
        me.appendChild(el('span', 'team-name', 'You'));
        if (typeof enc.self_kills === 'number' || typeof enc.self_deaths === 'number') {
          me.appendChild(el('span', 'team-kd', (enc.self_kills || 0) + '/' + (enc.self_deaths || 0)));
        }
        col.appendChild(me);
      }
      g.rows.forEach(function (p) {
        var row = el('div', 'team-row');
        row.appendChild(heroImg(p.hero_name, 'hero-icon'));
        row.appendChild(playerLink(p.battlenet_tag));
        var player = data.players[p.battlenet_tag];
        if (player && player.encounter_count > 1) {
          var met = el('span', 'met-chip', '×' + player.encounter_count);
          met.title = 'Matches together in total';
          row.appendChild(met);
        }
        if (p.kills || p.deaths) {
          var kd = el('span', 'team-kd', (p.kills || 0) + '/' + (p.deaths || 0));
          kd.title = 'You killed them ' + (p.kills || 0) + ', they killed you ' + (p.deaths || 0);
          row.appendChild(kd);
        }
        col.appendChild(row);
      });
      if (!g.rows.length && !g.you) col.appendChild(el('div', 'insights-empty small', 'Nobody recorded.'));
      box.appendChild(col);
    });
    return box;
  }

  // ---- Matches tab ----------------------------------------------------------

  function renderMatches() {
    segmented($('matches-group'), groupOptions(), state.group, setGroup);
    var f = state.matchFilter;
    $('matches-result').value = f.result;
    $('matches-date').value = f.date;
    if (document.activeElement !== $('matches-player')) $('matches-player').value = f.playerQuery;
    var chip = $('matches-session-chip');
    chip.classList.toggle('hidden', !f.session);
    if (f.session) $('matches-session-label').textContent = 'Session ' + f.session.label;

    var list = $('matches-list');
    list.textContent = '';
    if (!data.encounters.length) { noData(list); $('matches-count').textContent = ''; $('matches-more').classList.add('hidden'); return; }
    var from = null, to = null;
    if (f.session) { from = f.session.from; to = f.session.to; }
    else if (f.date) {
      var d = new Date(f.date + 'T00:00:00');
      from = d.getTime(); to = from + 24 * 60 * 60 * 1000;
    }
    var rows = DejaVuInsights.filterMatches(data.encounters, data.byEnc, data.players,
      { group: state.group, result: f.result, from: from, to: to, playerQuery: f.playerQuery });
    $('matches-count').textContent = rows.length + (rows.length === 1 ? ' match' : ' matches');
    if (!rows.length) emptyNote(list, 'No matches fit these filters.');
    rows.slice(0, state.shown).forEach(function (enc) { list.appendChild(matchRow(enc)); });
    $('matches-more').classList.toggle('hidden', rows.length <= state.shown);
  }

  function initMatchControls() {
    $('matches-result').addEventListener('change', function (e) {
      state.matchFilter.result = e.target.value; state.shown = PAGE; renderMatches();
    });
    $('matches-date').addEventListener('change', function (e) {
      state.matchFilter.date = e.target.value; state.matchFilter.session = null; state.shown = PAGE; renderMatches();
    });
    $('matches-player').addEventListener('input', function (e) {
      state.matchFilter.playerQuery = e.target.value; state.shown = PAGE; renderMatches();
    });
    $('matches-session-clear').addEventListener('click', function () {
      state.matchFilter.session = null; renderMatches();
    });
    $('matches-more').addEventListener('click', function () {
      state.shown += PAGE; renderMatches();
    });
    $('matches-reset').addEventListener('click', function () {
      state.matchFilter = { result: 'all', date: '', playerQuery: '', session: null };
      state.shown = PAGE; renderMatches();
    });
  }

  function init(options) {
    deps = options || {};
    initMatchControls();
    // Unlocking or losing DejaVu+ redraws only these cards, so the periodic
    // subscription check never moves the page.
    if (typeof DejaVuSupporter !== 'undefined') {
      DejaVuSupporter.watch(function () {
        if (data && lastAccess !== null && hasPlus() !== lastAccess) { renderRoles(); renderGroups(); }
      });
    }
  }

  return { init: init, setData: setData, render: renderAll, tabShown: tabShown };
})();
