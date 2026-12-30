// =====================================================================================
//  DOCK — three separate floating liquid-glass pills (Sound, CAD type, Theme)
//  plus a floating liquid-glass Fullscreen button at bottom center.
//  Includes fix for pill background compositing pop (no filter transition on #dock).
// =====================================================================================
import {CAD_TYPES, PALETTES, PALETTE_LIST, AUDIO_SOURCES} from './config.js'

const I = {
  off:       '<path d="M4 9.5h3l4-3.5v12l-4-3.5H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
  mic:       '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21M9 21h6"/>',
  tab:       '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 8.5h18M6 6.5h.01M8.5 6.5h.01"/><path d="M7 14.5h1.5l1.2-2.5 2 5 1.6-3.5 1.2 1H17"/>',
  system:    '<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M8.5 20.5h7M12 16.5v4"/><path d="M8 9v2.5M10.7 7.5v5.5M13.4 8.5v3.5M16 9.5v1.5"/>',
  device:    '<path d="M9 3v5M15 3v5"/><path d="M6.5 8h11v3.5a5.5 5.5 0 01-11 0z"/><path d="M12 17v4"/>',
  pcb3d:     '<path d="M12 3L3 7.8 12 12.6 21 7.8 12 3z"/><path d="M3 12l9 4.8L21 12"/><path d="M3 16.2L12 21l9-4.8"/>',
  tables:    '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9h17M3.5 14h17M9 9v10.5M14.5 9v10.5"/>',
  mech:      '<circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="1.8"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>',
  drawing:   '<rect x="3" y="4.5" width="18" height="15" rx="1.5"/><path d="M13 19.5v-4.5h8"/><circle cx="8.5" cy="10.5" r="2.8"/><path d="M8.5 6.2v8.6M4.2 10.5h8.6"/>',
  code:      '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M9.5 9l-3 3 3 3M14.5 9l3 3-3 3"/>',
  fsEnter:   '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  fsExit:    '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  check:     '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  chev:      '<path d="M6 9l6 6 6-6"/>',
}

export const svg = (n, c = 'ico') => `<svg class="${c}" viewBox="0 0 24 24">${I[n] || ''}</svg>`
const dots = id => {
  const p = PALETTES[id] || PALETTES.mood
  return `<span class="dots3"><i style="background:${p.topA}"></i><i style="background:${p.botB}"></i><i style="background:${p.pad}"></i></span>`
}

export function mountDock(opts) {
  const dock = document.getElementById('dock')
  const fsBtn = document.getElementById('bFs')
  const state = {
    sound: opts.sound || 'off',
    suggested: opts.suggested || '',   // last used source, marked in the menu while sound is off
    cad: opts.cad || 'pcb3d',
    theme: opts.theme || 'mood',
  }
  const groups = {
    sound: [
      {id: 'off', name: 'Off', icon: 'off'},
      ...AUDIO_SOURCES.map(s => ({id: s.id, name: s.name, icon: s.id, hint: s.hint})),
    ],
    cad: CAD_TYPES.map(t => ({id: t.id, name: t.name, icon: t.icon, world3d: !!t.world3d})),
    theme: PALETTE_LIST.map(t => ({id: t.id, name: t.name})),
  }

  const item = k => groups[k].find(i => i.id === state[k]) || groups[k][0]

  function closeMenus() {
    dock.querySelectorAll('.pill.open').forEach(p => p.classList.remove('open'))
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

  function render() {
    dock.querySelectorAll('.pill[data-key]').forEach(pill => {
      const k = pill.dataset.key
      const it = item(k)
      const btn = pill.querySelector('.pill-btn')
      if (k === 'sound') {
        const liveCls = it.id === 'off' ? 'off' : ''
        btn.innerHTML = `<span class="live ${liveCls}"></span>${svg(it.icon)}<span>${it.name}</span>${svg('chev', 'ico chev')}`
      } else if (k === 'theme') {
        btn.innerHTML = `${dots(it.id)}<span>${it.name}</span>${svg('chev', 'ico chev')}`
      } else {
        btn.innerHTML = `${svg(it.icon)}<span>${it.name}</span>${svg('chev', 'ico chev')}`
      }

      const menu = pill.querySelector('.dd-menu')
      let html = ''
      if (k === 'cad') {
        html = groups.cad.map(o => {
          const sel = o.id === state.cad
          return `<button class="opt${sel ? ' sel' : ''}" data-v="${o.id}">${svg(o.icon)}<span>${o.name}</span>${svg('check', 'ico check')}</button>`
        }).join('')
      } else {
        html = groups[k].map(o => {
          const sel = o.id === state[k]
          const lead = k === 'theme'
            ? dots(o.id)
            : (k === 'sound' ? `<span class="live ${o.id === 'off' ? 'off' : ''}"></span>` : '') + svg(o.icon)
          const tag = k === 'sound' && state.sound === 'off' && o.id === state.suggested ? '<em class="tag">suggested</em>' : ''
          return `<button class="opt${sel ? ' sel' : ''}" data-v="${o.id}"${o.hint ? ` title="${o.hint}"` : ''}>${lead}<span>${o.name}</span>${tag}${svg('check', 'ico check')}</button>`
        }).join('')
      }
      menu.innerHTML = html
    })
    renderFs()
  }

  function set(k, v) {
    if (!groups[k] || !groups[k].some(i => i.id === v)) return
    state[k] = v
    render()
  }

  function suggest(id) { state.suggested = id; render() }

  dock.addEventListener('click', e => {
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
  return {set, suggest, get: () => ({...state}), closeMenus, hasOpenMenu, renderFs}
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
