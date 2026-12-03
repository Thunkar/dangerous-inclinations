/**
 * Weapon ranges. Targets are positions (public information), so the same code
 * serves the engine, the bots and the UI's range previews.
 *
 * Point blank: a target in the attacker's own ring and sector is in range of
 *   every weapon, whatever its arc.
 * Spinal (railgun): same ring, 1..sectorRange sectors ahead in facing direction
 *   ({@link inSpinalBox}, which the sensor array's scan shares).
 * Broadside (laser, rack, plasma, disruptor): within ±ringRange rings and ±sectorRange sectors.
 *   Side-restricted broadsides only fire toward the ring direction their side
 *   faces; same-ring shots need `canTargetSameRing`.
 * Turret (missiles): any ship in the launcher's well, any facing, any
 *   distance: a guided projectile has no firing box, its flight is its
 *   range (see `missileCanReach`, game/missiles.ts, for whether it will
 *   actually catch up).
 * Nothing fires across gravity wells.
 */
import type { Position, ShipState, Station } from '../models/game.ts'
import type { Subsystem, WeaponStats } from '../models/subsystems.ts'
import { getSubsystemConfig } from '../models/subsystems.ts'
import { forwardDistance, positionOf, sectorDistance } from './geometry.ts'
import { missileCanReach } from './missiles.ts'
import {
  getSideFiringDirection,
  getSubsystemSide,
  isOnBoard,
  isRingDirectionValid,
} from './ship.ts'
import { isMooredAt, isMooredMidTurn } from './stations.ts'
import { inBurst } from './eventDeck.ts'
import type { EventCard } from '../models/eventDeck.ts'

/**
 * A seat as the targeting rules read it: a `Player`, or the `PlayerView` a
 * bot, the seat CLI or the UI holds, whose public ship has the same position
 * and hull. A seat with no ship (not deployed, in a view) is not on the board.
 */
export interface Seat {
  hasDeployed: boolean
  recovering: boolean
  ship: Pick<ShipState, 'wellId' | 'ring' | 'sector' | 'hitPoints'> | null
}

/**
 * Whether anyone may touch this ship at all: on the board and not back from
 * Home this round (RULES §Destruction and Respawn). A seizure and an Escort
 * marker ask this, and then say for themselves why a berth refuses them.
 */
export function isTouchable(target: Seat): boolean {
  return isOnBoard(target) && !target.recovering
}

/**
 * Whether anyone may fire at or scan this ship, missiles included:
 * touchable, not moored and not in a Gamma-ray burst. A berth is safe both
 * ways (RULES §Stations), and so is a burst (RULES §Events): the referee,
 * the bots and the previews ask this of the target and {@link canFireFrom}
 * of the attacker. A moored ship may still scan others; one in a burst may
 * not ({@link canScanFrom}).
 */
export function canBeTargeted(target: Seat, stations: Station[], now: EventCard | null): boolean {
  if (!isTouchable(target)) return false
  const at = positionOf(target.ship!)
  return !isMooredAt(stations, at) && !inBurst(now, at)
}

/**
 * Whether the acting ship may fire from `at`, having begun its turn at
 * `start`: a moored ship fires at nobody (RULES §Stations, Moored), and during
 * its own actions a ship is moored only while it holds the berth it began the
 * turn on ({@link isMooredMidTurn}). One that arrives this turn still fires.
 * Nor does a ship fire out of a Gamma-ray burst (RULES §Events), read where it
 * is at the shot: it fires before a move into one and after a move out.
 */
export function canFireFrom(
  start: Position,
  at: Position,
  stations: Station[],
  now: EventCard | null
): boolean {
  return !isMooredMidTurn(stations, start, at) && !inBurst(now, at)
}

/** Whether a ship at `at` may scan: anywhere but in a Gamma-ray burst (RULES §Events). */
export function canScanFrom(at: Position, now: EventCard | null): boolean {
  return !inBurst(now, at)
}

export function isInWeaponRange(
  weapon: Subsystem,
  attacker: Pick<ShipState, 'wellId' | 'ring' | 'sector' | 'facing'>,
  target: Position
): boolean {
  const stats = getSubsystemConfig(weapon.type).weaponStats
  if (!stats) return false
  if (target.wellId !== attacker.wellId) return false
  return checkRange(stats, weapon, attacker, target)
}

/**
 * The spinal box: the attacker's own ring, 1..`sectorRange` sectors ahead in
 * the direction it faces, or its own sector (point blank). The railgun fires
 * into it and the sensor array scans into it (RULES §Scanning), so the two
 * cannot drift. Nothing reaches across gravity wells: an attacker that names
 * its well must share it with the target.
 */
export function inSpinalBox(
  attacker: Pick<ShipState, 'ring' | 'sector' | 'facing'> & { wellId?: Position['wellId'] },
  target: Position,
  sectorRange: number
): boolean {
  if (attacker.wellId !== undefined && attacker.wellId !== target.wellId) return false
  if (target.ring !== attacker.ring) return false
  if (sectorDistance(attacker.sector, target.sector) === 0) return true
  const ahead =
    attacker.facing === 'prograde'
      ? forwardDistance(attacker.sector, target.sector)
      : forwardDistance(target.sector, attacker.sector)
  return ahead > 0 && ahead <= sectorRange
}

function checkRange(
  stats: WeaponStats,
  weapon: Subsystem,
  attacker: Pick<ShipState, 'ring' | 'sector' | 'facing'>,
  target: Position
): boolean {
  const ringDist = Math.abs(target.ring - attacker.ring)
  const sectorDist = sectorDistance(attacker.sector, target.sector)
  // A boxed weapon always carries its box; a turret has none (fails closed).
  const ringRange = stats.ringRange ?? 0
  const sectorRange = stats.sectorRange ?? 0

  /**
   * Point blank. Two ships sharing a sector are on top of each other, and every
   * firing box excluded that: the railgun wants a target *ahead*, a broadside
   * wants a side to fire toward, and neither means anything at zero range. Only
   * a missile could reach a ship you were sitting on, which is not a rule
   * anyone would write down, and a Piracy card puts you there on purpose.
   */
  if (ringDist === 0 && sectorDist === 0) return true

  switch (stats.arc) {
    case 'spinal':
      return inSpinalBox(attacker, target, sectorRange)
    case 'broadside': {
      if (sectorDist > sectorRange) return false
      if (ringDist === 0) return stats.canTargetSameRing === true && sectorDist > 0
      if (ringDist > ringRange) return false
      if (stats.sideRestricted) {
        const side = getSubsystemSide(weapon)
        if (side) {
          const direction = getSideFiringDirection(side, attacker.facing)
          if (!isRingDirectionValid(attacker.ring, target.ring, direction)) return false
        }
      }
      return true
    }
    case 'turret':
      // Self-guided: the well is the only limit. Whether the projectile can
      // still catch a drifting target is the projectile's problem, not the
      // launcher's: a missile that never closes is simply wasted.
      return true
  }
}

/**
 * Whether the shot is worth taking, not merely legal.
 *
 * {@link isInWeaponRange} answers the rules question (the referee lets a
 * missile go at anyone in the well), and a launch at a ship no missile could
 * catch is a legal way to waste one. This answers the other question: would
 * anything actually arrive? Boxed weapons hit the moment they are in range;
 * a guided one has to run its target down, so it is asked
 * {@link missileCanReach}. Bots plan with this, and so does the board's range
 * preview; the engine still validates with the range rule alone.
 */
export function canEngage(
  weapon: Subsystem,
  attacker: Pick<ShipState, 'wellId' | 'ring' | 'sector' | 'facing'>,
  target: Position
): boolean {
  if (!isInWeaponRange(weapon, attacker, target)) return false
  const stats = getSubsystemConfig(weapon.type).weaponStats
  if (stats?.arc !== 'turret') return true
  return missileCanReach(attacker, target)
}
