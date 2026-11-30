import { part } from 'fluidcad/core'
import { buildHoleLabel } from '../../pieces/events/label.ts'

export const piece = part('Black hole label: tidal disruption', () =>
  buildHoleLabel('tidal_disruption')
)
