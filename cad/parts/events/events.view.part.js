import { part } from 'fluidcad/core'
import { showLabel } from '../../pieces/events/view.ts'

// The black hole's hub, ring 1, disc and lifted horizon with a label on the peg; viewer only.
export const view = part('a label on the black hole', () =>
  showLabel('blackHole', 'penrose_window')
)
