/**
 * Start-dot look and automatic replays.
 * - The dot is a white core in a cyan halo ring, with a fading white tail while it travels.
 * - A newly shown part plays the path twice (a few seconds apart), then reminds after reminderSec
 *   if the patient is still on that part (shortened here so the test stays fast).
 * Uses Assignment 2 (short sweeps) so each play is about 2 s.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {sleep} from "Leaf.lspkg/Utils/common/Utils"
import {childColor, getMain, guideChild, tlog, waitFor} from "./SteadyTraceLeafHelpers"

@component
export class SteadyTraceDotReplayScenario extends Scenario {
  async run(): Promise<void> {
    const main = getMain()
    const r = main.guideRenderer
    expect(await waitFor(() => main.isStarted, 5000)).toBe(true)
    main.selectAssignment(1)
    expect(main.currentAssignmentId).toBe("a2-sweep")
    const t0 = main.dotTravelCount

    // ---- Look: white core inside a cyan halo ring.
    const dot = guideChild(main, "GuideDot")
    expect(dot !== null).toBe(true)
    const c = childColor(main, "GuideDot")
    tlog("dot color=" + c.toString())
    expect(c.x > 0.95 && c.y > 0.95 && c.z > 0.95).toBe(true)
    let halo: SceneObject = null
    for (let i = 0; i < dot.getChildrenCount(); i++) if (dot.getChild(i).name === "GuideDotHalo") halo = dot.getChild(i)
    expect(halo !== null).toBe(true)
    const hc = (halo.getComponent("Component.RenderMeshVisual") as RenderMeshVisual).mainMaterial.mainPass.baseColor as vec4
    tlog("halo color=" + hc.toString())
    expect(hc.x < 0.3 && hc.y > 0.8 && hc.z > 0.9).toBe(true)

    // ---- Intro play 1, with its tail.
    expect(await waitFor(() => main.dotTravelCount === t0 + 1, 2500)).toBe(true)
    expect(main.introReplayActive).toBe(true)
    await sleep(700)
    tlog("tail beads while travelling=" + r.visibleTrailBeads + " halo enabled=" + halo.isEnabledInHierarchy)
    expect(r.visibleTrailBeads > 0).toBe(true)
    expect(halo.isEnabledInHierarchy).toBe(true)
    expect(await waitFor(() => main.dotState === "resting", 6000)).toBe(true)
    expect(r.visibleTrailBeads).toBe(0)

    // ---- Intro play 2 after the gap; then the intro is over.
    const restAt = getTime()
    expect(await waitFor(() => main.dotTravelCount === t0 + 2, 5000)).toBe(true)
    tlog("intro play 2 after " + (getTime() - restAt).toFixed(2) + " s")
    expect(getTime() - restAt > 2.0).toBe(true)
    expect(await waitFor(() => main.dotState === "resting", 6000)).toBe(true)
    expect(main.introReplayActive).toBe(false)

    // ---- Reminder while still on the same part (45 s in use; 1.5 s here).
    const rem0 = main.reminderCount
    r.setReminderSeconds(1.5)
    expect(await waitFor(() => main.dotTravelCount === t0 + 3, 3500)).toBe(true)
    expect(main.reminderCount).toBe(rem0 + 1)
    tlog("reminder fired: travel=" + main.dotTravelCount + " reminders=" + main.reminderCount)
    expect(main.showMeCount).toBe(0) // automatic plays are not counted as Show me replays
    r.setReminderSeconds(45)
    expect(await waitFor(() => main.dotState === "resting", 6000)).toBe(true)
  }
}
