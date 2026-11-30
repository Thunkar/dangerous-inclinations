import { part } from 'fluidcad/core'
import { buildInlay } from '../../pieces/events/label.ts'

export const piece = part('Label inlay: radiation belt', () => buildInlay('radiation_belt'))
