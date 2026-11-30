// Viewer-only: the event pieces where they go, to judge the fit.
import { color, cylinder, sphere, subtract } from 'fluidcad/core'
import { BOARD, ORBIT_BODY } from '../../spec.ts'
import type { EventMark } from '../../../ui/src/art/eventArt.ts'
import { buildDisc, buildHorizon } from '../body.ts'
import { buildHub, buildRing, type WellKind } from '../well.ts'
import { move, turn } from '../../lib/solids.ts'
import { LIFT, placeInlay, placeLabel } from './label.ts'
import { placeMouth } from './mouth.ts'
import { placeRay } from './ray.ts'

const BOARD_INK = '#2a2a2e'
const LABEL = '#8a8a90'
const INLAY = '#e8dcc0'

/** A stand-in for the planet: its dome, flat on its base, without the bands. */
function dome(z: number) {
  const r = ORBIT_BODY.planet.radius
  return move(subtract(sphere(r), move(cylinder(r + 1, r + 1), 0, 0, -r - 1)), 0, 0, z)
}

/** A well's hub and ring 1 with a label on the peg and the body lifted onto it. */
export function showLabel(kind: WellKind, name: EventMark): void {
  color(BOARD_INK, buildHub(kind))
  color(BOARD_INK, buildRing(kind, 0))
  if (kind === 'planet') color(BOARD_INK, dome(BOARD.thickness + LIFT.planet))
  else {
    color(BOARD_INK, buildDisc())
    color(BOARD_INK, move(buildHorizon(), 0, 0, LIFT.blackHole))
  }
  color(LABEL, placeLabel(kind, name))
  for (const e of placeInlay(kind, name)) color(INLAY, e)
}

/** A wormhole mouth on a planet's ring 3, round sectors 4 to 6 (its middle at 7.5°). */
export function showMouth(): void {
  buildRing('planet', 2, 0)
  turn(placeMouth(), 'z', 7.5)
}

/** A burst ray on the black hole's ring 1, along the wall at 0°. */
export function showRay(): void {
  buildRing('blackHole', 0)
  placeRay()
}
