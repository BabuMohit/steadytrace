/**
 * Onboarding: welcome card with a positive note → "find your paper" (A4 outline follows the gaze on
 * the table) → once the wearer is at the table and the outline holds still, the paper locks by itself
 * and the usual session opens on it. Too far away (across the room) it does not lock.
 * Real UI: ContinueButton tap. Voice: "show me" is ignored during onboarding.
 * Gaze: a test ray from the camera to a point on the stand-in paper (the preview tools cannot turn
 * the head), which goes through the same hit-test path as the head ray.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {findInteractablesByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {SteadyTraceLeafInteractor, getMain, near, textOf, tlog, waitFor} from "./SteadyTraceLeafHelpers"
import {POSITIVE_NOTES} from "../Scripts/SteadyTraceOnboardingUI"

@component
export class SteadyTraceOnboardingScenario extends Scenario {
  async run(): Promise<void> {
    const main = getMain()
    const ui = new SteadyTraceLeafInteractor()
    expect(await waitFor(() => main.isStarted, 5000)).toBe(true)
    const placer = main.paperPlacer

    // ---- Welcome: card + positive note; the session rig is hidden and inert.
    expect(main.onboardingStep).toBe("welcome")
    tlog("welcome: title='" + textOf("OnboardingTitle") + "' note='" + main.positiveNote + "'")
    expect(textOf("OnboardingTitle")).toBe("Welcome back")
    expect(POSITIVE_NOTES.indexOf(main.positiveNote) >= 0).toBe(true)
    expect(textOf("OnboardingBody")).toBe(main.positiveNote)
    expect(placer.currentCardMode).toBe("head")
    expect(main.guideRenderer.getSceneObject().enabled).toBe(false)
    expect(findInteractablesByName("NextButton", undefined, true).length).toBe(0)
    expect(main.simulateVoice("show me")).toBe(false) // session commands are off until the paper is placed
    expect(main.showMeCount).toBe(0)

    // ---- Continue (real button) → find your paper.
    await ui.tap("ContinueButton", 300)
    expect(main.onboardingStep).toBe("place")
    tlog("place: title='" + textOf("OnboardingTitle") + "' status='" + textOf("OnboardingStatus") + "'")
    expect(textOf("OnboardingTitle")).toBe("Let’s find your paper")
    expect(placer.ghostVisible).toBe(true)
    expect(placer.currentCardMode).toBe("raised")
    expect(findSceneObjectByName("StartButton") !== null).toBe(true)

    // ---- Glance at the paper from across the room (standing start): seen, but too far to lock.
    const guide = main.guideRenderer.getSceneObject().getTransform().getWorldPosition()
    const paperTop = guide.sub(new vec3(0, 0.1, 0))
    const glance = paperTop.add(new vec3(2.0, 0, -1.5)) // slightly off-centre, like a real glance
    const cam = findSceneObjectByName("Camera Object").getTransform().getWorldPosition()
    tlog("camera→paper distance=" + cam.distance(paperTop).toFixed(1) + " cm")
    placer.setTestRay(cam, cam.add(glance.sub(cam).uniformScale(1.5)))
    expect(await waitFor(() => placer.surfaceFound, 2000)).toBe(true)
    if (cam.distance(paperTop) > 100) {
      await sleep(2200) // longer than the auto-lock hold
      tlog("far: status='" + textOf("OnboardingStatus") + "' step=" + main.onboardingStep)
      expect(placer.withinReach).toBe(false)
      expect(textOf("OnboardingStatus").indexOf("closer") >= 0).toBe(true)
      expect(main.onboardingStep).toBe("place")
    }

    // ---- Seated at the table, looking at the paper: the outline snaps onto the sheet and, after a
    // ---- short hold, locks by itself — no aligning, no Start.
    const seat = paperTop.add(new vec3(0, 45, 30))
    placer.setTestRay(seat, seat.add(glance.sub(seat).uniformScale(1.5)))
    expect(await waitFor(() => placer.withinReach, 2000)).toBe(true)
    await sleep(300)
    tlog("holding: ghost=" + placer.ghostCenter.toString() + " snapped=" + placer.snappedToPaper
      + " progress=" + placer.lockProgress.toFixed(2) + " status='" + textOf("OnboardingStatus") + "'")
    expect(placer.snappedToPaper).toBe(true)
    expect(await waitFor(() => textOf("OnboardingStatus").indexOf("Found your paper") >= 0, 1500)).toBe(true)
    expect(near(placer.ghostCenter.x, paperTop.x, 0.05) && near(placer.ghostCenter.z, paperTop.z, 0.05)).toBe(true)
    const holdFrom = getTime()
    expect(await waitFor(() => main.onboardingStep === "done", 3000)).toBe(true)
    tlog("auto-locked after " + (getTime() - holdFrom + 0.3).toFixed(2) + " s")
    placer.setTestRay(null, null)
    expect(main.autoLocked).toBe(true)
    const pose = main.placement
    expect(pose !== null && pose.onSurface).toBe(true)
    const placed = main.guideRenderer.getSceneObject().getTransform().getWorldPosition()
    tlog("placed: guide=" + placed.toString() + " expected=" + guide.toString() + " yaw=" + (pose.yaw * 180 / Math.PI).toFixed(1))
    // Exactly on the sheet (snapped), not on the off-centre glance point.
    expect(near(placed.x, guide.x, 0.05) && near(placed.y, guide.y, 0.05) && near(placed.z, guide.z, 0.05)).toBe(true)
    expect(main.guideRenderer.getSceneObject().enabled).toBe(true)
    expect(placer.ghostVisible).toBe(false)
    expect(placer.currentCardMode).toBe("hidden")
    expect(main.bannerText).toBe("Ready — Assignment 1")
    expect(main.currentAssignmentId).toBe("a1-spiral")
    expect(await waitFor(() => main.dotTravelCount >= 1, 4000)).toBe(true)
    // The session controls work again, on the placed sheet.
    expect(findInteractablesByName("NextButton", undefined, true).length > 0).toBe(true)
  }
}
