import { part } from 'fluidcad/core'
import { buildInlay } from '../../pieces/events/label.ts'

export const piece = part('Label inlay: penrose window', () => buildInlay('penrose_window'))
