/**
 * SteadyTraceHandCursor — a real-looking 3D right hand in place of InteractionKit's ring cursor.
 *
 * Same build and skin as the demo pen's drawing hand. It follows whichever interactor is pointing (the mouse
 * in Preview, the hand ray on Specs) and reaches in from the viewer's lower right, like their own arm: back of
 * the hand toward them, thumb up on the left, fingers relaxed in an open "about to grab" curve. Selecting
 * (click / pinch) closes the fingers into a fist — a grab — held for a moment so even a quick click shows.
 *
 * Exception: over the paper the demo pen's own hand takes over (it is the "patient's" hand), so this one
 * hides there and the IK cursor stays hidden too.
 *
 * Pure visual: never consumes input and never touches the session.
 */
import {CursorControllerProvider} from "InteractionKit.lspkg/Providers/CursorControllerProvider/CursorControllerProvider"
import {InteractorCursor} from "InteractionKit.lspkg/Components/Interaction/InteractorCursor/InteractorCursor"
import {InteractorTriggerType} from "InteractionKit.lspkg/Core/Interactor/Interactor"
import WorldCameraFinderProvider from "InteractionKit.lspkg/Providers/CameraProvider/WorldCameraFinderProvider"
import {SteadyTraceDemoPen} from "./SteadyTraceDemoPen"

/** Hand scale per cm of distance from the eye: at 60 cm the hand is ~35% life size (about a 5-degree hand), so it stays readable
 * without covering the button it is reaching for. */
const SCALE_PER_CM = 0.0068
const MIN_SCALE = 0.2
/** Fingertips stop this far in front of the surface they point at (world cm). */
const TOWARD_EYE_CM = 1.0
/** Pointing at nothing: the hand floats this far along the ray. */
const FREE_SPACE_CM = 55
/** The arm comes from the viewer's lower right, as a fraction of the distance to the point: enough of an
 * angle that the hand is seen from the side (readable), not end-on down the forearm. */
const SHOULDER_RIGHT_PER_CM = 0.5
const SHOULDER_DOWN_PER_CM = 0.55
/** Hand roll: the back of the hand faces mostly up, tipped toward the viewer and a little outward —
 * how you see your own right hand reaching forward: knuckles on top, thumb on the left. */
const BACK_RIGHT = 0.35
const BACK_UP = 1.0
const BACK_TOWARD_EYE = 0.5
/** Grab animation. */
const CLOSE_S = 0.12
const OPEN_S = 0.2
const MIN_GRAB_S = 0.25
/** Pre-built curl steps from open (0) to fist (1). */
const CURL_STEPS = 7
const SKIN_ALPHA = 0.95
const RENDER_ORDER = 30000

type Cm3 = [number, number, number]

@component
export class SteadyTraceHandCursor extends BaseScriptComponent {
  @input
  @hint("Skin material (same as the demo pen's hand, e.g. DemoSkinMat)")
  skinMaterial: Material

  @input
  @allowUndefined
  @hint("Demo pen: while its hand is over the paper, this cursor hides")
  demoPen: SteadyTraceDemoPen

  private camera = WorldCameraFinderProvider.getInstance()
  private root: SceneObject | null = null
  private rmv: RenderMeshVisual | null = null
  private meshes: (RenderMesh | null)[] = []
  private shownStep = -1
  private curl = 0
  private grabUntil = -1
  private wasTriggering = false
  private suppressed = new Map<InteractorCursor, {release: () => void}>()
  private _visible = false
  private _grabbing = false

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.build())
    this.createEvent("LateUpdateEvent").bind(() => this.tick())
    this.createEvent("OnDestroyEvent").bind(() => {
      this.suppressed.forEach((s) => s.release())
      this.suppressed.clear()
    })
  }

  // LEAF / debugging
  get isVisible(): boolean {
    return this._visible
  }
  /** True while the hand is closed (or closing) into a grab. */
  get isGrabbing(): boolean {
    return this._grabbing
  }
  /** Kept for older tests: selecting used to show a pinch. */
  get isPinching(): boolean {
    return this._grabbing
  }
  /** Test hook: keep the hand open even while selecting (to look at the open pose in Preview). */
  debugKeepOpen = false
  get curlAmount(): number {
    return this.curl
  }

  private build(): void {
    if (!this.skinMaterial) {
      print("[SteadyTrace] hand cursor: skin material not wired, keeping the default cursor")
      return
    }
    for (let k = 0; k < CURL_STEPS; k++) this.meshes.push(handMesh(k / (CURL_STEPS - 1)))
    const root = global.scene.createSceneObject("HandCursor3D")
    const rmv = root.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    const mat = this.skinMaterial.clone()
    const c = mat.mainPass.baseColor
    if (c) mat.mainPass.baseColor = new vec4(c.x, c.y, c.z, SKIN_ALPHA)
    rmv.mainMaterial = mat
    rmv.mesh = this.meshes[0]
    rmv.setRenderOrder(RENDER_ORDER)
    root.enabled = false
    this.root = root
    this.rmv = rmv
    this.shownStep = 0
  }

  private tick(): void {
    const root = this.root
    if (!root || isNull(root)) return
    const cursor = this.activeCursor()
    const penOver = !!this.demoPen && !isNull(this.demoPen) && this.demoPen.penVisible
    const camT = this.camera.getTransform()
    const eye = camT.getWorldPosition()
    const camRot = camT.getWorldRotation()
    const ahead = camRot.multiplyVec3(vec3.back()) // a camera looks down its -Z
    let pos = cursor ? this.cursorWorldPos(cursor) : null
    // An idle interactor can report a stale ray from behind the eye: only reach for points in view.
    if (pos && pos.sub(eye).dot(ahead) < 5) pos = null
    const show = !!cursor && !!pos && !penOver
    this.hideIkCursors()
    root.enabled = show
    this._visible = show
    if (!show || !cursor || !pos) {
      this.wasTriggering = false
      this._grabbing = false
      this.curl = 0
      this.setCurl(0)
      return
    }

    // Grab: close fast on select, stay closed at least MIN_GRAB_S, then relax open.
    const now = getTime()
    const triggering = cursor.interactor!.currentTrigger !== InteractorTriggerType.None
    if (triggering && !this.wasTriggering) this.grabUntil = now + MIN_GRAB_S
    this.wasTriggering = triggering
    const grab = (triggering || now < this.grabUntil) && !this.debugKeepOpen
    this._grabbing = grab
    const dt = Math.max(0, Math.min(0.1, getDeltaTime()))
    this.curl = grab ? Math.min(1, this.curl + dt / CLOSE_S) : Math.max(0, this.curl - dt / OPEN_S)
    this.setCurl(this.curl)

    // Pose: the arm reaches from the viewer's lower right toward the point, back of the hand toward them.
    const right = camRot.multiplyVec3(vec3.right())
    const up = camRot.multiplyVec3(vec3.up())
    const toEye = eye.sub(pos)
    const dist = Math.max(toEye.length, 1)
    const shoulder = eye
      .add(right.uniformScale(SHOULDER_RIGHT_PER_CM * dist))
      .sub(up.uniformScale(SHOULDER_DOWN_PER_CM * dist))
    let reach = pos.sub(shoulder)
    if (reach.length < 1e-3) reach = ahead
    reach = reach.normalize()
    let backOfHand = right.uniformScale(BACK_RIGHT).add(up.uniformScale(BACK_UP)).add(ahead.uniformScale(-BACK_TOWARD_EYE))
    backOfHand = backOfHand.sub(reach.uniformScale(backOfHand.dot(reach))).normalize()
    const rot = quat.lookAt(reach, backOfHand)

    const scale = Math.max(MIN_SCALE, dist * SCALE_PER_CM)
    const tip = pos.add(toEye.normalize().uniformScale(Math.min(TOWARD_EYE_CM, dist * 0.5)))
    const t = root.getTransform()
    t.setWorldRotation(rot)
    t.setWorldScale(new vec3(scale, scale, scale))
    t.setWorldPosition(tip) // the mesh origin is the open hand's fingertip front
  }

  private setCurl(c: number): void {
    if (!this.rmv || this.meshes.length === 0) return
    const step = Math.round(c * (CURL_STEPS - 1))
    if (step === this.shownStep) return
    const m = this.meshes[step]
    if (m) this.rmv.mesh = m
    this.shownStep = step
  }

  /** The cursor of the interactor that is pointing right now (targeting first). */
  private activeCursor(): InteractorCursor | null {
    let fallback: InteractorCursor | null = null
    for (const c of CursorControllerProvider.getInstance().getAllCursors()) {
      const i = c.interactor
      if (!i || !i.isActive()) continue
      if (i.isTargeting() || i.currentTrigger !== InteractorTriggerType.None) return c
      if (!fallback) fallback = c
    }
    return fallback
  }

  private cursorWorldPos(c: InteractorCursor): vec3 | null {
    const i = c.interactor!
    const hit = i.targetHitInfo
    if (hit && hit.hit && hit.hit.position) return hit.hit.position
    // Pointing at nothing: float along the live ray (IK's own cursorPosition can be stale while hidden).
    const start = i.startPoint
    const dir = i.direction
    if (!start || !dir || dir.length < 1e-4) return null
    return start.add(dir.normalize().uniformScale(FREE_SPACE_CM))
  }

  /** Our hand replaces IK's ring everywhere (cursors can be created late, so check every frame). */
  private hideIkCursors(): void {
    for (const c of CursorControllerProvider.getInstance().getAllCursors()) {
      if (this.suppressed.has(c)) continue
      try {
        this.suppressed.set(c, c.acquireVisibilitySuppression())
      } catch (e) {
        // cosmetic only
      }
    }
  }
}

// =====================================================================================
// Hand geometry (life-size cm), same blob-and-finger build as the demo pen's drawing hand.
// Authored in a hand frame: +Z = reach direction (toward the target), +Y = back of the hand, X across the
// hand with the thumb on -X; origin = front of the open fingertips (the cursor point). Lens's quat.lookAt
// puts local +X on the viewer's LEFT when looking along +Z, so every point is mirrored in X at build time
// (mirroring the control points, not the vertices, keeps the triangle winding right) — a true RIGHT hand.
// =====================================================================================

/** index, middle, ring, little: knuckle x, tip x (slight spread when open), radius, length scale. */
const FINGERS: {x: number; xt: number; r: number; len: number}[] = [
  {x: -2.45, xt: -2.9, r: 0.88, len: 0.97},
  {x: -0.8, xt: -0.85, r: 0.92, len: 1.05},
  {x: 0.9, xt: 1.05, r: 0.88, len: 0.98},
  {x: 2.45, xt: 2.85, r: 0.76, len: 0.8},
]

function fingerPoints(x: number, xt: number, len: number, curl: number): Cm3[] {
  // Open: a relaxed reach, fingers curving gently down at the tips.
  const open: Cm3[] = [
    [x, 1.0, -2.2],
    [x + (xt - x) * 0.4, 0.75, -2.2 + 3.0 * len],
    [x + (xt - x) * 0.75, 0.0, -2.2 + 5.1 * len],
    [xt, -1.0, -2.2 + 6.5 * len],
  ]
  // Fist: proximal phalanx forward and down, middle folds under, tip presses into the palm.
  const fist: Cm3[] = [
    [x, 1.0, -2.2],
    [x, 0.2, -2.2 + 2.7 * len],
    [x * 0.97, -1.9, -2.2 + 2.6 * len],
    [x * 0.95, -2.4, -2.2 + 0.9 * len],
  ]
  return lerpPts(open, fist, curl)
}

function thumbPoints(curl: number): Cm3[] {
  const open: Cm3[] = [
    [-2.9, -0.4, -6.4],
    [-4.4, -1.0, -3.9],
    [-4.6, -1.7, -1.6],
    [-4.0, -2.2, 0.2],
  ]
  // Wraps across the front of the curled index and middle fingers.
  const fist: Cm3[] = [
    [-2.9, -0.4, -6.4],
    [-4.0, -1.4, -3.9],
    [-3.3, -2.6, -1.6],
    [-1.6, -3.0, -0.6],
  ]
  return lerpPts(open, fist, curl)
}

function lerpPts(a: Cm3[], b: Cm3[], t: number): Cm3[] {
  const s = t * t * (3 - 2 * t) // ease
  return a.map((p, k) => [p[0] + (b[k][0] - p[0]) * s, p[1] + (b[k][1] - p[1]) * s, p[2] + (b[k][2] - p[2]) * s] as Cm3)
}

/** Front of the open fingertips (middle finger): the cursor point. */
const ORIGIN: Cm3 = [-0.8, -1.0, -2.2 + 6.5 * 1.05 + 0.75]

/** Hand frame -> mesh frame: centred on ORIGIN, mirrored in X (see above). */
function m(p: Cm3): Cm3 {
  return [-(p[0] - ORIGIN[0]), p[1] - ORIGIN[1], p[2] - ORIGIN[2]]
}

function handMesh(curl: number): RenderMesh | null {
  const v: number[] = []
  const i: number[] = []
  for (const f of FINGERS) addFinger(v, i, fingerPoints(f.x, f.xt, f.len, curl).map(m), f.r, 0.18)
  addFinger(v, i, thumbPoints(curl).map(m), 1.08, 0.12)
  addBlob(v, i, m([0.0, 0.7, -2.4]), [3.8, 1.1, 1.25]) // knuckle ridge
  addBlob(v, i, m([0.0, -0.3, -5.4]), [3.75, 1.9, 3.5]) // palm: full thickness, back to palm side
  addBlob(v, i, m([-2.3, -1.0, -6.0]), [1.7, 1.6, 2.3]) // thenar pad (thumb muscle)
  addBlob(v, i, m([0.2, -0.2, -9.6]), [2.6, 1.75, 2.2]) // wrist
  addBlob(v, i, m([0.3, -0.2, -13.4]), [2.8, 2.0, 3.2]) // start of the forearm (short: the hand is the cursor)
  return finish(newBuilder(), v, i)
}

function newBuilder(): MeshBuilder {
  const b = new MeshBuilder([
    {name: "position", components: 3},
    {name: "normal", components: 3, normalized: true},
    {name: "texture0", components: 2},
  ])
  b.topology = MeshTopology.Triangles
  b.indexType = MeshIndexType.UInt16
  return b
}

function finish(b: MeshBuilder, verts: number[], idx: number[]): RenderMesh | null {
  b.appendVerticesInterleaved(verts)
  b.appendIndices(idx)
  if (!b.isValid()) return null
  b.updateMesh()
  return b.getMesh()
}

/** Ellipsoid centred at c with radii r. */
function addBlob(verts: number[], idx: number[], c: Cm3, r: Cm3): void {
  const rings = 8
  const seg = 12
  const base = verts.length / 8
  for (let a = 0; a <= rings; a++) {
    const th = (a / rings) * Math.PI
    for (let j = 0; j <= seg; j++) {
      const ph = (j / seg) * Math.PI * 2
      const nx = Math.sin(th) * Math.cos(ph)
      const ny = Math.cos(th)
      const nz = Math.sin(th) * Math.sin(ph)
      const n = new vec3(nx / r[0], ny / r[1], nz / r[2]).normalize()
      verts.push(c[0] + r[0] * nx, c[1] + r[1] * ny, c[2] + r[2] * nz, n.x, n.y, n.z, j / seg, a / rings)
    }
  }
  for (let a = 0; a < rings; a++) {
    for (let j = 0; j < seg; j++) {
      const p = base + a * (seg + 1) + j
      const q = p + seg + 1
      idx.push(p, q, p + 1, p + 1, q, q + 1)
    }
  }
}

/** A finger: a chain of overlapping blobs through the control points, tapering toward the tip. */
function addFinger(verts: number[], idx: number[], pts: Cm3[], r: number, taper: number): void {
  const n = pts.length - 1
  for (let k = 0; k < n; k++) {
    const a = pts[k]
    const b = pts[k + 1]
    const steps = 6 // dense overlap so a finger reads as one smooth shape, not beads
    for (let s = 0; s < steps; s++) {
      const t = s / steps
      const rr = r * (1 - taper * ((k + t) / n))
      addBlob(verts, idx, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], [rr, rr, rr])
    }
  }
  const last = pts[n]
  const rt = r * (1 - taper) * 0.98
  addBlob(verts, idx, last, [rt, rt, rt])
}
