/**
 * Bidirectional Web Audio manager for Gemini Live API:
 * - Captures microphone via AudioWorklet -> 16 kHz Int16 PCM little-endian
 * - Plays incoming 24 kHz Int16 PCM chunks seamlessly via AnalyserNode
 *   (uses native AudioContext sampleRate so Firefox/Safari/Chrome all resample cleanly)
 * - Supports instant barge-in interruption (flushes scheduled sources)
 * - Streams real-time audioLevel (0..1) for AvatarCanvas lip-sync
 */

export interface LiveAudioCallbacks {
  onPcmChunk: (pcm16Buffer: ArrayBuffer) => void;
  onOutputLevel: (level: number) => void;
  onMicLevel?: (level: number) => void;
  onSpeakingChange?: (speaking: boolean) => void;
}

export class LiveAudioManager {
  private captureCtx: AudioContext | null = null;
  private playbackCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserBuffer: Uint8Array<ArrayBuffer> | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private rafId: number | null = null;
  private muted = false;
  private isSpeaking = false;
  private playbackRate = 1.0;
  private readonly callbacks: LiveAudioCallbacks;

  constructor(callbacks: LiveAudioCallbacks) {
    this.callbacks = callbacks;
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.75, Math.min(1.4, rate || 1.0));
  }

  async start(): Promise<void> {
    // 1. Capture microphone FIRST (prompts browser permission before opening WS)
    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    // 2. Playback context using native OS sample rate (Firefox-safe; createBuffer handles 24kHz)
    this.playbackCtx = new AudioContext();
    if (this.playbackCtx.state === 'suspended') {
      await this.playbackCtx.resume();
    }
    this.analyser = this.playbackCtx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.55;
    this.analyser.connect(this.playbackCtx.destination);
    this.analyserBuffer = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
    this.nextPlayTime = this.playbackCtx.currentTime;

    // 3. Capture context + AudioWorklet (downsamples any OS rate -> 16 kHz Int16 PCM)
    this.captureCtx = new AudioContext();
    if (this.captureCtx.state === 'suspended') {
      await this.captureCtx.resume();
    }
    await this.captureCtx.audioWorklet.addModule('/audio-processor.js');

    const source = this.captureCtx.createMediaStreamSource(this.mediaStream);
    this.workletNode = new AudioWorkletNode(this.captureCtx, 'pcm-capture-processor');
    this.workletNode.port.onmessage = (event: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      if (this.muted) {
        this.callbacks.onMicLevel?.(0);
        return;
      }
      const { pcm, rms } = event.data;
      this.callbacks.onMicLevel?.(Math.min(1, rms * 4.5));
      this.callbacks.onPcmChunk(pcm);
    };

    const silentGain = this.captureCtx.createGain();
    silentGain.gain.value = 0;
    source.connect(this.workletNode);
    this.workletNode.connect(silentGain);
    silentGain.connect(this.captureCtx.destination);

    this.startLevelLoop();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  /**
   * Queue raw 24 kHz 16-bit signed PCM little-endian bytes for seamless playback.
   */
  enqueuePcm24k(buffer: ArrayBuffer): void {
    if (!this.playbackCtx || !this.analyser) return;
    if (buffer.byteLength < 2) return;

    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume();
    }

    const int16 = new Int16Array(buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const audioBuffer = this.playbackCtx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const src = this.playbackCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.playbackRate.value = this.playbackRate;
    src.connect(this.analyser);

    const now = this.playbackCtx.currentTime;
    const startTime = Math.max(now + 0.01, this.nextPlayTime);
    this.nextPlayTime = startTime + audioBuffer.duration / this.playbackRate;

    this.activeSources.add(src);
    if (!this.isSpeaking) {
      this.isSpeaking = true;
      this.callbacks.onSpeakingChange?.(true);
    }

    src.onended = () => {
      this.activeSources.delete(src);
      if (this.activeSources.size === 0 && this.isSpeaking) {
        this.isSpeaking = false;
        this.callbacks.onSpeakingChange?.(false);
      }
    };

    src.start(startTime);
  }

  /**
   * Immediate barge-in stop: cancels all queued/playing audio buffers.
   */
  interrupt(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    if (this.playbackCtx) {
      this.nextPlayTime = this.playbackCtx.currentTime;
    }
    if (this.isSpeaking) {
      this.isSpeaking = false;
      this.callbacks.onSpeakingChange?.(false);
    }
    this.callbacks.onOutputLevel(0);
  }

  private startLevelLoop(): void {
    const tick = () => {
      if (this.analyser && this.analyserBuffer && this.isSpeaking) {
        this.analyser.getByteTimeDomainData(this.analyserBuffer);
        let sumSq = 0;
        for (let i = 0; i < this.analyserBuffer.length; i++) {
          const normalized = (this.analyserBuffer[i] - 128) / 128;
          sumSq += normalized * normalized;
        }
        const rms = Math.sqrt(sumSq / this.analyserBuffer.length);
        const level = Math.min(1, rms * 3.8);
        this.callbacks.onOutputLevel(level);
      } else {
        this.callbacks.onOutputLevel(0);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  async stop(): Promise<void> {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.interrupt();
    this.workletNode?.disconnect();
    this.workletNode = null;

    this.mediaStream?.getTracks().forEach((track) => track.stop());
    this.mediaStream = null;

    if (this.captureCtx) {
      await this.captureCtx.close().catch(() => {});
      this.captureCtx = null;
    }
    if (this.playbackCtx) {
      await this.playbackCtx.close().catch(() => {});
      this.playbackCtx = null;
    }
    this.analyser = null;
    this.analyserBuffer = null;
  }
}
