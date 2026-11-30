import type { GravityWellId, Facing, BurnIntensity } from '../../models/game.ts'
import { MAX_REACTION_MASS } from '../../models/game.ts'
import type { EventCard } from '../../models/eventDeck.ts'

/**
 * Position within an orbital system (well, ring, sector).
 */
export interface OrbitalPosition {
  wellId: GravityWellId
  ring: number
  sector: number
}

/**
 * Position with facing direction (needed for burn calculations).
 */
export interface OrientedPosition extends OrbitalPosition {
  facing: Facing
}

/**
 * Types of movement actions in a plan. A `cross` is a wormhole crossing
 * (RULES §Events), offered only to a route planned with the event cards in
 * force ({@link PlannerAvoid.events}).
 */
export type MovementActionType =
  | 'coast'
  | 'burn_prograde'
  | 'burn_retrograde'
  | 'well_transfer'
  | 'cross'

/**
 * A single step in a movement plan.
 */
export interface MovementStep {
  /** Where the step starts, facing the way its move is made (see {@link orientSteps}). */
  from: OrientedPosition
  to: OrbitalPosition
  actionType: MovementActionType
  burnIntensity?: BurnIntensity
  sectorAdjustment: number
  /** The ship turns before this step: the facing it is made in is not the one it had. */
  requiresRotation: boolean
  /** Mass spent on this step. Negative means mass recovered by the scoop. */
  massCost: number
}

/**
 * The facing each step of a route is made in, carried from the ship's own:
 * a burn faces its way (prograde outward, retrograde inward), a jump faces
 * prograde (it is a burn out of the well), and a coast keeps the facing. A
 * step whose facing is not the one the step before left needs the turn's
 * rotation first. The searches cost no rotation and seed either facing, so
 * the facings they carry are theirs; this sets the ship's, in place.
 */
export function orientSteps(steps: MovementStep[], facing: Facing): void {
  let current = facing
  for (const step of steps) {
    const made: Facing =
      step.actionType === 'burn_prograde' || step.actionType === 'well_transfer'
        ? 'prograde'
        : step.actionType === 'burn_retrograde'
          ? 'retrograde'
          : current
    step.from = { ...step.from, facing: made }
    step.requiresRotation = made !== current
    current = made
  }
}

/**
 * Complete movement plan from origin to destination.
 */
export interface MovementPlan {
  origin: OrientedPosition
  destination: OrbitalPosition
  steps: MovementStep[]
  totalMassCost: number
  totalTurns: number
  crossesWells: boolean
  mode: PlannerMode
  /** Human-readable label for UI display (e.g., "Fastest", "Economical", "Balanced") */
  label?: string
}

/**
 * Collection of alternative routes to a destination.
 */
export interface MovementAlternatives {
  destination: OrbitalPosition
  /** All unique route alternatives, sorted by preference */
  alternatives: MovementPlan[]
}

/**
 * Planner optimization mode
 * - fastest: minimize number of turns
 * - economical: minimize fuel (mass) usage
 */
export type PlannerMode = 'fastest' | 'economical'

/**
 * Options for the movement planner.
 */
export interface PlannerOptions {
  mode: PlannerMode
  maxTurns: number
  /** Reaction mass the ship may spend. */
  availableMass: number
  allowWellTransfers: boolean
  /** Coasting recovers mass equal to the ring's velocity. */
  hasFuelScoop: boolean
  /** Maximum fuel the ship can hold (caps scoop recovery). */
  maxFuelCapacity: number
  /** A working fuel compressor cheapens a jump's own fuel (never its phasing). */
  hasFuelCompressor: boolean
  /**
   * Fuel that must be aboard on arrival, however low the tank runs on the way
   * (a Tanker has to arrive holding the fuel it pumps in). Only the
   * forward search ({@link planMovementToTarget}) reads it: it is the one that
   * knows the fuel at every step. A reserve the route may never touch is
   * `availableMass` and `maxFuelCapacity` shrunk instead.
   */
  arrivalMass?: number
  /**
   * Places a turn of the route may end on only if it is the arrival: a
   * station's docking reach, where the ship would dock on the way. Only the
   * forward search ({@link planMovementToTarget}) reads it.
   */
  avoid?: PlannerAvoid
}

/**
 * The table a route runs through (see {@link PlannerOptions.avoid}): the
 * places its turns may not end on short of its arrival, and the event cards
 * in force while it runs, which open moves of their own.
 */
export interface PlannerAvoid {
  /** Whether a turn ending at `pos` on planner turn `turn` (1 or more) is inside. */
  covers(pos: OrbitalPosition, turn: number): boolean
  /** Turns after which `covers` repeats, as a target's `period` does. */
  period: number
  /** The event cards in force on the route's first two turns, when the table plays the deck. */
  events?: PlannerEvents
}

/**
 * The event deck's two face-up slots as a route reads them (RULES §Events):
 * Now is in force for the route's first turn and Coming for its second; after
 * that the deck is face down. A Penrose window opens a burn that fills the
 * tank instead of emptying it, on the turn its card is in force. An open
 * wormhole offers a crossing on every turn it stays open.
 */
export interface PlannerEvents {
  now: EventCard | null
  coming: EventCard | null
  /** The wormholes open on the route's first turn. */
  open: readonly EventCard[]
  /** The wormholes open from its second turn on, once Coming has reached Now. */
  openLater: readonly EventCard[]
  /** The first turn is a quiet one (coast, burn or rotate only): no crossing on it. */
  quietNow?: boolean
}

export const DEFAULT_PLANNER_OPTIONS: PlannerOptions = {
  mode: 'fastest',
  maxTurns: 20,
  availableMass: MAX_REACTION_MASS,
  allowWellTransfers: true,
  hasFuelScoop: false,
  maxFuelCapacity: MAX_REACTION_MASS,
  hasFuelCompressor: false,
}

/**
 * Internal search node for the reverse BFS.
 */
export interface SearchNode {
  position: OrientedPosition
  turns: number
  massCost: number
  /** The action that led TO this node (from its predecessor in time, which is its successor in the search) */
  action: MovementActionType | null
  burnIntensity: BurnIntensity | null
  sectorAdjustment: number
  /** Reference to the node we came FROM in the search (which is the NEXT step in the actual path) */
  nextInPath: SearchNode | null
}

/**
 * Information about a predecessor position (one that can reach target in one turn).
 */
export interface PredecessorInfo {
  position: OrientedPosition
  actionType: MovementActionType
  burnIntensity?: BurnIntensity
  sectorAdjustment: number
  massCost: number
  requiresRotation: boolean
}

/**
 * Key for position lookup in visited maps.
 */
export function positionKey(pos: OrientedPosition): string {
  return `${pos.wellId}:${pos.ring}:${pos.sector}:${pos.facing}`
}

/**
 * Bit-packed integer encoding of an oriented position. Used by hot-path
 * planner code that visits many positions per call: a `Map<number, …>`
 * keyed on this integer is materially faster than a `Map<string, …>`
 * keyed on {@link positionKey}, because it avoids allocating a string per
 * lookup.
 *
 * Encoding (bits, low → high):
 *
 *   bit  0     facing            (1 bit)   0 = prograde, 1 = retrograde
 *   bits 1-5   sector            (5 bits)  0-23 (range 0-31)
 *   bits 6-8   ring              (3 bits)  1-5 (range 0-7)
 *   bits 9-12  wellIndex         (4 bits)  one slot per gravity well
 */
const wellIndexCache: Record<string, number> = Object.create(null)
let wellIndexCount = 0
function wellIdToIndex(wellId: string): number {
  const cached = wellIndexCache[wellId]
  if (cached !== undefined) return cached
  if (wellIndexCount >= 16) {
    throw new Error(`positionKeyInt: wellId budget (16) exceeded by ${wellId}`)
  }
  const idx = wellIndexCount++
  wellIndexCache[wellId] = idx
  return idx
}

export function positionKeyInt(pos: OrientedPosition): number {
  const facing = pos.facing === 'retrograde' ? 1 : 0
  return facing | (pos.sector << 1) | (pos.ring << 6) | (wellIdToIndex(pos.wellId) << 9)
}
