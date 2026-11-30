/**
 * Plays the rows a measurement asks for, each once, and stamps how it played
 * them. Every report reads the same `Played` rows.
 */
import { runBatch, type BatchResult } from '../batch.ts'
import type { PerGameStats } from '../stats.ts'
import type { Overrides } from '../overrides.ts'
import { describeRuleOverrides, type RuleOverrides } from '../ruleOverrides.ts'
import { DEFAULT_POINTS_TO_WIN } from '../../models/missions.ts'
import { SECTIONS, type Play, type Row, type SectionName } from './sections.ts'

/** How a section was played in this run: its `Play` after the command line, and its rules. */
export interface SectionStamp extends Play {
  name: SectionName
  rules: RuleOverrides
  /** A paired section's counterfactuals, by name: each laid over `rules` in turn. */
  counterfactuals?: Record<string, RuleOverrides>
}

/** What every report stamps: the date, the channels in force and each section as played. */
export interface Stamp {
  date: string
  overrides: Overrides
  sections: Partial<Record<SectionName, SectionStamp>>
}

export interface Played {
  row: Row
  batch: BatchResult
  /** A paired section's games under each of its counterfactuals, by name, seed for seed. */
  counterfactuals: Record<string, BatchResult>
}

export interface Plan {
  rows: Row[]
  stamp: Stamp
}

export interface PlanOptions {
  /** Sections, full row ids or bare row names; omitted, every row. */
  only?: Set<string>
  /** The sections the chosen reports read. */
  sections: Set<SectionName>
  players: number[]
  /** `--games=` or `--quick`: every section's games. */
  games?: number
  /** `--baseSeed=`: every section's first seed. */
  baseSeed?: number
  overrides: Overrides
}

/** Is this row one `--only=` names, by section, by id or by its bare name? */
export function wanted(only: Set<string> | undefined, row: Row): boolean {
  if (!only) return true
  const name = row.id.slice(row.id.indexOf(':') + 1)
  return only.has(row.id) || only.has(row.section) || only.has(name)
}

/** The rows to play and the stamp they are played under. */
export function plan(options: PlanOptions): Plan {
  const rows: Row[] = []
  const stamp: Stamp = {
    date: new Date().toISOString().slice(0, 10),
    overrides: options.overrides,
    sections: {},
  }
  for (const section of SECTIONS) {
    if (!options.sections.has(section.name)) continue
    const mine = section.rows(options.players).filter(row => wanted(options.only, row))
    if (mine.length === 0 && !options.only?.has(section.name)) continue
    rows.push(...mine)
    stamp.sections[section.name] = {
      name: section.name,
      games: options.games ?? section.play.games,
      baseSeed: options.baseSeed ?? section.play.baseSeed,
      maxTurns: section.play.maxTurns,
      tiebreak: section.play.tiebreak,
      // The command line wins over a section's own defaults.
      rules: { ...section.rules, ...options.overrides.rules },
      ...(section.counterfactuals ? { counterfactuals: section.counterfactuals } : {}),
    }
  }
  return { rows, stamp }
}

/** Every token of `--only=` must name a section, a row id or a row name: a typo is a row that never ran. */
export function unknownOnly(only: Set<string>, players: number[]): string[] {
  const known = new Set<string>(SECTIONS.map(s => s.name))
  for (const section of SECTIONS)
    for (const row of section.rows(players)) {
      known.add(row.id)
      known.add(row.id.slice(row.id.indexOf(':') + 1))
    }
  return [...only].filter(token => !known.has(token))
}

/** Games the plan plays, counterfactuals included. */
export function gamesIn({ rows, stamp }: Plan): number {
  return rows.reduce((n, row) => {
    const s = stamp.sections[row.section]!
    return n + s.games * (1 + Object.keys(s.counterfactuals ?? {}).length)
  }, 0)
}

export async function play(
  { rows, stamp }: Plan,
  workers: number,
  log: (line: string) => void
): Promise<Map<string, Played>> {
  const played = new Map<string, Played>()
  for (const row of rows) {
    const s = stamp.sections[row.section]!
    const forced = row.forced
    log(`${row.id}${forced ? `: ${forced.label}` : `, ${row.players} seats`}, ${s.games} games`)
    const batch = (rules: RuleOverrides) =>
      runBatch({
        games: s.games,
        botCount: row.players,
        baseSeed: s.baseSeed,
        maxTurns: s.maxTurns(row.players),
        workers,
        tiebreak: s.tiebreak,
        rules,
        overrides: stamp.overrides,
        ...(forced?.loadout ? { seatLoadouts: { 'bot-1': forced.loadout } } : {}),
        ...(forced?.primary ? { seatHands: { 'bot-1': forced.primary } } : {}),
      })
    const result: Played = { row, batch: await batch(s.rules), counterfactuals: {} }
    for (const [name, rules] of Object.entries(s.counterfactuals ?? {})) {
      log(`${row.id}, counterfactual ${name} (${describeRuleOverrides(rules)})`)
      result.counterfactuals[name] = await batch({ ...s.rules, ...rules })
    }
    played.set(row.id, result)
  }
  return played
}

/** A paired row's games, each beside the same seed under the counterfactual named. */
export function pairs(
  p: Played,
  name: string
): Array<{ game: PerGameStats; counterfactual: PerGameStats }> {
  const other = p.counterfactuals[name]
  if (!other) return []
  return p.batch.perGame.map((game, i) => ({ game, counterfactual: other.perGame[i] }))
}

/** "120 games a row, seeds 20000+, turn cap 450, no tiebreak, points to win 3, events on": one section's stamp line. */
export function describePlay(s: SectionStamp, players: number[]): string {
  const caps = [...new Set(players.map(n => s.maxTurns(n)))]
  const cap =
    caps.length === 1
      ? `turn cap ${caps[0]}`
      : `turn cap ${players.map(n => `${s.maxTurns(n)} at ${n}`).join(', ')}`
  const { pointsToWin, events, ...rest } = s.rules
  const others = Object.keys(s.counterfactuals ?? {})
  const rules = describeRuleOverrides(rest)
  return [
    `${s.games} games a row`,
    `seeds ${s.baseSeed}+`,
    cap,
    s.tiebreak ? 'tiebreak at the cap' : 'no tiebreak',
    `points to win ${pointsToWin ?? DEFAULT_POINTS_TO_WIN}`,
    `events ${events === false ? 'off' : 'on'}`,
    ...(rules ? [`rules ${rules}`] : []),
    ...(others.length > 0
      ? [
          `each seed also played under ${others.length === 1 ? describeRuleOverrides(s.counterfactuals![others[0]]) : `${others.length} counterfactuals`}`,
        ]
      : []),
  ].join(', ')
}
