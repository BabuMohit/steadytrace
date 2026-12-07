/**
 * SteadyTraceHandCursor — a big, clear hand in place of InteractionKit's ring cursor.
 *
 * Follows whichever interactor is pointing (the mouse in Preview, the hand ray on Specs). An open hand
 * while pointing; the hand closes into a cyan pinch while selecting (click / pinch), held for a moment so
 * even a quick click is visible.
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
import {IMAGE_MATERIAL_ASSET} from "UIKit.lspkg/Scripts/Utility/Assets"
import {SteadyTraceDemoPen} from "./SteadyTraceDemoPen"

/** Hand height as a fraction of its distance from the eye: ~5 degrees of view, wherever it is. */
const SIZE_PER_CM = 0.085
const MIN_SIZE_CM = 2.5
/** Where the pinch point (thumb meets index) sits in the 512 px sprites, so the hotspot never jumps. */
const HOTSPOT_PX = new vec2(118, 222)
const SPRITE_PX = 512
/** Pulled a little toward the eye so it never sinks into the surface it points at. */
const TOWARD_EYE_CM = 1.0
/** A click shorter than this still shows the closed hand for this long. */
const MIN_PINCH_S = 0.22
/** Pointing at nothing: the hand floats this far along the ray. */
const FREE_SPACE_CM = 55
const PINCH_SCALE = 0.92
const RENDER_ORDER = 30000

@component
export class SteadyTraceHandCursor extends BaseScriptComponent {
  @input
  @hint("Open hand sprite (pointing)")
  openHand: Texture

  @input
  @hint("Closed / pinching hand sprite (selecting)")
  pinchHand: Texture

  @input
  @allowUndefined
  @hint("Demo pen: while its hand is over the paper, this cursor hides")
  demoPen: SteadyTraceDemoPen

  private camera = WorldCameraFinderProvider.getInstance()
  private root: SceneObject | null = null
  private image: Image | null = null
  private showingPinch = false
  private pinchUntil = -1
  private wasTriggering = false
  private suppressed = new Map<InteractorCursor, {release: () => void}>()
  private _visible = false
  private _pinching = false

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
  get isPinching(): boolean {
    return this._pinching
  }

  private build(): void {
    if (!this.openHand || !this.pinchHand) {
      print("[SteadyTrace] hand cursor: sprites not wired, keeping the default cursor")
      return
    }
    const root = global.scene.createSceneObject("HandCursor")
    const img = root.createComponent("Component.Image") as Image
    const mat = IMAGE_MATERIAL_ASSET.clone()
    mat.mainPass.baseTex = this.openHand
    mat.mainPass.depthTest = false // always on top: it is the pointer
    mat.mainPass.depthWrite = false
    img.clearMaterials()
    img.addMaterial(mat)
    img.stretchMode = StretchMode.Stretch
    img.setRenderOrder(RENDER_ORDER)
    root.enabled = false
    this.root = root
    this.image = img
  }

  private tick(): void {
    const root = this.root
    if (!root || isNull(root)) return
    const cursor = this.activeCursor()
    const penOver = !!this.demoPen && !isNull(this.demoPen) && this.demoPen.penVisible
    const pos = cursor ? this.cursorWorldPos(cursor) : null
    const show = !!cursor && !!pos && !penOver
    this.hideIkCursors()
    root.enabled = show
    this._visible = show
    if (!show || !cursor || !pos) {
      this.wasTriggering = false
      this._pinching = false
      return
    }

    const triggering = cursor.interactor!.currentTrigger !== InteractorTriggerType.None
    if (triggering && !this.wasTriggering) this.pinchUntil = getTime() + MIN_PINCH_S
    this.wasTriggering = triggering
    const pinch = triggering || getTime() < this.pinchUntil
    this._pinching = pinch
    if (pinch !== this.showingPinch && this.image) {
      this.image.mainPass.baseTex = pinch ? this.pinchHand : this.openHand
      this.showingPinch = pinch
    }

    // Face the eye, upright on screen, hotspot exactly on the cursor point.
    const camT = this.camera.getTransform()
    const eye = camT.getWorldPosition()
    const rot = camT.getWorldRotation()
    const right = rot.multiplyVec3(vec3.right())
    const up = rot.multiplyVec3(vec3.up())
    const toEye = eye.sub(pos)
    const dist = Math.max(toEye.length, 1)
    const size = Math.max(MIN_SIZE_CM, dist * SIZE_PER_CM) * (pinch ? PINCH_SCALE : 1)
    const hx = (HOTSPOT_PX.x / SPRITE_PX - 0.5) * size
    const hy = (0.5 - HOTSPOT_PX.y / SPRITE_PX) * size
    const center = pos
      .add(toEye.normalize().uniformScale(Math.min(TOWARD_EYE_CM, dist * 0.5)))
      .sub(right.uniformScale(hx))
      .sub(up.uniformScale(hy))
    const t = root.getTransform()
    t.setWorldPosition(center)
    t.setWorldRotation(rot)
    t.setWorldScale(new vec3(size, size, 1))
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
