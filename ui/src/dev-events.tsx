/**
 * Dev harness for the event cards (`/dev-events.html`, draft): every front of
 * the deck and the back at `?zoom=` (1.6 by default); `?only=` picks fronts by
 * index. `?backs=1` lays nine backs as a page of backs prints them, each
 * running 3 mm past its card, shifted by `?shift=` mm (1.5 by default) as a
 * duplex shifts it, with the fronts' cut lines over them. Dev only: Vite
 * builds `index.html`, so this page never reaches production.
 */
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/oswald'
import '@fontsource-variable/noto-sans'
import { EVENT_CSS } from './site/events/eventStyles'
import { EventFront } from './site/events/EventCard'
import { EVENT_DECK } from './site/events/deck'
import { EventBack } from './site/missions/backs'
import { LOADOUT_HEIGHT_MM as H, LOADOUT_WIDTH_MM as W } from './site/loadouts/sheet'
import { EVENT_CARDS as T } from './text/eventCards'

const params = new URLSearchParams(location.search)
const zoom = Number(params.get('zoom') ?? 1.6)
const only = params.get('only')?.split(',').map(Number)
const shift = Number(params.get('shift') ?? 1.5)

function Backs() {
  const cells = [0, 1, 2].flatMap(row => [0, 1, 2].map(col => [col, row] as const))
  return (
    <div
      style={{
        position: 'relative',
        width: `${3 * W * zoom}mm`,
        height: `${3 * H * zoom}mm`,
        overflow: 'hidden',
        background: '#fff',
      }}
    >
      <div
        style={{
          transform: `scale(${zoom})`,
          transformOrigin: 'top left',
          position: 'absolute',
          inset: 0,
        }}
      >
        {cells.map(([col, row]) => (
          <div
            key={`${col}${row}`}
            style={{
              position: 'absolute',
              left: `${col * W + shift}mm`,
              top: `${row * H + shift}mm`,
              ['--ev-zoom' as string]: 1,
            }}
          >
            <EventBack label={T.deck} bleed />
          </div>
        ))}
        <svg
          viewBox={`0 0 ${3 * W} ${3 * H}`}
          style={{ position: 'absolute', inset: 0, width: `${3 * W}mm`, height: `${3 * H}mm` }}
        >
          {[1, 2].map(i => (
            <g key={i} stroke="#0f0" strokeWidth={0.4}>
              <line x1={i * W} y1={0} x2={i * W} y2={3 * H} />
              <line x1={0} y1={i * H} x2={3 * W} y2={i * H} />
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <div style={{ background: '#cfc4a8', minHeight: '100vh', padding: 24 }}>
    <style>{EVENT_CSS}</style>
    {params.get('backs') ? (
      <Backs />
    ) : (
      <div className="di-ev-row" style={{ ['--ev-zoom' as string]: zoom }}>
        {EVENT_DECK.map((_, i) => i)
          .filter(i => !only || only.includes(i))
          .map(i => (
            <div key={i} className="di-ev-frame">
              <EventFront index={i} />
            </div>
          ))}
        <div className="di-ev-frame">
          <EventBack label={T.deck} />
        </div>
      </div>
    )}
  </div>
)
