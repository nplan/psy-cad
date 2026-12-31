// node tools/test-seo.mjs  -> checks the link preview and search metadata in the built index.html.
// Cloudflare answers a missing path with index.html, so a typo in a file name never shows as a 404.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), SITE = 'https://psy-cad.com/'
const pub = f => path.join(ROOT, 'public', f)
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), head = html.slice(0, html.indexOf('</head>'))
const tags = name => [...head.matchAll(new RegExp(`<${name}\\s([^>]*)>`, 'g'))].map(m => Object.fromEntries([...m[1].matchAll(/([\w:-]+)="([^"]*)"/g)].map(a => [a[1], a[2]])))

const meta = {}
for (const t of tags('meta')) {
  const key = t.property || t.name
  if (!key) continue
  assert(!(key in meta), `duplicate meta ${key}`)
  meta[key] = t.content
}
const DESCRIPTION = 'Music visualizer for engineers.'
const title = /<title>([^<]+)<\/title>/.exec(head)[1]
assert.equal(title, 'Psy-CAD: the engineering afterparty')
assert.equal(meta.description, DESCRIPTION)
for (const k of ['og:title', 'twitter:title']) assert.equal(meta[k], title, k)
for (const k of ['og:description', 'twitter:description']) assert.equal(meta[k], meta.description, k)
for (const k of ['og:image', 'twitter:image']) assert.equal(meta[k], SITE + 'og.png', k)
assert(meta['twitter:image:alt'] && meta['twitter:image:alt'].length <= 420, 'image alt text')
assert.equal(meta['twitter:card'], 'summary_large_image')
assert.equal(meta['twitter:creator'], '@nplaninsek')
assert.equal(meta['og:url'], SITE)
assert.equal(meta['og:type'], 'website')
assert.equal(meta['og:site_name'], 'Psy-CAD')
assert.equal(meta['og:image:type'], 'image/png')
assert.equal(meta['theme-color'], '#000000')
assert(Buffer.byteLength(html.slice(0, html.indexOf('twitter:image:alt'))) < 8192, 'metadata must sit near the start of the page')

const png = f => {
  const b = fs.readFileSync(pub(f))
  assert.equal(b.toString('latin1', 0, 8), '\x89PNG\r\n\x1a\n', `${f} is a PNG`)
  return {size: `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, bytes: b.length}
}
const og = png('og.png')
assert.equal(og.size, `${meta['og:image:width']}x${meta['og:image:height']}`)
assert.equal(og.size, '1200x630')
assert(og.bytes < 1e6, 'og.png must stay under 1 MB')
assert.equal(png('apple-touch-icon.png').size, '180x180')

const links = tags('link')
assert.deepEqual(links.filter(l => l.rel === 'canonical').map(l => l.href), [SITE])
for (const rel of ['icon', 'apple-touch-icon', 'manifest']) assert(links.some(l => l.rel === rel), `link rel=${rel}`)
for (const l of links.filter(l => l.href.startsWith('/'))) assert(fs.existsSync(pub(l.href)), `${l.href} is missing from public/`)
const manifest = JSON.parse(fs.readFileSync(pub('site.webmanifest'), 'utf8'))
assert.equal(manifest.description, DESCRIPTION, 'manifest description')
for (const i of manifest.icons)assert.equal(png(i.src).size, i.sizes, i.src)

const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(head)[1])
assert.equal(ld['@type'], 'WebApplication')
assert.equal(ld.name, 'Psy-CAD')
assert.equal(ld.description, DESCRIPTION, 'JSON-LD description')
assert.equal(ld.url, SITE)
assert.equal(ld.author.name, 'Nejc Planinšek')
assert(ld.isBasedOn.some(x => x.codeRepository === 'https://github.com/nplan/psy-cad'), 'repo link')
// The software is MIT; the CAD models keep their own licences
const spdx = id => `https://spdx.org/licenses/${id}.html`, basedOn = s => ld.isBasedOn.find(x => x.name.includes(s))
assert.equal(ld.license, spdx('MIT'))
assert.equal(basedOn('source code').license, spdx('MIT'))
assert.equal(basedOn('WREN-V').license, spdx('CERN-OHL-W-2.0'))
assert.equal(basedOn('FENRIR').license, spdx('CERN-OHL-P-2.0'))

assert(fs.readFileSync(pub('robots.txt'), 'utf8').includes(`Sitemap: ${SITE}sitemap.xml`))
assert(fs.readFileSync(pub('sitemap.xml'), 'utf8').includes(`<loc>${SITE}</loc>`))
assert(/<noscript>[\s\S]*github\.com\/nplan\/psy-cad[\s\S]*<\/noscript>/.test(html), 'noscript fallback')
console.log(`seo: ok, og.png ${og.size} ${(og.bytes / 1024).toFixed(0)} kB`)
