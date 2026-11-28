/**
 * A quiet turn is coast, burn or rotate only (RULES §A Turn): the opening
 * round, and a ship's first turn back from Home. The bot plans nothing else
 * on one, and the referee accepts what it plans.
 */
import { describe, it, expect } from 'vitest'
import type { GameState, PlayerAction } from '../../models/game.ts'
import { FIRST_TURN } from '../../models/game.ts'
import { executeTurn } from '../../game/turns.ts'
import { viewFor } from '../../game/view.ts'
import { botDecideActions } from '../../ai/index.ts'
import {
  ALPHA,
  BETA,
  BH,
  LOADOUTS,
  cratesAboard,
  deliverMission,
  escortMission,
  getPlayer,
  makeTwoPlayerGame,
  salvageMission,
  surveyMission,
  withMissions,
  withPlayer,
  withSub,
} from '../testUtils.ts'

/** p1 on a wreck's sector with a Salvage card. */
const onWreck = (): GameState => ({
  ...withMissions(makeTwoPlayerGame(), 'p1', [salvageMission()]),
  wrecks: [{ id: 'w', wellId: BH, ring: 3, sector: 0 }],
})

/** p1 on black hole ring 1 with a Survey card. */
const onDive = (): GameState =>
  withMissions(makeTwoPlayerGame({ ring: 1 }), 'p1', [surveyMission()])

/** p1 with an Escort marker on p2's ring, p2 carrying a crate. */
const besideCarrier = (): GameState => {
  let state = makeTwoPlayerGame({}, { sector: 4 })
  state = withMissions(state, 'p1', [escortMission()])
  state = withMissions(state, 'p2', [deliverMission(ALPHA, BETA, 'deliver-p2')])
  return withPlayer(state, 'p2', { cargo: cratesAboard(getPlayer(state, 'p2').cargo) })
}

/** Unarmed p1 beside p2's face-up disruptor: its wall is what it powers. */
const underDisruptor = (): GameState =>
  withSub(
    makeTwoPlayerGame(
      { ring: 3, sector: 1, loadout: LOADOUTS.unarmed },
      { ring: 3, sector: 0, loadout: LOADOUTS.disruptor }
    ),
    'p2',
    'forward-0',
    { isRevealed: true }
  )

const CASES: Array<[string, () => GameState, PlayerAction['type']]> = [
  ['a survey on the dive', onDive, 'survey'],
  ['a salvage on a wreck', onWreck, 'salvage'],
  ['an Escort mark on a carrier', besideCarrier, 'escort_mark'],
  ['a wall against a disruptor', underDisruptor, 'power'],
]

const QUIET: Array<[string, (s: GameState) => GameState]> = [
  ['the first round', s => ({ ...s, turn: FIRST_TURN })],
  ['its turn back from Home', s => withPlayer(s, 'p1', { recovering: true })],
]

const plannedTypes = (state: GameState) =>
  botDecideActions(viewFor(state, 'p1')).actions.map(a => a.type)

describe('a bot on a quiet turn only coasts, burns or rotates', () => {
  it.each(CASES)('%s is planned on an ordinary turn', (_label, build, type) => {
    expect(plannedTypes(build())).toContain(type)
  })

  it.each(
    QUIET.flatMap(([when, quiet]) =>
      CASES.map(([what, build, type]) => [what, when, build, quiet, type] as const)
    )
  )('%s is not planned on %s, and the turn is accepted', (_what, _when, build, quiet, type) => {
    const state = quiet(build())
    const actions = botDecideActions(viewFor(state, 'p1')).actions
    expect(actions.map(a => a.type)).not.toContain(type)
    expect(actions.every(a => ['coast', 'burn', 'rotate'].includes(a.type))).toBe(true)
    expect(executeTurn(state, actions).errors).toBeUndefined()
  })
})
