/**
 * SteadyTraceTypes — shared type surface for SteadyTrace.
 *
 * Owns: pure TypeScript types only (no scene access, no runtime values).
 * Imported by every other SteadyTrace script, including the *UI.ts modules
 * (GuideWidth, SessionSummaryData). Changing a name here breaks the UI contract.
 */

/** Guide line width step. Order wide -> medium -> fine (thicker = one step toward wide). */
export type GuideWidth = "wide" | "medium" | "fine";

/** Per-part render state: future parts hidden, current part cyan, finished parts soft grey. */
export type PartState = "hidden" | "active" | "done";

/** Traveling start-dot state. The dot never blinks: only its position animates. */
export type DotState = "travelling" | "resting" | "hidden";

/** Session phase: normal tracing, the completion transition, or the end-of-series summary. */
export type Phase = "ready" | "completing" | "summary";

/** Assignment template: stepped polylines, or one full-page image guide. */
export type TemplateType = "parts" | "image";

/** A point in paper coordinates: u 0..1 left->right across A4 width, v 0..1 from far (top) edge to near (bottom) edge. */
export interface PaperPoint {
    u: number;
    v: number;
}

/** A numbered target marker on the paper (e.g. "1" at a part's start, "2" at its end). */
export interface GuideTarget {
    u: number;
    v: number;
    label: string;
}

/** One traceable part: an ordered polyline (the dot follows it from points[0]). */
export interface GuidePart {
    label?: string;
    /** Every point of the part in drawing order (all strokes concatenated). */
    points: PaperPoint[];
    /**
     * Optional. Multi-stroke parts (e.g. an eye drawn as two separate lines): each stroke is drawn as its
     * own line and is never joined to the next one. Absent = the part is one stroke (`points`).
     */
    strokes?: PaperPoint[][];
    /** Optional numbered target dots, drawn in the part's colour and shown/hidden with it. */
    targets?: GuideTarget[];
}

/**
 * Layer 1 queue record. Layer 2 rows come from the Supabase `assignments` table
 * (id, patient_code, title, clinical_framework, template_type, parts_json, image_url, guide_width,
 * default_opacity, step_order, is_active, status, doctor_note) and are normalised into this shape:
 * template_type "stepped" / "parts" -> "parts", parts_json -> parts, image_url -> custom_image_url.
 */
export interface Assignment {
    id: string;
    title: string;
    step_order: number;
    is_active: boolean;
    template_type: TemplateType;
    /** Guide image for "image" assignments (from the row's image_url, or custom_image_url). "" = bundled image. */
    custom_image_url: string;
    /** Layer 2 metadata, carried through for display / logging only (absent for the bundled series). */
    patient_code?: string;
    clinical_framework?: string;
    status?: string;
    doctor_note?: string;
    /** The row's id exactly as the portal sent it (number or string). Absent for the bundled series. */
    portal_id?: number | string;
    guide_width: GuideWidth;
    default_opacity: number;
    parts: GuidePart[];
    /**
     * Optional. true = each part is a SEPARATE image, so the patient starts every part on a fresh sheet.
     * false / absent (default) = the parts build up ONE drawing step by step (spiral turns, bird outline ->
     * shapes -> details, sweep rows on one page), so the patient's work stays on the page between parts.
     * Used by the preview demo pen to decide when to clear its ink.
     */
    fresh_sheet_each_part?: boolean;
}

/** Data shown on the Session Summary card (after the last assignment only). */
export interface SessionSummaryData {
    totalSeconds: number;
    partsCompleted: number;
    assignmentsCompleted: number;
    showMeCount: number;
}

/** Layer 2 write-back record (maps to the `sessions` table). */
/** Mood check-in on the Session Summary card. */
export type Mood = "energized" | "steady" | "tired";
export const MOODS: Mood[] = ["energized", "steady", "tired"];

/**
 * One row of the portal's `session_logs` table, written once per finished assignment.
 * assignment_id is the portal id (number or string as the portal sent it), or null for the bundled series.
 */
export interface SessionLogRow {
    patient_code: string;
    assignment_id: number | string | null;
    assignment_title: string;
    parts_completed: number;
    replays_used: number;
    duration_seconds: number;
    mood: Mood | null;
    /** JPEG of the drawing at completion as a data URL ("data:image/jpeg;base64,..."), or null. */
    snapshot_url: string | null;
}

/** Result of SteadyTraceSession.next(). */
export type NextResult = "advanced" | "assignmentComplete" | "seriesComplete" | "ignored";

/** Result of SteadyTraceSession.back(). */
export type BackResult = "steppedBack" | "clamped" | "ignored";
