#!/usr/bin/env node
// Audio input picker, checked in the built page in headless Chrome.
//   node src/build.mjs && node tools/test-sources.mjs
// The browser's capture calls are replaced by fakes that return real MediaStreams (120 BPM
// pulses), so no permission prompt appears. What Chrome's own picker and macOS do is not
// covered here. Stills go to shots/sources/.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = path.join(ROOT, 'shots', 'sources')
const {chromium} = createRequire(path.join(ROOT, 'tools', 'package.json'))('playwright-core')
const ORIGIN = 'http://localhost:4599'   // never opened: every request is answered below

function fakes() {
  const t = window.__t = {calls: [], streams: [], mode: 'monitor', hold: null, labels: false,
    devices: [{id: 'default', label: 'Default - Mac Mic'}, {id: 'macmic', label: 'Mac Mic'}, {id: 'usb', label: 'USB <Line> In'}]}
  let ctx
  const make = async (label, surface) => {
    ctx = ctx || new AudioContext()
    const dest = ctx.createMediaStreamDestination(), s = new MediaStream()
    if (surface !== 'silent') {
      const osc = ctx.createOscillator(), g = ctx.createGain()
      osc.frequency.value = 60
      g.gain.value = 0
      for (let i = 0; i < 80; i++) { const at = ctx.currentTime + i * 0.5; g.gain.setValueAtTime(0.8, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.2) }
      osc.connect(g).connect(dest)
      osc.start()
      const a = dest.stream.getAudioTracks()[0]
      Object.defineProperty(a, 'label', {value: label})
      s.addTrack(a)
    }
    if (surface) {
      const v = document.createElement('canvas')
      v.getContext('2d')
      const track = v.captureStream().getVideoTracks()[0]
      track.getSettings = () => ({displaySurface: surface === 'silent' ? 'monitor' : surface})
      s.addTrack(track)
    }
    t.streams.push(s)
    return s
  }
  const md = navigator.mediaDevices
  md.getDisplayMedia = async o => {
    t.calls.push(['display', {...o, controller: !!o.controller}])
    if (t.hold) await t.hold
    if (t.mode === 'cancel') throw new DOMException('Permission denied', 'NotAllowedError')
    return make('screen', t.mode)
  }
  md.getUserMedia = async o => {
    t.calls.push(['user', o])
    t.labels = true
    const id = o.audio.deviceId && o.audio.deviceId.exact
    return make(id ? t.devices.find(d => d.id === id).label : 'Default')
  }
  md.enumerateDevices = async () => t.devices.map(d => ({kind: 'audioinput', deviceId: t.labels ? d.id : '', label: t.labels ? d.label : ''}))
}

let browser
try { browser = await chromium.launch({channel: 'chrome', headless: true, args: ['--use-angle=metal']}) } catch { browser = await chromium.launch({headless: true}) }
try {
  const context = await browser.newContext({viewport: {width: 1280, height: 800}})
  await context.route('**/*', route => {
    let p = new URL(route.request().url()).pathname
    if (p === '/') p = '/index.html'
    const file = path.join(ROOT, p.startsWith('/data/') ? 'public' + p : p)
    return fs.existsSync(file) ? route.fulfill({path: file}) : route.fulfill({status: 404, body: ''})
  })
  await context.addInitScript(fakes)
  const page = await context.newPage(), errors = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => m.type() === 'error' && errors.push(m.text()))

  const open = async q => { await page.goto(`${ORIGIN}/?${q}`); await page.waitForFunction(() => window.__viz && window.__viz.ready, null, {timeout: 45000}) }
  const src = id => page.locator(`.p-src[data-src=${id}]`)
  const sound = kind => page.waitForFunction(k => window.__viz.engine.kind === k, kind, {timeout: 5000})
  const label = () => page.evaluate(() => window.__viz.engine.label)
  const toast = () => page.locator('#toast').textContent()
  const live = () => page.evaluate(() => window.__t.streams.map(s => s.getTracks().filter(t => t.readyState === 'live').length))
  const onlyLastLive = async () => { const n = await live(); assert(n.at(-1) > 0, 'the new stream is live'); assert(n.slice(0, -1).every(x => x === 0), `older streams are stopped: ${n}`) }
  const set = o => page.evaluate(x => Object.assign(window.__t, x), o)
  const shot = name => page.screenshot({path: path.join(SHOTS, name)})
  const step = async (name, fn) => { await fn(); console.log('ok  ' + name) }
  fs.mkdirSync(SHOTS, {recursive: true})

  await step('?audio=system is a suggestion and never starts by itself', async () => {
    await open('audio=system&open=sound')
    assert.match(await page.locator('.opt[data-v=system]').textContent(), /suggested/)
    assert.equal(await page.evaluate(() => window.__t.calls.length), 0)
    await page.waitForTimeout(500)
    await shot('dock.png')
  })

  await step('system audio: options, label, video off, fullscreen hint', async () => {
    await page.locator('.opt[data-v=system]').click()
    await sound('system')
    const [, o] = await page.evaluate(() => window.__t.calls[0])
    assert.deepEqual(o, {
      video: {displaySurface: 'monitor'}, audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false},
      systemAudio: 'include', windowAudio: 'system', selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', controller: true,
    })
    assert.equal(await label(), 'SYSTEM AUDIO')
    assert.equal(await page.evaluate(() => window.__t.streams[0].getVideoTracks()[0].enabled), false)
    await page.waitForTimeout(700)
    await shot('hint.png')
    await page.locator('#hint').click()
    await page.waitForFunction(() => document.fullscreenElement)
    await page.locator('#hint').waitFor({state: 'hidden'})
    await page.keyboard.press('f')
    await page.waitForFunction(() => !document.fullscreenElement)
    await page.locator('#bFs .pill-btn').click()
    await page.waitForFunction(() => document.fullscreenElement)
    await page.keyboard.press('f')
    await page.waitForFunction(() => !document.fullscreenElement)
  })

  await step('the beat analysis hears the captured stream', async () => {
    await page.waitForFunction(() => { const b = window.__viz.audio().bpm; return b > 114 && b < 126 }, null, {timeout: 20000})
  })

  await step('the hint fades by itself', async () => {
    await page.keyboard.press('p')
    await src('system').click()
    await page.locator('#hint').waitFor({state: 'visible'})
    await onlyLastLive()
    await page.locator('#hint').waitFor({state: 'hidden', timeout: 9000})
  })

  await step('system audio without an audio track stops everything and explains', async () => {
    await set({mode: 'silent'})
    await src('system').click()
    await sound('ambient')
    assert.match(await toast(), /Entire Screen.*Also share system audio/)
    assert((await live()).every(n => n === 0))
  })

  await step('tab audio, also when a tab is picked for system audio', async () => {
    await set({mode: 'browser'})
    await src('tab').click()
    await sound('tab')
    assert.equal(await label(), 'TAB AUDIO')
    assert.match(await page.locator('#hint').textContent(), /avoids the sharing banner/)
    await page.evaluate(() => window.__viz.engine.useAmbient())
    await src('system').click()
    await sound('tab')
    assert.match(await toast(), /one tab only/)
    await onlyLastLive()
  })

  await step('input device: asks for names, then the chosen device by exact id', async () => {
    await src('device').click()
    const sel = page.locator('#selAudioDevice')
    await sel.waitFor({state: 'visible'})
    assert.deepEqual(await sel.locator('option:not([disabled])').allTextContents(), ['Mac Mic', 'USB <Line> In'])
    assert.equal(await page.evaluate(() => window.__viz.engine.kind), 'tab')
    await sel.selectOption('usb')
    await sound('device')
    assert.equal(await label(), 'USB <LINE> IN')
    const [, o] = await page.evaluate(() => window.__t.calls.at(-1))
    assert.deepEqual(o.audio, {echoCancellation: false, noiseSuppression: false, autoGainControl: false, deviceId: {exact: 'usb'}, channelCount: {ideal: 2}})
    await onlyLastLive()
    await page.waitForTimeout(3500)
    await shot('panel.png')
  })

  await step('devicechange refreshes the list', async () => {
    await page.evaluate(() => { window.__t.devices.push({id: 'bh', label: 'BlackHole 2ch (Virtual)'}); navigator.mediaDevices.dispatchEvent(new Event('devicechange')) })
    await page.waitForFunction(() => /BlackHole/.test(document.getElementById('selAudioDevice').textContent))
  })

  await step('a late answer to an older prompt is dropped', async () => {
    await page.evaluate(() => { const t = window.__t; t.mode = 'monitor'; t.hold = new Promise(r => { t.release = r }) })
    await src('system').click()
    await src('mic').click()
    await sound('mic')
    await page.evaluate(() => { window.__t.hold = null; window.__t.release() })
    await page.waitForFunction(() => window.__t.streams.at(-1).getVideoTracks().length && window.__t.streams.at(-1).getTracks().every(t => t.readyState === 'ended'))
    assert.equal(await page.evaluate(() => window.__viz.engine.kind), 'mic')
  })

  await step('cancelling the share picker', async () => {
    await set({mode: 'cancel'})
    await src('system').click()
    await sound('ambient')
    assert.equal(await toast(), 'Nothing was shared')
  })

  await step('source and device are remembered, presets and exports leave them alone', async () => {
    await src('device').click()
    await sound('device')
    await page.locator('#bPresetReset').click()
    assert.equal(await page.evaluate(() => 'audioDevice' in window.__viz.serialize()), false)
    await page.locator('#bAudioStop').click()
    await sound('ambient')
    await open('dev=1')
    assert.deepEqual(await page.evaluate(() => [window.__viz.cfg.audioSource, window.__viz.cfg.audioDevice, window.__viz.engine.kind]), ['device', 'usb', 'ambient'])
    assert.match(await src('device').textContent(), /suggested/)
  })

  await step('a loopback device is picked by itself when nothing is saved', async () => {
    await open('reset=1&dev=1')
    await page.evaluate(() => window.__t.devices.push({id: 'bh', label: 'BlackHole 2ch (Virtual)'}))
    await src('device').click()
    await sound('device')
    assert.match(await label(), /BLACKHOLE/)
  })

  assert.deepEqual(errors, [])
  console.log(`no page or console errors. Stills: ${SHOTS}`)
} finally { await browser.close() }
