// How a player's name is shown. The game sends names in capitals ("NOVASPARK"),
// while the battle tag keeps the spelling the player chose ("NovaSpark#1234").
// When the two differ only by capitals, the battle tag's spelling is used; a
// name that is really different is shown as it came.
//
// Applied when a name is read, never when it is saved, so stored history,
// backups and exports stay exactly what the game sent.
var DejaVuNames = (function () {
  function base(tag) {
    return String(tag || '').split('#')[0];
  }

  function display(tag, name) {
    var own = base(tag);
    if (!name) return own;
    return own && own.toLowerCase() === String(name).toLowerCase() ? own : String(name);
  }

  // A copy of a `players` row with its display name spelled properly.
  function withName(player) {
    var shown = display(player.battlenet_tag, player.display_name);
    if (shown === player.display_name) return player;
    var copy = {};
    Object.keys(player).forEach(function (key) { copy[key] = player[key]; });
    copy.display_name = shown;
    return copy;
  }

  return { display: display, withName: withName };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = DejaVuNames;
