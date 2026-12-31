// node tools/make-icons.mjs  -> renders the PNG and ICO icons in public/ from public/favicon.svg (headless Chrome)
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), pub = f => path.join(ROOT, 'public', f)
const {chromium} = createRequire(path.join(ROOT, 'tools', 'package.json'))('playwright-core')
const svg = fs.readFileSync(pub('favicon.svg'), 'utf8')
const square = svg.replace(' rx="8"', '')   // home screens round the corners themselves

const browser = await chromium.launch({channel: 'chrome', headless: true})
try {
  const page = await browser.newPage()
  const render = async (src, size) => {
    await page.setViewportSize({width: size, height: size})
    await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${src}`)
    return page.locator('svg').screenshot({omitBackground: true})
  }
  for (const [file, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) fs.writeFileSync(pub(file), await render(square, size))
  // An .ico file is a directory of images, and each one may be a PNG.
  const sizes = [16, 32, 48], images = []
  for (const s of sizes) images.push(await render(svg, s))
  const dir = Buffer.alloc(6 + 16 * sizes.length)
  dir.writeUInt16LE(1, 2); dir.writeUInt16LE(sizes.length, 4)
  let at = dir.length
  sizes.forEach((s, i) => {
    const o = 6 + 16 * i
    dir[o] = dir[o + 1] = s
    dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6)
    dir.writeUInt32LE(images[i].length, o + 8); dir.writeUInt32LE(at, o + 12)
    at += images[i].length
  })
  fs.writeFileSync(pub('favicon.ico'), Buffer.concat([dir, ...images]))
} finally { await browser.close() }
