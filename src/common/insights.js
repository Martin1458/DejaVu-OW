// Insights (0.5.0): pure helpers behind History's Sessions and Matches tabs.
// No storage or DOM access here: callers pass in the rows from
// DejaVuStorage.getMatchData(), so tools/test-insights.js can run it in Node.
//
// Depends on DejaVuGameModes (common/game-modes.js) for classify/isCounted.

var DejaVuInsights = (function () {
  var HOUR = 60 * 60 * 1000;
  var SESSION_GAP_MS = HOUR;
  // Matches recorded before 0.5.0 have no ended_at; assume this long a match
  // when measuring the gap after one.
  var ASSUMED_MATCH_MS = 15 * 60 * 1000;
  var TEAMMATE_MIN_MATCHES = 2;

  // The History mode switch: All / Quick Play / Competitive / Other.
  var GROUPS = ['all', 'quickplay', 'competitive', 'other'];
  var GROUP_LABELS = { all: 'All', quickplay: 'Quick Play', competitive: 'Competitive', other: 'Other' };

  function modeGroup(enc) {
    var key = DejaVuGameModes.classify(enc);
    if (key === 'competitive' || key === 'quickplay') return key;
    return 'other';
  }

  function inGroup(enc, group) {
    return !group || group === 'all' || modeGroup(enc) === group;
  }

  // A lobby that never became a match: no result, and either nobody was ever
  // seen in it or it was over within two minutes. Saved all the same, but shown
  // as matches they only padded the numbers ("16 matches, 6–2").
  var ABANDONED_MS = 2 * 60 * 1000;
  function isAbandoned(enc, participantsByEnc) {
    if (enc.result) return false;
    if (participantsByEnc && !(participantsByEnc[enc.encounter_id] || []).length) return true;
    return !!enc.ended_at && enc.ended_at - enc.timestamp < ABANDONED_MS;
  }

  // What Sessions, Matches and Stats work from. Modes excluded in Settings are
  // left out entirely, and so are abandoned lobbies.
  function visible(encounters, excluded, participantsByEnc) {
    return encounters.filter(function (enc) {
      return enc && enc.timestamp && DejaVuGameModes.isCounted(enc, excluded || []) && !isAbandoned(enc, participantsByEnc);
    });
  }

  function endOf(enc) {
    return enc.ended_at || enc.timestamp + ASSUMED_MATCH_MS;
  }

  // Splits matches into play sessions by time alone, so the mode switch never
  // moves a session boundary: it only changes which matches inside each
  // session are counted (see sessionsFor).
  function buildSessions(encounters) {
    var sorted = encounters.slice().sort(function (a, b) { return a.timestamp - b.timestamp; });
    var sessions = [];
    var current = null;
    sorted.forEach(function (enc) {
      if (!current || enc.timestamp - current.end > SESSION_GAP_MS) {
        current = { id: 's' + enc.timestamp, start: enc.timestamp, end: endOf(enc), matches: [] };
        sessions.push(current);
      }
      current.matches.push(enc);
      current.end = Math.max(current.end, endOf(enc));
    });
    return sessions;
  }

  function indexParticipants(participants) {
    var byEnc = {};
    (participants || []).forEach(function (p) {
      if (!p || !p.encounter_id) return;
      (byEnc[p.encounter_id] = byEnc[p.encounter_id] || []).push(p);
    });
    return byEnc;
  }

  function tally(matches) {
    var t = { matches: matches.length, wins: 0, losses: 0, draws: 0, unknown: 0 };
    matches.forEach(function (enc) {
      if (enc.result === 'victory') t.wins++;
      else if (enc.result === 'defeat') t.losses++;
      else if (enc.result === 'draw') t.draws++;
      else t.unknown++;
    });
    var decided = t.wins + t.losses + t.draws;
    t.winRate = decided ? t.wins / decided : null;
    return t;
  }

  // Teammates you played at least TEAMMATE_MIN_MATCHES matches with in these
  // matches, with your record together. Sorted best first by win rate, then by
  // matches together.
  function teammates(matches, participantsByEnc) {
    var byTag = {};
    matches.forEach(function (enc) {
      (participantsByEnc[enc.encounter_id] || []).forEach(function (p) {
        if (p.was_teammate !== true) return;
        var row = byTag[p.battlenet_tag] = byTag[p.battlenet_tag] ||
          { tag: p.battlenet_tag, matches: 0, wins: 0, losses: 0, draws: 0 };
        row.matches++;
        if (enc.result === 'victory') row.wins++;
        else if (enc.result === 'defeat') row.losses++;
        else if (enc.result === 'draw') row.draws++;
      });
    });
    var rows = Object.keys(byTag).map(function (tag) { return byTag[tag]; })
      .filter(function (r) { return r.matches >= TEAMMATE_MIN_MATCHES; });
    rows.forEach(function (r) {
      var decided = r.wins + r.losses + r.draws;
      r.winRate = decided ? r.wins / decided : null;
    });
    rows.sort(function (a, b) {
      return ((b.winRate || 0) - (a.winRate || 0)) || (b.matches - a.matches);
    });
    return rows;
  }

  // Win rate, K/D and top heroes per role (DejaVu+). Only matches with
  // self_role count (recorded from 0.5.0); `unrecorded` says how many didn't.
  var ROLES = ['TANK', 'DAMAGE', 'SUPPORT'];
  function roleStats(matches) {
    var byRole = {};
    ROLES.forEach(function (r) { byRole[r] = []; });
    var unrecorded = 0;
    matches.forEach(function (enc) {
      if (byRole[enc.self_role]) byRole[enc.self_role].push(enc); else unrecorded++;
    });
    return {
      unrecorded: unrecorded,
      roles: ROLES.map(function (role) {
        var list = byRole[role];
        var t = tally(list);
        var kills = 0, deaths = 0, kdKnown = false, heroes = {};
        list.forEach(function (enc) {
          if (typeof enc.self_kills === 'number' || typeof enc.self_deaths === 'number') {
            kdKnown = true;
            kills += enc.self_kills || 0;
            deaths += enc.self_deaths || 0;
          }
          var picks = enc.self_hero_picks || {};
          if (!Object.keys(picks).length && enc.self_hero) { picks = {}; picks[enc.self_hero] = 1; }
          Object.keys(picks).forEach(function (h) { heroes[h] = (heroes[h] || 0) + 1; });
        });
        t.role = role;
        t.kills = kdKnown ? kills : null;
        t.deaths = kdKnown ? deaths : null;
        t.heroes = Object.keys(heroes).map(function (h) { return { hero: h, matches: heroes[h] }; })
          .sort(function (x, y) { return y.matches - x.matches; });
        return t;
      })
    };
  }

  // ---- groups (DejaVu+) ----
  // Overwolf doesn't say who is in your party, so groups are inferred: a
  // teammate who is on your team again in your next match (same session)
  // queued with you for both. Quick Play can keep a whole lobby together
  // between matches; when 2+ players from the other side also carry over, the
  // pair is skipped. A group that played only one match together goes unseen.
  var CARRIED_LOBBY_MIN = 2;
  var GROUP_SIZES = [
    { id: 'solo', label: 'Solo', min: 0, max: 0 },
    { id: 'duo', label: 'Duo', min: 1, max: 1 },
    { id: 'trio', label: 'Trio', min: 2, max: 2 },
    { id: 'stack', label: '4–5 stack', min: 3, max: 99 }
  ];

  // encounter_id -> array of tags you queued with in that match
  function detectGroups(encounters, participantsByEnc) {
    var sorted = encounters.slice().sort(function (a, b) { return a.timestamp - b.timestamp; });
    var groups = {};
    function add(encId, tag) {
      var g = groups[encId] = groups[encId] || [];
      if (g.indexOf(tag) === -1) g.push(tag);
    }
    for (var i = 1; i < sorted.length; i++) {
      var a = sorted[i - 1], b = sorted[i];
      if (b.timestamp - endOf(a) > SESSION_GAP_MS) continue;
      var before = {};
      (participantsByEnc[a.encounter_id] || []).forEach(function (p) { before[p.battlenet_tag] = p; });
      var mates = [], others = 0;
      (participantsByEnc[b.encounter_id] || []).forEach(function (p) {
        var q = before[p.battlenet_tag];
        if (!q) return;
        if (p.was_teammate === true && q.was_teammate === true) mates.push(p.battlenet_tag);
        else others++;
      });
      if (others >= CARRIED_LOBBY_MIN) continue;
      mates.forEach(function (tag) { add(a.encounter_id, tag); add(b.encounter_id, tag); });
    }
    return groups;
  }

  // Record by group size, plus every friend group ("party"): the exact set
  // of people you queued with. You + CarryPotter and you + CarryPotter +
  // WhirlWind are different parties, so each match counts for exactly one.
  // Parties need TEAMMATE_MIN_MATCHES games and are sorted by games played,
  // so whatever you play most comes first, whatever its size.
  function groupStats(matches, groupsByEnc) {
    var bySize = {}, parties = {};
    GROUP_SIZES.forEach(function (g) { bySize[g.id] = []; });
    matches.forEach(function (enc) {
      var mates = (groupsByEnc[enc.encounter_id] || []).slice().sort();
      var size = GROUP_SIZES.filter(function (g) { return mates.length >= g.min && mates.length <= g.max; })[0];
      bySize[size.id].push(enc);
      if (!mates.length) return;
      var key = mates.join('|');
      (parties[key] = parties[key] || { members: mates, list: [] }).list.push(enc);
    });
    return {
      sizes: GROUP_SIZES.map(function (g) {
        var t = tally(bySize[g.id]);
        t.id = g.id; t.label = g.label;
        return t;
      }),
      parties: Object.keys(parties).map(function (key) {
        var p = parties[key];
        var t = tally(p.list);
        t.key = key;
        t.members = p.members;
        t.list = p.list.slice().sort(function (a, b) { return b.timestamp - a.timestamp; });
        return t;
      }).filter(function (p) { return p.matches >= TEAMMATE_MIN_MATCHES; })
        .sort(function (x, y) {
          return (y.matches - x.matches) || ((y.winRate || 0) - (x.winRate || 0)) || (x.members.length - y.members.length);
        })
    };
  }

  // Stats for one session's matches: record, your heroes and K/D (from 0.5.0
  // matches only), distinct players seen, and best/worst teammates.
  function sessionStats(matches, participantsByEnc) {
    var t = tally(matches);
    var heroes = {};
    var kills = 0, deaths = 0, kdKnown = false;
    var people = {};
    matches.forEach(function (enc) {
      var picks = enc.self_hero_picks || (enc.self_hero ? (function () { var o = {}; o[enc.self_hero] = 1; return o; })() : null);
      if (picks) Object.keys(picks).forEach(function (h) { heroes[h] = (heroes[h] || 0) + 1; });
      if (typeof enc.self_kills === 'number' || typeof enc.self_deaths === 'number') {
        kdKnown = true;
        kills += enc.self_kills || 0;
        deaths += enc.self_deaths || 0;
      }
      (participantsByEnc[enc.encounter_id] || []).forEach(function (p) { people[p.battlenet_tag] = true; });
    });
    var heroList = Object.keys(heroes).map(function (h) { return { hero: h, matches: heroes[h] }; })
      .sort(function (a, b) { return b.matches - a.matches; });
    var mates = teammates(matches, participantsByEnc);
    return {
      matches: t.matches, wins: t.wins, losses: t.losses, draws: t.draws, unknown: t.unknown,
      winRate: t.winRate,
      heroes: heroList,
      kills: kdKnown ? kills : null,
      deaths: kdKnown ? deaths : null,
      players: Object.keys(people).length,
      bestTeammates: mates.filter(function (r) { return r.winRate !== null && r.winRate >= 0.5; }).slice(0, 5),
      worstTeammates: mates.filter(function (r) { return r.winRate !== null && r.winRate < 0.5; })
        .sort(function (a, b) { return (a.winRate - b.winRate) || (b.matches - a.matches); }).slice(0, 5)
    };
  }

  // Sessions under the current mode switch and range, newest first. A session
  // with no matches in the selected group is dropped; one with some keeps its
  // full time span but only counts the matching matches.
  function sessionsFor(encounters, participantsByEnc, opts) {
    opts = opts || {};
    var now = opts.now || Date.now();
    var from = opts.rangeDays ? now - opts.rangeDays * 24 * HOUR : 0;
    return buildSessions(encounters).map(function (session) {
      var matches = session.matches.filter(function (enc) { return inGroup(enc, opts.group); });
      if (!matches.length || session.end < from) return null;
      return {
        id: session.id, start: session.start, end: session.end,
        current: now - session.end < SESSION_GAP_MS,
        matches: matches.slice().sort(function (a, b) { return b.timestamp - a.timestamp; }),
        stats: sessionStats(matches, participantsByEnc)
      };
    }).filter(Boolean).reverse();
  }

  // Matches tab filter. `players` maps battlenet_tag -> player row, for
  // searching display names and name history as well as tags.
  function filterMatches(encounters, participantsByEnc, players, f) {
    f = f || {};
    var query = (f.playerQuery || '').trim().toLowerCase();
    function playerMatches(tag) {
      if (tag.toLowerCase().indexOf(query) !== -1) return true;
      var p = players && players[tag];
      if (!p) return false;
      if ((p.display_name || '').toLowerCase().indexOf(query) !== -1) return true;
      return (p.name_history || []).some(function (n) {
        return String(n && n.name || n).toLowerCase().indexOf(query) !== -1;
      });
    }
    return encounters.filter(function (enc) {
      if (!inGroup(enc, f.group)) return false;
      if (f.result && f.result !== 'all') {
        if (f.result === 'none' ? !!enc.result : enc.result !== f.result) return false;
      }
      if (f.from && enc.timestamp < f.from) return false;
      if (f.to && enc.timestamp >= f.to) return false;
      if (query) {
        var parts = participantsByEnc[enc.encounter_id] || [];
        if (!parts.some(function (p) { return playerMatches(p.battlenet_tag); })) return false;
      }
      return true;
    }).sort(function (a, b) { return b.timestamp - a.timestamp; });
  }

  return {
    SESSION_GAP_MS: SESSION_GAP_MS,
    TEAMMATE_MIN_MATCHES: TEAMMATE_MIN_MATCHES,
    GROUPS: GROUPS,
    groupLabel: function (g) { return GROUP_LABELS[g] || ''; },
    modeGroup: modeGroup,
    inGroup: inGroup,
    visible: visible,
    isAbandoned: isAbandoned,
    buildSessions: buildSessions,
    indexParticipants: indexParticipants,
    tally: tally,
    ROLES: ROLES,
    roleStats: roleStats,
    GROUP_SIZES: GROUP_SIZES,
    detectGroups: detectGroups,
    groupStats: groupStats,
    teammates: teammates,
    sessionStats: sessionStats,
    sessionsFor: sessionsFor,
    filterMatches: filterMatches
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = DejaVuInsights;
