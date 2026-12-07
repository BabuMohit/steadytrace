/**
 * SteadyTracePaperPlacer — finds the patient's paper before the session starts.
 *
 * Owns: the gaze ray, surface hit testing, the A4 "ghost" outline that follows the gaze on the table,
 * and where the onboarding card floats (in front of the head on the welcome step, above the far edge
 * of the ghost on the paper step). Called only by Main.
 *
 * How the paper is "measured":
 * - Height + position: where the gaze ray hits a flat, upward-facing surface (the table/paper top).
 *   On Specs that is WorldQueryModule (real depth). In the Lens Studio preview the virtual stand-in
 *   table is not part of the simulated room mesh, so the ray is intersected with the stand-in paper's
 *   top plane instead (Main hands that plane over via setEditorSurface).
 * - Rotation: the paper's long edge points away from the wearer, so its yaw comes from the head's
 *   facing direction on the table plane.
 * - Size: A4 is always 21 x 29.7 cm, so nothing needs measuring.
 * - Locking: no manual alignment. When the gaze rests on a surface within reach and the outline holds
 *   still for AUTO_LOCK_S, Main locks it (readyToLock). Start (button/voice) locks immediately.
 *   In the preview a hit on/near the stand-in sheet snaps exactly onto it (stands in for paper detection).
 * After locking, the session is world-anchored: head movement no longer moves it.
 * If no surface is found, the ghost floats at a comfortable default spot in front of the wearer
 * (dimmed), and Start still works there.
 */
import { PAPER_HEIGHT_CM, PAPER_WIDTH_CM } from "./SteadyTraceSceneContracts";

/** A locked paper pose: the centre of the paper's top surface, and the yaw of its far edge. */
export interface PaperPose {
    center: vec3;
    yaw: number;
    onSurface: boolean;
}

const RAY_LENGTH_CM = 200;
/** Accept only surfaces that face up (table tops), not walls. */
const MIN_UP_DOT = 0.8;
/** Keep the last hit this long after the ray loses the surface (World Query updates at ~5 Hz). */
const HIT_HOLD_S = 0.8;
/** Default (no surface) spot: paper centre this far ahead and below the eyes — the seated layout. */
const DEFAULT_AHEAD_CM = 32;
const DEFAULT_BELOW_CM = 30;
/**
 * While searching (no table under the gaze yet) the outline floats just below the card, at the card's
 * distance, tilted toward the wearer so it reads as a sheet of paper, and follows the head — always fully
 * in view, never tucked under the chin or sunk into the table. It is a scaled-down "this is what I'm
 * looking for" indicator: its centre sits FLOAT_CENTER_DOWN of the lower half-view below the line of sight
 * and it spans at most FLOAT_HALF_FILL of that half-view each side. On a surface it grows to true A4.
 */
const FLOAT_TILT_TO_EYE = 0.8; // 0 = lying flat, 1 = facing the eye squarely
const FLOAT_CENTER_DOWN = 0.55;
const FLOAT_HALF_FILL = 0.28;
const FLOAT_FOLLOW_RATE = 6;
const GHOST_LIFT_CM = 0.15;
const OUTLINE_CM = 0.25;
const CORNER_CM = 3.0;
const CORNER_W_CM = 0.6;
const FOUND_COLOR = new vec4(0.0, 0.941, 1.0, 0.95);
const SEARCH_COLOR = new vec4(0.961, 0.969, 0.98, 0.45);
/**
 * Welcome card: head-locked (lazy follow) along the actual line of sight, pitch included, so it is always
 * in the middle of the view — standing across the room or seated looking down at the table.
 * Sizing: the Specs camera's vertical FOV is 36.6° (display ~square). The card (20 x 13 cm) at 65 cm spans
 * 2·atan(10/65) = 17.5° x 2·atan(6.5/65) = 11.4°, under half the view each way, so it stays fully
 * visible even while the lazy follow lags a quick head turn.
 */
const CARD_AHEAD_CM = 65;
const CARD_SCALE_HEAD = 1.0;

/**
 * Auto-lock: once the gaze rests on a surface within reach (they are at the table, not across the room)
 * and the outline has held still for AUTO_LOCK_S, the paper locks by itself — no aligning, no Start.
 */
const AUTO_LOCK_S = 1.5;
const LOCK_MAX_DIST_CM = 100;
const STABLE_MOVE_CM = 2.5;
const STABLE_YAW_RAD = 5 * Math.PI / 180;
/** Preview: a gaze hit this close to the stand-in sheet snaps the outline exactly onto it. */
const SNAP_MARGIN_CM = 6;
/**
 * Paper step: the same head-locked card, raised in the view (9 cm at 65 cm ≈ 8° above the line of sight)
 * so the paper the wearer is looking at stays uncovered; its top edge sits ~14° up, inside the 18° half-view.
 */
const CARD_RAISE_CM = 9;
/** Lazy-follow rate (1/s): high enough to stay in view, low enough not to jitter with the head. */
const CARD_FOLLOW_RATE = 6;
/**
 * Fit to the view: the card's half size (OnboardingUI: 20 x 14.5 cm) and how much of the camera's half-view it
 * may use. On Specs (36.6° vertical) the 65 cm default already fits, so nothing changes there. A narrower
 * camera (the editor preview runs at ~17–20° vertical) pushes the card farther away so it reads at about the
 * same size as on Specs — a comfortable panel, not a wall filling the view.
 */
const CARD_HALF_W_CM = 10;
const CARD_HALF_H_CM = 7.25;
const CARD_VIEW_FILL = 0.4;
/**
 * Paper step: the card moves to the TOP of the view (its top edge at CARD_RAISED_TOP of the upper half-view,
 * using at most CARD_RAISED_FILL of it each side of its centre), so the paper and the outline under the gaze
 * stay uncovered. Never lower than the original 9 cm-at-65 cm lift.
 */
const CARD_RAISED_FILL = 0.3;
const CARD_RAISED_TOP = 0.95;
const CARD_MAX_AHEAD_CM = 200;

export type CardMode = "head" | "raised" | "hidden";

@component
export class SteadyTracePaperPlacer extends BaseScriptComponent {
    @input
    @hint("The camera (head) — the gaze ray starts here")
    cameraObject: SceneObject;

    @input
    @hint("Unlit, alpha-blended material for the A4 outline (GuideLineMat)")
    outlineMaterial: Material;

    @input
    @allowUndefined
    @hint("The onboarding card root this script positions")
    cardRoot: SceneObject;

    private session: HitTestSession | null = null;
    private wqTried = false;
    private active = false;
    private ghost: SceneObject | null = null;
    private ghostMat: Material | null = null;
    private ghostPos: vec3 = vec3.zero();
    private ghostYaw = 0;
    private ghostPlaced = false;
    /** What is drawn (smoothed): on the surface, or floating in view while searching. */
    private visPos: vec3 = vec3.zero();
    private visRot: quat = quat.quatIdentity();
    private visScale = 1;
    private visPlaced = false;
    private hitPos: vec3 | null = null;
    private hitAt = -1000;
    private editorSurface: { top: vec3; radius: number } | null = null;
    private testRay: { from: vec3; to: vec3 } | null = null;
    private cardMode: CardMode = "hidden";
    private cardPlaced = false;
    private hitCount = 0;
    private editorPaper: { center: vec3; yaw: number } | null = null;
    private targetPos: vec3 = vec3.zero();
    private targetYaw = 0;
    private snapped = false;
    private rayFrom: vec3 = vec3.zero();
    private stableRefPos: vec3 = vec3.zero();
    private stableRefYaw = 0;
    private stableSince = -1;
    private near = false;

    onAwake(): void {
        this.createEvent("UpdateEvent").bind(() => this.onUpdate());
    }

    // ---------------- Read-only state (LEAF) ----------------
    get isSearching(): boolean { return this.active; }
    /** true while the ghost sits on a real (or stand-in) surface. */
    get surfaceFound(): boolean { return this.hitPos !== null && getTime() - this.hitAt <= HIT_HOLD_S; }
    get ghostVisible(): boolean { return !!this.ghost && this.ghost.enabled; }
    get ghostCenter(): vec3 { return this.ghostPos; }
    get ghostYawRad(): number { return this.ghostYaw; }
    get surfaceHits(): number { return this.hitCount; }
    get currentCardMode(): CardMode { return this.cardMode; }
    /** The gaze hit is within reach (at the table, not across the room). */
    get withinReach(): boolean { return this.surfaceFound && this.near; }
    /** Preview: the outline is snapped exactly onto the stand-in sheet. */
    get snappedToPaper(): boolean { return this.snapped; }
    /** 0..1 — how long the outline has held still, relative to the auto-lock time. */
    get lockProgress(): number {
        if (!this.active || this.stableSince < 0) return 0;
        return Math.min(1, Math.max(0, (getTime() - this.stableSince) / AUTO_LOCK_S));
    }
    /** true when the paper should lock by itself now. */
    get readyToLock(): boolean { return this.active && this.lockProgress >= 1; }

    // ---------------- API (Main) ----------------
    /** Preview only: the stand-in paper's top plane (centre point) and how far around it counts as table. */
    setEditorSurface(top: vec3, radiusCm: number): void {
        this.editorSurface = { top: top, radius: radiusCm };
    }

    /**
     * Preview only: the stand-in sheet's exact pose (centre of its top, yaw). A gaze hit on or near it
     * snaps the outline onto it — the preview's stand-in for real paper detection.
     */
    setEditorPaper(center: vec3, yaw: number): void {
        this.editorPaper = { center: center, yaw: yaw };
    }

    setCardMode(mode: CardMode): void {
        this.cardMode = mode;
        this.cardPlaced = false;
        if (this.cardRoot) this.cardRoot.enabled = mode !== "hidden";
    }

    /** Begin showing the ghost and following the gaze. */
    startSearching(): void {
        this.active = true;
        this.ghostPlaced = false;
        this.visPlaced = false;
        this.ensureGhost();
        this.ensureSession();
        if (this.ghost) this.ghost.enabled = true;
        print("[SteadyTrace] placer: searching for the paper (" + (this.editorSurface ? "preview stand-in table" : "World Query") + ")");
    }

    /** Stop following and return the pose to lock onto. */
    lock(): PaperPose {
        // On a surface, lock the exact (un-smoothed) target; otherwise where the outline floats.
        // Preview: the stand-in sheet IS the paper, so the guide always lands exactly on it — whether the
        // outline auto-locked, the gaze was on the table beside it, or Start was pressed from across the room.
        const found = this.surfaceFound;
        const pose: PaperPose = this.editorPaper
            ? { center: this.editorPaper.center, yaw: this.editorPaper.yaw, onSurface: true }
            : found
                ? { center: this.targetPos, yaw: this.targetYaw, onSurface: true }
                : { center: this.ghostPos, yaw: this.ghostYaw, onSurface: false };
        this.stableSince = -1;
        this.active = false;
        if (this.ghost) this.ghost.enabled = false;
        this.setCardMode("hidden");
        if (this.session) {
            try { this.session.stop(); } catch (e) { /* ignore */ }
        }
        print("[SteadyTrace] placer: locked paper at " + pose.center.toString() + " yaw=" + (pose.yaw * 180 / Math.PI).toFixed(1)
            + "° onSurface=" + pose.onSurface);
        return pose;
    }

    /** Test hook: use this ray instead of the head gaze (null = back to the head). */
    setTestRay(from: vec3 | null, to: vec3 | null): void {
        this.testRay = from && to ? { from: from, to: to } : null;
    }

    // ---------------- Update ----------------
    private onUpdate(): void {
        const dt = getDeltaTime();
        const head = this.headPose();
        if (!head) return;
        if (this.active) {
            this.castGaze(head);
            this.updateGhost(head, dt);
        }
        this.updateCard(head, dt);
    }

    private headPose(): { pos: vec3; fwd: vec3; up: vec3 } | null {
        if (!this.cameraObject) return null;
        const t = this.cameraObject.getTransform();
        const r = t.getWorldRotation();
        return { pos: t.getWorldPosition(), fwd: r.multiplyVec3(new vec3(0, 0, -1)), up: r.multiplyVec3(vec3.up()) };
    }

    /** Yaw (about +Y) that turns local -Z toward the wearer's facing direction on the horizontal plane. */
    private facingYaw(head: { fwd: vec3; up: vec3 }): number {
        // Looking down at a table, the forward vector is steep; its head-up vector points away from the
        // wearer too. Their flat sum stays stable at any pitch.
        let f = new vec3(head.fwd.x + head.up.x * 0.5, 0, head.fwd.z + head.up.z * 0.5);
        if (f.length < 1e-3) f = new vec3(0, 0, -1);
        return Math.atan2(-f.x, -f.z);
    }

    private castGaze(head: { pos: vec3; fwd: vec3 }): void {
        const from = this.testRay ? this.testRay.from : head.pos;
        const to = this.testRay ? this.testRay.to : head.pos.add(head.fwd.uniformScale(RAY_LENGTH_CM));
        this.rayFrom = from;
        if (this.editorSurface) {
            const hit = this.intersectEditorSurface(from, to);
            if (hit) this.acceptHit(hit, vec3.up());
            return;
        }
        if (!this.session) return;
        try {
            this.session.hitTest(from, to, (result: WorldQueryHitTestResult) => {
                if (!result || !this.active) return;
                this.acceptHit(result.position, result.normal);
            });
        } catch (e) {
            // World Query unavailable: the ghost stays at the default spot.
        }
    }

    private intersectEditorSurface(from: vec3, to: vec3): vec3 | null {
        const s = this.editorSurface;
        if (!s) return null;
        const dy = to.y - from.y;
        if (Math.abs(dy) < 1e-4) return null;
        const t = (s.top.y - from.y) / dy;
        if (t < 0 || t > 1) return null;
        const p = vec3.lerp(from, to, t);
        const off = new vec3(p.x - s.top.x, 0, p.z - s.top.z);
        return off.length <= s.radius ? p : null;
    }

    private acceptHit(pos: vec3, normal: vec3): void {
        if (normal.normalize().dot(vec3.up()) < MIN_UP_DOT) return;
        if (this.hitPos === null || getTime() - this.hitAt > HIT_HOLD_S) {
            print("[SteadyTrace] placer: surface found at " + pos.toString());
        }
        this.hitPos = pos;
        this.hitAt = getTime();
        this.hitCount++;
    }

    private updateGhost(head: { pos: vec3; fwd: vec3; up: vec3 }, dt: number): void {
        if (!this.ghost) return;
        let yaw = this.facingYaw(head);
        let target: vec3;
        const found = this.surfaceFound;
        this.snapped = false;
        if (found && this.hitPos) {
            target = this.hitPos;
            if (this.editorPaper && this.nearEditorPaper(this.hitPos)) {
                target = this.editorPaper.center;
                yaw = this.editorPaper.yaw;
                this.snapped = true;
            }
        } else {
            const q = quat.angleAxis(yaw, vec3.up());
            target = head.pos.add(q.multiplyVec3(new vec3(0, -DEFAULT_BELOW_CM, -DEFAULT_AHEAD_CM)));
        }
        this.targetPos = target;
        this.targetYaw = yaw;
        this.trackStability(found, target, yaw);

        if (!this.ghostPlaced || this.testRay) {
            this.ghostPos = target;
            this.ghostYaw = yaw;
            this.ghostPlaced = true;
        } else {
            const k = 1 - Math.exp(-dt * 8);
            this.ghostPos = vec3.lerp(this.ghostPos, target, k);
            let d = yaw - this.ghostYaw;
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            this.ghostYaw += d * (1 - Math.exp(-dt * 4));
        }
        // Drawn pose: flat on the surface once found; until then floating fully in view (see FLOAT_*).
        // ghostPos/ghostYaw stay the logical pose (the lock fallback uses the comfortable default spot).
        let wantPos: vec3;
        let wantRot: quat;
        let wantScale = 1;
        if (found) {
            wantPos = this.ghostPos.add(new vec3(0, GHOST_LIFT_CM, 0));
            wantRot = quat.angleAxis(this.ghostYaw, vec3.up());
        } else {
            const f = this.floatingPose(head);
            wantPos = f.pos;
            wantRot = f.rot;
            wantScale = f.scale;
        }
        if (!this.visPlaced || this.testRay) {
            this.visPos = wantPos;
            this.visRot = wantRot;
            this.visScale = wantScale;
            this.visPlaced = true;
        } else {
            const k = 1 - Math.exp(-dt * (found ? 8 : FLOAT_FOLLOW_RATE));
            this.visPos = vec3.lerp(this.visPos, wantPos, k);
            this.visRot = quat.slerp(this.visRot, wantRot, k);
            this.visScale += (wantScale - this.visScale) * k;
        }
        const t = this.ghost.getTransform();
        t.setWorldPosition(this.visPos);
        t.setWorldRotation(this.visRot);
        t.setWorldScale(new vec3(this.visScale, this.visScale, this.visScale));
        if (this.ghostMat) {
            // Faint white while searching; brightens to full cyan as the auto-lock hold completes.
            const k = found ? (this.near ? 0.45 + 0.55 * this.lockProgress : 0.3) : 0;
            this.ghostMat.mainPass.baseColor = vec4.lerp(SEARCH_COLOR, FOUND_COLOR, k);
        }
    }

    /**
     * Searching pose: just below the card at the card's distance, scaled so the whole tilted sheet sits well
     * inside the lower part of the view, its near edge toward the wearer.
     */
    private floatingPose(head: { pos: vec3; fwd: vec3; up: vec3 }): { pos: vec3; rot: quat; scale: number } {
        const tans = this.halfViewTans();
        const d = Math.max(30, this._cardDistance);
        // Fit the sheet (conservatively its full half-height, and half-width) into the allowed share.
        const fitH = (tans.v * FLOAT_HALF_FILL * d) / (PAPER_HEIGHT_CM / 2);
        const fitW = (tans.h * 0.6 * d) / (PAPER_WIDTH_CM / 2);
        const scale = Math.max(0.15, Math.min(1, fitH, fitW));
        const pos = head.pos.add(head.fwd.uniformScale(d)).sub(head.up.uniformScale(tans.v * FLOAT_CENTER_DOWN * d));
        const toEye = head.pos.sub(pos).normalize();
        // Sheet normal between straight up and facing the eye.
        let n = vec3.lerp(vec3.up(), toEye, FLOAT_TILT_TO_EYE);
        if (n.length < 1e-3) n = vec3.up();
        n = n.normalize();
        // Local +Z (the sheet's near edge) toward the wearer, kept in the sheet's plane.
        let near = toEye.sub(n.uniformScale(toEye.dot(n)));
        if (near.length < 1e-3) near = head.up.uniformScale(-1).sub(n.uniformScale(-head.up.dot(n)));
        if (near.length < 1e-3) near = new vec3(0, 0, 1);
        return { pos: pos, rot: quat.lookAt(near.normalize(), n), scale: scale };
    }

    /** Restart the hold timer whenever the outline moves or turns noticeably, or leaves reach. */
    private trackStability(found: boolean, target: vec3, yaw: number): void {
        this.near = found && target.distance(this.rayFrom) <= LOCK_MAX_DIST_CM;
        if (!this.near) {
            this.stableSince = -1;
            return;
        }
        let dy = yaw - this.stableRefYaw;
        while (dy > Math.PI) dy -= 2 * Math.PI;
        while (dy < -Math.PI) dy += 2 * Math.PI;
        if (this.stableSince < 0 || target.distance(this.stableRefPos) > STABLE_MOVE_CM || Math.abs(dy) > STABLE_YAW_RAD) {
            this.stableRefPos = target;
            this.stableRefYaw = yaw;
            this.stableSince = getTime();
        }
    }

    private nearEditorPaper(p: vec3): boolean {
        const e = this.editorPaper;
        if (!e) return false;
        const local = quat.angleAxis(-e.yaw, vec3.up()).multiplyVec3(p.sub(e.center));
        return Math.abs(local.x) <= PAPER_WIDTH_CM / 2 + SNAP_MARGIN_CM
            && Math.abs(local.z) <= PAPER_HEIGHT_CM / 2 + SNAP_MARGIN_CM;
    }

    private camComp: Camera | null = null;
    private camLooked = false;
    private _cardDistance = CARD_AHEAD_CM;
    /** Current card distance (cm) after fitting it to the camera's view. */
    get cardDistanceCm(): number { return this._cardDistance; }

    /** Tangents of the camera's half-view (vertical, horizontal); Specs defaults if no Camera is found. */
    private halfViewTans(): { v: number; h: number } {
        if (!this.camLooked) {
            this.camLooked = true;
            try {
                this.camComp = this.cameraObject ? this.cameraObject.getComponent("Component.Camera") as Camera : null;
            } catch (e) {
                this.camComp = null;
            }
        }
        let fov = 36.6 * Math.PI / 180;
        let aspect = 1.0;
        if (this.camComp) {
            try {
                if (this.camComp.fov > 0.05) fov = this.camComp.fov;
                if (this.camComp.aspect > 0.1) aspect = this.camComp.aspect;
            } catch (e) {
                // keep the defaults
            }
        }
        const v = Math.tan(fov / 2);
        return { v: v, h: v * aspect };
    }

    /** Distance and raise (cm) that keep the whole card inside the view. */
    private fitCard(raised: boolean): { dist: number; raise: number } {
        const tans = this.halfViewTans();
        const tv = tans.v * (raised ? CARD_RAISED_FILL : CARD_VIEW_FILL);
        const th = tans.h * CARD_VIEW_FILL;
        let dist = CARD_AHEAD_CM;
        dist = Math.max(dist, CARD_HALF_H_CM / Math.max(0.01, tv));
        dist = Math.max(dist, CARD_HALF_W_CM / Math.max(0.01, th));
        dist = Math.min(dist, CARD_MAX_AHEAD_CM);
        if (!raised) return { dist: dist, raise: 0 };
        // Card top just under the top of the view; never lower than the original lift.
        const raiseTan = Math.max(CARD_RAISE_CM / CARD_AHEAD_CM, tans.v * CARD_RAISED_TOP - CARD_HALF_H_CM / dist);
        return { dist: dist, raise: raiseTan * dist };
    }

    private updateCard(head: { pos: vec3; fwd: vec3; up: vec3 }, dt: number): void {
        if (!this.cardRoot || this.cardMode === "hidden") return;
        const fit = this.fitCard(this.cardMode === "raised");
        this._cardDistance = fit.dist;
        let target = head.pos.add(head.fwd.uniformScale(fit.dist));
        if (fit.raise > 0) target = target.add(head.up.uniformScale(fit.raise));
        const t = this.cardRoot.getTransform();
        t.setWorldScale(new vec3(CARD_SCALE_HEAD, CARD_SCALE_HEAD, CARD_SCALE_HEAD));
        const pos = !this.cardPlaced || this.testRay ? target
            : vec3.lerp(t.getWorldPosition(), target, 1 - Math.exp(-dt * CARD_FOLLOW_RATE));
        this.cardPlaced = true;
        t.setWorldPosition(pos);
        // Face the wearer (card +Z toward the eyes).
        const toEye = head.pos.sub(pos);
        if (toEye.length > 1e-3) t.setWorldRotation(quat.lookAt(toEye.normalize(), vec3.up()));
    }

    // ---------------- Builders ----------------
    private ensureSession(): void {
        if (this.editorSurface || this.session || this.wqTried) return;
        this.wqTried = true;
        try {
            const wq = require("LensStudio:WorldQueryModule") as WorldQueryModule;
            const options = HitTestSessionOptions.create();
            options.filter = true;
            this.session = wq.createHitTestSessionWithOptions(options);
            this.session.start();
        } catch (e) {
            this.session = null;
            print("[SteadyTrace] placer: World Query unavailable (" + e + ") — the paper will be placed in front of you");
        }
    }

    private ensureGhost(): void {
        if (this.ghost) return;
        const g = global.scene.createSceneObject("PaperGhost");
        g.setParent(this.getSceneObject());
        const rmv = g.createComponent("Component.RenderMeshVisual") as RenderMeshVisual;
        if (this.outlineMaterial) {
            this.ghostMat = this.outlineMaterial.clone();
            this.ghostMat.mainPass.baseColor = SEARCH_COLOR;
            rmv.mainMaterial = this.ghostMat;
        }
        const mesh = this.outlineMesh();
        if (mesh) rmv.mesh = mesh;
        rmv.setRenderOrder(30);
        g.enabled = false;
        this.ghost = g;
    }

    /** A4 outline (thin border + thicker corner brackets + a small centre cross), flat in local XZ. */
    private outlineMesh(): RenderMesh | null {
        const hw = PAPER_WIDTH_CM / 2;
        const hh = PAPER_HEIGHT_CM / 2;
        const verts: number[] = [];
        const idx: number[] = [];
        const rect = (x0: number, z0: number, x1: number, z1: number) => {
            const b = verts.length / 8;
            verts.push(x0, 0, z0, 0, 1, 0, 0, 0);
            verts.push(x1, 0, z0, 0, 1, 0, 1, 0);
            verts.push(x0, 0, z1, 0, 1, 0, 0, 1);
            verts.push(x1, 0, z1, 0, 1, 0, 1, 1);
            idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        };
        const o = OUTLINE_CM / 2;
        rect(-hw, -hh - o, hw, -hh + o); // far edge
        rect(-hw, hh - o, hw, hh + o); // near edge
        rect(-hw - o, -hh, -hw + o, hh); // left
        rect(hw - o, -hh, hw + o, hh); // right
        const c = CORNER_CM;
        const w = CORNER_W_CM;
        const corners: [number, number][] = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
        for (const [sx, sz] of corners) {
            const x = sx * hw;
            const z = sz * hh;
            rect(Math.min(x, x - sx * c), z - w / 2, Math.max(x, x - sx * c), z + w / 2);
            rect(x - w / 2, Math.min(z, z - sz * c), x + w / 2, Math.max(z, z - sz * c));
        }
        rect(-1.2, -0.12, 1.2, 0.12); // centre cross
        rect(-0.12, -1.2, 0.12, 1.2);

        const b = new MeshBuilder([
            { name: "position", components: 3 },
            { name: "normal", components: 3, normalized: true },
            { name: "texture0", components: 2 },
        ]);
        b.topology = MeshTopology.Triangles;
        b.indexType = MeshIndexType.UInt16;
        b.appendVerticesInterleaved(verts);
        b.appendIndices(idx);
        if (!b.isValid()) return null;
        b.updateMesh();
        return b.getMesh();
    }
}
