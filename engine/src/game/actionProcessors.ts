/**
 * Action processing for one turn.
 *
 * Order: the tactical actions (power, rotate, one move, fire, scan, seize,
 * survey, salvage, mark) in the sequence the player chose. Each action is validated against the state as it
 * stands when its turn comes, then applied. A missile salvo flies as it is
 * launched, so its hits land before the actions after it, and a ship destroyed
 * by an action is settled right after it (destruction.ts): a salvage after the
 * kill finds the wreck. Any failure aborts the whole turn.
 */
import { settleTanks } from './tank.ts'
import type {
  GameState,
  PlayerAction,
  CoastAction,
  BurnAction,
  RotateAction,
  PowerAction,
  FireWeaponAction,
  WellTransferAction,
  FoldAction,
  CrossAction,
  TacticalAction,
  Player,
  EscortMarkAction,
  SeizeAction,
  SurveyAction,
  SalvageAction,
  Missile,
} from '../models/game.ts'
import { MOVE_ACTION_TYPES, isTacticalAction } from '../models/game.ts'
import { applyFold } from './fold.ts'
import { applyCrossing, crossingExit } from './wormhole.ts'
import { nowCard, openWormholeCards, penroseGain, shieldsDown } from './eventDeck.ts'
import type { EventDraft } from '../models/events.ts'
import { getSubsystemConfig, type WeaponType } from '../models/subsystems.ts'
import { BURN_COSTS, WELL_TRANSFER_COSTS, calculateJumpMassCost } from '../models/rings.ts'
import { findJump, phasedJumpDestination } from '../models/gravityWells.ts'
import { nextEntityId, rollD10 } from '../utils/rng.ts'
import { positionOf } from './geometry.ts'
import {
  applyOrbitalMovement,
  applyBurn,
  applyRotation,
  recoilRing,
  scoopYield,
} from './movement.ts'
import { resolveAttack } from './damage.ts'
import { createMissile, flyLaunchedMissiles } from './missiles.ts'
import { processScan } from './scan.ts'
import { isMooredMidTurn } from './stations.ts'
import { markCarrier } from './escort.ts'
import { seizeItem } from './piracy.ts'
import { takeSurveyData } from './survey.ts'
import { salvageWreck, wreckToSalvage } from './salvage.ts'
import { applyDestructions } from './destruction.ts'
import {
  findSubsystem,
  hasWorkingCompressor,
  isDestroyed,
  isOnBoard,
  requestedDraw,
  updateSubsystem,
  useSubsystem,
  workingCompressors,
} from './ship.ts'
import { refusalsFor, turnRefusals, type TurnContext } from './validators.ts'
import { refusalText } from './refusals.ts'
import { tableOf } from './table.ts'

interface ProcessResult {
  success: boolean
  state: GameState
  events: EventDraft[]
  errors?: string[]
}

type Step = { state: GameState; events: EventDraft[] }

/**
 * A shot, scan, seizure or Escort marker declared at a ship that was
 * destroyed earlier in the same turn is simply not taken (nobody fires at
 * debris, and its cargo went down with it). Targets that were never valid
 * still fail validation.
 */
function targetGone(state: GameState, targetId: string): boolean {
  const target = state.players.find(p => p.id === targetId)
  return !!target && target.hasDeployed && isDestroyed(target.ship)
}

function withPlayer(state: GameState, playerId: string, update: (p: Player) => Player): GameState {
  return { ...state, players: state.players.map(p => (p.id === playerId ? update(p) : p)) }
}

/**
 * @param turn where the acting ship began its turn (`state` is the start of
 *   the turn, loadout cleared): it is moored only while it holds that berth,
 *   so a coast holds it and a shot is refused only then (RULES §Stations, Moored).
 */
export function processActions(
  state: GameState,
  actions: PlayerAction[],
  turn: TurnContext
): ProcessResult {
  // The turn as a whole: sequenced, one move, one repair, one sale, one
  // survey, one wreck, each marker and each seizure named once.
  const refused = turnRefusals(
    tableOf(state, turn.start),
    state.players[state.activePlayerIndex],
    actions
  )
  if (refused.length > 0)
    return { success: false, state, events: [], errors: refused.map(r => refusalText(r)) }

  let current = state
  const events: EventDraft[] = []

  /** Validate an action against the state as it stands, then apply it. */
  const run = (action: TacticalAction, process: (s: GameState) => Step): string[] | null => {
    const actor = current.players.find(p => p.id === action.playerId)!
    const errors = refusalsFor(tableOf(current, turn.start), actor, action)
    if (errors.length > 0) return errors.map(r => refusalText(r))
    const step = process(current)
    current = step.state
    events.push(...step.events)
    // Fuel this action spent or took aboard: the ship's own first, then the tanks.
    current = {
      ...current,
      players: current.players.map(p => {
        if (p.id !== action.playerId) return p
        const settled = settleTanks(p.ship, p.id)
        events.push(...settled.events)
        return { ...p, ship: settled.ship }
      }),
    }
    // A ship this action destroyed is settled here, before the next action
    // (RULES §Destruction and Respawn): its wreck is on the board, its cargo
    // dropped and its Escort markers back in hand for everything after it.
    current = applyDestructions(current, step.events, events)
    return null
  }

  const tactical = actions
    .filter(isTacticalAction)
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))

  // Ships alive when the turn began: shots at one of these that dies mid-turn are skipped, not errors.
  const aliveAtStart = new Set(state.players.filter(isOnBoard).map(p => p.id))
  for (const a of tactical) {
    const target = targetOf(a)
    if (target && aliveAtStart.has(target.id) && targetGone(current, target.id)) {
      events.push({
        type: 'action_skipped',
        playerId: a.playerId,
        action: target.action,
        targetId: target.id,
        reason: 'target_destroyed',
      })
      continue
    }
    const err = run(a, stepFor(a, turn))
    if (err) return { success: false, state, events: [], errors: err }
  }

  // Orbital drift is not optional: a turn without a movement action coasts.
  if (!tactical.some(a => MOVE_ACTION_TYPES.has(a.type))) {
    const active = current.players[current.activePlayerIndex]
    const coast: CoastAction = {
      type: 'coast',
      playerId: active.id,
      sequence: tactical.length + 1,
      data: { activateScoop: false },
    }
    const err = run(coast, s => processCoast(s, coast, turn))
    if (err) return { success: false, state, events: [], errors: err }
  }

  return { success: true, state: current, events }
}

/**
 * The ship an action is aimed at, for the four that are not taken once it
 * dies mid-turn: a shot or a scan, a seizure (a destroyed ship drops what it
 * carried, RULES §Missions, Piracy) and an Escort marker (a destroyed carrier
 * is off the board, RULES §Missions, Escort).
 */
function targetOf(
  a: TacticalAction
): { id: string; action: 'fire_weapon' | 'scan' | 'seize' | 'escort_mark' } | null {
  switch (a.type) {
    case 'fire_weapon':
    case 'scan':
      return { id: a.data.targetPlayerId, action: a.type }
    case 'seize':
      return { id: a.data.victimId, action: a.type }
    case 'escort_mark':
      return { id: a.data.carrierId, action: a.type }
    default:
      return null
  }
}

/** What applying an action does to the state, by its type. */
function stepFor(a: TacticalAction, turn: TurnContext): (s: GameState) => Step {
  switch (a.type) {
    case 'power':
      return s => processPower(s, a)
    case 'rotate':
      return s => processRotation(s, a)
    case 'coast':
      return s => processCoast(s, a, turn)
    case 'burn':
      return s => processBurn(s, a)
    case 'well_transfer':
      return s => processWellTransfer(s, a)
    case 'fold':
      return s => processFold(s, a)
    case 'cross':
      return s => processCross(s, a)
    case 'fire_weapon':
      return s => processFireWeapon(s, a)
    case 'scan':
      return s => processScan(s, a)
    case 'seize':
      return s => processSeize(s, a)
    case 'escort_mark':
      return s => processEscortMark(s, a)
    case 'survey':
      return s => processSurvey(s, a)
    case 'salvage':
      return s => processSalvage(s, a)
  }
}

// ---------------------------------------------------------------------------
// Energy
// ---------------------------------------------------------------------------

/**
 * Put energy on a shield, a rack or a sensor. It works from here until its
 * owner's next turn and costs its cubes at this turn's check. Powering is not
 * using: the tile stays face-down, but it has done its one thing this turn, so
 * a rack powered now cannot also fire and a sensor cannot also scan. A sensor
 * widens the critical range of the shots sequenced after it, not before.
 */
function processPower(state: GameState, action: PowerAction): Step {
  const events: EventDraft[] = []
  const next = withPlayer(state, action.playerId, p => {
    const sub = findSubsystem(p.ship, action.data.subsystemId)!
    const amount = requestedDraw(sub.type, action.data.amount)
    const ship = updateSubsystem(p.ship, sub.id, {
      allocatedEnergy: amount,
      usedThisTurn: true,
    })
    events.push({
      type: 'subsystem_powered',
      playerId: action.playerId,
      subsystemId: sub.id,
      ...(sub.isRevealed ? { subsystemType: sub.type } : {}),
      amount,
    })
    return { ...p, ship }
  })
  return { state: next, events }
}

// ---------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------

function processRotation(state: GameState, action: RotateAction): Step {
  const events: EventDraft[] = []
  let heat = 0
  const next = withPlayer(state, action.playerId, p => {
    const used = useSubsystem(applyRotation(p.ship, action.data.targetFacing), p.id, 'rotation')
    heat = used.heat
    events.push(...used.events)
    return { ...p, ship: used.ship }
  })
  events.push({
    type: 'rotated',
    playerId: action.playerId,
    facing: action.data.targetFacing,
    heat,
  })
  return { state: next, events }
}

function processCoast(state: GameState, action: CoastAction, turn: TurnContext): Step {
  const events: EventDraft[] = []
  let massScooped = 0
  let heat = 0
  // A ship docked at a station is moored: it holds its berth and rides the
  // station at the end of the round instead of drifting now (RULES §Stations,
  // Moored). Only a berth held since the turn began: a ship the turn has put
  // on a station's sector (a railgun's recoil) is not docked, and drifts off.
  const moored = isMooredMidTurn(
    state.stations,
    turn.start,
    state.players.find(p => p.id === action.playerId)!.ship
  )
  const next = withPlayer(state, action.playerId, p => {
    let ship = applyOrbitalMovement(p.ship, moored)
    if (action.data.activateScoop) {
      const used = useSubsystem(ship, p.id, 'scoop')
      ship = used.ship
      heat = used.heat
      events.push(...used.events)
      // A berth holds now: its scoop pays when the station moves (`advanceStations`).
      if (!moored) {
        massScooped = scoopYield(ship, ship.reactionMass)
        ship = { ...ship, reactionMass: ship.reactionMass + massScooped }
      }
    }
    return { ...p, ship }
  })
  const to = positionOf(next.players.find(p => p.id === action.playerId)!.ship)
  events.push({
    type: 'coasted',
    playerId: action.playerId,
    to,
    scooped: action.data.activateScoop,
    heat,
    ...(moored ? { moored: true } : {}),
  })
  if (action.data.activateScoop && !moored) {
    events.push({ type: 'fuel_scooped', playerId: action.playerId, amount: massScooped })
  }
  return { state: next, events }
}

function processBurn(state: GameState, action: BurnAction): Step {
  const events: EventDraft[] = []
  const before = positionOf(state.players.find(p => p.id === action.playerId)!.ship)
  let massSpent = 0
  let heat = 0
  // A Penrose window gives the burn's fuel instead of taking it (RULES §Events).
  let gained: number | null = null
  const next = withPlayer(state, action.playerId, p => {
    const drifted = applyOrbitalMovement(p.ship)
    const burned = applyBurn(drifted, action.data.burnIntensity, action.data.sectorAdjustment)
    massSpent = burned.massSpent
    gained = penroseGain(
      nowCard(state),
      p.ship,
      action.data.burnIntensity,
      action.data.sectorAdjustment
    )
    const fueled =
      gained === null ? burned.ship : { ...burned.ship, reactionMass: p.ship.reactionMass + gained }
    if (gained !== null) massSpent = 0
    const used = useSubsystem(
      fueled,
      p.id,
      'engines',
      'fired',
      BURN_COSTS[action.data.burnIntensity].energy
    )
    heat = used.heat
    events.push(...used.events)
    return { ...p, ship: used.ship }
  })
  const to = positionOf(next.players.find(p => p.id === action.playerId)!.ship)
  events.push({
    type: 'burned',
    playerId: action.playerId,
    intensity: action.data.burnIntensity,
    from: before,
    to,
    massSpent,
    heat,
  })
  if (gained !== null)
    events.push({ type: 'penrose_fuel', playerId: action.playerId, amount: gained })
  return { state: next, events }
}

function processWellTransfer(state: GameState, action: WellTransferAction): Step {
  const events: EventDraft[] = []
  const player = state.players.find(p => p.id === action.playerId)!
  const from = positionOf(player.ship)
  const jump = findJump(from, action.data.destinationWellId)!
  const sectorAdjustment = action.data.sectorAdjustment
  // Validated above: the phased landing is inside the arrival arc.
  const destination = phasedJumpDestination(jump, sectorAdjustment)!
  let heat = 0
  const compressed = hasWorkingCompressor(player.ship)
  // A compressor cuts the lane's own fuel to COMPRESSED_JUMP_MASS; the
  // phasing is paid either way.
  const massSpent = calculateJumpMassCost(sectorAdjustment, compressed)

  const next = withPlayer(state, action.playerId, p => {
    let ship = { ...p.ship, ...destination, reactionMass: p.ship.reactionMass - massSpent }
    const used = useSubsystem(ship, p.id, 'engines', 'fired', WELL_TRANSFER_COSTS.energy)
    ship = used.ship
    heat = used.heat
    events.push(...used.events)
    if (compressed) {
      // The compressor takes no cubes, so it adds no heat; it flips face-up
      // the first time it pays for a lane.
      for (const compressor of workingCompressors(ship)) {
        const r = useSubsystem(ship, p.id, compressor.id, 'compressed_jump')
        ship = r.ship
        heat += r.heat
        events.push(...r.events)
      }
    }
    return { ...p, ship }
  })
  events.push({
    type: 'jumped',
    playerId: action.playerId,
    from,
    to: destination,
    sectorAdjustment,
    massSpent,
    compressed,
    heat,
  })
  return { state: next, events }
}

/** A fold (validated): the ship is put down where it names, for the drive's energy and the fold's fuel. */
function processFold(state: GameState, action: FoldAction): Step {
  const events: EventDraft[] = []
  const to = { wellId: action.data.wellId, ring: action.data.ring, sector: action.data.sector }
  let folded: ReturnType<typeof applyFold> | null = null
  const next = withPlayer(state, action.playerId, p => {
    folded = applyFold(p.ship, p.id, to)
    return { ...p, ship: folded.ship }
  })
  const done = folded!
  events.push({
    type: 'folded',
    playerId: action.playerId,
    subsystemId: done.driveId,
    from: done.from,
    to,
    massSpent: done.massSpent,
    heat: done.heat,
    engineHeat: done.engineHeat,
  })
  events.push(...done.events)
  return { state: next, events }
}

/** A wormhole crossing (validated): mouth to mouth, for its fuel and the engines' cubes. */
function processCross(state: GameState, action: CrossAction): Step {
  const events: EventDraft[] = []
  const player = state.players.find(p => p.id === action.playerId)!
  // Validated: the ship is on a mouth of an open wormhole.
  const to = crossingExit(openWormholeCards(state), positionOf(player.ship))!
  const crossed = applyCrossing(player.ship, player.id, to)
  const next = withPlayer(state, action.playerId, p => ({ ...p, ship: crossed.ship }))
  events.push({
    type: 'crossed',
    playerId: action.playerId,
    from: crossed.from,
    to,
    massSpent: crossed.massSpent,
    heat: crossed.heat,
  })
  events.push(...crossed.events)
  return { state: next, events }
}

// ---------------------------------------------------------------------------
// Piracy
// ---------------------------------------------------------------------------

/** Take the named item (validated): no tile is used, so no energy goes anywhere. */
function processSeize(state: GameState, action: SeizeAction): Step {
  const { state: next, event } = seizeItem(
    state,
    action.playerId,
    action.data.victimId,
    action.data.cargoId
  )
  return { state: next, events: [event] }
}

// ---------------------------------------------------------------------------
// Survey, Salvage, Escort
// ---------------------------------------------------------------------------

/** Take the dive's data (validated): no tile is used. */
function processSurvey(state: GameState, action: SurveyAction): Step {
  const { state: next, event } = takeSurveyData(state, action.playerId)
  return { state: next, events: [event] }
}

/**
 * Take the wreck's black box (validated): no tile is used. A salvage that
 * names no wreck takes the first one in the ship's sector at this point, and
 * finding none (the shot before it did not kill) is simply not taken.
 */
function processSalvage(state: GameState, action: SalvageAction): Step {
  const wreck = wreckToSalvage(state, action.playerId, action.data.wreckId)
  if (!wreck)
    return {
      state,
      events: [
        {
          type: 'action_skipped',
          playerId: action.playerId,
          action: 'salvage',
          reason: 'no_wreck',
        },
      ],
    }
  const { state: next, event } = salvageWreck(state, action.playerId, wreck.id)
  return { state: next, events: [event] }
}

/** Put the first marker in hand on the carrier (validated): no tile is used. */
function processEscortMark(state: GameState, action: EscortMarkAction): Step {
  const { state: next, event } = markCarrier(state, action.playerId, action.data.carrierId)
  return { state: next, events: [event] }
}

// ---------------------------------------------------------------------------
// Weapons
// ---------------------------------------------------------------------------

function processFireWeapon(state: GameState, action: FireWeaponAction): Step {
  const events: EventDraft[] = []
  const players = [...state.players]
  const attackerIndex = players.findIndex(p => p.id === action.playerId)
  const targetIndex = players.findIndex(p => p.id === action.data.targetPlayerId)
  let attacker = players[attackerIndex]
  const weapon = findSubsystem(attacker.ship, action.data.subsystemId)!
  const config = getSubsystemConfig(weapon.type)
  // Validated: the subsystem is a weapon.
  const weaponType = weapon.type as WeaponType

  // A missiles tile may empty as much of its magazine as it likes at one ship
  // in one action, and that is one use of the tile: its cubes are charged once
  // however big the salvo, because the magazine is what limits missiles.
  const salvo = weaponType === 'missiles' ? Math.max(1, Math.trunc(action.data.count ?? 1)) : 1
  const used = useSubsystem(attacker.ship, attacker.id, weapon.id, 'fired')
  attacker = { ...attacker, ship: used.ship }
  events.push({
    type: 'weapon_fired',
    attackerId: attacker.id,
    targetId: action.data.targetPlayerId,
    subsystemId: weapon.id,
    weaponType,
    heat: used.heat,
    ...(weaponType === 'missiles' ? { count: salvo } : {}),
  })
  events.push(...used.events)

  let working: GameState = { ...state, players }

  if (weaponType === 'missiles') {
    const launched: Missile[] = []
    for (let i = 0; i < salvo; i++) {
      // Each round of the salvo draws the next entity id, so each gets its own token.
      const [id, counted] = nextEntityId(working, `missile-${attacker.id}`)
      working = counted
      launched.push(
        createMissile(id, attacker, action.data.targetPlayerId, action.data.criticalTarget)
      )
    }
    attacker = {
      ...attacker,
      // Validated: the magazine holds the salvo.
      ship: updateSubsystem(attacker.ship, weapon.id, s => ({ ammo: s.ammo! - salvo })),
    }
    players[attackerIndex] = attacker
    working = { ...working, players }
    for (const missile of launched) {
      events.push({
        type: 'missile_launched',
        ownerId: attacker.id,
        missileId: missile.id,
        targetId: action.data.targetPlayerId,
        at: positionOf(attacker.ship),
        criticalTarget: action.data.criticalTarget,
      })
    }
    // The salvo flies now, at its place in the turn (RULES §Weapons,
    // Missiles): a hit lands before the actions sequenced after it, and
    // rolls with the critical range the sensor gives the attacker as it
    // stands. A kill is settled as soon as this action is (processActions).
    const flight = flyLaunchedMissiles(working, launched)
    working = flight.state
    events.push(...flight.events)
  } else {
    players[attackerIndex] = attacker
    const target = players[targetIndex]
    const [roll, rolled] = rollD10(working)
    working = rolled
    const stats = config.weaponStats!
    const stormed = shieldsDown(nowCard(working), target.ship)
    const outcome = resolveAttack(
      target.ship,
      target.id,
      stats.damage,
      action.data.criticalTarget,
      roll,
      attacker.ship,
      attacker.id,
      {
        ignoresShields: stats.ignoresShields === true,
        shieldPointsPerEnergy: stats.shieldPointsPerEnergy,
        disrupts: stats.disrupts === true,
        shieldsDown: stormed,
      }
    )
    players[targetIndex] = { ...target, ship: outcome.ship }
    events.push({
      type: 'attack_resolved',
      attackerId: attacker.id,
      targetId: target.id,
      weaponType,
      roll,
      result: outcome.hitResult.result,
      damage: outcome.hitResult.damage,
      toHull: outcome.hitResult.damageToHull,
      absorbed: outcome.hitResult.absorbed,
      targetHullAfter: outcome.ship.hitPoints,
      ...(outcome.hitResult.blocked ? { blocked: true as const } : {}),
      ...(stormed ? { stormed: true as const } : {}),
    })
    events.push(...outcome.events)
    if (isDestroyed(outcome.ship) && !isDestroyed(target.ship)) {
      events.push({
        type: 'ship_destroyed',
        victimId: target.id,
        killerId: attacker.id,
        cause: 'weapon',
      })
    }
    working = { ...working, players }
  }

  // Recoil. The attacker is read back off the board: a salvo's flight may have changed it.
  if (config.weaponStats?.hasRecoil) {
    attacker = working.players[attackerIndex]
    if (action.data.compensateRecoil) {
      const compensated = useSubsystem(
        attacker.ship,
        attacker.id,
        'engines',
        'fired',
        BURN_COSTS.soft.energy
      )
      const ship = {
        ...compensated.ship,
        reactionMass: compensated.ship.reactionMass - BURN_COSTS.soft.mass,
      }
      attacker = { ...attacker, ship }
      events.push(...compensated.events)
      events.push({
        type: 'recoil',
        playerId: attacker.id,
        compensated: true,
        massSpent: BURN_COSTS.soft.mass,
        heat: compensated.heat,
      })
    } else {
      // Validated: the push stays on the rings.
      const ring = recoilRing(attacker.ship) ?? attacker.ship.ring
      attacker = { ...attacker, ship: { ...attacker.ship, ring } }
      events.push({
        type: 'recoil',
        playerId: attacker.id,
        compensated: false,
        to: positionOf(attacker.ship),
        massSpent: 0,
        heat: 0,
      })
    }
    const after = [...working.players]
    after[attackerIndex] = attacker
    working = { ...working, players: after }
  }

  return { state: working, events }
}
