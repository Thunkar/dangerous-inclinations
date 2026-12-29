# CLAUDE.md - Development Context for Dangerous Inclinations

## This is a tabletop game first

**Every rule must be playable at a table** with subsystems, cubes, a d10, cards and a
pencil. The digital version exists to playtest the tabletop rules with bots.
Before adding or changing a mechanic ask: can it be tracked on paper, computed
with simple arithmetic, and explained in one sentence?

`RULES.md` is the authoritative player-facing manual and the only statement of
what the rules are. **Why** a rule is what it is lives in the commit that
changed it. `git log` is the design journal, and unlike a design document it
cannot go stale. `docs/protocol.md` defines the client/server messages;
`docs/benchmark.md` describes how the rules as they stand play. What is open
is the list at the end of this file; there is no handoff document, because a
snapshot goes stale and this file and the commits do not.

## Monorepo

Yarn workspaces + turbo:

```
engine/   @dangerous-inclinations/engine   pure game logic, bots, simulator
server/   @dangerous-inclinations/server   Fastify + WebSocket + Redis
ui/       @dangerous-inclinations/ui       React 19 + Vite + MUI
cad/      @dangerous-inclinations/cad      FluidCAD: the printed pieces for the table
```

### Separation of concerns

- **Engine**: pure functions, no I/O. All rules live here. `executeTurn(state,
  actions)` returns `{ gameState, events, errors? }`. The state carries no log:
  everything that happens is a typed `GameEvent` (`models/events.ts`).
- **Hidden information**: the server never sends `GameState` to a client. It
  sends `viewFor(state, playerId)` (`game/view.ts`) and events filtered with
  `filterEventsFor`. Bots decide from the same `GameView`.
- **Server**: owns state, runs bots, persists to Redis, records games.
- **UI**: renders a `GameView` from the logged-in player's perspective and
  sends actions. It may call **pure engine functions for previews** (ranges,
  projected positions, costs, missile paths) but never advances state.

Data flow: `UI → WebSocket → server → engine → new state → viewFor → UI`.

## Game summary

3–6 players (two has no rules of its own yet). Ships orbit a black hole (5 rings) and three planets (4 rings
each); every ring has 24 sectors. Everyone deploys on black hole ring 2, 3 or 4, at least three
sectors from every placed ship; that position is their Home (destroyed ships respawn there, drift one turn, and
their next turn is their first turn back: untouchable until it is over, and they can
only coast, burn or rotate on it). Transfer lanes are one-way 4-sector arcs: each planet has an outbound lane
from black hole ring 5 to its ring 4 and an inbound lane back. Stations orbit planet ring 2, with a faster ring 1 inside them, and are where cargo is
loaded, ships are repaired and data is delivered. A station spans three sectors of
its ring (`DOCKING_REACH` either side of its centre, `inDockingReach`): a ship that
arrives on any of them docks there and rides the station from that sector. The
bots' planner aims at whichever of them it meets first and routes round the others
(`dockingAvoidance`), since docking is automatic. A moored ship can neither fire nor be
fired at, missiles included, nor be scanned (it may still scan).

Loadout subsystems (1 forward + 4 side slots) are **face-down** and revealed the
first time they do something; the energy cubes on every slot are public.
**Every action puts energy on the subsystem it uses, and every energy cube on a
loadout is a point of heat at its owner's check**: that is the whole of energy,
there is no reactor and nothing caps what a ship powers at once. The energy
stays on the subsystem until its owner's next turn, when the loadout is cleared, so
the three subsystems that work on other players' turns (shields, ballistic rack,
sensor array) are powered by an action every turn like anything else, and a
rack that fired is up as well. Each subsystem does one thing a turn. Scanning peeks at one
subsystem privately. Completed missions are face-up. Reaching
the table's points (3; the value rides on `GameState.pointsToWin` and the
view, and only the simulator's `--rules=pointsToWin=4` plays to four) triggers the final round: the round is
played out, then highest score wins (hull, then fuel, break ties). Eight card types in two kinds: primaries
worth 2 (destroy, deliver, intercept) and secondary cards worth 1 (survey
(`survey` is an action in the sequence: while on black hole ring 1, take the
data, filed anywhere), piracy
(`seize` is an action in the sequence: sharing a sector with an undocked
rival carrying cargo, not moored, take one item of your choice; loot that
sells anywhere, their card back to undone), tanker (arrive at a station
with five fuel and pump it in), escort (`escort_mark` is an action in the
sequence: while on the ring of an undocked rival carrying cargo, not moored,
you may put your marker on it, face-up; it pays when that ship next
sells or pumps fuel with the escort in its well, and comes back if either
ship dies) and salvage (a destroyed ship leaves a
wreck that drifts with the stations; `salvage` is an action in the sequence:
while on its sector, take its black box, data filed anywhere; a wreck goes
down the moment its ship dies, so fire, then salvage takes your own kill's black box)). A visit does one thing: load the crates waiting
there, or sell one item; and each station buys from each player once per
game: a Deliver crate, one piece of data, one loot item or a Tanker's fuel
(`dock_sale` names it, "load" or "none"; the default is the sale that scores
most, else the load; the bots keep the primary's station for the primary).
Loading is not a sale and the hold has no limit. Which stations a player has sold at is
public (`PlayerView.soldAt`), and so is each item aboard by kind and an opaque
`item-<n>` token (`PlayerView.hold`), never by the card behind it. Deliver
routes run only round the circuit (Alpha → Gamma → Beta → Alpha, the short
way through the black hole's lanes). Two physical decks for the table: rival cards count seats
("the 2nd to your left") so no card can name its own holder and none leaks who
is hunting whom; setup removes offsets the table is too small for. Deal 3
primaries and keep 1; deal 3 secondaries from a shuffled pile (four of each
of the five) and keep all 3: two of a kind are two jobs, nothing completes
both at once. Five points held and three win: the primary plus any
secondary, or all three secondaries without it. The secondary
offer differs seat to seat, so the five have to be worth roughly the same or
the deal is a lottery.
New mission types are proposed to the designer, never added unasked.

A **jump drive** (either slot) makes the turn's one move a **fold**: the ship is put on
any sector of its own well, or between the black hole and a planet (never planet
to planet, never onto a station), with no drift, and actions go before and after
it as around any move, for 8 fuel (6 with a working compressor, which cuts the engines' share as it cuts a jump), 3 energy on the drive and 3 on the engines. A fold never breaks it (a critical can, as it can anything); the
price is the fuel and the 6 heat.

A **fuel tank** (side, no energy) holds 3 fuel on top of the ship's own
(`game/tank.ts`). `reactionMass` is the ship's own fuel and every tank's
together, so every "can it pay" reads one number. Each tank keeps its share
on its tile (`Subsystem.fuel`), and `ownFuel` is the rest. The ship's own
fuel pays first. A tank pays only what that cannot, and turns face-up when
it does (`settleTanks`, after every action, a dock and a station's ride).
Until then it is full and its fuel is behind the screen
(`PublicShipView.fuel` leaves out tanks the viewer cannot read). Fuel taken
aboard fills the ship's own first, then the tanks. A broken tank spills,
and a respawn fills it. At the table the ship's own fuel is the fuel die,
and a face-up tank's is fuel cubes in its slot's channel, which holds
three. The ghost carries a tank, and the route planner takes a tank count.
Never call the ship's own fuel "the die": the die is the piece that shows it.

Missiles fire in **salvos**: one action launches any number of a subsystem's missiles
at one ship, and that is **one use of the subsystem**: the 4-round magazine, refilled
at a station, is what limits missiles, not heat. A powered ballistic rack rolls
at **every** missile that reaches it, also for one use of the rack, and the two
halves stay together: a rack that answers a whole salvo is what keeps a salvo
that costs one subsystem's heat honest. Answering is a flat 2 heat on the
defender's track, however many missiles, as a shield's absorbed points are.
Both defences are whole for every attacker: a shield's cubes that absorb are
spent for that player-turn only, and a rack rolls at up to four each turn.

Turn: (respawn turn if destroyed) → clear the loadout → actions in chosen order (power,
rotate, one move: coast/burn/jump/fold/cross, fire, scan, seize, survey, salvage, mark; a
missile flies its 3 steps and may attack the moment it is launched, and a
seizure, a survey, a salvage and a mark take effect where they come) → own
missiles from earlier turns fly and ride, in the order that lands → heat
check (dissipate, then over 5 is hull damage; carry the rest) → docking (on
arrival only, and not for a ship its check destroyed) → missions (completed
cards face-up, Escorts paid) →
pass. Once a round, after the last seat's turn, comes the environmental turn
(RULES §The environmental turn): the stations advance, carrying moored ships,
whose lit scoops take their fuel then; the wrecks drift; then the event deck
turns: Now is discarded, Coming moves to Now and a new Coming is
drawn (RULES §Events; the first Coming at the end of round 1). The deck is a
game option (`events`, on by default), shuffled from its own random stream
(`eventRngState`), so with it off every other die rolls the same; the card in
Now is in force (`game/eventDeck.ts`, the cards in `models/eventDeck.ts`),
except that a Wormhole stays open after it leaves Now until a Collapse
(`GameState.openWormholes`; the `cross` in `game/wormhole.ts`); hazards hit at
the owner's heat check. You can only coast, burn or rotate on
your first turn (a quiet turn, `isQuietTurn`; the scoop rides on a coast, and no lane leaves
the deployment rings), because everyone deploys around one hole, so the opening round is
for getting off the line.

## Key files

```
engine/src/models/      game.ts (state, actions: zod schemas, types inferred), subsystems.ts
                        (tiles, ids), missions.ts, events.ts, gravityWells.ts (rings, lanes),
                        rings.ts (costs)
engine/src/protocol/    every REST and socket payload: request schemas, response types
engine/src/game/        turns.ts (pipeline), actionProcessors.ts, validators.ts (every
                        refusal, asked of table.ts: the state's or a view's),
                        refusals.ts (codes + words), walk.ts (walkTurn: a planned
                        turn from a view, for the table's plan and the agents),
                        ship.ts (subsystem helpers, useSubsystem/reveal/break),
                        geometry.ts, movement.ts, targeting.ts, damage.ts, heat.ts,
                        missiles.ts, scan.ts, docking.ts, piracy.ts, escort.ts, survey.ts,
                        salvage.ts, stations.ts, respawn.ts,
                        deployment.ts, setup.ts (createGame/submitLoadout),
                        missions/ (deck, checks), view.ts, describe.ts
engine/src/ai/          botDecideActions(view), botChooseLoadout, botChooseDeployment
engine/src/agent/       the arena's seat: digest, options, intent → actions
engine/src/text/        the engine's words: mission cards, refusals, agent rules
engine/src/sim/         runGame, runBatch (workers), stats (from events), overrides, measure/ (the
                        sections, the reports and the `yarn measure` CLI)
engine/src/test/        vitest; helpers in testUtils.ts
server/src/             services/gameService.ts, websocket/roomHandler.ts, routes/
ui/src/                 context/ (game, animation, plan + planReadout, routePlan,
                        boardMode, navigation), plan/preview.ts (the plan walked
                        by the engine's walkTurn), text/ (every word on screen),
                        components/table/, art/ (subsystemArt.ts: the subsystems' marks)
ui/src/site/            routes.ts (the four sections), Landing, Tools, Cheatsheet,
                        turn.ts (the turn, stated once), numbers.ts, poster.tsx,
                        guide/ (the rules page's sections), card/ (the player
                        card, and sheet.ts: every print's A4 layout), marks.tsx
                        (energy, fuel, heat, hull, roll: both cards' marks),
                        loadouts/ (the twelve loadout cards), subsystems/ (the
                        subsystems card, reach.ts: its fans), missions/ (the mission
                        decks and their backs), PosterArt.tsx (the landing picture,
                        also the decks' back),
                        tools/ (RoutePlannerTool + OrbitalWindows, windows.ts,
                        windowDiagrams.tsx; HeatTrackerTool, heatMat.ts; DiceTool)
ui/src/design/          tokens.ts (the dark table), press.ts (paper, ink, red: all printed matter)
ui/src/components/board/  model.ts (useBoardModel: all either renderer draws),
                        geometry.ts (board coordinates), GameBoard.tsx (the 2D/3D switch),
                        svg/ (the flat board), three/ (the WebGL board)
ui/src/ships/           model.ts (createShip: the 3D ship, shipyard and board alike),
                        hulls.ts (the hulls a player picks: mounts, framing, board fit),
                        shrike.ts, mantis.ts, loft.ts (the clipped-section lofts), engines.ts
                        (the drive every hull carries), modules.ts (the kit, the plasma projector and
                        the ram compressor), builds/ (the other modules, one a file),
                        mounts.ts (slot names per hull), station.ts (the station,
                        board and print alike),
                        ShipMark (the flat mark)
```

## Conventions

- Subsystems are addressed by stable id: `engines`, `rotation`, `scoop`,
  `forward-0`, `side-0`..`side-3`. Never by type or array index.
- Positions are `{ wellId, ring, sector }`; use `game/geometry.ts` for sector
  arithmetic (never re-implement wrap-around).
- Anything visible that happens emits an event through the helpers in
  `ship.ts` (`useSubsystem`, `revealSubsystem`, `breakSubsystem`).
- Randomness only through `utils/rng.ts` against `GameState.rngState`. No
  `Math.random` in engine, ai, or server game logic.
- Tests: use `test/testUtils.ts`; every test must be able to fail; prefer
  `it.each` tables; don't assert on message strings.

## Commands

```bash
yarn install
yarn dev            # UI (localhost:5173)
yarn dev:server     # server (localhost:3000), needs Redis: docker-compose up -d
yarn dev:all
yarn build          # engine must build before server/ui typecheck
yarn test           # Prettier's check, then every package's typecheck, the engine and ui tests and the server smoke
yarn lint           # ESLint: no errors allowed; the React rules warn and don't fail
scripts/check-images.sh   # both Docker images: builds and starts them with a Redis, and asks the game a few things. CI (.github/workflows/main.yaml) runs it, `yarn lint`, `yarn test` and `yarn build` on every pull request; on main, `scripts/publish.sh` runs it
yarn format         # one Prettier style for the whole repo (.prettierrc.json); prose and pages are left alone
yarn workspace @dangerous-inclinations/server smoke   # no Redis needed: leak checks on every message
yarn workspace @dangerous-inclinations/engine measure --quick   # every section once: the benchmark page, the balance table (flags, exit code), the events table
yarn workspace @dangerous-inclinations/engine measure --report=benchmark --output=../docs   # the standing benchmark page, docs/benchmark.md
yarn workspace @dangerous-inclinations/engine measure --custom --games=100 --players=3 --baseSeed=1 --tiebreak --tiles=ballistic_rack.damage=3   # one ad-hoc batch
yarn workspace @dangerous-inclinations/engine measure --help    # every flag
yarn workspace @dangerous-inclinations/server seat help          # a seat at the table for an agent or a terminal
yarn cad                                                          # FluidCAD viewer for cad/ (localhost:3100; reads the engine's source, no build needed)
yarn workspace @dangerous-inclinations/cad export                 # every printable to cad/out/<folder>/*.step + .stl
yarn workspace @dangerous-inclinations/cad plates                 # MK4S beds of them, a filament each: cad/out/plates/*.3mf + a sheet
yarn workspace @dangerous-inclinations/cad colour-hulls           # each hull, and the subsystems plate, painted in the game's colours for a multi-material printer: cad/out/colour/*.3mf
yarn workspace @dangerous-inclinations/cad shot coupons/mount.part.js iso-ftr top   # PNGs of a part, headless, to cad/shots/
cd cad && node --import ./scripts/ts-hooks.mjs scripts/table/film.mjs [--stills=4,12.5]   # the explainer: one seat's turns of a bot game on the printed table, a presentation over them (ui/dev-explainer.html, words in ui/src/text/explainer.ts; needs yarn dev): cad/shots/film/explainer.mp4
cd cad && node --import ./scripts/ts-hooks.mjs scripts/table/storyboard.mjs   # the film's storyboard to edit, from its last render (film.mjs --timeline): cad/shots/film/storyboard/storyboard.md
node scripts/shot.mjs '/' shot.png                    # photograph the running UI (needs `yarn dev`; PLAYER_ID + ?game=<id> for a seat)
scripts/publish.sh <tag>   # build, check and push both images to ghcr.io, and print their pins for eltaller-automation's compose.yaml, which runs them. CI does it when main passes, with the tag 1.<run number>
```

Arena (`yarn seat help`, and the header of `server/scripts/seat.ts`): agents
play through `yarn seat` (server): digest of
the view with legal moves, dry-run preview (legal or not, never the events:
they would show the dice), intent → actions builder
(`engine/src/agent/`), chat with `say` and `think` lanes (a think is an agent's
reasoning, for the people supervising: only agents post one, and it reaches
its author and the human seats, never another agent), and drivers for
Codex (`codex exec`) and Claude (`claude -p`), with transcripts only on
`--transcript`. A player may carry
`agent: {driver, model}`, public like its name; the CLI keeps no local state
and finds a seat on the server by name (`--as`) or id (`--player`). No
autopilot: an illegal intent is refused before submission and the agent gets
the engine's reasons, the legal options and the full rules back until its
turn is legal.

Measurement: `yarn measure` (engine, `sim/measure/`) plays a matrix of
sections once and writes three reports from the same games: the benchmark
page, the balance table and the events table. The sections are a registry
(`measure/sections.ts`): **natural** (3/4/5/6 seats, bots choosing everything),
**baselines**, **logical**, **illogical**, **offbook**, **extreme** and
**events**. Each says how its games are played (games, first seed, turn cap,
tiebreak) and which rules it plays under; a `--rules=` on the command line wins
over a section's own. Natural play is 120 games a seat count on seeds 20000+,
capped at 150 turns a seat; every forced row is 100 games on seeds 5000+, capped
at 400 with the tiebreak. `--quick` is 40 games a row everywhere, `--games=`
any number, `--baseSeed=` moves every section's seeds. One stamp (the date,
the channels in force, each section as played) heads every report, so two
versions of a report can be diffed to see what a rule change actually did.
Keep the games and seeds fixed between runs or the comparison is worthless.
`--only=` takes sections, row ids (`illogical:freighter+destroy`) or bare row
names (`turtle`), and a token that names nothing stops the run.
`--report=benchmark,balance,events` picks the reports, and only the sections
they read are played. `--output=dir` writes `benchmark.md`, `balance.md` with
`balance.json`, and `events.md`. A section can be **paired**: it names
`counterfactuals` and every row plays its seeds once more under each, laid
over its own rules, so a report reads each game against the same seed with one
rule changed (`pairs` in `measure/run.ts`). The events section is that place:
natural games with the deck, each seed again without it, again with each kind
of card a Quiet sky in its places (`--rules=quiet=<kind>`), and again with one
die thrown away before round 3 (`--rules=reroll=3`, the floor). The events
table (`measure/events.ts`, counts in `sim/eventStats.ts`) is one row a kind:
drawn, used (a ship acted on it or was hit), swing (pairs whose winner the swap
changes), and who gains (where the winner with the card stood when it reached
Now), against the floor; it has no flags yet. The loadout sections
(baselines to extreme) pin `events=off`: their bars were set without the deck,
and its noise would hide a few points between hulls. Natural play, and so the
benchmark page, plays the game as it is, deck in.

Benchmark: the benchmark report (`measure/benchmark.ts`) is `docs/benchmark.md`,
one page describing how the rules as they stand play at 3/4/5/6 seats, read off
the natural games: length in rounds and in table
time, kills, how games unfold (lead changes, comebacks, the first card, Escort
markers, wrecks, seizures, sales), the hulls bots chose and their win rates
(natural bots take the role from the primary and the preset from the
secondaries, so this is the hand table by another name), every card's pick rate and payoff, and where each card fails
(`sim/cardFunnel.ts`: how often and when its first step happens, how often the
item is lost and to what, how long the second step takes, and how many games
end with it started). The last is how a bot playing a card badly shows up as
a number: both fixes of 28 Sept were found that way. It is a description and
never fails; the gate is below.

Balance regression: the balance report (`measure/balance.ts`) answers the
designer's four questions in six sections, every forced row at 3 players on
seat 1: **natural** play at every seat count the run played, the benchmark's
own games; **baselines** (seat 1 dealt Destroy, Deliver or Intercept with
its own loadout: the bar every row with that card is read against); **logical**
(the twelve presets, four per role, with the card their role is for); **illogical** (a preset
with a card that fights it: sensor bow hauling, compressor hunting); **off-book**
(builds no preset has, with the card they are built for: sensor bow with three
launchers, a missile boat, a rack hunter, a fifth wall in the bow, three-shield
walls); and **extreme** (thirty wild hulls, five shields among them, with
a random legal hand, against the own-hand
bar, seat 1's outright wins in natural play at three seats). One table, one flag column. Failing flags: `outlier` (12+ points over its
bar), `stall` (20%+ of games at the cap), `slow` (a natural row), `unpunished`
(an illogical row not below its bar), and any of them makes the command exit 1
(`--no-fail` to read the table without the gate). Informational: `weak` (a preset 12+
under its bar with its own card), `dead` (an off-book build 12+ under),
`glass`, `bloody`, `diluted` (the forced hull stuck in under 90% of games; the
row's other flags are suppressed). Run it after any rule change; `--quick` for
40 games a row, `--games=200` for a number worth quoting. A forced primary is *dealt* to the
seat, not filtered for, so a Destroy row is a Destroy row on every seed.

Rule experiments: the rules are constants in `engine/src/models/`, not knobs on
the state. A game is played under RULES.md and nothing else. A proposed change
is measured before it is adopted with the simulator's experiment-only override
channels, read by one parser (`sim/overrides.ts`) that both modes of
`yarn measure` share, so every report takes all four and stamps them:
`--tiles=fuel_compressor.slotType=side,laser.damage=3` (any field of any
subsystem, a weapon's firing stats included),
`--rules=pointsToWin=4` (the table's points to win, a real game option,
passed to `createGame`; `events=off` likewise, and `quiet=<kind>` and
`reroll=<round>`, which no table can agree to, applied by `runGame` to the
game it sets up), `--bot=aggressiveness=0.8,targetPreference=weakest` (the bots'
parameters) and `--loadouts=` (the bots' presets, by id). Tiles, bot and
loadouts mutate the configuration of the process that plays the games, so
the CLI and each worker thread apply them and `runGame` never does. The
question no section asks is one ad-hoc batch, `yarn measure --custom`
(`measure/custom.ts`): `--players=` seats, `--maxTurns=`, `--tiebreak`,
`--record`, `--seats=` (a hull
forced on one seat) and `--hands=bot-1=destroy` (the primary a seat is dealt
and keeps: the bots price one road to the win and take it every time, so a
plan they never choose is only measurable dealt). Its summary prints turn
behaviour (coast/burn/jump/firing shares, shield cubes, heat at check, damage
soaked), and `--output=` keeps it as `summary.json`. A change that survives its experiment moves into the models, and a
switch whose experiment is over is deleted, not kept: the measurement lives
in the settled list below and in the commit that removed it.

The batch runner and `yarn measure` are not exported from the engine's browser
barrel (they use worker threads); use `yarn measure`. A single headless game
(`runGame`, `setupBotGame`) is pure and is exported, so a browser page can
build a canned game with it (the showcase page that did was removed on 20 Sept
2026; `ui/dev-three.html` renders the 3D board from a hand-made fixture).

Seeing a change: `scripts/shot.mjs` drives the running app with Playwright and
writes a PNG, reporting page errors and the text of the status block and turn
log. `?game=<id>` with `localStorage.playerId` set renders a real seat; there
is no server-less table page any more, so a screenshot means running the
stack (docker compose, server, Vite) and creating a game over REST.

## The site is four sections

The video game is one of them. `ui/src/site/routes.ts` is the whole router (a
path, no dependency): `/` the landing page, `/play` everything the app was
before, `/tools` the things a real table wants and `/rules` the rules page
with the cards it prints. The three query flags still decide the route **from any
path**, so `?game=<id>` from a fork, from `yarn seat` and from
`scripts/shot.mjs` keeps working. Every `/play` screen before a table exists
(connecting, a failure, the name, the lobby list) keeps the site's bar, so
nobody who arrives there is stranded; a table brings its own chrome.

Only `/play` needs a player, a socket or a server. The tools and the
rules page call pure engine functions (`planMovementAlternatives`, `heatAfterCheck`,
`rollToResult`, the subsystem and ring configs) and render from a browser with
nothing else running, which is the point: they are used standing over a real
table. Every number on them is read from the engine; `site/numbers.ts` works
out the derived ones once (critical faces, slot contents, cube labels) and
`site/turn.ts` states the turn once for the rules page and the in-game rules
dialog.

**The words live in text files that hold only strings**, in on-screen order:
`engine/src/text/missionCards.ts` (every card's name, title and rule),
`engine/src/text/agentRules.ts` (the rules digest an agent seat reads),
`engine/src/text/refusals.ts` (why an action is refused: the referee's errors,
the table's plan and an agent's notes all say these) and
`ui/src/text/` (`cheatsheet.ts`, `printedCard.ts`, `subsystemCard.ts`, `turn.ts`, `windows.ts`,
`rulesDialog.ts`, `missionProgress.ts`, `landing.ts`, `tools.ts`, and for the
video game `table.ts`, `actions.ts`, `screens.ts`). A number is a `{name}`
slot the caller fills from the engine (`fill` for one string, `rich` in
`ui/src/utils/rich.tsx` for elements, which also sets `<b>` and the few tags a
caller names); `{_}` is a space set as a text run of its own, kept so the
pages render pixel for pixel as they did. Rewording a rule is an edit to those
files and nothing else.

**One press, two sheets.** The table (`design/tokens.ts`) is the poster's
inks at night: an ink ground, cream print, one red (a lifted `accent` for type
and lines, the poster `accentBlock` for solid blocks), Oswald capitals for
labels and mono for numbers, square corners, nothing glowing. The one thing
drawn as physics rather than ink is the black hole's accretion disc
(`ACCRETION_ORANGE`), and the weapon effects on both boards (plasma bolts and
fireballs, disruptor rays, shield flares) glow as fire and light do; the
chrome around the board never does. Everything that would come out of a box is printed
matter, **modern Soviet-poster flat** (`design/press.ts`): cream paper, black
ink and one red, the mission families' teal, violet and ochre only where a family is
meant, condensed capitals in Oswald (bundled by `@fontsource-variable/oswald`,
so the tools work offline) for every label and number, solid blocks and heavy
rules, and no radius, shadow or gradient anywhere. The mission cards, the
site's pages and the printed card are all set from it, and the red diagonal at
`BAND_ANGLE` is the one motif they share (the cards' band, the landing page's
wedge through the black hole, the mark). `site/poster.tsx` holds the pieces
(display type, slabs, the mark) and `site/guide/parts.tsx` the rules page's
(numbered sections, points, chips, the ledger a heat check is written in).
The cards are printed on a laser printer, which screens a tint into dots and
lays rich black from four toners, so thin lines and small type come out soft:
printed matter uses solid colours only (no opacity, no faded ink), black is
pure `#000` (`PRESS.ink`), and no line is under 0.15mm at the size it prints
(`print/hairline.ts`: `useHairline` reads the face's `PrintScale`).

**One icon set** (`ui/src/art/`): each subsystem's mark is a stencil drawn
from the module the yard builds (`art/subsystemArt.ts`), on the mission
glyphs' contract: a 64 box, filled polygons cut with straight edges, the
holes even-odd, no colour of its own. `TileIcon` and `SubsystemIcon` draw it,
so a subsystem is the same mark on the board, in the loadout, on the printed
cards and engraved on the printed pieces (`cad/lib/icons.ts`), and it looks
like the module in the player's hand: change a module enough and its mark
changes with it. Check a mark at 24px on paper and on ink; three of the
modules are boxes of bars, and silhouette is what tells them apart. The only
traced artwork left is heat, hull and fuel for the printed pieces
(`ui/art-src/icons` through `scripts/trace-icons.py` into `art/paths.ts`).
The site's nav is type, not icons; the rest of the app's chrome stays on MUI
icons.

**The rules page** (`site/Cheatsheet.tsx`, `site/guide/`) teaches the game in
the order a first table meets it, eight numbered sections: the goal (the six
mission cards drawn by the game's own `MissionCard`), setup with the loadout's
slots, the turn (seven steps, then the environmental turn as one step once a
round, with a sample Coming and Now), moving (the
three moves drawn, and phasing across two rings), heat (with a check worked by
`heatAfterCheck`), fighting (the roll strip asks `rollToResult` about every
face, and a missile's two turns drawn fired before and after the drift), what
is hidden and destruction, and ends on a link to the orbital windows in the
route planner. It compresses RULES.md and says so; the manual wins.

**The tools** call pure engine functions and nothing else, so they work with
the server down. The route planner is not a second interface: it builds a
`BoardModel` by hand and hands it to the game's own `GameBoardSvg`, the way
`three/dev/fixtureModel.ts` does, so clicking a sector on it is clicking a
sector on the board. Body, ring and sector can also be typed (a phone's number
pad), and a station is a destination of its own (a tap on any of its three
sectors picks it): the route is planned against where it will be
(`stationTarget`: docked on whichever of its sectors comes first), not where it
is; every route offers fastest, balanced and economical alternatives
(`planMovementAlternatives` to a fixed sector, `planAlternativesToTarget` to a
station or with fuel to arrive with). On a phone the board pinches and pans
(a tap still picks a sector), "fit route" frames the legs, and **Done** flies
the route's first step: the ship moves to its end, the stations advance a
round, and the rest of the route stays as planned (`tools/routeProgress.ts`,
undo 20 steps). On a phone the page is laid out for that loop: the plates
fold to one line each, what a tap sets lies on the board's corner, the board
is sized so the alternatives (tabs) and the first step's Done share the
screen with it, and the notes and the windows fold away. The route planner
page ends with **the orbital windows** (`tools/OrbitalWindows.tsx`, words in
`text/windows.ts`): the station clock (where every station's centre is, the
same clock the planner's "Station centres now at" sets), and three hints
(when to reach a lane mouth, arrive with a Tanker's fuel, leave a pickup)
that the planner itself works out in the browser after first paint
(`tools/windows.ts`), against the three-sector stations: a leg from a
pickup is planned from each sector the ship may be moored on, and a cell
shows the range.

The heat check is a mat of the player's loadout that follows the turn: a
click powers a subsystem a step, a right click takes one off, the check bills
the energy and leaves it on until "start my turn" clears it, and absorbing or
breaking moves energy onto the track the way the engine does.

**The card** (`ui/src/site/card/`, words in `text/printedCard.ts`) is two
faces, one diagram a face (`CardFaces.tsx`, drawn from `pictos.tsx` and the
shared `site/marks.tsx`, every svg in millimetres). **Your turn**: the
points and the hands that make them, the turn as a numbered list with a
pictogram a step, and the four moves (coast, burn, jump, fold) drawn on one
fan of the black hole's rings with their costs as marks. **The fight**: the
d10's faces leading to a worked railgun hit into a full shield and to a
critical, the heat check as one worked sum, and what the table sees. Black and
one red on white stock, which survives a black-and-white printer as ink and a
mid grey. The card is cut 102x152mm, the size of a 4x6in photo sleeve, and
shares its size, its frame and its printing with the subsystems card
(`print/frame.ts`): a band of solid black at the cut, 3mm on a front and
4.5mm on a back (the extra absorbs a duplex's shift), running 3mm past the
cut on the printed page, so a cut off its line either way lands on black.
What is printed fills the inside of the band and joins it: the black head
strip with its red block and every section's heavy rule run into the band,
so frame and content are one piece of ink, while words and drawings keep at
least 1mm of paper off it (`CLEAR_MM`; the player card keeps 2.5mm,
`PLAYER_PAD`). Each face is laid out inside its own band, so front and back
need not line up. The faces are drawn at scale 1 and zoomed to fill the
inside of the band (`CARD_SCALE`, about 1.21, set by the height the front
needs; `PrintScale` keeps hairlines at 0.15mm), and the front's goal and
moves and the back's dice and heat check spread to the width. It is
drawn at true size with the preview scaled by a transform, so what is seen is
the geometry that reaches the printer. Printing lays two faces on each A4
page, each a quarter turn round (`Turn`), one above the other and touching,
centred (`cardPages` in `card/sheet.ts`), so one cut separates them and the
frame's black runs across it; the block with its bleed sits inside a 4mm
printer margin. Cut lines are drawn on the pages of fronts only, on every
trim line (the shared one too), from past the bleed out to the printable
edge: **Sheet** is one page, the front above its back, to cut out and glue,
and **Double-sided** two fronts and then their two backs, each back at the
mirror of its front for the chosen flip and turned to read upright when the
card is turned over on its long edge. It does not repeat the board or the missions: ring speeds, lane
sectors and card text are printed in front of you.
Content that does not fit is content to cut, and nothing in the card shrinks to
hide that (`.di-card > *` never shrinks, so overflow shows).
`ui/dev-card.html?zoom=3` shows the two faces alone.

**The loadout cards** (`ui/src/site/loadouts/`, words in `text/loadoutCards.ts`)
are the twelve bot presets as cards for a first game, on the `/rules` page
after the player card: 63x88mm, the mission cards' size, nine to an A4 page,
in colour, double-sided with the mission decks' back on ink and nothing on
the wedge. Each is a poster: the role's family ink (hunter red,
interceptor violet, hauler teal, as their primaries) in a stripe with the
name up it, the insignia top right (the role's badge shape with the preset's
signature subsystem in it), the bow large, the flanks as Port and Starboard
columns by slot code (F1, P1, P2, S1, S2: never fore and aft, which the
shrike does not have), and a black bar with the missions it is kept with
(`presetSecondaries`, the bots' own table read backwards) under
"Recommended for". Everything on it is read from the engine's presets, so a
preset that changes changes its card.

**The subsystems card** (`ui/src/site/subsystems/`, words in
`text/subsystemCard.ts`) follows the loadout cards on `/rules`: every subsystem
on one double-sided 102x152mm card, the player card's size and frame, in
colour on the press's paper. The band's black runs on between the cells as
the gutters, so frame and grid are one lattice of ink, 4.8mm round the grid
on both faces (`SX_BAND_MM`: the back's band and enough more to keep the
tiles' corner marks 1mm off it) and 1.2mm between cells; the title cell is
the lattice's ink with its key a pane of paper a gutter in. Each face is two columns
by four rows of equal cells; the front's first cell holds the title and the
key to the marks (it covers the back's too), then the six weapons and the
sensor, and the back the eight systems, each tile in its family's ink (guns red, the sensor violet,
moving teal, the wall and the radiator ochre, since ink would vanish into the black frame). The tile is compact: its name
band is its top edge, with its numbers as marks on a slab of paper in the
band's corner, and a line under it carries its slot and what turns it face
up, then the drawing and one sentence. The drawing carries the rule: for a
weapon or the sensor a fan of the black hole's rings with the ship on ring 3
(`fan.tsx`), shading what the engine's own targeting reaches (`reach.ts`:
`isInWeaponRange` for a port and a starboard mount, `inScanRange`, a
missile's first flight in steps); the railgun, the laser and the plasma
cannon stack one fan facing prograde over one facing retrograde
(`facing.tsx`); the systems get a picture of what they do (`pictograms.tsx`).
The tiles are laid out at their own sizes and the grid is zoomed into the
frame (`SX_SCALE` in `sheet.ts`, about 1.0, the same on both faces). It
prints as the player card does, two faces a page.
`ui/dev-subsystems.html?zoom=3` shows the two faces alone.

**The mission decks** (`ui/src/site/missions/`, words in
`text/missionDeck.ts`) follow on `/rules`: both piles for six seats
(`buildPrimaryDeck`, `buildSecondaryDeck`), 63x88mm, nine to an A4 page,
fronts then backs with a long- or short-edge flip. A front is the game's own
`MissionCard`, scaled to the stock. A back is the landing page's picture
(`PosterArt.tsx`) cropped on the hole, ink for the primaries and paper for
the secondaries, with the pile's points ("2 points", "1 point") along the
wedge. Every 63x88 card (loadout, mission) fits a standard
Magic sleeve, and its sheet sets the nine touching, so one cut separates
two. The cut lines are drawn only on the pages of fronts, from the grid out
to the printable edge, each a 1mm band (`CUT_BAND_MM`) where the blade may
land, and every front's art is drawn inside a 2.5mm frame of its paper
(`FRONT_FRAME_MM` in `card/cardStyles.ts`, `ART_SCALE` in `loadouts/sheet.ts`), so a cut off its
line lands in the frame. A duplex shifts a whole page of backs off its
fronts, so the backs are one surface (`missions/backs.tsx`): each runs 3mm
past its card and draws its neighbours' rings where they reach, so the
orbits run on across every cut, and keeps its wedge and hole 3mm inside
its edge. **The event deck** (`ui/src/site/events/`, words in
`text/eventCards.ts`) follows them: its 24 fronts (`EventFront`, each with a
map of where its card lands) and the back (`EventBack`: paper, a violet
wedge), printed with the mission decks' sheet code. The five prints on the page are exclusive (`body[data-printing]`): one
section shell, one `printAs` and one set of A4 pages for all of them
(`site/print/`), each on its grid (`gridSlots` in `card/sheet.ts`).

## The printed pieces

`cad/` models the table's 3D-printed pieces in code with FluidCAD (OpenCascade,
`.part.js` files, mm, Z up = the print's up, every part drawn in its print pose).
Each player has an 80mm display ship on a base; the board carries small
tokens. `cad/spec.ts` holds every size the pieces must agree on (the mount,
the magnets, the cubes, the scale, the FDM limits) as pure data; capacities
come from the engine (`SUBSYSTEM_CONFIGS`, `MAX_HEAT`). Each piece's geometry
is a TypeScript module in `cad/pieces/`, built on the solids, screws, magnets
and font outlines of [cad-kit](https://github.com/Thunkar/cad-kit), a package
of the designer's shared with other prints (pinned to a release in
`cad/package.json`; its README lists its modules and commands), and a
`.part.js` (the only extension FluidCAD's viewer opens) is a few lines that
call it; `yarn workspace @dangerous-inclinations/cad typecheck` checks it all. `parts/` has a folder
for each hull with everything it prints (`mantis/`: `mantis-hull`,
`mantis-plugs`, `mantis-stand`, `mantis-fins`, and the `.view` that sets
it on the base), then `base/`, `modules/`, `board/` and `tokens/` (the
ship, missile and wreck tokens and the station); `export` mirrors it in
`out/`, with the coupons in `out/coupons/`, and pictures go to `shots/`.

**The printed ships are the game's ships.** Every geometry the yard
(`ui/src/ships/`) creates carries a description of the solid it is
(`ui/src/ships/solid.ts`: box, cylinder, torus, extrude, loft, hollow, lathe,
or `detail` for what no nozzle can draw), recorded with `describe` and `bake`
and checked for every hull and module by `solid.test.ts`; rendering ignores
it. `placedSolids(root)` walks a built ship into described meshes with their
matrices and bounds, and `cad/lib/kit.ts` rebuilds each as a FluidCAD solid in
the print's frame (a rotation of the game's, never an axis swap, which would
print the mirror image). So `pieces/hull.ts` calls `createShip` for any hull and prints
what it draws, with only what printing needs added: every part grown by
`FDM.join` (the game keeps overlays a hair off their walls) and thickened to
`FDM.minFeature`; modules and the yard's mount highlights left off; the
mount recesses and the magnet slots cut at the game's own mount
frames; a socket for the stand; the
bed at the hull's keel (`HULL_INFO.keel`, where the game carries the bays'
ventral shoulders to, so the hull stands flat). What hangs below the keel prints apart: the shrike's blade is the top of
its stand, and the hull sits on it on filament pins in the holes both
share, unglued; the mantis's keel fin is the top of its stand too, its
tongue glued in a slit in the core, and its arm fins print flat, each
with a tongue along its root that slides into a slit in the arm and is
glued (`slitFins` in `pieces/hull.ts`: the slits' roofs a steep V, so a
canted fin's still prints). Modules (`pieces/module.ts`) print on their own the same way,
adding only the screw's countersink and pilot. The drive prints with the
hull (`ships/engines.ts`): pairs of raked intakes filling the shroud, an
F-15's intake and its mirror above it, every face that looks down at 45
degrees and every pair standing on a block on the floor or the pair below,
so it needs no supports: three triangular cooling channels on each wall,
sized to the box. It fills the shroud's clipped bore: what reaches the
bore's 45-degree corner cuts is cut on them, and the boxes at the drive's
floor and roof open out at 45 to the shroud's mouth, solid down to the
shroud, which so rests on the drive with no bridge. Its pieces are convex
solids drawn from their bounding planes (`hullOf` in `engines.ts`) and
printed as extrusions or prisms cut by those planes (`clipped` in
`solid.ts`), every face flat; and the print fuses each pair (`intake_<n>`)
on its own before the hull, because one fuse of a few hundred small
overlapping pieces with the rest of the hull runs for many minutes. The
board draws ships at `detail: 'board'` (merged, pieces under 0.16 left off);
`dev-ship.html?detail=board` shows a ship that way. The game draws the printed mount: a module stands on the foot's
tenon with a 45-degree skirt from it to its base plate's edge (so the plate
has no lip in the air), and a hull shows the foot's recess at each mount
face (the print cuts it). A change to a ship in the yard is a change
to its print. `corvetteShape.ts`, `mountShape.ts` (the foot, the mount face
and the print scale) are the numbers both read.

FluidCAD's booleans have three traps, all handled in `cad/lib/` and cad-kit: a solid
must be built `.new()` (features, mirrors included, otherwise fuse into
whatever they touch and leave the operand consumed); a fuse of solids that do
not touch yields nothing, so a later operation on it fails (and a cut by
several solids that do not touch cuts nothing: cut them one at a time); a
flat face that only touches a round one along a line (a spoke's end on a
rim) crashes the kernel, so such a piece stops a hair inside; and one cut or
fuse across the whole hull can crash its kernel or run for ever. So the hull
is built cut-then-fuse: each mesh's solid takes only the cuts whose box
reaches it (a piece a cut would swallow is left out), then `unite` fuses
everything in chunks that each carry a copy of the core. Build with planes wherever the faces are flat: FluidCAD's loft fits a
B-spline surface even between identical sections, and booleans on B-splines
are what make a build slow (the corvette took over ten minutes with every
loft segment a loft, 21 seconds with the constant ones built as prisms in
`lib/kit.ts`). The kernel is 32-bit WebAssembly, so its heap stops at 4 GB,
and FluidCAD keeps every feature's shapes in it: a scene of about 12,000
features fills it, and the server then crashes or spins without end (the
holder view did at five caddies, each building its own tray and tokens).
A view that shows a piece many times builds it once and copies it, and
colours it once a colour before copying: a copy shares its source's mesh,
but a coloured solid is meshed afresh (`shelf` in `pieces/holder.ts`).
`yarn cad-kit timing`, run in `cad/`, says where a build's time goes, and a
viewer left open rebuilds its part on every edit to `ui/src/ships/`. Check a part with
`yarn cad-kit errors` (feature errors, which the export CLI does not print),
`--list-shapes`, `yarn cad-kit islands` (separate bodies), `slice`, `overhang`,
`compare` (how far one STL's surface is from another's) and
`yarn shot`. `fluidcad export` exports whatever tab a running server shows,
and a running server follows its workspace's tab, so `export` and `shot`
run each server in a private workspace (`cad-kit/server`: a temporary
directory of links to the cad files under `.runs/`), which leaves the
designer's open viewer and other runs alone. A hung build leaves its server running:
`pkill -f "[f]luidcad/server/dist/index.js"`.

The designer's constraints: 6x2 magnets are **sealed in plastic**,
never exposed (small children); each module
holds a ferrous M2 countersunk screw (4 mm, or up to 6 where the module's
plastic allows: its part's name says how long) and sticks to one magnet per mount;
**one module print fits all four flank mounts**, so every module is
symmetric dorsal to ventral and the foot is symmetric both ways (it does not
key which way a module faces); a hidden module lies on its side on a wall
mount in a bay at the base's edge (`pieces/bay.ts`, the hull's recess and
magnet slot), boxed in under a door (the box's front and roof) whose hinge
runs under the module: knuckles joined by 45-degree cones in conical
sockets, printed in place with the door open flat on the bed, so the door
folds out over the edge and lies on the table; energy cubes (8.1mm, printed
with their edges chamfered, `pieces/cube.ts`: 24 energy, 12 heat and 3
fuel a player, in the table's energy cream, heat red and fuel ochre) stand
in continuous channels ticked at each cube, one per slot beside its bay,
the fixed subsystems' and the heat track's astern and in the bow's corners;
hull and fuel have no track on the base (each is a d10 on a stand beside it);
missiles come from a shared pile; a broken subsystem is
taken off the ship and the base. Hulls print in one
piece, not split, with no pause: each magnet's pocket is a slot from the bed
up to a 45-degree roof the magnet seats in, the magnet slides up it on edge
from under the hull, and a plug printed apart (`<hull>-plugs`, lying flat)
is glued in behind it, flush with the bed. Two magnets in one column (the
shrike's flank pair a side) share a slot, with a spacer between them, and
the shrike's chin keel is wide enough for the bow magnet's slot to run down
it. A mount
face is vertical in the print, so its skin is perimeters and must be two
walls: 0.7mm (0.6 gives one). `coupons/` are the
test pieces that set the tolerances in `spec.ts`.

The board is printed too (`pieces/well.ts`, `pieces/body.ts`, sizes in
`spec.ts` `BOARD`, `WELLS` and `ORBIT_BODY`; migrated from the Onshape
featurescripts that drew it first): each well a kit of separate rings with
walled sectors and inlaid numbers (drawn from the font's own outlines,
`cad-kit/glyphs`, their pockets grown 0.1 as Onshape's face offset grew
them), a hub, six arms that lock the rings, lane markers in grooves in a band
outside the outer ring, and the body on the hub's peg: a planet's dome in
wavy bands (each boundary lofted as Onshape lofted it, between centripetal
splines through the same samples, matched point to point by parameter),
the base band printed whole and each band above it as two pieces cut square
to the planet's tilted axis (`cutAt`), each lying on its cut face, the lower
turned over; a round bore with a keyway runs up through every piece into
the top one under a flat roof, and a keyed assembly peg (`assembly-peg`, the
bore's depth less a hair, on a flat flange the base band rests on, so the
stack stands flat on the table) lines the pieces up and stops them turning
while they are glued, then pulls out by its flange, so the planet sits on the hub's own peg, or
the black hole's horizon and accretion disc with its streak inlays; and the
ship token (`pieces/token.ts`, a chamfered slab the kernel's own chamfer
cannot cut, built as lofts between the outlines at each height; `slab`
draws any outline that way). The missile token (`pieces/missile.ts`) is
the game's missile from above, and a salvo is one token
(`pieces/salvo.ts`): 2, 3 or 4 missiles abreast on a tail bar, swapped
down as missiles are shot down, the 4 still fitting black hole ring 1's
sectors nose prograde; three of each size a player, in their colour; the wreck token (`pieces/wreck.ts`) is the ship token cracked
across its middle notch, the bow knocked askew and the keel holding the
halves low down. The table's markers (`pieces/markers/`, engraved
`MARKER.depth` deep, set by `coupons/marker-depth`) are the Home marker (a
house tile), the Escort marker (a stencil shield), the crate and data
tokens (a hex and an octagon, the loot skull on the bed face, so a seized
item is the same token turned over) and the sale chips (a disc with the
planet's letter, six a planet in its colour, kept by the seller). The hull
and fuel dice (`pieces/dice/`, `DICE` in `spec.ts`) are d10s numbered 1 to
10, as square as they are tall (the designer's pick of the proportions), in
two halves split at the equator that print on the cut face with no
supports: hollow, a 10 mm steel ball loose inside that rolls onto the face
that is down, over the stand's magnet (1.8 mm from it on the hull stand, 2.4 under
the fuel stand's 0: a ball held in the centre was 5.5 and barely held, and
2.8 over a 6x2 still held weakly), each pole cut flat so a vice can press
the halves together while the glue sets, the seam a vertical land outside
(not the 48-degree knife edge a first layer flares) and a decagonal ring
inside it under a 45-degree roof (`DICE.seam`), wide enough for a groove
round the seam in both halves: a C-shaped key ring printed apart
(`d10-key`) sits in both, its opening on a block that bridges each groove,
so the halves line up all the way round and go together one way only
(the groove's roof a 45-degree peak, since a bridged roof sagged onto the
key and held the halves apart, and the key reaching into both roofs, so
it cannot sink into one half and miss the other)
(the pockets come within 0.13 of the seam and the hollow widens above it,
so the ring is what leaves the groove its plastic), and the board's own number inlays
(`lib/numbers.ts`, shared with `well.ts`) glued into pockets. Each die sits
on a kite stand with a sealed 10x3 magnet under its pocket (the one
piece that does not take the 6x2) that pulls on the ball; the fuel stand's pocket holds a 0, which shows when an empty tank
lifts the die off (`coupons/stand-plug` sets the plug's fit). The stand's
icon is inlaid too, so a die's numbers, its stand's icon and the 0 print as
one set in its accent (`hull-inlays`, `fuel-inlays`), the icon grown 0.1 so
the fuel icon's thinnest stroke prints. The token
holder (`pieces/holder.ts`, `parts/holder/`) keeps what comes and goes in
play: a pool tray for crates, data, wrecks and sale chips, its height
following each bin so only the wreck bin stands tall, and a caddy a player
in their colour for their salvo tokens and Escort markers; every bin's
floor runs up into a cove at its front, so a fingertip slides a token out,
and carries the token that lives in it drawn as a groove (a salvo's
missiles sunk whole). Ship tokens, stations and Home markers stay on the board and have no place
in it. `cad/plates.mjs` lists the print plates for a table of six, each one
filament on a Prusa MK4S bed (the players' colours are the game's; ship, base
and subsystems grey, for painting; dice and stands black, each die's inlays in
its accent, red for hull and ochre for fuel; the board black, the black
hole's numbers and streaks white and its disc ochre; a planet's sale chips,
sector numbers, lane markers and alternate bands in the game's colour for it,
Alpha cobalt (the game's deep teal), Beta ochre and Gamma violet, the other bands white; the board's
counts are checked against its part files' names; a hub prints with rings 1
and 2 round it as they sit on the board, and a ring in segments prints its
segments turned alike and stacked one inside the next), and `scripts/plates.ts` packs them from the exported STLs into a
3MF a bed for PrusaSlicer. The station (`pieces/station.ts`) is printed from the
yard's (`ui/src/ships/station.ts`) as the hulls are: a stem on a foot in
its sector, a faceted habitat ring low round it, and above that a straight
truss out to the far walls of the sectors either side, so the piece is as
long as the docking reach (the designer's pick of four looks, 26 Nov 2026).
The truss carries six cradles, two over each of its three sectors (inner and
outer), with nothing above any of them, a drum, mast, radiators and dish on
top. A ship token drops into the cradle over its own sector, held by the M2x4
screw flush in the token's middle over a 4x2 magnet sealed under the cradle's
floor (`BERTH`: slid in flat from the cradle's side, a plug, `station-plugs`,
glued in behind it), so lifting the station by its top carries its moored
ships. It prints as `station-stem` (upright), `station-habitat` and
`station-beam` (each flat), glued on a keyed hex peg, every face that looks
down at 50 degrees (a print reads 45 as an overhang). The 3D board draws the
same model and seats a moored hull by its sector's offset from the station
(`mooringSpot`, `world.berthWorld`; `ShipToken.berth`). A ring
too big for the printer's bed (`BED` in `spec.ts`: the MK4S's 250 x 210,
which the plates are packed on too) is cut into segments on arm lines, so
ring 3 prints in halves. `yarn board`
writes a part file for every distinct piece, once, with how many to print in
its name (`export` runs it): `parts/board/shared/` for the rings every well
has alike and the one set of numbers 0 to 23 every ring takes, and
`parts/board/blackHole/` and `planet/` for the rest, an arm and a lane
marker standing for a well's six arms and its lanes.
Every piece was measured against the designer's Onshape exports
(`yarn cad-kit compare`): within 0.045 mm everywhere on its surface, but for
the black hole's ring exports, older and cut with 0.2 clearance round the
numbers where the board now has the 0.1 of the planet's.

## The board has two renderers

`GameBoard.tsx` derives one `BoardModel` (`components/board/model.ts`) from the
view, the turn being animated and the plan being built, then hands it to either
the SVG board (`board/svg/`) or the WebGL board (`board/three/`, a lazy chunk).
Neither renderer computes anything rule-shaped: ranges, missile paths and
positions are all in the model, asked of the engine once, so the two boards
cannot drift.

Which one draws is `BoardModeContext`, remembered per player, forced to the
flat board without WebGL 2, and overridable per session with `?board=2d|3d`.
Time is not in the model: a sliding token carries its `motion` and an effect
its `start`/`duration`, and each renderer reads its own clock (`useBoardClock`
for the flat board, `useFrame` for the 3D one). Nothing in the 3D scene may
re-render per frame.

The 3D board's Auto camera (`three/Director.tsx`) films a turn as it plays:
the animator names each moment worth a shot (`CameraShot` in
`AnimationContext`) and, while Auto is on, plays turns slower with a lead-in
before each new shot (longer for a turn's first) and a hold on its last. It
cuts between shots that are far apart or face another way, glides on a spring
otherwise, and keeps the black hole out of the eye and out of the line of
sight, and it pulls back to the
player's own well when their turn comes, or after 1.6 s of quiet, so not
between two bots that follow each other quickly. Only the board reads `useAnimation()`, which changes on
every beat; the rest of the table reads `useAnimationControls`, `useDice` and
`usePulses`, so a long game's log and transport are not re-rendered on each.
`TurnBanner` (over both boards) names whose turn is playing from `usePlayback`.

`ui/dev-three.html` mounts the 3D board on a fixture with no server
(`board/three/dev/fixtureModel.ts`), which is how board work is checked.
`ui/dev-ship.html?hull=corvette&view=iso|side|top|front|rear` draws one ship
from the yard the same way, the reference the printed hulls are drawn
against; `ui/dev-station.html?view=iso|low|top|radiator&ships=1` draws the
station, a corvette on each berth. `dev-three.html?preset=follow&me=p3`
frames Alpha, where the fixture moors a seat.

## Settled: do not re-propose without measuring

Tried and rejected, so a change that reinvents one of these needs new evidence,
not an argument:

- **Two-way lanes.** One-way costs ~9 rounds of length and is what gives the map
  a direction of travel (Alpha → Gamma → Beta → Alpha is the cheap circuit).
- **Destroy worth 1.** Bots never kept it. Raising it to 2 was the only single
  change that moved behaviour: gun hulls 57% → 91% of seats, kills 0.2 → 0.6.
- **Dealing 6 cards instead of 5.** Six offers raise the bar every card must
  clear; Intercept fell from 16.7% kept-when-offered to 1.7%.
- **An expensive Survey** (a named planet, two turns held on ring 1 with sensors).
  It worked, and the bots stopped keeping the card: a card nobody keeps is a
  missing card, not a priced one.
- **Shields absorbing a point per cube, for free.** One powered subsystem was permanent immunity
  to every 2-damage weapon; 66% of declined shots were declined as unabsorbable.
  A point a cube came back on 4 Oct 2026 with every point absorbed as heat
  (below), which is what prices it now.
- **Radiator at +1 or +3.** Measured after heat became a track: +1 widens the
  hull spread and lengthens games, +3 pushes the wall back up. +2 stays.
- **A bigger shield subsystem** (`shields.maxEnergy=6`). It makes the game quieter
  (destructions 3.2 → 2.7). **Shields in the forward slot** was rejected with
  it, on the grounds that bots never spend the bow on a shield, and adopted on
  22 Sept for a reason the first pass was not looking for: after the energy
  rewrite the bow held exactly one subsystem that could stand powered, so cubes on a
  face-down forward slot were a certain sensor array and the only certain tell
  on the board. Shields are `either` now (the rack stays side-only, below). Measured as
  builds on forced hulls: a bow shield is never the best bow and never a bad
  one (16% on a Deliver hauler against the sensor's 15% and the compressor's
  49%; 32% on a Destroy brawler against the railgun's 32%), which is the
  profile of an option worth having rather than a lever. The bots still never
  take one, so `offbook:bow_shield` carries the coverage.
- **A ballistic rack in the bow.** Tried on 22 Sept for the same reason
  shields went there, and the arc costs nothing (`sideRestricted` is false, so
  a forward rack fires exactly as a side one does). It fails on balance: rack
  bow + lasers×2 + shields + radiator reads 46% against a 31% Destroy bar, an
  `outlier` at 200 games. Controlled on that hull with only the bow changing,
  rack 42% / sensor 38% / missiles 37% / railgun 33%, so the brawler is strong
  with any bow and the rack adds the four to nine that tip it over. **No hull
  preys on it.** In 200-game duels with both hands forced to Destroy, against
  a mirror baseline of 98–86: hunter-aggressive 89–95, railgun + lasers×2 +
  radiators×2 87–94, railgun + radiators×3 85–100, railgun + laser +
  radiators×3 83–101, missile boat 86–109, sensor bow with missiles×3 68–120.
  The only thing that edges it is railgun + lasers×4 at 102–86, which is what
  a copy of the prey itself manages. The lesson is not about the rack: **the
  bow's expense is load-bearing.** Railgun-or-nothing up front is what had
  been stopping three-cheap-guns-and-a-wall from existing, and the reason it
  took a duel to see is that clearing the rack as a *sole* gun (6% against the
  railgun's 25%) answers the wrong question.
- **A sensor array on a side slot.** It would finish the rule (every subsystem that
  stands powered fits any slot) and deepen the side-slot guess, and it is not
  worth it: the bow is the only thing stopping a railgun carrying a sensor, and
  a railgun that criticals on an 8 is the best Destroy weapon in the game with
  its best failure mode removed. Not measured; refused on the shape of it.
- **Critical-proof slots.** The engines and thrusters were never protected, and
  the fuel scoop stopped being on 22 Sept: **nothing is critical-proof now** and
  a critical may name any slot. The scoop was the exception because a break is
  repaired at a station, a dry ship cannot burn or jump to one, and a coast only
  carries it along the ring it is already on, so a critical on the scoop of an
  empty ship away from a planet could end that player's game outright. The cold
  repair is the answer to all of it: a ship that lights nothing reaches 0 heat
  and fixes one subsystem a turn wherever it is, so no break strands anyone and the
  exception was paying for a problem that no longer exists. Measured on 300
  games at three seats against the same seeds, **the output is byte-identical**,
  and that is the finding rather than the balance: the bots never name the scoop
  (see the open problems), so the change is invisible to the simulator and
  matters only at a table.
- **New mission types** are proposed to the designer, never added unasked.
  Ambush, Salvage, Breach and Grand Tour were tried and cut.
- **Two decks dealing a forced hand shape**, to stop the deal being a lottery.
  The shape is not the lottery: 94% of hands at three seats and 98% at six can
  already take three primaries, so every seat is offered the same plan. What
  differs is *which* primaries (Deliver is 32–46% of the deck and completes
  17% of the time against Destroy's 56%), so a forced shape would fix the part
  that works and leave the part that does not.
- **A rack that intercepts once a turn.** Three launchers firing one missile
  each were already a salvo it could not answer: a sensor bow with missiles×3
  won 66% of three-seat games against a 37% Destroy bar. Salvos became one
  action and point defence rolled at *every* missile, which fixed it and
  overshot: one rack then answered any number of launchers. Since 22 Sept a
  rack rolls at `interceptsPerRack()` missiles a turn, which is the missiles
  subsystem's magazine read off the config, so two cubes shoot down exactly what two
  cubes can throw and the fifth gets through. Racks stack: a ship expecting
  eight carries two and pays both at every check.

  **It is a symmetry fix, not a lever.** Measured at 200 games a row against
  the uncapped rack: mean row move +0.1pp, nothing moved 5pp or more, the
  benchmark is unchanged at every seat count and the failing flag set is the
  same one row. That follows from the shape of it: a salvo is one subsystem's
  magazine, so a single launcher can never put more than four on a ship at
  once and one rack answers it exactly. The cap only bites when two launchers'
  missiles arrive in the same turn, which the bots rarely arrange. The number
  to watch if that changes is `offbook:sensor_missiles3`, the one hull that
  can land twelve.
- **The compressor as a side subsystem** (`fuel_compressor.slotType=side`). Measured
  on the balance seeds with the hauler templates moved to a sensor bow: the
  weaponless pacifist wins 48% with the compressor on its side as it does with
  it forward. The value is the refund, not the slot.
- **A compressed jump for free.** The refund was worth about 18 points to a
  weaponless hull: with the jump free every compressor hull won 40–50% at
  three seats against 32%, and no hunter preset could take the compressor with
  two racks in a duel (prey wins 59–89%). A compressor needing 4 cubes instead
  missed its target: the gunboats did not move (racks 63% → 59%) and the
  cargo hauler paid (34% → 26%), because a fighter jumps rarely and a Deliver
  ship jumps every few turns and needs its shields on arrival. A jump at 1
  fuel, measured on the whole matrix at 400 games a row, cleared every
  failing flag at three points (the family 33–37%, every gun hull up 2–9, the
  hauler presets with Deliver at 30% and 37% against 30%) and four of five at
  four points, and gave the hunters their duels back (hunter preset 70% → 55%
  prey wins, rack hunter 59% → 51%, four lasers 65% → 46%). Adopted 20 Sept
  2026: the price is a constant, the powered compressor and the
  `compressedJumpFuel` switch are gone. The cost is three rounds a game and
  Deliver's hulls paying too (hauler-aggressive + Deliver 47% → 37%).
- **Heat per missile, and per interception roll.** Measured against one subsystem
  use on both sides: no row moved outside noise and missiles launched per game
  were identical (10.5), because the four-round magazine is the limit. Flat
  adopted and the switch removed. Charging only the attacker flat shifts power
  to the launcher hulls (+4 to +7), so the halves stayed together until the
  rack moved onto standing heat (21 Sept, above): the launcher pays when it
  fires and the rack pays at every check it is up, which is that asymmetry
  taken on purpose. Watch the launcher hulls if point defence looks thin.
  Since 7 Oct 2026 answering a turn's missiles is also a flat 2 heat on the
  defender's track (below); per missile was measured again then and read as
  a lever for the launchers, as it did here.
- **Four points to win with three mandatory cards.** 41–49 rounds by seat
  count; three points with the same hand runs 27–31 and every game finishes.
  Keeping all three secondaries (any three points) let Deliver holders win 44%
  while completing Deliver 21% of the time, so the primary stayed mandatory;
  under three points and today's cards it no longer does (below, 26 Nov 2026).
- **An "efficiency" secondary: end a turn at 10 heat with an empty tank.**
  84% of seats do both in one turn incidentally by round 11 (24% of turns end
  at exactly 10 heat, 20% dry). A free point as stated; it needs a cost.
- **A missile hunter as the default.** In a duel against the compressor with
  racks×2 the old preset (railgun, missiles, rack, shields, radiator) completed
  Destroy 34% of the time and the prey won 69%: a powered rack rolls at every
  missile. Since 3 Oct 2026 the corsair (missile bow, lasers×2, jump drive) is the
  hunter a Salvage asks for, and the rack gunship stays the default,
  because sending more hunters to missiles takes the racks off the table.
- **Two lost turns on death.** A respawned ship sat at a known sector with no
  cubes allocated for two rounds: a free kill on repeat, with no counter-play.
  One lost turn now, and untouchable (no shot, missile or scan) until the ship
  acts again. Not a measurement: a table would have found it in an evening.
  Amended 20 Sept 2026: coming back is deploying again, so the turn after the
  respawn is a first round of the ship's own. It powers, rotates and
  moves, and stays untouchable until that turn ends, but no weapon of its fires
  and it scans nobody. The old shape gave a returning ship a round of immunity
  and then the first shot out of a sector everyone already knew, which reads
  wrong at the table. Removing the lost turn instead was rejected: respawn
  hands back full hull, full fuel and zero heat, so with no tempo cost death is
  a free refit for a dry ship. This is not the two lost turns above: the second
  turn has energy and a move, and the ship is untouchable while it makes them.
- **Board and Garbage Disposal.** Garbage was a worse Survey by construction
  (a station stop, a full hold, then the same dive: kept 47% against 76%,
  17 completed per 100 kept) and Board scored on the opening turn at a
  crowded table. Replaced by Piracy and Tanker (RULES §Missions). Roads not
  taken on the way: **Freight** (a crate from any station to a station of another planet,
  Deliver with the route left open, too close to Deliver); **blocking
  cards in the opening rounds** (accounting the designer will not have);
  **Tanker at six fuel** (once the bots held fuel back for the run in it
  read 47 per 100 kept and sat in three winners' hands out of four: the
  free point the "efficiency" secondary was cut for); **Piracy on crates
  only** (one carrier on the board at a time, 9 per 100 kept). Data is
  cargo now, the victim's card goes back to undone, and the card reads 22–31
  per 100.
- **A same-ring deployment gap of four.** Measured against the three-sector
  rule: the round-two Intercept scan stays at 40% of kept either way (the
  interceptor moves into range on its first legal turn, it is not standing
  in it), so the gap stays at three.
- **Four points as a table option.** Offered in the lobby for a day: 39–51
  rounds by seat count against three points' 27, and the designer pulled it
  as too long. The value still rides on the state and `--rules=pointsToWin=4`
  still measures it.
- **A sensor that reveals itself on a sensor-assisted critical.** It used to
  flip face-up the first time a critical landed on an 8 or a 9, since only a
  sensor could have done that. Cut 22 Sept: switching a subsystem on is not doing
  its job, and the reveal table now reads the same way for all three standing
  subsystems (a wall reveals when it absorbs, a rack when it rolls, a sensor when it
  scans). `sensorAssistedCritical` and the `critical_bonus` reveal reason are
  gone with it. The cubes still give a held-up sensor away by deduction, which
  is the tell doing its job and not a reveal.

- **The reactor, and heat charged on use.** Two halves of one simplification,
  taken together because the cap was what priced *readiness* and removing it
  without pricing readiness some other way makes every standing subsystem free.
  Now: a subsystem's cubes are heat at its owner's check, however they got there.
  An action powers the subsystem it uses and the cubes come off at the end of the
  turn, so acting costs its cubes once; a switched-on subsystem carries them the
  whole time and pays at every check. `generatesHeatOnUse` and `ReactorState`
  are gone, `getStandingHeat` became `heatFromCubes` over every subsystem, and no
  action is refused for energy any more. The rack and the sensor moved onto
  standing heat with the shields, which is the asymmetry the salvo note below
  warns about, taken deliberately: point defence is now bought a turn ahead and
  a sensor bow can hold its 8–10 critical range up for two heat a check.
  `Subsystem.isStanding` is what keeps the two apart: firing a dark rack or
  scanning with a dark sensor is one use of a subsystem, not a decision to hold it
  up, so those cubes clear with everything else and nobody is billed at every
  check for a rack they fired once. An action's reported heat is the cubes it
  *adds*, so a rack already up reports nothing when it fires or intercepts,
  and what the actions report plus what stands is what the check bills (there
  is a test for that invariant). The switches themselves went on 22 Sept
  (next entry).

- **Standing subsystems that stay on until switched off.** Replaced 22 Sept by one
  kind of subsystem: every action puts energy on the subsystem it uses and it stays
  until its owner's next turn, when the loadout is cleared; shields, racks and
  sensors are powered by an action each turn like everything else, and nothing
  is switched off. The designer's reason: at a table there is no difference
  between a standing system and a powered one, everything is an action and most
  actions make heat. The heat economy is the same (a wall was billed at every
  check it was up, and is billed at every check it is powered); what changes is
  that a used subsystem carries its energy through everyone else's turn, so a
  critical on a railgun that just fired dumps its 4, and a rack that fired is
  up and intercepts. Measured against the switch rules on the same seeds, 200
  games a row, 43 rows: **mean row +0.6pp, median +0.5pp, nothing moved 5pp**;
  natural three-seat play unchanged at 27 rounds and 2.5 kills; the one failing
  flag (`illogical:hauler_aggressive+destroy` unpunished, 35 → 33.5 against 34)
  cleared, though at 1000 games it sits exactly on its bar under both rules
  (33.2 → 32.4 against 33.4 → 32.6), so it is a coin flip rather than a fix.
  The same 1000 games show nothing moved on the hunters: dealt Destroy 33.4 →
  32.6, the tanky hunter 23.8 → 23.7, the rack hunter 30.8 → 31.7; the `weak`
  flag the 200-game run gave the tanky hunter was the bar's noise. The 300-game sim: destructions 2.5 → 2.7,
  hull damage 39.9 → 41.3, heat at the check 7.09 both. `Subsystem.isStanding`,
  `set_standing_power` and `standing_power_set` are gone; the action is `power`
  and the event `subsystem_powered`, which names the subsystem only once it is
  face-up. Recordings were schema v3 then; v7 since the 27 Sept cleanup.

  Measured against the pre-rewrite code on the same seeds, 200 games a row,
  42 comparable rows: **the mean row moves +0.9pp and the median +1.0pp, and
  only 8 rows move 5pp or more.** Natural three-seat play is 27 rounds, 2.5
  kills and the flattest seat spread yet (34 / 33 / 34 against 35 / 31 / 34);
  dealt Destroy 31 → 31, Deliver 45 → 46, Intercept 31 → 29. Failing flags
  fall from two to one (`offbook:rail_lasers2`'s outlier goes,
  `illogical:hauler_aggressive+destroy` stays unpunished), and
  `baselines:destroy` loses its `glass`. The 300-game sim has destructions
  2.8 → 2.5 and hull damage 41.5 → 39.9.

  **The salvo note's warning did not land the way it reads.** Charging the
  rack at every check and the launcher only when it fires should have moved
  power to the launchers; instead both rose a little, because dropping the cap
  helps every hull that wants several subsystems up at once more than the standing
  bill hurts the one that wants a rack. Racks: railgun + racks×2 20 → 26,
  compressor + racks×2 35 → 41, rack hunter 31 → 35, railgun + racks×4 24 →
  25, tanky hunter 24 → 22. Launchers: sensor bow + missile hunter 31 → 38,
  missiles×3 34 → 39, missiles×5 32 → 34, missile boat 34 → 33. What actually
  fell is the interceptors, which pay two a check for a sensor they used to
  hold for nothing: the aggressive preset 25 → 22 and the tanky one with a
  Destroy card 21 → 11, the latter an `illogical` row that is supposed to be
  punished. Both rack hulls still sit well under their bar, so point defence
  is no healthier than it was; it is just no worse.

- **Manual energy allocation.** Every subsystem but the engines and the shields has
  exactly one legal non-zero setting, so placing its cubes was transcription,
  not a decision, and the bots' `energyActions` was 45 lines translating intent
  into allocations nobody chose. An action powers the subsystem it uses now, and the
  three subsystems that act while their owner is not acting are switched on instead
  (`STANDING_SUBSYSTEM_TYPES`). The 10-cap stays and still forbids a full wall
  beside a full burn. Not behaviour-neutral, and the reason is the second half:
  cubes no longer say anything about a gun, so `suspectedWeapon` reads a loaded
  slot as defence (bow = sensor, side 4 = full wall, side 2 = wall or rack) and
  a known gun is a threat while it is unbroken rather than while it is lit. That
  last one was a bug the old rules hid: a rival's dark gun was never safe, its
  owner simply powered it on their own turn, and the bots believed otherwise.
  Measured at 200 games a row: the three primaries move by a point (Destroy 31
  → 32, Deliver 45 → 46, Intercept 31 → 30), natural three-seat length is
  unchanged at 27 rounds, the seat spread flattens (35/31/34 → 35/33/33) and
  `baselines:destroy` loses its `glass` flag. The one real move is that the
  game gets quieter: natural kills 3.0 → 2.3 at three seats and 5.7 → 5.3 at
  four (300-game sim: destructions 2.8 → 2.6), because a bot that respects
  every unbroken gun walks into fewer of them; `docs/benchmark.md`, re-run at
  its own 240 games, has the same fall at every seat count.

- **Criticals naming the forward subsystem first**, to break compressors: within
  noise, and the compressor hulls gained if anything (a broken compressor is
  repaired at the next dock, where that hull was going). **Shields stopping
  lasers**: halves kills a game and costs the hunter preset six points to get
  the compressor-with-a-laser hunter from 32% to 15%. Both left alone; the
  critical-order switch is gone, and shields-stop-lasers is a subsystem field
  (`--tiles=laser.ignoresShields=false`), not a switch.

- **Deliver in both directions, and the one-stop Deliver + Tanker.** Adopted
  26 Sept 2026 as three rules together: the Deliver deck prints only the
  circuit routes (`circuitRoutes`), a dock visit that loads or unloads a crate
  pumps no Tanker fuel, and Tanker needs 7 fuel, not 8. The same day the
  second rule became **one job per visit** (crates, data or fuel, the
  player's choice), which is one sentence with no exception for data. At 1000
  games against the crates-only rule it moved little: Destroy 37.9 → 39.3%,
  Deliver 32.9 → 33.4%, Intercept 31.4 → 29.6% (its filing now competes with
  fuel), natural 3-seat games 28 → 30 rounds, Tanker completed 22 → 18 per
  100 kept, no failing flag. The bots take the default, the job that scores
  most on the visit (ties: crates, data, fuel). Before, the route
  decided the card: over 600 dealt games a Deliver won 58% with the circuit and
  18% against it, 74% and 31% completed. Neither direction alone works: easy
  routes only made a dealt Deliver 52.5% in 14-round games, hard only 22% in
  33, and in the easy-only games every seat dealt Deliver kept Survey + Tanker
  on the compressor hauler and won almost only when Deliver and Tanker landed
  on one stop. The fixes tried on top of easy-only, 200 games a row: "a visit
  is one deal" for data too 31% / 38 rounds (it slowed every Survey + Tanker
  hand); for crates only 28% with natural games at 33 / 37 / 39 rounds (the
  one-stop had been the game's clock); "a compressor cannot be a Tanker" 36.5%
  with the tightest primaries (29.5 to 37) but 35-round four-seat games and the
  aggressive hauler unpunished with Destroy; a 2-fuel compressed jump 35.5% at
  natural length, rejected because it prices the compressor out. Crates-only
  with Tanker at 7 is the one adopted, and at 1000 games a row: dealt Destroy
  37.9%, Deliver 32.9%, Intercept 31.4%; natural play 28 / 31 / 33 rounds at
  3 / 4 / 2 seats with a 33 / 33 / 33 seat spread; no failing flag. The cost is
  length (below) and a few more kills.
- **Piracy on either turn.** "Whenever a turn ends with you in the same sector
  as an undocked carrier, you take it", measured 26 Sept against the pirate's
  own turn only: mean row −0.6pp, dealt Deliver 48.5% → 45.5%, one new
  `outlier` from a bar that moved rather than a hull. It needs a second clause
  (one seizure per turn end, or two pirates trade the loot for ever) and buys
  nothing; the designer kept the simpler rule.

- **Deployment on black hole rings 2, 3 or 4.** Adopted 30 Sept 2026 so a
  player can start nearer the others or further from them; never ring 5, the
  lane ring, where a ship could jump out on its first turn. Measured against
  rings 3 and 4 on the same seeds (benchmark 120 games a seat count, balance
  300 a row), with the bots' hunters taking the fastest ring allowed: kills
  1.7 / 3.7 / 6.5 / 9.1 -> 1.9 / 4.3 / 7.6 / 10.3, dealt Destroy / Deliver /
  Intercept 39 / 34 / 33 -> 43 / 34 / 30%, every card within 3 per 100 kept,
  length unchanged, no failing flag. Rings 1 to 4 read the same (kills 1.9 /
  4.5 / 8.8 / 10.2, 42 / 36 / 30%) with a Survey holder deploying on the
  dive ring: the dive moves to round one and the card barely moves (21 ->
  24), because the data is then lost more often on the crowded fast rings.

- **A jump faces prograde; recoil pushes against the facing.** Adopted 30
  Sept 2026 from the designer's play: a jump is a burn out of the well, so it
  needs prograde facing (rotate first), and a railgun's shot goes forward so
  the ship goes back, one ring inward facing prograde and outward facing
  retrograde. Both used to follow the facing like a burn. Measured against
  the rules before on the same seeds (benchmark 120 games a seat count,
  balance 300 a row): Destroy 58 -> 68 completed per 100 kept, the railgun
  hull 24% -> 29% of its seats, kills 1.5 / 3.0 / 5.5 / 7.5 -> 1.7 / 3.7 /
  6.5 / 9.1; dealt Destroy / Deliver / Intercept 39 / 34 / 33%; no failing
  flag (`offbook:armed_legs` drops back under the line). A hunter firing
  prograde now drops to the faster ring and keeps pace with the target
  instead of falling behind on a slower one.

- **One action a visit, Tanker at 5.** Adopted 28 Sept 2026 as one
  package: a visit does one thing, load the crates waiting or sell one item
  (loading spends no station); Tanker hands in 5 fuel, not 7; and a bot
  holding a Tanker with its primary open pumps at the station of the well it
  is already in. Tanker at 7 was the hardest card at the table and for the
  bots (14 completed per 100 kept): a jump costs 3 fuel and the descent to
  the station 2, so from a full tank nobody arrived with 7 and every Tanker
  refilled inside the planet's well. Tanker at 6 on its own took the card to
  23 but through a shortcut: loading was free, so the Deliver hauler pumped
  at its crate pickup (67% of all pumps), Deliver + Tanker hands won 47%
  and the dealt Deliver bar rose 37 → 43% at 1000 games. One action a visit
  closes that (those hands 24%) and on its own takes Tanker back to 13.
  Measured, one action a visit, benchmark 120 games a seat count and
  balance 1000 a row: Tanker at 6 13, at 5 19, at 6 with the bot fix 17, at
  5 with it 23 (Survey 27, Escort 29, Piracy 22, Salvage 14); dealt Destroy /
  Deliver / Intercept 42 / 35 / 33% (against 37 / 37 / 31 at 7 before the
  package); rounds 28 / 27 / 27 / 29. At 5 a hull that jumps with a full
  tank arrives with 5 (a compressor with 7), so the card needs no refill in
  the well. The cost: hands holding a Tanker win more than hands without one
  whatever the primary (Deliver 33 / 22%, Destroy 31 / 25%, Intercept 17 /
  14%), and Salvage is the weakest secondary.

- **One sale per station, no hold limit.** Adopted 28 Sept 2026 as one
  package: each station buys one item from each player, once per game (a
  Deliver crate, one piece of data, one loot item or a Tanker's fuel), loading
  a crate is free (until the next entry made loading the visit's one action), the hold has no limit, and a pirate takes one item of its
  choice. It replaces a visit doing one job, the one-crate hold, loot filling
  the hold and the automatic crate-first seizure. Measured against the rules
  it replaced on the same seeds (benchmark 240 games a seat count, balance
  300 a row, 27 Sept, bots with the deployment and patrol fixes): dealt
  Destroy / Deliver / Intercept 38 / 29 / 32 → 40 / 37 / 29; kills 2.7 / 5.1
  / 7.5 / 10.7 → 2.1 / 4.1 / 6.8 / 9.3; rounds 28 / 28 / 28 / 30 → 29 / 29 /
  29 / 31; turns ending in a planet well at three seats 39% → 43%; Deliver
  kept by 23% → 33% of seats; no balance flag either way. **Adopted for
  simplicity, not for balance.** The designer's original aim, ships going
  back to the black hole once their stations are spent, is not met by the
  bots: their planet time after the primary comes from the secondaries'
  station trips and Tanker fills. `SALE_RULES`, `HOLD_RULES` and the two rule
  switches are gone with every path that read them off.

- **Secondaries dealt from a pile, with Escort and Salvage.** Adopted 27 Sept
  2026 as one package: the secondary pile is shuffled and dealt like the
  primaries (3, keep any 2, two of a kind allowed as two jobs), Escort and
  Salvage join Survey, Piracy and Tanker, and a moored ship neither fires nor
  is fired at. The deal alone is neutral (benchmark at 240 games a seat count,
  same seeds, with only the old three kinds: rounds 31 / 32 / 32 / 33 against
  31 / 33 / 32 / 33, every card within 3 per 100 kept). Both cards passed the
  free-ride screen (with nobody trying, 9–11% of seats would score an Escort
  and 1–5% a Salvage with a wreck that lasted the round). With bots flying
  them they read like the old cards: completed per 100 kept Survey 34, Escort
  33, Piracy 27, Salvage 23, Tanker 19. The balance suite (baselines,
  logical, illogical, off-book, 300 games a row) has **no flag at all**
  against one failing and six glass on main; dealt Destroy / Deliver /
  Intercept 39 / 32 / 30 against 41 / 38 / 30. Roads measured on the way:
  **Salvage as a crate** (the first shape) put two of five kinds in Deliver's
  one-crate hold and took dealt Deliver to 28% and Destroy to 45%; the black
  box as data gave back Destroy's edge and removed the clash. **An automatic
  Escort marker** made hunters mark their own prey at point blank; marking is
  a "you may". **Moored-safe** on its own is small (Deliver +3, Intercept +2,
  kills unchanged) and was kept for the table: it is what a berth reads as.
  The cost is kills, about a third fewer at every seat count (2.2 / 4.7 / 8.2
  / 10.4 against 3.6 / 7.5 / 11.8 / 15.4), and adding one card at a time
  shows why: Escort is a truce, a bot never shoots the ship its own marker is
  on (3.4 kills at three seats, 3.0 with Salvage, 2.3 with Escort, 3.3 with
  Escort when the bots ignore their markers). The designer wants that table
  politics; the escorted ship may always turn on its escort.

- **Absorbing makes no heat.** Replaced 4 Oct 2026 by the next entry. Adopted 1 Oct 2026 for simplicity: a shield's
  cost is its cubes at its owner's check like every other subsystem's, and the
  cubes it spends absorbing simply come off. Before, the spent cubes went onto
  the track a second time (2 heat a point), while a rack that intercepted made
  none. Measured against it on the same seeds, 200 games a row: natural play
  does not move (rounds 26 → 27, kills 2.1 / 4.0 / 6.3 / 8.5 → 2.0 / 4.1 / 5.8
  / 8.5 at 3–6 seats, shields powered 55 → 56%), but the railgun hunter lost
  its edge, because heat dumped through a wall was how a railgun hurt a walled
  ship: dealt Destroy 42 → 30%, Deliver 29 → 34%, the hunter's natural seats
  41 → 27%. That was the strong card coming back to the pack: at 1000 games a
  row the dealt primaries read Destroy 35%, Deliver 34%, Intercept 33%, the
  most even yet, with the aggressive hunter unchanged. The tanky hunter took a
  laser for its rack (29 → 32% at 1000 games, 1.10 deaths a game either way).
  Benchmark at 120 games a seat count: kills 1.9 / 4.3 / 7.6 / 10.3 → 2.0 /
  3.2 / 6.5 / 9.8, rounds 26 / 27 / 27 / 30 → 27 / 26 / 27 / 30, Deliver 68 →
  73 and Destroy 66 → 62 completed per 100 kept.
- **Shields at a point a cube, and absorbed damage is heat.** Adopted 4 Oct
  2026, the designer's rule: shields take 1 or 2 cubes, each cube absorbs a
  point (two of plasma) and comes off, and every point absorbed goes onto the
  owner's track, paid at their next check. It replaced two cubes a point with
  free absorbing, whose cubes were both the heat and the absorption budget.
  Measured against it on the same seeds, 1000 games a row over 62 rows (seven
  of them new shield hulls): mean row −0.2pp, median −0.15, one row moved 5pp
  (compressor + shields×3 + laser with Deliver, 35.5 → 29.8, down). Dealt
  Destroy / Deliver / Intercept 34.9 / 35.2 / 30.6 → 32.9 / 35.2 / 30.0;
  natural three-seat play 27 rounds either way, kills 3.1 → 2.9. The
  mechanism, 300 games at three seats: walls are cheaper to hold (cubes on
  shields 1.46 → 0.90, powered 39 → 42% of turns, full 32 → 39%) and soak
  more (21 → 26% of damage), and heat at the check *falls* (5.4 → 4.7), since
  about 15 points absorbed a game is 0.2 heat a ship-turn against a
  dissipation of 5; no turn takes heat damage. **The shield extremes are not
  strong**: shield bow + shields×4 24%, sensor bow + shields×4 24%, sensor bow
  + shields×3 + laser with Intercept 22% against 30, railgun + shields×3 +
  laser with Destroy 19% (`dead`); compressor + shields×4 reads 38% as it did
  (the gunless turtles, settled). The one failing flag,
  `illogical:convoy+destroy` unpunished, is the bar crossing the row: the row
  33.9 → 33.6, its Destroy bar 34.9 → 32.9, within a point of each other under
  both rules, the same coin flip as `hauler_aggressive+destroy` above.
  Benchmark at 400 games a seat count: rounds 27 / 27 / 27 / 28 → 27 / 27 /
  29 / 29 (five seats two rounds longer at 120 games too), kills 2.8 / 5.5 /
  9.5 / 13 → 2.8 / 5.6 / 9.5 / 12.8; the page's three-seat seat spread (41 /
  33 / 27) is its seeds, the 1000-game natural row reads 34 / 35 / 31. One
  cube on a shield is now the disruptor's immunity (blocked hits 0.05 → 0.13 a
  game at three seats). The bots do not price the heat of absorbing when they
  decide to hold a wall, and `shieldAbsorption` ignores a bow shield (the bots
  never fly one), so read the shield rows as a floor.
- **A rack that answers missiles is 2 heat.** Adopted 7 Oct 2026 for
  consistency with the shields: the first time a ballistic rack rolls at
  missiles in a player-turn, its owner puts `INTERCEPT_HEAT` (2) on the
  track, however many it rolls at and whether it hits or not; a second rack
  that answers pays its own. Three shapes measured against free rolling, 200
  games a row over 62 rows: 2 heat per missile shot down (mean row +0.1pp,
  `offbook:sensor_missiles3` an `outlier` at 50% against 33), 1 per missile
  (+0.2pp, the same outlier at 46.5%) and 2 flat per turn (+0.5pp, no failing
  flag). Per missile taxes the defence by the size of the salvo, which is the
  attacker's choice, so it hands the launchers what the salvo rule took from
  them. The flat charge at 1000 games a row on the bars, every rack and
  launcher row and natural play: mean row +0.05pp, nothing moved 3pp (sensor
  bow with missiles×3 40.3 → 42.4, missile boat 42.4 → 43.1, gunship 36.2 →
  34.8, rack hunter 36.0 → 34.0), natural play unchanged at 27 rounds and 2.9
  / 5.9 kills at three / four seats, and `illogical:convoy+destroy` back
  under its bar (33.6 → 32.4 against 33). It moves nothing because racks
  shoot down 2–3 missiles a game: it is a rule for the table, not a lever.
  The bots do not price it when they decide to power a rack.
- **A rack spent by answering, and defence that never drains.** Tried 9
  Nov 2026 on the way to the per-turn wall (next entry). A rack whose first
  answer moved its 2 energy onto the track and left it dark until powered
  again measured identical to the flat 2 heat (300 games at three and four
  seats within a tenth; `balance --quick` mean −0.35pp), and was replaced
  the same day for the per-turn wall's symmetry. Defence that never drains
  (a shield stopping its points on every hit, a rack answering every
  attacker, only intervening costing heat) made walls strong: shields
  soaked 25 → 39% of damage at three seats, kills fell 2.6 / 5.1 / 8.0 /
  11.5 → 2.1 / 4.3 / 6.6 / 9.5 at 3–6 seats, missile hull damage fell
  36–43%, disruptor blocks rose two- to threefold, and heat at the check
  moved by 0.05 (a hit is 2–4 heat against a dissipation of 5, so the heat
  was no price). It is the free-shields entry above with a heat cost too
  small to matter.
- **A wall whole for every attacker.** Adopted 9 Nov 2026, the designer's
  rule: a shield's cubes that absorb are spent for the rest of that
  player-turn and stay on it (heat at its owner's check, dumped whole by a
  critical that breaks it), and the wall is whole again when play passes;
  a disruptor is stopped only by a shield with cubes unspent this turn.
  The rack already worked so (four a turn, a flat 2 heat). The point is the
  crowded table: cubes that came off for good made a wall weaker with every
  attacker between its owner's turns. `rollsThisTurn` became
  `spentThisTurn`, a shield's spent cubes and a rack's rolls alike. Against
  cubes that came off for good, same seeds, 300 games a seat count: kills
  2.6 / 5.1 / 8.0 / 11.5 → 2.6 / 5.0 / 7.8 / 10.9 at 3–6 seats, shields
  soaking 22–25% → 23–26%, heat at the check unchanged, six-seat games at
  the cap 23 → 20%; `balance --quick` mean row +1.0pp, nothing past 10
  (40-game noise), dealt Destroy / Deliver / Intercept 38 / 40 / 28 → 35 /
  40 / 25, failing flags four → three. The bots rarely take two attackers'
  fire between turns, so it is a rule for the table more than a lever.
- **A missile flies before or after its ride.** Adopted 10 Nov 2026, the
  designer's rule: on each of its owner's later turns a missile flies its
  three steps and rides its orbit in either order, and attacks if its
  flight ends on the target's sector. Flying first lets it turn back onto a
  ship it has passed before its ring carries it on: on its own ring from R3
  S0 it reaches nine sectors ahead and eleven behind, against nine either
  way. The engine chooses for every player (`planMissileMove`): an order
  that attacks, else the end nearest the target as it coasts, ties to
  riding first; `missileCanReach` searches both orders each move. Measured
  against riding first on the same seeds: 300 games at 3 / 4 / 5 / 6 seats,
  missiles reaching their target 54 / 54 / 55 / 53% -> 63 / 63 / 62 / 62%,
  missile hull damage +17%, kills 2.6 / 5.0 / 7.8 / 10.9 -> 2.7 / 5.2 / 7.9 /
  11.7, length unchanged; the balance suite at 200 games a row mean row
  -0.44pp, no launcher or rack row past 4, the one failing flag
  (`illogical:convoy+destroy`) its bar moving 38 -> 33 under a row at 35
  both times. The `--quick` run had read the sensor bow with three
  launchers +15: it was +2 at 200 games.
- **Docking before the heat check.** Replaced 7 Oct 2026, the designer's
  decision: the check comes first and the dock after it. With the dock
  first, a ship low on hull could cook itself on the approach, be restored to
  full hull by the dock and only then take the heat damage from full, so an
  arrival was the one turn heat could not kill. The approach is now something
  you fly carefully: a hot arrival pays its heat from the hull it has, and a
  ship its own check destroys at the station does not dock (it leaves its
  wreck on the station's sector and respawns). The cost, accepted: a ship
  that survives its check and then docks is healed of the approach's burn,
  and a broken radiator is no longer mended in time for the arrival's check.
  It also removed the one way a carrier could sell and die in the same turn,
  so a destroyed carrier always hands its Escort markers back. The bots'
  overheat gate keeps one hull instead of three on a move that arrives at a
  station. Bots almost never take heat damage (0% of turns), so it moves no
  number: 300-game sim at three seats 27 rounds and 3 destructions a game,
  `balance --quick` with no failing flag.
- **The plasma cannon and the disruptor.** Adopted 1 Oct 2026 as the
  designer's two weapons. Plasma (side, 3 energy): 4 damage, ±1 ring ±1 sector,
  one side only; shields stop it a point per cube, so a full wall stops it
  whole. Swept under heat-free absorption, 200 games a row: 3 damage for 1
  energy read as a laser that walls stop; 2 damage was weaker than a laser at
  1 or 2 energy (the disruptor + plasma×2 row fell to 13–20%); 4 for 2 put
  railgun + plasma×2 nine points over its bar; 4 for 3 keeps every plasma row
  within six (railgun + plasma×2 36% against 31 at 300 games). Firing only
  abeam (±0 sectors) made every plasma row weak. In no hunter slot does it
  beat the laser: a wall stops plasma and not a laser. The disruptor (either
  slot, 3 energy) is an EMP burst with the ballistic rack's box (±1 ring ±1
  sector, its own ring too, either side): no damage, a hit breaks the named
  subsystem and dumps its cubes, any powered shield stops it whole and turns
  face-up; it does not satisfy Destroy. It was first spinal in the bow (1–8
  ahead): there its energy (2/3/4) and range (5/8) read the same, because the
  bow priced it by displacing the railgun, and with lasers×2 it read 29%
  against 31. As the EMP, 300 games a row, every build sits within six of its
  bar but one (sensor bow + shields×2 + radiator + disruptor, Intercept, +8);
  at 2 energy disruptor + plasma×2 reads +9. Its partner is plasma, which
  strips a wall cheaply so the disruptor fired after it gets through.
- **Four presets per role, one identity each.** Adopted 3 Oct 2026. The
  primary chooses the role, the secondaries the preset (Piracy > Salvage >
  Escort > Survey > Tanker when two ask). Hunter: gunship (railgun; laser,
  rack, shields), the default; lancer for Piracy (railgun; plasma×2, laser);
  corsair for Salvage (missile bow; lasers×2, jump drive since 28 Nov 2026); warden for Escort (disruptor
  bow; plasma×2, shields). Interceptor, all sensor bows: raider (shields,
  disruptor, plasma), the default; watcher for Survey (shields, laser, jump drive since 26 Nov 2026);
  picket for Salvage (missiles×2, shields); sentry for Escort (laser, rack,
  shields). Hauler, all compressors: freighter (shields, laser, jump drive since 28 Nov 2026), the
  default; convoy for Piracy and Escort (racks×2, shields); smuggler for
  Salvage (missiles×2, shields); ghost for Tanker (disruptor, laser, plasma,
  and since 2 Dec 2026 a fuel tank for its radiator).
  Every other preset carries one radiator. The first four-preset set (2 Oct)
  measured 1.6 / 2.9 kills at three / four seats against the nine presets'
  1.8 / 4.1; the designer asked for distinct identities, no two presets in a
  role sharing their kit, and no wasted radiators. Measured 1000 games a row
  forced with the role's card: gunship 34, lancer 32, corsair 40, warden 36
  against a Destroy bar of 35; raider 29, watcher 28, picket 32, sentry 30
  against Intercept 31; freighter 35, convoy 35, smuggler 38, ghost 30
  against Deliver 35. Dealt Destroy / Deliver / Intercept 35 / 35 / 31.
  Natural play: kills 3.1 / 6.1 at three / four seats, the `bloody` flag at
  both, rounds 27; racks on 33–37% of seats, missiles 30%, railguns 16–18%;
  mean heat at the check 5.5–5.9, no turn taking heat damage. Why no second
  radiator: a heat-use probe (400 games a hull) found hulls without shields
  rarely pass the base dissipation (the corsair with two radiators: heat at
  the check 3.0 of 9, the second radiator used in 1% of checks; the ghost
  1%; the lancer 16%), and swapping it for a gun or a rack raised them
  (corsair 33 → 39–40%, ghost 37 → 35–40%, lancer 38 → 37–39%). The
  designer chose this bloodier table on purpose. Left out since the variety
  probe (1000 games a hull at three seats, 600 at four): the missile boat
  (missile bow, missiles×2, radiator, shields: 45 / 38%), the sensor bow with
  three launchers (46 / 37%) and the gunless turtles (interceptor 38 / 31%,
  hauler 42 / 41%) are strong in every kind of game; the rack wall (20 /
  17%) is weak. The first nine-preset mapping sent Survey and Piracy hunters
  to the missiles: racks fell to 7% of seats, missiles went unanswered and
  the dealt primaries moved to 39 / 30 / 31, which is why the gunship is the
  hunter's default.

- **Escort on the ring, back on either death.** Adopted 2 Oct 2026 as the
  designer's rule: mark an undocked rival carrying cargo on your ring; done
  when it next sells with you in its well; your marker comes back if either
  ship is destroyed. It replaced a rework (presence in the well, the card
  spent if the carrier died) that read 5 per 100 kept. Measured 300 games at
  three / four seats, Escort completions: the old same-sector rule 60 / 115,
  the rework 21 / 32, this rule 58 / 73; in the benchmark 13 per 100 kept
  against the old card's 25 (with the nine presets). Presence in the well is
  the cost; the spent state cost almost nothing (21 / 32 either way).

- **The sensor scans into the railgun's box, and a berth stops scans.**
  Adopted 10 Oct 2026, the designer's rule, for simplicity: a scan reaches
  your ring 1–3 sectors ahead as you face, or your own sector
  (`inSpinalBox`, shared with the railgun), instead of 3 sectors either way;
  and a moored ship cannot be scanned (`canBeTargeted` is fire, missiles and
  scan alike; a moored ship may still scan). The bots and `yarn seat` turn
  before the move on a coast or after it when the move already has its
  facing, for an Intercept scan (worth 2), a railgun shot (1) or a peek
  (0.5). Measured against the rules before on the same seeds: 1000 games a
  row on natural play, the baselines and every sensor preset, nothing moved
  more than a point (dealt Intercept 32.0 → 33.0, raider 31.1 → 30.1,
  watcher 28.8 → 28.9; natural three-seat 27 rounds and 2.7 kills either
  way); 200 games over 62 rows, mean +0.1pp, no row past 4.5, no failing
  flag (main's two `outlier`s cleared by their bars, not the rows).
  Benchmark at 120 games: Intercept 57 → 55 completed per 100 kept, its
  first scan still in round 2, so the early-scan problem below is not
  this rule's to fix. A scan that needs a turn costs 3 heat, as a railgun
  shot does.
- **A disruptor's critical goes through shields.** Adopted 26 Nov 2026 from
  the first tabletop playtest: the disruptor rolls like every weapon (a 10
  is a critical, 8–10 with a powered sensor), and a critical breaks the
  named slot whatever the shields hold, as every critical does; a hit is
  still stopped whole by a shield with cubes unspent. The bots fire it into
  a wall only with a sensor up (a 30% critical); without one they keep the
  old line. Measured against the rules before on the same seeds, 200 games
  a row over 62 rows: mean +0.1pp, median 0, nothing moved 5pp; raider with
  Intercept 24 → 28% against a 32.5 bar, warden with Destroy 31.5 → 33.5%;
  natural play 27 rounds and 2.9 / 6.0 → 2.9 / 5.9 kills at three / four
  seats; the raider's natural win rate 11 → 15% (benchmark).
- **Keeping all three secondaries.** Adopted 26 Nov 2026 from the first
  tabletop playtest: three secondaries are dealt and all three kept, and all
  three done without the primary is three points and a win. The objection
  in the four-points entry above (Deliver holders winning on secondaries)
  does not survive today's cards and three points. Benchmark at 300 games a seat
  count against keep-any-two: rounds 27 / 27 / 29 / 29 → 27 / 27 / 28 / 29,
  kills 2.5 / 12.5 → 2.8 / 13.4 at three / six seats, Deliver / Destroy /
  Intercept completed per 100 kept 68 / 67 / 55 → 65 / 69 / 53, and 1 game
  in 1,180 won on three secondaries alone. A seat forced to ignore its
  primary and play the three wins 12% at three seats (42.5% playing
  normally) and 11% at four (25%). Bots that chase the nearest card once
  any card would win read the same, so neither switch was kept. Balance,
  200 games a row over the natural, baseline and logical rows: mean +2pp;
  the one number to watch is dealt Destroy 33 → 41.5% (warden 31.5 → 44%),
  because hunters keep the Salvage and Piracy their kills feed.
- **A station three sectors long.** Adopted 26 Nov 2026 to cut the turns a
  hauler spends waiting for its station to come round: a station spans its
  centre and a sector either side, and a ship arriving on any of them docks
  there and rides the station from that sector (no snap to the centre).
  Docking stays automatic, so the planner aims at whichever docking sector
  it meets first and routes round the others (`dockingAvoidance`), which is
  what made the reach pay: without it the bots docked by accident and
  redocked. Measured with the jump drive below: a Deliver haul's median
  8 → 6 turns, hauls of 8 turns or more 87 → 25%, Deliver holders with a
  streak of 8 idle turns 54 / 48 → 32 / 27% at three / four seats, natural
  games 27 → 22 rounds; haulers rise a little and hunters fall, which the
  designer reads as right (moving is what a hauler does). A station also
  reaching a ring either way (a cross) was tried and not kept. The printed
  station is a truss as long as the reach, six cradles over its three
  sectors.
- **The jump drive.** Adopted 26 Nov 2026 from the first tabletop playtest,
  for flavour as much as balance (RULES §Movement, Fold): either slot, a
  fold to any sector of the ship's own well or between the black hole and
  a planet, never planet to planet and never onto a station's three
  sectors, for 8 fuel, 3 energy on the drive and 3 on the engines (3 so the
  printed bases' channels need no change), no drift, an ordinary move
  with actions before and after it. A fold never breaks it: the first version,
  broken by every fold, read +3 / +14 / +13 / +11 over the bars, the hunters
  `outlier`, and the designer refused the break. As adopted, 400 games a
  row: hauler +1, railgun hunter -1, corsair +7, interceptor +9, no failing
  flag. The watcher carries it (24 → 32% with Intercept); swapped into
  eight other presets it moved each within 3 points at 200 games, and no
  hauler wants it: a haul is 6 turns and the compressor's jump is 1 fuel,
  so a fold rarely saves the 3 turns the bots ask of it (`FOLD_MIN_SAVING`).
  The bots also fold out of a lethal volley (`planEscape`) and only onto
  landings the table cannot cost hull (`exposure.ts`).
- **A jump drive for every role.** Adopted 28 Nov 2026, the designer's
  call, for flavour: the corsair takes a drive for its third laser (fold
  onto a wreck, for Salvage) and the freighter for its second shield, so
  with the watcher each role has one preset that folds. Six candidates
  measured at 400 games a row, each preset flown with its own card
  (today → with the drive, against its bar): corsair 45 → 39% (38),
  lancer 37 → 40% (38), freighter 34 → 40% (40), convoy 37 → 40% (43),
  smuggler 44 → 46% (39), warden 40 → 25% (39, `weak`). The two adopted,
  together: corsair 39% against 38, freighter 39% against 40, 0.73 and
  0.55 folds a game; natural play 21 rounds and 2.4 / 4.4 kills at three /
  four seats (2.6 / 4.7 before); no new flag (the missile boat and the
  sensor bow with three launchers sit at +10 to +12 on main as well). The
  off-book `jump_hauler`, `jump_corsair` and `jump_interceptor` rows went,
  each now a preset.
- **A compressor cheapens the fold.** Adopted 27 Nov 2026, the designer's
  lore: the drive opens the fold for 5 fuel and the engines carry the ship
  through it for 3, a jump's price, so a working compressor cuts their share
  to 1 and a fold costs 6 instead of 8; the compressor turns face-up as on a
  jump (`foldFuel(ship)`, `compressedFoldFuel`). Measured against 8 on the
  same seeds, 1000 games a row: only hulls carrying both move, and none past
  noise (compressor + jump drive + shields + laser + radiator with Deliver
  +0.4 → +0.4 over its bar, with shields×2 +1.9 → +2.7, with lasers×2 and
  Destroy −12.2 → −11.4); they fold 44–67% more often and win no more; no
  preset carries both, so natural play is identical game for game. A rule
  for the table, not a lever.
- **A quiet turn is coast, burn or rotate only.** Adopted 28 Nov 2026,
  the designer's rule: you can only coast, burn or rotate on your first
  turn, and on your first turn back after being destroyed (the scoop rides
  on a coast). It replaced a list (no shot, scan or seizure; power, survey,
  salvage and the Escort mark allowed), and it also takes the fold and
  power away. A jump was already out of reach: every ship starts that turn
  on black hole ring 2–4, and lanes leave from ring 5. One refusal pair,
  `quietOpening` / `quietBack` in `quietRefusal`; `escortableAt` is empty
  on one, and the bots (`readyDrive`, `standingPower`, `turnTakings`), the
  agent seat's options and the table's plan read `isQuietTurn`. Measured
  on the same seeds, 300 games at three seats: rounds 23.4 → 23.0 (median
  21), kills 2.37 → 2.33, surveys taken 1.43 a game either way (192 were
  taken in round one, now none), Escort marks 1.95 → 1.77 and salvages
  0.77 → 0.70 a game, shields powered 44 → 39% of turns; the lancer read
  36 → 45% on 124 games, the rest within 7, and 37% against a 39 bar at
  400 games in the balance table (noise). The fold alone (measured first,
  same day): the compressor + jump drive hauler dealt Deliver folded on its
  first turn in 24% of games and on 27 of its 100 turns back from Home,
  and went 42.7 → 41.3%. A rule for the table, not a lever.
- **A scan reaching 4 sectors.** Tried 26 Nov 2026 to lift Intercept: no
  measurable change (the first scan already lands in round 2). Back at 3.
- **Pirates take data before loot.** Adopted 26 Nov 2026, the designer's
  call: a bot pirate takes a crate, then data, then loot, since data may be
  a primary (an Intercept's) and loot is always a secondary. Loot re-seized
  per 100 Piracy starts 124 → 58; dealt Intercept 27 → 25% at 400 games,
  within noise.
- **The disruptor reaches two, and a hunter closes with its guns.**
  Adopted 27 Nov 2026, the designer's rule from the table: the disruptor
  reaches ±2 rings and ±2 sectors, its own ring up to 2 sectors ahead or
  behind (the rack keeps its box), and a hit is still stopped only by a
  shield with cubes unspent this turn, so emptying the wall first with
  plasma or a salvo is the play ("first take down the shields, then break
  stuff"). Any energy on a shield stopping the hit was measured and not
  kept: at 1000 games it read as the reach alone (warden 26% against 25%).
  The reach on its own cost the warden 34 → 25% against a Destroy bar of
  38 → 37, and the cause was the bots' approach, not the rule:
  `weaponRangeTarget` closed to the range of any weapon aboard, so the
  warden stopped two away, where its disruptor bears and its plasma (±1)
  does not. Instrumented, 1000 warden games with Destroy: disruptor shots
  1.29 → 2.78 a game, 73% of them from two away and 91% from where no
  plasma bore, blocked 0.32 → 0.59; plasma shots 5.2 → 4.1, hull dealt
  12.9 → 10.2, kills 0.81 → 0.59, Destroy completed 50 → 37%. Heat did not
  move (5.3 at the check). Since then a disruptor sets the range only on a
  ship with no other gun; with that, plasma shots 5.8, hull dealt 14.2,
  disruptor shots 1.63 (0.91 from two away), Destroy 57%. Balance, 1000
  games a row (rules before / reach alone / reach and the bot fix): warden
  34 / 25 / 37% against 38 / 37 / 39, disruptor + lasers×2 28 / 24 / 30%
  (its `dead` flag clears), raider 29 / 28 / 25% against 29 / 30 / 28,
  ghost 35 / 35 / 34% against 40 / 40 / 39, extreme disruptor rows
  26–33% throughout against 32; natural play at 400 games 21 rounds and
  2.4 / 4.7 kills at three / four seats in all three; no failing flag. The
  disruptor a game at 3–6 seats (a custom batch on the benchmark's seeds), hits
  not blocked: 0.22 / 0.47 / 0.77 / 0.88 before, 0.20 / 0.49 / 0.93 / 1.38
  now, with blocked hits 0.07 / 0.11 / 0.16 / 0.15 → 0.09 / 0.21 / 0.23 /
  0.28.

- **The fuel tank.** Adopted 2 Dec 2026 from a player's request, for
  flavour (RULES §Movement, Fuel tank): a side tile, no energy, 3 fuel on
  top of the ship's own; the ship's own pays first and the tank only what
  it cannot, which turns it face-up, so until then its fuel is behind the
  screen; the scoop and a Penrose window fill the ship's own and then the
  tank; a broken tank spills; a respawn fills it. At the table its fuel is fuel cubes in its
  slot's channel, three of which fill a side channel. Measured in place of
  each preset's radiator, its role's card dealt, 400 games a row: the
  first shape, 5 fuel the scoop refills, read +3pp a row (watcher +11 from
  a second fold, lancer +8, smuggler +7); 5 refilled only by a respawn
  +2.1pp (watcher +7.7, smuggler +6.8); 3 the scoop refills +0.6pp, from
  -5.5 (sentry) to +6.3 (ghost), and is the one adopted. The radiator is
  worth less than it looks: an empty slot did as well on the freighter, and
  only the gunship lost much by it (-9). The ghost, the Tanker's hauler,
  carries the tank for its radiator: balance at the standard sizes against
  main on the same seeds, mean row -0.08pp, median 0, the ghost 37 -> 45%
  against a Deliver bar of 44, nothing else past 2; natural play unchanged
  (20 / 21 / 20 / 21 rounds, 2.1 / 4.0 / 5.9 / 8.5 kills at 3–6 seats); no
  new failing flag (`offbook:hauler_shields3` reads `dead`, informational).
  The bots never weigh the hidden fuel, so the numbers give the bluff no
  credit.
- **A Gamma-ray burst blinds instead of burning.** Adopted 3 Dec 2026,
  the designer's call: the burst was the Radiation belt's 5 heat in
  another shape. It is a field now: nobody fires or scans into or out of
  its beams, missiles included (`inBurst`, read in `canBeTargeted`,
  `canFireFrom` and `canScanFrom`). Measured against the heat burst on the
  same seeds, 120 games a seat count: kills 2.1 / 4.0 / 5.9 / 8.5 → 2.1 /
  3.9 / 5.7 / 8.0 at 3–6 seats, rounds unchanged, the burst's swing 23 →
  17% of pairs (19% when drawn) against a floor of 46–49%. The bots never
  shelter in the beams (`threatInRange` and `exposure.ts` ignore the
  burst), so the numbers give the cover no credit. Its "used" in the
  events table is now a turn ended in the beams, not a hazard hit. The
  three burst cards keep their place at the head of the deck.
- **Dissipating before the redline.** Adopted 6 Dec 2026, the designer's
  rule: at a check the ship dissipates first and pays hull for what is
  still above 5 (`REDLINE`), where it used to pay for the excess over 10
  and then dissipate. That is a redline of 5 plus the ship's dissipation
  (`heatCeiling`), so a bare hull plays exactly as before and each radiator
  raises the most a ship can spend in one turn by 2 (10 / 12 / 14), not
  only how fast it cools; what a ship can spend turn after turn is its
  dissipation either way. Measured against paying first on the same seeds:
  benchmark at 120 games a seat count, rounds 21 / 21 / 20 / 21 either way,
  kills 2.1 / 3.9 / 5.7 / 8.0 → 1.9 / 4.1 / 6.3 / 8.6 at 3–6 seats; 300
  games at three and four seats, heat at the check 4.6 → 4.8 and 5.0 → 5.4,
  shields powered 36 → 37% and 39 → 41% of turns, destructions and missiles
  identical; balance at 100 games a row over 65 rows, mean row +1.0pp,
  median +1.0, five rows past 5 (`illogical:convoy+destroy` 45 → 32%, the
  coin flip, its `unpunished` gone), no new failing flag. The bots spend the
  room: checks at exactly 10 fell 8.1 → 2.8% and checks at 11–12 rose 0.4 →
  7.1%, with no heat damage. Every preset but the ghost carries a radiator,
  so in natural play it is two more heat a turn for nearly every ship. A
  rule for the table, not a lever. The track stays 10 long (`MAX_HEAT`, the
  printed channel's two rows of five): it holds what a check carries and
  what shields and racks add before the owner's next check. The same rule
  can be worded as paying first against a redline of 10, +2 per radiator
  (identical at every heat and radiator count); the designer kept the
  redline at 5, because it reads better and a ship at its redline still
  has the track's second row free for the heat absorbed between its turns.

Known open problems:

- **Escort is the weakest secondary, and the bots are not the lever.**
  Measured 2 Oct 2026 under the designer's rule (settled above): 13
  completed per 100 kept (Survey 26, Tanker 22, Salvage 15, Piracy 14), and
  seats holding an Escort win about two points under the share (31 / 23% at
  three / four seats against 33 / 25). Most marks are made on black hole
  rings and the marked ship sells with the escort elsewhere (0.75 missed
  sales a game against 0.19 paid at three seats). Every bot that rides along
  more completes more Escorts and wins less (ride first: 19.5 / 12.9%), so the
  card stays opportunistic. Markers churn at a big table: at six seats 5.6 are
  placed a game and 4.3 come back on deaths. Marking in the same *planet*
  well instead of on the same ring read 19 per 100 kept, and is the measured
  alternative if the card needs lifting.
- **Piracy and Salvage live off bots that wander.** Since 28 Sept the bots
  put the primary's next step first (a side goal may delay it a turn at
  most), which evened the primaries and cost the secondaries that need
  carriers or wrecks in reach. Piracy hands are weak with any hull: forced,
  every preset with a Piracy hand reads 24–37% against 26–49% with Survey.
- **One cube on any shield is immunity to the disruptor**, until a shot
  spends it: a hit is stopped by a shield with cubes unspent this turn, so
  the disruptor wants plasma or a salvo before it, and bots hold a shield
  up 40–45% of turns, so it hits mostly ships that walls have left. Since
  shields went to a point a cube (4 Oct 2026) the immunity costs one heat
  a check instead of two. Since 26 Nov 2026 a critical gets through, so
  the immunity holds for a hit only, and since 27 Nov 2026 the disruptor
  reaches two, where the plasma that strips a wall does not: the bots fire
  it after any shot that strips the same ship and close with their guns,
  not with it. Even so a fifth to a quarter of its hits are blocked at
  four to six seats. Any energy stopping it (spent or not) was measured on
  27 Nov 2026 and not kept; a shield that stops it by spending cubes is
  the untried variant.
- **The compressor with two guns and a wall beats the hunters in a duel.**
  Both hands dealt Destroy, 400 games each with seats swapped (1 Oct 2026):
  compressor + plasma×2 + shields + radiator 219–161 against the railgun +
  laser + rack hunter, 238–144 against railgun + laser + shields +
  radiators×2; with lasers instead of plasma 229–154 (the mirror is
  186–186). At three seats the compressor-with-guns rows sit inside their
  bar (2 Oct, 300 games: lasers×2 35%, racks×2 33%, plasma×2 35%,
  missiles×2 42% against 40%), so it is a two-player shape. The older
  weaponless-runner and compressor-outlier readings were before the circuit
  routes, one action a visit and heat-free absorption.
- **Intercept is the weakest primary for the bots, and the black hole is
  why.** Dealt Intercept reads 25–27% against Destroy and Deliver at 38%
  (400 games a row, 26 Nov 2026). Data draws no fire: a ship carrying an
  Intercept's data dies as often as an empty one in the same place (6.4
  against 6.6 per 100 ship-rounds in the black hole, 1.3 and 1.3 in a
  planet's well). The black hole is five times deadlier than a well for
  every ship, the scan happens there, and the data spends 78% of its time
  there; a crate carrier there dies at 1.6. Half the losses are to the
  scanned ship, which is beside the scanner. Three bot fixes moved nothing
  (a scan held where the target could take the data back, no bonus for
  shooting a loaded ship, carriers avoiding a lethal landing: 24–25%). The
  first tabletop playtest had one kill in the game against the bots' 2.9 at
  three seats, so the table is far quieter and the designer reads Intercept
  as easier there: kept as it is until more playtests. If it needs a lever,
  it is how readily bots fire in the black hole, not the card.
- **Point defence against the launchers.** The gunship, the sentry and the
  convoy carry the racks (33–37% of seats in natural play); the corsair,
  the picket and the smuggler carry the launchers (30%). With the nine
  presets racks shot down about one in six; a draft of the first twelve that
  sent Survey to the launchers put missiles on 47% of seats and racks shot
  down one in ten, and a mapping that left racks on 7% moved Destroy to 39%.
  Watch the rack and missile shares whenever the presets move.
- **The bots keep cards uniformly among the legal ones**, so a weapon hull is
  dealt into Destroy whether or not its gun can finish one (measured before
  the presets: Destroy completed 35% behind a railgun, 12% behind a laser, 5%
  behind missiles). Read a forced weapon hull's number as a band. The fix is
  in `ai/behaviors/loadout.ts`, pricing cards by the loadout without a
  hand-tuned scorer (see `selectBotMissions`).
- **Carrying cargo does not draw fire**, though the table says it does: every
  hull took less hull damage per turn holding a crate than empty. Kills still
  fall on carriers (72% of destroyed ships carried something, nearly all
  data), but that is the hunt for the leader, not the crate.
- **The bots never name the scoop**, so the simulator cannot price the
  critical that strands a ship: `chooseCriticalTarget` reaches it only once
  the engines and thrusters are broken. Teaching it is a bot change to
  measure first, because a hunter that strands its prey is a different
  hunter.
- **Two players has no rules of its own**: seat 1 won 55–59% on the
  balance seeds, so since 10 Nov 2026 a game is 3–6 seats (`MIN_PLAYERS`)
  until the designer writes special rules for two.
- **Length** (2 Oct 2026, benchmark, 120 games a seat count): 27 / 26 / 29 /
  27 rounds at 3 / 4 / 5 / 6 seats, 1h21 to 2h42 at a minute a turn, kills
  1.9 / 3.5 / 8.0 / 9.1, 0.6–0.7 lead changes a game, the first card at
  round 7–9. The bots' fuel husbandry decides it: with the Tanker holder's
  reserve unlimited games ran 19 rounds, with none 39. The history is in the
  commits that moved it.

## Adding a rule

1. Write it in one sentence for `RULES.md`; if you can't, simplify it.
2. Types in `engine/src/models/`, logic in `engine/src/game/`, event(s) in
   `models/events.ts` + text in `game/describe.ts`. A new refusal is a check
   in `game/validators.ts` with its words in `text/refusals.ts`: the table's
   plan and the agents read it through `walkTurn`, never a copy.
3. Decide what is public and what is private (`view.ts`, event `privateTo`).
4. Teach the bots (`engine/src/ai/`) and run the sim to see the effect.
5. Tests, then server/UI.
