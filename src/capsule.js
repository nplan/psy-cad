// Morphing capsule, docked at the bottom centre.
// Collapsed it is a glass pill. Hover (or keyboard) opens it into Sound, Drawing, Theme.
import {CAD_TYPES} from './cad.js'
import {THEMES} from './config.js'

const I = {
  wave: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/>',
  off: '<path d="M4 9.5h3l4-3.5v12l-4-3.5H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21M9 21h6"/>',
  tab: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 8.5h18M6 6.5h.01M8.5 6.5h.01"/><path d="M7 14.5h1.5l1.2-2.5 2 5 1.6-3.5 1.2 1H17"/>',
  pcb: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 7V3.5M14 7V3.5M10 20.5V17M14 20.5V17M7 10H3.5M7 14H3.5M20.5 10H17M20.5 14H17"/><circle cx="12" cy="12" r="1.3"/>',
  schematic: '<circle cx="6" cy="7" r="1.6"/><circle cx="18" cy="12" r="1.6"/><circle cx="8" cy="18" r="1.6"/><path d="M7.4 7.8L16.5 11.2M7.2 8.6L7.6 16.4M9.6 17.6L16.6 13"/>',
  mech: '<circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="1.8"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>',
  plan: '<path d="M3.5 4h17v16h-17z"/><path d="M3.5 12h6M13 4v6M13 13.5V20M9.5 12a3.5 3.5 0 013.5 3.5"/>',
  chip: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M8 4v16M12 4v16M16 4v16M4 8h16M4 12h16M4 16h16" opacity=".55"/>',
  topo: '<path d="M4 16c2-4 4-4 6 0s4 4 6 0 4-4 4 0"/><path d="M4 11c2-3 4-3 6 0s4 3 6 0 4-3 4 0"/><path d="M4 6.5c2-2 4-2 6 0s4 2 6 0 4-2 4 0"/>',
  csv: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16M4 14h16M9 4v16M14 4v16"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  chev: '<path d="M6 9l6 6 6-6"/>',
}
const svg = (n, c = 'ico') => `<svg class="${c}" viewBox="0 0 24 24">${I[n] || ''}</svg>`
const dots = t => `<span class="dots3"><i style="background:${t.top}"></i><i style="background:${t.bot}"></i><i style="background:${t.pad}"></i></span>`

function themeItem(id) {
  const t = THEMES[id]
  return {id, name: t.name, sub: t.sub, ...t}
}

export function mountCapsule(opts) {
  const cap = document.getElementById('cap')
  const full = document.getElementById('full')
  const state = {sound: 'off', cad: opts.cad || 'pcb', theme: opts.theme || 'currents'}
  const groups = {
    sound: {items: [{id: 'off', name: 'Off', icon: 'off'}, {id: 'mic', name: 'Mic', icon: 'mic'}, {id: 'tab', name: 'Tab', icon: 'tab'}]},
    cad: {items: CAD_TYPES.map(t => ({id: t.id, name: t.name, icon: t.icon, soon: !t.ready}))},
    theme: {items: Object.keys(THEMES).map(themeItem)},
  }
  const item = k => groups[k].items.find(i => i.id === state[k]) || groups[k].items[0]

  function fit() {
    cap.style.width = cap.classList.contains('expanded') ? (full.scrollWidth + 8) + 'px' : '236px'
  }
  function expand(on) {
    if (!on && cap.querySelector('.dd.open')) return
    cap.classList.toggle('expanded', !!on)
    fit()
  }
  function closeMenus() {
    cap.querySelectorAll('.dd.open').forEach(d => d.classList.remove('open'))
  }
  function dotsHtml() {
    const el = document.getElementById('dots')
    if (!el) return
    const cad = item('cad')
    el.innerHTML = `<span class="live ${state.sound === 'off' ? 'off' : ''}"></span>${svg(cad.icon, 'ico')}${dots(THEMES[state.theme])}`
  }
  function render() {
    cap.querySelectorAll('.dd').forEach(dd => {
      const k = dd.dataset.key
      const it = item(k)
      const btn = dd.querySelector('.dd-btn')
      btn.innerHTML = `${k === 'theme' ? dots(it) : (k === 'sound' ? `<span class="live ${it.id === 'off' ? 'off' : ''}"></span>` : '') + svg(it.icon)}<span>${it.name}</span>${svg('chev', 'ico chev')}`
      const menu = dd.querySelector('.dd-menu')
      menu.innerHTML = groups[k].items.map(o => {
        const sel = o.id === state[k]
        const body = k === 'theme'
          ? `${dots(o)}<span>${o.name}</span><span class="sub">${o.sub}</span>`
          : `${svg(o.icon)}<span>${o.name}</span>${o.soon ? '<span class="sub">soon</span>' : ''}`
        return `<button class="opt${sel ? ' sel' : ''}${o.soon ? ' soon' : ''}" data-v="${o.id}">${body}${svg('check', 'ico check')}</button>`
      }).join('')
    })
    dotsHtml()
    requestAnimationFrame(fit)
  }
  function set(k, v) {
    if (!groups[k].items.some(i => i.id === v)) return
    state[k] = v
    render()
  }

  cap.addEventListener('mouseenter', () => expand(true))
  cap.addEventListener('mouseleave', () => expand(false))
  cap.addEventListener('click', e => {
    const opt = e.target.closest('.opt')
    if (opt) {
      const dd = opt.closest('.dd')
      const k = dd.dataset.key
      const v = opt.dataset.v
      const chosen = groups[k].items.find(i => i.id === v)
      if (chosen && chosen.soon) { opts.onSoon && opts.onSoon(chosen); return }
      state[k] = v
      render()
      dd.classList.remove('open')
      if (k === 'sound') opts.onSound && opts.onSound(v)
      if (k === 'cad') opts.onCad && opts.onCad(v)
      if (k === 'theme') opts.onTheme && opts.onTheme(v)
      return
    }
    const btn = e.target.closest('.dd-btn')
    if (btn) {
      const dd = btn.closest('.dd')
      const open = dd.classList.contains('open')
      closeMenus()
      dd.classList.toggle('open', !open)
      e.stopPropagation()
    }
  })
  document.addEventListener('click', e => { if (!e.target.closest('#cap')) { closeMenus(); expand(false) } })
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeMenus(); expand(false) } })

  // Liquid-glass lens. The CSS glass still shows if this is too heavy or unsupported.
  try { glassify(cap.querySelector('.cap-bg')) } catch (e) { /* css glass is enough */ }
  cap.querySelectorAll('.dd-menu').forEach(el => { try { glassify(el) } catch (e) {} })

  render()
  if (/expand|open=/.test(location.search)) { cap.style.transition = 'none'; expand(true); requestAnimationFrame(() => { cap.style.transition = '' }) }
  const open = new URLSearchParams(location.search).get('open')
  if (open) { const dd = cap.querySelector(`.dd[data-key="${open}"]`); if (dd) { expand(true); dd.classList.add('open') } }
  return {set, get: () => ({...state}), expand, closeMenus}
}

let fid = 0
function glassify(el) {
  if (!el || el.dataset.glassed) return
  el.dataset.glassed = '1'
  let svg = document.getElementById('glass-defs')
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.id = 'glass-defs'
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0')
    svg.style.cssText = 'position:absolute;width:0;height:0'
    svg.innerHTML = '<defs></defs>'
    document.body.appendChild(svg)
  }
  const defs = svg.querySelector('defs')
  const id = 'lg' + (fid++)
  const f = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
  f.id = id
  f.setAttribute('filterUnits', 'userSpaceOnUse')
  f.setAttribute('primitiveUnits', 'userSpaceOnUse')
  f.setAttribute('color-interpolation-filters', 'sRGB')
  defs.appendChild(f)
  const scale = +(el.dataset.refract || 26)
  const upd = () => {
    const w = Math.max(2, Math.round(el.offsetWidth)), h = Math.max(2, Math.round(el.offsetHeight))
    if (w < 4 || h < 4 || w * h > 400000) return
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2)
    const bevel = Math.min(+(el.dataset.bevel || 16), w / 2, h / 2)
    const url = lensMap(w, h, r, bevel)
    f.setAttribute('x', 0); f.setAttribute('y', 0); f.setAttribute('width', w); f.setAttribute('height', h)
    f.innerHTML = `<feImage href="${url}" x="0" y="0" width="${w}" height="${h}" result="m" preserveAspectRatio="none"/>
      <feDisplacementMap in="SourceGraphic" in2="m" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/>`
  }
  const base = 'blur(18px) saturate(1.8) brightness(1.06)'
  el.style.backdropFilter = el.style.webkitBackdropFilter = `url(#${id}) ${base}`
  upd()
  let to
  if (window.ResizeObserver) new ResizeObserver(() => { clearTimeout(to); to = setTimeout(upd, 80) }).observe(el)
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
