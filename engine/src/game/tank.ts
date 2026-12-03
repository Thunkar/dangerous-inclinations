/**
 * The fuel tank (RULES §Fuel tank): fuel on top of the ship's own.
 *
 * A ship's `reactionMass` is all its fuel, its own and every tank's, so
 * whatever asks "can this ship pay" reads one number. Each tank keeps what
 * it holds on its tile (`Subsystem.fuel`). The rest is the ship's own fuel,
 * which the table keeps on the fuel die.
 *
 * The ship pays from its own fuel first. A tank pays only what that cannot,
 * and turns face-up the turn it does. Until then the tank is full, its fuel
 * is behind the screen, and the table sees only the ship's own fuel. Fuel
 * taken aboard fills the ship's own first, then the tanks. A broken tank
 * spills what it holds.
 */
import { MAX_REACTION_MASS } from '../models/game.ts'
import type { ShipState } from '../models/game.ts'
import { SUBSYSTEM_CONFIGS } from '../models/subsystems.ts'
import type { Subsystem } from '../models/subsystems.ts'
import type { EventDraft } from '../models/events.ts'

type Tanked = Pick<ShipState, 'subsystems'>

/** What a full tank holds. */
export function tankCapacity(): number {
  return SUBSYSTEM_CONFIGS.fuel_tank.passiveEffect?.tankFuel ?? 0
}

function tanks(ship: Tanked): Subsystem[] {
  return ship.subsystems.filter(s => s.type === 'fuel_tank')
}

/** Fuel in the ship's tanks. */
export function tankFuelAboard(ship: Tanked): number {
  return tanks(ship).reduce((n, t) => n + (t.fuel ?? 0), 0)
}

/** The ship's own fuel: everything aboard less what the tanks hold. */
export function ownFuel(ship: Pick<ShipState, 'subsystems' | 'reactionMass'>): number {
  return ship.reactionMass - tankFuelAboard(ship)
}

/**
 * The most fuel this ship can hold after taking fuel aboard: its own full
 * and every working tank full (a broken one holds nothing until repaired).
 */
export function fuelCapacity(ship: Partial<Tanked>): number {
  if (!ship.subsystems) return MAX_REACTION_MASS
  return (
    MAX_REACTION_MASS +
    tanks({ subsystems: ship.subsystems }).filter(t => !t.isBroken).length * tankCapacity()
  )
}

/** Fuel the table cannot see: the tanks still face-down, each of them full. */
export function hiddenTankFuel(ship: Tanked): number {
  return tanks(ship)
    .filter(t => !t.isRevealed)
    .reduce((n, t) => n + (t.fuel ?? 0), 0)
}

/**
 * Keep the ship's own fuel between empty and full after `reactionMass`
 * changed (an action, a dock, a station's ride). What it cannot pay comes
 * out of the tanks in slot order, and each tank that pays turns face-up.
 * What it cannot hold goes into the working tanks.
 */
export function settleTanks(
  ship: ShipState,
  playerId: string
): { ship: ShipState; events: EventDraft[] } {
  const own = ownFuel(ship)
  if ((own >= 0 && own <= MAX_REACTION_MASS) || tanks(ship).length === 0)
    return { ship, events: [] }
  const events: EventDraft[] = []
  let owed = Math.max(0, -own)
  let spare = Math.max(0, own - MAX_REACTION_MASS)
  const subsystems = ship.subsystems.map(s => {
    if (s.type !== 'fuel_tank' || s.isBroken) return s
    if (owed > 0 && s.fuel) {
      const drawn = Math.min(owed, s.fuel)
      owed -= drawn
      if (!s.isRevealed) {
        events.push({
          type: 'subsystem_revealed',
          playerId,
          subsystemId: s.id,
          subsystemType: s.type,
          reason: 'tank_drawn',
        })
      }
      return { ...s, fuel: s.fuel - drawn, isRevealed: true }
    }
    if (spare > 0) {
      const taken = Math.min(spare, tankCapacity() - (s.fuel ?? 0))
      spare -= taken
      return taken > 0 ? { ...s, fuel: (s.fuel ?? 0) + taken } : s
    }
    return s
  })
  return { ship: { ...ship, subsystems }, events }
}
