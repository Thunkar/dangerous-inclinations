/**
 * The event deck's marks (RULES §Events), the flat board's in the round: a
 * hazard's cells as red wedges, a wormhole's mouths as red frames, where a
 * Derelict comes down as a cream frame, and a card that takes a whole well as
 * its label, a black tile with the icon in red, standing over
 * the well's hub where it faces the camera. Now and the open wormholes are
 * drawn full and Coming lighter. The marks take no pointer: what the card says is beside the
 * board, in the table's event slots.
 *
 * Every sector is in the model, asked of the engine; this only draws it.
 */
import { memo, useEffect, useMemo } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import { Billboard } from '@react-three/drei'
import { TABLE } from '../../../../design/tokens'
import { EVENT_PATHS } from '../../../../art/eventArt'
import { ringRadius, wellCenter, wellVisual } from '../../geometry'
import type { EventMarks } from '../../model'
import { surfaceElevation, toWorld } from '../world'
import { WedgeField } from './overlays/marks'
import { NO_RAYCAST } from './overlays/paths'
import { WEDGE_BAND } from './overlays/wedges'

/** A mouth's frame sits a little outside its cell, as on the flat board. */
const FRAME_BAND = 16
/** How strong each slot draws: an open wormhole as Now. */
const NOW_INK = { fill: 0.3, edge: 0.9, label: 1 } as const
const INK = {
  now: NOW_INK,
  open: NOW_INK,
  coming: { fill: 0.1, edge: 0.4, label: 0.5 },
} as const
/** The label's side, in board units, and how far it stands over the hub's top. */
const LABEL_SIDE = 44
const LABEL_LIFT = 22
/** The label's texture, in pixels a side. */
const TEXTURE = 128

/** A black tile with the card's icon in red and a red hairline round it. */
function labelTexture(path: string): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = TEXTURE
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, TEXTURE, TEXTURE)
  ctx.strokeStyle = TABLE.event
  ctx.lineWidth = 4
  ctx.strokeRect(2, 2, TEXTURE - 4, TEXTURE - 4)
  ctx.save()
  ctx.translate(TEXTURE * 0.15, TEXTURE * 0.15)
  ctx.scale((TEXTURE * 0.7) / 64, (TEXTURE * 0.7) / 64)
  ctx.fillStyle = TABLE.event
  ctx.fill(new Path2D(path), 'evenodd')
  ctx.restore()
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

function WellLabel({ marks, wellId }: { marks: EventMarks; wellId: string }) {
  const texture = useMemo(() => labelTexture(EVENT_PATHS[marks.kind]), [marks.kind])
  useEffect(() => () => texture.dispose(), [texture])
  const center = wellCenter(wellId)
  const top = Math.max(
    surfaceElevation(wellId, ringRadius(wellId, 1)),
    surfaceElevation(wellId, 0) + wellVisual(wellId).bodyRadius * 1.6
  )
  // Coming stands beside Now when both take the same hub.
  const aside = marks.slot === 'coming' ? LABEL_SIDE * 0.7 : 0
  return (
    <Billboard position={toWorld({ x: center.x + aside, y: center.y }, top + LABEL_LIFT + aside)}>
      <mesh raycast={NO_RAYCAST}>
        <planeGeometry args={[LABEL_SIDE, LABEL_SIDE]} />
        <meshBasicMaterial
          map={texture}
          transparent
          opacity={INK[marks.slot].label}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </Billboard>
  )
}

const CardMarks = memo(function CardMarks({ marks }: { marks: EventMarks }) {
  const ink = INK[marks.slot]
  return (
    <>
      <WedgeField
        cells={marks.hazard}
        band={WEDGE_BAND}
        color={TABLE.event}
        fillOpacity={ink.fill}
        edgeOpacity={ink.edge}
      />
      <WedgeField
        cells={marks.mouths}
        band={FRAME_BAND}
        color={TABLE.event}
        fillOpacity={ink.fill * 0.35}
        edgeOpacity={ink.edge}
      />
      {marks.derelict && (
        <WedgeField
          cells={[marks.derelict]}
          band={FRAME_BAND}
          color={TABLE.ink}
          fillOpacity={0}
          edgeOpacity={ink.edge}
        />
      )}
      {marks.label && <WellLabel marks={marks} wellId={marks.label.wellId} />}
    </>
  )
})

export const Events = memo(function Events({ events }: { events: readonly EventMarks[] }) {
  return (
    <>
      {events.map(marks => (
        <CardMarks key={`${marks.slot}-${marks.cardId}`} marks={marks} />
      ))}
    </>
  )
})
