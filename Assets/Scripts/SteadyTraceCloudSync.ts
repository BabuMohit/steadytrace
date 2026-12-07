/**
 * SteadyTraceCloudSync — Layer 2 (isolated) Snap Cloud / Supabase REST sync.
 *
 * Owns: loading a patient's assignment queue, writing session logs + assignment status back, and
 * loading remote guide images. Layer 1 never depends on it: every public method resolves (never
 * rejects, never throws) and returns null/false on any error, offline, timeout, or unconfigured state.
 *
 * All HTTP goes through one transport, so LEAF can swap in a stub (useTestTransport) and exercise the
 * real request/parse path without a network.
 *
 * onAwake only resolves modules (try/catch). No network, no cross-component calls.
 */
import { Assignment, SessionLogRow } from "./SteadyTraceTypes";
import { normalizeQueue } from "./SteadyTraceQueue";

const TIMEOUT = "__steadytrace_timeout__";

/** Columns of the live `assignments` table (Clinician Portal schema). Normalised by normalizeQueue(). */
const ASSIGNMENT_COLUMNS = "id,patient_code,title,clinical_framework,template_type,parts_json,image_url,"
    + "guide_width,default_opacity,step_order,is_active,status,doctor_note";

/** A finished HTTP exchange: status + body text. */
export interface SyncResponse {
    status: number;
    text: string;
}

/** Swappable HTTP layer. Resolve null for a network failure. */
export interface SyncTransport {
    request(url: string, method: string, headers: { [k: string]: string }, body: string | null): Promise<SyncResponse | null>;
    loadImage?(url: string): Promise<Texture | null>;
}

/** Credentials used while a test transport is installed. */
export interface SyncTestConfig {
    patientCode: string;
    supabaseUrl: string;
    anonKey: string;
}

@component
export class SteadyTraceCloudSync extends BaseScriptComponent {
    @input patientCode: string = "";
    @input supabaseUrl: string = "";
    @input supabaseAnonKey: string = "";
    @input assignmentsTable: string = "assignments";
    @input sessionLogsTable: string = "session_logs";
    @input requestTimeoutSec: number = 6;
    @input @allowUndefined internetModule: InternetModule;
    @input @allowUndefined remoteMediaModule: RemoteMediaModule;

    private net: InternetModule | null = null;
    private media: RemoteMediaModule | null = null;
    private status: string = "unconfigured";
    private testTransport: SyncTransport | null = null;
    private testConfig: SyncTestConfig | null = null;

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
        return (!!this.net || !!this.testTransport)
            && this.code().length > 0
            && this.baseUrl().length > 0
            && this.key().length > 0;
    }

    get lastStatus(): string {
        return this.status;
    }

    get patient(): string {
        return this.code();
    }

    /** LEAF: route every request through a stub with these credentials. Pass null to go back to the network. */
    useTestTransport(transport: SyncTransport | null, config: SyncTestConfig | null = null): void {
        this.testTransport = transport;
        this.testConfig = transport ? config : null;
        this.status = this.isConfigured ? "ok" : "unconfigured";
        print("[SteadyTrace] sync: " + (transport ? "test transport installed" : "test transport removed"));
    }

    async fetchQueue(): Promise<Assignment[] | null> {
        try {
            if (!this.ready()) return null;
            const url = this.baseUrl() + "/rest/v1/" + this.assignmentsTable
                + "?patient_code=eq." + encodeURIComponent(this.code())
                + "&is_active=eq.true&order=step_order.asc&select=" + ASSIGNMENT_COLUMNS;
            const res = await this.request(url, "GET", null, {});
            if (!res) return null;
            if (!this.isOk(res.status)) {
                this.status = "error: fetch HTTP " + res.status;
                print("[SteadyTrace] sync: fetchQueue " + this.status);
                return null;
            }
            const rows = JSON.parse(res.text);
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

    /** POST rows to session_logs in one request (JSON array). true = stored. */
    async logSessions(rows: SessionLogRow[]): Promise<boolean> {
        try {
            if (!rows || rows.length === 0) return true;
            if (!this.ready()) return false;
            const url = this.baseUrl() + "/rest/v1/" + this.sessionLogsTable;
            print("[SteadyTrace] sync: POST /rest/v1/" + this.sessionLogsTable + " " + rows.length
                + " row(s), snapshot_url chars=[" + rows.map((r) => snapshotInfo(r.snapshot_url)).join(", ") + "]");
            let res = await this.request(url, "POST", JSON.stringify(rows), { "Prefer": "return=minimal" });
            if (res && res.status === 400 && (res.text || "").indexOf("snapshot_url") >= 0) {
                // Portal without the snapshot_url column yet: store the log without the picture.
                print("[SteadyTrace] sync: session_logs has no snapshot_url column, sending without pictures");
                const plain = rows.map((r) => {
                    const c: any = { ...r };
                    delete c.snapshot_url;
                    return c;
                });
                res = await this.request(url, "POST", JSON.stringify(plain), { "Prefer": "return=minimal" });
            }
            const ok = !!res && this.isOk(res.status);
            if (res && !ok) this.status = "error: session_logs HTTP " + res.status + " " + res.text.slice(0, 160);
            if (ok) this.status = "ok";
            print("[SteadyTrace] sync: session_logs " + rows.length + " row(s) " + (ok ? "saved" : "NOT saved (" + this.status + ")"));
            return ok;
        } catch (e) {
            this.status = "error: " + e;
            print("[SteadyTrace] sync: logSessions failed " + e);
            return false;
        }
    }

    /** PATCH assignments?id=eq.{id} with { status: "completed" }. true = updated. */
    async markAssignmentCompleted(portalId: number | string): Promise<boolean> {
        try {
            if (portalId === null || portalId === undefined || ("" + portalId).length === 0) return false;
            if (!this.ready()) return false;
            const url = this.baseUrl() + "/rest/v1/" + this.assignmentsTable + "?id=eq." + encodeURIComponent("" + portalId);
            const res = await this.request(url, "PATCH", JSON.stringify({ status: "completed" }), { "Prefer": "return=minimal" });
            const ok = !!res && this.isOk(res.status);
            if (res && !ok) this.status = "error: assignments PATCH HTTP " + res.status;
            if (ok) this.status = "ok";
            print("[SteadyTrace] sync: assignment " + portalId + " status=completed " + (ok ? "saved" : "NOT saved"));
            return ok;
        } catch (e) {
            this.status = "error: " + e;
            print("[SteadyTrace] sync: markAssignmentCompleted failed " + e);
            return false;
        }
    }

    async loadImage(url: string): Promise<Texture | null> {
        try {
            if (!url) return null;
            if (this.testTransport) {
                return this.testTransport.loadImage ? await this.testTransport.loadImage(url) : null;
            }
            if (!this.net || !this.media) return null;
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
        if (this.testTransport) return true;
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

    /** One HTTP exchange with auth headers and timeout. Returns null (and sets status) on network error/timeout. */
    private async request(url: string, method: string, body: string | null,
                          extra: { [k: string]: string }): Promise<SyncResponse | null> {
        try {
            const key = this.key();
            const headers: { [k: string]: string } = {
                "apikey": key,
                "Authorization": "Bearer " + key,
                "Accept": "application/json",
            };
            if (body !== null) headers["Content-Type"] = "application/json";
            for (const k in extra) headers[k] = extra[k];
            const exchange = this.testTransport
                ? this.testTransport.request(url, method, headers, body)
                : this.netRequest(url, method, headers, body);
            const res = await this.withTimeout(exchange);
            if (res === TIMEOUT || res === null) {
                this.status = "offline";
                print("[SteadyTrace] sync: " + method + " " + (res === TIMEOUT ? "timed out" : "failed (no connection)"));
                return null;
            }
            return res as SyncResponse;
        } catch (e) {
            this.status = "offline";
            print("[SteadyTrace] sync: " + method + " network error " + e);
            return null;
        }
    }

    private async netRequest(url: string, method: string, headers: { [k: string]: string },
                             body: string | null): Promise<SyncResponse | null> {
        const options: any = { method: method, headers: headers };
        if (body !== null) options.body = body;
        const res: Response = await this.net!.fetch(url, options);
        const text = await res.text();
        return { status: res.status, text: text || "" };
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
        const url = this.testConfig ? this.testConfig.supabaseUrl : this.supabaseUrl;
        return this.trim(url).replace(/\/+$/, "");
    }

    private code(): string {
        return this.trim(this.testConfig ? this.testConfig.patientCode : this.patientCode);
    }

    private key(): string {
        return this.trim(this.testConfig ? this.testConfig.anonKey : this.supabaseAnonKey);
    }

    private trim(s: string): string {
        return (s || "").trim();
    }
}

/** "7031 jpeg" / "2140 svg" / "null" — for the session_logs POST log line. */
function snapshotInfo(url: string | null | undefined): string {
    if (!url) return "null";
    const kind = url.indexOf("data:image/jpeg") === 0 ? "jpeg" : url.indexOf("data:image/svg+xml") === 0 ? "svg" : "other";
    return url.length + " " + kind;
}
