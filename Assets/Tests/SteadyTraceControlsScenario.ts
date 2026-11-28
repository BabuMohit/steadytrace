/**
 * Done criterion 2 — Show me replay, Guide Width toggles, Opacity slider.
 * Real UI: ShowMeButton, WidthMedium/WidthFine/WidthWide, OpacitySlider (drag).
 * API: setOpacity(0.5) for an exact-value check (a drag cannot land on an exact value).
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {sleep} from "Leaf.lspkg/Utils/common/Utils"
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
export class SteadyTraceControlsScenario extends Scenario {
  async run(): Promise<void> {
    const main = getMain()
    const ui = new SteadyTraceLeafInteractor()
    await waitForReadyAndResting(main)

    // ---- Show me: exactly one replay, then rest.
    const t0 = main.dotTravelCount
    const sm0 = main.showMeCount
    await ui.tap("ShowMeButton", 100)
    expect(await waitFor(() => main.dotTravelCount === t0 + 1, 1000)).toBe(true)
    tlog("show me: travel " + t0 + " -> " + main.dotTravelCount + " state=" + main.dotState)
    expect(main.showMeCount).toBe(sm0 + 1)
    expect(await waitFor(() => main.dotState === "resting", 7000)).toBe(true)
    await sleep(1500)
    expect(main.dotTravelCount).toBe(t0 + 1)
    expect(main.dotState).toBe("resting")

    // ---- Width: Wide -> Medium -> Fine (A1 opens on Wide), each step thinner, then back to Wide.
    const ribbon = childRmv(guideChild(main, "GuideRibbon_0"))
    expect(ribbon !== null).toBe(true)
    if (main.lineWidth !== "wide") await ui.tap("WidthWide")
    expect(main.lineWidth).toBe("wide")
    const wWide = main.lineWidthCm
    let mesh = ribbon.mesh
    let ext = ribbon.mesh.aabbMax.sub(ribbon.mesh.aabbMin)

    await ui.tap("WidthMedium")
    expect(main.lineWidth).toBe("medium")
    const wMed = main.lineWidthCm
    expect(ribbon.mesh !== mesh).toBe(true)
    const extMed = ribbon.mesh.aabbMax.sub(ribbon.mesh.aabbMin)
    tlog("width wide=" + wWide + "cm ext=" + ext.toString() + " -> medium=" + wMed + "cm ext=" + extMed.toString())
    expect(wMed < wWide).toBe(true)
    mesh = ribbon.mesh

    await ui.tap("WidthFine")
    expect(main.lineWidth).toBe("fine")
    const wFine = main.lineWidthCm
    const extFine = ribbon.mesh.aabbMax.sub(ribbon.mesh.aabbMin)
    tlog("width fine=" + wFine + "cm ext=" + extFine.toString())
    expect(wFine < wMed).toBe(true)
    expect(ribbon.mesh !== mesh).toBe(true)

    await ui.tap("WidthWide")
    expect(main.lineWidth).toBe("wide")
    expect(main.lineWidthCm).toBe(wWide)

    // ---- Opacity slider (real UI drag), from 100 % toward lower.
    const op0 = main.guideOpacity
    const slider = ui.findButton("OpacitySlider")
    tlog("opacity before drag=" + op0 + " label=" + textOf("OpacityLabel"))
    await ui.drag(slider, new vec3(-0.1, 0, 0), 1800)
    await sleep(600)
    const op1 = main.guideOpacity
    tlog("opacity after slider drag=" + op1 + " rendered=" + main.renderedOpacity + " label=" + textOf("OpacityLabel"))
    expect(op1 < op0 - 0.05).toBe(true)
    expect(near(main.renderedOpacity, op1, 0.001)).toBe(true)
    expect(await waitFor(() => near(main.partAlpha(0), op1, 0.02), 1500)).toBe(true)
    const c1 = childColor(main, "GuideRibbon_0")
    tlog("ribbon0 material alpha after drag=" + (c1 ? c1.w : "null"))
    expect(near(c1.w, op1, 0.02)).toBe(true)

    // ---- Exact value through the API (a drag cannot land on an exact number).
    main.setOpacity(0.5)
    expect(near(main.guideOpacity, 0.5, 0.001)).toBe(true)
    expect(await waitFor(() => near(childColor(main, "GuideRibbon_0").w, 0.5, 0.02), 1500)).toBe(true)
    tlog("API setOpacity(0.5): material alpha=" + childColor(main, "GuideRibbon_0").w + " label=" + textOf("OpacityLabel"))
  }
}
