// Regenerates every screenshot of the app: the window shots used by the
// website (docs/assets) and kept in store-assets/windows, and the 1200x675
// store and website compositions and the 1920x560 banner built from them.
//
// The window shots run the real app windows with Overwolf and storage stubbed
// out and invented players fed in, rather than rebuilding their markup by hand,
// so what lands in the images is what the app actually draws.
//
// Harnesses are written next to the real files (relative paths to ../../images,
// ../background/... must resolve) under the _preview_ prefix that
// tools/package.js refuses to ship, and are deleted again at the end.
//
// Needs Windows with Microsoft Edge. No npm packages.
//
// Usage: node tools/render-shots.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
if (!EDGE) { console.error('Edge not found'); process.exit(1); }

const DOCS = path.join(ROOT, 'docs/assets');
const WINDOWS = path.join(ROOT, 'store-assets/windows');
const STORE = path.join(ROOT, 'store-assets/store');
const WEBSITE = path.join(ROOT, 'store-assets/website');
const fwd = (p) => p.split('\\').join('/');

// ---- invented history -------------------------------------------------------
// Fixed seed and a fixed "now", so the same code always draws the same images.
// No real battle tags anywhere.

const NOW = new Date(2026, 11, 18, 21, 40).getTime();
const MIN = 60000, DAY = 86400000;
let seed = 11;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + Math.floor(rnd() * (b - a + 1));

const HEROES = {
  TANK: ['REINHARDT', 'ORISA', 'SIGMA', 'ZARYA', 'DVA', 'RAMATTRA', 'WINSTON'],
  DAMAGE: ['TRACER', 'GENJI', 'ASHE', 'HANZO', 'SOJOURN', 'SOMBRA', 'REAPER', 'CASSIDY'],
  SUPPORT: ['ANA', 'KIRIKO', 'LUCIO', 'MERCY', 'JUNO', 'BAPTISTE', 'MOIRA', 'BRIGITTE']
};
const ALL_HEROES = [].concat(HEROES.TANK, HEROES.DAMAGE, HEROES.SUPPORT);
const FIRST = 'Nova Dusk Toast Marrow Quill Pebble Gloam Lantern Hollow Cinder Tide Bright Iron Wave Star Moss Frost Ember Cobalt Velvet Copper Thorn Maple Onyx Plum Slate Drift Echo Pixel Turbo Salty Lucky Mango Waffle'.split(' ');
const LAST = 'Spark Runner Owl Feather Fish Point Moth Watch Water Marsh Leaf Fox Hound Crow Otter Byte Knight Wisp Reed Fang Bloom Forge Storm Pine Raven Badger Finch Comet Gecko Noodle Biscuit'.split(' ');
const used = new Set();
function newName() {
  for (;;) {
    let n = pick(FIRST) + (rnd() < 0.6 ? pick(LAST) : pick(LAST).toLowerCase());
    if (rnd() < 0.3) n += between(1, 99);
    n = n.slice(0, 12);
    if (!used.has(n)) { used.add(n); return n; }
  }
}

const players = {};
function person(name, fav) {
  used.add(name);
  const tag = name + '#' + between(1100, 29999);
  // The game sends names in capitals; the app shows the battle tag's spelling.
  const p = { battlenet_tag: tag, display_name: name.toUpperCase(), name_history: [], notes: '', tags: [],
    first_seen: 0, last_seen: 0, last_seen_match_number: 0, encounter_count: 0, as_teammate_count: 0,
    as_enemy_count: 0, kills_on_them: 0, deaths_to_them: 0, hero_counts: {} };
  Object.defineProperty(p, 'fav', { value: fav || pick(ALL_HEROES) });
  players[tag] = p;
  return p;
}

const friends = [['NovaSpark', 'MERCY'], ['LanternFish', 'LUCIO'], ['DuskRunner', 'REINHARDT'], ['Parallax', 'GENJI'], ['Juniper', 'BRIGITTE']]
  .map(([n, h]) => person(n, h));
friends[0].tags = ['Friend', 'Great healer'];
friends[0].notes = 'Pockets the Pharah, so watch for the rez.';
friends[0].name_history = [{ name: 'SPARKNOVA', timestamp: NOW - 40 * DAY }];
const regulars = [];
for (let i = 0; i < 90; i++) regulars.push(person(newName()));

const encounters = [], participants = [];
let matchNumber = 0;
const sessionDays = [];
for (let d = 44; d >= 0; d--) if (d === 0 || rnd() < 0.8) sessionDays.push(d);
sessionDays.forEach((d) => {
  const last = d === 0;
  let t = last ? NOW - 140 * MIN : NOW - d * DAY - between(70, 220) * MIN;
  const count = last ? 7 : between(4, 12);
  const party = last ? [friends[0], friends[1]] : rnd() < 0.3 ? [] : friends.slice().sort(() => rnd() - 0.5).slice(0, pick([1, 1, 2, 4]));
  const form = rnd() * 0.4 + 0.3;
  for (let i = 0; i < count; i++) {
    matchNumber++;
    const length = between(9, 19) * MIN;
    const id = 'm' + matchNumber;
    const r = rnd();
    const result = last ? ['victory', 'victory', 'defeat', 'victory', 'defeat', 'victory', 'victory'][i] :
      r < 0.04 ? null : r < 0.07 ? 'draw' : r < 0.07 + 0.93 * form ? 'victory' : 'defeat';
    const role = pick(['SUPPORT', 'SUPPORT', 'TANK', 'DAMAGE']);
    const hero = pick(HEROES[role].slice(0, 4));
    encounters.push({ encounter_id: id, timestamp: t, result, map: null, match_number: matchNumber,
      game_type: rnd() < 0.8 ? 'RANKED' : 'UNRANKED', game_queue_type: 'ROLE_QUEUE', game_mode: '0', ended_at: t + length,
      self_hero: hero, self_role: role, self_hero_picks: { [hero]: 1 }, self_role_picks: { [role]: 1 },
      self_kills: between(4, 28), self_deaths: between(2, 12) });
    const lobby = party.map((f) => [f, true]);
    const known = rnd() < 0.4 ? 0 : between(1, 2);
    for (let k = 0; k < known; k++) {
      const g = pick(regulars);
      if (!lobby.some((x) => x[0] === g)) lobby.push([g, lobby.filter((x) => x[1]).length < 4 && rnd() < 0.5]);
    }
    while (lobby.filter((x) => x[1]).length < 4) lobby.push([person(newName()), true]);
    while (lobby.filter((x) => !x[1]).length < 5) lobby.push([person(newName()), false]);
    lobby.forEach(([p, mate]) => {
      const h = rnd() < 0.6 ? p.fav : pick(ALL_HEROES);
      const kills = mate ? 0 : between(0, 4), deaths = mate ? 0 : between(0, 3);
      participants.push({ encounter_id: id, battlenet_tag: p.battlenet_tag, was_teammate: mate, hero_name: h, kills, deaths, hero_picks: { [h]: 1 } });
      p.encounter_count++;
      if (mate) p.as_teammate_count++; else p.as_enemy_count++;
      p.kills_on_them += kills; p.deaths_to_them += deaths;
      p.hero_counts[h] = (p.hero_counts[h] || 0) + 1;
      p.first_seen = p.first_seen || t; p.last_seen = t; p.last_seen_match_number = matchNumber;
    });
    t += length + between(2, 6) * MIN;
  }
});
const DATA = { players: Object.values(players).filter((p) => p.encounter_count), encounters, participants };

// One lobby for the overlay shots: two people met before, seven new ones.
const lobbyRows = (() => {
  const row = (name, mate, hero, extra) => Object.assign({ battlenet_tag: name + '#1234', display_name: name, hero_name: hero,
    is_teammate: mate, times_played_together: 1, last_hero: null, kills_on_them: 0, deaths_to_them: 0, match_kills: 0, match_deaths: 0,
    record_with: null, record_against: null, recency: null, most_played_hero: null, last_side: null, tags: [], note: null }, extra);
  return [
    row('NovaSpark', true, 'MERCY', { times_played_together: 138, last_hero: 'KIRIKO', most_played_hero: { name: 'MERCY', count: 88 },
      record_with: { wins: 64, losses: 62 }, recency: { matchesAgo: 1, lastSeen: NOW - 17 * MIN, mode: 'Comp' }, last_side: true,
      tags: ['Friend', 'Great healer'], note: { short: 'Pockets the Pharah, so watch for the rez.', full: 'Pockets the Pharah, so watch for the rez.' } }),
    row('Mossbiscuit', true, 'ANA'), row('QuillRaven14', true, 'REINHARDT'), row('Waffleotter', true, 'TRACER'),
    row('StarKnight', false, 'ORISA', { times_played_together: 8, last_hero: 'SIGMA', most_played_hero: { name: 'ORISA', count: 5 },
      kills_on_them: 6, deaths_to_them: 10, match_deaths: 2, record_with: { wins: 3, losses: 0 }, record_against: { wins: 1, losses: 2 },
      recency: { matchesAgo: 131, lastSeen: NOW - 19 * DAY, mode: 'Comp' }, last_side: false }),
    row('EmberBloom', false, 'LUCIO', { match_kills: 1 }), row('MangoFish42', false, 'ASHE', { match_kills: 2, match_deaths: 1 }),
    row('RustGecko18', false, 'SOMBRA', { match_deaths: 1 }), row('Velvetwater', false, 'KIRIKO')
  ];
})();

// ---- the stand-in for Overwolf and storage -----------------------------------

function stub(options) {
  return `<script>
(function () {
  var NOW = ${NOW}, RealDate = Date, offset = NOW - RealDate.now();
  function FrozenDate() { var a = [].slice.call(arguments); return a.length ? new (Function.prototype.bind.apply(RealDate, [null].concat(a)))() : new RealDate(RealDate.now() + offset); }
  FrozenDate.prototype = RealDate.prototype; FrozenDate.now = function () { return RealDate.now() + offset; };
  FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC; window.Date = FrozenDate;

  var none = { addListener: function () {} };
  window.DejaVuFileLog = { init: function () {}, log: function () {}, logImportant: function () {} };
  window.overwolf = {
    windows: {
      onMessageReceived: { addListener: function (f) { window.__onMessage = f; } },
      getCurrentWindow: function (cb) { cb({ success: true, window: { id: 'shot', logicalBounds: { left: 0, top: 0, width: 800, height: 600 } } }); },
      obtainDeclaredWindow: function (n, cb) { cb({ success: false }); },
      sendMessage: function () {}, dragMove: function () {}, dragResize: function () {}, restore: function () {}, hide: function () {}
    },
    settings: { hotkeys: { get: function (cb) { cb({ success: true, games: { 10844: [{ name: 'toggle_overlay', binding: 'Alt+J' }, { name: 'open_history', binding: 'Alt+H' }] }, globals: [] }); }, onChanged: none } },
    io: { paths: { documents: 'C:\\\\Documents', localAppData: 'C:\\\\Local' }, enums: { eEncoding: { UTF8: 'UTF8' } },
      fileExists: function (p, cb) { cb({ success: true, found: false }); }, readFileContents: function (p, e, cb) { cb({ success: false }); },
      writeFileContents: function (p, c, e, t, cb) { cb({ success: true }); } },
    utils: {}, games: {}, extensions: { onAppLaunchTriggered: none },
    profile: { onLoginStateChanged: none, openLoginDialog: function () {},
      getCurrentUser: function (cb) { cb({ success: true, uuid: 'shot-user', username: 'shot' }); },
      generateUserSessionToken: function (cb) { cb({ success: true, token: 'shot' }); } }
  };
  // The subscription check, answered here: no request leaves the page.
  window.fetch = function () {
    return Promise.resolve(new Response(JSON.stringify(${options.plus ? '[{ userId: "shot-user", packageId: 7784400, state: "ACTIVE" }]' : '[]'}), { status: 200 }));
  };

  var D = ${JSON.stringify(options.data ? DATA : { players: [], encounters: [], participants: [] })};
  var encById = {};
  D.encounters.forEach(function (e) { encById[e.encounter_id] = e; });
  function copy(x) { return JSON.parse(JSON.stringify(x)); }
  function record(tag) {
    var rows = D.participants.filter(function (p) { return p.battlenet_tag === tag && encById[p.encounter_id].result; })
      .map(function (p) { return { r: encById[p.encounter_id].result, t: encById[p.encounter_id].timestamp, mate: p.was_teammate }; })
      .sort(function (a, b) { return a.t - b.t; });
    if (!rows.length) return null;
    var s = { wins: 0, losses: 0, draws: 0, teammate_wins: 0, teammate_losses: 0, teammate_draws: 0, enemy_wins: 0, enemy_losses: 0, enemy_draws: 0, streak_type: null, streak_count: 0 };
    rows.forEach(function (x) {
      var side = x.mate ? 'teammate' : 'enemy', key = x.r === 'victory' ? 'wins' : x.r === 'defeat' ? 'losses' : 'draws';
      s[key]++; s[side + '_' + key]++;
    });
    for (var i = rows.length - 1; i >= 0 && rows[i].r !== 'draw'; i--) {
      if (!s.streak_type) { s.streak_type = rows[i].r; s.streak_count = 1; } else if (rows[i].r === s.streak_type) s.streak_count++; else break;
    }
    return s;
  }
  var done = function (x) { return Promise.resolve(x); };
  window.DejaVuStorage = {
    getAllPlayers: function () { return done(copy(D.players)); },
    getAllRecords: function () { var o = {}; D.players.forEach(function (p) { var r = record(p.battlenet_tag); if (r) o[p.battlenet_tag] = r; }); return done(o); },
    getAllExcludedTotals: function () { return done({}); },
    getMatchData: function () { return done({ encounters: copy(D.encounters), participants: copy(D.participants) }); },
    getRecordAgainst: function (tag) { return done(record(tag)); },
    getMatchesWithPlayer: function (tag, limit) {
      var rows = D.participants.filter(function (p) { return p.battlenet_tag === tag; }).map(function (p) {
        var e = encById[p.encounter_id];
        return { encounter_id: e.encounter_id, timestamp: e.timestamp, result: e.result, was_teammate: p.was_teammate, hero_name: p.hero_name,
          kills: p.kills, deaths: p.deaths, mode: DejaVuGameModes.classify(e), counted: true };
      }).sort(function (a, b) { return b.timestamp - a.timestamp; });
      return done(limit ? rows.slice(0, limit) : rows);
    },
    getBackupData: function () { return done(copy({ players: D.players, encounters: D.encounters, encounter_participants: D.participants })); },
    updatePlayerFields: function () { return done(); }, deletePlayer: function () { return done(); }, clearAllPlayers: function () { return done(); },
    importPlayers: function () { return done({ added: 0, replaced: 0, kept: 0, skipped: 0 }); }, importMatchHistory: function () { return done({ encounters: 0 }); }
  };

  var settings = ${JSON.stringify(Object.assign({ 'dejavu.detailLevel': 'full', 'dejavu.setupComplete': 'true', 'dejavu.overlayMovable': 'false' }, options.settings || {}))};
  try { localStorage.clear(); Object.keys(settings).forEach(function (k) { localStorage.setItem(k, settings[k]); }); } catch (e) {}
})();
<\/script>`;
}

const made = [];
function harness(srcRel, name, options, tailScript) {
  const src = fs.readFileSync(path.join(ROOT, srcRel), 'utf8');
  // The app loads its own file-logger.js and storage.js after this stub, and
  // both would redefine what it provides, so the harness drops those two
  // script tags. Everything else (settings, hotkeys and each window's own
  // logic) is the real thing.
  let out = src
    .replace(/[ \t]*<script src="[^"]*(?:file-logger|storage)\.js"><\/script>\r?\n/g, '')
    .replace('<body>', '<body>\n' + stub(options));
  out = out.replace('</body>', (tailScript ? '<script>' + tailScript + '<\/script>\n' : '') + '</body>');
  const file = path.join(ROOT, path.dirname(srcRel), '_preview_' + name + '.html');
  fs.writeFileSync(file, out);
  made.push(file);
  return file;
}

// ---- taking a screenshot with Edge -------------------------------------------
// How Edge actually behaves here, measured 2026-09-16; each point cost a
// broken render before it was understood:
//  - headless Edge writes the screenshot and then does NOT exit, so waiting
//    for the process hangs forever;
//  - while any Edge is still running on a profile, a new call on that profile
//    hands its URL over and returns having drawn nothing;
//  - a --user-data-dir written with backslashes behaved the same way.
// So each shot gets its own fresh profile, the script waits for the file to
// appear and stop growing, then kills that Edge's whole process tree itself.

function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function killTree(pid) { try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) {} }

function shot(file, outPng, w, h, opts) {
  opts = opts || {};
  const profile = fwd(fs.mkdtempSync(path.join(os.tmpdir(), 'dejavu-render-')));
  const scratchDir = fwd(fs.mkdtempSync(path.join(os.tmpdir(), 'dejavu-shot-')));
  // Captured to a scratch file and copied over only once complete, so a failed
  // capture errors out instead of leaving a stale image looking fine.
  const scratch = scratchDir + '/' + path.basename(outPng);
  const args = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--user-data-dir=' + profile,
    '--force-device-scale-factor=' + (opts.scale || 1), '--virtual-time-budget=' + (opts.budget || 5000),
    '--window-size=' + w + ',' + h, '--screenshot=' + scratch, 'file:///' + fwd(file)];
  if (opts.transparent) args.splice(3, 0, '--default-background-color=00000000');

  const child = spawn(EDGE, args, { stdio: 'ignore' });
  const deadline = Date.now() + 60000;
  let lastSize = -1, done = false;
  while (Date.now() < deadline) {
    sleep(250);
    if (!fs.existsSync(scratch)) continue;
    const size = fs.statSync(scratch).size;
    if (size > 0 && size === lastSize) { done = true; break; }
    lastSize = size;
  }
  killTree(child.pid);
  if (!done) throw new Error('Edge wrote no screenshot for ' + path.basename(outPng) + ' within 60s');
  fs.copyFileSync(scratch, outPng);
  sleep(300);
  for (const dir of [scratchDir, profile]) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }
  if (opts.transparent) trimTransparent(outPng);
  console.log('  ' + path.relative(ROOT, outPng) + '  ' + w + 'x' + h + (opts.scale ? ' @' + opts.scale + 'x' : '') +
    '  ' + Math.round(fs.statSync(outPng).size / 1024) + ' KB');
}

// The overlay's window is taller than its panel, which only grows to fit the
// lobby. Cuts the empty, see-through rows off the bottom so the image is the
// panel and nothing else.
function trimTransparent(png) {
  const script = [
    'Add-Type -AssemblyName System.Drawing',
    '$src = [System.Drawing.Bitmap]::FromFile($args[0])',
    '$y = $src.Height - 1',
    'while ($y -gt 0) { $seen = $false; for ($x = 0; $x -lt $src.Width; $x += 4) { if ($src.GetPixel($x, $y).A -gt 8) { $seen = $true; break } }; if ($seen) { break }; $y-- }',
    '$h = [Math]::Min($src.Height, $y + 8)',
    '$out = $src.Clone((New-Object System.Drawing.Rectangle(0, 0, $src.Width, $h)), $src.PixelFormat)',
    '$src.Dispose()',
    '$out.Save($args[0], [System.Drawing.Imaging.ImageFormat]::Png)',
    '$out.Dispose()'
  ].join('; ');
  execFileSync('powershell.exe', ['-NoProfile', '-Command', '& { ' + script + ' }', png]);
}

// The store wants JPG under 100 KB. Edge only writes PNG, so Windows' own
// imaging library converts, at the best quality that fits.
function toJpg(png, jpg) {
  const script = [
    'Add-Type -AssemblyName System.Drawing',
    '$img = [System.Drawing.Image]::FromFile($args[0])',
    '$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }',
    'foreach ($q in 92, 88, 84, 80, 76, 72, 68) {',
    '  $p = New-Object System.Drawing.Imaging.EncoderParameters(1)',
    '  $p.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$q)',
    '  $img.Save($args[1], $codec, $p)',
    '  if ((Get-Item $args[1]).Length -lt 100000) { break }',
    '}',
    '$img.Dispose()'
  ].join('; ');
  execFileSync('powershell.exe', ['-NoProfile', '-Command', '& { ' + script + ' }', png, jpg]);
  console.log('  ' + path.relative(ROOT, jpg) + '  ' + Math.round(fs.statSync(jpg).size / 1024) + ' KB');
}

// ---- the shots ----------------------------------------------------------------

const ALL_COLUMNS = { lastHero: true, matchKD: true, lifetimeKD: true, record: true };
// The overlay's order: your team first, people met before first on each side.
const lobby = lobbyRows.slice().sort((a, b) => (a.is_teammate !== b.is_teammate ? (a.is_teammate ? -1 : 1) :
  (a.times_played_together > 1) !== (b.times_played_together > 1) ? (a.times_played_together > 1 ? -1 : 1) : a.display_name.localeCompare(b.display_name)));
const overlayTail = (layout) => `
  window.__onMessage({ id: 'display-mode', content: { collapsed: false, movable: false } });
  window.__onMessage({ id: 'players-update', content: { players: ${JSON.stringify(lobby)}, columns: ${JSON.stringify(ALL_COLUMNS)}, layout: '${layout}' } });
  window.__onMessage({ id: 'match-result', content: { result: 'victory' } });`;
const historyTail = (steps) => `setTimeout(function () { ${steps} }, 600);`;
const clickRow = (name) => `[].slice.call(document.querySelectorAll('#rows .cell-btn')).filter(function (b) { return b.textContent === '${name}'; })[0].click();`;

const HISTORY = 'src/history/history.html';
const WINDOW_SHOTS = [
  // name, file, harness options, tail script, width, height, shot options
  ['overlay', 'src/overlay/overlay.html', {}, overlayTail('full'), 800, 600, { transparent: true }],
  ['overlay-compact', 'src/overlay/overlay.html', {}, overlayTail('compact'), 480, 600, { transparent: true }],
  ['sessions', HISTORY, { data: true }, null, 958, 680],
  ['history', HISTORY, { data: true }, historyTail("document.getElementById('tab-btn-players').click();"), 958, 680],
  ['player-notes', HISTORY, { data: true }, historyTail("document.getElementById('tab-btn-players').click(); " + clickRow('NovaSpark')), 958, 680],
  ['stats', HISTORY, { data: true, plus: true }, historyTail("document.getElementById('tab-btn-stats').click();"), 958, 680],
  ['settings', HISTORY, { data: true }, historyTail("document.getElementById('settings-gear-btn').click(); document.querySelector('.set-nav [data-section=overlay]').click();"), 958, 680],
  ['onboarding', 'src/onboarding/onboarding.html', { settings: { 'dejavu.setupComplete': 'false', 'dejavu.detailLevel': '' } }, null, 560, 660]
];

// ---- compositions: a title on the left, the window on the right ---------------

const COMPOSITIONS = [
  // store file, website file, shot, title, text
  ['01-overlay', 'overlay', 'overlay', 'Remember every player you meet', 'When a match starts, the people you\'ve met come first, with your record together.'],
  ['02-sessions', 'sessions', 'sessions', 'Every session at a glance', 'Wins up, losses down, and everyone from your last match one click away.'],
  ['03-history', 'history', 'history', 'Your whole player history', 'Opens on the people you\'ve met again. Search everyone, notes and tags included.'],
  ['04-player-notes', 'player-notes', 'player-notes', 'Notes on players worth remembering', 'Tags and notes save by themselves and show up in the overlay next time.'],
  ['05-settings', 'settings', 'settings', 'Full table or compact', 'Pick the overlay that suits you, and what it shows.'],
  ['06-stats', 'stats', 'stats', 'DejaVu+: your roles and friend groups', 'Your win rate as Tank, Damage and Support, and with every group you play in.'],
  // The website's own set has one more; the store's six are enough.
  [null, 'onboarding', 'onboarding', 'You choose what\'s saved', 'Basic or Full, and how the overlay looks. Everything stays on your PC.']
];

function compositionPage(shotFile, title, text, w, h, banner) {
  const font = 'file:///' + fwd(path.join(ROOT, 'docs/assets/fonts/bricolage.woff2'));
  const icon = 'file:///' + fwd(path.join(ROOT, 'docs/assets/icon.png'));
  const img = 'file:///' + fwd(shotFile);
  const overlay = /overlay/.test(shotFile);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face { font-family: B; src: url("${font}") format("woff2"); font-weight: 400 800; }
* { box-sizing: border-box; }
html, body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; }
body { display: grid; grid-template-columns: ${banner ? '760px 1fr' : '330px 1fr'}; align-items: center; gap: ${banner ? 60 : 30}px;
  padding: 0 ${banner ? 150 : 42}px 0 ${banner ? 150 : 56}px; color: #f4f4f6; font-family: B, "Segoe UI", sans-serif;
  background: radial-gradient(ellipse 80% 90% at 75% 40%, #2a2340 0%, rgba(42,35,64,0) 70%), #17151f; }
.brand { display: flex; align-items: center; gap: 10px; font-size: ${banner ? 18 : 16}px; font-weight: 600; margin-bottom: ${banner ? 22 : 26}px; opacity: 0.9; }
.brand img { width: ${banner ? 30 : 28}px; height: ${banner ? 30 : 28}px; }
h1 { margin: 0 0 18px; font-size: ${banner ? 64 : 40}px; line-height: 1.06; font-weight: 700; letter-spacing: -0.02em; }
h1 span { color: #ffd27a; }
p { margin: 0; font-size: ${banner ? 24 : 19}px; line-height: 1.45; color: rgba(244,244,246,0.78); }
.shot { display: flex; justify-content: center; align-items: center; height: ${h}px; }
.shot img { display: block; max-width: 100%; max-height: ${h - (banner ? 60 : 70)}px; border-radius: 10px;
  ${overlay ? 'filter: drop-shadow(0 24px 48px rgba(0,0,0,.55));' : 'box-shadow: 0 0 0 1px rgba(255,255,255,.1), 0 24px 60px rgba(0,0,0,.55);'} }
</style></head><body>
<div><div class="brand"><img src="${icon}" alt="">DejaVu</div><h1>${title}</h1><p>${text}</p></div>
<div class="shot"><img src="${img}" alt=""></div>
</body></html>`;
}

// ---- run ------------------------------------------------------------------------

try {
  console.log('window shots:');
  const files = WINDOW_SHOTS.map(([name, src, options, tail]) => harness(src, name, options, tail));
  WINDOW_SHOTS.forEach(([name, , , , w, h, opts], i) => {
    shot(files[i], path.join(DOCS, name + '.png'), w, h, Object.assign({ scale: 2 }, opts));
    fs.copyFileSync(path.join(DOCS, name + '.png'), path.join(WINDOWS, name + '.png'));
  });

  console.log('compositions:');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dejavu-comp-'));
  for (const [store, site, from, title, text] of COMPOSITIONS) {
    const page = path.join(tmp, site + '.html');
    fs.writeFileSync(page, compositionPage(path.join(DOCS, from + '.png'), title, text, 1200, 675, false));
    const png = path.join(WEBSITE, site + '.png');
    shot(page, png, 1200, 675);
    if (store) toJpg(png, path.join(STORE, 'screenshots', store + '.jpg'));
  }
  const banner = path.join(tmp, 'banner.html');
  fs.writeFileSync(banner, compositionPage(path.join(DOCS, 'overlay.png'), 'Remember every player <span>you meet</span>',
    'Player history and encounter memory for Overwatch.', 1920, 560, true));
  shot(banner, path.join(WEBSITE, 'banner-1920x560.png'), 1920, 560);
  fs.copyFileSync(path.join(WEBSITE, 'banner-1920x560.png'), path.join(STORE, 'hero-1920x560.png'));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
} finally {
  made.forEach((f) => { if (fs.existsSync(f)) fs.unlinkSync(f); });
  console.log('harnesses removed');
}
