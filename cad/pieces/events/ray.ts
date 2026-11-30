// The gamma-ray burst's ray (draft): two a table, laid along the sector wall
// at the middle of a planet's lane arcs, one each side of the black hole, from
// ring 1's inner rim to ring 5's outer rim. The burst covers the sector either
// side of each ray on every ring. The ray widens outward, as a beam
// does; it rests on the walls' crests and a saddle over the sector wall at
// every ring's middle keeps it on its line. Prints upside down, the saddles
// up.
import { fuse, subtract } from 'fluidcad/core'
import { BOARD, EVENTS } from '../../spec.ts'
import { move, prism, section, turn, type Point, type Solid } from '../../lib/solids.ts'
import { wellOf } from '../well.ts'

const TOP = BOARD.thickness
const { height, foot, crest } = BOARD.wall
const CREST = TOP + height
const R = EVENTS.ray

/** The wall's section grown by the clearance, deep below the saddle and a hair into the bar. */
export function wallChannel(length: number, c: number): Solid {
  const slope = (foot - crest) / 2 / height
  const half = (z: number) => crest / 2 + c + (CREST - z) * slope
  const [lo, hi] = [TOP - 1, CREST + 0.05]
  const pts: Point[] = [
    [-half(lo), lo],
    [half(lo), lo],
    [half(hi), hi],
    [-half(hi), hi],
  ]
  return section(pts, length)
}

/** The ray on the board, along +x: its bar on the crests and its saddles. */
export function placeRay(): Solid {
  const w = wellOf('blackHole')
  const [r0, r1] = [w.inner[0], w.outer[w.n - 1]]
  const half = (r: number) => (R.width[0] + ((R.width[1] - R.width[0]) * (r - r0)) / (r1 - r0)) / 2
  const plan = (a: number, b: number): Point[] => [
    [a, -half(a)],
    [b, -half(b)],
    [b, half(b)],
    [a, half(a)],
  ]
  const bar = move(prism(plan(r0, r1), R.thickness), 0, 0, CREST)
  const lowest = TOP + R.clearance
  const saddles = w.centre.map(c =>
    move(prism(plan(c - R.saddle / 2, c + R.saddle / 2), CREST - lowest + 0.05), 0, 0, lowest)
  )
  // The channel splits a saddle in two, and a cut keeps one body: fuse
  // first, then cut each channel through the whole ray.
  let ray: Solid = fuse(bar, ...saddles)
  for (const c of w.centre)
    ray = subtract(ray, move(wallChannel(R.saddle + 2, R.clearance), c - R.saddle / 2 - 1, 0, 0))
  return ray
}

/** The ray as it prints: turned over, its top face on the bed. */
export function buildRay(): Solid {
  return move(turn(placeRay(), 'x', 180), 0, 0, CREST + R.thickness)
}
