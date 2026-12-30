// =====================================================================================
//  CONFIG & PRESETS — defaults < embedded JSON (#pcbviz-config) < localStorage < URL
//  Presets JSON stays backward-compatible with v2 / v3 (retired keys are migrated).
// =====================================================================================
export const LAYER_KEYS = ['top', 'bottom', 'inner', 'silk', 'drill', 'outline', 'pours', 'pads']

// 'mood' is the default: its colours are generated live on the joyful OKLCH arc
// (258° indigo → 342° pink) by src/features.js. The hex values here are only its resting
// swatch for the dock. The other palettes are the original fixed themes, kept as options.
export const PALETTES = {
  mood:      {mood: true, topA: '#7a5cff', topB: '#e04ee8', botA: '#4f63ff', botB: '#ff4fc1', inA: '#9a52f5', inB: '#b44cf0', pad: '#ff5fd0', via: '#ff6ab4', silk: '#c9a8ff', edge: '#a77bff'},
  neon:      {topA: '#ff1744', topB: '#ff2bd6', botA: '#2546ff', botB: '#00e5ff', inA: '#7c3cff', inB: '#00b8a0', pad: '#ff4fd8', via: '#ff8a1f', silk: '#a8dcff', edge: '#19e3ff'},
  synthwave: {topA: '#ff2a6d', topB: '#ff00c8', botA: '#7b2cff', botB: '#05d9e8', inA: '#b000c5', inB: '#3d1bff', pad: '#ffd319', via: '#ff9e00', silk: '#f7c6ff', edge: '#05d9e8'},
  ice:       {topA: '#00d5ff', topB: '#7df9ff', botA: '#2a5cff', botB: '#6f2cff', inA: '#1b3a9a', inB: '#00ffd0', pad: '#ffffff', via: '#ff8a1f', silk: '#cfefff', edge: '#9ff6ff'},
  infrared:  {topA: '#ff1a1a', topB: '#ff5a00', botA: '#a1003f', botB: '#ff0080', inA: '#5a0030', inB: '#ff3d00', pad: '#ffc400', via: '#ffe08a', silk: '#ffb3b3', edge: '#ff4d4d'},
  acid:      {topA: '#2bff88', topB: '#00ffd5', botA: '#ff00a0', botB: '#8a00ff', inA: '#004dff', inB: '#ff00ff', pad: '#eaff00', via: '#ff8a1f', silk: '#d5ffe8', edge: '#00ffd5'},
  gerber:    {topA: '#ffffff', topB: '#d0d8ff', botA: '#5a6cff', botB: '#8aa0ff', inA: '#3a4060', inB: '#5d6a8a', pad: '#ffffff', via: '#ff7a1a', silk: '#bbbbbb', edge: '#ffffff'},
}

export const PALETTE_LIST = [
  {id: 'mood',      name: 'Mood'},
  {id: 'neon',      name: 'Neon'},
  {id: 'synthwave', name: 'Synthwave'},
  {id: 'ice',       name: 'Ice'},
  {id: 'infrared',  name: 'Infrared'},
  {id: 'acid',      name: 'Acid'},
  {id: 'gerber',    name: 'Gerber'},
]

// Infinite fly-through worlds. Classic 2D CAD types are gone.
export const CAD_TYPES = [
  {id: 'pcb3d',  name: 'PCB',         icon: 'pcb3d',  world3d: true},
  {id: 'mech',   name: 'Mechanical',  icon: 'mech',   world3d: true},
  {id: 'tables', name: 'Spreadsheets', icon: 'tables', world3d: true},
  {id: 'drawing', name: 'Drawing',    icon: 'drawing', world3d: true},
  {id: 'code',   name: 'Code',        icon: 'code',   world3d: true},
]

export const is3DType = typeId => {
  const c = CAD_TYPES.find(t => t.id === typeId)
  return !!(c && c.world3d)
}

// Panel layout: sections → groups → knobs. Vis-type groups open only for their world.
export const KNOB_SECTIONS = [
  {id: 'vis', title: 'Vis type'},
  {id: 'music', title: 'Music reactivity'},
  {id: 'general', title: 'General'},
]

// Non-numeric settings. Each one belongs to a knob group and shows as a select there.
export const CHOICES = [
  {key: 'reactivityStyle', alias: 'musicStyle', group: 'style', label: 'Reactivity', def: 'mood',
    options: [{id: 'mood', name: 'Mood (soft)'}, {id: 'club', name: 'Club (kick-locked)'}],
    hint: 'Mood: slow colour and glow. Club: whole-scene washes that flash on every kick'},
]

// Where the music comes from: one list for the dock menu, the panel picker and ?audio=.
// The last choice and input device id are saved on this machine only, never in presets or
// exported JSON, because a device id means nothing anywhere else.
export const AUDIO_SOURCES = [
  {id: 'mic', name: 'Mic / input', hint: 'Microphone or line-in. Chrome asks which device'},
  {id: 'tab', name: 'Tab audio', hint: 'One tab. Chrome adds its sharing banner'},
  {id: 'system', name: 'System audio', hint: 'Choose Entire Screen + turn on Also share system audio. No banner'},
]
/** A known source id or ''. 'device' was a separate source before it merged into 'mic'. */
const sourceId = v => v === 'device' ? 'mic' : AUDIO_SOURCES.some(s => s.id === v) ? v : ''

const validChoice = (c, v) => c.options.some(o => o.id === v)

export const KNOB_GROUPS = [
  {
    id: 'vis-pcb',
    section: 'vis',
    title: 'PCB',
    world: 'pcb3d',
    knobs: [
      {key: 'pcbSpacing', label: 'Layer spacing', min: 0.45, max: 2.2, step: 0.05, def: 1.00},
      {key: 'pcbDensity', label: 'Trace density', min: 0.25, max: 1.0, step: 0.05, def: 0.92},
      // Brightness on a squared (perceptual) curve; 0 = Off, 1 = the old full strength.
      {key: 'flyVias',    label: 'Via tunnels',   min: 0.0,  max: 1.5, step: 0.01, def: 0.40, fmt: v => v < 0.01 ? 'Off' : v.toFixed(2),
        hint: 'Via tunnel brightness (perceptual). 0 = Off'},
      {key: 'pcbPour',    label: 'Pour edges',    min: 0.0,  max: 1.5, step: 0.05, def: 0.85},
    ],
  },
  {
    id: 'vis-mech',
    section: 'vis',
    title: 'Mechanical',
    world: 'mech',
    knobs: [
      {key: 'mechSpacing', label: 'Module spacing', min: 0.35, max: 2.4, step: 0.05, def: 1.00,
        hint: 'Gap between consecutive rocket modules along the flight axis'},
      {key: 'mechLane',    label: 'Corridor width', min: 0.3,  max: 2.5, step: 0.05, def: 1.00,
        hint: 'How far interior parts part away from the flight corridor'},
      {key: 'mechDensity', label: 'Edge density',   min: 0.25, max: 1.0, step: 0.05, def: 1.00},
      {key: 'mechExplode', label: 'Explode',        min: 0.0,  max: 1.6, step: 0.05, def: 0.55,
        hint: 'Strength of the radial parting and axial spread as modules pass'},
      {key: 'mechTurn',    label: 'Roll',           min: 0.0,  max: 2.0, step: 0.05, def: 0.60,
        hint: 'Very slow time-based roll of each module about the flight axis'},
    ],
  },
  {
    id: 'vis-tables',
    section: 'vis',
    title: 'Spreadsheets',
    world: 'tables',
    knobs: [
      {key: 'tableSpacing', label: 'Layer spacing', min: 0.45, max: 2.2, step: 0.05, def: 1.00},
      {key: 'tableDensity', label: 'Sheet density', min: 0.4,  max: 1.0, step: 0.05, def: 1.00,
        hint: 'How many of the sheets and charts in each layer are shown'},
      {key: 'tableRecalc',  label: 'Recalc speed',  min: 0.0,  max: 2.0, step: 0.05, def: 0.85},
    ],
  },
  {
    id: 'vis-drawing',
    section: 'vis',
    title: 'Drawing',
    world: 'drawing',
    knobs: [
      {key: 'drawSpacing', label: 'Layer spacing', min: 0.6, max: 2.2, step: 0.05, def: 1.00},
      {key: 'drawDensity', label: 'Sheet density', min: 0.4, max: 1.0, step: 0.05, def: 1.00,
        hint: 'How many of the sheets in each layer are shown'},
      {key: 'drawPace',    label: 'Plotter pace',  min: 0.5, max: 3.0, step: 0.05, def: 1.00,
        hint: 'How early each sheet is finished as it approaches'},
    ],
  },
  {
    id: 'vis-code',
    section: 'vis',
    title: 'Code',
    world: 'code',
    knobs: [
      {key: 'codeSpacing', label: 'Layer spacing', min: 0.6, max: 2.2, step: 0.05, def: 1.00},
      {key: 'codeSpeed',   label: 'Typing speed',  min: 0.0, max: 3.0, step: 0.05, def: 1.00},
    ],
  },
  {
    id: 'style',
    section: 'music',
    title: 'Style',
    knobs: [
      {key: 'clubWash',    label: 'Club wash depth',   min: 0, max: 1, step: 0.05, def: 1.0,
        hint: 'Club only. How far the light flips on each kick; 0 = steady light'},
      {key: 'clubStrobe',  label: 'Drop strobe',       min: 0, max: 1, step: 0.05, def: 0.2, fmt: v => v < 0.01 ? 'Off' : v.toFixed(2),
        hint: 'Club only, on detected drops only. Flashes faster than 3 per second; set to Off if you are photosensitive'},
    ],
  },
  {
    id: 'music',
    section: 'music',
    title: 'Response',
    knobs: [
      {key: 'audioGain',   label: 'Audio gain',        min: 0, max: 2.5, step: 0.05, def: 1.0},
      {key: 'musicBright', label: 'Music brightness',  min: 0, max: 1.5, step: 0.05, def: 0.70},
      {key: 'musicGlow',   label: 'Glow reactivity',   min: 0, max: 1.5, step: 0.05, def: 0.55},
      {key: 'bandReact',   label: 'Band react',        min: 0, max: 2.0, step: 0.05, def: 1.0},
      {key: 'beatPunch',   label: 'Beat halo',         min: 0, max: 2.0, step: 0.05, def: 0.70},
      {key: 'pulseCap',    label: 'Pulse cap',         min: 0.15, max: 1.2, step: 0.05, def: 0.62},
      {key: 'onsetSens',   label: 'Onset threshold',   min: 0.2, max: 2.4, step: 0.05, def: 1.0},
      {key: 'tempoPrior',  label: 'Tempo prior',       min: 70, max: 170, step: 1, def: 120, fmt: v => Math.round(v) + ' bpm'},
    ],
  },
  {
    id: 'mood',
    section: 'music',
    title: 'Mood',
    knobs: [
      {key: 'moodAmount',  label: 'Mood colours',      min: 0, max: 1.0, step: 0.05, def: 1.0},
      // 1 = the joyful indigo-to-pink arc (258°–342°, 84°); up to 360/84 = the full wheel.
      {key: 'moodRange',   label: 'Mood range',        min: 0.5, max: 4.3, step: 0.05, def: 1.0,
        fmt: v => Math.min(360, Math.round(84 * v)) + '°', hint: 'Hue span the mood can use. 84° = indigo to pink, 360° = full wheel'},
      {key: 'moodSpeed',   label: 'Mood speed',        min: 0.25, max: 3.0, step: 0.05, def: 1.0},
      {key: 'hueDrift',    label: 'Idle drift',        min: 0, max: 2.0, step: 0.05, def: 0.22},
      {key: 'hueShift',    label: 'Colour phase',      min: 0, max: 6.28, step: 0.05, def: 0.0},
    ],
  },
  {
    id: 'flight',
    section: 'general',
    title: 'Flight',
    knobs: [
      {key: 'flySpeed',       label: 'Flight speed',    min: 0.0,  max: 3.0,  step: 0.05,  def: 0.78},
      {key: 'idleSpeed',      label: 'Idle speed',      min: 0.0,  max: 1.0,  step: 0.01,  def: 0.10, fmt: v => Math.round(v * 100) + '%',
        hint: 'Speed with no music playing, as a share of Flight speed. 100% = never slow down'},
      {key: 'idleEase',       label: 'Idle ease',       min: 0.5,  max: 8.0,  step: 0.1,   def: 2.5, fmt: v => v.toFixed(1) + ' s',
        hint: 'How long the change takes, down to the crawl and back up when music returns'},
      {key: 'flyFov',         label: 'Field of view',   min: 35,   max: 95,   step: 1,     def: 62, fmt: v => Math.round(v) + '°'},
      {key: 'flyFog',         label: 'Fog / depth',     min: 0.25, max: 2.5,  step: 0.05,  def: 1.00},
      {key: 'flySway',        label: 'Camera sway',     min: 0.0,  max: 2.0,  step: 0.05,  def: 0.62},
      {key: 'flyRoll',        label: 'Camera bank',     min: 0.0,  max: 2.0,  step: 0.05,  def: 0.40},
    ],
  },
  {
    id: 'look',
    section: 'general',
    title: 'Look',
    knobs: [
      {key: 'flyLineWidth',   label: 'Line width',      min: 0.4,  max: 3.0,  step: 0.05,  def: 1.15},
      {key: 'flyGlow',        label: 'Line glow',       min: 0.0,  max: 2.0,  step: 0.05,  def: 0.72},
      {key: 'exposure',       label: 'Exposure',        min: 0.5,  max: 2.5,  step: 0.05,  def: 1.10},
      {key: 'saturation',     label: 'Saturation',      min: 0.2,  max: 2.0,  step: 0.05,  def: 1.14},
      {key: 'bloom',          label: 'Bloom',           min: 0,    max: 2.0,  step: 0.05,  def: 0.58},
      {key: 'bloomThreshold', label: 'Bloom threshold', min: 0.0,  max: 0.8,  step: 0.02,  def: 0.22},
      {key: 'trails',         label: 'Trails',          min: 0,    max: 0.96, step: 0.02,  def: 0.34},
      {key: 'trailShift',     label: 'Trail tint',      min: 0,    max: 0.20, step: 0.005, def: 0.012, fmt: v => v.toFixed(3)},
      {key: 'chroma',         label: 'Colour fringe',   min: 0,    max: 2.5,  step: 0.05,  def: 0.30},
      {key: 'grain',          label: 'Film grain',      min: 0,    max: 2.0,  step: 0.05,  def: 0.15},
      {key: 'vignette',       label: 'Vignette',        min: 0,    max: 1.0,  step: 0.05,  def: 0.22},
    ],
  },
]

export const ALL_KNOBS = KNOB_GROUPS.flatMap(g => g.knobs)
export const KNOB_BY_KEY = Object.fromEntries(ALL_KNOBS.map(k => [k.key, k]))

// v4 (Phase A+B): single tone-map pass, joyful grade, PCB as the starting world.
// v5 (Phase C): per-part mechanical explode, turntable and lane knobs.
// v6 (Phase D): mood palette default, continuous music brightness, band react,
//               intensity folded into exposure, panel regrouped.
// v7 (Round 1): via tunnel slider is perceptual brightness (0 = Off), Tables cursor
//               removed, mood range knob, livelier mood (Mood colours default 1.0).
// v8 (Round 2): the Mechanical world is the FENRIR rocket interior fly-through; the
//               mech knobs now mean module spacing, corridor width, parting and roll.
// v9 (Round 3): Drawing and Code worlds with their own knobs. Nothing to migrate.
// v10 (Round 5): reactivity style (Mood / Club) and the Club knobs. Nothing to migrate.
// v11 (Round 7): idle speed and ease, Drawing sheet density. Nothing to migrate.
export const CONFIG_VERSION = 11

/** Retired mechanical sample ids (and URL shorthands) that now open the FENRIR world. */
export const MECH_SAMPLE = 'mech-fenrir'
const MECH_ALIASES = new Set(['mech', 'mechanical', 'voron', 'neoracer', 'neo', 'fenrir', 'rocket',
  'mech-voron', 'mech-neoracer', 'mech-fenrir'])
export const DRAWING_SAMPLE = 'mech-drawing'
export const CODE_SAMPLE = 'code'
// The Spreadsheets world was called Tables until v11. Its ids stay, so old links, saved
// settings and presets keep working.
export const SHEETS_SAMPLE = 'tables-sdf'
const SHEETS_ALIASES = new Set(['tables-sdf', 'tables', 'table', 'spreadsheets', 'spreadsheet', 'sheets', 'sheet'])
const DRAWING_ALIASES = new Set(['mech-drawing', 'drawing', 'blueprint', 'cad-drawing'])
const CODE_ALIASES = new Set(['code', 'editor', 'ide'])
export function canonicalSampleId(id) {
  if (typeof id !== 'string') return id
  const s = id.trim().toLowerCase()
  if (DRAWING_ALIASES.has(s)) return DRAWING_SAMPLE
  if (CODE_ALIASES.has(s)) return CODE_SAMPLE
  if (SHEETS_ALIASES.has(s)) return SHEETS_SAMPLE
  if (MECH_ALIASES.has(s) || s.startsWith('cern')) return MECH_SAMPLE
  return id.trim()
}

// The tone curve changed in v4, so saved grade values from older configs no longer
// mean the same thing. Those keys fall back to the new defaults once.
const GRADE_KEYS_V4 = ['exposure', 'saturation', 'bloomThreshold', 'grain', 'vignette']

function buildDefaults() {
  const d = {
    version: CONFIG_VERSION,
    palette: 'mood',
    cadType: 'pcb3d',
    sampleId: 'wren-v',
    audioSource: '',
    audioDevice: '',
    layers: {top: true, bottom: true, inner: true, silk: true, drill: true, outline: true, pours: true, pads: true},
  }
  for (const c of CHOICES) d[c.key] = c.def
  for (const k of ALL_KNOBS) d[k.key] = k.def
  return d
}

export const DEFAULTS = buildDefaults()

export const BUILTIN_PRESETS = {
  Default: structuredClone(DEFAULTS),
  'Hyper Tunnel': {
    ...structuredClone(DEFAULTS),
    flySpeed: 1.35, pcbSpacing: 1.15, mechSpacing: 0.9, flyFov: 74, flySway: 0.9, flyRoll: 0.7,
    flyGlow: 0.95, musicGlow: 0.7, bloom: 0.72, trails: 0.46, chroma: 0.55,
  },
  'Calm Cathedral': {
    ...structuredClone(DEFAULTS),
    flySpeed: 0.42, pcbSpacing: 1.35, mechSpacing: 1.25, tableSpacing: 1.2,
    flyLineWidth: 1.05, flyGlow: 0.5, flyFog: 0.82, flySway: 0.28, flyRoll: 0.16, flyFov: 52,
    musicGlow: 0.28, musicBright: 0.35, moodSpeed: 0.6, trails: 0.22, bloom: 0.42,
  },
  'Dense Matrix': {
    ...structuredClone(DEFAULTS),
    cadType: 'tables', sampleId: 'tables-sdf',
    flySpeed: 0.7, tableSpacing: 0.72, tableDensity: 1, tableRecalc: 1.15,
    flyLineWidth: 1.05, flyGlow: 0.8, flyFog: 1.15, trails: 0.4, bloom: 0.6,
  },
  'Exploded Line': {
    ...structuredClone(DEFAULTS),
    cadType: 'mech', sampleId: MECH_SAMPLE,
    mechSpacing: 1.35, mechExplode: 1.05, mechTurn: 0.85, mechLane: 1.2,
    flySpeed: 0.62, flyFov: 68, bloom: 0.64, trails: 0.3,
  },
}

const LS_CFG = 'psycad.v3.cfg'
const LS_PRESETS = 'psycad.v3.presets'
const LS_PRESETS_V2 = 'psycad.v2.presets'
const LS_ACTIVE = 'psycad.v3.activePreset'

const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : undefined }

/** Cleanly merge and clamp any v2 or v3 settings JSON into a complete v3 config object. */
const LEGACY_TYPES = {
  cern: 'mech', pcb: 'pcb3d', schematic: 'pcb3d', chip: 'pcb3d',
  mechanical: 'mech', floorplan: 'pcb3d', topo: 'pcb3d', csv: 'tables', spreadsheets: 'tables',
}

const RETIRED_KEYS = ['bassReact', 'midReact', 'highReact', 'intensity', 'textureRes', 'mechYaw', 'tableCursor']

/** Map retired v2/v3 keys onto the current knob set, then drop anything unknown. */
function migrateRaw(raw) {
  const src = {...raw}
  const copy = (from, tos) => {
    if (src[from] == null) return
    for (const to of tos) if (src[to] == null) src[to] = src[from]
  }
  copy('flySpacing', ['pcbSpacing', 'mechSpacing', 'tableSpacing'])
  copy('flyDensity', ['pcbDensity', 'mechDensity', 'tableDensity'])
  copy('flyBeatWave', ['musicGlow'])
  if (typeof src.cadType === 'string' && LEGACY_TYPES[src.cadType]) src.cadType = LEGACY_TYPES[src.cadType]
  // Voron / NeoRacer (and the older CERN sample) were replaced by the FENRIR rocket.
  if (typeof src.sampleId === 'string') src.sampleId = canonicalSampleId(src.sampleId)
  const ver = Number(src.version) || 0
  if (ver < 4) {
    for (const k of GRADE_KEYS_V4) delete src[k]
    // Start on the PCB world once after the upgrade; later choices are remembered again.
    delete src.cadType
    delete src.sampleId
  }
  if (ver < 5) {
    // v5 explode moves real parts (different scale) and copy yaw became the turntable.
    delete src.mechExplode
    delete src.mechYaw
  }
  if (ver < 6) {
    // Neon was the old default theme, so a saved 'neon' is usually not a choice: move it
    // to the joyful mood palette once. Other fixed themes were picked on purpose and stay.
    if (src.palette === 'neon' || src.palette == null) src.palette = 'mood'
    // Music brightness is now a continuous loudness response (different scale).
    delete src.musicBright
    // Bass/Mid/High react were never wired to the picture; one Band react replaces them.
    const reacts = ['bassReact', 'midReact', 'highReact'].map(k => num(src[k])).filter(v => v !== undefined)
    if (src.bandReact == null && reacts.length) src.bandReact = reacts.reduce((a, b) => a + b, 0) / reacts.length
    // Intensity duplicated exposure; fold a changed intensity into exposure instead.
    const inten = num(src.intensity), expo = num(src.exposure)
    if (inten !== undefined && expo !== undefined && Math.abs(inten - 0.92) > 1e-3) src.exposure = expo * inten / 0.92
  }
  if (ver < 7) {
    // Via tunnels used to change line width only (default 1.0, still bright when low).
    // The old default becomes the new subtle default; a deliberate value is rescaled
    // so 'a bit lower' stays 'a bit lower' on the new brightness curve.
    const v = num(src.flyVias)
    if (v === undefined || Math.abs(v - 1) < 1e-3) delete src.flyVias
    else src.flyVias = Math.min(1.5, v * 0.4)
    // Mood colours default rose to 1.0 (the old 0.85 default held colours back).
    const ma = num(src.moodAmount)
    if (ma !== undefined && Math.abs(ma - 0.85) < 1e-3) delete src.moodAmount
  }
  if (ver < 8) {
    // Lane width / turntable / explode were tuned for side-lane copies; the interior
    // fly-through gives them new meanings, so old values fall back to the defaults once.
    delete src.mechLane
    delete src.mechTurn
    delete src.mechExplode
  }
  for (const k of RETIRED_KEYS) delete src[k]
  return src
}

export function sanitizeConfig(raw, base = DEFAULTS) {
  const cfg = structuredClone(base)
  if (!raw || typeof raw !== 'object') return cfg
  raw = migrateRaw(raw)
  if (typeof raw.palette === 'string' && PALETTES[raw.palette]) cfg.palette = raw.palette
  if (typeof raw.cadType === 'string' && CAD_TYPES.some(c => c.id === raw.cadType)) cfg.cadType = raw.cadType
  if (typeof raw.sampleId === 'string' && raw.sampleId.trim()) cfg.sampleId = raw.sampleId.trim()
  cfg.audioSource = sourceId(raw.audioSource) || cfg.audioSource
  if (typeof raw.audioDevice === 'string') cfg.audioDevice = raw.audioDevice.slice(0, 256)
  for (const c of CHOICES) if (validChoice(c, raw[c.key])) cfg[c.key] = raw[c.key]
  if (raw.layers && typeof raw.layers === 'object') {
    for (const k of LAYER_KEYS) if (k in raw.layers) cfg.layers[k] = !!raw.layers[k]
  }
  for (const knob of ALL_KNOBS) {
    if (raw[knob.key] != null) {
      const v = num(raw[knob.key])
      if (v !== undefined) cfg[knob.key] = clamp(v, knob.min, knob.max)
    }
  }
  cfg.version = CONFIG_VERSION
  return cfg
}

/** Produce a clean, deterministic JSON-ready snapshot of all current settings.
 *  local: also the audio source and device, for this browser's own saved config. */
export function serializeConfig(cfg, {local = false} = {}) {
  const out = {
    version: CONFIG_VERSION,
    palette: cfg.palette,
    cadType: cfg.cadType,
    sampleId: cfg.sampleId,
    layers: {},
  }
  if (local) { out.audioSource = cfg.audioSource; out.audioDevice = cfg.audioDevice }
  for (const k of LAYER_KEYS) out.layers[k] = !!cfg.layers[k]
  for (const c of CHOICES) out[c.key] = cfg[c.key]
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
    const w = Q.get('world').trim().toLowerCase()
    if (w === 'pcb' || w === 'wren' || w === 'wren-v' || w === 'pcb3d') { cfg.cadType = 'pcb3d'; cfg.sampleId = 'wren-v' }
    else if (canonicalSampleId(w) === MECH_SAMPLE) { cfg.cadType = 'mech'; cfg.sampleId = MECH_SAMPLE }
    else if (canonicalSampleId(w) === SHEETS_SAMPLE) { cfg.cadType = 'tables'; cfg.sampleId = SHEETS_SAMPLE }
    else if (canonicalSampleId(w) === DRAWING_SAMPLE) { cfg.cadType = 'drawing'; cfg.sampleId = DRAWING_SAMPLE }
    else if (canonicalSampleId(w) === CODE_SAMPLE) { cfg.cadType = 'code'; cfg.sampleId = CODE_SAMPLE }
  }
  const cad = Q.get('cad') === 'spreadsheets' ? 'tables' : Q.get('cad')
  if (CAD_TYPES.some(c => c.id === cad)) cfg.cadType = cad
  if (Q.has('sample')) cfg.sampleId = canonicalSampleId(Q.get('sample'))
  cfg.audioSource = sourceId(Q.get('audio')) || cfg.audioSource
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
  for (const c of CHOICES) {
    const v = Q.get(c.key) ?? Q.get(c.alias)
    if (validChoice(c, v)) cfg[c.key] = v
  }
  const aliases = {speed: 'flySpeed', fog: 'flyFog', glow: 'musicGlow'}
  for (const [alias, key] of Object.entries(aliases)) {
    if (Q.has(alias)) {
      const v = num(Q.get(alias)), spec = KNOB_BY_KEY[key]
      if (v !== undefined && spec) cfg[key] = clamp(v, spec.min, spec.max)
    }
  }
  return cfg
}

export function saveConfig(cfg) {
  try { localStorage.setItem(LS_CFG, JSON.stringify(serializeConfig(cfg, {local: true}))) } catch (e) {}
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
