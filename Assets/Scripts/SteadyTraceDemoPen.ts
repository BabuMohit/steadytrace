/**
 * SteadyTraceDemoPen — PREVIEW-ONLY "patient" simulator for demos.
 *
 * A hand holding a pen follows the mouse over the A4 stand-in. Holding the mouse button puts the
 * pen tip on the paper and leaves navy ink strokes ON the paper (just under the cyan AR guide),
 * exactly like a patient tracing over the guide with a real pen. It never touches the guide,
 * the session or any control — it only draws ink.
 *
 *  - A new assignment is a fresh sheet (next assignment, switcher, restart). Within an assignment the ink
 *    stays across Next / Back, because the parts build up one drawing — unless the assignment sets
 *    fresh_sheet_each_part (its parts are separate images). Ink also stays through the end-of-assignment
 *    guide fade-out, so you still see the patient's finished drawing.
 *  - Off the paper the pen hides, so clicking buttons, the switcher and the slider works as normal.
 *  - On Specs the patient uses a real pen: this whole component disables itself on device.
 *
 * Mouse input mirrors InteractionKit's own TouchRayProvider (touch start/move/end + hover events, camera ray).
 */
import WorldCameraFinderProvider from "InteractionKit.lspkg/Providers/CameraProvider/WorldCameraFinderProvider"
import { MouseInteractor } from "InteractionKit.lspkg/Core/MouseInteractor/MouseInteractor"
import { InteractorTriggerType } from "InteractionKit.lspkg/Core/Interactor/Interactor"
import { SteadyTraceMain } from "./SteadyTraceMain"
import { PAPER_HEIGHT_CM, PAPER_WIDTH_CM } from "./SteadyTraceSceneContracts"

/** Paper top relative to GuideRoot (the guide floats 1 mm above the paper). */
const PAPER_TOP_Y = -0.1;
/** Ink sits on the paper, under the guide ribbons (GuideRoot y = 0). */
const INK_Y = PAPER_TOP_Y + 0.03;
/** Pen tip hover height above the paper while not pressing. */
const HOVER_Y = 0.6;
const INK_WIDTH_CM = 0.12;
const MIN_STEP_CM = 0.08;
const MAX_POINTS_PER_STROKE = 1500;
const INK_COLOR = new vec4(0.1, 0.15, 0.28, 1.0); // navy ballpoint
const HAND_RENDER_ORDER = 50;

type Cm3 = [number, number, number];

@component
export class SteadyTraceDemoPen extends BaseScriptComponent {
    @input
    @hint("SteadyTraceMain (to clear the ink when a new assignment starts)")
    main: SteadyTraceMain;

    @input
    @hint("GuideRoot — the paper's coordinate frame (sheet centre, 1 mm above the paper)")
    paperFrame: SceneObject;

    @input
    @hint("Unlit transparent material to clone for ink (e.g. GuideLineMat)")
    inkMaterial: Material;

    @input penMaterial: Material;
    @input skinMaterial: Material;

    @input
    @hint("Show the simulated hand + pen (demo). The ink works either way.")
    enabledInPreview: boolean = true;

    private camera = WorldCameraFinderProvider.getInstance();
    private cursor: vec2 | null = null;
    private pressed = false;
    private penRoot: SceneObject | null = null;
    private inkRoot: SceneObject | null = null;
    private inkMat: Material | null = null;
    private strokes: { obj: SceneObject; rmv: RenderMeshVisual; pts: vec3[] }[] = [];
    private current: { obj: SceneObject; rmv: RenderMeshVisual; pts: vec3[] } | null = null;
    private lastEntries = -1;
    private lastPart = -1;
    private active = true;
    private _inkPoints = 0;
    private mouse: MouseInteractor | null = null;
    private loggedMouse = false;
    private loggedOnPaper = false;

    onAwake(): void {
        let isEditor = true;
        try {
            isEditor = global.deviceInfoSystem.isEditor();
        } catch (e) {
            isEditor = true;
        }
        if (!isEditor || !this.enabledInPreview || !this.paperFrame) {
            this.active = false;
            print("[SteadyTrace] demo pen: off (" + (!isEditor ? "on device" : !this.paperFrame ? "paperFrame not wired" : "disabled") + ")");
            return;
        }
        this.createEvent("TouchStartEvent").bind((e: TouchStartEvent) => { this.cursor = e.getTouchPosition(); this.pressed = true; });
        this.createEvent("TouchMoveEvent").bind((e: TouchMoveEvent) => { this.cursor = e.getTouchPosition(); });
        this.createEvent("TouchEndEvent").bind((e: TouchEndEvent) => { this.cursor = e.getTouchPosition(); this.pressed = false; });
        this.createEvent("HoverEvent").bind((e: HoverEvent) => { this.cursor = e.getHoverPosition(); });
        this.createEvent("OnStartEvent").bind(() => this.build());
        this.createEvent("UpdateEvent").bind(() => this.tick());
    }

    // ---------------- Read-only state + test hooks (LEAF) ----------------
    get strokeCount(): number { return this.strokes.length + (this.current ? 1 : 0); }
    get inkPointCount(): number { return this._inkPoints; }
    get penVisible(): boolean { return this.penRoot !== null && this.penRoot.enabled; }

    /** Every ink stroke (finished + in progress) in paper coords (u across, v down from the far edge). */
    inkStrokesUV(): { u: number; v: number }[][] {
        const all = this.current ? this.strokes.concat([this.current]) : this.strokes;
        return all.map((s) => s.pts.map((p) => ({
            u: p.x / PAPER_WIDTH_CM + 0.5,
            v: p.z / PAPER_HEIGHT_CM + 0.5,
        })));
    }

    /**
     * Draw from paper coords (u,v in 0..1) — the same ink path a mouse press uses. The pen is shown
     * touching the paper at that point for a moment, so scripted demos/tests look like the mouse ones.
     */
    beginStrokeAt(u: number, v: number): void { this.scripted(u, v, true); this.penDown(this.paperUVToLocal(u, v)); }
    extendStrokeTo(u: number, v: number): void { this.scripted(u, v, true); this.penMove(this.paperUVToLocal(u, v)); }
    endStroke(): void { this.penUp(); }

    private scriptedUntil = -1;
    private scripted(u: number, v: number, down: boolean): void {
        this.scriptedUntil = getTime() + 1.0;
        if (!this.penRoot) return;
        const p = this.paperUVToLocal(u, v);
        this.penRoot.enabled = true;
        this.penRoot.getTransform().setLocalPosition(new vec3(p.x, down ? PAPER_TOP_Y : HOVER_Y, p.z));
    }

    clearInk(): void {
        this.penUp();
        for (const s of this.strokes) s.obj.destroy();
        this.strokes = [];
        this._inkPoints = 0;
    }

    // ---------------- Per-frame ----------------
    private tick(): void {
        if (!this.active) return;
        // A new assignment is always a fresh sheet. Within an assignment the ink stays (the parts build up
        // one drawing) unless that assignment says its parts are separate images (fresh_sheet_each_part).
        if (this.main) {
            const entries = this.main.assignmentEntries;
            const part = this.main.currentPartIndex;
            if (this.lastEntries >= 0 && entries !== this.lastEntries) {
                this.clearInk();
                print("[SteadyTrace] demo pen: new assignment -> fresh sheet (ink cleared)");
            } else if (this.lastPart >= 0 && part !== this.lastPart && this.main.freshSheetEachPart) {
                this.clearInk();
                print("[SteadyTrace] demo pen: new part (separate image) -> fresh sheet (ink cleared)");
            }
            this.lastEntries = entries;
            this.lastPart = part;
        }

        const down = this.mouseDown();
        // A scripted stroke (test/demo hook) owns the pen briefly; the mouse takes over again after.
        // Until the real mouse shows up, a scripted pen stays resting where it last drew.
        if (this.scriptedUntil >= 0 && !down && (getTime() < this.scriptedUntil || this.mouseRay() === null)) return;

        const hit = this.cursorOnPaper();
        if (!hit) {
            if (this.penRoot) this.penRoot.enabled = false;
            this.penUp(); // leaving the paper lifts the pen
            return;
        }
        if (!this.loggedOnPaper) {
            this.loggedOnPaper = true;
            print("[SteadyTrace] demo pen: mouse is over the paper — pen shown");
        }
        if (this.penRoot) {
            this.penRoot.enabled = true;
            this.penRoot.getTransform().setLocalPosition(new vec3(hit.x, down ? PAPER_TOP_Y : HOVER_Y, hit.z));
        }
        if (down) {
            if (!this.current) this.penDown(hit);
            else this.penMove(hit);
        } else {
            this.penUp();
        }
    }

    /** Mouse ray -> point on the paper plane in paperFrame-local cm, or null when off the sheet. */
    /**
     * World-space mouse ray. Primary source: InteractionKit's MouseInteractor (the same ray that makes
     * clicks on the UI work in the preview). Fallback: this script's own touch/hover events.
     */
    private mouseRay(): { locus: vec3; far: vec3 } | null {
        const mi = this.mouse;
        if (mi) {
            try {
                const s = mi.startPoint;
                const d = mi.direction;
                if (s && d && d.length > 1e-4) {
                    if (!this.loggedMouse) {
                        this.loggedMouse = true;
                        print("[SteadyTrace] demo pen: mouse seen (InteractionKit MouseInteractor)");
                    }
                    return { locus: s, far: s.add(d.normalize().uniformScale(500)) };
                }
            } catch (e) {
                // fall through to the event-based cursor
            }
        }
        if (!this.cursor) return null;
        try {
            const locus = this.camera.screenSpaceToWorldSpace(this.cursor.x, this.cursor.y, 0);
            const far = this.camera.screenSpaceToWorldSpace(this.cursor.x, this.cursor.y, 500);
            if (!this.loggedMouse) {
                this.loggedMouse = true;
                print("[SteadyTrace] demo pen: mouse seen (touch/hover events)");
            }
            return { locus, far };
        } catch (e) {
            return null;
        }
    }

    /** Mouse button held: InteractionKit trigger (a click = pinch) or our own touch events. */
    private mouseDown(): boolean {
        const mi = this.mouse;
        if (mi) {
            try {
                if ((mi.currentTrigger & InteractorTriggerType.Select) !== 0) return true;
            } catch (e) {
                // ignore
            }
        }
        return this.pressed;
    }

    private cursorOnPaper(): vec3 | null {
        if (!this.paperFrame) return null;
        const ray = this.mouseRay();
        if (!ray) return null;
        const locus = ray.locus;
        const far = ray.far;
        const inv = this.paperFrame.getTransform().getInvertedWorldTransform();
        const a = inv.multiplyPoint(locus);
        const b = inv.multiplyPoint(far);
        const dy = b.y - a.y;
        if (Math.abs(dy) < 1e-6) return null;
        const t = (PAPER_TOP_Y - a.y) / dy;
        if (t < 0 || t > 1) return null;
        const p = a.add(b.sub(a).uniformScale(t));
        if (Math.abs(p.x) > PAPER_WIDTH_CM / 2 || Math.abs(p.z) > PAPER_HEIGHT_CM / 2) return null;
        return new vec3(p.x, INK_Y, p.z);
    }

    private paperUVToLocal(u: number, v: number): vec3 {
        return new vec3((u - 0.5) * PAPER_WIDTH_CM, INK_Y, (v - 0.5) * PAPER_HEIGHT_CM);
    }

    // ---------------- Ink ----------------
    private penDown(p: vec3): void {
        if (!this.inkRoot) return;
        this.penUp();
        const obj = global.scene.createSceneObject("InkStroke_" + this.strokes.length);
        obj.setParent(this.inkRoot);
        const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual;
        if (this.inkMat) rmv.mainMaterial = this.inkMat;
        this.current = { obj, rmv, pts: [new vec3(p.x, INK_Y, p.z)] };
        this._inkPoints++;
        this.rebuild(this.current);
    }

    private penMove(p: vec3): void {
        const s = this.current;
        if (!s) return;
        const q = new vec3(p.x, INK_Y, p.z);
        if (q.distance(s.pts[s.pts.length - 1]) < MIN_STEP_CM) return;
        if (s.pts.length >= MAX_POINTS_PER_STROKE) {
            this.penDown(q); // keep meshes small: continue as a new stroke
            return;
        }
        s.pts.push(q);
        this._inkPoints++;
        this.rebuild(s);
    }

    private penUp(): void {
        if (!this.current) return;
        this.strokes.push(this.current);
        this.current = null;
    }

    private rebuild(s: { rmv: RenderMeshVisual; pts: vec3[] }): void {
        const m = inkMesh(s.pts, INK_WIDTH_CM);
        if (m) s.rmv.mesh = m;
    }

    // ---------------- Build ----------------
    private build(): void {
        if (!this.paperFrame) return;
        if (this.inkMaterial) {
            this.inkMat = this.inkMaterial.clone();
            this.inkMat.mainPass.baseColor = INK_COLOR;
        }
        this.inkRoot = global.scene.createSceneObject("DemoInk");
        this.inkRoot.setParent(this.paperFrame);
        this.inkRoot.getTransform().setLocalPosition(vec3.zero());

        this.penRoot = global.scene.createSceneObject("DemoHandPen");
        this.penRoot.setParent(this.paperFrame);
        this.penRoot.enabled = false;
        // Pen + hand are baked straight into paper-frame coordinates (no pivot rotation, so no sign surprises):
        // the pen leans back up toward the seated writer (+Z = user side) and a little to the right (+X),
        // and the wrist/forearm come from the user's side, like a right-handed person writing.
        this.addMesh(this.penRoot, "Pen", penMesh(), this.penMaterial);
        this.addMesh(this.penRoot, "Hand", handMesh(), this.skinMaterial);

        this.mouse = findMouseInteractor();
        print("[SteadyTrace] demo pen: ready (hold the mouse button on the paper to draw; mouse source="
            + (this.mouse ? "InteractionKit MouseInteractor" : "touch/hover events") + ")");
    }

    private addMesh(parent: SceneObject, name: string, mesh: RenderMesh | null, mat: Material): void {
        const o = global.scene.createSceneObject(name);
        o.setParent(parent);
        const r = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual;
        if (mesh) r.mesh = mesh;
        if (mat) r.mainMaterial = mat;
        // Draw after the paper, ink and guide so the semi-transparent hand shows them through it.
        r.setRenderOrder(HAND_RENDER_ORDER);
    }
}

/** InteractionKit's MouseInteractor in the scene (InteractionKit > [REQUIRED] Core > MouseInteractor). */
function findMouseInteractor(): MouseInteractor | null {
    const visit = (o: SceneObject): MouseInteractor | null => {
        const c = o.getComponent(MouseInteractor.getTypeName()) as MouseInteractor;
        if (c) return c;
        for (let i = 0; i < o.getChildrenCount(); i++) {
            const r = visit(o.getChild(i));
            if (r) return r;
        }
        return null;
    };
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
        const r = visit(global.scene.getRootObject(i));
        if (r) return r;
    }
    return null;
}

// =====================================================================================
// Procedural geometry (cm). Authored in a PEN frame — x: writer's right, y: along the pen from the tip
// up to the cap, z: toward the writer — then baked into the paper frame by penFrameToPaper().
// =====================================================================================

/** Pen leans up, back toward the user (+Z) and slightly right (+X); tip at the origin. */
const PEN_AXIS = new vec3(0.25, 0.75, 0.6).normalize();
const PEN_TOWARD_USER = new vec3(0, 0, 1).sub(PEN_AXIS.uniformScale(PEN_AXIS.z)).normalize();
const PEN_RIGHT = PEN_AXIS.cross(PEN_TOWARD_USER).normalize();

/** Rewrites interleaved [pos3, normal3, uv2] vertices from pen frame to paper frame. */
function penFrameToPaper(verts: number[]): void {
    for (let k = 0; k < verts.length; k += 8) {
        for (const off of [0, 3]) {
            const x = verts[k + off];
            const y = verts[k + off + 1];
            const z = verts[k + off + 2];
            const p = PEN_RIGHT.uniformScale(x).add(PEN_AXIS.uniformScale(y)).add(PEN_TOWARD_USER.uniformScale(z));
            verts[k + off] = p.x;
            verts[k + off + 1] = p.y;
            verts[k + off + 2] = p.z;
        }
    }
}

function newBuilder(): MeshBuilder {
    const b = new MeshBuilder([
        { name: "position", components: 3 },
        { name: "normal", components: 3, normalized: true },
        { name: "texture0", components: 2 },
    ]);
    b.topology = MeshTopology.Triangles;
    b.indexType = MeshIndexType.UInt16;
    return b;
}

function finish(b: MeshBuilder, verts: number[], idx: number[]): RenderMesh | null {
    b.appendVerticesInterleaved(verts);
    b.appendIndices(idx);
    if (!b.isValid()) return null;
    b.updateMesh();
    return b.getMesh();
}

/** Frustum of a cone along +Y from y0 (radius r0) to y1 (radius r1). */
function addTube(verts: number[], idx: number[], r0: number, r1: number, y0: number, y1: number, seg: number): void {
    const base = verts.length / 8;
    const slope = (r0 - r1) / Math.max(1e-4, y1 - y0);
    for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const n = new vec3(c, slope, s).normalize();
        verts.push(r0 * c, y0, r0 * s, n.x, n.y, n.z, i / seg, 0);
        verts.push(r1 * c, y1, r1 * s, n.x, n.y, n.z, i / seg, 1);
    }
    for (let i = 0; i < seg; i++) {
        const a0 = base + i * 2;
        idx.push(a0, a0 + 1, a0 + 2, a0 + 2, a0 + 1, a0 + 3);
    }
}

/** Ellipsoid centred at c with radii r. */
function addBlob(verts: number[], idx: number[], c: Cm3, r: Cm3): void {
    const rings = 8;
    const seg = 12;
    const base = verts.length / 8;
    for (let i = 0; i <= rings; i++) {
        const th = (i / rings) * Math.PI;
        for (let j = 0; j <= seg; j++) {
            const ph = (j / seg) * Math.PI * 2;
            const nx = Math.sin(th) * Math.cos(ph);
            const ny = Math.cos(th);
            const nz = Math.sin(th) * Math.sin(ph);
            const n = new vec3(nx / r[0], ny / r[1], nz / r[2]).normalize();
            verts.push(c[0] + r[0] * nx, c[1] + r[1] * ny, c[2] + r[2] * nz, n.x, n.y, n.z, j / seg, i / rings);
        }
    }
    for (let i = 0; i < rings; i++) {
        for (let j = 0; j < seg; j++) {
            const a = base + i * (seg + 1) + j;
            const b = a + seg + 1;
            idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
    }
}

/** A finger: a chain of overlapping blobs through the control points. */
function addFinger(verts: number[], idx: number[], pts: Cm3[], r: number): void {
    for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const steps = 3;
        for (let s = 0; s < steps; s++) {
            const t = s / steps;
            addBlob(verts, idx, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], [r, r, r]);
        }
    }
    const last = pts[pts.length - 1];
    addBlob(verts, idx, last, [r * 0.95, r * 0.95, r * 0.95]);
}

function penMesh(): RenderMesh | null {
    const v: number[] = [];
    const i: number[] = [];
    addTube(v, i, 0.0, 0.18, 0.0, 0.5, 16);   // ballpoint tip
    addTube(v, i, 0.18, 0.42, 0.5, 1.6, 16);  // nose cone
    addTube(v, i, 0.42, 0.45, 1.6, 4.5, 16);  // grip section
    addTube(v, i, 0.45, 0.45, 4.5, 13.0, 16); // barrel
    addTube(v, i, 0.45, 0.0, 13.0, 13.6, 16); // end cap
    penFrameToPaper(v);
    rotateAboutY(v, HAND_SWING_RAD); // pen swings with the hand
    return finish(newBuilder(), v, i);
}

/**
 * Simple mannequin-style RIGHT hand in a tripod grip, authored DIRECTLY in the paper frame
 * (x = writer's right, y = up off the paper, z = toward the writer), pen tip at the origin and the pen
 * running along PEN_AXIS. Fingers pinch the pen ~3 cm up from the tip (index on top, thumb on the left,
 * middle finger supporting from below/right); the back of the hand sits above the pen and the wrist and
 * forearm come straight back toward the viewer, resting a few cm above the paper — the hand enters the
 * page from the writer's side. Every part stays above the paper (y > 0).
 */
function handMesh(): RenderMesh | null {
    const v: number[] = [];
    const i: number[] = [];
    // Slim build (widths ~25% narrower than a full-size hand) so the paper and guide stay visible.
    addFinger(v, i, [[0.7, 2.85, 1.7], [1.5, 4.6, 2.6], [2.1, 5.8, 4.2]], 0.42);    // index on top of the pen
    addFinger(v, i, [[0.3, 2.6, 2.3], [-0.2, 3.6, 3.6], [0.6, 4.6, 5.2]], 0.48);    // thumb on the left
    addFinger(v, i, [[1.2, 2.0, 1.6], [2.0, 2.6, 2.6], [2.5, 4.2, 4.4]], 0.44);     // middle finger support
    addBlob(v, i, [2.8, 3.2, 4.6], [0.85, 1.0, 1.1]);                              // curled ring + little
    addBlob(v, i, [2.2, 5.0, 5.8], [1.7, 1.2, 2.3]);                               // back of the hand
    addBlob(v, i, [2.5, 4.8, 9.0], [1.45, 1.3, 2.2]);                              // wrist
    addBlob(v, i, [2.9, 5.2, 14.5], [1.7, 1.55, 5.5]);                             // forearm
    rotateAboutY(v, HAND_SWING_RAD);
    return finish(newBuilder(), v, i);
}

/**
 * How far the hand + pen swing from "straight toward the writer" round to the writer's right, so the
 * forearm crosses in diagonally from the lower right (like a right-handed writer) instead of from the
 * stomach, keeping the drawing and the guide in view for the demo audience.
 */
const HAND_SWING_RAD = (40 * Math.PI) / 180;

/** Rotate interleaved [pos3, normal3, uv2] vertices about the paper's up axis (y), +Z toward +X. */
function rotateAboutY(verts: number[], rad: number): void {
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    for (let k = 0; k < verts.length; k += 8) {
        for (const off of [0, 3]) {
            const x = verts[k + off];
            const z = verts[k + off + 2];
            verts[k + off] = x * c + z * s;
            verts[k + off + 2] = -x * s + z * c;
        }
    }
}

/** Flat ink ribbon on the paper plane (y = INK_Y) through the points. */
function inkMesh(pts: vec3[], width: number): RenderMesh | null {
    const v: number[] = [];
    const idx: number[] = [];
    const hw = width / 2;
    const y = pts.length > 0 ? pts[0].y : 0;
    if (pts.length === 1) {
        // A dot (pen tapped without moving).
        const c = pts[0];
        const seg = 10;
        v.push(c.x, y, c.z, 0, 1, 0, 0, 0);
        for (let k = 0; k <= seg; k++) {
            const a = (k / seg) * Math.PI * 2;
            v.push(c.x + Math.cos(a) * hw, y, c.z + Math.sin(a) * hw, 0, 1, 0, 0, 0);
        }
        for (let k = 1; k <= seg; k++) idx.push(0, k + 1, k);
        return finish(newBuilder(), v, idx);
    }
    for (let k = 0; k < pts.length; k++) {
        const prev = pts[Math.max(0, k - 1)];
        const next = pts[Math.min(pts.length - 1, k + 1)];
        let d = next.sub(prev);
        d = d.length > 1e-5 ? d.normalize() : new vec3(1, 0, 0);
        const perp = new vec3(-d.z, 0, d.x).uniformScale(hw);
        const l = pts[k].add(perp);
        const r = pts[k].sub(perp);
        v.push(l.x, y, l.z, 0, 1, 0, 0, 0);
        v.push(r.x, y, r.z, 0, 1, 0, 0, 1);
        if (k < pts.length - 1) {
            const L0 = k * 2, R0 = k * 2 + 1, L1 = k * 2 + 2, R1 = k * 2 + 3;
            idx.push(L0, L1, R0, R0, L1, R1);
        }
    }
    return finish(newBuilder(), v, idx);
}
