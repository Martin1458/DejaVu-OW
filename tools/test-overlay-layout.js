// The background half of the full/compact overlay: which size the window is
// asked for, what is sent to the overlay, and in which order. Runs the real
// settings.js and overlay-controller.js against a recording stand-in for
// Overwolf and window-utils.js. Also covers erasing backups (backup.js).
//
// Usage: node tools/test-overlay-layout.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');

const store = {};
const sizes = [];
const sent = [];
const files = {};
const ctx = {
  console: { log() {}, warn() {} },
  setTimeout, clearTimeout,
  localStorage: {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  },
  overwolf: {
    windows: { sendMessage: (win, id, content) => sent.push({ id, content: JSON.parse(JSON.stringify(content)) }) },
    io: {
      paths: { documents: 'D:' },
      enums: { eEncoding: { UTF8: 'UTF8' } },
      fileExists: (p, cb) => cb({ success: true, found: p in files }),
      readFileContents: (p, e, cb) => cb({ success: true, content: files[p] }),
      writeFileContents: (p, content, e, uac, cb) => { files[p] = content; cb({ success: true }); }
    }
  },
  DejaVuWindows: {
    ensureSize: (name, w, h, cb) => { sizes.push(w + 'x' + h); cb(true); },
    placeAt() {}, placeBottomRight() {}, setInputPassThrough() {},
    show: (name, cb) => cb && cb({ success: true })
  },
  DejaVuGameModes: { shortLabel: () => '' },
  DejaVuStorage: { getAllPlayers: () => Promise.resolve([]) }
};
ctx.window = ctx;
vm.createContext(ctx);
['common/names.js', 'background/settings.js', 'background/overlay-controller.js', 'background/backup.js'].forEach((f) => vm.runInContext(read(f), ctx));
const overlay = ctx.DejaVuOverlayController;
const settings = ctx.DejaVuSettings;
const lastSize = () => sizes[sizes.length - 1];
const lastPlayers = () => sent.filter((m) => m.id === 'players-update').pop().content;

function meet(name, teammate, gamesBefore) {
  overlay.handlePlayerRecognized({ battlenet_tag: name + '#1', player_name: name, hero_name: 'ANA', is_teammate: teammate },
    gamesBefore ? { encounter_count: gamesBefore } : null, null, null, null, null, null, null, null);
}

// Full is the default, and anything unknown falls back to it.
assert.strictEqual(settings.getOverlayLayout(), 'full');
settings.setOverlayLayout('huge');
assert.strictEqual(settings.getOverlayLayout(), 'full');
store['dejavu.overlay.layout'] = 'nonsense';
assert.strictEqual(settings.getOverlayLayout(), 'full');
delete store['dejavu.overlay.layout'];

overlay.init();
assert.strictEqual(lastSize(), '150x100', 'starts as the badge');
overlay.resetMatch();
assert.strictEqual(lastSize(), '800x950');

// Your team first, and people you've met first on each side.
meet('Zed', true, 0); meet('Abe', false, 0); meet('Yan', false, 4); meet('Bob', true, 0); meet('Wes', true, 1);
assert.deepStrictEqual(lastPlayers().players.map((p) => p.display_name), ['Wes', 'Bob', 'Zed', 'Yan', 'Abe']);
assert.strictEqual(lastPlayers().layout, 'full');

// Switching mid-match resizes the open window and redraws it straight away.
settings.setOverlayLayout('compact');
overlay.refreshLayout();
assert.strictEqual(lastSize(), '480x950');
assert.strictEqual(lastPlayers().layout, 'compact');
assert.strictEqual(lastPlayers().players.length, 5);

// While it is the badge, switching must not open it or change its size.
overlay.toggleCollapsed();
assert.strictEqual(lastSize(), '150x100');
const asked = sizes.length;
settings.setOverlayLayout('full');
overlay.refreshLayout();
assert.strictEqual(sizes.length, asked, 'the badge keeps its size');
overlay.toggleCollapsed();
assert.strictEqual(lastSize(), '800x950');

// Erasing backups empties the ones that exist and creates no new files.
files['D:\\DejaVu-OW\\backups\\backup-1.json'] = JSON.stringify({ format: 'dejavu-ow-backup', players: [{ battlenet_tag: 'A#1' }] });
files['D:\\DejaVu-OW\\backups\\backup-3.json'] = JSON.stringify({ format: 'dejavu-ow-backup', players: [{ battlenet_tag: 'B#2' }] });
store['dejavu.backup.protectedSlot'] = '3';
let erased = null;
ctx.DejaVuBackup.eraseAll((ok) => { erased = ok; });
assert.strictEqual(erased, true);
assert.deepStrictEqual(Object.keys(files).length, 2);
Object.values(files).forEach((text) => assert.strictEqual(JSON.parse(text).players.length, 0));
assert.strictEqual(store['dejavu.backup.protectedSlot'], undefined);
let latest = 'unset';
ctx.DejaVuBackup.findLatest((b) => { latest = b; });
assert.strictEqual(latest, null, 'an erased backup is never offered');

console.log('PASS: layout default and fallback, window sizes, player order, switching mid-match and as the badge, erasing backups.');
