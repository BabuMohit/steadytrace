/**
 * SteadyTraceTableControlsUI — passive view for the table-edge controls.
 *
 * Owns: BackButton (TableControls_Back), NextButton + ShowMeButton (TableControls_Next),
 * the round MicButton + its status line (TableControls_VoiceHint), and the "Voice commands" panel
 * that opens in the middle of the view when the mic is tapped.
 * Must not: hold domain state. It renders what Main pushes (enabled flags, hint text)
 * and reports intent through onNext / onBack / onShowMe / onMic.
 */
import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {IconLayout} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {CursorMode} from "InteractionKit.lspkg/Components/Interaction/InteractorCursor/InteractorCursor"
import {CursorControllerProvider} from "InteractionKit.lspkg/Providers/CursorControllerProvider/CursorControllerProvider"
import {InteractorEvent} from "InteractionKit.lspkg/Core/Interactor/InteractorEvent"
import {UI_ACTIVE, UI_CARD, UI_TEXT, liftOverScene, styleTabletopButton} from "./SteadyTraceUIStyle"
import {
  addButton,
  addIconButton,
  applyTextRole,
  Button,
  contentHost,
  dynamicText,
  ElementContent,
  FlexAlign,
  FlexJustify,
  flexColumn,
  flexRow,
  makeCardRect,
  obj,
  roleSize
} from "./UIKitHelpers"

const ROOT_BACK = "TableControls_Back"
const ROOT_NEXT = "TableControls_Next"
/** Anchor on the board between Next and the mic (child of TableControls_Next in the scene). */
const ROOT_SHOW_ME = "TableControls_ShowMe"
const ROOT_HINT = "TableControls_VoiceHint"

/**
 * Label sizes, given as the "viewing distance" the type scale is computed for (bigger = larger text).
 * The controls are read from ~45 cm, but text sized for that was too small on the see-through display;
 * these read clearly, and styleTabletopButton makes the labels bold.
 */
const BUTTON_TEXT_DIST_CM = 150
const SHOW_ME_TEXT_DIST_CM = 90
const CAPTION_DIST_CM = 120

const BIG_BTN_CM = 7
/** Show again: a bar as wide as Next, right under it on the board (icon left of the label). */
const SHOW_ME_W_CM = 7
const SHOW_ME_H_CM = 3.6
/** Nudge toward Next (local +Y) so the gap to the mic below is comfortable. */
const SHOW_ME_NUDGE = new vec3(0, 0.8, 0)

/**
 * Round mic button with a short status line to its RIGHT (local +X, over the open table like Show me).
 * The root is tilted -70°, so anything toward local -Y sinks into the board; the group is also lifted
 * a little off the board (local +Z = up out of the plane) so the circle is never clipped.
 */
const MIC_CM = 5
const MIC_ICON_CM = 2.4
const MIC_CAPTION_W_CM = 11
const MIC_CAPTION_H_CM = 2
const MIC_CAPTION_GAP_CM = 0.8
const MIC_LIFT = new vec3(0, 1.0, 1.0)

/** Caption under the mic when idle. The full command list lives in the Voice commands panel. */
const MIC_CAPTION = "Voice"
const MIC_CAPTION_OFF = "Voice off"
const DEFAULT_HINT = "Say: Next · Back · Show again · Thicker · Fade"
const HINT_COLOR = UI_TEXT // #F5F7FA
const HINT_COLOR_DIM = new vec4(0.961, 0.969, 0.98, 0.6) // voice unavailable: same off-white, dimmed
const CARD_TEXT_LIFT_CM = 0.1

/**
 * Voice commands panel: head-locked in the middle of the view while open (lazy follow), 60 cm away.
 * Kept small and light for a see-through display: 17 x 11.5 cm at 60 cm = 16 x 11 degrees of the 36.6 degree
 * view, a faint backing (the room stays visible), and text sized for comfortable reading, not a billboard.
 */
const PANEL_W_CM = 17
const PANEL_H_CM = 11.5
const PANEL_AHEAD_CM = 60
const PANEL_TEXT_DIST_CM = 68
const PANEL_FOLLOW_RATE = 6
/** The panel closes by itself after this long (or tap the mic again). Voice activity keeps it open. */
const PANEL_OPEN_S = 15
const PANEL_COLOR = new vec4(UI_CARD.x, UI_CARD.y, UI_CARD.z, 0.45)
const PANEL_LIFT_WINDOW_S = 1.0
const VOICE_COMMANDS: [string, string][] = [
  ["Next", "go to the next part"],
  ["Back", "go back one part"],
  ["Show again", "replay the path"],
  ["Thicker", "make the line wider"],
  ["Fade", "make the line lighter"],
]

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

  @input
  @allowUndefined
  @hint("Cursor shown while hovering the mic (a palm: tap me)")
  palmCursorIcon: Texture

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
   * Temporary voice status shown in place of the caption until heardUntil:
   *   "heard" — cyan "Heard: Next" confirmation (has priority while it shows)
   *   "live"  — off-white live transcript while the user is speaking ("…next")
   *   "info"  — "Listening…" after a mic tap, or "Not a command: …"
   */
  private heardText = ""
  private heardUntil = -1
  private heardKind: "heard" | "live" | "info" = "heard"
  private heardColor: vec4 = UI_ACTIVE

  private onMicEvent = new Event<void>()
  /** Fired when the round microphone button is tapped. */
  public readonly onMic: PublicApi<void> = this.onMicEvent.publicApi()

  // ─── Built elements ──────────────────────────────────────────────────────
  private backButton: Button | null = null
  private nextButton: Button | null = null
  private showMeButton: Button | null = null
  private hintContent: SceneObject | null = null
  private hintTextComp: Text | null = null
  private micContent: ElementContent | null = null

  private panel: SceneObject | null = null
  private panelStatus: Text | null = null
  private panelOpen = false
  private panelCloseAt = -1
  private panelPlaced = false
  private panelLifted = new Set<BaseMeshVisual>()
  private panelLiftUntil = -1
  private camera: SceneObject | null = null
  private micHoverWired = false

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

    this.createEvent("UpdateEvent").bind(() => {
      // Expire the voice confirmation flash.
      if (this.heardUntil >= 0 && getTime() >= this.heardUntil) {
        this.heardUntil = -1
        this.heardText = ""
        this.applyHint()
      }
      this.updatePanel()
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
   * Flash a voice-command confirmation ("Heard: Next") in bright cyan under the mic, then
   * restore the normal caption after `seconds`. A new flash replaces and restarts the current one.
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

  /** Text actually rendered under the mic right now. */
  public getRenderedHintText(): string {
    return this.hintTextComp && !isNull(this.hintTextComp) ? this.hintTextComp.text : ""
  }

  /** Colour actually rendered under the mic right now. */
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

  /** true while the Voice commands panel is open in the middle of the view. */
  public isVoicePanelOpen(): boolean {
    return this.panelOpen
  }

  /** Commands listed in the Voice commands panel. */
  public getVoiceCommandList(): string[] {
    return VOICE_COMMANDS.map((c) => c[0])
  }

  /** Text of the panel's status line ("Listening…", "Heard: Next"), or "" when the panel is not built. */
  public getVoicePanelStatus(): string {
    return this.panelStatus && !isNull(this.panelStatus) ? this.panelStatus.text : ""
  }

  /** Open / close the Voice commands panel (also what tapping the mic does). */
  public setVoicePanelOpen(open: boolean): void {
    if (open === this.panelOpen) {
      if (open) this.panelCloseAt = getTime() + PANEL_OPEN_S
      return
    }
    this.panelOpen = open
    if (open) {
      this.ensurePanel()
      this.panelPlaced = false
      this.panelCloseAt = getTime() + PANEL_OPEN_S
      this.panelLiftUntil = getTime() + PANEL_LIFT_WINDOW_S
    }
    if (this.panel && !isNull(this.panel)) this.panel.enabled = open
    this.applyHint()
    if (open) this.updatePanel()
  }

  // ─── Build ───────────────────────────────────────────────────────────────

  private buildBack(root: SceneObject): void {
    new CanvasController(root).ensure(new vec2(BIG_BTN_CM, BIG_BTN_CM))
    const host = contentHost(root, "BackContent")
    const column = flexColumn(host, BIG_BTN_CM, BIG_BTN_CM, {
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })
    this.backButton = this.makeButton(column, "Back", "BackButton", BIG_BTN_CM, BIG_BTN_CM, this.arrowBackIcon, 2.0, () => {
      if (this.backEnabled) this.onBackEvent.invoke()
    })
    this.backButton.onInitialized.add(() => this.applyButton(this.backButton, this.backEnabled))
  }

  private buildNext(root: SceneObject): void {
    new CanvasController(root).ensure(new vec2(BIG_BTN_CM, BIG_BTN_CM))
    const host = contentHost(root, "NextContent")
    const column = flexColumn(host, BIG_BTN_CM, BIG_BTN_CM, {
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })
    this.nextButton = this.makeButton(column, "Next", "NextButton", BIG_BTN_CM, BIG_BTN_CM, this.arrowForwardIcon, 2.0, () => {
      if (this.nextEnabled) this.onNextEvent.invoke()
    })
    this.nextButton.onInitialized.add(() => this.applyButton(this.nextButton, this.nextEnabled))

    // Show again sits on the board right under Next, between Next and the mic (its own scene anchor).
    const anchor = this.resolveRoot(undefined, ROOT_SHOW_ME)
    const smRoot = anchor ?? root
    new CanvasController(smRoot).ensure(new vec2(SHOW_ME_W_CM, SHOW_ME_H_CM + 2))
    const smHost = obj(smRoot, "ShowMeContent", SHOW_ME_NUDGE)
    const smColumn = flexColumn(smHost, SHOW_ME_W_CM, SHOW_ME_H_CM, {
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })
    this.showMeButton = this.makeButton(smColumn, "Show again", "ShowMeButton", SHOW_ME_W_CM, SHOW_ME_H_CM, this.replayIcon, 1.3, () => {
      if (this.showMeEnabled) this.onShowMeEvent.invoke()
    })
    this.showMeButton.onInitialized.add(() => this.applyButton(this.showMeButton, this.showMeEnabled))
  }

  private makeButton(
    parent: SceneObject,
    label: string,
    stableName: string,
    widthCM: number,
    heightCM: number,
    icon: Texture | undefined,
    iconSizeCM: number,
    onClick: () => void
  ): Button {
    const square = Math.abs(widthCM - heightCM) < 0.01
    const result = addButton(parent, label, widthCM, heightCM, onClick, {
      variant: BUTTON_VARIANT,
      leadingIcon: icon
    })
    result.button.getSceneObject().name = stableName
    styleTabletopButton(result.button, result.content)
    // Large, bold label. Square faces stack the icon on top; the Show again bar puts it on the left.
    result.content.textSize = roleSize("Button", square ? BUTTON_TEXT_DIST_CM : SHOW_ME_TEXT_DIST_CM)
    if (icon) {
      result.content.iconLayout = square ? IconLayout.Top : IconLayout.Left
      result.content.leadingIconSize = iconSizeCM
      result.content.spacing = square ? 0.4 : 0.3
    }
    return result.button
  }

  /**
   * Round mic button with a short status line under it ("Voice", "Listening…", "Heard: Next").
   * Tapping it restarts listening (Main, via onMic) and opens / closes the Voice commands panel.
   */
  private buildHint(root: SceneObject): void {
    const rowW = MIC_CM + MIC_CAPTION_GAP_CM + MIC_CAPTION_W_CM
    new CanvasController(root).ensure(new vec2(2 * rowW, MIC_CM + 2))

    // Keep the circle centred on the root; the caption sits to its right (local +X).
    const host = obj(root, "VoiceHint", MIC_LIFT.add(new vec3(rowW / 2 - MIC_CM / 2, 0, 0)))
    this.hintContent = host
    const column = flexRow(host, rowW, MIC_CM, {
      gap: MIC_CAPTION_GAP_CM,
      justify: FlexJustify.Start,
      align: FlexAlign.Center
    })

    if (this.micIcon) {
      const mic = addIconButton(column, this.micIcon, MIC_CM, () => this.onMicTapped(), {
        variant: {shape: "Round", style: "Primary"},
        iconScale: MIC_ICON_CM / MIC_CM
      })
      mic.button.getSceneObject().name = "MicButton"
      styleTabletopButton(mic.button, mic.content)
      this.micContent = mic.content
      this.wireMicHover(mic.button)
      mic.button.onInitialized.add(() => this.wireMicHover(mic.button))
    } else {
      const mic = addButton(column, "Voice", MIC_CM, MIC_CM, () => this.onMicTapped(), {
        variant: {shape: "Round", style: "Primary"}
      })
      mic.button.getSceneObject().name = "MicButton"
      styleTabletopButton(mic.button, mic.content)
      mic.content.textSize = roleSize("Button", SHOW_ME_TEXT_DIST_CM)
      this.micContent = mic.content
    }

    const txt = dynamicText(column, MIC_CAPTION, "Caption", MIC_CAPTION_W_CM, MIC_CAPTION_H_CM, HINT_COLOR)
    applyTextRole(txt, "Caption", CAPTION_DIST_CM)
    ;(txt as Text & {weight?: number}).weight = 700
    txt.horizontalAlignment = HorizontalAlignment.Left
    txt.getSceneObject().name = "VoiceHintText"
    this.hintTextComp = txt
  }

  /** While a hand / pointer hovers the mic, its cursor becomes a palm: "this is something to tap". */
  private wireMicHover(button: Button): void {
    if (this.micHoverWired || !this.palmCursorIcon) return
    const interactable = button.getSceneObject().getComponent(Interactable.getTypeName()) as Interactable | null
    if (!interactable) return
    this.micHoverWired = true
    const setCursor = (e: InteractorEvent, palm: boolean): void => {
      try {
        const cursor = CursorControllerProvider.getInstance().getCursorByInteractor(e.interactor)
        if (!cursor) return
        if (palm) {
          cursor.customTexture = this.palmCursorIcon
          cursor.cursorMode = CursorMode.Custom
        } else {
          cursor.cursorMode = CursorMode.Auto
        }
      } catch (err) {
        // Cursor customisation is cosmetic; never let it break the button.
      }
    }
    interactable.onHoverEnter.add((e) => setCursor(e, true))
    interactable.onHoverExit.add((e) => setCursor(e, false))
  }

  private onMicTapped(): void {
    this.setVoicePanelOpen(!this.panelOpen)
    this.onMicEvent.invoke()
  }

  // ─── Voice commands panel (middle of the view) ────────────────────────────

  private ensurePanel(): void {
    if (this.panel && !isNull(this.panel)) return
    const root = global.scene.createSceneObject("VoiceCommandsPanel")
    this.panel = root
    new CanvasController(root).ensure(new vec2(PANEL_W_CM, PANEL_H_CM))
    makeCardRect(obj(root, "VoicePanelBacking"), PANEL_W_CM, PANEL_H_CM, {color: PANEL_COLOR})

    const layer = obj(root, "VoicePanelLayer", new vec3(0, 0, CARD_TEXT_LIFT_CM))
    const padX = 1.2
    const innerW = PANEL_W_CM - 2 * padX
    const column = flexColumn(layer, PANEL_W_CM, PANEL_H_CM, {
      gap: 0.15,
      padX: padX,
      padY: 0.6,
      justify: FlexJustify.Center,
      align: FlexAlign.Stretch
    })

    const title = dynamicText(column, "Say one of these", "Headline2", innerW, 1.5, UI_TEXT)
    applyTextRole(title, "Headline2", PANEL_TEXT_DIST_CM)
    title.getSceneObject().name = "VoicePanelTitle"

    const cmdW = 4.8
    const gap = 0.3
    const rowH = 1.25
    for (const [cmd, meaning] of VOICE_COMMANDS) {
      const row = flexRow(column, innerW, rowH, {gap: gap, justify: FlexJustify.Start, align: FlexAlign.Center})
      const c = dynamicText(row, cmd, "Subheadline", cmdW, rowH, UI_ACTIVE)
      applyTextRole(c, "Subheadline", PANEL_TEXT_DIST_CM)
      ;(c as Text & {weight?: number}).weight = 700
      c.horizontalAlignment = HorizontalAlignment.Left
      c.getSceneObject().name = "VoiceCmd_" + cmd.replace(" ", "")
      const m = dynamicText(row, meaning, "Body", innerW - cmdW - gap, rowH, UI_TEXT)
      applyTextRole(m, "Body", PANEL_TEXT_DIST_CM)
      ;(m as Text & {weight?: number}).weight = 600
      m.horizontalAlignment = HorizontalAlignment.Left
    }

    const status = dynamicText(column, "", "Body", innerW, 1.2, UI_ACTIVE)
    applyTextRole(status, "Body", PANEL_TEXT_DIST_CM)
    ;(status as Text & {weight?: number}).weight = 700
    status.getSceneObject().name = "VoicePanelStatus"
    this.panelStatus = status
    const close = dynamicText(column, "Tap the mic to close", "Caption", innerW, 1.0, HINT_COLOR_DIM)
    applyTextRole(close, "Caption", PANEL_TEXT_DIST_CM)

    root.enabled = false
  }

  private updatePanel(): void {
    const panel = this.panel
    if (!this.panelOpen || !panel || isNull(panel)) return
    if (this.panelCloseAt >= 0 && getTime() >= this.panelCloseAt) {
      this.setVoicePanelOpen(false)
      return
    }
    // See-through, and drawn after the scene (UIKit builds some visuals a few frames late).
    if (this.panelLiftUntil >= 0) {
      liftOverScene(panel, this.panelLifted)
      if (getTime() >= this.panelLiftUntil) this.panelLiftUntil = -1
    }
    const cam = this.findCamera()
    if (!cam) return
    const ct = cam.getTransform()
    const eye = ct.getWorldPosition()
    const fwd = ct.getWorldRotation().multiplyVec3(new vec3(0, 0, -1))
    const target = eye.add(fwd.uniformScale(PANEL_AHEAD_CM))
    const t = panel.getTransform()
    const pos = this.panelPlaced
      ? vec3.lerp(t.getWorldPosition(), target, 1 - Math.exp(-getDeltaTime() * PANEL_FOLLOW_RATE))
      : target
    this.panelPlaced = true
    t.setWorldPosition(pos)
    const toEye = eye.sub(pos)
    if (toEye.length > 1e-3) t.setWorldRotation(quat.lookAt(toEye.normalize(), vec3.up()))
  }

  private findCamera(): SceneObject | null {
    if (this.camera && !isNull(this.camera)) return this.camera
    const count = global.scene.getRootObjectsCount()
    for (let i = 0; i < count; i++) {
      const found = this.findByName(global.scene.getRootObject(i), "Camera Object")
      if (found) {
        this.camera = found
        return found
      }
    }
    return null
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
        this.hintTextComp.text = this.hintAvailable ? MIC_CAPTION : MIC_CAPTION_OFF
        this.hintTextComp.textFill.color = this.hintAvailable ? HINT_COLOR : HINT_COLOR_DIM
      }
    }
    // The open panel mirrors the voice status, and stays open while the user is talking to it.
    if (this.panelStatus && !isNull(this.panelStatus)) {
      this.panelStatus.text = flashing
        ? this.heardText
        : this.hintAvailable ? "Listening…" : "Voice is off — use the buttons"
      this.panelStatus.textFill.color = flashing ? this.heardColor : this.hintAvailable ? UI_ACTIVE : HINT_COLOR_DIM
    }
    if (this.panelOpen && flashing) this.panelCloseAt = Math.max(this.panelCloseAt, getTime() + 6)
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
    if (!this.palmCursorIcon) this.palmCursorIcon = this.loadIcon("../Icons/back_hand.png", "back_hand")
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
