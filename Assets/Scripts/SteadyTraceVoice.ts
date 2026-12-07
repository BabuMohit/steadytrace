// SteadyTraceVoice — optional voice commands via AsrModule.
// Voice is an extra: buttons always work. Nothing here may throw into the Lens.
// Plain class (not a component). Call start() from an OnStartEvent handler, never onAwake.

export interface VoiceHandlers {
  next: () => void;
  back: () => void;
  showMe: () => void;
  thicker: () => void;
  /** Onboarding: lock the paper and begin ("start", "begin"). */
  start?: () => void;
  /** Onboarding: move on from the welcome card ("continue", "ready", "okay"). */
  continue?: () => void;
  /** Whether a command is meaningful right now (e.g. Start only during onboarding). Default: all. */
  accepts?: (cmd: string) => boolean;
  /** Called with a display label ("Next", "Show again", ...) just before a recognized command runs. */
  heard?: (label: string) => void;
  /** Called once if ASR reports an error after starting (voice then stops being offered). */
  unavailable?: (reason: string) => void;
  /** Live (non-final) transcript while the user is speaking — lets the UI show the mic is hearing them. */
  partial?: (text: string) => void;
  /** A finished phrase that matched no command. */
  unmatched?: (text: string) => void;
}

/** Throttle for logging live partial transcripts. */
const PARTIAL_LOG_INTERVAL_S = 0.5;

type VoiceCmd = "showMe" | "next" | "back" | "thicker" | "start" | "continue";

/** What the confirmation flash shows for each command. */
const LABELS: { [k in VoiceCmd]: string } = {
  showMe: "Show again",
  next: "Next",
  back: "Back",
  thicker: "Thicker",
  start: "Start",
  continue: "Continue",
};

const COOLDOWN_S = 0.8;
const SILENCE_UNTIL_TERMINATION_MS = 1000;

// Ordered: the "show again" family is checked before the others ("show me" kept as an alias).
const PATTERNS: { cmd: VoiceCmd; words: string[] }[] = [
  { cmd: "showMe", words: ["show again", "show me", "again", "show", "replay"] },
  // Common ASR mishearings of the short keywords are accepted too ("necks", "nest", "ticker", ...).
  { cmd: "next", words: ["next", "necks", "nest", "nexts"] },
  { cmd: "back", words: ["go back", "back", "previous", "bak"] },
  { cmd: "thicker", words: ["thicker", "wider", "thick", "thicken", "ticker"] },
  // Onboarding only (gated by handlers.accepts): "restart" never matches " start " thanks to the padding.
  { cmd: "start", words: ["start", "begin", "lets go"] },
  { cmd: "continue", words: ["continue", "ready", "okay", "ok"] },
];

export class SteadyTraceVoice {
  private handlers: VoiceHandlers;
  private asr: AsrModule | null = null;
  private _available: boolean = false;
  private _lastHeard: string = "";
  private lastFireTime: number = -1000;
  private loggedError: boolean = false;
  private listening: boolean = false;
  private _lastCommand: string = "";
  private lastPartialLog: number = -1000;
  private _partialCount: number = 0;

  constructor(handlers: VoiceHandlers) {
    this.handlers = handlers;
  }

  get available(): boolean {
    return this._available;
  }

  get lastHeard(): string {
    return this._lastHeard;
  }

  /** Label of the last command that fired ("" if none yet). */
  get lastCommand(): string {
    return this._lastCommand;
  }

  /** How many live partial transcripts have arrived (proof the microphone is reaching ASR). */
  get partialCount(): number {
    return this._partialCount;
  }

  get isListening(): boolean {
    return this.listening;
  }

  /**
   * Stop and start a fresh transcription session (the mic button). Never throws.
   * stopTranscribing() is asynchronous: the new session only starts once the old one has really
   * stopped, so the two never overlap. Returns true when listening is (or is about to be) running;
   * a later failure is reported through handlers.unavailable.
   */
  restart(): boolean {
    this.loggedError = false;
    const stopping = this.stop();
    print("[SteadyTrace] voice: restarting listening session");
    if (!stopping) {
      return this.start();
    }
    this._available = true; // optimistic until the new session starts or reports an error
    stopping.then(
      () => this.startFresh(),
      () => this.startFresh()
    );
    return true;
  }

  private startFresh(): void {
    try {
      this.start();
    } catch (err) {
      this.markUnavailable("" + err);
    }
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
      print("[SteadyTrace] voice: listening (ASR session started)");
    } catch (err) {
      this.markUnavailable("" + err);
    }
    return this._available;
  }

  /** Stop listening. Returns the stop promise while ASR shuts down, or null when nothing was running. */
  stop(): Promise<void> | null {
    const wasListening = this.listening;
    this.listening = false;
    if (!this.asr || !wasListening) {
      return null;
    }
    try {
      const p = this.asr.stopTranscribing();
      if (p && typeof (p as Promise<void>).then === "function") {
        return (p as Promise<void>).catch(() => {});
      }
    } catch (err) {
      // ignore — stopping must never throw
    }
    return null;
  }

  // Public so tests can inject transcripts. Returns true when a command fired.
  handleTranscript(text: string, isFinal: boolean): boolean {
    if (text === null || text === undefined) {
      return false;
    }
    if (!isFinal) {
      const live = ("" + text).trim();
      if (live.length === 0) {
        return false;
      }
      this._partialCount++;
      const t = getTime();
      if (t - this.lastPartialLog >= PARTIAL_LOG_INTERVAL_S) {
        this.lastPartialLog = t;
        print("[SteadyTrace] voice: hearing '" + live + "'");
      }
      try {
        if (this.handlers.partial) {
          this.handlers.partial(live);
        }
      } catch (err) {
        // never throw into the Lens
      }
      return false;
    }
    const norm = ("" + text)
      .toLowerCase()
      .replace(/['’]/g, "") // "let's" / "let’s" -> "lets" (apostrophes join, other punctuation splits)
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
      let ok = true;
      try {
        ok = !this.handlers.accepts || this.handlers.accepts(p.cmd);
      } catch (err) {
        ok = true;
      }
      if (!ok) continue;
      for (let j = 0; j < p.words.length; j++) {
        if (padded.indexOf(" " + p.words[j] + " ") >= 0) {
          cmd = p.cmd;
          break;
        }
      }
    }
    if (cmd === null) {
      print("[SteadyTrace] voice: heard '" + norm + "' (no command)");
      try {
        if (this.handlers.unmatched) {
          this.handlers.unmatched(norm);
        }
      } catch (err) {
        // never throw into the Lens
      }
      return false;
    }

    const now = getTime();
    if (now - this.lastFireTime < COOLDOWN_S) {
      return false;
    }
    this.lastFireTime = now;

    const label = LABELS[cmd];
    this._lastCommand = label;
    print("[SteadyTrace] voice: heard '" + norm + "' -> " + label);
    try {
      if (this.handlers.heard) {
        this.handlers.heard(label);
      }
    } catch (err) {
      print("[SteadyTrace] voice: heard callback threw (" + err + ")");
    }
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
      try {
        if (this.handlers.unavailable) {
          this.handlers.unavailable(reason);
        }
      } catch (err) {
        // never throw into the Lens
      }
    }
  }
}
