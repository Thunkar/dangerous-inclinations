// The event marks (ui/src/art/eventArt.ts) as elements a cut can take one at
// a time: an even-odd path's loops sorted into filled regions and their
// holes by how deeply each is nested (the wormhole's inner rims sit in a hole
// in the outer one, so each is a region of its own again).
import { EVENT_PATHS, type EventMark } from '../../../ui/src/art/eventArt.ts'
import type { Point } from '../../lib/solids.ts'
import type { Element } from '../markers/glyphs.ts'

function loops(d: string): Point[][] {
  return d
    .split('Z')
    .filter(s => s.trim())
    .map(s =>
      s
        .replace(/^M/, '')
        .split('L')
        .map(p => p.trim().split(/\s+/).map(Number) as Point)
    )
}

function inside([x, y]: Point, poly: Point[]): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/**
 * The mark in mm, `size` across its 64 box, centred on `at`, y up.
 */
export function eventMark(name: EventMark, size: number, at: Point = [0, 0]): Element[] {
  const k = size / 64
  const f = ([x, y]: Point): Point => [at[0] + (x - 32) * k, at[1] + (32 - y) * k]
  const ls = loops(EVENT_PATHS[name]).map(l => l.map(f))
  const parents = ls.map((l, i) => ls.filter((o, j) => j !== i && inside(l[0], o)))
  const depth = parents.map(p => p.length)
  return ls
    .map((outer, i) => ({ outer, i }))
    .filter(({ i }) => depth[i] % 2 === 0)
    .map(({ outer, i }) => ({
      outer,
      holes: ls.filter((_, j) => depth[j] === depth[i] + 1 && inside(ls[j][0], outer)),
    }))
}
