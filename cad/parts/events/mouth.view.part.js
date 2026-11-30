import { part } from 'fluidcad/core'
import { showMouth } from '../../pieces/events/view.ts'

// A wormhole mouth seated on a planet's ring 3; viewer only.
export const view = part('wormhole mouth on ring 3', () => showMouth())
