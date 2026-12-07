// SteadyTraceStatusUI.ts — passive status surfaces for SteadyTrace.
//
//  * Status_RepCounter (5 x 1.5 cm, ~50 cm view, tilted on the table): a subtle
//    light-grey raw Text "Parts: N" (no backing).
//  * Status_Banner (15 x 3 cm, ~55 cm view, standing beyond the paper's far edge):
//    a "BannerContent" host carrying a dim RoundedRectangle card + soft-white raw
//    Text. The host starts disabled; showBanner/hideBanner toggle it.
//
// Passive view: renders what Main pushes, owns no timers, no domain state, no
// colliders/interactables, emits no events. Roots are never disabled.

import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {applyTextRole, makeCardRect, dynamicText, obj, TextRole} from "./UIKitHelpers"

const REP_ROOT_NAME = "Status_RepCounter"
const BANNER_ROOT_NAME = "Status_Banner"

const REP_SIZE = new vec2(7, 2)
const REP_VIEW_CM = 90 // sized larger than the ~50 cm reading distance so it reads clearly
const REP_ROLE: TextRole = "Body"

const BANNER_SIZE = new vec2(15, 3)
const BANNER_VIEW_CM = 55
const BANNER_ROLE: TextRole = "Headline2"

/** Parts counter: crisp off-white #F5F7FA (was dim grey) for legibility at ~50 cm. */
const REP_TEXT = new vec4(0.961, 0.969, 0.98, 1)
const SOFT_WHITE = new vec4(0.92, 0.95, 0.97, 1)
const BANNER_CARD_COLOR = new vec4(0.16, 0.17, 0.18, 0.5)

@component
export class SteadyTraceStatusUI extends BaseScriptComponent {
  @input
  @allowUndefined
  repCounterRoot: SceneObject

  @input
  @allowUndefined
  bannerRoot: SceneObject

  // Desired state (cached so setters work before or after the build).
  private repCount: number = 0
  private bannerText: string = ""
  private bannerVisible: boolean = false

  private repText: Text | null = null
  private bannerTextComp: Text | null = null
  private bannerContent: SceneObject | null = null

  onAwake(): void {
    const repRoot = this.resolveRoot(this.repCounterRoot, REP_ROOT_NAME)
    if (repRoot) this.buildRepCounter(repRoot)

    const bannerRoot = this.resolveRoot(this.bannerRoot, BANNER_ROOT_NAME)
    if (bannerRoot) this.buildBanner(bannerRoot)

    this.applyRepCount()
    this.applyBanner()
  }

  // ─── Public API (fixed) ────────────────────────────────────────────────

  public setRepCount(count: number): void {
    this.repCount = Math.max(0, Math.floor(count || 0))
    this.applyRepCount()
  }

  public showBanner(text: string): void {
    this.bannerText = text ?? ""
    this.bannerVisible = true
    this.applyBanner()
  }

  public hideBanner(): void {
    this.bannerVisible = false
    this.applyBanner()
  }

  // ─── LEAF getters ─────────────────────────────────────────────────────

  public getRepCount(): number {
    return this.repCount
  }

  public getBannerText(): string {
    return this.bannerText
  }

  public isBannerVisible(): boolean {
    return this.bannerVisible
  }

  // ─── Build ────────────────────────────────────────────────────────────

  private buildRepCounter(root: SceneObject): void {
    new CanvasController(root).ensure(REP_SIZE)
    // No backing: the raw Text sits directly in the root's plane (dynamicText lifts it +Z).
    const t = dynamicText(root, "Parts: 0", REP_ROLE, REP_SIZE.x, REP_SIZE.y, REP_TEXT)
    applyTextRole(t, REP_ROLE, REP_VIEW_CM)
    ;(t as Text & {weight?: number}).weight = 700
    t.getSceneObject().name = "RepCounterText"
    this.repText = t
  }

  private buildBanner(root: SceneObject): void {
    new CanvasController(root).ensure(BANNER_SIZE)

    // One host carries backing + content (rule 7); created before the text so the
    // Hierarchy-sorted Canvas paints the card first.
    const host = obj(root, "BannerContent")
    makeCardRect(host, BANNER_SIZE.x, BANNER_SIZE.y, {cornerRadius: 1.0, color: BANNER_CARD_COLOR})

    // dynamicText lifts the Text +0.15 cm above the card plane.
    const t = dynamicText(host, "", BANNER_ROLE, BANNER_SIZE.x - 1.0, BANNER_SIZE.y, SOFT_WHITE)
    applyTextRole(t, BANNER_ROLE, BANNER_VIEW_CM)
    t.getSceneObject().name = "BannerText"

    this.bannerContent = host
    this.bannerTextComp = t
    host.enabled = false // starts hidden; root stays enabled
  }

  // ─── Apply cached state ───────────────────────────────────────────────

  private applyRepCount(): void {
    if (this.repText && !isNull(this.repText)) {
      this.repText.text = "Parts: " + this.repCount
    }
  }

  private applyBanner(): void {
    if (this.bannerTextComp && !isNull(this.bannerTextComp)) {
      this.bannerTextComp.text = this.bannerText
    }
    if (this.bannerContent && !isNull(this.bannerContent)) {
      this.bannerContent.enabled = this.bannerVisible
    }
  }

  // ─── Root resolution ──────────────────────────────────────────────────

  private resolveRoot(input: SceneObject | undefined, name: string): SceneObject | null {
    if (input && !isNull(input)) return input
    const count = global.scene.getRootObjectsCount()
    for (let i = 0; i < count; i++) {
      const found = this.findByName(global.scene.getRootObject(i), name)
      if (found) return found
    }
    print("[SteadyTraceStatusUI] root " + name + " not found")
    return null
  }

  private findByName(so: SceneObject, name: string): SceneObject | null {
    if (so.name === name) return so
    const n = so.getChildrenCount()
    for (let i = 0; i < n; i++) {
      const found = this.findByName(so.getChild(i), name)
      if (found) return found
    }
    return null
  }
}
