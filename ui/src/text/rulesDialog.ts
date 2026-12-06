/**
 * Every word in the in-game rules dialog (`components/table/RulesDialog.tsx`),
 * top to bottom: the button, the quick reference rows in order, then the
 * headed sections under them. The turn's steps are in `turn.ts`.
 *
 * Only strings live here. A `{name}` is a slot the caller fills with a
 * number from the engine: the words around a slot are free to change, and a
 * slot may move or be dropped but keeps its name. A row can be added,
 * removed or moved freely as long as it only uses the slots listed on
 * `quick`. `<red>` is set in red and `<link>` is the link.
 */

export const RULES_DIALOG = {
  /** The button in the top bar, and the tooltip over it. */
  button: 'Rules',
  tooltip: 'Quick reference',
  title: 'Quick reference',

  /**
   * The quick reference, one row a line: the label, then the rule. The
   * slots every row may use: halfShield, fullShield, rackEnergy,
   * sensorEnergy, redline, dissipation, radiator, shieldPoints, plasmaPoints,
   * intercepts, interceptHeat, hull, fuel, tank, sectors, soft, medium, hard, mostPhase,
   * jumpEnergy, jumpFuel, compressedFuel, foldEnergy, foldEngines, foldFuel, compressedFoldFuel, miss, hitFrom, hitTo, crit,
   * sensorCrit, salvoEnergy, scanRange, tankerFuel, homeRings, deploymentGap,
   * primaryOffers, primaries, secondaryOffers, secondaries, handPoints,
   * stationSectors, pointsToWin.
   */
  quick: [
    [
      'Energy',
      'every action puts energy on the subsystem it uses. It stays there until your next turn, when you clear your loadout',
    ],
    [
      'Power',
      'an action too: shields ({halfShield} or {fullShield}), a ballistic rack ({rackEnergy}) or a sensor array ({sensorEnergy}) work until your next turn. Each subsystem does one thing a turn: power it or use it',
    ],
    ['Heat', 'every point of energy on your loadout is 1 heat at your check'],
    ['Dissipation', 'dissipate {dissipation} (+{radiator} per radiator) first, at every check'],
    [
      'Redline',
      '{redline} · heat still above it after dissipating is hull damage. Heat does not reset',
    ],
    [
      'Shields',
      'power at {halfShield} or {fullShield}. Each energy absorbs {shieldPoints} damage ({plasmaPoints} of plasma) and is spent until that player’s turn ends, so the wall is whole for the next attacker. Every point absorbed is heat on your track, paid at your next check. Power them every turn you want them up. Lasers ignore them. A shield with energy unspent this turn stops a disruptor’s hit whole, never its critical',
    ],
    [
      'Ballistic rack',
      'with energy on it (powered, or it fired) it rolls at {intercepts} missiles a turn, the same number its energy could have thrown. Answering puts {interceptHeat} heat on your track, however many it rolls at',
    ],
    [
      'Critical',
      "names any slot. Breaks it through shields, and dumps its energy as heat (a subsystem holds its energy until its owner's next turn)",
    ],
    [
      'Repair',
      'a station, on arrival, fixes everything. Or one broken subsystem a turn, with no heat carried and an empty loadout',
    ],
    ['Hull', '{hull}'],
    ['Fuel', '{fuel} of your own, +{tank} a fuel tank'],
    ['Sectors per ring', '{sectors}'],
    ['Burn', 'soft {soft} / medium {medium} / hard {hard} rings · same in fuel and engine energy'],
    ['Phasing', '−(velocity−1) to +{mostPhase} sectors, 1 fuel each'],
    [
      'Jump',
      'facing prograde, engines {jumpEnergy}, {jumpFuel} fuel ({compressedFuel} with a compressor), no drift',
    ],
    [
      'Fold',
      'jump drive {foldEnergy} and engines {foldEngines}, {foldFuel} fuel ({compressedFoldFuel} with a compressor): any sector of your well, or between the black hole and a planet, never on a station. Your whole move, with no drift',
    ],
    [
      'Fuel tank',
      'side slot, no energy: {tank} fuel on top of your own, as cubes. Your own pays first, the tank only what your own cannot. Fuel taken aboard fills your own first. Its cubes make no heat. A broken tank spills its fuel. Respawning fills it',
    ],
    ['Hit roll', '{miss} miss, {hitFrom}–{hitTo} hit, {crit} crit ({sensorCrit}–10 with sensors)'],
    [
      'Salvo',
      "one action launches any number of a subsystem's missiles at one ship, for the subsystem's {salvoEnergy} energy once, and they fly at once. A rack with energy on it rolls at {intercepts} of them a turn, so it takes a second rack to answer a second launcher",
    ],
    [
      'Scan',
      'same ring, 1–{scanRange} sectors ahead or in your sector, sensor aboard and unbroken. The scan puts {sensorEnergy} energy on it, so every shot after it has the wider range',
    ],
    [
      'Docking',
      "end your turn on any of the station's {stationSectors} sectors, on arrival only, after the heat check: full hull, repair all, reload missiles, and one thing: load the crates waiting for you, or sell one item (a crate, data, loot or the Tanker fuel). Each station buys from you once per game. You choose, by default the sale worth the most points, else the load. You stay moored until you burn away",
    ],
    [
      'Berth',
      'moored from the moment you dock until you leave your sector, riding the station on it, so on the turn you arrive you may still fire after the move. A moored ship neither fires nor is fired at, missiles included, and nobody can scan it, though it may scan',
    ],
    [
      'Wrecks',
      'left where a ship dies, drift with the stations. Salvage takes the black box (data)',
    ],
    [
      'Survey',
      'an action: while on Black Hole Ring {surveyRing}, take the data. File it at any station',
    ],
    [
      'Piracy',
      'an action: while you share a sector with an undocked ship carrying cargo, and are not moored, take one item of your choice. Seize before you fire at it. Sell it at any station. Their card goes back to undone',
    ],
    [
      'Tanker',
      'arrive at a station with {tankerFuel} or more fuel and pump {tankerFuel} in as your sale there: the card is done',
    ],
    [
      'Escort',
      'an action: while on the same ring as an undocked rival carrying cargo, and not moored, put your marker on it (a ship carries one marker). Mark before you fire at it. Done the next time that ship delivers, sells or files anything, or pumps fuel, with you in its well. Your marker comes back if either ship is destroyed first',
    ],
    [
      'Salvage',
      "an action: while on a wreck's sector (moored or not), take its black box, one wreck a turn. A ship destroyed earlier in your turn has already left its wreck. It is data, filed at any station",
    ],
    [
      'Deployment',
      'Black Hole Ring {homeRings}, at least {deploymentGap} sectors from every ship already placed (if no sector qualifies, the farthest one). That position is your Home',
    ],
    [
      'Missions',
      'Primaries ({primaryPoints} pts): Destroy · Deliver · Intercept. Secondaries ({secondaryPoints} pt): Survey · Piracy · Tanker · Escort · Salvage',
    ],
    [
      'Keeping cards',
      '{primaryOffers} primaries keep {primaries}, {secondaryOffers} secondaries keep {secondaries}, rest to a shared discard. Intercept needs a sensor array, Destroy needs a weapon that deals damage (not a disruptor alone)',
    ],
    [
      'Hand',
      '{primaries} primary of {primaryOffers} dealt, {secondaries} of {secondaryOffers} secondaries dealt. {handPoints} points held, {pointsToWin} win: the primary and any secondary, or all three secondaries',
    ],
    [
      'Win',
      '{pointsToWin} points trigger the final round. When it ends, highest score wins (hull, then fuel, then the earlier seat, break ties). Your primary and any secondary is a win, and so are all three secondaries',
    ],
  ],

  turn: {
    title: 'Turn cheat sheet',
    /** A step's name, set in bold before its blurb. */
    step: '{title}.',
  },

  rings: {
    title: 'Ring velocity',
    blackHole: 'Black Hole',
    planets: 'Planets',
    windows:
      'When to set off for a station, read off the station clock: <link>orbital windows</link>.',
  },

  hidden: {
    title: 'Hidden information',
    /** Three paragraphs, one line apart. */
    public:
      'Public: positions, facing, hull, heat, fuel (a ship’s own and a face-up tank’s), the energy on every slot, Home markers, cargo counts, face-up subsystems and the missiles left in a face-up missiles subsystem, completed missions, wrecks and Escort markers.',
    private:
      'Private: what a face-down subsystem is, the ammo in a face-down missiles subsystem, the fuel in a face-down tank (it is full), missions in hand, where your cargo is going.',
    tell: '<red>Energy is the tell.</red> Using a subsystem turns it face-up, so energy on a face-down slot between turns means it was powered, not used: {halfShield} can only be a half shield, and {fullShield} is a full shield, a ballistic rack or a sensor array. That is a deduction, not a reveal: the subsystem stays face-down and only a scan makes sure. A gun is dark until it fires, which is why a silent slot is the dangerous one.',
  },

  reveals: {
    title: 'Reveals',
    text: 'A subsystem flips face-up the first time it does something: a weapon fires (or a ballistic rack rolls at a missile), and a missiles subsystem then shows what is left. Shields absorb damage or stop a disruptor. A sensor array scans. A radiator when your heat goes above {dissipation} at a heat check. A compressor when a jump costs {compressedFuel} fuel instead of {jumpFuel}. A jump drive when it folds. A fuel tank when it pays what your own fuel cannot. Any subsystem when a critical breaks it. Powering a subsystem does not turn it over: a wall you never needed, a rack nothing came at and a sensor you never scanned with are still secrets at the end of the game.',
  },
} as const
