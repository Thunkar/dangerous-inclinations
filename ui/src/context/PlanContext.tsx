/**
 * PlanContext: the turn you are putting together.
 *
 * It holds what the player chose (the steps, the powers, a repair, the dock
 * sale, what a click is currently picking) and the verbs that
 * edit them. Every number shown for the plan is `plan/preview.ts`, which reads
 * the choices against the engine's pure functions, asked once per change in
 * `planReadout.ts`; the server is the referee and nothing here advances
 * state. The route planner keeps its own state in
 * `RoutePlanContext`.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type {
  BurnIntensity,
  Facing,
  JumpOption,
  Player,
  PlayerAction,
  Position,
  SaleOffer,
  SlotView,
  Subsystem,
  SubsystemId,
} from '@dangerous-inclinations/engine'
import { SELL_NOTHING, getSubsystemConfig, samePosition } from '@dangerous-inclinations/engine'
import { useGame } from './GameContext'
import { usePlanReadout } from './planReadout'
import {
  powerableTile,
  placementIndex,
  salvageOptionKey,
  salvageStepKey,
  seizeKey,
  type MarkOption,
  type KillSalvageOption,
  type SalvageOption,
  type SeizeOption,
  type SurveyOption,
  shotIndex,
  type FireStep,
  type HazardPreview,
  type MoveChoice,
  type MoveReadiness,
  type MoveStep,
  type PlanStep,
  type ScanStep,
  type StepContext,
  type Target,
  withRotation,
} from '../plan/preview'

/** What a click on an opponent's loadout is currently for. */
export type Picking =
  | { kind: 'crit'; stepId: string }
  | { kind: 'peek'; stepId: string }
  /** Choosing a destination sector for the route planner. */
  | { kind: 'destination' }
  /** Choosing the sector a fold lands on, among the lit ones. */
  | { kind: 'fold' }
  | null

interface PlanContextValue {
  me: Player
  isMyTurn: boolean
  /** The turn's controls take no input: not your turn, or a turn still playing out. */
  disabled: boolean
  steps: PlanStep[]
  /** The single move step; there is always exactly one. */
  moveStep: MoveStep
  /**
   * The plan's power actions: the energy it puts on shields, a rack or a
   * sensor, by tile. Empty at the start of every turn, and never holds a tile
   * the plan also fires or scans with (each tile does one thing a turn).
   */
  powers: Record<SubsystemId, number>
  /** The step that uses a tile, if one does: a fired rack or a scanning sensor is up anyway. */
  usedBy: (subsystemId: SubsystemId) => 'fire' | 'scan' | null
  /** My subsystems as the plan leaves them: an empty loadout plus the powers and the steps' draws. */
  pendingSubsystems: Subsystem[]
  /** The lowest d10 face that is a critical for this fire step (`plan/preview.ts`). */
  criticalFrom: (step: PlanStep) => number
  /** Ship position and facing at the start of each step (index-aligned with `steps`). */
  stepStart: StepContext[]
  finalPosition: StepContext
  /** Where the move step starts from, for jump options and phasing limits. */
  moveFrom: StepContext
  jumpOptions: JumpOption[]
  adjustmentRange: { min: number; max: number }
  /** Phasing a jump may use: bounded by the arrival arc, not by the ring. */
  jumpAdjustmentRange: { min: number; max: number }
  /** Docked at a station: a coast holds the berth, only a burn casts off. */
  moored: boolean
  /** Whether each move can be taken from the loadout as planned (see {@link MoveReadiness}). */
  rotateReady: MoveReadiness
  burnReady: Record<BurnIntensity, MoveReadiness>
  jumpReady: MoveReadiness
  /** Whether a fold can be taken: a working drive, unused this turn, and its fuel. */
  foldReady: MoveReadiness
  /** The sectors a fold from where the move starts may land on (`plan/preview.foldTargets`). */
  foldTargets: Position[]
  /** Whether a wormhole crossing can be taken: a wormhole open, the move starting on a mouth facing prograde, its fuel. */
  crossReady: MoveReadiness
  /** Where a crossing from where the move starts comes out, or null (`plan/preview.crossTarget`). */
  crossTarget: Position | null
  /** The hazard in force where the plan ends: what it puts on the track or takes off the hull. */
  hazard: HazardPreview | null
  scoopGain: number
  /** Heat at the check: the track as it stands plus every point of energy the plan puts on a tile. */
  projectedHeat: number
  /** Fuel left when the plan is done, scoop gain included. */
  projectedFuel: number
  issues: string[]
  /** The engine's warnings on each step, by step id (`PlanPreview.warnings`). */
  warnings: Record<string, string[]>
  actions: PlayerAction[]
  picking: Picking
  /** Weapon whose range is drawn on the board. */
  focusWeaponId: SubsystemId | null
  targets: Target[]
  targetsInRange: (step: PlanStep) => Target[]
  /**
   * Targets this step may legally fire at but would not connect with: a
   * missile is launched at anyone in the well and only its own flight decides
   * whether it catches them, so a launch at a ship half an orbit ahead is a
   * legal way to throw one away.
   */
  targetsOutOfReach: (step: PlanStep) => Target[]
  /**
   * A shot after the move that reaches nobody from there but would from
   * where the move starts (a coast on a fast ring carries the ship out of
   * range): the sequence offers to fire it before the move instead.
   */
  reachesBeforeMove: (step: PlanStep) => boolean
  fireBeforeMove: (id: string) => void
  /**
   * Power a shield, rack or sensor at a level (0 is off): the Systems step's
   * segments. A tile a step fires or scans with ignores it, because the step
   * already leaves its energy there.
   */
  setEnergyTo: (subsystemId: SubsystemId, value: number) => void
  setMove: (move: MoveChoice) => void
  /**
   * Set the move and the facing it needs: a rotation goes in before the move
   * when the ship points the wrong way, and comes out when it does not.
   */
  applyMove: (move: MoveChoice, facing: Facing | null) => void
  toggleRotate: () => void
  addFire: (subsystemId: SubsystemId) => void
  addScan: () => void
  updateStep: (id: string, patch: Partial<FireStep> & Partial<ScanStep>) => void
  removeStep: (id: string) => void
  reorderStep: (id: string, direction: -1 | 1) => void
  setPicking: (picking: Picking) => void
  /** A lit sector was clicked while picking a fold: the fold lands there. */
  pickFold: (position: Position) => void
  /** A slot on an opponent's loadout was clicked while picking. */
  pickSlot: (targetId: string, slotId: SubsystemId) => void
  /** An opponent's ship or loadout was clicked: aim the step being edited at them. */
  pickTarget: (targetId: string) => void
  setFocusWeapon: (subsystemId: SubsystemId | null) => void
  reset: () => void
  /**
   * A broken tile to fix at the heat check. It only lands if the turn makes no
   * heat at all, so the picker is only offered while that is still true.
   */
  repairChoice: SubsystemId | null
  setRepairChoice: (id: SubsystemId | null) => void
  /** Tiles that could be named this turn: broken, and the ship can still end cold. */
  repairable: SubsystemId[]
  /**
   * The sales on offer when the planned turn arrives at a station (not a berth
   * already held), as the engine reads them with the fuel the plan leaves
   * aboard; also offered, empty, at a station that has bought from this
   * player already. Null when there is nothing to say.
   */
  dockOffer: (SaleOffer & { planetId: string }) | null
  /**
   * The sale the visit will make: the option's `sale` picked, if on offer,
   * `SELL_NOTHING`, or the engine's default; null when there is none.
   */
  dockSale: string | null
  setDockSale: (sale: string | null) => void
  /**
   * The items a free Piracy card could take from a ship in the sector where
   * the turn starts or where the move ends (the engine's `seizableItems`),
   * and how many cards are free; null when there is nothing to take.
   */
  seizeOffer: { items: SeizeOption[]; cards: number } | null
  /** The items the plan's seize steps take, by `seizeKey`: a "you may", so none until picked. */
  seizeChoices: string[]
  /**
   * Add a seize step for the item, or take it out: first in the sequence when
   * its ship shares the start's sector, right after the move otherwise.
   */
  toggleSeize: (item: SeizeOption) => void
  /**
   * A survey the plan could take: on Black Hole Ring 1 where the turn starts
   * or where the move ends, with a Survey card wanting data; null otherwise.
   */
  surveyOffer: SurveyOption | null
  /** Add the survey step (first, or right after the move), or take it out. */
  toggleSurvey: () => void
  /**
   * The wrecks a Salvage card could take a black box from, on the sector
   * where the turn starts or where the move ends, and the ships a shot of the
   * plan could leave a wreck from in the sector the ship is in after it
   * (`kills`); null when there are none.
   */
  salvageOffer: { wrecks: SalvageOption[]; kills: KillSalvageOption[] } | null
  /** The key (`salvageOptionKey`) of the offer the plan's salvage step was made from: one a turn. */
  salvageChoice: string | null
  toggleSalvage: (option: SalvageOption | KillSalvageOption) => void
  /**
   * The carriers an Escort marker could go on from the ring where the turn
   * starts or where the move ends (the engine's `escortCandidates`), and how
   * many markers are in hand; null when there is nobody.
   */
  markOffer: { carriers: MarkOption[]; markers: number } | null
  /** The carriers the plan's mark steps name: a "you may", so none until picked. */
  markChoices: string[]
  toggleMark: (option: MarkOption) => void
}

const PlanContext = createContext<PlanContextValue | undefined>(undefined)

let stepCounter = 0
const stepId = () => `step-${++stepCounter}`

const bySlotOrder = (a: SlotView, b: SlotView) =>
  a.group === b.group ? a.index - b.index : a.group === 'forward' ? -1 : 1

/**
 * A turn opens on a plain coast: nothing holds cubes between turns, so the
 * scoop is a chip you tick on the turns you want it.
 */
function defaultSteps(): PlanStep[] {
  return [{ id: stepId(), kind: 'move', move: { kind: 'coast', scoop: false } }]
}
const defaultMove = () => defaultSteps()[0] as MoveStep

export function PlanProvider({ children }: { children: ReactNode }) {
  const { view } = useGame()
  const me = view.me
  if (!me) throw new Error('PlanProvider needs a seated player')
  return <SeatedPlanProvider me={me}>{children}</SeatedPlanProvider>
}

function SeatedPlanProvider({ me, children }: { me: Player; children: ReactNode }) {
  const { view, readOnly, isAnimating } = useGame()
  // Nothing is powered until the plan powers it: last turn's energy is cleared
  // when this turn executes, so it is never the starting point.
  const [powers, setPowers] = useState<Record<SubsystemId, number>>({})
  const [steps, setSteps] = useState<PlanStep[]>(() => defaultSteps())
  const [picking, setPicking] = useState<Picking>(null)
  const [focusWeaponId, setFocusWeaponId] = useState<SubsystemId | null>(null)
  const [repairChoice, setRepairChoiceState] = useState<SubsystemId | null>(null)
  const [dockChoice, setDockChoice] = useState<string | null>(null)

  const isMyTurn = !readOnly && view.activePlayerId === me.id && view.phase === 'active'
  const disabled = !isMyTurn || isAnimating

  const reset = useCallback(() => {
    setPowers({})
    setSteps(defaultSteps())
    setPicking(null)
    setFocusWeaponId(null)
    setDockChoice(null)
  }, [])

  // A new turn (or a fresh state after our own turn) starts a fresh plan.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new turn clears the plan
    reset()
    // Keying on the turn and the active seat is what actually means "new turn".
  }, [view.turn, view.activePlayerId, readOnly, reset])

  const {
    preview,
    moveStep,
    projectedHeat,
    criticalFrom,
    usedBy,
    targetsInRange,
    targetsOutOfReach,
    reachesBeforeMove,
    jumpOptions,
    moored,
    jumpAdjustmentRange,
    adjustmentRange,
    rotateReady,
    burnReady,
    jumpReady,
    foldReady,
    foldTargets,
    crossReady,
    crossTarget,
    scoopGain,
    dockSale,
    seizeChoices,
    salvageChoice,
    markChoices,
    actions,
  } = usePlanReadout(view, me, { steps, powers, repairChoice, dockChoice }, defaultMove)
  const { used, loadout: pendingSubsystems, stepStart, finalPosition, moveFrom, targets } = preview
  const { dockOffer, seizeOffer, surveyOffer, salvageOffer, markOffer, repairable } = preview
  // A pick the plan no longer offers is dropped rather than refused, so editing
  // the move never leaves an illegal action on the sheet.
  useEffect(() => {
    if (dockChoice === null) return
    const offered =
      dockChoice === SELL_NOTHING
        ? (dockOffer?.options.length ?? 0) > 0
        : dockOffer?.options.some(o => o.sale === dockChoice)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a pick the plan no longer offers is dropped for good
    if (!offered) setDockChoice(null)
  }, [dockChoice, dockOffer])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a repair the plan no longer offers is dropped for good
    if (repairChoice !== null && !repairable.includes(repairChoice)) setRepairChoiceState(null)
  }, [repairChoice, repairable])

  // Picking a fold's sector only lasts while the move is a fold.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- another move ends the pick
    if (picking?.kind === 'fold' && moveStep.move.kind !== 'fold') setPicking(null)
  }, [picking, moveStep])

  const toggleSeize = useCallback(
    (item: SeizeOption) => {
      const key = seizeKey(item)
      setSteps(prev => {
        if (prev.some(s => s.kind === 'seize' && seizeKey(s) === key))
          return prev.filter(s => !(s.kind === 'seize' && seizeKey(s) === key))
        // One item per free Piracy card: at the cap, a new pick is refused.
        if (prev.filter(s => s.kind === 'seize').length >= (seizeOffer?.cards ?? 0)) return prev
        const step: PlanStep = {
          id: stepId(),
          kind: 'seize',
          victimId: item.victimId,
          cargoId: item.cargoId,
        }
        const next = [...prev]
        next.splice(placementIndex(prev, item), 0, step)
        return next
      })
    },
    [seizeOffer]
  )
  const toggleSurvey = useCallback(() => {
    setSteps(prev => {
      if (prev.some(s => s.kind === 'survey')) return prev.filter(s => s.kind !== 'survey')
      if (!surveyOffer) return prev
      const next = [...prev]
      next.splice(placementIndex(prev, surveyOffer), 0, { id: stepId(), kind: 'survey' })
      return next
    })
  }, [surveyOffer])
  const toggleSalvage = useCallback((option: SalvageOption | KillSalvageOption) => {
    const key = salvageOptionKey(option)
    setSteps(prev => {
      const mine = (s: PlanStep) => s.kind === 'salvage' && salvageStepKey(s) === key
      if (prev.some(mine)) return prev.filter(s => !mine(s))
      // One wreck a turn: while one is picked, another is refused.
      if (prev.some(s => s.kind === 'salvage')) return prev
      const next = [...prev]
      // A wreck is taken where the ship meets it; a kill's, right after the shot.
      if ('victimId' in option)
        next.splice(option.index, 0, {
          id: stepId(),
          kind: 'salvage',
          wreckId: null,
          victimId: option.victimId,
        })
      else
        next.splice(placementIndex(prev, option), 0, {
          id: stepId(),
          kind: 'salvage',
          wreckId: option.id,
          victimId: null,
        })
      return next
    })
  }, [])
  const toggleMark = useCallback(
    (option: MarkOption) => {
      setSteps(prev => {
        const mine = (s: PlanStep) => s.kind === 'mark' && s.carrierId === option.carrierId
        if (prev.some(mine)) return prev.filter(s => !mine(s))
        // One marker per ship and one ship per marker: at the cap, a new pick is refused.
        if (prev.filter(s => s.kind === 'mark').length >= (markOffer?.markers ?? 0)) return prev
        const next = [...prev]
        next.splice(placementIndex(prev, option), 0, {
          id: stepId(),
          kind: 'mark',
          carrierId: option.carrierId,
        })
        return next
      })
    },
    [markOffer]
  )
  const setRepairChoice = useCallback((id: SubsystemId | null) => setRepairChoiceState(id), [])

  // --- mutators ------------------------------------------------------------

  const setEnergyTo = useCallback(
    (subsystemId: SubsystemId, value: number) => {
      const sub = powerableTile(me, used, subsystemId)
      if (!sub) return
      const config = getSubsystemConfig(sub.type)
      const wanted = value < config.minEnergy ? 0 : Math.min(config.maxEnergy, Math.floor(value))
      setPowers(prev => ({ ...prev, [subsystemId]: wanted }))
    },
    [me, used]
  )

  /** A tile a step starts using stops being a power choice: the step leaves its energy on it. */
  const dropPower = useCallback((subsystemId: SubsystemId | undefined) => {
    if (!subsystemId) return
    setPowers(prev => {
      if (!(subsystemId in prev)) return prev
      const next = { ...prev }
      delete next[subsystemId]
      return next
    })
  }, [])

  const setMove = useCallback((move: MoveChoice) => {
    setSteps(prev => prev.map(s => (s.kind === 'move' ? { ...s, move } : s)))
  }, [])

  const applyMove = useCallback(
    (move: MoveChoice, facing: Facing | null) => {
      const rotate = facing !== null && facing !== me.ship.facing
      setSteps(prev =>
        withRotation(prev, rotate, stepId).map(s => (s.kind === 'move' ? { ...s, move } : s))
      )
    },
    [me.ship.facing]
  )

  const toggleRotate = useCallback(() => {
    setSteps(prev => withRotation(prev, !prev.some(s => s.kind === 'rotate'), stepId))
  }, [])

  const addFire = useCallback(
    (subsystemId: SubsystemId) => {
      setSteps(prev => {
        if (prev.some(s => s.kind === 'fire' && s.subsystemId === subsystemId)) return prev
        const shot: PlanStep = {
          id: stepId(),
          kind: 'fire',
          subsystemId,
          targetId: targets.length === 1 ? targets[0].id : null,
          criticalTarget: 'engines',
          compensateRecoil: false,
          count: 1,
        }
        const next = [...prev]
        next.splice(shotIndex(view, me, prev, shot, pendingSubsystems), 0, shot)
        return next
      })
      setFocusWeaponId(subsystemId)
      // A rack that fires is up anyway: the shot is its one thing this turn.
      dropPower(subsystemId)
    },
    [targets, dropPower, view, me, pendingSubsystems]
  )

  const fireBeforeMove = useCallback((id: string) => {
    setSteps(prev => {
      const step = prev.find(s => s.id === id)
      const rest = prev.filter(s => s.id !== id)
      const moveIndex = rest.findIndex(s => s.kind === 'move')
      if (!step || moveIndex < 0) return prev
      rest.splice(moveIndex, 0, step)
      return rest
    })
  }, [])

  const addScan = useCallback(() => {
    setSteps(prev =>
      prev.some(s => s.kind === 'scan')
        ? prev
        : [...prev, { id: stepId(), kind: 'scan', targetId: null, peekSlot: null }]
    )
    // A sensor that scans widens the range anyway, for every shot after the scan.
    dropPower(me.ship.subsystems.find(s => s.type === 'sensor_array' && !s.isBroken)?.id)
  }, [dropPower, me.ship.subsystems])

  /**
   * Which tile a scan should look at by default: the first face-down one, in
   * loadout order. If every tile is already known to you, any slot will do. The
   * engine peeks the first face-down slot it can find and tells you which.
   */
  const defaultPeekSlot = useCallback(
    (targetId: string | null): SubsystemId | null => {
      if (!targetId) return null
      const target = view.players.find(p => p.id === targetId)
      if (!target) return null
      const slots = [...target.slots].sort(bySlotOrder)
      return slots.find(slot => slot.type === null)?.id ?? slots[0]?.id ?? null
    },
    [view.players]
  )

  const updateStep = useCallback(
    (id: string, patch: Partial<FireStep> & Partial<ScanStep>) => {
      setSteps(prev =>
        prev.map(s => {
          if (s.id !== id) return s
          const next = { ...s, ...patch } as PlanStep
          // Aiming a scan at someone else invalidates the slot picked on the old loadout.
          if (
            next.kind === 'scan' &&
            s.kind === 'scan' &&
            patch.targetId !== undefined &&
            patch.targetId !== s.targetId
          ) {
            next.peekSlot = patch.peekSlot ?? defaultPeekSlot(next.targetId)
          }
          return next
        })
      )
    },
    [defaultPeekSlot]
  )

  const removeStep = useCallback((id: string) => {
    setSteps(prev => prev.filter(s => s.id !== id || s.kind === 'move'))
    setPicking(p => (p && 'stepId' in p && p.stepId === id ? null : p))
  }, [])

  const reorderStep = useCallback((id: string, direction: -1 | 1) => {
    setSteps(prev => {
      const index = prev.findIndex(s => s.id === id)
      const target = index + direction
      if (index < 0 || target < 0 || target >= prev.length) return prev
      const next = [...prev]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }, [])

  const pickSlot = useCallback(
    (targetId: string, slotId: SubsystemId) => {
      if (!picking || picking.kind === 'destination' || picking.kind === 'fold') return
      if (picking.kind === 'crit') updateStep(picking.stepId, { targetId, criticalTarget: slotId })
      else updateStep(picking.stepId, { targetId, peekSlot: slotId })
      setPicking(null)
    },
    [picking, updateStep]
  )

  const pickFold = useCallback(
    (position: Position) => {
      if (picking?.kind !== 'fold') return
      if (!foldTargets.some(t => samePosition(t, position))) return
      setMove({ kind: 'fold', to: position })
      setPicking(null)
    },
    [picking, foldTargets, setMove]
  )

  const pickTarget = useCallback(
    (targetId: string) => {
      setSteps(prev => {
        const editing =
          picking && 'stepId' in picking ? prev.find(s => s.id === picking.stepId) : undefined
        const step =
          editing ??
          [...prev]
            .reverse()
            .find(s => (s.kind === 'fire' || s.kind === 'scan') && s.targetId === null) ??
          [...prev].reverse().find(s => s.kind === 'fire' || s.kind === 'scan')
        if (!step) return prev
        return prev.map(s => {
          if (s.id !== step.id) return s
          if (s.kind === 'scan') {
            return {
              ...s,
              targetId,
              peekSlot: s.targetId === targetId ? s.peekSlot : defaultPeekSlot(targetId),
            }
          }
          return { ...s, targetId } as PlanStep
        })
      })
    },
    [picking, defaultPeekSlot]
  )

  const value = useMemo<PlanContextValue>(
    () => ({
      me,
      isMyTurn,
      disabled,
      steps,
      moveStep,
      powers: preview.powers,
      usedBy,
      pendingSubsystems,
      criticalFrom,
      stepStart,
      finalPosition,
      moveFrom,
      jumpOptions,
      adjustmentRange,
      jumpAdjustmentRange,
      moored,
      rotateReady,
      burnReady,
      jumpReady,
      foldReady,
      foldTargets,
      crossReady,
      crossTarget,
      hazard: preview.hazard,
      scoopGain,
      projectedHeat,
      projectedFuel: preview.projectedFuel,
      issues: preview.issues,
      warnings: preview.warnings,
      actions,
      picking,
      focusWeaponId:
        focusWeaponId ??
        [...steps].reverse().find((s): s is FireStep => s.kind === 'fire')?.subsystemId ??
        null,
      targets,
      targetsInRange,
      targetsOutOfReach,
      reachesBeforeMove,
      fireBeforeMove,
      setEnergyTo,
      setMove,
      applyMove,
      toggleRotate,
      addFire,
      addScan,
      updateStep,
      removeStep,
      reorderStep,
      setPicking,
      pickSlot,
      pickFold,
      pickTarget,
      setFocusWeapon: setFocusWeaponId,
      reset,
      repairChoice,
      setRepairChoice,
      repairable,
      dockOffer,
      dockSale,
      setDockSale: setDockChoice,
      seizeOffer,
      seizeChoices,
      toggleSeize,
      surveyOffer,
      toggleSurvey,
      salvageOffer,
      salvageChoice,
      toggleSalvage,
      markOffer,
      markChoices,
      toggleMark,
    }),
    [
      me,
      isMyTurn,
      disabled,
      steps,
      moveStep,
      preview,
      usedBy,
      pendingSubsystems,
      criticalFrom,
      stepStart,
      finalPosition,
      moveFrom,
      jumpOptions,
      adjustmentRange,
      jumpAdjustmentRange,
      moored,
      rotateReady,
      burnReady,
      jumpReady,
      foldReady,
      foldTargets,
      crossReady,
      crossTarget,
      scoopGain,
      projectedHeat,
      actions,
      picking,
      focusWeaponId,
      targets,
      targetsInRange,
      targetsOutOfReach,
      reachesBeforeMove,
      fireBeforeMove,
      setEnergyTo,
      setMove,
      applyMove,
      toggleRotate,
      addFire,
      addScan,
      updateStep,
      removeStep,
      reorderStep,
      pickSlot,
      pickFold,
      pickTarget,
      reset,
      repairChoice,
      setRepairChoice,
      repairable,
      dockOffer,
      dockSale,
      seizeOffer,
      seizeChoices,
      toggleSeize,
      surveyOffer,
      toggleSurvey,
      salvageOffer,
      salvageChoice,
      toggleSalvage,
      markOffer,
      markChoices,
      toggleMark,
    ]
  )

  return <PlanContext.Provider value={value}>{children}</PlanContext.Provider>
}

export function usePlan(): PlanContextValue {
  const context = useContext(PlanContext)
  if (!context) throw new Error('usePlan must be used within a PlanProvider')
  return context
}

/** For components that also render outside a planning turn (replay, opponents' turns). */
export function usePlanOptional(): PlanContextValue | null {
  return useContext(PlanContext) ?? null
}
