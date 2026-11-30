/**
 * Headless bot-vs-bot game. One entry point for every simulator use:
 * strict by construction (a bot producing an invalid turn stops the game and
 * is reported as a failure), optionally recording every turn.
 *
 * Setup uses exactly the engine functions the server uses (createGame,
 * submitLoadout, deployShip), and bots decide from `viewFor`, so sim results
 * describe the same game humans play. It is pure: of the experiment-only
 * override channels (sim/overrides.ts) it takes only what rides on a game
 * (points to win, a seat's forced hull or primary); the ones that mutate the
 * process (tiles, bot parameters, presets) are applied by the batch and CLI
 * entry points that own one, never here.
 */
import type { GameState, PlayerAction } from '../models/game.ts'
import type { GameEvent } from '../models/events.ts'
import type { GameRecording, RecordedTurn, RecordingMetadata } from '../recording/types.ts'
import { RECORDING_SCHEMA_VERSION } from '../recording/types.ts'
import { cloneState } from '../recording/replay.ts'
import type { RuleOverrides } from './ruleOverrides.ts'
import type { SeatLoadouts, SeatHands } from './loadoutOverrides.ts'
import { createGame, submitLoadout, type GameOptions } from '../game/setup.ts'
import { assignMissionId, buildPrimaryDeck, cardForPlayer } from '../game/missions/missionDeck.ts'
import { isPrimaryType } from '../models/missions.ts'
import { isPowerableType } from '../models/subsystems.ts'
import { rankPlayers } from '../game/missions/missionChecks.ts'
import { deployShip, transitionToActivePhase } from '../game/deployment.ts'
import { executeTurn } from '../game/turns.ts'
import { viewFor } from '../game/view.ts'
import { isMooredAt } from '../game/stations.ts'
import { isPlanet } from '../models/gravityWells.ts'
import { pickIndex, freshSeed, withRng, Rng } from '../utils/rng.ts'
import { EVENT_DECK, eventCard, type EventKind } from '../models/eventDeck.ts'
import { botChooseDeployment, botChooseLoadout, botDecideActions } from '../ai/index.ts'

export interface GameConfig {
  seed?: number
  /** MIN_PLAYERS..MAX_PLAYERS */
  botCount?: number
  /** Cap on player-turns. */
  maxTurns?: number
  /** Keep a full recording (snapshots per turn). Default true. */
  record?: boolean
  label?: string
  /** At the turn cap, declare the player with most completed missions (then most hull) the winner. */
  tiebreak?: boolean
  /**
   * Rule overrides (see sim/ruleOverrides.ts): points to win and the event
   * deck go to `createGame`; a kind swapped for Quiet sky and a die thrown
   * away are experiments this function applies to the game it sets up.
   */
  rules?: RuleOverrides
  /** Experiment-only: force a hull on a seat (`bot-1`…), whatever its hand asks for. */
  seatLoadouts?: SeatLoadouts
  /**
   * Experiment-only: the primary a seat runs. The bots pick among the plans
   * they are offered, so a plan they never choose is only measurable dealt,
   * and dealt is what this is: a seat the shuffle did not serve has an offer
   * swapped for the card (see {@link dealForcedPrimaries}).
   */
  seatHands?: SeatHands
}

/** What the active player did on one turn, for balance stats. */
export interface TurnStat {
  turn: number
  playerId: string
  coasted: boolean
  burned: boolean
  jumped: boolean
  scooped: boolean
  shotsFired: number
  /** Cubes on shields at the end of the turn: the wall the others will face. */
  shieldCubes: number
  /**
   * Cubes on shields, racks and sensors at the end of the turn, powered or
   * left up by firing or scanning: what works on the other players' turns until
   * this player's next one, and what they paid at this turn's check to have it.
   */
  upEnergy: number
  heatAtCheck: number
  heatDamage: number
  /** Fuel in the tank at the end of the turn. */
  fuel: number
  /** The ship ended the turn in a planet's well rather than the black hole's. */
  endedAtPlanet: boolean
  /** The ship ended the turn moored at a station. */
  endedMoored: boolean
  /**
   * The turn was the respawn turn: the ship came back at Home and drifted, and
   * that was the whole turn. The turn after it is played in full, so it is not
   * lost (RULES §Destruction and Respawn).
   */
  lost: boolean
}

export interface InvalidTurn {
  turnNumber: number
  playerId: string
  actions: PlayerAction[]
  errors: string[]
  stateBefore: GameState
}

export interface GameRunResult {
  seed: number
  finalState: GameState
  turnsPlayed: number
  endReason: RecordingMetadata['endReason']
  /** Events of every turn, in order (also inside the recording when recorded). */
  turns: Array<{
    turnNumber: number
    playerId: string
    actions: PlayerAction[]
    events: GameEvent[]
  }>
  /** One entry per player-turn. */
  turnStats: TurnStat[]
  recording?: GameRecording
  failure?: InvalidTurn
  /** Every event card that reached Now, in order, and who led the table when it did. */
  eventsNow: EventNow[]
}

/** An event card reaching Now (RULES §Events), and the standings at that moment. */
export interface EventNow {
  /** The round it is in force for. */
  round: number
  cardId: number
  kind: EventKind
  /**
   * The one player ahead when it turned (most points, then most hull), or
   * null when two share the top on both.
   */
  leaderId: string | null
}

/** Seats in a game when the caller names none: the batch runner and the CLI use these too. */
export const DEFAULT_BOT_COUNT = 3
/** Player-turns before a game is called, when the caller names no cap. */
export const DEFAULT_MAX_TURNS = 240

function botIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `bot-${i + 1}`)
}

/**
 * Experiment only (`--hands=`): make sure a seat told to run a plan was dealt
 * the card for it.
 *
 * A bot can only keep what the deal put in front of it, and the primary pile
 * does not offer every card to every seat: at three seats a hand is offered a
 * Destroy 45% of the time and an Intercept 47%, so *filtering* a forced plan
 * measured that plan in half the games and whatever else turned up in the rest.
 * So the plan is dealt: a seat whose three primary offers hold no card of the
 * forced type has its first primary offer replaced by a printed one that does,
 * drawn from {@link buildPrimaryDeck} with the game's own RNG so a seed still
 * replays exactly. Every other seat, and every seat the shuffle already
 * served, keeps the deal it was given: a seed that needs no swap plays the
 * same game it played before.
 *
 * This never reaches the server: nothing outside the simulator passes
 * `seatHands`, and a dealt hand is the two printed piles and nothing else.
 */
function dealForcedPrimaries(state: GameState, botCount: number, seatHands: SeatHands): GameState {
  let next = state
  for (const [seatId, type] of Object.entries(seatHands)) {
    const seat = next.players.findIndex(p => p.id === seatId)
    if (seat === -1) continue
    const offers = next.players[seat].missionOffers
    if (offers.some(m => m.type === type)) continue
    const printed = buildPrimaryDeck(botCount).filter(card => card.type === type)
    const slot = offers.findIndex(m => isPrimaryType(m.type))
    if (printed.length === 0 || slot === -1) continue
    const [index, picked] = pickIndex(next, printed)
    const card = printed[index]
    // An item token past the deal's range, so it is still one of a kind.
    const dealt = next.players.reduce((n, p) => n + p.missionOffers.length, 0)
    const missionOffers = [...offers]
    missionOffers[slot] = assignMissionId(
      cardForPlayer(card, seat, next.players),
      `m-forced-${seatId}`,
      `item-${dealt + seat}`
    )
    const players = [...picked.players]
    players[seat] = { ...players[seat], missionOffers }
    next = { ...picked, players }
  }
  return next
}

/**
 * Create a game with `botCount` bots, run loadout and deployment through the
 * AI, and return the state in the active phase.
 */
export function setupBotGame(
  seed: number,
  botCount: number,
  seatLoadouts?: SeatLoadouts,
  seatHands?: SeatHands,
  /** The table's agreements (points to win, the event deck); the engine's defaults when omitted. */
  options?: GameOptions
): GameState {
  let state = createGame(
    botIds(botCount).map((id, i) => ({ id, name: `Bot ${i + 1}` })),
    seed,
    options
  )
  if (seatHands) state = dealForcedPrimaries(state, botCount, seatHands)

  for (const player of state.players) {
    // A forced hull is offered to the bot, not stapled on: the bot keeps cards
    // that hull can fly, and a deal with no flyable trio (four of the six
    // offers needing a sensor array) leaves the seat its own loadout for that game.
    const [choice, picked] = withRng(state, rng =>
      botChooseLoadout(player.missionOffers, {
        hull: seatLoadouts?.[player.id],
        primary: seatHands?.[player.id],
        // Seeded: the spread of hands across a batch replays exactly.
        pick: n => rng.rollInt(n),
      })
    )
    state = picked
    const result = submitLoadout(state, player.id, {
      loadout: choice.loadout,
      missionIds: choice.missionIds,
    })
    if (result.error) throw new Error(`Bot ${player.id} loadout rejected: ${result.error}`)
    state = result.state
  }

  while (state.phase === 'deployment') {
    const active = state.players[state.activePlayerIndex]
    const view = viewFor(state, active.id)
    const [choice, picked] = withRng(state, rng => botChooseDeployment(view, n => rng.rollInt(n)))
    state = picked
    const result = deployShip(state, active.id, choice.sector, choice.ring)
    if (!result.success) throw new Error(`Bot ${active.id} deployment rejected: ${result.error}`)
    state = transitionToActivePhase(result.state)
  }

  return state
}

export function runGame(config: GameConfig = {}): GameRunResult {
  const seed = config.seed ?? freshSeed()
  const botCount = config.botCount ?? DEFAULT_BOT_COUNT
  const maxTurns = config.maxTurns ?? DEFAULT_MAX_TURNS
  const record = config.record ?? true

  const dealt = setupBotGame(
    seed,
    botCount,
    config.seatLoadouts,
    config.seatHands,
    // Points to win and the event deck are table agreements, not constants
    // the override channel reassigns: they are dealt into the game.
    { pointsToWin: config.rules?.pointsToWin, events: config.rules?.events }
  )
  const initialState = config.rules?.quiet ? quietKind(dealt, config.rules.quiet) : dealt
  let state = initialState
  const reroll = config.rules?.reroll
  let rerolled = false
  const eventsNow: EventNow[] = []
  const turns: GameRunResult['turns'] = []
  const turnStats: TurnStat[] = []
  const recorded: RecordedTurn[] = []
  let endReason: RecordingMetadata['endReason'] = 'max_turns'
  let failure: InvalidTurn | undefined

  for (let i = 0; i < maxTurns; i++) {
    if (state.phase === 'ended') {
      endReason = 'victory'
      break
    }
    // Experiment only: one die thrown away before the round's first turn
    // moves every roll after it, the chaos floor a card's swing is read against.
    if (reroll !== undefined && !rerolled && state.turn >= reroll) {
      const rng = new Rng(state.rngState)
      rng.next()
      state = { ...state, rngState: rng.state }
      rerolled = true
    }
    const active = state.players[state.activePlayerIndex]
    const turnNumber = state.turn
    const actions = botDecideActions(viewFor(state, active.id)).actions
    const result = executeTurn(state, actions)

    if (result.errors && result.errors.length > 0) {
      failure = {
        turnNumber,
        playerId: active.id,
        actions,
        errors: result.errors,
        stateBefore: state,
      }
      endReason = 'invalid_turn'
      break
    }

    state = result.gameState
    for (const e of result.events)
      if (e.type === 'event_now' && e.cardId !== null && e.kind !== null)
        eventsNow.push({
          round: state.turn,
          cardId: e.cardId,
          kind: e.kind,
          leaderId: leaderOf(state),
        })
    turns.push({ turnNumber, playerId: active.id, actions, events: result.events })
    turnStats.push(turnStat(turnNumber, active.id, result.events, state))
    if (record) {
      recorded.push({
        turnNumber,
        playerId: active.id,
        actions,
        resultingStateSnapshot: cloneState(state),
        events: result.events,
      })
    }
    if (state.phase === 'ended') {
      endReason = 'victory'
      break
    }
  }

  if (endReason === 'max_turns' && config.tiebreak) {
    const { ranked } = rankPlayers(state)
    state = { ...state, phase: 'ended', winnerId: ranked[0].id }
    endReason = 'tiebreak'
  }

  const metadata: RecordingMetadata = {
    source: 'sim',
    playerKinds: initialState.players.map(p => ({ playerId: p.id, kind: 'bot' })),
    label: config.label,
    turnCount: turns.length,
    winnerId: state.winnerId,
    endReason,
  }

  const recording: GameRecording | undefined = record
    ? {
        schemaVersion: RECORDING_SCHEMA_VERSION,
        recordingId: `sim-${seed.toString(16)}-${botCount}p`,
        createdAt: new Date().toISOString(),
        seed,
        initialState,
        turns: recorded,
        finalState: state,
        metadata,
      }
    : undefined

  return {
    seed,
    finalState: state,
    turnsPlayed: turns.length,
    endReason,
    turns,
    turnStats,
    recording,
    failure,
    eventsNow,
  }
}

/**
 * Experiment only (`--rules=quiet=<kind>`): every card of `kind` in the deck
 * becomes a Quiet sky, in its place. The deck shuffles on its own stream and a
 * shuffle moves places, not cards, so every card is drawn in the round it
 * would have been: the swapped card simply does nothing.
 */
function quietKind(state: GameState, kind: EventKind): GameState {
  const quiet = EVENT_DECK.find(c => c.kind === 'quiet_sky')!.id
  const swap = (id: number) => (eventCard(id).kind === kind ? quiet : id)
  const deck = state.eventDeck
  return {
    ...state,
    eventDeck: {
      draw: deck.draw.map(swap),
      discard: deck.discard.map(swap),
      coming: deck.coming === null ? null : swap(deck.coming),
      now: deck.now === null ? null : swap(deck.now),
    },
  }
}

/** The one player ahead: most points, then most hull; null on a tie on both. */
function leaderOf(state: GameState): string | null {
  const ranked = state.players
    .map(p => ({ id: p.id, points: p.points, hull: p.ship.hitPoints }))
    .sort((a, b) => b.points - a.points || b.hull - a.hull)
  const [first, second] = ranked
  if (!first) return null
  if (second && second.points === first.points && second.hull === first.hull) return null
  return first.id
}

function turnStat(turn: number, playerId: string, events: GameEvent[], after: GameState): TurnStat {
  const player = after.players.find(p => p.id === playerId)!
  const shields = player.ship.subsystems.filter(s => s.type === 'shields')
  const check = events.find(e => e.type === 'heat_check' && e.playerId === playerId)
  const heat = check && check.type === 'heat_check' ? check : null
  return {
    turn,
    playerId,
    coasted: events.some(e => e.type === 'coasted' && e.playerId === playerId),
    burned: events.some(e => e.type === 'burned' && e.playerId === playerId),
    jumped: events.some(e => e.type === 'jumped' && e.playerId === playerId),
    scooped: events.some(e => e.type === 'coasted' && e.playerId === playerId && e.scooped),
    shotsFired: events.filter(e => e.type === 'weapon_fired' && e.attackerId === playerId).length,
    shieldCubes: shields.reduce((sum, s) => sum + s.allocatedEnergy, 0),
    upEnergy: player.ship.subsystems
      .filter(s => isPowerableType(s.type))
      .reduce((sum, s) => sum + s.allocatedEnergy, 0),
    heatAtCheck: heat ? heat.heat : 0,
    heatDamage: heat ? heat.damage : 0,
    fuel: player.ship.reactionMass,
    endedAtPlanet: isPlanet(player.ship.wellId),
    endedMoored: isMooredAt(after.stations, player.ship),
    lost: events.some(e => e.type === 'respawned' && e.playerId === playerId),
  }
}

export function formatFailure(f: InvalidTurn): string {
  const p = f.stateBefore.players.find(x => x.id === f.playerId)
  const ship = p?.ship
  const where = ship
    ? `${ship.wellId} R${ship.ring} S${ship.sector} ${ship.facing}, hull ${ship.hitPoints}, mass ${ship.reactionMass}`
    : '?'
  return [
    `Invalid turn by ${f.playerId} at T${f.turnNumber} (${where})`,
    `  errors: ${f.errors.join('; ')}`,
    `  actions: ${JSON.stringify(f.actions)}`,
  ].join('\n')
}
