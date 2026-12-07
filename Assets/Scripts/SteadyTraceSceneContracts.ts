/**
 * SteadyTraceSceneContracts — stable names, asset paths and paper-mapping constants.
 *
 * Owns: constants + tiny pure helpers shared by Main, GuideRenderer, Queue and CloudSync.
 * Must not: touch the scene, hold state, or call requireAsset (paths here are documentation
 * for the bootstrap; scripts that need an asset take it as @input or requireAsset it themselves).
 */
import { GuideWidth } from "./SteadyTraceTypes";

/** Authored scene roots (created by the bootstrap step, never by scripts). */
export const ROOTS = {
    main: "SteadyTraceRoot",
    table: "TableStandIn",
    sheet: "A4SheetStandIn",
    chair: "ChairStandIn",
    deskMat: "DeskMatStandIn",
    guide: "GuideRoot",
    back: "TableControls_Back",
    next: "TableControls_Next",
    voiceHint: "TableControls_VoiceHint",
    switcher: "ControlsStrip_Switcher",
    guideControls: "ControlsStrip_Guide",
    sync: "ControlsStrip_Sync",
    repCounter: "Status_RepCounter",
    banner: "Status_Banner",
    summary: "SummaryCard",
    cloudSync: "CloudSyncRoot",
};

/** Project asset paths (relative to the project root). */
export const ASSET_PATHS = {
    tableMesh: "Assets/GeneratedMeshes/Table.glb",
    sheetMesh: "Assets/GeneratedMeshes/A4Sheet.glb",
    mandalaImage: "Assets/GeneratedImages/CalmMandala.png",
    clickSfx: "Assets/GeneratedSFX/SoftClick.wav",
    completeSfx: "Assets/GeneratedSFX/GentleComplete.wav",
};

/** Materials created by the bootstrap and wired into SteadyTraceGuideRenderer. */
export const MATERIAL_NAMES = {
    line: "GuideLineMat",
    dot: "GuideDotMat",
    mandala: "MandalaMat",
};

/** A4 portrait, lying flat; GuideRoot sits 0.1 cm above the sheet top (world y -29.8). */
export const PAPER_WIDTH_CM = 21.0;
export const PAPER_HEIGHT_CM = 29.7;
export const GUIDE_ROOT_WORLD = { x: 0, y: -29.8, z: -32 };
/** Dot sits slightly above the ribbons so it never z-fights them. */
export const DOT_LIFT_CM = 0.02;
/** Mandala is square: a 20 x 20 cm quad centred on the sheet (aspect preserved). */
export const MANDALA_SIZE_CM = 20.0;

/** Width steps, widest first. `thicker` moves one index toward 0. */
export const GUIDE_WIDTH_ORDER: GuideWidth[] = ["wide", "medium", "fine"];
export const DEFAULT_WIDTH_CM: { [k: string]: number } = { wide: 0.6, medium: 0.35, fine: 0.18 };

/** Opacity limits (brief: Fade = -25 %, never below 20 %). */
export const MIN_OPACITY = 0.2;
export const MAX_OPACITY = 1.0;
export const FADE_STEP = 0.25;

/** Transition timings (seconds). */
export const TIMINGS = {
    partFadeIn: 1.0,
    partDim: 0.4,
    guideFadeOut: 0.6,
    banner: 2.0,
    dotSpeedCmPerSec: 8.0,
    dotMinTravel: 1.5,
    dotMaxTravel: 5.0,
};

export const VOICE_HINT_TEXT = "Say: Next · Back · Show again · Thicker · Fade";
export const OFFLINE_NOTE = "Offline – using today's saved series";
/** Seconds the sync notes stay under the Sync button. */
export const SYNC_TOAST_SECONDS = 3.0;
export const OFFLINE_NOTE_SECONDS = 6.0;
/** Minimum seconds a doctor's note stays under the Ready banner (reading time). */
export const DOCTOR_NOTE_SECONDS = 6.0;

export function syncedNote(count: number): string {
    return "Synced " + count + " assignment" + (count === 1 ? "" : "s");
}

export function readyBanner(assignmentNumber: number): string {
    return "Ready — Assignment " + assignmentNumber;
}

export function completeBanner(assignmentNumber: number): string {
    return "Assignment " + assignmentNumber + " complete ✓";
}

/** Paper (u, v) -> GuideRoot-local cm: x = (u-0.5)*21, y = 0, z = (v-0.5)*29.7 (v=0 far edge). */
export function paperToLocal(u: number, v: number): vec3 {
    return new vec3((u - 0.5) * PAPER_WIDTH_CM, 0, (v - 0.5) * PAPER_HEIGHT_CM);
}

export function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v;
}
