import { describe, it, expect } from 'vitest'
import { MAX_REACTION_MASS } from '../../models/game.ts'
import { breakSubsystem } from '../../game/ship.ts'
import { ownFuel, tankCapacity } from '../../game/tank.ts'
import { viewFor } from '../../game/view.ts'
import {
  LOADOUTS,
  burn,
  coast,
  eventsOf,
  executeTurnAs,
  getShip,
  getSub,
  makeTwoPlayerGame,
  withShip,
  withSub,
} from '../testUtils.ts'

/** The tank's slot in `LOADOUTS.tank`. */
const TANK = 'side-1'

const game = () =>
  makeTwoPlayerGame({ ring: 2, sector: 0, loadout: LOADOUTS.tank }, { ring: 5, sector: 12 })

describe('the fuel tank', () => {
  it("starts full, on top of the ship's own full fuel", () => {
    const ship = getShip(game(), 'p1')
    expect(ship.reactionMass).toBe(MAX_REACTION_MASS + tankCapacity())
    expect(ownFuel(ship)).toBe(MAX_REACTION_MASS)
  })

  it('keeps its fuel behind the screen while face-down', () => {
    const state = game()
    expect(viewFor(state, 'p2').players.find(p => p.id === 'p1')!.ship!.fuel).toBe(
      MAX_REACTION_MASS
    )
    expect(viewFor(state, 'p1').players.find(p => p.id === 'p1')!.ship!.fuel).toBe(
      MAX_REACTION_MASS + tankCapacity()
    )
  })

  it("pays nothing the ship's own fuel can pay, and stays face-down", () => {
    const result = executeTurnAs(game(), burn(1, 'hard'))
    expect(result.errors).toBeUndefined()
    const tank = getSub(result.gameState, 'p1', TANK)
    expect(tank.fuel).toBe(tankCapacity())
    expect(tank.isRevealed).toBe(false)
  })

  it.each([
    { own: 0, owed: 3 },
    { own: 1, owed: 2 },
  ])("pays what $own of the ship's own cannot ($owed) and turns face-up", ({ own, owed }) => {
    const state = withShip(game(), 'p1', { reactionMass: own + tankCapacity() })
    const result = executeTurnAs(state, burn(1, 'hard'))
    expect(result.errors).toBeUndefined()
    const tank = getSub(result.gameState, 'p1', TANK)
    expect(tank.fuel).toBe(tankCapacity() - owed)
    expect(tank.isRevealed).toBe(true)
    expect(ownFuel(getShip(result.gameState, 'p1'))).toBe(0)
    expect(eventsOf(result.events, 'subsystem_revealed').some(e => e.reason === 'tank_drawn')).toBe(
      true
    )
    // Face-up, its fuel is the table's to count.
    expect(viewFor(result.gameState, 'p2').players.find(p => p.id === 'p1')!.ship!.fuel).toBe(
      tankCapacity() - owed
    )
  })

  it.each([
    { own: 10, tank: 0, ring: 1, gained: { own: 10, tank: 3 } },
    { own: 9, tank: 0, ring: 1, gained: { own: 10, tank: 3 } },
    { own: 4, tank: 1, ring: 3, gained: { own: 8, tank: 1 } },
  ])(
    "the scoop fills the ship's own fuel, then the tank: own $own, tank $tank",
    ({ own, tank, ring, gained }) => {
      let state = withShip(game(), 'p1', { ring, reactionMass: own + tank })
      state = withSub(state, 'p1', TANK, { fuel: tank, isRevealed: true })
      const result = executeTurnAs(state, coast(1, true))
      expect(result.errors).toBeUndefined()
      const ship = getShip(result.gameState, 'p1')
      expect(ownFuel(ship)).toBe(gained.own)
      expect(getSub(result.gameState, 'p1', TANK).fuel).toBe(gained.tank)
    }
  )

  it('spills what it holds when broken', () => {
    const ship = getShip(game(), 'p1')
    const broken = breakSubsystem(ship, 'p1', TANK).ship
    expect(broken.reactionMass).toBe(MAX_REACTION_MASS)
    expect(broken.subsystems.find(s => s.id === TANK)!.fuel).toBe(0)
  })
})
