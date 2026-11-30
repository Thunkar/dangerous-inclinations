import { part } from 'fluidcad/core'
import { showRay } from '../../pieces/events/view.ts'

// A burst ray seated on the black hole's ring 1; viewer only.
export const view = part('burst ray on ring 1', () => showRay())
