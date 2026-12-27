import { getApiBaseUrl } from './api';

const blobUrlCache = new Map<string, string>();
let currentAudio: HTMLAudioElement | null = null;

export function stopVoicePreview(): void {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }
}

/**
 * Fetches (and caches) a real sample of the selected native Gemini voice
 * from /api/voice-preview and plays it with optional pitch/rate modulation.
 */
export async function playVoicePreview(voiceName: string, pitch = 1.0): Promise<void> {
  stopVoicePreview();

  let url = blobUrlCache.get(voiceName);
  if (!url) {
    const base = getApiBaseUrl();
    const res = await fetch(
      `${base}/api/voice-preview?voice=${encodeURIComponent(voiceName)}`,
      { credentials: 'include' },
    );
    if (!res.ok) {
      throw new Error('No se pudo generar la muestra de voz.');
    }
    const blob = await res.blob();
    url = URL.createObjectURL(blob);
    blobUrlCache.set(voiceName, url);
  }

  return new Promise((resolve, reject) => {
    const audio = new Audio(url);
    const clampedPitch = Math.max(0.75, Math.min(1.4, pitch));
    // Apply pitch shift just like live playback when pitch !== 1.0
    if (Math.abs(clampedPitch - 1.0) > 0.01) {
      (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = false;
      audio.playbackRate = clampedPitch;
    }
    currentAudio = audio;
    audio.onended = () => {
      if (currentAudio === audio) currentAudio = null;
      resolve();
    };
    audio.onerror = () => {
      if (currentAudio === audio) currentAudio = null;
      reject(new Error('Error reproduciendo la muestra de voz.'));
    };
    void audio.play().catch(reject);
  });
}
