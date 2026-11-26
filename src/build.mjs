// node src/build.mjs  -> bundles src/*.js with esbuild and inlines everything into index.html
import fs from 'fs'
import path from 'path'
import {execSync} from 'child_process'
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

const BOARDS = [
  {id: 'cynthion', dir: 'cynthion', name: 'Cynthion', credit: 'Great Scott Gadgets Cynthion · github.com/greatscottgadgets/cynthion-hardware', licence: 'CERN-OHL-P-2.0'},
  {id: 'glasgow', dir: 'glasgow-revC3', name: 'Glasgow revC3', credit: 'Glasgow Interface Explorer revC3 · github.com/GlasgowEmbedded/glasgow', licence: '0BSD / Apache-2.0'},
  {id: 'jetson', dir: 'jetson-nano-baseboard', name: 'Jetson Baseboard', credit: 'Antmicro Jetson Nano baseboard · github.com/antmicro/jetson-nano-baseboard', licence: 'Apache-2.0'},
  {id: 'arduino', dir: 'arduino-uno', name: 'Arduino Uno', credit: 'Arduino Uno reference design · arduino.cc', licence: 'CC BY-SA'},
]
const boards = BOARDS.map(b => {
  const dir = path.join(V, 'gerbers', b.dir), tmp = `/tmp/pcbviz-${b.id}.zip`
  fs.rmSync(tmp, {force: true})
  const files = fs.readdirSync(dir).filter(f => !/^(LICENSE|README)/i.test(f))
  execSync(`cd "${dir}" && zip -q -9 ${tmp} ${files.map(f => `"${f}"`).join(' ')}`)
  const zip = fs.readFileSync(tmp).toString('base64')
  const {dir: _d, ...rest} = b
  return {...rest, zip}
})

const manifest = JSON.parse(fs.readFileSync(path.join(V, 'samples/manifest.json'), 'utf8'))
const samples = manifest.map(s => {
  if (!s.file) return s
  const abs = path.join(V, s.file)
  const tmp = `/tmp/pcbviz-sample-${s.id}.zip`
  fs.rmSync(tmp, {force: true})
  execSync(`cd "${path.dirname(abs)}" && zip -q -9 ${tmp} "${path.basename(abs)}"`)
  const {file, ...rest} = s
  return {...rest, filename: path.basename(file), zip: fs.readFileSync(tmp).toString('base64')}
})

const tpl = fs.readFileSync(V + '/src/template.html', 'utf8')
const html = tpl
  .replace('__BOARDS__', () => JSON.stringify(boards))
  .replace('__SAMPLES__', () => JSON.stringify(samples))
  .replace('__BUNDLE__', () => js)
fs.writeFileSync(V + '/index.html', html)
const dataDir = path.join(V, 'public', 'data')
const dataFiles = fs.existsSync(dataDir) ? fs.readdirSync(dataDir).filter(f => f.endsWith('.bin')) : []
const dataSummary = dataFiles.map(f => `${f}=${(fs.statSync(path.join(dataDir, f)).size / 1024).toFixed(1)}kB`).join(', ')
console.log('index.html', (html.length / 1e6).toFixed(2), 'MB; bundle', (js.length / 1e3).toFixed(0), 'kB; lazy data (public/data):', dataSummary || 'none')
