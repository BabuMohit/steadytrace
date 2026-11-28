// SteadyTraceUIStyle — one shared, high-contrast palette for every tabletop UIKit control.
//
// Off-white labels (#F5F7FA) on dark charcoal faces (#1E222A); a selected toggle becomes a bright cyan pill
// (#00F0FF) with charcoal text so the label stays readable on the bright fill. Pure styling: no layout,
// no behaviour. Colours are applied through UIKit's public per-instance API (ElementContent text override,
// Visual base*Color state colours) after the component initializes, so the System3 theme can't reset them.

import {Button, ElementContent} from "./UIKitHelpers"
import {Slider} from "UIKit.lspkg/Scripts/Components/Slider/Slider"
import {StateName} from "UIKit.lspkg/Scripts/Components/Element"
import {Visual} from "UIKit.lspkg/Scripts/Visuals/Visual"
import {RoundedRectangleVisual} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangleVisual"

/** #F5F7FA — label text and icons. */
export const UI_TEXT = new vec4(0.961, 0.969, 0.98, 1)
/** #00F0FF — active / selected state (same cyan as the guide line). */
export const UI_ACTIVE = new vec4(0.0, 0.941, 1.0, 1)
/** #1E222A — control faces and card backings. */
export const UI_BG = new vec4(0.118, 0.133, 0.165, 1)
/** Card backing behind a group of controls: same charcoal, slightly translucent so it reads as a tray. */
export const UI_CARD = new vec4(0.118, 0.133, 0.165, 0.92)

const BG_HOVER = new vec4(0.2, 0.227, 0.275, 1) // #333A46
const BG_PRESS = new vec4(0.255, 0.29, 0.345, 1) // #414A58
const BG_INACTIVE = new vec4(0.118, 0.133, 0.165, 0.55)
const ACTIVE_HOVER = new vec4(0.42, 0.965, 1.0, 1) // lighter cyan
const ACTIVE_PRESS = new vec4(0.0, 0.78, 0.84, 1) // deeper cyan

function isToggledState(s: string): boolean {
  return s === StateName.toggledDefault || s === StateName.toggledHovered || s === StateName.toggledTriggered
}

/**
 * System3 draws some states (notably the toggled pill and slider parts) as a gradient, which ignores
 * base*Color. Force every state to a flat colour so the palette is what actually renders.
 */
function flatten(v: Visual): void {
  if (v instanceof RoundedRectangleVisual) {
    v.defaultBaseType = "Color"
    v.hoveredBaseType = "Color"
    v.triggeredBaseType = "Color"
    v.inactiveBaseType = "Color"
    v.toggledDefaultBaseType = "Color"
    v.toggledHoveredBaseType = "Color"
    v.toggledTriggeredBaseType = "Color"
  }
}

function paintFace(v: Visual | null | undefined): void {
  if (!v) return
  flatten(v)
  v.baseDefaultColor = UI_BG
  v.baseHoveredColor = BG_HOVER
  v.baseTriggeredColor = BG_PRESS
  v.baseInactiveColor = BG_INACTIVE
  v.baseToggledDefaultColor = UI_ACTIVE
  v.baseToggledHoveredColor = ACTIVE_HOVER
  v.baseToggledTriggeredColor = ACTIVE_PRESS
}

/**
 * Style one tabletop button: charcoal face, off-white label; a toggled button turns into a cyan pill
 * with charcoal text. Call right after the button is created (before or after initialize).
 */
export function styleTabletopButton(btn: Button, content: ElementContent): void {
  content.useTextColorOverride = true
  content.textColorOverride = UI_TEXT
  const repaint = () => paintFace(btn.visual)
  btn.onInitialized.add(repaint)
  repaint()
  btn.onStateChanged.add((state: string) => {
    content.textColorOverride = isToggledState(state) ? UI_BG : UI_TEXT
  })
}

/** Unfilled slider track: a lighter slate so the full range reads against the #1E222A tray. */
const TRACK = new vec4(0.227, 0.255, 0.314, 1) // #3A4150

/**
 * Slider: slate track, cyan filled portion. (System3 hides the knob by design — knobVisible=false — so
 * the end of the cyan fill is the handle; the knob colour below only matters if a theme shows it.)
 */
export function styleTabletopSlider(slider: Slider): void {
  const repaint = () => {
    const track = slider.visual
    if (track) {
      flatten(track)
      track.baseDefaultColor = TRACK
      track.baseHoveredColor = BG_PRESS
      track.baseTriggeredColor = BG_PRESS
    }
    const fill = slider.trackFillVisual
    if (fill) {
      flatten(fill)
      fill.baseDefaultColor = UI_ACTIVE
      fill.baseHoveredColor = ACTIVE_HOVER
      fill.baseTriggeredColor = ACTIVE_HOVER
    }
    const knob = slider.knobVisual
    if (knob) {
      flatten(knob)
      knob.baseDefaultColor = UI_TEXT
      knob.baseHoveredColor = UI_TEXT
      knob.baseTriggeredColor = UI_ACTIVE
    }
  }
  slider.onInitialized.add(repaint)
  repaint()
}
