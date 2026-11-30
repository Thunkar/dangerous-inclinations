/**
 * Weapon damage resolution (d10).
 *
 * 1 = miss, 2-9 = hit, 10 = critical. A powered sensor array on the attacker
 * makes 8-10 critical (`lowestCriticalFace`).
 *
 * Shields absorb SHIELD_POINTS_PER_ENERGY points of damage a cube (or the
 * weapon's own `shieldPointsPerEnergy`); the cubes that absorb are spent for
 * the rest of the player-turn and stop nothing more until play passes, and
 * every point absorbed is a point of heat on its owner's track, paid at their
 * next check. A
 * critical breaks the slot the attacker named whether or not the shot reached
 * the hull.
 *
 * A disruptor deals no damage: a hit breaks the named slot unless the target
 * has a shield with cubes still ready this turn, which blocks it whole, and a
 * critical breaks it through shields, as every critical does.
 */
import type { ShipState } from '../models/game.ts'
import { BASE_CRITICAL_FACE } from '../models/game.ts'
import { SHIELD_POINTS_PER_ENERGY, shieldCubesReady } from '../models/subsystems.ts'
import type { Subsystem, SubsystemId } from '../models/subsystems.ts'
import type { EventDraft } from '../models/events.ts'
import type { HitRollResult, WeaponHitResult } from '../models/weapons.ts'
import {
  addHeat,
  breakSubsystem,
  lowestCriticalFace,
  revealSubsystem,
  updateSubsystem,
} from './ship.ts'

/** What a d10 face does: 1 misses, `criticalFace` and above is a critical, the rest hit. */
export function rollToResult(
  roll: number,
  criticalFace: number = BASE_CRITICAL_FACE
): HitRollResult {
  if (roll <= 1) return 'miss'
  return roll >= criticalFace ? 'critical' : 'hit'
}

interface AttackOutcome {
  ship: ShipState
  hitResult: WeaponHitResult
  events: EventDraft[]
}

/** How a weapon meets shields; read off its `WeaponStats`. */
export interface AttackOptions {
  /** Laser fire: shields are electromagnetic and do not stop it. */
  ignoresShields?: boolean
  /** Points a shield cube absorbs; omitted is SHIELD_POINTS_PER_ENERGY. */
  shieldPointsPerEnergy?: number
  /** Disruptor: no damage, a hit breaks the named slot unless a shield is up. */
  disrupts?: boolean
  /**
   * A Magnetic storm is in force in the target's well (RULES §Events): its
   * shields absorb nothing and stop no disruptor.
   */
  shieldsDown?: boolean
}

/**
 * Resolve one attack against `target`.
 * @param targetPlayerId owner of the target ship (for events)
 * @param roll d10 result, already rolled against the game's RNG
 */
export function resolveAttack(
  target: ShipState,
  targetPlayerId: string,
  damage: number,
  criticalTarget: SubsystemId,
  roll: number,
  attacker: ShipState,
  attackerPlayerId?: string,
  options: AttackOptions = {}
): AttackOutcome {
  const { ignoresShields = false, disrupts = false, shieldsDown = false } = options
  const perCube = options.shieldPointsPerEnergy ?? SHIELD_POINTS_PER_ENERGY
  const result = rollToResult(roll, lowestCriticalFace(attacker.subsystems))

  if (result === 'miss') {
    return {
      ship: target,
      events: [],
      hitResult: {
        roll,
        result,
        damage: 0,
        damageToHull: 0,
        absorbed: 0,
      },
    }
  }

  const events: EventDraft[] = []
  let ship = target

  if (disrupts)
    return disrupt(
      ship,
      targetPlayerId,
      criticalTarget,
      roll,
      result,
      attackerPlayerId,
      shieldsDown
    )

  // Shields absorb first, tile by tile in slot order, except laser damage,
  // which goes straight to the hull.
  const soaked = soakHit(ship, targetPlayerId, damage, perCube, ignoresShields || shieldsDown)
  ship = soaked.ship
  events.push(...soaked.events)
  const { absorbed, toHull } = soaked

  // A critical breaks the slot it named whether or not the shot reached the
  // hull. It used to need `toHull > 0`, which meant shields that held ate the
  // critical aimed at it: the fattest, most public slot on the loadout was also
  // the one best protected from being named. A shield that absorbed keeps its
  // cubes on, so breaking it dumps them all as heat on top of the points it
  // took, and the tile is gone until a dock.
  if (result === 'critical') {
    const broken = breakNamed(ship, targetPlayerId, criticalTarget, attackerPlayerId)
    ship = broken.ship
    events.push(...broken.events)
  }

  return {
    ship,
    events,
    hitResult: {
      roll,
      result,
      damage,
      damageToHull: toHull,
      absorbed,
    },
  }
}

/**
 * A hit of `damage` that has landed, meeting the walls and then the hull: a
 * weapon's once it has rolled, or a hazard's, which does not roll (RULES
 * §Events). With `bypass` (a laser, or a Magnetic storm) no shield absorbs.
 */
export function soakHit(
  target: ShipState,
  targetPlayerId: string,
  damage: number,
  perCube: number,
  bypass: boolean
): { ship: ShipState; events: EventDraft[]; absorbed: number; toHull: number } {
  const events: EventDraft[] = []
  let ship = target
  const wall = bypass
    ? { shields: [], toHull: damage }
    : absorbOnShields(ship.subsystems, damage, perCube)
  let absorbed = 0
  for (const { id, absorbed: take, spent } of wall.shields) {
    // The cubes that absorbed are spent for this player-turn: they stay on
    // the subsystem (heat at the owner's check, and dumped whole by a
    // critical that breaks it) but stop nothing more until play passes, when
    // the wall is whole for the next attacker. The shot's energy goes onto
    // the owner's track, a point a point absorbed, and is paid at their next
    // check like anything else carried there.
    ship = updateSubsystem(ship, id, s => ({ spentThisTurn: s.spentThisTurn + spent }))
    ship = addHeat(ship, take)
    const r = revealSubsystem(ship, targetPlayerId, id, 'absorbed')
    ship = r.ship
    events.push(...r.events)
    absorbed += take
  }
  const toHull = wall.toHull
  ship = { ...ship, hitPoints: Math.max(0, ship.hitPoints - toHull) }
  return { ship, events, absorbed, toHull }
}

/** What one shield takes from a hit, and the cubes that spends. */
export interface ShieldAbsorption {
  id: SubsystemId
  absorbed: number
  spent: number
}

/**
 * How a hit of `damage` meets the shields: tile by tile in slot order, each
 * working shield with cubes ready this turn absorbs `perCube` points a cube,
 * and a cube absorbs whole (one that stops a single point of plasma is
 * spent). Pure: it says what each shield takes and spends and what reaches
 * the hull; the caller spends the cubes and puts the points on the track.
 */
export function absorbOnShields(
  subsystems: readonly Subsystem[],
  damage: number,
  perCube: number
): { shields: ShieldAbsorption[]; toHull: number } {
  const shields: ShieldAbsorption[] = []
  let remaining = damage
  for (const s of subsystems) {
    if (remaining <= 0) break
    if (s.type !== 'shields' || s.isBroken) continue
    const absorbed = Math.min(remaining, shieldCubesReady(s) * perCube)
    if (absorbed <= 0) continue
    shields.push({ id: s.id, absorbed, spent: Math.ceil(absorbed / perCube) })
    remaining -= absorbed
  }
  return { shields, toHull: remaining }
}

/** Break the slot an attacker named, crediting the attacker on the event. */
function breakNamed(
  ship: ShipState,
  targetPlayerId: string,
  criticalTarget: SubsystemId,
  attackerPlayerId: string | undefined
): { ship: ShipState; events: EventDraft[] } {
  const broken = breakSubsystem(ship, targetPlayerId, criticalTarget)
  return {
    ship: broken.ship,
    events: broken.events.map(e =>
      e.type === 'subsystem_broken' ? { ...e, by: attackerPlayerId } : e
    ),
  }
}

/**
 * A disruptor hit. On a plain hit any working shield with cubes ready this
 * turn ({@link shieldCubesReady}) blocks it whole: nothing is spent and no
 * heat taken, and the first such shield in slot order turns face-up, since it
 * did something. A critical goes through shields, as every critical does
 * (playtest of 26 Nov 2026), and touches none of them. Otherwise the named
 * slot breaks as a critical breaks it (its cubes dump as heat; a broken slot
 * stays broken).
 */
function disrupt(
  ship: ShipState,
  targetPlayerId: string,
  criticalTarget: SubsystemId,
  roll: number,
  result: 'hit' | 'critical',
  attackerPlayerId: string | undefined,
  shieldsDown: boolean
): AttackOutcome {
  const shield =
    result === 'critical' || shieldsDown
      ? undefined
      : ship.subsystems.find(s => s.type === 'shields' && shieldCubesReady(s) > 0 && !s.isBroken)
  const hitResult: WeaponHitResult = {
    roll,
    result,
    damage: 0,
    damageToHull: 0,
    absorbed: 0,
  }
  if (shield) {
    const r = revealSubsystem(ship, targetPlayerId, shield.id, 'absorbed')
    return { ship: r.ship, events: r.events, hitResult: { ...hitResult, blocked: true } }
  }
  const broken = breakNamed(ship, targetPlayerId, criticalTarget, attackerPlayerId)
  return { ship: broken.ship, events: broken.events, hitResult }
}
