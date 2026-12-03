/**
 * Every word on the printed event cards (`site/events/`, draft 29 Nov 2026).
 * One card per event: its family and name in the head, a map of where it
 * lands, then the rule. The places come from the deck (`site/events/deck.ts`): a `{name}` is a slot the caller fills.
 *
 * Only strings live here.
 */
import type { EventKind, EventFamily } from '../site/events/deck'

export const EVENT_CARDS = {
  /** The eyebrow over the name. */
  family: {
    hazard: 'Hazard',
    window: 'Window',
    field: 'Field',
    calm: 'Calm',
  } satisfies Record<EventFamily, string>,
  /** Wells as the cards name them. */
  wells: {
    blackHole: 'Black hole',
    alpha: 'Alpha',
    beta: 'Beta',
    gamma: 'Gamma',
  },
  cards: {
    gamma_ray_burst: {
      name: 'Gamma-ray burst',
      rule: 'Nobody can fire or scan into or out of the burst.',
      where: 'Black hole · sectors {a} and {b}',
    },
    tidal_disruption: {
      name: 'Tidal disruption',
      rule: 'End your turn in the debris: take 2 damage.',
      where: 'Black hole · ring 1',
    },
    magnetic_storm: {
      name: 'Magnetic storm',
      rule: "Shields don't work in the storm.",
      where: '{well} · whole well',
    },
    wormhole: {
      name: 'Wormhole',
      rule: 'A wormhole opens. Facing prograde at one end, you can cross to the same sector at the other: 3 fuel (1 with a compressor), 3 energy, no drift. It stays open until a Collapse.',
      where: '{from} ⇄ {to} · ring 3 · {sectors}',
    },
    penrose_window: {
      name: 'Penrose window',
      rule: 'Burn outward from the window: gain the fuel instead of paying it.',
      where: 'Black hole · rings 1 and 2',
    },
    derelict: {
      name: 'Derelict',
      rule: 'A wreck appears here. It drifts until someone salvages it.',
      where: 'Black hole · ring {ring}, sector {sector}',
    },
    wormhole_collapse: {
      name: 'Collapse',
      rule: 'Every wormhole closes.',
      where: 'No marker',
    },
    radiation_belt: {
      name: 'Radiation belt',
      rule: 'End your turn in the belt: take 5 heat.',
      where: '{planet} · ring 1',
    },
    quiet_sky: {
      name: 'Quiet sky',
      rule: 'Nothing happens.',
      where: 'No marker',
    },
  } satisfies Record<EventKind, { name: string; rule: string; where: string }>,
  /** The foot's serial: this card's place in the deck. */
  serial: '{n} / {total}',
  /** The deck's name: on the back's wedge and in every front's foot. */
  deck: 'Event',

  // -------------------------------------------------------------------------
  // The section on the rules page
  // -------------------------------------------------------------------------
  section: {
    kicker: 'For the table',
    title: 'Event deck',
    lede: 'The {cards} event cards, {width}×{height}mm. Shuffle them at setup and keep two face-up beside the board: Coming and Now.',
    /** Over the cards. */
    row: 'Event deck · {cards} cards',
    print: 'Print',
    flips: { long: 'Long-edge flip', short: 'Short-edge flip' },
    printNote:
      '{pages} A4 pages, nine cards to a page, fronts then backs. Print both sides in colour at actual size, flipping on the {edge} edge, and cut along the marks.',
    edges: { long: 'long', short: 'short' },
  },
}
