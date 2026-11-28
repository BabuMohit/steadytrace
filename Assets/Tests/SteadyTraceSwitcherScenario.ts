/**
 * Done criterion 5 — Switcher 1/2/3/4 and Mandala full-image mode.
 * Real UI: Assignment2/3/4/1 toggles, OpacitySlider drag on the Mandala, ShowMeButton probe.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {sleep} from "Leaf.lspkg/Utils/common/Utils"
import {findInteractablesByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {
  SteadyTraceLeafInteractor,
  childColor,
  childRmv,
  getMain,
  guideChild,
  near,
  textOf,
  tlog,
  waitFor,
  waitForReadyAndResting,
} from "./SteadyTraceLeafHelpers"

@component
export class SteadyTraceSwitcherScenario extends Scenario {
  async run(): Promise<void> {
    const main = getMain()
    const ui = new SteadyTraceLeafInteractor()
    await waitForReadyAndResting(main)
    expect(main.currentAssignmentIndex).toBe(0)

    await ui.tap("Assignment2", 400)
    tlog("switch 2 -> " + main.currentAssignmentId + " parts=" + main.partCount)
    expect(main.currentAssignmentIndex).toBe(1)
    expect(main.currentAssignmentId).toBe("a2-sweep")
    expect(main.partCount).toBe(3)
    expect(main.isImageAssignment).toBe(false)
    expect(main.bannerText).toBe("Ready — Assignment 2")

    await ui.tap("Assignment3", 400)
    tlog("switch 3 -> " + main.currentAssignmentId + " title=" + main.currentAssignmentTitle + " parts=" + main.partCount)
    expect(main.currentAssignmentIndex).toBe(2)
    expect(main.currentAssignmentId).toBe("a3-bird")
    expect(main.partCount).toBe(4)
    expect(main.isImageAssignment).toBe(false)

    await ui.tap("Assignment4", 400)
    tlog("switch 4 -> " + main.currentAssignmentId + " template=" + main.templateType + " parts=" + main.partCount)
    expect(main.currentAssignmentIndex).toBe(3)
    expect(main.currentAssignmentId).toBe("a4-mandala")
    expect(main.isImageAssignment).toBe(true)
    expect(main.templateType).toBe("image")
    expect(main.partCount).toBe(0)

    // Full-page PNG guide quad, textured, visible; no dot and no ribbons.
    const quad = guideChild(main, "GuideMandala")
    expect(quad !== null && quad.enabled).toBe(true)
    const qrmv = childRmv(quad)
    expect(qrmv !== null && qrmv.mainMaterial !== null).toBe(true)
    const tex = qrmv.mainMaterial.mainPass.baseTex
    tlog("mandala baseTex=" + (tex ? tex.name : "null") + " size=" + (tex ? tex.getWidth() + "x" + tex.getHeight() : "-"))
    expect(!isNull(tex)).toBe(true)
    expect(main.mandalaVisible).toBe(true)
    expect(guideChild(main, "GuideDot")).toBe(null)
    expect(guideChild(main, "GuideRibbon_0")).toBe(null)
    expect(main.dotState).toBe("hidden")
    const op0 = main.guideOpacity
    expect(await waitFor(() => near(childColor(main, "GuideMandala").w, op0, 0.02), 2500)).toBe(true)
    tlog("mandala opacity=" + op0 + " alpha=" + childColor(main, "GuideMandala").w)

    // No dot: travel count is frozen; Show me does nothing on the Mandala.
    const travel = main.dotTravelCount
    const sm = main.showMeCount
    // ShowMeButton is set inactive on the Mandala (refreshButtons); a LEAF trigger on a disabled
    // Interactable waits forever, so probe its enabled state instead of tapping it.
    const showMeEnabled = findInteractablesByName("ShowMeButton", undefined, true).length > 0
    tlog("ShowMeButton interactable enabled on Mandala=" + showMeEnabled)
    expect(showMeEnabled).toBe(false)
    main.showMe() // the action itself is guarded too
    await sleep(1500)
    expect(main.dotTravelCount).toBe(travel)
    expect(main.showMeCount).toBe(sm)
    expect(main.dotState).toBe("hidden")

    // Opacity slider (real UI drag) changes the Mandala.
    const slider = ui.findButton("OpacitySlider")
    const dir = op0 > 0.6 ? -0.1 : 0.1
    // Long enough that a slower preview frame rate still moves the knob well past the 5% threshold.
    await ui.drag(slider, new vec3(dir, 0, 0), 1800)
    await sleep(600)
    const op1 = main.guideOpacity
    tlog("mandala opacity after slider drag " + op0 + " -> " + op1 + " label=" + textOf("OpacityLabel"))
    expect(Math.abs(op1 - op0) > 0.05).toBe(true)
    expect(await waitFor(() => near(childColor(main, "GuideMandala").w, op1, 0.02), 1500)).toBe(true)
    tlog("mandala material alpha=" + childColor(main, "GuideMandala").w)

    await ui.tap("Assignment1", 400)
    expect(main.currentAssignmentIndex).toBe(0)
    expect(main.currentAssignmentId).toBe("a1-spiral")
    expect(main.isImageAssignment).toBe(false)
    expect(main.partCount).toBe(2)
    expect(guideChild(main, "GuideMandala")).toBe(null)
    expect(await waitFor(() => main.dotTravelCount === travel + 1, 3000)).toBe(true)
  }
}
