/**
 * SteadyTraceGuideRenderer — draws the tracing guide flat on the A4 sheet.
 *
 * Owns: runtime ribbon meshes (one per part), the traveling start dot, the mandala quad,
 * and every fade / dot-travel animation (driven by one UpdateEvent).
 * Lives on GuideRoot (local XZ plane = paper plane, y = 0). Called only by Main.
 * Must not: call into other ScriptComponents. The dot never blinks: only its position animates.
 * When a part appears the dot shows the path introPlays times (introGapSec apart), then again every
 * reminderSec while the patient stays on that part; Show me plays it once and restarts that clock.
 * Size: >400 lines because ribbon/disc/quad mesh building and the fade + dot-travel animator
 * share per-part state; splitting would leak that state across files.
 */
import { Assignment, DotState, GuideTarget, GuideWidth, PartState } from "./SteadyTraceTypes";
import { DEFAULT_WIDTH_CM, DOT_LIFT_CM, MANDALA_SIZE_CM, clamp, paperToLocal } from "./SteadyTraceSceneContracts";

interface FadeTrack {
    alpha: number;
    from: number;
    to: number;
    t: number;
    dur: number;
    colFrom: vec3;
    colTo: vec3;
    col: vec3;
}

interface RibbonPart {
    obj: SceneObject;
    rmv: RenderMeshVisual;
    mat: Material | null;
    /** All strokes concatenated (the dot's path; it jumps, never slides, between strokes). */
    points: vec3[];
    /** The part's separate strokes; a single-stroke part has one. Strokes are never joined. */
    strokes: vec3[][];
    state: PartState;
    fade: FadeTrack;
    /** Number labels of this part's target dots (their discs share `mat`, so only text needs colouring). */
    labels: Text[];
}

/** Target dot radius (cm) — larger than the widest line so it reads as a bead on the path. */
const TARGET_RADIUS_CM = 0.55;
/** Number label: offset outward from the dot (cm), lift above the paper, text size. */
const TARGET_LABEL_OFFSET_CM = 1.5;
const TARGET_LIFT_CM = 0.03;
const TARGET_LABEL_SIZE = 56;

/**
 * Start-dot look: one colour family. A white core (brighter than the cyan line, so it reads as a
 * point of light travelling on it) inside a cyan halo ring that reaches past the line onto the paper
 * and marks the start point at rest. While travelling, a short white tail of shrinking, fading beads
 * shows the direction. Nothing ever blinks (brief): only positions animate.
 */
const DOT_Y_CM = 0.06;              // above the line (0) and the numbered targets (0.03)
const TRAIL_Y_CM = 0.045;
const HALO_INNER = 1.35;             // × dot radius (a thin paper-coloured gap between core and ring)
const HALO_OUTER = 1.75;
const HALO_ALPHA = 0.9;
const TRAIL_BEADS = 7;
const TRAIL_ALPHA = 0.7;
const DOT_RENDER_ORDER = 20;

function newTrack(col: vec3): FadeTrack {
    return { alpha: 0, from: 0, to: 0, t: 0, dur: 0, colFrom: col, colTo: col, col: col };
}

function smooth(x: number): number {
    const c = clamp(x, 0, 1);
    return c * c * (3 - 2 * c);
}

@component
export class SteadyTraceGuideRenderer extends BaseScriptComponent {
    @input lineMaterial: Material;
    @input dotMaterial: Material;
    @input mandalaMaterial: Material;
    @input @allowUndefined mandalaTexture: Texture;
    @input @widget(new ColorWidget()) activeColor: vec4 = new vec4(0.0, 0.941, 1.0, 1.0); // #00F0FF unlit cyan
    @input @widget(new ColorWidget()) doneColor: vec4 = new vec4(0.604, 0.639, 0.678, 0.45);
    @input @widget(new ColorWidget()) dotColor: vec4 = new vec4(1.0, 1.0, 1.0, 1.0); // white core (+ its tail)
    @input @widget(new ColorWidget()) haloColor: vec4 = new vec4(0.0, 0.941, 1.0, 1.0); // #00F0FF cyan ring
    @input widthsCm: vec3 = new vec3(0.6, 0.35, 0.18);
    @input fadeSeconds: number = 1.0;
    @input dimSeconds: number = 0.4;
    @input fadeOutSeconds: number = 0.6;
    @input dotSpeedCmPerSec: number = 8.0;
    @input dotMinTravelSec: number = 1.5;
    @input dotMaxTravelSec: number = 5.0;
    /** Times the dot shows the path when a part first appears (the first + automatic repeats). */
    @input introPlays: number = 2;
    /** Pause between those intro plays (s) — long enough to look back at the start point. */
    @input introGapSec: number = 3.0;
    /**
     * Gentle reminder: if the patient is still on the same part this long after the last demo
     * ended, the dot shows the path again (and keeps doing so at this interval). 0 = off.
     * 45 s: stroke survivors often need 30–60 s for one part, so a shorter interval would
     * interrupt someone mid-stroke, while a longer one leaves someone who is stuck waiting.
     */
    @input reminderSec: number = 45.0;

    private parts: RibbonPart[] = [];
    private dotObj: SceneObject | null = null;
    private dotRmv: RenderMeshVisual | null = null;
    private quadObj: SceneObject | null = null;
    private quadMat: Material | null = null;
    private quadFade: FadeTrack = newTrack(new vec3(1, 1, 1));
    private imageMode: boolean = false;
    private width: GuideWidth = "medium";
    private opacity: number = 1.0;
    private visible: boolean = false;
    private fadingOut: boolean = false;
    private fadeOutLeft: number = 0;
    private activeIndex: number = -1;
    private dot: DotState = "hidden";
    private travelCount: number = 0;
    private dotDelay: number = -1;
    private travelT: number = 0;
    private travelDur: number = 0;
    private travelPts: vec3[] = [];
    private travelCum: number[] = [];
    private haloObj: SceneObject | null = null;
    private haloRmv: RenderMeshVisual | null = null;
    private trail: { obj: SceneObject; mat: Material | null }[] = [];
    /** Automatic plays still owed for the current part's intro (after the one in progress). */
    private introLeft: number = 0;
    /** true from a part appearing until its last intro play ends. */
    private introActive: boolean = false;
    /** Countdown to the next automatic play (intro gap or reminder); < 0 = none pending. */
    private autoWait: number = -1;
    private reminders: number = 0;
    private warned: { [k: string]: boolean } = {};

    onAwake(): void {
        this.createEvent("UpdateEvent").bind(() => this.onUpdate());
    }

    // ---------------- Read-only getters ----------------
    get dotState(): DotState { return this.dot; }
    get dotTravelCount(): number { return this.travelCount; }
    get lineWidthCm(): number { return this.widthToCm(this.width); }
    get currentWidth(): GuideWidth { return this.width; }
    get guideOpacity(): number { return this.opacity; }
    get guideVisible(): boolean { return this.visible; }
    get mandalaVisible(): boolean {
        return this.imageMode && this.visible && !this.fadingOut && this.quadFade.to > 0;
    }
    get renderedPartCount(): number { return this.parts.length; }
    partAlpha(i: number): number {
        return i >= 0 && i < this.parts.length ? this.parts[i].fade.alpha : 0;
    }
    get dotWorldPosition(): vec3 {
        return this.dotObj ? this.dotObj.getTransform().getWorldPosition() : vec3.zero();
    }
    /** true while a newly shown part is still in its automatic intro plays (incl. the gap). */
    get introReplayActive(): boolean { return this.introActive; }
    /** Seconds until the next automatic play, or -1 if none is pending. */
    get autoReplayIn(): number { return this.autoWait; }
    /** Reminder plays fired since the Lens started. */
    get reminderCount(): number { return this.reminders; }
    /** Number of tail beads currently visible (only while the dot travels). */
    get visibleTrailBeads(): number {
        let n = 0;
        for (let i = 0; i < this.trail.length; i++) if (this.trail[i].obj.enabled) n++;
        return n;
    }

    // ---------------- Public API ----------------
    loadAssignment(a: Assignment, width: GuideWidth, opacity: number): void {
        this.destroyRuntime();
        this.width = width;
        this.opacity = clamp(opacity, 0, 1);
        this.fadingOut = false;
        this.activeIndex = -1;
        this.cancelTravel();
        this.imageMode = a.template_type === "image";
        if (this.imageMode) {
            this.buildQuad();
            this.startFade(this.quadFade, this.opacity, this.safe(this.fadeSeconds), new vec3(1, 1, 1));
            this.dot = "hidden";
        } else {
            const parts = a.parts || [];
            for (let i = 0; i < parts.length; i++) {
                const src = parts[i].strokes && parts[i].strokes.length > 0 ? parts[i].strokes : [parts[i].points || []];
                const strokes: vec3[][] = src.map((s) => s.map((p) => paperToLocal(p.u, p.v)));
                const ribbon = this.buildRibbon(i, strokes);
                this.buildTargets(ribbon, parts[i].targets || []);
                this.parts.push(ribbon);
            }
            this.buildDot();
        }
        this.visible = true;
        print("[SteadyTrace] guide: loaded '" + a.title + "' (" + a.template_type + ", parts=" + this.parts.length
            + ", width=" + width + ", opacity=" + this.opacity.toFixed(2) + ")");
    }

    applyPartStates(states: PartState[], activeIndex: number, animate: boolean): void {
        if (this.imageMode) return;
        this.fadingOut = false;
        this.visible = true;
        let activeWasVisible = false;
        for (let i = 0; i < this.parts.length; i++) {
            const p = this.parts[i];
            const s: PartState = i < states.length ? states[i] : "hidden";
            const wasVisible = p.state !== "hidden" && p.fade.alpha > 0;
            if (s === "hidden") {
                p.fade = newTrack(this.rgb(this.activeColor));
                p.obj.enabled = false;
            } else if (s === "done") {
                p.obj.enabled = true;
                if (p.state !== "done") {
                    this.startFade(p.fade, this.doneTarget(), animate ? this.safe(this.dimSeconds) : 0, this.rgb(this.doneColor));
                } else {
                    p.fade.to = this.doneTarget();
                }
            } else {
                if (i === activeIndex) activeWasVisible = wasVisible && p.state === "active";
                p.obj.enabled = true;
                if (p.state === "hidden") {
                    p.fade = newTrack(this.rgb(this.activeColor));
                }
                this.startFade(p.fade, this.opacity, animate ? this.safe(this.fadeSeconds) : 0, this.rgb(this.activeColor));
            }
            p.state = s;
            this.applyPartColor(p);
        }
        this.activeIndex = activeIndex;
        this.cancelTravel();
        const active = this.activePart();
        if (!active || !this.dotObj) {
            this.hideDot();
            return;
        }
        this.restDot(active);
        this.dotDelay = animate && !activeWasVisible ? this.safe(this.fadeSeconds) : 0;
        // A part just appeared: show its path introPlays times, then remind every reminderSec.
        this.introLeft = Math.max(0, Math.floor(this.introPlays) - 1);
        this.introActive = true;
    }

    /** Show me: one play now. It replaces any pending intro play; the reminder clock restarts after it. */
    playDot(): void {
        if (this.imageMode) return;
        const active = this.activePart();
        if (!active || !this.dotObj) return;
        this.cancelTravel();
        this.introLeft = 0;
        this.introActive = false;
        this.startTravel(active);
    }

    /** Test/tuning hook: change the reminder interval; a pending reminder is rescheduled to it. */
    setReminderSeconds(s: number): void {
        this.reminderSec = Math.max(0, s);
        if (this.autoWait >= 0 && !this.introActive) this.autoWait = this.reminderSec > 0 ? this.reminderSec : -1;
    }

    /** Test hook: drop the remaining intro plays (the reminder clock starts now). */
    skipIntroReplays(): void {
        if (!this.introActive) return;
        this.introLeft = 0;
        this.introActive = false;
        if (this.dot !== "travelling" && this.dotDelay < 0) this.autoWait = this.reminderSec > 0 ? this.reminderSec : -1;
    }

    setWidth(width: GuideWidth): void {
        this.width = width;
        for (let i = 0; i < this.parts.length; i++) {
            const p = this.parts[i];
            const mesh = this.ribbonMesh(p.strokes, this.widthToCm(width));
            if (mesh) p.rmv.mesh = mesh;
        }
        if (this.dotRmv) {
            const m = this.discMesh(this.dotDiameter() / 2);
            if (m) this.dotRmv.mesh = m;
        }
        if (this.haloRmv) {
            const h = this.ringMesh(this.dotDiameter() / 2);
            if (h) this.haloRmv.mesh = h;
        }
    }

    setOpacity(value: number): void {
        this.opacity = clamp(value, 0, 1);
        if (this.fadingOut) return;
        for (let i = 0; i < this.parts.length; i++) {
            const p = this.parts[i];
            if (p.state === "hidden") continue;
            const target = p.state === "done" ? this.doneTarget() : this.opacity;
            this.retarget(p.fade, target);
            this.applyPartColor(p);
        }
        if (this.imageMode && this.quadObj) {
            this.retarget(this.quadFade, this.opacity);
            this.applyColor(this.quadMat, this.quadFade);
        }
    }

    /** Swap the CURRENT image assignment's texture (e.g. a remote image_url). The next load uses the bundled one again. */
    setMandalaTexture(tex: Texture): void {
        if (!tex) return;
        if (this.quadMat) this.quadMat.mainPass.baseTex = tex;
    }

    /** Fade the whole guide out. Pass a negative value to use the fadeOutSeconds @input. */
    fadeOutAll(seconds: number): void {
        const dur = seconds >= 0 ? seconds : Math.max(0, this.fadeOutSeconds);
        this.cancelTravel();
        this.hideDot();
        this.fadingOut = true;
        this.fadeOutLeft = dur;
        for (let i = 0; i < this.parts.length; i++) {
            const f = this.parts[i].fade;
            if (f.alpha > 0 || f.to > 0) this.startFade(f, 0, dur, f.col);
        }
        if (this.quadObj) this.startFade(this.quadFade, 0, dur, this.quadFade.col);
        print("[SteadyTrace] guide: fadeOutAll over " + dur.toFixed(2) + "s");
        if (dur <= 0) this.finishFadeOut();
    }

    clearAll(): void {
        this.cancelTravel();
        this.hideDot();
        for (let i = 0; i < this.parts.length; i++) {
            const p = this.parts[i];
            p.fade = newTrack(p.fade.col);
            p.state = "hidden";
            p.obj.enabled = false;
            this.applyPartColor(p);
        }
        this.quadFade = newTrack(new vec3(1, 1, 1));
        if (this.quadObj) this.quadObj.enabled = false;
        this.fadingOut = false;
        this.visible = false;
    }

    // ---------------- Update loop ----------------
    private onUpdate(): void {
        const dt = getDeltaTime();
        for (let i = 0; i < this.parts.length; i++) {
            const p = this.parts[i];
            if (this.stepFade(p.fade, dt)) this.applyPartColor(p);
        }
        if (this.quadObj && this.stepFade(this.quadFade, dt)) this.applyColor(this.quadMat, this.quadFade);

        if (this.fadingOut) {
            this.fadeOutLeft -= dt;
            if (this.fadeOutLeft <= 0) this.finishFadeOut();
            return;
        }
        if (this.dotDelay >= 0) {
            this.dotDelay -= dt;
            if (this.dotDelay < 0) {
                const active = this.activePart();
                if (active) this.startTravel(active);
            }
        }
        if (this.dot === "travelling" && this.dotObj) {
            this.travelT += dt;
            if (this.travelT >= this.travelDur) {
                const active = this.activePart();
                if (active) this.restDot(active); else this.hideDot();
                this.hideTrail();
                this.schedulePlayAfter();
            } else {
                const total = this.travelCum[this.travelCum.length - 1];
                const d = smooth(this.travelT / this.travelDur) * total;
                this.setDotLocal(this.pointAt(d));
                this.updateTrail(d);
            }
        } else if (this.autoWait >= 0 && this.dot === "resting") {
            this.autoWait -= dt;
            if (this.autoWait < 0) {
                const active = this.activePart();
                if (active) {
                    const kind = this.introActive ? "intro repeat" : "reminder";
                    if (!this.introActive) this.reminders++;
                    print("[SteadyTrace] guide: auto " + kind + " — showing the path again");
                    this.startTravel(active);
                }
            }
        }
    }

    /** After a play ends: queue the next intro play, or (intro done) the next reminder. */
    private schedulePlayAfter(): void {
        if (this.introActive && this.introLeft > 0) {
            this.introLeft--;
            this.autoWait = this.safe(this.introGapSec);
            return;
        }
        this.introActive = false;
        this.autoWait = this.reminderSec > 0 ? this.reminderSec : -1;
    }

    private finishFadeOut(): void {
        this.fadingOut = false;
        for (let i = 0; i < this.parts.length; i++) {
            const p = this.parts[i];
            p.fade = newTrack(p.fade.col);
            p.state = "hidden";
            p.obj.enabled = false;
            this.applyPartColor(p);
        }
        this.quadFade = newTrack(new vec3(1, 1, 1));
        if (this.quadObj) this.quadObj.enabled = false;
        this.visible = false;
    }

    // ---------------- Fades ----------------
    private startFade(f: FadeTrack, to: number, dur: number, colTo: vec3): void {
        f.from = f.alpha;
        f.to = to;
        f.colFrom = f.col;
        f.colTo = colTo;
        f.t = 0;
        f.dur = dur;
        if (dur <= 0) {
            f.alpha = to;
            f.col = colTo;
        }
    }

    private retarget(f: FadeTrack, to: number): void {
        if (f.t < f.dur) f.to = to;
        else { f.alpha = to; f.to = to; f.from = to; }
    }

    /** Returns true when the track changed this frame. */
    private stepFade(f: FadeTrack, dt: number): boolean {
        if (f.dur <= 0 || f.t >= f.dur) return false;
        f.t = Math.min(f.dur, f.t + dt);
        const k = smooth(f.t / f.dur);
        f.alpha = f.from + (f.to - f.from) * k;
        f.col = vec3.lerp(f.colFrom, f.colTo, k);
        return true;
    }

    private applyColor(mat: Material | null, f: FadeTrack): void {
        if (!mat) return;
        mat.mainPass.baseColor = new vec4(f.col.x, f.col.y, f.col.z, f.alpha);
    }

    /** Ribbon + its target discs (shared material) + its number labels, all in the part's fade colour. */
    private applyPartColor(p: RibbonPart): void {
        this.applyColor(p.mat, p.fade);
        if (p.labels.length === 0) return;
        const c = new vec4(p.fade.col.x, p.fade.col.y, p.fade.col.z, p.fade.alpha);
        for (let i = 0; i < p.labels.length; i++) p.labels[i].textFill.color = c;
    }

    // ---------------- Dot travel ----------------
    private startTravel(part: RibbonPart): void {
        this.dotDelay = -1;
        this.autoWait = -1;
        // Distance along the part. The step from one stroke's end to the next stroke's start counts as
        // zero, so the dot jumps there (pen lifted) instead of drawing a line that isn't on the guide.
        this.travelPts = [];
        this.travelCum = [];
        let along = 0;
        for (const stroke of part.strokes) {
            for (let k = 0; k < stroke.length; k++) {
                if (k > 0) along += stroke[k].distance(stroke[k - 1]);
                this.travelPts.push(stroke[k]);
                this.travelCum.push(along);
            }
        }
        if (this.travelPts.length === 0) {
            this.travelPts = [vec3.zero()];
            this.travelCum = [0];
        }
        const total = this.travelCum[this.travelCum.length - 1];
        const speed = this.dotSpeedCmPerSec > 0 ? this.dotSpeedCmPerSec : 8.0;
        const lo = this.dotMinTravelSec > 0 ? this.dotMinTravelSec : 1.5;
        const hi = this.dotMaxTravelSec > lo ? this.dotMaxTravelSec : Math.max(lo, 5.0);
        this.travelDur = clamp(total / speed, lo, hi);
        this.travelT = 0;
        this.travelCount++;
        if (this.dotObj) this.dotObj.enabled = true;
        this.dot = "travelling";
        print("[SteadyTrace] guide: dot travel #" + this.travelCount + " (" + total.toFixed(1) + " cm, "
            + this.travelDur.toFixed(2) + " s)");
    }

    private pointAt(d: number): vec3 {
        const pts = this.travelPts;
        if (pts.length === 0) return vec3.zero();
        for (let i = 1; i < pts.length; i++) {
            if (d <= this.travelCum[i]) {
                const seg = this.travelCum[i] - this.travelCum[i - 1];
                const k = seg > 0 ? (d - this.travelCum[i - 1]) / seg : 0;
                return vec3.lerp(pts[i - 1], pts[i], k);
            }
        }
        return pts[pts.length - 1];
    }

    private restDot(part: RibbonPart): void {
        this.dot = part.points.length > 0 ? "resting" : "hidden";
        if (!this.dotObj) return;
        this.dotObj.enabled = this.dot === "resting";
        if (part.points.length > 0) this.setDotLocal(part.points[0]);
    }

    private hideDot(): void {
        this.dot = "hidden";
        if (this.dotObj) this.dotObj.enabled = false;
    }

    /** Stops the current play and every pending automatic play (intro repeat or reminder). */
    private cancelTravel(): void {
        this.dotDelay = -1;
        this.travelT = 0;
        this.travelDur = 0;
        this.autoWait = -1;
        this.introLeft = 0;
        this.introActive = false;
        this.hideTrail();
        if (this.dot === "travelling") this.dot = "resting";
    }

    private setDotLocal(p: vec3): void {
        if (this.dotObj) this.dotObj.getTransform().setLocalPosition(new vec3(p.x, Math.max(DOT_LIFT_CM, DOT_Y_CM), p.z));
    }

    /** Tail beads at fixed spacing behind the dot along the path, shrinking and fading. */
    private updateTrail(d: number): void {
        const spacing = Math.max(0.35, this.dotDiameter() * 0.55);
        for (let k = 0; k < this.trail.length; k++) {
            const b = this.trail[k];
            const dk = d - (k + 1) * spacing;
            if (dk <= 0) {
                b.obj.enabled = false;
                continue;
            }
            const p = this.pointAt(dk);
            const f = 1 - (k + 1) / (this.trail.length + 1);
            const t = b.obj.getTransform();
            t.setLocalPosition(new vec3(p.x, TRAIL_Y_CM, p.z));
            t.setLocalScale(new vec3(0.35 + 0.55 * f, 1, 0.35 + 0.55 * f));
            if (b.mat) b.mat.mainPass.baseColor = new vec4(this.dotColor.x, this.dotColor.y, this.dotColor.z, TRAIL_ALPHA * f);
            b.obj.enabled = true;
        }
    }

    private hideTrail(): void {
        for (let i = 0; i < this.trail.length; i++) this.trail[i].obj.enabled = false;
    }

    // ---------------- Builders ----------------
    private destroyRuntime(): void {
        for (let i = 0; i < this.parts.length; i++) this.parts[i].obj.destroy();
        this.parts = [];
        if (this.dotObj) this.dotObj.destroy(); // the halo is its child
        this.dotObj = null;
        this.dotRmv = null;
        this.haloObj = null;
        this.haloRmv = null;
        for (let i = 0; i < this.trail.length; i++) this.trail[i].obj.destroy();
        this.trail = [];
        if (this.quadObj) this.quadObj.destroy();
        this.quadObj = null;
        this.quadMat = null;
        this.quadFade = newTrack(new vec3(1, 1, 1));
        this.dot = "hidden";
    }

    private makeChild(name: string): { obj: SceneObject; rmv: RenderMeshVisual } {
        const obj = global.scene.createSceneObject(name);
        obj.setParent(this.getSceneObject());
        obj.getTransform().setLocalPosition(vec3.zero());
        const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual;
        return { obj, rmv };
    }

    private cloneMat(src: Material, label: string): Material | null {
        if (!src) {
            if (!this.warned[label]) {
                this.warned[label] = true;
                print("[SteadyTrace] GuideRenderer: " + label + " not wired");
            }
            return null;
        }
        return src.clone();
    }

    private buildRibbon(i: number, strokes: vec3[][]): RibbonPart {
        const c = this.makeChild("GuideRibbon_" + i);
        const mat = this.cloneMat(this.lineMaterial, "lineMaterial");
        if (mat) c.rmv.mainMaterial = mat;
        const mesh = this.ribbonMesh(strokes, this.widthToCm(this.width));
        if (mesh) c.rmv.mesh = mesh;
        const points: vec3[] = [];
        for (const s of strokes) for (const p of s) points.push(p);
        const part: RibbonPart = { obj: c.obj, rmv: c.rmv, mat, points, strokes, state: "hidden", fade: newTrack(this.rgb(this.activeColor)), labels: [] };
        this.applyPartColor(part);
        c.obj.enabled = false;
        return part;
    }

    /**
     * Numbered target dots for one part: a disc on the path (sharing the ribbon's material, so it fades,
     * dims to grey and hides with the part) plus a flat number label just outside it (away from the
     * paper's centre line, so start labels sit left of the path and end labels right of it).
     */
    private buildTargets(part: RibbonPart, targets: GuideTarget[]): void {
        const disc = this.discMesh(TARGET_RADIUS_CM);
        for (let k = 0; k < targets.length; k++) {
            const t = targets[k];
            const p = paperToLocal(t.u, t.v);

            const dotObj = global.scene.createSceneObject("GuideTarget_" + t.label);
            dotObj.setParent(part.obj);
            dotObj.getTransform().setLocalPosition(new vec3(p.x, TARGET_LIFT_CM, p.z));
            const rmv = dotObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual;
            if (disc) rmv.mesh = disc;
            if (part.mat) rmv.mainMaterial = part.mat;

            const side = p.x <= 0 ? -1 : 1;
            const labelObj = global.scene.createSceneObject("GuideTargetLabel_" + t.label);
            labelObj.setParent(part.obj);
            const lt = labelObj.getTransform();
            lt.setLocalPosition(new vec3(p.x + side * TARGET_LABEL_OFFSET_CM, TARGET_LIFT_CM + 0.02, p.z));
            // Text faces +Z; lay it flat facing up, reading upright for the seated user (top toward the far edge).
            lt.setLocalRotation(quat.fromEulerAngles(-Math.PI / 2, 0, 0));
            const text = labelObj.createComponent("Component.Text") as Text;
            text.text = t.label;
            text.size = TARGET_LABEL_SIZE;
            text.depthTest = true;
            text.horizontalAlignment = HorizontalAlignment.Center;
            text.verticalAlignment = VerticalAlignment.Center;
            text.horizontalOverflow = HorizontalOverflow.Overflow;
            text.verticalOverflow = VerticalOverflow.Overflow;
            text.layoutRect = Rect.create(-1, 1, -1, 1);
            part.labels.push(text);
        }
        this.applyPartColor(part);
    }

    private buildDot(): void {
        const c = this.makeChild("GuideDot");
        const mat = this.cloneMat(this.dotMaterial, "dotMaterial");
        if (mat) {
            c.rmv.mainMaterial = mat;
            mat.mainPass.baseColor = this.dotColor;
        }
        const m = this.discMesh(this.dotDiameter() / 2);
        if (m) c.rmv.mesh = m;
        c.rmv.setRenderOrder(DOT_RENDER_ORDER + 2);
        c.obj.getTransform().setLocalPosition(new vec3(0, Math.max(DOT_LIFT_CM, DOT_Y_CM), 0));
        c.obj.enabled = false;
        this.dotObj = c.obj;
        this.dotRmv = c.rmv;
        this.dot = "hidden";

        // Halo ring around the dot (child: moves and hides with it).
        const halo = global.scene.createSceneObject("GuideDotHalo");
        halo.setParent(c.obj);
        halo.getTransform().setLocalPosition(vec3.zero());
        const hr = halo.createComponent("Component.RenderMeshVisual") as RenderMeshVisual;
        const hm = this.cloneMat(this.dotMaterial, "dotMaterial");
        if (hm) {
            hm.mainPass.baseColor = new vec4(this.haloColor.x, this.haloColor.y, this.haloColor.z, HALO_ALPHA);
            hr.mainMaterial = hm;
        }
        const ring = this.ringMesh(this.dotDiameter() / 2);
        if (ring) hr.mesh = ring;
        hr.setRenderOrder(DOT_RENDER_ORDER + 1);
        this.haloObj = halo;
        this.haloRmv = hr;

        // Travel tail: unit discs scaled per bead (one material each for its own alpha).
        const bead = this.discMesh(this.dotDiameter() / 2);
        for (let k = 0; k < TRAIL_BEADS; k++) {
            const t = this.makeChild("GuideDotTrail_" + k);
            const tm = this.cloneMat(this.dotMaterial, "dotMaterial");
            if (tm) t.rmv.mainMaterial = tm;
            if (bead) t.rmv.mesh = bead;
            t.rmv.setRenderOrder(DOT_RENDER_ORDER);
            t.obj.enabled = false;
            this.trail.push({ obj: t.obj, mat: tm });
        }
    }

    /** Thin annulus around a dot of radius r (flat, facing up). */
    private ringMesh(r: number): RenderMesh | null {
        const seg = 32;
        const r0 = r * HALO_INNER;
        const r1 = r * HALO_OUTER;
        const verts: number[] = [];
        const idx: number[] = [];
        for (let i = 0; i <= seg; i++) {
            const a = (i / seg) * Math.PI * 2;
            const c = Math.cos(a), s = Math.sin(a);
            verts.push(c * r0, 0, s * r0, 0, 1, 0, 0, 0);
            verts.push(c * r1, 0, s * r1, 0, 1, 0, 1, 0);
            if (i < seg) {
                const i0 = i * 2, o0 = i * 2 + 1, i1 = i * 2 + 2, o1 = i * 2 + 3;
                // Same winding as appendCap (centre, next, current) so the ring faces up too.
                idx.push(i0, o1, o0, i0, i1, o1);
            }
        }
        return this.finishMesh(verts, idx);
    }

    private buildQuad(): void {
        const c = this.makeChild("GuideMandala");
        const mat = this.cloneMat(this.mandalaMaterial, "mandalaMaterial");
        if (mat) {
            if (this.mandalaTexture) mat.mainPass.baseTex = this.mandalaTexture;
            c.rmv.mainMaterial = mat;
        }
        const h = MANDALA_SIZE_CM / 2;
        // far-left, far-right, near-left, near-right (far = -z); image top at the far edge.
        const verts = [
            -h, 0, -h, 0, 1, 0, 0, 1,
            h, 0, -h, 0, 1, 0, 1, 1,
            -h, 0, h, 0, 1, 0, 0, 0,
            h, 0, h, 0, 1, 0, 1, 0,
        ];
        const m = this.finishMesh(verts, [2, 3, 1, 2, 1, 0]);
        if (m) c.rmv.mesh = m;
        this.quadObj = c.obj;
        this.quadMat = mat;
        this.quadFade = newTrack(new vec3(1, 1, 1));
        this.applyColor(mat, this.quadFade);
    }

    /** One mesh for a part: each stroke is its own capped ribbon, never joined to the next. */
    private ribbonMesh(strokes: vec3[][], widthCm: number): RenderMesh | null {
        const verts: number[] = [];
        const idx: number[] = [];
        for (const pts of strokes) {
            if (pts.length >= 2) this.appendRibbon(verts, idx, pts, widthCm / 2);
        }
        return idx.length > 0 ? this.finishMesh(verts, idx) : null;
    }

    private appendRibbon(verts: number[], idx: number[], pts: vec3[], hw: number): void {
        const base = verts.length / 8;
        const n = pts.length;
        const dirs: vec3[] = [];
        for (let i = 0; i < n - 1; i++) {
            const d = pts[i + 1].sub(pts[i]);
            dirs.push(d.length > 1e-5 ? d.normalize() : (i > 0 ? dirs[i - 1] : new vec3(1, 0, 0)));
        }
        let along = 0;
        for (let i = 0; i < n; i++) {
            const dIn = dirs[Math.max(0, i - 1)];
            const dOut = dirs[Math.min(n - 2, i)];
            let avg = dIn.add(dOut);
            avg = avg.length > 1e-5 ? avg.normalize() : dOut;
            const perp = new vec3(-avg.z, 0, avg.x);
            const segPerp = new vec3(-dOut.z, 0, dOut.x);
            const miter = Math.min(2.0, 1 / Math.max(0.5, Math.abs(perp.dot(segPerp))));
            const off = perp.uniformScale(hw * miter);
            if (i > 0) along += pts[i].distance(pts[i - 1]);
            const l = pts[i].add(off);
            const r = pts[i].sub(off);
            verts.push(l.x, 0, l.z, 0, 1, 0, along, 0);
            verts.push(r.x, 0, r.z, 0, 1, 0, along, 1);
            if (i < n - 1) {
                const L0 = base + i * 2, R0 = L0 + 1, L1 = L0 + 2, R1 = L0 + 3;
                idx.push(L0, L1, R0, R0, L1, R1);
            }
        }
        // Round-ish caps: small discs at both ends.
        this.appendCap(verts, idx, pts[0], hw);
        this.appendCap(verts, idx, pts[n - 1], hw);
    }

    private appendCap(verts: number[], idx: number[], c: vec3, r: number): void {
        const seg = 12;
        const base = verts.length / 8;
        verts.push(c.x, 0, c.z, 0, 1, 0, 0, 0.5);
        for (let i = 0; i <= seg; i++) {
            const a = (i / seg) * Math.PI * 2;
            verts.push(c.x + Math.cos(a) * r, 0, c.z + Math.sin(a) * r, 0, 1, 0, 0, 0.5);
        }
        for (let i = 0; i < seg; i++) idx.push(base, base + 2 + i, base + 1 + i);
    }

    private discMesh(r: number): RenderMesh | null {
        const verts: number[] = [];
        const idx: number[] = [];
        this.appendCap(verts, idx, vec3.zero(), r);
        return this.finishMesh(verts, idx);
    }

    private finishMesh(verts: number[], idx: number[]): RenderMesh | null {
        const b = new MeshBuilder([
            { name: "position", components: 3 },
            { name: "normal", components: 3, normalized: true },
            { name: "texture0", components: 2 },
        ]);
        b.topology = MeshTopology.Triangles;
        b.indexType = MeshIndexType.UInt16;
        b.appendVerticesInterleaved(verts);
        b.appendIndices(idx);
        if (!b.isValid()) {
            print("[SteadyTrace] GuideRenderer: invalid mesh skipped");
            return null;
        }
        b.updateMesh();
        return b.getMesh();
    }

    // ---------------- Small helpers ----------------
    private activePart(): RibbonPart | null {
        const i = this.activeIndex;
        if (i < 0 || i >= this.parts.length) return null;
        return this.parts[i].state === "active" ? this.parts[i] : null;
    }

    private widthToCm(w: GuideWidth): number {
        const v = w === "wide" ? this.widthsCm.x : w === "fine" ? this.widthsCm.z : this.widthsCm.y;
        return v > 0 ? v : (DEFAULT_WIDTH_CM[w] || 0.35);
    }

    private dotDiameter(): number {
        // Clearly wider than the line so the white core isn't lost inside it on Fine.
        return Math.max(0.9, 1.8 * this.widthToCm(this.width));
    }

    private doneTarget(): number {
        return this.doneColor.w * this.opacity;
    }

    private rgb(c: vec4): vec3 {
        return new vec3(c.x, c.y, c.z);
    }

    private safe(s: number): number {
        return s > 0 ? s : 0;
    }
}
