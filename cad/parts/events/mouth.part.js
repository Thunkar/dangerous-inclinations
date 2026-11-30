import { part } from 'fluidcad/core'
import { buildMouth } from '../../pieces/events/mouth.ts'

export const piece = part('Wormhole mouth (print 2)', () => buildMouth())
