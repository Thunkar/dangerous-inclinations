/**
 * Goals. Each incomplete mission becomes a goal with a cheap turn estimate;
 * the cheapest (after urgency) is pursued and gets a real movement plan.
 * Eight mission types, plus three standing goals that no card names:
 *
 *   destroy_ship               → hunt: get weapons on the target
 *   deliver_cargo              → dock at pickup, then at delivery
 *   intercept_transmission     → shadow (scan range), then dock at the card's station
 *   survey                     → dive to black hole ring 1, then dock anywhere to file the data
 *   piracy                     → match orbits with a carrier in this well (or wait
 *                                on the lane arc they arrive through), then dock to sell
 *   tanker                     → no trip of its own: the fuel held back on every dock
 *                                plan, and the fast rings once the primary is in
 *   salvage                    → reach a wreck (planned where it will have
 *                                drifted to) for its black box, then dock anywhere to file it
 *   escort                     → match orbits with a carrier in this well, as the
 *                                pirate does, and mark it; once marked, ride along:
 *                                be in its well when it sells (in the black hole,
 *                                close enough to follow it through a lane)
 *   an opponent about to win    → interdict: meet them where their cargo must go
 *   broken systems / low hull  → dock at the nearest station (repairs)
 *   nothing at all             → patrol the black hole ring where the rivals are
 *
 * Interdiction is the one goal that is not about the bot's own hand. A race
 * for three points is also a race to stop whoever is ahead: a player two
 * points up with a crate aboard is one dock from the win, and their route
 * is public (see `danger.ts`). Shooting them there costs them the crate and
 * a turn whether or not anyone holds their Destroy card.
 */
import type { Player, Position } from '../../models/game.ts'
import type {
  DeliverCargoMission,
  DestroyShipMission,
  EscortMission,
  InterceptTransmissionMission,
  Mission,
  PiracyMission,
  SalvageMission,
  SurveyMission,
  TankerMission,
} from '../../models/missions.ts'
import {
  SCAN_SECTOR_RANGE,
  LOAD_CRATES,
  SELL_FUEL,
  SURVEY_RING,
  TANKER_FUEL,
  dataAboard,
  isPrimaryType,
} from '../../models/missions.ts'
import {
  BLACKHOLE_RINGS,
  BLACK_HOLE_ID,
  BLACK_HOLE_OUTER_RING,
  PLANETS,
  PLANET_OUTER_RING,
  STATION_RING,
  isPlanet,
  laneArrivalArc,
} from '../../models/gravityWells.ts'
import type { GameView } from '../../game/view.ts'
import { getStationForPlanet, isMooredAt } from '../../game/stations.ts'
import { positionOf, ringVelocity, sectorDistance } from '../../game/geometry.ts'
import { markedBy } from '../../game/escort.ts'
import { inScanRange } from '../../game/scan.ts'
import { salesOnArrival } from '../../game/docking.ts'
import { saleAllowedAt, saleBlocked } from './sales.ts'
import type { BotGoal, BotParameters, BotStatus, Opponent, OpponentDanger } from '../types.ts'
import { isOpenMission } from '../types.ts'
import type { MovementPlan, PlannerAvoid } from '../movementPlanner/index.ts'
import {
  anySectorOnRing,
  nearDriftingShip,
  orbitingTarget,
  planFromShip,
  planShipToTarget,
  planStationMeetUp,
  stationTarget,
  stopsInside,
} from '../movementPlanner/index.ts'
import type { PlannerTarget } from '../movementPlanner/index.ts'
import { CRITICAL_DANGER, INTERDICT_DANGER } from '../types.ts'
import {
  cheapTurnEstimate,
  laneArrivalTarget,
  planInterception,
  planetLane,
  stationPositionFor,
} from './danger.ts'
import { destroyTargetIds, isWeaponReady, volleyPotential, weaponRangeTarget } from './combat.ts'
import {
  CROSS_MIN_SAVING,
  HAZARD_DETOUR_TURNS,
  avoidingHazards,
  crosses,
  hazardCover,
  routeTable,
  withoutCrossings,
} from './events.ts'

/** Turns the chosen goal's plan may take. */
export const PLAN_TURNS = 12
const HUNT_PLAN_TURNS = 10
/** Ambushes are set further ahead than a chase: the meeting point is fixed. */
const INTERDICT_PLAN_TURNS = 14
/**
 * Turns of grace on an ambush. Arriving with the target is enough (the shot
 * happens on the way in), but arriving several turns after they have docked
 * is a wasted trip.
 */
const INTERDICT_SLACK = 2
/** Ring plus sector distance at which an opponent is close enough to simply chase. */
const INTERDICT_CHASE_RANGE = 6
/**
 * Urgency on the first step of a two-point card, so starting the primary
 * outranks a secondary at the same distance.
 *
 * The table plays to three points, and a hand is one two-point primary plus
 * two one-point secondaries: the secondaries alone are two points, so
 * the primary is not optional and the game cannot be won without it. Its
 * first step (the Intercept's scan, the Deliver's pickup) carried no
 * urgency, so the cheapest-first ranking sent the bot to its short
 * secondaries and left the primary until last, when the target had wandered
 * and the hull was worse.
 */
const PRIMARY_START_URGENCY = 1
/**
 * Fuel kept back for the run in to the station on a Tanker.
 *
 * The card hands in {@link TANKER_FUEL} on arrival, so the tank has to hold
 * that much when the ship makes port and the approach has to be paid for out
 * of what is left. One is a phase on the final burn: the estimate the goals
 * are ranked with counts turns, not fuel, so this is a margin rather than a
 * prediction; the reserve on the dock plan does the real accounting.
 */
const TANKER_APPROACH_FUEL = 1
/**
 * Sectors a coast has to be worth before a Tanker calls a ring a pump.
 *
 * The scoop takes the ring's velocity out of a coast, so a ring paying four a
 * turn fills an empty tank in three coasts and black hole ring 3 is one burn
 * off the lane ring the ship leaves by. The event horizon pays eight and
 * costs two more burns each way to reach and leave: ranked in turns the dive
 * read as cheap, which is how it became the first thing every seat did.
 */
const TANKER_FILL_VELOCITY = 4
/**
 * Turns within which a carrier is worth dropping everything for.
 *
 * A seizure is matched orbits with a ship that is running for a station, so
 * the chase only ever works from close by; further out the goal is still
 * ranked, at no urgency, and happens when nothing else wants the turn.
 *
 * Five, not three: measured on 30 games a row, three left the card at 11
 * completions per 100 kept against the 15 it managed when every chase carried
 * the urgency, and five puts it at 16 without touching the length of a game
 * or any other card. Half a well is still a chase worth making; the far side
 * of one never was.
 */
const PIRACY_CHASE_TURNS = 5
/**
 * Turns a Tanker's reserve may add to a dock trip before it stops being a
 * reserve and becomes a trip of its own.
 */
const TANKER_DETOUR_TURNS = 3
/**
 * Turns within which a wreck is worth a trip while the primary is open. The
 * pirate's number: a secondary may borrow half a well from the card the seat
 * cannot win without, and no more. Past the primary any wreck on the board
 * is a goal. Unlike a carrier a wreck does not run for a station, so it is
 * ranked at no urgency: the window only shuts if another salvager gets there
 * first.
 */
const SALVAGE_CHASE_TURNS = PIRACY_CHASE_TURNS

/**
 * Turns a job's station may lie beyond the nearest station and still be the
 * repair stop. Past it the ship repairs where it can and makes the job's trip
 * after.
 */
const REPAIR_DETOUR_TURNS = 3

/**
 * Turns a side goal may add to the primary's next step, whatever it is (a
 * pickup, a scan, a hunt, a delivery). Past it the primary goes first.
 */
const PRIMARY_DETOUR_TURNS = 1

/** Standing goal: a station for repairs, hull and a reload. */
export const REPAIR_GOAL_ID = 'repair'
/** Goal of last resort: go where the rivals are in the black hole. */
export const PATROL_GOAL_ID = 'patrol'
/** The ring a patrol prefers on a tie, and heads for with no rival in the black hole. */
const PATROL_RING = 3
/** Standing goal: stop the player who is about to win. */
const INTERDICT_GOAL_ID = 'interdict'

/**
 * The black hole ring a Tanker fills at: the nearest one whose coast is worth
 * {@link TANKER_FILL_VELOCITY} fuel, read off the ring table rather than
 * named. A ship in a planet well comes back through the outer ring, so that
 * is the ring it measures from.
 */
function tankerFillRing(from: Position): number {
  const ring = from.wellId === BLACK_HOLE_ID ? from.ring : BLACK_HOLE_OUTER_RING
  const rings = BLACKHOLE_RINGS.filter(r => r.velocity >= TANKER_FILL_VELOCITY).map(r => r.ring)
  return rings.sort((a, b) => Math.abs(a - ring) - Math.abs(b - ring) || a - b)[0] ?? SURVEY_RING
}

/** The two-point card somebody else set this seat, while it is still open. */
function primaryOutstanding(me: Player): boolean {
  return me.missions.some(m => !m.isCompleted && isPrimaryType(m.type))
}

/** A Tanker still to pump: every station this seat reaches wants the fuel aboard. */
function holdsTanker(me: Player): boolean {
  return me.missions.some(m => !m.isCompleted && m.type === 'tanker')
}

/** Whether this Salvage card's black box is in the hold. */
export function blackBoxAboard(me: Player, m: SalvageMission): boolean {
  return me.cargo.some(c => c.id === m.cargoId && c.isPickedUp)
}

/** The players an undone Intercept still has to scan (not for a card whose station is sold at). */
export function interceptTargetIds(me: Player): Set<string> {
  return new Set(
    me.missions.flatMap(m =>
      m.type === 'intercept_transmission' &&
      !m.isCompleted &&
      !dataAboard(me, m) &&
      saleBlocked(me, m) !== 'dead'
        ? [m.targetPlayerId]
        : []
    )
  )
}

/** Weapons that could actually be fired this trip (missiles need ammo). */
function usableWeapons(status: BotStatus) {
  return status.weapons.filter(isWeaponReady)
}

function nearestPlanet(
  view: GameView,
  from: Position,
  candidates: string[]
): { planetId: string; turns: number } | null {
  let best: { planetId: string; turns: number } | null = null
  for (const planetId of candidates) {
    const pos = stationPositionFor(view.stations, planetId)
    if (!pos) continue
    const turns = cheapTurnEstimate(from, pos)
    if (!best || turns < best.turns) best = { planetId, turns }
  }
  return best
}

/** What a dock goal knows about the ship: its hand, its hold, its tank and its berth. */
interface DockingSeat {
  me: Player
  status: BotStatus
}

/**
 * Whether a visit to `planetId`'s station is worth a trip for `sale`.
 *
 * A berth the ship already holds is never a destination: docking happens only
 * on arrival (RULES §Stations), so a goal "there" would be satisfied by sitting
 * still. A trip with no sale (a pickup, a repair) is worth it anywhere else. A
 * trip for a sale is a trip only to a station that would buy that card's item
 * from this seat (`saleAllowedAt`) and would offer it (`salesOnArrival`, read
 * with the tank as it is now).
 */
function worthVisiting(
  seat: DockingSeat,
  planetId: string,
  sale?: string,
  missionId?: string
): boolean {
  const { me, status } = seat
  if (status.moored && planetId === status.position.wellId) return false
  if (!sale) return true
  // Loading is no sale: a station sold at still loads.
  if (sale !== LOAD_CRATES && missionId !== undefined && !saleAllowedAt(me, planetId, missionId))
    return false
  const offer = salesOnArrival(
    {
      cargo: me.cargo,
      missions: me.missions,
      reactionMass: status.reactionMass,
      soldAt: me.soldAt,
    },
    planetId
  )
  return offer.options.some(o => o.sale === sale)
}

function dockGoal(
  view: GameView,
  seat: DockingSeat,
  missionId: string,
  planetId: string,
  description: string,
  urgency: number,
  dockSale?: string
): BotGoal | null {
  if (!worthVisiting(seat, planetId, dockSale, missionId)) return null
  const pos = stationPositionFor(view.stations, planetId)
  if (!pos) return null
  return {
    type: 'dock',
    missionId,
    description,
    planetId,
    ...(dockSale !== undefined ? { dockSale } : {}),
    estimatedTurns: cheapTurnEstimate(seat.status.position, pos),
    urgency,
  }
}

/**
 * The station of `candidates` the ship meets soonest by the route it would
 * fly (one forward search to whichever it reaches first, as `attachPlanToGoal`
 * plans a dock), else the nearest by the cheap estimate when none is in reach
 * of a plan. The route comes back with it, to be the goal's own (it is the
 * fastest meet with that station). By the estimate alone a goal could change planet every turn as
 * the ship circled the black hole, since the route flown toward one station
 * did not shorten its estimate. The soonest planned meet shortens by a turn
 * every turn the ship follows it, so the choice cannot go round in circles.
 */
function soonestStation(
  view: GameView,
  seat: DockingSeat,
  candidates: string[]
): { planetId: string; turns: number; plan?: MovementPlan } | null {
  const from = seat.status.position
  const targets = candidates.flatMap(planetId => {
    const station = getStationForPlanet(view.stations, planetId)
    return station ? [{ planetId, target: stationTarget(station) }] : []
  })
  if (targets.length === 0) return null
  const anyOf: PlannerTarget = {
    positionAt: targets[0].target.positionAt,
    isMatch: (pos, turn) => targets.some(t => t.target.isMatch!(pos, turn)),
    // The stations drift together.
    period: targets[0].target.period,
  }
  const plan = planShipToTarget(seat.me.ship, anyOf, PLAN_TURNS, 0, routeTable(view, seat.me, from))
  const met = plan && targets.find(t => t.target.isMatch!(plan.destination, plan.totalTurns))
  return met
    ? { planetId: met.planetId, turns: plan.totalTurns, plan }
    : nearestPlanet(view, from, candidates)
}

/** The soonest station worth a trip for `dockSale`, whichever planet it orbits. */
function dockAnywhereGoal(
  view: GameView,
  seat: DockingSeat,
  missionId: string,
  describe: (planetId: string) => string,
  urgency: number,
  dockSale?: string
): BotGoal | null {
  const candidates = PLANETS.map(p => p.id).filter(id =>
    worthVisiting(seat, id, dockSale, missionId)
  )
  const nearest = soonestStation(view, seat, candidates)
  if (!nearest) return null
  return {
    type: 'dock',
    missionId,
    description: describe(nearest.planetId),
    planetId: nearest.planetId,
    ...(dockSale !== undefined ? { dockSale } : {}),
    estimatedTurns: nearest.turns,
    ...(nearest.plan ? { plan: nearest.plan } : {}),
    urgency,
  }
}

/** Undocked opponents with anything aboard: prey for a pirate, a mark for an escort. */
function undockedCarriers(view: GameView, opponents: Opponent[]): Opponent[] {
  // Who is carrying is public (`PlayerView.hold`), and a moored ship
  // neither loses cargo nor takes a marker.
  return opponents.filter(o => o.player.hold.length > 0 && !isMooredAt(view.stations, o.position))
}

/**
 * Matched orbits with a carrier: the pirate's chase, which the escort flies
 * too. A carrier in this well is chased (at urgency while it is close enough
 * to catch, see {@link PIRACY_CHASE_TURNS}); with nobody in the well and the
 * primary in, the bot waits on the lane arc the nearest carrier's cargo has
 * to come through. `order` breaks ties between carriers the same distance
 * off; the nearest is always first.
 */
function carrierChaseGoal(
  view: GameView,
  from: Position,
  me: Player,
  mission: Mission,
  type: 'pirate' | 'escort',
  carriers: Opponent[],
  describe: (name: string) => string,
  order: (a: Opponent, b: Opponent) => number = () => 0
): BotGoal | null {
  // Only a carrier in the same well is a chase. The lanes are one-way
  // and the crate is already running for a station, so a chase that
  // starts a jump away arrives where somebody used to be: aimed at a
  // carrier's current sector anywhere on the map, it never closed.
  const prey = carriers
    .filter(o => o.sameWell)
    .sort(
      (a, b) =>
        cheapTurnEstimate(from, a.position) - cheapTurnEstimate(from, b.position) || order(a, b)
    )[0]
  if (prey) {
    const turns = cheapTurnEstimate(from, prey.position) + 1
    return {
      type,
      missionId: mission.id,
      description: describe(prey.player.name),
      targetPlayerId: prey.player.id,
      estimatedTurns: turns,
      // Ranked with the data's filing while the meeting is a turn or two
      // off (the window shuts the moment the carrier docks) and at no
      // urgency past that, so a crate on the far side of the well never
      // drags the bot off the card it has to finish.
      urgency: turns <= PIRACY_CHASE_TURNS ? 2 : 0,
    }
  }
  // Nobody in this well to chase. Once the primary is in, the bot goes and
  // stands where the cargo has to arrive: a planet's outbound lane lands on
  // one four-sector arc and there is no other door.
  if (primaryOutstanding(me)) return null
  const ambush = nearestPlanet(
    view,
    from,
    carriers
      .map(
        o =>
          o.danger.predictedPlanets[0] ?? (isPlanet(o.position.wellId) ? o.position.wellId : null)
      )
      .filter((id): id is string => id !== null)
  )
  if (!ambush) return null
  return {
    type,
    missionId: mission.id,
    description: `Wait for a carrier at ${ambush.planetId}`,
    planetId: ambush.planetId,
    estimatedTurns: ambush.turns,
    urgency: 0,
  }
}

/**
 * Escort, marker placed: ride along. The card pays only if this seat is in the
 * carrier's well when it sells (RULES §Missions), so the goal is that well;
 * in the black hole, where the carrier has not yet taken a lane, it is the
 * carrier itself, close enough to follow through whichever lane it takes. Its
 * destination is in its hand, so the bot follows rather than predicts.
 *
 * Ranked as the turns until the card can pay: the trip into the well, or the
 * carrier's own run to a station if that is longer (`danger.turnsToDelivery`,
 * read off the public board). A ride is a wait, not a trip: costed at the
 * trip alone it would read as free once the bot is in the well and hold it
 * there every turn, and the primary-detour rule in {@link computeGoals} would
 * never see what the wait costs. A carrier with nothing aboard has no sale
 * anyone can see coming and is no goal.
 */
function rideGoal(from: Position, mission: Mission, carrier: Opponent | undefined): BotGoal | null {
  if (!carrier || carrier.player.hold.length === 0) return null
  const well = carrier.position.wellId
  const reach =
    isPlanet(well) && from.wellId === well ? 0 : cheapTurnEstimate(from, carrier.position)
  const wait = Number.isFinite(carrier.danger.turnsToDelivery)
    ? carrier.danger.turnsToDelivery
    : reach
  const turns = Math.max(reach, wait)
  return {
    type: 'escort',
    missionId: mission.id,
    description: `Ride with ${carrier.player.name}`,
    targetPlayerId: carrier.player.id,
    estimatedTurns: turns,
    // The chase's window: a sale a few turns off is when the card pays.
    urgency: turns <= PIRACY_CHASE_TURNS ? 2 : 0,
  }
}

/**
 * The opponent worth diverting for, if any.
 *
 * Conditions, all from public information:
 *
 * - they carry an item: a crate, loot or data is a sale at a station
 *   everyone can predict, and a kill drops it. A leader with nothing aboard
 *   has no place it must be and loses nothing to a kill but a turn, so there
 *   is nothing to interdict;
 * - they are close enough to the win to score {@link INTERDICT_DANGER};
 * - the bot is not itself winning the race: if its own turns-to-win is no
 *   worse than theirs, racing beats fighting;
 * - it has a gun that can fire this trip (a volley their shields soak still
 *   strips the cubes, heats them and can land a critical that breaks what it
 *   names);
 * - and it can be where they have to be before they get there. Arriving two
 *   turns after the delivery is a trip for nothing.
 *
 * Ties break on the player id so the choice is deterministic.
 */
function interdictionTarget(
  opponents: Opponent[],
  from: Position,
  status: BotStatus,
  myDanger: OpponentDanger,
  /** Ships carrying this seat's own Escort markers: never shot at. */
  escorting: ReadonlySet<string> = new Set()
): Opponent | null {
  const weapons = usableWeapons(status)
  if (volleyPotential(weapons) <= 0) return null
  let best: Opponent | null = null
  for (const opponent of opponents) {
    if (escorting.has(opponent.player.id)) continue
    // At a berth with nowhere it has to go next: nothing to meet or shoot.
    if (opponent.safeAtBerth && opponent.danger.deliveryPosition === null) continue
    if (opponent.danger.crates + opponent.danger.data === 0) continue
    if (opponent.danger.score < INTERDICT_DANGER) continue
    if (myDanger.turnsToWin <= opponent.danger.turnsToWin) continue
    const meet = opponent.danger.deliveryPosition ?? opponent.position
    const nearby =
      opponent.sameWell && opponent.ringDistance + opponent.sectorDistance <= INTERDICT_CHASE_RANGE
    if (
      !nearby &&
      cheapTurnEstimate(from, meet) > opponent.danger.turnsToDelivery + INTERDICT_SLACK
    ) {
      continue
    }
    if (
      !best ||
      opponent.danger.score > best.danger.score ||
      (opponent.danger.score === best.danger.score && opponent.player.id < best.player.id)
    ) {
      best = opponent
    }
  }
  return best
}

/**
 * Where a bot with nothing to do goes: the black hole ring holding the most
 * rivals (ties to {@link PATROL_RING}, then the ring nearest it, then the
 * lower), at the sector of a rival on it with the most rivals in scan range
 * facing one way or the other (ties to the one nearest the bot, then the lower sector). With no
 * rival in the black hole, ring {@link PATROL_RING} at the sector the nearest
 * rival's way home lands on, or under the bot if there is no rival at all.
 */
function patrolTarget(from: Position, opponents: Opponent[]): Position {
  const inHole = opponents.filter(o => o.position.wellId === BLACK_HOLE_ID)
  if (inHole.length === 0) {
    const nearest = [...opponents].sort(
      (a, b) =>
        cheapTurnEstimate(from, a.position) - cheapTurnEstimate(from, b.position) ||
        (a.player.id < b.player.id ? -1 : 1)
    )[0]
    const lane = nearest ? planetLane(nearest.position.wellId, 'inbound') : undefined
    const sector = lane ? laneArrivalArc(lane).startSector : from.sector
    return { wellId: BLACK_HOLE_ID, ring: PATROL_RING, sector }
  }
  const onRing = (ring: number) => inHole.filter(o => o.position.ring === ring)
  const ring = [...new Set(inHole.map(o => o.position.ring))].sort(
    (a, b) =>
      onRing(b).length - onRing(a).length ||
      Math.abs(a - PATROL_RING) - Math.abs(b - PATROL_RING) ||
      a - b
  )[0]
  const rivals = onRing(ring)
  // The scan's box points one way along the ring at a time, and the patrol
  // turns the ship to whichever way holds more of them.
  const within = (sector: number) =>
    Math.max(
      ...(['prograde', 'retrograde'] as const).map(
        facing =>
          rivals.filter(o =>
            inScanRange({ wellId: BLACK_HOLE_ID, ring, sector, facing }, o.position)
          ).length
      )
    )
  const sector = rivals
    .map(o => o.position.sector)
    .sort(
      (a, b) =>
        within(b) - within(a) ||
        sectorDistance(from.sector, a) - sectorDistance(from.sector, b) ||
        a - b
    )[0]
  return { wellId: BLACK_HOLE_ID, ring, sector }
}

/** What every goal is read from: the seat, where it is and the rivals it sees. */
interface GoalContext {
  view: GameView
  me: Player
  status: BotStatus
  opponents: Opponent[]
  from: Position
  seat: DockingSeat
  opponent: (id: string) => Opponent | undefined
}

export function computeGoals(
  view: GameView,
  me: Player,
  status: BotStatus,
  opponents: Opponent[],
  myDanger: OpponentDanger,
  parameters: BotParameters
): BotGoal[] {
  const ctx: GoalContext = {
    view,
    me,
    status,
    opponents,
    from: status.position,
    seat: { me, status },
    opponent: id => opponents.find(o => o.player.id === id),
  }

  const missionGoals: BotGoal[] = []
  for (const mission of me.missions) {
    if (!isOpenMission(mission)) continue
    // A card with no station left to sell at is dead, and a secondary whose
    // only stations left are the primary's waits (behaviors/sales.ts).
    if (saleBlocked(me, mission) !== null) continue
    const goal = missionGoal(ctx, mission)
    if (goal) missionGoals.push(goal)
  }

  const goals = keepPrimaryFirst(ctx, missionGoals)
  const interdict = interdictGoal(ctx, myDanger, goals)
  if (interdict) goals.push(interdict)
  const repair = repairGoal(ctx, parameters, goals)
  if (repair) goals.push(repair)

  // Nothing else to do: go where the rivals are. A station visit would do
  // nothing here (repairs and every cargo job have goals of their own), and
  // the black hole is where carriers, wrecks and targets turn up.
  if (goals.length === 0) {
    goals.push({
      type: 'patrol',
      missionId: PATROL_GOAL_ID,
      description: 'Patrol the black hole',
      estimatedTurns: cheapTurnEstimate(ctx.from, patrolTarget(ctx.from, opponents)),
      urgency: 0,
    })
  }

  goals.sort((a, b) => goalPriority(a) - goalPriority(b))
  return goals
}

/** The goal an open card sets, if it sets one now. */
function missionGoal(ctx: GoalContext, mission: Mission): BotGoal | null {
  switch (mission.type) {
    case 'destroy_ship':
      return destroyGoal(ctx, mission)
    case 'deliver_cargo':
      return deliverGoal(ctx, mission)
    case 'intercept_transmission':
      return interceptGoal(ctx, mission)
    case 'piracy':
      return piracyGoal(ctx, mission)
    case 'tanker':
      return tankerGoal(ctx, mission)
    case 'survey':
      return surveyGoal(ctx, mission)
    case 'salvage':
      return salvageGoal(ctx, mission)
    case 'escort':
      return escortGoal(ctx, mission)
  }
}

function destroyGoal(ctx: GoalContext, mission: DestroyShipMission): BotGoal | null {
  const target = ctx.opponent(mission.targetPlayerId)
  if (!target || usableWeapons(ctx.status).length === 0) return null
  // A target with cargo aboard has to dock, and everyone can see where:
  // the hunt is a wait at a known place rather than a search.
  const meet = target.danger.deliveryPosition ?? target.position
  const predictable = target.danger.deliveryPosition !== null
  // A ship at a berth cannot be fired at (RULES §Stations): with nowhere
  // it has to go next, the hunt is no hurry until it casts off.
  const sheltered = target.safeAtBerth && !predictable
  return {
    type: 'hunt',
    missionId: mission.id,
    description: `Destroy ${target.player.name}`,
    targetPlayerId: target.player.id,
    estimatedTurns: cheapTurnEstimate(ctx.from, meet) + (predictable ? 2 : 4),
    urgency: sheltered ? 0 : target.danger.score >= INTERDICT_DANGER ? 3 : predictable ? 1 : 0,
  }
}

function deliverGoal(ctx: GoalContext, mission: DeliverCargoMission): BotGoal | null {
  const crate = ctx.me.cargo.find(c => c.missionId === mission.id)
  const inHand = crate?.isPickedUp ?? false
  // A visit does one thing: the pickup loads, the delivery sells the crate.
  const planetId = inHand ? mission.deliveryPlanetId : mission.pickupPlanetId
  return dockGoal(
    ctx.view,
    ctx.seat,
    mission.id,
    planetId,
    inHand ? `Deliver crate to ${planetId}` : `Pick up crate at ${planetId}`,
    inHand ? 2 : PRIMARY_START_URGENCY,
    inHand ? mission.cargoId : LOAD_CRATES
  )
}

function interceptGoal(ctx: GoalContext, mission: InterceptTransmissionMission): BotGoal | null {
  if (dataAboard(ctx.me, mission)) {
    // The card names the station the transmission is filed at.
    return dockGoal(
      ctx.view,
      ctx.seat,
      mission.id,
      mission.deliveryPlanetId,
      `File the transmission at ${mission.deliveryPlanetId}`,
      2,
      mission.dataCargoId
    )
  }
  const target = ctx.opponent(mission.targetPlayerId)
  if (!target || ctx.status.sensors.every(s => s.isBroken)) return null
  return {
    type: 'shadow',
    missionId: mission.id,
    description: `Scan ${target.player.name}`,
    targetPlayerId: target.player.id,
    estimatedTurns: cheapTurnEstimate(ctx.from, target.position) + 1,
    urgency: PRIMARY_START_URGENCY,
  }
}

function piracyGoal(ctx: GoalContext, mission: PiracyMission): BotGoal | null {
  // Loot rides as the card's item whatever was seized, and sells at any
  // station.
  const loot = ctx.me.cargo.find(c => c.missionId === mission.id)
  if (loot?.isPickedUp) {
    return dockAnywhereGoal(
      ctx.view,
      ctx.seat,
      mission.id,
      planetId => `Sell the loot at ${planetId}`,
      2,
      loot.id
    )
  }
  // Any item counts: data is loot like a crate.
  return carrierChaseGoal(
    ctx.view,
    ctx.from,
    ctx.me,
    mission,
    'pirate',
    undockedCarriers(ctx.view, ctx.opponents),
    name => `Take ${name}'s cargo`
  )
}

function tankerGoal(ctx: GoalContext, mission: TankerMission): BotGoal | null {
  const { from, status } = ctx
  // No trip of its own while the primary is open. The fuel is a sale a
  // visit may make when it has nothing else to do (a repair stop), so
  // the reserve rides on those trips (`attachPlanToGoal`); a visit that
  // loads or sells an item does that instead.
  if (primaryOutstanding(ctx.me)) {
    // No trip of its own, but a station in the well the ship is
    // already in, with the fuel aboard, is on the way.
    if (!isPlanet(from.wellId) || status.reactionMass < TANKER_FUEL) return null
    return dockGoal(
      ctx.view,
      ctx.seat,
      mission.id,
      from.wellId,
      `Pump the fuel in at ${from.wellId}`,
      0,
      SELL_FUEL
    )
  }
  // The fuel is pumped on arrival, so the tank has to still hold it
  // when the ship gets there: below that, the trip is to the fast rings
  // and the scoop (the planner takes the fuel out of a coast).
  if (status.reactionMass < TANKER_FUEL + TANKER_APPROACH_FUEL) {
    return {
      type: 'tanker',
      missionId: mission.id,
      description: 'Fill the tank at the fast rings',
      estimatedTurns: cheapTurnEstimate(from, {
        wellId: BLACK_HOLE_ID,
        ring: tankerFillRing(from),
        sector: from.sector,
      }),
      urgency: 0,
    }
  }
  return dockAnywhereGoal(
    ctx.view,
    ctx.seat,
    mission.id,
    planetId => `Pump the fuel in at ${planetId}`,
    2,
    SELL_FUEL
  )
}

function surveyGoal(ctx: GoalContext, mission: SurveyMission): BotGoal | null {
  if (dataAboard(ctx.me, mission)) {
    // Data is filed at whatever station comes next.
    return dockAnywhereGoal(
      ctx.view,
      ctx.seat,
      mission.id,
      planetId => `File the data at ${planetId}`,
      2,
      mission.dataCargoId
    )
  }
  return {
    type: 'survey',
    missionId: mission.id,
    description: 'Survey the event horizon',
    estimatedTurns: cheapTurnEstimate(ctx.from, {
      wellId: BLACK_HOLE_ID,
      ring: SURVEY_RING,
      sector: ctx.from.sector,
    }),
    urgency: 0,
  }
}

function salvageGoal(ctx: GoalContext, mission: SalvageMission): BotGoal | null {
  // The black box is data for any station, filed like a Survey's.
  if (blackBoxAboard(ctx.me, mission)) {
    return dockAnywhereGoal(
      ctx.view,
      ctx.seat,
      mission.id,
      planetId => `File the black box at ${planetId}`,
      2,
      mission.cargoId
    )
  }
  // Any wreck will do, a moored ship's included.
  const wreck = ctx.view.wrecks
    .map(w => ({ wreck: w, turns: cheapTurnEstimate(ctx.from, positionOf(w)) }))
    .filter(w => !primaryOutstanding(ctx.me) || w.turns <= SALVAGE_CHASE_TURNS)
    .sort((a, b) => a.turns - b.turns || (a.wreck.id < b.wreck.id ? -1 : 1))[0]
  if (!wreck) return null
  return {
    type: 'salvage',
    missionId: mission.id,
    description: `Salvage the wreck at ${wreck.wreck.wellId} R${wreck.wreck.ring}`,
    wreckId: wreck.wreck.id,
    estimatedTurns: wreck.turns,
    urgency: 0,
  }
}

function escortGoal(ctx: GoalContext, mission: EscortMission): BotGoal | null {
  // A marker out pays only with this seat in the carrier's well at the
  // sale: ride along. Read off `opponents`, not the undocked carriers:
  // a carrier at a berth is where the sale happens.
  if (mission.markedPlayerId !== null)
    return rideGoal(ctx.from, mission, ctx.opponent(mission.markedPlayerId))
  // Each Escort marks a different ship, and a ship this seat means to
  // destroy is no escort: the bot never shoots a ship it escorts.
  const escorting = markedBy(ctx.me)
  const prey = destroyTargetIds(ctx.me)
  const carriers = undockedCarriers(ctx.view, ctx.opponents).filter(
    o => !escorting.has(o.player.id) && !prey.has(o.player.id)
  )
  // Nearest first, as the pirate; between two as near, the one whose
  // cargo is closer to its station, since that is when the card pays.
  return carrierChaseGoal(
    ctx.view,
    ctx.from,
    ctx.me,
    mission,
    'escort',
    carriers,
    name => `Escort ${name}`,
    (a, b) =>
      a.danger.turnsToDelivery - b.danger.turnsToDelivery || (a.player.id < b.player.id ? -1 : 1)
  )
}

/**
 * The primary is two points and the game is not won without it, so a side
 * goal is taken only when going there first delays the primary's next step
 * (the pickup, the scan, the hunt, the delivery) by at most
 * PRIMARY_DETOUR_TURNS. Before this held for the delivery only, a data
 * carrier in reach made every Escort and Piracy chase outrank the start of
 * the primary, and in the black hole there is always one.
 */
function keepPrimaryFirst(ctx: GoalContext, goals: BotGoal[]): BotGoal[] {
  const { view, me } = ctx
  const carry = goals.find(g =>
    me.missions.some(m => m.id === g.missionId && isPrimaryType(m.type))
  )
  const destination = (g: BotGoal): Position | null => {
    if (g.planetId) return stationPositionFor(view.stations, g.planetId) ?? null
    if (g.targetPlayerId) return ctx.opponent(g.targetPlayerId)?.position ?? null
    const wreck = g.wreckId && view.wrecks.find(w => w.id === g.wreckId)
    return wreck ? positionOf(wreck) : null
  }
  const carryStation = carry && destination(carry)
  if (!carry || !carryStation) return goals
  return goals.filter(g => {
    if (g === carry) return true
    const to = destination(g)
    if (!to) return true
    const detour = g.estimatedTurns + cheapTurnEstimate(to, carryStation) - carry.estimatedTurns
    return detour <= PRIMARY_DETOUR_TURNS
  })
}

/**
 * Interdiction: no card names this, the scoreboard does. A player one
 * card from the win with cargo aboard wins on their next dock unless someone
 * meets them there. It is only worth the detour while the detour is no
 * longer than the bot's own next card: a turn spent away from a delivery
 * that was about to land is a turn given to everyone else at the table.
 */
function interdictGoal(
  ctx: GoalContext,
  myDanger: OpponentDanger,
  goals: BotGoal[]
): BotGoal | null {
  const { me, from } = ctx
  const prey = interdictionTarget(ctx.opponents, from, ctx.status, myDanger, markedBy(me))
  if (!prey || destroyTargetIds(me).has(prey.player.id)) return null
  const meet = prey.danger.deliveryPosition ?? prey.position
  const detour = cheapTurnEstimate(from, meet)
  const ownNext = goals.reduce((best, g) => Math.min(best, g.estimatedTurns), Infinity)
  if (detour <= ownNext + INTERDICT_SLACK) {
    return {
      type: 'interdict',
      missionId: INTERDICT_GOAL_ID,
      description: `Interdict ${prey.player.name} (${prey.danger.points} points, ${prey.danger.crates + prey.danger.data} aboard)`,
      targetPlayerId: prey.player.id,
      estimatedTurns: detour,
      urgency: prey.danger.score >= CRITICAL_DANGER ? 4 : 2,
    }
  }
  return null
}

/**
 * Repair: docking fixes every broken subsystem, restores hull and reloads.
 * Every dock repairs, so a station the ship has a job at is the repair
 * stop when it is not much further than the nearest one: the job's trip
 * takes the repair's urgency instead of a second trip being made (that
 * goal in `goals` is marked, and no repair goal is returned).
 */
function repairGoal(ctx: GoalContext, parameters: BotParameters, goals: BotGoal[]): BotGoal | null {
  const { status } = ctx
  if (!(status.brokenSubsystems.length > 0 || status.hull <= parameters.repairHullThreshold))
    return null
  const urgency =
    status.brokenSubsystems.length > 0 && status.hull <= parameters.repairHullThreshold ? 4 : 3
  const goal = dockAnywhereGoal(
    ctx.view,
    ctx.seat,
    REPAIR_GOAL_ID,
    planetId => `Repair at ${planetId}`,
    urgency
  )
  const job = goals
    .filter(g => g.type === 'dock')
    .reduce<BotGoal | null>(
      (best, g) => (!best || g.estimatedTurns < best.estimatedTurns ? g : best),
      null
    )
  if (goal && job && job.estimatedTurns <= goal.estimatedTurns + REPAIR_DETOUR_TURNS) {
    job.urgency = Math.max(job.urgency, urgency)
    job.repairs = true
    return null
  }
  return goal
}

/** An Escort goal aimed at a ship this seat's own marker is on: a ride (`rideGoal`). */
function isRide(me: Player, goal: BotGoal): boolean {
  return (
    goal.type === 'escort' &&
    goal.targetPlayerId !== undefined &&
    markedBy(me).has(goal.targetPlayerId)
  )
}

/** Lower is pursued first. */
function goalPriority(goal: BotGoal): number {
  return goal.estimatedTurns - goal.urgency * 3
}

export function selectCurrentGoal(goals: BotGoal[]): BotGoal | null {
  return goals[0] ?? null
}

/**
 * The route of a ride: into the carrier's planet well (a lane lands on its
 * outer ring), and once in it, a coast on the ring the ship is on, since
 * presence is the well and not the sector (a burn would spend fuel to stay
 * where the card already counts it). In the black hole, near the carrier on
 * its ring, so a jump it makes can be followed.
 */
function ridePlan(
  ship: Player['ship'],
  from: Position,
  carrier: Position,
  avoid: PlannerAvoid
): ReturnType<typeof planFromShip> {
  if (isPlanet(carrier.wellId)) {
    const ring = from.wellId === carrier.wellId ? from.ring : PLANET_OUTER_RING
    return planShipToTarget(ship, anySectorOnRing(carrier.wellId, ring), PLAN_TURNS, 0, avoid)
  }
  return (
    planShipToTarget(
      ship,
      nearDriftingShip(carrier, SCAN_SECTOR_RANGE),
      HUNT_PLAN_TURNS,
      0,
      avoid
    ) ?? planFromShip(ship, carrier, 'fastest', PLAN_TURNS, avoid)
  )
}

/**
 * Fuel a dock goal's route holds back: a Tanker's, on a trip whose visit may
 * sell the fuel, to a station that would buy it (`attachPlanToGoal`).
 */
function dockReserve(me: Player, goal: BotGoal): number {
  const fuelVisit = goal.dockSale === undefined || goal.dockSale === SELL_FUEL
  const tanker = me.missions.find(m => m.type === 'tanker' && !m.isCompleted)
  const fuelSells = tanker !== undefined && saleAllowedAt(me, goal.planetId!, tanker.id)
  return holdsTanker(me) && fuelVisit && fuelSells ? TANKER_FUEL : 0
}

/**
 * Where the chosen goal's route aims, as a planner target, and the fuel it
 * must arrive with: the precise target of `attachPlanToGoal`, without its
 * coarse fallbacks. A fold (behaviors/fold.ts) plans the rest of the trip to
 * it. Null for a patrol, which has nowhere in particular to be, and for a
 * goal whose station, wreck or ship is gone.
 */
export function goalTarget(
  goal: BotGoal,
  me: Player,
  view: GameView,
  opponents: Opponent[],
  status: BotStatus
): { target: PlannerTarget; reserve: number } | null {
  const aim = (target: PlannerTarget, reserve = 0) => ({ target, reserve })
  const ship = (id: string | undefined) => opponents.find(o => o.player.id === id)
  switch (goal.type) {
    case 'dock': {
      const station = getStationForPlanet(view.stations, goal.planetId!)
      return station ? aim(stationTarget(station), dockReserve(me, goal)) : null
    }
    case 'survey':
      return aim(anySectorOnRing(BLACK_HOLE_ID, SURVEY_RING))
    case 'tanker':
      return aim(anySectorOnRing(BLACK_HOLE_ID, tankerFillRing(status.position)))
    case 'salvage': {
      const wreck = view.wrecks.find(w => w.id === goal.wreckId)
      if (!wreck) return null
      const start = positionOf(wreck)
      return aim(orbitingTarget(start, ringVelocity(start.wellId, start.ring)))
    }
    case 'pirate':
    case 'escort': {
      if (!goal.targetPlayerId && goal.planetId) return aim(laneArrivalTarget(goal.planetId))
      const prey = ship(goal.targetPlayerId)
      if (!prey) return null
      if (!isRide(me, goal)) return aim(nearDriftingShip(prey.position, 0))
      const carrier = prey.position
      if (!isPlanet(carrier.wellId)) return aim(nearDriftingShip(carrier, SCAN_SECTOR_RANGE))
      const ring =
        status.position.wellId === carrier.wellId ? status.position.ring : PLANET_OUTER_RING
      return aim(anySectorOnRing(carrier.wellId, ring))
    }
    case 'patrol':
      return null
    case 'shadow': {
      const target = ship(goal.targetPlayerId)
      return target ? aim(nearDriftingShip(target.position, SCAN_SECTOR_RANGE)) : null
    }
    case 'hunt':
    case 'interdict': {
      const target = ship(goal.targetPlayerId)
      return target ? aim(weaponRangeTarget(usableWeapons(status), target.position)) : null
    }
  }
}

/**
 * Give the chosen goal a real movement plan, through the table the event
 * deck makes (behaviors/events.ts): a wormhole crossing is kept only when it
 * saves {@link CROSS_MIN_SAVING} turns on the route without it, and a route
 * that ends a turn on a hazard short of its arrival is planned again round
 * it, kept when it is at most {@link HAZARD_DETOUR_TURNS} longer.
 */
export function attachPlanToGoal(
  goal: BotGoal,
  me: Player,
  view: GameView,
  opponents: Opponent[],
  status: BotStatus
): BotGoal {
  // No route stops at a station on the way: a turn ending in docking reach docks.
  let table = routeTable(view, me, status.position)
  const plan = (avoid: PlannerAvoid, again = false) =>
    planGoal(again ? { ...goal, plan: undefined } : goal, me, view, opponents, status, avoid)
  let planned = plan(table)
  if (planned.plan && crosses(planned.plan)) {
    const plain = plan(withoutCrossings(table), true)
    if (plain.plan && plain.plan.totalTurns - planned.plan.totalTurns < CROSS_MIN_SAVING) {
      planned = plain
      table = withoutCrossings(table)
    }
  }
  const hazards = hazardCover(view)
  if (hazards && planned.plan && stopsInside(planned.plan, hazards)) {
    const dodging = plan(avoidingHazards(table, hazards), true)
    if (
      dodging.plan &&
      !stopsInside(dodging.plan, hazards) &&
      dodging.plan.totalTurns <= planned.plan.totalTurns + HAZARD_DETOUR_TURNS
    )
      planned = dodging
  }
  return planned
}

/**
 * The chosen goal's route through `avoid`. Falls back to coarser targets
 * when the precise one is out of reach within the planning horizon, so the
 * bot still moves in the right direction.
 */
function planGoal(
  goal: BotGoal,
  me: Player,
  view: GameView,
  opponents: Opponent[],
  status: BotStatus,
  avoid: PlannerAvoid
): BotGoal {
  const ship = me.ship
  const planned = (plan: ReturnType<typeof planFromShip>): BotGoal =>
    plan ? { ...goal, plan, estimatedTurns: plan.totalTurns } : goal

  switch (goal.type) {
    case 'dock': {
      const station = getStationForPlanet(view.stations, goal.planetId!)
      if (!station) return goal
      // A seat holding a Tanker arrives with the fuel if there is any route
      // that does, on a trip whose visit may sell the fuel, to a station that
      // would buy it: the Tanker's own trip, or a stop with nothing else to
      // do. A trip to load or sell an item does that instead, so a reserve
      // there would never pump. The fastest route burns the tank down and pumps
      // nothing; the same search with the fuel held back coasts in instead.
      // Fastest when no such route exists.
      const reserve = dockReserve(me, goal)
      // A dock at whichever station is soonest came with its fastest route.
      const fastest = goal.plan
        ? { plan: goal.plan, totalTurns: goal.plan.totalTurns }
        : planStationMeetUp(ship, station, PLAN_TURNS, 0, avoid)
      const fuelled =
        reserve > 0 ? planStationMeetUp(ship, station, PLAN_TURNS, reserve, avoid) : null
      const meet =
        fuelled && (!fastest || fuelled.totalTurns <= fastest.totalTurns + TANKER_DETOUR_TURNS)
          ? fuelled
          : fastest
      if (meet) return planned(meet.plan)
      return planned(
        planShipToTarget(
          ship,
          anySectorOnRing(station.planetId, STATION_RING),
          PLAN_TURNS,
          0,
          avoid
        ) ??
          planShipToTarget(
            ship,
            anySectorOnRing(station.planetId, PLANET_OUTER_RING),
            PLAN_TURNS,
            0,
            avoid
          )
      )
    }
    case 'survey':
      return planned(
        planShipToTarget(ship, anySectorOnRing(BLACK_HOLE_ID, SURVEY_RING), PLAN_TURNS, 0, avoid)
      )
    // A tanker fills where a coast is worth enough fuel to be worth the trip,
    // which is not the survey's dive: the scoop takes a ring's velocity out of
    // a coast, and the climb back out of the event horizon costs more turns
    // than the faster ring saves.
    case 'tanker':
      return planned(
        planShipToTarget(
          ship,
          anySectorOnRing(BLACK_HOLE_ID, tankerFillRing(status.position)),
          PLAN_TURNS,
          0,
          avoid
        )
      )
    case 'salvage': {
      // Wrecks drift once a round with the stations, by their ring's speed,
      // so the wreck is planned for as a station is: where it will be.
      const wreck = view.wrecks.find(w => w.id === goal.wreckId)
      if (!wreck) return goal
      const start = positionOf(wreck)
      return planned(
        planShipToTarget(
          ship,
          orbitingTarget(start, ringVelocity(start.wellId, start.ring)),
          PLAN_TURNS,
          0,
          avoid
        ) ?? planShipToTarget(ship, anySectorOnRing(start.wellId, start.ring), PLAN_TURNS, 0, avoid)
      )
    }
    case 'pirate':
    case 'escort': {
      // No carrier in the well: wait on the arrival arc every crate bound for
      // this planet has to come through. A coast, not a berth: a moored ship
      // seizes nothing and marks nothing.
      if (!goal.targetPlayerId && goal.planetId) {
        return planned(
          planShipToTarget(ship, laneArrivalTarget(goal.planetId), PLAN_TURNS, 0, avoid)
        )
      }
      const prey = opponents.find(o => o.player.id === goal.targetPlayerId)
      if (!prey) return goal
      // Our marker is on it: ride along (`rideGoal`).
      if (isRide(me, goal)) return planned(ridePlan(ship, status.position, prey.position, avoid))
      // The same sector, not near it: a seizure is matched orbits. Their ship
      // drifts while we close, so it is planned as a moving target.
      return planned(
        planShipToTarget(ship, nearDriftingShip(prey.position, 0), PLAN_TURNS, 0, avoid)
      )
    }
    case 'patrol': {
      // On the patrol ring already: a coast keeps the goal, and no sector is
      // asked for, since phasing to one means leaving the ring and coming back.
      const target = patrolTarget(status.position, opponents)
      const onRing = anySectorOnRing(BLACK_HOLE_ID, target.ring)
      const here = status.position.wellId === BLACK_HOLE_ID && status.position.ring === target.ring
      if (here) return planned(planShipToTarget(ship, onRing, PLAN_TURNS, 0, avoid))
      return planned(
        planShipToTarget(ship, nearDriftingShip(target, SCAN_SECTOR_RANGE), PLAN_TURNS, 0, avoid) ??
          planShipToTarget(ship, onRing, PLAN_TURNS, 0, avoid)
      )
    }
    case 'shadow': {
      const target = opponents.find(o => o.player.id === goal.targetPlayerId)
      if (!target) return goal
      // Within the scan range either way along their ring: the scan's box
      // points one way, and the planner turns the ship to it on the scan
      // turn (before the move, or after it when the move already faces the
      // way it needs).
      return planned(
        planShipToTarget(
          ship,
          nearDriftingShip(target.position, SCAN_SECTOR_RANGE),
          HUNT_PLAN_TURNS,
          0,
          avoid
        ) ?? planFromShip(ship, target.position, 'fastest', PLAN_TURNS, avoid)
      )
    }
    case 'hunt':
    case 'interdict': {
      const target = opponents.find(o => o.player.id === goal.targetPlayerId)
      if (!target) return goal
      const weapons = usableWeapons(status)
      const horizon = goal.type === 'interdict' ? INTERDICT_PLAN_TURNS : HUNT_PLAN_TURNS
      const interception = planInterception(
        ship,
        weapons,
        target.position,
        target.danger,
        horizon,
        avoid
      )
      if (interception) {
        return {
          ...goal,
          plan: interception.plan,
          estimatedTurns: interception.plan.totalTurns,
          description: `${goal.description} [${interception.kind}]`,
        }
      }
      return planned(
        planShipToTarget(ship, weaponRangeTarget(weapons, target.position), horizon, 0, avoid) ??
          planFromShip(ship, target.position, 'fastest', PLAN_TURNS, avoid)
      )
    }
  }
}
