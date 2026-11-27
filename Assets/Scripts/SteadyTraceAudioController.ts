// SteadyTraceAudioController — plain helper class (not a component) that plays two gentle SFX.
// Constructed from a host component's OnStartEvent handler; never throws.

const CLICK_TRACK = requireAsset("../GeneratedSFX/SoftClick.wav") as AudioTrackAsset;
const COMPLETE_TRACK = requireAsset("../GeneratedSFX/GentleComplete.wav") as AudioTrackAsset;

export class SteadyTraceAudioController {
  private clickAudio: AudioComponent | null = null;
  private completeAudio: AudioComponent | null = null;
  private isMuted: boolean = false;

  constructor(host: SceneObject) {
    this.clickAudio = SteadyTraceAudioController.makeChannel(
      host, "SteadyTraceClickAudio", CLICK_TRACK, 0.5);
    this.completeAudio = SteadyTraceAudioController.makeChannel(
      host, "SteadyTraceCompleteAudio", COMPLETE_TRACK, 0.6);
  }

  private static makeChannel(
    host: SceneObject,
    name: string,
    track: AudioTrackAsset,
    volume: number
  ): AudioComponent | null {
    try {
      if (!host) throw new Error("host SceneObject is null");
      if (!track) throw new Error("audio track missing for " + name);
      const obj = global.scene.createSceneObject(name);
      obj.setParent(host);
      const audio = obj.createComponent("Component.AudioComponent") as AudioComponent;
      audio.audioTrack = track;
      audio.playbackMode = Audio.PlaybackMode.LowLatency;
      audio.volume = volume;
      return audio;
    } catch (e) {
      print("[SteadyTrace] audio: failed to create " + name + ": " + e);
      return null;
    }
  }

  private static playOnce(audio: AudioComponent | null): void {
    if (!audio) return;
    try {
      if (audio.isPlaying()) audio.stop(false);
      audio.play(1);
    } catch (e) {
      print("[SteadyTrace] audio: play failed: " + e);
    }
  }

  playClick(): void {
    if (this.isMuted) return;
    SteadyTraceAudioController.playOnce(this.clickAudio);
  }

  playComplete(): void {
    if (this.isMuted) return;
    SteadyTraceAudioController.playOnce(this.completeAudio);
  }

  setMuted(muted: boolean): void {
    this.isMuted = !!muted;
    if (this.isMuted) {
      try {
        if (this.clickAudio && this.clickAudio.isPlaying()) this.clickAudio.stop(false);
        if (this.completeAudio && this.completeAudio.isPlaying()) this.completeAudio.stop(false);
      } catch (e) {
        print("[SteadyTrace] audio: stop failed: " + e);
      }
    }
  }

  get muted(): boolean {
    return this.isMuted;
  }
}
