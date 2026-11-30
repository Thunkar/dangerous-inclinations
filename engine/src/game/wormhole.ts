/**
 * A wormhole crossing (RULES §Events, Wormhole): a Wormhole that reaches Now
 * opens its two mouths, and they stay open until a Collapse. A ship facing
 * prograde on any sector of an open mouth may make the turn's one move a
 * crossing, to the same ring and sector of the other mouth, for a jump's fuel
 * (less with a working compressor, as on a jump) and 3 energy on the engines,
 * with no drift and its facing kept. Actions go before and after it as around
 * any move. Missiles never cross: they only fly and ride their orbits.
 */
import type { Position, ShipState } from '../models/game.ts'
import type { EventDraft } from '../models/events.ts'
import { CROSSING_ENGINES, inArc, type EventCard } from '../models/eventDeck.ts'
import { calculateJumpMassCost } from '../models/rings.ts'
import { positionOf } from './geometry.ts'
import { useSubsystem, workingCompressors } from './ship.ts'

/** Where a crossing from `at` comes out, or null when `at` is on no mouth of an open wormhole. */
export function crossingExit(open: readonly EventCard[], at: Position): Position | null {
  for (const card of open) {
    if (card.kind !== 'wormhole' || card.place.kind !== 'mouths') continue
    const { a, b } = card.place
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      if (at.wellId === from.wellId && at.ring === from.ring && inArc(from.arc, at.sector))
        return { wellId: to.wellId, ring: to.ring, sector: at.sector }
    }
  }
  return null
}

/** Fuel a crossing costs: an unphased jump's, so a working compressor cuts it as it cuts a jump. */
export function crossingFuel(ship: Pick<ShipState, 'subsystems'>): number {
  return calculateJumpMassCost(0, workingCompressors(ship).length > 0)
}

/** Energy a crossing puts on the engines. */
export function crossingEngines(): number {
  return CROSSING_ENGINES
}

/**
 * Put the ship through the wormhole to `to` (validated): its fuel, its
 * engines' cubes, no drift. A compressor that paid for it turns face-up, as
 * on a jump.
 */
export function applyCrossing(
  ship: ShipState,
  playerId: string,
  to: Position
): { ship: ShipState; events: EventDraft[]; heat: number; massSpent: number; from: Position } {
  const from = positionOf(ship)
  const massSpent = crossingFuel(ship)
  const moved: ShipState = { ...ship, ...to, reactionMass: ship.reactionMass - massSpent }
  const lit = useSubsystem(moved, playerId, 'engines', 'fired', CROSSING_ENGINES)
  let out = lit.ship
  let heat = lit.heat
  const events = [...lit.events]
  for (const compressor of workingCompressors(out)) {
    const r = useSubsystem(out, playerId, compressor.id, 'compressed_jump')
    out = r.ship
    heat += r.heat
    events.push(...r.events)
  }
  return { ship: out, events, heat, massSpent, from }
}
