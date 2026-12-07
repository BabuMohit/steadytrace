/**
 * SteadyTraceSnapshot — a small JPEG of the patient's drawing, taken when an assignment is finished, so the
 * clinician can see it in the portal (session_logs.snapshot_url).
 *
 *  - On SPECS: one frame from the real color camera (CameraModule), i.e. the inked A4 paper on the desk.
 *  - In Lens Studio Preview: a small offscreen top-down orthographic camera parented to the paper frame
 *    (GuideRoot) renders the sheet, the demo-pen ink and the guide into a render target.
 *
 * capture() never rejects and never throws: any failure, an unreadable texture or the timeout resolves null,
 * so finishing an assignment is never blocked by it. The result is a "data:image/jpeg;base64,..." string kept
 * under maxDataUrlChars (JPEG quality is lowered once if the first encode is too big).
 *
 * onAwake builds nothing; the offscreen camera is made on the first Preview capture.
 */
import { PAPER_HEIGHT_CM, PAPER_WIDTH_CM } from "./SteadyTraceSceneContracts";

const DATA_URL_PREFIX = "data:image/jpeg;base64,";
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

    private isEditor = true;
    private previewCam: Camera | null = null;
    private previewTarget: Texture | null = null;
    private busy = false;
    private _captures = 0;
    private _last: string | null = null;
    private _lastStatus = "idle";
    private _lastMs = 0;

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

    /** Capture the paper now. Resolves a JPEG data URL, or null — never rejects. */
    capture(): Promise<string | null> {
        const started = getTime();
        this._captures++;
        if (!this.enabledCapture) return this.finish(null, "skipped: disabled", started);
        if (this.busy) return this.finish(null, "skipped: busy", started);
        this.busy = true;
        return new Promise<string | null>((resolve) => {
            let done = false;
            const settle = (url: string | null, status: string) => {
                if (done) return;
                done = true;
                this.busy = false;
                if (this.previewCam && !isNull(this.previewCam)) this.previewCam.enabled = false;
                this.finish(url, status, started).then(resolve);
            };
            try {
                const timer = this.createEvent("DelayedCallbackEvent");
                timer.bind(() => settle(null, "timeout"));
                timer.reset(Math.max(0.5, this.timeoutSec || 8));
                const work = this.isEditor ? this.capturePreview() : this.captureDevice();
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
