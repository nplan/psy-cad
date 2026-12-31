// =====================================================================================
//  WORLD: ALL — one flight through every other world in turn: PCB, Mechanical, Drawing, Code,
//  Spreadsheets, and round again. It draws nothing itself: src/stage.js splits the view into the
//  stretches of the tour and draws the worlds they belong to.
//
//  It is the first thing a visitor sees, so it is ready as soon as the first world is. The others
//  load in the background, one after the other, and the tour stays where it is until the next one
//  has arrived. A world that cannot be loaded is left out.
// =====================================================================================
import {Tour} from '../stage.js'

export class AllWorld {
  /** entries: catalogue entries in flying order. load(entry, status): the shared loader of main.js. */
  constructor(entries, load) {
    this.entries = entries
    this.loadEntry = load
    this.failed = new Set()
    this.tour = new Tour(entries, e => this.failed.has(e) && !e.world.ready)
    this.ready = false
    this.rest = null   // settles when every world has been tried
    this.stats = {worlds: entries.length}
    this.meta = {id: 'all', name: 'All Worlds', credit: [...new Set(entries.map(e => e.credit).filter(Boolean))].join(' · ')}
  }

  async load(onStatus) {
    const list = [...this.entries]
    this.failed.clear()
    let error = null
    while (list.length && !this.ready) {
      const e = list.shift()
      try { await this.loadEntry(e, onStatus); this.ready = true } catch (err) { this.failed.add(e); error = err }
    }
    if (!this.ready) throw error
    this.rest = this.loadRest(list)
  }

  async loadRest(list) {
    for (const e of list) {
      try { await this.loadEntry(e) } catch (err) { this.failed.add(e); console.warn(err) }
    }
  }
}
