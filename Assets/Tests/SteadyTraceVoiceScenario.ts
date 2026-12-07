/**
 * Voice commands (brief: "Next · Back · Show me · Thicker · Fade" trigger the same actions as the buttons)
 * plus the cyan "Heard: X" confirmation flash in the voice-hint pill (1.5 s).
 *
 * Input path: main.simulateVoice(text) feeds a FINAL transcript through SteadyTraceVoice.handleTranscript —
 * the exact function live ASR calls on each final phrase (keyword match -> cooldown -> flash -> action).
 * Only the microphone/ASR service itself is bypassed, so this runs in any preview, signed in or not.
 */
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {Slider} from "UIKit.lspkg/Scripts/Components/Slider/Slider"
import {SteadyTraceLeafInteractor, getMain, textOf, tlog, waitForReadyAndResting} from "./SteadyTraceLeafHelpers"
import {SteadyTraceMain} from "../Scripts/SteadyTraceMain"

// ---- Read the REAL on-screen controls (not Main's state) so we prove voice and buttons stay in sync.

function buttonOf(name: string): Button | null {
  const o = findSceneObjectByName(name)
  return o ? (o.getComponent(Button.getTypeName()) as Button) : null
}

/** Which width pill is shown selected on the strip: "wide" | "medium" | "fine" | "none" | "many". */
function selectedWidthPill(): string {
  const names: [string, string][] = [["WidthWide", "wide"], ["WidthMedium", "medium"], ["WidthFine", "fine"]]
  const on = names.filter(([n]) => {
    const b = buttonOf(n)
    return b !== null && b.isOn
  })
  return on.length === 0 ? "none" : on.length > 1 ? "many" : on[0][1]
}

/** Opacity the slider knob is showing (slider 0..1 maps to 20%..100%). */
function sliderOpacity(): number {
  const o = findSceneObjectByName("OpacitySlider")
  const s = o ? (o.getComponent(Slider.getTypeName()) as Slider) : null
  return s ? 0.2 + s.currentValue * 0.8 : -1
}

function backButtonEnabled(): boolean {
  const b = buttonOf("BackButton")
  return b !== null && !b.inactive
}

function logControls(tag: string): void {
  tlog("controls after " + tag + ": counter='" + textOf("RepCounterText") + "' back=" + (backButtonEnabled() ? "enabled" : "disabled")
    + " widthPill=" + selectedWidthPill() + " slider=" + sliderOpacity().toFixed(2) + " label='" + textOf("OpacityLabel") + "'")
}

/** Past the 0.8 s voice cooldown, still inside the 1.5 s flash. */
const BETWEEN_COMMANDS_MS = 1000

function isCyan(c: vec4 | null): boolean {
  return c !== null && c.x < 0.15 && c.y > 0.85 && c.z > 0.95
}

function isOffWhite(c: vec4 | null): boolean {
  return c !== null && c.x > 0.85 && c.y > 0.85 && c.z > 0.85
}

function expectFlash(main: SteadyTraceMain, label: string): void {
  const ui = main.tableControlsUI
  const shown = textOf("VoiceHintText")
  const col = ui.getRenderedHintColor()
  tlog("flash after '" + label + "': heard='" + ui.getHeardText() + "' rendered='" + shown + "' color=" + (col ? col.toString() : "null"))
  expect(ui.getHeardText()).toBe("Heard: " + label)
  expect(shown).toBe("Heard: " + label)
  expect(isCyan(col)).toBe(true)
  expect(ui.isVoiceHintVisible()).toBe(true)
}

@component
export class SteadyTraceVoiceScenario extends Scenario {
  async run(): Promise<void> {
    const main = getMain()
    await waitForReadyAndResting(main)
    tlog("voice: live ASR available=" + main.voiceAvailable)
    expect(main.currentAssignmentIndex).toBe(0)
    expect(main.currentPartIndex).toBe(0)

    // ---- "Next" (natural phrasing) -> same as NextButton.
    const rep0 = main.repCount
    expect(main.simulateVoice("Next please")).toBe(true)
    expect(main.lastVoiceCommand).toBe("Next")
    expect(main.currentPartIndex).toBe(1)
    expect(main.partState(0)).toBe("done")
    expect(main.repCount).toBe(rep0 + 1)
    expectFlash(main, "Next")
    logControls("'next'")
    expect(textOf("RepCounterText")).toBe("Parts: " + (rep0 + 1)) // on-screen counter updated
    expect(backButtonEnabled()).toBe(true) // Back button now usable, same as after tapping Next

    // ---- Flash lasts ~1.5 s, then the normal off-white hint returns.
    await sleep(BETWEEN_COMMANDS_MS)
    expect(main.tableControlsUI.getHeardText()).toBe("Heard: Next")
    await sleep(800)
    const restored = textOf("VoiceHintText")
    tlog("after 1.8 s: heard='" + main.tableControlsUI.getHeardText() + "' rendered='" + restored + "'")
    expect(main.tableControlsUI.getHeardText()).toBe("")
    expect(restored).toBe(main.voiceAvailable ? "Voice" : "Voice off")
    if (main.voiceAvailable) expect(isOffWhite(main.tableControlsUI.getRenderedHintColor())).toBe(true)

    // ---- "Back" -> same as BackButton.
    expect(main.simulateVoice("go back")).toBe(true)
    expect(main.lastVoiceCommand).toBe("Back")
    expect(main.currentPartIndex).toBe(0)
    expect(main.partState(0)).toBe("active")
    expectFlash(main, "Back")
    logControls("'go back'")
    expect(backButtonEnabled()).toBe(false) // back on Part 1: Back button greyed, same as the button path
    expect(textOf("RepCounterText")).toBe("Parts: " + (rep0 + 1)) // Back never un-counts a part
    await sleep(BETWEEN_COMMANDS_MS)

    // ---- "Back" on Part 1 stays on Part 1 (brief: never below Part 1), but is still confirmed as heard.
    expect(main.simulateVoice("back")).toBe(true)
    expect(main.currentPartIndex).toBe(0)
    expect(main.currentAssignmentIndex).toBe(0)
    expectFlash(main, "Back")
    await sleep(BETWEEN_COMMANDS_MS)

    // ---- "Show me" -> replays the dot once.
    const travel0 = main.dotTravelCount
    const showMe0 = main.showMeCount
    expect(main.simulateVoice("show again")).toBe(true)
    expect(main.lastVoiceCommand).toBe("Show again")
    expect(main.dotTravelCount).toBe(travel0 + 1)
    expect(main.showMeCount).toBe(showMe0 + 1)
    expect(main.dotState).toBe("travelling") // the dot is visibly moving again
    expectFlash(main, "Show again")
    await sleep(BETWEEN_COMMANDS_MS)

    // ---- "Thicker" -> one width step wider (Fine -> Medium).
    main.setWidth("fine")
    expect(main.lineWidth).toBe("fine")
    expect(selectedWidthPill()).toBe("fine")
    const cm0 = main.lineWidthCm
    expect(main.simulateVoice("thicker")).toBe(true)
    expect(main.lastVoiceCommand).toBe("Thicker")
    expect(main.lineWidth).toBe("medium")
    expectFlash(main, "Thicker")
    logControls("'thicker'")
    expect(selectedWidthPill()).toBe("medium") // the Medium pill is the one shown selected now
    expect(main.lineWidthCm > cm0).toBe(true) // the cyan line actually got wider
    await sleep(BETWEEN_COMMANDS_MS)

    // ---- "Fade" -> opacity one step lower (-25%).
    const op0 = main.guideOpacity
    expect(main.simulateVoice("fade")).toBe(true)
    expect(main.lastVoiceCommand).toBe("Fade")
    tlog("fade: opacity " + op0 + " -> " + main.guideOpacity)
    expect(Math.abs(main.guideOpacity - Math.max(0.2, op0 - 0.25)) < 0.01).toBe(true)
    expectFlash(main, "Fade")
    logControls("'fade'")
    const pct = Math.round(main.guideOpacity * 100)
    expect(textOf("OpacityLabel")).toBe(pct + "%") // slider label shows the new value
    expect(Math.abs(sliderOpacity() - main.guideOpacity) < 0.02).toBe(true) // slider knob moved to match
    expect(Math.abs(main.renderedOpacity - main.guideOpacity) < 0.02).toBe(true) // guide really faded

    // ---- Unrelated speech does nothing and shows no confirmation.
    await sleep(1800)
    expect(main.tableControlsUI.getHeardText()).toBe("")
    const partBefore = main.currentPartIndex
    expect(main.simulateVoice("hello there")).toBe(false)
    expect(main.currentPartIndex).toBe(partBefore)
    expect(main.lastVoiceCommand).toBe("Fade")
    expect(main.tableControlsUI.getHeardText()).toBe("")

    // ---- Unmatched phrase is shown (so the user knows they were heard), but is not a "Heard:" command.
    const unmatchedShown = textOf("VoiceHintText")
    tlog("unmatched shown='" + unmatchedShown + "'")
    expect(unmatchedShown.indexOf("Not a command")).toBe(0)

    // ---- Live partial transcript appears while speaking (proof the mic reaches ASR), no action fires.
    await sleep(1600)
    const partsBefore = main.voicePartialCount
    expect(main.simulateVoice("nex", false)).toBe(false)
    expect(main.voicePartialCount).toBe(partsBefore + 1)
    const liveShown = textOf("VoiceHintText")
    tlog("partial shown='" + liveShown + "'")
    expect(liveShown).toBe("…nex")
    expect(main.currentPartIndex).toBe(partBefore)

    // ---- Mic button: tapping it restarts listening and confirms on the pill.
    await sleep(1600)
    const ui = new SteadyTraceLeafInteractor()
    await ui.tap("MicButton", 100)
    const micShown = textOf("VoiceHintText")
    tlog("after mic tap: voiceAvailable=" + main.voiceAvailable + " shown='" + micShown + "'")
    expect(micShown.indexOf(main.voiceAvailable ? "Listening" : "Voice unavailable")).toBe(0)
    // ...and opens the Voice commands panel in the middle of the view, listing every keyword.
    expect(main.tableControlsUI.isVoicePanelOpen()).toBe(true)
    expect(main.tableControlsUI.getVoiceCommandList().join(",")).toBe("Next,Back,Show again,Thicker,Fade")
    tlog("panel status='" + main.tableControlsUI.getVoicePanelStatus() + "'")
    expect(main.tableControlsUI.getVoicePanelStatus().length > 0).toBe(true)
    await sleep(1000)
    // Tapping the mic again closes it.
    await ui.tap("MicButton", 100)
    expect(main.tableControlsUI.isVoicePanelOpen()).toBe(false)
    await sleep(1000)

    // ---- Cooldown: a duplicate final within 0.8 s fires only once.
    expect(main.simulateVoice("next")).toBe(true)
    expect(main.currentPartIndex).toBe(1)
    expect(main.simulateVoice("next")).toBe(false)
    expect(main.currentPartIndex).toBe(1)
    tlog("voice scenario: all commands mapped to their button actions")
  }
}
