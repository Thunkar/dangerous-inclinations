// Export every printable: `yarn export [file.part.js ...]` writes
// out/<path>.step (PrusaSlicer opens STEP, exact geometry) and out/<path>.stl
// for each part file under parts/ (out/corvette/corvette-hull.stl for
// parts/corvette/corvette-hull.part.js: a folder per hull, the base, the
// modules, the board and the tokens) and under coupons/ (out/coupons/), one
// piece a file; the `.view.part.js` files lay several out for the viewer and
// are skipped. Out holds printables only: pictures go to shots/.
// With no file named, the part files the engine's data makes (pieces.mjs,
// board.ts) are written afresh first. `cad-kit export` does the rest.
import { execFileSync } from 'node:child_process'

const named = process.argv.slice(2)
const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' })
if (!named.length) {
  run('node', '--import', './scripts/ts-hooks.mjs', 'scripts/pieces.mjs')
  run('yarn', 'board')
}
run('yarn', 'cad-kit', 'export', ...named)
