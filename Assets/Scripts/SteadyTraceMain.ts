/**
 * SteadyTraceMain — entry orchestrator (on authored SceneObject "SteadyTraceRoot", top of hierarchy).
 *
 * Owns: lifecycle, the session state machine (SteadyTraceSession), banner/transition timers,
 * wiring UI events + voice + sync to the same actions, and the public LEAF action/state API.
 * Expects @inputs: guideRenderer, the four *UI modules, optional cloudSync.
 * Must not: create UI (Text/UIKit live only in *UI.ts), build authored roots, or touch any
 * sibling ScriptComponent from onAwake (all cross-component work happens in onStart).
 * Size: >400 lines because the LEAF test surface (10 actions + ~30 read-only getters) is
 * required to live on this one component; logic itself is delegated to State/GuideRenderer.
 */
import { SteadyTraceGuideRenderer } from "./SteadyTraceGuideRenderer";
import { SteadyTraceTableControlsUI } from "./SteadyTraceTableControlsUI";
import { SteadyTraceControlsStripUI } from "./SteadyTraceControlsStripUI";
import { SteadyTraceStatusUI } from "./SteadyTraceStatusUI";
import { SteadyTraceSummaryUI } from "./SteadyTraceSummaryUI";
import { SteadyTraceCloudSync } from "./SteadyTraceCloudSync";
import { PaperStroke, SteadyTraceSnapshot } from "./SteadyTraceSnapshot";
import { SteadyTraceSession } from "./SteadyTraceState";
import { buildTodaysSeries } from "./SteadyTraceQueue";
import { SteadyTraceAudioController } from "./SteadyTraceAudioController";
import { SteadyTraceVoice } from "./SteadyTraceVoice";
import { PaperPose, SteadyTracePaperPlacer } from "./SteadyTracePaperPlacer";
import { POSITIVE_NOTES, SearchState, SteadyTraceOnboardingUI } from "./SteadyTraceOnboardingUI";
import {
    Assignment,
    DotState,
    GuideWidth,
    Mood,
    SessionLogRow,
    PartState,
    Phase,
    SessionSummaryData,
    TemplateType,
} from "./SteadyTraceTypes";
import {
    DOCTOR_NOTE_SECONDS,
    OFFLINE_NOTE,
    OFFLINE_NOTE_SECONDS,
    ROOTS,
    SYNC_TOAST_SECONDS,
    VOICE_HINT_TEXT,
    completeBanner,
    readyBanner,
    syncedNote,
} from "./SteadyTraceSceneContracts";

/** Most finished-assignment rows kept while offline (oldest dropped first). */
const MAX_PENDING_LOGS = 50;

/** How long the cyan "Heard: X" voice confirmation stays in the hint pill. */
const HEARD_FLASH_SECONDS = 1.5;
/** After a mood is picked the summary card stays this long with its thank-you, then fades out. */
const SUMMARY_LINGER_SECONDS = 4.0;
const SUMMARY_FADE_SECONDS = 0.8;

/** GuideRoot sits this far above the paper's top surface (keeps the ribbons off the paper). */
const GUIDE_ABOVE_PAPER_CM = 0.1;
/** Preview: how far around the stand-in paper the gaze ray counts as "on the table". */
const EDITOR_TABLE_RADIUS_CM = 60;
/** Children of SteadyTraceRoot that make up the session rig (hidden until the paper is placed). */
const RIG_CHILDREN = ["GuideRoot", "TableControls", "ControlsStrip", "StatusUI", "SummaryCard", "DemoPen (preview only)"];

export type OnboardingStepName = "welcome" | "place" | "done";

interface PendingTimer {
    tag: string;
    at: number;
    fn: () => void;
}

@component
export class SteadyTraceMain extends BaseScriptComponent {
    @input
    guideRenderer!: SteadyTraceGuideRenderer;

    @input
    tableControlsUI!: SteadyTraceTableControlsUI;

    @input
    controlsStripUI!: SteadyTraceControlsStripUI;

    @input
    statusUI!: SteadyTraceStatusUI;

    @input
    summaryUI!: SteadyTraceSummaryUI;

    @input
    @allowUndefined
    cloudSync: SteadyTraceCloudSync;

    @input
    @allowUndefined
    @hint("Takes a picture of the drawing when an assignment is finished (session_logs.snapshot_url)")
    snapshot: SteadyTraceSnapshot;

    @input
    @allowUndefined
    @hint("Welcome + 'find your paper' card")
    onboardingUI: SteadyTraceOnboardingUI;

    @input
    @allowUndefined
    @hint("Gaze/World Query paper placement")
    paperPlacer: SteadyTracePaperPlacer;

    @input
    @hint("Start with the welcome card and paper placement (off = open straight on the authored sheet)")
    onboardingEnabled: boolean = true;

    @input
    @hint("Seconds each transition banner stays up")
    @widget(new SliderWidget(0.5, 5, 0.1))
    bannerSeconds: number = 2.0;

    @input
    voiceEnabled: boolean = true;

    @input
    soundEnabled: boolean = true;

    @input
    @hint("Fetch the Snap Cloud queue once at start (Layer 2)")
    autoSyncOnStart: boolean = false;

    @input
    @widget(new ComboBoxWidget([
        new ComboBoxItem("1", 0),
        new ComboBoxItem("2", 1),
        new ComboBoxItem("3", 2),
        new ComboBoxItem("4", 3),
    ]))
    startAssignmentIndex: number = 0;

    private session: SteadyTraceSession | null = null;
    private audio: SteadyTraceAudioController | null = null;
    private voice: SteadyTraceVoice | null = null;
    private started = false;
    private refsOk = false;
    private timers: PendingTimer[] = [];
    private _bannerText = "";
    private _bannerVisible = false;
    private _summaryVisible = false;
    private _lastSummary: SessionSummaryData | null = null;
    private _syncStatus = "local";
    /** Text under the Sync button right now ("" = hidden). */
    private _syncNote = "";
    private _doctorNote = "";
    /** Id of the image assignment whose remote image_url texture is on the guide ("" = bundled image). */
    private _remoteImageFor = "";
    private _doctorNoteVisible = false;
    private _voiceAvailable = false;
    private _assignmentEntries = 0;
    private _onboarding: OnboardingStepName = "done";
    private _positiveNote = "";
    private _placement: PaperPose | null = null;
    private _searchShown: SearchState | null = null;
    private _autoLocked = false;
    /** Counters when the current assignment was entered, so each session_logs row is per assignment. */
    private _asgStartTime = 0;
    private _asgStartReps = 0;
    private _asgStartShowMe = 0;
    /** Finished assignments waiting for the mood check-in (then POSTed to session_logs together). */
    private _pendingLogs: SessionLogRow[] = [];
    /** Rows of the last session_logs write attempt, and whether it was stored. */
    private _lastLogRows: SessionLogRow[] = [];
    private _lastLogSaved = false;
    private _logWrites = 0;
    /** Snapshot captures still running; a session_logs POST waits for them (each has its own timeout). */
    private _snapshotsInFlight: Promise<void>[] = [];
    /** Portal ids PATCHed to status "completed" this run (LEAF / logging). */
    private _completedPatched: string[] = [];
    private authoredRootPos: vec3 = vec3.zero();
    private authoredRootRot: quat = quat.quatIdentity();
    private guideLocal: vec3 = new vec3(0, -29.8, -32);

    // ------------------------------------------------------------------ lifecycle

    onAwake(): void {
        // Own-field setup only. Sibling ScriptComponents are not awake yet.
        this.refsOk = this.validateRefs();
        const rt = this.getSceneObject().getTransform();
        this.authoredRootPos = rt.getWorldPosition();
        this.authoredRootRot = rt.getWorldRotation();
        if (this.guideRenderer) this.guideLocal = this.guideRenderer.getSceneObject().getTransform().getLocalPosition();
        this.createEvent("OnStartEvent").bind(() => this.onStart());
        this.createEvent("UpdateEvent").bind(() => {
            this.tickTimers();
            this.tickOnboarding();
        });
    }

    private validateRefs(): boolean {
        const missing: string[] = [];
        if (!this.guideRenderer) missing.push("guideRenderer");
        if (!this.tableControlsUI) missing.push("tableControlsUI");
        if (!this.controlsStripUI) missing.push("controlsStripUI");
        if (!this.statusUI) missing.push("statusUI");
        if (!this.summaryUI) missing.push("summaryUI");
        if (missing.length > 0) {
            print("[SteadyTrace] Main: required @input not wired: " + missing.join(", ") + " — check bootstrap wiring.");
        }
        // Only the guide is essential to run; UI calls are null-guarded.
        return !!this.guideRenderer;
    }

    private onStart(): void {
        // The guide is always drawn at full opacity (no slider, no "Fade").
        this.session = new SteadyTraceSession(buildTodaysSeries(), getTime());
        this.hideStandInsOnDevice();
        try {
            this.audio = new SteadyTraceAudioController(this.getSceneObject());
            this.audio.setMuted(!this.soundEnabled);
        } catch (e) {
            this.audio = null;
            print("[SteadyTrace] audio init failed: " + e);
        }
        this.subscribeUI();
        this.started = true;

        this.startVoice();
        this.pushQueueLabels();
        if (this.controlsStripUI) this.controlsStripUI.setSyncStatus("", false);
        if (this.summaryUI) this.summaryUI.hideSummary();
        if (this.statusUI) this.statusUI.setRepCount(0);

        if (this.useOnboarding()) {
            this.beginOnboarding();
            return;
        }
        this.beginSession();
    }

    /** The usual flow: open the first assignment on the (now placed) sheet. */
    private beginSession(): void {
        if (!this.session) return;
        const startIndex = Math.max(0, Math.min(this.startAssignmentIndex, this.session.assignmentCount - 1));
        if (startIndex !== 0) this.session.selectAssignment(startIndex);
        this.enterCurrentAssignment();
        print("[SteadyTrace] started — " + this.session.assignmentCount + " assignments, opening " + this.currentAssignmentId);
        if (this.autoSyncOnStart) this.sync();
    }

    // ------------------------------------------------------------------ onboarding (welcome → paper → session)

    private useOnboarding(): boolean {
        return this.onboardingEnabled && !!this.onboardingUI && !!this.paperPlacer;
    }

    private beginOnboarding(): void {
        this._onboarding = "welcome";
        this.setRigVisible(false);
        this.prepareEditorSurface();
        this._positiveNote = POSITIVE_NOTES[Math.floor(Math.random() * POSITIVE_NOTES.length)];
        this.onboardingUI.onContinue.add(() => this.continueOnboarding());
        this.onboardingUI.onStart.add(() => this.startFromPaper());
        this.onboardingUI.showWelcome(this._positiveNote);
        this.paperPlacer.setCardMode("head");
        print("[SteadyTrace] onboarding: welcome — \"" + this._positiveNote + "\"");
    }

    /**
     * Preview only: the stand-in table and sheet play the part of the real desk, so they must stay put
     * when the rig moves onto the placed paper. Detach them from the root (keeping their world pose) and
     * hand the stand-in paper's top plane to the placer to hit-test against.
     */
    private prepareEditorSurface(): void {
        if (!this.isEditor()) return;
        const root = this.getSceneObject();
        for (let i = root.getChildrenCount() - 1; i >= 0; i--) {
            const c = root.getChild(i);
            if (c.name === "StandIns") c.setParentPreserveWorldTransform(null);
        }
        const top = this.guideRenderer.getSceneObject().getTransform().getWorldPosition().sub(new vec3(0, GUIDE_ABOVE_PAPER_CM, 0));
        this.paperPlacer.setEditorSurface(top, EDITOR_TABLE_RADIUS_CM);
        const f = this.authoredRootRot.multiplyVec3(new vec3(0, 0, -1));
        this.paperPlacer.setEditorPaper(top, Math.atan2(-f.x, -f.z));
    }

    /** Welcome → "find your paper" (Continue button, or say Continue / Next). */
    continueOnboarding(): void {
        if (this._onboarding !== "welcome") return;
        this._onboarding = "place";
        this.playClick();
        this.onboardingUI.showPlacePaper();
        this._searchShown = null;
        this.paperPlacer.startSearching();
        this.paperPlacer.setCardMode("raised");
        print("[SteadyTrace] onboarding: find your paper");
    }

    /**
     * Lock the paper where the outline is and begin the usual flow. Called automatically once the outline
     * has held still on the table (tickOnboarding), or right away by the Start button / saying Start.
     */
    startFromPaper(): void {
        if (this._onboarding !== "place") return;
        const pose = this.paperPlacer.lock();
        this.onboardingUI.hide();
        this.placeAndBegin(pose);
    }

    /** Test/demo hook: skip the welcome and use the authored sheet pose (the preview stand-in paper). */
    skipOnboarding(): void {
        if (this._onboarding === "done") return;
        if (this._onboarding === "place") this.paperPlacer.lock();
        if (this.onboardingUI) this.onboardingUI.hide();
        if (this.paperPlacer) this.paperPlacer.setCardMode("hidden");
        const guideWorld = this.authoredRootPos.add(this.authoredRootRot.multiplyVec3(this.guideLocal));
        const f = this.authoredRootRot.multiplyVec3(new vec3(0, 0, -1));
        this.placeAndBegin({
            center: guideWorld.sub(new vec3(0, GUIDE_ABOVE_PAPER_CM, 0)),
            yaw: Math.atan2(-f.x, -f.z),
            onSurface: true,
        });
    }

    /** Move the whole rig so GuideRoot lies on the paper, then start the session. */
    private placeAndBegin(pose: PaperPose): void {
        const rot = quat.angleAxis(pose.yaw, vec3.up());
        const guideTarget = pose.center.add(new vec3(0, GUIDE_ABOVE_PAPER_CM, 0));
        const rootPos = guideTarget.sub(rot.multiplyVec3(this.guideLocal));
        const t = this.getSceneObject().getTransform();
        t.setWorldRotation(rot);
        t.setWorldPosition(rootPos);
        this._placement = pose;
        this._onboarding = "done";
        this.setRigVisible(true);
        if (this.session) this.session.restart(getTime()); // the session clock starts now, not at the welcome
        this.playClick();
        print("[SteadyTrace] onboarding: paper placed (" + (pose.onSurface ? "on the table" : "in front of you")
            + ") — starting the session");
        this.beginSession();
    }

    private tickOnboarding(): void {
        if (this._onboarding !== "place" || !this.paperPlacer || !this.onboardingUI) return;
        const p = this.paperPlacer;
        const state: SearchState = p.withinReach ? "holding" : p.surfaceFound ? "far" : "searching";
        if (state !== this._searchShown) {
            this._searchShown = state;
            this.onboardingUI.setSearchState(state);
        }
        if (p.readyToLock) {
            print("[SteadyTrace] onboarding: paper held still — locking automatically");
            this._autoLocked = true;
            this.startFromPaper();
        }
    }

    private setRigVisible(visible: boolean): void {
        const root = this.getSceneObject();
        for (let i = 0; i < root.getChildrenCount(); i++) {
            const c = root.getChild(i);
            if (RIG_CHILDREN.indexOf(c.name) >= 0) c.enabled = visible;
        }
    }

    private isEditor(): boolean {
        try {
            return global.deviceInfoSystem.isEditor();
        } catch (e) {
            return true;
        }
    }

    /** Session actions only run once the paper is placed. */
    private isLive(): boolean {
        return this.started && !!this.session && this._onboarding === "done";
    }

    /**
     * Preview vs device layout.
     *
     * In the Lens Studio preview, SteadyTraceRoot is authored at a spot in the Interactive
     * Preview room (table standing on the floor, chair in front). Children are laid out relative
     * to a seated wearer's eyes at the root origin, facing the root's -Z.
     *
     * On Specs the room is unknown, so the root is reset to the tracking origin (the wearer's
     * head at Lens start): the sheet opens right in front of them. The virtual table, sheet and
     * chair are preview stand-ins; on the additive display they would glow over the real paper
     * and outshine the cyan guide, so they are hidden on device.
     */
    private hideStandInsOnDevice(): void {
        let isEditor = true;
        try {
            isEditor = global.deviceInfoSystem.isEditor();
        } catch (e) {
            isEditor = true;
        }
        if (isEditor) return;
        if (!this.useOnboarding()) {
            // No placement step: anchor the sheet to the wearer's start pose.
            const rootT = this.getSceneObject().getTransform();
            rootT.setLocalPosition(vec3.zero());
            rootT.setLocalRotation(quat.quatIdentity());
        }
        const names = [ROOTS.table, ROOTS.sheet, ROOTS.chair, ROOTS.deskMat];
        const visit = (o: SceneObject) => {
            if (names.indexOf(o.name) >= 0) o.enabled = false;
            for (let i = 0; i < o.getChildrenCount(); i++) visit(o.getChild(i));
        };
        for (let i = 0; i < global.scene.getRootObjectsCount(); i++) visit(global.scene.getRootObject(i));
        print("[SteadyTrace] on device — layout anchored to the wearer; stand-in table, desk mat, sheet and chair hidden");
    }

    private subscribeUI(): void {
        if (this.tableControlsUI) {
            this.tableControlsUI.onNext.add(() => this.next());
            this.tableControlsUI.onBack.add(() => this.back());
            this.tableControlsUI.onShowMe.add(() => this.showMe());
            this.tableControlsUI.onMic.add(() => this.restartVoice());
        }
        if (this.controlsStripUI) {
            this.controlsStripUI.onSelectAssignment.add((i: number) => this.selectAssignment(i));
            this.controlsStripUI.onWidthSelected.add((w: GuideWidth) => this.setWidth(w));
            this.controlsStripUI.onSync.add(() => this.sync());
        }
        if (this.summaryUI) {
            this.summaryUI.onRestart.add(() => this.restart());
            this.summaryUI.onMoodSelected.add((m: Mood) => this.selectMood(m));
        }
    }

    /** Voice → the same actions as the buttons, plus the cyan "Heard: X" confirmation flash. */
    private makeVoice(): SteadyTraceVoice {
        return new SteadyTraceVoice({
            next: () => this.next(),
            back: () => this.back(),
            showMe: () => this.showMe(),
            thicker: () => this.thicker(),
            // Welcome: Continue / Next / Start move on; paper step: Start locks; session: Next / Back / Show again / Thicker.
            start: () => {
                if (this._onboarding === "welcome") this.continueOnboarding();
                else this.startFromPaper();
            },
            continue: () => this.continueOnboarding(),
            accepts: (cmd: string) => {
                if (this._onboarding === "welcome") return cmd === "continue" || cmd === "next" || cmd === "start";
                if (this._onboarding === "place") return cmd === "start";
                return cmd !== "start" && cmd !== "continue";
            },
            heard: (label: string) => {
                if (this._onboarding !== "done") {
                    if (this.onboardingUI) this.onboardingUI.flashHeard(label, HEARD_FLASH_SECONDS);
                    return;
                }
                if (this.tableControlsUI) this.tableControlsUI.flashHeard(label, HEARD_FLASH_SECONDS);
            },
            partial: (text: string) => {
                if (this.tableControlsUI) this.tableControlsUI.showLiveTranscript(text);
            },
            unmatched: (text: string) => {
                if (this.tableControlsUI) this.tableControlsUI.showVoiceInfo("Not a command: \"" + text + "\"");
            },
            unavailable: () => {
                // ASR dropped out after starting (e.g. no internet / not signed in): stop advertising voice.
                this._voiceAvailable = false;
                if (this.tableControlsUI) this.tableControlsUI.setVoiceHint(VOICE_HINT_TEXT, false);
            },
        });
    }

    private startVoice(): void {
        this._voiceAvailable = false;
        if (this.voiceEnabled) {
            try {
                this.voice = this.makeVoice();
                this._voiceAvailable = this.voice.start();
            } catch (e) {
                this._voiceAvailable = false;
                print("[SteadyTrace] voice unavailable: " + e);
            }
        }
        if (this.tableControlsUI) this.tableControlsUI.setVoiceHint(VOICE_HINT_TEXT, this._voiceAvailable);
        print("[SteadyTrace] voice available=" + this._voiceAvailable);
    }

    // ------------------------------------------------------------------ public actions (LEAF API)

    next(): void {
        if (this._onboarding === "welcome") {
            this.continueOnboarding();
            return;
        }
        if (!this.isLive()) return;
        const result = this.session.next();
        if (result === "ignored") {
            print("[SteadyTrace] next ignored (phase=" + this.session.phase + ")");
            return;
        }
        if (this.statusUI) this.statusUI.setRepCount(this.session.repCount);
        if (result === "advanced") {
            this.playClick();
            this.guideRenderer.applyPartStates(this.session.partStates, this.session.partIndex, true);
            this.refreshButtons();
            print("[SteadyTrace] next -> part " + (this.session.partIndex + 1) + "/" + this.session.partCount + ", reps=" + this.session.repCount);
            return;
        }
        // Assignment finished (assignmentComplete | seriesComplete).
        const number = this.session.assignmentIndex + 1;
        this.playComplete();
        if (!this.session.isImage) {
            this.guideRenderer.applyPartStates(this.session.partStates, -1, true);
        }
        this.guideRenderer.fadeOutAll(-1); // renderer's fadeOutSeconds @input (0.6 s)
        this.refreshButtons();
        this.showBanner(completeBanner(number), this.bannerSeconds);
        this.recordCompletion();
        print("[SteadyTrace] assignment " + number + " complete (" + result + "), reps=" + this.session.repCount
            + ", assignments=" + this.session.assignmentsCompleted);

        if (result === "seriesComplete") {
            this.schedule("transition", this.bannerSeconds, () => this.showSummaryCard());
        } else {
            this.schedule("transition", this.bannerSeconds, () => this.advanceToNextAssignment());
        }
    }

    back(): void {
        if (!this.isLive()) return;
        const result = this.session.back();
        if (result !== "steppedBack") {
            print("[SteadyTrace] back " + result + " (part " + (this.session.partIndex + 1) + ")");
            return;
        }
        this.playClick();
        this.guideRenderer.applyPartStates(this.session.partStates, this.session.partIndex, true);
        this.refreshButtons();
        print("[SteadyTrace] back -> part " + (this.session.partIndex + 1) + "/" + this.session.partCount);
    }

    showMe(): void {
        if (!this.isLive()) return;
        if (!this.session.recordShowMe()) {
            print("[SteadyTrace] show me ignored (no active part)");
            return;
        }
        this.playClick();
        this.guideRenderer.playDot();
        print("[SteadyTrace] show me -> dot replay, count=" + this.session.showMeCount);
    }

    setWidth(width: GuideWidth): void {
        if (!this.isLive()) return;
        this.session.setWidth(width);
        this.applyWidth();
    }

    thicker(): void {
        if (!this.isLive()) return;
        this.session.thicker();
        this.applyWidth();
    }

    selectAssignment(index: number): void {
        if (!this.isLive()) return;
        if (index < 0 || index >= this.session.assignmentCount) {
            print("[SteadyTrace] select ignored: index " + index);
            return;
        }
        this.cancelTimers("transition");
        this.hideSummaryCard();
        this.session.selectAssignment(index);
        this.enterCurrentAssignment();
        print("[SteadyTrace] switched to assignment " + (index + 1) + " (" + this.currentAssignmentId + ")");
    }

    restart(): void {
        if (!this.isLive()) return;
        this.cancelTimers("transition");
        this.hideSummaryCard();
        this.session.restart(getTime());
        if (this.statusUI) this.statusUI.setRepCount(0);
        this.enterCurrentAssignment();
        print("[SteadyTrace] restart -> assignment 1, counters reset");
    }

    /** Layer 2: refresh the queue from Snap Cloud. Never blocks or breaks Layer 1. */
    sync(): void {
        if (!this.isLive()) return;
        const cloud = this.cloudSync;
        if (!cloud || !cloud.isConfigured) {
            this.setOffline("not configured");
            return;
        }
        if (this.controlsStripUI) this.controlsStripUI.setSyncBusy(true);
        this._syncStatus = "syncing";
        print("[SteadyTrace] sync: fetching queue");
        let p: Promise<Assignment[] | null>;
        try {
            p = cloud.fetchQueue();
        } catch (e) {
            this.setOffline("" + e);
            return;
        }
        p.then((queue: Assignment[] | null) => {
            if (this.controlsStripUI) this.controlsStripUI.setSyncBusy(false);
            if (!queue || queue.length === 0 || !this.session) {
                this.setOffline(cloud.lastStatus);
                return;
            }
            this.applySyncedQueue(queue);
        }).catch((e: any) => this.setOffline("" + e));
    }

    /**
     * Switch to a queue fetched from the portal: "Synced N assignments" toast, then assignment 1.
     * Public so LEAF can drive the success path without a network.
     */
    applySyncedQueue(queue: Assignment[]): boolean {
        if (!this.session || !queue || queue.length === 0) return false;
        this.cancelTimers("transition");
        this.hideSummaryCard();
        this.session.setQueue(queue);
        this.pushQueueLabels();
        this._syncStatus = "synced";
        this.showSyncNote(syncedNote(queue.length), SYNC_TOAST_SECONDS);
        this.enterCurrentAssignment();
        print("[SteadyTrace] sync: loaded " + queue.length + " assignments");
        return true;
    }

    // ------------------------------------------------------------------ read-only state (LEAF API)

    get currentAssignmentIndex(): number { return this.session ? this.session.assignmentIndex : -1; }
    get currentAssignmentId(): string {
        const a = this.session ? this.session.assignment : null;
        return a ? a.id : "";
    }
    get currentAssignmentTitle(): string {
        const a = this.session ? this.session.assignment : null;
        return a ? a.title : "";
    }
    /** true when the current assignment's parts are separate images (fresh sheet each part). */
    get freshSheetEachPart(): boolean {
        const a = this.session ? this.session.assignment : null;
        return a ? a.fresh_sheet_each_part === true : false;
    }
    get assignmentCount(): number { return this.session ? this.session.assignmentCount : 0; }
    get templateType(): TemplateType {
        const a = this.session ? this.session.assignment : null;
        return a ? a.template_type : "parts";
    }
    get isImageAssignment(): boolean { return this.session ? this.session.isImage : false; }
    get currentPartIndex(): number { return this.session ? this.session.partIndex : 0; }
    get partCount(): number { return this.session ? this.session.partCount : 0; }
    partState(i: number): PartState { return this.session ? this.session.partState(i) : "hidden"; }
    get partStates(): PartState[] { return this.session ? this.session.partStates : []; }
    partAlpha(i: number): number { return this.guideRenderer ? this.guideRenderer.partAlpha(i) : 0; }
    get repCount(): number { return this.session ? this.session.repCount : 0; }
    get partsCompleted(): number { return this.session ? this.session.partsCompleted : 0; }
    get assignmentsCompleted(): number { return this.session ? this.session.assignmentsCompleted : 0; }
    get showMeCount(): number { return this.session ? this.session.showMeCount : 0; }
    get elapsedSeconds(): number { return this.session ? this.session.elapsedSeconds(getTime()) : 0; }
    get dotState(): DotState { return this.guideRenderer ? this.guideRenderer.dotState : "hidden"; }
    get dotTravelCount(): number { return this.guideRenderer ? this.guideRenderer.dotTravelCount : 0; }
    /** true while a newly shown part is still in its automatic intro plays (2 by default). */
    get introReplayActive(): boolean { return this.guideRenderer ? this.guideRenderer.introReplayActive : false; }
    /** Reminder plays fired (dot re-shows the path after reminderSec on the same part). */
    get reminderCount(): number { return this.guideRenderer ? this.guideRenderer.reminderCount : 0; }
    get lineWidth(): GuideWidth { return this.session ? this.session.width : "medium"; }
    get lineWidthCm(): number { return this.guideRenderer ? this.guideRenderer.lineWidthCm : 0; }
    get guideOpacity(): number { return this.session ? this.session.opacity : 1; }
    get renderedOpacity(): number { return this.guideRenderer ? this.guideRenderer.guideOpacity : 0; }
    get guideVisible(): boolean { return this.guideRenderer ? this.guideRenderer.guideVisible : false; }
    get mandalaVisible(): boolean { return this.guideRenderer ? this.guideRenderer.mandalaVisible : false; }
    get bannerText(): string { return this._bannerText; }
    get bannerVisible(): boolean { return this._bannerVisible; }
    get summaryVisible(): boolean { return this._summaryVisible; }
    get summaryData(): SessionSummaryData | null { return this._lastSummary; }
    get phase(): Phase { return this.session ? this.session.phase : "ready"; }
    get voiceAvailable(): boolean { return this._voiceAvailable; }
    /** Increments every time an assignment is (re)entered — next assignment, switcher, restart, sync. */
    get assignmentEntries(): number { return this._assignmentEntries; }
    /** Label of the last voice command that fired ("" if none). */
    get lastVoiceCommand(): string { return this.voice ? this.voice.lastCommand : ""; }
    /** Live partial transcripts received so far — > 0 proves the microphone audio is reaching ASR. */
    get voicePartialCount(): number { return this.voice ? this.voice.partialCount : 0; }
    /** The last final phrase as the matcher saw it (lower-case, punctuation removed). */
    get lastVoiceHeard(): string { return this.voice ? this.voice.lastHeard : ""; }
    /** Whether an ASR transcription session is currently running. */
    get voiceListening(): boolean { return this.voice ? this.voice.isListening : false; }

    /**
     * Mic button: restart the listening session and confirm on the pill. Shows "Listening…" in cyan when
     * ASR started, or a clear "Voice unavailable" note when it couldn't (signed out / offline / no mic).
     */
    restartVoice(): void {
        let ok = false;
        try {
            if (!this.voice) this.voice = this.makeVoice();
            ok = this.voice.restart();
        } catch (e) {
            ok = false;
            print("[SteadyTrace] voice restart failed: " + e);
        }
        this._voiceAvailable = ok;
        if (this.tableControlsUI) {
            this.tableControlsUI.setVoiceHint(VOICE_HINT_TEXT, ok);
            if (ok) this.tableControlsUI.showVoiceInfo("Listening… say Next", new vec4(0.0, 0.941, 1.0, 1), 2.5);
            else this.tableControlsUI.showVoiceInfo("Voice unavailable — use the buttons", new vec4(0.961, 0.969, 0.98, 1), 3);
        }
        print("[SteadyTrace] voice: mic tapped -> listening=" + ok);
    }

    /**
     * Test hook: feed a final transcript through the exact path live ASR uses (keyword match →
     * "Heard: X" flash → button action). Returns true when a command fired. Works even when the
     * microphone/ASR is unavailable, so LEAF can verify the voice mapping in any preview.
     */
    simulateVoice(text: string, isFinal: boolean = true): boolean {
        if (!this.voice) this.voice = this.makeVoice();
        return this.voice.handleTranscript(text, isFinal);
    }
    get syncStatus(): string { return this._syncStatus; }
    /** The note under the Sync button ("Synced 3 assignments", the offline note, or "" when hidden). */
    get syncNote(): string { return this._syncNote; }
    /** Current assignment's doctor_note and whether it is showing under the Ready banner. */
    get doctorNote(): string { return this._doctorNote; }
    get remoteImageAssignmentId(): string { return this._remoteImageFor; }
    /** session_logs rows waiting for the mood check-in (or for a connection). */
    get pendingSessionLogs(): SessionLogRow[] { return this._pendingLogs.slice(); }
    /** Rows of the last session_logs write, and whether the portal stored them. */
    get lastSessionLogs(): SessionLogRow[] { return this._lastLogRows.slice(); }
    /** Snapshot captures still running. */
    get snapshotsInFlight(): number { return this._snapshotsInFlight.length; }
    get lastSessionLogsSaved(): boolean { return this._lastLogSaved; }
    /** Portal assignment ids PATCHed to status "completed" so far. */
    get completedAssignmentIds(): string[] { return this._completedPatched.slice(); }
    get doctorNoteVisible(): boolean { return this._doctorNoteVisible; }
    get isStarted(): boolean { return this.started; }
    /** "welcome" → "place" (find your paper) → "done" (session running on the placed sheet). */
    get onboardingStep(): OnboardingStepName { return this._onboarding; }
    get positiveNote(): string { return this._positiveNote; }
    /** The locked paper pose (null until placed, or when onboarding is off). */
    get placement(): PaperPose | null { return this._placement; }
    /** true when the paper locked by itself (held still), not via Start. */
    get autoLocked(): boolean { return this._autoLocked; }

    // ------------------------------------------------------------------ internals

    /** Load the session's current assignment into the renderer + UI and show the Ready banner. */
    private enterCurrentAssignment(): void {
        if (!this.session) return;
        const a = this.session.assignment;
        if (!a) {
            print("[SteadyTrace] queue is empty — nothing to show");
            return;
        }
        this._assignmentEntries++;
        this._remoteImageFor = "";
        this._asgStartTime = getTime();
        this._asgStartReps = this.session.repCount;
        this._asgStartShowMe = this.session.showMeCount;
        if (this.refsOk) {
            this.guideRenderer.loadAssignment(a, this.session.width, this.session.opacity);
            if (!this.session.isImage) {
                this.guideRenderer.applyPartStates(this.session.partStates, this.session.partIndex, true);
            } else {
                this.loadRemoteImage(a.id, a.custom_image_url);
            }
        }
        if (this.controlsStripUI) {
            this.controlsStripUI.setSelectedAssignment(this.session.assignmentIndex);
            this.controlsStripUI.setWidth(this.session.width);
            this.controlsStripUI.setWidthEnabled(!this.session.isImage);
        }
        this.refreshButtons();
        this.showBanner(readyBanner(this.session.assignmentIndex + 1), this.bannerSeconds);
        this.showDoctorNote(a.doctor_note || "");
        print("[SteadyTrace] assignment " + (this.session.assignmentIndex + 1) + " ready: " + a.id
            + " (" + a.template_type + ", " + this.session.partCount + " parts, width=" + this.session.width
            + ", opacity=" + this.session.opacity.toFixed(2) + ")");
    }

    /**
     * Image assignment from the portal (image_url): load it in the background and swap it onto the guide
     * if that assignment is still showing. Until then (or offline) the bundled image stays.
     */
    private loadRemoteImage(assignmentId: string, url: string): void {
        this._remoteImageFor = "";
        const cloud = this.cloudSync;
        if (!cloud || !url) return;
        try {
            cloud.loadImage(url).then((tex: Texture | null) => {
                if (!tex || !this.session || !this.session.assignment || this.session.assignment.id !== assignmentId) return;
                this.guideRenderer.setMandalaTexture(tex);
                this._remoteImageFor = assignmentId;
                print("[SteadyTrace] sync: guide image loaded for " + assignmentId);
            }).catch(() => { /* Layer 2 never breaks Layer 1 */ });
        } catch (e) {
            print("[SteadyTrace] sync: image load failed " + e);
        }
    }

    private advanceToNextAssignment(): void {
        if (!this.session) return;
        if (!this.session.advanceAfterComplete()) {
            this.showSummaryCard();
            return;
        }
        this.enterCurrentAssignment();
    }

    private showSummaryCard(): void {
        if (!this.session) return;
        this.hideBanner();
        this.hideDoctorNote();
        this.session.enterSummary();
        this._lastSummary = this.session.summary(getTime());
        this._summaryVisible = true;
        if (this.summaryUI) this.summaryUI.showSummary(this._lastSummary);
        this.refreshButtons();
        print("[SteadyTrace] summary: " + this._lastSummary.totalSeconds + " s, parts=" + this._lastSummary.partsCompleted
            + ", assignments=" + this._lastSummary.assignmentsCompleted + ", showMe=" + this._lastSummary.showMeCount);
    }

    private hideSummaryCard(): void {
        if (!this._summaryVisible) return;
        this._summaryVisible = false;
        if (this._pendingLogs.length > 0) this.flushSessionLogs(null); // closed without a mood
        if (this.summaryUI) this.summaryUI.hideSummary();
        print("[SteadyTrace] summary hidden");
    }

    private applyWidth(): void {
        if (!this.session) return;
        const w = this.session.width;
        this.guideRenderer.setWidth(w);
        if (this.controlsStripUI) this.controlsStripUI.setWidth(w);
        print("[SteadyTrace] width -> " + w + " (" + this.guideRenderer.lineWidthCm + " cm)");
    }

    private refreshButtons(): void {
        if (!this.session || !this.tableControlsUI) return;
        const ready = this.session.phase === "ready";
        this.tableControlsUI.setNextEnabled(ready);
        this.tableControlsUI.setBackEnabled(ready && !this.session.isImage && this.session.partIndex > 0);
        this.tableControlsUI.setShowMeEnabled(ready && !this.session.isImage && this.session.partCount > 0);
    }

    private pushQueueLabels(): void {
        if (!this.session || !this.controlsStripUI) return;
        const labels: string[] = [];
        for (let i = 0; i < this.session.assignmentCount; i++) labels.push("" + (i + 1));
        this.controlsStripUI.setAssignmentLabels(labels);
    }

    /** Doctor's note under the Ready banner, for longer than the banner (reading time). */
    private showDoctorNote(note: string): void {
        this.cancelTimers("note");
        this._doctorNote = note.trim();
        this._doctorNoteVisible = this._doctorNote.length > 0;
        if (this.statusUI) {
            if (this._doctorNoteVisible) this.statusUI.showNote(this._doctorNote);
            else this.statusUI.hideNote();
        }
        if (this._doctorNoteVisible) {
            this.schedule("note", Math.max(this.bannerSeconds, DOCTOR_NOTE_SECONDS), () => this.hideDoctorNote());
            print("[SteadyTrace] doctor note: " + this._doctorNote);
        }
    }

    private hideDoctorNote(): void {
        this.cancelTimers("note");
        if (!this._doctorNoteVisible) return;
        this._doctorNoteVisible = false;
        if (this.statusUI) this.statusUI.hideNote();
    }

    /** Note under the Sync button; seconds > 0 hides it again after that long, 0 keeps it. */
    private showSyncNote(text: string, seconds: number): void {
        this.cancelTimers("syncnote");
        this._syncNote = text;
        if (this.controlsStripUI) this.controlsStripUI.setSyncStatus(text, text.length > 0);
        if (seconds > 0 && text.length > 0) {
            this.schedule("syncnote", seconds, () => {
                this._syncNote = "";
                if (this.controlsStripUI) this.controlsStripUI.setSyncStatus("", false);
            });
        }
        print("[SteadyTrace] sync note: '" + text + "'");
    }

    private showBanner(text: string, seconds: number): void {
        this.hideDoctorNote(); // a note belongs to the Ready banner it was shown with
        this._bannerText = text;
        this._bannerVisible = true;
        if (this.statusUI) this.statusUI.showBanner(text);
        this.cancelTimers("banner");
        this.schedule("banner", seconds, () => this.hideBanner());
        print("[SteadyTrace] banner: " + text);
    }

    private hideBanner(): void {
        this.cancelTimers("banner");
        if (!this._bannerVisible) return;
        this._bannerVisible = false;
        if (this.statusUI) this.statusUI.hideBanner();
    }

    private setOffline(reason: string): void {
        this._syncStatus = "offline";
        if (this.controlsStripUI) this.controlsStripUI.setSyncBusy(false);
        this.showSyncNote(OFFLINE_NOTE, OFFLINE_NOTE_SECONDS);
        print("[SteadyTrace] sync offline (" + reason + ") — using local series");
    }

    /**
     * A finished assignment: queue its session_logs row (sent with the mood from the Summary card) and
     * PATCH the portal assignment to status "completed" right away. Layer 2 never breaks Layer 1.
     */
    private recordCompletion(): void {
        if (!this.session) return;
        const a = this.session.assignment;
        if (!a) return;
        const cloud = this.cloudSync;
        const row: SessionLogRow = {
            patient_code: cloud ? cloud.patient : "",
            assignment_id: a.portal_id !== undefined ? a.portal_id : null,
            assignment_title: a.title,
            // An image assignment is one whole drawing (it has no parts), so a finished one counts as 1.
            parts_completed: this.session.isImage ? 1 : Math.max(0, this.session.repCount - this._asgStartReps),
            replays_used: Math.max(0, this.session.showMeCount - this._asgStartShowMe),
            duration_seconds: Math.max(0, Math.round(getTime() - this._asgStartTime)),
            mood: null,
            snapshot_url: null,
        };
        this._pendingLogs.push(row);
        print("[SteadyTrace] completion logged: " + JSON.stringify(row));
        this.captureSnapshot(row, a);
        if (!cloud || a.portal_id === undefined) return;
        try {
            if (!cloud.isConfigured) return;
            const id = "" + a.portal_id;
            cloud.markAssignmentCompleted(a.portal_id).then((ok: boolean) => {
                if (ok) this._completedPatched.push(id);
            }).catch(() => { /* Layer 2 never breaks Layer 1 */ });
        } catch (e) {
            print("[SteadyTrace] sync: status update failed " + e);
        }
    }

    /**
     * Picture of the drawing for this row, taken now (the guide is only just starting its fade). Runs in the
     * background: completion never waits for it. If the camera / render-target picture can't be had, the
     * snapshot falls back to a vector drawing of the guide + ink; only if that fails too is snapshot_url null.
     */
    private captureSnapshot(row: SessionLogRow, a: Assignment): void {
        if (!this.snapshot || isNull(this.snapshot)) return;
        try {
            const guide: PaperStroke[] = [];
            for (const part of a.parts || []) {
                const strokes = part.strokes && part.strokes.length > 0 ? part.strokes : [part.points || []];
                for (const st of strokes) guide.push(st);
            }
            let p: Promise<void> | null = null;
            p = this.snapshot.capture(guide).then((url: string | null) => {
                row.snapshot_url = url;
            }, () => { /* resolved null already */ }).then(() => {
                this._snapshotsInFlight = this._snapshotsInFlight.filter((q) => q !== p);
            });
            this._snapshotsInFlight.push(p);
        } catch (e) {
            print("[SteadyTrace] snapshot: capture failed to start " + e);
        }
    }

    /** Mood from the Summary card: attach it to every pending row and send them. */
    selectMood(mood: Mood): void {
        print("[SteadyTrace] mood check-in: " + mood);
        this.flushSessionLogs(mood);
        // Let the thank-you show for a moment, then fade the card away ("transition" timers are
        // cancelled by Restart / switching assignment / sync, which hide the card themselves).
        this.cancelTimers("transition");
        this.schedule("transition", SUMMARY_LINGER_SECONDS, () => {
            if (!this._summaryVisible) return;
            const ui = this.summaryUI;
            if (!ui) {
                this.hideSummaryCard();
                return;
            }
            ui.fadeOut(SUMMARY_FADE_SECONDS, () => this.hideSummaryCard());
        });
    }

    /** POST the pending rows to session_logs. Rows that can't be stored stay pending for the next try. */
    private flushSessionLogs(mood: Mood | null): void {
        if (this._pendingLogs.length === 0) {
            return;
        }
        // Same row objects (a snapshot that is still being taken lands on them), with the mood attached.
        const rows = this._pendingLogs;
        for (const r of rows) if (!r.mood) r.mood = mood;
        this._pendingLogs = [];
        this._lastLogRows = rows;
        this._lastLogSaved = false;
        this._logWrites++;
        const write = this._logWrites;
        const cloud = this.cloudSync;
        const keep = (why: string) => {
            // Offline / unconfigured: keep them (with the mood) for the next flush, oldest first.
            this._pendingLogs = rows.concat(this._pendingLogs).slice(-MAX_PENDING_LOGS);
            print("[SteadyTrace] session_logs kept locally (" + why + "): " + rows.length + " row(s)");
        };
        if (!cloud || !cloud.isConfigured) {
            keep("sync not configured");
            return;
        }
        const send = () => {
            try {
                cloud.logSessions(rows).then((ok: boolean) => {
                    if (write !== this._logWrites) return;
                    this._lastLogSaved = ok;
                    if (!ok) keep(cloud.lastStatus);
                }).catch(() => keep("error"));
            } catch (e) {
                keep("" + e);
            }
        };
        // A picture still being taken goes in the same POST (each capture times out on its own).
        if (this._snapshotsInFlight.length === 0) send();
        else Promise.all(this._snapshotsInFlight.slice()).then(send, send);
    }

    private playClick(): void {
        if (this.audio) this.audio.playClick();
    }

    private playComplete(): void {
        if (this.audio) this.audio.playComplete();
    }

    // Small tag-based scheduler driven by UpdateEvent (cancellable, deterministic).
    private schedule(tag: string, delaySec: number, fn: () => void): void {
        this.timers.push({ tag: tag, at: getTime() + Math.max(0, delaySec), fn: fn });
    }

    private cancelTimers(tag: string): void {
        this.timers = this.timers.filter((t: PendingTimer) => t.tag !== tag);
    }

    private tickTimers(): void {
        if (this.timers.length === 0) return;
        const now = getTime();
        const due = this.timers.filter((t: PendingTimer) => t.at <= now);
        if (due.length === 0) return;
        this.timers = this.timers.filter((t: PendingTimer) => t.at > now);
        for (const t of due) {
            try {
                t.fn();
            } catch (e) {
                print("[SteadyTrace] timer '" + t.tag + "' failed: " + e);
            }
        }
    }
}
