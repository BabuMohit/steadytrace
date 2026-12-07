/**
 * SteadyTraceQueue — today's bundled assignment series + Layer 2 row normalisation.
 *
 * Owns: pure data. Builds the three built-in Assignments (paper coords) and validates /
 * normalises raw Layer 2 rows into Assignments.
 * Must not: touch the scene, hold state, call requireAsset, or throw from normalizeQueue.
 */
import { Assignment, GuidePart, GuideTarget, GuideWidth, PaperPoint, TemplateType } from "./SteadyTraceTypes";
import { PAPER_WIDTH_CM, PAPER_HEIGHT_CM, clamp } from "./SteadyTraceSceneContracts";

const EDGE_MIN = 0.05;
const EDGE_MAX = 0.95;
const TWO_PI = Math.PI * 2;

// ---------------------------------------------------------------------------
// Geometry helpers (cm space -> paper space)
// ---------------------------------------------------------------------------

/** cm offset (x right, y toward FAR edge) from a paper origin -> clamped PaperPoint. */
function cmToPaper(originU: number, originV: number, xCm: number, yCm: number): PaperPoint {
    return {
        u: clamp(originU + xCm / PAPER_WIDTH_CM, EDGE_MIN, EDGE_MAX),
        v: clamp(originV - yCm / PAPER_HEIGHT_CM, EDGE_MIN, EDGE_MAX),
    };
}

type Cm = [number, number];

/** Catmull-Rom through control points (cm). `closed` wraps back to the first point. */
function catmullRom(ctrl: Cm[], stepsPerSeg: number, closed: boolean): Cm[] {
    const out: Cm[] = [];
    const n = ctrl.length;
    const segs = closed ? n : n - 1;
    const at = (i: number): Cm => {
        if (closed) {
            return ctrl[((i % n) + n) % n];
        }
        return ctrl[Math.max(0, Math.min(n - 1, i))];
    };
    for (let s = 0; s < segs; s++) {
        const p0 = at(s - 1);
        const p1 = at(s);
        const p2 = at(s + 1);
        const p3 = at(s + 2);
        for (let k = 0; k < stepsPerSeg; k++) {
            const t = k / stepsPerSeg;
            const t2 = t * t;
            const t3 = t2 * t;
            const f = (a: number, b: number, c: number, d: number): number =>
                0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
            out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
        }
    }
    out.push(closed ? [ctrl[0][0], ctrl[0][1]] : [ctrl[n - 1][0], ctrl[n - 1][1]]);
    return out;
}

/** Straight segments between control points, densified with `steps` samples per segment. */
function polyline(ctrl: Cm[], steps: number): Cm[] {
    const out: Cm[] = [];
    for (let i = 0; i < ctrl.length - 1; i++) {
        const a = ctrl[i];
        const b = ctrl[i + 1];
        for (let k = 0; k < steps; k++) {
            const t = k / steps;
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
    }
    const last = ctrl[ctrl.length - 1];
    out.push([last[0], last[1]]);
    return out;
}

function circle(cx: number, cy: number, r: number, count: number): Cm[] {
    const out: Cm[] = [];
    for (let i = 0; i <= count; i++) {
        const a = (i / count) * TWO_PI;
        out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return out;
}

// ---------------------------------------------------------------------------
// Assignment 1 — Archimedes spiral
// ---------------------------------------------------------------------------

function spiralPoint(t: number): PaperPoint {
    const turns = 4;
    const rMax = 0.42 * PAPER_WIDTH_CM;
    const theta = t * turns * TWO_PI;
    const r = rMax * t;
    return cmToPaper(0.5, 0.5, r * Math.cos(theta), r * Math.sin(theta));
}

function buildSpiralParts(): GuidePart[] {
    const n = 80;
    const inner: PaperPoint[] = [];
    for (let i = 0; i < n; i++) {
        inner.push(spiralPoint((i / (n - 1)) * 0.5));
    }
    const joint = inner[inner.length - 1];
    const outer: PaperPoint[] = [{ u: joint.u, v: joint.v }];
    for (let i = 1; i < n; i++) {
        outer.push(spiralPoint(0.5 + (i / (n - 1)) * 0.5));
    }
    return [
        { label: "Inner turns", points: inner },
        { label: "Outer turns", points: outer },
    ];
}

// ---------------------------------------------------------------------------
// Assignment 2 — trail path sweep
// ---------------------------------------------------------------------------

// Three full-width left-to-right sweeps stacked down the page like writing lines, each a little harder:
//   Part 1 (top):    gentle wave        targets 1 -> 2
//   Part 2 (middle): wave with a loop   targets 3 -> 4
//   Part 3 (bottom): tighter wave       targets 5 -> 6
const SWEEP_U0 = 0.1;
const SWEEP_U1 = 0.9;
const SWEEP_ROWS = [0.3, 0.52, 0.74];

/** A wave across the full sweep width: `cycles` full periods, `amp` in paper-v units. */
function sweepRow(rowV: number, amp: number, cycles: number, count: number): PaperPoint[] {
    const out: PaperPoint[] = [];
    for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const u = SWEEP_U0 + (SWEEP_U1 - SWEEP_U0) * t;
        out.push({ u: u, v: rowV + amp * Math.sin(t * cycles * TWO_PI) });
    }
    return out;
}

function endTargets(pts: PaperPoint[], first: number): GuideTarget[] {
    const a = pts[0];
    const b = pts[pts.length - 1];
    return [
        { u: a.u, v: a.v, label: String(first) },
        { u: b.u, v: b.v, label: String(first + 1) },
    ];
}

function buildSweepParts(): GuidePart[] {
    const row1 = sweepRow(SWEEP_ROWS[0], 0.025, 1.5, 90);

    // Row 2: gentle wave in, one full loop at the centre (toward the far edge), gentle wave out.
    const rowV2 = SWEEP_ROWS[1];
    const amp2 = 0.03;
    const left = sweepRow(rowV2, amp2, 2, 90).filter((p) => p.u <= 0.5 + 1e-6);
    const loopU = 0.5;
    const loopV = left[left.length - 1].v;
    const radius = 1.8;
    const row2: PaperPoint[] = left.slice();
    const loopSteps = 28;
    for (let i = 1; i <= loopSteps; i++) {
        const a = (i / loopSteps) * TWO_PI;
        row2.push(cmToPaper(loopU, loopV, radius * Math.sin(a), radius - radius * Math.cos(a)));
    }
    const right = sweepRow(rowV2, amp2, 2, 90).filter((p) => p.u > 0.5 + 1e-6);
    for (const p of right) row2.push(p);

    const row3 = sweepRow(SWEEP_ROWS[2], 0.035, 3, 120);
    return [
        { label: "Sweep 1", points: row1, targets: endTargets(row1, 1) },
        { label: "Sweep 2", points: row2, targets: endTargets(row2, 3) },
        { label: "Sweep 3", points: row3, targets: endTargets(row3, 5) },
    ];
}

// ---------------------------------------------------------------------------
// Assignment 3 — bird line art (original design) + signature baseline
// ---------------------------------------------------------------------------

const BIRD_U = 0.5;
const BIRD_V = 0.4;

function birdPoints(cm: Cm[]): PaperPoint[] {
    return cm.map((p) => cmToPaper(BIRD_U, BIRD_V, p[0], p[1]));
}

function buildBirdParts(): GuidePart[] {
    // Body + head contour, facing right (x right, y toward far edge), cm.
    const outlineCtrl: Cm[] = [
        [5.5, 3.8], [5.0, 5.2], [3.6, 5.9], [2.2, 5.3], [1.4, 3.8], [-0.5, 3.0],
        [-2.8, 2.6], [-4.5, 2.4], [-6.0, 2.8], [-6.0, 1.4], [-4.3, 0.4], [-3.2, -1.6],
        [-1.0, -3.0], [1.6, -2.6], [3.6, -0.8], [4.8, 1.4], [5.5, 2.8],
    ];
    const outline = catmullRom(outlineCtrl, 5, true);

    // Wing arc, then a short connector into the tail fan zig-zag.
    const wing = catmullRom(
        [[2.0, 1.6], [0.5, 2.2], [-1.5, 2.0], [-3.4, 1.0], [-1.6, 0.0], [0.4, 0.2], [1.6, 0.9]],
        5,
        false,
    );
    const tail = polyline(
        [[-4.2, 1.8], [-5.8, 2.5], [-4.4, 1.6], [-5.8, 2.0], [-4.4, 1.4], [-5.8, 1.5]],
        4,
    );
    const mainShapes = wing.concat(tail);

    // Eye circle -> beak -> branch below the body.
    const eye = circle(3.9, 4.2, 0.6, 20);
    const beak = polyline([[5.5, 3.8], [7.0, 3.3], [5.5, 2.8]], 5);
    const branch = catmullRom([[5.8, -3.6], [2.0, -4.0], [-2.0, -4.1], [-5.8, -4.6]], 4, false);
    const details = eye.concat(beak, branch);

    const signature: PaperPoint[] = [];
    for (let i = 0; i < 20; i++) {
        signature.push({ u: 0.15 + (0.7 * i) / 19, v: 0.85 });
    }

    return [
        { label: "Outline", points: birdPoints(outline) },
        { label: "Main shapes", points: birdPoints(mainShapes) },
        { label: "Details", points: birdPoints(details) },
        { label: "Signature baseline", points: signature },
    ];
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Today's bundled series (Layer 1 fallback), sorted by step_order. Three line-tracing assignments; the
 * full-page mandala was dropped (far too much drawing for one session). Image templates still render
 * if the cloud ever sends one.
 */
export function buildTodaysSeries(): Assignment[] {
    return [
        {
            id: "a1-spiral", title: "Guided Archimedes Spiral", step_order: 1, is_active: true,
            template_type: "parts", custom_image_url: "", guide_width: "wide", default_opacity: 1.0,
            parts: buildSpiralParts(),
            fresh_sheet_each_part: false, // inner turns -> outer turns: one spiral built outward
        },
        {
            id: "a2-sweep", title: "Trail Path Sweep", step_order: 2, is_active: true,
            template_type: "parts", custom_image_url: "", guide_width: "medium", default_opacity: 1.0,
            parts: buildSweepParts(),
            fresh_sheet_each_part: false, // three non-overlapping rows on one page, like writing lines
        },
        {
            id: "a3-bird", title: "Bird Line Art & Signature", step_order: 3, is_active: true,
            template_type: "parts", custom_image_url: "", guide_width: "medium", default_opacity: 1.0,
            parts: buildBirdParts(),
            fresh_sheet_each_part: false, // outline -> main shapes -> details -> baseline: one picture
        },
    ];
}

function isFiniteNumber(x: any): boolean {
    return typeof x === "number" && isFinite(x);
}

function toNum(x: any): any {
    return typeof x === "string" ? parseFloat(x) : x;
}

/** A point is [u, v], {u, v} or {x, y} (all 0..1; v / y run from the far / top edge to the near edge). */
function isPointLike(raw: any): boolean {
    if (Array.isArray(raw)) {
        return raw.length >= 2 && !Array.isArray(raw[0]) && (typeof raw[0] !== "object" || raw[0] === null);
    }
    return raw !== null && typeof raw === "object"
        && (("u" in raw && "v" in raw) || ("x" in raw && "y" in raw));
}

function parsePoint(raw: any): PaperPoint | null {
    let u: any;
    let v: any;
    if (Array.isArray(raw) && raw.length >= 2) {
        u = raw[0];
        v = raw[1];
    } else if (raw !== null && typeof raw === "object") {
        u = raw.u !== undefined ? raw.u : raw.x;
        v = raw.v !== undefined ? raw.v : raw.y;
    } else {
        return null;
    }
    u = toNum(u);
    v = toNum(v);
    if (!isFiniteNumber(u) || !isFiniteNumber(v)) {
        return null;
    }
    return { u: clamp(u, 0, 1), v: clamp(v, 0, 1) };
}

function parseJson(raw: any): any {
    if (typeof raw !== "string") {
        return raw;
    }
    try {
        return JSON.parse(raw);
    } catch (e) {
        return null;
    }
}

function parseStroke(raw: any): PaperPoint[] {
    const out: PaperPoint[] = [];
    if (!Array.isArray(raw)) {
        return out;
    }
    for (const rp of raw) {
        const pp = parsePoint(rp);
        if (pp) {
            out.push(pp);
        }
    }
    return out;
}

/**
 * Point list -> strokes. Accepts one stroke (Point[]) or several (Point[][]); strokes with fewer than
 * two points are dropped. Each stroke stays separate: nothing joins one stroke's end to the next start.
 */
function parseStrokes(raw: any): PaperPoint[][] {
    const src = parseJson(raw);
    if (!Array.isArray(src) || src.length === 0) {
        return [];
    }
    let first: any = null;
    for (const el of src) {
        if (el !== null && el !== undefined) {
            first = el;
            break;
        }
    }
    const multi = Array.isArray(first) && !isPointLike(first);
    const strokes: PaperPoint[][] = [];
    if (multi) {
        for (const s of src) {
            const pts = parseStroke(parseJson(s));
            if (pts.length >= 2) {
                strokes.push(pts);
            }
        }
    } else {
        const pts = parseStroke(src);
        if (pts.length >= 2) {
            strokes.push(pts);
        }
    }
    return strokes;
}

function parseTargets(raw: any): GuideTarget[] {
    const targets: GuideTarget[] = [];
    if (!Array.isArray(raw)) {
        return targets;
    }
    for (const rt of raw) {
        const tp = parsePoint(rt);
        if (tp && rt && (typeof rt.label === "string" || typeof rt.label === "number")) {
            targets.push({ u: tp.u, v: tp.v, label: String(rt.label) });
        }
    }
    return targets;
}

/**
 * One part. Accepted shapes:
 *   {label?, points: Point[] | Point[][], targets?}   {label?, strokes: Point[][], targets?}
 *   Point[]   (a single-stroke part)                   Point[][]   (a multi-stroke part)
 */
function parsePart(raw: any): GuidePart | null {
    const p = parseJson(raw);
    let strokes: PaperPoint[][] = [];
    let label: any = undefined;
    let targets: any = undefined;
    if (Array.isArray(p)) {
        strokes = parseStrokes(p);
    } else if (p !== null && typeof p === "object") {
        strokes = parseStrokes(p.strokes !== undefined ? p.strokes : p.points);
        label = p.label;
        targets = p.targets;
    }
    if (strokes.length === 0) {
        return null;
    }
    const points: PaperPoint[] = [];
    for (const s of strokes) {
        for (const pt of s) {
            points.push(pt);
        }
    }
    const part: GuidePart = { points: points };
    if (strokes.length > 1) {
        part.strokes = strokes;
    }
    if (typeof label === "string") {
        part.label = label;
    }
    const t = parseTargets(targets);
    if (t.length > 0) {
        part.targets = t;
    }
    return part;
}

/** parts_json / parts: a JSON string or array of parts (or an object wrapping one under `parts`). */
function parseParts(raw: any): GuidePart[] {
    let src: any = parseJson(raw);
    if (src !== null && typeof src === "object" && !Array.isArray(src) && Array.isArray(src.parts)) {
        src = src.parts;
    }
    if (!Array.isArray(src)) {
        return [];
    }
    const parts: GuidePart[] = [];
    for (const p of src) {
        const part = parsePart(p);
        if (part) {
            parts.push(part);
        }
    }
    return parts;
}

function optString(x: any): string | undefined {
    return typeof x === "string" ? x : undefined;
}

/** "stepped" (portal) and "parts" (bundled) are both stepped polyline guides; "image" is one full-page image. */
function parseTemplate(raw: any): TemplateType | null {
    const t = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (t === "image") return "image";
    if (t === "stepped" || t === "parts" || t === "") return "parts";
    return null;
}

function normalizeRow(row: any): Assignment | null {
    if (row === null || typeof row !== "object") {
        return null;
    }
    const id = typeof row.id === "number" ? String(row.id) : row.id;
    if (typeof id !== "string" || id.length === 0 || typeof row.title !== "string") {
        return null;
    }
    const order = toNum(row.step_order);
    if (!isFiniteNumber(order)) {
        return null;
    }
    const template = parseTemplate(row.template_type);
    if (template === null) {
        print("[SteadyTrace] Queue: unknown template_type '" + row.template_type + "' for " + id);
        return null;
    }
    const width: GuideWidth =
        row.guide_width === "wide" || row.guide_width === "fine" || row.guide_width === "medium"
            ? row.guide_width
            : "medium";
    const rawOpacity = toNum(row.default_opacity);
    const opacity = isFiniteNumber(rawOpacity) ? clamp(rawOpacity, 0.2, 1) : 1.0;
    const parts = template === "parts" ? parseParts(row.parts_json !== undefined && row.parts_json !== null ? row.parts_json : row.parts) : [];
    if (template === "parts" && parts.length === 0) {
        return null;
    }
    const imageUrl = typeof row.image_url === "string" && row.image_url.length > 0
        ? row.image_url
        : typeof row.custom_image_url === "string" ? row.custom_image_url : "";
    const a: Assignment = {
        id: id,
        title: row.title,
        step_order: order,
        is_active: row.is_active !== false && row.is_active !== "false",
        template_type: template,
        custom_image_url: imageUrl,
        guide_width: width,
        default_opacity: opacity,
        parts: parts,
        fresh_sheet_each_part: row.fresh_sheet_each_part === true,
        portal_id: row.id,
    };
    const extras: [keyof Assignment, any][] = [
        ["patient_code", row.patient_code], ["clinical_framework", row.clinical_framework],
        ["status", row.status], ["doctor_note", row.doctor_note],
    ];
    for (const [k, v] of extras) {
        const s = optString(v);
        if (s !== undefined) (a as any)[k] = s;
    }
    return a;
}

/** Layer 2 rows -> validated, active Assignments sorted by step_order. Never throws. */
export function normalizeQueue(raw: any[]): Assignment[] {
    const out: Assignment[] = [];
    if (!Array.isArray(raw)) {
        return out;
    }
    let rejected = 0;
    for (const row of raw) {
        try {
            const a = normalizeRow(row);
            if (a && isValidAssignment(a)) {
                if (a.is_active) {
                    out.push(a);
                }
            } else {
                rejected++;
            }
        } catch (e) {
            rejected++;
        }
    }
    if (rejected > 0) {
        print("[SteadyTrace] Queue: rejected " + rejected + " invalid assignment row(s)");
    }
    out.sort((a, b) => a.step_order - b.step_order);
    return out;
}

/** Structural check: required fields present and, for "parts", at least one drawable part. */
export function isValidAssignment(a: Assignment): boolean {
    if (!a || typeof a.id !== "string" || a.id.length === 0 || typeof a.title !== "string") {
        return false;
    }
    if (!isFiniteNumber(a.step_order) || !isFiniteNumber(a.default_opacity)) {
        return false;
    }
    if (a.guide_width !== "wide" && a.guide_width !== "medium" && a.guide_width !== "fine") {
        return false;
    }
    if (a.template_type === "image") {
        return true;
    }
    if (a.template_type !== "parts" || !Array.isArray(a.parts) || a.parts.length === 0) {
        return false;
    }
    for (const p of a.parts) {
        if (!p || !Array.isArray(p.points) || p.points.length < 2) {
            return false;
        }
        for (const pt of p.points) {
            if (!pt || !isFiniteNumber(pt.u) || !isFiniteNumber(pt.v)) {
                return false;
            }
        }
        if (p.strokes !== undefined) {
            if (!Array.isArray(p.strokes) || p.strokes.length === 0) {
                return false;
            }
            for (const s of p.strokes) {
                if (!Array.isArray(s) || s.length < 2) {
                    return false;
                }
            }
        }
    }
    return true;
}
