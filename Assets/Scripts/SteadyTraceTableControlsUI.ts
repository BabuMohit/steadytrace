/**
 * SteadyTraceTableControlsUI — passive view for the table-edge controls.
 *
 * Owns: BackButton (TableControls_Back), NextButton + ShowMeButton (TableControls_Next),
 * VoiceHint row (TableControls_VoiceHint).
 * Must not: hold domain state. It renders what Main pushes (enabled flags, hint text)
 * and reports intent through onNext / onBack / onShowMe.
 */
import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {IconLayout, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {UI_ACTIVE, UI_CARD, UI_TEXT, styleTabletopButton} from "./SteadyTraceUIStyle"
import {
  addButton,
  addIconButton,
  addContentToElement,
  Button,
  contentHost,
  dynamicText,
  ElementContent,
  FlexAlign,
  FlexItem,
  FlexJustify,
  FlexLayout,
  flexColumn,
  flexRow,
  makeCardRect,
  obj,
  roleSize
} from "./UIKitHelpers"

const ROOT_BACK = "TableControls_Back"
const ROOT_NEXT = "TableControls_Next"
const ROOT_HINT = "TableControls_VoiceHint"

const BUTTON_DIST_CM = 45
const HINT_DIST_CM = 42

const BIG_BTN_CM = 7
const SHOW_ME_CM = 4
const SHOW_ME_GAP_CM = 2.5

const HINT_W_CM = 14
const HINT_H_CM = 2
const MIC_CELL_CM = 1.4
const MIC_ICON_CM = 1.0
const HINT_PAD_X_CM = 0.5
const HINT_GAP_CM = 0.3

const DEFAULT_HINT = "Say: Next · Back · Show me · Thicker · Fade"
const HINT_COLOR = UI_TEXT // #F5F7FA
const HINT_COLOR_DIM = new vec4(0.961, 0.969, 0.98, 0.6) // voice unavailable: same off-white, dimmed
const HINT_CARD_COLOR = UI_CARD // #1E222A
const CARD_TEXT_LIFT_CM = 0.1

// Primary = subtly filled, so the big table buttons read as targets at rest (audit: Secondary looked like empty outlines).
const BUTTON_VARIANT = {shape: "Rectangle", style: "Primary"}

@component
export class SteadyTraceTableControlsUI extends BaseScriptComponent {
  @input
  @allowUndefined
  backRoot: SceneObject

  @input
  @allowUndefined
  nextRoot: SceneObject

  @input
  @allowUndefined
  voiceHintRoot: SceneObject

  @input
  @allowUndefined
  arrowBackIcon: Texture

  @input
  @allowUndefined
  arrowForwardIcon: Texture

  @input
  @allowUndefined
  replayIcon: Texture

  @input
  @allowUndefined
  micIcon: Texture

  // ─── Events (fields: exist before onAwake) ───────────────────────────────
  private onNextEvent = new Event<void>()
  public readonly onNext: PublicApi<void> = this.onNextEvent.publicApi()

  private onBackEvent = new Event<void>()
  public readonly onBack: PublicApi<void> = this.onBackEvent.publicApi()

  private onShowMeEvent = new Event<void>()
  public readonly onShowMe: PublicApi<void> = this.onShowMeEvent.publicApi()

  // ─── Desired (pushed) state, applied immediately and on init ─────────────
  private backEnabled = true
  private nextEnabled = true
  private showMeEnabled = true
  private hintText = DEFAULT_HINT
  private hintAvailable = true
  /**
   * Temporary voice status shown in place of the hint until heardUntil:
   *   "heard" — cyan "Heard: Next" confirmation (has priority while it shows)
   *   "live"  — off-white live transcript while the user is speaking ("…next")
   *   "info"  — "Listening…" after a mic tap, or "Not a command: …"
   */
  private heardText = ""
  private heardUntil = -1
  private heardKind: "heard" | "live" | "info" = "heard"
  private heardColor: vec4 = UI_ACTIVE

  private onMicEvent = new Event<void>()
  /** Fired when the microphone button in the voice-hint pill is tapped. */
  public readonly onMic: PublicApi<void> = this.onMicEvent.publicApi()

  // ─── Built elements ──────────────────────────────────────────────────────
  private backButton: Button | null = null
  private nextButton: Button | null = null
  private showMeButton: Button | null = null
  private hintContent: SceneObject | null = null
  private hintTextComp: Text | null = null
  private micContent: ElementContent | null = null

  private textOnlyFallbacks: string[] = []

  onAwake(): void {
    this.resolveIcons()

    const back = this.resolveRoot(this.backRoot, ROOT_BACK)
    if (back) this.buildBack(back)

    const next = this.resolveRoot(this.nextRoot, ROOT_NEXT)
    if (next) this.buildNext(next)

    const hint = this.resolveRoot(this.voiceHintRoot, ROOT_HINT)
    if (hint) this.buildHint(hint)

    this.applyAll()

    // Expire the voice confirmation flash.
    this.createEvent("UpdateEvent").bind(() => {
      if (this.heardUntil >= 0 && getTime() >= this.heardUntil) {
        this.heardUntil = -1
        this.heardText = ""
        this.applyHint()
      }
    })
  }

  // ─── Public API (FIXED) ──────────────────────────────────────────────────

  public setBackEnabled(enabled: boolean): void {
    this.backEnabled = enabled
    this.applyButton(this.backButton, enabled)
  }

  public setNextEnabled(enabled: boolean): void {
    this.nextEnabled = enabled
    this.applyButton(this.nextButton, enabled)
  }

  public setShowMeEnabled(enabled: boolean): void {
    this.showMeEnabled = enabled
    this.applyButton(this.showMeButton, enabled)
  }

  public setVoiceHint(text: string, available: boolean): void {
    this.hintText = text ?? ""
    this.hintAvailable = available
    this.applyHint()
  }

  /**
   * Flash a voice-command confirmation ("Heard: Next") in bright cyan in the voice-hint pill, then
   * restore the normal hint after `seconds`. A new flash replaces and restarts the current one.
   */
  public flashHeard(label: string, seconds: number = 1.5): void {
    this.showStatus("heard", "Heard: " + label, UI_ACTIVE, seconds)
  }

  /** Live transcript while speaking, so the user can see the mic is hearing them. Never hides a "Heard" flash. */
  public showLiveTranscript(text: string, seconds: number = 1.5): void {
    if (this.heardUntil >= 0 && this.heardKind === "heard") return
    const t = text.length > 30 ? "…" + text.slice(text.length - 30) : text
    this.showStatus("live", "…" + t, UI_TEXT, seconds)
  }

  /** Short informational status ("Listening…", "Not a command: …"). Never hides a "Heard" flash. */
  public showVoiceInfo(text: string, color: vec4 = UI_TEXT, seconds: number = 1.5): void {
    if (this.heardUntil >= 0 && this.heardKind === "heard") return
    this.showStatus("info", text, color, seconds)
  }

  private showStatus(kind: "heard" | "live" | "info", text: string, color: vec4, seconds: number): void {
    this.heardKind = kind
    this.heardText = text
    this.heardColor = color
    this.heardUntil = getTime() + Math.max(0.1, seconds)
    this.applyHint()
  }

  /** Current "Heard: X" confirmation text, or "" when no confirmation is showing. */
  public getHeardText(): string {
    return this.heardUntil >= 0 && this.heardKind === "heard" ? this.heardText : ""
  }

  /** Text actually rendered in the hint pill right now. */
  public getRenderedHintText(): string {
    return this.hintTextComp && !isNull(this.hintTextComp) ? this.hintTextComp.text : ""
  }

  /** Colour actually rendered in the hint pill right now. */
  public getRenderedHintColor(): vec4 | null {
    return this.hintTextComp && !isNull(this.hintTextComp) ? this.hintTextComp.textFill.color : null
  }

  // ─── Added getters (LEAF-friendly) ───────────────────────────────────────

  public getVoiceHintText(): string {
    return this.hintText
  }

  public isVoiceHintAvailable(): boolean {
    return this.hintAvailable
  }

  public isVoiceHintVisible(): boolean {
    return this.hintContent !== null && this.hintContent.enabled
  }

  public isBackEnabled(): boolean {
    return this.backEnabled
  }

  public isNextEnabled(): boolean {
    return this.nextEnabled
  }

  public isShowMeEnabled(): boolean {
    return this.showMeEnabled
  }

  // ─── Build ───────────────────────────────────────────────────────────────

  private buildBack(root: SceneObject): void {
    new CanvasController(root).ensure(new vec2(BIG_BTN_CM, BIG_BTN_CM))
    const host = contentHost(root, "BackContent")
    const column = flexColumn(host, BIG_BTN_CM, BIG_BTN_CM, {
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })
    this.backButton = this.makeButton(column, "Back", "BackButton", BIG_BTN_CM, this.arrowBackIcon, 2.0, () => {
      if (this.backEnabled) this.onBackEvent.invoke()
    })
    this.backButton.onInitialized.add(() => this.applyButton(this.backButton, this.backEnabled))
  }

  private buildNext(root: SceneObject): void {
    // Show me sits in a row to the RIGHT of Next (local +X), same height on the tilted plane.
    // (A column toward local -Y sank it below the table top, because the root is tilted -70°.)
    // Canvas spans symmetrically around the root origin so the Show me cell is inside it.
    const besideRight = SHOW_ME_GAP_CM + SHOW_ME_CM
    new CanvasController(root).ensure(new vec2(BIG_BTN_CM + 2 * besideRight, BIG_BTN_CM))
    const host = contentHost(root, "NextContent")

    const rowW = BIG_BTN_CM + besideRight
    const column = flexRow(host, rowW, BIG_BTN_CM, {
      gap: SHOW_ME_GAP_CM,
      justify: FlexJustify.Start,
      align: FlexAlign.Center
    })
    // Keep NextButton centered on the root: shift the row to the right (local +X).
    const t = column.getTransform()
    const p = t.getLocalPosition()
    t.setLocalPosition(new vec3(rowW / 2 - BIG_BTN_CM / 2, p.y, p.z))

    this.nextButton = this.makeButton(column, "Next", "NextButton", BIG_BTN_CM, this.arrowForwardIcon, 2.0, () => {
      if (this.nextEnabled) this.onNextEvent.invoke()
    })
    this.nextButton.onInitialized.add(() => this.applyButton(this.nextButton, this.nextEnabled))

    this.showMeButton = this.makeButton(column, "Show me", "ShowMeButton", SHOW_ME_CM, this.replayIcon, 1.3, () => {
      if (this.showMeEnabled) this.onShowMeEvent.invoke()
    })
    this.showMeButton.onInitialized.add(() => this.applyButton(this.showMeButton, this.showMeEnabled))
  }

  private makeButton(
    parent: SceneObject,
    label: string,
    stableName: string,
    sizeCM: number,
    icon: Texture | undefined,
    iconSizeCM: number,
    onClick: () => void
  ): Button {
    const result = addButton(parent, label, sizeCM, sizeCM, onClick, {
      variant: BUTTON_VARIANT,
      leadingIcon: icon
    })
    result.button.getSceneObject().name = stableName
    styleTabletopButton(result.button, result.content)
    // Square face: icon stacked above the label; size text for the 45 cm viewing distance.
    result.content.textSize = roleSize("Button", BUTTON_DIST_CM)
    if (icon) {
      result.content.iconLayout = IconLayout.Top
      result.content.leadingIconSize = iconSizeCM
      result.content.spacing = sizeCM >= BIG_BTN_CM ? 0.4 : 0.2
    }
    return result.button
  }

  private buildHint(root: SceneObject): void {
    new CanvasController(root).ensure(new vec2(HINT_W_CM, HINT_H_CM))

    // One host carries backing + content; toggling it shows/hides the hint.
    const host = obj(root, "VoiceHint")
    this.hintContent = host

    const backing = obj(host, "HintBacking")
    makeCardRect(backing, HINT_W_CM, HINT_H_CM, {cornerRadius: HINT_H_CM / 2, color: HINT_CARD_COLOR})

    const lifted = obj(host, "HintContent", new vec3(0, 0, CARD_TEXT_LIFT_CM))
    const row = flexRow(lifted, HINT_W_CM, HINT_H_CM, {
      gap: HINT_GAP_CM,
      padX: HINT_PAD_X_CM,
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })

    if (this.micIcon) {
      // Tappable mic: restarts listening and shows "Listening…" (Main handles onMic).
      const mic = addIconButton(row, this.micIcon, MIC_CELL_CM, () => this.onMicEvent.invoke(), {
        iconScale: MIC_ICON_CM / MIC_CELL_CM
      })
      mic.button.getSceneObject().name = "MicButton"
      styleTabletopButton(mic.button, mic.content)
      this.micContent = mic.content
    }

    const textW = HINT_W_CM - 2 * HINT_PAD_X_CM - (this.micIcon ? MIC_CELL_CM + HINT_GAP_CM : 0)
    const txt = dynamicText(row, this.hintText, "Caption", textW, HINT_H_CM, HINT_COLOR)
    txt.size = roleSize("Caption", HINT_DIST_CM)
    txt.getSceneObject().name = "VoiceHintText"
    this.hintTextComp = txt
  }

  /** Standalone icon-only ElementContent; FlexItem on the content's own SceneObject (R1). */
  private addMicCell(row: SceneObject, icon: Texture): ElementContent {
    const cell = obj(row, "MicIcon")
    const ec = addContentToElement(cell, {
      leadingIcon: icon,
      textAlignment: TextAlignment.Center,
      sizeOverride: new vec2(MIC_CELL_CM, MIC_CELL_CM)
    })
    ec.leadingIconSize = MIC_ICON_CM
    const item = cell.createComponent(FlexItem.getTypeName()) as FlexItem
    item.overrideWidth = MIC_CELL_CM
    item.overrideHeight = MIC_CELL_CM
    item.flexShrink = 0
    const flex = row.getComponent(FlexLayout.getTypeName()) as FlexLayout | null
    if (flex) flex.addItems([item])
    return ec
  }

  // ─── Apply pushed state ──────────────────────────────────────────────────

  private applyAll(): void {
    this.applyButton(this.backButton, this.backEnabled)
    this.applyButton(this.nextButton, this.nextEnabled)
    this.applyButton(this.showMeButton, this.showMeEnabled)
    this.applyHint()
  }

  private applyButton(button: Button | null, enabled: boolean): void {
    if (!button || isNull(button)) return
    button.inactive = !enabled
  }

  private applyHint(): void {
    const flashing = this.heardUntil >= 0 && this.heardText.length > 0
    if (this.hintContent && !isNull(this.hintContent)) {
      this.hintContent.enabled = flashing || this.hintText.length > 0
    }
    if (this.hintTextComp && !isNull(this.hintTextComp)) {
      if (flashing) {
        this.hintTextComp.text = this.heardText
        this.hintTextComp.textFill.color = this.heardColor
      } else {
        this.hintTextComp.text = this.hintText
        this.hintTextComp.textFill.color = this.hintAvailable ? HINT_COLOR : HINT_COLOR_DIM
      }
    }
    if (this.micContent && !isNull(this.micContent)) {
      this.micContent.opacity = this.hintAvailable ? 1.0 : 0.45
    }
  }

  // ─── Roots & icons ───────────────────────────────────────────────────────

  private resolveRoot(input: SceneObject | undefined, name: string): SceneObject | null {
    if (input && !isNull(input)) return input
    const count = global.scene.getRootObjectsCount()
    for (let i = 0; i < count; i++) {
      const found = this.findByName(global.scene.getRootObject(i), name)
      if (found) return found
    }
    print("[SteadyTraceTableControlsUI] root " + name + " not found")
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

  private resolveIcons(): void {
    if (!this.arrowBackIcon) this.arrowBackIcon = this.loadIcon("../Icons/arrow_back_wght500.png", "arrow_back")
    if (!this.arrowForwardIcon) this.arrowForwardIcon = this.loadIcon("../Icons/arrow_forward.png", "arrow_forward")
    if (!this.replayIcon) this.replayIcon = this.loadIcon("../Icons/replay.png", "replay")
    if (!this.micIcon) this.micIcon = this.loadIcon("../Icons/mic.png", "mic")
  }

  private loadIcon(path: string, name: string): Texture | undefined {
    try {
      const tex = requireAsset(path) as Texture
      if (tex) return tex
    } catch (e) {
      // fall through to text-only
    }
    print("[SteadyTraceTableControlsUI] icon " + name + " unavailable; text-only")
    this.textOnlyFallbacks.push(name)
    return undefined
  }
}
