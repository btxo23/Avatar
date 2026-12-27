/**
 * Bidirectional Web Audio manager for Gemini Live API:
 * - Captures microphone via AudioWorklet -> 16 kHz Int16 PCM little-endian
 * - Plays incoming 24 kHz Int16 PCM chunks seamlessly via AnalyserNode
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
  private readonly callbacks: LiveAudioCallbacks;

  constructor(callbacks: LiveAudioCallbacks) {
    this.callbacks = callbacks;
  }

  async start(): Promise<void> {
    // 1. Playback context (24 kHz matches Gemini Live native audio output)
    this.playbackCtx = new AudioContext({ sampleRate: 24000 });
    if (this.playbackCtx.state === 'suspended') {
      await this.playbackCtx.resume();
    }
    this.analyser = this.playbackCtx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.55;
    this.analyser.connect(this.playbackCtx.destination);
    this.analyserBuffer = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
    this.nextPlayTime = this.playbackCtx.currentTime;

    // 2. Capture context + microphone
    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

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

    // Route through zero-gain node so worklet processes without echoing mic to speakers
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

    const int16 = new Int16Array(buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const audioBuffer = this.playbackCtx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const src = this.playbackCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(this.analyser);

    const now = this.playbackCtx.currentTime;
    const startTime = Math.max(now + 0.01, this.nextPlayTime);
    this.nextPlayTime = startTime + audioBuffer.duration;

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
