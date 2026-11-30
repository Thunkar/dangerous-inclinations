/**
 * Movement. Turns the first step of a movement plan into an engine action
 * the current ship can actually perform, checked against the engine's
 * `legalMoves`. Anything that fails becomes a coast.
 */
import type { BurnIntensity, Facing, Position, ShipState } from '../../models/game.ts'
import type { SubsystemId } from '../../models/subsystems.ts'
import { getSubsystemConfig } from '../../models/subsystems.ts'
import {
  BURN_COSTS,
  WELL_TRANSFER_COSTS,
  calculateBurnMassCost,
  calculateJumpMassCost,
} from '../../models/rings.ts'
import { findJump, phasedJumpDestination } from '../../models/gravityWells.ts'
import { positionOf } from '../../game/geometry.ts'
import { legalMoves, phasingAllowed } from '../../game/movement.ts'
import { foldEngines, foldFuel } from '../../game/fold.ts'
import { crossingEngines, crossingExit, crossingFuel } from '../../game/wormhole.ts'
import { penroseGain } from '../../game/eventDeck.ts'
import type { EventCard } from '../../models/eventDeck.ts'
import type { MovementPreview } from '../../game/movement.ts'
import type { MovementPlan } from '../movementPlanner/index.ts'
import { getFirstAction } from '../movementPlanner/index.ts'
import type { BotStatus } from '../types.ts'

export interface MovementChoice {
  kind: 'coast' | 'burn' | 'jump' | 'fold' | 'cross'
  /**
   * Engine's projection input (a fold and a wormhole crossing are previewed
   * as a jump that lands where they name).
   */
  preview: MovementPreview
  /** Facing the ship must have when the movement executes; null = any. */
  requiredFacing: Facing | null
  /** Energy the engines need (0 for a coast). */
  engineEnergy: number
  /** Reaction mass the movement spends; negative when a Penrose window fills the tank. */
  massCost: number
  /** The plan counted on scooping during this coast. */
  wantsScoop: boolean
  burnIntensity?: BurnIntensity
  sectorAdjustment?: number
  destinationWellId?: string
  /**
   * A fold: where it puts the ship, the drive's energy and the energy it puts
   * on the engines, both heat at the check.
   */
  fold?: { to: Position; driveId: SubsystemId; energy: number; engines: number }
}

/** Heat the move itself puts on the track: the engines' cubes, and the drive's on a fold. */
export function moveHeat(movement: MovementChoice): number {
  return movement.engineEnergy + (movement.fold ? movement.fold.energy + movement.fold.engines : 0)
}

export function coastChoice(wantsScoop: boolean): MovementChoice {
  return {
    kind: 'coast',
    preview: { kind: 'coast' },
    requiredFacing: null,
    engineEnergy: 0,
    massCost: 0,
    wantsScoop,
  }
}

/**
 * A fold to `to` with the drive `driveId` (RULES §Movement, Fold): the
 * turn's whole move, with no drift and the facing kept.
 */
export function foldChoice(to: Position, driveId: SubsystemId, ship: ShipState): MovementChoice {
  return {
    kind: 'fold',
    preview: { kind: 'jump', jumpDestination: to },
    requiredFacing: null,
    engineEnergy: 0,
    massCost: foldFuel(ship),
    wantsScoop: false,
    fold: {
      to,
      driveId,
      energy: getSubsystemConfig('jump_drive').minEnergy,
      engines: foldEngines(),
    },
  }
}

/**
 * A wormhole crossing to `to` (RULES §Events): the turn's whole move, mouth to
 * mouth with no drift, made facing prograde as a jump is, for a jump's fuel
 * and the engines' cubes.
 */
export function crossChoice(to: Position, ship: ShipState): MovementChoice {
  return {
    kind: 'cross',
    preview: { kind: 'jump', jumpDestination: to },
    requiredFacing: 'prograde',
    engineEnergy: crossingEngines(),
    massCost: crossingFuel(ship),
    wantsScoop: false,
  }
}

/**
 * A burn as a movement choice: its fuel, or with a Penrose window in force
 * the fuel it gives (RULES §Events), as negative mass.
 */
export function burnChoice(
  ship: ShipState,
  intensity: BurnIntensity,
  facing: Facing,
  adjustment: number,
  now: EventCard | null
): MovementChoice {
  const gain = penroseGain(now, { ...ship, facing }, intensity, adjustment)
  return {
    kind: 'burn',
    preview: { kind: 'burn', burnIntensity: intensity, sectorAdjustment: adjustment },
    requiredFacing: facing,
    engineEnergy: BURN_COSTS[intensity].energy,
    massCost: gain === null ? calculateBurnMassCost(BURN_COSTS[intensity].mass, adjustment) : -gain,
    wantsScoop: false,
    burnIntensity: intensity,
    sectorAdjustment: adjustment,
  }
}

/**
 * The cheapest way off a station berth: a soft burn, outward if there is a
 * ring above and inward otherwise, rotating if the nose is the wrong way
 * round.
 *
 * A berth is as good a place to skim from as any (RULES §Coast), so a tank
 * that runs down in port is not a ship stranded there. What the berth cannot
 * do is dock again: this is the move that turns the next arrival back into a
 * visit.
 */
export function castOffChoice(ship: ShipState): MovementChoice | null {
  const burn = legalMoves(ship).burns.find(b => b.intensity === 'soft')
  if (!burn) return null
  return {
    kind: 'burn',
    preview: { kind: 'burn', burnIntensity: 'soft', sectorAdjustment: 0 },
    requiredFacing: burn.facing,
    engineEnergy: burn.engineEnergy,
    massCost: burn.fuel,
    wantsScoop: false,
    burnIntensity: 'soft',
    sectorAdjustment: 0,
  }
}

/** Whether the engine takes this burn from `ship` now, rotating to `facing` first if need be. */
function burnIsLegal(
  ship: ShipState,
  intensity: BurnIntensity,
  facing: Facing,
  adjustment: number,
  now: EventCard | null
): boolean {
  return legalMoves(ship, now).burns.some(
    b => b.intensity === intensity && b.facing === facing && phasingAllowed(b, adjustment)
  )
}

/** Whether the engine takes this jump from `ship` now. */
function jumpIsLegal(ship: ShipState, destinationWellId: string, adjustment = 0): boolean {
  return legalMoves(ship).jumps.some(
    j => j.destinationWellId === destinationWellId && phasingAllowed(j, adjustment)
  )
}

/**
 * The first step of `plan` as a movement the ship can perform now, or null
 * when the step is impossible (the caller then coasts and replans). `now` is
 * the event card in force, which a route may lean on (a Penrose burn), and
 * `wormholes` the wormholes open (a crossing).
 */
export function movementFromPlan(
  ship: ShipState,
  status: BotStatus,
  plan: MovementPlan,
  now: EventCard | null = null,
  wormholes: readonly EventCard[] = []
): MovementChoice | null {
  const first = getFirstAction(plan)
  if (!first) return null

  if (first.actionType === 'coast') {
    return coastChoice(first.massCost < 0 && !status.scoop.isBroken)
  }

  if (first.actionType === 'burn') {
    const intensity = first.burnIntensity ?? 'soft'
    const adjustment = first.sectorAdjustment
    const facing = first.targetFacing ?? ship.facing
    if (!burnIsLegal(ship, intensity, facing, adjustment, now)) return null
    return burnChoice(ship, intensity, facing, adjustment, now)
  }

  if (first.actionType === 'cross') {
    const to = crossingExit(wormholes, positionOf(ship))
    const engines = status.engines
    if (!to || engines.isBroken || engines.usedThisTurn || status.reactionMass < crossingFuel(ship))
      return null
    return crossChoice(to, ship)
  }

  const destination = first.destinationWellId!
  const adjustment = first.sectorAdjustment
  if (!jumpIsLegal(ship, destination, adjustment)) return null
  const jump = findJump(positionOf(ship), destination)!
  return {
    kind: 'jump',
    preview: { kind: 'jump', jumpDestination: phasedJumpDestination(jump, adjustment) },
    // A jump is a burn out of the well.
    requiredFacing: 'prograde',
    engineEnergy: WELL_TRANSFER_COSTS.energy,
    massCost: calculateJumpMassCost(adjustment, status.hasCompressor),
    wantsScoop: false,
    sectorAdjustment: adjustment,
    destinationWellId: destination,
  }
}
