/**
 * Demo pen (preview-only patient simulator): drawing leaves ink ON the paper and never changes the guide;
 * ink stays across Next / Back while the parts build one drawing; a new assignment starts on a fresh sheet.
 * Input path: SteadyTraceDemoPen.beginStrokeAt/extendStrokeTo/endStroke — the same ink path a mouse
 * press-and-drag on the paper uses (the preview tools cannot move the real mouse cursor).
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {getMain, tlog, waitFor, waitForReadyAndResting} from "./SteadyTraceLeafHelpers"
import {SteadyTraceDemoPen} from "../Scripts/SteadyTraceDemoPen"
import {PaperStroke} from "../Scripts/SteadyTraceSnapshot"

function getPen(): SteadyTraceDemoPen {
  const o = findSceneObjectByName("DemoPen (preview only)")
  const p = o ? (o.getComponent(SteadyTraceDemoPen.getTypeName()) as SteadyTraceDemoPen) : null
  if (!p) throw new Error("DemoPen component not found")
  return p
}

/** Trace a path with the pen, a few cm per frame, like a hand moving. */
async function trace(pen: SteadyTraceDemoPen, pts: [number, number][], stepMs: number = 5): Promise<void> {
  pen.beginStrokeAt(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) {
    pen.extendStrokeTo(pts[i][0], pts[i][1])
    await sleep(stepMs)
  }
  pen.endStroke()
}

function spiralPath(): [number, number][] {
  // Roughly over Assignment 1 Part 1 (inner turns) with a slightly unsteady hand.
  const out: [number, number][] = []
  for (let i = 0; i <= 120; i++) {
    const t = i / 120
    const th = t * 2 * 2 * Math.PI
    const r = 0.42 * 21 * t * 0.5
    const wobble = 0.15 * Math.sin(i * 0.9)
    out.push([0.5 + ((r + wobble) * Math.cos(th)) / 21, 0.5 - ((r + wobble) * Math.sin(th)) / 29.7])
  }
  return out
}

function sweepPath(rowV: number): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i <= 90; i++) {
    const t = i / 90
    out.push([0.1 + 0.8 * t, rowV + 0.025 * Math.sin(t * 1.5 * 2 * Math.PI) + 0.004 * Math.sin(i * 1.3)])
  }
  return out
}

@component
export class SteadyTraceDemoPenScenario extends Scenario {
  async run(): Promise<void> {
    const main = getMain()
    const pen = getPen()
    await waitForReadyAndResting(main)
    await sleep(100)
    expect(pen.strokeCount).toBe(0)

    // ---- Drawing changes the paper, not the guide.
    const part0 = main.currentPartIndex
    const states0 = main.partStates.join(",")
    const travel0 = main.dotTravelCount
    const reps0 = main.repCount
    await trace(pen, spiralPath())
    tlog("pen: strokes=" + pen.strokeCount + " inkPoints=" + pen.inkPointCount + " visible=" + pen.penVisible)
    expect(pen.strokeCount).toBe(1)
    expect(pen.inkPointCount > 50).toBe(true)
    expect(main.currentPartIndex).toBe(part0)
    expect(main.partStates.join(",")).toBe(states0)
    expect(main.dotTravelCount).toBe(travel0)
    expect(main.repCount).toBe(reps0)
    const inkRoot = findSceneObjectByName("DemoInk")
    expect(inkRoot !== null && inkRoot.getChildrenCount() === 1).toBe(true)

    // ---- Assignment 1's parts build ONE spiral (fresh_sheet_each_part = false): the ink stays across
    //      Next and Back — the patient's earlier turns remain on the page.
    expect(main.freshSheetEachPart).toBe(false)
    main.next()
    await sleep(200)
    expect(main.currentPartIndex).toBe(part0 + 1)
    expect(pen.strokeCount).toBe(1)
    await trace(pen, [[0.3, 0.6], [0.5, 0.62], [0.7, 0.6]])
    expect(pen.strokeCount).toBe(2)
    main.back()
    await sleep(200)
    expect(main.currentPartIndex).toBe(part0)
    expect(pen.strokeCount).toBe(2)
    tlog("pen: ink kept across Next/Back within one drawing, strokes=" + pen.strokeCount)

    // ---- A new assignment = a fresh sheet: ink cleared.
    main.selectAssignment(1)
    expect(await waitFor(() => pen.strokeCount === 0, 1000)).toBe(true)
    tlog("pen: after switching to assignment 2 strokes=" + pen.strokeCount)

    // ---- Leave a traced sweep on Assignment 2 for the demo capture.
    await sleep(600)
    await trace(pen, sweepPath(0.3))
    expect(pen.strokeCount).toBe(1)
    pen.beginStrokeAt(0.9, 0.3) // rest the pen on the paper at the end of the stroke
    pen.endStroke()
    tlog("pen: demo stroke drawn on assignment 2, strokes=" + pen.strokeCount)

    // ---- Vector snapshot fallback: A4 SVG with the paper, the faint cyan guide and this ink.
    const snap = main.snapshot
    expect(!!snap).toBe(true)
    const guide: PaperStroke[] = [[{u: 0.2, v: 0.2}, {u: 0.5, v: 0.25}, {u: 0.8, v: 0.2}]]
    snap.forceVector = true
    let url: string | null = null
    try {
      url = await snap.capture(guide)
    } finally {
      snap.forceVector = false
    }
    const prefix = "data:image/svg+xml;base64,"
    tlog("vector snapshot: " + (url ? url.length : 0) + " chars, status=" + snap.lastStatus
      + " guide=" + snap.lastVectorGuideStrokes + " ink=" + snap.lastVectorInkStrokes)
    expect(url !== null && url.indexOf(prefix) === 0 && url.length <= 70000).toBe(true)
    expect(snap.lastVectorGuideStrokes).toBe(1)
    expect(snap.lastVectorInkStrokes).toBe(1) // the sweep (the single-point pen rest draws no line)
    const bytes = Base64.decode(url!.substring(prefix.length))
    let svg = ""
    for (let i = 0; i < bytes.length; i++) svg += String.fromCharCode(bytes[i])
    expect(svg.indexOf('viewBox="0 0 210 297"') >= 0).toBe(true)
    expect(svg.indexOf("#E6E2DA") >= 0 && svg.indexOf("#00F0FF") >= 0 && svg.indexOf("#1E222A") >= 0).toBe(true)
    expect(svg.split("<path").length - 1).toBe(2)
    tlog("vector snapshot svg head: " + svg.substring(0, 160))
  }
}
