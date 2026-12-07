// SteadyTraceSummaryUI.ts — passive Session Summary card.
//
// Renders what Main pushes (showSummary / hideSummary) and reports intent
// (onRestart). Holds no domain state beyond the last rendered strings.
//
// Backing choice: a dim RoundedRectangle card (makeCardRect, 20 x 14 cm), NOT a
// Frame. Frame adds a theme-driven grab margin on every side (default 2.5 cm,
// overridden by the theme's appearance config), which makes the 20 x 14 cm
// footprint depend on theme state; a card keeps the footprint exact, has no
// manipulation/interaction-plane colliders, and is the calm low-contrast plate
// the doctrine asks for.

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {SessionSummaryData} from "./SteadyTraceTypes"
import {
  obj,
  flexColumn,
  flexRow,
  addColumnText,
  dynamicText,
  addButton,
  makeCardRect,
  applyTextRole,
  roleSize,
  FlexAlign,
  FlexJustify,
  Button,
  ElementContent
} from "./UIKitHelpers"

const ROOT_NAME = "SummaryCard"
const VIEW_DIST_CM = 51

const CARD_W = 20
const CARD_H = 14
const PAD_X = 1.5
const PAD_Y = 0.8
const GAP = 0.25
const INNER_W = CARD_W - 2 * PAD_X // 17

const HEADER_H = 2.0
const ROW_H = 1.5
const BUTTON_ROW_H = 3.0
const BUTTON_W = 8
const BUTTON_H = 3
const HEADER_ICON_CM = 1.2 // ElementContent.leadingIconSize is in cm (default 1.25)

// Lift of the content layer over the RoundedRectangle card (single absolute +Z).
const CONTENT_OVER_CARD_Z = 0.1

const CARD_FILL = new vec4(0.16, 0.17, 0.18, 0.55)
const TEXT_PRIMARY = new vec4(0.92, 0.95, 0.97, 1)
const TEXT_HINT = new vec4(0.72, 0.76, 0.8, 1)

@component
export class SteadyTraceSummaryUI extends BaseScriptComponent {
  @input
  @allowUndefined
  summaryCardRoot: SceneObject

  @input
  @allowUndefined
  checkCircleIcon: Texture

  @input
  @allowUndefined
  restartIcon: Texture

  // Events are fields so Main can subscribe at any time.
  private onRestartEvent = new Event<void>()
  public readonly onRestart: PublicApi<void> = this.onRestartEvent.publicApi()

  private contentHost: SceneObject | null = null
  private totalText: Text | null = null
  private partsText: Text | null = null
  private assignmentsText: Text | null = null
  private showMeText: Text | null = null
  private restartButton: Button | null = null

  private visible: boolean = false
  private lines: string[] = SteadyTraceSummaryUI.formatLines({
    totalSeconds: 0,
    partsCompleted: 0,
    assignmentsCompleted: 0,
    showMeCount: 0
  })

  onAwake(): void {
    const root = this.resolveRoot()
    if (!root) {
      print(`[SteadyTraceSummaryUI] root ${ROOT_NAME} not found`)
      return
    }
    this.resolveIcons()
    this.build(root)
  }

  // ─── Public API ──────────────────────────────────────────────────────────

  public showSummary(data: SessionSummaryData): void {
    this.lines = SteadyTraceSummaryUI.formatLines(data)
    this.applyLines()
    this.visible = true
    this.applyVisibility()
  }

  public hideSummary(): void {
    this.visible = false
    this.applyVisibility()
  }

  /** LEAF getter: whether the summary card content is shown. */
  public isSummaryVisible(): boolean {
    return this.visible
  }

  /** LEAF getter: the four live rows as currently rendered. */
  public getSummaryLines(): string[] {
    return this.lines.slice()
  }

  // ─── Build ───────────────────────────────────────────────────────────────

  private build(root: SceneObject): void {
    // Depth separation by construction: Hierarchy-sorted Canvas on the root.
    new CanvasController(root).ensure(new vec2(CARD_W, CARD_H))

    // One host carries backing + content; it starts disabled.
    const host = obj(root, "SummaryContent")
    this.contentHost = host

    // Backing first (painted first under Hierarchy sorting).
    const backing = obj(host, "SummaryBacking")
    makeCardRect(backing, CARD_W, CARD_H, {color: CARD_FILL})

    // Content layer lifted over the card.
    const content = obj(host, "SummaryLayer", new vec3(0, 0, CONTENT_OVER_CARD_Z))
    const column = flexColumn(content, CARD_W, CARD_H, {
      gap: GAP,
      padX: PAD_X,
      padY: PAD_Y,
      justify: FlexJustify.Center,
      align: FlexAlign.Stretch
    })

    // Header: check_circle + title.
    const title = addColumnText(column, "Session Summary", "Headline1", INNER_W, HEADER_H, "center", this.checkCircleIcon ?? undefined)
    title.textSize = roleSize("Headline1", VIEW_DIST_CM)
    if (this.checkCircleIcon) title.leadingIconSize = HEADER_ICON_CM

    // Four live rows (raw Text, light colours).
    this.totalText = this.liveRow(column, this.lines[0], TEXT_PRIMARY)
    this.partsText = this.liveRow(column, this.lines[1], TEXT_PRIMARY)
    this.assignmentsText = this.liveRow(column, this.lines[2], TEXT_PRIMARY)
    this.showMeText = this.liveRow(column, this.lines[3], TEXT_HINT)

    // Restart button, centred in its own fixed row so Stretch never widens it.
    const buttonRow = flexRow(column, INNER_W, BUTTON_ROW_H, {
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })
    const result = addButton(buttonRow, "Restart", BUTTON_W, BUTTON_H, () => this.onRestartEvent.invoke(), {
      role: "Button",
      variant: {shape: "Rectangle", style: "Secondary"},
      leadingIcon: this.restartIcon ?? undefined
    })
    result.button.getSceneObject().name = "RestartButton"
    this.sizeButtonLabel(result.content)
    this.restartButton = result.button

    this.applyLines()
    this.applyVisibility()
  }

  private liveRow(column: SceneObject, value: string, color: vec4): Text {
    const t = dynamicText(column, value, "Body", INNER_W, ROW_H, color)
    applyTextRole(t, "Body", VIEW_DIST_CM)
    return t
  }

  private sizeButtonLabel(ec: ElementContent): void {
    ec.textSize = roleSize("Button", VIEW_DIST_CM)
  }

  // ─── Apply cached state ─────────────────────────────────────────────────

  private applyLines(): void {
    const texts = [this.totalText, this.partsText, this.assignmentsText, this.showMeText]
    for (let i = 0; i < texts.length; i++) {
      const t = texts[i]
      if (t && !isNull(t)) t.text = this.lines[i]
    }
  }

  private applyVisibility(): void {
    if (this.contentHost && !isNull(this.contentHost)) {
      // Disabling the host also removes the Restart collider from picking.
      this.contentHost.enabled = this.visible
    }
    if (this.restartButton && !isNull(this.restartButton)) {
      this.restartButton.inactive = !this.visible
    }
  }

  // ─── Formatting ─────────────────────────────────────────────────────────

  private static formatLines(data: SessionSummaryData): string[] {
    return [
      `Total time: ${SteadyTraceSummaryUI.formatTime(data.totalSeconds)}`,
      `Parts completed: ${SteadyTraceSummaryUI.count(data.partsCompleted)}`,
      `Assignments completed: ${SteadyTraceSummaryUI.count(data.assignmentsCompleted)}`,
      `Show again replays: ${SteadyTraceSummaryUI.count(data.showMeCount)}`
    ]
  }

  private static count(n: number): number {
    return isFinite(n) && n > 0 ? Math.floor(n) : 0
  }

  /** m:ss, e.g. 99:59 (minutes are not wrapped into hours). */
  private static formatTime(totalSeconds: number): string {
    const s = isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0
    const m = Math.floor(s / 60)
    const r = s % 60
    return `${m}:${r < 10 ? "0" : ""}${r}`
  }

  // ─── Root / icon resolution ─────────────────────────────────────────────

  private resolveRoot(): SceneObject | null {
    if (this.summaryCardRoot && !isNull(this.summaryCardRoot)) return this.summaryCardRoot
    const count = global.scene.getRootObjectsCount()
    for (let i = 0; i < count; i++) {
      const found = SteadyTraceSummaryUI.findByName(global.scene.getRootObject(i), ROOT_NAME)
      if (found) return found
    }
    return null
  }

  private static findByName(node: SceneObject, name: string): SceneObject | null {
    if (node.name === name) return node
    const n = node.getChildrenCount()
    for (let i = 0; i < n; i++) {
      const found = SteadyTraceSummaryUI.findByName(node.getChild(i), name)
      if (found) return found
    }
    return null
  }

  private resolveIcons(): void {
    if (!this.checkCircleIcon) {
      try {
        this.checkCircleIcon = requireAsset("../Icons/check_circle.png") as Texture
      } catch (e) {
        print("[SteadyTraceSummaryUI] check_circle icon unavailable; header is text-only")
      }
    }
    if (!this.restartIcon) {
      try {
        this.restartIcon = requireAsset("../Icons/restart_alt.png") as Texture
      } catch (e) {
        print("[SteadyTraceSummaryUI] restart_alt icon unavailable; Restart is text-only")
      }
    }
  }
}
