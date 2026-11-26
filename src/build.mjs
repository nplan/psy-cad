// node src/build.mjs  -> bundles src/*.js with esbuild and inlines everything into index.html
import fs from 'fs'
import path from 'path'
import {createRequire} from 'module'

const V = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const require = createRequire(V + '/tools/package.json')
const esbuild = require('esbuild')

const out = esbuild.buildSync({
  entryPoints: [V + '/src/main.js'],
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
  target: ['chrome100', 'safari15', 'firefox110'],
  nodePaths: [V + '/tools/node_modules'],
  legalComments: 'none',
})
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')

const tpl = fs.readFileSync(V + '/src/template.html', 'utf8')
const html = tpl.replace('__BUNDLE__', () => js)
fs.writeFileSync(V + '/index.html', html)
const dataDir = path.join(V, 'public', 'data')
const dataFiles = fs.existsSync(dataDir) ? fs.readdirSync(dataDir).filter(f => f.endsWith('.bin')) : []
const dataSummary = dataFiles.map(f => `${f}=${(fs.statSync(path.join(dataDir, f)).size / 1024).toFixed(1)}kB`).join(', ')
console.log('index.html', (html.length / 1e6).toFixed(2), 'MB; bundle', (js.length / 1e3).toFixed(0), 'kB; lazy data (public/data):', dataSummary || 'none')
