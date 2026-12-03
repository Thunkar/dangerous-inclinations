import { MAX_REACTION_MASS } from '@dangerous-inclinations/engine'

/**
 * Where a fuel total lands between the ship's own fuel and its tanks, from
 * what the tanks held. The ship's own pays first and fills first (RULES
 * §Fuel tank), so it takes the change until it is empty or full. This
 * also reads a turn as it plays, whose fuel moves before the tiles'
 * record does.
 */
export function splitFuel(total: number, tank: number) {
  const own = Math.min(MAX_REACTION_MASS, Math.max(0, total - tank))
  return { own, tank: total - own }
}
