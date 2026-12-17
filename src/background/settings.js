// User settings (see DEJAVU_OW_PLAN.md §5) — persisted via localStorage, which
// (like IndexedDB) is per-origin and shared across every window of this app,
// so background.js and history.js both see the same value with no message
// passing needed. Reads are cheap/synchronous, so callers should just read
// fresh each time rather than caching — that's what lets a mid-match settings
// change be picked up cleanly at the next match boundary instead of needing
// its own sync mechanism.

var DejaVuSettings = (function () {
  var KEY_DETAIL_LEVEL = 'dejavu.detailLevel';
  // Two levels since 0.5.x. There used to be a "standard" between them: the same
  // rows as Full without your kills and deaths, so it saved no space. Anyone who
  // still has it stored is on Full (see getDetailLevel).
  var VALID_LEVELS = ['basic', 'full'];
  // Measured on a real history (387 matches, 4,361 players, December 2026), as
  // the size of one backup. The live database compresses to a little less.
  var LEVEL_SIZES = { basic: 'about 0.4 MB per 100 matches', full: 'about 0.6 MB per 100 matches' };
  var DEFAULT_LEVEL = 'basic';

  // Independent of detail level (which controls what's *saved*): these control
  // what the in-game overlay actually *shows* out of whatever history exists.
  // Keyed separately (one localStorage key per toggle, matching this file's
  // existing style) rather than one JSON blob, so each is trivial to inspect
  // or reset on its own. All default to true — existing behavior is unchanged
  // until someone opts out.
  var OVERLAY_TOGGLE_KEYS = {
    showLastHero: 'dejavu.overlay.showLastHero',     // last-played-hero icon (Full)
    showLifetimeKD: 'dejavu.overlay.showLifetimeKD', // "You – Them" lifetime kills/deaths line (Full)
    showMatchKD: 'dejavu.overlay.showMatchKD',       // this match's own K/D against them (Full)
    showRecord: 'dejavu.overlay.showRecord',         // W-L record, as teammates and as opponents (Full)
    showRecency: 'dejavu.overlay.showRecency',       // "N matches ago / X days ago" (any tier — uses last_seen + the match counter below)
    showMostPlayedHero: 'dejavu.overlay.showMostPlayedHero', // hero they've picked most often overall, not just last time (Full)
    showNotes: 'dejavu.overlay.showNotes'            // your own notes and tags on them, written in the History window (any tier)
  };

  // Plan §11 ask (2026-09-06): "how many matches ago did I play them" needs
  // *some* running count of matches played, independent of any per-player
  // data — a simple incrementing counter, bumped once per match_start
  // regardless of detail level (so recency works even at Basic tier). Player
  // records snapshot this counter's value at their last sighting; the
  // difference is "N matches ago". See match-session.js's resetMatch/
  // recordEncounter and storage.js's recordEncounter.
  var KEY_TOTAL_MATCHES = 'dejavu.totalMatchesPlayed';

  // Plan §11 ask (2026-09-05): a first-run nudge so the user consciously picks
  // a detail level / overlay setup at least once, rather than silently
  // accumulating history under whatever the default happens to be. This does
  // NOT gate recording — Basic tier still applies immediately by default
  // (explicit user decision, not a privacy hard-stop) — it only gates whether
  // the onboarding popup keeps appearing. Marked complete either by touching
  // any setting below, or by dismissing the popup itself.
  var KEY_SETUP_COMPLETE = 'dejavu.setupComplete';

  // Preview access is deliberately separate from appearance preference.
  // Phase 2 will replace this access source with verified account ownership.
  var KEY_SUPPORTER_PREVIEW = 'dejavu.supporter.preview';
  var KEY_SUPPORTER_ICON = 'dejavu.supporter.usePasik';

  function readSupporterFlag(key) {
    try { return localStorage.getItem(key) === 'true'; }
    catch (e) { return false; }
  }

  function setSupporterFlag(key, value) {
    try { localStorage.setItem(key, String(!!value)); }
    catch (e) { console.warn('[DejaVuSettings] supporter setting write failed', e); }
  }

  function isSupporterPreviewEnabled() { return readSupporterFlag(KEY_SUPPORTER_PREVIEW); }
  function setSupporterPreviewEnabled(value) { setSupporterFlag(KEY_SUPPORTER_PREVIEW, value); }
  function isPasikIconPreferred() { return readSupporterFlag(KEY_SUPPORTER_ICON); }
  function setPasikIconPreferred(value) { setSupporterFlag(KEY_SUPPORTER_ICON, value); }
  function getBadgeIcon() {
    var service = typeof DejaVuSupporter !== 'undefined' ? DejaVuSupporter : null;
    var preview = service && service.previewAllowed() && isSupporterPreviewEnabled();
    var access = service && service.hasAccess();
    return (preview || access) && isPasikIconPreferred() ? 'pasik' : 'default';
  }
  // Colour theme (see src/common/themes.js). The saved choice survives a lapsed
  // subscription; getEffectiveTheme falls back to the default until access is
  // verified again.
  var KEY_THEME = 'dejavu.theme';
  function getTheme() {
    try { return localStorage.getItem(KEY_THEME) || 'default'; }
    catch (e) { return 'default'; }
  }
  function setTheme(id) {
    try { localStorage.setItem(KEY_THEME, String(id)); }
    catch (e) { console.warn('[DejaVuSettings] theme write failed', e); }
  }
  // DejaVu+ overlay open mode (0.5.0). Only takes effect with an active
  // subscription (see overlay-controller.js); free users always get 'start'.
  //   start  - open at match start (the free behaviour)
  //   loaded - start as the badge, open once the lobby's players have loaded
  //   known  - start as the badge, open only if someone met before is in the lobby
  // Builds before the mode existed stored a smartOpen on/off switch; an
  // explicit "off" there carries over as 'start'.
  var KEY_OPEN_MODE = 'dejavu.plus.openMode';
  var KEY_SMART_OPEN_LEGACY = 'dejavu.plus.smartOpen';
  var OPEN_MODES = ['start', 'loaded', 'known'];
  function getOpenMode() {
    try {
      var mode = localStorage.getItem(KEY_OPEN_MODE);
      if (OPEN_MODES.indexOf(mode) !== -1) return mode;
      return localStorage.getItem(KEY_SMART_OPEN_LEGACY) === 'false' ? 'start' : 'known';
    } catch (e) { return 'known'; }
  }
  function setOpenMode(mode) {
    if (OPEN_MODES.indexOf(mode) === -1) return;
    try { localStorage.setItem(KEY_OPEN_MODE, mode); }
    catch (e) { console.warn('[DejaVuSettings] open-mode write failed', e); }
  }
  function getEffectiveTheme() {
    if (typeof DejaVuThemes === 'undefined') return 'default';
    var service = typeof DejaVuSupporter !== 'undefined' ? DejaVuSupporter : null;
    return DejaVuThemes.effective(getTheme(), !!(service && service.hasAccess()));
  }
  function getDetailLevel() {
    var value = null;
    try {
      value = localStorage.getItem(KEY_DETAIL_LEVEL);
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage read failed', e);
    }
    if (value === 'standard') return 'full';
    return VALID_LEVELS.indexOf(value) !== -1 ? value : DEFAULT_LEVEL;
  }

  function setDetailLevel(level) {
    if (VALID_LEVELS.indexOf(level) === -1) {
      console.warn('[DejaVuSettings] ignoring invalid detail level', level);
      return;
    }
    try {
      localStorage.setItem(KEY_DETAIL_LEVEL, level);
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage write failed', e);
    }
    markSetupComplete();
  }

  function getOverlayToggle(key) {
    if (!OVERLAY_TOGGLE_KEYS.hasOwnProperty(key)) return true;
    try {
      var value = localStorage.getItem(OVERLAY_TOGGLE_KEYS[key]);
      return value === null ? true : value === 'true';
    } catch (e) {
      return true;
    }
  }

  function setOverlayToggle(key, enabled) {
    if (!OVERLAY_TOGGLE_KEYS.hasOwnProperty(key)) {
      console.warn('[DejaVuSettings] ignoring unknown overlay toggle', key);
      return;
    }
    try {
      localStorage.setItem(OVERLAY_TOGGLE_KEYS[key], enabled ? 'true' : 'false');
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage write failed', e);
    }
    markSetupComplete();
  }

  // How the open overlay is laid out:
  //   full    - the table: everyone you've met plus the whole enemy team, with
  //             new teammates in one line under it (the default)
  //   compact - only people you've met, and everyone else in two short lines
  var KEY_OVERLAY_LAYOUT = 'dejavu.overlay.layout';
  var OVERLAY_LAYOUTS = ['full', 'compact'];

  function getOverlayLayout() {
    try {
      var value = localStorage.getItem(KEY_OVERLAY_LAYOUT);
      return OVERLAY_LAYOUTS.indexOf(value) !== -1 ? value : 'full';
    } catch (e) {
      return 'full';
    }
  }

  function setOverlayLayout(layout) {
    if (OVERLAY_LAYOUTS.indexOf(layout) === -1) return;
    try {
      localStorage.setItem(KEY_OVERLAY_LAYOUT, layout);
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage write failed', e);
    }
  }

  // Game modes left out of stats (see common/game-modes.js). One JSON array
  // rather than a key per mode, since the mode list comes from game-modes.js
  // and may grow. Empty by default — every mode counts until unticked.
  var KEY_EXCLUDED_MODES = 'dejavu.modes.excluded';

  function getExcludedModes() {
    try {
      var value = JSON.parse(localStorage.getItem(KEY_EXCLUDED_MODES));
      return Array.isArray(value) ? value : [];
    } catch (e) {
      return [];
    }
  }

  function setModeCounted(key, counted) {
    var excluded = getExcludedModes().filter(function (k) { return k !== key; });
    if (!counted) excluded.push(key);
    try {
      localStorage.setItem(KEY_EXCLUDED_MODES, JSON.stringify(excluded));
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage write failed', e);
    }
    markSetupComplete();
  }

  function getTotalMatchesPlayed() {
    try {
      var value = parseInt(localStorage.getItem(KEY_TOTAL_MATCHES), 10);
      return isNaN(value) ? 0 : value;
    } catch (e) {
      return 0;
    }
  }

  // Called once per match_start; returns the new total so the caller doesn't
  // need a separate read-after-write.
  function incrementTotalMatchesPlayed() {
    var next = getTotalMatchesPlayed() + 1;
    try {
      localStorage.setItem(KEY_TOTAL_MATCHES, String(next));
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage write failed', e);
    }
    return next;
  }

  // Whether the overlay takes the mouse in game. Off by default: an
  // interactive window swallows any click that lands on it, and the collapsed
  // badge cannot shrink below Overwolf's 100px minimum window height, so a
  // locked overlay is the safe resting state and dragging is something the user
  // switches on when they want to move it.
  var KEY_OVERLAY_MOVABLE = 'dejavu.overlayMovable';

  function isOverlayMovable() {
    try {
      return localStorage.getItem(KEY_OVERLAY_MOVABLE) === 'true';
    } catch (e) {
      return false;
    }
  }

  function setOverlayMovable(movable) {
    try {
      localStorage.setItem(KEY_OVERLAY_MOVABLE, movable ? 'true' : 'false');
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage write failed', e);
    }
  }

  // Where the user has dragged the overlay, per mode — the table and the
  // badge are different shapes in different places, so a position that suits
  // one is wrong for the other. Absent until the window is actually dragged,
  // which is what lets overlay-controller.js fall back to its defaults rather
  // than having to seed a position up front.
  var OVERLAY_POSITION_KEYS = {
    expanded: 'dejavu.overlayPosition.expanded',
    collapsed: 'dejavu.overlayPosition.collapsed'
  };

  // Returns { left, top } in logical pixels, or null when never dragged.
  function getOverlayPosition(mode) {
    var key = OVERLAY_POSITION_KEYS[mode];
    if (!key) return null;
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      // A stored value that isn't two finite numbers would place the window
      // somewhere unrecoverable, so treat anything unexpected as unset.
      if (!parsed || !isFinite(parsed.left) || !isFinite(parsed.top)) return null;
      return { left: parsed.left, top: parsed.top };
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage read failed', e);
      return null;
    }
  }

  function setOverlayPosition(mode, left, top) {
    var key = OVERLAY_POSITION_KEYS[mode];
    if (!key || !isFinite(left) || !isFinite(top)) return;
    try {
      localStorage.setItem(key, JSON.stringify({ left: Math.round(left), top: Math.round(top) }));
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage write failed', e);
    }
  }

  function clearOverlayPositions() {
    try {
      localStorage.removeItem(OVERLAY_POSITION_KEYS.expanded);
      localStorage.removeItem(OVERLAY_POSITION_KEYS.collapsed);
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage write failed', e);
    }
  }

  function isSetupComplete() {
    try {
      return localStorage.getItem(KEY_SETUP_COMPLETE) === 'true';
    } catch (e) {
      return false;
    }
  }

  function markSetupComplete() {
    try {
      localStorage.setItem(KEY_SETUP_COMPLETE, 'true');
    } catch (e) {
      console.warn('[DejaVuSettings] localStorage write failed', e);
    }
  }

  return {
    isSupporterPreviewEnabled: isSupporterPreviewEnabled,
    setSupporterPreviewEnabled: setSupporterPreviewEnabled,
    isPasikIconPreferred: isPasikIconPreferred,
    setPasikIconPreferred: setPasikIconPreferred,
    getBadgeIcon: getBadgeIcon,
    KEY_THEME: KEY_THEME,
    getTheme: getTheme,
    setTheme: setTheme,
    getEffectiveTheme: getEffectiveTheme,
    getOpenMode: getOpenMode,
    setOpenMode: setOpenMode,
    VALID_LEVELS: VALID_LEVELS,
    LEVEL_SIZES: LEVEL_SIZES,
    OVERLAY_TOGGLE_KEYS: Object.keys(OVERLAY_TOGGLE_KEYS),
    getExcludedModes: getExcludedModes,
    setModeCounted: setModeCounted,
    getDetailLevel: getDetailLevel,
    setDetailLevel: setDetailLevel,
    getOverlayToggle: getOverlayToggle,
    setOverlayToggle: setOverlayToggle,
    getOverlayLayout: getOverlayLayout,
    setOverlayLayout: setOverlayLayout,
    getTotalMatchesPlayed: getTotalMatchesPlayed,
    incrementTotalMatchesPlayed: incrementTotalMatchesPlayed,
    isOverlayMovable: isOverlayMovable,
    setOverlayMovable: setOverlayMovable,
    getOverlayPosition: getOverlayPosition,
    setOverlayPosition: setOverlayPosition,
    clearOverlayPositions: clearOverlayPositions,
    isSetupComplete: isSetupComplete,
    markSetupComplete: markSetupComplete
  };
})();
