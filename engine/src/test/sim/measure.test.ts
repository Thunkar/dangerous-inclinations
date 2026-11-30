/**
 * `yarn measure`: which rows a run plays, the stamp it plays them under, and
 * a paired row's games seed for seed.
 */
import { describe, it, expect } from 'vitest'
import { SECTIONS, SECTION_NAMES, type SectionName } from '../../sim/measure/sections.ts'
import { gamesIn, pairs, plan, play, unknownOnly, type Plan } from '../../sim/measure/run.ts'

const ALL = new Set<SectionName>(SECTION_NAMES)
const PLAYERS = [3, 4, 5, 6]

const idsOf = (only?: string[], sections: Set<SectionName> = ALL) =>
  plan({
    only: only && new Set(only),
    sections,
    players: PLAYERS,
    overrides: {},
  }).rows.map(r => r.id)

describe('the section registry', () => {
  it('names every row once, under its own section', () => {
    const rows = SECTIONS.flatMap(s => s.rows(PLAYERS).map(r => [s.name, r] as const))
    const ids = rows.map(([, r]) => r.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const [name, row] of rows) {
      expect(row.section).toBe(name)
      expect(row.id.startsWith(`${name}:`)).toBe(true)
    }
  })

  it('plays natural at the seat counts asked for, and every forced row at three', () => {
    expect(idsOf(['natural'])).toEqual(['natural:3p', 'natural:4p', 'natural:5p', 'natural:6p'])
    for (const row of SECTIONS.flatMap(s => s.rows(PLAYERS)))
      if (row.forced) expect(row.players).toBe(3)
  })
})

describe('--only and --report', () => {
  it.each<[string[], string[]]>([
    [['baselines'], ['baselines:destroy', 'baselines:deliver', 'baselines:intercept']],
    [['logical:gunship'], ['logical:gunship']],
    [['turtle'], ['extreme:turtle']],
    [
      ['natural:3p', 'freighter+destroy'],
      ['natural:3p', 'illogical:freighter+destroy'],
    ],
  ])('%j plays %j', (only, ids) => {
    expect(idsOf(only)).toEqual(ids)
  })

  it('plays only the sections the chosen reports read', () => {
    const ids = idsOf(undefined, new Set<SectionName>(['natural']))
    expect(ids.every(id => id.startsWith('natural:'))).toBe(true)
    expect(ids).toHaveLength(PLAYERS.length)
  })

  it('refuses a token that names nothing', () => {
    expect(unknownOnly(new Set(['logical', 'turtel', 'natural:7p']), PLAYERS)).toEqual([
      'turtel',
      'natural:7p',
    ])
  })
})

describe('the stamp', () => {
  it('records each section as played, the command line over its defaults', () => {
    const p = plan({
      sections: ALL,
      players: PLAYERS,
      games: 7,
      baseSeed: 11,
      overrides: { rules: { pointsToWin: 4 } },
    })
    const natural = p.stamp.sections.natural!
    expect([natural.games, natural.baseSeed, natural.rules]).toEqual([7, 11, { pointsToWin: 4 }])
    expect(natural.maxTurns(4)).toBe(600)
    expect(p.stamp.sections.extreme!.tiebreak).toBe(true)
    expect(p.stamp.sections.logical!.rules).toEqual({ events: false, pointsToWin: 4 })
    // A paired row plays its seeds again under each counterfactual.
    const replays = p.rows.reduce(
      (n, r) => n + Object.keys(p.stamp.sections[r.section]!.counterfactuals ?? {}).length,
      0
    )
    // The deck off, each of the eight kinds swapped, and the floor.
    expect(replays).toBe(PLAYERS.length * 10)
    expect(gamesIn(p)).toBe(7 * (p.rows.length + replays))
  })

  it('keeps each section its own seeds and games when the command line names none', () => {
    const p = plan({ sections: ALL, players: PLAYERS, overrides: {} })
    expect(p.stamp.sections.natural).toMatchObject({ games: 120, baseSeed: 20000 })
    expect(p.stamp.sections.logical).toMatchObject({ games: 100, baseSeed: 5000 })
  })
})

describe('a paired row', () => {
  it('plays the same seeds again under the counterfactual', async () => {
    const p: Plan = {
      rows: [{ id: 'natural:3p', section: 'natural', players: 3 }],
      stamp: {
        date: '2026-11-29',
        overrides: {},
        sections: {
          natural: {
            name: 'natural',
            games: 2,
            baseSeed: 1,
            maxTurns: () => 150,
            tiebreak: false,
            rules: {},
            counterfactuals: { far: { pointsToWin: 99 } },
          },
        },
      },
    }
    const played = (await play(p, 1, () => {})).get('natural:3p')!
    const games = pairs(played, 'far')
    expect(pairs(played, 'none')).toEqual([])
    expect(games.map(g => g.game.seed)).toEqual([1, 2])
    expect(games.map(g => g.counterfactual.seed)).toEqual([1, 2])
    // Nobody reaches 99 points: every counterfactual game runs to the cap.
    expect(games.map(g => g.counterfactual.endReason)).toEqual(['max_turns', 'max_turns'])
    expect(games.map(g => g.game.endReason)).toEqual(['victory', 'victory'])
  }, 60_000)
})
