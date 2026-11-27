// SteadyTraceVoice — optional voice commands via AsrModule.
// Voice is an extra: buttons always work. Nothing here may throw into the Lens.
// Plain class (not a component). Call start() from an OnStartEvent handler, never onAwake.

export interface VoiceHandlers {
  next: () => void;
  back: () => void;
  showMe: () => void;
  thicker: () => void;
  fade: () => void;
}

type VoiceCmd = "showMe" | "next" | "back" | "thicker" | "fade";

const COOLDOWN_S = 0.8;
const SILENCE_UNTIL_TERMINATION_MS = 1000;

// Ordered: "show me" family is checked before the others.
const PATTERNS: { cmd: VoiceCmd; words: string[] }[] = [
  { cmd: "showMe", words: ["show me", "show", "replay"] },
  { cmd: "next", words: ["next"] },
  { cmd: "back", words: ["go back", "back", "previous"] },
  { cmd: "thicker", words: ["thicker", "wider", "thick"] },
  { cmd: "fade", words: ["fade", "fainter", "lighter"] },
];

export class SteadyTraceVoice {
  private handlers: VoiceHandlers;
  private asr: AsrModule | null = null;
  private _available: boolean = false;
  private _lastHeard: string = "";
  private lastFireTime: number = -1000;
  private loggedError: boolean = false;
  private listening: boolean = false;

  constructor(handlers: VoiceHandlers) {
    this.handlers = handlers;
  }

  get available(): boolean {
    return this._available;
  }

  get lastHeard(): string {
    return this._lastHeard;
  }

  // Obtain the module and begin a continuous transcription session.
  // ASR finalises a phrase after silence and begins a new one automatically,
  // so no per-result restart is needed.
  start(): boolean {
    if (this.listening) {
      return this._available;
    }
    try {
      this.asr = require("LensStudio:AsrModule") as AsrModule;
      if (!this.asr) {
        this.markUnavailable("module missing");
        return false;
      }
      const options = AsrModule.AsrTranscriptionOptions.create();
      options.mode = AsrModule.AsrMode.HighAccuracy;
      options.silenceUntilTerminationMs = SILENCE_UNTIL_TERMINATION_MS;
      options.onTranscriptionUpdateEvent.add((e: AsrModule.TranscriptionUpdateEvent) => {
        try {
          this.handleTranscript(e.text, e.isFinal);
        } catch (err) {
          this.markUnavailable("update handler: " + err);
        }
      });
      options.onTranscriptionErrorEvent.add((code: AsrModule.AsrStatusCode) => {
        this.markUnavailable("status code " + code);
      });
      this.asr.startTranscribing(options);
      this.listening = true;
      this._available = true;
    } catch (err) {
      this.markUnavailable("" + err);
    }
    return this._available;
  }

  stop(): void {
    this.listening = false;
    if (!this.asr) {
      return;
    }
    try {
      const p = this.asr.stopTranscribing();
      if (p && typeof (p as Promise<void>).catch === "function") {
        (p as Promise<void>).catch(() => {});
      }
    } catch (err) {
      // ignore — stopping must never throw
    }
  }

  // Public so tests can inject transcripts. Returns true when a command fired.
  handleTranscript(text: string, isFinal: boolean): boolean {
    if (!isFinal || text === null || text === undefined) {
      return false;
    }
    const norm = ("" + text)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (norm.length === 0) {
      return false;
    }
    this._lastHeard = norm;

    const padded = " " + norm + " ";
    let cmd: VoiceCmd | null = null;
    for (let i = 0; i < PATTERNS.length && cmd === null; i++) {
      const p = PATTERNS[i];
      for (let j = 0; j < p.words.length; j++) {
        if (padded.indexOf(" " + p.words[j] + " ") >= 0) {
          cmd = p.cmd;
          break;
        }
      }
    }
    if (cmd === null) {
      return false;
    }

    const now = getTime();
    if (now - this.lastFireTime < COOLDOWN_S) {
      return false;
    }
    this.lastFireTime = now;

    print("[SteadyTrace] voice: '" + cmd + "'");
    try {
      const fn = this.handlers[cmd];
      if (fn) {
        fn();
      }
    } catch (err) {
      print("[SteadyTrace] voice: handler '" + cmd + "' threw (" + err + ")");
    }
    return true;
  }

  private markUnavailable(reason: string): void {
    this._available = false;
    if (!this.loggedError) {
      this.loggedError = true;
      print("[SteadyTrace] voice: unavailable (" + reason + ")");
    }
  }
}
