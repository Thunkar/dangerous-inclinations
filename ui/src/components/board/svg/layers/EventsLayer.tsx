/**
 * The event deck's marks (RULES §Events), the way the table's printed markers
 * lie on the board, all in red: a hazard's cells, a wormhole's mouths
 * framed, a card that takes a whole well as a black label with its icon on
 * the well's hub, and where a Derelict comes down. The
 * card in force and the open wormholes are drawn full; the Coming card
 * lighter and dashed, so a player can plan round it.
 *
 * Every sector is in the model, asked of the engine; this only draws it.
 */
import { memo } from 'react'
import type { Position } from '@dangerous-inclinations/engine'
import { TABLE } from '../../../../design/tokens'
import { EVENT_PATHS } from '../../../../art/eventArt'
import { BOARD } from '../palette'
import { ringRadius, sectorWedgePath, wellCenter } from '../../geometry'
import type { EventMarks } from '../../model'
import { eventLabel } from '../../labels'

/** Half-width of a marked cell: the weapon range's band, so a cell reads as a sector. */
const BAND = 13
/** A mouth's frame sits a little outside its cell, so a ship inside it stays clear. */
const FRAME_BAND = 16
/** A well label's side at most, in board units. */
const LABEL_SIDE = 52

/** How strong each slot prints: Now and an open wormhole full, Coming a round ahead and lighter. */
const NOW_INK = { fill: 0.3, edge: 0.75, frame: 2.4, dash: undefined, label: 1 } as const
const INK = {
  now: NOW_INK,
  open: NOW_INK,
  coming: { fill: 0.14, edge: 0.6, frame: 1.4, dash: '4 3', label: 0.55 },
} as const

function cellKey(p: Position) {
  return `${p.wellId}:${p.ring}:${p.sector}`
}

/** The label a whole-well card lies on the hub as: a black tile, its icon in red. */
function WellLabel({ marks, wellId }: { marks: EventMarks; wellId: string }) {
  const ink = INK[marks.slot]
  const center = wellCenter(wellId)
  // Inside ring 1's band, so the tile never covers a sector, and no bigger than a station.
  const side = Math.min((ringRadius(wellId, 1) - BAND) * 1.25, LABEL_SIDE)
  // Coming sits beside Now when both take the same hub.
  const x = center.x - side / 2 + (marks.slot === 'coming' ? side * 0.35 : 0)
  const y = center.y - side / 2 + (marks.slot === 'coming' ? side * 0.35 : 0)
  return (
    <g opacity={ink.label}>
      <rect
        x={x}
        y={y}
        width={side}
        height={side}
        fill="#000"
        stroke={TABLE.event}
        strokeWidth={1}
        strokeDasharray={ink.dash}
      />
      <path
        d={EVENT_PATHS[marks.kind]}
        fillRule="evenodd"
        fill={TABLE.event}
        transform={`translate(${x + side * 0.15} ${y + side * 0.15}) scale(${(side * 0.7) / 64})`}
      />
    </g>
  )
}

const CardMarks = memo(function CardMarks({ marks }: { marks: EventMarks }) {
  const ink = INK[marks.slot]
  return (
    <g className={`event-${marks.slot}`}>
      <title>{eventLabel(marks)}</title>
      {marks.hazard.map(p => {
        const radius = ringRadius(p.wellId, p.ring)
        return (
          <path
            key={cellKey(p)}
            d={sectorWedgePath(p.wellId, p.sector, radius - BAND, radius + BAND)}
            fill={TABLE.event}
            fillOpacity={ink.fill}
            stroke={TABLE.event}
            strokeOpacity={ink.edge}
            strokeWidth={0.8}
            strokeDasharray={ink.dash}
          />
        )
      })}
      {marks.mouths.map(p => {
        const radius = ringRadius(p.wellId, p.ring)
        return (
          <path
            key={cellKey(p)}
            d={sectorWedgePath(p.wellId, p.sector, radius - FRAME_BAND, radius + FRAME_BAND)}
            fill={TABLE.event}
            fillOpacity={ink.fill * 0.35}
            stroke={TABLE.event}
            strokeWidth={ink.frame}
            strokeDasharray={ink.dash}
          />
        )
      })}
      {marks.derelict && (
        <path
          d={sectorWedgePath(
            marks.derelict.wellId,
            marks.derelict.sector,
            ringRadius(marks.derelict.wellId, marks.derelict.ring) - FRAME_BAND,
            ringRadius(marks.derelict.wellId, marks.derelict.ring) + FRAME_BAND
          )}
          fill="none"
          stroke={BOARD.ink}
          strokeOpacity={ink.edge}
          strokeWidth={ink.frame}
          strokeDasharray={ink.dash ?? '4 3'}
        />
      )}
      {marks.label && <WellLabel marks={marks} wellId={marks.label.wellId} />}
    </g>
  )
})

/** Coming under Now, so the card in force is the one on top. */
export const EventsLayer = memo(function EventsLayer({
  events,
}: {
  events: readonly EventMarks[]
}) {
  if (events.length === 0) return null
  const ordered = [...events].sort((a, b) => (a.slot === b.slot ? 0 : a.slot === 'coming' ? -1 : 1))
  return (
    <g className="events" pointerEvents="visiblePainted">
      {ordered.map(marks => (
        <CardMarks key={`${marks.slot}-${marks.cardId}`} marks={marks} />
      ))}
    </g>
  )
})
