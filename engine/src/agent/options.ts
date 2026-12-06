/**
 * What a seat can legally do right now, computed from its own view with the
 * same pure functions the UI uses for previews. Agents read this instead of
 * guessing, so an illegal move is never their only option.
 */
import type { Facing, Position } from '../models/game.ts'
import { isOpeningRound, isQuietTurn, oppositeFacing } from '../models/game.ts'
import type { SubsystemId } from '../models/subsystems.ts'
import { getSubsystemConfig, isPowerableType } from '../models/subsystems.ts'
import type { GameView } from '../game/view.ts'
import { positionOf, ringVelocity } from '../game/geometry.ts'
import { inScanRange } from '../game/scan.ts'
import {
  canBeTargeted,
  canFireFrom,
  canScanFrom,
  isInWeaponRange,
  isTouchable,
} from '../game/targeting.ts'
import {
  legalMoves,
  projectPosition,
  type LegalBurn,
  type LegalJump,
  type MovementPreview,
} from '../game/movement.ts'
import { isMooredAt } from '../game/stations.ts'
import { heatBudget } from '../game/heat.ts'
import { getDissipationCapacity } from '../game/ship.ts'
import { escortCandidates, unplacedEscorts } from '../game/escort.ts'
import { freePiracyCards, seizableItems, type SeizableItem } from '../game/piracy.ts'
import { onSurveyRing, surveyToTake } from '../game/survey.ts'
import { salvageToTake, salvageableWrecks } from '../game/salvage.ts'
import { foldEngines, foldFuel, jumpDriveOf } from '../game/fold.ts'
import { crossingEngines, crossingExit, crossingFuel } from '../game/wormhole.ts'
import { shieldsDown } from '../game/eventDeck.ts'
import { refusal, refusalText } from '../game/refusals.ts'

export type BurnOption = LegalBurn

export interface WeaponOption {
  weapon: SubsystemId
  type: string
  damage: number
  energy: number
  /** Missiles only: rounds left, and so the biggest salvo this subsystem can fire. */
  ammo: number | null
  /** Opponents in range from where the ship is now (before any move). */
  targetsNow: string[]
  /** Opponents in range after a plain coast. */
  targetsAfterCoast: string[]
  ready: boolean
  reason?: string
}

export interface SeatOptions {
  position: Position & { facing: Facing }
  velocity: number
  fuel: number
  /**
   * Heat the turn may still make before the track redlines. The loadout starts
   * the turn clear, so every cube this turn puts on, powered or used, comes
   * out of this.
   */
  heatBudget: number
  /** Heat already on the track, carried in from last turn. */
  heatCarried: number
  /** Dissipated at every check. What is not dissipated carries to the next turn. */
  dissipation: number
  /**
   * Broken subsystems, and whether a repair could land this turn: only a ship that
   * carries no heat in and makes none can name one (RULES §Energy and Heat).
   */
  repair: { broken: SubsystemId[]; possibleThisTurn: boolean }
  /** Every burn the engines, the thrusters and the tank allow, phasing included (`legalMoves`). */
  burns: BurnOption[]
  /** The jump from the departure arc the ship is in, if the tank covers it (`legalMoves`). */
  jump: LegalJump | null
  /**
   * A jump drive aboard: whether it can fold this turn (unbroken, unused, the
   * fuel in the tank), the energy it puts on the drive (heat at the check)
   * and the fuel it costs. Null with no drive aboard.
   */
  fold: { ready: boolean; reason?: string; energy: number; engines: number; fuel: number } | null
  /**
   * The ship on a mouth of an open wormhole (RULES §Events): where a
   * crossing comes out, whether it can go this turn, the energy it puts on
   * the engines, its fuel and whether the ship must rotate to prograde
   * first. Null otherwise.
   */
  cross: {
    to: Position
    ready: boolean
    reason?: string
    engines: number
    fuel: number
    needsRotation: boolean
  } | null
  /** Docked at a station: a coast holds the berth, only a burn casts off. */
  moored: boolean
  /** Fuel a scoop would gain this turn: 0 when the scoop is broken. */
  scoopGain: number
  weapons: WeaponOption[]
  /** Ships a scan reaches now, as the ship faces: its ring, ahead within range, or its sector. */
  scanTargets: string[]
  /** Ships a scan reaches now after a rotation: the other way along the ring. */
  scanTargetsIfRotated: string[]
  /**
   * Escort markers still in hand, and the carriers one could go on where the
   * ship is now (before the move) and after a plain coast. Marking is a
   * choice ("you may") and an action in the sequence, taken from where the
   * ship is at that point; null when no marker is in hand.
   */
  escort: { markersInHand: number; carriersNow: string[]; carriersAfterCoast: string[] } | null
  /**
   * A Survey that wants data, and whether a `survey` takes it where the ship
   * is now and after a plain coast (on Black Hole Ring 1); null when no card
   * wants data.
   */
  survey: { now: boolean; afterCoast: boolean } | null
  /**
   * A Salvage that wants a black box, and the wrecks a `salvage` could name
   * where the ship is now and after a plain coast; null when no card wants one.
   */
  salvage: { wrecksNow: string[]; wrecksAfterCoast: string[] } | null
  /**
   * Piracy cards free to seize (undone, no loot of their own aboard), and the
   * items one could take where the ship is now (before the move) and after a
   * plain coast. A seizure is an action in the sequence, taken from where the
   * ship is at that point; null with no card free.
   */
  seize: { freeCards: number; itemsNow: SeizableItem[]; itemsAfterCoast: SeizableItem[] } | null
  /**
   * Subsystems a `power` action may put energy on this turn (unbroken shields,
   * racks and sensors) and the amounts it may put. Each works until your next
   * turn, and a subsystem does one thing a turn: a rack powered cannot fire and a
   * sensor powered cannot scan, while firing or scanning leaves them up anyway.
   */
  power: Array<{ id: SubsystemId; type: string; amounts: number[] }>
}

/** Everything the active seat may legally do this turn. */
export function seatOptions(view: GameView): SeatOptions {
  const me = view.me
  if (!me) throw new Error('A spectator has no options')
  const ship = me.ship
  const here = { wellId: ship.wellId, ring: ship.ring, sector: ship.sector, facing: ship.facing }
  const velocity = ringVelocity(ship.wellId, ship.ring)

  const scoop = ship.subsystems.find(x => x.id === 'scoop')
  const scoopWorks = scoop !== undefined && !scoop.isBroken

  // A move needs working hardware and fuel, not just room on the board, and
  // phasing is fuel too: the engine's own list, so a ship with broken engines
  // or a dry tank is never offered a move the dry run then refuses.
  // A Penrose window in force opens outward burns an empty tank cannot pay for.
  const moves = legalMoves(ship, view.eventSlots.now)
  const burns: BurnOption[] = moves.burns
  const jump = moves.jumps[0] ?? null
  // A quiet turn is coast, burn or rotate only: the opening round (RULES §A
  // Turn), and this seat's own turn back from Home (RULES §Destruction and
  // Respawn). The reason is the referee's own words.
  const quiet = isQuietTurn(view.turn, me)
  const quietReason = refusalText(refusal(isOpeningRound(view.turn) ? 'quietOpening' : 'quietBack'))
  const drive = jumpDriveOf(ship)
  const foldPrice = foldFuel(ship)
  const foldReason = !drive
    ? undefined
    : quiet
      ? quietReason
      : drive.isBroken
        ? 'broken: repair it at a station or by a cold turn'
        : drive.usedThisTurn
          ? 'already used this turn'
          : ship.reactionMass < foldPrice
            ? `needs ${foldPrice} fuel`
            : undefined
  const fold = drive
    ? {
        ready: foldReason === undefined,
        ...(foldReason ? { reason: foldReason } : {}),
        energy: getSubsystemConfig('jump_drive').minEnergy,
        engines: foldEngines(),
        fuel: foldPrice,
      }
    : null
  const moored = isMooredAt(view.stations, here)
  const exit = crossingExit(view.openWormholes, here)
  const engines = ship.subsystems.find(s => s.id === 'engines')
  const rotation = ship.subsystems.find(s => s.id === 'rotation')
  // A crossing is made facing prograde, as a jump is: rotate first.
  const crossNeedsRotation = ship.facing !== 'prograde'
  const crossPrice = crossingFuel(ship)
  const crossReason = quiet
    ? quietReason
    : !engines || engines.isBroken
      ? 'engines broken'
      : crossNeedsRotation && (!rotation || rotation.isBroken || rotation.usedThisTurn)
        ? 'faces retrograde and cannot rotate to prograde'
        : ship.reactionMass < crossPrice
          ? `needs ${crossPrice} fuel`
          : undefined
  const cross = exit
    ? {
        to: exit,
        ready: crossReason === undefined,
        ...(crossReason ? { reason: crossReason } : {}),
        engines: crossingEngines(),
        fuel: crossPrice,
        needsRotation: crossNeedsRotation,
      }
    : null

  // A ship recovering from a respawn is untouchable until the turn it plays
  // next is over (RULES §Destruction and Respawn), so it is on nobody's
  // target list while the flag is up.
  const opponents = view.players.filter(p => !p.isMe && isTouchable(p))
  const now = view.eventSlots.now
  const afterCoast = projectPosition(ship, ship.facing, {
    kind: 'coast',
    moored,
  } as MovementPreview)
  const weapons: WeaponOption[] = ship.subsystems
    .filter(s => getSubsystemConfig(s.type).weaponStats)
    .map(weapon => {
      const config = getSubsystemConfig(weapon.type)
      const stats = config.weaponStats!
      const noAmmo = weapon.type === 'missiles' && (weapon.ammo ?? 0) <= 0
      const cold = quiet
      // A moored ship neither fires nor is fired at (RULES §Stations): nobody
      // is a target from a berth held since the turn began, and nobody at one
      // is a target. A Gamma-ray burst is the same both ways (RULES §Events).
      const inRange = (from: Position & { facing: Facing }) => {
        if (!canFireFrom(here, from, view.stations, now)) return []
        return opponents
          .filter(
            o =>
              canBeTargeted(o, view.stations, now) &&
              isInWeaponRange(weapon, from, positionOf(o.ship!))
          )
          .map(o => o.id)
      }
      return {
        weapon: weapon.id,
        type: weapon.type,
        damage: stats.damage,
        energy: config.minEnergy,
        ammo: weapon.type === 'missiles' ? (weapon.ammo ?? 0) : null,
        targetsNow: cold ? [] : inRange(here),
        targetsAfterCoast: cold ? [] : inRange(afterCoast),
        ready: !weapon.isBroken && !noAmmo && !cold,
        reason: weapon.isBroken ? 'broken' : noAmmo ? 'no ammo' : cold ? quietReason : undefined,
      }
    })

  const sensor = ship.subsystems.find(s => s.type === 'sensor_array' && !s.isBroken)
  // Nothing scans out of a Gamma-ray burst (RULES §Events).
  const scans = sensor && !quiet && canScanFrom(here, now)
  const scanTargets = scans
    ? opponents
        .filter(o => canBeTargeted(o, view.stations, now) && inScanRange(here, positionOf(o.ship!)))
        .map(o => o.id)
    : []
  const rotated = { ...here, facing: oppositeFacing(ship.facing) }
  const scanTargetsIfRotated = scans
    ? opponents
        .filter(
          o =>
            canBeTargeted(o, view.stations, now) &&
            !scanTargets.includes(o.id) &&
            inScanRange(rotated, positionOf(o.ship!))
        )
        .map(o => o.id)
    : []

  const markersInHand = unplacedEscorts(me.missions).length
  const escort =
    markersInHand > 0
      ? {
          markersInHand,
          carriersNow: escortCandidates(view, me.id, here, here),
          carriersAfterCoast: escortCandidates(view, me.id, afterCoast, here),
        }
      : null
  const survey = surveyToTake(me)
    ? { now: !quiet && onSurveyRing(here), afterCoast: !quiet && onSurveyRing(afterCoast) }
    : null
  const wrecksAt = (at: Position) =>
    quiet ? [] : salvageableWrecks(me, view.wrecks, at).map(w => w.id)
  const salvage = salvageToTake(me)
    ? { wrecksNow: wrecksAt(here), wrecksAfterCoast: wrecksAt(afterCoast) }
    : null

  const freeCards = freePiracyCards(me.missions, me.cargo).length
  const seize =
    freeCards > 0
      ? {
          freeCards,
          itemsNow: seizableItems(view, me.id, here),
          itemsAfterCoast: seizableItems(view, me.id, afterCoast),
        }
      : null

  const dissipation = getDissipationCapacity(ship.subsystems)
  const power = ship.subsystems
    // A Magnetic storm here drains every shield, and powering one is refused.
    .filter(
      s =>
        !quiet &&
        isPowerableType(s.type) &&
        !s.isBroken &&
        !(s.type === 'shields' && shieldsDown(view.eventSlots.now, here))
    )
    .map(s => {
      const c = getSubsystemConfig(s.type)
      const amounts: number[] = []
      for (let a = c.minEnergy; a <= c.maxEnergy; a += 1) amounts.push(a)
      return { id: s.id, type: s.type, amounts }
    })
  return {
    position: here,
    velocity,
    fuel: ship.reactionMass,
    // Room before the track redlines, not room to the dissipation, which heat
    // no longer resets to. Nothing on the loadout carries into this turn's
    // check: it is cleared when the turn starts.
    heatBudget: heatBudget(ship.heat.currentHeat, dissipation),
    heatCarried: ship.heat.currentHeat,
    dissipation,
    repair: {
      broken: ship.subsystems.filter(s => s.isBroken).map(s => s.id),
      possibleThisTurn: ship.heat.currentHeat === 0 && ship.subsystems.some(s => s.isBroken),
    },
    burns,
    jump,
    fold,
    cross,
    moored,
    scoopGain: scoopWorks ? velocity : 0,
    weapons,
    scanTargets,
    scanTargetsIfRotated,
    escort,
    seize,
    survey,
    salvage,
    power,
  }
}
