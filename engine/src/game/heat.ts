/**
 * Heat, which is a track and not a budget, and the only limit on a ship.
 *
 * **One rule: at the owner's heat check, every cube on the loadout is a point
 * of heat** (`heatFromCubes`). Every action puts energy on the tile it uses and
 * a `power` action puts it on a shield, a rack or a sensor; either way it is
 * still there when the check runs, so firing costs its four, a burn costs the
 * burn's and a wall costs the wall. The energy stays on until its owner's next
 * turn clears the loadout, so each turn's cubes are billed at one check.
 * The track also takes what a ship's shields absorb, a point a point, on
 * whoever's turn it happens (`damage.ts`), so a wall that is hit is paid for
 * at the next check twice: its cubes and the shot it stopped.
 *
 * There is no reactor cap any more: a ship may light everything it owns in one
 * turn, and what stops it is this check. At it the ship dissipates first, pays
 * hull for anything left above `REDLINE`, and **carries the rest into the next
 * turn**.
 *
 * Dissipating first is what makes a radiator raise the most a ship can spend
 * in one turn, not only how fast it cools: a check takes `REDLINE` plus the
 * ship's dissipation before it costs hull (`heatCeiling`), 10 for a bare hull
 * (the redline before 6 Dec 2026, when the excess over 10 was paid before
 * dissipating), 12 with a radiator, 14 with two. What a ship can spend turn
 * after turn is its dissipation either way.
 *
 * Heat used to reset to zero here, which made dissipation a spend limit: under
 * it nothing cost anything, over it every point cost hull, and so no ship ever crossed the line (1.5% of turns, with a mean 3.67
 * points of the track unused). Carrying it keeps the long-run price identical
 * (generate more than you dissipate and you pay the difference every turn once the
 * track saturates) while giving the ship ten points of buffer to spend first.
 * That is what makes a hot turn a decision rather than a cliff: you can take one
 * and climb back out over the quiet turns after it.
 */
import type { ShipState } from '../models/game.ts'
import { DEFAULT_DISSIPATION_CAPACITY, REDLINE } from '../models/game.ts'
import type { EventDraft } from '../models/events.ts'
import type { SubsystemId } from '../models/subsystems.ts'
import {
  findSubsystem,
  getDissipationCapacity,
  heatFromCubes,
  revealSubsystem,
  updateSubsystem,
} from './ship.ts'

/** The heat a ship would be carrying at a check, before it dissipates. */
export function heatAtCheck(ship: ShipState): number {
  return ship.heat.currentHeat + heatFromCubes(ship.subsystems)
}

/**
 * Whether a ship would be cold at its check (heat 0: no cube on the loadout
 * and nothing carried on the track), the one time it repairs a tile without a
 * station.
 */
export function coldAtCheck(ship: ShipState): boolean {
  return heatAtCheck(ship) === 0
}

/** The most heat a check takes without costing hull: the redline plus what the ship dissipates. */
export function heatCeiling(dissipation: number): number {
  return REDLINE + dissipation
}

/** Hull a check at this heat costs: every point still above the redline once the ship has dissipated. */
export function heatDamage(heat: number, dissipation: number): number {
  return Math.max(0, heat - heatCeiling(dissipation))
}

/** Heat a ship carrying `heat` can still take before its check costs hull. */
export function heatBudget(heat: number, dissipation: number): number {
  return Math.max(0, heatCeiling(dissipation) - heat)
}

/** Heat left on the track after a check: dissipated, then capped at the redline. */
export function heatAfterCheck(heat: number, dissipation: number): number {
  return Math.min(Math.max(0, heat - dissipation), REDLINE)
}

/**
 * End-of-turn heat check.
 *
 * 1. Every cube on the loadout is a point of heat, however it got there.
 * 2. A ship that made no heat at all repairs the tile its owner named.
 * 3. The ship dissipates.
 * 4. Anything left over `REDLINE` is hull damage; the rest carries to the next turn.
 *
 * **Cold repair.** Heat 0 at the check means not a cube on the loadout and
 * nothing carried on the track: nothing used or powered this turn, nothing
 * absorbed since the last check, and the crew outside. It is the only repair that does not need a station,
 * and it is what stops a critical on the engines, the thrusters or the scoop
 * being a soft-lock: every station is in a planet well, reaching one needs a
 * jump, and a jump needs engines and fuel, so a ship without them, or dry with
 * no scoop to refill, could otherwise never be fixed.
 * One tile a turn, named by its owner with the turn.
 *
 * Working radiators are revealed whenever the ship dissipated more than a bare hull
 * could have: they are visibly doing it, whether or not damage was avoided.
 * Shields are not revealed by that heat: the cubes on the slot are
 * already public and the dissipation covering them is not, so the arithmetic
 * is a tell and not a proof, which is the trade RULES.md asks for.
 */
export function resolveEndOfTurnHeat(
  ship: ShipState,
  playerId: string,
  /** Tile the owner named for a cold repair, if any. */
  repairChoice?: SubsystemId
): { ship: ShipState; damage: number; events: EventDraft[] } {
  const cubes = heatFromCubes(ship.subsystems)
  const heat = heatAtCheck(ship)
  const dissipation = getDissipationCapacity(ship.subsystems)
  const damage = heatDamage(heat, dissipation)
  const carried = heatAfterCheck(heat, dissipation)
  const events: EventDraft[] = []
  let next = ship

  if (coldAtCheck(ship) && repairChoice !== undefined) {
    const sub = findSubsystem(next, repairChoice)
    if (sub?.isBroken) {
      next = updateSubsystem(next, repairChoice, { isBroken: false })
      events.push({
        type: 'subsystem_repaired',
        playerId,
        subsystemId: repairChoice,
        subsystemType: sub.type,
      })
    }
  }

  // Radiators show themselves whenever they dissipate heat the base ship could not.
  if (heat > DEFAULT_DISSIPATION_CAPACITY && dissipation > DEFAULT_DISSIPATION_CAPACITY) {
    for (const radiator of ship.subsystems.filter(s => s.type === 'radiator' && !s.isBroken)) {
      const r = revealSubsystem(next, playerId, radiator.id, 'dissipating')
      next = r.ship
      events.push(...r.events)
    }
  }

  const dissipated = heat - damage - carried
  events.push({ type: 'heat_check', playerId, heat, cubes, dissipated, damage, carried })
  if (damage > 0) next = { ...next, hitPoints: Math.max(0, next.hitPoints - damage) }

  return { ship: { ...next, heat: { currentHeat: carried } }, damage, events }
}
