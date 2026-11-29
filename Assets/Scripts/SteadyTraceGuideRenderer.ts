/**
 * SteadyTraceGuideRenderer — draws the tracing guide flat on the A4 sheet.
 *
 * Owns: runtime ribbon meshes (one per part), the traveling start dot, the mandala quad,
 * and every fade / dot-travel animation (driven by one UpdateEvent).
 * Lives on GuideRoot (local XZ plane = paper plane, y = 0). Called only by Main.
 * Must not: call into other ScriptComponents. The dot never blinks: only its position animates.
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
    points: vec3[];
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
    @input @widget(new ColorWidget()) dotColor: vec4 = new vec4(0.0, 0.941, 1.0, 1.0); // #00F0FF unlit cyan
    @input widthsCm: vec3 = new vec3(0.6, 0.35, 0.18);
    @input fadeSeconds: number = 1.0;
    @input dimSeconds: number = 0.4;
    @input fadeOutSeconds: number = 0.6;
    @input dotSpeedCmPerSec: number = 8.0;
    @input dotMinTravelSec: number = 1.5;
    @input dotMaxTravelSec: number = 5.0;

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
                const pts: vec3[] = (parts[i].points || []).map((p) => paperToLocal(p.u, p.v));
                const ribbon = this.buildRibbon(i, pts);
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
    }

    playDot(): void {
        if (this.imageMode) return;
        const active = this.activePart();
        if (!active || !this.dotObj) return;
        this.cancelTravel();
        this.startTravel(active);
    }

    setWidth(width: GuideWidth): void {
        this.width = width;
        for (let i = 0; i < this.parts.length; i++) {
            const p = this.parts[i];
            const mesh = this.ribbonMesh(p.points, this.widthToCm(width));
            if (mesh) p.rmv.mesh = mesh;
        }
        if (this.dotRmv) {
            const m = this.discMesh(this.dotDiameter() / 2);
            if (m) this.dotRmv.mesh = m;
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

    setMandalaTexture(tex: Texture): void {
        if (!tex) return;
        this.mandalaTexture = tex;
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
            } else {
                const total = this.travelCum[this.travelCum.length - 1];
                this.setDotLocal(this.pointAt(smooth(this.travelT / this.travelDur) * total));
            }
        }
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
        this.travelPts = part.points;
        this.travelCum = [0];
        for (let i = 1; i < part.points.length; i++) {
            this.travelCum.push(this.travelCum[i - 1] + part.points[i].distance(part.points[i - 1]));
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

    private cancelTravel(): void {
        this.dotDelay = -1;
        this.travelT = 0;
        this.travelDur = 0;
        if (this.dot === "travelling") this.dot = "resting";
    }

    private setDotLocal(p: vec3): void {
        if (this.dotObj) this.dotObj.getTransform().setLocalPosition(new vec3(p.x, DOT_LIFT_CM, p.z));
    }

    // ---------------- Builders ----------------
    private destroyRuntime(): void {
        for (let i = 0; i < this.parts.length; i++) this.parts[i].obj.destroy();
        this.parts = [];
        if (this.dotObj) this.dotObj.destroy();
        this.dotObj = null;
        this.dotRmv = null;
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

    private buildRibbon(i: number, pts: vec3[]): RibbonPart {
        const c = this.makeChild("GuideRibbon_" + i);
        const mat = this.cloneMat(this.lineMaterial, "lineMaterial");
        if (mat) c.rmv.mainMaterial = mat;
        const mesh = this.ribbonMesh(pts, this.widthToCm(this.width));
        if (mesh) c.rmv.mesh = mesh;
        const part: RibbonPart = { obj: c.obj, rmv: c.rmv, mat, points: pts, state: "hidden", fade: newTrack(this.rgb(this.activeColor)), labels: [] };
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
        c.obj.getTransform().setLocalPosition(new vec3(0, DOT_LIFT_CM, 0));
        c.obj.enabled = false;
        this.dotObj = c.obj;
        this.dotRmv = c.rmv;
        this.dot = "hidden";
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

    private ribbonMesh(pts: vec3[], widthCm: number): RenderMesh | null {
        if (pts.length < 2) return null;
        const hw = widthCm / 2;
        const n = pts.length;
        const dirs: vec3[] = [];
        for (let i = 0; i < n - 1; i++) {
            const d = pts[i + 1].sub(pts[i]);
            dirs.push(d.length > 1e-5 ? d.normalize() : (i > 0 ? dirs[i - 1] : new vec3(1, 0, 0)));
        }
        const verts: number[] = [];
        const idx: number[] = [];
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
                const L0 = i * 2, R0 = i * 2 + 1, L1 = i * 2 + 2, R1 = i * 2 + 3;
                idx.push(L0, L1, R0, R0, L1, R1);
            }
        }
        // Round-ish caps: small discs at both ends.
        this.appendCap(verts, idx, pts[0], hw);
        this.appendCap(verts, idx, pts[n - 1], hw);
        return this.finishMesh(verts, idx);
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
        return Math.max(0.8, 1.6 * this.widthToCm(this.width));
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
