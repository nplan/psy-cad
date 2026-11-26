// =====================================================================================
//  DEV TUNING PANEL (P or ?dev=1)
//  Grouped knobs with live updates, named presets (save/load/rename/delete in
//  localStorage), and JSON export/import (copy, download, paste, file import).
// =====================================================================================
import {
  CAD_TYPES, PALETTE_LIST, LAYER_KEYS, KNOB_GROUPS, ALL_KNOBS, DEFAULTS, BUILTIN_PRESETS, is3DType,
  serializeConfig, sanitizeConfig, getAllPresets, getActivePresetName, setActivePresetName,
  saveNamedPreset, renameNamedPreset, deleteNamedPreset, loadUserPresets, saveUserPresets,
  parseImportedJson,
} from './config.js'
import {LAYER_TYPES} from './gerber.js'

const fmtVal = (knob, v) => knob.fmt ? knob.fmt(v) : (+v).toFixed(knob.step < 0.01 ? 3 : 2)

export function mountPanel({
  cfg,
  onChange,
  onPalette,
  onCadType,
  onSelectSample,
  onImportDrawing,
  onResChange,
  onLayerOverride,
  onToast,
  getSamples,
  getBoard,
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
      <div class="p-bars">
        <label><span>B</span><i><b id="pmBass"></b></i></label>
        <label><span>M</span><i><b id="pmMid"></b></i></label>
        <label><span>H</span><i><b id="pmHigh"></b></i></label>
        <label><span>K</span><i><b id="pmKick"></b></i></label>
      </div>
    </div>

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
      <h3>DRAWING &amp; THEME</h3>
      <label class="p-field"><span>World / CAD</span><select id="selCadType"></select></label>
      <label class="p-field"><span>Drawing</span><select id="selSample"></select></label>
      <label class="p-field"><span>Theme</span><select id="selPalette"></select></label>
      <label class="p-field" id="rowTexRes"><span>Texture res</span><select id="selRes"><option value="2048">2048 px</option><option value="3072">3072 px</option><option value="4096">4096 px</option></select></label>
      <div class="p-btns">
        <button id="bPanelImport">Import drawing file…</button>
      </div>
    </section>

    <div id="pKnobGroups"></div>

    <details class="p-group" open>
      <summary><span>LAYERS SHOWN</span></summary>
      <div class="p-checks" id="layerChecks"></div>
    </details>

    <details class="p-group" id="pGerberAssign" hidden>
      <summary><span>GERBER LAYER ASSIGNMENT</span></summary>
      <table id="layerTable"></table>
      <p class="p-hint">Override auto-detected Gerber layer types; the board re-renders immediately.</p>
    </details>
  `

  const $ = id => root.querySelector('#' + id)
  const knobContainer = $('pKnobGroups')

  // Build grouped knob sliders (collapse 2D-only groups by default when in 3D fly-through)
  knobContainer.innerHTML = KNOB_GROUPS.map(g => `
    <details class="p-group" ${g.only2d ? '' : 'open'} data-group="${g.id}" ${g.only2d ? 'data-only2d="1"' : ''}>
      <summary>
        <span>${g.title.toUpperCase()}</span>
        <button type="button" class="p-greset" data-reset-group="${g.id}" title="Reset ${g.title}">↺</button>
      </summary>
      <div class="p-knobs">
        ${g.knobs.map(k => `
          <label class="p-knob" title="Double-click slider to reset to ${fmtVal(k, k.def)}">
            <span>${k.label}</span>
            <input type="range" id="r_${k.key}" min="${k.min}" max="${k.max}" step="${k.step}">
            <em id="v_${k.key}"></em>
          </label>
        `).join('')}
      </div>
    </details>
  `).join('')

  const flyTypes = CAD_TYPES.filter(t => t.world3d)
  const classicTypes = CAD_TYPES.filter(t => !t.world3d)
  $('selCadType').innerHTML =
    `<optgroup label="3D Fly-Through">${flyTypes.map(t => `<option value="${t.id}">${t.name}</option>`).join('')}</optgroup>` +
    `<optgroup label="Classic 2D">${classicTypes.map(t => `<option value="${t.id}">${t.name}</option>`).join('')}</optgroup>`
  $('selPalette').innerHTML = PALETTE_LIST.map(p => `<option value="${p.id}">${p.name}</option>`).join('')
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
    if (cur.palette !== target.palette) return false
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
    const prevRes = cfg.textureRes
    const prevCad = cfg.cadType
    const prevSample = cfg.sampleId
    Object.assign(cfg, clean)
    if (preserveDrawing) {
      cfg.cadType = prevCad
      cfg.sampleId = prevSample
    }
    sync()
    if (cfg.palette !== prevPalette) onPalette(cfg.palette)
    if (!preserveDrawing && (cfg.cadType !== prevCad || cfg.sampleId !== prevSample)) {
      onCadType(cfg.cadType, cfg.sampleId)
    }
    if (cfg.textureRes !== prevRes) onResChange(cfg.textureRes)
    onChange()
  }

  function renderSamples() {
    const list = getSamples ? getSamples() : []
    const cur = getBoard ? getBoard() : null
    $('selSample').innerHTML = list.map(s => `<option value="${esc(s.id)}">${esc(s.name)}${s.user ? ' (imported)' : ''}</option>`).join('')
    if (cur) $('selSample').value = cur.id
  }

  function renderLayerTable() {
    const b = getBoard ? getBoard() : null
    const wrap = $('pGerberAssign')
    if (!b || !b.isGerber || !b.layers || !b.layers.length) {
      wrap.hidden = true
      return
    }
    wrap.hidden = false
    $('layerTable').innerHTML = b.layers.map(l =>
      `<tr><td title="${esc(l.name)}">${esc(l.name)}</td><td><select data-f="${encodeURIComponent(l.name)}">${LAYER_TYPES.map(t => `<option ${t === l.type ? 'selected' : ''}>${t}</option>`).join('')}</select>${l.manual ? ' ✎' : ''}</td></tr>`
    ).join('')
    $('layerTable').querySelectorAll('select').forEach(s => {
      s.onchange = e => onLayerOverride(decodeURIComponent(e.target.dataset.f), e.target.value)
    })
  }

  function sync() {
    $('selCadType').value = cfg.cadType
    $('selPalette').value = cfg.palette
    $('selRes').value = String(cfg.textureRes)
    const in3d = is3DType(cfg.cadType)
    const rowRes = $('rowTexRes')
    if (rowRes) rowRes.hidden = in3d
    knobContainer.querySelectorAll('[data-only2d="1"]').forEach(el => { el.hidden = in3d })
    const flyGrp = knobContainer.querySelector('[data-group="fly"]')
    if (flyGrp) flyGrp.hidden = !in3d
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
  }

  // ---- Wire knob sliders ----
  for (const k of ALL_KNOBS) {
    const el = $('r_' + k.key)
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
  $('selRes').addEventListener('change', e => {
    cfg.textureRes = +e.target.value
    onChange()
    onResChange(cfg.textureRes)
  })
  $('bPanelImport').addEventListener('click', () => onImportDrawing())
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

  function updateMeters(a, label) {
    if (!document.body.classList.contains('panel')) return
    $('pmSrc').textContent = label || 'OFF'
    $('pmBpm').textContent = a.bpm ? `${Math.round(a.bpm)} BPM` : '— BPM'
    $('pmBass').style.width = Math.min(100, Math.round(a.bass * 100)) + '%'
    $('pmMid').style.width = Math.min(100, Math.round(a.mid * 100)) + '%'
    $('pmHigh').style.width = Math.min(100, Math.round(a.high * 100)) + '%'
    $('pmKick').style.width = Math.min(100, Math.round(a.kick * 100)) + '%'
  }

  sync()
  return {sync, renderSamples, renderLayerTable, renderPresetList, updateMeters}
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]))
}
