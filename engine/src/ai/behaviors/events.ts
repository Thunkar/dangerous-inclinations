/**
 * The round event deck (RULES §Events), as the bots read it from the view's
 * two face-up slots: Now is in force for the rest of this round, so for the
 * bot's own turn, and Coming for its next one. Nothing further is known.
 *
 * - **Routes** run through the table the deck makes (`routeTable`): the
 *   movement planner may cross a wormhole while it is open and burn out of a
 *   Penrose window on the turn its card is in force, and a goal's route that ends a turn
 *   on a hazard short of its arrival is planned again round it when that
 *   costs at most {@link HAZARD_DETOUR_TURNS} more (`hazardCover`).
 * - **A landing** is priced (`landingCost`): a burst's or a belt's heat goes
 *   on the turn's check, Tidal disruption's hit through the walls the turn
 *   powers is hull, and a Magnetic storm's well costs the hull its shields
 *   would have kept (`exposureAt` with and without them).
 * - **A Penrose burn** is taken when it is on the way (`penroseMove`): the
 *   goal is no further from where it lands, or the turn files a survey's data
 *   from the event horizon, whose way is out.
 * - **A dodge** (`dodgeMove`) is one more candidate when every move the bot
 *   would make ends on the hazard in force: the cheapest burn off its cells.
 *
 * The storm on a target is read where walls are (the analyzer's
 * `shieldAbsorption`), and a derelict is a wreck like any other in
 * `view.wrecks`.
 */
import type { Position, Player } from '../../models/game.ts'
import { isQuietTurn } from '../../models/game.ts'
import { HAZARD_HEAT, TIDAL_DAMAGE, type EventCard } from '../../models/eventDeck.ts'
import { SHIELD_POINTS_PER_ENERGY } from '../../models/subsystems.ts'
import type { GameView } from '../../game/view.ts'
import { hazardAt, openAfter, shieldsDown } from '../../game/eventDeck.ts'
import { legalMoves, projectPosition } from '../../game/movement.ts'
import type { MovementPlan, PlannerAvoid, PlannerEvents } from '../movementPlanner/index.ts'
import { dockingAvoidance, planShipToTarget } from '../movementPlanner/index.ts'
import type { TacticalSituation } from '../types.ts'
import { exposureAt } from './exposure.ts'
import { afterFold } from './fold.ts'
import { goalTarget } from './missions.ts'
import { canSurvey } from '../../game/survey.ts'
import { burnChoice, type MovementChoice } from './positioning.ts'

/** Turns a goal's route may grow by to keep its turns off a hazard's cells. */
export const HAZARD_DETOUR_TURNS = 1
/** Turns a wormhole crossing must save on a goal's route to be worth its fuel and heat. */
export const CROSS_MIN_SAVING = 1

/** The event cards a route planned now runs under, or none when the table plays without the deck. */
export function routeEvents(view: GameView, me: Player): PlannerEvents | undefined {
  if (!view.events) return undefined
  const { now, coming } = view.eventSlots
  const open = view.openWormholes
  if (!now && !coming && open.length === 0) return undefined
  // Coming reaches Now before the bot's next turn: a Wormhole there opens its
  // mouths and a Collapse closes them all, for the rest of the route.
  const openLater = openAfter(
    open.map(c => c.id),
    coming
  ).map(id => (id === coming?.id ? coming : open.find(c => c.id === id)!))
  return { now, coming, open, openLater, quietNow: isQuietTurn(view.turn, me) }
}

/**
 * The table every route the bot plans runs through: no turn ends in a
 * station's docking reach short of its arrival (`dockingAvoidance`), and the
 * event cards in force open what moves they open.
 */
export function routeTable(view: GameView, me: Player, start: Position): PlannerAvoid {
  const docking = dockingAvoidance(view.stations, start)
  const events = routeEvents(view, me)
  return events ? { ...docking, events } : docking
}

/** `table` with the wormholes closed: the same route without a crossing. */
export function withoutCrossings(table: PlannerAvoid): PlannerAvoid {
  const events = table.events
  if (!events) return table
  return { ...table, events: { ...events, open: [], openLater: [] } }
}

/** Whether a route crosses a wormhole anywhere on it. */
export function crosses(plan: MovementPlan): boolean {
  return plan.steps.some(s => s.actionType === 'cross')
}

/**
 * The hazards a route's turns would end on: Now's cells on its first turn,
 * Coming's on its second. Null when neither slot holds a hazard.
 */
export function hazardCover(view: GameView): PlannerAvoid | null {
  if (!view.events) return null
  const { now, coming } = view.eventSlots
  if (!isHazard(now) && !isHazard(coming)) return null
  return {
    // Only a route's first two turns are covered; laid over a table, the
    // table's period keys the search (`avoidingHazards`).
    period: 1,
    covers: (pos, turn) =>
      (turn === 1 && hazardAt(now, pos) !== null) || (turn === 2 && hazardAt(coming, pos) !== null),
  }
}

/** `table` that also keeps the route's turns off the hazards in `cover`. */
export function avoidingHazards(table: PlannerAvoid, cover: PlannerAvoid): PlannerAvoid {
  return { ...table, covers: (pos, turn) => table.covers(pos, turn) || cover.covers(pos, turn) }
}

function isHazard(card: EventCard | null): boolean {
  return (
    card?.kind === 'gamma_ray_burst' ||
    card?.kind === 'radiation_belt' ||
    card?.kind === 'tidal_disruption'
  )
}

/** What the card in force costs a turn that ends at `at`. */
export interface LandingCost {
  /** Heat the hazard puts on the track before the check: a burst's or a belt's, or the points a wall soaks. */
  heat: number
  /** Hull the hazard takes, and the hull a storm's well costs by the bot's next turn. */
  hull: number
  /** The turn ends on the hazard's cells. */
  onHazard: boolean
}

const FREE: LandingCost = { heat: 0, hull: 0, onHazard: false }

/**
 * The card in force at a landing (RULES §Events). A hazard hits a ship whose
 * own turn ends on its cells, at its check: a moored ship and a ship on its
 * turn back are not hit. `shieldCubes` are the cubes the turn leaves on its
 * walls, which soak Tidal disruption's hit as a weapon's (a point a cube, the
 * points heat). In a Magnetic storm's well the walls do nothing, so the
 * landing costs the hull the table's fire puts through where shields would
 * have stopped it (`turnHeat` is the turn's heat, as exposure reads it).
 */
export function landingCost(
  situation: TacticalSituation,
  at: Position,
  shieldCubes: number,
  turnHeat: number
): LandingCost {
  const { me, view } = situation
  const now = view.eventSlots.now
  if (!view.events || !now) return FREE
  if (shieldsDown(now, at)) {
    const bare = exposureAt(situation, at, turnHeat, false).hullLoss
    const walled = exposureAt(situation, at, turnHeat, true).hullLoss
    return { heat: 0, hull: Math.max(0, bare - walled), onHazard: false }
  }
  // No hazard covers a station's ring, so only a turn back is spared.
  const hazard = hazardAt(now, at)
  if (!hazard || me.recovering) return FREE
  if (hazard.kind !== 'tidal_disruption') return { heat: HAZARD_HEAT, hull: 0, onHazard: true }
  const soaked = Math.min(TIDAL_DAMAGE, shieldCubes * SHIELD_POINTS_PER_ENERGY)
  return { heat: soaked, hull: TIDAL_DAMAGE - soaked, onHazard: true }
}

/**
 * A Penrose burn on the way (RULES §Events), or null: with the window in
 * force, the ship on its rings and its tank short of full, the outward burn
 * that gains most among those that leave the goal no further off. A burn is
 * on the way when the goal's route from where it lands, a turn later, is no
 * longer than the route the bot has; or when the turn takes a survey's data
 * on the event horizon (the survey is taken before the move), since the data
 * is filed at a station and every way to one is out.
 */
export function penroseMove(
  situation: TacticalSituation,
  goalMovement: MovementChoice | null
): MovementChoice | null {
  const { me, ship, status, view } = situation
  const now = view.eventSlots.now
  if (!view.events || now?.kind !== 'penrose_window') return null
  if (status.reactionMass >= status.maxReactionMass) return null
  if (goalMovement && goalMovement.kind === 'burn' && goalMovement.massCost < 0) return null
  const surveying = !isQuietTurn(view.turn, me) && canSurvey(me, status.position)
  const burns = legalMoves(ship, now)
    .burns.filter(b => b.penrose)
    .map(b => burnChoice(ship, b.intensity, b.facing, 0, now))
    .sort((a, b) => a.massCost - b.massCost)
  if (burns.length === 0) return null
  if (surveying) return burns[0]
  return burns.find(burn => onTheWay(situation, burn, 0)) ?? null
}

/**
 * Whether `move` keeps the goal's route: the goal is met where it lands, or
 * the route from there, a turn later, is at most `slack` turns longer than
 * the route the bot has. A patrol has nowhere to be, so any move keeps it
 * when `patrolKept`.
 */
function onTheWay(
  situation: TacticalSituation,
  move: MovementChoice,
  slack: number,
  patrolKept = false
): boolean {
  const { me, ship, status, view, currentGoal, opponents } = situation
  if (!currentGoal || currentGoal.type === 'patrol') return patrolKept
  const route = currentGoal.plan?.totalTurns
  const aim = goalTarget(currentGoal, me, view, opponents, status)
  if (!aim || route === undefined) return false
  const landed = {
    ...ship,
    ...projectPosition(ship, move.requiredFacing ?? ship.facing, move.preview),
    reactionMass: status.reactionMass - move.massCost,
  }
  const later = afterFold(aim.target)
  if (later.isMatch!(landed, 0)) return true
  const horizon = route - 1 + slack
  return horizon >= 1 && planShipToTarget(landed, later, horizon, aim.reserve) !== null
}

/**
 * One more move when every move the bot would make ends on the hazard in
 * force: the cheapest burn (in fuel, phasing included) whose landing is off
 * its cells. A burst's beams run across every ring, so off them is a phase.
 * It keeps the goal when the goal's route from where it lands is at most
 * {@link HAZARD_DETOUR_TURNS} longer (a patrol is kept by any move). Null
 * when no burn is off the cells, or the bot cannot burn.
 */
export function dodgeMove(
  situation: TacticalSituation,
  landings: Position[]
): { move: MovementChoice; onTheWay: boolean } | null {
  const { ship, view } = situation
  const now = view.eventSlots.now
  if (!view.events || !isHazard(now)) return null
  if (landings.length === 0 || !landings.every(at => hazardAt(now, at) !== null)) return null
  // Cheapest first: fuel (a soft burn, the least phasing), then no rotation.
  const options = legalMoves(ship, now).burns.flatMap(b => {
    const shifts: number[] = []
    for (let adj = b.adjustment.min; adj <= b.adjustment.max; adj++) shifts.push(adj)
    return shifts.map(adj => ({
      b,
      adj,
      choice: burnChoice(ship, b.intensity, b.facing, adj, now),
    }))
  })
  options.sort(
    (x, y) =>
      x.choice.massCost - y.choice.massCost ||
      Number(x.b.needsRotation) - Number(y.b.needsRotation) ||
      Math.abs(x.adj) - Math.abs(y.adj)
  )
  for (const { b, choice } of options) {
    if (hazardAt(now, projectPosition(ship, b.facing, choice.preview)) !== null) continue
    return { move: choice, onTheWay: onTheWay(situation, choice, HAZARD_DETOUR_TURNS, true) }
  }
  return null
}
