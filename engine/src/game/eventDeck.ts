/**
 * The round event deck in play (RULES §Events). The cards and where each
 * lands are data (`models/eventDeck.ts`); this is what they do.
 *
 * Two public slots, Coming and Now. Once a round, after the stations move,
 * the Now card is discarded, Coming moves to Now and a new card is drawn into
 * Coming. The first card is drawn at the end of round 1, so the first Now is
 * in force in round 3. The deck is shuffled at setup from its own random
 * stream (`GameState.eventRngState`), never from the dice's, so the deck can
 * be switched off or a card swapped without moving any roll.
 *
 * Every question a card answers takes the card in force (`now`), so the
 * referee asks it of the state and a seat's walk of its view. A Wormhole is
 * the exception: its mouths open when it reaches Now and stay open, on
 * `GameState.openWormholes`, until a Collapse reaches Now.
 */
import { fuelCapacity } from './tank.ts'
import type { EventDeckState, GameState, Position, ShipState, Wreck } from '../models/game.ts'
import type { EventDraft } from '../models/events.ts'
import {
  EVENT_DECK,
  HAZARD_HEAT,
  TIDAL_DAMAGE,
  eventCard,
  inCells,
  type EventCard,
} from '../models/eventDeck.ts'
import { SHIELD_POINTS_PER_ENERGY } from '../models/subsystems.ts'
import { Rng } from '../utils/rng.ts'
import { positionOf } from './geometry.ts'
import { soakHit } from './damage.ts'
import { ringAfter } from './movement.ts'
import { BURN_COSTS, calculateBurnMassCost } from '../models/rings.ts'
import type { BurnIntensity } from '../models/game.ts'

/**
 * The event stream's seed, read off the game's: a fixed scramble of it, so
 * the two streams start apart and the deck never shares a draw with a die.
 */
export function eventStreamSeed(seed: number): number {
  return (seed ^ 0x5bd1e995) | 0
}

/** The deck at setup: every card shuffled face down, both slots empty. */
export function createEventDeck(seed: number): {
  eventDeck: EventDeckState
  eventRngState: number
} {
  const rng = new Rng(eventStreamSeed(seed))
  const draw = rng.shuffle(EVENT_DECK.map(c => c.id))
  return { eventDeck: { draw, discard: [], coming: null, now: null }, eventRngState: rng.state }
}

/** The card in force this round, or null. */
export function nowCard(state: Pick<GameState, 'eventDeck'>): EventCard | null {
  const id = state.eventDeck.now
  return id === null ? null : eventCard(id)
}

/** The card in force next round, or null. */
export function comingCard(state: Pick<GameState, 'eventDeck'>): EventCard | null {
  const id = state.eventDeck.coming
  return id === null ? null : eventCard(id)
}

/** The Wormholes open on the board, as cards. */
export function openWormholeCards(state: Pick<GameState, 'openWormholes'>): EventCard[] {
  return state.openWormholes.map(eventCard)
}

/**
 * The pairs open once `card` reaches Now: a Wormhole opens its own (one
 * already open stays as it is), a Collapse closes every one.
 */
export function openAfter(open: readonly number[], card: EventCard | null): number[] {
  if (card?.kind === 'wormhole_collapse') return []
  if (card?.kind !== 'wormhole' || open.includes(card.id)) return [...open]
  return [...open, card.id].sort((a, b) => a - b)
}

/**
 * The once-a-round step, after the stations move: the Now card is
 * discarded, Coming moves to Now, and the top card is drawn into Coming (the
 * discard shuffled back first, on the deck's own stream, if the pile is
 * empty). A Derelict reaching Now puts its wreck on the board, a Wormhole
 * opens its mouths and a Collapse closes every open one. Nothing happens with
 * the deck off.
 */
export function advanceEventDeck(state: GameState): { state: GameState; events: EventDraft[] } {
  if (!state.events) return { state, events: [] }
  const events: EventDraft[] = []
  const deck = state.eventDeck
  const discard = deck.now === null ? deck.discard : [...deck.discard, deck.now]
  const now = deck.coming
  events.push({
    type: 'event_now',
    cardId: now,
    kind: now === null ? null : eventCard(now).kind,
    discarded: deck.now,
  })
  const nowDrawn = now === null ? null : eventCard(now)
  const openWormholes = openAfter(state.openWormholes, nowDrawn)
  if (nowDrawn?.kind === 'wormhole_collapse' && state.openWormholes.length > 0)
    events.push({ type: 'wormholes_collapsed', closed: [...state.openWormholes] })

  let draw = deck.draw
  let pile = discard
  let rngState = state.eventRngState
  if (draw.length === 0 && pile.length > 0) {
    const rng = new Rng(rngState)
    draw = rng.shuffle(pile)
    rngState = rng.state
    pile = []
    events.push({ type: 'event_deck_reshuffled', cards: draw.length })
  }
  const [coming = null, ...rest] = draw
  if (coming !== null)
    events.push({ type: 'event_drawn', cardId: coming, kind: eventCard(coming).kind })

  let wrecks = state.wrecks
  if (now !== null) {
    const card = eventCard(now)
    if (card.place.kind === 'wreck') {
      // Named by the card and the round, so a derelict that comes round again
      // before the last one is salvaged is a second wreck.
      const wreck: Wreck = {
        id: `derelict-${card.id}-r${state.turn}`,
        wellId: card.place.wellId,
        ring: card.place.ring,
        sector: card.place.sector,
      }
      wrecks = [...wrecks, wreck]
      events.push({
        type: 'derelict_appeared',
        cardId: card.id,
        wreckId: wreck.id,
        at: positionOf(wreck),
      })
    }
  }

  return {
    state: {
      ...state,
      wrecks,
      openWormholes,
      eventRngState: rngState,
      eventDeck: { draw: rest, discard: pile, coming, now },
    },
    events,
  }
}

/** The hazard a ship ending its turn at `at` meets, if the card in force is one and covers it. */
export function hazardAt(now: EventCard | null, at: Position): EventCard | null {
  if (!now) return null
  if (now.kind !== 'radiation_belt' && now.kind !== 'tidal_disruption') return null
  return inCells(now.place, at) ? now : null
}

/**
 * A ship's turn ends on a hazard's cells (RULES §Events): at its heat check,
 * before the check is worked out, a belt puts its heat on the
 * track, and Tidal disruption is a hit of its damage with no roll (shields
 * absorb it as they would a weapon's, the points absorbed heat, and no
 * critical). A moored ship and a ship on its turn back are untouched.
 */
export function applyHazard(
  now: EventCard | null,
  ship: ShipState,
  playerId: string,
  exempt: boolean
): { ship: ShipState; events: EventDraft[] } {
  const at = positionOf(ship)
  const hazard = exempt ? null : hazardAt(now, at)
  if (!hazard) return { ship, events: [] }
  if (hazard.kind === 'tidal_disruption') {
    const hit = soakHit(
      ship,
      playerId,
      TIDAL_DAMAGE,
      SHIELD_POINTS_PER_ENERGY,
      shieldsDown(now, at)
    )
    return {
      ship: hit.ship,
      events: [
        {
          type: 'hazard_hit',
          playerId,
          cardId: hazard.id,
          kind: hazard.kind,
          at,
          heat: hit.absorbed,
          toHull: hit.toHull,
        },
        ...hit.events,
      ],
    }
  }
  return {
    ship: { ...ship, heat: { currentHeat: ship.heat.currentHeat + HAZARD_HEAT } },
    events: [
      {
        type: 'hazard_hit',
        playerId,
        cardId: hazard.id,
        kind: hazard.kind,
        at,
        heat: HAZARD_HEAT,
        toHull: 0,
      },
    ],
  }
}

/** The well a Magnetic storm in force covers, or null. */
export function stormWell(now: EventCard | null): string | null {
  return now?.kind === 'magnetic_storm' && now.place.kind === 'cells' ? now.place.wellId : null
}

/** Whether shields on a ship at `at` work: not in a Magnetic storm's well (RULES §Events). */
export function shieldsDown(now: EventCard | null, at: { wellId: string }): boolean {
  return stormWell(now) === at.wellId
}

/**
 * Whether `at` is on the cells of a Gamma-ray burst in force (RULES §Events):
 * nobody fires or scans into or out of it, missiles included. Read where a
 * ship stands at the moment it acts or a missile attacks, as a berth is.
 */
export function inBurst(
  now: EventCard | null,
  at: Pick<Position, 'wellId' | 'ring' | 'sector'>
): boolean {
  return now?.kind === 'gamma_ray_burst' && inCells(now.place, at)
}

/**
 * A Penrose window (RULES §Events): a burn outward that starts on one of the
 * card's black hole rings gives the ship the fuel it would have cost, up to
 * a full tank, instead of costing it. The fuel taken aboard, or null when
 * the burn is an ordinary one. `ship` is where the burn starts.
 */
export function penroseGain(
  now: EventCard | null,
  ship: Pick<ShipState, 'wellId' | 'ring' | 'facing' | 'reactionMass' | 'subsystems'>,
  intensity: BurnIntensity,
  sectorAdjustment: number
): number | null {
  if (now?.kind !== 'penrose_window' || now.place.kind !== 'cells') return null
  if (ship.wellId !== now.place.wellId || !now.place.rings.includes(ship.ring)) return null
  const to = ringAfter(ship, BURN_COSTS[intensity].rings)
  if (to === null || to <= ship.ring) return null
  const cost = calculateBurnMassCost(BURN_COSTS[intensity].mass, sectorAdjustment)
  return Math.max(0, Math.min(cost, fuelCapacity(ship) - ship.reactionMass))
}
