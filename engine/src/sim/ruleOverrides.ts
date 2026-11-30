/**
 * The simulator's rule channel: `--rules=pointsToWin=4`, `--rules=events=off`,
 * `--rules=quiet=wormhole`, `--rules=reroll=3`.
 *
 * Every key rides on each game (`GameConfig.rules`) and overrides nothing in
 * the process. Two are table agreements: a table plays to three with the event
 * deck and is offered nothing else, but both ride on the state, so
 * {@link runGame} hands them to `createGame` and creates every game of a batch
 * under another setting. The other two are experiments and no table can agree
 * to them: `runGame` applies them to the game it has set up, never
 * `createGame`, so no game the server plays can carry them. Everything else
 * the rules are made of is a constant in `models/`: a game is played under
 * RULES.md and nothing else, and a proposed change to one of those is
 * measured by changing the constant, not by switching it at run time.
 *
 * | key         | reaches                                                        |
 * |-------------|----------------------------------------------------------------|
 * | pointsToWin | GameState.pointsToWin (default 3), via createGame              |
 * | events      | GameState.events (default on), via createGame                  |
 * | quiet       | the event deck in runGame: every card of the kind a Quiet sky  |
 * | reroll      | GameState.rngState in runGame: one die drawn and thrown away   |
 * |             | before the first turn of that round                            |
 *
 * `quiet` keeps the deck's order (the cards change, their places do not, and
 * the deck shuffles on its own stream), so a game and its swap are the same
 * game until the swapped card reaches Coming. `reroll` moves every later roll
 * on, which is the chaos a game has anyway: the floor a card's swing is read
 * against.
 */
import type { EventKind } from '../models/eventDeck.ts'
import { EVENT_FAMILY } from '../models/eventDeck.ts'

export interface RuleOverrides {
  /** Points that trigger the final round; passed to `createGame`, not a binding. */
  pointsToWin?: number
  /** Play with the round event deck (`on`, the default) or without it (`off`). */
  events?: boolean
  /** Experiment only: every card of this kind is a Quiet sky, in its place in the deck. */
  quiet?: EventKind
  /** Experiment only: one die is drawn and thrown away before the first turn of this round. */
  reroll?: number
}

const KEYS = ['pointsToWin', 'events', 'quiet', 'reroll'] as const
const SWITCH: Record<string, boolean> = { on: true, off: false }
const KINDS = Object.keys(EVENT_FAMILY).filter(k => k !== 'quiet_sky')

export function parseRuleOverrides(text: string): RuleOverrides {
  const out: RuleOverrides = {}
  for (const pair of text.split(',')) {
    if (!pair.trim()) continue
    const eq = pair.indexOf('=')
    if (eq === -1) throw new Error(`Rule override "${pair}" needs rule=value`)
    const key = pair.slice(0, eq).trim()
    if (!(KEYS as readonly string[]).includes(key))
      throw new Error(`Unknown rule "${key}". Known: ${KEYS.join(', ')}`)
    const text = pair.slice(eq + 1).trim()
    if (key === 'events') {
      if (!(text in SWITCH)) throw new Error(`Rule override "${pair}" needs on or off`)
      out.events = SWITCH[text]
      continue
    }
    if (key === 'quiet') {
      if (!KINDS.includes(text))
        throw new Error(`Rule override "${pair}" needs an event kind: ${KINDS.join(', ')}`)
      out.quiet = text as EventKind
      continue
    }
    const value = Number(text)
    if (!Number.isFinite(value)) throw new Error(`Rule override "${pair}" needs a number`)
    if (key === 'reroll') {
      if (!Number.isInteger(value) || value < 1)
        throw new Error(`Rule override "${pair}" needs a round, 1 or more`)
      out.reroll = value
      continue
    }
    out.pointsToWin = value
  }
  return out
}

/** The overrides in force, as the benchmark stamps them on its page. */
export function describeRuleOverrides(overrides?: RuleOverrides): string {
  return Object.entries(overrides ?? {})
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${typeof value === 'boolean' ? (value ? 'on' : 'off') : value}`)
    .join(', ')
}
