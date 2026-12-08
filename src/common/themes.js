// Colour themes for History and the overlay. Each window's CSS reads these
// custom properties, with the default palette repeated as fallbacks in its own
// :root so a window still looks right if this file fails to load.
//
// Only surfaces, borders and the accent change. Win/loss/draw, teammate/enemy
// and danger colours stay fixed in every theme so they keep their meaning.
//
// `--accent-rgb` and `--panel-rgb` are bare "r, g, b" triples so the CSS can
// use them inside rgba() at whatever alpha it needs.
var DejaVuThemes = (function () {
  var THEMES = [
    { id: 'default', name: 'DejaVu', free: true, vars: {
      '--bg': '#17151f', '--surface': '#1e1b28', '--sidebar': '#1b1826', '--input': '#221f2e',
      '--border': '#383349', '--border-soft': '#2a2636', '--row-line': '#241f30', '--row-hover': '#201c2b',
      '--btn': '#2a2540', '--btn-border': '#3b3454', '--btn-hover': '#352e50', '--icon-hover': '#2c2840',
      '--accent-rgb': '255, 196, 77', '--accent-text': '#ffd27a', '--panel-rgb': '12, 13, 20',
      '--panel-border': 'rgba(255, 255, 255, 0.12)', '--title-color': '#f4f4f6', '--text': '#eee' } },
    { id: 'midnight', name: 'Midnight', vars: {
      '--bg': '#10151f', '--surface': '#151c2a', '--sidebar': '#131a26', '--input': '#1a2232',
      '--border': '#2c3a52', '--border-soft': '#1f2a3c', '--row-line': '#1a2333', '--row-hover': '#172030',
      '--btn': '#1d2a42', '--btn-border': '#2f4264', '--btn-hover': '#26375a', '--icon-hover': '#1f2c44',
      '--accent-rgb': '94, 200, 255', '--accent-text': '#8fd8ff', '--panel-rgb': '10, 20, 40',
      '--panel-border': 'rgba(94, 200, 255, 0.35)', '--title-color': '#8fd8ff', '--text': '#eee' } },
    { id: 'crimson', name: 'Crimson', vars: {
      '--bg': '#1c1216', '--surface': '#24171d', '--sidebar': '#201419', '--input': '#2a1a21',
      '--border': '#4a2a3a', '--border-soft': '#331f28', '--row-line': '#2a1920', '--row-hover': '#26171d',
      '--btn': '#331c2c', '--btn-border': '#52304a', '--btn-hover': '#432640', '--icon-hover': '#331c27',
      '--accent-rgb': '255, 120, 150', '--accent-text': '#ff9fb6', '--panel-rgb': '32, 10, 18',
      '--panel-border': 'rgba(255, 120, 150, 0.35)', '--title-color': '#ff9fb6', '--text': '#eee' } },
    { id: 'forest', name: 'Forest', vars: {
      '--bg': '#111915', '--surface': '#16211b', '--sidebar': '#141d18', '--input': '#1a2720',
      '--border': '#2c4236', '--border-soft': '#1f2e26', '--row-line': '#1a271f', '--row-hover': '#17231c',
      '--btn': '#1d3127', '--btn-border': '#2f4d3d', '--btn-hover': '#264033', '--icon-hover': '#1f3229',
      '--accent-rgb': '230, 200, 110', '--accent-text': '#ecd27a', '--panel-rgb': '10, 26, 18',
      '--panel-border': 'rgba(230, 200, 110, 0.35)', '--title-color': '#ecd27a', '--text': '#eee' } },
    { id: 'graphite', name: 'Graphite', vars: {
      '--bg': '#151617', '--surface': '#1c1d1f', '--sidebar': '#18191b', '--input': '#222326',
      '--border': '#3a3c40', '--border-soft': '#2a2b2e', '--row-line': '#222326', '--row-hover': '#1f2022',
      '--btn': '#2a2b2f', '--btn-border': '#42444a', '--btn-hover': '#34363b', '--icon-hover': '#2c2d31',
      '--accent-rgb': '200, 210, 225', '--accent-text': '#dfe6f0', '--panel-rgb': '21, 21, 22',
      '--panel-border': 'rgba(200, 210, 225, 0.30)', '--title-color': '#dfe6f0', '--text': '#eee' } },
    { id: 'ember', name: 'Ember', vars: {
      '--bg': '#1a1510', '--surface': '#221b14', '--sidebar': '#1e1812', '--input': '#2a2118',
      '--border': '#4a3926', '--border-soft': '#33281c', '--row-line': '#2a2118', '--row-hover': '#261e16',
      '--btn': '#3a2b1c', '--btn-border': '#5a4228', '--btn-hover': '#4a3622', '--icon-hover': '#33271a',
      '--accent-rgb': '255, 150, 70', '--accent-text': '#ffb37a', '--panel-rgb': '32, 20, 10',
      '--panel-border': 'rgba(255, 150, 70, 0.35)', '--title-color': '#ffb37a', '--text': '#eee' } },
    // High-contrast set: near-black surfaces, bright borders, vivid accents.
    { id: 'neon', name: 'Neon', vars: {
      '--bg': '#06070b', '--surface': '#0d0f16', '--sidebar': '#090a10', '--input': '#121522',
      '--border': '#1e5566', '--border-soft': '#16323d', '--row-line': '#111a22', '--row-hover': '#0f1f29',
      '--btn': '#0f2a35', '--btn-border': '#1f6f86', '--btn-hover': '#15404f', '--icon-hover': '#12303c',
      '--accent-rgb': '0, 229, 255', '--accent-text': '#5cf2ff', '--panel-rgb': '4, 6, 10',
      '--panel-border': 'rgba(0, 229, 255, 0.6)', '--title-color': '#5cf2ff', '--text': '#ffffff' } },
    { id: 'synthwave', name: 'Synthwave', vars: {
      '--bg': '#120a1c', '--surface': '#1a0f29', '--sidebar': '#150c22', '--input': '#221335',
      '--border': '#6a2a7a', '--border-soft': '#3a1a4d', '--row-line': '#24123a', '--row-hover': '#2a1442',
      '--btn': '#3a1450', '--btn-border': '#a0307f', '--btn-hover': '#4e1a6a', '--icon-hover': '#33124a',
      '--accent-rgb': '255, 64, 180', '--accent-text': '#ff7ccc', '--panel-rgb': '18, 6, 30',
      '--panel-border': 'rgba(255, 64, 180, 0.6)', '--title-color': '#ff7ccc', '--text': '#fff4fb' } },
    { id: 'volt', name: 'Volt', vars: {
      '--bg': '#0b0b08', '--surface': '#12120d', '--sidebar': '#0e0e0a', '--input': '#1a1a12',
      '--border': '#4d4a1a', '--border-soft': '#2a2912', '--row-line': '#181810', '--row-hover': '#1d1c10',
      '--btn': '#2a2810', '--btn-border': '#8a8420', '--btn-hover': '#3a3714', '--icon-hover': '#24230e',
      '--accent-rgb': '255, 230, 0', '--accent-text': '#ffe94d', '--panel-rgb': '8, 8, 6',
      '--panel-border': 'rgba(255, 230, 0, 0.55)', '--title-color': '#ffe94d', '--text': '#ffffff' } },
    { id: 'contrast', name: 'Contrast', vars: {
      '--bg': '#000000', '--surface': '#0a0a0a', '--sidebar': '#050505', '--input': '#111111',
      '--border': '#8a8a8a', '--border-soft': '#555555', '--row-line': '#333333', '--row-hover': '#1a1a1a',
      '--btn': '#1a1a1a', '--btn-border': '#bfbfbf', '--btn-hover': '#2e2e2e', '--icon-hover': '#262626',
      '--accent-rgb': '255, 255, 255', '--accent-text': '#ffffff', '--panel-rgb': '0, 0, 0',
      '--panel-border': 'rgba(255, 255, 255, 0.7)', '--title-color': '#ffffff', '--text': '#ffffff' } }
  ];

  function get(id) {
    for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i];
    return THEMES[0];
  }
  // The theme a window should actually show: the saved choice if it is free or
  // the account has access, otherwise the default.
  function effective(id, hasAccess) {
    var theme = get(id);
    return theme.free || hasAccess ? theme.id : 'default';
  }
  function apply(id) {
    var theme = get(id);
    var style = document.documentElement.style;
    Object.keys(theme.vars).forEach(function (name) { style.setProperty(name, theme.vars[name]); });
    document.documentElement.setAttribute('data-theme', theme.id);
    return theme.id;
  }

  return { list: THEMES, get: get, effective: effective, apply: apply };
})();
