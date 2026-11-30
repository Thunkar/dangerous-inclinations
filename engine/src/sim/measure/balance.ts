/**
 * The balance table: the natural rows and the forced sections, read against
 * bars, with flags and a failing exit code. The matrix answers the designer's
 * four questions:
 *
 *   1. Natural:     do the games themselves finish, and is a seat a seat?
 *   2. Baselines:   what is a hand worth before a loadout is chosen for it? Seat 1
 *                   keeps Destroy / Deliver / Intercept with its own loadout, and
 *                   those three numbers are the bar for every row below.
 *   3. Logical:     are the twelve presets balanced flown with the card their
 *                   role is for (interceptor+Intercept, hunter+Destroy,
 *                   hauler+Deliver)?
 *   4. Illogical:   are loadouts that fight their card actually bad?
 *   5. Off-book:    can a build no preset offers compete?
 *   6. Extreme:     are the sharpest hulls unfairly competitive?
 *
 * Every forced row is 3 players with the hull and/or the primary imposed on
 * seat 1 against normal opponents. The `any` bar is seat 1's outright wins in
 * natural play at three seats, the benchmark page's games.
 *
 * **A bar that was not measured judges nothing.** Under `--only=` a row can
 * run without the row that measures its bar; it prints its numbers with no
 * bar, and every flag read against the bar (`outlier`, `dead`, `unpunished`,
 * `weak`) stays down.
 *
 * **Every forced row reports `stuck`**: the share of its games in which seat 1
 * really flew the forced hull and really kept the forced card. Both are
 * dropped silently when the deal offers no hand that fits them, so a row whose
 * `stuck` is low is measuring something other than what it names.
 *
 * The card is guaranteed: a seat the shuffle did not offer one is dealt one
 * (`dealForcedPrimaries` in sim/runGame.ts), which is what makes a row about
 * the loadout rather than about the deal: before that, at three seats only 45% of
 * hands were offered a Destroy and 47% an Intercept, and half of every such row
 * was a seat playing some other plan. So `stuck` now reads the hull, which is
 * dropped only when no hand the deal can make is one that loadout could fly.
 *
 * Flags, failing (exit code 1 unless --no-fail):
 *   `outlier`    an off-book or extreme row wins outright at least
 *                OUTLIER_MARGIN more often than its bar
 *   `stall`      at least STALL_SHARE of its games reach the turn cap
 *   `slow`       a natural row finishes fewer than SLOW_FINISH of its games,
 *                or runs past SLOW_ROUNDS
 *   `unpunished` an illogical row is *not below* its bar: a loadout that fights
 *                its card costs nothing, so the card is not choosing the loadout
 *
 * Flags, informational:
 *   `weak`       a preset flying its own card is OUTLIER_MARGIN under its bar
 *   `dead`       an off-book build is OUTLIER_MARGIN under its bar
 *   `glass`      the hull dies 1.5+ times a game
 *   `bloody`     a natural row kills more than one ship per player per game
 *   `diluted`    `stuck` under STUCK_FLOOR: the row's other flags are
 *                suppressed, because the row is not the row it claims to be
 */
import type { ShipLoadout } from '../../models/game.ts'
import type { MissionType } from '../../models/missions.ts'
import type { BatchResult } from '../batch.ts'
import { OVERRIDE_LABEL, describeOverrides } from '../overrides.ts'
import { CARD_LABEL, type PerGameStats, type PerPlayerStats } from '../stats.ts'
import { SECTION, type BarName, type ForcedSection, type Row } from './sections.ts'
import { describePlay, type Played, type Stamp } from './run.ts'

const OUTLIER_MARGIN = 0.12
const STALL_SHARE = 0.2
const SLOW_FINISH = 0.9
const SLOW_ROUNDS = 50
/** Below this share of games actually flying the row, the row is diluted. */
const STUCK_FLOOR = 0.9

const FORCED_SECTIONS: ForcedSection[] = ['baselines', 'logical', 'illogical', 'offbook', 'extreme']

const pct = (x: number) => `${Math.round(100 * x)}%`
const delta = (x: number) => `${x >= 0 ? '+' : '-'}${Math.abs(Math.round(100 * x))}pp`
/** A bar that was not measured in this run reads as such, never as a number. */
const NOT_MEASURED = 'not measured'
const mean = (xs: number[]) =>
  xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : 0

interface NaturalRow {
  kind: 'natural'
  id: string
  bots: number
  finish: number
  rounds: number
  killsPerGame: number
  seatWins: number[]
  /** Seat 1's outright wins, the `any` bar for the forced rows. */
  seat1Real: number
  flags: string[]
}

interface ForcedRow {
  kind: 'forced'
  id: string
  section: ForcedSection
  label: string
  /** The card forced on the seat, or "own hand" when none was. */
  card: string
  /** Null when the row that measures this bar did not run. */
  bar: number | null
  barName: BarName
  /** Games in which the seat really flew this hull and kept this card. */
  stuck: number
  wins: number
  real: number
  othersEach: number
  kills: number
  deaths: number
  dealt: number
  taken: number
  /** Seat 1's folds a game. */
  folds: number
  finish: number
  rounds: number
  flags: string[]
  /** Flags a diluted row would have raised, kept out of the gate. */
  suppressed: string[]
}

function seat1(games: PerGameStats[]) {
  return games.map(g => g.perPlayer['bot-1']).filter(Boolean)
}

function naturalRow(bots: number, batch: BatchResult): NaturalRow {
  const a = batch.aggregate
  const g = a.gameCount
  const finish = (a.endReasons.victory ?? 0) / g
  const seatWins = Array.from({ length: bots }, (_, i) => (a.winsByPlayer[`bot-${i + 1}`] ?? 0) / g)
  const seat1Real =
    batch.perGame.filter(pg => pg.winnerId === 'bot-1' && pg.endReason === 'victory').length / g
  const flags: string[] = []
  if (finish < SLOW_FINISH || a.rounds.median > SLOW_ROUNDS) flags.push('slow')
  if (a.destructions.mean / bots > 1) flags.push('bloody')
  return {
    kind: 'natural',
    id: `natural:${bots}p`,
    bots,
    finish,
    rounds: a.rounds.median,
    killsPerGame: a.destructions.mean,
    seatWins,
    seat1Real,
    flags,
  }
}

/** A forced hull is dropped when no dealt hand can fly it, so check the tiles. */
function flewHull(p: PerPlayerStats, loadout: ShipLoadout): boolean {
  // Side slots are a set, not an order: the engine keeps whatever order the
  // submission used, and a row is the same loadout either way.
  const sorted = (xs: Array<string | null>) => [...xs].sort().join(',')
  const tiles = p.loadout.split(',')
  return (
    tiles[0] === loadout.forwardSlots[0] && sorted(tiles.slice(1)) === sorted(loadout.sideSlots)
  )
}

/** "Destroy + Survey/Tanker": the primary is everything before the separator. */
function keptPrimary(p: PerPlayerStats, primary: MissionType): boolean {
  return p.handShape.split(' + ')[0] === CARD_LABEL[primary]
}

function forcedRow(row: Row, batch: BatchResult, bar: number | null): ForcedRow {
  const spec = { ...row.forced!, id: row.id, section: row.section as ForcedSection }
  const a = batch.aggregate
  const g = a.gameCount
  const b1 = seat1(batch.perGame)
  const wins = (a.winsByPlayer['bot-1'] ?? 0) / g
  const real =
    batch.perGame.filter(pg => pg.winnerId === 'bot-1' && pg.endReason === 'victory').length / g
  const others = Object.entries(a.winsByPlayer)
    .filter(([k]) => k !== 'bot-1')
    .map(([, v]) => v / g)
  const finish = (a.endReasons.victory ?? 0) / g
  const deaths = mean(b1.map(x => x.deaths))
  const stuck = b1.length
    ? b1.filter(
        p =>
          (spec.loadout === undefined || flewHull(p, spec.loadout)) &&
          (spec.primary === undefined || keptPrimary(p, spec.primary))
      ).length / b1.length
    : 0

  const flags: string[] = []
  // Every verdict against the bar needs a bar: one this run did not measure
  // judges nothing.
  if (bar !== null) {
    if (spec.section === 'offbook' || spec.section === 'extreme') {
      if (real >= bar + OUTLIER_MARGIN) flags.push('outlier')
      if (spec.section === 'offbook' && real <= bar - OUTLIER_MARGIN) flags.push('dead')
    }
    // The reverse test: an illogical loadout is supposed to cost its pilot something.
    if (spec.section === 'illogical' && real >= bar) flags.push('unpunished')
    if (spec.section === 'logical' && real <= bar - OUTLIER_MARGIN) flags.push('weak')
  }
  if (1 - finish >= STALL_SHARE) flags.push('stall')
  if (deaths >= 1.5) flags.push('glass')

  // A row that did not fly what it says is not evidence for or against
  // anything: print its numbers, keep its verdict out of the gate.
  const diluted = stuck < STUCK_FLOOR
  return {
    kind: 'forced',
    id: spec.id,
    section: spec.section,
    label: spec.label,
    card: spec.primary ? CARD_LABEL[spec.primary] : 'own hand',
    bar,
    barName: spec.bar,
    stuck,
    wins,
    real,
    othersEach: mean(others),
    kills: mean(b1.map(x => x.kills)),
    deaths,
    dealt: mean(b1.map(x => x.damageDealt)),
    taken: mean(b1.map(x => x.damageTaken)),
    folds: mean(b1.map(x => x.folds)),
    finish,
    rounds: a.rounds.median,
    flags: diluted ? ['diluted'] : flags,
    suppressed: diluted ? flags : [],
  }
}

const FAILING = new Set(['outlier', 'stall', 'slow', 'unpunished'])

function renderForced(rows: ForcedRow[]): string[] {
  const lines: string[] = []
  lines.push(
    '| row | loadout | card | outright | bar | vs bar | stuck | wins | others (each) | kills/g | deaths/g | dealt/g | taken/g | folds/g | decided before cap | rounds | flags |'
  )
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const f of rows) {
    const note = f.suppressed.length
      ? `diluted (${f.suppressed.join(', ')} suppressed)`
      : f.flags.join(', ')
    const bar = f.bar === null ? `${NOT_MEASURED} (${f.barName})` : `${pct(f.bar)} (${f.barName})`
    const vsBar = f.bar === null ? NOT_MEASURED : delta(f.real - f.bar)
    lines.push(
      `| \`${f.id}\` | ${f.label} | ${f.card} | ${pct(f.real)} | ${bar} | ${vsBar} | ${pct(f.stuck)} | ${pct(f.wins)} | ${pct(f.othersEach)} | ${f.kills} | ${f.deaths} | ${f.dealt} | ${f.taken} | ${f.folds} | ${pct(f.finish)} | ${f.rounds} | ${note} |`
    )
  }
  return lines
}

export interface BalanceReport {
  markdown: string
  /** `balance.json`: every row's numbers and flags. */
  json: { natural: NaturalRow[]; baselines: ForcedRow[]; forced: ForcedRow[] }
  /** One line a row with a failing flag: what sets the exit code. */
  failing: string[]
}

/** The table, or null when none of its sections was played. */
export function balanceReport(stamp: Stamp, played: Map<string, Played>): BalanceReport | null {
  const rows = [...played.values()]
  const natural = rows
    .filter(p => p.row.section === 'natural')
    .sort((a, b) => a.row.players - b.row.players)
    .map(p => naturalRow(p.row.players, p.batch))
  const forcedPlayed = rows.filter(p => p.row.forced)
  if (natural.length === 0 && forcedPlayed.length === 0) return null

  // A bar is null unless the row that measures it was played.
  const bars: Record<BarName, number | null> = {
    any: natural.find(n => n.bots === 3)?.seat1Real ?? null,
    destroy: null,
    deliver: null,
    intercept: null,
  }
  // A baseline row *is* its bar: every row under it reads against this.
  for (const p of forcedPlayed.filter(p => p.row.section === 'baselines')) {
    const name = p.row.id.split(':')[1] as Exclude<BarName, 'any'>
    bars[name] = forcedRow(p.row, p.batch, bars.any).real
  }
  const rowsBySection: Record<ForcedSection, ForcedRow[]> = {
    baselines: [],
    logical: [],
    illogical: [],
    offbook: [],
    extreme: [],
  }
  for (const p of forcedPlayed)
    rowsBySection[p.row.section as ForcedSection].push(
      forcedRow(p.row, p.batch, bars[p.row.forced!.bar])
    )

  const lines: string[] = []
  lines.push(`# Balance suite (${stamp.date})`)
  // A run under an override is not the standing matrix: say so where the reader
  // looks first, or two pages get diffed as if they were the same suite.
  for (const [flag, text] of describeOverrides(stamp.overrides)) {
    lines.push('')
    lines.push(`${OVERRIDE_LABEL[flag]}: ${text}`)
  }
  lines.push('')
  for (const s of Object.values(stamp.sections)) {
    if (s.name !== 'natural' && !FORCED_SECTIONS.includes(s.name as ForcedSection)) continue
    const players = s.name === 'natural' ? natural.map(n => n.bots) : [3]
    lines.push(`- ${s.name}: ${describePlay(s, players)}`)
  }
  lines.push('')
  lines.push('Every forced row is 3 players.')
  lines.push('')
  const barText = (b: number | null) => (b === null ? NOT_MEASURED : pct(b))
  lines.push(
    `Bars (seat 1's outright wins): any ${barText(bars.any)}, Destroy ${barText(bars.destroy)}, Deliver ${barText(bars.deliver)}, Intercept ${barText(bars.intercept)}.`
  )
  const unmeasured = (Object.keys(bars) as BarName[]).filter(b => bars[b] === null)
  if (unmeasured.length) {
    lines.push('')
    lines.push(
      `Not measured in this run: ${unmeasured.join(', ')}. Rows read against ${unmeasured.length > 1 ? 'those bars' : 'that bar'} print no bar and raise no flag that needs one.`
    )
  }
  if (natural.length) {
    lines.push('')
    lines.push(`## ${SECTION.natural.title}`)
    lines.push('')
    lines.push(
      '| players | decided before cap | rounds (median) | kills / game | wins by seat | flags |'
    )
    lines.push('|---|---|---|---|---|---|')
    for (const n of natural)
      lines.push(
        `| ${n.bots} | ${pct(n.finish)} | ${n.rounds} | ${n.killsPerGame} | ${n.seatWins.map(pct).join(' / ')} | ${n.flags.join(', ')} |`
      )
  }
  for (const section of FORCED_SECTIONS) {
    const forced = rowsBySection[section]
    if (!forced.length) continue
    lines.push('')
    lines.push(`## ${SECTION[section].title}`)
    lines.push('')
    lines.push(...renderForced(forced))
  }

  const allForced = FORCED_SECTIONS.flatMap(s => rowsBySection[s])
  const flagged = [
    ...natural.map(n => ({ what: `${n.bots} players`, flags: n.flags })),
    ...allForced.map(f => ({ what: f.id, flags: f.flags })),
  ]
  const listing = (keep: (flag: string) => boolean) =>
    flagged
      .map(({ what, flags }) => ({ what, flags: flags.filter(keep) }))
      .filter(x => x.flags.length)
      .map(x => `${x.what}: ${x.flags.join(', ')}`)
  const failing = listing(f => FAILING.has(f))
  const info = listing(f => !FAILING.has(f))
  lines.push('')
  if (failing.length || info.length) {
    const parts: string[] = []
    if (failing.length) parts.push(`failing: ${failing.join('; ')}`)
    if (info.length) parts.push(`informational: ${info.join('; ')}`)
    lines.push(`**Flags:** ${parts.join('. ')}.`)
  } else {
    lines.push('**No flags: nothing is an outlier, a stall, a slow row or unpunished.**')
  }

  return {
    markdown: lines.join('\n'),
    json: {
      natural,
      baselines: rowsBySection.baselines,
      forced: [
        ...rowsBySection.logical,
        ...rowsBySection.illogical,
        ...rowsBySection.offbook,
        ...rowsBySection.extreme,
      ],
    },
    failing,
  }
}
