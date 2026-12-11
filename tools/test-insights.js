// Tests for src/common/insights.js (History Sessions/Matches logic, 0.5.0).
// Usage: node tools/test-insights.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ctx = { console };
vm.createContext(ctx);
for (const file of ['src/common/game-modes.js', 'src/common/insights.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ctx, { filename: file });
}
const I = vm.runInContext('DejaVuInsights', ctx);

let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) console.log('ok   ' + name);
  else { failed++; console.log('FAIL ' + name + '\n     expected ' + e + '\n     got      ' + a); }
}

const MIN = 60 * 1000, HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 8, 20, 0); // 20:00 UTC
let n = 0;
function enc(start, opts = {}) {
  return Object.assign({ encounter_id: 'e' + (++n), timestamp: start, result: 'victory', game_type: 'UNRANKED' }, opts);
}

// --- session gaps ---
{
  const a = enc(T0, { ended_at: T0 + 10 * MIN });
  const b = enc(T0 + 10 * MIN + 59 * MIN);            // 59 min after a ended: same session
  const c = enc(b.timestamp + 15 * MIN + 61 * MIN);   // no ended_at on b: assumed 15 min, then 61 min gap: new
  const s = I.buildSessions([c, a, b]);
  check('gap <= 1h keeps one session; missing ended_at assumes 15 min', s.map(x => x.matches.length), [2, 1]);
}
{
  // Across midnight: 23:40 and 00:20 belong to one session.
  const late = Date.UTC(2026, 11, 8, 23, 40);
  const a = enc(late, { ended_at: late + 12 * MIN });
  const b = enc(late + 40 * MIN);
  check('session spans midnight', I.buildSessions([a, b]).length, 1);
}

// --- mode groups and exclusions ---
{
  check('mode groups', [
    I.modeGroup({ game_type: 'RANKED' }), I.modeGroup({ game_type: 'UNRANKED' }),
    I.modeGroup({ game_type: 'ARCADE' }), I.modeGroup({ game_mode: '029' }), I.modeGroup({})
  ], ['competitive', 'quickplay', 'other', 'other', 'other']);
  const rows = [enc(T0, { game_type: 'DEATHMATCH' }), enc(T0 + MIN, { game_type: 'RANKED' }), enc(T0 + 2 * MIN, { game_type: null })];
  check('excluded modes hidden, unknown kept', I.visible(rows, ['deathmatch']).map(r => r.game_type || 'none'), ['RANKED', 'none']);
}

// --- mode switch never moves session boundaries ---
{
  const a = enc(T0, { game_type: 'RANKED', ended_at: T0 + 10 * MIN });
  const b = enc(T0 + 50 * MIN, { game_type: 'UNRANKED', ended_at: T0 + 60 * MIN });
  const c = enc(T0 + 100 * MIN, { game_type: 'RANKED' }); // within 1h of b's end, more than 1h after a's
  const now = T0 + 10 * HOUR;
  const all = I.sessionsFor([a, b, c], {}, { group: 'all', now });
  const comp = I.sessionsFor([a, b, c], {}, { group: 'competitive', now });
  check('all: one session of 3', all.map(s => s.stats.matches), [3]);
  check('competitive: same session, 2 counted', comp.map(s => [s.id, s.stats.matches]), [[all[0].id, 2]]);
  check('session with no matching matches is dropped', I.sessionsFor([b], {}, { group: 'competitive', now }).length, 0);
  check('range filter drops old sessions', I.sessionsFor([a], {}, { rangeDays: 7, now: T0 + 8 * 24 * HOUR }).length, 0);
  check('current flag', I.sessionsFor([a], {}, { now: T0 + 30 * MIN })[0].current, true);
}

// --- stats and teammates ---
{
  const m1 = enc(T0, { result: 'victory', self_hero_picks: { REINHARDT: 1, SIGMA: 1 }, self_kills: 5, self_deaths: 2 });
  const m2 = enc(T0 + 20 * MIN, { result: 'defeat', self_hero: 'REINHARDT', self_kills: 3, self_deaths: 4 });
  const m3 = enc(T0 + 40 * MIN, { result: 'victory' });
  const parts = I.indexParticipants([
    { encounter_id: m1.encounter_id, battlenet_tag: 'A#1', was_teammate: true },
    { encounter_id: m2.encounter_id, battlenet_tag: 'A#1', was_teammate: true },
    { encounter_id: m3.encounter_id, battlenet_tag: 'A#1', was_teammate: true },
    { encounter_id: m1.encounter_id, battlenet_tag: 'B#2', was_teammate: true },
    { encounter_id: m2.encounter_id, battlenet_tag: 'B#2', was_teammate: true },
    { encounter_id: m3.encounter_id, battlenet_tag: 'C#3', was_teammate: true },  // only once: not listed
    { encounter_id: m1.encounter_id, battlenet_tag: 'D#4', was_teammate: false }  // enemy: not a teammate
  ]);
  const st = I.sessionStats([m1, m2, m3], parts);
  check('tally', [st.matches, st.wins, st.losses, Math.round(st.winRate * 100)], [3, 2, 1, 67]);
  check('own heroes counted per match', st.heroes, [{ hero: 'REINHARDT', matches: 2 }, { hero: 'SIGMA', matches: 1 }]);
  check('own K/D summed where recorded', [st.kills, st.deaths], [8, 6]);
  check('distinct players', st.players, 4);
  check('best teammates need 2+ matches', st.bestTeammates.map(r => [r.tag, r.matches]), [['A#1', 3], ['B#2', 2]]);
  check('no worst teammate below 50%', st.worstTeammates.length, 0);
  check('K/D null when never recorded', I.sessionStats([m3], parts).kills, null);
}

// --- match filters ---
{
  const x = enc(T0, { result: 'victory', game_type: 'RANKED' });
  const y = enc(T0 + HOUR, { result: 'defeat', game_type: 'UNRANKED' });
  const z = enc(T0 + 2 * HOUR, { result: null, game_type: 'UNRANKED' });
  const parts = I.indexParticipants([
    { encounter_id: x.encounter_id, battlenet_tag: 'Turner#21235' },
    { encounter_id: y.encounter_id, battlenet_tag: 'Narke#21397' }
  ]);
  const players = { 'Narke#21397': { display_name: 'Narke', name_history: [{ name: 'OldNarke', timestamp: 1 }] } };
  const ids = f => I.filterMatches([x, y, z], parts, players, f).map(e => e.encounter_id);
  check('newest first, no filter', ids({}), [z.encounter_id, y.encounter_id, x.encounter_id]);
  check('group filter', ids({ group: 'quickplay' }), [z.encounter_id, y.encounter_id]);
  check('result filter', ids({ result: 'defeat' }), [y.encounter_id]);
  check('no-result filter', ids({ result: 'none' }), [z.encounter_id]);
  check('date range', ids({ from: T0 + 30 * MIN, to: T0 + 90 * MIN }), [y.encounter_id]);
  check('player search by tag', ids({ playerQuery: 'turner' }), [x.encounter_id]);
  check('player search by old name', ids({ playerQuery: 'oldnar' }), [y.encounter_id]);
}

// --- role stats (DejaVu+) ---
{
  const r1 = enc(T0, { result: 'victory', self_role: 'TANK', self_hero: 'REINHARDT', self_hero_picks: { REINHARDT: 1, SIGMA: 1 }, self_kills: 10, self_deaths: 4 });
  const r2 = enc(T0 + HOUR, { result: 'defeat', self_role: 'TANK', self_hero: 'REINHARDT', self_kills: 5, self_deaths: 6 });
  const r3 = enc(T0 + 2 * HOUR, { result: 'victory', self_role: 'SUPPORT', self_hero: 'JUNO' });
  const r4 = enc(T0 + 3 * HOUR, { result: 'victory' });
  const rs = I.roleStats([r1, r2, r3, r4]);
  const by = {}; rs.roles.forEach(r => { by[r.role] = r; });
  check('roles in fixed order', rs.roles.map(r => r.role), ['TANK', 'DAMAGE', 'SUPPORT']);
  check('matches without a role counted apart', rs.unrecorded, 1);
  check('tank record', [by.TANK.matches, by.TANK.wins, by.TANK.losses, by.TANK.winRate], [2, 1, 1, 0.5]);
  check('tank K/D summed', [by.TANK.kills, by.TANK.deaths], [15, 10]);
  check('tank heroes from picks', by.TANK.heroes, [{ hero: 'REINHARDT', matches: 2 }, { hero: 'SIGMA', matches: 1 }]);
  check('support without K/D is null', by.SUPPORT.kills, null);
  check('empty role', [by.DAMAGE.matches, by.DAMAGE.winRate], [0, null]);
}

console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
process.exit(failed ? 1 : 0);
