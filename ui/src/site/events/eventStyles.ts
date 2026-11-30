/**
 * The event cards' stylesheet (draft): millimetres, drawn at true size and
 * scaled for the preview with `--ev-zoom`, the art inside the front's frame
 * of paper (`FRONT_FRAME_MM`) as the loadout cards draw theirs.
 */
import { FONT_BODY, FONT_DISPLAY, PRESS } from '../../design/press'
import { ART_SCALE, ART_TOP_MM, LOADOUT_HEIGHT_MM, LOADOUT_WIDTH_MM } from '../loadouts/sheet'
import { FRONT_FRAME_MM } from '../card/cardStyles'

const HEAD_MM = 18.5
const FOOT_MM = 5.5

export const EVENT_CSS = `
.di-ev-row { display: flex; flex-wrap: wrap; gap: 12px; --ev-zoom: 0.8; }
@media (max-width: 899px) { .di-ev-row { --ev-zoom: 0.7; } }
@media (max-width: 599px) { .di-ev-row { --ev-zoom: 0.62; justify-content: center; } }
.di-ev-frame {
  width: calc(${LOADOUT_WIDTH_MM}mm * var(--ev-zoom));
  height: calc(${LOADOUT_HEIGHT_MM}mm * var(--ev-zoom));
  flex: none;
}
.di-ev-card {
  position: relative;
  width: ${LOADOUT_WIDTH_MM}mm;
  height: ${LOADOUT_HEIGHT_MM}mm;
  transform: scale(var(--ev-zoom));
  transform-origin: top left;
  box-sizing: border-box;
  overflow: hidden;
  background: ${PRESS.paper};
  color: ${PRESS.ink};
  font-family: ${FONT_DISPLAY};
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.di-ev-card * { box-sizing: border-box; }
.di-ev-row .di-ev-card { outline: 1px solid ${PRESS.inkFaint}; }
.di-ev-art {
  position: absolute; left: 0; top: 0;
  width: ${LOADOUT_WIDTH_MM}mm; height: ${LOADOUT_HEIGHT_MM}mm;
  display: flex; flex-direction: column; overflow: hidden;
  transform: translate(${FRONT_FRAME_MM}mm, ${ART_TOP_MM.toFixed(3)}mm) scale(${ART_SCALE.toFixed(5)});
  transform-origin: top left;
}
/* Nothing on the card shrinks: content that does not fit is content to cut. */
.di-ev-art > *, .di-ev-head > * { flex: none; }

.di-ev-head {
  height: ${HEAD_MM}mm; background: ${PRESS.ink}; color: ${PRESS.paper};
  display: flex; align-items: stretch; justify-content: space-between;
}
.di-ev-title { padding: 2.6mm 0 0 3mm; display: flex; flex-direction: column; gap: 1.2mm; min-width: 0; }
.di-ev-art .di-ev-title { flex: 1 1 0; }
.di-ev-eyebrow {
  font-size: 2.4mm; letter-spacing: 0.18em; text-transform: uppercase; font-weight: 500; line-height: 1;
  color: ${PRESS.red};
}
.di-ev-name {
  font-size: 5.3mm; font-weight: 700; text-transform: uppercase; line-height: 0.95; letter-spacing: 0.005em;
}
.di-ev-badge {
  width: ${HEAD_MM}mm; background: ${PRESS.red}; color: ${PRESS.ink};
  display: flex; align-items: center; justify-content: center;
}

.di-ev-place { position: relative; padding: 2.2mm 2mm 0; border-bottom: 0.6mm solid ${PRESS.ink}; }
.di-ev-map { display: block; overflow: visible; }
.di-ev-num {
  font-family: ${FONT_DISPLAY}; font-size: 2.1px; font-weight: 600; text-anchor: middle;
  dominant-baseline: central; fill: ${PRESS.ink};
}
.di-ev-join { font-family: ${FONT_BODY}; font-size: 5px; font-weight: 700; text-anchor: middle; fill: ${PRESS.ink}; }
.di-ev-where {
  font-size: 2.6mm; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; line-height: 1;
  padding: 1.6mm 1mm 1.8mm;
}

.di-ev-rule {
  font-family: ${FONT_BODY}; font-weight: 650; font-size: 2.95mm; line-height: 1.22;
  padding: 2.2mm 3mm 0;
}
.di-ev-lore {
  font-family: ${FONT_BODY}; font-weight: 400; font-style: italic; font-size: 2.3mm; line-height: 1.25;
  padding: 1.8mm 3mm 0;
}
.di-ev-art > .di-ev-foot {
  margin-top: auto; height: ${FOOT_MM}mm; background: ${PRESS.ink}; color: ${PRESS.paper};
  display: flex; align-items: center; justify-content: space-between; padding: 0 3mm;
  font-size: 2.3mm; letter-spacing: 0.16em; text-transform: uppercase; font-weight: 500;
}

/* The preview: in print only the pages are left. */
@media print {
  .di-ev-rows { display: none !important; }
}
`
