import type { GameState, PlayerAction } from '../models/game.ts'
import type { GameEvent } from '../models/events.ts'

/**
 * Bumped whenever the recording schema changes incompatibly.
 * v2: events replace log strings; states carry no log; new action shapes.
 * v3: `power` replaces `set_standing_power`; energy stays on a tile until its owner's next turn.
 * v4: a visit does one job: the `dock_job` action, and `docked` carries the job done.
 * v5: a shuffled secondary pile with Escort and Salvage; the state carries `wrecks`,
 *     and an Escort marker is placed by choice with the `escort_mark` action.
 * v6: `fuel_sold` is `fuel_pumped`; a destroyed ship's missiles are removed.
 * v7: `Player.points` and `mission_completed.points`; Survey has no station and
 *     Intercept and Survey no taken flag (the data aboard says it); tiles carry
 *     no `isPowered`; missiles no `turnFired`; `heat_damage` is folded into
 *     `heat_check`; the radiator's reveal reason is `shed_heat` (`dissipating` since v23);
 *     `missile_intercepted` has no heat and a missile's `attack_resolved` names
 *     it; a kill removes loot instead of leaving it un-picked.
 * v8: one sale per station and no hold limit: `Player.soldAt`, `dock_job`
 *     became `dock_sale` naming the item sold, `docked.job` became
 *     `docked.sold`, the `seize` action, `PlayerView.hold`, and cargo ids are
 *     opaque `item-<n>` tokens.
 * v9: a visit does one thing: `dock_sale` may name `"load"`, crates load only
 *     on a visit that loads, and Tanker hands in 5 fuel.
 * v10: a jump needs prograde facing, and a railgun's recoil pushes the ship
 *     against its facing.
 * v11: absorbing makes no heat; `attack_resolved.toHeat` is `absorbed`.
 * v12: Escort is spent (`isSpent`, `escort_spent`) on the carrier's death,
 *     released (`escort_released`) on the escort's, and pays only with the
 *     escort in the well; `PlayerView.spentMissions`.
 * v13: Escort marks on the same ring, and is never spent: the marker comes
 *     back if either ship is destroyed (`escort_released.cause`); no
 *     `isSpent`, `escort_spent` or `PlayerView.spentMissions`.
 * v14: shields take 1 or 2 cubes at a point a cube (plasma two), and every
 *     point absorbed is heat on the owner's track.
 * v15: a ballistic rack that rolls at missiles puts INTERCEPT_HEAT on its
 *     owner's track, once a player-turn.
 * v16: a ship is moored from docking until it leaves the sector, so it fires
 *     after arriving and a recoil onto a station moors nothing; `rotated`
 *     carries `heat`.
 * v17: the heat check comes before docking, and a ship its check destroys
 *     on a station does not dock.
 * v18: a missile flies its launch flight, and attacks, as it is launched.
 * v19: `seize` is a tactical action with a sequence, taken at its place in
 *     the turn; `action_skipped.action` may be `seize`.
 * v20: `survey`, `salvage` and `escort_mark` are tactical actions with a
 *     sequence, taken at their place in the turn, not at its end.
 * v21: a destruction is settled the moment it happens, mid-sequence; a
 *     `salvage` may name no wreck, and `action_skipped` may be a `salvage`.
 * v22: a shield's absorbing cubes are spent for the player-turn only and stay
 *     on it; `rollsThisTurn` is `spentThisTurn`, a shield's spent cubes too.
 * v23: a missile flies before or after its ride; `heat_check` reports `dissipated`
 *     (what the check took off the track) for `dissipation`; the radiator's
 *     reveal reason is `dissipating`; `missile_intercepted` names `rackId` and its `heat`;
 *     `scanned` names `sensorId`.
 * v24: a moored ship's scoop pays when the stations move, not on its coast;
 *     `fuel_scooped` follows `stations_moved`, and not for a ship that docked
 *     that round (`Player.dockedThisRound`).
 * v25: a station spans its sector and DOCKING_REACH either side: a ship
 *     arriving on any of them docks there, is moored there and rides the
 *     station from that sector.
 * v26: the round event deck: `GameState.events`, `eventDeck` and
 *     `eventRngState`, the `cross` action, the `event_drawn`, `event_now`,
 *     `event_deck_reshuffled`, `hazard_hit`, `crossed`, `penrose_fuel` and
 *     `derelict_appeared` events, and `ship_destroyed.cause` may be `hazard`.
 * v27: Wormholes stay open until a Collapse (`GameState.openWormholes`, the
 *     `wormholes_collapsed` event); no Gravitational lens (`scanned.lensed`
 *     is gone); a crossing faces prograde and costs a jump's fuel.
 * v28: the fuel tank: `fuel_tank` subsystems carry `Subsystem.fuel`, a
 *     ship's `reactionMass` is its own fuel and its tanks' together, and
 *     `subsystem_revealed.reason` may be `tank_drawn`.
 */
export const RECORDING_SCHEMA_VERSION = 28

/**
 * Why a recording cannot be replayed, or null when it can. A recording made
 * under other rules is refused, never migrated: its states and actions mean
 * what the engine meant when it was written.
 */
export function staleRecordingReason(recording: { schemaVersion?: unknown }): string | null {
  if (recording.schemaVersion === RECORDING_SCHEMA_VERSION) return null
  const version =
    recording.schemaVersion === undefined
      ? 'no schema version'
      : `schema v${String(recording.schemaVersion)}`
  return `This recording predates the current rules (${version}, the rules are at v${RECORDING_SCHEMA_VERSION}) and cannot be replayed`
}

/**
 * One turn. `actions` is the source of truth for replay; the snapshot is a
 * cache for O(1) scrubbing and must equal re-executing the actions on the
 * previous snapshot.
 */
export interface RecordedTurn {
  turnNumber: number
  playerId: string
  actions: PlayerAction[]
  resultingStateSnapshot: GameState
  events: GameEvent[]
}

export interface RecordingMetadata {
  source: 'sim' | 'live'
  playerKinds: Array<{ playerId: string; kind: 'human' | 'bot' }>
  label?: string
  turnCount: number
  winnerId?: string
  endReason: 'victory' | 'max_turns' | 'invalid_turn' | 'tiebreak'
}

/**
 * A complete game: initial (post-deployment) state, every turn, final state.
 * Recordings hold full authoritative state and are private until a game ends.
 */
export interface GameRecording {
  schemaVersion: typeof RECORDING_SCHEMA_VERSION
  recordingId: string
  createdAt: string
  seed: number
  initialState: GameState
  turns: RecordedTurn[]
  finalState?: GameState
  metadata: RecordingMetadata
}
