/**
 * Done criterion 3 — Next dims Part 1 / rep +1 / Part 2 active with a dot travel; Back steps back
 * cleanly and never goes below Part 1.
 * Real UI: NextButton, BackButton. API: back() at Part 1 (BackButton is disabled there, so the
 * guard is exercised through the same action the button calls).
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {sleep} from "Leaf.lspkg/Utils/common/Utils"
import {
  SteadyTraceLeafInteractor,
  childColor,
  getMain,
  guideChild,
  textOf,
  tlog,
  waitFor,
  waitForReadyAndResting,
} from "./SteadyTraceLeafHelpers"

@component
export class SteadyTracePartNavScenario extends Scenario {
  async run(): Promise<void> {
    const main = getMain()
    const ui = new SteadyTraceLeafInteractor()
    await waitForReadyAndResting(main)
    expect(main.currentAssignmentIndex).toBe(0)
    expect(main.currentPartIndex).toBe(0)

    const rep0 = main.repCount
    const travel0 = main.dotTravelCount
    tlog("before next: reps=" + rep0 + " counter='" + textOf("RepCounterText") + "'")

    await ui.tap("NextButton", 200)
    expect(main.currentPartIndex).toBe(1)
    expect(main.partState(0)).toBe("done")
    expect(main.partState(1)).toBe("active")
    expect(main.repCount).toBe(rep0 + 1)
    const counter = textOf("RepCounterText")
    tlog("after next: reps=" + main.repCount + " counter='" + counter + "'")
    expect(counter.includes("" + (rep0 + 1))).toBe(true)

    // Part 1 dims to soft grey (doneColor ~ (0.60, 0.64, 0.68)) at reduced alpha.
    await sleep(700)
    const c0 = childColor(main, "GuideRibbon_0")
    tlog("ribbon0 color after next=" + (c0 ? c0.toString() : "null"))
    expect(Math.abs(c0.x - c0.y) < 0.1 && Math.abs(c0.y - c0.z) < 0.1 && c0.x > 0.4).toBe(true)
    expect(c0.w < 0.95).toBe(true)
    // Part 2 lights cyan.
    expect(await waitFor(() => main.partAlpha(1) > 0.95, 2000)).toBe(true)
    const c1 = childColor(main, "GuideRibbon_1")
    tlog("ribbon1 color after next=" + (c1 ? c1.toString() : "null"))
    expect(c1.x < 0.3 && c1.y > 0.8 && c1.z > 0.9).toBe(true)
    expect(guideChild(main, "GuideRibbon_1").enabled).toBe(true)
    // ... with its traveling dot.
    expect(await waitFor(() => main.dotTravelCount === travel0 + 1, 3000)).toBe(true)
    tlog("part 2 dot travel count " + travel0 + " -> " + main.dotTravelCount)
    expect(await waitFor(() => main.dotState === "resting", 7000)).toBe(true)

    // ---- Back (real UI) steps back cleanly.
    await ui.tap("BackButton", 300)
    expect(main.currentPartIndex).toBe(0)
    expect(main.partState(0)).toBe("active")
    expect(main.partState(1)).toBe("hidden")
    expect(main.repCount).toBe(rep0 + 1) // back never un-counts a rep
    expect(await waitFor(() => main.partAlpha(0) > 0.95, 2000)).toBe(true)
    const b0 = childColor(main, "GuideRibbon_0")
    tlog("after back ribbon0=" + b0.toString() + " ribbon1 enabled=" + guideChild(main, "GuideRibbon_1").enabled)
    expect(b0.x < 0.3 && b0.y > 0.8 && b0.z > 0.9).toBe(true)
    expect(guideChild(main, "GuideRibbon_1").enabled).toBe(false)

    // ---- Back at Part 1 never goes below Part 1 (API, button is disabled here).
    main.back()
    main.back()
    await sleep(200)
    tlog("after 2x back at part 1: part=" + main.currentPartIndex + " states=" + main.partStates.join(","))
    expect(main.currentPartIndex).toBe(0)
    expect(main.partState(0)).toBe("active")
    expect(main.partState(1)).toBe("hidden")
    expect(main.currentAssignmentIndex).toBe(0)
  }
}
