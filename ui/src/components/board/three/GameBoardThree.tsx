/**
 * The 3D board.
 *
 * Same model as the SVG board, same marks, same meanings, drawn in WebGL so
 * the black hole is a well you can see into and a ship is a hull with a nose.
 * It renders a `BoardModel` and nothing else: every coordinate comes from
 * `geometry.ts` through `world.ts`, every rule answer is already in the model.
 *
 * Nothing in the scene re-renders per frame. The camera, the drifting ring
 * dashes, the lane flow and the sliding tokens all live in `useFrame` and in
 * refs; React only hears about a hover or a preset change.
 */
import { Suspense, useEffect, useMemo } from 'react'
import { Box, IconButton, Tooltip } from '@mui/material'
import AddIcon from '@mui/icons-material/Add'
import RemoveIcon from '@mui/icons-material/Remove'
import CenterFocusStrongIcon from '@mui/icons-material/CenterFocusStrong'
import ViewInArIcon from '@mui/icons-material/ViewInAr'
import VerticalAlignTopIcon from '@mui/icons-material/VerticalAlignTop'
import MyLocationIcon from '@mui/icons-material/MyLocation'
import MovieIcon from '@mui/icons-material/Movie'
import { Canvas } from '@react-three/fiber'
import type { GravityWellId } from '@dangerous-inclinations/engine'
import { TABLE } from '../../../design/tokens'
import { useAnimationControls } from '../../../context/AnimationContext'
import type { BoardModel } from '../model'
import { CameraRig, CameraRigProvider } from './CameraRig'
import { CAMERA_PRESETS, useCameraRig, type CameraPreset } from './cameraRigContext'
import { SceneClock } from './clock'
import { FrameStats } from './FrameStats'
import { Environment } from './scene/Environment'
import { disposeBoardSurfaces } from './surfaces'
import { Effects } from './scene/Effects'
import { Lanes } from './scene/Lanes'
import { Markers } from './scene/Markers'
import { Missiles } from './scene/Missiles'
import { Overlays } from './scene/Overlays'
import { Events } from './scene/Events'
import { Ships } from './scene/Ships'
import { Wells } from './scene/Wells'
import { Wrecks } from './scene/Wrecks'
import { CAMERA_FAR, CAMERA_NEAR } from './world'
import { BOARD_TEXT } from '../../../text/board'

const PRESET_LABEL: Record<CameraPreset, string> = BOARD_TEXT.controls.preset

/** The presets that get a button. 'table' is Recentre's job; see the column below. */
const BUTTON_PRESETS: readonly CameraPreset[] = ['top', 'follow', 'auto']

const PRESET_ICON: Record<CameraPreset, React.ReactNode> = {
  table: <ViewInArIcon fontSize="small" />,
  top: <VerticalAlignTopIcon fontSize="small" />,
  follow: <MyLocationIcon fontSize="small" />,
  auto: <MovieIcon fontSize="small" />,
}

/** Auto is remembered, the way the board mode is: it is how this player likes to watch. */
const AUTO_KEY = 'di.cameraAuto'

function storedAuto(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) === '1'
  } catch {
    return false
  }
}

function storeAuto(on: boolean) {
  try {
    localStorage.setItem(AUTO_KEY, on ? '1' : '0')
  } catch {
    /* it just is not remembered */
  }
}

/**
 * The composer is off by default, and the reason is the picture rather than
 * the cost. Bloom blurs the accretion disc across the event horizon, turning
 * the blackest thing on the table into a grey smudge, and it lifts the black
 * of the plates that every sector number is printed on. It is also the one
 * expensive thing in the scene: 103 ms a frame against 61 at 1440x900 under
 * SwiftShader, where the whole cheap path saves only three.
 *
 * `?fx=on` turns it on (tuned so that is defensible) and the scene's own
 * adaptive ladder in `Environment.tsx` will drop it again on a machine that
 * cannot afford it. `?quality=high|low` pins that ladder for a screenshot.
 */
const POSTPROCESSING_DEFAULT = false

/**
 * Dev flags, read once from the query string: `?preset=` frames a preset for a
 * screenshot, `?fx=on|off` requests the composer, `?stats=1` logs frame times.
 * `?quality=high|low` is read by the scene itself, not here.
 */
function readFlags() {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
  const asked = params.get('preset')
  const preset = CAMERA_PRESETS.includes(asked as CameraPreset)
    ? (asked as CameraPreset)
    : storedAuto()
      ? 'auto'
      : 'table'
  const fx = params.get('fx')
  return {
    preset,
    postprocessing: fx === null ? POSTPROCESSING_DEFAULT : fx === 'on' || fx === '1',
    stats: params.get('stats') === '1',
  }
}

export default function GameBoardThree({ model }: { model: BoardModel }) {
  const flags = useMemo(() => readFlags(), [])
  // The printed board's buffers are built once and shared; hand them back to
  // the GPU when the 3D board goes away.
  useEffect(() => disposeBoardSurfaces, [])
  return (
    <CameraRigProvider initialPreset={flags.preset}>
      <Board model={model} postprocessing={flags.postprocessing} stats={flags.stats} />
    </CameraRigProvider>
  )
}

function Board({
  model,
  postprocessing,
  stats,
}: {
  model: BoardModel
  postprocessing: boolean
  stats: boolean
}) {
  const rig = useCameraRig()
  const followWellId = model.ships.find(ship => ship.isMe)?.position.wellId

  /*
   * Auto slows the turn down and cues its shots; every other preset leaves the
   * animator at the pace turns are written at.
   */
  const { setCinematic } = useAnimationControls()
  const auto = rig.preset === 'auto'
  useEffect(() => {
    setCinematic(auto)
    storeAuto(auto)
    return () => setCinematic(false)
  }, [auto, setCinematic])

  /** The wells a fold being picked may land in: the camera pulls back to hold them all. */
  const pickWells = useMemo(
    () => [...new Set((model.foldPick?.positions ?? []).map(p => p.wellId))].sort(),
    [model.foldPick]
  )

  /** What you need in view to play: your ship's well, every well your plan reaches, and a fold's. */
  const actWells = useMemo(() => {
    const wells = new Set<GravityWellId>(pickWells)
    if (followWellId) wells.add(followWellId)
    for (const leg of model.plannedLegs) for (const point of leg.points) wells.add(point.wellId)
    return [...wells].sort()
  }, [followWellId, model.plannedLegs, pickWells])

  /**
   * A ping asks "where are they?", and on this board the honest answer is to
   * point the camera at them: the rings the flat board draws are no help if
   * the ship is in a well that is off screen or behind the black hole. Keyed
   * on the ping's id, so asking twice answers twice.
   */
  const pingId = model.ping?.id
  const pingWellId = model.ping?.position.wellId
  useEffect(() => {
    if (pingId && pingWellId) rig.flyTo(pingWellId as GravityWellId)
    // The ping's id is what makes this a new answer; the rig never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pingId])

  // Dev only: the harness and the headless screenshot runs drive the camera
  // through this, because the rig lives inside the canvas.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as { __boardRig?: typeof rig }).__boardRig = rig
  }, [rig])

  return (
    <Box sx={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <Canvas
        dpr={[1, 1.5]}
        camera={{ fov: 45, near: CAMERA_NEAR, far: CAMERA_FAR, position: [0, 1600, 1400] }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        style={{ position: 'absolute', inset: 0, touchAction: 'none' }}
      >
        <color attach="background" args={[TABLE.felt]} />
        <SceneClock />
        <Suspense fallback={null}>
          <Environment postprocessing={postprocessing} />
          <Wells onFocusWell={rig.flyTo} />
          <Lanes activeLaneIds={model.activeLaneIds} />
          <Markers stations={model.stations} homes={model.homes} />
          <Wrecks wrecks={model.wrecks} />
          <Events events={model.events} />
          <Overlays model={model} />
          <Missiles missiles={model.missiles} previews={model.missilePreviews} />
          <Ships
            ships={model.ships}
            selectableIds={model.selectableIds}
            onPickTarget={model.onPickTarget}
          />
          <Effects effects={model.effects} pointOf={model.pointOf} />
        </Suspense>
        <CameraRig
          rig={rig}
          followWellId={followWellId}
          pickWells={pickWells}
          director={{
            shot: model.shot,
            animating: model.animating,
            actWells,
            missiles: model.missiles,
            myTurn: model.ships.some(ship => ship.isMe && ship.isActive),
          }}
        />
        {/* The label is the request: the scene's adaptive ladder may have since
            dropped the composer, so this says "asked for", not "running". */}
        {stats && <FrameStats label={postprocessing ? 'composer asked' : 'no composer'} />}
      </Canvas>

      <Box
        sx={{
          position: 'absolute',
          right: 8,
          top: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 0.5,
        }}
      >
        <BoardButton title={BOARD_TEXT.controls.zoomIn} onClick={() => rig.zoomBy(1.25)}>
          <AddIcon fontSize="small" />
        </BoardButton>
        <BoardButton title={BOARD_TEXT.controls.zoomOut} onClick={() => rig.zoomBy(1 / 1.25)}>
          <RemoveIcon fontSize="small" />
        </BoardButton>
        <BoardButton title={BOARD_TEXT.controls.recentre} onClick={rig.reset}>
          <CenterFocusStrongIcon fontSize="small" />
        </BoardButton>
        <Box sx={{ height: 6 }} />
        {/*
          The three-quarter view has no button of its own: it is where the board
          starts and where Recentre puts it back, so a preset for it would be the
          same control twice. Only the two viewpoints that are somewhere else get
          one.
        */}
        {BUTTON_PRESETS.map(preset => (
          <BoardButton
            key={preset}
            title={PRESET_LABEL[preset]}
            selected={rig.preset === preset}
            onClick={() => rig.setPreset(preset)}
          >
            {PRESET_ICON[preset]}
          </BoardButton>
        ))}
      </Box>
    </Box>
  )
}

function BoardButton({
  title,
  onClick,
  selected,
  children,
}: {
  title: string
  onClick: () => void
  selected?: boolean
  children: React.ReactNode
}) {
  return (
    <Tooltip title={title} placement="left">
      <IconButton
        size="small"
        onClick={onClick}
        sx={{
          bgcolor: TABLE.plate,
          color: selected ? TABLE.accent : TABLE.inkSoft,
          borderRadius: 0,
          border: `1px solid ${selected ? TABLE.accent : TABLE.plateEdge}`,
          '&:hover': { color: TABLE.accent, borderColor: TABLE.accent },
        }}
      >
        {children}
      </IconButton>
    </Tooltip>
  )
}
