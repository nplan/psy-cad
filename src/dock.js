// =====================================================================================
//  DOCK — three separate floating liquid-glass pills (Sound, CAD type, Colour scheme), the Intensity slider
//  plus a floating liquid-glass Fullscreen button at bottom center, and a small Credits button.
//  Includes fix for pill background compositing pop (no filter transition on #dock).
// =====================================================================================
import {CAD_TYPES, CHIP_ENABLED, AUDIO_SOURCES} from './config.js'
import {SCHEMES, SCHEME_BY_ID} from './schemes.js'

const I = {
  music:     '<path d="M9 17.5V5.2l10.5-2v12.3"/><circle cx="6.4" cy="17.5" r="2.6"/><circle cx="16.9" cy="15.5" r="2.6"/>',
  off:       '<path d="M4 9.5h3l4-3.5v12l-4-3.5H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
  mic:       '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21M9 21h6"/>',
  tab:       '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 8.5h18M6 6.5h.01M8.5 6.5h.01"/><path d="M7 14.5h1.5l1.2-2.5 2 5 1.6-3.5 1.2 1H17"/>',
  system:    '<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M8.5 20.5h7M12 16.5v4"/><path d="M8 9v2.5M10.7 7.5v5.5M13.4 8.5v3.5M16 9.5v1.5"/>',
  pcb3d:     '<path d="M12 3L3 7.8 12 12.6 21 7.8 12 3z"/><path d="M3 12l9 4.8L21 12"/><path d="M3 16.2L12 21l9-4.8"/>',
  chip:      '<rect x="6.5" y="6.5" width="11" height="11" rx="1.8"/><rect x="10" y="10" width="4" height="4" rx=".6"/><path d="M9 3.2v3.3M12 3.2v3.3M15 3.2v3.3M9 17.5v3.3M12 17.5v3.3M15 17.5v3.3M3.2 9h3.3M3.2 12h3.3M3.2 15h3.3M17.5 9h3.3M17.5 12h3.3M17.5 15h3.3"/>',
  all:       '<path d="M9.5 6.2L3.5 9.4l6 3.2 6-3.2-6-3.2z"/><path d="M3.5 13.2l6 3.2 6-3.2M3.5 17l6 3.2 6-3.2"/><path d="M18.5 2.6l.9 2.5 2.5.9-2.5.9-.9 2.5-.9-2.5-2.5-.9 2.5-.9z"/>',
  tables:    '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9h17M3.5 14h17M9 9v10.5M14.5 9v10.5"/>',
  mech:      '<circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="1.8"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>',
  drawing:   '<rect x="3" y="4.5" width="18" height="15" rx="1.5"/><path d="M13 19.5v-4.5h8"/><circle cx="8.5" cy="10.5" r="2.8"/><path d="M8.5 6.2v8.6M4.2 10.5h8.6"/>',
  code:      '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M9.5 9l-3 3 3 3M14.5 9l3 3-3 3"/>',
  fsEnter:   '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  fsExit:    '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  check:     '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  cycle:     '<path d="M4.5 10.5A8 8 0 0119 8.5M19.5 13.5A8 8 0 015 15.5"/><path d="M19.5 4v4.8h-4.8M4.5 20v-4.8h4.8"/>',
  info:      '<path d="M12 11v6M12 7.2h.01"/><circle cx="12" cy="12" r="9"/>',
  chev:      '<path d="M6 9l6 6 6-6"/>',
}

export const svg = (n, c = 'ico') => `<svg class="${c}" viewBox="0 0 24 24">${I[n] || ''}</svg>`
// The dark tone, both main bright tones and the accent.
const dots = id => `<span class="dots3">${(SCHEME_BY_ID[id] || SCHEMES[0]).dots.map(c => `<i style="background:${c}"></i>`).join('')}</span>`

export function mountDock(opts) {
  const dock = document.getElementById('dock')
  const fsBtn = document.getElementById('bFs')
  const info = document.getElementById('info'), infoBtn = document.getElementById('bInfo')
  infoBtn.innerHTML = svg('info')
  document.getElementById('creditChip').hidden = !CHIP_ENABLED
  const state = {
    sound: opts.sound || 'off',
    suggested: opts.suggested || '',   // last used source, marked in the menu while sound is off
    invite: false,   // nothing has played yet: the sound button asks for music
    cad: opts.cad || CAD_TYPES[0].id,
    theme: opts.theme,   // the scheme on screen: a cycle moves it
    cycle: {on: false, set: [], bars: 16},   // Cycle schemes. set = the schemes that take part
  }
  const groups = {
    sound: [
      {id: 'off', name: 'Off', icon: 'off'},
      ...AUDIO_SOURCES.map(s => ({id: s.id, name: s.name, icon: s.id, hint: s.hint})),
    ],
    cad: CAD_TYPES.map(t => ({id: t.id, name: t.name, icon: t.icon, world3d: !!t.world3d})),
    theme: SCHEMES.map(t => ({id: t.id, name: t.name})),
  }

  // Main control: how hard the picture reacts to the music.
  const slider = document.getElementById('rIntensity')
  function setIntensity(v) {
    slider.value = v
    slider.title = `Intensity ${Math.round(v * 100)}%: how hard the picture reacts. Double-click for 50%`
    slider.style.setProperty('--fill', `${v * 100}%`)
  }
  const changeIntensity = v => { setIntensity(v); opts.onIntensity && opts.onIntensity(v) }
  setIntensity(opts.intensity ?? 0.5)
  slider.addEventListener('input', () => changeIntensity(+slider.value))
  slider.addEventListener('dblclick', () => changeIntensity(0.5))
  slider.addEventListener('pointerup', () => slider.blur())   // hand the keyboard back to the shortcuts

  const item = k => groups[k].find(i => i.id === state[k]) || groups[k][0]

  function closeMenus() {
    // From inside the credits the keyboard goes back to their button, not to the top of the page.
    if (info.classList.contains('open') && info.contains(document.activeElement)) infoBtn.focus()
    dock.querySelectorAll('.pill.open').forEach(p => p.classList.remove('open'))
    infoBtn.setAttribute('aria-expanded', 'false')
  }

  function hasOpenMenu() {
    return !!dock.querySelector('.pill.open')
  }

  function renderFs() {
    if (!fsBtn) return
    const active = !!(document.fullscreenElement || document.webkitFullscreenElement)
    const label = fsBtn.querySelector('.pill-btn')
    if (label) label.innerHTML = svg(active ? 'fsExit' : 'fsEnter', 'ico')
    fsBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen')
    fsBtn.title = active ? 'Exit fullscreen (F)' : 'Fullscreen (F)'
  }

  /** The scheme menu. With the cycle on, every scheme has a second button: take part or not. */
  function schemeMenu() {
    const c = state.cycle
    return groups.theme.map(o => {
      const on = c.set.includes(o.id)
      return `<div class="opt-row"><button class="opt${o.id === state.theme ? ' sel' : ''}" data-v="${o.id}">${dots(o.id)}<span>${o.name}</span>${svg('check', 'ico check')}</button>${
        c.on ? `<button class="inc${on ? ' on' : ''}" data-inc="${o.id}" aria-pressed="${on}" title="${on ? 'In the cycle. Click to leave it out' : 'Not in the cycle. Click to add it'}" aria-label="${o.name} in the cycle">${svg('cycle')}</button>` : ''}</div>`
    }).join('') + `<div class="menu-div"></div>
          <button class="opt opt-sw" data-cycle role="switch" aria-checked="${c.on}" title="Next scheme on every drop and every ${c.bars} bars">${svg('cycle')}<span>Cycle schemes<small>drops + every ${c.bars} bars</small></span><i class="sw"></i></button>`
  }

  function render() {
    dock.querySelectorAll('.pill[data-key]').forEach(pill => {
      const k = pill.dataset.key
      const it = item(k)
      const btn = pill.querySelector('.pill-btn')
      if (k === 'sound') {
        const off = it.id === 'off'
        pill.classList.toggle('invite', state.invite)
        btn.setAttribute('aria-label', state.invite ? 'Add music: choose a sound source' : 'Sound source')
        btn.innerHTML = state.invite && off ? `${svg('music', 'ico note')}<span>Add music</span>${svg('chev', 'ico chev')}`
          : `<span class="live ${off ? 'off' : ''}"></span>${svg(it.icon)}<span>${it.name}</span>${svg('chev', 'ico chev')}`
      } else if (k === 'theme') {
        btn.innerHTML = `${dots(it.id)}<span>${it.name}</span>${state.cycle.on ? svg('cycle', 'ico cyc') : ''}${svg('chev', 'ico chev')}`
      } else {
        btn.innerHTML = `${svg(it.icon)}<span>${it.name}</span>${svg('chev', 'ico chev')}`
      }

      const menu = pill.querySelector('.dd-menu')
      let html = ''
      if (k === 'theme') html = schemeMenu()
      else {
        html = groups[k].map(o => {
          const sel = o.id === state[k]
          const lead = (k === 'sound' ? `<span class="live ${o.id === 'off' ? 'off' : ''}"></span>` : '') + svg(o.icon)
          const tag = k === 'sound' && state.sound === 'off' && o.id === state.suggested ? '<em class="tag">suggested</em>' : ''
          return `<button class="opt${sel ? ' sel' : ''}" data-v="${o.id}"${o.hint ? ` title="${o.hint}"` : ''}>${lead}<span>${o.name}</span>${tag}${svg('check', 'ico check')}</button>`
        }).join('')
      }
      menu.innerHTML = html
    })
    renderFs()
  }

  function set(k, v) {
    if (state[k] === v || !groups[k] || !groups[k].some(i => i.id === v)) return
    state[k] = v
    render()
  }

  /** Glow and pulse until there is music. */
  function setInvite(on) { if (state.invite !== on) { state.invite = on; render() } }

  function setCycle(on, set, bars) {
    const c = state.cycle, b = Math.round(bars)
    if (c.on === on && c.bars === b && c.set.join() === set.join()) return
    c.on = on; c.set = [...set]; c.bars = b
    render()
  }

  function suggest(id) { state.suggested = id; render() }

  dock.addEventListener('click', e => {
    // The cycle buttons leave the menu open. Rendering replaces them, so stop here.
    const inc = e.target.closest('[data-inc]')
    if (inc || e.target.closest('[data-cycle]')) {
      e.stopPropagation()
      const c = state.cycle
      let set = c.set
      if (inc) {
        const id = inc.dataset.inc
        set = set.includes(id) ? set.filter(x => x !== id) : [...set, id]
        if (set.length < 2) return   // a cycle needs two
      }
      opts.onCycle && opts.onCycle(inc ? c.on : !c.on, set)
      return
    }
    const opt = e.target.closest('.opt')
    if (opt) {
      const pill = opt.closest('.pill[data-key]')
      if (!pill) return
      const k = pill.dataset.key
      const v = opt.dataset.v
      state[k] = v
      render()
      pill.classList.remove('open')
      if (k === 'sound') opts.onSound && opts.onSound(v)
      if (k === 'cad') opts.onCad && opts.onCad(v)
      if (k === 'theme') opts.onTheme && opts.onTheme(v)
      return
    }
    if (fsBtn && e.target.closest('#bFs')) {
      closeMenus()
      opts.onFullscreen && opts.onFullscreen()
      return
    }
    if (e.target.closest('#bInfo')) {
      const show = !info.classList.contains('open')
      closeMenus()
      if (show) {
        info.classList.add('open')
        infoBtn.setAttribute('aria-expanded', 'true')
        document.getElementById('infoPanel').focus()
      }
      return
    }
    const btn = e.target.closest('.pill[data-key] > .pill-btn')
    if (btn) {
      const pill = btn.closest('.pill[data-key]')
      const wasOpen = pill.classList.contains('open')
      closeMenus()
      if (!wasOpen) pill.classList.add('open')
      e.stopPropagation()
    }
  })

  document.addEventListener('click', e => { if (!e.target.closest('#dock')) closeMenus() })
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus() })
  document.addEventListener('fullscreenchange', renderFs)
  document.addEventListener('webkitfullscreenchange', renderFs)

  // Render labels BEFORE computing liquid-glass lens dimensions so sizes are final immediately
  render()
  dock.querySelectorAll('.pill-bg').forEach(el => { try { glassify(el) } catch (e) {} })
  dock.querySelectorAll('.dd-menu').forEach(el => { try { glassify(el) } catch (e) {} })

  const open = new URLSearchParams(location.search).get('open')
  if (open) {
    const pill = dock.querySelector(`.pill[data-key="${open}"]`)
    if (pill) pill.classList.add('open')
  }
  return {set, suggest, setIntensity, setCycle, setInvite, get: () => ({...state}), closeMenus, hasOpenMenu, renderFs}
}

let fid = 0
function glassify(el) {
  if (!el || el.dataset.glassed) return
  el.dataset.glassed = '1'
  let svgEl = document.getElementById('glass-defs')
  if (!svgEl) {
    svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svgEl.id = 'glass-defs'
    svgEl.setAttribute('width', '0'); svgEl.setAttribute('height', '0')
    svgEl.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none'
    svgEl.innerHTML = '<defs></defs>'
    document.body.appendChild(svgEl)
  }
  const defs = svgEl.querySelector('defs')
  const id = 'lg' + (fid++)
  const f = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
  f.id = id
  f.setAttribute('filterUnits', 'userSpaceOnUse')
  f.setAttribute('primitiveUnits', 'userSpaceOnUse')
  f.setAttribute('color-interpolation-filters', 'sRGB')
  defs.appendChild(f)
  const scale = +(el.dataset.refract || 24)
  let lastW = 0, lastH = 0
  const upd = () => {
    const w = Math.max(2, Math.round(el.offsetWidth)), h = Math.max(2, Math.round(el.offsetHeight))
    if (w < 4 || h < 4 || w * h > 400000 || (w === lastW && h === lastH)) return
    lastW = w; lastH = h
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2)
    const bevel = Math.min(+(el.dataset.bevel || 16), w / 2, h / 2)
    const url = lensMap(w, h, r, bevel)
    f.setAttribute('x', 0); f.setAttribute('y', 0); f.setAttribute('width', w); f.setAttribute('height', h)
    f.innerHTML = `<feImage href="${url}" x="0" y="0" width="${w}" height="${h}" result="m" preserveAspectRatio="none"/>
      <feDisplacementMap in="SourceGraphic" in2="m" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/>`
  }
  const base = 'blur(18px) saturate(1.85) brightness(1.06)'
  el.style.backdropFilter = el.style.webkitBackdropFilter = `url(#${id}) ${base}`
  upd()
  let to
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight)
      if (w === lastW && h === lastH) return
      clearTimeout(to)
      to = setTimeout(upd, 60)
    }).observe(el)
  }
}

function lensMap(w, h, r, bevel) {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const x = c.getContext('2d'); const im = x.createImageData(w, h); const d = im.data
  const hw = w / 2, hh = h / 2
  const sd = (px, py) => {
    const qx = Math.abs(px) - (hw - r), qy = Math.abs(py) - (hh - r)
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0)
    return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r
  }
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const px = i + .5 - hw, py = j + .5 - hh, dist = -sd(px, py)
    let dx = 0, dy = 0
    if (dist < bevel && dist > -1) {
      const gx = sd(px + 1, py) - sd(px - 1, py), gy = sd(px, py + 1) - sd(px, py - 1)
      const gl = Math.hypot(gx, gy) || 1
      const t = 1 - Math.max(0, dist) / bevel
      const m = t * t * (3 - 2 * t)
      dx = gx / gl * m; dy = gy / gl * m
    }
    const k = (j * w + i) * 4
    d[k] = 128 + dx * 90; d[k + 1] = 128 + dy * 90; d[k + 2] = 128; d[k + 3] = 255
  }
  x.putImageData(im, 0, 0)
  return c.toDataURL()
}
