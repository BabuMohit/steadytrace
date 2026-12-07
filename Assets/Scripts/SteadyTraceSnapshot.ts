/**
 * SteadyTraceSnapshot — a small JPEG of the patient's drawing, taken when an assignment is finished, so the
 * clinician can see it in the portal (session_logs.snapshot_url).
 *
 *  - On SPECS: one frame from the real color camera (CameraModule), i.e. the inked A4 paper on the desk.
 *  - In Lens Studio Preview: a small offscreen top-down orthographic camera parented to the paper frame
 *    (GuideRoot) renders the sheet, the demo-pen ink and the guide into a render target.
 *
 * capture() never rejects and never throws, so finishing an assignment is never blocked by it. The result is
 * a "data:image/jpeg;base64,..." string kept under maxDataUrlChars (JPEG quality is lowered once if the first
 * encode is too big).
 *
 * Vector fallback: whenever the camera / render-target picture can't be had (no CameraModule, unreadable
 * texture, too big, timeout), a clean A4 SVG is drawn instead - off-white paper, the assignment's guide lines
 * in faint cyan and the demo-pen ink in dark charcoal - as "data:image/svg+xml;base64,...". The strokes are
 * copied when capture() is called, so ink cleared for the next assignment can't empty it. Only if even that
 * fails is the result null.
 *
 * onAwake builds nothing; the offscreen camera is made on the first Preview capture.
 */
import { PAPER_HEIGHT_CM, PAPER_WIDTH_CM } from "./SteadyTraceSceneContracts";

const DATA_URL_PREFIX = "data:image/jpeg;base64,";
const SVG_URL_PREFIX = "data:image/svg+xml;base64,";
/** SVG page: A4 in millimetres, so 1 user unit = 1 mm on the real sheet. */
const SVG_W_MM = 210;
const SVG_H_MM = 297;
const SVG_PAPER = "#E6E2DA";
const SVG_GUIDE = "#00F0FF";
const SVG_GUIDE_OPACITY = 0.35;
const SVG_INK = "#1E222A";
const SVG_GUIDE_WIDTH_MM = 2.2;
const SVG_INK_WIDTH_MM = 1.4;
/** Points closer than this to the previous kept one are dropped (keeps the SVG small). */
const SVG_MIN_STEP_MM = 0.8;

/** A polyline on the paper in 0..1 paper coordinates (u across, v down from the far edge). */
export type PaperStroke = { u: number; v: number }[];
/** Paper border included around the sheet in the Preview render (cm on each side). */
const MARGIN_CM = 0.6;
/** Preview camera height above the paper frame, and how far below it still sees (cm). */
const CAM_HEIGHT_CM = 3.0;
const CAM_SEE_BELOW_CM = 1.0;
/** Frames the Preview camera renders before the target is read (the first can be empty). */
const RENDER_FRAMES = 2;
/** Background around the paper in the Preview render (dark, like the table mat). */
const CLEAR_COLOR = new vec4(0.16, 0.17, 0.19, 1);

@component
export class SteadyTraceSnapshot extends BaseScriptComponent {
    @input
    @hint("GuideRoot — the paper's coordinate frame (sheet centre, x = width, z = height toward the writer)")
    paperFrame: SceneObject;

    @input
    @allowUndefined
    @hint("Camera Module (SPECS). Optional: resolved with require() when not wired")
    cameraModule: CameraModule;

    @input
    @hint("Give up after this long and send no picture (s)")
    timeoutSec: number = 8;

    @input
    @hint("Preview render width in pixels (height follows the A4 aspect)")
    previewWidthPx: number = 320;

    @input
    @hint("SPECS camera frame: smaller side in pixels")
    deviceImageSmallerDimension: number = 480;

    @input
    @hint("Largest data URL sent (characters); ~70k chars is ~50 KB of JPEG")
    maxDataUrlChars: number = 70000;

    @input
    enabledCapture: boolean = true;

    @input
    @allowUndefined
    @hint("Demo pen (Preview): its ink strokes go into the vector fallback picture")
    demoPen: ScriptComponent;

    @input
    @hint("Skip the camera / render target and always send the vector SVG (testing)")
    forceVector: boolean = false;

    /** Test hook (LEAF): the camera / render-target capture reports failure, so the fallback path runs. */
    testFailCapture = false;

    private isEditor = true;
    private previewCam: Camera | null = null;
    private previewTarget: Texture | null = null;
    private busy = false;
    private _captures = 0;
    private _last: string | null = null;
    private _lastStatus = "idle";
    private _lastMs = 0;
    private _lastVectorInk = 0;
    private _lastVectorGuide = 0;

    onAwake(): void {
        try {
            this.isEditor = global.deviceInfoSystem.isEditor();
        } catch (e) {
            this.isEditor = true;
        }
    }

    // ---- read-only state (LEAF / logging)
    get captureCount(): number { return this._captures; }
    get lastSnapshot(): string | null { return this._last; }
    /** "idle" | "ok preview" | "ok device" | "timeout" | "failed: ..." | "skipped: ..." */
    get lastStatus(): string { return this._lastStatus; }
    get lastCaptureMs(): number { return this._lastMs; }
    get isBusy(): boolean { return this.busy; }
    /** Ink / guide strokes drawn into the last vector picture. */
    get lastVectorInkStrokes(): number { return this._lastVectorInk; }
    get lastVectorGuideStrokes(): number { return this._lastVectorGuide; }

    /**
     * Capture the paper now. `guide` = the assignment's guide strokes (for the vector fallback).
     * Resolves a JPEG or SVG data URL, or null — never rejects.
     */
    capture(guide?: PaperStroke[]): Promise<string | null> {
        const started = getTime();
        this._captures++;
        if (!this.enabledCapture) return this.finish(null, "skipped: disabled", started);
        // Copy the strokes now: the ink is cleared when the next assignment starts.
        const guideCopy = (guide || []).map((st) => (st || []).map((p) => ({ u: p.u, v: p.v })));
        const inkCopy = this.penStrokes();
        const vector = (why: string): { url: string | null; status: string } => {
            const url = this.vectorSnapshot(guideCopy, inkCopy);
            return url ? { url: url, status: "ok vector (" + why + ")" } : { url: null, status: why };
        };
        if (this.forceVector || this.busy) {
            const v = vector(this.forceVector ? "forced" : "busy");
            return this.finish(v.url, v.status, started);
        }
        this.busy = true;
        return new Promise<string | null>((resolve) => {
            let done = false;
            const settle = (url: string | null, status: string) => {
                if (done) return;
                done = true;
                this.busy = false;
                if (this.previewCam && !isNull(this.previewCam)) this.previewCam.enabled = false;
                if (!url) {
                    const v = vector(status);
                    url = v.url;
                    status = v.status;
                }
                this.finish(url, status, started).then(resolve);
            };
            try {
                const timer = this.createEvent("DelayedCallbackEvent");
                timer.bind(() => settle(null, "timeout"));
                timer.reset(Math.max(0.5, this.timeoutSec || 8));
                const work = this.testFailCapture
                    ? Promise.resolve({ url: null as string | null, status: "failed: simulated" })
                    : this.isEditor ? this.capturePreview() : this.captureDevice();
                work.then(
                    (r) => settle(r.url, r.status),
                    (e) => settle(null, "failed: " + e),
                );
            } catch (e) {
                settle(null, "failed: " + e);
            }
        });
    }

    private finish(url: string | null, status: string, started: number): Promise<string | null> {
        this._last = url;
        this._lastStatus = status;
        this._lastMs = Math.round((getTime() - started) * 1000);
        print("[SteadyTrace] snapshot: " + status + (url ? " (" + url.length + " chars)" : " -> null")
            + " in " + this._lastMs + " ms");
        return Promise.resolve(url);
    }

    // ---------------- Preview: offscreen top-down camera ----------------

    private async capturePreview(): Promise<{ url: string | null; status: string }> {
        if (!this.paperFrame) return { url: null, status: "skipped: paperFrame not wired" };
        if (!this.buildPreviewCamera()) return { url: null, status: "failed: no render target" };
        this.previewCam!.enabled = true;
        await this.frames(RENDER_FRAMES);
        // Freeze the render into a CPU copy right away: later frames (the ink clearing for the next
        // assignment) can't change it, and the encode no longer waits on the preview's render loop.
        let tex: Texture = this.previewTarget!;
        try {
            tex = ProceduralTextureProvider.createFromTexture(this.previewTarget!);
        } catch (e) {
            print("[SteadyTrace] snapshot: copy failed, encoding the render target directly (" + e + ")");
        }
        this.previewCam!.enabled = false;
        const url = await this.encode(tex);
        return { url: url, status: url ? "ok preview" : "failed: preview texture not readable" };
    }

    private buildPreviewCamera(): boolean {
        if (this.previewCam && !isNull(this.previewCam) && this.previewTarget) return true;
        try {
            const w = PAPER_WIDTH_CM + 2 * MARGIN_CM;
            const h = PAPER_HEIGHT_CM + 2 * MARGIN_CM;
            const px = Math.max(64, Math.round(this.previewWidthPx || 320));
            const rt = global.scene.createRenderTargetTexture();
            const ctl = rt.control as RenderTargetProvider;
            ctl.useScreenResolution = false;
            ctl.resolution = new vec2(px, Math.round(px * h / w));
            try {
                ctl.clearColorOption = ClearColorOption.CustomColor;
                ctl.clearColor = CLEAR_COLOR;
            } catch (e) {
                // older providers: default clear is fine
            }

            const obj = global.scene.createSceneObject("SnapshotCamera");
            obj.setParent(this.paperFrame);
            obj.layer = this.paperFrame.layer;
            const t = obj.getTransform();
            t.setLocalPosition(new vec3(0, CAM_HEIGHT_CM, 0));
            // Look straight down (-Y) with the image top toward the far edge of the sheet (-Z, v = 0).
            t.setLocalRotation(quat.angleAxis(-Math.PI / 2, vec3.right()));
            t.setLocalScale(vec3.one());
            const cam = obj.createComponent("Component.Camera") as Camera;
            // Keep our own aspect: by default a camera takes the device's aspect and would see ~2x too wide.
            cam.devicePropertyUsage = Camera.DeviceProperty.None;
            cam.type = Camera.Type.Orthographic;
            cam.size = h;
            cam.aspect = w / h;
            cam.near = 0.1;
            cam.far = CAM_HEIGHT_CM + CAM_SEE_BELOW_CM;
            cam.renderLayer = this.paperFrame.layer;
            cam.renderTarget = rt;
            cam.renderOrder = -100;
            cam.enabled = false;
            this.previewCam = cam;
            this.previewTarget = rt;
            return true;
        } catch (e) {
            print("[SteadyTrace] snapshot: preview camera unavailable " + e);
            this.previewCam = null;
            this.previewTarget = null;
            return false;
        }
    }

    // ---------------- SPECS: one color camera frame ----------------

    private captureDevice(): Promise<{ url: string | null; status: string }> {
        return new Promise((resolve) => {
            try {
                let cm: CameraModule | null = this.cameraModule ? this.cameraModule : null;
                if (!cm) cm = require("LensStudio:CameraModule") as CameraModule;
                if (!cm) {
                    resolve({ url: null, status: "skipped: no camera module" });
                    return;
                }
                const req = CameraModule.createCameraRequest();
                req.cameraId = CameraModule.CameraId.Default_Color;
                req.imageSmallerDimension = Math.max(160, Math.round(this.deviceImageSmallerDimension || 480));
                const tex = cm.requestCamera(req);
                const provider = tex.control as CameraTextureProvider;
                let reg: any = null;
                reg = provider.onNewFrame.add(() => {
                    // Read on the next update, not inside the frame callback.
                    try { provider.onNewFrame.remove(reg); } catch (e) { /* ignore */ }
                    this.frames(1).then(() => this.encode(tex)).then((url) => {
                        resolve({ url: url, status: url ? "ok device" : "failed: camera frame not encodable" });
                    });
                });
            } catch (e) {
                resolve({ url: null, status: "failed: camera " + e });
            }
        });
    }

    // ---------------- Vector fallback (SVG) ----------------

    /** The demo pen's ink in paper coordinates (empty on device / when not wired). */
    private penStrokes(): PaperStroke[] {
        try {
            const pen = this.demoPen as any;
            if (!pen || isNull(pen) || typeof pen.inkStrokesUV !== "function") return [];
            return pen.inkStrokesUV() as PaperStroke[];
        } catch (e) {
            return [];
        }
    }

    /** A4 SVG of the sheet as a base64 data URL, or null if it can't be built within maxDataUrlChars. */
    private vectorSnapshot(guide: PaperStroke[], ink: PaperStroke[]): string | null {
        try {
            const g = guide.map((st) => this.svgPath(st)).filter((d) => d.length > 0);
            const k = ink.map((st) => this.svgPath(st)).filter((d) => d.length > 0);
            const group = (attrs: string, paths: string[]) => paths.length === 0 ? ""
                : "<g fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\" " + attrs + ">"
                    + paths.map((d) => "<path d=\"" + d + "\"/>").join("") + "</g>";
            const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + SVG_W_MM + "mm\" height=\""
                + SVG_H_MM + "mm\" viewBox=\"0 0 " + SVG_W_MM + " " + SVG_H_MM + "\">"
                + "<rect width=\"" + SVG_W_MM + "\" height=\"" + SVG_H_MM + "\" fill=\"" + SVG_PAPER + "\"/>"
                + group("stroke=\"" + SVG_GUIDE + "\" stroke-opacity=\"" + SVG_GUIDE_OPACITY
                    + "\" stroke-width=\"" + SVG_GUIDE_WIDTH_MM + "\"", g)
                + group("stroke=\"" + SVG_INK + "\" stroke-width=\"" + SVG_INK_WIDTH_MM + "\"", k)
                + "</svg>";
            const url = SVG_URL_PREFIX + base64Ascii(svg);
            if (url.length > Math.max(4000, this.maxDataUrlChars || 70000)) {
                print("[SteadyTrace] snapshot: vector picture too big (" + url.length + " chars), not sent");
                return null;
            }
            this._lastVectorGuide = g.length;
            this._lastVectorInk = k.length;
            return url;
        } catch (e) {
            print("[SteadyTrace] snapshot: vector picture failed " + e);
            return null;
        }
    }

    /** "M x y L x y ..." in mm, one decimal, near-duplicate points dropped. Empty for < 2 points. */
    private svgPath(st: PaperStroke): string {
        if (!st || st.length < 2) return "";
        const out: string[] = [];
        let lx = 0;
        let ly = 0;
        for (let i = 0; i < st.length; i++) {
            const p = st[i];
            if (!p || !isFinite(p.u) || !isFinite(p.v)) continue;
            const x = Math.min(SVG_W_MM, Math.max(0, p.u * SVG_W_MM));
            const y = Math.min(SVG_H_MM, Math.max(0, p.v * SVG_H_MM));
            const last = i === st.length - 1;
            if (out.length > 0 && !last && Math.abs(x - lx) + Math.abs(y - ly) < SVG_MIN_STEP_MM) continue;
            out.push((out.length === 0 ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1));
            lx = x;
            ly = y;
        }
        return out.length >= 2 ? out.join(" ") : "";
    }

    // ---------------- helpers ----------------

    /** JPEG data URL under maxDataUrlChars (one retry at maximum compression), else null. */
    private async encode(tex: Texture): Promise<string | null> {
        const max = Math.max(4000, this.maxDataUrlChars || 70000);
        let url = await this.encodeOnce(tex, CompressionQuality.LowQuality);
        if (url && url.length > max) url = await this.encodeOnce(tex, CompressionQuality.MaximumCompression);
        if (url && url.length > max) {
            print("[SteadyTrace] snapshot: still " + url.length + " chars after max compression, not sent");
            return null;
        }
        return url;
    }

    private encodeOnce(tex: Texture, quality: CompressionQuality): Promise<string | null> {
        return new Promise((resolve) => {
            try {
                Base64.encodeTextureAsync(tex,
                    (b64: string) => resolve(b64 && b64.length > 0 ? DATA_URL_PREFIX + b64 : null),
                    () => resolve(null),
                    quality, EncodingType.Jpg);
            } catch (e) {
                print("[SteadyTrace] snapshot: encode threw " + e);
                resolve(null);
            }
        });
    }

    /** Resolves after n UpdateEvents (so a camera has rendered). */
    private frames(n: number): Promise<void> {
        return new Promise((resolve) => {
            let left = Math.max(1, n);
            const ev = this.createEvent("UpdateEvent");
            ev.bind(() => {
                left--;
                if (left > 0) return;
                try { this.removeEvent(ev); } catch (e) { /* ignore */ }
                resolve();
            });
        });
    }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 of an ASCII string (Base64.encodeString when present, else a plain encoder). */
function base64Ascii(text: string): string {
    try {
        if (typeof Base64 !== "undefined" && typeof Base64.encodeString === "function") {
            const r = Base64.encodeString(text);
            if (r && r.length > 0) return r;
        }
    } catch (e) {
        // fall through to the plain encoder
    }
    let out = "";
    for (let i = 0; i < text.length; i += 3) {
        const a = text.charCodeAt(i) & 0xff;
        const b = i + 1 < text.length ? text.charCodeAt(i + 1) & 0xff : 0;
        const c = i + 2 < text.length ? text.charCodeAt(i + 2) & 0xff : 0;
        const n = (a << 16) | (b << 8) | c;
        out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
            + (i + 1 < text.length ? B64[(n >> 6) & 63] : "=")
            + (i + 2 < text.length ? B64[n & 63] : "=");
    }
    return out;
}
