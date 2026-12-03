/**
 * The events table's experiments and counts: a kind swapped for Quiet sky in
 * its places, one die thrown away, and what a game did with its cards.
 */
import { describe, it, expect } from 'vitest'
import { parseRuleOverrides } from '../../sim/ruleOverrides.ts'
import { runGame } from '../../sim/runGame.ts'
import { eventDeckStatsOf } from '../../sim/eventStats.ts'
import { eventCard, type EventKind } from '../../models/eventDeck.ts'
import type { GameEvent } from '../../models/events.ts'

const kinds = (ids: number[]) => ids.map(id => eventCard(id).kind)

describe('parseRuleOverrides: the experiments', () => {
  it.each([
    ['quiet=wormhole', { quiet: 'wormhole' }],
    ['quiet=wormhole_collapse', { quiet: 'wormhole_collapse' }],
    ['reroll=3', { reroll: 3 }],
    ['events=on,quiet=derelict', { events: true, quiet: 'derelict' }],
  ])('parses %s', (text, expected) => {
    expect(parseRuleOverrides(text)).toEqual(expected)
  })

  it.each([
    ['a kind that is not a card', 'quiet=meteor'],
    ['Quiet sky itself', 'quiet=quiet_sky'],
    ['the Gravitational lens, which is no card now', 'quiet=gravitational_lens'],
    ['a round before the first', 'reroll=0'],
    ['a round that is not whole', 'reroll=2.5'],
  ])('refuses %s', (_case, text) => {
    expect(() => parseRuleOverrides(text)).toThrow()
  })
})

const play = (rules = {}) => runGame({ seed: 41, botCount: 3, record: true, rules })

describe('a kind swapped for Quiet sky', () => {
  const base = play()
  it.each<EventKind>(['wormhole', 'gamma_ray_burst', 'derelict'])(
    'leaves every %s place a Quiet sky and every other card where it was',
    kind => {
      const swapped = play({ quiet: kind })
      const before = kinds(base.recording!.initialState.eventDeck.draw)
      const after = kinds(swapped.recording!.initialState.eventDeck.draw)
      expect(after).toHaveLength(before.length)
      for (let i = 0; i < before.length; i++)
        expect(after[i]).toBe(before[i] === kind ? 'quiet_sky' : before[i])
      expect(swapped.eventsNow.some(n => n.kind === kind)).toBe(false)
    }
  )

  it('rolls every die the same: the dice stream starts where it did', () => {
    const swapped = play({ quiet: 'wormhole' })
    expect(swapped.recording!.initialState.rngState).toBe(base.recording!.initialState.rngState)
  })
})

describe('one die thrown away', () => {
  it('plays the same game up to the round, and moves the dice from it', () => {
    const base = play()
    const rerolled = play({ reroll: 3 })
    const upTo = (r: typeof base, round: number) =>
      r
        .recording!.turns.filter(t => t.turnNumber < round)
        .map(t => t.resultingStateSnapshot.rngState)
    expect(upTo(rerolled, 3)).toEqual(upTo(base, 3))
    const first = (r: typeof base) =>
      r.recording!.turns.find(t => t.turnNumber === 3)!.resultingStateSnapshot.rngState
    expect(first(rerolled)).not.toBe(first(base))
  })
})

describe('eventDeckStatsOf', () => {
  const ev = (e: Partial<GameEvent> & { type: GameEvent['type'] }) =>
    ({ turn: 3, ...e }) as GameEvent
  const at = { wellId: 'blackhole', ring: 2, sector: 18 }
  const stats = eventDeckStatsOf({
    eventsNow: [
      { round: 3, cardId: 17, kind: 'derelict', leaderId: 'p1' },
      { round: 4, cardId: 3, kind: 'tidal_disruption', leaderId: null },
      { round: 5, cardId: 12, kind: 'wormhole', leaderId: 'p2' },
    ],
    turns: [
      {
        turnNumber: 3,
        playerId: 'p1',
        actions: [],
        events: [
          ev({ type: 'derelict_appeared', cardId: 17, wreckId: 'derelict-17-r3', at }),
          ev({
            type: 'wreck_salvaged',
            playerId: 'p1',
            wreckId: 'derelict-17-r3',
            cargoId: 'c',
            at,
          }),
          // A ship's own wreck is not the derelict.
          ev({ type: 'wreck_salvaged', playerId: 'p2', wreckId: 'wreck-p3', cargoId: 'd', at }),
        ],
      },
      {
        turnNumber: 4,
        playerId: 'p2',
        actions: [],
        events: [
          ev({
            type: 'hazard_hit',
            playerId: 'p2',
            cardId: 3,
            kind: 'tidal_disruption',
            at,
            heat: 1,
            toHull: 1,
          }),
          ev({ type: 'ship_destroyed', victimId: 'p2', cause: 'hazard' }),
          ev({ type: 'penrose_fuel', playerId: 'p3', amount: 0 }),
        ],
      },
      {
        turnNumber: 5,
        playerId: 'p3',
        actions: [],
        events: [ev({ type: 'crossed', playerId: 'p3', from: at, to: at, massSpent: 1, heat: 3 })],
      },
    ],
  })

  it.each<[string, number]>([
    ['derelictsAppeared', 1],
    ['derelictsSalvaged', 1],
    ['hazardHits', 1],
    ['hazardHull', 1],
    ['hazardHeat', 1],
    ['hazardKills', 1],
    ['crossings', 1],
    ['penroseFills', 0],
  ])('counts %s', (key, n) => {
    expect(stats[key as keyof typeof stats]).toBe(n)
  })

  it('credits each use to the kind in force, and keeps who led when it turned', () => {
    expect(stats.byKind.derelict).toEqual({
      drawn: 1,
      used: 1,
      firstNowRound: 3,
      leaderAtFirstNow: 'p1',
    })
    expect(stats.byKind.tidal_disruption?.used).toBe(1)
    expect(stats.byKind.wormhole?.leaderAtFirstNow).toBe('p2')
    // A Penrose burn with no card drawn credits nothing.
    expect(stats.byKind.penrose_window).toBeUndefined()
  })
})

describe('eventDeckStatsOf: the wormholes', () => {
  const ev = (e: Partial<GameEvent> & { type: GameEvent['type'] }) =>
    ({ turn: 3, ...e }) as GameEvent
  const now = (cardId: number | null, kind: EventKind | null) =>
    ev({ type: 'event_now', cardId, kind, discarded: null })
  // Four rounds turn: two pairs open (one of them twice), then a Collapse.
  const stats = eventDeckStatsOf({
    eventsNow: [],
    turns: [
      {
        turnNumber: 3,
        playerId: 'p1',
        actions: [],
        events: [
          now(12, 'wormhole'),
          now(13, 'wormhole'),
          now(12, 'wormhole'),
          now(11, 'wormhole_collapse'),
          ev({ type: 'wormholes_collapsed', closed: [12, 13] }),
        ],
      },
    ],
  })

  it.each<[string, number]>([
    ['pairsOpened', 2],
    ['collapses', 1],
    ['pairsClosed', 2],
    // Open after each turn: 1, 2, 2, 0.
    ['openPerRound', 5 / 4],
  ])('counts %s', (key, n) => {
    expect(stats[key as keyof typeof stats]).toBe(n)
  })
})

describe('eventDeckStatsOf: the Gamma-ray burst', () => {
  const ev = (e: Partial<GameEvent> & { type: GameEvent['type'] }) =>
    ({ turn: 3, ...e }) as GameEvent
  // Card 0 is Alpha's burst: black hole sectors 5–6 and 17–18 on every ring.
  const burst = eventCard(0)
  const bh = (ring: number, sector: number) => ({ wellId: 'blackhole', ring, sector })
  const coasted = (playerId: string, to: ReturnType<typeof bh>) =>
    ev({ type: 'coasted', playerId, to, scooped: false, heat: 0 })
  const stats = eventDeckStatsOf({
    eventsNow: [{ round: 3, cardId: burst.id, kind: burst.kind, leaderId: null }],
    turns: [
      {
        // The burst reaches Now after this turn: a turn on its cells before counts nothing.
        turnNumber: 2,
        playerId: 'p1',
        actions: [],
        events: [
          coasted('p1', bh(3, 5)),
          ev({ type: 'event_now', cardId: burst.id, kind: burst.kind, discarded: null }),
        ],
      },
      // Ends on the beam: counted. Another ship's move on the beam is not this turn's.
      { turnNumber: 3, playerId: 'p1', actions: [], events: [coasted('p1', bh(2, 18))] },
      { turnNumber: 3, playerId: 'p2', actions: [], events: [coasted('p2', bh(3, 9))] },
      {
        // Destroyed on the beam: off the board, not in the burst.
        turnNumber: 3,
        playerId: 'p3',
        actions: [],
        events: [
          coasted('p3', bh(4, 6)),
          ev({ type: 'ship_destroyed', victimId: 'p3', cause: 'heat' }),
        ],
      },
    ],
  })

  it('counts a use for each turn a ship ends on its cells while it is in force', () => {
    expect(stats.burstTurns).toBe(1)
    expect(stats.byKind.gamma_ray_burst?.used).toBe(1)
  })
})
