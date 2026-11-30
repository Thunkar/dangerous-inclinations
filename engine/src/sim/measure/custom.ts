/**
 * `yarn measure --custom`: one ad-hoc batch outside the matrix, for the
 * questions no section asks (a hull forced on a seat, a primary dealt to one,
 * a seat count, a cap), with the turn-behaviour summary on stdout and, with
 * `--output=`, summary.json (and the recordings with `--record`).
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { runBatch } from '../batch.ts'
import { DEFAULT_BOT_COUNT, DEFAULT_MAX_TURNS, formatFailure } from '../runGame.ts'
import type { AggregateStats } from '../stats.ts'
import { SUBSYSTEM_CONFIGS } from '../../models/subsystems.ts'
import { MAX_PLAYERS, MIN_PLAYERS } from '../../models/game.ts'
import { applyOverrides, describeOverrides, type Overrides } from '../overrides.ts'
import {
  describeSeatHands,
  describeSeatLoadouts,
  parseSeatHands,
  parseSeatLoadouts,
  type SeatHands,
  type SeatLoadouts,
} from '../loadoutOverrides.ts'

export interface CustomArgs {
  games: number
  players: number
  maxTurns: number
  baseSeed?: number
  workers: number
  record: boolean
  output?: string
  label?: string
  quiet: boolean
  tiebreak: boolean
  overrides: Overrides
  seatLoadouts?: SeatLoadouts
  seatHands?: SeatHands
}

export const CUSTOM_DEFAULTS = {
  games: 50,
  players: DEFAULT_BOT_COUNT,
  maxTurns: DEFAULT_MAX_TURNS,
}

/**
 * Read one flag only the custom batch takes into `args`. False when `key` is
 * not one of them; `num` reads the value as a number or stops the run.
 */
export function parseCustomFlag(
  key: string,
  value: string,
  num: () => number,
  args: CustomArgs
): boolean {
  switch (key) {
    case 'players': {
      const n = num()
      if (!Number.isInteger(n) || n < MIN_PLAYERS || n > MAX_PLAYERS)
        throw new Error(`--players takes one seat count, ${MIN_PLAYERS} to ${MAX_PLAYERS}`)
      args.players = n
      return true
    }
    case 'maxTurns':
      args.maxTurns = num()
      return true
    case 'record':
      args.record = value !== 'false'
      return true
    case 'label':
      args.label = value
      return true
    case 'quiet':
      args.quiet = value !== 'false'
      return true
    case 'tiebreak':
      args.tiebreak = value !== 'false'
      return true
    case 'seats':
      args.seatLoadouts = parseSeatLoadouts(value)
      return true
    case 'hands':
      args.seatHands = parseSeatHands(value)
      return true
    default:
      return false
  }
}

/** Every override in force, as `name value` pairs: echoed at the start and kept in summary.json. */
function overrides(args: CustomArgs): Array<[string, string]> {
  const pairs: Array<[string, string]> = [
    ...describeOverrides(args.overrides),
    ['seats', describeSeatLoadouts(args.seatLoadouts)],
    ['hands', describeSeatHands(args.seatHands)],
  ]
  return pairs.filter(([, text]) => text !== '')
}

function pct(n: number, total: number): string {
  return total === 0 ? '0%' : `${Math.round((100 * n) / total)}%`
}

function printSummary(a: AggregateStats): void {
  const g = a.gameCount
  console.log(`\n=== ${g} games ===`)
  console.log(
    `End reasons: ${Object.entries(a.endReasons)
      .map(([k, v]) => `${k} ${pct(v, g)}`)
      .join(', ')}`
  )
  console.log(
    `Rounds to finish: median ${a.rounds.median}, p25 ${a.rounds.p25}, p75 ${a.rounds.p75}, max ${a.rounds.max}`
  )
  console.log(`Destructions/game: median ${a.destructions.median}, mean ${a.destructions.mean}`)
  console.log(`Hull damage/game: median ${a.totalDamage.median}, mean ${a.totalDamage.mean}`)
  console.log(`Cards completed/game: median ${a.cards.median}, mean ${a.cards.mean}`)
  console.log(`Points scored/game: median ${a.points.median}, mean ${a.points.mean}`)
  console.log(`Completions by type: ${JSON.stringify(a.completionsByType)}`)
  console.log(`Winners' mission types: ${JSON.stringify(a.winnerMissionTypes)}`)
  console.log(
    `First dock (round): median ${a.firstDockRound.median} (${a.firstDockRound.count} players docked)`
  )
  console.log(
    `First jump (round): median ${a.firstJumpRound.median} (${a.firstJumpRound.count} players jumped)`
  )
  if (a.foldsPerGame.mean > 0)
    console.log(
      `Folds/game: mean ${a.foldsPerGame.mean}, ${Math.round(a.foldsToPlanetShare * 100)}% into a planet well`
    )
  console.log(
    `Scans/game: mean ${a.scansPerGame.mean}; hidden subsystems per player at end: mean ${a.hiddenTilesAtEnd.mean} of 5`
  )
  console.log(`Wins by seat: ${JSON.stringify(a.winsByPlayer)}`)
  const u = a.unfolding
  console.log(
    `Escort markers/game: placed ${u.escortMarksPerGame}, paid ${u.escortsPaidPerGame}, released ${u.escortsReleasedPerGame} (carrier died ${u.escortsCarrierDiedPerGame}, escort died ${u.escortsEscortDiedPerGame}); marked sales out of the well ${u.escortMissedSalesPerGame}`
  )
  const b = a.behaviour
  const p = (x: number) => `${Math.round(x * 100)}%`
  console.log(
    `Turns: coast ${p(b.coastShare)} (idle ${p(b.idleShare)}), burn ${p(b.burnShare)}, jump ${p(b.jumpShare)}, scoop ${p(b.scoopShare)}, firing ${p(b.firingShare)}, lost ${p(b.lostTurnShare)}; cubes left up ${b.meanUpEnergy.toFixed(1)}`
  )
  console.log(
    `Turns ending: in a planet well ${p(b.planetWellShare)}, in the black hole ${p(b.blackHoleShare)}, moored ${p(b.mooredShare)}; fuel pumps/game ${a.unfolding.fuelPumpsPerGame}`
  )
  console.log(
    `Shields: mean ${b.meanShieldCubes} cubes, full(${SUBSYSTEM_CONFIGS.shields.maxEnergy}) ${p(b.shieldsFullShare)} of turns, powered ${p(b.shieldsPoweredShare)}; damage soaked ${p(b.absorbedShare)}`
  )
  console.log(
    `Weapons (seats carrying · shots/game · hits/game · hull dmg/game): ${Object.entries(a.weapons)
      .map(
        ([t, w]) =>
          `${t} ${p(w.seatShare)} · ${w.shotsPerGame} · ${w.hitsPerGame}${w.blockedPerGame > 0 ? ` (${w.blockedPerGame} blocked)` : ''} · ${w.hullDamagePerGame}`
      )
      .join(' | ')}`
  )
  console.log(
    `Missiles/game: launched mean ${a.missilesLaunchedPerGame.mean}, shot down by racks mean ${a.missilesInterceptedPerGame.mean}`
  )
  console.log(
    `Heat at check: mean ${b.meanHeatAtCheck}; turns taking heat damage ${p(b.heatDamageShare)}`
  )
  const loadouts = Object.entries(a.loadoutWins)
    .sort((x, y) => y[1].games - x[1].games)
    .slice(0, 8)
  console.log('Loadouts (games, win rate):')
  for (const [l, r] of loadouts) console.log(`  ${l}: ${r.games} games, ${pct(r.wins, r.games)}`)
}

/** Play the batch, print its summary, write it under `--output=`; the exit code. */
export async function runCustom(args: CustomArgs): Promise<number> {
  // In this process too, so the summary reads the configs the workers play under.
  applyOverrides(args.overrides)
  console.log(
    `Running ${args.games} games, ${args.players} players, max ${args.maxTurns} player-turns, ${args.workers} worker(s)${args.tiebreak ? ', tiebreak' : ''}${overrides(
      args
    )
      .map(([name, text]) => `, ${name} ${text}`)
      .join('')}...`
  )
  const start = Date.now()

  const batch = await runBatch({
    games: args.games,
    botCount: args.players,
    maxTurns: args.maxTurns,
    baseSeed: args.baseSeed,
    workers: args.workers,
    record: args.record,
    label: args.label,
    tiebreak: args.tiebreak,
    rules: args.overrides.rules,
    overrides: args.overrides,
    seatLoadouts: args.seatLoadouts,
    seatHands: args.seatHands,
    onProgress: args.quiet
      ? undefined
      : (done, total, last) => {
          process.stdout.write(
            `  [${done}/${total}] seed=${last.seed} rounds=${last.rounds} winner=${last.winnerId ?? 'none'} ${last.endReason}\n`
          )
        },
  })

  console.log(`Done in ${((Date.now() - start) / 1000).toFixed(1)}s.`)
  printSummary(batch.aggregate)

  if (batch.failures.length > 0) {
    console.log(`\n!!! ${batch.failures.length} game(s) stopped on an invalid bot turn:`)
    for (const f of batch.failures.slice(0, 5)) console.log(formatFailure(f.failure))
  }

  if (args.output) {
    mkdirSync(args.output, { recursive: true })
    writeFileSync(
      join(args.output, 'summary.json'),
      JSON.stringify(
        {
          config: {
            games: args.games,
            players: args.players,
            maxTurns: args.maxTurns,
            tiebreak: args.tiebreak,
            baseSeed: args.baseSeed ?? null,
            seeds: batch.perGame.map(g => g.seed),
            overrides: Object.fromEntries(overrides(args)),
          },
          aggregate: batch.aggregate,
          perGame: batch.perGame,
        },
        null,
        2
      )
    )
    if (args.record) {
      const dir = join(args.output, 'recordings')
      mkdirSync(dir, { recursive: true })
      for (const rec of batch.recordings)
        writeFileSync(join(dir, `${rec.recordingId}.json`), JSON.stringify(rec))
    }
    console.log(`Written to ${args.output}`)
  }

  return batch.failures.length > 0 ? 1 : 0
}
