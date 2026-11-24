import {identifyLayers} from '@tracespace/identify-layers'
import {createParser} from '@tracespace/parser'
import {plot} from '@tracespace/plotter'
import fs from 'fs'
for (const b of fs.readdirSync('../gerbers')) {
  const files = fs.readdirSync('../gerbers/'+b).filter(f=>!/LICENSE/.test(f))
  const id = identifyLayers(files)
  for (const f of files) {
    const txt = fs.readFileSync(`../gerbers/${b}/${f}`,'utf8')
    const t0=Date.now(); const tree = createParser().feed(txt).result(); const img = plot(tree); const ms=Date.now()-t0
    const counts={}; for (const c of img.children) counts[c.type]=(counts[c.type]||0)+1
    const ff = (txt.match(/TF\.FileFunction,([^*\n]+)/)||[])[1]
    console.log(b.padEnd(22), f.padEnd(45), JSON.stringify(id[f]), img.units, ms+'ms', JSON.stringify(counts), ff||'')
  }
}
