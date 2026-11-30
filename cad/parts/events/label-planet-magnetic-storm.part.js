import { part } from 'fluidcad/core'
import { buildPlanetLabel } from '../../pieces/events/label.ts'

export const piece = part('Planet label: magnetic storm', () => buildPlanetLabel('magnetic_storm'))
