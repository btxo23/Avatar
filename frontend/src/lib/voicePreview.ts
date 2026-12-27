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

async function resolveVoiceUrl(voiceName: string): Promise<string> {
  const cached = blobUrlCache.get(voiceName);
  if (cached) return cached;

  // 1. Instant static CDN preview (~30ms, zero Gemini API latency)
  const staticUrl = `/voice-previews/${encodeURIComponent(voiceName)}.wav`;
  try {
    const res = await fetch(staticUrl);
    if (res.ok && res.headers.get('content-type')?.includes('audio')) {
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      blobUrlCache.set(voiceName, objUrl);
      return objUrl;
    }
  } catch {
    // Fall through to live API preview
  }

  // 2. Fallback: live Gemini TTS preview endpoint
  const base = getApiBaseUrl();
  const res = await fetch(
    `${base}/api/voice-preview?voice=${encodeURIComponent(voiceName)}`,
    { credentials: 'include' },
  );
  if (!res.ok) {
    throw new Error('No se pudo generar la muestra de voz.');
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  blobUrlCache.set(voiceName, objUrl);
  return objUrl;
}

/**
 * Plays an instant native Gemini voice sample with optional pitch/rate modulation.
 */
export async function playVoicePreview(voiceName: string, pitch = 1.0): Promise<void> {
  stopVoicePreview();
  const url = await resolveVoiceUrl(voiceName);

  return new Promise((resolve, reject) => {
    const audio = new Audio(url);
    const clampedPitch = Math.max(0.75, Math.min(1.4, pitch));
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
