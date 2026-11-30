/**
 * The sections `yarn measure` plays, in the order it plays them. A section is
 * a list of rows and how its games are played: how many, from which seed, to
 * which cap, and under which rules. Every report reads the rows it needs from
 * the same games, so the natural games feed the benchmark page and the balance
 * table's natural rows at once.
 *
 * A section's `rules` are its own defaults (a `--rules=` on the command line
 * wins), and the stamp records what each section played under. A section with
 * `counterfactuals` is paired: each row plays its seeds once under the
 * section's rules and once more with each counterfactual laid over them, so a
 * report can compare each game with the same game under one rule changed.
 */
import type { ShipLoadout } from '../../models/game.ts'
import type { MissionType } from '../../models/missions.ts'
import {
  BOT_PRESET_LOADOUTS,
  BOT_ROLES,
  PRESETS_BY_ROLE,
  type BotPresetId,
  type BotRole,
} from '../../ai/behaviors/loadout.ts'
import type { RuleOverrides } from '../ruleOverrides.ts'
import { EVENT_FAMILY, type EventKind } from '../../models/eventDeck.ts'

export const SECTION_NAMES = [
  'natural',
  'baselines',
  'logical',
  'illogical',
  'offbook',
  'extreme',
  'events',
] as const
export type SectionName = (typeof SECTION_NAMES)[number]

/** The sections whose rows force a hull or a card on seat 1. */
export type ForcedSection = 'baselines' | 'logical' | 'illogical' | 'offbook' | 'extreme'

/** Which bar a forced row is read against: seat 1's own hand, or one primary's. */
export type BarName = 'any' | 'destroy' | 'deliver' | 'intercept'

/** What seat 1 is made to fly and keep in a forced row. */
export interface Forced {
  /** The loadout, for the table. */
  label: string
  /**
   * Omitted on a baseline row: the bot picks its own loadout. A preset row
   * reads it when the row runs, so `--loadouts=` reaches it.
   */
  readonly loadout?: ShipLoadout
  /** Omitted on an extreme row: the bot keeps whatever it is dealt. */
  primary?: MissionType
  bar: BarName
}

export interface Row {
  /** `section:name`, and what `--only=` takes. */
  id: string
  section: SectionName
  players: number
  forced?: Forced
}

/** How a section's games are played. */
export interface Play {
  games: number
  baseSeed: number
  /** Player-turns before a game is called. */
  maxTurns: (players: number) => number
  /** At the cap, most completed missions (then hull) wins. */
  tiebreak: boolean
}

export interface Section {
  name: SectionName
  /** The heading a report gives the section. */
  title: string
  play: Play
  /** The section's own rule defaults; `--rules=` wins over them. */
  rules: RuleOverrides
  /** Set on a paired section: every row is played again on the same seeds under each of these, by name. */
  counterfactuals?: Record<string, RuleOverrides>
  /** `players` is `--players=`, the seat counts natural play is measured at. */
  rows(players: number[]): Row[]
}

export const DEFAULT_PLAYERS = [3, 4, 5, 6]
/** `--quick`: every section's games. */
export const QUICK_GAMES = 40

/**
 * Natural play: the benchmark page's games. High enough a cap that a game ends
 * because someone won, not because the simulator gave up: an unfinished game
 * would flatter every length on the page.
 */
const NATURAL_PLAY: Play = {
  games: 120,
  baseSeed: 20000,
  maxTurns: players => 150 * players,
  tiebreak: false,
}

/** Every forced row: 3 players, seat 1 forced, against normal opponents. */
const FORCED_PLAY: Play = {
  games: 100,
  baseSeed: 5000,
  maxTurns: () => 400,
  tiebreak: true,
}
const FORCED_PLAYERS = 3

const PRIMARY_OF: Record<Exclude<BarName, 'any'>, MissionType> = {
  destroy: 'destroy_ship',
  deliver: 'deliver_cargo',
  intercept: 'intercept_transmission',
}

const hull = (forward: string, sides: string): ShipLoadout => ({
  forwardSlots: [forward] as ShipLoadout['forwardSlots'],
  sideSlots: sides.split(',') as ShipLoadout['sideSlots'],
})

const forcedRow = (section: ForcedSection, name: string, forced: Forced): Row => ({
  id: `${section}:${name}`,
  section,
  players: FORCED_PLAYERS,
  forced,
})

const baselineRows = (): Row[] =>
  (['destroy', 'deliver', 'intercept'] as const).map(bar =>
    forcedRow('baselines', bar, { label: 'own loadout', primary: PRIMARY_OF[bar], bar: 'any' })
  )

/** The card each role is for. */
const ROLE_CARD: Record<BotRole, Exclude<BarName, 'any'>> = {
  interceptor: 'intercept',
  hunter: 'destroy',
  hauler: 'deliver',
}

/** A preset row reads its hull when it runs, so `--loadouts=` reaches it. */
const preset = (id: BotPresetId, bar: Exclude<BarName, 'any'>): Forced => ({
  label: `${id} (preset)`,
  get loadout() {
    return BOT_PRESET_LOADOUTS[id]
  },
  primary: PRIMARY_OF[bar],
  bar,
})

/** Each preset flown with the card its role is for. */
const logicalRows = (): Row[] =>
  BOT_ROLES.flatMap(role =>
    PRESETS_BY_ROLE[role].map(id => forcedRow('logical', id, preset(id, ROLE_CARD[role])))
  )

/**
 * Loadouts that fight their card. A compressor cannot scan, so a hauler with an
 * Intercept is not a row the engine would ever accept: the mismatches are the
 * ones a player could actually submit. Four rows fly a role's default. The
 * sentry with a crate is the hunter's guns on the wrong bow for cargo; the
 * convoy hunting is a compressor whose only guns are its point defence, and a
 * rack as a sole gun completes far less than a railgun (settled in CLAUDE.md).
 * The ghost and the smuggler are left out: a compressor with two real guns
 * beats a hunter in a duel, so they are hulls built to hunt, not ones that
 * fight the card.
 */
const illogicalRows = (): Row[] =>
  (
    [
      ['raider', 'deliver'],
      ['raider', 'destroy'],
      ['gunship', 'deliver'],
      ['sentry', 'deliver'],
      ['freighter', 'destroy'],
      ['convoy', 'destroy'],
    ] as Array<[BotPresetId, Exclude<BarName, 'any'>]>
  ).map(([id, bar]) => forcedRow('illogical', `${id}+${bar}`, preset(id, bar)))

/** Builds no preset offers, each flown with the card it is built for. */
const offbookRows = (): Row[] =>
  (
    [
      [
        'sensor_missiles3',
        'sensor bow, missiles×3',
        hull('sensor_array', 'missiles,missiles,missiles,radiator'),
        'destroy',
      ],
      [
        'missile_boat',
        'missile boat',
        hull('missiles', 'missiles,missiles,radiator,shields'),
        'destroy',
      ],
      [
        'rack_hunter',
        'rack hunter',
        hull('railgun', 'ballistic_rack,ballistic_rack,shields,radiator'),
        'destroy',
      ],
      [
        'rail_lasers2',
        'railgun + lasers×2 + radiators×2',
        hull('railgun', 'laser,laser,radiator,radiator'),
        'destroy',
      ],
      // Shields opened the bow on 22 Sept and no bot will ever choose it, so
      // without this row nothing in the suite flies a loaded forward slot that
      // is not a sensor array.
      [
        'bow_shield',
        'a fifth wall in the bow',
        hull('shields', 'shields,shields,radiator,laser'),
        'deliver',
      ],
      [
        'interceptor_hunting',
        'sensor bow + lasers×2 + shields + radiator, hunting',
        hull('sensor_array', 'shields,laser,laser,radiator'),
        'destroy',
      ],
      [
        'rail_plasma2',
        'railgun + plasma×2 + shields + radiator',
        hull('railgun', 'plasma_cannon,plasma_cannon,shields,radiator'),
        'destroy',
      ],
      [
        'interceptor_plasma',
        'sensor bow + shields×2 + radiator + plasma',
        hull('sensor_array', 'shields,shields,radiator,plasma_cannon'),
        'intercept',
      ],
      [
        'disruptor_lasers2',
        'disruptor + lasers×2 + shields + radiator',
        hull('disruptor', 'laser,laser,shields,radiator'),
        'destroy',
      ],
      [
        'hauler_shields3',
        'compressor + shields×3 + radiator',
        hull('fuel_compressor', 'shields,shields,shields,radiator'),
        'deliver',
      ],
      [
        'hauler_shields3_laser',
        'compressor + shields×3 + laser',
        hull('fuel_compressor', 'shields,shields,shields,laser'),
        'deliver',
      ],
      [
        'rail_shields3',
        'railgun + shields×3 + laser',
        hull('railgun', 'shields,shields,shields,laser'),
        'destroy',
      ],
      [
        'sensor_shields3',
        'sensor bow + shields×3 + laser',
        hull('sensor_array', 'shields,shields,shields,laser'),
        'intercept',
      ],
      // The jump drive (playtest of 26 Nov 2026), here on a side slot: a fold
      // puts the ship on any sector of its own well, or between the black
      // hole and a planet, never planet to planet and never a station's, for
      // 8 fuel (6 with a compressor), 3 energy on the drive and 3 on the engines;
      // it never breaks.
      // The watcher, the corsair and the freighter carry one (28 Nov 2026), so
      // the logical rows cover the interceptor, the missile hunter and the
      // hauler; the railgun hunter is the shape no preset has.
      [
        'jump_hunter',
        'railgun + jump drive + laser + rack + radiator',
        hull('railgun', 'jump_drive,laser,ballistic_rack,radiator'),
        'destroy',
      ],
    ] as Array<[string, string, ShipLoadout, Exclude<BarName, 'any'>]>
  ).map(([name, label, loadout, bar]) =>
    forcedRow('offbook', name, { label, loadout, primary: PRIMARY_OF[bar], bar })
  )

/** The sharpest shapes a player might try, each dealt a random legal hand. */
const extremeRows = (): Row[] =>
  (
    [
      [
        'shields2_lasers2',
        'shields×2 + lasers×2',
        hull('sensor_array', 'shields,shields,laser,laser'),
      ],
      ['scalpel3', 'lasers×3 + shields', hull('sensor_array', 'laser,laser,laser,shields')],
      ['scalpel4', 'lasers×4', hull('sensor_array', 'laser,laser,laser,laser')],
      [
        'turtle',
        'shields×2 + radiators×2',
        hull('sensor_array', 'shields,shields,radiator,radiator'),
      ],
      ['bunker', 'shields×4', hull('sensor_array', 'shields,shields,shields,shields')],
      ['fortress5', 'shield bow + shields×4', hull('shields', 'shields,shields,shields,shields')],
      [
        'fortress4_laser',
        'shield bow + shields×3 + laser',
        hull('shields', 'shields,shields,shields,laser'),
      ],
      [
        'compressor_shields4',
        'compressor + shields×4',
        hull('fuel_compressor', 'shields,shields,shields,shields'),
      ],
      ['laserboat', 'railgun + lasers×4', hull('railgun', 'laser,laser,laser,laser')],
      [
        'rail_la2_rad2',
        'railgun + lasers×2 + radiators×2',
        hull('railgun', 'laser,laser,radiator,radiator'),
      ],
      [
        'rail_miss2',
        'railgun + missiles×2 + radiator + shields',
        hull('railgun', 'missiles,missiles,radiator,shields'),
      ],
      [
        'missiles3',
        'missiles×3 + radiator + shields',
        hull('missiles', 'missiles,missiles,radiator,shields'),
      ],
      ['missiles5', 'missiles×5', hull('missiles', 'missiles,missiles,missiles,missiles')],
      [
        'glass',
        'railgun + missiles + lasers×2 + radiator',
        hull('railgun', 'missiles,laser,laser,radiator'),
      ],
      [
        'pdc',
        'railgun + racks×2 + shields + radiator',
        hull('railgun', 'ballistic_rack,ballistic_rack,shields,radiator'),
      ],
      [
        'rack4',
        'railgun + racks×4',
        hull('railgun', 'ballistic_rack,ballistic_rack,ballistic_rack,ballistic_rack'),
      ],
      [
        'legs_lasers',
        'compressor + lasers×2 + shields + radiator',
        hull('fuel_compressor', 'laser,laser,shields,radiator'),
      ],
      [
        'legs_turtle',
        'compressor + shields×2 + radiators×2',
        hull('fuel_compressor', 'shields,shields,radiator,radiator'),
      ],
      [
        'legs_guns',
        'compressor + missiles×2 + radiator + shields',
        hull('fuel_compressor', 'missiles,missiles,radiator,shields'),
      ],
      [
        'legs_rack',
        'compressor + racks×2 + shields + radiator',
        hull('fuel_compressor', 'ballistic_rack,ballistic_rack,shields,radiator'),
      ],
      ['hotrod', 'railgun + radiators×4', hull('railgun', 'radiator,radiator,radiator,radiator')],
      [
        'rail_sh2_rad',
        'railgun + missiles + shields×2 + radiator',
        hull('railgun', 'missiles,shields,shields,radiator'),
      ],
      [
        'plasma4',
        'railgun + plasma×4',
        hull('railgun', 'plasma_cannon,plasma_cannon,plasma_cannon,plasma_cannon'),
      ],
      [
        'sensor_plasma4',
        'sensor + plasma×4',
        hull('sensor_array', 'plasma_cannon,plasma_cannon,plasma_cannon,plasma_cannon'),
      ],
      [
        'legs_plasma',
        'compressor + plasma×2 + shields + radiator',
        hull('fuel_compressor', 'plasma_cannon,plasma_cannon,shields,radiator'),
      ],
      [
        'disruptor_racks',
        'disruptor + racks×2 + shields + radiator',
        hull('disruptor', 'ballistic_rack,ballistic_rack,shields,radiator'),
      ],
      [
        'disruptor_turtle',
        'disruptor + shields×2 + radiators×2',
        hull('disruptor', 'shields,shields,radiator,radiator'),
      ],
      [
        'disruptor_plasma4',
        'disruptor + plasma×4',
        hull('disruptor', 'plasma_cannon,plasma_cannon,plasma_cannon,plasma_cannon'),
      ],
      // The jump drive in the bow (designer, 26 Nov 2026): the bow given up for a fold.
      [
        'jump_bow_lasers',
        'jump drive bow + lasers×3 + radiator',
        hull('jump_drive', 'laser,laser,laser,radiator'),
      ],
      [
        'jump_bow_turtle',
        'jump drive bow + shields×2 + radiators×2',
        hull('jump_drive', 'shields,shields,radiator,radiator'),
      ],
    ] as Array<[string, string, ShipLoadout]>
  ).map(([name, label, loadout]) => forcedRow('extreme', name, { label, loadout, bar: 'any' }))

/**
 * The loadout sections play without the event deck: their bars were set
 * without it, and the deck's noise would hide a few points' difference
 * between hulls. The deck's own effect is the events section's to measure.
 */
const EVENTS_OFF: RuleOverrides = { events: false }

/** Every kind of event card but the one each is swapped for. */
export const SWAPPED_KINDS = (Object.keys(EVENT_FAMILY) as EventKind[]).filter(
  k => k !== 'quiet_sky'
)
/**
 * The round before whose first turn the floor throws one die away: the first
 * round a card is in force, so the floor's chaos starts where the deck's does.
 */
export const FLOOR_ROUND = 3

export const SECTIONS: Section[] = [
  {
    name: 'natural',
    title: 'Natural play (bots choose hands and hulls)',
    play: NATURAL_PLAY,
    rules: {},
    rows: players =>
      players.map(n => ({ id: `natural:${n}p`, section: 'natural', players: n }) satisfies Row),
  },
  {
    name: 'baselines',
    title: 'Baselines by primary (seat 1 keeps the card, picks its own loadout)',
    play: FORCED_PLAY,
    rules: EVENTS_OFF,
    rows: baselineRows,
  },
  {
    name: 'logical',
    title: 'Logical: each preset flown with the card its role is for',
    play: FORCED_PLAY,
    rules: EVENTS_OFF,
    rows: logicalRows,
  },
  {
    name: 'illogical',
    title: 'Illogical: loadouts that fight their card (a row at or above its bar is unpunished)',
    play: FORCED_PLAY,
    rules: EVENTS_OFF,
    rows: illogicalRows,
  },
  {
    name: 'offbook',
    title: 'Off-book: builds no preset offers, each with the card it is built for',
    play: FORCED_PLAY,
    rules: EVENTS_OFF,
    rows: offbookRows,
  },
  {
    name: 'extreme',
    title: 'Extreme hulls, random legal hand',
    play: FORCED_PLAY,
    rules: EVENTS_OFF,
    rows: extremeRows,
  },
  // The event deck's section, paired: natural games with the deck in, each
  // seed played again with the deck out, again with each kind of card a
  // Quiet sky, and again with one die thrown away (the floor). The deck
  // draws from its own random stream, so a game and its swap are the same
  // game until the swapped card shows.
  {
    name: 'events',
    title:
      'Events: each game against the same seed without the deck, without each card, and rerolled',
    play: NATURAL_PLAY,
    rules: { events: true },
    counterfactuals: {
      off: EVENTS_OFF,
      ...Object.fromEntries(SWAPPED_KINDS.map(kind => [kind, { quiet: kind }])),
      floor: { reroll: FLOOR_ROUND },
    },
    rows: players =>
      players.map(n => ({ id: `events:${n}p`, section: 'events', players: n }) satisfies Row),
  },
]

export const SECTION: Record<SectionName, Section> = Object.fromEntries(
  SECTIONS.map(s => [s.name, s])
) as Record<SectionName, Section>
