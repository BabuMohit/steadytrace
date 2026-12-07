/**
 * Done criterion 5 — Switcher 1/2/3. Today's series is three line-tracing assignments (no mandala).
 * Real UI: Assignment2/3/1 toggles; the strip has no fourth button.
 * Also checks Layer 2 row normalisation (Clinician Portal `assignments` schema): pure, no network,
 * and the offline fallback stays the bundled local series.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findInteractablesByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {normalizeQueue} from "../Scripts/SteadyTraceQueue"
import {
  SteadyTraceLeafInteractor,
  getMain,
  guideChild,
  textOf,
  tlog,
  waitFor,
  waitForReadyAndResting,
} from "./SteadyTraceLeafHelpers"

/** Rows shaped like the live Supabase table (select=id,patient_code,title,...,doctor_note). */
function portalRows(): any[] {
  return [
    { // multi-stroke part {x,y} as a JSON string (the portal's parts_json), "stepped" template
      id: "p-2", patient_code: "PT-1", title: "Eyes", clinical_framework: "CIMT", template_type: "stepped",
      parts_json: JSON.stringify([
        [[{x: 0.2, y: 0.2}, {x: 0.3, y: 0.2}], [{x: 0.6, y: 0.2}, {x: 0.7, y: 0.25}, {x: 0.8, y: 0.2}]],
        [{x: 0.1, y: 0.8}, {x: 0.9, y: 0.8}],
      ]),
      image_url: null, guide_width: "wide", default_opacity: "0.8", step_order: 2, is_active: true,
      status: "pending", doctor_note: "Slow and steady",
    },
    { // single-stroke parts with {u,v}, legacy "parts" key + template "parts"
      id: "p-1", patient_code: "PT-1", title: "Line", template_type: "parts",
      parts: [{label: "L", points: [{u: 0.1, v: 0.5}, {u: 0.9, v: 0.5}]}],
      guide_width: "medium", default_opacity: 1, step_order: 1, is_active: true,
    },
    { // image template via image_url
      id: "p-3", title: "Picture", template_type: "image", parts_json: null,
      image_url: "https://example.invalid/guide.png", guide_width: "fine", default_opacity: 0.7, step_order: 3, is_active: true,
    },
    { // inactive -> dropped
      id: "p-4", title: "Off", template_type: "stepped", parts_json: [[{x: 0, y: 0}, {x: 1, y: 1}]], step_order: 4, is_active: false,
    },
    { // unknown template -> rejected
      id: "p-5", title: "Bad", template_type: "freehand", parts_json: [], step_order: 5, is_active: true,
    },
  ]
}

function checkNormalisation(): void {
  const q = normalizeQueue(portalRows())
  tlog("normalised: " + q.map((a) => a.id + ":" + a.template_type + ":" + a.parts.length).join(", "))
  expect(q.map((a) => a.id).join(",")).toBe("p-1,p-2,p-3")

  const line = q[0]
  expect(line.template_type).toBe("parts")
  expect(line.parts.length).toBe(1)
  expect(line.parts[0].strokes === undefined).toBe(true)
  expect(line.parts[0].points.length).toBe(2)

  const eyes = q[1]
  expect(eyes.template_type).toBe("parts")
  expect(eyes.guide_width).toBe("wide")
  expect(eyes.default_opacity).toBe(0.8)
  expect(eyes.clinical_framework).toBe("CIMT")
  expect(eyes.doctor_note).toBe("Slow and steady")
  expect(eyes.parts.length).toBe(2)
  const two = eyes.parts[0]
  expect(two.strokes !== undefined && two.strokes.length === 2).toBe(true)
  expect(two.strokes![0].length).toBe(2)
  expect(two.strokes![1].length).toBe(3)
  expect(two.points.length).toBe(5)
  expect(two.strokes![1][0].u).toBe(0.6) // x -> u
  expect(two.strokes![1][1].v).toBe(0.25) // y -> v
  expect(eyes.parts[1].strokes === undefined).toBe(true)

  const pic = q[2]
  expect(pic.template_type).toBe("image")
  expect(pic.custom_image_url).toBe("https://example.invalid/guide.png")
  expect(pic.parts.length).toBe(0)

  expect(normalizeQueue([]).length).toBe(0)
  expect(normalizeQueue(null as any).length).toBe(0)
}

@component
export class SteadyTraceSwitcherScenario extends Scenario {
  async run(): Promise<void> {
    checkNormalisation()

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
    expect(await waitFor(() => main.dotTravelCount >= travel + 1, 3000)).toBe(true)

    // ---- Sync success path (no network): portal rows -> "Synced 3 assignments" toast, doctor note,
    // multi-stroke part, image assignment. The remote image URL can't load here: the bundled image stays.
    expect(main.applySyncedQueue(normalizeQueue(portalRows()))).toBe(true)
    tlog("synced: note='" + main.syncNote + "' id=" + main.currentAssignmentId + " doctor='" + main.doctorNote + "'")
    expect(main.syncNote).toBe("Synced 3 assignments")
    expect(textOf("SyncStatusNote")).toBe("Synced 3 assignments")
    expect(main.assignmentCount).toBe(3)
    expect(main.currentAssignmentId).toBe("p-1")
    expect(main.doctorNoteVisible).toBe(false)

    await ui.tap("Assignment2", 400)
    expect(main.currentAssignmentId).toBe("p-2")
    expect(main.partCount).toBe(2)
    expect(main.doctorNoteVisible).toBe(true)
    expect(main.doctorNote).toBe("Slow and steady")
    expect(textOf("DoctorNoteText")).toBe("Slow and steady")
    expect(main.bannerText).toBe("Ready — Assignment 2")
    const ribbon = guideChild(main, "GuideRibbon_0")
    expect(ribbon !== null && ribbon.enabled).toBe(true)
    const t2 = main.dotTravelCount
    expect(await waitFor(() => main.dotTravelCount >= t2 + 1, 3000)).toBe(true) // dot plays across both strokes
    expect(await waitFor(() => main.dotState === "resting", 6000)).toBe(true)

    await ui.tap("Assignment3", 400)
    expect(main.currentAssignmentId).toBe("p-3")
    expect(main.isImageAssignment).toBe(true)
    expect(main.doctorNoteVisible).toBe(false)
    expect(guideChild(main, "GuideMandala") !== null).toBe(true)
    expect(main.remoteImageAssignmentId).toBe("")

    // The toast clears itself.
    expect(await waitFor(() => main.syncNote === "", 4000)).toBe(true)
  }
}
