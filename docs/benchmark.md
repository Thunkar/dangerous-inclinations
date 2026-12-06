# Benchmark (2026-12-06)

120 games per seat count, seeds 20000+, bots choosing their own hands and hulls.

**Rules in force**

| rule | value |
|---|---|
| Points to win | 3 |
| Card values | Deliver 2, Destroy 2, Intercept 2, Survey 1, Piracy 1, Tanker 1, Escort 1, Salvage 1 |
| Hold | no limit; a pirate names the item it seizes |
| Stations | each buys one item from each player, once |
| The deal | 3 primaries keep 1; 3 secondaries keep 3 from a shuffled pile of Survey, Piracy, Tanker, Escort, Salvage |
| Seats allowed | 3–6 |
| Drift | black hole 8/6/4/2/1, planet 6/4/2/1 (station on planet ring 2) |
| Starting hull | 10 |
| Heat check | dissipate 5 (+2 per radiator), then everything above 5 is hull damage; carry the rest |
| Shields | 1 or 2 energy, 1 point absorbed a cube, which is spent until that player's turn ends; its energy is heat every turn it is powered, and every point absorbed is heat too |
| Ballistic rack | rolls at up to 4 missiles a turn while powered; answering is 2 heat on the track, however many |
| Table time assumes | 1 min per player-turn |

## By seat count

| seats | decided | rounds (median) | rounds (p75) | table time | kills/game | cards/game | points/game | burn | scoop | firing | lost | wins by seat | notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 3 | 100% | 21 | 26 | 1h03 | 1.9 | 3.6 | 5.7 | 53% | 31% | 18% | 3% | 42% / 28% / 30% | none |
| 4 | 100% | 21 | 24 | 1h24 | 4.1 | 4.1 | 6.4 | 54% | 30% | 25% | 5% | 29% / 33% / 18% / 20% | a kill per seat per game; seat spread 16% |
| 5 | 100% | 20 | 25 | 1h40 | 6.3 | 4.5 | 7 | 55% | 30% | 28% | 6% | 12% / 18% / 30% / 18% / 23% | a kill per seat per game; seat spread 18% |
| 6 | 100% | 21 | 27 | 2h06 | 8.6 | 4.9 | 7.7 | 56% | 30% | 31% | 6% | 14% / 13% / 13% / 23% / 17% / 20% | a kill per seat per game |

_Table time is the median game at the stated pace: rounds x seats player-turns. Cards are cards completed; points count a primary as 2 and a secondary as 1. `lost` is the share of turns spent respawning. `wins by seat` is turn order, first seat first._

## How games unfold

| measure | 3 seats | 4 seats | 5 seats | 6 seats |
|---|---|---|---|---|
| Lead changes per game | 0.58 | 0.61 | 0.74 | 0.78 |
| Won by a seat not leading at round 10 | 78% of 111 | 74% of 109 | 81% of 110 | 88% of 104 |
| First card completed (median round) | 8 | 6 | 6 | 7 |
| Escort markers per game: placed / paid / released (carrier died, escort died) | 1.75 / 0.22 / 0.74 (0.23, 0.51) | 3.23 / 0.19 / 2.03 (0.88, 1.16) | 4.52 / 0.31 / 3.08 (1.25, 1.83) | 6.54 / 0.27 / 4.71 (2.19, 2.52) |
| Marked sales with the escort out of the well, per game | 1.03 | 1.02 | 0.99 | 1.38 |
| Rounds from marker to Escort paid (median) | 4 | 6 | 5 | 3 |
| Wrecks left per game | 1.9 | 4.12 | 6.27 | 8.57 |
| Wrecks salvaged | 40% | 32% | 32% | 33% |
| Piracy seizures per game (crate / data) | 0.36 / 0.58 | 0.67 / 1.21 | 0.68 / 1.87 | 1.18 / 2.71 |
| Sales at a station, per game | 2.89 | 3.03 | 3.08 | 3.38 |
| Of those, sale named by the player | 100% | 100% | 100% | 100% |
| Fuel pumps per game | 0.33 | 0.31 | 0.39 | 0.34 |
| Turns ending in a planet well | 44% | 38% | 36% | 33% |
| Turns ending in the black hole | 56% | 62% | 65% | 67% |
| Turns ending moored | 13% | 11% | 10% | 9% |

_The leader is the one seat with the most points; a tie leaves nobody leading, and the first seat to lead is not a change. The comeback row counts games still being played after round 10 that someone won, and a tie at round 10 counts as not leading. A marker taken back when its ship dies is not timed. A visit whose sale nobody named makes the default, the sale that scores most._

## Hands the bots kept

| hand | seats | share of seats | win rate | points scored |
|---|---|---|---|---|
| Destroy + Escort/Salvage/Tanker | 60 | 3% | 20% | 1.2 |
| Destroy + Piracy/Salvage/Survey | 59 | 3% | 22% | 1.5 |
| Intercept + Escort/Piracy/Tanker | 53 | 2% | 9% | 1 |
| Intercept + Escort/Survey/Tanker | 48 | 2% | 19% | 1.2 |
| Intercept + Piracy/Salvage/Tanker | 48 | 2% | 19% | 1.4 |
| Destroy + Escort/Piracy/Survey | 47 | 2% | 34% | 1.8 |
| Destroy + Salvage/Survey/Tanker | 47 | 2% | 38% | 1.9 |
| Intercept + Escort/Piracy/Salvage | 47 | 2% | 11% | 1 |
| Intercept + Piracy/Survey/Tanker | 46 | 2% | 15% | 1.4 |
| Destroy + Escort/Piracy/Tanker | 45 | 2% | 20% | 1.7 |
| Destroy + Escort/Survey/Tanker | 44 | 2% | 30% | 1.7 |
| Destroy + Escort/Piracy/Salvage | 42 | 2% | 24% | 1.9 |
| Destroy + Escort/Salvage/Survey | 42 | 2% | 33% | 1.9 |
| Intercept + Escort/Piracy/Survey | 39 | 2% | 26% | 1.3 |
| Intercept + Escort/Salvage/Survey | 38 | 2% | 18% | 1.2 |
| Intercept + Piracy/Salvage/Survey | 38 | 2% | 18% | 1 |
| Deliver + Escort/Piracy/Salvage | 37 | 2% | 27% | 1.8 |
| Deliver + Escort/Piracy/Tanker | 37 | 2% | 16% | 1.4 |
| Deliver + Piracy/Salvage/Tanker | 37 | 2% | 22% | 1.5 |
| Deliver + Escort/Piracy/Survey | 36 | 2% | 19% | 1.7 |
| Deliver + Piracy/Survey/Tanker | 36 | 2% | 17% | 1.6 |
| Deliver + Piracy/Salvage/Survey | 35 | 2% | 26% | 1.4 |
| Intercept + Escort/Salvage/Tanker | 34 | 2% | 12% | 1 |
| Intercept + Salvage/Survey/Tanker | 33 | 2% | 9% | 1.1 |
| Deliver + Escort/Survey/Tanker | 32 | 1% | 16% | 1.5 |
| Deliver + Escort/Salvage/Survey | 32 | 1% | 22% | 1.4 |
| Destroy + Piracy/Survey/Tanker | 31 | 1% | 29% | 1.8 |
| Destroy + Piracy/Salvage/Tanker | 29 | 1% | 10% | 1.2 |
| Destroy + Escort/Escort/Tanker | 26 | 1% | 23% | 1.7 |
| Destroy + Escort/Salvage/Salvage | 22 | 1% | 18% | 1.3 |
| Intercept + Escort/Survey/Survey | 22 | 1% | 18% | 1.2 |
| Intercept + Escort/Salvage/Salvage | 22 | 1% | 18% | 1 |
| Intercept + Survey/Survey/Tanker | 22 | 1% | 27% | 1.5 |
| Deliver + Escort/Salvage/Tanker | 22 | 1% | 36% | 1.9 |
| Intercept + Escort/Tanker/Tanker | 22 | 1% | 14% | 1 |
| Intercept + Salvage/Salvage/Survey | 22 | 1% | 27% | 1.3 |
| Intercept + Piracy/Piracy/Salvage | 21 | 1% | 14% | 1 |
| Intercept + Salvage/Salvage/Tanker | 20 | 1% | 20% | 1.3 |
| Destroy + Piracy/Piracy/Tanker | 20 | 1% | 15% | 1.4 |
| Deliver + Salvage/Survey/Survey | 20 | 1% | 40% | 2 |
| Destroy + Escort/Tanker/Tanker | 20 | 1% | 25% | 1.8 |
| Destroy + Survey/Survey/Tanker | 19 | 1% | 42% | 2.2 |
| Deliver + Escort/Salvage/Salvage | 19 | 1% | 32% | 1.8 |
| Deliver + Salvage/Survey/Tanker | 19 | 1% | 47% | 2.2 |
| Destroy + Piracy/Piracy/Salvage | 19 | 1% | 5% | 1.6 |
| Deliver + Escort/Escort/Salvage | 18 | 1% | 17% | 1.6 |
| Destroy + Salvage/Survey/Survey | 18 | 1% | 56% | 2.2 |
| Intercept + Escort/Escort/Survey | 18 | 1% | 17% | 1.6 |
| Deliver + Salvage/Salvage/Survey | 17 | 1% | 18% | 1.8 |
| Deliver + Escort/Escort/Survey | 17 | 1% | 12% | 1.5 |
| Destroy + Escort/Escort/Survey | 16 | 1% | 31% | 1.4 |
| Intercept + Survey/Tanker/Tanker | 16 | 1% | 38% | 1.9 |
| Destroy + Salvage/Tanker/Tanker | 16 | 1% | 31% | 1.3 |
| Destroy + Escort/Escort/Salvage | 16 | 1% | 31% | 1.7 |
| Intercept + Piracy/Tanker/Tanker | 16 | 1% | 0% | 0.9 |
| Intercept + Escort/Escort/Piracy | 16 | 1% | 13% | 1.2 |
| Deliver + Survey/Tanker/Tanker | 15 | 1% | 33% | 1.9 |
| Deliver + Salvage/Tanker/Tanker | 15 | 1% | 20% | 1.9 |
| Destroy + Escort/Escort/Piracy | 15 | 1% | 20% | 1.7 |
| Destroy + Salvage/Salvage/Tanker | 15 | 1% | 20% | 1.1 |
| Deliver + Piracy/Piracy/Tanker | 15 | 1% | 13% | 1 |
| Deliver + Piracy/Tanker/Tanker | 14 | 1% | 7% | 1.1 |
| Deliver + Piracy/Survey/Survey | 14 | 1% | 36% | 2 |
| Intercept + Piracy/Piracy/Tanker | 14 | 1% | 7% | 1.1 |
| Intercept + Piracy/Piracy/Survey | 14 | 1% | 21% | 1.4 |
| Intercept + Escort/Escort/Tanker | 14 | 1% | 14% | 1.1 |
| Destroy + Survey/Tanker/Tanker | 13 | 1% | 23% | 1.7 |
| Destroy + Piracy/Salvage/Salvage | 13 | 1% | 46% | 1.9 |
| Deliver + Escort/Survey/Survey | 13 | 1% | 38% | 2.2 |
| Deliver + Escort/Escort/Tanker | 13 | 1% | 38% | 2.3 |
| Deliver + Piracy/Piracy/Salvage | 13 | 1% | 8% | 1.2 |
| Destroy + Piracy/Survey/Survey | 13 | 1% | 38% | 1.8 |
| Intercept + Escort/Escort/Salvage | 13 | 1% | 0% | 0.8 |
| Intercept + Piracy/Survey/Survey | 12 | 1% | 17% | 1.1 |
| Deliver + Piracy/Piracy/Survey | 12 | 1% | 0% | 1.4 |
| Intercept + Escort/Piracy/Piracy | 12 | 1% | 8% | 0.8 |
| Destroy + Piracy/Tanker/Tanker | 12 | 1% | 8% | 1.3 |
| Destroy + Piracy/Piracy/Survey | 12 | 1% | 17% | 1.6 |
| Deliver + Escort/Escort/Piracy | 11 | 1% | 9% | 1.3 |
| Deliver + Piracy/Salvage/Salvage | 11 | 1% | 18% | 1.3 |
| Intercept + Salvage/Tanker/Tanker | 11 | 1% | 36% | 2 |
| Deliver + Escort/Piracy/Piracy | 11 | 1% | 9% | 1.5 |
| Destroy + Salvage/Salvage/Survey | 11 | 1% | 73% | 2.5 |
| Intercept + Piracy/Salvage/Salvage | 11 | 1% | 9% | 1.6 |
| Deliver + Escort/Tanker/Tanker | 11 | 1% | 36% | 1.7 |
| Deliver + Salvage/Salvage/Tanker | 11 | 1% | 45% | 1.9 |
| Deliver + Survey/Survey/Tanker | 10 | 0% | 50% | 2.5 |
| Destroy + Escort/Piracy/Piracy | 10 | 0% | 40% | 1.6 |
| Destroy + Escort/Survey/Survey | 10 | 0% | 20% | 1.3 |
| Intercept + Salvage/Survey/Survey | 9 | 0% | 11% | 1.3 |
| Intercept + Survey/Survey/Survey | 6 | 0% | 83% | 2.5 |
| Intercept + Tanker/Tanker/Tanker | 6 | 0% | 17% | 1.5 |
| Deliver + Piracy/Piracy/Piracy | 5 | 0% | 0% | 1.6 |
| Deliver + Survey/Survey/Survey | 4 | 0% | 25% | 1 |
| Destroy + Piracy/Piracy/Piracy | 4 | 0% | 25% | 0.8 |
| Intercept + Salvage/Salvage/Salvage | 3 | 0% | 0% | 2 |
| Destroy + Salvage/Salvage/Salvage | 3 | 0% | 0% | 2 |
| Destroy + Tanker/Tanker/Tanker | 2 | 0% | 0% | 1 |
| Deliver + Salvage/Salvage/Salvage | 2 | 0% | 50% | 1.5 |
| Intercept + Escort/Escort/Escort | 2 | 0% | 0% | 1.5 |
| Intercept + Piracy/Piracy/Piracy | 2 | 0% | 0% | 1 |
| Deliver + Tanker/Tanker/Tanker | 2 | 0% | 50% | 1.5 |
| Deliver + Escort/Escort/Escort | 1 | 0% | 0% | 0 |
| Destroy + Escort/Escort/Escort | 1 | 0% | 0% | 0 |
| Destroy + Survey/Survey/Survey | 1 | 0% | 0% | 1 |

_Every hand is one primary and three secondaries, which is five points held for the 3 that win, so the row is the primary a seat took and what it took beside it. A hand nobody keeps is a plan the table never tested._

## Hulls the bots chose

| hull | seats | share of seats | win rate |
|---|---|---|---|
| fuel_compressor,ballistic_rack,ballistic_rack,shields,radiator | 411 | 19% | 19% |
| railgun,plasma_cannon,plasma_cannon,laser,radiator | 371 | 17% | 23% |
| sensor_array,missiles,missiles,radiator,shields | 370 | 17% | 16% |
| missiles,laser,laser,jump_drive,radiator | 250 | 12% | 32% |
| sensor_array,laser,ballistic_rack,shields,radiator | 246 | 11% | 16% |
| fuel_compressor,missiles,missiles,radiator,shields | 175 | 8% | 30% |
| disruptor,plasma_cannon,plasma_cannon,shields,radiator | 117 | 5% | 26% |
| sensor_array,jump_drive,shields,radiator,laser | 116 | 5% | 25% |
| sensor_array,shields,disruptor,radiator,plasma_cannon | 38 | 2% | 5% |
| railgun,laser,ballistic_rack,shields,radiator | 35 | 2% | 31% |
| fuel_compressor,disruptor,laser,plasma_cannon,fuel_tank | 27 | 1% | 41% |
| fuel_compressor,shields,jump_drive,radiator,laser | 4 | 0% | 25% |

_A hull's win rate is against the field, so the fair share is 1/seats, about 25% across a 3–6 seat mix._

## Cards

| card | offered | kept | pick rate | completed per 100 kept | share of winning cards |
|---|---|---|---|---|---|
| Deliver | 1881 | 617 | 33% | 59 | 15% |
| Destroy | 2314 | 773 | 33% | 58 | 21% |
| Intercept | 2285 | 770 | 34% | 44 | 13% |
| Survey | 1282 | 1282 | 100% | 25 | 16% |
| Piracy | 1279 | 1279 | 100% | 13 | 8% |
| Tanker | 1292 | 1292 | 100% | 13 | 11% |
| Escort | 1327 | 1327 | 100% | 9 | 5% |
| Salvage | 1300 | 1300 | 100% | 11 | 10% |

_Pick rate is the read on a card: one nobody keeps does not exist, whatever it would score. Two piles serve the table and each is dealt against its own choice, so pick rates inside a pile compare and the two piles do not; setup takes out the rival cards a table this size cannot use, so the offered column is not flat across seat counts._

## Where cards fail

| card | first step | started | round started (median) | lost per 100 started: kill / Piracy / fuel | rounds from step to score (median) | scored | started, open at the end |
|---|---|---|---|---|---|---|---|
| Deliver | crate loaded | 88% | 3 | 7 / 12 / - | 6 | 59% | 19% |
| Destroy | target hit | 88% | 3 | - | 2 | 58% | 29% |
| Intercept | target scanned | 90% | 2 | 47 / 39 / - | 6 | 44% | 20% |
| Survey | dive made | 78% | 2 | 56 / 35 / - | 6 | 25% | 28% |
| Piracy | item taken | 59% | 7 | 65 / 36 / - | 6 | 13% | 20% |
| Tanker | in a planet's well with 5 fuel | 66% | 11 | 6 / 0 / 162 | 1 | 13% | 13% |
| Escort | marker placed | 84% | 5 | 65 / 49 / 48 | 4 | 9% | 41% |
| Salvage | box taken | 47% | 12 | 49 / 23 / - | 6 | 11% | 19% |

_Shares are of the cards kept. A loss is the item gone before it scored: the ship destroyed with it aboard, a pirate taking it, or a Tanker leaving the planet's well or burning under the fuel it needs. Escort's three are its own: the escort destroyed, the marked ship destroyed (either way the marker comes back) and the marked ship selling with the escort out of its well (the marker stays out). The step to score is timed from the last time the step was done. A card still open at the end was started, holds its item, marker or fuel, and the game ended first._

