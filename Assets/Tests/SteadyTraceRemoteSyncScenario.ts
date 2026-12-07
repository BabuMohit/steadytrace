/**
 * c10 — Layer 2 end to end through a stubbed network (no real Supabase):
 *   1. Offline fallback: the transport fails (no connection, then HTTP 500) -> "Offline – using today's
 *      saved series" note, and the bundled local series stays on.
 *   2. Remote queue: GET assignments returns portal rows -> a stepped multi-stroke {x,y} part, a
 *      single-stroke part and an image assignment whose image_url texture is loaded onto the guide.
 *   3. Write-back: each finished portal assignment is PATCHed to status "completed"; the Summary
 *      mood tap (real UI) POSTs one session_logs row per assignment with the mood.
 * The stub sits under SteadyTraceCloudSync's single request path, so URL building, headers, JSON
 * parsing, normalisation and the write bodies are all the real code.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {SyncResponse, SyncTransport} from "../Scripts/SteadyTraceCloudSync"
import {OFFLINE_NOTE} from "../Scripts/SteadyTraceSceneContracts"
import {SteadyTraceMain} from "../Scripts/SteadyTraceMain"
import {SteadyTraceLeafInteractor, getMain, textOf, tlog, waitFor, waitForReadyAndResting} from "./SteadyTraceLeafHelpers"

const CONFIG = {patientCode: "PT-TEST", supabaseUrl: "https://stub.supabase.invalid/", anonKey: "anon-test-key"}
const IMAGE_URL = "https://stub.supabase.invalid/storage/v1/object/public/guides/leaf.png"

interface Call {
  url: string
  method: string
  headers: {[k: string]: string}
  body: string | null
}

/** Rows exactly as PostgREST returns them for select=id,patient_code,title,... (numeric ids). */
function portalRows(): any[] {
  return [
    {
      id: 102, patient_code: "PT-TEST", title: "Two eyes", clinical_framework: "CIMT", template_type: "stepped",
      parts_json: JSON.stringify([
        [[{x: 0.2, y: 0.3}, {x: 0.35, y: 0.3}], [{x: 0.6, y: 0.3}, {x: 0.7, y: 0.35}, {x: 0.8, y: 0.3}]],
        [{x: 0.15, y: 0.75}, {x: 0.85, y: 0.75}],
      ]),
      image_url: null, guide_width: "wide", default_opacity: 0.6, step_order: 2, is_active: true,
      status: "pending", doctor_note: "Lift the pen between the eyes",
    },
    {
      id: 101, patient_code: "PT-TEST", title: "Warm-up line", clinical_framework: "CIMT", template_type: "stepped",
      parts_json: [[{x: 0.1, y: 0.5}, {x: 0.9, y: 0.5}]],
      image_url: null, guide_width: "medium", default_opacity: 1, step_order: 1, is_active: true,
      status: "pending", doctor_note: null,
    },
    {
      id: 103, patient_code: "PT-TEST", title: "Leaf picture", clinical_framework: "CIMT", template_type: "image",
      parts_json: null, image_url: IMAGE_URL, guide_width: "fine", default_opacity: 0.8, step_order: 3, is_active: true,
      status: "pending", doctor_note: null,
    },
  ]
}

type Mode = "down" | "error500" | "ok"

class StubSupabase implements SyncTransport {
  mode: Mode = "down"
  calls: Call[] = []
  imageLoads: string[] = []
  constructor(private texture: Texture | null) {}

  request(url: string, method: string, headers: {[k: string]: string}, body: string | null): Promise<SyncResponse | null> {
    this.calls.push({url, method, headers, body})
    if (this.mode === "down") return Promise.resolve(null)
    if (this.mode === "error500") return Promise.resolve({status: 500, text: "{\"message\":\"boom\"}"})
    if (method === "GET" && url.indexOf("/rest/v1/assignments?") >= 0) {
      return Promise.resolve({status: 200, text: JSON.stringify(portalRows())})
    }
    if (method === "PATCH" && url.indexOf("/rest/v1/assignments?id=eq.") >= 0) return Promise.resolve({status: 204, text: ""})
    if (method === "POST" && url.indexOf("/rest/v1/session_logs") >= 0) return Promise.resolve({status: 201, text: ""})
    return Promise.resolve({status: 404, text: "not stubbed"})
  }

  loadImage(url: string): Promise<Texture | null> {
    this.imageLoads.push(url)
    return Promise.resolve(this.texture)
  }

  find(method: string, part: string): Call[] {
    return this.calls.filter((c) => c.method === method && c.url.indexOf(part) >= 0)
  }
}

/** Finish the current assignment with Next (API; the real button path is covered by c3/c4). */
async function finishCurrent(main: SteadyTraceMain): Promise<void> {
  expect(await waitFor(() => main.phase === "ready", 4000)).toBe(true)
  const idx = main.currentAssignmentIndex
  const presses = Math.max(1, main.partCount)
  for (let i = 0; i < presses; i++) {
    main.next()
    await sleep(150)
  }
  expect(await waitFor(() => main.currentAssignmentIndex !== idx || main.summaryVisible, 5000)).toBe(true)
}

@component
export class SteadyTraceRemoteSyncScenario extends Scenario {
  async run(): Promise<void> {
    const main = getMain()
    const ui = new SteadyTraceLeafInteractor()
    await waitForReadyAndResting(main)
    const cloud = main.cloudSync
    expect(cloud !== null && cloud !== undefined).toBe(true)
    const stub = new StubSupabase(main.guideRenderer.mandalaTexture ?? null)
    cloud.useTestTransport(stub, CONFIG)
    try {
      expect(cloud.isConfigured).toBe(true)

      // ---- 1. Offline fallback: no connection, then a server error. The local series stays.
      for (const mode of ["down", "error500"] as Mode[]) {
        stub.mode = mode
        main.sync()
        expect(await waitFor(() => main.syncStatus === "offline", 3000)).toBe(true)
        tlog("offline (" + mode + "): note='" + main.syncNote + "' status=" + cloud.lastStatus + " id=" + main.currentAssignmentId)
        expect(main.syncNote).toBe(OFFLINE_NOTE)
        expect(textOf("SyncStatusNote")).toBe(OFFLINE_NOTE)
        expect(main.currentAssignmentId).toBe("a1-spiral")
        expect(main.assignmentCount).toBe(3)
        await sleep(300)
      }
      const get = stub.find("GET", "/rest/v1/assignments?")
      expect(get.length).toBe(2)
      tlog("GET " + get[0].url)
      expect(get[0].url).toBe("https://stub.supabase.invalid/rest/v1/assignments?patient_code=eq.PT-TEST&is_active=eq.true"
        + "&order=step_order.asc&select=id,patient_code,title,clinical_framework,template_type,parts_json,image_url,"
        + "guide_width,default_opacity,step_order,is_active,status,doctor_note")
      expect(get[0].headers["apikey"]).toBe("anon-test-key")
      expect(get[0].headers["Authorization"]).toBe("Bearer anon-test-key")

      // ---- 2. Remote queue: stepped single + multi-stroke parts and an image assignment.
      stub.mode = "ok"
      main.sync()
      expect(await waitFor(() => main.syncStatus === "synced", 3000)).toBe(true)
      tlog("synced: note='" + main.syncNote + "' first=" + main.currentAssignmentId + " title=" + main.currentAssignmentTitle)
      expect(main.syncNote).toBe("Synced 3 assignments")
      expect(main.assignmentCount).toBe(3)
      expect(main.currentAssignmentId).toBe("101") // ordered by step_order
      expect(main.partCount).toBe(1)
      expect(main.guideOpacity).toBe(1) // default_opacity is ignored: always full visibility

      // ---- 3a. A1 (id 101) finished -> PATCH assignments?id=eq.101 {status: completed}.
      await finishCurrent(main)
      expect(await waitFor(() => main.completedAssignmentIds.indexOf("101") >= 0, 3000)).toBe(true)
      const patch1 = stub.find("PATCH", "/rest/v1/assignments?id=eq.101")
      expect(patch1.length).toBe(1)
      expect(patch1[0].url).toBe("https://stub.supabase.invalid/rest/v1/assignments?id=eq.101")
      expect(patch1[0].body).toBe("{\"status\":\"completed\"}")
      expect(stub.find("POST", "session_logs").length).toBe(0) // logs wait for the mood check-in

      // ---- A2 (id 102): the multi-stroke {x,y} part renders as two separate strokes, plus the doctor note.
      expect(await waitFor(() => main.currentAssignmentId === "102" && main.phase === "ready", 4000)).toBe(true)
      expect(main.partCount).toBe(2)
      expect(main.doctorNote).toBe("Lift the pen between the eyes")
      await ui.tap("ShowMeButton", 200) // one replay for replays_used
      await finishCurrent(main)
      expect(await waitFor(() => main.completedAssignmentIds.indexOf("102") >= 0, 3000)).toBe(true)

      // ---- A3 (id 103): image assignment, the remote image_url texture replaces the bundled one.
      expect(await waitFor(() => main.currentAssignmentId === "103", 4000)).toBe(true)
      expect(main.isImageAssignment).toBe(true)
      expect(await waitFor(() => main.remoteImageAssignmentId === "103", 3000)).toBe(true)
      expect(stub.imageLoads.join(",")).toBe(IMAGE_URL)
      await finishCurrent(main)
      expect(await waitFor(() => main.completedAssignmentIds.indexOf("103") >= 0, 3000)).toBe(true)

      // ---- Summary: three pending rows, then the mood tap (real UI) sends them together.
      expect(await waitFor(() => main.summaryVisible, 5000)).toBe(true)
      await sleep(400)
      const pending = main.pendingSessionLogs
      tlog("pending rows: " + JSON.stringify(pending))
      expect(pending.length).toBe(3)
      expect(textOf("MoodPromptText")).toBe("How are you feeling?")
      await ui.tap("MoodEnergized", 300)
      expect(await waitFor(() => stub.find("POST", "/rest/v1/session_logs").length === 1, 3000)).toBe(true)
      const post = stub.find("POST", "/rest/v1/session_logs")[0]
      tlog("POST " + post.url + " body=" + post.body)
      expect(post.url).toBe("https://stub.supabase.invalid/rest/v1/session_logs")
      expect(post.headers["Content-Type"]).toBe("application/json")
      expect(post.headers["Prefer"]).toBe("return=minimal")
      const rows = JSON.parse(post.body) as any[]
      expect(rows.length).toBe(3)
      expect(rows.map((r) => r.assignment_id).join(",")).toBe("101,102,103")
      expect(typeof rows[0].assignment_id).toBe("number") // portal id type preserved
      expect(rows.map((r) => r.assignment_title).join("|")).toBe("Warm-up line|Two eyes|Leaf picture")
      expect(rows.map((r) => r.parts_completed).join(",")).toBe("1,2,1")
      expect(rows.map((r) => r.replays_used).join(",")).toBe("0,1,0")
      for (const r of rows) {
        expect(r.patient_code).toBe("PT-TEST")
        expect(r.mood).toBe("energized")
        expect(typeof r.duration_seconds === "number" && r.duration_seconds >= 0).toBe(true)
        expect(Object.keys(r).sort().join(",")).toBe(
          "assignment_id,assignment_title,duration_seconds,mood,parts_completed,patient_code,replays_used,snapshot_url")
        // The drawing snapshot: always present in Preview — the render-target JPEG, or the vector SVG fallback.
        const snap = r.snapshot_url
        expect(typeof snap === "string" && (snap.indexOf("data:image/jpeg;base64,") === 0
          || snap.indexOf("data:image/svg+xml;base64,") === 0)
          && snap.length > 200 && snap.length <= 70000).toBe(true)
        expect(r.clinician_note === undefined).toBe(true) // clinician-only column, never written by the Lens
      }
      const shots = rows.filter((r) => typeof r.snapshot_url === "string").length
      tlog("snapshot_url: " + shots + "/3 rows with a picture, sizes "
        + rows.map((r) => (r.snapshot_url ? r.snapshot_url.length : 0)).join(",")
        + " (snapshot status " + (main.snapshot ? main.snapshot.lastStatus : "not wired") + ")")
      if (main.snapshot) expect(shots).toBe(3) // Preview renders the paper offscreen, so every row has one
      expect(await waitFor(() => main.lastSessionLogsSaved, 2000)).toBe(true)
      expect(main.pendingSessionLogs.length).toBe(0)
      expect(main.summaryUI.getSelectedMood()).toBe("energized")
      expect(main.summaryUI.isMoodLocked()).toBe(true)
      expect(textOf("MoodPromptText")).toBe("Thanks for your feedback!")

      // The row locks after one choice: the other moods stop taking taps, so no second log is sent.
      for (const n of ["MoodSteady", "MoodTired"]) {
        const o = findSceneObjectByName(n)
        const b = o ? (o.getComponent(Button.getTypeName()) as Button) : null
        expect(b !== null && b.inactive).toBe(true)
      }
      await sleep(300)
      expect(stub.find("POST", "/rest/v1/session_logs").length).toBe(1)
      expect(main.summaryUI.getSelectedMood()).toBe("energized")

      // A few seconds after the mood, the card fades out and hides itself.
      expect(await waitFor(() => main.summaryUI.isFading(), 6000, 16)).toBe(true)
      expect(main.summaryVisible).toBe(true)
      expect(await waitFor(() => !main.summaryVisible, 3000)).toBe(true)
      expect(main.summaryUI.isFading()).toBe(false)
      const cardHost = findSceneObjectByName("SummaryContent")
      expect(cardHost !== null && !cardHost.isEnabledInHierarchy).toBe(true)
      tlog("c10: summary card faded out after the mood check-in")
      tlog("c10: remote queue, image, offline fallback and write-back verified")
    } finally {
      cloud.useTestTransport(null)
    }
  }
}
