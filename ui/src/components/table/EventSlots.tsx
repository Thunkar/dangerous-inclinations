/**
 * The event deck's two face-up slots, as they lie beside the board (RULES
 * §Events): Now, in force this round, and Coming, in force next round. Each
 * slot carries the card's mark, its name and its rule as printed; a click
 * lays the printed card itself (`site/events/EventFront`) over the table, at
 * a size it reads at. Under them, the wormholes earlier cards left open,
 * which stay until a Collapse. Public: everyone sees all of it.
 */
import { useState } from 'react'
import { Box, ButtonBase, Popover, Typography } from '@mui/material'
import type { EventCard } from '@dangerous-inclinations/engine'
import { fill } from '@dangerous-inclinations/engine'
import { useGame } from '../../context/GameContext'
import { TABLE } from '../../design/tokens'
import { FONT_DISPLAY } from '../../design/press'
import { EVENT_PATHS } from '../../art/eventArt'
import { EventFront, eventWords } from '../../site/events/EventCard'
import { EVENT_CSS } from '../../site/events/eventStyles'
import { TABLE_TEXT } from '../../text/table'
import { Panel } from '../common/Panel'

const T = TABLE_TEXT.events
/** The printed card's zoom over the table: its rule reads at about 12 px. */
const CARD_ZOOM = 1.25

type Slot = 'now' | 'coming'

function SlotTile({
  slot,
  card,
  onOpen,
}: {
  slot: Slot
  card: EventCard | null
  onOpen: (el: HTMLElement, card: EventCard) => void
}) {
  const words = card ? eventWords(card.id) : null
  const now = slot === 'now'
  return (
    <ButtonBase
      data-testid={`event-${slot}`}
      disabled={!card}
      title={card ? T.read : undefined}
      onClick={event => card && onOpen(event.currentTarget, card)}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'stretch',
        textAlign: 'left',
        gap: 0.5,
        p: 0.75,
        minWidth: 0,
        border: `1px solid ${now ? TABLE.plateEdge : TABLE.line}`,
        bgcolor: now ? TABLE.plateHi : 'transparent',
        '&:hover': { bgcolor: TABLE.hover },
      }}
    >
      <Typography
        variant="overline"
        sx={{ color: now ? TABLE.accent : TABLE.inkFaint, lineHeight: 1.2, fontSize: '0.62rem' }}
        noWrap
      >
        {T.slots[slot]}
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
        <Box
          sx={{
            width: 24,
            height: 24,
            flexShrink: 0,
            display: 'grid',
            placeItems: 'center',
            bgcolor: card ? (now ? TABLE.accentBlock : TABLE.faceDown) : 'transparent',
            border: card ? 'none' : `1px dashed ${TABLE.unlitEdge}`,
            color: now ? TABLE.onAccent : TABLE.inkSoft,
          }}
        >
          {card && (
            <svg viewBox="0 0 64 64" width={18} height={18} aria-hidden>
              <path fillRule="evenodd" fill="currentColor" d={EVENT_PATHS[card.kind]} />
            </svg>
          )}
        </Box>
        <Typography
          sx={{
            fontFamily: FONT_DISPLAY,
            fontWeight: 600,
            fontSize: '0.9rem',
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
            lineHeight: 1.1,
            color: card ? (now ? TABLE.ink : TABLE.inkSoft) : TABLE.inkFaint,
            minWidth: 0,
          }}
        >
          {words ? words.name : T.empty}
        </Typography>
      </Box>
      {words && (
        <Typography
          variant="caption"
          sx={{ color: now ? TABLE.inkSoft : TABLE.inkFaint, lineHeight: 1.3 }}
        >
          {words.rule}
        </Typography>
      )}
    </ButtonBase>
  )
}

export function EventSlots() {
  const { view } = useGame()
  const [open, setOpen] = useState<{ el: HTMLElement; card: EventCard } | null>(null)
  if (!view.events) return null
  const { now, coming } = view.eventSlots
  // The Now card is in its slot already; list only the pairs earlier cards left.
  const earlier = view.openWormholes.filter(card => card.id !== now?.id)
  return (
    <Panel
      title={T.title}
      dense
      collapseId="events"
      summary={now ? fill(T.summary, { name: eventWords(now.id).name }) : undefined}
      sx={{ flexShrink: 0, minWidth: 0 }}
    >
      <Box
        data-testid="event-slots"
        sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.75, p: 0.75 }}
      >
        <SlotTile slot="now" card={now} onOpen={(el, card) => setOpen({ el, card })} />
        <SlotTile slot="coming" card={coming} onOpen={(el, card) => setOpen({ el, card })} />
      </Box>
      {earlier.length > 0 && (
        <Box data-testid="open-wormholes" sx={{ px: 0.75, pb: 0.75 }}>
          <Typography
            variant="overline"
            sx={{ color: TABLE.inkFaint, lineHeight: 1.2, fontSize: '0.62rem' }}
          >
            {T.open}
          </Typography>
          {earlier.map(card => (
            <ButtonBase
              key={card.id}
              title={T.read}
              onClick={event => setOpen({ el: event.currentTarget, card })}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.75,
                width: '100%',
                justifyContent: 'flex-start',
                py: 0.25,
                '&:hover': { bgcolor: TABLE.hover },
              }}
            >
              <svg viewBox="0 0 64 64" width={14} height={14} aria-hidden>
                <path fillRule="evenodd" fill={TABLE.event} d={EVENT_PATHS[card.kind]} />
              </svg>
              <Typography variant="caption" sx={{ color: TABLE.inkSoft, lineHeight: 1.3 }}>
                {eventWords(card.id).where}
              </Typography>
            </ButtonBase>
          ))}
        </Box>
      )}
      <Popover
        open={open !== null}
        anchorEl={open?.el}
        onClose={() => setOpen(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{
          paper: { sx: { borderRadius: 0, bgcolor: 'transparent', boxShadow: 'none' } },
        }}
      >
        {/* The printed card's own stylesheet: millimetres, drawn at true size and zoomed. */}
        <style>{EVENT_CSS}</style>
        {open && (
          <Box
            className="di-ev-frame"
            data-testid="event-card"
            onClick={() => setOpen(null)}
            sx={{ '--ev-zoom': CARD_ZOOM, cursor: 'pointer' }}
          >
            <EventFront index={open.card.id} />
          </Box>
        )}
      </Popover>
    </Panel>
  )
}
