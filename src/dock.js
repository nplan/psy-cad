// =====================================================================================
//  DOCK — three separate floating liquid-glass pills (Sound, CAD type, Theme)
//  plus a floating liquid-glass Fullscreen button at bottom center.
//  Includes fix for pill background compositing pop (no filter transition on #dock).
// =====================================================================================
import {CAD_TYPES, PALETTES, PALETTE_LIST} from './config.js'

const I = {
  off:       '<path d="M4 9.5h3l4-3.5v12l-4-3.5H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
  mic:       '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21M9 21h6"/>',
  tab:       '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 8.5h18M6 6.5h.01M8.5 6.5h.01"/><path d="M7 14.5h1.5l1.2-2.5 2 5 1.6-3.5 1.2 1H17"/>',
  pcb3d:     '<path d="M12 3L3 7.8 12 12.6 21 7.8 12 3z"/><path d="M3 12l9 4.8L21 12"/><path d="M3 16.2L12 21l9-4.8"/>',
  cern:      '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.4"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3"/>',
  tables:    '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9h17M3.5 14h17M9 9v10.5M14.5 9v10.5"/>',
  pcb:       '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 7V3.5M14 7V3.5M10 20.5V17M14 20.5V17M7 10H3.5M7 14H3.5M20.5 10H17M20.5 14H17"/><circle cx="12" cy="12" r="1.3"/>',
  schematic: '<circle cx="6" cy="7" r="1.6"/><circle cx="18" cy="12" r="1.6"/><circle cx="8" cy="18" r="1.6"/><path d="M7.4 7.8L16.5 11.2M7.2 8.6L7.6 16.4M9.6 17.6L16.6 13"/>',
  chip:      '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M8 4v16M12 4v16M16 4v16M4 8h16M4 12h16M4 16h16" opacity=".55"/>',
  mech:      '<circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="1.8"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>',
  plan:      '<path d="M3.5 4h17v16h-17z"/><path d="M3.5 12h6M13 4v6M13 13.5V20M9.5 12a3.5 3.5 0 013.5 3.5"/>',
  topo:      '<path d="M4 16c2-4 4-4 6 0s4 4 6 0 4-4 4 0"/><path d="M4 11c2-3 4-3 6 0s4 3 6 0 4-3 4 0"/><path d="M4 6.5c2-2 4-2 6 0s4 2 6 0 4-2 4 0"/>',
  csv:       '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16M4 14h16M9 4v16M14 4v16"/>',
  upload:    '<path d="M12 16V5M7.5 9.5L12 5l4.5 4.5M5 19h14"/>',
  fsEnter:   '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  fsExit:    '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  check:     '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  chev:      '<path d="M6 9l6 6 6-6"/>',
}

const svg = (n, c = 'ico') => `<svg class="${c}" viewBox="0 0 24 24">${I[n] || ''}</svg>`
const dots = id => {
  const p = PALETTES[id] || PALETTES.neon
  return `<span class="dots3"><i style="background:${p.topA}"></i><i style="background:${p.botB}"></i><i style="background:${p.pad}"></i></span>`
}

export function mountDock(opts) {
  const dock = document.getElementById('dock')
  const fsBtn = document.getElementById('bFs')
  const state = {
    sound: opts.sound || 'off',
    cad: opts.cad || 'pcb3d',
    theme: opts.theme || 'neon',
  }
  const groups = {
    sound: [
      {id: 'off', name: 'Off', icon: 'off'},
      {id: 'mic', name: 'Mic', icon: 'mic'},
      {id: 'tab', name: 'Tab', icon: 'tab'},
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
        const flyWorlds = groups.cad.filter(o => o.world3d)
        const classic2d = groups.cad.filter(o => !o.world3d)
        const optHtml = o => {
          const sel = o.id === state.cad
          return `<button class="opt${sel ? ' sel' : ''}" data-v="${o.id}">${svg(o.icon)}<span>${o.name}</span>${svg('check', 'ico check')}</button>`
        }
        html += `<div class="menu-lbl">3D Fly-Through</div>`
        html += flyWorlds.map(optHtml).join('')
        html += `<div class="menu-div"></div><div class="menu-lbl">Classic 2D</div>`
        html += classic2d.map(optHtml).join('')
        html += `<div class="menu-div"></div><button class="opt opt-import" data-action="import">${svg('upload')}<span>Import file…</span></button>`
      } else {
        html = groups[k].map(o => {
          const sel = o.id === state[k]
          const lead = k === 'theme'
            ? dots(o.id)
            : (k === 'sound' ? `<span class="live ${o.id === 'off' ? 'off' : ''}"></span>` : '') + svg(o.icon)
          return `<button class="opt${sel ? ' sel' : ''}" data-v="${o.id}">${lead}<span>${o.name}</span>${svg('check', 'ico check')}</button>`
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

  dock.addEventListener('click', e => {
    const imp = e.target.closest('[data-action="import"]')
    if (imp) {
      closeMenus()
      opts.onImport && opts.onImport()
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
  return {set, get: () => ({...state}), closeMenus, hasOpenMenu, renderFs}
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
