/**
 * Done criterion 4 — A1 completion banner -> A2 Ready banner; finishing A3 (the last) shows the
 * Session Summary with Restart; Restart returns to A1 with counters reset.
 * Real UI: NextButton (all 9 presses through A1..A3), ShowMeButton ("Show again"), RestartButton.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {SteadyTraceMain} from "../Scripts/SteadyTraceMain"
import {
  SteadyTraceLeafInteractor,
  getMain,
  textOf,
  tlog,
  waitFor,
  waitForReadyAndResting,
} from "./SteadyTraceLeafHelpers"

interface CompletionObs {
  completeAt: number
  fadedOutAt: number // -1 if never observed
  transitionAt: number // next assignment entered or summary shown; -1 if not within 4 s
  bannerAtTransition: string
}

/**
 * Press Next (real UI) through every part. The final press is NOT awaited before observing: a LEAF
 * trigger takes ~1-3 s (hover + pinch), longer than the 2 s banner, so completion, the guide
 * fade-out and the transition are polled concurrently (every ~16 ms) while the press finishes.
 */
async function nextUntilComplete(ui: SteadyTraceLeafInteractor, main: SteadyTraceMain, n: number): Promise<CompletionObs> {
  const presses = Math.max(1, main.partCount)
  for (let i = 0; i < presses - 1; i++) {
    expect(main.phase).toBe("ready")
    await ui.tap("NextButton", 250)
  }
  expect(main.phase).toBe("ready")
  const idx = main.currentAssignmentIndex
  const press = ui.tap("NextButton", 0)
  const seen = await waitFor(() => main.phase === "completing" || main.summaryVisible, 6000, 16)
  const obs: CompletionObs = {completeAt: getTime(), fadedOutAt: -1, transitionAt: -1, bannerAtTransition: ""}
  tlog("A" + n + " final Next: seen=" + seen + " phase=" + main.phase + " banner='" + main.bannerText
    + "' visible=" + main.bannerVisible + " BannerText='" + textOf("BannerText") + "' dot=" + main.dotState)
  expect(seen).toBe(true)
  expect(main.bannerText).toBe("Assignment " + n + " complete ✓")
  expect(main.bannerVisible).toBe(true)
  expect(textOf("BannerText")).toBe("Assignment " + n + " complete ✓")
  expect(main.dotState).toBe("hidden")
  await waitFor(() => {
    if (obs.fadedOutAt < 0 && !main.guideVisible && main.currentAssignmentIndex === idx) obs.fadedOutAt = getTime()
    if (main.currentAssignmentIndex !== idx || main.summaryVisible) {
      obs.transitionAt = getTime()
      obs.bannerAtTransition = main.bannerText
      return true
    }
    return false
  }, 4000, 16)
  tlog("A" + n + " fade-out after " + (obs.fadedOutAt < 0 ? "never" : (obs.fadedOutAt - obs.completeAt).toFixed(2) + " s")
    + ", transition after " + (obs.transitionAt < 0 ? "never" : (obs.transitionAt - obs.completeAt).toFixed(2) + " s")
    + ", banner then='" + obs.bannerAtTransition + "'")
  await press
  return obs
}

@component
export class SteadyTraceCompletionScenario extends Scenario {
  async run(): Promise<void> {
    // Run with sync unconfigured (whatever credentials the scene holds): finished rows must stay on the
    // device, and the test never writes to the real portal.
    // The camera / render-target picture is made to fail, so every row must get the vector SVG fallback
    // (c10 covers the normal JPEG path).
    const main = getMain()
    const cloud = main.cloudSync
    if (cloud) cloud.useTestTransport({request: () => Promise.resolve(null)}, {patientCode: "", supabaseUrl: "", anonKey: ""})
    if (main.snapshot) main.snapshot.testFailCapture = true
    try {
      await this.steps()
    } finally {
      if (cloud) cloud.useTestTransport(null)
      if (main.snapshot) main.snapshot.testFailCapture = false
    }
  }

  private async steps(): Promise<void> {
    const main = getMain()
    const ui = new SteadyTraceLeafInteractor()
    await waitForReadyAndResting(main)
    expect(main.currentAssignmentIndex).toBe(0)
    const reps0 = main.repCount
    const asg0 = main.assignmentsCompleted
    const sm0 = main.showMeCount

    // One replay so the summary has a non-zero replay count to check.
    await ui.tap("ShowMeButton", 200)
    expect(main.showMeCount).toBe(sm0 + 1)

    // ---- A1: Next on the final part -> fade out + complete banner -> A2 + Ready banner.
    const o1 = await nextUntilComplete(ui, main, 1)
    // Guide fades out (~0.6 s) while the complete banner is up, then ~2 s later A2 + Ready banner.
    expect(o1.fadedOutAt > 0).toBe(true)
    // Lens fade is 0.6 s; the observed time adds LEAF polling latency, which grows when the
    // preview runs slower (e.g. a furnished Interactive room), so allow up to 1.6 s.
    expect(o1.fadedOutAt - o1.completeAt < 1.6).toBe(true)
    expect(o1.transitionAt > 0).toBe(true)
    const bannerSecs = o1.transitionAt - o1.completeAt
    expect(bannerSecs > 1.6 && bannerSecs < 2.6).toBe(true)
    expect(o1.bannerAtTransition).toBe("Ready — Assignment 2")
    expect(main.currentAssignmentIndex).toBe(1)
    expect(main.currentAssignmentId).toBe("a2-sweep")
    expect(main.guideVisible).toBe(true)
    expect(main.partState(0)).toBe("active")
    expect(await waitFor(() => main.partAlpha(0) > 0.5, 2000)).toBe(true) // fades in
    expect(await waitFor(() => !main.bannerVisible, 3000)).toBe(true)
    expect(main.phase).toBe("ready")

    // ---- A2, then A3 (the last of three) -> summary.
    const o2 = await nextUntilComplete(ui, main, 2)
    expect(o2.bannerAtTransition).toBe("Ready — Assignment 3")
    expect(main.currentAssignmentIndex).toBe(2)
    await waitFor(() => main.phase === "ready" && !main.bannerVisible, 3000)
    const o3 = await nextUntilComplete(ui, main, 3)
    expect(o3.transitionAt > 0).toBe(true)

    // ---- Session Summary.
    expect(await waitFor(() => main.summaryVisible, 4000)).toBe(true)
    await sleep(300)
    const s = main.summaryData
    tlog("summary: " + JSON.stringify(s) + " phase=" + main.phase)
    expect(s !== null).toBe(true)
    expect(s.totalSeconds).toBeGreaterThan(0)
    expect(s.partsCompleted).toBe(reps0 + 2 + 3 + 4)
    expect(s.assignmentsCompleted).toBe(asg0 + 3)
    expect(s.showMeCount).toBe(sm0 + 1)
    expect(main.phase).toBe("summary")
    const card = findSceneObjectByName("SummaryContent")
    expect(card !== null && card.isEnabledInHierarchy).toBe(true)
    const restart = findSceneObjectByName("RestartButton")
    expect(restart !== null && restart.isEnabledInHierarchy).toBe(true)

    // ---- Mood check-in: one session_logs row per finished assignment waits for the mood.
    for (const n of ["MoodEnergized", "MoodSteady", "MoodTired"]) {
      const b = findSceneObjectByName(n)
      expect(!!b && b.isEnabledInHierarchy).toBe(true)
    }
    expect(textOf("MoodPromptText")).toBe("How are you feeling?")
    const pending = main.pendingSessionLogs
    tlog("pending session_logs: " + JSON.stringify(pending))
    expect(pending.length).toBe(3)
    expect(pending.every((r) => r.assignment_title.length > 0)).toBe(true)
    expect(pending.map((r) => r.parts_completed).join(",")).toBe("2,3,4")
    expect(pending.map((r) => r.replays_used).join(",")).toBe("1,0,0")
    expect(pending.every((r) => r.assignment_id === null && r.mood === null)).toBe(true) // bundled series
    await ui.tap("MoodSteady", 300) // real UI
    tlog("after mood tap: status='" + textOf("MoodPromptText") + "' mood=" + main.summaryUI.getSelectedMood())
    expect(main.summaryUI.getSelectedMood()).toBe("steady")
    expect(main.summaryUI.isMoodLocked()).toBe(true)
    expect(textOf("MoodPromptText")).toBe("Thanks for your feedback!")
    // Sync is not configured in this run: the rows (now with the mood) are kept for the next sync.
    expect(main.pendingSessionLogs.length).toBe(3)
    expect(main.pendingSessionLogs.every((r) => r.mood === "steady")).toBe(true)
    // Each kept row also gets its drawing snapshot (the last one may still be finishing).
    expect(await waitFor(() => main.snapshotsInFlight === 0, 9000)).toBe(true)
    const snaps = main.pendingSessionLogs.map((r) => r.snapshot_url)
    tlog("kept rows snapshot sizes: " + snaps.map((u) => (u ? u.length : 0)).join(","))
    // Capture failure was simulated: each row carries the vector fallback, never null.
    expect(snaps.every((u) => typeof u === "string" && u.indexOf("data:image/svg+xml;base64,") === 0 && u.length <= 70000)).toBe(true)
    expect(main.snapshot.lastStatus.indexOf("ok vector") === 0).toBe(true)

    // ---- Restart (real UI) -> A1, counters reset.
    await ui.tap("RestartButton", 500)
    tlog("after restart: idx=" + main.currentAssignmentIndex + " reps=" + main.repCount + " asg=" + main.assignmentsCompleted
      + " showMe=" + main.showMeCount + " summary=" + main.summaryVisible + " counter='" + textOf("RepCounterText") + "'")
    expect(main.currentAssignmentIndex).toBe(0)
    expect(main.currentAssignmentId).toBe("a1-spiral")
    expect(main.currentPartIndex).toBe(0)
    expect(main.partState(0)).toBe("active")
    expect(main.repCount).toBe(0)
    expect(main.assignmentsCompleted).toBe(0)
    expect(main.showMeCount).toBe(0)
    expect(main.elapsedSeconds < 6).toBe(true)
    expect(main.summaryVisible).toBe(false)
    expect(main.phase).toBe("ready")
    expect(main.bannerText).toBe("Ready — Assignment 1")
    expect(textOf("RepCounterText").includes("0")).toBe(true)
  }
}
