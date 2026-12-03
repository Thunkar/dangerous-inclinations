/**
 * The round event deck (RULES §Events): 24 cards, one drawn each round into
 * Coming while the last Coming moves to Now. Each card prints where it lands,
 * so the shuffle is the only random step; a card with several places is in
 * the deck once for each. The printed cards (ui/src/site/events/) are drawn
 * from this list, so the cards on the table and the rules cannot drift.
 *
 * A card's id is its place in the print order, which is also the serial on
 * its foot.
 */
import type { GravityWellId } from './game.ts'
import { BLACK_HOLE_ID, PLANETS, TRANSFER_ARC_LENGTH, TRANSFER_LANES } from './gravityWells.ts'
import { SECTORS_PER_RING } from './rings.ts'

export type EventKind =
  | 'gamma_ray_burst'
  | 'tidal_disruption'
  | 'radiation_belt'
  | 'magnetic_storm'
  | 'wormhole'
  | 'wormhole_collapse'
  | 'penrose_window'
  | 'derelict'
  | 'quiet_sky'

export type EventFamily = 'hazard' | 'window' | 'field' | 'calm'

export const EVENT_FAMILY: Record<EventKind, EventFamily> = {
  gamma_ray_burst: 'field',
  tidal_disruption: 'hazard',
  radiation_belt: 'hazard',
  magnetic_storm: 'field',
  wormhole: 'window',
  wormhole_collapse: 'field',
  penrose_window: 'window',
  derelict: 'window',
  quiet_sky: 'calm',
}

/** A run of sectors, `from` and `count` clockwise. */
export interface EventArc {
  from: number
  count: number
}

/** What a card marks on the board. */
export type EventPlace =
  | { kind: 'none' }
  /** Every sector of `arcs` on every ring of `rings`, in one well. */
  | { kind: 'cells'; wellId: GravityWellId; rings: number[]; arcs: EventArc[] }
  /** A wormhole's two mouths: the same ring and sectors in two wells. */
  | {
      kind: 'mouths'
      a: { wellId: GravityWellId; ring: number; arc: EventArc }
      b: { wellId: GravityWellId; ring: number; arc: EventArc }
    }
  /** Where a derelict appears. */
  | { kind: 'wreck'; wellId: GravityWellId; ring: number; sector: number }

export interface EventCard {
  /** The card's place in the print order: its serial. */
  id: number
  kind: EventKind
  place: EventPlace
}

/** Heat a Radiation belt puts on the track of a ship that ends its turn there. */
export const HAZARD_HEAT = 5
/** Damage Tidal disruption does to a ship that ends its turn there: a hit, no roll. */
export const TIDAL_DAMAGE = 2
/** A wormhole crossing's energy on the engines: a jump's. */
export const CROSSING_ENGINES = 3
/** The ring a wormhole's mouths are on, in both wells. */
export const MOUTH_RING = 3
/** Sectors a wormhole mouth spans. */
export const MOUTH_SECTORS = 3

const BLACK_HOLE_RINGS = [1, 2, 3, 4, 5]
const PLANET_RINGS = [1, 2, 3, 4]
const planetId = (name: 'alpha' | 'beta' | 'gamma') => `planet-${name}`
const PLANET_NAMES = ['alpha', 'beta', 'gamma'] as const
const WHOLE: EventArc[] = [{ from: 0, count: SECTORS_PER_RING }]

/**
 * The burst's two beams: the middle two sectors of each of a planet's lane
 * arcs on the black hole's outer ring, one each side of the ray.
 */
function beams(planet: GravityWellId): EventArc[] {
  return TRANSFER_LANES.filter(l => l.planetId === planet)
    .map(l => l.blackHoleArc)
    .filter(a => a.wellId === BLACK_HOLE_ID)
    .map(a => ({ from: a.startSector + (TRANSFER_ARC_LENGTH - 2) / 2, count: 2 }))
    .sort((p, q) => p.from - q.from)
}

/** Each mouth spans three sectors of ring 3, the same sectors in both wells, so a ship comes out on the sector it went in. */
const MOUTHS: [GravityWellId, GravityWellId, number][] = [
  [BLACK_HOLE_ID, planetId('alpha'), 4],
  [BLACK_HOLE_ID, planetId('beta'), 12],
  [BLACK_HOLE_ID, planetId('gamma'), 20],
  [planetId('alpha'), planetId('beta'), 8],
]

/** Where the two derelicts appear: black hole ring, sector. */
const DERELICTS: [number, number][] = [
  [4, 6],
  [2, 18],
]

type Spec = Omit<EventCard, 'id'>

const bursts = PLANET_NAMES.map(
  (name): Spec => ({
    kind: 'gamma_ray_burst',
    place: {
      kind: 'cells',
      wellId: BLACK_HOLE_ID,
      rings: BLACK_HOLE_RINGS,
      arcs: beams(planetId(name)),
    },
  })
)
const tidal: Spec = {
  kind: 'tidal_disruption',
  place: { kind: 'cells', wellId: BLACK_HOLE_ID, rings: [1], arcs: WHOLE },
}
const belts = PLANET_NAMES.map(
  (name): Spec => ({
    kind: 'radiation_belt',
    place: { kind: 'cells', wellId: planetId(name), rings: [1], arcs: WHOLE },
  })
)
const storms = [BLACK_HOLE_ID, ...PLANET_NAMES.map(planetId)].map(
  (wellId): Spec => ({
    kind: 'magnetic_storm',
    place: {
      kind: 'cells',
      wellId,
      rings: wellId === BLACK_HOLE_ID ? BLACK_HOLE_RINGS : PLANET_RINGS,
      arcs: WHOLE,
    },
  })
)
/** A Collapse closes every open wormhole: it marks nothing on the board. */
const collapse: Spec = { kind: 'wormhole_collapse', place: { kind: 'none' } }
const wormholes = MOUTHS.map(
  ([a, b, from]): Spec => ({
    kind: 'wormhole',
    place: {
      kind: 'mouths',
      a: { wellId: a, ring: MOUTH_RING, arc: { from, count: MOUTH_SECTORS } },
      b: { wellId: b, ring: MOUTH_RING, arc: { from, count: MOUTH_SECTORS } },
    },
  })
)
const penrose: Spec = {
  kind: 'penrose_window',
  place: { kind: 'cells', wellId: BLACK_HOLE_ID, rings: [1, 2], arcs: WHOLE },
}
const derelicts = DERELICTS.map(
  ([ring, sector]): Spec => ({
    kind: 'derelict',
    place: { kind: 'wreck', wellId: BLACK_HOLE_ID, ring, sector },
  })
)
const quiet = Array.from(
  { length: 5 },
  (): Spec => ({ kind: 'quiet_sky', place: { kind: 'none' } })
)

/**
 * The deck in print order: hazards, fields, windows, calm, but for the
 * bursts, a field printed first so the serials and the shuffle stay as they
 * were when it was a hazard.
 */
export const EVENT_DECK: readonly EventCard[] = [
  ...bursts,
  tidal,
  ...belts,
  ...storms,
  collapse,
  ...wormholes,
  penrose,
  ...derelicts,
  ...quiet,
].map((spec, id) => ({ id, ...spec }))

/** The deck's arithmetic is part of the design: one pass in a game of about 22 rounds. */
export const EVENT_DECK_SIZE = 24
if (EVENT_DECK.length !== EVENT_DECK_SIZE)
  throw new Error(`event deck has ${EVENT_DECK.length} cards`)
if (PLANETS.length !== PLANET_NAMES.length) throw new Error('the event deck names three planets')

/** The card with this id. */
export function eventCard(id: number): EventCard {
  return EVENT_DECK[id]
}

/** Whether `p` is on a sector a `cells` place marks. */
export function inCells(
  place: EventPlace,
  p: { wellId: GravityWellId; ring: number; sector: number }
): boolean {
  if (place.kind !== 'cells' || place.wellId !== p.wellId || !place.rings.includes(p.ring))
    return false
  return place.arcs.some(a => inArc(a, p.sector))
}

/** Whether `sector` is on the arc. */
export function inArc(arc: EventArc, sector: number): boolean {
  const offset = (((sector - arc.from) % SECTORS_PER_RING) + SECTORS_PER_RING) % SECTORS_PER_RING
  return offset < arc.count
}
