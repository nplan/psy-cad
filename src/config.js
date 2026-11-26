// =====================================================================================
//  CONFIG & PRESETS — defaults < embedded JSON (#pcbviz-config) < localStorage < URL
//  Original PR #2 palettes only. Every visual & audio aspect is a serialisable knob.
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

export const CAD_TYPES = [
  {id: 'pcb',        name: 'PCB board',     icon: 'pcb'},
  {id: 'schematic',  name: 'PCB schematic', icon: 'schematic'},
  {id: 'chip',       name: 'Chip layout',   icon: 'chip'},
  {id: 'mechanical', name: 'Mechanical',    icon: 'mech'},
  {id: 'floorplan',  name: 'Floor plan',    icon: 'plan'},
  {id: 'topo',       name: 'Topo map',      icon: 'topo'},
  {id: 'csv',        name: 'Data CSV',      icon: 'csv'},
]

export const KNOB_GROUPS = [
  {
    id: 'camera',
    title: 'Camera & Zoom',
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
    title: 'Stack, Layers & Peel',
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
    title: 'Trace Pulses & Sweep',
    knobs: [
      {key: 'pulseStrength', label: 'Pulse glow',     min: 0,    max: 2.5,  step: 0.05, def: 0.78},
      {key: 'pulseSpeed',    label: 'Pulse speed',    min: 0.1,  max: 3.0,  step: 0.05, def: 0.75},
      {key: 'pulseWidth',    label: 'Pulse width',    min: 0.05, max: 1.0,  step: 0.05, def: 0.36},
      {key: 'pulseRateCap',  label: 'Pulse rate cap', min: 0.25, max: 4.0,  step: 0.25, def: 1.50, fmt: v => v.toFixed(2) + '/s'},
      {key: 'netFlash',      label: 'Net beat flash', min: 0,    max: 2.0,  step: 0.05, def: 0.22},
      {key: 'sparkle',       label: 'Pad sparkle',    min: 0,    max: 2.0,  step: 0.05, def: 0.22},
      {key: 'sweepStrength', label: 'Sweep band',     min: 0,    max: 1.5,  step: 0.05, def: 0.32},
      {key: 'sweepSpeed',    label: 'Sweep speed',    min: 0,    max: 2.0,  step: 0.05, def: 0.30},
      {key: 'sweepWidth',    label: 'Sweep width',    min: 0.05, max: 1.0,  step: 0.05, def: 0.32},
      {key: 'sweepAngle',    label: 'Sweep angle',    min: -90,  max: 90,   step: 1,    def: 18, fmt: v => Math.round(v) + '°'},
    ],
  },
  {
    id: 'fx',
    title: 'Color, Glow & FX',
    knobs: [
      {key: 'hueShift',        label: 'Hue phase',        min: 0,    max: 6.28, step: 0.05,  def: 0.0},
      {key: 'hueDrift',        label: 'Hue drift',        min: 0,    max: 2.0,  step: 0.05,  def: 0.35},
      {key: 'intensity',       label: 'Intensity',        min: 0.2,  max: 2.2,  step: 0.05,  def: 0.92},
      {key: 'musicBrightness', label: 'Music brightness', min: 0,    max: 1.5,  step: 0.05,  def: 0.35},
      {key: 'exposure',        label: 'Exposure',         min: 0.5,  max: 2.5,  step: 0.05,  def: 1.20},
      {key: 'exposureClamp',   label: 'Exposure clamp',   min: 0.50, max: 1.00, step: 0.02,  def: 0.85},
      {key: 'saturation',      label: 'Saturation',       min: 0.2,  max: 2.0,  step: 0.05,  def: 1.12},
      {key: 'trails',          label: 'Trails',           min: 0,    max: 0.98, step: 0.02,  def: 0.28},
      {key: 'trailShift',      label: 'Trail hue shift',  min: 0,    max: 0.20, step: 0.005, def: 0.012, fmt: v => v.toFixed(3)},
      {key: 'bloom',           label: 'Bloom',            min: 0,    max: 2.0,  step: 0.05,  def: 0.46},
      {key: 'bloomThreshold',  label: 'Bloom threshold',  min: 0,    max: 0.60, step: 0.02,  def: 0.22},
      {key: 'chroma',          label: 'Colour fringe',    min: 0,    max: 2.5,  step: 0.05,  def: 0.50},
      {key: 'glitch',          label: 'Glitch',           min: 0,    max: 2.0,  step: 0.05,  def: 0.08},
      {key: 'flicker',         label: 'Flicker',          min: 0,    max: 2.0,  step: 0.05,  def: 0.08},
      {key: 'grain',           label: 'Film grain',       min: 0,    max: 2.0,  step: 0.05,  def: 0.55},
      {key: 'scanlines',       label: 'Scanlines',        min: 0,    max: 1.0,  step: 0.02,  def: 0.16},
      {key: 'vignette',        label: 'Vignette',         min: 0,    max: 1.0,  step: 0.05,  def: 0.35},
    ],
  },
  {
    id: 'audio',
    title: 'Audio & Beat Response',
    knobs: [
      {key: 'audioGain',      label: 'Audio gain',      min: 0,    max: 2.5,  step: 0.05,  def: 1.0},
      {key: 'bassReact',      label: 'Bass react',      min: 0,    max: 2.5,  step: 0.05,  def: 1.0},
      {key: 'midReact',       label: 'Mid react',       min: 0,    max: 2.5,  step: 0.05,  def: 1.0},
      {key: 'highReact',      label: 'High react',      min: 0,    max: 2.5,  step: 0.05,  def: 1.0},
      {key: 'beatPunch',      label: 'Beat punch',      min: 0,    max: 2.5,  step: 0.05,  def: 0.85},
      {key: 'beatZoom',       label: 'Beat zoom',       min: 0,    max: 0.15, step: 0.005, def: 0.020, fmt: v => v.toFixed(3)},
      {key: 'beatJump',       label: 'Beat touring',    min: 0,    max: 1.0,  step: 0.05,  def: 0.45},
      {key: 'onsetThreshold', label: 'Onset threshold', min: 0.5,  max: 3.0,  step: 0.05,  def: 1.50},
      {key: 'tempoPrior',     label: 'Tempo prior',     min: 70,   max: 170,  step: 1,     def: 120,   fmt: v => Math.round(v) + ' bpm'},
    ],
  },
  {
    id: 'idle',
    title: 'Idle Motion',
    knobs: [
      {key: 'idleMotion', label: 'Idle motion', min: 0,   max: 1.0, step: 0.05, def: 0.35},
      {key: 'idleSpeed',  label: 'Idle speed',  min: 0.1, max: 2.5, step: 0.05, def: 0.85},
    ],
  },
]

export const ALL_KNOBS = KNOB_GROUPS.flatMap(g => g.knobs)
export const KNOB_BY_KEY = Object.fromEntries(ALL_KNOBS.map(k => [k.key, k]))

function buildDefaults() {
  const d = {
    version: 2,
    palette: 'neon',
    cadType: 'pcb',
    sampleId: 'cynthion',
    textureRes: 3072,
    layers: {top: true, bottom: true, inner: true, silk: true, drill: true, outline: true, pours: true, pads: true},
  }
  for (const k of ALL_KNOBS) d[k.key] = k.def
  return d
}

export const DEFAULTS = buildDefaults()

// Curated starting presets (Default is shipped active; others demonstrate the unified knobs)
export const BUILTIN_PRESETS = {
  Default: structuredClone(DEFAULTS),
  'Exploded Stack': {
    ...structuredClone(DEFAULTS),
    zoom: 1.45, stackTilt: 0.72, stackOrbit: 0.65, layerSep: 1.65, layerOffset: 0.85,
    bloom: 0.52, chroma: 0.65, trails: 0.30, sweepStrength: 0.25,
  },
  'Deep Trace': {
    ...structuredClone(DEFAULTS),
    zoom: 2.15, stackTilt: 0.06, layerSep: 0.35, pulseStrength: 1.15, pulseSpeed: 0.95,
    pulseWidth: 0.50, pulseRateCap: 2.0, netFlash: 0.45, sparkle: 0.40, sweepStrength: 0.2, trails: 0.36,
  },
  'Layer Peel': {
    ...structuredClone(DEFAULTS),
    zoom: 1.35, stackTilt: 0.12, peelAmount: 0.85, peelDim: 0.68, peelSpeed: 0.55,
    layerSep: 0.5, sweepStrength: 0.15,
  },
  'Neon Sweep': {
    ...structuredClone(DEFAULTS),
    zoom: 1.9, stackTilt: 0.1, sweepStrength: 0.85, sweepSpeed: 0.50, sweepWidth: 0.28,
    sweepAngle: 24, bloom: 0.55, chroma: 0.70, trails: 0.34,
  },
}

const LS_CFG = 'psycad.v2.cfg'
const LS_PRESETS = 'psycad.v2.presets'
const LS_ACTIVE = 'psycad.v2.activePreset'

const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : undefined }

/** Cleanly merge and clamp any partial settings JSON into a complete v2 config object. */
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
  cfg.version = 2
  return cfg
}

/** Produce a clean, deterministic JSON-ready snapshot of all current settings. */
export function serializeConfig(cfg) {
  const out = {
    version: 2,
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
  // Short aliases from v1
  const aliases = {sep: 'layerSep', pulse: 'pulseSpeed', tilt: 'stackTilt', peel: 'peelAmount'}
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

// ---------------------------------------------------------------- Named Presets Store
export function loadUserPresets() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_PRESETS) || '{}')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out = {}
    for (const [name, data] of Object.entries(raw)) {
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
 * Parse imported JSON. Accepts:
 *  - a single config object: { version: 2, zoom: 1.8, ... }
 *  - a named preset object:  { name: "My Look", settings: { ... } }
 *  - a preset bundle:        { presets: { "Name A": { ... }, "Name B": { ... } }, active?: "Name A" }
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
