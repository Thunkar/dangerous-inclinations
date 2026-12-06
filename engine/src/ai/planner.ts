/**
 * Candidate action sequences.
 *
 * A candidate is built around one movement choice (follow the goal plan,
 * close on a target, or hold position). Everything else (facing, energy,
 * heat, which weapons fire and when, scans, scoop, shields) is derived
 * from that movement so that every action in the sequence is valid for the
 * engine at the moment it executes:
 *
 *   1. power the shields, racks and sensor the plan wants up
 *   2. what the ship takes where it starts: an Escort marker, a seizure,
 *      a survey's data, a black box
 *   3. rotate (if the movement, a scan or the railgun needs a facing)
 *   4. shots and scans that are in range from the current position
 *   5. the movement (coast / burn / jump / fold), and a rotation after it
 *      when only that turns the ship for a scan
 *   6. what the ship takes where the move ends, the same four
 *   7. shots and scans that are in range from the projected position
 *
 * The power actions come first because a sensor widens only the shots after
 * it. The loadout is cleared at the start of the turn, so anything the bot
 * wants up is powered again every turn. Heat over the redline at the end of
 * the turn costs hull, and every cube is heat, so the sequence is built
 * against that one budget. Heat is a track: what is left after the
 * dissipation is carried, not forgiven.
 */
import type {
  Facing,
  FireWeaponAction,
  PlayerAction,
  Position,
  ScanAction,
  TacticalAction,
} from '../models/game.ts'
import { isQuietTurn, oppositeFacing } from '../models/game.ts'
import { SELL_NOTHING } from '../models/missions.ts'
import type { SubsystemId } from '../models/subsystems.ts'
import { getMissileStats, getSubsystemConfig, interceptsPerRack } from '../models/subsystems.ts'
import { BURN_COSTS } from '../models/rings.ts'
import { projectPosition, scoopYield } from '../game/movement.ts'
import { getStationInReach } from '../game/stations.ts'
import { samePosition } from '../game/geometry.ts'
import { bestSale, salesOnArrival } from '../game/docking.ts'
import { allowedSales } from './behaviors/sales.ts'
import { escortCandidates, unplacedEscorts } from '../game/escort.ts'
import { canBeTargeted, canEngage, canFireFrom, isInWeaponRange } from '../game/targeting.ts'
import { heatAfterCheck, heatDamage } from '../game/heat.ts'
import type { ActionPlan, BotParameters, Opponent, TacticalSituation } from './types.ts'
import { INTERDICT_DANGER } from './types.ts'
import {
  disruptWorthFiring,
  chooseCriticalTarget,
  chooseDisruptTarget,
  denialTokens,
  disruptBlockChance,
  rackMayAnswer,
  escortsOnMe,
  isDisruptor,
  destroyTargetIds,
  firingOptions,
  holdFireIds,
  isKillTarget,
  isWeaponReady,
  selectTarget,
  weaponEnergy,
  weaponRangeTarget,
  hullThrough,
  hullPotential,
} from './behaviors/combat.ts'
import type { FiringContext, ShotOption, TargetOption } from './behaviors/combat.ts'
import { scanOption } from './behaviors/scanning.ts'
import type { ScanIntent } from './behaviors/scanning.ts'
import { assignDefensiveEnergy } from './behaviors/survival.ts'
import { powerActions, type EnergyTargets } from '../game/power.ts'
import {
  castOffChoice,
  coastChoice,
  foldChoice,
  moveHeat,
  movementFromPlan,
} from './behaviors/positioning.ts'
import type { MovementChoice } from './behaviors/positioning.ts'
import { planShipToTarget } from './movementPlanner/index.ts'
import { turnSeizures } from './behaviors/piracy.ts'
import { planEscape, planFold } from './behaviors/fold.ts'
import { shieldsDown } from '../game/eventDeck.ts'
import { dodgeMove, landingCost, penroseMove, routeTable } from './behaviors/events.ts'
import type { Stay } from './behaviors/fold.ts'
import type { SeizableItem } from '../game/piracy.ts'
import { canSurvey } from '../game/survey.ts'
import { salvageToTake, salvageableWrecks } from '../game/salvage.ts'

/** Hull the bot keeps when it accepts heat damage, for a move or a decisive volley. */
const MIN_HULL_AFTER_OVERHEAT = 3
/**
 * Hull the bot keeps through the check of a turn that arrives at a station.
 * The check comes before the dock (RULES §A Turn): the approach's burn is
 * paid from the hull the ship has, and the dock then refills it, so all the
 * check has to leave is a ship.
 */
const MIN_HULL_AT_ARRIVAL = 1

/** Hull damage from heat the bot will accept for a shot that is worth it. */
const MAX_OVERHEAT = 2

/** The hull a turn's heat damage must leave, on a turn that does or does not arrive at a station. */
function hullToKeep(arrivesAtStation: boolean): number {
  return arrivesAtStation ? MIN_HULL_AT_ARRIVAL : MIN_HULL_AFTER_OVERHEAT
}

/**
 * Whether a move's own heat would gut the hull: heat over the redline is
 * hull damage at the check (RULES §Energy and Heat), and the check is paid
 * before any dock heals it.
 */
export function moveOverheats(
  hull: number,
  heat: number,
  engineEnergy: number,
  arrivesAtStation: boolean,
  dissipation: number
): boolean {
  const damage = heatDamage(heat + engineEnergy, dissipation)
  return damage > 0 && hull - damage < hullToKeep(arrivesAtStation)
}

/** Planning horizon for closing on a target outside the current goal. */
const ENGAGE_PLAN_TURNS = 6
/**
 * Denial premium for a kill, in "points of hull damage": a destroyed ship
 * drops its cargo (crates go back to their pickup station) and spends its
 * next whole turn respawning at Home.
 */
const KILL_DENIAL = 6
/** Extra denial per token the victim was carrying when the volley lands. */
const CARGO_DENIAL = 4
/**
 * How much a hit on a *loaded* ship is worth denying, whatever the scoreboard
 * says about them.
 *
 * A crate or data aboard is a card halfway done, and a kill sends it back to
 * the dock along with two of their turns. That loss is the same whether they
 * are winning or last. Denial used to be multiplied by a danger score that
 * stays near zero until a player is two points up, and measured 17 Sept 2026
 * the table saw a card coming 18% of the time and never once below two points:
 * 69% of everything scored was scored by somebody nobody thought worth
 * shooting at.
 *
 * Only the hold lifts the weight. A flat floor under every shot was tried
 * first and it made bots fire at anyone in reach (every card's completion
 * rate fell, the cheapest secondary of the time by a sixth) because a ship
 * with nothing aboard has nothing to drop.
 */
const LOADED_DENIAL = 0.5

/** One shot the candidate takes: the ship and the weapon's intent. */
type Shot = { opponent: Opponent; intent: ShotOption }

/** Hull damage a shot is queued to do, as `hullThrough` reads it. */
type QueuedHit = { damage: number; shieldPerCube: number | null }

/**
 * The turn's heat as the candidate spends it: the cubes it means to put on
 * each subsystem it uses, and the heat those make. Heat is the only budget: a
 * subsystem's cubes are its heat at the check.
 */
interface Budget {
  targets: EnergyTargets
  heatUsed: number
  readonly heatBudget: number
}

const fits = (budget: Budget, heat: number, overflow = 0) =>
  budget.heatUsed + heat <= budget.heatBudget + overflow

function spend(budget: Budget, id: SubsystemId, cubes: number, heat = cubes): void {
  budget.targets.set(id, cubes)
  budget.heatUsed += heat
}

/** The facing before the move and after it: the thrusters turn the ship once a turn. */
type FacingPlan = { pre: Facing; post: Facing }

/**
 * Build the full action sequence for one movement choice.
 */
function buildCandidate(
  situation: TacticalSituation,
  parameters: BotParameters,
  movementIn: MovementChoice,
  description: string,
  followsGoal: boolean
): ActionPlan {
  const { me, ship, status, view } = situation
  // Moored at a station: a coast holds the berth instead of drifting and the
  // station carries the ship at the end of the round (RULES §Stations).
  const moored = status.moored
  const movement = gateOverheat(situation, movementIn)

  const preview =
    movement.kind === 'coast' && moored ? { ...movement.preview, moored: true } : movement.preview
  // Where the move ends. A coast or a jump leaves the facing free, and neither
  // depends on it for where the ship ends up, so this is known before the
  // facing is chosen.
  const landing = projectPosition(ship, movement.requiredFacing ?? ship.facing, preview)
  // What the turn takes where it starts and where the move ends: Escort
  // markers, seizures, a survey's data and a black box, each an action in
  // the sequence (RULES §Missions).
  const takings = turnTakings(situation, status.position, landing)
  const marking = takings.before.marks.length + takings.after.marks.length > 0
  const seizing = takings.after.seizes.length > 0
  const holdFire = holdFireThisTurn(situation, takings)

  const { plan: facingPlan, peekTurn } = chooseFacing(
    situation,
    parameters,
    movement,
    landing,
    holdFire
  )
  const facing = facingPlan.pre
  const rotate = facing !== ship.facing
  const rotateAfterMove = facingPlan.post !== facingPlan.pre

  const pre = { ...status.position, facing }
  const post = { ...landing, facing: facingPlan.post }
  const endsOnStation = getStationInReach(view.stations, post) !== undefined
  /**
   * "Arrives at a station" (deliberately not "is at one"). Since a docked ship
   * stays docked (RULES §Stations, Moored), a coast keeps ending on the station; if
   * that counted as completing a mission step (`completesStep` below, +35 on
   * missionProgress) a moored bot would rate sitting still as progress every
   * turn and loiter in port. Measured: median game length went 33 -> 44
   * rounds with the flag left as `endsOnStation`. Reaching a station is
   * progress; holding a berth already docked at last turn is not.
   */
  const landsOnStation = endsOnStation && !moored
  // A survey, a salvage and a mark after the move are taken from where the
  // move ends, before any shot, as a seizure is. One before the move is
  // taken where the ship starts.
  const surveying = takings.before.survey || takings.after.survey
  const salvaging = takings.before.salvage !== null || takings.after.salvage !== null
  // Docking is resolved from where the ship ends its turn, and what is taken
  // after the move from where the move ends, so an uncompensated railgun
  // recoil must not move it, and a moored ship pushed off its berth loses
  // the berth.
  const postPositionMatters =
    endsOnStation ||
    takings.after.survey ||
    takings.after.salvage !== null ||
    takings.after.marks.length > 0 ||
    seizing

  // Budgets.
  const budget: Budget = { targets: new Map(), heatUsed: 0, heatBudget: status.heatBudget }
  if (movement.engineEnergy > 0) spend(budget, status.engines.id, movement.engineEnergy)
  if (movement.fold) {
    spend(budget, movement.fold.driveId, movement.fold.energy)
    spend(budget, status.engines.id, movement.fold.engines)
  }
  if (rotate || rotateAfterMove)
    spend(budget, status.rotation.id, getSubsystemConfig('rotation').minEnergy)

  // Scoop the plan relies on comes before weapons; low-fuel scooping after.
  const canScoop = movement.kind === 'coast' && !status.scoop.isBroken && !status.scoop.usedThisTurn
  let scoop = false
  if (movement.wantsScoop) scoop = takeScoop(situation, budget, canScoop, scoop)

  // Mission scan first: it completes a mission step.
  const scan: ScanIntent | null = scanOption(situation, pre, post, parameters)
  let scanChosen: ScanIntent | null = null
  // A turn bought for a peek is spent before the guns can take its heat.
  if (scan?.forMission || peekTurn) scanChosen = takeScan(budget, scan, scanChosen)

  const volley = allocateFire(situation, parameters, budget, holdFire, landsOnStation, {
    pre,
    post,
    enginesUsedByMovement: movement.kind !== 'coast',
    massAfterMovement: status.reactionMass - movement.massCost,
    postPositionMatters,
  })
  const { target, shots, hullOn } = volley
  const score = scoreVolley(situation, volley)

  // Opportunistic scan and low-fuel scoop with what is left.
  scanChosen = takeScan(budget, scan, scanChosen)
  if (status.reactionMass < parameters.lowFuelThreshold)
    scoop = takeScoop(situation, budget, canScoop, scoop)

  const { powered, poweredHeat } = standingPower(situation, budget, shots)
  // The event card in force where the turn ends (RULES §Events): a hazard's
  // heat goes on this check, and its hull, or a storm's, is priced as damage.
  const walls = status.shields.reduce(
    (n, s) => n + (powered.get(s.id) ?? budget.targets.get(s.id) ?? 0),
    0
  )
  const event = landingCost(situation, post, walls, budget.heatUsed + poweredHeat)

  const tactical = assembleTactical(situation, {
    powered,
    takings,
    rotate,
    facingPlan,
    scanChosen,
    shots,
    movement,
    scoop,
    // A kill the volley expects on a ship in the sector the move ends on leaves
    // its wreck there at once (RULES §Destruction and Respawn), so a Salvage
    // that wants a black box takes it last, naming no wreck: if the dice spare
    // the ship there is none and the salvage is simply not taken. Not after an
    // uncompensated railgun, whose recoil moves the ship off the sector.
    salvageLast:
      !salvaging &&
      salvageToTake(me) !== undefined &&
      !shots.some(s => s.intent.weapon.type === 'railgun' && !s.intent.compensateRecoil) &&
      volley.options.some(
        o => hullOn(o.opponent) >= o.opponent.hull && samePosition(o.opponent.position, post)
      ),
  })

  const massSpent =
    movement.massCost + (shots.some(s => s.intent.compensateRecoil) ? BURN_COSTS.soft.mass : 0)
  // Docking reads the tank after every action: the scoop's gain on a coast
  // is in, a compensated recoil's fuel is out.
  const scooped = scoop ? scoopYield(ship, status.reactionMass) : 0
  const visit = landsOnStation
    ? arrivalVisit(situation, post.wellId, status.reactionMass + scooped - massSpent)
    : null

  const actions: PlayerAction[] = [
    ...tactical,
    ...(visit?.sale
      ? [{ type: 'dock_sale', playerId: me.id, data: { sale: visit.sale } } as const]
      : []),
  ]
  const killsTarget = target !== null && hullOn(target) >= target.hull
  const scansForMission = scanChosen !== null && scanChosen.forMission
  const heat = status.heat + budget.heatUsed + poweredHeat + event.heat

  return {
    actions,
    description,
    expectedDamage: score.expectedDamage,
    expectedHullDamage: score.expectedHullDamage,
    killsTarget,
    targetId: target?.player.id,
    followsGoal,
    scans: scanChosen !== null,
    heatDamage: heatDamage(heat, status.dissipation),
    heatCarried: heatAfterCheck(heat, status.dissipation),
    massSpent,
    completesStep:
      visit?.completesStep === true ||
      surveying ||
      salvaging ||
      marking ||
      seizing ||
      scansForMission ||
      killsTarget,
    denialValue: score.denialValue,
    eventHull: event.hull,
    onHazard: event.onHazard,
  }
}

/**
 * A movement whose heat alone would gut the hull is not worth it: the bot
 * coasts instead. Heat is hull damage only above the top of the track (RULES
 * §Energy and Heat). On a move that arrives at a station the check is paid
 * from the hull the ship has and the dock refills it afterwards, so it is out
 * only if the check would destroy the ship. A coast from a berth arrives
 * nowhere.
 */
function gateOverheat(situation: TacticalSituation, movement: MovementChoice): MovementChoice {
  const { ship, status, view } = situation
  const arrives =
    !status.moored &&
    getStationInReach(
      view.stations,
      projectPosition(ship, movement.requiredFacing ?? ship.facing, movement.preview)
    ) !== undefined
  return moveOverheats(status.hull, status.heat, moveHeat(movement), arrives, status.dissipation)
    ? coastChoice(false)
    : movement
}

/**
 * Ships not to fire on: those `holdFireIds` names, and the ones this turn
 * marks or seizes from (a kill empties the hold, and an empty ship takes no
 * marker and gives up nothing). A Destroy target stays fair game: the kill
 * is worth two, and a shot that does not kill leaves the item to take.
 */
function holdFireThisTurn(
  situation: TacticalSituation,
  takings: { before: Takings; after: Takings }
): Set<string> {
  const prey = destroyTargetIds(situation.me)
  return new Set([
    ...holdFireIds(situation),
    ...takings.before.marks,
    ...takings.after.marks,
    ...[...takings.before.seizes, ...takings.after.seizes]
      .map(i => i.victimId)
      .filter(id => !prey.has(id)),
  ])
}

/** Whether this turn may fire at `o` from `at` at all, whatever the weapon. */
function mayFireAt(
  situation: TacticalSituation,
  holdFire: ReadonlySet<string>,
  o: Opponent,
  at: Position
): boolean {
  const { me, status, view } = situation
  const now = view.eventSlots.now
  return (
    !isQuietTurn(view.turn, me) &&
    canFireFrom(status.position, at, view.stations, now) &&
    o.position.wellId === at.wellId &&
    canBeTargeted(o.player, view.stations, now) &&
    !holdFire.has(o.player.id)
  )
}

/**
 * Facing: the burn direction, or whatever gives the turn a mission scan, the
 * railgun a shot it may actually take, or a peek at a rival's face-down
 * slot, in that order (2, 1 and a half). The sensor scans into the
 * railgun's box (RULES §Scanning), so a scan can need the ship turned as
 * much as a railgun shot does. The thrusters turn the ship once a turn:
 * before everything when the move leaves the facing free, or right after
 * the move when the ship already faces the way the move needs, so a burn
 * onto a target's ring can still turn to scan it. A turn after the move is
 * only taken for a scan; the railgun keeps the plans it had. `peekTurn` is
 * a turn bought for nothing but the peek.
 */
function chooseFacing(
  situation: TacticalSituation,
  parameters: BotParameters,
  movement: MovementChoice,
  landing: Position,
  holdFire: ReadonlySet<string>
): { plan: FacingPlan; peekTurn: boolean } {
  const { ship, status } = situation
  const canFire = (o: Opponent, at: Position) => mayFireAt(situation, holdFire, o, at)
  const canRotate = !status.rotation.isBroken && !status.rotation.usedThisTurn
  const held: Facing = movement.requiredFacing ?? ship.facing
  const other = oppositeFacing(held)
  const plans: FacingPlan[] = [{ pre: held, post: held }]
  if (canRotate && movement.requiredFacing === null) plans.push({ pre: other, post: other })
  if (canRotate && held === ship.facing) plans.push({ pre: held, post: other })
  const unturned = plans[0]
  const railgun =
    canRotate && movement.requiredFacing === null
      ? status.weapons.find(w => w.type === 'railgun' && isWeaponReady(w))
      : undefined
  const railgunShot = (f: Facing) =>
    !!railgun &&
    situation.opponents.some(
      o => canFire(o, landing) && isInWeaponRange(railgun, { ...landing, facing: f }, o.position)
    )
  // The other guns' shots a facing leaves bearing, before or after the move:
  // a turn for a peek must not cost one (side-restricted guns fire off one side).
  const bearing = (plan: FacingPlan) =>
    status.weapons
      .filter(w => w.type !== 'railgun' && isWeaponReady(w))
      .reduce(
        (n, w) =>
          n +
          situation.opponents.filter(
            o =>
              (canFire(o, status.position) &&
                canEngage(w, { ...status.position, facing: plan.pre }, o.position)) ||
              (canFire(o, landing) && canEngage(w, { ...landing, facing: plan.post }, o.position))
          ).length,
        0
      )
  // A rotation for a scan is only worth its cube if the scan fits the turn's
  // heat after it.
  const scanAfterRotationFits =
    movement.engineEnergy +
      getSubsystemConfig('rotation').minEnergy +
      getSubsystemConfig('sensor_array').minEnergy <=
    status.heatBudget
  const turns = (plan: FacingPlan) => plan.pre !== ship.facing || plan.post !== plan.pre
  /** The scan a plan's facings allow, if a rotation the plan needs leaves room for it. */
  const scanWith = (plan: FacingPlan): ScanIntent | null => {
    const scan = scanOption(
      situation,
      { ...status.position, facing: plan.pre },
      { ...landing, facing: plan.post },
      parameters
    )
    if (!scan || (turns(plan) && plan !== unturned && !scanAfterRotationFits)) return null
    // A peek is the least of the three: a turn for it gives up no other gun's shot.
    if (!scan.forMission && plan !== unturned && bearing(plan) < bearing(unturned)) return null
    return scan
  }
  let facingPlan = unturned
  let bestScore = -1
  let peekTurn = false
  for (const plan of plans) {
    const scan = scanWith(plan)
    // A turn after the move is for a scan only.
    if (plan.post !== plan.pre && !scan) continue
    const mission = scan?.forMission === true
    const rail = railgunShot(plan.post)
    const score = (mission ? 2 : 0) + (rail ? 1 : 0) + (scan && !mission ? 0.5 : 0)
    if (score > bestScore) {
      bestScore = score
      facingPlan = plan
      // Turned for nothing but the peek: the peek is what the rotation bought.
      peekTurn = plan !== unturned && !!scan && !mission && rail === railgunShot(unturned.post)
    }
  }
  return { plan: facingPlan, peekTurn }
}

/** Put the scoop on if the turn may and the tank wants it; whether it is on. */
function takeScoop(
  situation: TacticalSituation,
  budget: Budget,
  canScoop: boolean,
  scoop: boolean
): boolean {
  const { status } = situation
  if (scoop || !canScoop || status.reactionMass >= status.maxReactionMass) return scoop
  const scoopEnergy = getSubsystemConfig('scoop').minEnergy
  if (!fits(budget, scoopEnergy)) return scoop
  spend(budget, status.scoop.id, scoopEnergy)
  return true
}

/** Take `scan` if none is taken yet and it fits; the scan the turn takes. */
function takeScan(
  budget: Budget,
  scan: ScanIntent | null,
  chosen: ScanIntent | null
): ScanIntent | null {
  if (!scan || chosen || !fits(budget, scan.heat)) return chosen
  spend(budget, scan.sensor.id, scan.heat)
  return scan
}

/** The volley a candidate fires, and how much hull it puts on each ship. */
interface Volley {
  /** The ship the volley concentrates on. */
  target: Opponent | null
  /** Every ship with a damage shot, and those shots. */
  options: TargetOption[]
  /** The shots taken, in the order they were chosen. */
  shots: Shot[]
  queued: Map<string, QueuedHit[]>
  /** Hull damage queued on `o`, with `extra` on top. */
  hullOn: (o: Opponent, extra?: QueuedHit) => number
}

/**
 * Weapons: concentrate on one target, biggest hits first, spilling over to
 * the next once that one is already accounted for, then the disruptor.
 * Every shot taken is spent from `budget`.
 */
function allocateFire(
  situation: TacticalSituation,
  parameters: BotParameters,
  budget: Budget,
  holdFire: ReadonlySet<string>,
  landsOnStation: boolean,
  ctx: FiringContext
): Volley {
  const { status } = situation
  // A volley the visible shields soak still pays: the cubes it strips cost
  // their owner heat, and a critical breaks the slot it names whether or not
  // the shot reached the hull (RULES §Critical hits). So every ship with a
  // shot is a candidate; `selectTarget` ranks those it can hurt first.
  // The disruptor takes no hull, so it is no part of choosing the target or
  // queueing the volley: it is decided after both (below).
  // A ship in the well the move ends in is a target after it, whatever the
  // move: a jump or a fold into a rival's well fires on arrival.
  const firing = situation.opponents
    .filter(
      o => (o.sameWell || o.position.wellId === ctx.post.wellId) && !holdFire.has(o.player.id)
    )
    .map(opponent => ({ opponent, all: firingOptions(situation, opponent, ctx, parameters) }))
  const options = firing
    .map(({ opponent, all }) => ({ opponent, intents: all.filter(i => !isDisruptor(i.weapon)) }))
    .filter(o => o.intents.length > 0)
  const disruptOptions = firing.flatMap(({ opponent, all }) =>
    all.filter(i => isDisruptor(i.weapon)).map(intent => ({ opponent, intent }))
  )
  const chosen = selectTarget(situation, options, parameters)
  const target: Opponent | null = chosen?.opponent ?? null

  // Hull damage already queued on a ship: shielded damage has to beat the
  // shield cubes the bot can see first, laser damage does not. Nothing is
  // gained by firing past the hull, and the engine skips shots at a ship
  // that died earlier in the turn anyway, so the later weapons are offered
  // to the next target in range instead.
  const queued = new Map<string, QueuedHit[]>()
  const hullOn = (o: Opponent, extra?: QueuedHit) =>
    hullThrough([...(queued.get(o.player.id) ?? []), ...(extra ? [extra] : [])], o.shieldAbsorption)
  const byDamage = (a: ShotOption, b: ShotOption) => b.damage - a.damage
  const queue: Shot[] = []
  for (const option of chosen ? [chosen, ...options.filter(o => o !== chosen)] : []) {
    for (const intent of [...option.intents].sort(byDamage)) {
      queue.push({ opponent: option.opponent, intent })
    }
  }

  const shots: Shot[] = []
  const fired = new Set<string>()
  for (const { opponent, intent: offered } of queue) {
    if (fired.has(offered.weapon.id)) continue
    if (hullOn(opponent) >= opponent.hull) continue
    const intent = sizeShot(situation, budget, opponent, offered, hullOn, landsOnStation)
    if (!intent) continue
    if (intent.compensateRecoil)
      budget.targets.set(
        status.engines.id,
        Math.max(budget.targets.get(status.engines.id) ?? 0, BURN_COSTS.soft.energy)
      )
    spend(budget, intent.weapon.id, weaponEnergy(intent.weapon), intent.heat)
    fired.add(intent.weapon.id)
    queued.set(opponent.player.id, [...(queued.get(opponent.player.id) ?? []), intent])
    shots.push({ opponent, intent })
  }

  const disruption = chooseDisruption(situation, target, disruptOptions, shots, fired, hullOn)
  if (disruption && fits(budget, disruption.intent.heat)) {
    spend(
      budget,
      disruption.intent.weapon.id,
      weaponEnergy(disruption.intent.weapon),
      disruption.intent.heat
    )
    fired.add(disruption.intent.weapon.id)
    shots.push({ opponent: disruption.opponent, intent: disruption.intent })
  }

  return { target, options, shots, queued, hullOn }
}

/**
 * A salvo of `count` rounds off the same launcher: the cubes and the heat
 * are unchanged (a launch is one use of the subsystem however big it is)
 * and the damage is per missile.
 */
const sized = (intent: ShotOption, count: number): ShotOption =>
  count === intent.count
    ? intent
    : { ...intent, count, damage: (intent.damage / intent.count) * count }

/**
 * The shot to take with `offered` at `opponent` within the budget, or null
 * when none fits: for a salvo, how many rounds.
 */
function sizeShot(
  situation: TacticalSituation,
  budget: Budget,
  opponent: Opponent,
  offered: ShotOption,
  hullOn: Volley['hullOn'],
  landsOnStation: boolean
): ShotOption | null {
  const { status } = situation
  // Heat over the redline is hull damage at the end of the turn. It is
  // worth paying for a shot that finishes a ship, and for any shot at a
  // player about to win, whatever else the bot was doing this turn, because
  // the shot costs them cargo and tempo they cannot buy back.
  const room = (decisive: boolean) =>
    decisive || opponent.danger.score >= INTERDICT_DANGER
      ? Math.max(
          0,
          Math.min(
            MAX_OVERHEAT,
            status.hull -
              hullToKeep(landsOnStation) -
              heatDamage(status.heat + budget.heatUsed, status.dissipation)
          )
        )
      : 0
  // A salvo is one use of its subsystem whatever its size, so the only reason to
  // hold rounds back is the next target: spend the fewest that still finish
  // the ship, and if none of them does, spend as many as the budget takes.
  // Everything else fires once and has only itself to offer.
  const kills = (count: number) => hullOn(opponent, sized(offered, count)) >= opponent.hull
  let smallestKill = 0
  for (let c = 1; c <= offered.count; c++) {
    if (kills(c)) {
      smallestKill = c
      break
    }
  }
  const candidates: number[] = []
  if (smallestKill > 0) candidates.push(smallestKill)
  for (let c = offered.count; c >= 1; c--) if (c !== smallestKill) candidates.push(c)
  for (const count of candidates) {
    const candidate = sized(offered, count)
    if (fits(budget, candidate.heat, room(kills(count)))) return candidate
  }
  return null
}

/**
 * The disruptor, once the damage shots are queued: a hit breaks the slot it
 * names unless any powered shield is up, and a critical breaks it through
 * shields, so it fires at a ship whose shields look down by the time it
 * shoots, or, with a sensor aboard to widen the critical, at any ship
 * ({@link disruptWorthFiring}). It goes last in its phase, so
 * the shots at the same ship before it (the pre phase's, and the post
 * phase's too when it fires after the move) have stripped what cubes they
 * can. A salvo counts when it lands on its launch flight and no rack of
 * theirs may be up to shoot it down; one still flying strips nothing in
 * time. A railgun goes after it (its recoil would move the ship out of the
 * range the disruptor was checked from), so it strips nothing in time either.
 */
function chooseDisruption(
  situation: TacticalSituation,
  target: Opponent | null,
  disruptOptions: Shot[],
  shots: Shot[],
  fired: ReadonlySet<string>,
  hullOn: Volley['hullOn']
): Shot | undefined {
  const { me } = situation
  const strips = (s: Shot) =>
    s.intent.weapon.type === 'missiles'
      ? s.intent.landsOnLaunch === true && !rackMayAnswer(s.opponent)
      : s.intent.weapon.type !== 'railgun'
  const ahead = (o: Opponent, phase: 'pre' | 'post') =>
    shots
      .filter(s => s.opponent === o && strips(s) && (s.intent.phase === 'pre' || phase === 'post'))
      .map(s => s.intent)
  return (
    disruptOptions
      .filter(
        ({ opponent, intent }) => !fired.has(intent.weapon.id) && hullOn(opponent) < opponent.hull
      )
      .map(d => ({
        ...d,
        block: disruptBlockChance(d.opponent, ahead(d.opponent, d.intent.phase)),
      }))
      .filter(d => disruptWorthFiring(situation.status.sensors, d.block))
      // The volley's own target first, then a ship worth killing, then the one
      // nearest the win; the likelier hit, then the earlier phase, breaks ties.
      .sort(
        (a, b) =>
          Number(b.opponent === target) - Number(a.opponent === target) ||
          Number(isKillTarget(me, b.opponent)) - Number(isKillTarget(me, a.opponent)) ||
          b.opponent.danger.score - a.opponent.danger.score ||
          a.block - b.block
      )[0]
  )
}

/** What the volley is worth: the damage it does, the hull it takes and what it denies. */
function scoreVolley(
  situation: TacticalSituation,
  volley: Volley
): { expectedDamage: number; expectedHullDamage: number; denialValue: number } {
  const { me } = situation
  let expectedDamage = 0
  let expectedHullDamage = 0
  let denialValue = 0
  const onMe = escortsOnMe(situation)
  for (const option of volley.options) {
    const raw = (volley.queued.get(option.opponent.player.id) ?? []).reduce(
      (s, q) => s + q.damage,
      0
    )
    expectedDamage += raw
    const hull = volley.hullOn(option.opponent)
    expectedHullDamage += hull
    if (hull <= 0) continue
    // What the hit costs them (hull, and on a kill their hold and their next
    // turn) weighted by how close they are to winning, or by the fact that
    // they are carrying something, whichever says more.
    // A rival's Escort marker on the ship counts as a token aboard (the kill
    // sends it home), and so does their own marker on us (the kill takes it
    // off).
    const { danger } = option.opponent
    const kills = hull >= option.opponent.hull
    const tokens = denialTokens(option.opponent, me.id, onMe)
    const loss = hull + (kills ? KILL_DENIAL + tokens * CARGO_DENIAL : 0)
    const loaded = tokens > 0
    denialValue += loss * Math.max(danger.score, loaded ? LOADED_DENIAL : 0)
  }
  return { expectedDamage, expectedHullDamage, denialValue }
}

/**
 * What to have up until the bot's next turn, beyond the turn's own draws:
 * the subsystems to power and the heat their cubes add at the check.
 */
function standingPower(
  situation: TacticalSituation,
  budget: Budget,
  shots: Shot[]
): { powered: EnergyTargets; poweredHeat: number } {
  const { status } = situation
  // A quiet turn is coast, burn or rotate only: nothing is powered.
  if (isQuietTurn(situation.view.turn, situation.me)) return { powered: new Map(), poweredHeat: 0 }
  // Spare energy goes to defence, but powered shields charge their cubes as
  // heat at the check, so they come out of the same budget as the volley, and
  // what is left of the track after that is all they may cost.
  const enemiesNear = situation.opponents.some(o => o.sameWell)
  // A rack is only point defence while it is up, powered or fired on our own
  // turn: a salvo launched after the enemy's move can reach us on the same
  // turn, so waiting until the missiles are on the board is waiting one turn
  // too long. Anyone in the well with a launcher we know about is reason
  // enough to have the rack up (cubes on a face-down slot never read as one:
  // a launcher that fired is face-up).
  const launchersAimedAtUs = situation.opponents.reduce(
    (count, o) =>
      count +
      (o.sameWell
        ? o.knownWeapons.filter(w => w.type === 'missiles' && !w.isBroken && w.inRange).length
        : 0),
    0
  )
  /**
   * Racks worth the heat: one per four missiles that could reach us this round,
   * because a rack rolls at four and the fifth gets through. Missiles already
   * in the air are counted, and every launcher that bears is priced at a full
   * magazine, which is what one action can put up.
   */
  const wantRacks = Math.ceil(
    (situation.incomingMissiles + launchersAimedAtUs * getMissileStats().maxAmmo) /
      interceptsPerRack()
  )
  // A powered sensor makes every shot sequenced after it critical on an 8
  // (a salvo's launch flight included: power goes first), which is worth its
  // two heat on a turn that means to shoot and nothing at all on a turn that
  // does not: the bot only shoots on its own turn.
  const wantSensor = shots.length > 0 && status.sensors.some(s => !s.isBroken)
  /**
   * What to have up until the bot's next turn, kept apart from the turn's own
   * draws. A rack that fires or a sensor that scans is up anyway, so it is
   * priced here at nothing and left out of the power actions: a subsystem does one
   * thing a turn, and powering it first would make the shot or the scan
   * illegal.
   */
  const upWants: EnergyTargets = new Map()
  assignDefensiveEnergy(upWants, {
    // Power goes first, where the turn starts: a Magnetic storm there drains
    // every shield, and powering one is refused (RULES §Events).
    shields: shieldsDown(situation.view.eventSlots.now, status.position) ? [] : status.shields,
    racks: status.racks,
    sensors: status.sensors,
    derived: budget.targets,
    wantShields: enemiesNear || situation.incomingMissiles > 0,
    wantRacks,
    wantSensor,
    heatRoom: Math.max(0, budget.heatBudget - budget.heatUsed),
  })
  const powered: EnergyTargets = new Map([...upWants].filter(([id]) => !budget.targets.has(id)))
  /**
   * Heat the check will bill beyond the turn's own draws: the power actions'
   * cubes. A subsystem holds its cubes once, so a rack that fires and stays up
   * costs two, not four.
   */
  const poweredHeat = [...powered].reduce((sum, [, cubes]) => sum + cubes, 0)
  return { powered, poweredHeat }
}

/**
 * The turn's tactical actions in the order the engine takes them: power,
 * what is taken where the ship starts, a rotation, the shots and scan before
 * the move, the move, a rotation after it, what is taken where it ends, the
 * shots and scan after the move, and a last salvage.
 */
function assembleTactical(
  situation: TacticalSituation,
  turn: {
    powered: EnergyTargets
    takings: { before: Takings; after: Takings }
    rotate: boolean
    facingPlan: FacingPlan
    scanChosen: ScanIntent | null
    shots: Shot[]
    movement: MovementChoice
    scoop: boolean
    salvageLast: boolean
  }
): TacticalAction[] {
  const { me } = situation
  const { takings, facingPlan, scanChosen, shots, movement } = turn
  // Power first: a sensor widens only the shots after it.
  const tactical: TacticalAction[] = powerActions(me, turn.powered)
  let sequence = tactical.length + 1
  const next = () => sequence++
  const fire = (shot: Shot): FireWeaponAction => ({
    type: 'fire_weapon',
    playerId: me.id,
    sequence: sequence++,
    data: {
      subsystemId: shot.intent.weapon.id,
      targetPlayerId: shot.intent.targetId,
      criticalTarget: (isDisruptor(shot.intent.weapon)
        ? chooseDisruptTarget
        : chooseCriticalTarget)(
        shot.opponent,
        isKillTarget(me, shot.opponent) ? 'kill' : 'suppress'
      ),
      ...(shot.intent.weapon.type === 'railgun'
        ? { compensateRecoil: shot.intent.compensateRecoil === true }
        : {}),
      ...(shot.intent.weapon.type === 'missiles' ? { count: shot.intent.count } : {}),
    },
  })
  const scanAction = (intent: ScanIntent): ScanAction => ({
    type: 'scan',
    playerId: me.id,
    sequence: sequence++,
    data: { targetPlayerId: intent.targetId, peekSlot: intent.peekSlot },
  })

  // An uncompensated railgun recoil changes the ring, which would put any
  // later shot or scan out of the range it was checked against, so the
  // railgun always goes last within its phase. The disruptor goes just
  // before it, after the shots that strip the shield cubes it was priced
  // against.
  const lastInPhase = (s: { intent: ShotOption }) =>
    s.intent.weapon.type === 'railgun' ? 2 : isDisruptor(s.intent.weapon) ? 1 : 0
  const inPhase = (phase: 'pre' | 'post') =>
    shots.filter(s => s.intent.phase === phase).sort((a, b) => lastInPhase(a) - lastInPhase(b))

  // What is taken goes before every shot: an item taken is kept whatever the shot does.
  tactical.push(...takingActions(me.id, takings.before, next))
  if (turn.rotate)
    tactical.push({
      type: 'rotate',
      playerId: me.id,
      sequence: sequence++,
      data: { targetFacing: facingPlan.pre },
    })
  if (scanChosen && scanChosen.phase === 'pre') tactical.push(scanAction(scanChosen))
  for (const s of inPhase('pre')) tactical.push(fire(s))

  switch (movement.kind) {
    case 'coast':
      tactical.push({
        type: 'coast',
        playerId: me.id,
        sequence: sequence++,
        data: { activateScoop: turn.scoop },
      })
      break
    case 'burn':
      tactical.push({
        type: 'burn',
        playerId: me.id,
        sequence: sequence++,
        data: {
          burnIntensity: movement.burnIntensity!,
          sectorAdjustment: movement.sectorAdjustment ?? 0,
        },
      })
      break
    case 'jump':
      tactical.push({
        type: 'well_transfer',
        playerId: me.id,
        sequence: sequence++,
        data: {
          destinationWellId: movement.destinationWellId!,
          sectorAdjustment: movement.sectorAdjustment ?? 0,
        },
      })
      break
    case 'fold': {
      const to = movement.fold!.to
      tactical.push({
        type: 'fold',
        playerId: me.id,
        sequence: sequence++,
        data: { wellId: to.wellId, ring: to.ring, sector: to.sector },
      })
      break
    }
    case 'cross':
      tactical.push({ type: 'cross', playerId: me.id, sequence: sequence++, data: {} })
      break
  }

  if (facingPlan.post !== facingPlan.pre)
    tactical.push({
      type: 'rotate',
      playerId: me.id,
      sequence: sequence++,
      data: { targetFacing: facingPlan.post },
    })
  tactical.push(...takingActions(me.id, takings.after, next))
  if (scanChosen && scanChosen.phase === 'post') tactical.push(scanAction(scanChosen))
  for (const s of inPhase('post')) tactical.push(fire(s))
  if (turn.salvageLast)
    tactical.push({ type: 'salvage', playerId: me.id, sequence: sequence++, data: {} })
  return tactical
}

/**
 * The sale to name for a visit this turn arrives at, and whether the visit is
 * a step. A station buys one item from each player, once (RULES §Stations),
 * so which station takes which card's item is a plan (behaviors/sales.ts).
 * A dock goal for this station names its own sale when it is on offer, and
 * the visit is a step only then. Any other arrival names the best sale this
 * seat may make here (`allowedSales`: never a secondary at the primary's
 * station), or "none" rather than let the default sell something it may not,
 * and counts, as repairs, a reload and the crates waiting there come with it.
 */
function arrivalVisit(
  situation: TacticalSituation,
  planetId: string,
  reactionMass: number
): { sale: string | null; completesStep: boolean } {
  const { me, currentGoal } = situation
  const offer = salesOnArrival(
    { cargo: me.cargo, missions: me.missions, reactionMass, soldAt: me.soldAt },
    planetId
  )
  const allowed = allowedSales(me, planetId, offer)
  const goal =
    currentGoal?.type === 'dock' && currentGoal.planetId === planetId ? currentGoal : null
  const needed = goal?.dockSale ? allowed.find(o => o.sale === goal.dockSale) : undefined
  const sale = needed ?? bestSale(allowed)
  const named = sale ? sale.sale : offer.options.length > 0 ? SELL_NOTHING : null
  return { sale: named, completesStep: goal?.dockSale ? needed !== undefined : true }
}

/**
 * What a turn takes at one place in its sequence (RULES §Missions): the
 * carriers marked, the items seized, whether a survey takes its data, and
 * the wreck salvaged.
 */
interface Takings {
  marks: string[]
  seizes: SeizableItem[]
  survey: boolean
  salvage: string | null
}

/**
 * Everything the turn takes where the ship starts (`before`, at the head of
 * the sequence) and where the move ends (`after`, right after the move), each
 * where the engine would accept it there. A marker is a choice ("you may"):
 * the bot puts one on every carrier it can, one per marker in hand, except
 * the ship its Destroy card names (a kill is worth two to the marker's one),
 * and never after the move on a ship a seizure before it has emptied. A
 * survey and a salvage are taken where they first can be, one each a turn.
 * Nothing here sends the ship anywhere: the goal's own route does that.
 */
function turnTakings(
  situation: TacticalSituation,
  start: Position,
  landing: Position
): { before: Takings; after: Takings } {
  const { me, view } = situation
  // A quiet turn is coast, burn or rotate only: nothing is taken.
  if (isQuietTurn(view.turn, me)) {
    const none: Takings = { marks: [], seizes: [], survey: false, salvage: null }
    return { before: none, after: none }
  }
  const prey = destroyTargetIds(me)
  const seizes = turnSeizures(view, me, start, landing)
  const markers = unplacedEscorts(me.missions).length
  const marksAt = (at: Position, skip: ReadonlySet<string>, room: number) =>
    escortCandidates(view, me.id, at, start)
      .filter(id => !prey.has(id) && !skip.has(id))
      .slice(0, Math.max(0, room))
  const marksBefore = marksAt(start, new Set(), markers)
  // A ship whose every item a seizure before the move took carries nothing after it.
  const emptied = new Set(
    view.players
      .filter(
        p =>
          p.hold.length > 0 &&
          p.hold.every(i => seizes.before.some(s => s.victimId === p.id && s.cargoId === i.cargoId))
      )
      .map(p => p.id)
  )
  const marksAfter = marksAt(
    landing,
    new Set([...marksBefore, ...emptied]),
    markers - marksBefore.length
  )
  const surveyBefore = canSurvey(me, start)
  const wreckBefore = salvageableWrecks(me, view.wrecks, start)[0]?.id ?? null
  return {
    before: {
      marks: marksBefore,
      seizes: seizes.before,
      survey: surveyBefore,
      salvage: wreckBefore,
    },
    after: {
      marks: marksAfter,
      seizes: seizes.after,
      survey: !surveyBefore && canSurvey(me, landing),
      salvage:
        wreckBefore === null ? (salvageableWrecks(me, view.wrecks, landing)[0]?.id ?? null) : null,
    },
  }
}

/**
 * The actions for what is taken at one place: markers first (a seizure could
 * empty the carrier), then seizures, the survey and the salvage.
 */
function takingActions(playerId: string, t: Takings, next: () => number): TacticalAction[] {
  return [
    ...t.marks.map(
      (carrierId): TacticalAction => ({
        type: 'escort_mark',
        playerId,
        sequence: next(),
        data: { carrierId },
      })
    ),
    ...t.seizes.map(
      (item): TacticalAction => ({
        type: 'seize',
        playerId,
        sequence: next(),
        data: { victimId: item.victimId, cargoId: item.cargoId },
      })
    ),
    ...(t.survey
      ? [{ type: 'survey', playerId, sequence: next(), data: {} } as TacticalAction]
      : []),
    ...(t.salvage !== null
      ? [
          {
            type: 'salvage',
            playerId,
            sequence: next(),
            data: { wreckId: t.salvage },
          } as TacticalAction,
        ]
      : []),
  ]
}

/**
 * The subsystem to fix first: what stops the ship being a ship before what
 * stops it being dangerous. A broken engine, thruster or scoop can strand a
 * ship short of a station (a burn or a jump needs engines and fuel, and the
 * scoop is what refills the tank), so running cold is its only way back and
 * those come first.
 */
const REPAIR_ORDER: readonly SubsystemId[] = ['engines', 'rotation', 'scoop']

function coldRepairCandidate(situation: TacticalSituation): ActionPlan | null {
  const { me, ship, status } = situation
  if (status.heat > 0) return null
  const broken = ship.subsystems.filter(s => s.isBroken)
  if (broken.length === 0) return null
  const target =
    REPAIR_ORDER.find(id => broken.some(s => s.id === id)) ??
    broken.find(s => s.type === 'shields')?.id ??
    broken[0].id

  // Nothing powered: the loadout was cleared at the start of the turn, and a
  // plain coast and the repair put nothing back on it. A marker, a seizure,
  // a survey and a salvage put no energy anywhere, so they are taken as on
  // any other turn.
  const post = projectPosition(ship, ship.facing, {
    kind: 'coast',
    moored: status.moored,
  })
  const takings = turnTakings(situation, status.position, post)
  let sequence = 1
  const next = () => sequence++
  const actions: PlayerAction[] = [
    ...takingActions(me.id, takings.before, next),
    { type: 'coast', playerId: me.id, sequence: next(), data: { activateScoop: false } },
    ...takingActions(me.id, takings.after, next),
    { type: 'repair', playerId: me.id, data: { subsystemId: target } },
  ]
  return {
    actions,
    description: `Run cold and repair ${target}`,
    expectedDamage: 0,
    expectedHullDamage: 0,
    killsTarget: false,
    followsGoal: false,
    scans: false,
    heatDamage: 0,
    heatCarried: 0,
    massSpent: 0,
    completesStep: false,
    denialValue: 0,
    eventHull: 0,
    onHazard: false,
    repairs: target,
  }
}

/** Where `movement` ends the ship's move, and the heat the move puts on the loadout. */
function stayOf(situation: TacticalSituation, movement: MovementChoice): Stay {
  const { ship, status } = situation
  const preview =
    movement.kind === 'coast' && status.moored
      ? { ...movement.preview, moored: true }
      : movement.preview
  return {
    at: projectPosition(ship, movement.requiredFacing ?? ship.facing, preview),
    heat: moveHeat(movement),
  }
}

export function generateCandidates(
  situation: TacticalSituation,
  parameters: BotParameters
): ActionPlan[] {
  const { ship, status, currentGoal } = situation
  const candidates: ActionPlan[] = []

  const now = situation.view.eventSlots.now
  const wormholes = situation.view.openWormholes
  const planned = currentGoal?.plan
    ? movementFromPlan(ship, status, currentGoal.plan, now, wormholes)
    : null
  /**
   * A coast while moored holds the berth (the ship does not drift, it sits
   * where it is), so it cannot be a step toward a goal that is somewhere
   * else. The route planner offers one anyway when the real route is
   * unaffordable (it falls back to coarser targets, and with a tank too low
   * to burn, everything coarse is a coast), and a bot that accepted it scored
   * holding port as progress and stayed until the game timed out.
   */
  const goalMovement = planned && status.moored && planned.kind === 'coast' ? null : planned
  /**
   * A fold that saves the goal enough turns (behaviors/fold.ts) is the goal's
   * move this turn, in place of the route's first step: the decision is the
   * saving, not the candidates' scores, which would price the drive's heat
   * against a route the fold makes longer than it. So is a fold out of fire
   * that would gut the ship where the goal's step or a coast ends: the
   * candidates' scores read the threats where the ship is, not where it
   * lands, so the decision is the exposure (behaviors/exposure.ts).
   */
  const stays: Stay[] = [
    ...(goalMovement ? [stayOf(situation, goalMovement)] : []),
    stayOf(situation, coastChoice(false)),
  ]
  const fold = planFold(situation) ?? planEscape(situation, stays, parameters.repairHullThreshold)
  // A Penrose window on the way is the goal's move this turn, as a fold is:
  // the burn fills the tank instead of emptying it (behaviors/events.ts).
  const penrose = fold ? null : penroseMove(situation, goalMovement)
  if (fold) {
    const description =
      fold.kind === 'goal'
        ? `Fold for goal (${fold.saving} turns saved): ${currentGoal?.description}`
        : `Fold out of fire (${fold.stayLoss} hull at risk, ${fold.loss} after)`
    candidates.push(
      buildCandidate(
        situation,
        parameters,
        foldChoice(fold.to, fold.driveId, situation.ship),
        description,
        true
      )
    )
  } else if (penrose) {
    candidates.push(
      buildCandidate(
        situation,
        parameters,
        penrose,
        `Penrose burn${currentGoal ? ` for goal: ${currentGoal.description}` : ''}`,
        true
      )
    )
  } else if (goalMovement && currentGoal) {
    candidates.push(
      buildCandidate(situation, parameters, goalMovement, `Goal: ${currentGoal.description}`, true)
    )
  }
  // Every move the bot would make ends on the hazard in force: one that does not.
  const dodge = fold
    ? null
    : dodgeMove(
        situation,
        stays.map(s => s.at)
      )
  if (dodge)
    candidates.push(
      buildCandidate(situation, parameters, dodge.move, 'Dodge the hazard', dodge.onTheWay)
    )

  // Close on the most relevant enemy in this well when the goal is not already doing so.
  const readyWeapons = status.weapons.filter(isWeaponReady)
  if (readyWeapons.length > 0 && parameters.aggressiveness > 0) {
    // Worth leaving the route for: a ship a Destroy card names, a ship one
    // dock from winning the game, or a ship this turn's volley could finish
    // outright. Trading a turn of a cargo run for two points of hull on a
    // bystander who will repair at their next station is not a trade.
    const missionTargets = destroyTargetIds(situation.me)
    // Never toward a ship we escort or are about to.
    const holdFire = holdFireIds(situation)
    const prey = situation.opponents
      .filter(
        o =>
          o.sameWell &&
          !holdFire.has(o.player.id) &&
          // Nothing can be done to a ship still recovering from a respawn,
          // to one at a berth or to one in a Gamma-ray burst, so leaving the
          // route to reach it buys nothing.
          canBeTargeted(o.player, situation.view.stations, situation.view.eventSlots.now) &&
          o.ringDistance <= 3 &&
          (isKillTarget(situation.me, o) ||
            hullPotential(readyWeapons, o.shieldAbsorption) >= o.hull)
      )
      .sort(
        (a, b) =>
          Number(missionTargets.has(b.player.id)) - Number(missionTargets.has(a.player.id)) ||
          b.danger.score - a.danger.score ||
          a.ringDistance + a.sectorDistance - (b.ringDistance + b.sectorDistance)
      )[0]
    const alreadyChasing =
      (currentGoal?.type === 'hunt' || currentGoal?.type === 'interdict') &&
      currentGoal.targetPlayerId === prey?.player.id
    if (prey && !alreadyChasing) {
      const plan = planShipToTarget(
        ship,
        weaponRangeTarget(readyWeapons, prey.position),
        ENGAGE_PLAN_TURNS,
        0,
        routeTable(situation.view, situation.me, status.position)
      )
      const movement = plan ? movementFromPlan(ship, status, plan, now, wormholes) : null
      if (movement) {
        candidates.push(
          buildCandidate(situation, parameters, movement, `Engage ${prey.player.name}`, false)
        )
      }
    }
  }

  candidates.push(
    buildCandidate(
      situation,
      parameters,
      coastChoice(false),
      'Hold position',
      // When the goal's move is a fold or a Penrose burn, a coast is no step toward it.
      !fold && !penrose && goalMovement?.kind === 'coast'
    )
  )

  /**
   * Run cold and fix one thing. Nothing else offers this: every other
   * candidate scoops, shields up or fires, and a ship whose engines are broken
   * cannot burn or jump, so its goal plans fail and it would otherwise hold
   * position forever. The crew can only get outside on a turn the ship makes
   * no heat at all, so this candidate drains the loadout and coasts.
   */
  const coldRepair = coldRepairCandidate(situation)
  if (coldRepair) candidates.push(coldRepair)

  // A berth is worth the ride and the fuel the scoop skims, and nothing else:
  // the dock itself resolved on arrival. Casting off is always on the table
  // so that a bot whose goal it cannot yet afford has something to choose
  // besides "hold position", which it used to choose for the rest of the game.
  if (status.moored) {
    const castOff = castOffChoice(ship)
    if (castOff) {
      candidates.push(buildCandidate(situation, parameters, castOff, 'Cast off', false))
    }
  }

  const seen = new Set<string>()
  return candidates.filter(c => {
    const key = JSON.stringify(c.actions)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
