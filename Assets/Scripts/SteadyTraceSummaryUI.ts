// SteadyTraceSummaryUI.ts — passive Session Summary card.
//
// Renders what Main pushes (showSummary / hideSummary / setMoodStatus) and reports intent
// (onRestart, onMoodSelected). Holds no domain state beyond the last rendered strings and the
// mood shown as selected.
//
// Mood check-in: three large toggles (Energized / Steady / Tired) under the stats. One tap picks a
// mood; the row then locks so a second tap can't send a second log. It unlocks on the next showSummary.
//
// Backing choice: a dim RoundedRectangle card (makeCardRect, 20 x 14 cm), NOT a
// Frame. Frame adds a theme-driven grab margin on every side (default 2.5 cm,
// overridden by the theme's appearance config), which makes the 20 x 14 cm
// footprint depend on theme state; a card keeps the footprint exact, has no
// manipulation/interaction-plane colliders, and is the calm low-contrast plate
// the doctrine asks for.

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {ToggleGroup} from "UIKit.lspkg/Scripts/Components/Toggle/ToggleGroup"
import {ToggleSelectedArgs} from "UIKit.lspkg/Scripts/Components/Toggle/BaseToggleGroup"
import {IconLayout} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {RoundedRectangle} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {MOODS, Mood, SessionSummaryData} from "./SteadyTraceTypes"
import {styleTabletopButton} from "./SteadyTraceUIStyle"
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
const CARD_H = 18.5
const PAD_X = 1.5
const PAD_Y = 0.8
const GAP = 0.25
const INNER_W = CARD_W - 2 * PAD_X // 17

const HEADER_H = 2.0
const ROW_H = 1.3
const BUTTON_ROW_H = 3.0
const BUTTON_W = 8
const BUTTON_H = 3
const HEADER_ICON_CM = 1.2 // ElementContent.leadingIconSize is in cm (default 1.25)

// Mood check-in: prompt line + three big toggles filling the inner width.
const MOOD_PROMPT_H = 1.4
const MOOD_GAP = 0.4
const MOOD_W = (INNER_W - 2 * MOOD_GAP) / 3 // ~5.4 cm each
const MOOD_H = 3.4
const MOOD_ICON_CM = 1.3
/** Labels read as if from further away than the card's 51 cm, so they are large and easy to hit. */
const MOOD_TEXT_DIST_CM = 70
const MOOD_LABELS: {[k in Mood]: string} = {energized: "Energized", steady: "Steady", tired: "Tired"}
const MOOD_NAMES: {[k in Mood]: string} = {energized: "MoodEnergized", steady: "MoodSteady", tired: "MoodTired"}
export const MOOD_PROMPT = "How are you feeling?"
/** Shown once a mood is picked, whatever happens to the log afterwards. */
export const MOOD_THANKS = "Thanks for your feedback!"

// Lift of the content layer over the RoundedRectangle card (single absolute +Z).
const CONTENT_OVER_CARD_Z = 0.1

const CARD_FILL = new vec4(0.16, 0.17, 0.18, 0.55)
const TEXT_PRIMARY = new vec4(0.92, 0.95, 0.97, 1)
const TEXT_HINT = new vec4(0.72, 0.76, 0.8, 1)
const TEXT_ACCENT = new vec4(0.0, 0.941, 1.0, 1) // cyan, matches the toggled buttons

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

  @input
  @allowUndefined
  moodEnergizedIcon: Texture

  @input
  @allowUndefined
  moodSteadyIcon: Texture

  @input
  @allowUndefined
  moodTiredIcon: Texture

  // Events are fields so Main can subscribe at any time.
  private onRestartEvent = new Event<void>()
  public readonly onRestart: PublicApi<void> = this.onRestartEvent.publicApi()

  private onMoodSelectedEvent = new Event<Mood>()
  public readonly onMoodSelected: PublicApi<Mood> = this.onMoodSelectedEvent.publicApi()

  private contentHost: SceneObject | null = null
  private totalText: Text | null = null
  private partsText: Text | null = null
  private assignmentsText: Text | null = null
  private showMeText: Text | null = null
  private restartButton: Button | null = null
  private moodButtons: {[k in Mood]?: Button} = {}
  private moodGroup: ToggleGroup | null = null
  private moodPromptText: Text | null = null
  private mood: Mood | null = null
  private moodLocked = false
  private moodStatus = MOOD_PROMPT

  private visible: boolean = false
  /** Running fade-out: every faded colour with its original, restored when the card is hidden. */
  private fade: {
    ev: SceneEvent
    restore: (() => void)[]
  } | null = null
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
    this.stopFade()
    this.lines = SteadyTraceSummaryUI.formatLines(data)
    this.applyLines()
    this.mood = null
    this.moodLocked = false
    this.moodStatus = MOOD_PROMPT
    this.visible = true
    this.applyVisibility()
    this.applyMood()
  }

  /** Line under the stats: the prompt, then the thank-you once a mood is picked. */
  public setMoodStatus(text: string): void {
    this.moodStatus = text
    this.applyMood()
  }

  public hideSummary(): void {
    this.stopFade()
    this.visible = false
    this.applyVisibility()
    this.applyMood()
  }

  /**
   * Fade the whole card (backing, text, buttons, icons) to transparent over `seconds`, then call `onDone`
   * (Main hides it there). The buttons stop taking taps as soon as the fade starts. Colours are put back
   * when the card is hidden, so the next showSummary is fully opaque again.
   */
  public fadeOut(seconds: number, onDone: () => void): void {
    if (!this.visible || this.fade || !this.contentHost || isNull(this.contentHost)) {
      onDone()
      return
    }
    const host = this.contentHost
    const setters: ((k: number) => void)[] = []
    const restore: (() => void)[] = []
    const scaled = (c: vec4, k: number) => new vec4(c.x, c.y, c.z, c.w * k)
    SteadyTraceSummaryUI.walk(host, (o: SceneObject) => {
      for (const c of o.getComponents("Component.ColliderComponent") as ColliderComponent[]) {
        if (!c.enabled) continue
        c.enabled = false
        restore.push(() => { if (!isNull(c)) c.enabled = true })
      }
      for (const t of o.getComponents("Component.Text") as Text[]) {
        const base = t.textFill.color
        setters.push((k) => { if (!isNull(t)) t.textFill.color = scaled(base, k) })
        restore.push(() => { if (!isNull(t)) t.textFill.color = base })
      }
      for (const img of o.getComponents("Component.Image") as Image[]) {
        if (!img.mainMaterial) continue
        const original = img.mainMaterial
        const mat = original.clone() // never fade a material other UI shares
        img.mainMaterial = mat
        const base = mat.mainPass.baseColor
        setters.push((k) => { mat.mainPass.baseColor = scaled(base, k) })
        restore.push(() => { if (!isNull(img)) img.mainMaterial = original })
      }
      const rrs = o.getComponents(RoundedRectangle.getTypeName()) as RoundedRectangle[]
      for (const rr of rrs) {
        const bg = rr.backgroundColor
        const border = rr.border ? rr.borderColor : null
        setters.push((k) => {
          if (isNull(rr)) return
          rr.backgroundColor = scaled(bg, k)
          if (border) rr.borderColor = scaled(border, k)
        })
        restore.push(() => {
          if (isNull(rr)) return
          rr.backgroundColor = bg
          if (border) rr.borderColor = border
        })
      }
    })
    const start = getTime()
    const dur = Math.max(0.05, seconds)
    const ev = this.createEvent("UpdateEvent")
    this.fade = {ev: ev, restore: restore}
    ev.bind(() => {
      const t = Math.min(1, (getTime() - start) / dur)
      const k = 1 - t * t * (3 - 2 * t) // smoothstep ease-out to 0
      for (const f of setters) f(k)
      if (t >= 1) {
        try { this.removeEvent(ev) } catch (e) { /* ignore */ }
        onDone()
      }
    })
  }

  /** LEAF getter: true while the card is fading out. */
  public isFading(): boolean {
    return this.fade !== null
  }

  private stopFade(): void {
    const f = this.fade
    if (!f) return
    this.fade = null
    try { this.removeEvent(f.ev) } catch (e) { /* already removed */ }
    for (const r of f.restore) {
      try { r() } catch (e) { /* object gone */ }
    }
  }

  private static walk(node: SceneObject, fn: (o: SceneObject) => void): void {
    fn(node)
    const n = node.getChildrenCount()
    for (let i = 0; i < n; i++) SteadyTraceSummaryUI.walk(node.getChild(i), fn)
  }

  /** LEAF getter: whether the summary card content is shown. */
  public isSummaryVisible(): boolean {
    return this.visible
  }

  /** LEAF getter: the four live rows as currently rendered. */
  public getSummaryLines(): string[] {
    return this.lines.slice()
  }

  /** LEAF getter: the mood shown as selected (null until one is tapped). */
  public getSelectedMood(): Mood | null {
    return this.mood
  }

  /** LEAF getter: true once a mood was picked (the row ignores further taps until the next summary). */
  public isMoodLocked(): boolean {
    return this.moodLocked
  }

  public getMoodStatus(): string {
    return this.moodStatus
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

    // Mood check-in: prompt / status line, then three large toggles.
    const prompt = dynamicText(column, MOOD_PROMPT, "Subheadline", INNER_W, MOOD_PROMPT_H, TEXT_PRIMARY)
    applyTextRole(prompt, "Subheadline", VIEW_DIST_CM)
    ;(prompt as Text & {weight?: number}).weight = 700
    prompt.getSceneObject().name = "MoodPromptText"
    this.moodPromptText = prompt
    this.buildMoodRow(column)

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
    this.applyMood()
  }

  private buildMoodRow(column: SceneObject): void {
    const row = flexRow(column, INNER_W, MOOD_H, {
      gap: MOOD_GAP,
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })
    const group = row.createComponent(ToggleGroup.getTypeName()) as ToggleGroup
    group.allowAllTogglesOff = true
    this.moodGroup = group
    const icons: {[k in Mood]: Texture | undefined} = {
      energized: this.moodEnergizedIcon ?? undefined,
      steady: this.moodSteadyIcon ?? undefined,
      tired: this.moodTiredIcon ?? undefined
    }
    for (const m of MOODS) {
      const built = addButton(row, MOOD_LABELS[m], MOOD_W, MOOD_H, () => {}, {
        variant: {shape: "Rectangle", style: "Ghost"},
        leadingIcon: icons[m]
      })
      built.button.getSceneObject().name = MOOD_NAMES[m]
      styleTabletopButton(built.button, built.content)
      built.content.textSize = roleSize("Button", MOOD_TEXT_DIST_CM)
      if (icons[m]) {
        built.content.iconLayout = IconLayout.Top
        built.content.leadingIconSize = MOOD_ICON_CM
        built.content.spacing = 0.25
      }
      built.button.setIsToggleable(true)
      built.button.isOn = false
      this.moodButtons[m] = built.button
      group.registerToggleable(built.button, m)
    }
    group.onToggleSelected.add((args: ToggleSelectedArgs) => {
      const m = args.value as Mood
      if (MOODS.indexOf(m) < 0) return
      this.pickMood(m)
    })
  }

  private pickMood(m: Mood): void {
    if (this.moodLocked || !this.visible) {
      this.applyMood() // re-assert the locked selection
      return
    }
    this.mood = m
    this.moodLocked = true
    this.moodStatus = MOOD_THANKS
    this.applyMood()
    this.onMoodSelectedEvent.invoke(m)
  }

  private applyMood(): void {
    if (this.moodPromptText && !isNull(this.moodPromptText)) {
      this.moodPromptText.text = this.moodStatus
      this.moodPromptText.textFill.color = this.mood ? TEXT_ACCENT : TEXT_PRIMARY
    }
    for (const m of MOODS) {
      const b = this.moodButtons[m]
      if (!b || isNull(b)) continue
      const on = this.mood === m
      if (b.isOn !== on) b.isOn = on
      // Locked: only the chosen mood stays lit; the others stop taking taps.
      b.inactive = !this.visible || (this.moodLocked && !on)
    }
  }

  private liveRow(column: SceneObject, value: string, color: vec4): Text {
    const t = dynamicText(column, value, "Body", INNER_W, ROW_H, color)
    applyTextRole(t, "Body", VIEW_DIST_CM)
    return t
  }

  private sizeButtonLabel(ec: ElementContent): void {
    ec.textSize = roleSize("Button", MOOD_TEXT_DIST_CM) // same size as the mood labels above it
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
    const tryIcon = (path: string): Texture | undefined => {
      try {
        return requireAsset(path) as Texture
      } catch (e) {
        print("[SteadyTraceSummaryUI] " + path + " unavailable; mood button is text-only")
        return undefined
      }
    }
    if (!this.moodEnergizedIcon) this.moodEnergizedIcon = tryIcon("../Icons/bolt.png")
    if (!this.moodSteadyIcon) this.moodSteadyIcon = tryIcon("../Icons/sentiment_satisfied.png")
    if (!this.moodTiredIcon) this.moodTiredIcon = tryIcon("../Icons/bedtime.png")
  }
}
