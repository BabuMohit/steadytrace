// SteadyTraceOnboardingUI.ts — the welcome + "find your paper" card shown before the session.
//
// Passive: renders what Main pushes (showWelcome / showPlacePaper / setSearchState / flashHeard / hide)
// and reports intent (onContinue, onStart). Positioning of the card in the world is the PaperPlacer's job.
// Same palette as the tabletop controls (SteadyTraceUIStyle): off-white text on a charcoal card, cyan accents.

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {
  obj,
  flexColumn,
  flexRow,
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
import {UI_ACTIVE, UI_CARD, UI_TEXT, styleTabletopButton} from "./SteadyTraceUIStyle"

const ROOT_NAME = "OnboardingCard"
/**
 * The card is shown at 65 cm (PaperPlacer) at scale 1; text is sized for 100 cm so it reads ~1.5x larger
 * than the standard type scale (easy reading). 20 x 14.5 cm at 65 cm = 17.5° x 12.7° — well inside the 36.6° view.
 */
const VIEW_DIST_CM = 100

const CARD_W = 20
const CARD_H = 14.5
const PAD_X = 1.4
const PAD_Y = 0.7
const GAP = 0.3
const INNER_W = CARD_W - 2 * PAD_X

const TITLE_H = 2.4
const BODY_H = 3.4
const STATUS_H = 1.4
const BUTTON_ROW_H = 3.2
const BUTTON_W = 9
const BUTTON_H = 3
const HINT_H = 1.2
const CONTENT_OVER_CARD_Z = 0.1

const TEXT_HINT = new vec4(0.72, 0.76, 0.8, 1)
/** Same charcoal as the other panels, but lighter (75% vs 92%) so the room and the paper show through. */
const CARD_COLOR = new vec4(UI_CARD.x, UI_CARD.y, UI_CARD.z, 0.75)
/**
 * Draw the card after the scene. It is see-through, so anything behind it (the paper, the table) must
 * already be drawn when it blends — otherwise the card's depth hides whatever renders later.
 */
const CARD_RENDER_ORDER_LIFT = 200
/** UIKit builds some button visuals a few frames after build(); keep lifting new ones this long. */
const LIFT_WINDOW_S = 1.0

export type OnboardingStep = "welcome" | "place" | "hidden"
/** Paper-step status: no surface yet / a surface but too far away / at the table, holding still to lock. */
export type SearchState = "searching" | "far" | "holding"

/** Short, encouraging notes — calm and adult, never patronising. One is shown per session. */
export const POSITIVE_NOTES: string[] = [
  "Every line you trace helps your hand and brain reconnect.",
  "Slow and steady is perfect. There is no rush today.",
  "Small steps add up. You are doing the work that matters.",
  "Your effort today builds the control of tomorrow.",
  "Take your time — every attempt counts.",
]

@component
export class SteadyTraceOnboardingUI extends BaseScriptComponent {
  @input
  @allowUndefined
  onboardingCardRoot: SceneObject

  private onContinueEvent = new Event<void>()
  public readonly onContinue: PublicApi<void> = this.onContinueEvent.publicApi()
  private onStartEvent = new Event<void>()
  public readonly onStart: PublicApi<void> = this.onStartEvent.publicApi()

  private host: SceneObject | null = null
  private titleText: Text | null = null
  private bodyText: Text | null = null
  private statusText: Text | null = null
  private hintText: Text | null = null
  private button: Button | null = null
  private buttonLabel: ElementContent | null = null

  private step: OnboardingStep = "hidden"
  private hintDefault = ""
  private heardUntil = -1
  private lifted = new Set<BaseMeshVisual>()
  private liftUntil = -1

  onAwake(): void {
    const root = this.resolveRoot()
    if (!root) {
      print(`[SteadyTraceOnboardingUI] root ${ROOT_NAME} not found`)
      return
    }
    this.build(root)
    this.liftUntil = getTime() + LIFT_WINDOW_S
    this.createEvent("UpdateEvent").bind(() => {
      if (this.liftUntil >= 0) {
        this.liftRenderOrder(root)
        if (getTime() >= this.liftUntil) this.liftUntil = -1
      }
      if (this.heardUntil >= 0 && getTime() >= this.heardUntil) {
        this.heardUntil = -1
        this.setHint(this.hintDefault, TEXT_HINT)
      }
    })
  }

  // ─── Public API ──────────────────────────────────────────────────────────

  public showWelcome(note: string): void {
    this.step = "welcome"
    this.setTexts("Welcome back", note, "")
    this.hintDefault = "Pinch Continue, or say “Continue”"
    this.setHint(this.hintDefault, TEXT_HINT)
    this.applyStep()
  }

  public showPlacePaper(): void {
    this.step = "place"
    this.setTexts(
      "Let’s find your paper",
      "Sit at your table and look at your paper.\nIt locks on by itself.",
      "Looking for your table…"
    )
    this.hintDefault = "Or pinch Start / say “Start” to place it now"
    this.setHint(this.hintDefault, TEXT_HINT)
    this.applyStep()
  }

  public setSearchState(state: SearchState): void {
    if (this.step !== "place" || !this.statusText) return
    this.statusText.text =
      state === "holding" ? "Found your paper ✓  Hold still…"
        : state === "far" ? "Table seen — come a little closer"
          : "Looking for your table…"
    this.statusText.textFill.color = state === "holding" ? UI_ACTIVE : TEXT_HINT
  }

  /** Cyan "Heard: Start" confirmation in the hint line. */
  public flashHeard(label: string, seconds: number): void {
    this.setHint("Heard: " + label, UI_ACTIVE)
    this.heardUntil = getTime() + seconds
  }

  public hide(): void {
    this.step = "hidden"
    this.applyStep()
  }

  // LEAF getters
  public getStep(): OnboardingStep { return this.step }
  public getTitle(): string { return this.titleText ? this.titleText.text : "" }
  public getBody(): string { return this.bodyText ? this.bodyText.text : "" }
  public getStatus(): string { return this.statusText ? this.statusText.text : "" }
  public getHint(): string { return this.hintText ? this.hintText.text : "" }

  // ─── Build ───────────────────────────────────────────────────────────────

  private build(root: SceneObject): void {
    new CanvasController(root).ensure(new vec2(CARD_W, CARD_H))
    const host = obj(root, "OnboardingContent")
    this.host = host
    makeCardRect(obj(host, "OnboardingBacking"), CARD_W, CARD_H, {color: CARD_COLOR})

    const layer = obj(host, "OnboardingLayer", new vec3(0, 0, CONTENT_OVER_CARD_Z))
    const column = flexColumn(layer, CARD_W, CARD_H, {
      gap: GAP,
      padX: PAD_X,
      padY: PAD_Y,
      justify: FlexJustify.Center,
      align: FlexAlign.Stretch
    })

    this.titleText = this.text(column, "", "Headline1", TITLE_H, UI_TEXT)
    this.titleText.getSceneObject().name = "OnboardingTitle"
    this.bodyText = this.text(column, "", "Subheadline", BODY_H, UI_TEXT)
    this.bodyText.getSceneObject().name = "OnboardingBody"
    this.statusText = this.text(column, "", "Body", STATUS_H, TEXT_HINT)
    this.statusText.getSceneObject().name = "OnboardingStatus"

    // One centred button whose label (and object name, for tests) follows the step: Continue → Start.
    const row = flexRow(column, INNER_W, BUTTON_ROW_H, {justify: FlexJustify.Center, align: FlexAlign.Center})
    const b = addButton(row, "Continue", BUTTON_W, BUTTON_H, () => {
      if (this.step === "welcome") this.onContinueEvent.invoke()
      else if (this.step === "place") this.onStartEvent.invoke()
    }, {role: "Button", variant: {shape: "Rectangle", style: "Primary"}})
    this.finishButton(b.button, b.content)
    this.button = b.button
    this.buttonLabel = b.content

    this.hintText = this.text(column, "", "Caption", HINT_H, TEXT_HINT)
    this.hintText.getSceneObject().name = "OnboardingHint"

    this.applyStep()
  }

  /** Raise every visual under the card (keeping their relative order) so the card draws last, without depth. */
  private liftRenderOrder(o: SceneObject): void {
    const visuals = o.getComponents("Component.BaseMeshVisual") as BaseMeshVisual[]
    for (const v of visuals) {
      if (this.lifted.has(v)) continue
      this.lifted.add(v)
      v.setRenderOrder(v.getRenderOrder() + CARD_RENDER_ORDER_LIFT)
      // A see-through card must not write depth, or it hides whatever is drawn behind it.
      const mv = v as BaseMeshVisual & {mainMaterial?: Material}
      if (mv.mainMaterial) {
        try {
          const pass = mv.mainMaterial.mainPass
          pass.depthWrite = false
          // UIKit's squircle materials ship with blending off: they overwrite whatever lens content is
          // behind them (only the passthrough world shows through). Blend so the paper shows through too.
          if (mv.mainMaterial.name.indexOf("Squircle") >= 0) pass.blendMode = BlendMode.Normal
        } catch (e) { /* not all passes expose these */ }
      }
    }
    for (let i = 0; i < o.getChildrenCount(); i++) this.liftRenderOrder(o.getChild(i))
  }

  private text(column: SceneObject, value: string, role: "Headline1" | "Subheadline" | "Body" | "Caption", h: number, color: vec4): Text {
    const t = dynamicText(column, value, role, INNER_W, h, color)
    applyTextRole(t, role, VIEW_DIST_CM)
    // Long notes wrap inside the card instead of running past its edges.
    t.horizontalOverflow = HorizontalOverflow.Wrap
    t.verticalOverflow = VerticalOverflow.Shrink
    return t
  }

  private finishButton(btn: Button, content: ElementContent): void {
    content.textSize = roleSize("Button", VIEW_DIST_CM)
    styleTabletopButton(btn, content)
  }

  private setTexts(title: string, body: string, status: string): void {
    if (this.titleText) this.titleText.text = title
    if (this.bodyText) this.bodyText.text = body
    if (this.statusText) {
      this.statusText.text = status
      this.statusText.textFill.color = TEXT_HINT
    }
  }

  private setHint(value: string, color: vec4): void {
    if (!this.hintText) return
    this.hintText.text = value
    this.hintText.textFill.color = color
  }

  private applyStep(): void {
    if (this.host && !isNull(this.host)) this.host.enabled = this.step !== "hidden"
    const label = this.step === "place" ? "Start" : "Continue"
    if (this.button && !isNull(this.button)) {
      this.button.getSceneObject().name = label + "Button"
      this.button.inactive = this.step === "hidden"
    }
    if (this.buttonLabel && !isNull(this.buttonLabel) && this.buttonLabel.text !== label) this.buttonLabel.text = label
  }

  private resolveRoot(): SceneObject | null {
    if (this.onboardingCardRoot && !isNull(this.onboardingCardRoot)) return this.onboardingCardRoot
    return this.getSceneObject()
  }
}
