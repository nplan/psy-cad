// =====================================================================================
//  DEV TUNING PANEL (P or ?dev=1)
//  The Intensity slider on top, then knobs in three sections (vis type, music reactivity
//  with its detail knobs under Advanced, general) with live updates, a readout (key,
//  section of the song, colour scheme, swatch), named presets (save/load/rename/delete in
//  localStorage), and JSON export/import (copy, download, paste, file import).
// =====================================================================================
import {
  CAD_TYPES, LAYER_KEYS, KNOB_SECTIONS, KNOB_GROUPS, ALL_KNOBS, CHOICES, DEFAULTS, BUILTIN_PRESETS, AUDIO_SOURCES,
  serializeConfig, sanitizeConfig, getAllPresets, getActivePresetName, setActivePresetName,
  saveNamedPreset, renameNamedPreset, deleteNamedPreset, loadUserPresets, saveUserPresets,
  parseImportedJson,
} from './config.js'
import {SCHEMES} from './schemes.js'
import {svg} from './dock.js'

const fmtVal = (knob, v) => knob.fmt ? knob.fmt(v) : (+v).toFixed(knob.step < 0.01 ? 3 : 2)

export function mountPanel({
  cfg,
  onChange,
  onPalette,
  onCadType,
  onSelectSample,
  onToast,
  getSamples,
  getBoard,
  onSound,
  onNextInput,
  getSound,
}) {
  const root = document.getElementById('panel')
  if (!root) return null

  root.innerHTML = `
    <div class="p-head">
      <div>
        <div class="p-title">PSY-CAD TUNING</div>
        <div class="p-sub">P or ?dev=1 · double-click any slider to reset</div>
      </div>
      <button class="p-close" id="bClosePanel" title="Close (Esc)">✕</button>
    </div>

    <div class="p-meters" id="pMeters">
      <div class="p-m-top"><span id="pmSrc">OFF</span><span id="pmBpm">— BPM</span></div>
      <div class="p-m-top p-m-perf" title="Frame rate · display refresh · render scale · render size"><span id="pmFps">— FPS</span><span id="pmRes">—</span></div>
      <div class="p-m-top p-m-mood" title="Estimated key · section of the song · colour scheme"><span id="pmKey">— key</span><span id="pmVA">V — · A —</span><span id="pmHue">—°</span></div>
      <div class="p-swatch" id="pmSwatch" title="Current role colours"><i></i><i></i><i></i><i></i><i></i><i></i></div>
      <div class="p-bars" title="Loudness level and the three band groups that weight the line roles">
        <label><span>LV</span><i><b id="pmLevel"></b></i></label>
        <label><span>LO</span><i><b id="pmLo"></b></i></label>
        <label><span>MI</span><i><b id="pmMi"></b></i></label>
        <label><span>HI</span><i><b id="pmHi"></b></i></label>
      </div>
    </div>

    <section class="p-card p-main" id="pMain" aria-label="Intensity"></section>

    <section class="p-card">
      <h3>PRESETS</h3>
      <div class="p-row">
        <select id="pPresetSel" aria-label="Preset"></select>
        <span class="p-badge" id="pDirtyBadge" hidden>edited</span>
      </div>
      <div class="p-row">
        <input id="pPresetName" type="text" placeholder="Preset name…" maxlength="48" autocomplete="off">
      </div>
      <div class="p-btns">
        <button id="bPresetSave" class="accent">Save</button>
        <button id="bPresetRename">Rename</button>
        <button id="bPresetDelete">Delete</button>
        <button id="bPresetReset">Reset</button>
      </div>
      <div class="p-btns p-json-bar">
        <button id="bJsonCopy">Copy JSON</button>
        <button id="bJsonDl">Download</button>
        <button id="bJsonToggle">Import / Paste</button>
      </div>
      <div class="p-json-box" id="pJsonBox" hidden>
        <textarea id="pJsonText" spellcheck="false" placeholder="Paste settings or preset JSON here…"></textarea>
        <div class="p-btns">
          <button id="bJsonApply" class="accent">Apply JSON</button>
          <button id="bJsonFile">Load .json</button>
          <button id="bJsonAll">Export All</button>
        </div>
        <input id="fJsonImport" type="file" accept=".json,application/json">
      </div>
    </section>

    <section class="p-card">
      <h3>WORLD &amp; COLOURS</h3>
      <label class="p-field"><span>World</span><select id="selCadType"></select></label>
      <label class="p-field"><span>Model</span><select id="selSample"></select></label>
      <label class="p-field"><span>Scheme</span><select id="selPalette"></select></label>
    </section>

    <div id="pKnobGroups"></div>
  `

  const $ = id => root.querySelector('#' + id)
  const knobContainer = $('pKnobGroups')

  // Build the sections -> groups -> sliders. Vis-type groups open only for their world;
  // the PCB group also carries the layer toggles.
  const knobHtml = k => `
          <label class="p-knob" title="${k.hint ? esc(k.hint) + ' · ' : ''}Double-click slider to reset to ${fmtVal(k, k.def)}">
            <span>${k.label}</span>
            <input type="range" id="r_${k.key}" min="${k.min}" max="${k.max}" step="${k.step}">
            <em id="v_${k.key}"></em>
          </label>`
  const worldsOf = g => g.worlds || (g.world ? [g.world] : null)
  const groupHtml = g => `
    <details class="p-group" ${!worldsOf(g) || worldsOf(g).includes(cfg.cadType) ? 'open' : ''} data-group="${g.id}" ${worldsOf(g) ? `data-world="${worldsOf(g).join(' ')}"` : ''}>
      <summary>
        <span>${g.title.toUpperCase()}</span>
        <button type="button" class="p-greset" data-reset-group="${g.id}" title="Reset ${g.title}">↺</button>
      </summary>
      <div class="p-knobs">
        ${CHOICES.filter(c => c.group === g.id && !c.hidden).map(c => `
          <label class="p-field" title="${esc(c.hint)}"><span>${c.label}</span><select id="c_${c.key}">${c.options.map(o => `<option value="${o.id}">${o.name}</option>`).join('')}</select></label>
        `).join('')}
        ${g.knobs.filter(k => !k.hidden).map(knobHtml).join('')}
      </div>
      ${g.world === 'pcb3d' ? '<div class="p-sub-h">LAYERS SHOWN</div><div class="p-checks" id="layerChecks"></div>' : ''}
    </details>`
  const audioHtml = `
    <details class="p-group" open id="audioInput">
      <summary><span>AUDIO INPUT</span></summary>
      <div class="p-srcs">
        ${AUDIO_SOURCES.map(s => `
          <button type="button" class="p-src" data-src="${s.id}">${svg(s.id)}<span><b>${s.name}</b><small>${s.hint}</small></span><em class="tag"></em></button>`).join('')}
      </div>
      <div class="p-btns" id="audioStopRow" hidden><button type="button" id="bAudioStop">Stop listening</button><button type="button" id="bAudioNext" title="Switch to the next connected input">Change device</button></div>
    </details>`
  $('pMain').innerHTML = KNOB_GROUPS.find(g => g.id === 'main').knobs.map(knobHtml).join('')
  const groupsOf = id => KNOB_GROUPS.filter(g => g.section === id && !g.hidden).map(groupHtml).join('')
  knobContainer.innerHTML = KNOB_SECTIONS.map(sec => `
    <div class="p-section" data-section="${sec.id}">
      <h2 class="p-sec-h">${sec.title.toUpperCase()}</h2>
      ${sec.id === 'music' ? `${audioHtml}<details class="p-adv"><summary>ADVANCED</summary>${groupsOf(sec.id)}</details>` : groupsOf(sec.id)}
    </div>`).join('')

  $('selCadType').innerHTML = CAD_TYPES.map(t => `<option value="${t.id}">${t.name}</option>`).join('')
  $('selPalette').innerHTML = SCHEMES.map(p => `<option value="${p.id}">${p.name}</option>`).join('')
  $('layerChecks').innerHTML = LAYER_KEYS.map(k => `<label class="chk"><input type="checkbox" id="l_${k}"><span>${k}</span></label>`).join('')

  let activePreset = getActivePresetName()

  function presetMatchesCurrent(name) {
    const {all} = getAllPresets()
    const target = all[name]
    if (!target) return false
    const cur = serializeConfig(cfg)
    for (const k of ALL_KNOBS) {
      if (Math.abs((cur[k.key] ?? 0) - (target[k.key] ?? 0)) > 1e-3) return false
    }
    if (cur.palette !== target.palette || cur.cycleSet.join() !== target.cycleSet.join()) return false
    for (const c of CHOICES) if (!c.local && cur[c.key] !== (target[c.key] ?? c.def)) return false
    for (const lk of LAYER_KEYS) if (!!cur.layers[lk] !== !!target.layers[lk]) return false
    return true
  }

  function renderPresetList() {
    const {all, user, builtins} = getAllPresets()
    if (!all[activePreset]) activePreset = 'Default'
    const sel = $('pPresetSel')
    const builtOpts = builtins.map(n => `<option value="${esc(n)}">${esc(n)}${user[n] ? ' (custom)' : ''}</option>`).join('')
    const userOnly = Object.keys(user).filter(n => !builtins.includes(n)).sort((a, b) => a.localeCompare(b))
    const userOpts = userOnly.length
      ? `<optgroup label="Saved Presets">${userOnly.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}</optgroup>`
      : ''
    sel.innerHTML = `<optgroup label="Built-in">${builtOpts}</optgroup>${userOpts}`
    sel.value = activePreset
    const isUser = !!user[activePreset]
    $('bPresetRename').disabled = !isUser
    $('bPresetDelete').disabled = !isUser
    $('pDirtyBadge').hidden = presetMatchesCurrent(activePreset)
    if (document.activeElement !== $('pPresetName')) $('pPresetName').value = activePreset
  }

  function applySettingsObject(next, {preserveDrawing = true} = {}) {
    const clean = sanitizeConfig(next, DEFAULTS)
    const prevPalette = cfg.palette
    const prevCad = cfg.cadType
    const prevSample = cfg.sampleId
    // Presets are looks: they never change where the sound comes from, the FPS cap, or whether the world was picked.
    const own = Object.fromEntries(CHOICES.filter(c => c.local).map(c => [c.key, cfg[c.key]]))
    Object.assign(cfg, clean, {audioSource: cfg.audioSource, audioDevice: cfg.audioDevice, worldChosen: cfg.worldChosen, ...own})
    if (preserveDrawing) {
      cfg.cadType = prevCad
      cfg.sampleId = prevSample
    }
    sync()
    if (cfg.palette !== prevPalette) onPalette(cfg.palette)
    if (!preserveDrawing && (cfg.cadType !== prevCad || cfg.sampleId !== prevSample)) {
      onCadType(cfg.cadType, cfg.sampleId)
    }
    onChange()
  }

  function renderSamples() {
    const list = getSamples ? getSamples() : []
    const cur = getBoard ? getBoard() : null
    $('selSample').innerHTML = list.map(s => `<option value="${esc(s.id)}">${esc(s.name)}${s.user ? ' (imported)' : ''}</option>`).join('')
    if (cur) $('selSample').value = cur.id
  }

  function sync() {
    $('selCadType').value = cfg.cadType
    $('selPalette').value = cfg.palette
    knobContainer.querySelectorAll('details[data-world]').forEach(el => { el.open = el.dataset.world.split(' ').includes(cfg.cadType) })
    for (const c of CHOICES) if (!c.hidden) $('c_' + c.key).value = cfg[c.key]
    for (const k of ALL_KNOBS) {
      const el = $('r_' + k.key)
      if (el) {
        el.value = cfg[k.key]
        $('v_' + k.key).textContent = fmtVal(k, cfg[k.key])
      }
    }
    for (const k of LAYER_KEYS) {
      const el = $('l_' + k)
      if (el) el.checked = !!cfg.layers[k]
    }
    renderSamples()
    renderPresetList()
    syncAudio()
  }

  // ---- Audio input picker ----
  function syncAudio() {
    const live = getSound()
    for (const b of root.querySelectorAll('.p-src')) {
      const id = b.dataset.src, on = id === live, hinted = live === 'off' && id === cfg.audioSource
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', on)
      b.querySelector('.tag').textContent = on ? 'live' : hinted ? 'suggested' : ''
    }
    $('audioStopRow').hidden = live === 'off'
    $('bAudioNext').hidden = live !== 'mic'
  }
  function showAudio() {
    $('audioInput').open = true
    $('audioInput').scrollIntoView({block: 'center'})
  }
  root.querySelectorAll('.p-src').forEach(b => b.addEventListener('click', () => onSound(b.dataset.src)))
  $('bAudioStop').addEventListener('click', () => onSound('off'))
  $('bAudioNext').addEventListener('click', onNextInput)

  for (const c of CHOICES) {
    if (c.hidden) continue
    $('c_' + c.key).addEventListener('change', e => {
      cfg[c.key] = e.target.value
      $('pDirtyBadge').hidden = presetMatchesCurrent(activePreset)
      onChange()
    })
  }

  // ---- Wire knob sliders ----
  for (const k of ALL_KNOBS) {
    const el = $('r_' + k.key)
    if (!el) continue   // hidden: a setting without a slider
    el.addEventListener('input', e => {
      cfg[k.key] = +e.target.value
      $('v_' + k.key).textContent = fmtVal(k, cfg[k.key])
      $('pDirtyBadge').hidden = presetMatchesCurrent(activePreset)
      onChange()
    })
    el.addEventListener('dblclick', () => {
      cfg[k.key] = k.def
      el.value = k.def
      $('v_' + k.key).textContent = fmtVal(k, k.def)
      $('pDirtyBadge').hidden = presetMatchesCurrent(activePreset)
      onChange()
    })
  }

  // Group reset buttons
  knobContainer.querySelectorAll('[data-reset-group]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation()
      const grp = KNOB_GROUPS.find(g => g.id === btn.dataset.resetGroup)
      if (!grp) return
      for (const c of CHOICES) if (c.group === grp.id) cfg[c.key] = c.def
      for (const k of grp.knobs) cfg[k.key] = k.def
      sync(); onChange()
      onToast(`Reset ${grp.title}`)
    })
  })

  // Layers shown
  for (const k of LAYER_KEYS) {
    $('l_' + k).addEventListener('change', e => {
      cfg.layers[k] = e.target.checked
      $('pDirtyBadge').hidden = presetMatchesCurrent(activePreset)
      onChange()
    })
  }

  // Drawing / theme selectors
  $('selCadType').addEventListener('change', e => onCadType(e.target.value))
  $('selSample').addEventListener('change', e => onSelectSample(e.target.value))
  $('selPalette').addEventListener('change', e => {
    cfg.palette = e.target.value
    onPalette(cfg.palette)
    $('pDirtyBadge').hidden = presetMatchesCurrent(activePreset)
    onChange()
  })
  $('bClosePanel').addEventListener('click', () => document.body.classList.remove('panel'))

  // ---- Preset controls ----
  $('pPresetSel').addEventListener('change', e => {
    const name = e.target.value
    const {all} = getAllPresets()
    if (!all[name]) return
    activePreset = name
    setActivePresetName(name)
    applySettingsObject(all[name], {preserveDrawing: true})
    $('pPresetName').value = name
    onToast(`Loaded preset "${name}"`)
  })

  $('bPresetSave').addEventListener('click', () => {
    const name = $('pPresetName').value.trim() || activePreset || 'My Preset'
    try {
      activePreset = saveNamedPreset(name, cfg)
      renderPresetList()
      onToast(`Saved preset "${activePreset}"`)
    } catch (e) { onToast(e.message || String(e), 4000) }
  })

  $('bPresetRename').addEventListener('click', () => {
    const newName = $('pPresetName').value.trim()
    if (!newName || newName === activePreset) { onToast('Type a new name in the field first'); return }
    try {
      activePreset = renameNamedPreset(activePreset, newName)
      renderPresetList()
      onToast(`Renamed preset to "${activePreset}"`)
    } catch (e) { onToast(e.message || String(e), 4000) }
  })

  $('bPresetDelete').addEventListener('click', () => {
    const victim = activePreset
    try {
      const ok = deleteNamedPreset(victim)
      if (!ok) { onToast('Select a saved preset to delete'); return }
      activePreset = 'Default'
      const {all} = getAllPresets()
      applySettingsObject(all.Default, {preserveDrawing: true})
      onToast(`Deleted preset "${victim}"`)
    } catch (e) { onToast(e.message || String(e), 4000) }
  })

  $('bPresetReset').addEventListener('click', () => {
    activePreset = 'Default'
    setActivePresetName('Default')
    applySettingsObject(BUILTIN_PRESETS.Default, {preserveDrawing: true})
    onToast('Reset all knobs to Default')
  })

  // ---- JSON Export / Import ----
  const currentJson = () => JSON.stringify(serializeConfig(cfg), null, 2)

  $('bJsonCopy').addEventListener('click', async () => {
    const s = currentJson()
    $('pJsonText').value = s
    try {
      await navigator.clipboard.writeText(s)
      onToast('Copied settings JSON to clipboard')
    } catch (e) {
      $('pJsonBox').hidden = false
      $('pJsonText').select()
      onToast('Clipboard blocked — JSON shown below to copy')
    }
  })

  $('bJsonDl').addEventListener('click', () => {
    const slug = (activePreset || 'psycad').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'preset'
    const payload = JSON.stringify({name: activePreset || 'Custom', settings: serializeConfig(cfg)}, null, 2)
    const blob = new Blob([payload], {type: 'application/json'})
    const url = URL.createObjectURL(blob)
    const a = Object.assign(document.createElement('a'), {href: url, download: `psycad-${slug}.json`})
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    onToast(`Downloaded psycad-${slug}.json`)
  })

  $('bJsonToggle').addEventListener('click', () => {
    const box = $('pJsonBox')
    box.hidden = !box.hidden
    if (!box.hidden && !$('pJsonText').value.trim()) $('pJsonText').value = currentJson()
  })

  $('bJsonAll').addEventListener('click', async () => {
    const user = loadUserPresets()
    const payload = JSON.stringify({
      active: activePreset,
      presets: {...user, [activePreset]: serializeConfig(cfg)},
    }, null, 2)
    $('pJsonText').value = payload
    $('pJsonBox').hidden = false
    try {
      await navigator.clipboard.writeText(payload)
      onToast('Copied all presets JSON to clipboard')
    } catch (e) {
      onToast('All presets JSON ready below')
    }
  })

  function handleImportText(text) {
    try {
      const res = parseImportedJson(text)
      if (res.kind === 'bundle') {
        const user = loadUserPresets()
        Object.assign(user, res.presets)
        saveUserPresets(user)
        activePreset = res.active
        setActivePresetName(activePreset)
        applySettingsObject(res.presets[activePreset], {preserveDrawing: true})
        onToast(`Imported ${Object.keys(res.presets).length} presets · loaded "${activePreset}"`)
      } else if (res.kind === 'named') {
        activePreset = saveNamedPreset(res.name, res.settings)
        applySettingsObject(res.settings, {preserveDrawing: true})
        onToast(`Imported & saved preset "${activePreset}"`)
      } else {
        applySettingsObject(res.settings, {preserveDrawing: true})
        onToast('Applied imported settings JSON')
      }
      renderPresetList()
    } catch (e) {
      onToast('Invalid JSON: ' + (e.message || e), 5000)
    }
  }

  $('bJsonApply').addEventListener('click', () => handleImportText($('pJsonText').value))
  $('bJsonFile').addEventListener('click', () => $('fJsonImport').click())
  $('fJsonImport').addEventListener('change', async e => {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f) return
    const text = await f.text()
    $('pJsonText').value = text
    handleImportText(text)
  })

  const swatch = [...$('pmSwatch').children]
  // Touch the DOM only when a value has changed: this runs many times a second.
  const M = {}
  for (const id of ['pmFps', 'pmRes', 'pmSrc', 'pmBpm', 'pmKey', 'pmVA', 'pmHue', 'pmLevel', 'pmLo', 'pmMi', 'pmHi']) M[id] = {el: $(id), was: null}
  const put = (id, text) => { const m = M[id]; if (m.was !== text) { m.was = text; m.el.textContent = text } }
  const pct = (id, v) => {
    const m = M[id], w = Math.max(0, Math.min(100, Math.round(v * 100)))
    if (m.was !== w) { m.was = w; m.el.style.width = w + '%' }
  }
  const cssRgb = c => `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`

  function updateMeters(a, label, perf, mood, club) {
    if (!document.body.classList.contains('panel')) return
    if (perf) {
      put('pmFps', `${Math.round(perf.fps)} FPS · ${Math.round(perf.refreshHz)} Hz`)
      put('pmRes', `${Math.round(perf.quality * 100)}% · ${perf.w}×${perf.h}`)
    }
    put('pmSrc', label || 'OFF')
    const bpm = club ? club.bpm : a.bpm, coast = club ? club.coasting : a.bpmCoasting
    put('pmBpm', bpm ? `${Math.round(bpm)} BPM${coast ? ' · coast' : ''}` : '— BPM')
    if (!mood) return
    const k = mood.key
    put('pmKey', k && mood.live > 0.05 ? `${k.name} ${k.mode === 'minor' ? 'minor' : 'major'}` : 'resting')
    put('pmVA', club ? club.section.toUpperCase() : `V ${mood.valence.toFixed(2)} · A ${mood.arousal.toFixed(2)}`)
    put('pmHue', club ? club.schemeName : `${Math.round(((mood.hue % 360) + 360) % 360)}°`)
    pct('pmLevel', mood.level)
    pct('pmLo', mood.bands[0]); pct('pmMi', mood.bands[1]); pct('pmHi', mood.bands[2])
    const cols = window.__viz && window.__viz.mood ? (window.__viz.mood() || {}).colors : null
    if (cols) for (let i = 0; i < swatch.length && i < cols.length; i++) swatch[i].style.background = cssRgb(cols[i])
  }

  sync()
  return {sync, syncAudio, showAudio, renderSamples, renderPresetList, updateMeters}
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]))
}
