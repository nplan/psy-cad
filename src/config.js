// =====================================================================================
//  CONFIG — defaults < embedded JSON (#pcbviz-config) < localStorage < URL params
// =====================================================================================
// One look on screen. The five concepts are an exploration, picked with ?concept= or the dev panel.
export const CONCEPTS = [
  {name: 'Dusk', zoom: 0.20},
  {name: 'Ember', zoom: 0.17},
  {name: 'Strata', zoom: 0.19},
  {name: 'Lamp', zoom: 0.30},
  {name: 'Sodium', zoom: 0.16},
]
export const MODES = CONCEPTS.map(c => c.name)
export const LAYER_KEYS = ['top', 'bottom', 'inner', 'silk', 'drill', 'outline', 'pours', 'pads']

export const PALETTES = {
  neon:      {topA: '#ff1744', topB: '#ff2bd6', botA: '#2546ff', botB: '#00e5ff', inA: '#7c3cff', inB: '#00b8a0', pad: '#ff4fd8', via: '#ff8a1f', silk: '#a8dcff', edge: '#19e3ff'},
  synthwave: {topA: '#ff2a6d', topB: '#ff00c8', botA: '#7b2cff', botB: '#05d9e8', inA: '#b000c5', inB: '#3d1bff', pad: '#ffd319', via: '#ff9e00', silk: '#f7c6ff', edge: '#05d9e8'},
  ice:       {topA: '#00d5ff', topB: '#7df9ff', botA: '#2a5cff', botB: '#6f2cff', inA: '#1b3a9a', inB: '#00ffd0', pad: '#ffffff', via: '#ff8a1f', silk: '#cfefff', edge: '#9ff6ff'},
  infrared:  {topA: '#ff1a1a', topB: '#ff5a00', botA: '#a1003f', botB: '#ff0080', inA: '#5a0030', inB: '#ff3d00', pad: '#ffc400', via: '#ffe08a', silk: '#ffb3b3', edge: '#ff4d4d'},
  acid:      {topA: '#2bff88', topB: '#00ffd5', botA: '#ff00a0', botB: '#8a00ff', inA: '#004dff', inB: '#ff00ff', pad: '#eaff00', via: '#ff8a1f', silk: '#d5ffe8', edge: '#00ffd5'},
  gerber:    {topA: '#ffffff', topB: '#d0d8ff', botA: '#5a6cff', botB: '#8aa0ff', inA: '#3a4060', inB: '#5d6a8a', pad: '#ffffff', via: '#ff7a1a', silk: '#bbbbbb', edge: '#ffffff'},
}

export const DEFAULTS = {
  palette: 'neon',
  concept: 1,              // 1-based exploration look (?concept=1..5)
  mode: 1,
  modes: [1, 2, 3, 4, 5],
  modeDuration: 72,
  transition: 2.8,
  autoCycle: false,
  boardCycle: false,
  boardDuration: 180,      // seconds per bundled board
  board: 0,                // index into the board list (or id string)
  zoom: 0,                 // 0 = that concept's own crop
  intensity: 1, trails: 0, bloom: 0.18, glitch: 0, pulseSpeed: 1, separation: 1, flicker: 0, grain: 0.45,
  layers: {top: true, bottom: true, inner: true, silk: true, drill: true, outline: true, pours: true, pads: true},
  textureRes: 3072,        // long side of each layer texture in px (2048 / 3072 / 4096)
  ambientBpm: 84,          // scales the faint drift while nothing is playing (no beat pulse)
  tempoPrior: 120,         // centre of the tempo detector's preference curve
  showHints: true,
}

const LS_KEY = 'pcbviz.v2'
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : undefined }

export function loadConfig() {
  let cfg = structuredClone(DEFAULTS)
  const merge = (src) => { if (!src) return; for (const k in src) { if (k === 'layers') Object.assign(cfg.layers, src.layers); else cfg[k] = src[k] } }
  try { const el = document.getElementById('pcbviz-config'); if (el && el.textContent.trim()) merge(JSON.parse(el.textContent)) } catch (e) { console.warn('bad embedded config', e) }
  const Q = new URLSearchParams(location.search)
  if (Q.get('reset') !== '1') { try { merge(JSON.parse(localStorage.getItem(LS_KEY) || 'null')) } catch (e) {} }
  const map = {palette: 'palette', dur: 'modeDuration', bdur: 'boardDuration', intensity: 'intensity', trails: 'trails', bloom: 'bloom',
    glitch: 'glitch', sep: 'separation', pulse: 'pulseSpeed', flicker: 'flicker', res: 'textureRes', grain: 'grain', abpm: 'ambientBpm', trans: 'transition', zoom: 'zoom'}
  for (const [p, k] of Object.entries(map)) if (Q.has(p)) cfg[k] = p === 'palette' ? Q.get(p) : num(Q.get(p)) ?? cfg[k]
  if (Q.has('concept')) cfg.concept = Math.round(num(Q.get('concept')) || 1)
  if (Q.has('mode')) cfg.mode = num(Q.get('mode')) || 1
  if (Q.has('board')) cfg.board = isNaN(+Q.get('board')) ? Q.get('board') : +Q.get('board')
  if (Q.get('auto') === '0') cfg.autoCycle = false
  if (Q.get('auto') === '1') cfg.autoCycle = true
  if (Q.get('boards') === '0') cfg.boardCycle = false
  if (Q.get('boards') === '1') cfg.boardCycle = true
  if (Q.has('modes')) cfg.modes = Q.get('modes').split(',').map(Number).filter(n => n >= 1 && n <= MODES.length)
  if (Q.has('layers')) { const on = Q.get('layers').split(','); for (const k of LAYER_KEYS) cfg.layers[k] = on.includes(k) }
  if (!PALETTES[cfg.palette]) cfg.palette = 'neon'
  if (!cfg.modes || !cfg.modes.length) cfg.modes = [1, 2, 3, 4, 5]
  cfg.concept = Math.max(1, Math.min(CONCEPTS.length, cfg.concept || 1))
  return cfg
}
export function saveConfig(cfg) { try { localStorage.setItem(LS_KEY, JSON.stringify(cfg)) } catch (e) {} }
export function clearSavedConfig() { try { localStorage.removeItem(LS_KEY) } catch (e) {} }
export const hex3 = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255] }
