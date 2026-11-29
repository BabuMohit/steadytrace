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
    points: PaperPoint[];
    /** Optional numbered target dots, drawn in the part's colour and shown/hidden with it. */
    targets?: GuideTarget[];
}

/** Layer 1 queue record (same schema as the Layer 2 `assignments` table, minus patient_code). */
export interface Assignment {
    id: string;
    title: string;
    step_order: number;
    is_active: boolean;
    template_type: TemplateType;
    custom_image_url: string;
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

/** Data shown on the Session Summary card (after Assignment 4 only). */
export interface SessionSummaryData {
    totalSeconds: number;
    partsCompleted: number;
    assignmentsCompleted: number;
    showMeCount: number;
}

/** Layer 2 write-back record (maps to the `sessions` table). */
export interface CompletionReport {
    assignmentId: string;
    status: "completed";
    reps: number;
    durationSeconds: number;
    completedAt: string;
}

/** Result of SteadyTraceSession.next(). */
export type NextResult = "advanced" | "assignmentComplete" | "seriesComplete" | "ignored";

/** Result of SteadyTraceSession.back(). */
export type BackResult = "steppedBack" | "clamped" | "ignored";
