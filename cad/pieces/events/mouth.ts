// A wormhole mouth (draft): two a table, alike, each a frame round three
// sectors of ring 3, which every well has the same, so one print fits the
// black hole and the planets. It rests on the walls' crests: a bar over each
// rim, with a lip that drops past the rim's outer face into the gap between
// rings, and a bar along each end wall with a saddle over it. Ship tokens
// drop inside the frame. Prints upside down, the lips and saddles up.
import { fuse, subtract } from 'fluidcad/core'
import { BOARD, EVENTS } from '../../spec.ts'
import { move, prism, turn, type Point, type Solid } from '../../lib/solids.ts'
import { wellOf } from '../well.ts'
import { wallChannel } from './ray.ts'

const TOP = BOARD.thickness
const CREST = TOP + BOARD.wall.height
const M = EVENTS.mouth
const T = 1.6 // the frame's bars, as thick as the ray's
const rad = (d: number) => (d * Math.PI) / 180

/** A stretch of flat ring between two radii, `half` degrees either side of +x. */
function arc(r0: number, r1: number, half: number): Point[] {
  const n = Math.ceil((2 * half) / 3)
  const p = (r: number, a: number): Point => [r * Math.cos(rad(a)), r * Math.sin(rad(a))]
  const out: Point[] = []
  for (let i = 0; i <= n; i++) out.push(p(r1, -half + (2 * half * i) / n))
  for (let i = n; i >= 0; i--) out.push(p(r0, -half + (2 * half * i) / n))
  return out
}

/** The mouth on the board, centred on +x. */
export function placeMouth(): Solid {
  const w = wellOf('planet')
  const i = M.ring - 1
  const [a, b, c] = [w.inner[i], w.outer[i], w.centre[i]]
  const half = (M.sectors * 360) / BOARD.sectors / 2
  const g = M.clearance
  const at = (z: number, s: Solid) => move(s, 0, 0, z)
  const drop = M.lipDrop
  // Rim bars and their lips, the lips clear of each rim's outer face.
  const innerLip: [number, number] = [a - g - M.lip, a - g]
  const outerLip: [number, number] = [b + g, b + g + M.lip]
  const innerBar = at(CREST, prism(arc(innerLip[0], innerLip[0] + M.bar, half), T))
  const outerBar = at(CREST, prism(arc(outerLip[1] - M.bar, outerLip[1], half), T))
  const lips = [innerLip, outerLip].map(([r0, r1]) =>
    at(CREST - drop, prism(arc(r0, r1, half), drop + 0.05))
  )
  // End bars along the walls at either end, and a saddle over each wall.
  const end = (deg: number) => {
    const bar = at(
      CREST,
      prism(
        [
          [innerLip[0], -M.endBar / 2],
          [outerLip[1], -M.endBar / 2],
          [outerLip[1], M.endBar / 2],
          [innerLip[0], M.endBar / 2],
        ],
        T
      )
    )
    const low = TOP + g
    const saddle = at(
      low,
      prism(
        [
          [c - 4, -M.endBar / 2],
          [c + 4, -M.endBar / 2],
          [c + 4, M.endBar / 2],
          [c - 4, M.endBar / 2],
        ],
        CREST - low + 0.05
      )
    )
    // Fuse first: the channel splits the saddle, and a cut keeps one body.
    return turn(subtract(fuse(bar, saddle), move(wallChannel(10, g), c - 5, 0, 0)), 'z', deg)
  }
  return fuse(innerBar, outerBar, ...lips, end(-half), end(half))
}

/** The mouth as it prints: turned over, its top face on the bed. */
export function buildMouth(): Solid {
  return move(turn(placeMouth(), 'x', 180), 0, 0, CREST + T)
}
