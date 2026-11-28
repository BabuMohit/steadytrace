/**
 * Done criterion 1 — Opens working. No input: observes the fresh Lens after LEAF's reset.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {buildTodaysSeries} from "../Scripts/SteadyTraceQueue"
import {paperToLocal} from "../Scripts/SteadyTraceSceneContracts"
import {childColor, getMain, guideChild, near, tlog, waitFor} from "./SteadyTraceLeafHelpers"

@component
export class SteadyTraceOpensWorkingScenario extends Scenario {
  async run(): Promise<void> {
    const main = getMain()
    expect(await waitFor(() => main.isStarted, 5000)).toBe(true)

    // No menu: the Lens opens straight into Assignment 1 with no summary card.
    expect(main.summaryVisible).toBe(false)
    const summary = findSceneObjectByName("SummaryContent")
    tlog("SummaryContent enabled=" + (summary ? summary.isEnabledInHierarchy : "missing"))
    if (summary) expect(summary.isEnabledInHierarchy).toBe(false)
    expect(main.currentAssignmentIndex).toBe(0)
    expect(main.currentAssignmentId).toBe("a1-spiral")
    expect(main.isImageAssignment).toBe(false)
    expect(main.partCount).toBe(2)
    expect(main.currentPartIndex).toBe(0)
    expect(main.partState(0)).toBe("active")
    expect(main.partState(1)).toBe("hidden")
    expect(main.phase).toBe("ready")
    tlog("open: banner='" + main.bannerText + "' visible=" + main.bannerVisible)
    expect(main.bannerText).toBe("Ready — Assignment 1")

    // Part 1 renders cyan at full opacity once its fade-in completes.
    expect(await waitFor(() => main.partAlpha(0) > 0.95, 3000)).toBe(true)
    const col = childColor(main, "GuideRibbon_0")
    tlog("GuideRibbon_0 color=" + (col ? col.toString() : "null"))
    expect(col !== null).toBe(true)
    // activeColor default #00F0FF (0, 0.941, 1.0): cyan = low red, high green+blue.
    expect(col.x < 0.3 && col.y > 0.8 && col.z > 0.9).toBe(true)
    expect(col.w).toBeGreaterThan(0.95)
    const r1 = guideChild(main, "GuideRibbon_1")
    expect(r1 === null || !r1.enabled).toBe(true)

    // The dot travels once, then rests at the start point of Part 1.
    const travelled = await waitFor(() => main.dotTravelCount >= 1, 4000)
    tlog("first travel seen=" + travelled + " state=" + main.dotState)
    expect(travelled).toBe(true)
    const rested = await waitFor(() => main.dotState === "resting", 7000)
    expect(rested).toBe(true)
    await sleep(2500) // make sure it does NOT travel again on its own
    tlog("after settle: travelCount=" + main.dotTravelCount + " state=" + main.dotState)
    expect(main.dotTravelCount).toBe(1)
    expect(main.dotState).toBe("resting")

    const dot = guideChild(main, "GuideDot")
    expect(dot !== null && dot.enabled).toBe(true)
    const p0 = buildTodaysSeries()[0].parts[0].points[0]
    const expected = paperToLocal(p0.u, p0.v)
    const actual = dot.getTransform().getLocalPosition()
    tlog("dot local=" + actual.toString() + " expected start=" + expected.toString())
    expect(near(actual.x, expected.x, 0.05) && near(actual.z, expected.z, 0.05)).toBe(true)
  }
}
