/**
 * Your ship: hull, heat, fuel, the hold, and missile ammo, which is private
 * and so lives here rather than under a tile.
 *
 * Each track shows where you are (solid) and where this turn leaves you
 * (ghost). Heat carries between turns, so its divider marks the dissipation:
 * left of it goes, right of it stays. Without a plan (a replay, someone else's
 * turn) the ghosts disappear.
 */
import { Box, Tooltip, Typography } from '@mui/material'
import {
  heatCeiling,
  fill,
  fuelCapacity,
  getDissipationCapacity,
  getMissileStats,
  heatAfterCheck,
  heatDamage,
  tankFuelAboard,
} from '@dangerous-inclinations/engine'
import { FONT_MONO } from '../../theme'
import { TABLE } from '../../design/tokens'
import { CargoTokens, PipTrack } from '../common/Tokens'
import { useGame } from '../../context/GameContext'
import { usePlanOptional } from '../../context/PlanContext'
import { useLiveView } from '../../context/AnimationContext'
import { EscortedBy } from './EscortedBy'
import { SoldAt } from './SoldAt'
import { hullOf, slotShortLabel, slotWithSubsystem } from '../../utils/slots'
import { placeLabel } from '../../utils/route'
import { TABLE_TEXT } from '../../text/table'
import { splitFuel } from '../../utils/fuel'

const T = TABLE_TEXT.status

/**
 * One round in a launcher: filled while it is aboard, an empty outline once it
 * has been fired. Drawn rather than counted because four of them read at a
 * glance and a number does not.
 */
function MissilePip({ spent, broken }: { spent: boolean; broken: boolean }) {
  const color = broken ? TABLE.inkFaint : spent ? TABLE.inkFaint : TABLE.ink
  return (
    <Box
      component="svg"
      viewBox="0 0 6 14"
      aria-hidden
      sx={{ width: 6, height: 14, display: 'block', flexShrink: 0 }}
    >
      <path
        d="M3 0.5 L4.9 4.5 V9.5 L5.8 13.2 H0.2 L1.1 9.5 V4.5 Z"
        fill={spent ? 'none' : color}
        stroke={color}
        strokeWidth={spent ? 0.9 : 0.5}
        strokeLinejoin="round"
      />
    </Box>
  )
}

export function StatusBlock({ accent }: { accent?: string }) {
  const { view } = useGame()
  const plan = usePlanOptional()
  // While a turn plays the tracks follow it, and nothing is being planned.
  const live = useLiveView()
  const me = live ? live.me : (plan?.me ?? view.me)
  if (!me) return null

  const dissipation = getDissipationCapacity(me.ship.subsystems)
  const maxFuel = fuelCapacity(me.ship)

  const heatNow = me.ship.heat.currentHeat
  /**
   * The whole heat rule: every point of energy on the loadout is a point of
   * heat at the check (RULES §Energy and Heat). While you plan, the loadout is
   * the plan's, and it starts empty: your turn clears last turn's energy, so
   * what the view still shows on your tiles is never counted again. Any other
   * time the check has already billed what your tiles hold, so there is no
   * ghost.
   */
  const planning = plan?.isMyTurn === true && !live
  const heatAfter = planning ? plan.projectedHeat : heatNow
  /** The most heat the check takes without hull: the redline plus what this ship dissipates. */
  const heatMax = heatCeiling(dissipation)
  const overHeat = heatDamage(heatAfter, dissipation)
  /** What is still on the track when the next turn starts. */
  const carried = heatAfterCheck(heatAfter, dissipation)

  const fuelNow = me.ship.reactionMass
  const fuelAfter = plan && !live ? plan.projectedFuel : fuelNow
  /** With a tank aboard the readout splits the ship's own fuel from the tank's. */
  const hasTank = me.ship.subsystems.some(s => s.type === 'fuel_tank')
  const tankFuel = tankFuelAboard(me.ship)
  const fuelLabel = (total: number) =>
    hasTank ? fill(T.fuelSplit, splitFuel(total, tankFuel)) : total

  const missiles = me.ship.subsystems.filter(s => s.type === 'missiles')
  const perTubeMax = getMissileStats().maxAmmo

  const crates = me.cargo.filter(c => c.isPickedUp && c.kind === 'crate').length
  const data = me.cargo.filter(c => c.isPickedUp && c.kind === 'data').length

  /**
   * A destroyed ship is off the board and one just back from Home cannot be
   * touched, and neither fact is visible anywhere else on your own column: an
   * opponent's card carries the badge but your own tracks did not, so a hull
   * that changed while your token was missing looked like it changed for no
   * reason.
   */
  const destroyed = me.ship.hitPoints <= 0
  const recovering = !destroyed && me.recovering
  const state = destroyed
    ? { label: T.destroyed, tip: T.destroyedTip }
    : recovering
      ? { label: T.untouchable, tip: T.untouchableTip }
      : null

  /** At the ceiling any heat at all is hull, so it gets its own state. */
  const atRedline = heatAfter >= heatMax

  return (
    <Box
      data-testid="status-block"
      sx={{
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 0.35,
        px: 0.75,
        py: 0.6,
        border: `1px solid ${TABLE.line}`,
        borderLeft: `3px solid ${accent ?? TABLE.plateEdge}`,
        bgcolor: TABLE.plateSunk,
        minWidth: 0,
      }}
    >
      {/* Where you are and which way you point, with the hold beside it. */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.75,
          rowGap: 0.2,
          flexWrap: 'wrap',
          minWidth: 0,
        }}
      >
        <Tooltip title={T.facingTip}>
          <Typography
            sx={{
              fontFamily: FONT_MONO,
              fontSize: '0.78rem',
              fontWeight: 700,
              color: TABLE.accent,
              lineHeight: 1.2,
              flexShrink: 0,
            }}
          >
            {T.facing[me.ship.facing]}
          </Typography>
        </Tooltip>
        <Typography
          sx={{
            fontFamily: FONT_MONO,
            fontSize: '0.78rem',
            color: TABLE.inkSoft,
            lineHeight: 1.2,
            minWidth: 0,
          }}
          noWrap
        >
          {placeLabel(me.ship)}
        </Typography>
        {state && (
          <Tooltip title={state.tip}>
            <Typography
              data-testid="ship-state"
              sx={{
                fontFamily: FONT_MONO,
                fontSize: '0.7rem',
                fontWeight: 700,
                letterSpacing: '0.06em',
                color: TABLE.danger,
                border: `1px solid ${TABLE.danger}`,
                px: 0.5,
                lineHeight: 1.4,
                flexShrink: 0,
              }}
            >
              {state.label}
            </Typography>
          </Tooltip>
        )}
        <Box sx={{ flex: 1, minWidth: 0 }} />
        <Tooltip title={T.cargoTip}>
          <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
            <CargoTokens crates={crates} data={data} size={9} />
          </Box>
        </Tooltip>
      </Box>

      {/* Escort markers on your own ship: public, and worth knowing who is riding on you. */}
      <EscortedBy player={view.players.find(p => p.isMe)} />
      {/* The stations that have bought from you: each buys one item, once. */}
      <SoldAt player={view.players.find(p => p.isMe)} />

      {/* Hull and heat, each on its own row: the heat track grows with the plan and must never wrap. */}
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: 0.35,
          minWidth: 0,
        }}
      >
        <PipTrack
          value={me.ship.hitPoints}
          max={me.ship.maxHitPoints}
          color={TABLE.hull}
          label={T.hull}
          size={9}
        />
        <Tooltip
          title={[
            planning && heatAfter > heatNow
              ? fill(T.heatTip.planned, { energy: heatAfter - heatNow })
              : '',
            fill(T.heatTip.check, { dissipation, carried }),
            overHeat > 0
              ? fill(T.heatTip.damage, { damage: overHeat })
              : fill(T.heatTip.redline, { max: heatMax }),
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
            <PipTrack
              value={heatNow}
              projected={heatAfter}
              max={heatMax}
              threshold={dissipation}
              color={TABLE.heat}
              label={T.heat}
              size={9}
              readout={
                <>
                  {heatNow}
                  {heatAfter !== heatNow && (
                    <Box component="span" sx={{ color: overHeat ? TABLE.heat : TABLE.ink }}>
                      →{heatAfter}
                    </Box>
                  )}
                  <Box
                    component="span"
                    sx={{
                      color: atRedline ? TABLE.danger : TABLE.inkFaint,
                      fontWeight: atRedline ? 700 : 400,
                    }}
                  >
                    /{heatMax}
                  </Box>
                </>
              }
            />
            {atRedline && overHeat === 0 && (
              <Typography
                data-testid="heat-redline"
                sx={{
                  fontFamily: FONT_MONO,
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  color: TABLE.danger,
                }}
                noWrap
              >
                {T.redline}
              </Typography>
            )}
            {overHeat > 0 && (
              <Typography
                sx={{
                  fontFamily: FONT_MONO,
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  color: TABLE.danger,
                }}
                noWrap
              >
                {fill(T.damage, { damage: overHeat })}
              </Typography>
            )}
          </Box>
        </Tooltip>
      </Box>

      {/* Fuel, then a line of missiles per launcher */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.35, minWidth: 0 }}>
        <Tooltip title={hasTank ? fill(T.fuelTankTip, splitFuel(fuelNow, tankFuel)) : T.fuelTip}>
          <Box sx={{ display: 'flex', minWidth: 0 }}>
            <PipTrack
              value={fuelNow}
              projected={fuelAfter}
              max={maxFuel}
              color={TABLE.fuel}
              label={T.fuel}
              size={9}
              readout={
                <>
                  {fuelLabel(fuelNow)}
                  {fuelAfter !== fuelNow && (
                    <Box
                      component="span"
                      sx={{ color: fuelAfter < fuelNow ? TABLE.inkSoft : TABLE.hull }}
                    >
                      →{fuelLabel(fuelAfter)}
                    </Box>
                  )}
                  <Box component="span" sx={{ color: TABLE.inkFaint, fontWeight: 400 }}>
                    /{maxFuel}
                  </Box>
                </>
              }
            />
          </Box>
        </Tooltip>
        {/*
          One line per launcher, named by its slot: two missiles tiles are two
          separate magazines and a single total cannot say which one is empty.
          The rounds are drawn rather than counted: four of them read at a
          glance, and a spent one leaves its outline behind so the magazine's
          size stays visible.
        */}
        {missiles.map(tile => {
          const left = tile.ammo ?? 0
          return (
            <Tooltip
              key={tile.id}
              title={fill(T.missilesTip, {
                slot: slotWithSubsystem(tile.id, tile.type, hullOf(me)),
                left,
                max: perTubeMax,
              })}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, minWidth: 0 }}>
                <Typography
                  variant="overline"
                  sx={{ color: TABLE.inkFaint, lineHeight: 1, minWidth: 30, flexShrink: 0 }}
                >
                  {slotShortLabel(tile.id)}
                </Typography>
                <Box sx={{ display: 'flex', gap: '3px', alignItems: 'center', flexShrink: 0 }}>
                  {Array.from({ length: perTubeMax }, (_, i) => (
                    <MissilePip key={i} spent={i >= left} broken={tile.isBroken === true} />
                  ))}
                </Box>
              </Box>
            </Tooltip>
          )
        })}
      </Box>
    </Box>
  )
}
