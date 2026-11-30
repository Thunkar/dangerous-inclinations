/**
 * The event deck on the rules page: every card in deck order, its back
 * first, each the printed `EventFront` at true size behind a transform, and
 * the A4 pages they print on, hidden until this section's button prints
 * them. The sheet is the mission decks' (`missions/sheet.ts`): nine to a
 * page, each page of fronts followed by its backs for the printer's flip.
 */
import { useState } from 'react'
import { Box } from '@mui/material'
import { fill } from '@dangerous-inclinations/engine'
import { FlipChoice, PrintPages, PrintSection, RowTitle } from '../print/PrintPages'
import { EventBack } from '../missions/backs'
import { MISSION_HEIGHT_MM, MISSION_WIDTH_MM, deckPages, type Flip } from '../missions/sheet'
import { EVENT_CARDS } from '../../text/eventCards'
import { rich } from '../../utils/rich'
import { EventFront } from './EventCard'
import { EVENT_DECK } from './deck'

const T = EVENT_CARDS.section
/** The cards by their place in the deck, which is what a front is drawn from. */
const CARDS = EVENT_DECK.map((_, index) => index)

export function EventDeckSection() {
  const [flip, setFlip] = useState<Flip>('long')
  const pages = deckPages(CARDS, flip)
  return (
    <PrintSection
      name="events"
      kicker={T.kicker}
      title={T.title}
      lede={rich(T.lede, {
        cards: CARDS.length,
        width: MISSION_WIDTH_MM,
        height: MISSION_HEIGHT_MM,
      })}
      controls={<FlipChoice flip={flip} labels={T.flips} onChange={setFlip} />}
      print={T.print}
      note={rich(T.printNote, { pages: pages.length, edge: T.edges[flip] })}
    >
      <Box className="di-ev-rows" sx={{ mt: { xs: 3, sm: 4 } }}>
        <RowTitle>{fill(T.row, { cards: CARDS.length })}</RowTitle>
        <div className="di-ev-row">
          <div className="di-ev-frame">
            <EventBack label={EVENT_CARDS.deck} />
          </div>
          {CARDS.map(index => (
            <div key={index} className="di-ev-frame">
              <EventFront index={index} />
            </div>
          ))}
        </div>
      </Box>
      <PrintPages pages={pages}>
        {slot =>
          slot.face === 'front' ? (
            <EventFront index={slot.card} />
          ) : (
            <EventBack label={EVENT_CARDS.deck} bleed />
          )
        }
      </PrintPages>
    </PrintSection>
  )
}
