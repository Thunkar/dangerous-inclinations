import { part } from 'fluidcad/core'
import { buildModule, screwFor } from '../../pieces/module.ts'

export const module = part(`fuel_tank (M2 screw up to ${screwFor('fuel_tank')} mm)`, () =>
  buildModule('fuel_tank')
)
