/**
 * Done criterion 2 — Show me replay, Guide Width toggles, guide always at full opacity.
 * Real UI: ShowMeButton, WidthMedium/WidthFine/WidthWide. The opacity slider is gone.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {
  SteadyTraceLeafInteractor,
  childColor,
  childRmv,
  getMain,
  guideChild,
  near,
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

    // ---- No opacity slider: the guide is always at maximum visibility.
    expect(!findSceneObjectByName("OpacitySlider")).toBe(true)
    expect(!findSceneObjectByName("OpacityLabel")).toBe(true)
    expect(main.guideOpacity).toBe(1)
    expect(near(main.renderedOpacity, 1, 0.001)).toBe(true)
    expect(await waitFor(() => near(main.partAlpha(0), 1, 0.02), 1500)).toBe(true)
    const c1 = childColor(main, "GuideRibbon_0")
    tlog("full opacity: guide=" + main.guideOpacity + " rendered=" + main.renderedOpacity + " ribbon alpha=" + (c1 ? c1.w : "null"))
    expect(near(c1.w, 1, 0.02)).toBe(true)

    // ---- Bigger width buttons: each Wide / Medium / Fine toggle is at least 6 x 2.9 cm.
    for (const n of ["WidthWide", "WidthMedium", "WidthFine"]) {
      const o = findSceneObjectByName(n)
      const b = o ? (o.getComponent(Button.getTypeName()) as Button) : null
      const size: vec3 | undefined = b ? b.size : undefined
      tlog(n + " size=" + (size ? size.toString() : "?"))
      if (size) expect(size.x >= 6 && size.y >= 2.9).toBe(true)
    }
  }
}
