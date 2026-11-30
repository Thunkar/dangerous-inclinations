#!/usr/bin/env node
/**
 * `yarn measure`: plays the sections a measurement needs once, under one
 * stamp, and writes every report from the same games. See USAGE.
 *
 * An unknown flag stops the run: a typo is an experiment that never ran, or a
 * page stamped with rules it was not played under.
 */
import { cpus } from 'node:os'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAX_PLAYERS, MIN_PLAYERS } from '../../models/game.ts'
import { applyOverrides, parseOverrideFlag, splitFlag, type Overrides } from '../overrides.ts'
import { DEFAULT_PLAYERS, QUICK_GAMES, SECTION_NAMES, type SectionName } from './sections.ts'
import { gamesIn, plan, play, unknownOnly } from './run.ts'
import { DEFAULT_MINUTES_PER_TURN, benchmarkReport } from './benchmark.ts'
import { balanceReport } from './balance.ts'
import { eventsReport } from './events.ts'
import { CUSTOM_DEFAULTS, parseCustomFlag, runCustom, type CustomArgs } from './custom.ts'

const USAGE = `yarn measure [flags]          the matrix: every report from one set of games
yarn measure --custom [flags] one ad-hoc batch and its turn-behaviour summary

Sections: ${SECTION_NAMES.join(', ')}
Reports:  benchmark (natural), balance (natural and the forced sections), events (events)

Matrix flags:
  --only=natural,logical:gunship,turtle  sections, row ids or bare row names (default: all)
  --report=benchmark,balance,events      the reports to print and write; only the
                                         sections they read are played (default: all)
  --quick                                ${QUICK_GAMES} games a row
  --games=N                              N games a row (natural 120, the forced sections 100)
  --players=3,4                          natural play's seat counts (default ${DEFAULT_PLAYERS.join(',')})
  --baseSeed=N                           every section's first seed (natural 20000, forced 5000)
  --minutes=N                            table time per player-turn on the benchmark page (default ${DEFAULT_MINUTES_PER_TURN})
  --output=DIR                           write benchmark.md, balance.md + balance.json, events.md
  --no-fail                              exit 0 whatever the balance table's flags say
  --workers=N                            worker threads (default: CPU count - 1)

Custom flags (with --custom):
  --games=N (default ${CUSTOM_DEFAULTS.games})  --players=N (default ${CUSTOM_DEFAULTS.players})  --maxTurns=N (default ${CUSTOM_DEFAULTS.maxTurns})
  --baseSeed=N (default: random)  --workers=N  --tiebreak  --quiet  --label=STR
  --seats=bot-1=railgun/missiles,radiator,laser,shields  a hull forced on a seat
  --hands=bot-1=destroy                                  the primary a seat is dealt and keeps
  --output=DIR  summary.json; with --record, the recordings too

Experiment channels (both modes, stamped on every report):
  --tiles=laser.damage=3  --rules=pointsToWin=4,events=off  --bot=aggressiveness=0.8
  --loadouts=gunship=railgun/laser,laser,shields,radiator`

const REPORTS = {
  benchmark: ['natural'],
  balance: ['natural', 'baselines', 'logical', 'illogical', 'offbook', 'extreme'],
  events: ['events'],
} satisfies Record<string, SectionName[]>
type ReportName = keyof typeof REPORTS

interface MatrixArgs {
  only?: Set<string>
  reports: Set<ReportName>
  games?: number
  players: number[]
  baseSeed?: number
  minutesPerTurn: number
  output?: string
  noFail: boolean
  workers: number
  overrides: Overrides
}

function fail(message: string): never {
  process.stderr.write(`[measure] ${message}\n\n${USAGE}\n`)
  process.exit(2)
}

function parseArgs(argv: string[]): { custom: CustomArgs } | { matrix: MatrixArgs } {
  const custom = argv.includes('--custom')
  const workers = Math.max(1, cpus().length - 1)
  const overrides: Overrides = {}
  const c: CustomArgs = {
    ...CUSTOM_DEFAULTS,
    workers,
    record: false,
    quiet: false,
    tiebreak: false,
    overrides,
  }
  const m: MatrixArgs = {
    reports: new Set(Object.keys(REPORTS) as ReportName[]),
    players: DEFAULT_PLAYERS,
    minutesPerTurn: DEFAULT_MINUTES_PER_TURN,
    noFail: false,
    workers,
    overrides,
  }
  for (const raw of argv) {
    const flag = splitFlag(raw)
    if (!flag) fail(`Unknown argument ${raw}`)
    const { key, value } = flag
    const num = () => {
      const n = Number(value)
      if (!Number.isFinite(n)) fail(`--${key} must be a number`)
      return n
    }
    try {
      if (key === 'help') {
        process.stdout.write(`${USAGE}\n`)
        process.exit(0)
      }
      if (key === 'custom' || parseOverrideFlag(key, value, overrides)) continue
      // Both modes.
      if (key === 'games') c.games = m.games = num()
      else if (key === 'baseSeed') c.baseSeed = m.baseSeed = num()
      else if (key === 'workers') c.workers = m.workers = num()
      else if (key === 'output') c.output = m.output = value
      else if (custom) {
        if (!parseCustomFlag(key, value, num, c)) fail(`Unknown flag --${key} with --custom`)
      } else if (key === 'quick') m.games = QUICK_GAMES
      else if (key === 'minutes') m.minutesPerTurn = num()
      else if (key === 'no-fail') m.noFail = true
      else if (key === 'only') m.only = new Set(value.split(',').map(s => s.trim()))
      else if (key === 'report') {
        const names = value.split(',').map(s => s.trim())
        const bad = names.filter(n => !(n in REPORTS))
        if (bad.length) fail(`Unknown report ${bad.join(', ')}`)
        m.reports = new Set(names as ReportName[])
      } else if (key === 'players') {
        m.players = value.split(',').map(n => Number(n))
        const bad = m.players.filter(
          n => !Number.isInteger(n) || n < MIN_PLAYERS || n > MAX_PLAYERS
        )
        if (bad.length) fail(`--players takes ${MIN_PLAYERS} to ${MAX_PLAYERS}, got ${value}`)
      } else fail(`Unknown flag --${key}`)
    } catch (err) {
      fail((err as Error).message)
    }
  }
  if (m.only) {
    const unknown = unknownOnly(m.only, m.players)
    if (unknown.length) fail(`--only names nothing: ${unknown.join(', ')}`)
  }
  return custom ? { custom: c } : { matrix: m }
}

async function measure(args: MatrixArgs): Promise<number> {
  // In this process for the stamps and for anything read off the configs here
  // (the preset rows' hulls among them); the workers that play the games get
  // the same overrides with every job.
  applyOverrides(args.overrides)
  const sections = new Set<SectionName>([...args.reports].flatMap(r => REPORTS[r]))
  const p = plan({
    only: args.only,
    sections,
    players: args.players,
    games: args.games,
    baseSeed: args.baseSeed,
    overrides: args.overrides,
  })
  const started = Date.now()
  const log = (s: string) =>
    process.stderr.write(`[measure ${Math.round((Date.now() - started) / 1000)}s] ${s}\n`)
  log(`${p.rows.length} rows, ${gamesIn(p)} games`)
  const played = await play(p, args.workers, log)
  log(`played in ${Math.round((Date.now() - started) / 1000)}s`)

  const files: Array<[string, string]> = []
  const pages: string[] = []
  let failing: string[] = []
  if (args.reports.has('benchmark')) {
    const page = benchmarkReport(p.stamp, played, args.minutesPerTurn)
    if (page) {
      pages.push(page)
      files.push(['benchmark.md', page])
    }
  }
  if (args.reports.has('balance')) {
    const balance = balanceReport(p.stamp, played)
    if (balance) {
      pages.push(balance.markdown)
      files.push(['balance.md', balance.markdown])
      files.push(['balance.json', JSON.stringify(balance.json, null, 2)])
      failing = balance.failing
    }
  }
  if (args.reports.has('events')) {
    const page = eventsReport(p.stamp, played)
    if (page) {
      pages.push(page)
      files.push(['events.md', page])
    } else if (p.stamp.sections.events) log('events: the section has no rows yet')
  }

  process.stdout.write(pages.map(page => `${page}\n`).join('\n'))
  if (args.output) {
    mkdirSync(args.output, { recursive: true })
    for (const [name, text] of files) {
      writeFileSync(join(args.output, name), `${text}\n`)
      log(`wrote ${join(args.output, name)}`)
    }
  }
  return failing.length && !args.noFail ? 1 : 0
}

const args = parseArgs(process.argv.slice(2))
const code = 'custom' in args ? await runCustom(args.custom) : await measure(args.matrix)
process.exit(code)
