#!/usr/bin/env node
// The dock: colour scheme and world menus, what the world menu does on screen, the first-load invitation and the credits panel, checked in the built page in headless Chrome.
//   node src/build.mjs && node tools/test-dock.mjs
// Stills go to shots/dock/.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {SCHEMES} from '../src/schemes.js'
import {CAD_TYPES, CHIP_ENABLED} from '../src/config.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = path.join(ROOT, 'shots', 'dock')
const {chromium} = createRequire(path.join(ROOT, 'tools', 'package.json'))('playwright-core')
const ORIGIN = 'http://localhost:4598'   // never opened: every request is answered below

let browser
try { browser = await chromium.launch({channel: 'chrome', headless: true, args: ['--use-angle=metal']}) } catch { browser = await chromium.launch({headless: true}) }
try {
  const context = await browser.newContext({viewport: {width: 1280, height: 800}})
  await context.route('**/*', route => {
    let p = new URL(route.request().url()).pathname
    if (p === '/') p = '/index.html'
    const file = path.join(ROOT, fs.existsSync(path.join(ROOT, 'public', p)) ? 'public' + p : p)
    return fs.existsSync(file) ? route.fulfill({path: file}) : route.fulfill({status: 404, body: ''})
  })
  const page = await context.newPage(), errors = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => m.type() === 'error' && errors.push(m.text()))
  const open = async q => { await page.goto(`${ORIGIN}/?${q}`); await page.waitForFunction(() => window.__viz && window.__viz.ready, null, {timeout: 45000}) }
  const saved = () => page.evaluate(() => { const c = JSON.parse(localStorage.getItem('psycad.v3.cfg')); return [c.palette, c.schemeCycle, c.cycleSet.join()] })
  const shown = id => page.waitForFunction(x => window.__viz.club() && window.__viz.club().scheme === x, id, {timeout: 5000})
  const pill = () => page.locator('.pill[data-key=theme] > button').first().textContent()
  const idle = () => page.evaluate(() => document.body.classList.contains('idle'))
  const step = async (name, fn) => { await fn(); console.log('ok  ' + name) }
  const scheme = q => page.locator('.pill[data-key=theme]').locator(q), world = q => page.locator('.pill[data-key=cad]').locator(q)
  const all = SCHEMES.map(s => s.id)
  fs.mkdirSync(SHOTS, {recursive: true})

  await step('the menu lists every scheme and the cycle switch, on by default', async () => {
    await open('open=theme')
    assert.equal(await page.locator('.pill[data-key=theme] .opt[data-v]').count(), all.length)
    assert.equal(await scheme('[data-cycle]').getAttribute('aria-checked'), 'true')
    assert.equal(await scheme('[data-inc].on').count(), all.length)
    await page.waitForTimeout(500)
    await page.screenshot({path: path.join(SHOTS, 'schemes.png')})
  })
  await step('cycle off survives a reload', async () => {
    await scheme('[data-cycle]').click()
    assert.equal((await saved())[1], 'off')
    await open('open=theme')
    assert.equal(await scheme('[data-cycle]').getAttribute('aria-checked'), 'false')
    assert.equal(await scheme('[data-inc]').count(), 0)
  })
  await step('cycle on: the menu stays open and every scheme can be left out', async () => {
    await scheme('[data-cycle]').click()
    assert.equal(await scheme('[data-inc].on').count(), all.length)
    await scheme('[data-inc=gerber]').click()
    await scheme('[data-inc=ice]').click()
    assert(await scheme('[data-inc=ice]').isVisible())
    assert.deepEqual(await saved(), ['neon', 'on', all.filter(x => x !== 'gerber' && x !== 'ice').join()])
    await page.waitForTimeout(300)
    await page.screenshot({path: path.join(SHOTS, 'schemes-cycle.png')})
  })
  await step('at least two schemes always stay in the cycle', async () => {
    for (const id of all) { const b = scheme(`[data-inc=${id}].on`); if (await b.count()) await b.click() }
    assert.equal(await scheme('[data-inc].on').count(), 2)
  })
  await step('picking a scheme works while cycling, and survives a reload', async () => {
    await page.locator('.pill[data-key=theme] .opt[data-v=infrared]').click()
    await shown('infrared')
    assert.match(await pill(), /Infrared/)
    await open('open=theme')
    await shown('infrared')
    assert.equal(await scheme('[data-cycle]').getAttribute('aria-checked'), 'true')
    await scheme('[data-cycle]').click()
    assert.equal((await saved())[1], 'off')
  })
  await step('old links and saves open in a scheme', async () => {
    await open('palette=mood')
    await shown('neon')
    await page.evaluate(() => localStorage.setItem('psycad.v3.cfg', JSON.stringify({version: 12, palette: 'mood'})))
    await open('')
    await shown('neon')
  })
  await step('a v15 save turns the cycle on once; switched off after that, it stays off', async () => {
    await page.evaluate(() => localStorage.setItem('psycad.v3.cfg', JSON.stringify({version: 15, palette: 'ice', schemeCycle: 'off', flySpeed: 1.2})))
    await open('open=theme')
    await shown('ice')
    assert.equal(await scheme('[data-cycle]').getAttribute('aria-checked'), 'true')
    assert.equal(await page.evaluate(() => window.__viz.cfg.flySpeed), 1.2)
    await scheme('[data-cycle]').click()
    await open('open=theme')
    assert.equal(await scheme('[data-cycle]').getAttribute('aria-checked'), 'false')
    assert.deepEqual((await saved()).slice(0, 2), ['ice', 'off'])
  })
  await step('credits: no text over the picture, a quiet button in the dock instead', async () => {
    await open('')
    await page.keyboard.press('i')   // ends the invitation, so that the dock would hide by itself
    assert.equal(await page.locator('#credit').count(), 0)
    assert.equal(await page.locator('#infoPanel').isVisible(), false)
    assert.equal(await page.locator('#bInfo').getAttribute('aria-expanded'), 'false')
  })
  const info = page.locator('#infoPanel'), infoOpen = async on => {
    await info.waitFor({state: on ? 'visible' : 'hidden', timeout: 3000})
    assert.equal(await page.locator('#bInfo').getAttribute('aria-expanded'), String(on))
  }
  await step('credits: every licence, its source and the repository', async () => {
    await page.getByRole('button', {name: 'Credits and licences'}).click()
    await infoOpen(true)
    await page.getByRole('dialog', {name: 'Psy-CAD'}).waitFor()
    assert.match(await info.textContent(), /WREN-V[^]*CERN-OHL-W-2\.0[^]*FENRIR[^]*Luleå[^]*CERN-OHL-P-2\.0/)
    // Every world of the menu has a line here.
    const text = await info.textContent()
    for (const re of [/PCB/, /Mechanical/, /drawings/, /code/, /Spreadsheets/, /All: /]) assert.match(text, re)
    assert.equal(await page.locator('#creditChip').isVisible(), CHIP_ENABLED)
    const links = await info.locator('a').evaluateAll(a => a.map(x => x.href))
    for (const url of ['https://github.com/nplan/psy-cad', 'https://gitlab.com/project-fenrir/fenrir-cad', 'https://ohwr.org/cern_ohl_p_v2.txt', 'https://ohwr.org/cern_ohl_w_v2.txt']) assert(links.includes(url), url)
    const box = await info.boundingBox()
    assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1280, JSON.stringify(box))
    await page.waitForTimeout(2900)   // longer than the dock's fade: it stays while the panel is open
    assert.equal(await idle(), false)
    await page.screenshot({path: path.join(SHOTS, 'credits.png')})
  })
  await step('info panel: the current tagline and description, none of the old copy', async () => {
    assert.deepEqual(await info.locator('h2, h2 ~ p').evaluateAll(e => e.slice(0, 3).map(x => x.textContent)), ['Psy-CAD', 'The engineering afterparty.', 'Music visualizer for engineers.'])
    assert.doesNotMatch(await info.textContent(), /flown to music|lit by your music|fly through real|music-reactive/i)
  })
  await step('credits: a click inside keeps it open; Esc, a click outside, the button and another menu close it', async () => {
    const button = page.locator('#bInfo')
    await info.locator('h2').click()
    await infoOpen(true)
    await page.keyboard.press('Escape')
    await infoOpen(false)
    assert.equal(await page.evaluate(() => document.activeElement.id), 'bInfo')
    await page.keyboard.press('Enter')
    await infoOpen(true)
    await page.mouse.click(300, 200)
    await infoOpen(false)
    await button.click(); await infoOpen(true)
    await button.click(); await infoOpen(false)
    await button.click(); await infoOpen(true)
    await page.locator('.pill[data-key=theme] > button').click()
    await infoOpen(false)
    assert(await page.locator('.pill[data-key=theme].open').count())
  })
  await step('credits: button and panel are reachable on a phone', async () => {
    await page.setViewportSize({width: 390, height: 780})
    await page.keyboard.press('Escape')
    await page.locator('#bInfo').click()
    await infoOpen(true)
    await page.waitForTimeout(400)
    for (const id of ['#bInfo', '#infoPanel']) {
      const b = await page.locator(id).boundingBox()
      assert(b.x >= 0 && b.y >= 0 && b.x + b.width <= 390 && b.y + b.height <= 780, id + JSON.stringify(b))
    }
    await page.screenshot({path: path.join(SHOTS, 'credits-phone.png')})
    await page.setViewportSize({width: 1280, height: 800})
  })

  // ---- the invitation to add music
  const invite = page.locator('.pill[data-key=sound].invite')
  const glow = part => page.evaluate(p => { const s = getComputedStyle(document.querySelector('.pill[data-key=sound] .beacon'), p); return [s.animationName, +s.opacity] }, part)
  await step('first visit: the dock stays, and the sound button glows and pulses', async () => {
    await page.evaluate(() => localStorage.clear())
    await open('')
    await page.waitForTimeout(3000)   // longer than the dock's fade
    assert.equal(await idle(), false)
    assert.equal(await invite.count(), 1)
    assert.match(await invite.locator('> button').first().textContent(), /Add music/)
    assert.equal((await glow('::before'))[0], 'breathe')
    await page.screenshot({path: path.join(SHOTS, 'invite.png')})
    await page.setViewportSize({width: 390, height: 780})
    await page.waitForTimeout(400)
    await page.screenshot({path: path.join(SHOTS, 'invite-phone.png')})
    await page.setViewportSize({width: 1280, height: 800})
  })
  await step('invitation: a steady glow with reduced motion', async () => {
    await page.emulateMedia({reducedMotion: 'reduce'})
    const [name, opacity] = await glow('::before')
    assert(name === 'none' && opacity > 0.5, `${name} ${opacity}`)
    assert.equal((await glow('::after'))[0], 'none')
    await page.emulateMedia({reducedMotion: 'no-preference'})
  })
  await step('invitation: picking Off ends it, and the dock hides by itself again', async () => {
    await page.locator('.pill[data-key=sound] > button').first().click()
    await page.locator('.pill[data-key=sound] .opt[data-v=off]').click()
    assert.equal(await invite.count(), 0)
    await page.waitForFunction(() => document.body.classList.contains('idle'), null, {timeout: 6000})
  })
  await step('invitation: never in captures', async () => {
    await open('capture=1&world=pcb')
    assert.equal(await invite.count(), 0)
  })

  // ---- worlds
  const stage = () => page.evaluate(() => window.__viz.stage())
  const now = () => page.evaluate(() => [window.__viz.cfg.cadType, window.__viz.cfg.worldChosen])
  const settled = type => page.waitForFunction(t => { const s = window.__viz.stage(); return s.sweep === 1 && s.worlds.length === 1 && s.worlds[0].type === t }, type, {timeout: 30000})
  const label = () => page.locator('.pill[data-key=cad] > button').first().textContent()
  const loaded = () => page.waitForFunction(n => window.__viz.stage().preloaded.length === n, CAD_TYPES.length, {timeout: 45000})
  await step('the world menu: All first and selected, no Chip, no cycle', async () => {
    await page.evaluate(() => localStorage.clear())
    await open('open=cad')
    const ids = await world('.opt[data-v]').evaluateAll(a => a.map(x => x.dataset.v))
    assert.deepEqual(ids, CAD_TYPES.map(c => c.id))
    assert.equal(ids[0], 'all')
    assert.equal(ids.includes('chip'), CHIP_ENABLED)
    assert.equal(await world('.opt.sel').getAttribute('data-v'), 'all')
    assert.equal(await world('[data-cycle], [data-inc]').count(), 0)
    assert.deepEqual(await now(), ['all', false])
    await page.waitForTimeout(400)
    await page.screenshot({path: path.join(SHOTS, 'worlds.png')})
  })
  await step('All starts with the PCB alone; the other worlds follow in the background', async () => {
    let release
    const held = new Promise(r => { release = r })
    await page.route('**/data/mech-fenrir.bin*', async route => { await held; await route.fallback() })
    await open('')
    const s = await stage()
    assert.deepEqual([s.worlds.map(w => w.type), s.preloaded.includes('pcb3d'), s.preloaded.includes('mech')], [['pcb3d'], true, false])
    release()
    await loaded()
    await page.unroute('**/data/mech-fenrir.bin*')
  })
  await step('a picked world sweeps in and is remembered, PCB too', async () => {
    await open('open=cad')
    await world('.opt[data-v=mech]').click()
    await page.waitForFunction(() => { const s = window.__viz.stage(); return s.sweep < 1 && s.worlds.length >= 2 }, null, {timeout: 30000, polling: 'raf'})
    await settled('mech')
    await page.keyboard.press('2')
    await settled('pcb3d')
    await open('')
    await settled('pcb3d')
    assert.deepEqual(await now(), ['pcb3d', true])
  })
  await step('the number keys follow the menu, 1 is All', async () => {
    for (let i = CAD_TYPES.length; i > 0; i--) {
      await page.keyboard.press(String(i))
      await page.waitForFunction(t => window.__viz.cfg.cadType === t, CAD_TYPES[i - 1].id, {timeout: 30000})
    }
    assert.match(await label(), /All/)
  })
  await step('Chip links and saves open the default world, and old Cycle modes settings do nothing', async () => {
    if (!CHIP_ENABLED) for (const q of ['world=chip', 'world=vlsi', 'cad=chip', 'sample=chip']) {
      await open(q)
      assert.deepEqual(await now(), ['all', false], q)
    }
    for (const [cadType, sampleId, want] of [['chip', 'chip', CHIP_ENABLED ? 'chip' : 'all'], ['pcb3d', 'wren-v', 'all'], ['code', 'code', 'code']]) {
      await page.evaluate(c => localStorage.setItem('psycad.v3.cfg', JSON.stringify(c)), {version: 14, cadType, sampleId, modeCycle: 'on', modeBars: 4, modeSet: ['pcb3d', 'chip']})
      await open('modeCycle=on&modeBars=4&modeSet=pcb,chip')
      assert.equal((await now())[0], want)
      assert.equal(await page.evaluate(() => 'modeCycle' in window.__viz.cfg || 'modeSet' in JSON.parse(localStorage.getItem('psycad.v3.cfg'))), false)
    }
  })
  await step('?world= opens any world', async () => {
    for (const [q, type] of [['pcb', 'pcb3d'], ['mech', 'mech'], ['drawing', 'drawing'], ['code', 'code'], ['spreadsheets', 'tables']]) {
      await open('world=' + q)
      await settled(type)
    }
    await open('world=all&tourLength=8')
    assert((await stage()).worlds.some(w => w.type === 'pcb3d'))
    assert.match(await label(), /All/)
    await loaded()
  })
  assert.deepEqual(errors, [])
  console.log('\ndock: all passed')
} finally { await browser.close() }
