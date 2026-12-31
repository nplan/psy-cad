// =====================================================================================
//  SCHEMES — the colour schemes, one list for the lighting desk, the dock and the panel.
//
//  Every scheme has two states of the six line roles: `bright` while the light is on, `dark`
//  between the kicks. The bright state holds at least two clearly different tones, so top and
//  bottom copper (or shell and interior) never merge into one colour. The dark state is a deep
//  tone of the same family, light enough to read.
//
//  OKLCH [L, C, h] per role: topA, topB (also pads), botA, botB, inner, via / accent.
//  Pure module, tested by tools/test-club.mjs.
// =====================================================================================
import {oklchToRgbF} from './features.js'

const css = c => '#' + c.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')
const scheme = (id, name, dark, bright) => {
  const rgb = list => list.map(c => oklchToRgbF(...c)), d = rgb(dark), b = rgb(bright)
  return {id, name, dark: d, bright: b, dots: [d[1], b[0], b[2], b[5]].map(css)}
}

export const SCHEMES = [
  // Hot pink over cyan, on indigo.
  scheme('neon', 'Neon',
    [[0.35, 0.18, 304], [0.39, 0.19, 312], [0.36, 0.17, 264], [0.38, 0.16, 256], [0.32, 0.16, 282], [0.38, 0.14, 350]],
    [[0.67, 0.27, 345], [0.71, 0.27, 332], [0.83, 0.15, 205], [0.79, 0.15, 216], [0.60, 0.24, 285], [0.88, 0.17, 95]]),
  // Sunset: orange and yellow sinking into pink and violet.
  scheme('synthwave', 'Synthwave',
    [[0.36, 0.16, 322], [0.40, 0.17, 334], [0.32, 0.16, 302], [0.35, 0.17, 296], [0.30, 0.14, 292], [0.38, 0.15, 5]],
    [[0.76, 0.18, 56], [0.85, 0.17, 84], [0.63, 0.27, 350], [0.58, 0.27, 325], [0.52, 0.23, 300], [0.92, 0.12, 95]]),
  // Almost white, on cold steel blue.
  scheme('ice', 'Ice',
    [[0.37, 0.10, 240], [0.41, 0.11, 234], [0.33, 0.13, 258], [0.36, 0.13, 252], [0.32, 0.07, 215], [0.45, 0.06, 220]],
    [[0.90, 0.09, 208], [0.96, 0.04, 205], [0.68, 0.17, 245], [0.62, 0.19, 254], [0.82, 0.12, 196], [0.98, 0.01, 210]]),
  // Heat camera: amber over crimson, white-hot vias, on oxblood.
  scheme('infrared', 'Infrared',
    [[0.33, 0.13, 26], [0.37, 0.14, 30], [0.29, 0.11, 16], [0.33, 0.12, 38], [0.28, 0.10, 12], [0.44, 0.14, 50]],
    [[0.82, 0.17, 74], [0.90, 0.16, 92], [0.55, 0.23, 25], [0.50, 0.21, 18], [0.62, 0.22, 36], [0.96, 0.10, 100]]),
  // Lime over magenta, on dark moss and plum.
  scheme('acid', 'Acid',
    [[0.35, 0.11, 140], [0.39, 0.12, 132], [0.33, 0.15, 330], [0.36, 0.16, 322], [0.29, 0.08, 155], [0.40, 0.13, 110]],
    [[0.88, 0.25, 130], [0.95, 0.20, 112], [0.64, 0.28, 335], [0.60, 0.28, 322], [0.72, 0.21, 148], [0.96, 0.18, 108]]),
  // Film plot: white and silver over orange, on graphite.
  scheme('gerber', 'Gerber',
    [[0.38, 0.01, 60], [0.43, 0.01, 60], [0.35, 0.07, 48], [0.38, 0.08, 52], [0.33, 0.01, 60], [0.43, 0.11, 48]],
    [[0.97, 0.00, 0], [0.91, 0.01, 80], [0.68, 0.17, 46], [0.74, 0.16, 56], [0.66, 0.02, 60], [0.77, 0.18, 52]]),
  // A finished board: gold and copper over solder-mask green.
  scheme('goldfinger', 'Goldfinger',
    [[0.36, 0.08, 170], [0.40, 0.09, 165], [0.31, 0.07, 186], [0.34, 0.07, 180], [0.31, 0.06, 160], [0.41, 0.09, 65]],
    [[0.81, 0.15, 78], [0.89, 0.12, 92], [0.72, 0.15, 166], [0.65, 0.12, 178], [0.68, 0.15, 48], [0.96, 0.06, 98]]),
  // Black light: violet over fluorescent mint, lime inner layers and vias, on near-black purple.
  scheme('ultraviolet', 'Ultraviolet',
    [[0.32, 0.18, 288], [0.36, 0.19, 292], [0.33, 0.08, 182], [0.36, 0.08, 190], [0.28, 0.14, 300], [0.43, 0.12, 125]],
    [[0.60, 0.27, 294], [0.72, 0.20, 300], [0.84, 0.16, 162], [0.80, 0.14, 178], [0.82, 0.20, 124], [0.93, 0.21, 122]]),
]
export const SCHEME_BY_ID = Object.fromEntries(SCHEMES.map(s => [s.id, s]))
export const DEFAULT_SCHEME = 'neon'

// 'mood' was the id of the Club palette with its rotating pairs, which is gone.
const OLD_IDS = {mood: DEFAULT_SCHEME, club: DEFAULT_SCHEME}
/** A known scheme id for any saved or linked palette name, or '' if there is none. */
export const canonicalScheme = id => typeof id !== 'string' ? '' : SCHEME_BY_ID[id] ? id : OLD_IDS[id] || ''
/** Clean list for the cycle, in menu order: known schemes only. Fewer than two means all of them. */
export function cleanCycle(list) {
  const ids = (Array.isArray(list) ? list : typeof list === 'string' ? list.split(',') : []).map(canonicalScheme)
  const out = SCHEMES.map(s => s.id).filter(id => ids.includes(id))
  return out.length > 1 ? out : SCHEMES.map(s => s.id)
}
