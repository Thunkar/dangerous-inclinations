/**
 * Every word on the printed event cards (`site/events/`, draft 29 Nov 2026).
 * One card per event: its family and name in the head, a map of where it
 * lands, the rule, then a line of lore. The places come from
 * the deck (`site/events/deck.ts`): a `{name}` is a slot the caller fills.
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
  /** The well's name inside a sentence. */
  wellIn: {
    blackHole: "the black hole's",
    alpha: "Alpha's",
    beta: "Beta's",
    gamma: "Gamma's",
  },
  cards: {
    gamma_ray_burst: {
      name: 'Gamma-ray burst',
      rule: 'A ship that ends its turn on black hole sectors {a} or {b} takes 5 heat.',
      lore: "A dying star fires two beams of gamma rays along {planet}'s lanes.",
      where: 'Black hole · sectors {a} and {b}',
    },
    tidal_disruption: {
      name: 'Tidal disruption',
      rule: 'A ship that ends its turn on black hole ring 1 takes 2 damage.',
      lore: 'The hole is tearing a star apart.',
      where: 'Black hole · ring 1',
    },
    magnetic_storm: {
      name: 'Magnetic storm',
      rule: "Shields don't work in {wellIn} well.",
      lore: 'A magnetic storm drains every shield.',
      where: '{well} · whole well',
    },
    wormhole: {
      name: 'Wormhole',
      rule: 'Its mouths stay open until a Collapse. Facing prograde on a mouth, your move may cross to the same sector of the other: 3 fuel (1 with a compressor), 3 energy on the engines, no drift.',
      lore: 'Two points of space are joined.',
      where: '{from} ⇄ {to} · ring 3 · {sectors}',
    },
    penrose_window: {
      name: 'Penrose window',
      rule: 'A burn outward from black hole ring 1 or 2 gives you its fuel instead of costing it.',
      lore: "The hole's spin throws you out faster than you fell in.",
      where: 'Black hole · rings 1 and 2',
    },
    derelict: {
      name: 'Derelict',
      rule: 'A derelict appears on black hole ring {ring}, sector {sector}. It drifts until a ship salvages it.',
      lore: 'Its black box is still running.',
      where: 'Black hole · ring {ring}, sector {sector}',
    },
    wormhole_collapse: {
      name: 'Collapse',
      rule: 'Every wormhole closes.',
      lore: 'The tunnels fold shut.',
      where: 'No marker',
    },
    radiation_belt: {
      name: 'Radiation belt',
      rule: "A ship that ends its turn on {planet}'s ring 1 takes 5 heat.",
      lore: "A flare fills {planet}'s radiation belt.",
      where: '{planet} · ring 1',
    },
    quiet_sky: {
      name: 'Quiet sky',
      rule: 'Nothing happens.',
      lore: 'The hole is calm.',
      where: 'No marker',
    },
  } satisfies Record<EventKind, { name: string; rule: string; lore: string; where: string }>,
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
