import { part } from 'fluidcad/core'
import { showLabel } from '../../pieces/events/view.ts'

// A planet's hub and ring 1, a label on the peg and the planet lifted onto it; viewer only.
export const view = part('a label on a planet', () => showLabel('planet', 'magnetic_storm'))
