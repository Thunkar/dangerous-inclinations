/**
 * The preview and the referee agree.
 *
 * Every turn the bots take in a few real games is read back as a plan, the
 * way the UI would hold it, and the preview must find nothing wrong with it;
 * the actions the UI would send for it must then pass `executeTurn`. On top of
 * those, a set of mutations of the same turns (off the rings, out of range, at
 * a berth, out of fuel, broken tiles, quiet turns...) is run through both, and
 * the preview must call a plan illegal exactly when the engine refuses the
 * actions built from it. Only legal against illegal is compared, never the
 * wording. The preview reads the engine's own walk (`walkTurn`), which is
 * also held to the referee directly, on the bots' actions as sent.
 */
import { describe, expect, it } from 'vitest'
import type {
  GameConfig,
  GameEventType,
  GameState,
  GameView,
  Player,
  PlayerAction,
  Position,
  SubsystemId,
} from '@dangerous-inclinations/engine'
import {
  FIRST_TURN,
  GRAVITY_WELLS,
  SECTORS_PER_RING,
  SURVEY_RING,
  drawFor,
  executeTurn,
  foldEngines,
  baseFoldFuel,
  foldFuel,
  heatAtCheck,
  refusalsFor,
  samePosition,
  tableOfView,
  getAdjustmentRange,
  getJumpAdjustmentRange,
  getJumpOptions,
  needsRespawn,
  requestedDraw,
  ringVelocity,
  runGame,
  viewFor,
  walkTurn,
} from '@dangerous-inclinations/engine'
import {
  crossTarget,
  foldTargets,
  moveReadiness,
  planActions,
  previewPlan,
  placementIndex,
  targetsInRange,
  type MoveChoice,
  type PlanExtras,
  type PlanPreview,
  type PlanStep,
} from './preview'
import {
  ALPHA,
  BETA,
  BH,
  GAMMA,
  LANDING,
  LOADOUTS,
  alongside,
  berthOf,
  deliverMission,
  escortMission,
  makeGameState,
  makePlayer,
  piracyMission,
  withEventNow,
  salvageMission,
  surveyMission,
  tankerMission,
  withPlayer,
  withShip,
  withSub,
} from '../../../engine/src/test/testUtils.ts'

interface Plan {
  steps: PlanStep[]
  powers: Record<SubsystemId, number>
  extras: PlanExtras
}

let ids = 0
const id = () => `t-${++ids}`

/** A bot's actions as the plan the UI would hold for them. */
function planOf(player: Player, actions: PlayerAction[]): Plan {
  const steps: PlanStep[] = []
  const powers: Record<SubsystemId, number> = {}
  const extras: PlanExtras = { repair: null, dockSale: null }
  const ordered = [...actions].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))
  for (const action of ordered) {
    switch (action.type) {
      case 'power': {
        const sub = player.ship.subsystems.find(s => s.id === action.data.subsystemId)!
        powers[sub.id] = requestedDraw(sub.type, action.data.amount)
        break
      }
      case 'rotate':
        steps.push({ id: id(), kind: 'rotate' })
        break
      case 'coast':
        steps.push({
          id: id(),
          kind: 'move',
          move: { kind: 'coast', scoop: action.data.activateScoop },
        })
        break
      case 'burn':
        steps.push({
          id: id(),
          kind: 'move',
          move: {
            kind: 'burn',
            intensity: action.data.burnIntensity,
            adjustment: action.data.sectorAdjustment,
          },
        })
        break
      case 'well_transfer':
        steps.push({
          id: id(),
          kind: 'move',
          move: {
            kind: 'jump',
            destinationWellId: action.data.destinationWellId,
            adjustment: action.data.sectorAdjustment,
          },
        })
        break
      case 'fire_weapon':
        steps.push({
          id: id(),
          kind: 'fire',
          subsystemId: action.data.subsystemId,
          targetId: action.data.targetPlayerId,
          criticalTarget: action.data.criticalTarget,
          compensateRecoil: action.data.compensateRecoil ?? false,
          count: action.data.count ?? 1,
        })
        break
      case 'scan':
        steps.push({
          id: id(),
          kind: 'scan',
          targetId: action.data.targetPlayerId,
          peekSlot: action.data.peekSlot,
        })
        break
      case 'repair':
        extras.repair = action.data.subsystemId
        break
      case 'dock_sale':
        extras.dockSale = action.data.sale
        break
      case 'seize':
        steps.push({
          id: id(),
          kind: 'seize',
          victimId: action.data.victimId,
          cargoId: action.data.cargoId,
        })
        break
      case 'escort_mark':
        steps.push({ id: id(), kind: 'mark', carrierId: action.data.carrierId })
        break
      case 'survey':
        steps.push({ id: id(), kind: 'survey' })
        break
      case 'salvage':
        steps.push({
          id: id(),
          kind: 'salvage',
          wreckId: action.data.wreckId ?? null,
          victimId: null,
        })
        break
      case 'fold':
        steps.push({
          id: id(),
          kind: 'move',
          move: { kind: 'fold', to: { ...action.data } },
        })
        break
      case 'cross':
        steps.push({ id: id(), kind: 'move', move: { kind: 'cross' } })
        break
    }
  }
  // The engine coasts a turn that names no move, after everything else: the
  // plan always holds one, so it goes last.
  if (!steps.some(s => s.kind === 'move'))
    steps.push({ id: id(), kind: 'move', move: { kind: 'coast', scoop: false } })
  return { steps, powers, extras }
}

/** What each side says about a plan on a state: the preview's issues and the engine's refusal. */
function judge(state: GameState, plan: Plan) {
  const active = state.players[state.activePlayerIndex]
  const view = viewFor(state, active.id)
  const me = view.me!
  const preview = previewPlan(view, me, plan.steps, plan.powers)
  const actions = planActions(me, plan.steps, preview, plan.extras)
  const result = executeTurn(structuredClone(state), actions)
  // A shot or a scan at a ship an earlier shot destroyed this turn is skipped,
  // not refused: the dice decide it, and no preview can.
  const skipped = result.events.some(e => e.type === 'action_skipped')
  return { issues: preview.issues, errors: result.errors ?? [], actions, skipped }
}

interface Turn {
  state: GameState
  actions: PlayerAction[]
}

/** Every turn of a real game that is played rather than respawned, with the state it began on. */
function playedTurns(config: GameConfig): Turn[] {
  const game = runGame({ ...config, maxTurns: 90, record: true })
  const recording = game.recording!
  const out: Turn[] = []
  let state = recording.initialState
  for (const turn of recording.turns) {
    const active = state.players[state.activePlayerIndex]
    if (state.phase === 'active' && !needsRespawn(active))
      out.push({ state, actions: turn.actions })
    state = turn.resultingStateSnapshot
  }
  return out
}

/**
 * Natural games at three sizes, one with a missile boat dealt Destroy (no
 * hull a bot picks for itself carries a launcher, and salvos need one) and
 * one with a jump drive aboard, so folds are planned too.
 */
const GAMES: GameConfig[] = [
  { seed: 1, botCount: 3 },
  { seed: 2, botCount: 4 },
  { seed: 3, botCount: 5 },
  {
    seed: 4,
    botCount: 3,
    seatLoadouts: { 'bot-1': LOADOUTS.missileBoat },
    seatHands: { 'bot-1': 'destroy_ship' },
  },
  { seed: 5, botCount: 3, seatLoadouts: { 'bot-1': LOADOUTS.jumpDrive } },
]
const TURNS = GAMES.flatMap(playedTurns)

const replaceMove = (steps: PlanStep[], move: MoveChoice): PlanStep[] =>
  steps.map(s => (s.kind === 'move' ? { ...s, move } : s))

/** The player whose turn it is. */
const active = (state: GameState): string => state.players[state.activePlayerIndex].id

/** The active ship with one tile broken. */
const breakTile = (state: GameState, tile: SubsystemId): GameState =>
  withSub(state, active(state), tile, { isBroken: true })

type Mutation = (turn: Turn, plan: Plan) => Array<{ state: GameState; plan: Plan }>

/**
 * Plans the bots would never make, most of them illegal. Each returns every
 * variant it can build on the turn, or none where it does not apply.
 */
const MUTATIONS: Record<string, Mutation> = {
  'every burn, either facing': ({ state }, plan) =>
    (['soft', 'medium', 'hard'] as const).flatMap(intensity =>
      [false, true].map(rotate => {
        const steps = replaceMove(
          plan.steps.filter(s => s.kind !== 'rotate'),
          { kind: 'burn', intensity, adjustment: 0 }
        )
        if (rotate) steps.unshift({ id: id(), kind: 'rotate' })
        return { state, plan: { ...plan, steps } }
      })
    ),
  'phasing past the ring': ({ state }, plan) => {
    const me = state.players[state.activePlayerIndex].ship
    const range = getAdjustmentRange(ringVelocity(me.wellId, me.ring))
    return [range.min - 1, range.max + 1, range.max].map(adjustment => ({
      state,
      plan: {
        ...plan,
        steps: replaceMove(
          plan.steps.filter(s => s.kind !== 'rotate'),
          { kind: 'burn', intensity: 'soft', adjustment }
        ),
      },
    }))
  },
  'a jump from anywhere': ({ state }, plan) =>
    ['blackhole', 'planet-alpha', 'planet-beta', 'planet-gamma'].map(destinationWellId => ({
      state,
      plan: {
        ...plan,
        steps: replaceMove(plan.steps, { kind: 'jump', destinationWellId, adjustment: 0 }),
      },
    })),
  'a jump phased out of its arc': ({ state }, plan) => {
    const me = state.players[state.activePlayerIndex].ship
    return getJumpOptions(me).flatMap(option => {
      const range = getJumpAdjustmentRange(option)
      return [range.min - 1, range.max + 1].map(adjustment => ({
        state,
        plan: {
          ...plan,
          steps: replaceMove(
            plan.steps.filter(s => s.kind !== 'rotate'),
            { kind: 'jump', destinationWellId: option.destination.wellId, adjustment }
          ),
        },
      }))
    })
  },
  'an empty tank': ({ state }, plan) => [
    { state: withShip(state, active(state), { reactionMass: 0 }), plan },
  ],
  'one fuel': ({ state }, plan) => [
    {
      state: withShip(state, active(state), { reactionMass: 1 }),
      plan: {
        ...plan,
        steps: replaceMove(plan.steps, { kind: 'burn', intensity: 'soft', adjustment: 1 }),
      },
    },
  ],
  'broken engines': ({ state }, plan) => [{ state: breakTile(state, 'engines'), plan }],
  'broken thrusters, rotating': ({ state }, plan) => [
    {
      state: breakTile(state, 'rotation'),
      plan: plan.steps.some(s => s.kind === 'rotate')
        ? plan
        : { ...plan, steps: [{ id: id(), kind: 'rotate' }, ...plan.steps] },
    },
  ],
  'broken scoop, scooping': ({ state }, plan) => [
    {
      state: breakTile(state, 'scoop'),
      plan: { ...plan, steps: replaceMove(plan.steps, { kind: 'coast', scoop: true }) },
    },
  ],
  'every weapon at every rival': ({ state }, plan) => {
    const me = state.players[state.activePlayerIndex]
    const weapons = me.ship.subsystems.filter(
      s =>
        s.type === 'railgun' ||
        s.type === 'laser' ||
        s.type === 'missiles' ||
        s.type === 'ballistic_rack'
    )
    return weapons.flatMap(weapon =>
      state.players
        .filter(p => p.id !== me.id)
        .flatMap(rival =>
          [false, true].map(compensateRecoil => ({
            state,
            plan: {
              ...plan,
              powers: {},
              steps: [
                ...plan.steps.filter(s => s.kind !== 'fire' || s.subsystemId !== weapon.id),
                {
                  id: id(),
                  kind: 'fire' as const,
                  subsystemId: weapon.id,
                  targetId: rival.id,
                  criticalTarget: 'engines' as SubsystemId,
                  compensateRecoil,
                  count: 1,
                },
              ],
            },
          }))
        )
    )
  },
  'a salvo bigger than the magazine': ({ state }, plan) => {
    const me = state.players[state.activePlayerIndex]
    const launcher = me.ship.subsystems.find(s => s.type === 'missiles')
    const rival = state.players.find(p => p.id !== me.id)
    if (!launcher || !rival) return []
    return [(launcher.ammo ?? 0) + 1, 0].map(count => ({
      state,
      plan: {
        ...plan,
        steps: [
          ...plan.steps.filter(s => s.kind !== 'fire'),
          {
            id: id(),
            kind: 'fire' as const,
            subsystemId: launcher.id,
            targetId: rival.id,
            criticalTarget: 'engines' as SubsystemId,
            compensateRecoil: false,
            count,
          },
        ],
      },
    }))
  },
  'a scan at every rival': ({ state }, plan) => {
    const me = state.players[state.activePlayerIndex]
    return state.players
      .filter(p => p.id !== me.id)
      .map(rival => ({
        state,
        plan: {
          ...plan,
          powers: {},
          steps: [
            ...plan.steps.filter(s => s.kind !== 'scan'),
            {
              id: id(),
              kind: 'scan' as const,
              targetId: rival.id,
              peekSlot: 'forward-0' as SubsystemId,
            },
          ],
        },
      }))
  },
  'a scan with a broken sensor': ({ state }, plan) => {
    const me = state.players[state.activePlayerIndex]
    const sensor = me.ship.subsystems.find(s => s.type === 'sensor_array')
    const rival = state.players.find(p => p.id !== me.id)
    if (!sensor || !rival) return []
    return [
      {
        state: breakTile(state, sensor.id),
        plan: {
          ...plan,
          steps: [
            ...plan.steps.filter(s => s.kind !== 'scan'),
            {
              id: id(),
              kind: 'scan' as const,
              targetId: rival.id,
              peekSlot: 'forward-0' as SubsystemId,
            },
          ],
        },
      },
    ]
  },
  'a launch at, and from, a berth': ({ state }, plan) => {
    // A missile reaches anyone in its well, so only the berth decides these.
    const me = state.players[state.activePlayerIndex]
    const launcher = me.ship.subsystems.find(s => s.type === 'missiles' && (s.ammo ?? 0) > 0)
    const rival = state.players.find(p => p.id !== me.id && !p.recovering && p.ship.hitPoints > 0)
    if (!launcher || !rival) return []
    const fire: PlanStep = {
      id: id(),
      kind: 'fire',
      subsystemId: launcher.id,
      targetId: rival.id,
      criticalTarget: 'engines',
      compensateRecoil: false,
      count: 1,
    }
    const planned = {
      ...plan,
      powers: {},
      steps: [...plan.steps.filter(s => s.kind !== 'fire'), fire],
    }
    type Spot = { ring: number; sector: number }
    return state.stations.flatMap(station => {
      const place = (mine: Spot, theirs: Spot) => {
        const next = structuredClone(state)
        const ship = next.players[next.activePlayerIndex]
        const target = next.players.find(p => p.id === rival.id)!
        ship.ship = { ...ship.ship, wellId: station.planetId, ...mine }
        target.ship = { ...target.ship, wellId: station.planetId, ...theirs }
        return { state: next, plan: planned }
      }
      const berth = { ring: station.ring, sector: station.sector }
      const beside = { ring: station.ring, sector: (station.sector + 1) % 24 }
      const across = { ring: 3, sector: (station.sector + 12) % 24 }
      return [place(across, berth), place(across, beside), place(berth, across)]
    })
  },
  'a railgun compensated beside a burn': ({ state }, plan) => {
    const me = state.players[state.activePlayerIndex]
    const railgun = me.ship.subsystems.find(s => s.type === 'railgun')
    const rival = state.players.find(p => p.id !== me.id)
    if (!railgun || !rival) return []
    return [
      {
        state,
        plan: {
          ...plan,
          steps: [
            ...replaceMove(
              plan.steps.filter(s => s.kind !== 'fire'),
              { kind: 'burn', intensity: 'soft', adjustment: 0 }
            ),
            {
              id: id(),
              kind: 'fire' as const,
              subsystemId: railgun.id,
              targetId: rival.id,
              criticalTarget: 'engines' as SubsystemId,
              compensateRecoil: true,
              count: 1,
            },
          ],
        },
      },
    ]
  },
}

describe('the plan preview against the engine', () => {
  it('finds nothing wrong with any turn a bot takes, and the engine takes what it sends', () => {
    expect(TURNS.length).toBeGreaterThan(100)
    // The opening round, a turn back from Home and a moored ship are all in there.
    expect(TURNS.some(t => t.state.turn === 1)).toBe(true)
    expect(TURNS.some(t => t.state.players[t.state.activePlayerIndex].recovering)).toBe(true)
    expect(
      TURNS.some(t =>
        t.state.players.some(p =>
          t.state.stations.some(
            s =>
              s.planetId === p.ship.wellId && s.ring === p.ship.ring && s.sector === p.ship.sector
          )
        )
      )
    ).toBe(true)

    const disagreements = TURNS.flatMap(turn => {
      const active = turn.state.players[turn.state.activePlayerIndex]
      const plan = planOf(active, turn.actions)
      const { issues, errors } = judge(turn.state, plan)
      return issues.length > 0 || errors.length > 0
        ? [{ turn: turn.state.turn, player: active.id, issues, errors }]
        : []
    })
    expect(disagreements).toEqual([])
  })

  it.each(Object.entries(MUTATIONS))('agrees on %s', (_name, mutate) => {
    let judged = 0
    let refused = 0
    const disagreements: unknown[] = []
    TURNS.forEach((turn, index) => {
      // Every third turn keeps the run short; the games are long enough to cover the cases.
      if (index % 3 !== 0 && turn.state.turn !== 1) return
      const active = turn.state.players[turn.state.activePlayerIndex]
      for (const variant of mutate(turn, planOf(active, turn.actions))) {
        const { issues, errors, actions, skipped } = judge(variant.state, variant.plan)
        if (skipped) continue
        judged++
        if (errors.length > 0) refused++
        if (issues.length > 0 !== errors.length > 0)
          disagreements.push({
            turn: turn.state.turn,
            player: active.id,
            issues,
            errors,
            actions: actions.map(a => `${a.type} ${JSON.stringify(a.data)}`),
          })
      }
    })
    expect(disagreements).toEqual([])
    expect(judged).toBeGreaterThan(0)
    expect(refused).toBeGreaterThan(0)
  })

  it('offers a move button exactly when the engine would take that move', () => {
    // The move buttons read `moveReadiness`: a burn or a jump it calls ready
    // must be one the engine takes, and one it blocks one the engine refuses.
    let offered = 0
    let blocked = 0
    const noExtras: PlanExtras = { repair: null, dockSale: null }
    TURNS.forEach(({ state }) => {
      const view = viewFor(state, state.players[state.activePlayerIndex].id)
      const me = view.me!
      const moves: MoveChoice[] = [
        ...(['soft', 'medium', 'hard'] as const).map(
          intensity => ({ kind: 'burn', intensity, adjustment: 0 }) as const
        ),
        ...getJumpOptions(me.ship).map(
          option =>
            ({ kind: 'jump', destinationWellId: option.destination.wellId, adjustment: 0 }) as const
        ),
        ...foldTargets(view, me, me.ship)
          .slice(0, 1)
          .map(to => ({ kind: 'fold', to }) as const),
      ]
      for (const move of moves) {
        // A jump's button puts a rotation to prograde in first, as a click does.
        const turn = move.kind === 'jump' && me.ship.facing !== 'prograde'
        const steps: PlanStep[] = [
          ...(turn ? [{ id: id(), kind: 'rotate' } as const] : []),
          { id: id(), kind: 'move', move },
        ]
        const preview = previewPlan(view, me, steps, {})
        const ready = moveReadiness(view, me, steps, {})
        const button =
          move.kind === 'burn'
            ? ready.burnReady[move.intensity]
            : move.kind === 'fold'
              ? ready.foldReady
              : ready.jumpReady
        const result = executeTurn(
          structuredClone(state),
          planActions(me, steps, preview, noExtras)
        )
        expect(button.ok).toBe((result.errors ?? []).length === 0)
        if (button.ok) offered++
        else blocked++
      }
    })
    expect(offered).toBeGreaterThan(0)
    expect(blocked).toBeGreaterThan(0)
  })
})

/**
 * The engine's walk (`walkTurn`), which the preview and the agents' turn
 * builder both read, held to the referee on the bots' own actions: nothing
 * refused on any turn the engine took, and refusals exactly where the engine
 * refuses on the same turns made illegal.
 */
describe("the engine's walk against the referee, action by action", () => {
  /** The tactical actions numbered 1, 2, 3 in their order, the rest as they are. */
  const resequence = (actions: PlayerAction[]): PlayerAction[] => {
    let n = 0
    return [...actions]
      .sort((a, b) => (a.sequence ?? Infinity) - (b.sequence ?? Infinity))
      .map(a => (a.sequence === undefined ? a : { ...a, sequence: ++n }))
  }
  const last = (actions: PlayerAction[]) => Math.max(0, ...actions.map(a => a.sequence ?? 0))

  type Variant = { state: GameState; actions: PlayerAction[] }
  const ACTION_MUTATIONS: Record<string, (turn: Turn) => Variant[]> = {
    'an empty tank': ({ state, actions }) => [
      { state: withShip(state, active(state), { reactionMass: 0 }), actions },
    ],
    'the other facing': ({ state, actions }) => {
      const ship = state.players[state.activePlayerIndex].ship
      const facing = ship.facing === 'prograde' ? 'retrograde' : 'prograde'
      return [{ state: withShip(state, active(state), { facing }), actions }]
    },
    'the engines twice': ({ state, actions }) => {
      const me = state.players[state.activePlayerIndex]
      const move = actions.find(a => a.type === 'burn' || a.type === 'well_transfer')
      const railgun = me.ship.subsystems.find(s => s.type === 'railgun')
      const rival = state.players.find(p => p.id !== me.id)
      if (!move || !railgun || !rival) return []
      const shot: PlayerAction = {
        playerId: me.id,
        type: 'fire_weapon',
        sequence: last(actions) + 1,
        data: {
          subsystemId: railgun.id,
          targetPlayerId: rival.id,
          criticalTarget: 'engines',
          compensateRecoil: true,
        },
      }
      return [
        {
          state,
          actions: resequence([
            ...actions.filter(a => a.type !== 'fire_weapon' || a.data.subsystemId !== railgun.id),
            shot,
          ]),
        },
      ]
    },
    'every weapon at every rival': ({ state, actions }) => {
      const me = state.players[state.activePlayerIndex]
      return (
        me.ship.subsystems
          // Every boxed gun: a missile reaches anyone in its well.
          .filter(s => ['railgun', 'laser', 'ballistic_rack', 'plasma_cannon'].includes(s.type))
          .flatMap(weapon =>
            state.players
              .filter(p => p.id !== me.id)
              .map(rival => ({
                state,
                actions: resequence([
                  ...actions.filter(
                    a => a.type !== 'fire_weapon' || a.data.subsystemId !== weapon.id
                  ),
                  {
                    playerId: me.id,
                    type: 'fire_weapon',
                    sequence: last(actions) + 1,
                    data: {
                      subsystemId: weapon.id,
                      targetPlayerId: rival.id,
                      criticalTarget: 'engines',
                    },
                  } as PlayerAction,
                ]),
              }))
          )
      )
    },
  }

  it('refuses nothing the engine took', () => {
    const refused = TURNS.flatMap(({ state, actions }) => {
      const id = active(state)
      const walk = walkTurn(viewFor(state, id), actions)
      return walk.refusals.length > 0
        ? [{ turn: state.turn, player: id, refusals: walk.refusals.map(r => r.code) }]
        : []
    })
    expect(refused).toEqual([])
  })

  it.each(Object.entries(ACTION_MUTATIONS))(
    'refuses exactly when the engine does: %s',
    (_name, mutate) => {
      let judged = 0
      let refused = 0
      const disagreements: unknown[] = []
      TURNS.forEach((turn, index) => {
        if (index % 3 !== 0 && turn.state.turn !== 1) return
        for (const { state, actions } of mutate(turn)) {
          const result = executeTurn(structuredClone(state), actions)
          // A step at a ship an earlier shot destroyed is skipped: the dice's, not the walk's.
          if (result.events.some(e => e.type === 'action_skipped')) continue
          const walk = walkTurn(viewFor(state, active(state)), actions)
          const errors = result.errors ?? []
          judged++
          if (errors.length > 0) refused++
          if (walk.refusals.length > 0 !== errors.length > 0)
            disagreements.push({
              turn: turn.state.turn,
              refusals: walk.refusals.map(r => r.code),
              errors,
              actions: actions.map(a => `${a.type} ${JSON.stringify(a.data)}`),
            })
        }
      })
      expect(disagreements).toEqual([])
      expect(judged).toBeGreaterThan(0)
      expect(refused).toBeGreaterThan(0)
    }
  )
})

/**
 * Whether a plan ends with a stop at a station is the preview's alone to say
 * (the order tables hold the rest of these two turns to the engine): it must
 * offer the stop exactly when the engine docks.
 */
describe('the preview offers a dock exactly when the engine docks (RULES §Stations, Moored)', () => {
  /** Railgun bow; side-0 the rack. A Tanker card, so arriving at a station has a sale to offer. */
  const seat = (
    sector: number,
    ring: number,
    facing: 'prograde' | 'retrograde',
    rival: { ring: number; sector: number }
  ): GameState =>
    makeGameState([
      makePlayer('p1', { wellId: ALPHA, ring, sector, facing }, LOADOUTS.railRack, {
        missions: [tankerMission()],
      }),
      makePlayer('p2', { wellId: ALPHA, ...rival }),
    ])
  const shot = (subsystemId: SubsystemId): PlanStep => ({
    id: id(),
    kind: 'fire',
    subsystemId,
    targetId: 'p2',
    criticalTarget: 'engines',
    compensateRecoil: false,
    count: 1,
  })
  const NO_EXTRAS: PlanExtras = { repair: null, dockSale: null }

  it.each<[string, () => GameState, () => PlanStep[], boolean]>([
    [
      // Ring 3, sector 22, retrograde: a soft burn drifts two and drops onto the
      // station; the rival is beside it on ring 1, off the station.
      'a soft burn onto the station, then the rack',
      () => seat(22, 3, 'retrograde', { ring: 1, sector: 1 }),
      () => [
        { id: id(), kind: 'move', move: { kind: 'burn', intensity: 'soft', adjustment: 0 } },
        shot('side-0'),
      ],
      true,
    ],
    [
      // Ring 3, sector 0, prograde: the railgun's recoil drops it onto the station's
      // sector, and a coast at ring 2's speed carries it off.
      'the railgun recoiling onto the station, then a coast',
      () => seat(0, 3, 'prograde', { ring: 3, sector: 2 }),
      () => [shot('forward-0'), { id: id(), kind: 'move', move: { kind: 'coast', scoop: false } }],
      false,
    ],
    // On the station's ring a coast drifts 4: from sector 19 to 23, a sector short
    // of the station's centre and on the station; from 18 to 22, two short and off it.
    [
      'a coast that ends a sector short of the centre',
      () => seat(19, 2, 'prograde', { ring: 4, sector: 12 }),
      () => [{ id: id(), kind: 'move', move: { kind: 'coast', scoop: false } }],
      true,
    ],
    [
      'a coast that ends two sectors short of the centre',
      () => seat(18, 2, 'prograde', { ring: 4, sector: 12 }),
      () => [{ id: id(), kind: 'move', move: { kind: 'coast', scoop: false } }],
      false,
    ],
  ])('%s', (_label, build, plan, docks) => {
    const state = build()
    const steps = plan()
    const view = viewFor(state, 'p1')
    const me = view.me!
    const preview = previewPlan(view, me, steps, {})
    const result = executeTurn(state, planActions(me, steps, preview, NO_EXTRAS))
    expect(result.errors).toBeUndefined()
    expect(preview.dockOffer !== null).toBe(docks)
    expect(result.events.filter(e => e.type === 'docked')).toHaveLength(docks ? 1 : 0)
  })
})

/**
 * Piracy is a step in the sequence: the offer says whether the item is there
 * before the move (the ship shares the start's sector) or after it (the move
 * ends there), the step goes in where that holds, and the engine takes the
 * item the plan sends.
 */
describe('a seizure is offered where it can be taken, and placed there', () => {
  const coastStep = (): PlanStep => ({
    id: id(),
    kind: 'move',
    move: { kind: 'coast', scoop: false },
  })
  const NO_EXTRAS: PlanExtras = { repair: null, dockSale: null }

  it.each<[string, boolean, number]>([
    ['sharing the sector at the start: first, before the move', true, 0],
    ['one coast short: right after the move', false, 1],
  ])('%s', (_label, together, index) => {
    const base = alongside([piracyMission()], [deliverMission(ALPHA, BETA, 'deliver-p2')])
    const state = together ? withShip(base, 'p1', LANDING) : base
    const view = viewFor(state, 'p1')
    const me = view.me!
    const steps = [coastStep()]
    const offer = previewPlan(view, me, steps, {}).seizeOffer!
    expect(offer.items.map(i => i.before)).toEqual([together])

    const placed = [...steps]
    placed.splice(placementIndex(steps, offer.items[0]), 0, {
      id: id(),
      kind: 'seize',
      victimId: offer.items[0].victimId,
      cargoId: offer.items[0].cargoId,
    })
    expect(placed.findIndex(s => s.kind === 'seize')).toBe(index)
    const preview = previewPlan(view, me, placed, {})
    expect(preview.issues).toEqual([])
    const result = executeTurn(state, planActions(me, placed, preview, NO_EXTRAS))
    expect(result.errors).toBeUndefined()
    expect(result.events.filter(e => e.type === 'cargo_seized')).toHaveLength(1)

    // The other side of the move: the ship is not in the sector there.
    const wrong = [...placed].reverse()
    expect(previewPlan(view, me, wrong, {}).issues).toHaveLength(1)
    expect(
      executeTurn(state, planActions(me, wrong, previewPlan(view, me, wrong, {}), NO_EXTRAS)).errors
    ).toBeDefined()
  })

  // A quiet turn reaches nobody: the opening round, and a ship's turn back from Home.
  it.each<[string, (state: GameState) => GameState]>([
    ['in the first round', state => ({ ...state, turn: FIRST_TURN })],
    ['on the turn back from Home', state => withPlayer(state, 'p1', { recovering: true })],
  ])('nothing is offered %s, and a seizure sent anyway is refused', (_label, quiet) => {
    const state = quiet(
      withShip(
        alongside([piracyMission()], [deliverMission(ALPHA, BETA, 'deliver-p2')]),
        'p1',
        LANDING
      )
    )
    const view = viewFor(state, 'p1')
    const me = view.me!
    const coast = coastStep()
    expect(previewPlan(view, me, [coast], {}).seizeOffer).toBeNull()
    const cargoId = view.players.find(p => p.id === 'p2')!.hold[0].cargoId
    const steps: PlanStep[] = [{ id: id(), kind: 'seize', victimId: 'p2', cargoId }, coast]
    const preview = previewPlan(view, me, steps, {})
    expect(preview.issues).toHaveLength(1)
    expect(executeTurn(state, planActions(me, steps, preview, NO_EXTRAS)).errors).toBeDefined()
  })
})

/**
 * A survey, a salvage and an Escort marker are steps in the sequence, as a
 * seizure is: each is offered before the move when it holds where the turn
 * starts and after it when it holds where the move ends, goes in where that
 * holds, is sent with its place in the sequence, and is refused on the other
 * side of the move by both the preview and the engine.
 */
describe('a survey, a salvage and a marker are offered where they hold, and placed there', () => {
  const NO_EXTRAS: PlanExtras = { repair: null, dockSale: null }
  const SOFT: MoveChoice = { kind: 'burn', intensity: 'soft', adjustment: 0 }
  const COAST: MoveChoice = { kind: 'coast', scoop: false }
  const FAR = { wellId: BH, ring: 5, sector: 12 }
  type Kind = 'survey' | 'salvage' | 'mark'
  const ACTION: Record<Kind, PlayerAction['type']> = {
    survey: 'survey',
    salvage: 'salvage',
    mark: 'escort_mark',
  }
  const EVENT: Record<Kind, GameEventType> = {
    survey: 'data_acquired',
    salvage: 'wreck_salvaged',
    mark: 'escort_marked',
  }

  /** What the preview offers for a kind, each option with the step it puts in. */
  function offered(preview: PlanPreview, kind: Kind): Array<{ before: boolean; step: PlanStep }> {
    switch (kind) {
      case 'survey':
        return preview.surveyOffer
          ? [{ before: preview.surveyOffer.before, step: { id: id(), kind: 'survey' } }]
          : []
      case 'salvage':
        return (preview.salvageOffer?.wrecks ?? []).map(w => ({
          before: w.before,
          step: { id: id(), kind: 'salvage', wreckId: w.id, victimId: null },
        }))
      case 'mark':
        return (preview.markOffer?.carriers ?? []).map(c => ({
          before: c.before,
          step: { id: id(), kind: 'mark', carrierId: c.carrierId },
        }))
    }
  }

  /** A Salvage holder on the landing sector, and a wreck where `steps` leave it (or there). */
  const wreckFor = (move: MoveChoice | null): GameState => {
    const state = makeGameState([
      makePlayer('p1', LANDING, undefined, { missions: [salvageMission()] }),
      makePlayer('p2', FAR),
    ])
    const view = viewFor(state, 'p1')
    const where = move
      ? previewPlan(view, view.me!, [{ id: id(), kind: 'move', move }], {}).finalPosition.position
      : LANDING
    return { ...state, wrecks: [{ id: 'wreck-1', ...where }] }
  }
  const surveyor = (ring: number, facing: 'prograde' | 'retrograde'): GameState =>
    makeGameState([
      makePlayer('p1', { wellId: BH, ring, sector: 0, facing }, undefined, {
        missions: [surveyMission()],
      }),
      makePlayer('p2', FAR),
    ])
  const escorting = (): GameState =>
    alongside([escortMission()], [deliverMission(ALPHA, BETA, 'deliver-p2')])

  it.each<[string, () => GameState, MoveChoice, Kind, boolean]>([
    [
      'survey on the ring at the start: first',
      () => surveyor(SURVEY_RING, 'prograde'),
      SOFT,
      'survey',
      true,
    ],
    [
      'survey once a burn drops onto the ring: after the move',
      () => surveyor(SURVEY_RING + 1, 'retrograde'),
      SOFT,
      'survey',
      false,
    ],
    ['salvage the wreck on the start sector: first', () => wreckFor(null), SOFT, 'salvage', true],
    [
      'salvage the wreck the coast reaches: after the move',
      () => wreckFor(COAST),
      COAST,
      'salvage',
      false,
    ],
    ['mark a carrier on the start ring: first', escorting, SOFT, 'mark', true],
    [
      'mark a carrier the burn reaches: after the move',
      () => withShip(escorting(), 'p1', { ring: 2 }),
      SOFT,
      'mark',
      false,
    ],
    [
      'mark from a berth: only after the burn off it',
      () => {
        const state = escorting()
        const moored = withShip(state, 'p1', { ...berthOf(state, ALPHA), facing: 'prograde' })
        return withShip(moored, 'p2', { wellId: ALPHA, ring: 3, sector: 5 })
      },
      SOFT,
      'mark',
      false,
    ],
  ])('%s', (_label, build, move, kind, before) => {
    const state = build()
    const view = viewFor(state, 'p1')
    const me = view.me!
    const steps: PlanStep[] = [{ id: id(), kind: 'move', move }]
    const options = offered(previewPlan(view, me, steps, {}), kind)
    expect(options.map(o => o.before)).toEqual([before])

    const placed = [...steps]
    placed.splice(placementIndex(steps, options[0]), 0, options[0].step)
    expect(placed.findIndex(s => s.kind === kind)).toBe(before ? 0 : 1)
    const preview = previewPlan(view, me, placed, {})
    expect(preview.issues).toEqual([])
    const actions = planActions(me, placed, preview, NO_EXTRAS)
    const sequenced = actions.filter(a => a.sequence !== undefined)
    expect(sequenced.map(a => a.sequence)).toEqual(sequenced.map((_, i) => i + 1))
    expect(sequenced.findIndex(a => a.type === ACTION[kind])).toBe(before ? 0 : 1)
    const result = executeTurn(structuredClone(state), actions)
    expect(result.errors).toBeUndefined()
    expect(result.events.filter(e => e.type === EVENT[kind])).toHaveLength(1)

    // The other side of the move: it no longer holds there.
    const wrong = [...placed].reverse()
    const wrongPreview = previewPlan(view, me, wrong, {})
    expect(wrongPreview.issues).toHaveLength(1)
    expect(
      executeTurn(structuredClone(state), planActions(me, wrong, wrongPreview, NO_EXTRAS)).errors
    ).toBeDefined()
  })

  it.each<[string, () => GameState, Kind, boolean, (view: GameView) => PlanStep[]]>([
    [
      'a marker on a carrier just back from Home',
      () => withPlayer(escorting(), 'p2', { recovering: true }),
      'mark',
      false,
      () => [{ id: id(), kind: 'mark', carrierId: 'p2' }],
    ],
    [
      'two markers on one carrier',
      () =>
        alongside(
          [escortMission('escort-1'), escortMission('escort-2')],
          [deliverMission(ALPHA, BETA, 'deliver-p2')]
        ),
      'mark',
      true,
      () => [
        { id: id(), kind: 'mark', carrierId: 'p2' },
        { id: id(), kind: 'mark', carrierId: 'p2' },
      ],
    ],
    [
      'more marks than markers in hand',
      () =>
        alongside([escortMission()], [deliverMission(ALPHA, BETA, 'deliver-p2')], LANDING, [
          deliverMission(BETA, ALPHA, 'deliver-p3'),
        ]),
      'mark',
      true,
      () => [
        { id: id(), kind: 'mark', carrierId: 'p2' },
        { id: id(), kind: 'mark', carrierId: 'p3' },
      ],
    ],
    [
      'a marker on a carrier a seizure has just emptied',
      () =>
        withShip(
          alongside(
            [escortMission(), piracyMission()],
            [deliverMission(ALPHA, BETA, 'deliver-p2')]
          ),
          'p1',
          LANDING
        ),
      'mark',
      true,
      view => [
        {
          id: id(),
          kind: 'seize',
          victimId: 'p2',
          cargoId: view.players.find(p => p.id === 'p2')!.hold[0].cargoId,
        },
        { id: id(), kind: 'mark', carrierId: 'p2' },
      ],
    ],
    [
      'a survey off the survey ring',
      () => surveyor(SURVEY_RING + 2, 'prograde'),
      'survey',
      false,
      () => [{ id: id(), kind: 'survey' }],
    ],
    [
      'two surveys in a turn, with two cards',
      () =>
        withPlayer(surveyor(SURVEY_RING, 'prograde'), 'p1', {
          missions: [surveyMission('survey-1'), surveyMission('survey-2')],
        }),
      'survey',
      true,
      () => [
        { id: id(), kind: 'survey' },
        { id: id(), kind: 'survey' },
      ],
    ],
    [
      'a salvage with no Salvage card',
      () => withPlayer(wreckFor(null), 'p1', { missions: [] }),
      'salvage',
      false,
      () => [{ id: id(), kind: 'salvage', wreckId: 'wreck-1', victimId: null }],
    ],
    [
      'two salvages in a turn, with two cards',
      () => {
        const state = withPlayer(wreckFor(null), 'p1', {
          missions: [salvageMission('salvage-1'), salvageMission('salvage-2')],
        })
        return { ...state, wrecks: [...state.wrecks, { id: 'wreck-2', ...LANDING }] }
      },
      'salvage',
      true,
      () => [
        { id: id(), kind: 'salvage', wreckId: 'wreck-1', victimId: null },
        { id: id(), kind: 'salvage', wreckId: 'wreck-2', victimId: null },
      ],
    ],
  ])('%s: the preview objects and the engine refuses', (_label, build, kind, offers, stepsOf) => {
    const state = build()
    const view = viewFor(state, 'p1')
    const me = view.me!
    const coast: PlanStep = { id: id(), kind: 'move', move: COAST }
    expect(offered(previewPlan(view, me, [coast], {}), kind).length > 0).toBe(offers)
    const steps = [...stepsOf(view), coast]
    const preview = previewPlan(view, me, steps, {})
    expect(preview.issues).toHaveLength(1)
    expect(
      executeTurn(structuredClone(state), planActions(me, steps, preview, NO_EXTRAS)).errors
    ).toBeDefined()
  })
})

/**
 * A ship is settled the moment it dies, so a shot at a ship in the sector the
 * ship is in after the shot can leave a wreck for a salvage right after it.
 * The preview offers that salvage, naming no wreck, places it after the shot
 * and reports no issue: whether the shot kills is the dice's. The engine takes
 * the black box if it does and skips the salvage if it does not.
 */
describe('a salvage that counts on a kill', () => {
  const NO_EXTRAS: PlanExtras = { repair: null, dockSale: null }
  const COAST: PlanStep = { id: 'move', kind: 'move', move: { kind: 'coast', scoop: false } }
  const SHOT: PlanStep = {
    id: 'shot',
    kind: 'fire',
    subsystemId: 'side-0',
    targetId: 'p2',
    criticalTarget: 'engines',
    compensateRecoil: false,
    count: 1,
  }
  /** p1 (holding `missions`) and p2 (on `hull`) share the landing sector; a coast takes p1 off it. */
  const pointBlank = (hull: number, missions = [salvageMission()]): GameState =>
    withShip(
      makeGameState([
        makePlayer('p1', LANDING, undefined, { missions }),
        makePlayer('p2', LANDING),
      ]),
      'p2',
      { hitPoints: hull }
    )

  it.each<[string, () => GameState, boolean, GameEventType | null]>([
    [
      'after a shot that kills, the black box is taken',
      () => pointBlank(1),
      true,
      'wreck_salvaged',
    ],
    [
      'after a shot the ship survives, nothing is taken',
      () => pointBlank(10),
      true,
      'action_skipped',
    ],
    ['with no Salvage card, it is not offered', () => pointBlank(1, []), false, null],
  ])('%s', (_label, build, offers, event) => {
    const state = build()
    const view = viewFor(state, 'p1')
    const me = view.me!
    const kills = previewPlan(view, me, [SHOT, COAST], {}).salvageOffer?.kills ?? []
    if (!offers) {
      expect(kills).toEqual([])
      return
    }
    expect(kills).toEqual([{ victimId: 'p2', index: 1 }])
    const steps: PlanStep[] = [
      SHOT,
      { id: id(), kind: 'salvage', wreckId: null, victimId: 'p2' },
      COAST,
    ]
    const preview = previewPlan(view, me, steps, {})
    expect(preview.issues).toEqual([])
    const result = executeTurn(structuredClone(state), planActions(me, steps, preview, NO_EXTRAS))
    expect(result.errors).toBeUndefined()
    expect(result.events.map(e => e.type)).toContain(event)
  })

  it('moved before the shot, the preview objects: there is no wreck there yet', () => {
    const state = pointBlank(1)
    const view = viewFor(state, 'p1')
    const steps: PlanStep[] = [
      { id: id(), kind: 'salvage', wreckId: null, victimId: 'p2' },
      SHOT,
      COAST,
    ]
    expect(previewPlan(view, view.me!, steps, {}).issues).toHaveLength(1)
  })
})

/**
 * A fold (RULES §Movement, Fold) is the move a jump drive makes: the board
 * lights where it may land, the plan blocks until one is picked, and what
 * comes after it happens where it lands, exactly as the engine has it.
 */
describe('a fold', () => {
  const NO_EXTRAS: PlanExtras = { repair: null, dockSale: null }
  const DRIVE = 'side-2' as SubsystemId
  const folding = (from: Position, rival: Position = { wellId: BH, ring: 5, sector: 12 }) =>
    makeGameState([makePlayer('p1', from, LOADOUTS.jumpDrive), makePlayer('p2', rival)])
  const foldTo = (to: Position | null): PlanStep => ({
    id: id(),
    kind: 'move',
    move: { kind: 'fold', to },
  })
  const everySector: Position[] = GRAVITY_WELLS.flatMap(well =>
    well.rings.flatMap(ring =>
      Array.from({ length: SECTORS_PER_RING }, (_, sector) => ({
        wellId: well.id,
        ring: ring.ring,
        sector,
      }))
    )
  )
  const judgeFold = (state: GameState, steps: PlanStep[]) => {
    const view = viewFor(state, 'p1')
    const me = view.me!
    const preview = previewPlan(view, me, steps, {})
    const result = executeTurn(structuredClone(state), planActions(me, steps, preview, NO_EXTRAS))
    return { view, me, preview, errors: result.errors ?? [], result }
  }

  it.each<[string, () => GameState]>([
    ['from the black hole', () => folding({ wellId: BH, ring: 3, sector: 0 })],
    ['from Alpha', () => folding({ wellId: ALPHA, ring: 4, sector: 7 })],
    [
      'beside a station',
      () => {
        const berth = berthOf(folding({ wellId: ALPHA, ring: 4, sector: 7 }), ALPHA)
        return folding({ ...berth, sector: (berth.sector + 2) % SECTORS_PER_RING })
      },
    ],
  ])('lights exactly the sectors the referee takes, %s', (_label, build) => {
    const view = viewFor(build(), 'p1')
    const me = view.me!
    const table = tableOfView(view, me.ship)
    const accepted = everySector.filter(
      to =>
        refusalsFor(table, me, {
          playerId: 'p1',
          type: 'fold',
          sequence: 1,
          data: { wellId: to.wellId, ring: to.ring, sector: to.sector },
        }).length === 0
    )
    const lit = foldTargets(view, me, me.ship)
    expect(lit.length).toBeGreaterThan(0)
    expect(lit.length).toBe(accepted.length)
    expect(accepted.every(a => lit.some(t => samePosition(t, a)))).toBe(true)
  })

  it('blocks the turn until a sector is picked', () => {
    const { preview, me } = judgeFold(folding({ wellId: BH, ring: 3, sector: 0 }), [foldTo(null)])
    expect(preview.issues).toHaveLength(1)
    expect(planActions(me, [foldTo(null)], preview, NO_EXTRAS)).toEqual([])
  })

  it('refuses a fold from one planet to another, as the engine does', () => {
    const { preview, errors } = judgeFold(folding({ wellId: ALPHA, ring: 4, sector: 7 }), [
      foldTo({ wellId: BETA, ring: 3, sector: 5 }),
    ])
    expect(preview.issues.length).toBeGreaterThan(0)
    expect(errors.length).toBeGreaterThan(0)
  })

  it('fires a shot after it from where it lands, legal exactly when the engine says so', () => {
    const rival: Position = { wellId: GAMMA, ring: 3, sector: 10 }
    const state = folding({ wellId: BH, ring: 3, sector: 0 }, rival)
    const view = viewFor(state, 'p1')
    const landings = foldTargets(view, view.me!, view.me!.ship).filter(
      t => t.wellId === GAMMA && Math.abs(t.ring - rival.ring) <= 1
    )
    let legal = 0
    let refused = 0
    for (const landing of landings) {
      const steps: PlanStep[] = [
        foldTo(landing),
        {
          id: id(),
          kind: 'fire',
          subsystemId: 'side-0' as SubsystemId,
          targetId: 'p2',
          criticalTarget: 'engines' as SubsystemId,
          compensateRecoil: false,
          count: 1,
        },
      ]
      const { preview, errors } = judgeFold(state, steps)
      expect(preview.stepStart[1].position).toEqual(landing)
      expect(preview.issues.length > 0).toBe(errors.length > 0)
      if (errors.length > 0) refused++
      else legal++
    }
    expect(legal).toBeGreaterThan(0)
    expect(refused).toBeGreaterThan(0)
  })

  it('puts its cubes on the drive and the engines, spends its fuel and heats by both', () => {
    const state = folding({ wellId: BH, ring: 3, sector: 0 })
    const to: Position = { wellId: ALPHA, ring: 3, sector: 10 }
    const { preview, me, errors } = judgeFold(state, [foldTo(to)])
    expect(errors).toEqual([])
    const cubes = (sub: SubsystemId) => preview.loadout.find(s => s.id === sub)!.allocatedEnergy
    expect(cubes(DRIVE)).toBe(drawFor('jump_drive'))
    expect(cubes('engines')).toBe(foldEngines())
    expect(preview.projectedFuel).toBe(me.ship.reactionMass - foldFuel(me.ship))
    expect(preview.finalPosition.position).toEqual(to)
    expect(preview.finalPosition.facing).toBe(me.ship.facing)
    const coasting = previewPlan(
      viewFor(state, 'p1'),
      me,
      [{ id: id(), kind: 'move', move: { kind: 'coast', scoop: false } }],
      {}
    )
    const heat = (loadout: PlanPreview['loadout']) =>
      heatAtCheck({ ...me.ship, subsystems: loadout })
    expect(heat(preview.loadout) - heat(coasting.loadout)).toBe(6)
  })

  it.each<[string, (state: GameState) => GameState]>([
    ['with the fuel for it', state => state],
    ['short of fuel', state => withShip(state, 'p1', { reactionMass: baseFoldFuel() - 1 })],
    ['with the drive broken', state => withSub(state, 'p1', DRIVE, { isBroken: true })],
  ])('offers the Fold button exactly when the engine folds, %s', (_label, alter) => {
    const state = alter(folding({ wellId: BH, ring: 3, sector: 0 }))
    const steps = [foldTo({ wellId: BH, ring: 1, sector: 7 })]
    const { view, me, errors } = judgeFold(state, steps)
    expect(moveReadiness(view, me, steps, {}).foldReady.ok).toBe(errors.length === 0)
  })
})

/**
 * The event card in force (RULES §Events) as the plan reads it: a Wormhole's
 * crossing is a move the referee takes from a mouth and refuses elsewhere,
 * a hazard where the turn ends is billed as the referee bills it, and a
 * Penrose window fills the tank the plan projects as the referee fills it.
 */
describe('the event in force', () => {
  const NO_EXTRAS: PlanExtras = { repair: null, dockSale: null }
  const game = (from: Position, kind: Parameters<typeof withEventNow>[1], fuel?: number) => {
    const state = makeGameState([
      makePlayer('p1', from),
      makePlayer('p2', { wellId: BH, ring: 5, sector: 12 }),
    ])
    return withEventNow(
      fuel === undefined ? state : withShip(state, 'p1', { reactionMass: fuel }),
      kind
    )
  }
  const move = (choice: MoveChoice): PlanStep[] => [{ id: id(), kind: 'move', move: choice }]
  const judgeTurn = (state: GameState, steps: PlanStep[]) => {
    const view = viewFor(state, 'p1')
    const me = view.me!
    const preview = previewPlan(view, me, steps, {})
    const result = executeTurn(structuredClone(state), planActions(me, steps, preview, NO_EXTRAS))
    const after = result.gameState.players.find(p => p.id === 'p1')!
    return { view, me, preview, errors: result.errors ?? [], result, after }
  }

  it.each<[string, Position, boolean]>([
    ['from a mouth', { wellId: BH, ring: 3, sector: 5 }, true],
    ['from the far end of a mouth', { wellId: BH, ring: 3, sector: 6 }, true],
    ['off the mouths', { wellId: BH, ring: 3, sector: 9 }, false],
    ['on the mouth sectors of another ring', { wellId: BH, ring: 4, sector: 5 }, false],
  ])('takes a crossing %s exactly when the engine does', (_label, from, legal) => {
    const state = game(from, 'wormhole')
    const steps = move({ kind: 'cross' })
    const { view, me, preview, errors, after } = judgeTurn(state, steps)
    expect(moveReadiness(view, me, steps, {}).crossReady.ok).toBe(legal)
    expect(preview.issues.length === 0).toBe(legal)
    expect(errors.length === 0).toBe(legal)
    if (legal) {
      const out = crossTarget(view, from)!
      expect(samePosition(preview.finalPosition.position, out)).toBe(true)
      expect(samePosition(after.ship, out)).toBe(true)
    }
  })

  it.each<[string, 'prograde' | 'retrograde', boolean]>([
    ['facing prograde', 'prograde', false],
    ['facing retrograde, its rotation put in first', 'retrograde', true],
  ])(
    'takes a crossing of a pair still open after its card left Now, %s',
    (_label, facing, rotates) => {
      const pair = withEventNow(makeGameState([]), 'wormhole').openWormholes
      const state = {
        ...game({ wellId: BH, ring: 3, sector: 5, facing } as Position, 'quiet_sky'),
        openWormholes: pair,
      }
      const view = viewFor(state, 'p1')
      expect(moveReadiness(view, view.me!, move({ kind: 'cross' }), {}).crossReady.ok).toBe(true)
      const steps: PlanStep[] = [
        ...(rotates ? [{ id: id(), kind: 'rotate' } as PlanStep] : []),
        ...move({ kind: 'cross' }),
      ]
      const { errors, after } = judgeTurn(state, steps)
      expect(errors).toEqual([])
      expect(after.ship).toMatchObject({ wellId: ALPHA, ring: 3, sector: 5, facing: 'prograde' })
    }
  )

  it('offers no crossing while no wormhole is open', () => {
    const state = game({ wellId: BH, ring: 3, sector: 5 }, 'quiet_sky')
    const view = viewFor(state, 'p1')
    expect(crossTarget(view, view.me!.ship)).toBeNull()
    expect(moveReadiness(view, view.me!, move({ kind: 'cross' }), {}).crossReady.ok).toBe(false)
  })

  it.each<[string, Position, Parameters<typeof withEventNow>[1], boolean]>([
    [
      'no heat for a burst, which is no hazard',
      { wellId: BH, ring: 3, sector: 1 },
      'gamma_ray_burst',
      false,
    ],
    ['a radiation belt', { wellId: ALPHA, ring: 1, sector: 0 }, 'radiation_belt', true],
    ['tidal disruption', { wellId: BH, ring: 1, sector: 0 }, 'tidal_disruption', true],
    ['no tide above ring 1', { wellId: BH, ring: 2, sector: 0 }, 'tidal_disruption', false],
    [
      'no hazard where the turn ends',
      { wellId: ALPHA, ring: 2, sector: 0 },
      'radiation_belt',
      false,
    ],
  ])('bills %s as the engine does', (_label, from, kind, hits) => {
    const { preview, result } = judgeTurn(game(from, kind), move({ kind: 'coast', scoop: false }))
    const hit = result.events.find(e => e.type === 'hazard_hit')
    expect(hit !== undefined).toBe(hits)
    expect(preview.hazard).toEqual(
      hit?.type === 'hazard_hit' ? { kind: hit.kind, heat: hit.heat, hull: hit.toHull } : null
    )
  })

  // Alpha's burst beams are black hole sectors 5–6 and 17–18 on every ring.
  it.each<[string, Parameters<typeof withEventNow>[1], number, number, 'fire' | 'scan', boolean]>([
    ['a shot out of a burst', 'gamma_ray_burst', 6, 9, 'fire', false],
    ['a shot into a burst', 'gamma_ray_burst', 3, 5, 'fire', false],
    ['a shot with no burst', 'quiet_sky', 6, 9, 'fire', true],
    ['a scan out of a burst', 'gamma_ray_burst', 6, 8, 'scan', false],
    ['a scan into a burst', 'gamma_ray_burst', 3, 5, 'scan', false],
    ['a scan with no burst', 'quiet_sky', 3, 5, 'scan', true],
  ])(
    '%s reaches its target exactly when the engine takes it',
    (_label, kind, from, to, kindOfStep, reaches) => {
      const at = { wellId: BH, ring: 5, sector: from }
      const there = { wellId: BH, ring: 5, sector: to }
      const loadout = kindOfStep === 'fire' ? LOADOUTS.gunship : LOADOUTS.sensor
      const state = withEventNow(
        makeGameState([makePlayer('p1', at, loadout), makePlayer('p2', there)]),
        kind
      )
      const view = viewFor(state, 'p1')
      const me = view.me!
      const step: PlanStep =
        kindOfStep === 'fire'
          ? {
              id: id(),
              kind: 'fire',
              subsystemId: 'forward-0',
              targetId: 'p2',
              criticalTarget: 'engines',
              compensateRecoil: true,
              count: 1,
            }
          : { id: id(), kind: 'scan', targetId: 'p2', peekSlot: 'forward-0' }
      const targets = targetsInRange(
        view,
        me,
        step,
        { position: at, facing: 'prograde' },
        me.ship.subsystems,
        [{ id: 'p2', position: there }]
      )
      expect(targets.map(t => t.id)).toEqual(reaches ? ['p2'] : [])
      const { errors } = judgeTurn(state, [step])
      expect(errors.length === 0).toBe(reaches)
    }
  )

  it('projects the fuel a Penrose window gives as the engine gives it', () => {
    const state = game({ wellId: BH, ring: 2, sector: 0 }, 'penrose_window', 4)
    const steps = move({ kind: 'burn', intensity: 'medium', adjustment: 0 })
    const { preview, errors, after } = judgeTurn(state, steps)
    expect(errors).toEqual([])
    expect(after.ship.reactionMass).toBeGreaterThan(4)
    expect(preview.projectedFuel).toBe(after.ship.reactionMass)
  })
})
