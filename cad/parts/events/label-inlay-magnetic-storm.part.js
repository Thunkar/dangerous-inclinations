import { part } from 'fluidcad/core'
import { buildInlay } from '../../pieces/events/label.ts'

export const piece = part('Label inlay: magnetic storm (print 2: planet and black hole)', () =>
  buildInlay('magnetic_storm')
)
