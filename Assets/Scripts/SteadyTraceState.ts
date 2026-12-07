/**
 * SteadyTraceState — pure session state machine for SteadyTrace.
 *
 * Owns: the assignment queue position, part progression, counters (reps, assignments,
 * show-me), guide width (the guide is always fully opaque), and the session phase.
 * Must not: touch the scene, create components, read time, use timers or print.
 * Time is always passed in by the caller (seconds).
 */
import {
    Assignment,
    BackResult,
    GuideWidth,
    NextResult,
    PartState,
    Phase,
    SessionSummaryData,
} from "./SteadyTraceTypes";
import { GUIDE_WIDTH_ORDER } from "./SteadyTraceSceneContracts";

export class SteadyTraceSession {
    private _queue: Assignment[] = [];
    private _assignmentIndex: number = 0;
    private _partIndex: number = 0;
    private _partStates: PartState[] = [];
    private _repCount: number = 0;
    private _assignmentsCompleted: number = 0;
    private _showMeCount: number = 0;
    private _width: GuideWidth = "medium";
    private _opacity: number = 1;
    private _phase: Phase = "ready";
    private _startTime: number = 0;

    constructor(queue: Assignment[], nowSec: number) {
        this._queue = queue ? queue.slice() : [];
        this._startTime = nowSec;
        this._opacity = 1;
        if (!this.loadAssignment(0)) {
            this._assignmentIndex = 0;
            this._partIndex = 0;
            this._partStates = [];
            this._phase = "ready";
        }
    }

    // ---- getters ----

    get queue(): Assignment[] {
        return this._queue.slice();
    }

    get assignmentCount(): number {
        return this._queue.length;
    }

    get assignmentIndex(): number {
        return this._assignmentIndex;
    }

    get assignment(): Assignment | null {
        if (this._assignmentIndex < 0 || this._assignmentIndex >= this._queue.length) {
            return null;
        }
        return this._queue[this._assignmentIndex];
    }

    get isImage(): boolean {
        const a: Assignment | null = this.assignment;
        return a !== null && a.template_type === "image";
    }

    get isLastAssignment(): boolean {
        return this._assignmentIndex >= this._queue.length - 1;
    }

    get partIndex(): number {
        return this._partIndex;
    }

    get partCount(): number {
        return this._partStates.length;
    }

    get partStates(): PartState[] {
        return this._partStates.slice();
    }

    get repCount(): number {
        return this._repCount;
    }

    get partsCompleted(): number {
        return this._repCount;
    }

    get assignmentsCompleted(): number {
        return this._assignmentsCompleted;
    }

    get showMeCount(): number {
        return this._showMeCount;
    }

    get width(): GuideWidth {
        return this._width;
    }

    get opacity(): number {
        return this._opacity;
    }

    get phase(): Phase {
        return this._phase;
    }

    get startTimeSec(): number {
        return this._startTime;
    }

    // ---- queries ----

    partState(i: number): PartState {
        if (i < 0 || i >= this._partStates.length) {
            return "hidden";
        }
        return this._partStates[i];
    }

    elapsedSeconds(nowSec: number): number {
        return Math.max(0, nowSec - this._startTime);
    }

    summary(nowSec: number): SessionSummaryData {
        return {
            totalSeconds: Math.round(this.elapsedSeconds(nowSec)),
            partsCompleted: this._repCount,
            assignmentsCompleted: this._assignmentsCompleted,
            showMeCount: this._showMeCount,
        };
    }

    // ---- transitions ----

    loadAssignment(index: number): boolean {
        if (index < 0 || index >= this._queue.length) {
            return false;
        }
        const a: Assignment = this._queue[index];
        this._assignmentIndex = index;
        this._partIndex = 0;
        if (a.template_type === "image" || !a.parts) {
            this._partStates = [];
        } else {
            this._partStates = a.parts.map((_p, i: number): PartState => (i === 0 ? "active" : "hidden"));
        }
        this._width = a.guide_width;
        this._opacity = 1; // always maximum visibility; the portal's default_opacity is ignored
        this._phase = "ready";
        return true;
    }

    next(): NextResult {
        if (this._phase !== "ready") {
            return "ignored";
        }
        const count: number = this.partCount;
        if (this.isImage || count === 0) {
            return this.completeAssignment();
        }
        if (this._partIndex < count - 1) {
            this._partStates[this._partIndex] = "done";
            this._partIndex++;
            this._partStates[this._partIndex] = "active";
            this._repCount++;
            return "advanced";
        }
        this._partStates[this._partIndex] = "done";
        this._repCount++;
        return this.completeAssignment();
    }

    back(): BackResult {
        if (this._phase !== "ready") {
            return "ignored";
        }
        if (this.isImage || this.partCount === 0 || this._partIndex === 0) {
            return "clamped";
        }
        this._partStates[this._partIndex] = "hidden";
        this._partIndex--;
        this._partStates[this._partIndex] = "active";
        return "steppedBack";
    }

    recordShowMe(): boolean {
        if (this._phase !== "ready" || this.partCount <= 0) {
            return false;
        }
        this._showMeCount++;
        return true;
    }

    advanceAfterComplete(): boolean {
        if (this._phase !== "completing") {
            return false;
        }
        return this.loadAssignment(this._assignmentIndex + 1);
    }

    enterSummary(): void {
        this._phase = "summary";
    }

    selectAssignment(index: number): boolean {
        return this.loadAssignment(index);
    }

    restart(nowSec: number): void {
        this._repCount = 0;
        this._assignmentsCompleted = 0;
        this._showMeCount = 0;
        this._startTime = nowSec;
        this.loadAssignment(0);
    }

    setQueue(queue: Assignment[]): void {
        if (!queue || queue.length === 0) {
            return;
        }
        this._queue = queue.slice();
        this.loadAssignment(0);
    }

    // ---- guide appearance ----

    setWidth(width: GuideWidth): boolean {
        if (this._width === width) {
            return false;
        }
        this._width = width;
        return true;
    }

    thicker(): boolean {
        const idx: number = GUIDE_WIDTH_ORDER.indexOf(this._width);
        if (idx <= 0) {
            if (idx < 0) {
                this._width = GUIDE_WIDTH_ORDER[0];
                return true;
            }
            return false;
        }
        this._width = GUIDE_WIDTH_ORDER[idx - 1];
        return true;
    }

    // ---- internals ----

    private completeAssignment(): NextResult {
        this._assignmentsCompleted++;
        this._phase = "completing";
        return this.isLastAssignment ? "seriesComplete" : "assignmentComplete";
    }
}
