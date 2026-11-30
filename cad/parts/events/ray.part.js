import { part } from 'fluidcad/core'
import { buildRay } from '../../pieces/events/ray.ts'

export const piece = part('Gamma-ray burst ray (print 2)', () => buildRay())
