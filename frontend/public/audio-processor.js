/**
 * AudioWorkletProcessor that captures microphone Float32 audio,
 * downsamples to 16 kHz mono Int16 PCM little-endian, and posts
 * ~100ms chunks (1600 samples = 3200 bytes) to the main thread.
 */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._targetRate = 16000;
    this._buffer = [];
    this._chunkSamples = 1600;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channel = input[0];
    const ratio = sampleRate / this._targetRate;

    if (ratio === 1) {
      for (let i = 0; i < channel.length; i++) {
        this._buffer.push(channel[i]);
      }
    } else {
      const outputLength = Math.floor(channel.length / ratio);
      for (let i = 0; i < outputLength; i++) {
        const srcIndex = Math.floor(i * ratio);
        this._buffer.push(channel[srcIndex]);
      }
    }

    while (this._buffer.length >= this._chunkSamples) {
      const slice = this._buffer.splice(0, this._chunkSamples);
      const pcm16 = new Int16Array(slice.length);
      let sumSquares = 0;

      for (let i = 0; i < slice.length; i++) {
        const s = Math.max(-1, Math.min(1, slice[i]));
        sumSquares += s * s;
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }

      const rms = Math.sqrt(sumSquares / slice.length);
      this.port.postMessage({ pcm: pcm16.buffer, rms }, [pcm16.buffer]);
    }

    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
