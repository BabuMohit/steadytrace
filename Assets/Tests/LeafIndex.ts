import {scenariosIndex} from "Leaf.lspkg/Scenarios/decorator/ScenarioIndexDecorator"
import {ScenarioMetadata} from "Leaf.lspkg/Scenarios/scenario/ScenarioMetadata"
import {SteadyTraceOpensWorkingScenario} from "./SteadyTraceOpensWorkingScenario"
import {SteadyTraceControlsScenario} from "./SteadyTraceControlsScenario"
import {SteadyTracePartNavScenario} from "./SteadyTracePartNavScenario"
import {SteadyTraceCompletionScenario} from "./SteadyTraceCompletionScenario"
import {SteadyTraceSwitcherScenario} from "./SteadyTraceSwitcherScenario"
import {SteadyTraceVoiceScenario} from "./SteadyTraceVoiceScenario"
import {SteadyTraceDemoPenScenario} from "./SteadyTraceDemoPenScenario"
import {SteadyTraceDotReplayScenario} from "./SteadyTraceDotReplayScenario"
import {SteadyTraceOnboardingScenario} from "./SteadyTraceOnboardingScenario"
import {SteadyTraceRemoteSyncScenario} from "./SteadyTraceRemoteSyncScenario"

@component
export class LeafIndex extends BaseScriptComponent {
  @scenariosIndex
  static scenariosIndex: ScenarioMetadata[] = [
    {id: "c1-opens-working", typename: SteadyTraceOpensWorkingScenario.getTypeName()},
    {id: "c2-showme-width-opacity", typename: SteadyTraceControlsScenario.getTypeName()},
    {id: "c3-next-back-reps", typename: SteadyTracePartNavScenario.getTypeName()},
    {id: "c4-completion-summary-restart", typename: SteadyTraceCompletionScenario.getTypeName()},
    {id: "c5-switcher", typename: SteadyTraceSwitcherScenario.getTypeName()},
    {id: "c6-voice-commands", typename: SteadyTraceVoiceScenario.getTypeName()},
    {id: "c7-demo-pen", typename: SteadyTraceDemoPenScenario.getTypeName()},
    {id: "c8-dot-look-and-replays", typename: SteadyTraceDotReplayScenario.getTypeName()},
    {id: "c9-onboarding-place-paper", typename: SteadyTraceOnboardingScenario.getTypeName()},
    {id: "c10-remote-queue-writeback", typename: SteadyTraceRemoteSyncScenario.getTypeName()},
  ]
}
