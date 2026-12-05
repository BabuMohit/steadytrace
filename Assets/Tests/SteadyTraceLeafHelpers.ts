/**
 * SteadyTraceLeafHelpers — shared LEAF test helpers for SteadyTrace scenarios.
 * Test-only. Reads Lens state through SteadyTraceMain's public read-only getters and drives
 * the real UIKit controls through InteractionKit Interactables (DefaultLeafInteractor).
 */
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {DefaultLeafInteractor} from "Leaf.lspkg/Interactors/interactor/DefaultLeafInteractor"
import {findInteractablesByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {SteadyTraceMain} from "../Scripts/SteadyTraceMain"

export function tlog(msg: string): void {
  print("[SteadyTraceLEAF] " + msg)
}

export function getMain(): SteadyTraceMain {
  const root = findSceneObjectByName("SteadyTraceRoot")
  if (!root) throw new Error("SteadyTraceRoot not found")
  const main = root.getComponent(SteadyTraceMain.getTypeName()) as SteadyTraceMain
  if (!main) throw new Error("SteadyTraceMain component not found on SteadyTraceRoot")
  return main
}

/** Poll `cond` every frame-ish until true or timeout. Returns whether it became true. */
export async function waitFor(cond: () => boolean, timeoutMs: number, stepMs: number = 50): Promise<boolean> {
  let waited = 0
  while (waited <= timeoutMs) {
    if (cond()) return true
    await sleep(stepMs)
    waited += stepMs
  }
  return cond()
}

/**
 * Wait for Lens start and go past the welcome / find-your-paper steps by placing the sheet on the
 * authored (stand-in) paper — c9 covers the onboarding flow itself.
 */
export async function passOnboarding(main: SteadyTraceMain): Promise<void> {
  const started = await waitFor(() => main.isStarted, 5000)
  if (!started) throw new Error("SteadyTraceMain never started")
  if (main.onboardingStep !== "done") main.skipOnboarding()
}

/** Wait for Lens start and the first-open dot travel to finish (dot resting). */
export async function waitForReadyAndResting(main: SteadyTraceMain): Promise<void> {
  await passOnboarding(main)
  const rested = await waitFor(() => main.dotTravelCount >= 1 && main.dotState === "resting", 12000)
  if (!rested) {
    throw new Error("initial dot never travelled+rested: travel=" + main.dotTravelCount + " state=" + main.dotState)
  }
  // Drop the automatic second intro play so it can't land mid-test (c1 and c8 cover it).
  main.guideRenderer.skipIntroReplays()
}

export class SteadyTraceLeafInteractor extends DefaultLeafInteractor {
  findButton(name: string): Interactable {
    const list = findInteractablesByName(name)
    if (!list || list.length === 0) throw new Error('Interactable "' + name + '" not found')
    return list[0]
  }

  async tap(name: string, settleMs: number = 300): Promise<void> {
    const b = this.findButton(name)
    tlog("tap " + name)
    await this.trigger(b)
    if (settleMs > 0) await sleep(settleMs)
  }
}

/** Guide child objects are created at runtime under the renderer's SceneObject (GuideRoot). */
export function guideChild(main: SteadyTraceMain, name: string): SceneObject | null {
  const root = main.guideRenderer.getSceneObject()
  for (let i = 0; i < root.getChildrenCount(); i++) {
    const c = root.getChild(i)
    if (!isNull(c) && c.name === name) return c
  }
  return null
}

export function childRmv(obj: SceneObject | null): RenderMeshVisual | null {
  if (!obj) return null
  return obj.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
}

export function childColor(main: SteadyTraceMain, name: string): vec4 | null {
  const rmv = childRmv(guideChild(main, name))
  if (!rmv || !rmv.mainMaterial) return null
  return rmv.mainMaterial.mainPass.baseColor as vec4
}

export function textOf(objName: string): string {
  const o = findSceneObjectByName(objName)
  if (!o) return "<missing " + objName + ">"
  const t = o.getComponent("Component.Text") as Text
  return t ? t.text : "<no Text on " + objName + ">"
}

export function near(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol
}
