export const EQ_FREQS = [60, 230, 910, 3600, 14000];
export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0], 'Bass Boost': [7, 4, 0, 0, 0], Vocal: [-2, 0, 4, 3, 0], Treble: [0, 0, 0, 4, 7], Rock: [5, 2, -2, 3, 5], Classical: [4, 2, -1, 2, 4],
};

let ctx: AudioContext | null = null;
export const getCtx = () => (ctx ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)());

/** Web Audio chain: source -> EQ(5) -> bass shelf -> delay -> gain(boost) -> analyser -> out.
 *  Only attach when the media is same-origin/blob or CORS-enabled, otherwise the browser mutes the audio. */
export class AudioFx {
  private src: MediaElementAudioSourceNode;
  private eq: BiquadFilterNode[];
  private bass: BiquadFilterNode;
  private delay: DelayNode;
  private gain: GainNode;
  readonly analyser: AnalyserNode;

  constructor(video: HTMLMediaElement) {
    const c = getCtx();
    this.src = c.createMediaElementSource(video);
    this.eq = EQ_FREQS.map((f, i) => {
      const b = c.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f; b.Q.value = 1;
      return b;
    });
    this.bass = c.createBiquadFilter(); this.bass.type = 'lowshelf'; this.bass.frequency.value = 120;
    this.delay = c.createDelay(2);
    this.gain = c.createGain();
    this.analyser = c.createAnalyser(); this.analyser.fftSize = 256;
    let node: AudioNode = this.src;
    for (const n of [...this.eq, this.bass, this.delay, this.gain, this.analyser]) { node.connect(n); node = n; }
    node.connect(c.destination);
  }

  apply(a: { boost: number; eqEnabled: boolean; eq: number[]; bass: number }, delayMs: number) {
    this.eq.forEach((b, i) => { b.gain.value = a.eqEnabled ? (a.eq[i] ?? 0) : 0; });
    this.bass.gain.value = a.bass;
    this.delay.delayTime.value = Math.max(0, Math.min(2, delayMs / 1000));
    this.gain.gain.value = a.boost;
  }

  resume() { if (ctx && ctx.state === 'suspended') void ctx.resume(); }
  dispose() { try { this.src.disconnect(); this.analyser.disconnect(); } catch { /* ignore */ } }
}
