/**
 * The event deck in one game, read off its events (RULES §Events): which
 * kinds of card reached Now, who led when each first did, and what the table
 * did with them. A card is *used* when a ship acted on it or was hit by it:
 * a hazard's hit, a hit that met no wall in a Magnetic storm, a wormhole
 * crossing, a Penrose burn's fuel, a derelict's black box taken. A Collapse
 * is used when it closes at least one wormhole. A Quiet sky is never used.
 */
import type { EventKind } from '../models/eventDeck.ts'
import type { GameRunResult } from './runGame.ts'

export interface EventKindStats {
  /** Cards of the kind that reached Now. */
  drawn: number
  /** Times a ship acted on one or was hit by one. */
  used: number
  /** The round the first of them was in force. */
  firstNowRound: number
  /** Who led the table (points, then hull) when it turned; null on a tie. */
  leaderAtFirstNow: string | null
}

export interface EventDeckStats {
  /** Every kind that reached Now in the game. */
  byKind: Partial<Record<EventKind, EventKindStats>>
  crossings: number
  /** Penrose burns that took fuel aboard, and the fuel they gave. */
  penroseFills: number
  penroseFuel: number
  derelictsAppeared: number
  derelictsSalvaged: number
  hazardHits: number
  /** Hull the hazards took, and the heat they put on tracks (a burst's, a belt's, a wall's soak). */
  hazardHull: number
  hazardHeat: number
  /** Ships a hazard destroyed. */
  hazardKills: number
  /** Hits on a ship in a Magnetic storm's well, where no shield took part. */
  stormedHits: number
  /** Wormholes that opened (a Wormhole reaching Now while its pair was shut). */
  pairsOpened: number
  /** Wormholes open a round, on average over the rounds the deck turned. */
  openPerRound: number
  /** Collapses that closed something, and the wormholes they closed. */
  collapses: number
  pairsClosed: number
}

export function eventDeckStatsOf(run: Pick<GameRunResult, 'turns' | 'eventsNow'>): EventDeckStats {
  const byKind: EventDeckStats['byKind'] = {}
  for (const now of run.eventsNow) {
    const k = (byKind[now.kind] ??= {
      drawn: 0,
      used: 0,
      firstNowRound: now.round,
      leaderAtFirstNow: now.leaderId,
    })
    k.drawn++
  }
  const use = (kind: EventKind) => {
    const k = byKind[kind]
    if (k) k.used++
  }
  const stats: EventDeckStats = {
    byKind,
    crossings: 0,
    penroseFills: 0,
    penroseFuel: 0,
    derelictsAppeared: 0,
    derelictsSalvaged: 0,
    hazardHits: 0,
    hazardHull: 0,
    hazardHeat: 0,
    hazardKills: 0,
    stormedHits: 0,
    pairsOpened: 0,
    openPerRound: 0,
    collapses: 0,
    pairsClosed: 0,
  }
  const derelicts = new Set<string>()
  const open = new Set<number>()
  let deckTurns = 0
  let openRounds = 0
  for (const turn of run.turns) {
    for (const e of turn.events) {
      switch (e.type) {
        case 'hazard_hit':
          stats.hazardHits++
          stats.hazardHull += e.toHull
          stats.hazardHeat += e.heat
          use(e.kind)
          break
        case 'ship_destroyed':
          if (e.cause === 'hazard') stats.hazardKills++
          break
        case 'attack_resolved':
          if (e.stormed && e.result !== 'miss') {
            stats.stormedHits++
            use('magnetic_storm')
          }
          break
        case 'event_now':
          if (e.kind === 'wormhole' && e.cardId !== null && !open.has(e.cardId)) {
            open.add(e.cardId)
            stats.pairsOpened++
          }
          deckTurns++
          openRounds += open.size
          break
        case 'wormholes_collapsed':
          // It follows its event_now: the round it turned is counted closed.
          stats.collapses++
          stats.pairsClosed += e.closed.length
          openRounds -= open.size
          open.clear()
          use('wormhole_collapse')
          break
        case 'crossed':
          stats.crossings++
          use('wormhole')
          break
        case 'penrose_fuel':
          // A burn from a full tank is a Penrose burn that filled nothing.
          if (e.amount > 0) stats.penroseFills++
          stats.penroseFuel += e.amount
          use('penrose_window')
          break
        case 'derelict_appeared':
          stats.derelictsAppeared++
          derelicts.add(e.wreckId)
          break
        case 'wreck_salvaged':
          if (derelicts.has(e.wreckId)) {
            stats.derelictsSalvaged++
            use('derelict')
          }
          break
        default:
          break
      }
    }
  }
  stats.openPerRound = deckTurns === 0 ? 0 : openRounds / deckTurns
  return stats
}
