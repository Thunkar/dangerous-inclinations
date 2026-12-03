import { resolveShipAppearance, type ShipAppearance } from '../models/appearance.ts'
/**
 * What one player is allowed to know.
 *
 * `viewFor(state, viewerId)` redacts the game state down to public
 * information plus the viewer's own ship, cards and intel. The server sends
 * each client its own view; bots decide from a view, never from the state.
 *
 * Public: positions, facing, hull, heat, energy on every slot (cubes sit on
 * the tiles in the open, even face-down ones), home markers, crates carried,
 * face-up tiles, broken fixed systems, completed missions, missiles, stations,
 * wrecks, the Escort markers sitting on a ship, the fuel aboard, each item in
 * a hold by kind and opaque id, and the stations each player has sold at.
 * Private: face-down tile identities, the ammo in a face-down missiles tile,
 * missions in hand, the card an item belongs to, cargo destinations, mission
 * offers, what a scan showed you.
 *
 * A view shares no object with the state: in-process bots decide from it, and
 * nothing they do to it can reach the game.
 */
import type {
  GameState,
  Missile,
  Player,
  Position,
  Station,
  GamePhase,
  Wreck,
} from '../models/game.ts'
import type { HoldItemKind, Mission } from '../models/missions.ts'
import { aboard, holdItemKind } from '../models/missions.ts'
import type { SlotGroup, SubsystemId, SubsystemType } from '../models/subsystems.ts'
import type { EventCard } from '../models/eventDeck.ts'
import { isDestroyed } from './ship.ts'
import { comingCard, nowCard, openWormholeCards } from './eventDeck.ts'
import { completedMissions } from './missions/missionChecks.ts'

interface PublicShipView {
  wellId: string
  ring: number
  sector: number
  facing: Player['ship']['facing']
  hitPoints: number
  maxHitPoints: number
  heat: number
  /** Fuel aboard: cubes on the loadout, in the open like the hull and the heat. */
  fuel: number
  isDestroyed: boolean
}

export type SlotKnowledge = 'own' | 'revealed' | 'scanned' | null

export interface SlotView {
  id: SubsystemId
  group: SlotGroup
  index: number
  /** null = face-down and unknown to the viewer. */
  type: SubsystemType | null
  isBroken: boolean | null
  knownVia: SlotKnowledge
  /**
   * Energy cubes on the tile. Public: a hint about what the tile is. It stays
   * until its owner's next turn starts, so between turns it is what they used
   * or powered on their last one.
   */
  allocatedEnergy: number
  /**
   * Missiles left in a missiles tile, or null when the viewer cannot read the
   * tile. Ammo is private only while the tile is: a missiles tile reveals
   * itself the first time it launches, and after that the table can count what
   * is left. (A "rack" is the ballistic rack, a different tile.)
   */
  ammo: number | null
  /**
   * Fuel in a fuel tank, or null when the viewer cannot read the tile. A
   * face-down tank is full and its fuel is behind the screen: the ship's
   * public fuel leaves it out.
   */
  fuel: number | null
}

interface FixedSystemView {
  id: SubsystemId
  type: SubsystemType
  isBroken: boolean
  allocatedEnergy: number
}

export interface PlayerView {
  appearance?: ShipAppearance
  id: string
  name: string
  isMe: boolean
  isActive: boolean
  hasSubmittedLoadout: boolean
  hasDeployed: boolean
  home: Position | null
  /**
   * Back at Home from a respawn and untouchable until the end of the turn
   * they play next: no shot, no missile and no scan reaches them, and they
   * fire at nobody and scan nobody on it. Public: a ship nobody can touch is
   * something the whole table can see.
   */
  recovering: boolean
  ship: PublicShipView | null
  fixed: FixedSystemView[]
  slots: SlotView[]
  points: number
  completedMissions: Mission[]
  /**
   * The players whose Escort markers sit on this ship. Public: the marker is
   * on the table face-up, though the card it came from stays in its holder's
   * hand.
   */
  escortedBy: string[]
  /**
   * Planets whose station this player has sold at: each buys nothing more
   * from them. Public: a marker on the station.
   */
  soldAt: string[]
  /**
   * The items aboard, one token each, so a pirate can name the one it takes.
   * The kind is public (a crate, loot or data on the ship). The id is an
   * opaque token dealt with the card (`dealMissionOffers`) and says nothing
   * about which card the item belongs to; that stays in the owner's hand.
   */
  hold: { cargoId: string; kind: HoldItemKind }[]
}

export interface GameView {
  turn: number
  phase: GamePhase
  activePlayerIndex: number
  activePlayerId: string
  players: PlayerView[]
  stations: Station[]
  missiles: Missile[]
  /** What destroyed ships left behind, until a Salvage holder takes it. Public. */
  wrecks: Wreck[]
  winnerId?: string
  /** Someone has reached the points needed; the game ends when this round does. */
  finalRound: boolean
  /**
   * Points that trigger the final round, as the table agreed before the deal.
   * Public: everyone is playing to the same number.
   */
  pointsToWin: number
  /** Whether the table plays with the round event deck (RULES §Events). */
  events: boolean
  /** The event deck's two face-up slots; the draw pile's order stays hidden. */
  eventSlots: { coming: EventCard | null; now: EventCard | null }
  /** The Wormholes open on the board (RULES §Events), in card order: their mouths stay open until a Collapse. */
  openWormholes: EventCard[]
  /** A copy of the viewer's full player record, or null for a spectator. */
  me: Player | null
}

/**
 * A hold counted as the table counts it: crates (a Deliver crate or loot,
 * both crate tokens) and data.
 */
export function holdCounts(player: Pick<PlayerView, 'hold'>): { crates: number; data: number } {
  const data = player.hold.filter(item => item.kind === 'data').length
  return { crates: player.hold.length - data, data }
}

/** `unseenFuel`: what the viewer cannot count, the fuel in tanks it cannot read. */
function shipView(player: Player, unseenFuel: number): PublicShipView | null {
  if (!player.hasDeployed) return null
  const s = player.ship
  return {
    wellId: s.wellId,
    ring: s.ring,
    sector: s.sector,
    facing: s.facing,
    hitPoints: s.hitPoints,
    maxHitPoints: s.maxHitPoints,
    heat: s.heat.currentHeat,
    fuel: s.reactionMass - unseenFuel,
    isDestroyed: isDestroyed(s),
  }
}

function playerViewFor(state: GameState, player: Player, viewer: Player | null): PlayerView {
  const isMe = viewer?.id === player.id
  const scanned = new Set(viewer?.intel[player.id] ?? [])
  const loadoutKnown = player.hasSubmittedLoadout

  const slots: SlotView[] = player.ship.subsystems
    .filter(s => s.slotGroup !== undefined)
    .map(s => {
      const known: SlotKnowledge = isMe
        ? 'own'
        : s.isRevealed
          ? 'revealed'
          : scanned.has(s.id)
            ? 'scanned'
            : null
      const visible = known !== null && loadoutKnown
      return {
        id: s.id,
        group: s.slotGroup!,
        index: s.slotIndex!,
        type: visible ? s.type : null,
        isBroken: visible ? s.isBroken : null,
        knownVia: visible ? known : null,
        allocatedEnergy: s.allocatedEnergy,
        ammo: visible && s.type === 'missiles' ? (s.ammo ?? 0) : null,
        fuel: visible && s.type === 'fuel_tank' ? (s.fuel ?? 0) : null,
      }
    })
  const unseenFuel = player.ship.subsystems
    .filter(s => s.slotGroup !== undefined && !slots.find(v => v.id === s.id)!.type)
    .reduce((n, s) => n + (s.fuel ?? 0), 0)

  return {
    id: player.id,
    name: player.name,
    isMe,
    isActive: state.players[state.activePlayerIndex]?.id === player.id,
    hasSubmittedLoadout: player.hasSubmittedLoadout,
    appearance: resolveShipAppearance(player.hasSubmittedLoadout ? player.appearance : undefined),
    hasDeployed: player.hasDeployed,
    home: player.home ? { ...player.home } : null,
    recovering: player.recovering,
    ship: shipView(player, unseenFuel),
    fixed: player.ship.subsystems
      .filter(s => s.slotGroup === undefined)
      .map(s => ({
        id: s.id,
        type: s.type,
        isBroken: s.isBroken,
        allocatedEnergy: s.allocatedEnergy,
      })),
    slots,
    points: player.points,
    completedMissions: structuredClone(completedMissions(player)),
    soldAt: [...player.soldAt],
    hold: aboard(player.cargo).map(c => ({ cargoId: c.id, kind: holdItemKind(c) })),
    escortedBy: state.players
      .filter(p =>
        p.missions.some(
          m => m.type === 'escort' && !m.isCompleted && m.markedPlayerId === player.id
        )
      )
      .map(p => p.id),
  }
}

export function viewFor(state: GameState, viewerId: string | null): GameView {
  const me = viewerId ? (state.players.find(p => p.id === viewerId) ?? null) : null
  return {
    turn: state.turn,
    phase: state.phase,
    activePlayerIndex: state.activePlayerIndex,
    activePlayerId: state.players[state.activePlayerIndex]?.id ?? '',
    players: state.players.map(p => playerViewFor(state, p, me)),
    stations: state.stations.map(s => ({ ...s })),
    missiles: state.missiles.map(m => ({ ...m })),
    wrecks: state.wrecks.map(w => ({ ...w })),
    winnerId: state.winnerId,
    finalRound: state.finalRound === true,
    pointsToWin: state.pointsToWin,
    events: state.events,
    eventSlots: structuredClone({ coming: comingCard(state), now: nowCard(state) }),
    openWormholes: structuredClone(openWormholeCards(state)),
    me: me ? structuredClone(me) : null,
  }
}
