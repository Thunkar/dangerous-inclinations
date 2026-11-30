/**
 * The event deck as the printed cards draw it: the engine's 24 cards
 * (`EVENT_DECK` in the engine's `models/eventDeck.ts`), each with the place
 * it lands named the way the cards' maps and words name it. The engine holds
 * the cards and the rules; this only reads them, so the cards on the table
 * and the rules cannot drift.
 */
import {
  BLACK_HOLE_ID,
  EVENT_DECK as CARDS,
  EVENT_FAMILY,
  TRANSFER_LANES,
  type EventCard,
  type EventFamily as EngineFamily,
  type EventKind as EngineKind,
  type EventPlace,
} from '@dangerous-inclinations/engine'

export type EventKind = EngineKind
export type EventFamily = EngineFamily
export type Planet = 'alpha' | 'beta' | 'gamma'
export type Well = 'blackHole' | Planet

export const FAMILY: Record<EventKind, EventFamily> = EVENT_FAMILY

/** Rings a well has on the board. */
export const RINGS: Record<'blackHole' | 'planet', number> = { blackHole: 5, planet: 4 }

/** A run of sectors on one ring, `from` and `count` clockwise. */
export interface Arc {
  ring: number
  from: number
  count: number
}

/** What a card marks on the board, for its map. */
export type Place =
  | { kind: 'none' }
  | { kind: 'cells'; well: Well; rings: number[]; arcs: { from: number; count: number }[] }
  | { kind: 'mouths'; a: { well: Well; arc: Arc }; b: { well: Well; arc: Arc } }
  | { kind: 'wreck'; well: Well; ring: number; sector: number }

export interface EventCardSpec {
  kind: EventKind
  place: Place
  /** Words for the card's slots. */
  slots: Record<string, string | number>
}

/** The cards' name for an engine well id. */
const wellOf = (id: string): Well =>
  id === BLACK_HOLE_ID ? 'blackHole' : (id.replace('planet-', '') as Planet)
/** "4–7", held together on one line. */
const span = (from: number, count: number) => `${from}\u2060–\u2060${(from + count - 1) % 24}`
const name = (w: Well) => (w === 'blackHole' ? 'Black hole' : w[0].toUpperCase() + w.slice(1))

function placeOf(p: EventPlace): Place {
  switch (p.kind) {
    case 'none':
      return p
    case 'cells':
      return { kind: 'cells', well: wellOf(p.wellId), rings: p.rings, arcs: p.arcs }
    case 'mouths':
      return {
        kind: 'mouths',
        a: { well: wellOf(p.a.wellId), arc: { ring: p.a.ring, ...p.a.arc } },
        b: { well: wellOf(p.b.wellId), arc: { ring: p.b.ring, ...p.b.arc } },
      }
    case 'wreck':
      return { kind: 'wreck', well: wellOf(p.wellId), ring: p.ring, sector: p.sector }
  }
}

/** The planet whose lane a burst's beam runs along: the lane arc on the black hole the beam is in. */
function beamPlanet(from: number): Well {
  const lane = TRANSFER_LANES.find(
    l =>
      l.blackHoleArc.wellId === BLACK_HOLE_ID &&
      (from - l.blackHoleArc.startSector + 24) % 24 < l.blackHoleArc.length
  )
  return wellOf(lane?.planetId ?? BLACK_HOLE_ID)
}

function slotsOf(card: EventCard, place: Place): Record<string, string | number> {
  switch (card.kind) {
    case 'gamma_ray_burst': {
      if (place.kind !== 'cells') return {}
      const [a, b] = place.arcs
      return {
        planet: name(beamPlanet(a.from)),
        a: span(a.from, a.count),
        b: span(b.from, b.count),
      }
    }
    case 'magnetic_storm':
      return place.kind === 'cells' ? { well: name(place.well), wellIn: place.well } : {}
    case 'wormhole':
      return place.kind === 'mouths'
        ? {
            from: name(place.a.well),
            to: name(place.b.well),
            sectors: span(place.a.arc.from, place.a.arc.count),
          }
        : {}
    case 'derelict':
      return place.kind === 'wreck' ? { ring: place.ring, sector: place.sector } : {}
    case 'radiation_belt':
      return place.kind === 'cells' ? { planet: name(place.well) } : {}
    default:
      return {}
  }
}

/** The deck in print order: hazards, fields, windows, calm. */
export const EVENT_DECK: EventCardSpec[] = CARDS.map(card => {
  const place = placeOf(card.place)
  return { kind: card.kind, place, slots: slotsOf(card, place) }
})
