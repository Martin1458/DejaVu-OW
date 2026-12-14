// History's Sessions and Matches tabs (0.5.0). The numbers come from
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
    container.textContent = '';
    options.forEach(function (opt) {
      var b = el('button', 'seg-btn' + (opt.id === current ? ' active' : ''), opt.label);
      b.addEventListener('click', function () { onPick(opt.id); });
      container.appendChild(b);
    });
  }
  function groupOptions() {
    return DejaVuInsights.GROUPS.map(function (g) { return { id: g, label: DejaVuInsights.groupLabel(g) }; });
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
    data = {
      encounters: DejaVuInsights.visible(matchData.encounters || [], excluded),
      byEnc: DejaVuInsights.indexParticipants(matchData.participants),
      players: players
    };
    data.groups = DejaVuInsights.detectGroups(data.encounters, data.byEnc);
    renderAll();
  }

  function renderAll() {
    if (!data) return;
    renderSessions();
    renderMatches();
  }

  function emptyNote(container, text) {
    container.appendChild(el('div', 'insights-empty', text));
  }
  var NO_DATA = 'No matches recorded yet. Sessions and Matches need the Standard or Full detail level (Settings), and fill in as you play.';

  // ---- Sessions tab ---------------------------------------------------------

  function currentSessions() {
    var range = RANGES.filter(function (r) { return r.id === state.range; })[0] || RANGES[1];
    return DejaVuInsights.sessionsFor(data.encounters, data.byEnc, { group: state.group, rangeDays: range.days });
  }

  function renderSessions() {
    segmented($('sessions-group'), groupOptions(), state.group, setGroup);
    segmented($('sessions-range'), RANGES, state.range, function (id) {
      state.range = id; write(KEY_RANGE, id); renderSessions();
    });
    var recap = $('session-recap'), graph = $('session-graph'), list = $('session-list');
    recap.textContent = ''; list.textContent = ''; $('session-graph-legend').textContent = '';
    var sessions = currentSessions();
    lastSessions = sessions;
    $('role-stats').textContent = '';
    $('group-stats').textContent = '';
    if (!data.encounters.length) { graph.textContent = ''; emptyNote(list, NO_DATA); return; }
    if (!sessions.length) { graph.textContent = ''; emptyNote(list, 'No ' + DejaVuInsights.groupLabel(state.group) + ' sessions in this time range.'); return; }
    renderRecap(recap, sessions[0]);
    renderGraph(graph, sessions.slice().reverse());
    renderRoles();
    renderGroups();
    shownSessions = {};
    sessions.forEach(function (s) { shownSessions[s.id] = s; list.appendChild(sessionRow(s)); });
  }

  // Sessions currently in the list, by id, so a row can be redrawn on its own
  // (redrawing the whole tab empties it for a moment and loses the scroll position).
  var shownSessions = {};

  function redrawRow(id) {
    var old = document.querySelector('.session-row[data-session-id="' + id + '"]');
    if (old && shownSessions[id]) old.parentNode.replaceChild(sessionRow(shownSessions[id]), old);
  }

  function markBars() {
    var bars = document.querySelectorAll('#session-graph g.bar');
    for (var i = 0; i < bars.length; i++) {
      bars[i].classList.toggle('selected', !!state.openSessions[bars[i].getAttribute('data-bar-id')]);
    }
  }

  function stat(label, value, title) {
    var box = el('div', 'recap-stat');
    box.appendChild(el('div', 'recap-value', value));
    box.appendChild(el('div', 'recap-label', label));
    if (title) box.title = title;
    return box;
  }

  function renderRecap(container, s) {
    var card = el('div', 'recap-card');
    var head = el('div', 'recap-head');
    head.appendChild(el('div', 'recap-title', s.current ? 'Current session' : 'Last session'));
    head.appendChild(el('div', 'recap-when', fmtDay(s.start) + ' · ' + fmtTime(s.start) + '–' + fmtTime(s.end) +
      ' · ' + fmtDuration(s.end - s.start)));
    card.appendChild(head);
    var row = el('div', 'recap-stats');
    var st = s.stats;
    row.appendChild(stat('matches', String(st.matches)));
    row.appendChild(stat('record', record(st)));
    row.appendChild(stat('win rate', pct(st.winRate)));
    if (st.kills !== null) row.appendChild(stat('your K/D', st.kills + '/' + st.deaths, 'Your kills and deaths, from matches recorded since 0.5.0 (Full detail level)'));
    row.appendChild(stat('players met', String(st.players)));
    card.appendChild(row);
    if (st.heroes.length) {
      var heroes = el('div', 'recap-heroes');
      heroes.appendChild(el('span', 'recap-label', 'You played'));
      st.heroes.slice(0, 5).forEach(function (h) {
        var chip = el('span', 'hero-chip');
        chip.appendChild(heroImg(h.hero, 'hero-icon'));
        chip.appendChild(el('span', null, '×' + h.matches));
        heroes.appendChild(chip);
      });
      card.appendChild(heroes);
    }
    if (st.bestTeammates.length) {
      var best = st.bestTeammates[0];
      var line = el('div', 'recap-line');
      line.appendChild(el('span', 'recap-label', 'Best teammate '));
      line.appendChild(playerLink(best.tag));
      line.appendChild(el('span', 'recap-sub', ' · ' + record(best) + ' together'));
      card.appendChild(line);
    }
    var open = el('button', 'link-btn', 'Show this session ›');
    open.addEventListener('click', function () { selectSession(s.id); });
    card.appendChild(open);
    container.appendChild(card);
  }

  // ---- role stats (DejaVu+) -----------------------------------------------

  var ROLE_LABELS = { TANK: 'Tank', DAMAGE: 'Damage', SUPPORT: 'Support' };
  var lastSessions = [];
  var lastAccess = null;

  function hasPlus() {
    return typeof DejaVuSupporter !== 'undefined' && DejaVuSupporter.hasAccess();
  }

  // Win rate per role over the sessions shown (same mode switch and range).
  function renderRoles() {
    var box = $('role-stats');
    box.textContent = '';
    if (!lastSessions.length) return;
    var access = hasPlus();
    lastAccess = access;
    var head = el('h2', 'panel-heading', 'Your roles ');
    if (!access) head.appendChild(el('span', 'lock', 'DejaVu+'));
    box.appendChild(head);
    var matches = [];
    lastSessions.forEach(function (s) { matches = matches.concat(s.matches); });
    var rs = DejaVuInsights.roleStats(matches);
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
          (r.kills !== null ? ' · K/D ' + r.kills + '/' + r.deaths : '') : 'No matches'));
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
    var get = el('button', 'link-btn', 'Get DejaVu+ ›');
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
    if (!lastSessions.length) return;
    var access = hasPlus();
    var head = el('h2', 'panel-heading', 'Your groups ');
    if (!access) head.appendChild(el('span', 'lock', 'DejaVu+'));
    box.appendChild(head);
    var matches = [];
    lastSessions.forEach(function (s) { matches = matches.concat(s.matches); });
    var gs = DejaVuInsights.groupStats(matches, data.groups || {});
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
      var more = el('button', 'link-btn party-more', state.allParties ? 'Show fewer' : 'Show all ' + gs.parties.length + ' groups');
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
    head.appendChild(el('span', 'party-size', SIZE_NAMES[p.members.length] || (p.members.length + 1) + '-stack'));
    head.appendChild(el('span', 'party-games', p.matches + (p.matches === 1 ? ' game' : ' games')));
    head.appendChild(el('span', 'party-record', record(p)));
    head.appendChild(winbar(p.winRate, true));
    var rate = el('span', 'party-rate' + (p.matches < LOW_SAMPLE ? ' low-sample' : ''), pct(p.winRate));
    if (p.matches < LOW_SAMPLE) rate.title = 'Only ' + p.matches + ' games together, too few to say much';
    head.appendChild(rate);
    head.addEventListener('click', function () {
      if (state.openParties[p.key]) delete state.openParties[p.key]; else state.openParties[p.key] = true;
      wrap.parentNode.replaceChild(partyRow(p), wrap);
    });
    wrap.appendChild(head);
    if (open) {
      var games = el('div', 'match-list party-matches');
      p.list.forEach(function (enc) { games.appendChild(matchRow(enc)); });
      wrap.appendChild(games);
    }
    return wrap;
  }

  // Bars: match count per session, stacked wins/losses/draws/no result.
  // Line: win rate on the right-hand axis. Oldest left, newest right.
  function renderGraph(container, sessions) {
    var keepScroll = container.firstChild && container.scrollLeft;
    var atEnd = !container.firstChild || container.scrollLeft + container.clientWidth >= container.scrollWidth - 4;
    container.textContent = '';
    var NS = 'http://www.w3.org/2000/svg';
    var BAR = 22, GAP = 12, PAD_L = 30, PAD_R = 36, PAD_T = 12, H = 150, LABEL_H = 22;
    var maxMatches = Math.max.apply(null, sessions.map(function (s) { return s.stats.matches; }).concat([1]));
    var width = Math.max(container.clientWidth || 600, PAD_L + PAD_R + sessions.length * (BAR + GAP));
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', width);
    svg.setAttribute('height', PAD_T + H + LABEL_H);
    svg.setAttribute('class', 'session-svg');
    function node(name, attrs, parent) {
      var n = document.createElementNS(NS, name);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      (parent || svg).appendChild(n);
      return n;
    }
    function y(count) { return PAD_T + H - (count / maxMatches) * H; }
    function yRate(rate) { return PAD_T + H - rate * H; }
    // gridlines + axes
    [0, 0.5, 1].forEach(function (f) {
      node('line', { x1: PAD_L, x2: width - PAD_R, y1: PAD_T + H - f * H, y2: PAD_T + H - f * H, class: 'grid' });
      var left = node('text', { x: PAD_L - 6, y: PAD_T + H - f * H + 3, class: 'axis', 'text-anchor': 'end' });
      left.textContent = Math.round(f * maxMatches);
      var right = node('text', { x: width - PAD_R + 6, y: PAD_T + H - f * H + 3, class: 'axis rate' });
      right.textContent = Math.round(f * 100) + '%';
    });
    var points = [];
    var lastLabelX = -100;
    sessions.forEach(function (s, i) {
      var x = PAD_L + GAP / 2 + i * (BAR + GAP);
      var g = node('g', { class: 'bar' + (state.openSessions[s.id] ? ' selected' : ''), 'data-bar-id': s.id });
      var title = node('title', {}, g);
      title.textContent = fmtDay(s.start) + ', ' + fmtTime(s.start) + '\n' + s.stats.matches + ' matches, ' +
        record(s.stats) + ', win rate ' + pct(s.stats.winRate);
      var base = 0;
      [['wins', 'w'], ['losses', 'l'], ['draws', 'd'], ['unknown', 'u']].forEach(function (pair) {
        var n = s.stats[pair[0]];
        if (!n) return;
        node('rect', { x: x, y: y(base + n), width: BAR, height: y(base) - y(base + n), class: 'seg-' + pair[1] }, g);
        base += n;
      });
      node('rect', { x: x - GAP / 2, y: PAD_T, width: BAR + GAP, height: H, class: 'hit' }, g);
      g.addEventListener('click', function () { selectSession(s.id); });
      if (s.stats.winRate !== null) points.push([x + BAR / 2, yRate(s.stats.winRate)]);
      if (x - lastLabelX >= 48) {
        var label = node('text', { x: x + BAR / 2, y: PAD_T + H + 15, class: 'axis', 'text-anchor': 'middle' });
        label.textContent = fmtShortDay(s.start);
        lastLabelX = x;
      }
    });
    if (points.length > 1) {
      node('polyline', { points: points.map(function (p) { return p.join(','); }).join(' '), class: 'rate-line' });
    }
    points.forEach(function (p) { node('circle', { cx: p[0], cy: p[1], r: 3, class: 'rate-dot' }); });
    container.appendChild(svg);
    var legend = $('session-graph-legend');
    legend.textContent = '';
    [['w', 'Wins'], ['l', 'Losses'], ['d', 'Draws'], ['u', 'No result'], ['rate', 'Win rate']].forEach(function (pair) {
      var item = el('span', 'legend-item');
      item.appendChild(el('span', 'legend-swatch sw-' + pair[0]));
      item.appendChild(document.createTextNode(pair[1]));
      legend.appendChild(item);
    });
    container.scrollLeft = atEnd ? container.scrollWidth : keepScroll;
  }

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
    var head = el('div', 'session-head');
    head.appendChild(el('span', 'session-day', fmtDay(s.start)));
    head.appendChild(el('span', 'session-time', fmtTime(s.start) + '–' + fmtTime(s.end)));
    head.appendChild(el('span', 'session-dur', fmtDuration(s.end - s.start)));
    head.appendChild(el('span', 'session-count', s.stats.matches + (s.stats.matches === 1 ? ' match' : ' matches')));
    head.appendChild(el('span', 'session-record', record(s.stats)));
    var bar = el('span', 'winbar');
    var fill = el('span', 'winbar-fill');
    fill.style.width = (s.stats.winRate === null ? 0 : Math.round(s.stats.winRate * 100)) + '%';
    bar.appendChild(fill);
    head.appendChild(bar);
    head.appendChild(el('span', 'session-rate', pct(s.stats.winRate)));
    if (s.current) head.appendChild(el('span', 'now-chip', 'now'));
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
    var link = el('button', 'link-btn', 'Show in Matches ›');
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
    var head = el('div', 'mrow-head');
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
      if (wrap.parentNode) wrap.parentNode.replaceChild(matchRow(enc), wrap);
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
    if (!data.encounters.length) { emptyNote(list, NO_DATA); $('matches-more').classList.add('hidden'); return; }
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
    // Unlocking or losing DejaVu+ redraws only the role card, so the periodic
    // subscription check never moves the page.
    if (typeof DejaVuSupporter !== 'undefined') {
      DejaVuSupporter.watch(function () {
        if (data && lastAccess !== null && hasPlus() !== lastAccess) { renderRoles(); renderGroups(); }
      });
    }
  }

  return { init: init, setData: setData, render: renderAll };
})();
