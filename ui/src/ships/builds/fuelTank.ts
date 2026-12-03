/**
 * The fuel tank, built from the yard's kit (see `../modules.ts` for the
 * frame and the kit): a pressure vessel, the same module in every flank
 * mount.
 *
 * A round capsule lies fore and aft, a cylinder with an elliptical head at
 * each end, sunk to below its axis in a dark saddle on the plinth. Two steel
 * clamp bands bind it, each footed and bolted to the saddle either side. A
 * steel neck with a dark flange stands out of each head on a steel chock.
 * Along its crest a cyan sight strip is sunk between two steel rails. Steel
 * ribs brace the saddle's dorsal and ventral faces.
 *
 * It prints upright on its base plate. A round surface hangs only where it
 * faces more than 45 degrees down, which on the tank and the bands is below
 * the saddle's top, and the chocks carry the necks' undersides. The tank is
 * a lathe and the bands are cylinders, so the print turns them truly round.
 */
import { Group, LatheGeometry, Vector2 } from 'three'
import { armoredSection } from '../loft'
import { describe } from '../solid'
import type { ModuleBuild } from '../modules'

type Vec3 = [number, number, number]
type V2 = [number, number]

/** Turns a solid along +Y to run along +X. */
const ALONG: Vec3 = [0, 0, -Math.PI / 2]

/** The plinth's top, the tank's axis and its radius. */
const PLINTH = 0.3
const AXIS = 0.56
const R = 0.3
/**
 * The saddle: its half length, top and half width, narrowing to `endW` from
 * `taper` out, so its ends stay inside the base plate's clipped corners.
 */
const SADDLE = { half: 0.8, taper: 0.72, top: 0.47, w: 0.42, endW: 0.34 }
/** The barrel's half length, and each head's depth (an elliptical head, 2:1 or so). */
const BARREL = 0.5
const HEAD = 0.2
/** The clamp bands' x, their half width and how far they stand off the tank. */
const CLAMPS = [-0.3, 0.3]
const BAND = { half: 0.04, proud: 0.04 }
/** Round solids' segments. */
const SEGMENTS = 48

/** A closed [radius, y] outline turned round y: described. */
function lathe(profile: V2[]) {
  const points = [...profile, profile[0]].map(([r, y]) => new Vector2(r, y))
  return describe(new LatheGeometry(points, SEGMENTS), {
    kind: 'lathe',
    profile: profile.map(p => [...p] as V2),
  })
}

/** The capsule's outline, axis to axis: a quarter ellipse at each end of the barrel. */
function capsule(): V2[] {
  const steps = 10
  const head = (sign: number) =>
    Array.from({ length: steps + 1 }, (_, i): V2 => {
      const a = (i / steps) * (Math.PI / 2)
      return [R * Math.sin(a), sign * (BARREL + HEAD * Math.cos(a))]
    })
  return [...head(-1), ...head(1).reverse()]
}

export const fuelTank: ModuleBuild = (k, p) => {
  const { add, box, plate, prism, cylinder, m } = k
  plate(p, [1.64, 0.08, 1.06], [0, 0.26, 0], m.dark)

  // The saddle, and the ribs down its dorsal and ventral faces.
  const h = (SADDLE.top - PLINTH) / 2
  add(
    p,
    armoredSection([
      [-SADDLE.half, h, SADDLE.endW, PLINTH + h],
      [-SADDLE.taper, h, SADDLE.w, PLINTH + h],
      [SADDLE.taper, h, SADDLE.w, PLINTH + h],
      [SADDLE.half, h, SADDLE.endW, PLINTH + h],
    ]),
    m.dark
  )
  for (const s of [-1, 1])
    for (const x of [-0.62, -0.47, 0.47, 0.62])
      box(p, [0.04, 0.14, 0.03], [x, PLINTH + 0.07, s * (SADDLE.w + 0.005)], m.steel)

  // The vessel, and a neck and flange out of each head on a chock.
  const tank = new Group()
  tank.name = 'fuel_tank_vessel'
  p.add(tank)
  add(tank, lathe(capsule()), m.pale, [0, AXIS, 0], ALONG)
  const end = BARREL + HEAD
  for (const s of [-1, 1]) {
    cylinder(tank, 0.08, 0.08, 0.12, [s * (end - 0.02), AXIS, 0], m.steel, ALONG, 24)
    cylinder(tank, 0.1, 0.1, 0.03, [s * (end + 0.055), AXIS, 0], m.dark, ALONG, 24)
    // The chock, up to the axis, so the neck and the flange stand on it.
    box(
      tank,
      [0.145, AXIS - SADDLE.top + 0.01, 0.24],
      [s * (end + 0.0125), (AXIS + SADDLE.top - 0.01) / 2, 0],
      m.steel
    )
  }

  // The clamp bands, each footed and bolted to the saddle either side.
  for (const x of CLAMPS) {
    // Solid through: the tank fills it, and a plain cylinder keeps its
    // edges square on the board and its faces true in the print.
    cylinder(
      tank,
      R + BAND.proud,
      R + BAND.proud,
      2 * BAND.half,
      [x, AXIS, 0],
      m.steel,
      ALONG,
      SEGMENTS
    )
    for (const s of [-1, 1]) {
      box(tank, [0.12, 0.1, 0.1], [x, SADDLE.top + 0.05, s * 0.32], m.steel)
      prism(tank, 6, 0.035, 0.03, [x, SADDLE.top + 0.115, s * 0.32], m.dark)
    }
  }

  // The sight strip along the crest between the bands: cyan sunk between
  // two steel rails, both set into the round top.
  const crest = AXIS + R
  for (const z of [-0.07, 0.07]) box(tank, [0.44, 0.05, 0.04], [0, crest, z], m.steel)
  box(tank, [0.42, 0.025, 0.1], [0, crest - 0.0025, 0], m.cyan)
}
