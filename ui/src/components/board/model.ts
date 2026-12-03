/**
 * The board model: everything either renderer draws, derived once.
 *
 * `useBoardModel()` reads GameContext (the view), AnimationContext (the turn
 * overlay and its effects) and PlanContext (previews of the turn being
 * built) and returns plain data plus the callbacks a click may fire. The SVG
 * board and the 3D board both consume it, so a range, a path or a target can
 * never differ between the two. No renderer computes anything rule-shaped.
 *
 * Time is not in here: a sliding token carries its `motion`, an effect its
 * `start` and `duration`, and each renderer reads its own clock.
 */
import { useCallback, useMemo } from 'react'
import type {
  EventCard,
  EventKind,
  Facing,
  GameView,
  Missile,
  MovementPlan,
  Position,
  Station,
  Subsystem,
} from '@dangerous-inclinations/engine'
import {
  crossingExit,
  fill,
  getJumpOptions,
  hazardAt,
  inBurst,
  getMissileStats,
  legalDeploymentsAgainst,
  placedShipPositions,
  projectMissilePath,
  SECTORS_PER_RING,
  STARTING_HIT_POINTS,
  inDockingReach,
  samePosition,
  sectorDistance,
  sectorStepToward,
  stationPosition,
} from '@dangerous-inclinations/engine'
import type { CameraShot, ShipMotion, TableEffect, WreckMotion } from '../../animation/beats'
import type { Ping } from '../../context/AnimationContext'
import { useAnimation, useLiveView } from '../../context/AnimationContext'
import { useGame } from '../../context/GameContext'
import { usePlanOptional } from '../../context/PlanContext'
import { useRoutePlanOptional } from '../../context/RoutePlanContext'
import { getPlayerColor } from '../../utils/playerColors'
import { TABLE } from '../../design/tokens'
import { BOARD_TEXT as BT } from '../../text/board'
import { visualForPlayer, type ShipVisual } from '../../ships/visual'
import { mooringSpot, type StationBerth } from '../../ships/station'
import {
  allWells,
  crowdOffset,
  facingAngle,
  positionPoint,
  radialPoint,
  type Point,
  type WreckCrowd,
} from './geometry'
import { weaponReach } from './reach'

export interface ShipToken {
  visual?: ShipVisual
  playerId: string
  name: string
  color: string
  position: Position
  facing: Facing
  /** Set while the token slides from its previous sector; renderers interpolate. */
  motion?: ShipMotion
  /**
   * Where this ship stands among the live ships sharing its sector, so that
   * neither renderer draws two hulls in the same place: `count` is how many are
   * on it and `index` is this one's place in seat order, which is the same at
   * every seat and on both boards. Alone is `{ index: 0, count: 1 }`.
   * `geometry.crowdOffset` turns it into the radial nudge each board applies.
   */
  crowd: { index: number; count: number }
  /**
   * Where a moored ship rides on its station (`ships/station.mooringSpot`):
   * the berth over its own sector, its place in the crowd on that sector
   * choosing inner or outer, or beside the cradle when the cradle is full.
   * Null off a station. Only the 3D board draws berths; the flat one keeps
   * the crowd.
   */
  berth: StationBerth | null
  /**
   * The Escort markers sitting on this ship, one per marking player, in seat
   * order: public, face-up on the table (RULES §Missions, Escort).
   */
  escorts: EscortBadge[]
  isActive: boolean
  isMe: boolean
  hitPoints: number
  maxHitPoints: number
  heat: number
}

export interface EscortBadge {
  playerId: string
  name: string
  color: string
}

/**
 * What a destroyed ship left behind, until a Salvage holder takes it. Public.
 * Several can share a sector, and share it with ships: `crowd` numbers them
 * and `geometry.wreckPoint` turns that into the place each board draws it.
 */
export interface WreckToken {
  id: string
  position: Position
  /** Set while the wreck drifts with the stations' step; renderers interpolate. */
  motion?: WreckMotion
  crowd: WreckCrowd
}

export interface HomeMarker {
  playerId: string
  name: string
  color: string
  position: Position
}

/** A player who has sold at a station: a marker in their colour on it (public). */
export interface StationSeller {
  playerId: string
  name: string
  color: string
}

/** A station, where both boards draw it: the engine's `stationPosition`. */
export interface StationMarker {
  id: string
  planetId: string
  position: Position
  /**
   * The players this station has bought from, in seat order: each buys one
   * item from a player, once per game (`PlayerView.soldAt`).
   */
  soldBy: StationSeller[]
  /** Set while the station makes its step; renderers interpolate. */
  motion?: WreckMotion
}

export function stationMarkers(
  stations: readonly Station[],
  sellers: ReadonlyArray<StationSeller & { soldAt: readonly string[] }> = [],
  motions: Readonly<Record<string, WreckMotion>> = {}
): StationMarker[] {
  return stations.map(station => ({
    id: station.id,
    planetId: station.planetId,
    position: stationPosition(station),
    motion: motions[station.id],
    soldBy: sellers
      .filter(s => s.soldAt.includes(station.planetId))
      .map(({ playerId, name, color }) => ({ playerId, name, color })),
  }))
}

/**
 * A missile in flight, drawn the same on both boards: where it goes next (the
 * orbital drift first, then the flight steps, asked of the engine), which way
 * it points, and where it stands among the missiles sharing its sector.
 */
export interface MissileToken {
  id: string
  ownerId: string
  targetId: string
  position: Position
  color: string
  /** Empty when the target has left the board: a dart and nothing more. */
  path: Position[]
  /** Where the dart points, in board radians: at the first place its path takes it. */
  heading: number
  /**
   * The board point the dart is drawn on: its sector, stepped abreast of the
   * others in it, so a salvo of four is four darts side by side and not one
   * dart drawn four times. Abreast is square to each dart's own heading, so a
   * salvo diving inward does not line up nose to tail.
   */
  point: Point
  tooltip: string
}

/** A launch sitting in the plan, not yet submitted. */
export interface MissilePreview {
  id: string
  from: Position
  target: Position
  /** Where it would fly on its launch turn: no ride, only flight steps. */
  path: Position[]
  color: string
  label: string
}

/** How far apart missiles sharing a sector stand, in board units. */
const MISSILE_SPREAD = 9

/** The label a planned launch carries. */
function missilePreviewLabel(targetName: string, count: number): string {
  const { stepsPerMove: steps } = getMissileStats()
  return count > 1
    ? fill(BT.plannedSalvo, { count, target: targetName, steps })
    : fill(BT.plannedMissile, { target: targetName, steps })
}

/** A planned launch's flight: a missile flies as it is fired, from where it is fired, with no ride. */
function previewPath(from: Position, target: Position): Position[] {
  return projectMissilePath({ ...from, movesMade: 0 }, target)
}

/** Where a dart points: at the first place its path takes it, or along its ring. */
function headingOf(at: Position, path: readonly Position[]): number {
  const next = path.find(step => !samePosition(step, at))
  if (!next || next.wellId !== at.wellId) return facingAngle(at, 'prograde')
  const here = positionPoint(at)
  const there = positionPoint(next)
  return Math.atan2(there.y - here.y, there.x - here.x)
}

/**
 * The missiles as both boards draw them. `targetAt` says where a target is
 * on the board, or null once it has left it; a missile at a target that has
 * gone has no path.
 */
function missileTokens(
  missiles: readonly Missile[],
  targetAt: (playerId: string) => Position | null,
  colorOf: (playerId: string) => string,
  nameOf: (playerId: string) => string
): MissileToken[] {
  const { stepsPerMove: steps, maxMoves: moves } = getMissileStats()
  return missiles.map(missile => {
    const position: Position = {
      wellId: missile.wellId,
      ring: missile.ring,
      sector: missile.sector,
    }
    const target = targetAt(missile.targetId)
    const path = target ? projectMissilePath(missile, target) : []
    const heading = headingOf(position, path)
    const sharing = missiles.filter(other => samePosition(other, missile))
    const step = (sharing.indexOf(missile) - (sharing.length - 1) / 2) * MISSILE_SPREAD
    const centre = positionPoint(position)
    return {
      id: missile.id,
      ownerId: missile.ownerId,
      targetId: missile.targetId,
      position,
      color: colorOf(missile.ownerId),
      path,
      heading,
      point: {
        x: centre.x + Math.cos(heading + Math.PI / 2) * step,
        y: centre.y + Math.sin(heading + Math.PI / 2) * step,
      },
      tooltip: fill(BT.missile, {
        owner: nameOf(missile.ownerId),
        target: nameOf(missile.targetId),
        left: moves - missile.movesMade,
        steps,
        moves,
      }),
    }
  })
}

/**
 * Where a card on the board comes from (RULES §Events): one of the deck's two
 * face-up slots, or a Wormhole whose mouths are open (they stay open after
 * its card leaves Now, until a Collapse).
 */
export type EventSlot = 'now' | 'coming' | 'open'

/**
 * What an event card marks on the board, the way the table's printed
 * markers mark it: Now in force and the open wormholes full, Coming a round
 * ahead and drawn lighter so a player can plan round it. Every sector is the
 * engine's answer.
 */
export interface EventMarks {
  slot: EventSlot
  cardId: number
  kind: EventKind
  /**
   * The red cells: where a ship ending its turn is hit (`hazardAt`), or where
   * nobody fires or scans into or out of (a Gamma-ray burst, `inBurst`).
   */
  cells: Position[]
  /** Sectors a crossing starts from (`crossingExit`): a wormhole's mouths, framed in red. */
  mouths: Position[]
  /** A card that takes a whole well, as its label at the well's hub. */
  label: { wellId: string } | null
  /** Where a Derelict's wreck comes down when the card reaches Now; null once it has. */
  derelict: Position | null
}

/** The cards that take a whole well, and so lie on its hub as a label. */
const WELL_LABELS: ReadonlySet<EventKind> = new Set([
  'magnetic_storm',
  'penrose_window',
  'tidal_disruption',
])

/** Every sector of every ring of every well, out of the engine's wells. */
function everyPosition(): Position[] {
  return allWells().flatMap(well =>
    well.rings.flatMap(ring =>
      Array.from({ length: SECTORS_PER_RING }, (_, sector) => ({
        wellId: well.id,
        ring: ring.ring,
        sector,
      }))
    )
  )
}

/** One card's marks, each sector asked of the engine. */
function marksOf(card: EventCard, slot: EventSlot, board: readonly Position[]): EventMarks {
  const place = card.place
  return {
    slot,
    cardId: card.id,
    kind: card.kind,
    cells: board.filter(p => hazardAt(card, p) !== null || inBurst(card, p)),
    mouths: board.filter(p => crossingExit([card], p) !== null),
    label: WELL_LABELS.has(card.kind) && place.kind === 'cells' ? { wellId: place.wellId } : null,
    derelict:
      slot === 'coming' && place.kind === 'wreck'
        ? { wellId: place.wellId, ring: place.ring, sector: place.sector }
        : null,
  }
}

/**
 * The board's marks for the open wormholes and the deck's two face-up slots,
 * Now first. A Wormhole in a slot whose pair is already open is drawn once,
 * as open.
 */
export function eventMarks(
  slots: GameView['eventSlots'],
  open: GameView['openWormholes']
): EventMarks[] {
  const cells = everyPosition()
  const isOpen = (card: EventCard) => open.some(o => o.id === card.id)
  return [
    ...open.map(card => marksOf(card, 'open', cells)),
    ...(['now', 'coming'] as const).flatMap(slot => {
      const card = slots[slot]
      return card && !isOpen(card) ? [marksOf(card, slot, cells)] : []
    }),
  ]
}

/** Sectors a click may pick, lit on both boards, and what the click does. */
export interface SectorPick {
  positions: Position[]
  onPick: (position: Position) => void
}

/** A stretch of the planned path, drawn as the arcs it rides or as one straight chord. */
export interface PlannedLeg {
  points: Position[]
  shape: 'arc' | 'chord'
}

/**
 * The planned path in legs. `points` are where each step starts and where the
 * plan ends; the hop out of `chordAt` (a fold or a wormhole crossing) is a
 * chord of its own and the rest are arcs, each with the sectors that repeat
 * dropped.
 */
export function plannedLegsOf(points: readonly Position[], chordAt: number): PlannedLeg[] {
  const legs: PlannedLeg[] = []
  const arc = (run: readonly Position[]) => {
    const kept = run.filter((p, i) => i === 0 || !samePosition(p, run[i - 1]))
    if (kept.length > 1) legs.push({ points: kept, shape: 'arc' })
  }
  if (chordAt < 0 || chordAt + 1 >= points.length) {
    arc(points)
    return legs
  }
  arc(points.slice(0, chordAt + 1))
  const [from, to] = [points[chordAt], points[chordAt + 1]]
  if (!samePosition(from, to)) legs.push({ points: [from, to], shape: 'chord' })
  arc(points.slice(chordAt + 1))
  return legs
}

/** The weapon whose range is drawn, from where it would be fired. */
interface FocusWeapon {
  weapon: Subsystem
  from: Position
  facing: Facing
}

export interface BoardModelOptions {
  /** Deployment phase: clicking a legal Black Hole ring-3 or ring-4 sector places your ship and Home. */
  onDeploy?: (position: Position) => void
  deploymentEnabled?: boolean
}

export interface BoardModel {
  ships: ShipToken[]
  wrecks: WreckToken[]
  homes: HomeMarker[]
  stations: StationMarker[]
  missiles: MissileToken[]
  missilePreviews: MissilePreview[]
  /**
   * The sectors the turn being built passes through, start included, in legs:
   * the arcs it rides, and a fold's straight chord, which rides no ring.
   */
  plannedLegs: PlannedLeg[]
  /** The route planner's chosen route, when one is in view and no turn is playing. */
  route: MovementPlan | null
  /** Every sector the focus weapon reaches from where it would be fired; empty without one. */
  rangeCells: Position[]
  /** Ships that can be targeted right now. */
  selectableIds: string[]
  /** Lanes that can be jumped from where the move starts. */
  activeLaneIds: string[]
  /** Non-null while a destination sector is being chosen for the route planner. */
  onPickDestination: ((position: Position) => void) | null
  /** Non-null when clicking a selectable ship aims the step being edited at it. */
  onPickTarget: ((playerId: string) => void) | null
  /** Non-null while this seat is placing its ship: the free sectors and what a click does. */
  deployment: SectorPick | null
  /** Non-null while a fold's sector is being picked: the sectors it may land on and what a click does. */
  foldPick: SectorPick | null
  /** The event cards face-up beside the board, Now then Coming; empty without the deck. */
  events: EventMarks[]
  /** True while a turn is being played back over the board. */
  animating: boolean
  /** Transient effects pushed by the animator; each carries `start` and `duration`. */
  effects: TableEffect[]
  /**
   * A ship the player asked to be shown. The rings are already in `effects`;
   * this is here for the renderers that can do more: the 3D board swings its
   * camera to the well. Its `id` changes on every ping, so asking for the same
   * ship twice answers twice.
   */
  ping: Ping | null
  /** What the 3D board's auto camera should frame while a turn plays; the flat board ignores it. */
  shot: CameraShot | null
  /**
   * The colour the plan being built is drawn in: the table's cream. A plan is
   * a projection, not a ship, so it never wears a seat colour.
   */
  planColor: string
  colorOf: (playerId: string) => string
  nameOf: (playerId: string) => string
  /**
   * The board point that ship's hull is drawn on: its sector, plus the radial
   * step it takes among the ships sharing it. A sector is a cell and a beam
   * aimed at the cell misses a hull standing beside its centre, so an effect
   * that knows whose it is asks here and only falls back to the sector when
   * the ship has left the table.
   */
  pointOf: (playerId: string) => Point | null
}

/**
 * Number each ship among the ships sharing its sector, in the order given
 * (seat order), and put a moored one on its station's berth: a ship docked
 * stays on its own sector, the station's or one within its reach, and rides
 * the cradle over it. Read off the resting positions, never off a slide: a
 * token half-way round the ring still belongs to the sector it is heading
 * for. `moorings` are the stations' sectors.
 */
export function crowdShips(
  tokens: ReadonlyArray<Omit<ShipToken, 'crowd' | 'berth'>>,
  moorings: readonly Position[]
): ShipToken[] {
  return tokens.map(token => {
    const sharing = tokens.filter(other => samePosition(other.position, token.position))
    const index = sharing.indexOf(token)
    const station = moorings.find(at => inDockingReach(at, token.position))
    const offset = station
      ? sectorStepToward(station.sector, token.position.sector) *
        sectorDistance(station.sector, token.position.sector)
      : 0
    return {
      ...token,
      crowd: { index, count: sharing.length },
      berth: station ? mooringSpot(offset, index) : null,
    }
  })
}

/**
 * Number each wreck among the wrecks on its sector and count the ships
 * standing there, so the wrecks take their own band and never sit on a hull.
 * Read off resting positions, like the ships' crowd.
 */
export function crowdWrecks(
  wrecks: ReadonlyArray<Omit<WreckToken, 'crowd'>>,
  ships: readonly ShipToken[]
): WreckToken[] {
  return wrecks.map(wreck => {
    const sharing = wrecks.filter(other => samePosition(other.position, wreck.position))
    return {
      ...wreck,
      crowd: {
        index: sharing.indexOf(wreck),
        count: sharing.length,
        ships: ships.filter(ship => samePosition(ship.position, wreck.position)).length,
      },
    }
  })
}

/** The board point a ship's hull is drawn on: its sector, nudged by its place in the crowd. */
export function shipPoint(ships: readonly ShipToken[], playerId: string): Point | null {
  const token = ships.find(s => s.playerId === playerId)
  return token ? radialPoint(token.position, crowdOffset(token.crowd)) : null
}

/**
 * A board with no game behind it (the route planner tool, the 3D harness):
 * the given ships, stations and names, and the empty values a quiet board
 * has for everything not given. Nothing is playing, planned or pickable.
 */
export function quietBoardModel(
  model: Pick<BoardModel, 'ships' | 'stations' | 'colorOf' | 'nameOf'> & Partial<BoardModel>
): BoardModel {
  return {
    wrecks: [],
    homes: [],
    missiles: [],
    missilePreviews: [],
    plannedLegs: [],
    route: null,
    rangeCells: [],
    selectableIds: [],
    activeLaneIds: [],
    onPickDestination: null,
    onPickTarget: null,
    deployment: null,
    foldPick: null,
    events: [],
    animating: false,
    effects: [],
    ping: null,
    shot: null,
    planColor: TABLE.ink,
    pointOf: playerId => shipPoint(model.ships, playerId),
    ...model,
  }
}

export function useBoardModel({ onDeploy, deploymentEnabled }: BoardModelOptions): BoardModel {
  const { view, nameOf } = useGame()
  const { overlay, effects, pinged, shot } = useAnimation()
  /*
   * Hull and heat as far as the playing turn has gone, as the cards show them.
   * The live view changes only in a beat that also moves the overlay, so the
   * board renders no more often for reading it.
   */
  const liveView = useLiveView()
  const livePlayers = (liveView ?? view).players
  const plan = usePlanOptional()
  const routePlan = useRoutePlanOptional()

  const colorOf = useCallback(
    (playerId: string) => getPlayerColor(view.players.findIndex(p => p.id === playerId)),
    [view.players]
  )

  /**
   * A token per living ship: where it is, and (while a turn is playing) the
   * slide it is in the middle of. The slide itself is not resolved here; a
   * renderer reads its own clock against `motion`.
   */
  const ships = useMemo<ShipToken[]>(() => {
    const escortsOf = (playerId: string): EscortBadge[] => {
      const ids =
        overlay?.escorts[playerId] ?? view.players.find(p => p.id === playerId)?.escortedBy ?? []
      return view.players.flatMap((p, index) =>
        ids.includes(p.id) ? [{ playerId: p.id, name: p.name, color: getPlayerColor(index) }] : []
      )
    }
    const tokens = view.players.flatMap<Omit<ShipToken, 'crowd' | 'berth'>>((player, index) => {
      const live = overlay?.ships[player.id]
      const publicShip = player.ship
      const shipNow = livePlayers.find(p => p.id === player.id)?.ship ?? publicShip
      if (!live && !publicShip) return []
      if (live && !live.alive) return []
      if (!live && publicShip?.isDestroyed) return []
      const position: Position = live
        ? live.position
        : { wellId: publicShip!.wellId, ring: publicShip!.ring, sector: publicShip!.sector }
      return [
        {
          playerId: player.id,
          name: player.name,
          color: getPlayerColor(index),
          visual: visualForPlayer(player),
          position,
          facing: live?.facing ?? publicShip!.facing,
          motion: live?.motion,
          escorts: escortsOf(player.id),
          isActive: player.isActive,
          isMe: player.isMe,
          hitPoints: shipNow?.hitPoints ?? 0,
          maxHitPoints: shipNow?.maxHitPoints ?? STARTING_HIT_POINTS,
          heat: shipNow?.heat ?? 0,
        },
      ]
    })
    return crowdShips(tokens, (overlay?.stations ?? view.stations).map(stationPosition))
  }, [view.players, view.stations, overlay, livePlayers])

  /** A token per wreck, crowded among the wrecks and ships on its sector. */
  const wrecks = useMemo<WreckToken[]>(
    () =>
      crowdWrecks(
        overlay?.wrecks ??
          view.wrecks.map(w => ({
            id: w.id,
            position: { wellId: w.wellId, ring: w.ring, sector: w.sector },
          })),
        ships
      ),
    [view.wrecks, overlay, ships]
  )

  const homes = useMemo<HomeMarker[]>(
    () =>
      view.players.flatMap((player, index) =>
        player.home
          ? [
              {
                playerId: player.id,
                name: player.name,
                color: getPlayerColor(index),
                position: player.home,
              },
            ]
          : []
      ),
    [view.players]
  )

  const positionOf = useCallback(
    (playerId: string): Position | null => {
      const token = ships.find(s => s.playerId === playerId)
      return token ? token.position : null
    },
    [ships]
  )

  const pointOf = useCallback((playerId: string) => shipPoint(ships, playerId), [ships])

  const liveStations = overlay?.stations ?? view.stations
  const stations = useMemo(
    () =>
      stationMarkers(
        liveStations,
        view.players.map((p, index) => ({
          playerId: p.id,
          name: p.name,
          color: getPlayerColor(index),
          soldAt: p.soldAt,
        })),
        overlay?.stationMotions
      ),
    [liveStations, view.players, overlay?.stationMotions]
  )
  const liveMissiles = overlay?.missiles ?? view.missiles
  /**
   * A missile in flight rides its orbit and then flies at its target. The
   * path is asked of the engine here, once, so neither board draws a path of
   * its own invention.
   */
  const missiles = useMemo(
    () => missileTokens(liveMissiles, positionOf, colorOf, nameOf),
    [liveMissiles, positionOf, colorOf, nameOf]
  )

  // --- planning overlays ---------------------------------------------------

  const plannedLegs = useMemo<PlannedLeg[]>(() => {
    if (!plan || !plan.isMyTurn || overlay) return []
    const points = [...plan.stepStart.map(s => s.position), plan.finalPosition.position]
    // A fold and a wormhole crossing ride no ring: each is a chord of its own.
    const chordAt = plan.steps.findIndex(
      s => s.kind === 'move' && (s.move.kind === 'fold' || s.move.kind === 'cross')
    )
    return plannedLegsOf(points, chordAt)
  }, [plan, overlay])

  const focusWeapon = useMemo<FocusWeapon | null>(() => {
    if (!plan || !plan.isMyTurn || overlay || !plan.focusWeaponId) return null
    const weapon = plan.pendingSubsystems.find(s => s.id === plan.focusWeaponId)
    if (!weapon) return null
    const stepIndex = plan.steps.findIndex(
      s => s.kind === 'fire' && s.subsystemId === plan.focusWeaponId
    )
    const at = stepIndex >= 0 ? plan.stepStart[stepIndex] : plan.finalPosition
    return { weapon, from: at.position, facing: at.facing }
  }, [plan, overlay])

  /**
   * The range is the engine's answer, sector by sector (`weaponReach`): the UI
   * never re-implements a rule, and both boards shade exactly the same wedges.
   */
  const rangeCells = useMemo<Position[]>(
    () =>
      focusWeapon ? weaponReach(focusWeapon.weapon, focusWeapon.from, focusWeapon.facing) : [],
    [focusWeapon]
  )

  const selectableIds = useMemo(() => {
    if (!plan || !plan.isMyTurn || overlay) return []
    const ids = new Set<string>()
    for (const step of plan.steps) {
      if (step.kind !== 'fire' && step.kind !== 'scan') continue
      for (const target of plan.targetsInRange(step)) ids.add(target.id)
    }
    return [...ids]
  }, [plan, overlay])

  /**
   * A launch you have queued but not yet sent, drawn from where it would be
   * fired: on its launch turn a missile flies from there with no ride.
   */
  const missilePreviews = useMemo<MissilePreview[]>(() => {
    if (!plan || !plan.isMyTurn || overlay) return []
    return plan.steps.flatMap((step, index) => {
      if (step.kind !== 'fire' || !step.targetId) return []
      const weapon = plan.pendingSubsystems.find(s => s.id === step.subsystemId)
      if (!weapon || weapon.type !== 'missiles') return []
      const target = plan.targets.find(t => t.id === step.targetId)
      if (!target) return []
      const from = plan.stepStart[index]?.position ?? plan.finalPosition.position
      return [
        {
          id: step.id,
          from,
          target: target.position,
          path: previewPath(from, target.position),
          color: colorOf(plan.me.id),
          label: missilePreviewLabel(nameOf(target.id), step.count),
        },
      ]
    })
  }, [plan, overlay, colorOf, nameOf])

  const activeLaneIds = useMemo(() => {
    if (!plan || !plan.isMyTurn) return []
    return getJumpOptions(plan.moveFrom.position).map(o => o.lane.id)
  }, [plan])

  // Exactly where the rules would let this ship go (RULES §Setup): both
  // rings, three sectors clear of every ship already placed: the engine's own
  // answer, so the board cannot offer a cell the server would refuse.
  const legalDeployments = useMemo<Position[]>(
    () => (deploymentEnabled ? legalDeploymentsAgainst(placedShipPositions(view)) : []),
    [deploymentEnabled, view]
  )

  const deployment = useMemo(
    () =>
      deploymentEnabled && onDeploy ? { positions: legalDeployments, onPick: onDeploy } : null,
    [deploymentEnabled, onDeploy, legalDeployments]
  )

  // A destination is only picked on your own turn, and never over a turn that
  // is still playing out.
  const onPickDestination =
    plan && routePlan && plan.isMyTurn && plan.picking?.kind === 'destination' && !overlay
      ? routePlan.setRouteDestination
      : null
  // A fold's sector likewise: your turn, picking a fold, nothing playing.
  const foldPositions = plan?.foldTargets
  const pickFold = plan?.pickFold
  const foldPicking = !!plan && plan.isMyTurn && plan.picking?.kind === 'fold' && !overlay
  const foldPick = useMemo<SectorPick | null>(
    () =>
      foldPicking && foldPositions && pickFold
        ? { positions: foldPositions, onPick: pickFold }
        : null,
    [foldPicking, foldPositions, pickFold]
  )
  const onPickTarget = plan ? plan.pickTarget : null
  const route = routePlan && !overlay ? routePlan.route : null
  const events = useMemo(
    () => (view.events ? eventMarks(view.eventSlots, view.openWormholes) : []),
    [view.events, view.eventSlots, view.openWormholes]
  )

  return useMemo(
    () => ({
      ships,
      wrecks,
      homes,
      stations,
      missiles,
      missilePreviews,
      plannedLegs,
      route,
      rangeCells,
      selectableIds,
      activeLaneIds,
      onPickDestination,
      onPickTarget,
      deployment,
      foldPick,
      events,
      animating: overlay !== null,
      effects,
      ping: pinged,
      shot,
      planColor: TABLE.ink,
      colorOf,
      nameOf,
      pointOf,
    }),
    [
      ships,
      wrecks,
      homes,
      stations,
      missiles,
      missilePreviews,
      plannedLegs,
      route,
      rangeCells,
      selectableIds,
      activeLaneIds,
      onPickDestination,
      onPickTarget,
      deployment,
      foldPick,
      events,
      overlay,
      effects,
      pinged,
      shot,
      colorOf,
      nameOf,
      pointOf,
    ]
  )
}
