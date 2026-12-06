/**
 * A rival's loadout, seen from across the table and kept narrow: name and colour,
 * hull and heat, home port, the hold, the fuel they have burned, the score,
 * and the five slots.
 *
 * The crosshair by the name pings them: rings expand off their hull on the
 * board and, on the 3D board, the camera swings to their well. It asks the
 * table a question and changes nothing in the game: three wells and 120
 * sectors are a lot of board to search by eye.
 *
 * The slots are the interesting part. A face-down tile shows only which slot
 * it is, but the energy on it is public and stays until its owner's next turn.
 * Using a tile turns it face-up, so energy on a face-down slot was powered,
 * not used: one can only be a half shield, two is a full shield, a ballistic
 * rack or a sensor array, and a gun is dark until it fires. A face-up tile shows what
 * its last turn left on it (a railgun that fired still holds its four). A
 * tile you have seen through a scan carries an eye badge; it is face-up for
 * you alone.
 *
 * Clicking a slot names it: the slot a critical hit would break, or the tile a
 * scan will look at. A scan wants a face-down tile, but once you know them
 * all, any slot will do (the engine takes whichever it can and tells you).
 */
import { ShipMark } from '../../ships/ShipMark'
import { Box, IconButton, Tooltip, Typography } from '@mui/material'
import GpsFixedIcon from '@mui/icons-material/GpsFixed'
import type { PlayerView, SubsystemId } from '@dangerous-inclinations/engine'
import {
  MAX_HEAT,
  REDLINE,
  STARTING_HIT_POINTS,
  fill,
  holdCounts,
} from '@dangerous-inclinations/engine'
import { FONT_MONO } from '../../theme'
import { TABLE } from '../../design/tokens'
import { FONT_DISPLAY } from '../../design/press'
import { Panel } from '../common/Panel'
import { SubsystemTile } from '../common/SubsystemTile'
import { CargoTokens, PipTrack } from '../common/Tokens'
import { missionFamilyColor, missionFamilyLabel } from '../../utils/missions'
import { hullOf, slotLabel } from '../../utils/slots'
import { agentLabel } from '../../utils/agents'
import { useGame } from '../../context/GameContext'
import { useAnimationControls, useLiveView } from '../../context/AnimationContext'
import { EscortedBy } from './EscortedBy'
import { splitFuel } from '../../utils/fuel'
import { SoldAt } from './SoldAt'
import { TABLE_TEXT } from '../../text/table'

const T = TABLE_TEXT.opponent

const SLOT_TILE = 36
const FIXED_TILE = 22

interface OpponentCardProps {
  player: PlayerView
  color: string
  /** Non-null when a click on a slot means something. */
  picking: 'crit' | 'peek' | null
  onPickSlot?: (playerId: string, slotId: SubsystemId) => void
  onPickPlayer?: (playerId: string) => void
  selectedSlotId?: SubsystemId | null
  isTargeted?: boolean
  pulses: Record<string, number>
}

export function OpponentCard({
  player: committed,
  color,
  picking,
  onPickSlot,
  onPickPlayer,
  selectedSlotId,
  isTargeted,
  pulses,
}: OpponentCardProps) {
  // While a turn plays the card follows it beat by beat, not the view it will commit.
  const live = useLiveView()
  const player = live?.players.find(p => p.id === committed.id) ?? committed
  const ship = player.ship
  const destroyed = ship?.isDestroyed ?? false
  const { ping } = useAnimationControls()
  /** Who plays this seat: an agent's driver and model, or nothing for people and bots. */
  const { seats, view } = useGame()
  const agent = agentLabel(seats.find(s => s.playerId === player.id)?.agent)
  /** Back at Home with a full hull, untouchable until its own next turn ends. */
  const recovering = !destroyed && player.recovering
  // The rival's slots are named for the rival's hull, not yours.
  const hull = hullOf(player)
  const slots = [...player.slots].sort((a, b) =>
    a.group === b.group ? a.index - b.index : a.group === 'forward' ? -1 : 1
  )

  const clickable = picking !== null && !!onPickSlot
  const peekOnly = picking === 'peek'
  const allSlotsKnown = slots.every(slot => slot.type !== null)
  /** Fuel in the tanks this viewer can read (face-up or scanned), or null with none. */
  const tanks = slots.filter(slot => slot.type === 'fuel_tank' && slot.fuel !== null)
  const readableTank = tanks.length ? tanks.reduce((n, slot) => n + (slot.fuel ?? 0), 0) : null
  const peekable = (slot: (typeof slots)[number]) =>
    !peekOnly || slot.type === null || allSlotsKnown

  return (
    <Panel
      accent={color}
      dense
      sx={{
        flexShrink: 0,
        minWidth: 0,
        // Flat, like everything else: a target is ruled in red, the seat acting in its colour.
        outline: isTargeted
          ? `2px solid ${TABLE.accent}`
          : player.isActive
            ? `1px solid ${color}`
            : 'none',
        outlineOffset: isTargeted ? -2 : -1,
        opacity: destroyed ? 0.6 : recovering ? 0.8 : 1,
      }}
      title={
        <Box
          onClick={onPickPlayer ? () => onPickPlayer(player.id) : undefined}
          sx={{
            display: 'flex',
            alignItems: 'baseline',
            gap: 0.6,
            minWidth: 0,
            cursor: onPickPlayer ? 'pointer' : 'default',
          }}
        >
          <Box sx={{ width: 42, height: 20, flexShrink: 0, alignSelf: 'center' }}>
            <ShipMark appearance={player.appearance} accent={color} />
          </Box>
          {/* The name on a block of the seat's colour: the chip the board's token matches. */}
          <Typography
            sx={{
              fontFamily: FONT_DISPLAY,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              fontWeight: 600,
              fontSize: '0.86rem',
              color: TABLE.onSelected,
              bgcolor: color,
              px: 0.6,
              lineHeight: 1.45,
              flexShrink: 0,
              alignSelf: 'center',
            }}
            noWrap
          >
            {player.name}
          </Typography>
          {agent && (
            // The name always fits; the driver and model give way and tell the rest on hover.
            <Tooltip title={agent}>
              <Typography
                noWrap
                sx={{
                  fontFamily: FONT_MONO,
                  fontSize: '0.7rem',
                  color: TABLE.inkSoft,
                  lineHeight: 1.2,
                  minWidth: 0,
                  flex: '1 1 auto',
                }}
              >
                {agent}
              </Typography>
            </Tooltip>
          )}
          <Tooltip title={destroyed ? T.findDestroyed : fill(T.find, { name: player.name })}>
            <Box component="span" sx={{ display: 'flex', flexShrink: 0 }}>
              <IconButton
                size="small"
                aria-label={fill(T.ping, { name: player.name })}
                disabled={destroyed || !ship}
                onClick={event => {
                  // The card's own click aims this turn's step at the player;
                  // the crosshair only looks.
                  event.stopPropagation()
                  ping(player.id)
                }}
                sx={{ p: 0.25, color: TABLE.inkFaint, '&:hover': { color } }}
              >
                <GpsFixedIcon sx={{ fontSize: 14 }} />
              </IconButton>
            </Box>
          </Tooltip>
          {player.isActive && (
            <Typography variant="overline" sx={{ color, lineHeight: 1, fontSize: '0.7rem' }}>
              {T.acting}
            </Typography>
          )}
          {destroyed && (
            <Typography
              variant="overline"
              sx={{ color: TABLE.danger, lineHeight: 1, fontSize: '0.7rem' }}
            >
              {T.lost}
            </Typography>
          )}
          {recovering && (
            <Tooltip title={T.respawnedTip}>
              <Typography
                variant="overline"
                noWrap
                sx={{ color: TABLE.accent, lineHeight: 1, fontSize: '0.7rem', flexShrink: 0 }}
              >
                {T.respawned}
              </Typography>
            </Tooltip>
          )}
        </Box>
      }
      action={
        <Tooltip title={fill(T.points, { points: player.points, toWin: view.pointsToWin })}>
          <Box sx={{ display: 'flex', gap: '3px', alignItems: 'center', flexShrink: 0 }}>
            {Array.from({ length: view.pointsToWin }, (_, i) => (
              <Box
                key={i}
                sx={{
                  width: 8,
                  height: 12,
                  bgcolor: i < player.points ? TABLE.accentBlock : 'transparent',
                  border: `1px solid ${i < player.points ? TABLE.accentBlock : TABLE.unlitEdge}`,
                }}
              />
            ))}
          </Box>
        </Tooltip>
      }
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.35, minWidth: 0 }}>
        <PipTrack
          value={ship?.hitPoints ?? 0}
          max={ship?.maxHitPoints ?? STARTING_HIT_POINTS}
          color={TABLE.hull}
          label={T.hull}
          size={8}
        />
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
          <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
            {/* The track's length, red from the redline: past it every point more than the ship dissipates costs hull. */}
            <PipTrack
              value={ship?.heat ?? 0}
              max={Math.max(MAX_HEAT, ship?.heat ?? 0)}
              color={ship && ship.heat >= REDLINE ? TABLE.danger : TABLE.heat}
              label={T.heat}
              size={8}
            />
          </Box>
          {/* Fuel is public: the cubes sit on the loadout (RULES §Hidden Information). */}
          <Tooltip title={T.fuelTip}>
            <Typography
              sx={{
                fontFamily: FONT_MONO,
                fontSize: '0.72rem',
                fontWeight: 700,
                color: TABLE.fuel,
                lineHeight: 1,
                flexShrink: 0,
              }}
            >
              {readableTank === null
                ? (ship?.fuel ?? 0)
                : fill(T.fuelSplit, splitFuel(ship?.fuel ?? 0, readableTank))}
              <Box component="span" sx={{ color: TABLE.inkFaint, fontWeight: 400 }}>
                {' '}
                {T.fuel}
              </Box>
            </Typography>
          </Tooltip>
        </Box>

        {/* Home is on the board with a marker of its own and never moves, so
            printing it on the card was a line that told nobody anything. */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
          <Tooltip title={T.cargoTip}>
            <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
              <CargoTokens {...holdCounts(player)} size={8} />
            </Box>
          </Tooltip>
          <EscortedBy player={player} />
          <SoldAt player={player} />
        </Box>

        {/* The five slots, on one row */}
        <Box sx={{ display: 'flex', gap: '5px', alignItems: 'flex-start', minWidth: 0 }}>
          {slots.map(slot => (
            <SubsystemTile
              key={slot.id}
              id={slot.id}
              type={slot.type}
              hull={hull}
              knownVia={slot.knownVia}
              isBroken={slot.isBroken}
              allocatedEnergy={slot.allocatedEnergy}
              ammo={slot.ammo}
              size={SLOT_TILE}
              cubeSize={5}
              selected={selectedSlotId === slot.id}
              highlighted={clickable && peekable(slot)}
              pulse={Boolean(pulses[`${player.id}:${slot.id}`])}
              onClick={
                clickable && onPickSlot !== undefined && peekable(slot)
                  ? () => onPickSlot(player.id, slot.id)
                  : undefined
              }
            />
          ))}
        </Box>

        {/* The fixed systems, as small badges */}
        <Box sx={{ display: 'flex', gap: '5px', alignItems: 'flex-start', minWidth: 0 }}>
          {player.fixed.map(fixed => (
            <Tooltip
              key={fixed.id}
              title={
                fixed.isBroken
                  ? fill(T.fixedBroken, { slot: slotLabel(fixed.id, hull) })
                  : slotLabel(fixed.id, hull)
              }
            >
              <Box>
                <SubsystemTile
                  id={fixed.id}
                  type={fixed.type}
                  hull={hull}
                  knownVia="revealed"
                  isBroken={fixed.isBroken}
                  allocatedEnergy={fixed.allocatedEnergy}
                  size={FIXED_TILE}
                  cubeSize={5}
                  pulse={Boolean(pulses[`${player.id}:${fixed.id}`])}
                  onClick={
                    picking === 'crit' && onPickSlot !== undefined
                      ? () => onPickSlot(player.id, fixed.id)
                      : undefined
                  }
                  selected={selectedSlotId === fixed.id}
                  highlighted={picking === 'crit'}
                />
              </Box>
            </Tooltip>
          ))}
        </Box>

        {/* Completed missions, face-up for everyone */}
        {player.completedMissions.length > 0 && (
          <Box sx={{ display: 'flex', gap: '4px', flexWrap: 'wrap', minWidth: 0 }}>
            {player.completedMissions.map(mission => (
              <Tooltip key={mission.id} title={missionFamilyLabel(mission)}>
                <Typography
                  sx={{
                    fontFamily: FONT_DISPLAY,
                    textTransform: 'uppercase',
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    letterSpacing: '0.08em',
                    lineHeight: 1.6,
                    px: 0.5,
                    color: missionFamilyColor(mission),
                    border: `1px solid ${missionFamilyColor(mission)}`,
                  }}
                >
                  {missionFamilyLabel(mission)}
                </Typography>
              </Tooltip>
            ))}
          </Box>
        )}
      </Box>
    </Panel>
  )
}
