/**
 * Done criterion 5 — Switcher 1/2/3. Today's series is three line-tracing assignments (no mandala).
 * Real UI: Assignment2/3/1 toggles; the strip has no fourth button.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findInteractablesByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {
  SteadyTraceLeafInteractor,
  getMain,
  guideChild,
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

    // Three assignments, three buttons — the mandala is gone.
    tlog("assignmentCount=" + main.assignmentCount)
    expect(main.assignmentCount).toBe(3)
    expect(findInteractablesByName("Assignment4", undefined, false).length).toBe(0)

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
    expect(guideChild(main, "GuideMandala")).toBe(null)

    const travel = main.dotTravelCount
    await ui.tap("Assignment1", 400)
    expect(main.currentAssignmentIndex).toBe(0)
    expect(main.currentAssignmentId).toBe("a1-spiral")
    expect(main.isImageAssignment).toBe(false)
    expect(main.partCount).toBe(2)
    expect(await waitFor(() => main.dotTravelCount === travel + 1, 3000)).toBe(true)
  }
}
