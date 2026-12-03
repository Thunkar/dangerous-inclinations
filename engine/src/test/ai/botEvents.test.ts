/**
 * The bots and the round event deck (RULES §Events): hazards priced and
 * dodged, the wormhole crossed, the Penrose window burned out of, a derelict
 * salvaged and a storm's well read as walls down.
 * Every behaviour is checked against the same table without the card.
 */
import { describe, it, expect } from 'vitest'
import type { GameState, PlayerAction, Position } from '../../models/game.ts'
import { MAX_REACTION_MASS, MOVE_ACTION_TYPES } from '../../models/game.ts'
import { HAZARD_HEAT, TIDAL_DAMAGE, type EventKind } from '../../models/eventDeck.ts'
import { inBurst } from '../../game/eventDeck.ts'
import { legalMoves } from '../../game/movement.ts'
import { positionOf } from '../../game/geometry.ts'
import { viewFor } from '../../game/view.ts'
import { executeTurn } from '../../game/turns.ts'
import { seatOptions } from '../../agent/options.ts'
import { botDecideActions } from '../../ai/index.ts'
import { generateCandidates } from '../../ai/planner.ts'
import { DEFAULT_BOT_PARAMETERS } from '../../ai/types.ts'
import { exposureAt } from '../../ai/behaviors/exposure.ts'
import { avoidingHazards, hazardCover, landingCost, routeTable } from '../../ai/behaviors/events.ts'
import { getSuccessors } from '../../ai/movementPlanner/successors.ts'
import { planShipToTarget, staticTarget, stopsInside } from '../../ai/movementPlanner/index.ts'
import {
  ALPHA,
  BH,
  GAMMA,
  LOADOUTS,
  destroyMission,
  eventCardOf,
  eventsOf,
  getPlayer,
  getShip,
  interceptMission,
  makeTwoPlayerGame,
  salvageMission,
  situationOf,
  surveyMission,
  withEventNow,
  withMissions,
  takenData,
  withPlayer,
  withPower,
  withShip,
  withSub,
} from '../testUtils.ts'

/** `state` with `kind` in Coming, the deck on. */
function withEventComing(state: GameState, kind: EventKind): GameState {
  const card = eventCardOf(kind)
  return {
    ...state,
    events: true,
    eventDeck: {
      ...state.eventDeck,
      draw: state.eventDeck.draw.filter(id => id !== card.id),
      coming: card.id,
    },
  }
}

/** p1's turn as its bot decides it, played: the actions and the result. */
function botTurn(state: GameState) {
  const actions = botDecideActions(viewFor(state, 'p1')).actions
  const result = executeTurn(state, actions)
  expect(result.errors).toBeUndefined()
  return { actions, result }
}

/** Where p1 ended its turn. */
const endOf = (state: GameState) => positionOf(getShip(state, 'p1'))

describe('a landing on the card in force', () => {
  const at = (ring: number, sector: number, wellId = BH): Position => ({ wellId, ring, sector })
  // Alpha's burst beams are black hole sectors 5–6 and 17–18 on every ring.
  it.each<[string, EventKind, Position, number, { heat: number; hull: number; onHazard: boolean }]>(
    [
      // A burst is a field: its beam costs a landing nothing.
      ['a burst beam', 'gamma_ray_burst', at(3, 5), 0, { heat: 0, hull: 0, onHazard: false }],
      [
        'a belt',
        'radiation_belt',
        at(1, 3, ALPHA),
        0,
        { heat: HAZARD_HEAT, hull: 0, onHazard: true },
      ],
      [
        'the tides, unwalled',
        'tidal_disruption',
        at(1, 3),
        0,
        { heat: 0, hull: TIDAL_DAMAGE, onHazard: true },
      ],
      [
        'the tides through one cube',
        'tidal_disruption',
        at(1, 3),
        1,
        { heat: 1, hull: 1, onHazard: true },
      ],
      [
        'the tides through a full wall',
        'tidal_disruption',
        at(1, 3),
        2,
        { heat: 2, hull: 0, onHazard: true },
      ],
      ['above the tides', 'tidal_disruption', at(2, 3), 0, { heat: 0, hull: 0, onHazard: false }],
      ['a quiet sky', 'quiet_sky', at(3, 5), 0, { heat: 0, hull: 0, onHazard: false }],
    ]
  )('%s costs what the check will bill', (_case, kind, landing, walls, cost) => {
    const state = withEventNow(makeTwoPlayerGame(), kind)
    expect(landingCost(situationOf(state), landing, walls, 0)).toEqual(cost)
  })

  it('costs nothing on the turn back from Home, which no hazard touches', () => {
    const state = withEventNow(makeTwoPlayerGame(), 'tidal_disruption')
    const back = {
      ...state,
      players: state.players.map(p => (p.id === 'p1' ? { ...p, recovering: true } : p)),
    }
    expect(landingCost(situationOf(back), at(1, 3), 0, 0).hull).toBe(0)
  })
})

describe('bots keep off the hazard in force', () => {
  // p2 is out of the way, in Gamma's well.
  const from = (ring: number, sector: number) =>
    makeTwoPlayerGame({ ring, sector }, { wellId: GAMMA, ring: 3, sector: 13 })

  it('ends its turn on a burst beam as it would with no card: the burst is no hazard', () => {
    // p1 coasts from ring 3 sector 2 onto sector 6, Alpha's beam, at 4 a turn.
    const burst = eventCardOf('gamma_ray_burst')
    const calm = botTurn(withEventNow(from(3, 2), 'quiet_sky'))
    const lit = botTurn(withEventNow(from(3, 2), 'gamma_ray_burst'))
    expect(inBurst(burst, endOf(calm.result.gameState))).toBe(true)
    expect(endOf(lit.result.gameState)).toEqual(endOf(calm.result.gameState))
    expect(hazardCover(viewFor(withEventComing(from(3, 2), 'gamma_ray_burst'), 'p1'))).toBeNull()
  })

  it('reroutes a goal whose second turn would end on the hazard coming', () => {
    // From ring 3 sector 2 to ring 2 sector 22, the fastest route stops on
    // ring 1 at the end of its second turn: Tidal disruption's ring.
    const state = withEventComing(from(3, 2), 'tidal_disruption')
    const situation = situationOf(state)
    const cover = hazardCover(situation.view)!
    const table = routeTable(situation.view, situation.me, situation.status.position)
    const ship = getShip(state, 'p1')
    const target = staticTarget({ wellId: BH, ring: 2, sector: 22 })
    const plain = planShipToTarget(ship, target, 12, 0, table)!
    const dodging = planShipToTarget(ship, target, 12, 0, avoidingHazards(table, cover))!
    expect(stopsInside(plain, cover)).toBe(true)
    expect(stopsInside(dodging, cover)).toBe(false)
    expect(dodging.totalTurns).toBeLessThanOrEqual(plain.totalTurns + 1)
    // The cover reads Coming on the route's second turn only.
    expect(cover.covers({ wellId: BH, ring: 1, sector: 5 }, 2)).toBe(true)
    expect(cover.covers({ wellId: BH, ring: 1, sector: 5 }, 1)).toBe(false)
  })
})

describe('bots never fire or scan into or out of a Gamma-ray burst', () => {
  // Alpha's burst beams are black hole sectors 5–6 and 17–18 on every ring.
  // With no card, each bot acts at p2 from the beam or into it: a railgun
  // gunship hunting p2 (Destroy) and a sensor bow after its data (Intercept).
  const table = (kind: EventKind, p1: Position, p2: Position, scanning: boolean) =>
    withMissions(
      withEventNow(
        makeTwoPlayerGame({ ...p1, loadout: scanning ? LOADOUTS.sensor : LOADOUTS.gunship }, p2, {
          turn: 5,
        }),
        kind
      ),
      'p1',
      [scanning ? interceptMission('p2') : destroyMission('p2')]
    )
  const at = (ring: number, sector: number): Position => ({ wellId: BH, ring, sector })
  /** p1's shots and scans, each with whether it comes before the turn's move. */
  const acts = (actions: PlayerAction[], scanning: boolean) => {
    const move = actions.find(a => MOVE_ACTION_TYPES.has(a.type))
    return actions
      .filter(a => a.type === (scanning ? 'scan' : 'fire_weapon'))
      .map(a => ({ beforeMove: !!move && a.sequence! < move.sequence! }))
  }

  it.each<[string, Position, Position, boolean]>([
    ['shoot into it', at(3, 3), at(3, 5), false],
    ['scan into it', at(3, 3), at(3, 5), true],
  ])('%s: never, though they would with no card', (_case, p1, p2, scanning) => {
    const calm = botTurn(table('quiet_sky', p1, p2, scanning))
    expect(acts(calm.actions, scanning).length).toBeGreaterThan(0)
    const lit = botTurn(table('gamma_ray_burst', p1, p2, scanning))
    expect(acts(lit.actions, scanning)).toEqual([])
  })

  it.each<[string, Position, Position, boolean]>([
    ['shoot out of it', at(2, 5), at(3, 4), false],
    ['scan out of it', at(3, 5), at(3, 8), true],
  ])('%s: only after moving off the beam', (_case, p1, p2, scanning) => {
    // With no card, the bot acts from the beam, before its move.
    const calm = botTurn(table('quiet_sky', p1, p2, scanning))
    expect(acts(calm.actions, scanning).some(a => a.beforeMove)).toBe(true)
    const lit = botTurn(table('gamma_ray_burst', p1, p2, scanning))
    expect(acts(lit.actions, scanning).filter(a => a.beforeMove)).toEqual([])
  })
})

describe('the wormhole', () => {
  const mouth: Position = { wellId: BH, ring: 3, sector: 4 }
  const pair = eventCardOf('wormhole')

  it.each<[string, Parameters<typeof getSuccessors>[2], number | null]>([
    ['with its pair open', { allowWellTransfers: true, wormholes: [pair] }, 3],
    [
      'with its pair open and a compressor',
      { allowWellTransfers: true, wormholes: [pair], hasFuelCompressor: true },
      1,
    ],
    ['with no pair open', { allowWellTransfers: true, event: pair }, null],
    ['on a quiet turn', { allowWellTransfers: true, wormholes: [pair], noCrossing: true }, null],
  ])('the planner offers a crossing from a mouth %s, for %s fuel', (_case, options, fuel) => {
    const crossings = getSuccessors({ ...mouth, facing: 'retrograde' }, 5, options).filter(
      s => s.actionType === 'cross'
    )
    expect(crossings.map(c => c.massCost)).toEqual(fuel === null ? [] : [fuel])
    if (fuel !== null)
      expect(crossings[0].position).toEqual({
        wellId: ALPHA,
        ring: 3,
        sector: 4,
        facing: 'prograde',
      })
  })

  it("reads Coming: a Wormhole there opens on the route's second turn, a Collapse closes all", () => {
    const base = withEventNow(makeTwoPlayerGame({ ...mouth }), 'quiet_sky')
    const events = (s: GameState) => routeTable(viewFor(s, 'p1'), getPlayer(s, 'p1'), mouth).events!
    const opening = events(withEventComing(base, 'wormhole'))
    expect(opening.open).toEqual([])
    expect(opening.openLater).toEqual([pair])
    const closing = events(
      withEventComing({ ...base, openWormholes: [pair.id] }, 'wormhole_collapse')
    )
    expect(closing.open).toEqual([pair])
    expect(closing.openLater).toEqual([])
  })

  /** p1 on the mouth carrying Intercept data Alpha's station wants. */
  const carrying = (
    kind: EventKind,
    facing: 'prograde' | 'retrograde' = 'prograde',
    open: number[] = []
  ) => {
    const mission = interceptMission('p2', 'intercept-p2', ALPHA)
    const state = withEventNow(
      withMissions(makeTwoPlayerGame({ ...mouth, facing }, { ring: 1, sector: 16 }), 'p1', [
        mission,
      ]),
      kind
    )
    return withPlayer({ ...state, openWormholes: [...state.openWormholes, ...open] }, 'p1', {
      cargo: [takenData(mission)],
    })
  }

  it.each<[string, GameState, PlayerAction['type'][] | null]>([
    ['under a quiet sky, no pair open', carrying('quiet_sky'), null],
    ['with its Wormhole Now', carrying('wormhole'), ['cross']],
    [
      'with its pair open after the card left Now',
      carrying('quiet_sky', 'prograde', [pair.id]),
      ['cross'],
    ],
    ['facing retrograde, rotating first', carrying('wormhole', 'retrograde'), ['rotate', 'cross']],
  ])('crosses to Alpha for a station there %s', (_case, state, moves) => {
    const turn = botTurn(state)
    const types = turn.actions.map(a => a.type).filter(t => t === 'cross' || t === 'rotate')
    if (moves === null) {
      expect(types).not.toContain('cross')
      return
    }
    expect(types.slice(0, moves.length)).toEqual(moves)
    expect(eventsOf(turn.result.events, 'crossed')).toHaveLength(1)
    expect(endOf(turn.result.gameState).wellId).toBe(ALPHA)
  })
})

describe('the Penrose window', () => {
  const deep = (fuel: number) =>
    withShip(
      makeTwoPlayerGame({ ring: 1, sector: 0 }, { wellId: GAMMA, ring: 3, sector: 12 }),
      'p1',
      { reactionMass: fuel }
    )

  it.each<[string, EventKind, boolean]>([
    ['in a Penrose window', 'penrose_window', true],
    ['under a quiet sky', 'quiet_sky', false],
  ])('an empty tank may burn out of ring 1 %s: %s', (_case, kind, open) => {
    const state = withEventNow(deep(0), kind)
    const ship = getShip(state, 'p1')
    const now = viewFor(state, 'p1').eventSlots.now
    const out = legalMoves(ship, now).burns.filter(b => b.toRing > ship.ring)
    expect(out.length > 0).toBe(open)
    // The agent seat offers what the engine takes.
    const seat = seatOptions(viewFor(state, 'p1')).burns.filter(b => b.toRing > ship.ring)
    expect(seat.length > 0).toBe(open)
    if (open) expect(out.every(b => b.penrose)).toBe(true)
  })

  it('the planner reads an outward burn from its rings as fuel gained', () => {
    const options = { allowWellTransfers: true, event: eventCardOf('penrose_window') }
    const burns = getSuccessors(
      { wellId: BH, ring: 1, sector: 0, facing: 'prograde' },
      0,
      options
    ).filter(s => s.actionType === 'burn_prograde')
    expect(burns.length).toBeGreaterThan(0)
    expect(burns.every(s => s.massCost < 0)).toBe(true)
    const inward = getSuccessors(
      { wellId: BH, ring: 2, sector: 0, facing: 'prograde' },
      0,
      options
    ).filter(s => s.actionType === 'burn_retrograde')
    expect(inward).toHaveLength(0)
  })

  it('a diver takes the data and burns out on the window, filling the tank', () => {
    const state = (kind: EventKind) =>
      withEventNow(withMissions(deep(2), 'p1', [surveyMission()]), kind)
    const open = botTurn(state('penrose_window'))
    expect(open.actions.some(a => a.type === 'survey')).toBe(true)
    const [fuel] = eventsOf(open.result.events, 'penrose_fuel')
    expect(fuel?.amount).toBeGreaterThan(0)
    expect(getShip(open.result.gameState, 'p1').reactionMass).toBeGreaterThan(2)
    expect(getShip(open.result.gameState, 'p1').reactionMass).toBeLessThanOrEqual(MAX_REACTION_MASS)
  })
})

describe('the derelict', () => {
  it.each<[string, string]>([
    ['a derelict', 'derelict-17-r3'],
    ["a ship's own wreck", 'wreck-p3-r2'],
  ])('a Salvage holder goes for %s like any wreck', (_case, wreckId) => {
    const base = withMissions(
      makeTwoPlayerGame({ ring: 4, sector: 0 }, { ring: 1, sector: 12 }),
      'p1',
      [salvageMission()]
    )
    const state: GameState = {
      ...withEventNow(base, 'derelict'),
      wrecks: [{ id: wreckId, wellId: BH, ring: 4, sector: 6 }],
    }
    const goal = situationOf(state).currentGoal
    expect(goal?.type).toBe('salvage')
    expect(goal?.wreckId).toBe(wreckId)
  })
})

describe('the magnetic storm', () => {
  // p2 holds a full wall, in the black hole, two sectors ahead of p1's disruptor bow.
  const walled = (kind: EventKind) =>
    withEventNow(
      withSub(
        withPower(
          makeTwoPlayerGame(
            { ring: 3, sector: 0, loadout: LOADOUTS.disruptor },
            { ring: 3, sector: 1, loadout: LOADOUTS.twoShields }
          ),
          'p2',
          'side-2',
          2
        ),
        'p2',
        'side-2',
        { isRevealed: true }
      ),
      kind
    )

  it.each<[EventKind, boolean]>([
    ['magnetic_storm', true],
    ['quiet_sky', false],
  ])('with %s in force a walled rival reads as walls down: %s', (kind, down) => {
    const p2 = situationOf(walled(kind)).opponents[0]
    expect(p2.stormed).toBe(down)
    expect(p2.shieldAbsorption === 0).toBe(down)
  })

  it('fires the disruptor into a wall the storm has taken down, and not into one standing', () => {
    const disrupts = (state: GameState) =>
      generateCandidates(situationOf(state), DEFAULT_BOT_PARAMETERS).some(c =>
        c.actions.some(a => a.type === 'fire_weapon' && a.data.subsystemId === 'forward-0')
      )
    expect(disrupts(walled('quiet_sky'))).toBe(false)
    expect(disrupts(walled('magnetic_storm'))).toBe(true)
  })

  it("prices a landing in the storm's well at the hull its walls would have kept", () => {
    // p2 guns p1's ring from beside it; p1 flies a wall.
    const state = (kind: EventKind) =>
      withEventNow(
        withSub(
          makeTwoPlayerGame(
            { ring: 3, sector: 0, loadout: LOADOUTS.twoShields },
            { ring: 3, sector: 2, loadout: LOADOUTS.twoShields }
          ),
          'p2',
          'forward-0',
          { isRevealed: true }
        ),
        kind
      )
    const landing: Position = { wellId: BH, ring: 3, sector: 4 }
    const storm = situationOf(state('magnetic_storm'))
    expect(exposureAt(storm, landing, 0).hullLoss).toBeGreaterThan(
      exposureAt(storm, landing, 0, true).hullLoss
    )
    expect(landingCost(storm, landing, 0, 0).hull).toBeGreaterThan(0)
    expect(landingCost(situationOf(state('quiet_sky')), landing, 0, 0).hull).toBe(0)
  })
})
