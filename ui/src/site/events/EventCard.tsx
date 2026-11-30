/**
 * An event card (draft, 29 Nov 2026), on the mission cards' stock, 63x88mm.
 *
 * The head is ink with the family over the name and the event's mark on a red
 * block; under it a map of the well with the cells the event takes in red,
 * the place spelled out beneath; then the rule in one sentence, a line of
 * lore, and the black foot with the card's place in the deck. Black and one
 * red on the press's paper, the planets in their own inks. The words are in
 * `text/eventCards.ts`, the places in `deck.ts`.
 */
import { fill } from '@dangerous-inclinations/engine'
import { PRESS } from '../../design/press'
import { EVENT_PATHS, type EventMark } from '../../art/eventArt'
import { EVENT_CARDS as T } from '../../text/eventCards'
import { EVENT_DECK, FAMILY, RINGS, type EventCardSpec, type Place, type Well } from './deck'

const PLANET_INK: Record<Exclude<Well, 'blackHole'>, string> = {
  alpha: PRESS.teal,
  beta: PRESS.ochre,
  gamma: PRESS.violet,
}

function Mark({ mark, size }: { mark: EventMark; size: number }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="currentColor"
      style={{ width: `${size}mm`, height: `${size}mm`, display: 'block' }}
      aria-hidden="true"
    >
      <path fillRule="evenodd" d={EVENT_PATHS[mark]} />
    </svg>
  )
}

// ---- The map ---------------------------------------------------------------

/** The map's box, in millimetres: the art's width less the margins, and its height. */
const MAP_W = 59
const MAP_H = 30
const LINE = 0.18

/** A point at radius r and angle a (degrees clockwise from the top), round (cx, cy). */
const pt = (cx: number, cy: number, r: number, a: number) => {
  const t = (a * Math.PI) / 180
  return [cx + r * Math.sin(t), cy - r * Math.cos(t)] as const
}
const f = (n: number) => n.toFixed(3)

/** One cell: sector s of the ring between r0 and r1. */
function cell(cx: number, cy: number, r0: number, r1: number, s: number) {
  const [a0, a1] = [s * 15, (s + 1) * 15]
  const p = [pt(cx, cy, r1, a0), pt(cx, cy, r1, a1), pt(cx, cy, r0, a1), pt(cx, cy, r0, a0)]
  return `M${f(p[0][0])} ${f(p[0][1])}A${f(r1)} ${f(r1)} 0 0 1 ${f(p[1][0])} ${f(p[1][1])}L${f(
    p[2][0]
  )} ${f(p[2][1])}A${f(r0)} ${f(r0)} 0 0 0 ${f(p[3][0])} ${f(p[3][1])}Z`
}

interface WellProps {
  well: Well
  cx: number
  cy: number
  radius: number
  /** Cells in red: ring (1 up) -> sectors. */
  red: Map<number, Set<number>>
  /** Labels outside the outer ring: at a sector position (its middle at s + 0.5), the text. */
  numbers: { at: number; text: string }[]
}

/** A well as concentric rings of 24 cells, sector 0 at the top, clockwise as the board runs. */
function WellMap({ well, cx, cy, radius, red, numbers }: WellProps) {
  const n = well === 'blackHole' ? RINGS.blackHole : RINGS.planet
  const hub = radius * (well === 'blackHole' ? 0.26 : 0.32)
  const w = (radius - hub) / n
  const cells = []
  for (let ring = 1; ring <= n; ring++) {
    const r0 = hub + (ring - 1) * w
    for (let s = 0; s < 24; s++) {
      const hot = red.get(ring)?.has(s) ?? false
      cells.push(
        <path
          key={`${ring}-${s}`}
          d={cell(cx, cy, r0, r0 + w, s)}
          fill={hot ? PRESS.red : PRESS.paper}
          stroke={PRESS.ink}
          strokeWidth={LINE}
        />
      )
    }
  }
  return (
    <g>
      {cells}
      <circle
        cx={cx}
        cy={cy}
        r={hub - 0.5}
        fill={well === 'blackHole' ? PRESS.ink : PLANET_INK[well]}
      />
      {numbers.map(({ at, text }) => {
        // Pushed out further at the sides, where a label lies along the ring's edge.
        const [x, y] = pt(
          cx,
          cy,
          radius + 2 + 2 * Math.abs(Math.sin((at * 15 * Math.PI) / 180)),
          at * 15
        )
        return (
          <text key={text} x={x} y={y} className="di-ev-num">
            {text}
          </text>
        )
      })}
    </g>
  )
}

const cellsOf = (rings: number[], sectors: number[]) =>
  new Map(rings.map(r => [r, new Set(sectors)]))
/** A label on one sector's middle, and one on the middle of a run of them. */
const sector = (s: number) => ({ at: s + 0.5, text: `${s}` })
const range = ({ from, count }: { from: number; count: number }) => ({
  at: from + count / 2,
  text: `${from}–${(from + count - 1) % 24}`,
})
const run = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => (from + i) % 24)

function EventMap({ spec }: { spec: EventCardSpec }) {
  const place: Place = spec.place
  const cy = MAP_H / 2
  let body
  if (place.kind === 'none') {
    body = (
      <path
        transform={`translate(${MAP_W / 2 - 12} ${cy - 12}) scale(${24 / 64})`}
        fillRule="evenodd"
        fill={PRESS.ink}
        d={EVENT_PATHS[spec.kind]}
      />
    )
  } else if (place.kind === 'cells') {
    const sectors = place.arcs.flatMap(a => run(a.from, a.count))
    const ends = place.arcs.length === 1 && place.arcs[0].count === 24
    const numbers = ends ? [0, 6, 12, 18].map(sector) : place.arcs.map(range)
    const radius = 13
    body = (
      <>
        <WellMap
          well={place.well}
          cx={MAP_W / 2}
          cy={cy}
          radius={radius}
          red={cellsOf(place.rings, sectors)}
          numbers={numbers}
        />
        {spec.kind === 'penrose_window' && <Outward cx={MAP_W / 2} cy={cy} radius={radius} />}
      </>
    )
  } else if (place.kind === 'wreck') {
    body = (
      <WellMap
        well={place.well}
        cx={MAP_W / 2}
        cy={cy}
        radius={13}
        red={cellsOf([place.ring], [place.sector])}
        numbers={[sector(place.sector)]}
      />
    )
  } else {
    const radius = 10.8
    const side = (end: typeof place.a, cx: number) => (
      <WellMap
        well={end.well}
        cx={cx}
        cy={cy}
        radius={radius}
        red={cellsOf([end.arc.ring], run(end.arc.from, end.arc.count))}
        numbers={[range(end.arc)]}
      />
    )
    body = (
      <>
        {side(place.a, 15)}
        {side(place.b, MAP_W - 15)}
        <text x={MAP_W / 2} y={4} className="di-ev-join">
          ⇄
        </text>
      </>
    )
  }
  return (
    <svg
      className="di-ev-map"
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      style={{ width: `${MAP_W}mm`, height: `${MAP_H}mm` }}
      aria-hidden="true"
    >
      {body}
    </svg>
  )
}

/** The Penrose card's burn: an ink arrow from ring 2 out past the well. */
function Outward({ cx, cy, radius }: { cx: number; cy: number; radius: number }) {
  const a = 60
  const [x0, y0] = pt(cx, cy, radius * 0.55, a)
  const [x1, y1] = pt(cx, cy, radius + 3.2, a)
  const [hx, hy] = pt(cx, cy, radius + 6.2, a)
  const [lx, ly] = pt(cx, cy, radius + 3.2, a - 9)
  const [rx, ry] = pt(cx, cy, radius + 3.2, a + 9)
  return (
    <g fill={PRESS.ink} stroke={PRESS.paper} strokeWidth={0.35} strokeLinejoin="miter">
      <path d={`M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`} stroke={PRESS.ink} strokeWidth={1.6} />
      <path d={`M${f(hx)} ${f(hy)}L${f(lx)} ${f(ly)}L${f(rx)} ${f(ry)}Z`} />
    </g>
  )
}

// ---- The faces ---------------------------------------------------------------

/** The words for a card, its slots filled. */
function words(spec: EventCardSpec) {
  const c = T.cards[spec.kind]
  const slots = { ...spec.slots } as Record<string, string | number>
  if (typeof slots.wellIn === 'string')
    slots.wellIn = T.wellIn[slots.wellIn as keyof typeof T.wellIn]
  return {
    name: c.name,
    rule: fill(c.rule, slots),
    lore: fill(c.lore, slots),
    where: fill(c.where, slots),
  }
}

/** The printed words of the card at `index` in the deck (its engine id): name, rule, lore and place. */
export function eventWords(index: number) {
  return words(EVENT_DECK[index])
}

export function EventFront({ index }: { index: number }) {
  const spec = EVENT_DECK[index]
  const w = words(spec)
  return (
    <div className="di-ev-card" role="group" aria-label={w.name}>
      <div className="di-ev-art">
        <div className="di-ev-head">
          <div className="di-ev-title">
            <div className="di-ev-eyebrow">{T.family[FAMILY[spec.kind]]}</div>
            <div className="di-ev-name">{w.name}</div>
          </div>
          <div className="di-ev-badge">
            <Mark mark={spec.kind} size={10.5} />
          </div>
        </div>
        <div className="di-ev-place">
          <EventMap spec={spec} />
          <div className="di-ev-where">{w.where}</div>
        </div>
        <div className="di-ev-rule">{w.rule}</div>
        <div className="di-ev-lore">{w.lore}</div>
        <div className="di-ev-foot">
          <span>{T.deck}</span>
          <span>{fill(T.serial, { n: index + 1, total: EVENT_DECK.length })}</span>
        </div>
      </div>
    </div>
  )
}
