import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { EVENT_DECK, type EventCard } from '@dangerous-inclinations/engine'
import { GameContext, type GameContextValue } from '../../context/GameContext'
import { eventWords } from '../../site/events/EventCard'
import { EventSlots } from './EventSlots'

const wormholes = EVENT_DECK.filter(card => card.kind === 'wormhole')
const quiet = EVENT_DECK.find(card => card.kind === 'quiet_sky')!

function render(now: EventCard | null, open: EventCard[]) {
  const value = {
    view: { events: true, eventSlots: { now, coming: quiet }, openWormholes: open },
  } as unknown as GameContextValue
  return renderToStaticMarkup(
    <GameContext.Provider value={value}>
      <EventSlots />
    </GameContext.Provider>
  )
}

const where = (card: EventCard) => eventWords(card.id).where.replace(/'/g, '&#x27;')

describe('EventSlots: open wormholes', () => {
  it.each([
    ['none open', quiet, [], []],
    ['the Now pair only', wormholes[0], [wormholes[0]], []],
    ['an earlier pair', quiet, [wormholes[1]], [wormholes[1]]],
    ['Now and an earlier pair', wormholes[0], [wormholes[0], wormholes[2]], [wormholes[2]]],
  ])('%s', (_, now, open, listed) => {
    const html = render(now, open)
    expect(html.includes('data-testid="open-wormholes"')).toBe(listed.length > 0)
    for (const card of wormholes) {
      const shown = html.split('data-testid="open-wormholes"')[1] ?? ''
      expect(shown.includes(where(card))).toBe(listed.includes(card))
    }
  })
})
