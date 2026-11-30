/**
 * The events table: the events section's rows, each game read beside the same
 * seed played under the section's counterfactuals (`pairs` in run.ts). It
 * answers the designer's question of the deck: is opportunism rewarded, and
 * does any card win games by itself?
 *
 * - **Play with and without the deck**: each seat count's length, kills and
 *   what the deck's windows and hazards did a game.
 * - **The cards**, one row a kind, every seat count's pairs together: how
 *   often a card of the kind reached Now (drawn) and was used (a ship acted
 *   on it or was hit by it, sim/eventStats.ts), its **swing** (the share of
 *   pairs whose winner differs when the kind is swapped for Quiet sky in the
 *   deck: same places, so the pair is one game until the card shows), and
 *   **who gains** (of the pairs whose winner it changed, where the winner
 *   with the card stood when the card first reached Now: ahead of the table,
 *   points then hull, behind, or level at the top, beside the same split over
 *   every drawn game).
 * - **The floor**: the share of pairs whose winner differs when one die is
 *   thrown away before round {@link FLOOR_ROUND}. A swing near it is a card
 *   that changes no more than a reroll does.
 *
 * No flags: the designer sets the thresholds after the first run.
 */
import { EVENT_DECK, type EventKind } from '../../models/eventDeck.ts'
import type { PerGameStats } from '../stats.ts'
import { SECTION, SWAPPED_KINDS, FLOOR_ROUND } from './sections.ts'
import { describePlay, pairs, type Played, type Stamp } from './run.ts'

const pct = (x: number) => `${Math.round(100 * x)}%`
const share = (n: number, d: number) => (d === 0 ? '–' : pct(n / d))
const mean = (xs: number[]) =>
  xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : 0

/** The printed name of every kind, as the table writes it. */
export const EVENT_LABEL: Record<EventKind, string> = {
  gamma_ray_burst: 'Gamma-ray burst',
  tidal_disruption: 'Tidal disruption',
  radiation_belt: 'Radiation belt',
  magnetic_storm: 'Magnetic storm',
  wormhole: 'Wormhole',
  wormhole_collapse: 'Collapse',
  penrose_window: 'Penrose window',
  derelict: 'Derelict',
  quiet_sky: 'Quiet sky',
}

const sameWinner = (a: PerGameStats, b: PerGameStats) => a.winnerId === b.winnerId

/** One seat count's play with the deck beside the same seeds without it. */
function playRow(p: Played): string {
  const games = pairs(p, 'off')
  const on = games.map(g => g.game)
  const off = games.map(g => g.counterfactual)
  const deck = (f: (s: PerGameStats['eventDeck']) => number) => mean(on.map(g => f(g.eventDeck)))
  const same = games.filter(g => sameWinner(g.game, g.counterfactual)).length
  return [
    `\`${p.row.id}\``,
    games.length,
    pct(games.length ? same / games.length : 0),
    `${mean(on.map(g => g.rounds))} / ${mean(off.map(g => g.rounds))}`,
    `${mean(on.map(g => g.destructions))} / ${mean(off.map(g => g.destructions))}`,
    deck(s => s.crossings),
    `${deck(s => s.pairsOpened)} (${deck(s => s.openPerRound)} a round)`,
    `${deck(s => s.collapses)} (${deck(s => s.pairsClosed)} closed)`,
    `${deck(s => s.penroseFills)} (${deck(s => s.penroseFuel)} fuel)`,
    `${deck(s => s.derelictsSalvaged)} of ${deck(s => s.derelictsAppeared)}`,
    `${deck(s => s.hazardHits)} (${deck(s => s.hazardHull)} hull, ${deck(s => s.hazardKills)} kills)`,
    deck(s => s.stormedHits),
  ].join(' | ')
}

/** One kind's row, every seat count's pairs together. */
function kindRow(rows: Played[], kind: EventKind): string {
  const games = rows.flatMap(p => pairs(p, kind))
  const drawn = games.filter(g => g.game.eventDeck.byKind[kind])
  const used = drawn.filter(g => g.game.eventDeck.byKind[kind]!.used > 0)
  const uses = drawn.reduce((n, g) => n + g.game.eventDeck.byKind[kind]!.used, 0)
  const swung = games.filter(g => !sameWinner(g.game, g.counterfactual))
  const swungDrawn = drawn.filter(g => !sameWinner(g.game, g.counterfactual))
  // Who the card made the winner: the one ahead when it turned, a ship
  // behind, or one of several level at the top (the opening rounds' usual
  // standing, before anyone scores). The base is the same split over every
  // drawn game, swung or not: what "led" reads against.
  const standing = (g: (typeof drawn)[number]) => {
    const leader = g.game.eventDeck.byKind[kind]!.leaderAtFirstNow
    return leader === null ? 'tied' : g.game.winnerId === leader ? 'led' : 'trailed'
  }
  const split = (xs: typeof drawn) =>
    xs.length === 0
      ? '–'
      : (['led', 'trailed', 'tied'] as const)
          .map(k => pct(xs.filter(g => standing(g) === k).length / xs.length))
          .join(' / ')
  const cards = EVENT_DECK.filter(c => c.kind === kind).length
  return [
    EVENT_LABEL[kind],
    cards,
    `${drawn.length} (${share(drawn.length, games.length)})`,
    `${used.length} (${share(used.length, drawn.length)})`,
    drawn.length ? Math.round((uses / drawn.length) * 100) / 100 : '–',
    share(swung.length, games.length),
    share(swungDrawn.length, drawn.length),
    split(swungDrawn),
    split(drawn),
  ].join(' | ')
}

/** The table, or null when the section played no row. */
export function eventsReport(stamp: Stamp, played: Map<string, Played>): string | null {
  const rows = [...played.values()].filter(p => p.row.section === 'events')
  const s = stamp.sections.events
  if (rows.length === 0 || !s) return null
  const players = [...new Set(rows.map(p => p.row.players))]
  const floor = rows.flatMap(p => pairs(p, 'floor'))
  const floorSwung = floor.filter(g => !sameWinner(g.game, g.counterfactual)).length
  return [
    `# Events (${stamp.date})`,
    '',
    `${describePlay(s, players)}.`,
    '',
    `## ${SECTION.events.title}`,
    '',
    '### Play with the deck, against the same seeds without it',
    '',
    'Means a game. Rounds and kills read with the deck / without it; the rest is the deck.',
    '',
    '| row | pairs | same winner | rounds | kills | crossings | wormholes opened (open a round) | collapses (wormholes closed) | Penrose fills | derelicts salvaged | hazard hits | storm hits |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(p => `| ${playRow(p)} |`),
    '',
    '### The cards',
    '',
    `Every seat count's pairs together (${players.join(', ')} seats). Each kind is swapped for Quiet sky in the same places; the swing is the share of pairs whose winner differs. Who gains: of the drawn pairs whose winner changed, the shares where the winner with the card led the table (points, then hull) when the card first reached Now, trailed, or was level at the top with someone (nobody led); the base is the same split over every drawn game.`,
    '',
    '| card | in the deck | drawn (games) | used (of drawn) | uses a drawn game | swing | swing when drawn | who gains: led / trailed / level | base: led / trailed / level |',
    '|---|---|---|---|---|---|---|---|---|',
    ...SWAPPED_KINDS.map(kind => `| ${kindRow(rows, kind)} |`),
    '',
    `**Floor:** one die thrown away before round ${FLOOR_ROUND} changes the winner in ${share(floorSwung, floor.length)} of ${floor.length} pairs.`,
  ].join('\n')
}
