/**
 * The round event deck (RULES §Events): the two slots and when they turn,
 * the deck's own random stream, and what every card does.
 */
import { describe, it, expect } from 'vitest'
import type { GameState, PlayerAction, Position } from '../../models/game.ts'
import { FIRST_TURN, MAX_REACTION_MASS } from '../../models/game.ts'
import { EVENT_DECK, HAZARD_HEAT, TIDAL_DAMAGE, type EventKind } from '../../models/eventDeck.ts'
import { BURN_COSTS, WELL_TRANSFER_COSTS } from '../../models/rings.ts'
import { advanceEventDeck, createEventDeck, nowCard, openAfter } from '../../game/eventDeck.ts'
import { createGame } from '../../game/setup.ts'
import { executeTurn } from '../../game/turns.ts'
import { viewFor } from '../../game/view.ts'
import { walkTurn } from '../../game/walk.ts'
import { processOwnerMissiles } from '../../game/missiles.ts'
import { driftPosition, ringVelocity, wrapSector } from '../../game/geometry.ts'
import { setupBotGame } from '../../sim/runGame.ts'
import { parseRuleOverrides } from '../../sim/ruleOverrides.ts'
import { botDecideActions } from '../../ai/index.ts'
import { describeViewForAgent } from '../../agent/digest.ts'
import { buildTurn } from '../../agent/intent.ts'
import {
  ALPHA,
  BETA,
  BH,
  LOADOUTS,
  burn,
  coast,
  cross,
  eventCardOf,
  eventsOf,
  executeTurnAs,
  fire,
  getPlayer,
  getShip,
  getSub,
  makeTwoPlayerGame,
  power,
  rotate,
  salvage,
  salvageMission,
  scan,
  withEventNow,
  withMissile,
  withMissions,
  withPlayer,
  withPower,
  withShip,
  withSub,
  withWormholesOpen,
} from '../testUtils.ts'

/** The card's id, by kind and the first of it in print order. */
const idOf = (kind: EventKind) => eventCardOf(kind).id

/** The state after every seat coasts once: one round played out. */
function playRound(state: GameState): GameState {
  let next = state
  for (let i = 0; i < state.players.length; i++) {
    const active = next.players[next.activePlayerIndex]
    const result = executeTurn(next, [{ ...coast(1), playerId: active.id } as PlayerAction])
    expect(result.errors).toBeUndefined()
    next = result.gameState
  }
  return next
}

/** p1 one coast short of `at`, so its turn ends there. */
function endingOn(at: Position, state: GameState = makeTwoPlayerGame()): GameState {
  return withShip(state, 'p1', {
    ...at,
    sector: wrapSector(at.sector - ringVelocity(at.wellId, at.ring)),
  })
}

describe('the two slots', () => {
  const start = (): GameState => ({
    ...makeTwoPlayerGame({}, {}, { turn: FIRST_TURN }),
    events: true,
  })

  it.each([
    // rounds played, Coming, Now, discard (as positions in the shuffled deck)
    [0, null, null, []],
    [1, 0, null, []],
    [2, 1, 0, []],
    [3, 2, 1, [0]],
    [4, 3, 2, [0, 1]],
  ])(
    'after %i rounds Coming is card %s of the deck and Now card %s',
    (rounds, coming, now, discard) => {
      const first = start()
      const order = first.eventDeck.draw
      let state = first
      for (let r = 0; r < rounds; r++) state = playRound(state)
      const card = (i: number | null) => (i === null ? null : order[i])
      expect(state.eventDeck.coming).toBe(card(coming))
      expect(state.eventDeck.now).toBe(card(now))
      expect(state.eventDeck.discard).toEqual(discard.map(card))
      expect(state.eventDeck.draw).toEqual(order.slice(rounds))
    }
  )

  it('turns once a round, after the stations, and says what it drew and what is in force', () => {
    let state = playRound(start())
    const before = state.eventDeck
    const last = playRoundEvents(state)
    state = last.state
    const types = last.events.map(e => e.type)
    expect(types.indexOf('stations_moved')).toBeLessThan(types.indexOf('event_now'))
    expect(eventsOf(last.events, 'event_now')).toEqual([
      expect.objectContaining({ cardId: before.coming, discarded: null }),
    ])
    expect(eventsOf(last.events, 'event_drawn')).toEqual([
      expect.objectContaining({ cardId: before.draw[0] }),
    ])
  })

  it('shuffles the discard into a new deck when the draw pile runs out', () => {
    const state: GameState = {
      ...makeTwoPlayerGame(),
      events: true,
      eventDeck: { draw: [], discard: [3, 4, 5], coming: 6, now: 7 },
    }
    const turned = advanceEventDeck(state)
    expect(eventsOf(turned.events as never, 'event_deck_reshuffled')).toHaveLength(1)
    const deck = turned.state.eventDeck
    expect(deck.now).toBe(6)
    expect(deck.discard).toEqual([])
    expect([...deck.draw, deck.coming].sort()).toEqual([3, 4, 5, 7])
    expect(turned.state.eventRngState).not.toBe(state.eventRngState)
  })

  it('does nothing with the deck off', () => {
    const state = makeTwoPlayerGame()
    expect(state.events).toBe(false)
    expect(advanceEventDeck(state)).toEqual({ state, events: [] })
  })

  it('shows both slots on every view and never the order of the deck', () => {
    const dealt = withEventNow(makeTwoPlayerGame(), 'wormhole')
    const state = { ...dealt, eventDeck: { ...dealt.eventDeck, coming: idOf('derelict') } }
    for (const viewer of ['p1', 'p2', null]) {
      const view = viewFor(state, viewer)
      expect(view.events).toBe(true)
      expect(view.eventSlots.now).toEqual(eventCardOf('wormhole'))
      expect(view.eventSlots.coming).toEqual(eventCardOf('derelict'))
      expect(JSON.stringify(view)).not.toContain('"draw"')
    }
  })
})

/** One round played out, with the last turn's events. */
function playRoundEvents(state: GameState) {
  let next = state
  let events: ReturnType<typeof executeTurn>['events'] = []
  for (let i = 0; i < state.players.length; i++) {
    const active = next.players[next.activePlayerIndex]
    const result = executeTurn(next, [{ ...coast(1), playerId: active.id } as PlayerAction])
    next = result.gameState
    events = result.events
  }
  return { state: next, events }
}

describe('the deck has its own random stream', () => {
  const specs = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C' },
  ]

  it('deals the same hands and leaves the dice where they were, deck on or off', () => {
    const on = createGame(specs, 42)
    const off = createGame(specs, 42, { events: false })
    expect(on.events).toBe(true)
    expect(off.events).toBe(false)
    expect(on.rngState).toBe(off.rngState)
    expect(on.players.map(p => p.missionOffers)).toEqual(off.players.map(p => p.missionOffers))
  })

  it('shuffles the deck from the seed, every card once', () => {
    const deck = createEventDeck(42)
    expect(createEventDeck(42)).toEqual(deck)
    expect(createEventDeck(43).eventDeck.draw).not.toEqual(deck.eventDeck.draw)
    expect([...deck.eventDeck.draw].sort((a, b) => a - b)).toEqual(EVENT_DECK.map(c => c.id))
  })

  it.each([
    ['a plain turn', { draw: [1, 2], discard: [], coming: 3, now: 4 }],
    ['a reshuffle', { draw: [], discard: [1, 2], coming: 3, now: 4 }],
    ['a derelict', { draw: [1, 2], discard: [], coming: idOf('derelict'), now: 4 }],
  ])('turning the deck on %s rolls no die and takes no entity id', (_case, eventDeck) => {
    const state: GameState = { ...makeTwoPlayerGame(), events: true, eventDeck }
    const turned = advanceEventDeck(state).state
    expect(turned.rngState).toBe(state.rngState)
    expect(turned.nextEntityId).toBe(state.nextEntityId)
  })

  it('reads --rules=events=off and plays the batch without the deck', () => {
    expect(parseRuleOverrides('events=off')).toEqual({ events: false })
    expect(parseRuleOverrides('events=on,pointsToWin=4')).toEqual({ events: true, pointsToWin: 4 })
    expect(() => parseRuleOverrides('events=maybe')).toThrow()
    expect(setupBotGame(11, 3, undefined, undefined, { events: false }).events).toBe(false)
    expect(setupBotGame(11, 3).events).toBe(true)
  })
})

describe('hazards: a turn that ends on the cells pays at its check', () => {
  const burst = eventCardOf('gamma_ray_burst')
  const beam = burst.place.kind === 'cells' ? burst.place.arcs[0].from : -1

  it.each<[EventKind, Position, number]>([
    // A burst is a field, not a hazard: its cells put nothing on the track.
    ['gamma_ray_burst', { wellId: BH, ring: 3, sector: beam }, 0],
    ['gamma_ray_burst', { wellId: BH, ring: 1, sector: beam + 1 }, 0],
    ['radiation_belt', { wellId: ALPHA, ring: 1, sector: 5 }, HAZARD_HEAT],
    ['radiation_belt', { wellId: ALPHA, ring: 2, sector: 15 }, 0],
    ['quiet_sky', { wellId: BH, ring: 1, sector: 5 }, 0],
  ])('%s at %o puts %i heat on the track before the check', (kind, at, heat) => {
    const result = executeTurnAs(withEventNow(endingOn(at), kind), coast(1))
    expect(result.errors).toBeUndefined()
    expect(getShip(result.gameState, 'p1')).toMatchObject(at)
    expect(eventsOf(result.events, 'hazard_hit')).toHaveLength(heat > 0 ? 1 : 0)
    expect(eventsOf(result.events, 'heat_check')[0]).toMatchObject({ heat, cubes: 0 })
  })

  it('a Radiation belt puts 5 heat on the track', () => {
    const at = { wellId: ALPHA, ring: 1, sector: 5 }
    const result = executeTurnAs(withEventNow(endingOn(at), 'radiation_belt'), coast(1))
    expect(eventsOf(result.events, 'hazard_hit')[0].heat).toBe(5)
  })

  it.each([
    [1, TIDAL_DAMAGE],
    [2, 0],
    [3, 0],
  ])('Tidal disruption on black hole ring %i takes %i hull', (ring, hull) => {
    const at = { wellId: BH, ring, sector: 9 }
    const result = executeTurnAs(withEventNow(endingOn(at), 'tidal_disruption'), coast(1))
    expect(result.errors).toBeUndefined()
    expect(eventsOf(result.events, 'hazard_hit').map(e => e.toHull)).toEqual(hull ? [hull] : [])
  })

  it.each([
    ['with no shields up', [coast(1)], { heat: 0, toHull: TIDAL_DAMAGE }, 10 - TIDAL_DAMAGE, 0],
    [
      'through a full shield, as heat',
      [power(1, 'side-2', 2), coast(2)],
      { heat: TIDAL_DAMAGE, toHull: 0 },
      10,
      2 + TIDAL_DAMAGE,
    ],
  ])('Tidal disruption is a hit with no roll %s', (_case, actions, hit, hull, checked) => {
    const state = withEventNow(endingOn({ wellId: BH, ring: 1, sector: 9 }), 'tidal_disruption')
    const result = executeTurnAs(state, ...actions)
    expect(result.errors).toBeUndefined()
    expect(eventsOf(result.events, 'hazard_hit')[0]).toMatchObject(hit)
    expect(getShip(result.gameState, 'p1').hitPoints).toBe(hull)
    expect(eventsOf(result.events, 'heat_check')[0].heat).toBe(checked)
    expect(eventsOf(result.events, 'subsystem_broken')).toHaveLength(0)
  })

  it('Tidal disruption destroys a ship it finishes, and that ship makes no check', () => {
    const state = withShip(
      withEventNow(endingOn({ wellId: BH, ring: 1, sector: 9 }), 'tidal_disruption'),
      'p1',
      { hitPoints: TIDAL_DAMAGE }
    )
    const result = executeTurnAs(state, coast(1))
    expect(eventsOf(result.events, 'ship_destroyed')).toEqual([
      expect.objectContaining({ victimId: 'p1', cause: 'hazard' }),
    ])
    expect(eventsOf(result.events, 'wreck_left')).toHaveLength(1)
    expect(eventsOf(result.events, 'heat_check')).toHaveLength(0)
  })

  it.each([
    ['a ship on its first turn back', (s: GameState) => withPlayer(s, 'p1', { recovering: true })],
    [
      'a moored ship',
      (s: GameState) => ({
        ...s,
        stations: s.stations.map(st =>
          st.planetId === ALPHA ? { ...st, ring: 1, sector: 5 } : st
        ),
      }),
    ],
  ])('spares %s', (_case, exempt) => {
    const at = { wellId: ALPHA, ring: 1, sector: 5 }
    const hit = withEventNow(endingOn(at), 'radiation_belt')
    const spared = exempt(hit)
    // The moored ship holds its berth: start it on the station's sector.
    const start = _case === 'a moored ship' ? withShip(spared, 'p1', at) : spared
    expect(eventsOf(executeTurnAs(hit, coast(1)).events, 'hazard_hit')).toHaveLength(1)
    expect(eventsOf(executeTurnAs(start, coast(1)).events, 'hazard_hit')).toHaveLength(0)
  })
})

describe('Magnetic storm: shields do not work in its well', () => {
  const storm = (wellId: string) =>
    EVENT_DECK.find(
      c => c.kind === 'magnetic_storm' && c.place.kind === 'cells' && c.place.wellId === wellId
    )!.id

  it.each([
    ["in the storm's well", BH, true],
    ['in another well', ALPHA, false],
  ])('powering a shield %s (%s) refused: %s', (_case, wellId, refused) => {
    const state = withEventNow(makeTwoPlayerGame(), storm(wellId))
    const actions = [power(1, 'side-2', 2), coast(2)].map(
      a => ({ ...a, playerId: 'p1' }) as PlayerAction
    )
    const walk = walkTurn(viewFor(state, 'p1'), actions)
    expect(walk.refusals.map(r => r.code)).toEqual(refused ? ['stormShields'] : [])
    expect(executeTurn(state, actions).errors !== undefined).toBe(refused)
  })

  it.each([
    ['no storm', null, 2, 2],
    ["a storm in the target's well", BH, 0, 4],
    ['a storm elsewhere', ALPHA, 2, 2],
  ])('a railgun into a full wall with %s', (_case, wellId, absorbed, toHull) => {
    let state = makeTwoPlayerGame({ ring: 3, sector: 0 }, { ring: 3, sector: 2 })
    state = withPower(state, 'p2', 'side-2', 2)
    if (wellId) state = withEventNow(state, storm(wellId))
    const result = executeTurnAs(state, fire(1, 'forward-0', 'p2', 'engines', true))
    expect(result.errors).toBeUndefined()
    expect(eventsOf(result.events, 'attack_resolved')[0]).toMatchObject({ absorbed, toHull })
  })

  it.each([
    ['no storm', null, true],
    ["a storm in the target's well", BH, false],
  ])('a disruptor hit into a shield with %s', (_case, wellId, blocked) => {
    let state = makeTwoPlayerGame(
      { ring: 3, sector: 0, loadout: LOADOUTS.disruptor },
      { ring: 3, sector: 2 }
    )
    state = withPower(state, 'p2', 'side-2', 2)
    if (wellId) state = withEventNow(state, storm(wellId))
    const result = executeTurnAs(state, fire(1, 'forward-0', 'p2', 'side-0'))
    expect(result.errors).toBeUndefined()
    expect(eventsOf(result.events, 'attack_resolved')[0].blocked === true).toBe(blocked)
    expect(getSub(result.gameState, 'p2', 'side-0').isBroken).toBe(!blocked)
  })

  it('the bots never power a shield in it', () => {
    const state = withEventNow(
      makeTwoPlayerGame({ ring: 3, sector: 0 }, { ring: 3, sector: 3 }),
      storm(BH)
    )
    const actions = botDecideActions(viewFor(state, 'p1')).actions
    expect(actions.filter(a => a.type === 'power' && a.data.subsystemId === 'side-2')).toEqual([])
    expect(executeTurn(state, actions).errors).toBeUndefined()
  })
})

describe('Gamma-ray burst: nobody fires or scans into or out of it', () => {
  // Alpha's burst beams are black hole sectors 5–6 and 17–18 on every ring.
  // Ring 5 drifts a sector a turn, so a coast from 6 leaves the beam and one
  // from 4 enters it.
  type Act = (sequence: number) => Omit<PlayerAction, 'playerId'>
  type Loadout = (typeof LOADOUTS)[keyof typeof LOADOUTS]
  const on = (sector: number) => ({ ring: 5, sector })
  const railgun: Act = (sequence: number) => fire(sequence, 'forward-0', 'p2', 'engines', true)
  const salvo: Act = (sequence: number) => fire(sequence, 'side-3', 'p2', 'engines', undefined, 1)
  const emp: Act = (sequence: number) => fire(sequence, 'forward-0', 'p2', 'side-0')
  const peek: Act = (sequence: number) => scan(sequence, 'p2')

  /** The codes the walk of p1's turn gives, and whether the referee refuses it. */
  function judge(
    kind: EventKind,
    p1: number,
    p2: number,
    loadout: Loadout,
    actions: Omit<PlayerAction, 'playerId'>[]
  ) {
    const state = withEventNow(makeTwoPlayerGame({ ...on(p1), loadout }, on(p2)), kind)
    const stamped = actions.map(a => ({ ...a, playerId: 'p1' }) as PlayerAction)
    return {
      codes: walkTurn(viewFor(state, 'p1'), stamped).refusals.map(r => r.code),
      refused: executeTurn(state, stamped).errors !== undefined,
    }
  }

  it.each<[string, EventKind, number, number, Loadout, Act, string[]]>([
    ['a railgun out of it', 'gamma_ray_burst', 6, 9, LOADOUTS.gunship, railgun, ['burstNoFire']],
    ['a railgun into it', 'gamma_ray_burst', 3, 5, LOADOUTS.gunship, railgun, ['burstTarget']],
    ['a railgun beside it', 'gamma_ray_burst', 7, 9, LOADOUTS.gunship, railgun, []],
    ['a railgun with no burst', 'quiet_sky', 6, 9, LOADOUTS.gunship, railgun, []],
    ['a salvo out of it', 'gamma_ray_burst', 6, 9, LOADOUTS.gunship, salvo, ['burstNoFire']],
    ['a salvo into it', 'gamma_ray_burst', 3, 5, LOADOUTS.gunship, salvo, ['burstTarget']],
    ['a salvo with no burst', 'quiet_sky', 3, 5, LOADOUTS.gunship, salvo, []],
    ['a disruptor out of it', 'gamma_ray_burst', 6, 8, LOADOUTS.disruptor, emp, ['burstNoFire']],
    ['a disruptor into it', 'gamma_ray_burst', 3, 5, LOADOUTS.disruptor, emp, ['burstTarget']],
    ['a disruptor with no burst', 'quiet_sky', 3, 5, LOADOUTS.disruptor, emp, []],
    ['a scan out of it', 'gamma_ray_burst', 6, 8, LOADOUTS.sensor, peek, ['burstNoScan']],
    ['a scan into it', 'gamma_ray_burst', 3, 5, LOADOUTS.sensor, peek, ['burstScan']],
    ['a scan beside it', 'gamma_ray_burst', 7, 9, LOADOUTS.sensor, peek, []],
    ['a scan with no burst', 'quiet_sky', 6, 8, LOADOUTS.sensor, peek, []],
  ])('%s, refused with the codes listed', (_case, kind, p1, p2, loadout, act, codes) => {
    const judged = judge(kind, p1, p2, loadout, [act(1)])
    expect(judged.codes).toEqual(codes)
    expect(judged.refused).toBe(codes.length > 0)
  })

  it.each<[string, number, number, Loadout, Act, boolean, string[]]>([
    ['a railgun after a move out of it', 6, 9, LOADOUTS.gunship, railgun, true, []],
    ['a railgun before a move out of it', 6, 9, LOADOUTS.gunship, railgun, false, ['burstNoFire']],
    ['a railgun before a move into it', 4, 8, LOADOUTS.gunship, railgun, false, []],
    ['a railgun after a move into it', 4, 8, LOADOUTS.gunship, railgun, true, ['burstNoFire']],
    ['a scan after a move out of it', 6, 9, LOADOUTS.sensor, peek, true, []],
    ['a scan before a move out of it', 6, 9, LOADOUTS.sensor, peek, false, ['burstNoScan']],
  ])('%s, refused with the codes listed', (_case, p1, p2, loadout, act, afterMove, codes) => {
    const actions = afterMove ? [coast(1), act(2)] : [act(1), coast(2)]
    const judged = judge('gamma_ray_burst', p1, p2, loadout, actions)
    expect(judged.codes).toEqual(codes)
    expect(judged.refused).toBe(codes.length > 0)
  })

  it.each([
    ['with no burst', 'quiet_sky' as EventKind, true],
    ['in the burst', 'gamma_ray_burst' as EventKind, false],
  ])('a missile on the sector of a ship %s attacks: %s', (_case, kind, attacks) => {
    const state = withMissile(
      withEventNow(makeTwoPlayerGame({ ring: 3, sector: 12 }, { ring: 3, sector: 5 }), kind),
      { ring: 3, sector: 5 }
    )
    const result = processOwnerMissiles(state, 'p1')
    expect(eventsOf(result.events as never, 'attack_resolved').length > 0).toBe(attacks)
    // One that does not attack flies on with a move behind it.
    expect(result.state.missiles.length).toBe(attacks ? 0 : 1)
  })

  it('puts no heat on a ship whose turn ends in it', () => {
    const state = withEventNow(makeTwoPlayerGame(on(5)), 'gamma_ray_burst')
    const result = executeTurnAs(state, coast(1))
    expect(result.errors).toBeUndefined()
    expect(getShip(result.gameState, 'p1')).toMatchObject(on(6))
    expect(eventsOf(result.events, 'hazard_hit')).toHaveLength(0)
    expect(eventsOf(result.events, 'heat_check')[0]).toMatchObject({ heat: 0 })
  })
})

describe('Wormhole: a crossing', () => {
  /** The Black hole and Alpha mouths: ring 3, sectors 4 to 6 in both. */
  const wormhole = withEventNow(makeTwoPlayerGame(), 'wormhole')
  const mouth = (wellId: string, sector: number): Position => ({ wellId, ring: 3, sector })
  const jumpFuel = WELL_TRANSFER_COSTS.mass

  it.each<[Position, Position]>([
    [mouth(BH, 4), mouth(ALPHA, 4)],
    [mouth(BH, 6), mouth(ALPHA, 6)],
    [mouth(ALPHA, 5), mouth(BH, 5)],
  ])("from %o comes out at %o, for a jump's fuel and the engines, with no drift", (from, to) => {
    const state = withShip(wormhole, 'p1', { ...from, facing: 'prograde' })
    const result = executeTurnAs(state, cross(1))
    expect(result.errors).toBeUndefined()
    const ship = getShip(result.gameState, 'p1')
    expect(ship).toMatchObject({ ...to, facing: 'prograde', reactionMass: 10 - jumpFuel })
    expect(getSub(result.gameState, 'p1', 'engines').allocatedEnergy).toBe(3)
    expect(eventsOf(result.events, 'crossed')[0]).toMatchObject({
      from,
      to,
      massSpent: jumpFuel,
      heat: 3,
    })
    expect(eventsOf(result.events, 'heat_check')[0]).toMatchObject({ cubes: 3 })
  })

  it.each([
    ['without a compressor', LOADOUTS.gunship, 3, false],
    ['with a working compressor, which turns face-up', LOADOUTS.compressor, 1, true],
  ])("costs a jump's fuel %s", (_case, loadout, fuel, revealed) => {
    const state = withShip(withEventNow(makeTwoPlayerGame({ loadout }), 'wormhole'), 'p1', {
      ...mouth(BH, 5),
      reactionMass: 10,
    })
    const result = executeTurnAs(state, cross(1))
    expect(result.errors).toBeUndefined()
    expect(getShip(result.gameState, 'p1').reactionMass).toBe(10 - fuel)
    expect(eventsOf(result.events, 'crossed')[0].massSpent).toBe(fuel)
    expect(getSub(result.gameState, 'p1', 'forward-0').isRevealed).toBe(revealed)
    const walk = walkTurn(viewFor(state, 'p1'), [{ ...cross(1), playerId: 'p1' }])
    expect(walk.end.fuel).toBe(10 - fuel)
  })

  it.each<[string, 'prograde' | 'retrograde', PlayerAction['type'][], string | null]>([
    ['facing prograde crosses', 'prograde', ['cross'], null],
    ['facing retrograde is refused', 'retrograde', ['cross'], 'crossFacing'],
    ['facing retrograde, rotated first, crosses', 'retrograde', ['rotate', 'cross'], null],
  ])('a ship %s', (_case, facing, types, code) => {
    const state = withShip(wormhole, 'p1', { ...mouth(BH, 5), facing })
    const actions = types.map((t, i) =>
      t === 'rotate'
        ? { ...rotate(i + 1, 'prograde'), playerId: 'p1' }
        : { ...cross(i + 1), playerId: 'p1' }
    ) as PlayerAction[]
    const refused = walkTurn(viewFor(state, 'p1'), actions).refusals.map(r => r.code)
    expect(refused).toEqual(code ? [code] : [])
    expect(executeTurn(state, actions).errors !== undefined).toBe(code !== null)
  })

  it('walks the same way the referee plays it, and what comes after is taken where it comes out', () => {
    // p2 is two sectors ahead of the Alpha mouth: the railgun reaches it only from there.
    let state = withShip(wormhole, 'p1', mouth(BH, 5))
    state = withShip(state, 'p2', mouth(ALPHA, 7))
    const actions = [cross(1), fire(2, 'forward-0', 'p2', 'engines', false)].map(
      a => ({ ...a, playerId: 'p1' }) as PlayerAction
    )
    const walk = walkTurn(viewFor(state, 'p1'), actions)
    expect(walk.refusals).toEqual([])
    expect(walk.at[1].position).toEqual(mouth(ALPHA, 5))
    expect(walk.end.fuel).toBe(10 - jumpFuel)
    const result = executeTurn(state, actions)
    expect(result.errors).toBeUndefined()
    expect(eventsOf(result.events, 'attack_resolved')).toHaveLength(1)
    // Fired before it, the same shot is out of range.
    const early = [fire(1, 'forward-0', 'p2', 'engines', false), cross(2)].map(
      a => ({ ...a, playerId: 'p1' }) as PlayerAction
    )
    expect(walkTurn(viewFor(state, 'p1'), early).refusals.map(r => r.code)).toContain('outOfRange')
  })

  it.each<['prograde' | 'retrograde', PlayerAction['type'][]]>([
    ['prograde', ['cross']],
    ['retrograde', ['rotate', 'cross']],
  ])(
    'an agent facing %s can ask for one, and the builder makes it a crossing the referee takes',
    (facing, types) => {
      const state = withShip(wormhole, 'p1', { ...mouth(BH, 5), facing })
      const built = buildTurn(viewFor(state, 'p1'), { move: { kind: 'cross' } })
      expect(built.actions.map(a => a.type)).toEqual(types)
      expect(built.notes).toEqual([])
      expect(executeTurn(state, built.actions).errors).toBeUndefined()
      expect(describeViewForAgent(viewFor(state, 'p1'))).toContain(
        'Cross (Wormhole): to Alpha R3 S5'
      )
    }
  )

  it.each<[string, (s: GameState) => GameState, PlayerAction['type'][], string]>([
    ['with no wormhole open', s => ({ ...s, openWormholes: [] }), ['cross'], 'crossNoWormhole'],
    ['off the mouths', s => withShip(s, 'p1', mouth(BH, 7)), ['cross'], 'crossNotMouth'],
    [
      'on another ring',
      s => withShip(s, 'p1', { ...mouth(BH, 5), ring: 2 }),
      ['cross'],
      'crossNotMouth',
    ],
    ['on the opening round', s => ({ ...s, turn: FIRST_TURN }), ['cross'], 'quietOpening'],
    [
      'on the first turn back',
      s => withPlayer(s, 'p1', { recovering: true }),
      ['cross'],
      'quietBack',
    ],
    [
      'with the engines broken',
      s => withSub(s, 'p1', 'engines', { isBroken: true }),
      ['cross'],
      'enginesBrokenCross',
    ],
    [
      "with less than a jump's fuel",
      s => withShip(s, 'p1', { reactionMass: jumpFuel - 1 }),
      ['cross'],
      'crossFuel',
    ],
    ['beside a burn', s => s, ['burn', 'cross'], 'twoMoves'],
  ])('is refused %s', (_case, change, types, code) => {
    const state = change(withShip(wormhole, 'p1', mouth(BH, 5)))
    const actions = types.map((t, i) =>
      t === 'burn'
        ? { ...burn(i + 1, 'soft'), playerId: 'p1' }
        : { ...cross(i + 1), playerId: 'p1' }
    ) as PlayerAction[]
    expect(walkTurn(viewFor(state, 'p1'), actions).refusals.map(r => r.code)).toContain(code)
    expect(executeTurn(state, actions).errors).toBeDefined()
  })
})

describe('Wormholes stay open until a Collapse', () => {
  const pairs = EVENT_DECK.filter(c => c.kind === 'wormhole')
  /** The pair that joins the black hole to `wellId`, and its black hole mouth's middle sector. */
  const pairTo = (wellId: string) => {
    const card = pairs.find(
      c => c.place.kind === 'mouths' && c.place.a.wellId === BH && c.place.b.wellId === wellId
    )!
    const mouth = card.place.kind === 'mouths' ? card.place.a : null!
    return { card, at: { wellId: BH, ring: mouth.ring, sector: mouth.arc.from + 1 } }
  }

  it('a pair opens when its card reaches Now and stays open after the card leaves', () => {
    const { card, at } = pairTo(ALPHA)
    let state: GameState = {
      ...makeTwoPlayerGame({ wellId: BETA, ring: 4 }, { wellId: BETA, ring: 4, sector: 12 }),
      events: true,
      eventDeck: {
        draw: [idOf('quiet_sky'), idOf('derelict'), 23],
        discard: [],
        coming: card.id,
        now: null,
      },
    }
    state = playRound(state)
    expect(nowCard(state)?.id).toBe(card.id)
    expect(state.openWormholes).toEqual([card.id])
    state = playRound(state)
    state = playRound(state)
    expect(nowCard(state)?.kind).toBe('derelict')
    expect(state.openWormholes).toEqual([card.id])
    expect(viewFor(state, 'p2').openWormholes).toEqual([card])
    const result = executeTurnAs(withShip(state, 'p1', { ...at, facing: 'prograde' }), cross(1))
    expect(result.errors).toBeUndefined()
    expect(getShip(result.gameState, 'p1')).toMatchObject({ wellId: ALPHA, ring: at.ring })
  })

  it.each([ALPHA, BETA])('with two pairs open, a ship crosses the one to %s', wellId => {
    const state = withWormholesOpen(withEventNow(makeTwoPlayerGame(), 'quiet_sky'), [
      pairTo(ALPHA).card.id,
      pairTo(BETA).card.id,
    ])
    const { at } = pairTo(wellId)
    const result = executeTurnAs(withShip(state, 'p1', { ...at, facing: 'prograde' }), cross(1))
    expect(result.errors).toBeUndefined()
    expect(getShip(result.gameState, 'p1')).toMatchObject({ ...at, wellId })
  })

  it('a Collapse closes every open pair, and nothing crosses after it', () => {
    const open = [pairTo(ALPHA).card.id, pairTo(BETA).card.id]
    const state: GameState = {
      ...withWormholesOpen(makeTwoPlayerGame(), open),
      eventDeck: { draw: [1, 2], discard: [], coming: idOf('wormhole_collapse'), now: 4 },
    }
    const turned = advanceEventDeck(state)
    expect(turned.state.openWormholes).toEqual([])
    expect(eventsOf(turned.events as never, 'wormholes_collapsed')).toEqual([
      expect.objectContaining({ closed: open }),
    ])
    const at = { ...pairTo(ALPHA).at, facing: 'prograde' as const }
    const result = executeTurnAs(withShip(turned.state, 'p1', at), cross(1))
    expect(result.errors).toBeDefined()
  })

  it.each<[string, number[], EventKind | number, number[]]>([
    ['a Wormhole opens its pair beside one open', [0], 1, [0, 1]],
    ['a Wormhole already open changes nothing', [0, 1], 1, [0, 1]],
    ['a Collapse closes them all', [0, 1, 2], 'wormhole_collapse', []],
    ['any other card leaves them open', [0, 1], 'quiet_sky', [0, 1]],
  ])('%s', (_case, before, card, after) => {
    // Indices into the deck's four Wormholes; any other card by kind.
    const id = (i: number) => pairs[i].id
    const drawn = typeof card === 'number' ? pairs[card] : eventCardOf(card)
    expect(openAfter(before.map(id), drawn)).toEqual(after.map(id))
  })

  it('a Collapse with nothing open closes nothing', () => {
    const state: GameState = {
      ...makeTwoPlayerGame(),
      events: true,
      eventDeck: { draw: [1, 2], discard: [], coming: idOf('wormhole_collapse'), now: 4 },
    }
    expect(eventsOf(advanceEventDeck(state).events as never, 'wormholes_collapsed')).toEqual([])
  })
})

describe('Penrose window: a burn outward from the inner rings pays fuel', () => {
  const soft = BURN_COSTS.soft.mass

  it.each<[string, Position & { facing: 'prograde' | 'retrograde' }, number, number]>([
    ['outward from ring 1', { wellId: BH, ring: 1, sector: 0, facing: 'prograde' }, 5, 5 + soft],
    [
      'outward from ring 2, up to a full tank',
      { wellId: BH, ring: 2, sector: 0, facing: 'prograde' },
      9,
      MAX_REACTION_MASS,
    ],
    [
      'outward from ring 1 on an empty tank',
      { wellId: BH, ring: 1, sector: 0, facing: 'prograde' },
      0,
      soft,
    ],
    ['inward from ring 2', { wellId: BH, ring: 2, sector: 0, facing: 'retrograde' }, 5, 5 - soft],
    ['outward from ring 3', { wellId: BH, ring: 3, sector: 0, facing: 'prograde' }, 5, 5 - soft],
    [
      'outward from a planet ring 1',
      { wellId: ALPHA, ring: 1, sector: 0, facing: 'prograde' },
      5,
      5 - soft,
    ],
  ])('a soft burn %s', (_case, from, fuel, after) => {
    const state = withShip(withEventNow(makeTwoPlayerGame(), 'penrose_window'), 'p1', {
      ...from,
      reactionMass: fuel,
    })
    const result = executeTurnAs(state, burn(1, 'soft'))
    expect(result.errors).toBeUndefined()
    expect(getShip(result.gameState, 'p1').reactionMass).toBe(after)
    expect(eventsOf(result.events, 'penrose_fuel').map(e => e.amount)).toEqual(
      after > fuel ? [after - fuel] : []
    )
    const walk = walkTurn(viewFor(state, 'p1'), [{ ...burn(1, 'soft'), playerId: 'p1' }])
    expect(walk.refusals).toEqual([])
    expect(walk.end.fuel).toBe(after)
  })
})

describe('Derelict: a wreck that belongs to nobody', () => {
  const card = eventCardOf('derelict')
  const place = card.place.kind === 'wreck' ? card.place : null!

  it('appears when the card reaches Now, drifts, stays after it leaves, and gives a black box', () => {
    let state: GameState = {
      ...makeTwoPlayerGame({ wellId: ALPHA, ring: 4 }, { wellId: ALPHA, ring: 4, sector: 12 }),
      events: true,
      eventDeck: { draw: [idOf('quiet_sky'), 23], discard: [], coming: card.id, now: null },
    }
    state = playRound(state)
    expect(nowCard(state)?.kind).toBe('derelict')
    expect(state.wrecks).toEqual([
      expect.objectContaining({ wellId: place.wellId, ring: place.ring, sector: place.sector }),
    ])
    state = playRound(state)
    expect(nowCard(state)?.kind).toBe('quiet_sky')
    const drifted = driftPosition({ wellId: place.wellId, ring: place.ring, sector: place.sector })
    expect(state.wrecks).toEqual([expect.objectContaining(drifted)])

    const wreck = state.wrecks[0]
    state = withMissions(state, 'p1', [salvageMission()])
    state = withShip(state, 'p1', { ...drifted })
    const result = executeTurnAs(state, salvage(1, wreck.id), coast(2))
    expect(result.errors).toBeUndefined()
    expect(eventsOf(result.events, 'wreck_salvaged')).toHaveLength(1)
    expect(result.gameState.wrecks).toEqual([])
    expect(getPlayer(result.gameState, 'p1').cargo).toEqual([
      expect.objectContaining({ missionId: 'salvage-1', kind: 'data', isPickedUp: true }),
    ])
  })
})

describe('the bots stay legal under every card', () => {
  it.each(
    EVENT_DECK.map(c => [c.kind, c.id] as const).filter(
      (x, i, all) => all.findIndex(y => y[0] === x[0]) === i
    )
  )('every bot turn is accepted with %s in force all game', (_kind, id) => {
    let state = setupBotGame(5, 3)
    // Every card drawn is this one, so it is Now from round 3 to the end.
    state = {
      ...state,
      eventDeck: { draw: Array(60).fill(id), discard: [], coming: null, now: null },
    }
    for (let i = 0; i < 90 && state.phase === 'active'; i++) {
      const active = state.players[state.activePlayerIndex]
      const result = executeTurn(state, botDecideActions(viewFor(state, active.id)).actions)
      expect(result.errors, `turn ${i} by ${active.id}`).toBeUndefined()
      state = result.gameState
    }
  })
})

describe('the bots stay legal with every wormhole open', () => {
  it('every bot turn is accepted with all four pairs open all game', () => {
    const quiet = idOf('quiet_sky')
    let state = withWormholesOpen(
      setupBotGame(7, 3),
      EVENT_DECK.filter(c => c.kind === 'wormhole').map(c => c.id)
    )
    state = {
      ...state,
      eventDeck: { draw: Array(60).fill(quiet), discard: [], coming: null, now: null },
    }
    for (let i = 0; i < 90 && state.phase === 'active'; i++) {
      const active = state.players[state.activePlayerIndex]
      const result = executeTurn(state, botDecideActions(viewFor(state, active.id)).actions)
      expect(result.errors, `turn ${i} by ${active.id}`).toBeUndefined()
      state = result.gameState
    }
    expect(state.openWormholes).toHaveLength(4)
  })
})

describe('a game with the deck off', () => {
  it('turns no card and meets no event', () => {
    let state = setupBotGame(5, 3, undefined, undefined, { events: false })
    const seen: string[] = []
    for (let i = 0; i < 60 && state.phase === 'active'; i++) {
      const active = state.players[state.activePlayerIndex]
      const result = executeTurn(state, botDecideActions(viewFor(state, active.id)).actions)
      seen.push(...result.events.map(e => e.type))
      state = result.gameState
    }
    expect(
      seen.filter(t => t.startsWith('event_') || t === 'hazard_hit' || t === 'derelict_appeared')
    ).toEqual([])
    expect(state.eventDeck.now).toBeNull()
  })
})
