import { part } from 'fluidcad/core'
import { buildPlanetLabel } from '../../pieces/events/label.ts'

export const piece = part('Planet label: radiation belt', () => buildPlanetLabel('radiation_belt'))
