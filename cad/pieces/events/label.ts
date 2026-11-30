// A well's event label (draft): the mark of a card in force over a whole
// well, put in when the card moves to Now and taken out when it leaves. It
// is a disc on the hub's peg under the body: lift the body, drop the label
// on, put the body back on top. A sign stands at the disc's rim, outside the
// body, with the event's mark inlaid in its outer face in a colour of its
// own. The label prints as it lies, the disc on the bed and the sign
// standing up; the mark's pockets are 0.6 deep in an upright face, which
// prints without support. Its inlay prints flat apart, its top face the
// one read, and goes in top face out; the sign is the same on both wells,
// so one inlay fits either.
//
// Planet: the hub (radius 30) is wider than the planet (25), so the disc
// lies on the hub just inside its rim (29.4), 2.4 thick: the planet stands
// 2.4 higher and still has 3.6 of the peg in its bore. The sign's inner
// face is 1 outside the dome's base, where the dome is widest; its outer
// corners are chamfered so they stay inside the disc, and nothing lies
// over the hub's edge.
//
// Black hole: the accretion disc covers the hub and the horizon stands
// through the disc's hole, so the label is a puck in that hole, 0.2 inside
// it, under the horizon only. It is 3.2 thick: the horizon stands 3.2
// higher and keeps 2.8 of the peg. The sign must stand outside the
// horizon's equator (radius 30), so a bridge leaves the puck over the disc.
// The bridge's underside rises at 50 degrees from the puck's rim at the
// disc's top, so it is 0.2 over the disc's inner edge and further above it
// outward, and it prints as a chamfer rather than a ledge in the air (at
// 50, as the station's, since a print reads 45 as an overhang). Its
// top runs flush with the puck's under the horizon's flat base, then
// follows the lifted horizon 0.5 clear of it, and is flat out to the sign
// at 8 above the hub. That keeps the bridge 1.5 thick at its thinnest. The
// sign's inner face is 1 outside the equator, so the horizon drops past it;
// its foot is the bridge's underside carried on, and it stands 22 above the
// hub, so the mark clears that sloping foot by 0.8.
import { fuse, subtract, sphere, cylinder } from 'fluidcad/core'
import { BOARD, EVENTS, ORBIT_BODY } from '../../spec.ts'
import { block, distinct, move, prism, turn, type Point, type Solid } from '../../lib/solids.ts'
import { area, grow } from '../../lib/glyphs.ts'
import type { EventMark } from '../../../ui/src/art/eventArt.ts'
import { HOLE } from '../body.ts'
import { clippedRect, lathe } from '../markers/common.ts'
import { elementSolid, type Element } from '../markers/glyphs.ts'
import { eventMark } from './icon.ts'

const TOP = BOARD.thickness
const PEG = BOARD.peg
const { depth: DEPTH, clearance: FIT } = BOARD.number
const L = EVENTS.label
const S = L.sign
const LP = L.planet
const LB = L.blackHole
const HZ = ORBIT_BODY.blackHole
const PLANET = ORBIT_BODY.planet.radius
/** Where a label lies on the board: its sign faces -y, toward the viewer's front camera. */
const FACING = -90

/** A puck of radius r and thickness t round the peg's hole, its bed edges chamfered. */
function puck(r: number, t: number): Solid {
  const h = PEG.diameter / 2 + L.hole
  const f = L.foot
  return lathe([
    [h + f, 0],
    [r - f, 0],
    [r, f],
    [r, t],
    [h, t],
    [h, f],
  ])
}

/** The sign's plan, its inner face at x = xi, from z0 to z1. */
function signBlock(xi: number, z0: number, z1: number): Solid {
  const plan = clippedRect(S.thickness, S.width, S.chamfer).map(
    ([x, y]): Point => [x + xi + S.thickness / 2, y]
  )
  return move(prism(plan, z1 - z0), 0, 0, z0)
}

/**
 * The mark's elements every edge moved `d` away from the icon's material
 * (an outline out, a hole in), in the sign's face: u across, v up.
 */
function mark(name: EventMark, d: number): Element[] {
  const away = (l: Point[], hole: boolean) => {
    const p = distinct(l)
    return d ? grow(p, d, area(p) > 0 === hole ? 1 : -1) : p
  }
  return eventMark(name, S.icon).map(e => ({
    outer: away(e.outer, false),
    holes: e.holes.map(h => away(h, true)),
  }))
}

/**
 * A solid drawn with the sign's face on z = 0 (u, v on x, y, out along +z)
 * put on the sign: u along +y, v up, out along +x, the face at x = xo and the
 * mark's centre at height zc. Read from outside the board, u is to the right.
 */
const onFace = (s: Solid, xo: number, zc: number): Solid =>
  move(turn(turn(s, 'x', 90), 'z', 90), xo, 0, zc)

/** Cut the mark's pockets into the sign's outer face, one element at a time. */
function inlaid(label: Solid, name: EventMark, xo: number, zc: number): Solid {
  for (const e of mark(name, FIT))
    label = subtract(label, onFace(elementSolid(e, -DEPTH, 1), xo, zc))
  return label
}

/** Where the black hole's lifted horizon is centred, above the hub. */
const HORIZON = HZ.centre + LB.thickness
/** The puck's radius: the disc's hole less the clearance. */
const PUCK = HOLE - LB.clear
/** The black hole sign's inner and outer faces. */
const HOLE_SIGN = HZ.radius + LB.outside
const HOLE_FACE = HOLE_SIGN + S.thickness

/** How much the bridge's underside rises for each mm outward. */
const RISE = Math.tan((LB.slope * Math.PI) / 180)

/**
 * Everything under the bridge: from the puck's rim at the disc's top
 * outward and up at `slope`, so the bridge clears the disc's inner edge by
 * the puck's clearance and more beyond it.
 */
function underBridge(): Solid {
  const D = HZ.disc.thickness
  return lathe([
    [PUCK, -1],
    [PUCK, D],
    [PUCK + 30, D + 30 * RISE],
    [PUCK + 30, -1],
  ])
}

/** The height of the bridge's underside at radius r, above the hub. */
const underside = (r: number) => HZ.disc.thickness + (r - PUCK) * RISE

/** The mark's centre on the black hole's sign: halfway between the top and its foot under the mark's corners. */
const HOLE_MARK = (underside(Math.hypot(HOLE_FACE, S.icon / 2)) + LB.top) / 2

/** The planet's sign: its inner face `clear` outside the dome. */
const PLANET_SIGN = PLANET + LP.clear
const PLANET_FACE = PLANET_SIGN + S.thickness
const PLANET_MARK = (LP.thickness + LP.top) / 2

/** A planet's label as it prints: the disc on the bed, the sign up at +x. */
export function buildPlanetLabel(name: EventMark): Solid {
  const label = fuse(
    puck(LP.radius, LP.thickness),
    signBlock(PLANET_SIGN, LP.thickness / 2, LP.top)
  )
  return inlaid(label, name, PLANET_FACE, PLANET_MARK)
}

/** The black hole's label as it prints: the puck on the bed, the bridge and sign at +x. */
export function buildHoleLabel(name: EventMark): Solid {
  // The lifted horizon grown by `under`, above its flat base only.
  const r = HZ.radius + LB.under
  const over = subtract(
    move(sphere(r), 0, 0, HORIZON),
    move(cylinder(r + 20, r + 20), 0, 0, LB.thickness - r - 20)
  )
  const w = LB.bridge / 2
  const bridge = subtract(
    subtract(block([PUCK - 6, -w, 0], [HOLE_SIGN + 0.4, w, LB.deck]), underBridge()),
    over
  )
  const sign = subtract(signBlock(HOLE_SIGN, 0, LB.top), underBridge())
  const label = fuse(puck(PUCK, LB.thickness), bridge, sign)
  return inlaid(label, name, HOLE_FACE, HOLE_MARK)
}

/** The inlay as it prints: the mark's elements at their own size, `depth` thick, the face read on top. */
export function buildInlay(name: EventMark): Solid[] {
  return mark(name, 0).map(e => elementSolid(e, 0, DEPTH))
}

/** A label where it lies on the board, on the hub. */
export function placeLabel(kind: 'planet' | 'blackHole', name: EventMark): Solid {
  const s = kind === 'planet' ? buildPlanetLabel(name) : buildHoleLabel(name)
  return move(turn(s, 'z', FACING), 0, 0, TOP)
}

/** The inlay in its label's pockets on the board, flush with the sign's face (viewer only). */
export function placeInlay(kind: 'planet' | 'blackHole', name: EventMark): Solid[] {
  const [xo, zc] = kind === 'planet' ? [PLANET_FACE, PLANET_MARK] : [HOLE_FACE, HOLE_MARK]
  return mark(name, 0).map(e =>
    move(turn(onFace(elementSolid(e, -DEPTH, 0), xo, zc), 'z', FACING), 0, 0, TOP)
  )
}

/** How high a label lifts the body on its well. */
export const LIFT = { planet: LP.thickness, blackHole: LB.thickness }
