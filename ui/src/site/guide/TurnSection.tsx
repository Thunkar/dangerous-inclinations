/**
 * 03 · The turn, on a black band because it is the thing a table reads most:
 * the seven steps in order and the environmental turn's three that end a round (`site/turn.ts`,
 * which the rules dialog reads too), the one rule of the opening round, and
 * the event deck that turns at the end of every round, with a sample Coming
 * and Now drawn by the printed cards' own `EventFront`.
 */
import { Box } from '@mui/material'
import { PRESS } from '../../design/press'
import { Body, Display, Kicker, Numeral } from '../poster'
import { QUIET_TURN, TURN_STEPS } from '../turn'
import { FIRST_NOW_ROUND } from '../numbers'
import { EventFront } from '../events/EventCard'
import { EVENT_DECK, type EventKind } from '../events/deck'
import { CHEATSHEET } from '../../text/cheatsheet'
import { rich } from '../../utils/rich'
import { GuideSection, Points, SubHead } from './parts'

const T = CHEATSHEET.turn

/** The sample slots: a burst coming, a wormhole now. */
const SAMPLE: Array<{ slot: 'coming' | 'now'; kind: EventKind }> = [
  { slot: 'coming', kind: 'gamma_ray_burst' },
  { slot: 'now', kind: 'wormhole' },
]

/** The two slots beside the board, and what the deck does, in points. */
function EventDeck() {
  return (
    <Box
      sx={{
        mt: { xs: 4, sm: 5 },
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: 'auto 1fr' },
        gap: { xs: 3, md: 5 },
        alignItems: 'start',
      }}
    >
      <Box
        sx={{
          display: 'flex',
          gap: 2,
          justifyContent: { xs: 'center', md: 'flex-start' },
          '--ev-zoom': { xs: 0.6, sm: 0.75 },
        }}
      >
        {SAMPLE.map(({ slot, kind }) => (
          <Box key={slot} sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Kicker color={PRESS.paperSoft}>{T.events.slots[slot]}</Kicker>
            <div className="di-ev-frame">
              <EventFront index={EVENT_DECK.findIndex(card => card.kind === kind)} />
            </div>
          </Box>
        ))}
      </Box>
      <Box>
        <SubHead color={PRESS.paper}>{T.events.title}</SubHead>
        <Points
          color={PRESS.paper}
          items={T.events.points.map(point => rich(point, { firstNow: FIRST_NOW_ROUND }))}
        />
      </Box>
    </Box>
  )
}

export function TurnSection() {
  return (
    <GuideSection id="turn" n={3} kicker={T.kicker} title={T.title} lede={T.lede} tone="ink">
      <Box
        component="ol"
        sx={{
          listStyle: 'none',
          m: 0,
          p: 0,
          display: 'grid',
          gap: '4px',
          bgcolor: PRESS.paperSoft,
          border: `4px solid ${PRESS.paperSoft}`,
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(3, 1fr)' },
        }}
      >
        {TURN_STEPS.map((step, index) => (
          <Box
            component="li"
            key={step.title}
            sx={{
              // The environmental turn is not anyone's: it is set on paper.
              bgcolor: step.roundEnd ? PRESS.paper : PRESS.ink,
              p: { xs: 2.5, sm: 3 },
              display: 'flex',
              flexDirection: 'column',
              gap: 1.25,
            }}
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
                gap: 1,
              }}
            >
              <Numeral size="3.6rem">{index + 1}</Numeral>
              {index === 0 && <Kicker color={PRESS.paperSoft}>{T.respawnNote}</Kicker>}
              {index === 2 && <Kicker color={PRESS.paperSoft}>{T.actionsNote}</Kicker>}
              {step.roundEnd && <Kicker>{T.roundEndNote}</Kicker>}
            </Box>
            <Display size="1.75rem" color={step.roundEnd ? PRESS.ink : PRESS.paper} component="h3">
              {step.title}
            </Display>
            <Body size="0.96rem" color={step.roundEnd ? PRESS.ink : PRESS.paperSoft}>
              {step.blurb}
            </Body>
          </Box>
        ))}
        <Box
          component="li"
          sx={{
            bgcolor: PRESS.red,
            // Ten steps: the round's rule fills the row beside the last (two columns
            // of three), or a row of its own on two.
            gridColumn: { sm: '1 / -1', lg: 'span 2' },
            p: { xs: 2.5, sm: 3 },
            display: 'flex',
            flexDirection: 'column',
            gap: 1.25,
          }}
        >
          <Numeral size="3.6rem" color={PRESS.ink}>
            {T.quiet.numeral}
          </Numeral>
          <Display size="1.75rem" color={PRESS.paper} component="h3">
            {T.quiet.title}
          </Display>
          <Body size="0.96rem" color={PRESS.paper}>
            {rich(T.quiet.text, { quietTurn: QUIET_TURN })}
          </Body>
        </Box>
      </Box>
      <EventDeck />
    </GuideSection>
  )
}
