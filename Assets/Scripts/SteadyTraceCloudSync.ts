/**
 * SteadyTraceCloudSync — Layer 2 (isolated) Snap Cloud / Supabase REST sync.
 *
 * Owns: loading a patient's assignment queue, writing completion back, and
 * loading remote guide images. Layer 1 never depends on it: every public method
 * resolves (never rejects, never throws) and returns null/false on any error,
 * offline, timeout, or unconfigured state.
 *
 * onAwake only resolves modules (try/catch). No network, no cross-component calls.
 */
import { Assignment, CompletionReport } from "./SteadyTraceTypes";
import { normalizeQueue } from "./SteadyTraceQueue";

const TIMEOUT = "__steadytrace_timeout__";

/** Columns of the live `assignments` table (Clinician Portal schema). Normalised by normalizeQueue(). */
const ASSIGNMENT_COLUMNS = "id,patient_code,title,clinical_framework,template_type,parts_json,image_url,"
    + "guide_width,default_opacity,step_order,is_active,status,doctor_note";

@component
export class SteadyTraceCloudSync extends BaseScriptComponent {
    @input patientCode: string = "";
    @input supabaseUrl: string = "";
    @input supabaseAnonKey: string = "";
    @input assignmentsTable: string = "assignments";
    @input sessionsTable: string = "sessions";
    @input requestTimeoutSec: number = 6;
    @input @allowUndefined internetModule: InternetModule;
    @input @allowUndefined remoteMediaModule: RemoteMediaModule;

    private net: InternetModule | null = null;
    private media: RemoteMediaModule | null = null;
    private status: string = "unconfigured";

    onAwake(): void {
        this.net = this.internetModule ? this.internetModule : null;
        this.media = this.remoteMediaModule ? this.remoteMediaModule : null;
        if (!this.net) {
            try {
                this.net = require("LensStudio:InternetModule") as InternetModule;
            } catch (e) {
                this.net = null;
            }
        }
        if (!this.media) {
            try {
                this.media = require("LensStudio:RemoteMediaModule") as RemoteMediaModule;
            } catch (e) {
                this.media = null;
            }
        }
        this.status = this.isConfigured ? "ok" : "unconfigured";
        print("[SteadyTrace] sync: " + (this.isConfigured ? "configured" : "unconfigured (Layer 1 local queue only)")
            + ", internet=" + (this.net ? "yes" : "no") + ", media=" + (this.media ? "yes" : "no"));
    }

    get isConfigured(): boolean {
        return !!this.net
            && this.trim(this.patientCode).length > 0
            && this.trim(this.supabaseUrl).length > 0
            && this.trim(this.supabaseAnonKey).length > 0;
    }

    get lastStatus(): string {
        return this.status;
    }

    async fetchQueue(): Promise<Assignment[] | null> {
        try {
            if (!this.ready()) return null;
            const url = this.baseUrl() + "/rest/v1/" + this.assignmentsTable
                + "?patient_code=eq." + encodeURIComponent(this.trim(this.patientCode))
                + "&is_active=eq.true&order=step_order.asc&select=" + ASSIGNMENT_COLUMNS;
            const res = await this.request(url, "GET", null, {});
            if (!res) return null;
            if (!this.isOk(res.status)) {
                this.status = "error: fetch HTTP " + res.status;
                print("[SteadyTrace] sync: fetchQueue " + this.status);
                return null;
            }
            const text: string = await this.withTimeout(res.text());
            if (text === TIMEOUT) { this.status = "offline"; return null; }
            const rows = JSON.parse(text);
            if (!Array.isArray(rows) || rows.length === 0) {
                this.status = "ok";
                print("[SteadyTrace] sync: fetchQueue empty for patient");
                return null;
            }
            const queue = normalizeQueue(rows);
            this.status = "ok";
            print("[SteadyTrace] sync: fetchQueue " + queue.length + " assignment(s)");
            return queue.length > 0 ? queue : null;
        } catch (e) {
            this.status = "error: " + e;
            print("[SteadyTrace] sync: fetchQueue failed " + e);
            return null;
        }
    }

    async reportCompletion(report: CompletionReport): Promise<boolean> {
        try {
            if (!this.ready() || !report) return false;
            const code = this.trim(this.patientCode);
            const body = {
                patient_code: code,
                assignment_id: report.assignmentId,
                status: report.status,
                reps: report.reps,
                duration_s: report.durationSeconds,
                completed_at: report.completedAt,
            };
            const postRes = await this.request(this.baseUrl() + "/rest/v1/" + this.sessionsTable,
                "POST", JSON.stringify(body), { "Prefer": "return=minimal" });
            const posted = !!postRes && this.isOk(postRes.status);
            if (postRes && !posted) this.status = "error: report HTTP " + postRes.status;

            const patchUrl = this.baseUrl() + "/rest/v1/" + this.assignmentsTable
                + "?id=eq." + encodeURIComponent(report.assignmentId)
                + "&patient_code=eq." + encodeURIComponent(code);
            const patchRes = await this.request(patchUrl, "PATCH",
                JSON.stringify({ status: "completed" }), { "Prefer": "return=minimal" });
            const patched = !!patchRes && this.isOk(patchRes.status);
            if (posted) this.status = "ok";
            print("[SteadyTrace] sync: report " + report.assignmentId + " post=" + posted + " patch=" + patched);
            return posted;
        } catch (e) {
            this.status = "error: " + e;
            print("[SteadyTrace] sync: reportCompletion failed " + e);
            return false;
        }
    }

    async loadImage(url: string): Promise<Texture | null> {
        try {
            if (!url || !this.net || !this.media) return null;
            const net = this.net;
            const media = this.media;
            const load = new Promise<Texture | null>((resolve) => {
                try {
                    const resource = net.makeResourceFromUrl(url);
                    media.loadResourceAsImageTexture(resource,
                        (tex: Texture) => resolve(tex ? tex : null),
                        (err: string) => {
                            print("[SteadyTrace] sync: image load failed " + err);
                            resolve(null);
                        });
                } catch (e) {
                    print("[SteadyTrace] sync: image load threw " + e);
                    resolve(null);
                }
            });
            const result = await this.withTimeout(load);
            if (result === TIMEOUT) {
                print("[SteadyTrace] sync: image load timed out");
                return null;
            }
            return result as Texture | null;
        } catch (e) {
            print("[SteadyTrace] sync: loadImage failed " + e);
            return null;
        }
    }

    // ---- internals ----

    private ready(): boolean {
        if (!this.isConfigured) { this.status = "unconfigured"; return false; }
        try {
            if (global.deviceInfoSystem && !global.deviceInfoSystem.isInternetAvailable()) {
                this.status = "offline";
                print("[SteadyTrace] sync: offline");
                return false;
            }
        } catch (e) {
            // availability check unsupported here; attempt the request anyway
        }
        return true;
    }

    /** Fetch with auth headers and timeout. Returns null (and sets status) on network error/timeout. */
    private async request(url: string, method: string, body: string | null,
                          extra: { [k: string]: string }): Promise<Response | null> {
        try {
            const key = this.trim(this.supabaseAnonKey);
            const headers: { [k: string]: string } = {
                "apikey": key,
                "Authorization": "Bearer " + key,
                "Accept": "application/json",
            };
            if (body !== null) headers["Content-Type"] = "application/json";
            for (const k in extra) headers[k] = extra[k];
            const options: any = { method: method, headers: headers };
            if (body !== null) options.body = body;
            const res = await this.withTimeout(this.net!.fetch(url, options));
            if (res === TIMEOUT) {
                this.status = "offline";
                print("[SteadyTrace] sync: " + method + " timed out");
                return null;
            }
            return res as Response;
        } catch (e) {
            this.status = "offline";
            print("[SteadyTrace] sync: " + method + " network error " + e);
            return null;
        }
    }

    /** Races p against a DelayedCallbackEvent; resolves TIMEOUT on expiry, never rejects. */
    private withTimeout<T>(p: Promise<T>): Promise<T | typeof TIMEOUT> {
        return new Promise((resolve) => {
            let done = false;
            let timer: DelayedCallbackEvent | null = null;
            try {
                timer = this.createEvent("DelayedCallbackEvent");
                timer.bind(() => {
                    if (done) return;
                    done = true;
                    resolve(TIMEOUT);
                });
                timer.reset(Math.max(0.5, this.requestTimeoutSec || 6));
            } catch (e) {
                timer = null;
            }
            p.then((v) => {
                if (done) return;
                done = true;
                if (timer) { try { this.removeEvent(timer); } catch (e) { /* ignore */ } }
                resolve(v);
            }, () => {
                if (done) return;
                done = true;
                if (timer) { try { this.removeEvent(timer); } catch (e) { /* ignore */ } }
                resolve(TIMEOUT);
            });
        });
    }

    private isOk(status: number): boolean {
        return status >= 200 && status < 300;
    }

    private baseUrl(): string {
        return this.trim(this.supabaseUrl).replace(/\/+$/, "");
    }

    private trim(s: string): string {
        return (s || "").trim();
    }
}
