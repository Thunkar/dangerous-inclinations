/**
 * The event cards' marks on the board are the cards' printed places: a
 * hazard or a Gamma-ray burst marks every cell its map shows and nothing
 * else, a wormhole frames both of its mouths, a card that takes a whole well
 * lies on that well's hub, a Derelict shows where it comes down only while
 * it is Coming, and an open wormhole stays framed after its card leaves Now.
 */
import { describe, expect, it } from 'vitest'
import { EVENT_DECK, EVENT_FAMILY, MOUTH_RING, MOUTH_SECTORS } from '@dangerous-inclinations/engine'
import { eventMarks } from './model'

const cellsOnMap = (card: (typeof EVENT_DECK)[number]) =>
  card.place.kind === 'cells'
    ? card.place.rings.length * card.place.arcs.reduce((n, a) => n + a.count, 0)
    : 0

describe('the event marks', () => {
  it.each(EVENT_DECK.map(card => [card.id, card.kind, card] as const))(
    'card %i (%s) marks what its map shows',
    (_id, kind, card) => {
      const [now] = eventMarks({ now: card, coming: null }, [])
      expect(now.slot).toBe('now')
      const red = EVENT_FAMILY[kind] === 'hazard' || kind === 'gamma_ray_burst'
      expect(now.cells).toHaveLength(red ? cellsOnMap(card) : 0)
      expect(now.mouths).toHaveLength(kind === 'wormhole' ? 2 * MOUTH_SECTORS : 0)
      expect(now.mouths.every(p => p.ring === MOUTH_RING)).toBe(true)
      const whole = ['magnetic_storm', 'penrose_window', 'tidal_disruption']
      expect(now.label).toEqual(
        whole.includes(kind) && card.place.kind === 'cells' ? { wellId: card.place.wellId } : null
      )
      expect(now.derelict).toBeNull()
    }
  )

  it('shows where a Derelict comes down while it is Coming', () => {
    const card = EVENT_DECK.find(c => c.kind === 'derelict')!
    const [coming] = eventMarks({ now: null, coming: card }, [])
    expect(coming.slot).toBe('coming')
    expect(coming.derelict).toEqual(
      card.place.kind === 'wreck'
        ? { wellId: card.place.wellId, ring: card.place.ring, sector: card.place.sector }
        : null
    )
  })

  it('marks nothing with both slots empty and no wormhole open', () => {
    expect(eventMarks({ now: null, coming: null }, [])).toEqual([])
  })

  const pairs = EVENT_DECK.filter(c => c.kind === 'wormhole')
  const quiet = EVENT_DECK.find(c => c.kind === 'quiet_sky')!

  it.each([
    ['one pair, its card gone from Now', [pairs[0]], { now: quiet, coming: null }, 1],
    ['two pairs at once', [pairs[0], pairs[1]], { now: quiet, coming: null }, 2],
    ['a pair whose card is Now, drawn once', [pairs[0]], { now: pairs[0], coming: null }, 1],
  ])('frames every open pair full: %s', (_case, open, slots, framed) => {
    const marks = eventMarks(slots, open)
    const opened = marks.filter(m => m.slot === 'open')
    expect(opened.map(m => m.cardId)).toEqual(open.map(c => c.id))
    expect(opened.every(m => m.mouths.length === 2 * MOUTH_SECTORS)).toBe(true)
    expect(marks.filter(m => m.mouths.length > 0)).toHaveLength(framed)
  })

  it('a Collapse marks nothing on the board', () => {
    const collapse = EVENT_DECK.find(c => c.kind === 'wormhole_collapse')!
    const [now] = eventMarks({ now: collapse, coming: null }, [])
    expect(now).toMatchObject({ cells: [], mouths: [], label: null, derelict: null })
  })
})
