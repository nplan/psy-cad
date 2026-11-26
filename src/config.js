// =====================================================================================
//  CONFIG & PRESETS — defaults < embedded JSON (#pcbviz-config) < localStorage < URL
//  Original PR #2 palettes only. Presets JSON stays backward-compatible with v2.
// =====================================================================================
export const LAYER_KEYS = ['top', 'bottom', 'inner', 'silk', 'drill', 'outline', 'pours', 'pads']

export const PALETTES = {
  neon:      {topA: '#ff1744', topB: '#ff2bd6', botA: '#2546ff', botB: '#00e5ff', inA: '#7c3cff', inB: '#00b8a0', pad: '#ff4fd8', via: '#ff8a1f', silk: '#a8dcff', edge: '#19e3ff'},
  synthwave: {topA: '#ff2a6d', topB: '#ff00c8', botA: '#7b2cff', botB: '#05d9e8', inA: '#b000c5', inB: '#3d1bff', pad: '#ffd319', via: '#ff9e00', silk: '#f7c6ff', edge: '#05d9e8'},
  ice:       {topA: '#00d5ff', topB: '#7df9ff', botA: '#2a5cff', botB: '#6f2cff', inA: '#1b3a9a', inB: '#00ffd0', pad: '#ffffff', via: '#ff8a1f', silk: '#cfefff', edge: '#9ff6ff'},
  infrared:  {topA: '#ff1a1a', topB: '#ff5a00', botA: '#a1003f', botB: '#ff0080', inA: '#5a0030', inB: '#ff3d00', pad: '#ffc400', via: '#ffe08a', silk: '#ffb3b3', edge: '#ff4d4d'},
  acid:      {topA: '#2bff88', topB: '#00ffd5', botA: '#ff00a0', botB: '#8a00ff', inA: '#004dff', inB: '#ff00ff', pad: '#eaff00', via: '#ff8a1f', silk: '#d5ffe8', edge: '#00ffd5'},
  gerber:    {topA: '#ffffff', topB: '#d0d8ff', botA: '#5a6cff', botB: '#8aa0ff', inA: '#3a4060', inB: '#5d6a8a', pad: '#ffffff', via: '#ff7a1a', silk: '#bbbbbb', edge: '#ffffff'},
}

export const PALETTE_LIST = [
  {id: 'neon',      name: 'Neon'},
  {id: 'synthwave', name: 'Synthwave'},
  {id: 'ice',       name: 'Ice'},
  {id: 'infrared',  name: 'Infrared'},
  {id: 'acid',      name: 'Acid'},
  {id: 'gerber',    name: 'Gerber'},
]

// Three v3 infinite fly-through worlds at top, followed by classic v2 2D CAD types
export const CAD_TYPES = [
  {id: 'pcb3d',      name: 'PCB',            icon: 'pcb3d',     world3d: true},
  {id: 'cern',       name: 'CERN Detector',  icon: 'cern',      world3d: true},
  {id: 'tables',     name: 'Tables',         icon: 'tables',    world3d: true},
  {id: 'pcb',        name: 'PCB (2D)',       icon: 'pcb',       world3d: false},
  {id: 'schematic',  name: 'PCB schematic',  icon: 'schematic', world3d: false},
  {id: 'chip',       name: 'Chip layout',    icon: 'chip',      world3d: false},
  {id: 'mechanical', name: 'Mechanical',     icon: 'mech',      world3d: false},
  {id: 'floorplan',  name: 'Floor plan',     icon: 'plan',      world3d: false},
  {id: 'topo',       name: 'Topo map',       icon: 'topo',      world3d: false},
  {id: 'csv',        name: 'Data CSV',       icon: 'csv',       world3d: false},
]

export const is3DType = typeId => {
  const c = CAD_TYPES.find(t => t.id === typeId)
  return !!(c && c.world3d)
}

export const KNOB_GROUPS = [
  {
    id: 'fly',
    title: 'Fly-Through (3D)',
    knobs: [
      {key: 'flySpeed',     label: 'Flight speed',   min: 0.0,  max: 3.0,  step: 0.05, def: 0.78},
      {key: 'flySpacing',   label: 'Layer spacing',  min: 0.4,  max: 2.5,  step: 0.05, def: 1.00},
      {key: 'flyDensity',   label: 'Density',        min: 0.15, max: 1.0,  step: 0.05, def: 0.90},
      {key: 'flyLineWidth', label: 'Line width',     min: 0.5,  max: 3.0,  step: 0.05, def: 1.25},
      {key: 'flyGlow',      label: 'Line glow',      min: 0.0,  max: 2.0,  step: 0.05, def: 0.85},
      {key: 'flyFog',       label: 'Fog / depth',    min: 0.25, max: 2.5,  step: 0.05, def: 1.00},
      {key: 'flySway',      label: 'Camera sway',    min: 0.0,  max: 2.0,  step: 0.05, def: 0.65},
      {key: 'flyRoll',      label: 'Camera bank',    min: 0.0,  max: 2.0,  step: 0.05, def: 0.45},
      {key: 'flyFov',       label: 'Field of view',  min: 35,   max: 95,   step: 1,    def: 62, fmt: v => Math.round(v) + '°'},
      {key: 'flyBeatWave',  label: 'Beat wave',      min: 0.0,  max: 2.0,  step: 0.05, def: 0.85},
      {key: 'flyVias',      label: 'Via tunnels',    min: 0.0,  max: 2.0,  step: 0.05, def: 1.00},
    ],
  },
  {
    id: 'fx',
    title: 'Color, Glow & FX',
    knobs: [
      {key: 'hueShift',       label: 'Hue phase',       min: 0,    max: 6.28, step: 0.05,  def: 0.0},
      {key: 'hueDrift',       label: 'Hue drift',       min: 0,    max: 2.0,  step: 0.05,  def: 0.35},
      {key: 'intensity',      label: 'Intensity',       min: 0.2,  max: 2.2,  step: 0.05,  def: 0.95},
      {key: 'exposure',       label: 'Exposure',        min: 0.5,  max: 2.5,  step: 0.05,  def: 1.32},
      {key: 'saturation',     label: 'Saturation',      min: 0.2,  max: 2.0,  step: 0.05,  def: 1.08},
      {key: 'trails',         label: 'Trails',          min: 0,    max: 0.96, step: 0.02,  def: 0.38},
      {key: 'trailShift',     label: 'Trail hue shift', min: 0,    max: 0.20, step: 0.005, def: 0.012, fmt: v => v.toFixed(3)},
      {key: 'bloom',          label: 'Bloom',           min: 0,    max: 2.0,  step: 0.05,  def: 0.62},
      {key: 'bloomThreshold', label: 'Bloom threshold', min: 0,    max: 0.60, step: 0.02,  def: 0.14},
      {key: 'chroma',         label: 'Colour fringe',   min: 0,    max: 2.5,  step: 0.05,  def: 0.48},
      {key: 'glitch',         label: 'Glitch',          min: 0,    max: 2.0,  step: 0.05,  def: 0.18},
      {key: 'flicker',        label: 'Flicker',         min: 0,    max: 2.0,  step: 0.05,  def: 0.15},
      {key: 'grain',          label: 'Film grain',      min: 0,    max: 2.0,  step: 0.05,  def: 0.55},
      {key: 'scanlines',      label: 'Scanlines',       min: 0,    max: 1.0,  step: 0.02,  def: 0.14},
      {key: 'vignette',       label: 'Vignette',        min: 0,    max: 1.0,  step: 0.05,  def: 0.35},
    ],
  },
  {
    id: 'audio',
    title: 'Audio & Beat Response',
    knobs: [
      {key: 'audioGain',  label: 'Audio gain',   min: 0,  max: 2.5,  step: 0.05,  def: 1.0},
      {key: 'bassReact',  label: 'Bass react',   min: 0,  max: 2.5,  step: 0.05,  def: 1.0},
      {key: 'midReact',   label: 'Mid react',    min: 0,  max: 2.5,  step: 0.05,  def: 1.0},
      {key: 'highReact',  label: 'High react',   min: 0,  max: 2.5,  step: 0.05,  def: 1.0},
      {key: 'beatPunch',  label: 'Beat punch',   min: 0,  max: 2.5,  step: 0.05,  def: 0.90},
      {key: 'beatZoom',   label: 'Beat zoom',    min: 0,  max: 0.15, step: 0.005, def: 0.022, fmt: v => v.toFixed(3)},
      {key: 'beatJump',   label: 'Beat touring', min: 0,  max: 1.0,  step: 0.05,  def: 0.50},
      {key: 'tempoPrior', label: 'Tempo prior',  min: 70, max: 170,  step: 1,     def: 120,   fmt: v => Math.round(v) + ' bpm'},
    ],
  },
  {
    id: 'idle',
    title: 'Idle Motion',
    knobs: [
      {key: 'idleMotion', label: 'Idle motion', min: 0,   max: 1.0, step: 0.05, def: 0.42},
      {key: 'idleSpeed',  label: 'Idle speed',  min: 0.1, max: 2.5, step: 0.05, def: 0.85},
    ],
  },
  {
    id: 'camera',
    title: '2D Camera & Zoom',
    only2d: true,
    knobs: [
      {key: 'zoom',        label: 'Zoom',          min: 0.55, max: 4.5,  step: 0.05,  def: 1.75, fmt: v => v.toFixed(2) + 'x'},
      {key: 'zoomBreathe', label: 'Zoom breathe',  min: 0,    max: 0.45, step: 0.01,  def: 0.12},
      {key: 'panSpeed',    label: 'Pan speed',     min: 0,    max: 2.0,  step: 0.05,  def: 0.45},
      {key: 'panRange',    label: 'Pan range',     min: 0,    max: 1.0,  step: 0.05,  def: 0.75},
      {key: 'driftSpeed',  label: 'Drift speed',   min: 0,    max: 2.0,  step: 0.05,  def: 0.40},
      {key: 'driftAmount', label: 'Drift amount',  min: 0,    max: 0.30, step: 0.01,  def: 0.06},
      {key: 'rotation',    label: 'Rotation',      min: -180, max: 180,  step: 1,     def: 0,    fmt: v => Math.round(v) + '°'},
      {key: 'rotSway',     label: 'Rotation sway', min: 0,    max: 25,   step: 0.5,   def: 3.5,  fmt: v => v.toFixed(1) + '°'},
    ],
  },
  {
    id: 'stack',
    title: '2D Stack & Peel',
    only2d: true,
    knobs: [
      {key: 'stackTilt',   label: '3D stack tilt', min: 0,    max: 1.0,  step: 0.02,  def: 0.16},
      {key: 'stackOrbit',  label: 'Stack orbit',   min: 0,    max: 2.0,  step: 0.05,  def: 0.35},
      {key: 'layerSep',    label: 'Layer stack',   min: 0,    max: 2.5,  step: 0.05,  def: 0.75},
      {key: 'layerOffset', label: 'Layer offset',  min: 0,    max: 2.0,  step: 0.05,  def: 0.55},
      {key: 'peelAmount',  label: 'Peel slide',    min: 0,    max: 1.5,  step: 0.05,  def: 0.0},
      {key: 'peelDim',     label: 'Peel isolate',  min: 0,    max: 1.0,  step: 0.05,  def: 0.0},
      {key: 'peelSpeed',   label: 'Peel speed',    min: 0,    max: 2.0,  step: 0.05,  def: 0.35},
    ],
  },
  {
    id: 'trace',
    title: '2D Trace Pulses & Sweep',
    only2d: true,
    knobs: [
      {key: 'pulseStrength', label: 'Pulse glow',     min: 0,    max: 2.5,  step: 0.05, def: 0.85},
      {key: 'pulseSpeed',    label: 'Pulse speed',    min: 0.1,  max: 3.0,  step: 0.05, def: 0.85},
      {key: 'pulseWidth',    label: 'Pulse width',    min: 0.05, max: 1.0,  step: 0.05, def: 0.40},
      {key: 'netFlash',      label: 'Net beat flash', min: 0,    max: 2.0,  step: 0.05, def: 0.65},
      {key: 'sparkle',       label: 'Pad sparkle',    min: 0,    max: 2.0,  step: 0.05, def: 0.55},
      {key: 'sweepStrength', label: 'Sweep band',     min: 0,    max: 1.5,  step: 0.05, def: 0.40},
      {key: 'sweepSpeed',    label: 'Sweep speed',    min: 0,    max: 2.0,  step: 0.05, def: 0.30},
      {key: 'sweepWidth',    label: 'Sweep width',    min: 0.05, max: 1.0,  step: 0.05, def: 0.32},
      {key: 'sweepAngle',    label: 'Sweep angle',    min: -90,  max: 90,   step: 1,    def: 18, fmt: v => Math.round(v) + '°'},
    ],
  },
]

export const ALL_KNOBS = KNOB_GROUPS.flatMap(g => g.knobs)
export const KNOB_BY_KEY = Object.fromEntries(ALL_KNOBS.map(k => [k.key, k]))

function buildDefaults() {
  const d = {
    version: 3,
    palette: 'neon',
    cadType: 'pcb3d',
    sampleId: 'wren-v',
    textureRes: 3072,
    layers: {top: true, bottom: true, inner: true, silk: true, drill: true, outline: true, pours: true, pads: true},
  }
  for (const k of ALL_KNOBS) d[k.key] = k.def
  return d
}

export const DEFAULTS = buildDefaults()

export const BUILTIN_PRESETS = {
  Default: structuredClone(DEFAULTS),
  'Hyper Tunnel': {
    ...structuredClone(DEFAULTS),
    flySpeed: 1.45, flySpacing: 1.25, flyFov: 76, flySway: 0.95, flyRoll: 0.85,
    flyGlow: 1.15, flyBeatWave: 1.2, bloom: 0.78, trails: 0.52, chroma: 0.72,
  },
  'Calm Cathedral': {
    ...structuredClone(DEFAULTS),
    flySpeed: 0.45, flySpacing: 1.45, flyLineWidth: 1.1, flyGlow: 0.65,
    flyFog: 0.78, flySway: 0.35, flyRoll: 0.2, flyFov: 54, trails: 0.26, bloom: 0.50,
  },
  'Dense Matrix': {
    ...structuredClone(DEFAULTS),
    palette: 'acid', flySpeed: 0.92, flySpacing: 0.82, flyDensity: 1.0,
    flyLineWidth: 1.35, flyGlow: 0.95, flyFog: 1.15, trails: 0.44, bloom: 0.68,
  },
  'Exploded Stack': {
    ...structuredClone(DEFAULTS),
    zoom: 1.45, stackTilt: 0.72, stackOrbit: 0.65, layerSep: 1.65, layerOffset: 0.85,
    flySpacing: 1.65, bloom: 0.78, chroma: 0.7, trails: 0.36, sweepStrength: 0.25,
  },
  'Neon Sweep': {
    ...structuredClone(DEFAULTS),
    zoom: 1.9, stackTilt: 0.1, sweepStrength: 1.05, sweepSpeed: 0.55, sweepWidth: 0.28,
    sweepAngle: 24, bloom: 0.82, chroma: 0.75, trails: 0.48,
  },
}

const LS_CFG = 'psycad.v3.cfg'
const LS_PRESETS = 'psycad.v3.presets'
const LS_PRESETS_V2 = 'psycad.v2.presets'
const LS_ACTIVE = 'psycad.v3.activePreset'

const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : undefined }

/** Cleanly merge and clamp any v2 or v3 settings JSON into a complete v3 config object. */
export function sanitizeConfig(raw, base = DEFAULTS) {
  const cfg = structuredClone(base)
  if (!raw || typeof raw !== 'object') return cfg
  if (typeof raw.palette === 'string' && PALETTES[raw.palette]) cfg.palette = raw.palette
  if (typeof raw.cadType === 'string' && CAD_TYPES.some(c => c.id === raw.cadType)) cfg.cadType = raw.cadType
  if (typeof raw.sampleId === 'string' && raw.sampleId.trim()) cfg.sampleId = raw.sampleId.trim()
  if (raw.textureRes != null) {
    const r = +raw.textureRes
    if (r === 2048 || r === 3072 || r === 4096) cfg.textureRes = r
  }
  if (raw.layers && typeof raw.layers === 'object') {
    for (const k of LAYER_KEYS) if (k in raw.layers) cfg.layers[k] = !!raw.layers[k]
  }
  for (const knob of ALL_KNOBS) {
    if (raw[knob.key] != null) {
      const v = num(raw[knob.key])
      if (v !== undefined) cfg[knob.key] = clamp(v, knob.min, knob.max)
    }
  }
  cfg.version = 3
  return cfg
}

/** Produce a clean, deterministic JSON-ready snapshot of all current settings. */
export function serializeConfig(cfg) {
  const out = {
    version: 3,
    palette: cfg.palette,
    cadType: cfg.cadType,
    sampleId: cfg.sampleId,
    textureRes: cfg.textureRes,
    layers: {},
  }
  for (const k of LAYER_KEYS) out.layers[k] = !!cfg.layers[k]
  for (const knob of ALL_KNOBS) out[knob.key] = +Number(cfg[knob.key]).toFixed(4)
  return out
}

export function loadConfig() {
  let cfg = structuredClone(DEFAULTS)
  try {
    const el = document.getElementById('pcbviz-config')
    if (el && el.textContent.trim()) cfg = sanitizeConfig(JSON.parse(el.textContent), cfg)
  } catch (e) { console.warn('bad embedded config', e) }

  const Q = new URLSearchParams(location.search)
  if (Q.get('reset') !== '1') {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_CFG) || 'null')
      if (saved) cfg = sanitizeConfig(saved, cfg)
    } catch (e) {}
  }

  // URL parameter overrides
  if (Q.has('palette') && PALETTES[Q.get('palette')]) cfg.palette = Q.get('palette')
  if (Q.has('theme') && PALETTES[Q.get('theme')]) cfg.palette = Q.get('theme')
  if (Q.has('world')) {
    const w = Q.get('world').toLowerCase()
    if (w === 'pcb' || w === 'wren' || w === 'pcb3d') { cfg.cadType = 'pcb3d'; cfg.sampleId = 'wren-v' }
    else if (w === 'cern' || w === 'atlas') { cfg.cadType = 'cern'; cfg.sampleId = 'cern-atlas' }
    else if (w === 'cms') { cfg.cadType = 'cern'; cfg.sampleId = 'cern-cms' }
    else if (w === 'chain') { cfg.cadType = 'cern'; cfg.sampleId = 'cern-chain' }
    else if (w === 'tables' || w === 'sheet') { cfg.cadType = 'tables'; cfg.sampleId = 'tables-sdf' }
  }
  if (Q.has('cad') && CAD_TYPES.some(c => c.id === Q.get('cad'))) cfg.cadType = Q.get('cad')
  if (Q.has('sample')) cfg.sampleId = Q.get('sample')
  if (Q.has('board')) { cfg.cadType = 'pcb'; cfg.sampleId = Q.get('board') }
  if (Q.has('res')) { const r = +Q.get('res'); if (r === 2048 || r === 3072 || r === 4096) cfg.textureRes = r }
  if (Q.has('layers')) {
    const on = Q.get('layers').split(',')
    for (const k of LAYER_KEYS) cfg.layers[k] = on.includes(k)
  }
  for (const knob of ALL_KNOBS) {
    if (Q.has(knob.key)) {
      const v = num(Q.get(knob.key))
      if (v !== undefined) cfg[knob.key] = clamp(v, knob.min, knob.max)
    }
  }
  const aliases = {sep: 'layerSep', pulse: 'pulseSpeed', tilt: 'stackTilt', peel: 'peelAmount', speed: 'flySpeed', spacing: 'flySpacing', fog: 'flyFog'}
  for (const [alias, key] of Object.entries(aliases)) {
    if (Q.has(alias)) {
      const v = num(Q.get(alias)), spec = KNOB_BY_KEY[key]
      if (v !== undefined && spec) cfg[key] = clamp(v, spec.min, spec.max)
    }
  }
  return cfg
}

export function saveConfig(cfg) {
  try { localStorage.setItem(LS_CFG, JSON.stringify(serializeConfig(cfg))) } catch (e) {}
}

export function clearSavedConfig() {
  try { localStorage.removeItem(LS_CFG) } catch (e) {}
}

// ---------------------------------------------------------------- Named Presets Store (migrates v2 presets!)
export function loadUserPresets() {
  try {
    const rawV2 = JSON.parse(localStorage.getItem(LS_PRESETS_V2) || '{}')
    const rawV3 = JSON.parse(localStorage.getItem(LS_PRESETS) || '{}')
    const merged = {...(rawV2 && typeof rawV2 === 'object' ? rawV2 : {}), ...(rawV3 && typeof rawV3 === 'object' ? rawV3 : {})}
    const out = {}
    for (const [name, data] of Object.entries(merged)) {
      if (typeof name === 'string' && name.trim() && data && typeof data === 'object') {
        out[name.trim()] = sanitizeConfig(data, DEFAULTS)
      }
    }
    return out
  } catch (e) { return {} }
}

export function saveUserPresets(map) {
  try { localStorage.setItem(LS_PRESETS, JSON.stringify(map)) } catch (e) {}
}

export function getAllPresets() {
  const user = loadUserPresets()
  const merged = {}
  for (const [k, v] of Object.entries(BUILTIN_PRESETS)) merged[k] = structuredClone(v)
  for (const [k, v] of Object.entries(user)) merged[k] = structuredClone(v)
  return {all: merged, user, builtins: Object.keys(BUILTIN_PRESETS)}
}

export function getActivePresetName() {
  try { return localStorage.getItem(LS_ACTIVE) || 'Default' } catch (e) { return 'Default' }
}

export function setActivePresetName(name) {
  try { localStorage.setItem(LS_ACTIVE, name) } catch (e) {}
}

export function saveNamedPreset(name, cfg) {
  const clean = String(name || '').trim().slice(0, 48)
  if (!clean) throw new Error('Preset name cannot be empty')
  const user = loadUserPresets()
  user[clean] = serializeConfig(cfg)
  saveUserPresets(user)
  setActivePresetName(clean)
  return clean
}

export function renameNamedPreset(oldName, newName) {
  const clean = String(newName || '').trim().slice(0, 48)
  if (!clean) throw new Error('New name cannot be empty')
  if (BUILTIN_PRESETS[oldName] && !loadUserPresets()[oldName]) {
    throw new Error('Built-in presets cannot be renamed — use Save As instead')
  }
  const user = loadUserPresets()
  if (!user[oldName]) throw new Error('Preset not found: ' + oldName)
  const data = user[oldName]
  delete user[oldName]
  user[clean] = data
  saveUserPresets(user)
  if (getActivePresetName() === oldName) setActivePresetName(clean)
  return clean
}

export function deleteNamedPreset(name) {
  const user = loadUserPresets()
  if (!user[name]) {
    if (BUILTIN_PRESETS[name]) throw new Error('Built-in presets cannot be deleted')
    return false
  }
  delete user[name]
  saveUserPresets(user)
  if (getActivePresetName() === name) setActivePresetName('Default')
  return true
}

/**
 * Parse imported JSON (v2 or v3 compatible). Accepts:
 *  - a single config object: { version: 2|3, zoom: 1.8, ... }
 *  - a named preset object:  { name: "My Look", settings: { ... } }
 *  - a preset bundle:        { presets: { "Name A": { ... } }, active?: "Name A" }
 */
export function parseImportedJson(text) {
  const parsed = JSON.parse(String(text || '').trim())
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON must be an object')
  }
  if (parsed.presets && typeof parsed.presets === 'object' && !Array.isArray(parsed.presets)) {
    const entries = Object.entries(parsed.presets).filter(([k, v]) => k.trim() && v && typeof v === 'object')
    if (!entries.length) throw new Error('No presets found in bundle')
    const imported = {}
    for (const [k, v] of entries) imported[k.trim().slice(0, 48)] = sanitizeConfig(v, DEFAULTS)
    const active = (typeof parsed.active === 'string' && imported[parsed.active]) ? parsed.active : Object.keys(imported)[0]
    return {kind: 'bundle', presets: imported, active}
  }
  if (parsed.settings && typeof parsed.settings === 'object') {
    return {
      kind: 'named',
      name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 48) : 'Imported',
      settings: sanitizeConfig(parsed.settings, DEFAULTS),
    }
  }
  return {kind: 'single', settings: sanitizeConfig(parsed, DEFAULTS)}
}

export const hex3 = h => {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]
}
