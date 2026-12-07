// SteadyTraceControlsStripUI — passive view for the three controls-strip panels that lie tilted on the
// table beyond the paper's far edge:
//   ControlsStrip_Switcher : assignment buttons "1".."4" (exclusive, UIKit ToggleGroup)
//   ControlsStrip_Guide    : opacity Slider + percent label | Wide / Medium / Fine width toggles (ToggleGroup)
//   ControlsStrip_Sync     : Sync button + hidden status note below it (local -Y, user-near side)
//
// The module holds no domain state: it renders what Main pushes and reports user intent through events.
// Programmatic setters (setSelectedAssignment / setOpacity / setWidth) never echo an event.
// Re-tapping the already-selected toggle keeps it on and emits NOTHING (ToggleGroup re-asserts it
// with a non-explicit write, which does not fire onToggleSelected).

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {Slider} from "UIKit.lspkg/Scripts/Components/Slider/Slider"
import {ToggleGroup} from "UIKit.lspkg/Scripts/Components/Toggle/ToggleGroup"
import {ToggleSelectedArgs} from "UIKit.lspkg/Scripts/Components/Toggle/BaseToggleGroup"
import {IconLayout, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {GuideWidth} from "./SteadyTraceTypes"
import {UI_CARD, UI_TEXT, styleTabletopButton, styleTabletopSlider} from "./SteadyTraceUIStyle"
import {
  obj,
  flexRow,
  flexColumn,
  flexChild,
  dynamicText,
  addButton,
  makeCardRect,
  roleSize,
  applyTextRole,
  addContentToElement,
  Button,
  ElementContent,
  FlexItem,
  FlexLayout,
  FlexAlign,
  FlexJustify
} from "./UIKitHelpers"

/**
 * Label sizes, as the "viewing distance" the type scale is computed for (bigger = larger text). The strip
 * is read from ~55 cm, but at that size labels were too small to read on the see-through display, so
 * they are sized as if read from much further away, and bold (styleTabletopButton).
 */
const LABEL_DIST_CM = 115
const NUMBER_DIST_CM = 140
const CAPTION_DIST_CM = 110
const CARD_BG = UI_CARD // #1E222A tray
const TEXT_PRIMARY = UI_TEXT // #F5F7FA
const TEXT_HINT = UI_TEXT // #F5F7FA (was dim grey)
/** Content lift over a RoundedRectangle card (doctrine: +0.1 cm). */
const CARD_CONTENT_Z = 0.1

const SWITCHER_SIZE = new vec2(9.2, 3.5)
const GUIDE_SIZE = new vec2(22, 3.5)
const SYNC_SIZE = new vec2(4, 3.5)
const NOTE_SIZE = new vec2(16, 1.5)
const NOTE_GAP = 0.4

const ASSIGNMENT_COUNT = 3
const ASSIGNMENT_BTN = 2.6
const WIDTHS: GuideWidth[] = ["wide", "medium", "fine"]
const WIDTH_LABELS = ["Wide", "Medium", "Fine"]
const WIDTH_NAMES = ["WidthWide", "WidthMedium", "WidthFine"]
// Width budgets at the "Button" role scaled to 55 cm (half the 110 cm budget: 4 chars ~2.75, 6 chars ~3.75).
const WIDTH_BTN_W = [2.75, 3.75, 2.75]
const WIDTH_BTN_H = 2.4

const OPACITY_MIN = 0.2
const OPACITY_MAX = 1.0
const DEFAULT_NOTE = "Offline – using today's saved series"

@component
export class SteadyTraceControlsStripUI extends BaseScriptComponent {
  @input
  @allowUndefined
  switcherRoot: SceneObject

  @input
  @allowUndefined
  guideRoot: SceneObject

  @input
  @allowUndefined
  syncRoot: SceneObject

  @input
  @allowUndefined
  opacityIcon: Texture

  @input
  @allowUndefined
  lineWeightIcon: Texture

  @input
  @allowUndefined
  syncIcon: Texture

  // ─── Events (class fields: exist before onAwake) ───────────────────────────
  private onSelectAssignmentEvent = new Event<number>()
  public readonly onSelectAssignment: PublicApi<number> = this.onSelectAssignmentEvent.publicApi()

  private onOpacityChangedEvent = new Event<number>()
  public readonly onOpacityChanged: PublicApi<number> = this.onOpacityChangedEvent.publicApi()

  private onWidthSelectedEvent = new Event<GuideWidth>()
  public readonly onWidthSelected: PublicApi<GuideWidth> = this.onWidthSelectedEvent.publicApi()

  private onSyncEvent = new Event<void>()
  public readonly onSync: PublicApi<void> = this.onSyncEvent.publicApi()

  // ─── Pushed view state (cached so setters work before/after build/init) ────
  private assignmentLabels: string[] = ["1", "2", "3", "4"]
  private selectedAssignment = 0
  private opacity = 1.0
  private width: GuideWidth = "wide"
  private widthEnabled = true
  private syncStatusText = DEFAULT_NOTE
  private syncStatusVisible = false
  private syncBusy = false

  // ─── Built elements ─────────────────────────────────────────────────────────
  private assignmentButtons: Button[] = []
  private assignmentContents: ElementContent[] = []
  private assignmentGroup: ToggleGroup | null = null
  private widthButtons: Button[] = []
  private widthGroup: ToggleGroup | null = null
  private slider: Slider | null = null
  private opacityLabel: Text | null = null
  private suppressSliderEvent = false
  private syncButton: Button | null = null
  private syncContent: ElementContent | null = null
  private syncNote: Text | null = null
  private syncNoteHost: SceneObject | null = null

  onAwake(): void {
    this.resolveIcons()

    const switcher = this.resolveRoot(this.switcherRoot, "ControlsStrip_Switcher")
    if (switcher) this.buildSwitcher(switcher)

    const guide = this.resolveRoot(this.guideRoot, "ControlsStrip_Guide")
    if (guide) this.buildGuide(guide)

    const sync = this.resolveRoot(this.syncRoot, "ControlsStrip_Sync")
    if (sync) this.buildSync(sync)

    this.applyAssignmentLabels()
    this.applySelectedAssignment()
    this.applyOpacity()
    this.applyWidth()
    this.applyWidthEnabled()
    this.applySyncStatus()
    this.applySyncBusy()
  }

  // ─── Public API ─────────────────────────────────────────────────────────────

  public setAssignmentLabels(labels: string[]): void {
    this.assignmentLabels = (labels ?? []).slice(0, ASSIGNMENT_COUNT)
    this.applyAssignmentLabels()
    this.applySelectedAssignment()
  }

  public setSelectedAssignment(index: number): void {
    this.selectedAssignment = Math.max(0, Math.min(ASSIGNMENT_COUNT - 1, Math.floor(index)))
    this.applySelectedAssignment()
  }

  public setOpacity(value: number): void {
    this.opacity = clampOpacity(value)
    this.applyOpacity()
  }

  public setWidth(width: GuideWidth): void {
    if (WIDTHS.indexOf(width) < 0) return
    this.width = width
    this.applyWidth()
  }

  public setWidthEnabled(enabled: boolean): void {
    this.widthEnabled = enabled
    this.applyWidthEnabled()
  }

  public setSyncStatus(text: string, visible: boolean): void {
    this.syncStatusText = text
    this.syncStatusVisible = visible
    this.applySyncStatus()
  }

  public setSyncBusy(busy: boolean): void {
    this.syncBusy = busy
    this.applySyncBusy()
  }

  // Added getters (LEAF-friendly).
  public getSelectedAssignment(): number {
    return this.selectedAssignment
  }

  public getOpacity(): number {
    return this.opacity
  }

  public getWidth(): GuideWidth {
    return this.width
  }

  public isSyncBusy(): boolean {
    return this.syncBusy
  }

  // ─── Build: Switcher ────────────────────────────────────────────────────────

  private buildSwitcher(root: SceneObject): void {
    this.ensureCanvas(root, SWITCHER_SIZE)
    const host = obj(root, "SwitcherContent")
    makeCardRect(host, SWITCHER_SIZE.x, SWITCHER_SIZE.y, {color: CARD_BG})
    const lift = obj(host, "SwitcherLift", new vec3(0, 0, CARD_CONTENT_Z))
    const row = flexRow(lift, SWITCHER_SIZE.x, SWITCHER_SIZE.y, {
      gap: 0.3,
      padX: 0.3,
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })

    const group = row.createComponent(ToggleGroup.getTypeName()) as ToggleGroup
    group.allowAllTogglesOff = false
    this.assignmentGroup = group

    for (let i = 0; i < ASSIGNMENT_COUNT; i++) {
      const built = addButton(row, String(i + 1), ASSIGNMENT_BTN, ASSIGNMENT_BTN, () => {}, {
        variant: {shape: "Rectangle", style: "Ghost"}
      })
      built.button.getSceneObject().name = "Assignment" + (i + 1)
      styleTabletopButton(built.button, built.content)
      built.content.textSize = roleSize("Button", NUMBER_DIST_CM)
      built.button.setIsToggleable(true) // pre-init: configure, no conversion warning
      built.button.isOn = i === this.selectedAssignment
      this.assignmentButtons.push(built.button)
      this.assignmentContents.push(built.content)
      group.registerToggleable(built.button, i)
    }

    group.onToggleSelected.add((args: ToggleSelectedArgs) => {
      const index = args.value as number
      if (typeof index !== "number") return
      this.selectedAssignment = index
      this.onSelectAssignmentEvent.invoke(index)
    })
  }

  // ─── Build: Guide (opacity + width) ─────────────────────────────────────────

  private buildGuide(root: SceneObject): void {
    this.ensureCanvas(root, GUIDE_SIZE)
    const host = obj(root, "GuideContent")
    makeCardRect(host, GUIDE_SIZE.x, GUIDE_SIZE.y, {color: CARD_BG})
    const lift = obj(host, "GuideLift", new vec3(0, 0, CARD_CONTENT_Z))
    const outer = flexRow(lift, GUIDE_SIZE.x, GUIDE_SIZE.y, {
      padX: 0.4,
      justify: FlexJustify.SpaceBetween,
      align: FlexAlign.Center
    })

    // Left group: opacity icon + slider + percent label (1.2 + 6.4 + 1.8 + 2*0.3 = 10.0 cm).
    const left = flexRow(outer, 10.0, 3.0, {gap: 0.3, justify: FlexJustify.Start, align: FlexAlign.Center})
    if (this.opacityIcon) {
      this.addIconCell(left, "OpacityIcon", this.opacityIcon, 1.2, 1.0)
    } else {
      flexChild(left, {w: 1.2, h: 1.2}, () => {})
    }

    const sliderObj = obj(left, "OpacitySlider")
    const slider = sliderObj.createComponent(Slider.getTypeName()) as Slider
    slider.size = new vec3(6.4, 1.2, 1)
    styleTabletopSlider(slider)
    const sliderItem = sliderObj.createComponent(FlexItem.getTypeName()) as FlexItem
    sliderItem.overrideWidth = 6.4
    sliderItem.overrideHeight = 1.2
    sliderItem.flexShrink = 0
    const leftFlex = left.getComponent(FlexLayout.getTypeName()) as FlexLayout | null
    if (leftFlex) leftFlex.addItems([sliderItem])
    slider.onValueChange.add((v: number) => {
      if (this.suppressSliderEvent) return
      this.opacity = clampOpacity(OPACITY_MIN + v * (OPACITY_MAX - OPACITY_MIN))
      this.updateOpacityLabel()
      this.onOpacityChangedEvent.invoke(this.opacity)
    })
    slider.onInitialized.add(() => this.applyOpacity())
    this.slider = slider

    const label = dynamicText(left, "100%", "Caption", 1.8, 1.4, TEXT_PRIMARY)
    applyTextRole(label, "Caption", CAPTION_DIST_CM)
    ;(label as Text & {weight?: number}).weight = 700
    label.getSceneObject().name = "OpacityLabel"
    this.opacityLabel = label

    // Right group: line-weight icon + Wide / Medium / Fine (1.0 + 2.75 + 3.75 + 2.75 + 3*0.2 = 10.85 cm).
    const right = flexRow(outer, 10.85, 3.0, {gap: 0.2, justify: FlexJustify.End, align: FlexAlign.Center})
    if (this.lineWeightIcon) {
      this.addIconCell(right, "LineWeightIcon", this.lineWeightIcon, 1.0, 0.9)
    } else {
      flexChild(right, {w: 1.0, h: 1.0}, () => {})
    }

    const group = right.createComponent(ToggleGroup.getTypeName()) as ToggleGroup
    group.allowAllTogglesOff = false
    this.widthGroup = group
    for (let i = 0; i < WIDTHS.length; i++) {
      const built = addButton(right, WIDTH_LABELS[i], WIDTH_BTN_W[i], WIDTH_BTN_H, () => {}, {
        variant: {shape: "Rectangle", style: "Ghost"},
        padX: 0.15
      })
      built.button.getSceneObject().name = WIDTH_NAMES[i]
      styleTabletopButton(built.button, built.content)
      built.content.textSize = roleSize("Button", LABEL_DIST_CM)
      built.button.setIsToggleable(true)
      built.button.isOn = WIDTHS[i] === this.width
      this.widthButtons.push(built.button)
      group.registerToggleable(built.button, WIDTHS[i])
    }
    group.onToggleSelected.add((args: ToggleSelectedArgs) => {
      const w = args.value as GuideWidth
      if (WIDTHS.indexOf(w) < 0) return
      this.width = w
      this.onWidthSelectedEvent.invoke(w)
    })
  }

  // ─── Build: Sync ────────────────────────────────────────────────────────────

  private buildSync(root: SceneObject): void {
    this.ensureCanvas(root, SYNC_SIZE)
    // Column: [Sync card 4 x 3.5][gap][note 16 x 1.5]. Offset once so the card cell stays centered on the
    // root's 4 x 3.5 footprint and the note hangs below it on the user-near (-Y) side.
    const columnH = SYNC_SIZE.y + NOTE_GAP + NOTE_SIZE.y
    const host = obj(root, "SyncContent", new vec3(0, -(columnH - SYNC_SIZE.y) / 2, 0))
    const column = flexColumn(host, NOTE_SIZE.x, columnH, {
      gap: NOTE_GAP,
      justify: FlexJustify.Start,
      align: FlexAlign.Center
    })

    // One button filling the whole Sync footprint (no separate card behind it): icon above a bold label,
    // the same face as the other table buttons.
    const built = addButton(column, "Sync", SYNC_SIZE.x, SYNC_SIZE.y, () => this.onSyncEvent.invoke(), {
      variant: {shape: "Rectangle", style: "Primary"},
      leadingIcon: this.syncIcon ?? undefined,
      padX: 0.15
    })
    built.button.getSceneObject().name = "SyncButton"
    styleTabletopButton(built.button, built.content)
    built.content.textSize = roleSize("Button", LABEL_DIST_CM)
    if (this.syncIcon) {
      built.content.iconLayout = IconLayout.Top
      built.content.leadingIconSize = 1.3
      built.content.spacing = 0.2
    }
    this.syncButton = built.button
    this.syncContent = built.content

    const note = dynamicText(column, this.syncStatusText, "Caption", NOTE_SIZE.x, NOTE_SIZE.y, TEXT_HINT)
    applyTextRole(note, "Caption", CAPTION_DIST_CM)
    note.getSceneObject().name = "SyncStatusNote"
    this.syncNote = note
    this.syncNoteHost = note.getSceneObject()
    this.syncNoteHost.enabled = false
  }

  // ─── Apply cached state ─────────────────────────────────────────────────────

  private applyAssignmentLabels(): void {
    for (let i = 0; i < this.assignmentButtons.length; i++) {
      const visible = i < this.assignmentLabels.length
      const so = this.assignmentButtons[i].getSceneObject()
      if (visible) {
        const text = this.assignmentLabels[i]
        if (this.assignmentContents[i].text !== text) this.assignmentContents[i].text = text
      }
      this.assignmentButtons[i].inactive = !visible
      if (so.enabled !== visible) so.enabled = visible
    }
  }

  private applySelectedAssignment(): void {
    if (this.assignmentButtons.length === 0) return
    const count = Math.max(1, Math.min(this.assignmentLabels.length, this.assignmentButtons.length))
    const index = Math.min(this.selectedAssignment, count - 1)
    // isOn = ... is a non-explicit write: ToggleGroup does not emit onToggleSelected -> silent.
    for (let i = 0; i < this.assignmentButtons.length; i++) {
      this.assignmentButtons[i].isOn = i === index
    }
    if (this.assignmentGroup) this.assignmentGroup.firstOnToggle = index
  }

  private applyOpacity(): void {
    this.updateOpacityLabel()
    const slider = this.slider
    if (!slider) return
    const v = Math.max(0, Math.min(1, (this.opacity - OPACITY_MIN) / (OPACITY_MAX - OPACITY_MIN)))
    this.suppressSliderEvent = true
    try {
      if (slider.initialized) {
        slider.resetToValue(v) // repositions knob, fires no onValueChange
      } else {
        slider.updateCurrentValue(v) // pre-init: stores value, no event
      }
    } finally {
      this.suppressSliderEvent = false
    }
  }

  private updateOpacityLabel(): void {
    if (this.opacityLabel) this.opacityLabel.text = Math.round(this.opacity * 100) + "%"
  }

  private applyWidth(): void {
    const index = WIDTHS.indexOf(this.width)
    for (let i = 0; i < this.widthButtons.length; i++) {
      this.widthButtons[i].isOn = i === index
    }
    if (this.widthGroup && index >= 0) this.widthGroup.firstOnToggle = index
  }

  private applyWidthEnabled(): void {
    for (const b of this.widthButtons) b.inactive = !this.widthEnabled
  }

  private applySyncStatus(): void {
    if (this.syncNote) this.syncNote.text = this.syncStatusText
    if (this.syncNoteHost) this.syncNoteHost.enabled = this.syncStatusVisible
  }

  private applySyncBusy(): void {
    if (this.syncButton) this.syncButton.inactive = this.syncBusy
    if (this.syncContent) {
      const text = this.syncBusy ? "…" : "Sync"
      if (this.syncContent.text !== text) this.syncContent.text = text
    }
  }

  // ─── Utilities ──────────────────────────────────────────────────────────────

  /** Standalone icon cell: ElementContent (leadingIcon only) + FlexItem on the same object. */
  private addIconCell(parent: SceneObject, name: string, icon: Texture, cellCM: number, iconCM: number): void {
    const so = obj(parent, name)
    const ec = addContentToElement(so, {
      leadingIcon: icon,
      textAlignment: TextAlignment.Center,
      sizeOverride: new vec2(cellCM, cellCM)
    })
    ec.leadingIconSize = iconCM
    const item = so.createComponent(FlexItem.getTypeName()) as FlexItem
    item.overrideWidth = cellCM
    item.overrideHeight = cellCM
    item.flexShrink = 0
    const flex = parent.getComponent(FlexLayout.getTypeName()) as FlexLayout | null
    if (flex) flex.addItems([item])
  }

  private ensureCanvas(root: SceneObject, size: vec2): void {
    try {
      new CanvasController(root).ensure(size)
    } catch (e) {
      print("[SteadyTraceControlsStripUI] canvas ensure failed on " + root.name + ": " + e)
    }
  }

  private resolveIcons(): void {
    if (!this.opacityIcon) this.opacityIcon = tryLoadTexture("../Icons/opacity_wght500.png")
    if (!this.lineWeightIcon) this.lineWeightIcon = tryLoadTexture("../Icons/line_weight.png")
    if (!this.syncIcon) this.syncIcon = tryLoadTexture("../Icons/sync.png")
  }

  private resolveRoot(input: SceneObject | undefined, name: string): SceneObject | null {
    if (input && !isNull(input)) return input
    const count = global.scene.getRootObjectsCount()
    for (let i = 0; i < count; i++) {
      const found = findByName(global.scene.getRootObject(i), name)
      if (found) return found
    }
    print("[SteadyTraceControlsStripUI] root " + name + " not found")
    return null
  }
}

function clampOpacity(value: number): number {
  if (typeof value !== "number" || isNaN(value)) return OPACITY_MAX
  return Math.max(OPACITY_MIN, Math.min(OPACITY_MAX, value))
}

function findByName(so: SceneObject, name: string): SceneObject | null {
  if (so.name === name) return so
  const n = so.getChildrenCount()
  for (let i = 0; i < n; i++) {
    const found = findByName(so.getChild(i), name)
    if (found) return found
  }
  return null
}

function tryLoadTexture(path: string): Texture | undefined {
  try {
    const tex = requireAsset(path) as Texture
    if (tex) return tex
  } catch (e) {
    // fall through
  }
  print("[SteadyTraceControlsStripUI] icon " + path + " unavailable; text-only")
  return undefined
}
