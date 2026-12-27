import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { ImagePlus, RotateCcw } from 'lucide-react';

export type AvatarState = 'idle' | 'listening' | 'speaking' | 'planning';
export type AvatarEmotion = 'neutral' | 'happy' | 'focused' | 'curious';

export interface AvatarCanvasProps {
  state: AvatarState;
  audioLevel: number;
  emotion?: AvatarEmotion;
  customImageUrl?: string | null;
  onUploadImage?: (compressedDataUrl: string) => void;
  onResetImage?: () => void;
  className?: string;
}

const STATE_PALETTE: Record<
  AvatarState,
  { ring: string; glow: string; badge: string; label: string }
> = {
  idle: {
    ring: '#6366f1',
    glow: 'rgba(99, 102, 241, 0.25)',
    badge: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    label: 'En espera',
  },
  listening: {
    ring: '#10b981',
    glow: 'rgba(16, 185, 129, 0.30)',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    label: 'Escuchando',
  },
  speaking: {
    ring: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.38)',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    label: 'Hablando',
  },
  planning: {
    ring: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.32)',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    label: 'Planificando',
  },
};

function compressImageToDataUrl(file: File, maxSize = 384): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagen no soportado.'));
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = maxSize;
        canvas.height = maxSize;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo procesar la imagen.'));
          return;
        }
        ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
        let dataUrl = canvas.toDataURL('image/webp', 0.82);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Decoupled Avatar component ($0 server cost).
 * Supports BOTH the default 2D SVG avatar and ANY user-uploaded image
 * with real-time audio-reactive halo, pulse, and equalizer bars.
 */
export function AvatarCanvas({
  state,
  audioLevel,
  emotion = 'neutral',
  customImageUrl = null,
  onUploadImage,
  onResetImage,
  className = '',
}: AvatarCanvasProps) {
  const [blinking, setBlinking] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (customImageUrl) return;
    let blinkTimeout: number | undefined;
    let scheduleTimeout: number | undefined;

    const scheduleBlink = () => {
      const delay = 2600 + Math.random() * 3400;
      scheduleTimeout = window.setTimeout(() => {
        setBlinking(true);
        blinkTimeout = window.setTimeout(() => {
          setBlinking(false);
          scheduleBlink();
        }, 140);
      }, delay);
    };

    scheduleBlink();
    return () => {
      window.clearTimeout(scheduleTimeout);
      window.clearTimeout(blinkTimeout);
    };
  }, [customImageUrl]);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadImage) return;
    try {
      const compressed = await compressImageToDataUrl(file);
      onUploadImage(compressed);
    } catch {
      // ignore invalid image
    }
  }

  const clampedLevel = Math.max(0, Math.min(1, audioLevel));
  const palette = STATE_PALETTE[state];

  const auraRadius = 86 + clampedLevel * 12;
  const eyeScaleY = blinking ? 0.12 : state === 'listening' ? 1.08 : 1;
  const pupilOffsetY = state === 'planning' ? -2.5 : state === 'listening' ? 0.5 : 0;
  const browOffsetY =
    state === 'listening' || emotion === 'curious'
      ? -3
      : state === 'planning' || emotion === 'focused'
        ? 1.5
        : 0;

  const mouthOpen = state === 'speaking' ? Math.max(3, clampedLevel * 24) : 0;
  const mouthWidth = state === 'speaking' ? 22 + clampedLevel * 10 : 24;

  const barMultipliers = [0.5, 0.85, 1.0, 0.8, 0.45];

  return (
    <div className={`relative flex flex-col items-center justify-center select-none ${className}`}>
      <div
        className="relative flex items-center justify-center rounded-full transition-transform duration-75"
        style={{
          boxShadow: `0 0 ${26 + clampedLevel * 40}px ${palette.glow}`,
          transform: customImageUrl ? `scale(${1 + clampedLevel * 0.045})` : undefined,
        }}
      >
        {customImageUrl ? (
          <div
            className="relative h-44 w-44 overflow-hidden rounded-full border-[3px] bg-slate-900 sm:h-48 sm:w-48"
            style={{ borderColor: palette.ring }}
          >
            <img
              src={customImageUrl}
              alt={`Avatar personalizado en estado ${palette.label}`}
              className="h-full w-full object-cover"
            />
            {/* Audio-reactive equalizer overlay when speaking/listening */}
            {(state === 'speaking' || (state === 'listening' && clampedLevel > 0.05)) && (
              <div
                aria-hidden="true"
                className="absolute inset-x-0 bottom-2.5 flex items-end justify-center gap-1"
              >
                {barMultipliers.map((mult, idx) => (
                  <span
                    key={idx}
                    className="w-1.5 rounded-full transition-all duration-75"
                    style={{
                      height: `${Math.max(5, Math.round(6 + clampedLevel * 22 * mult))}px`,
                      backgroundColor: palette.ring,
                      boxShadow: `0 0 8px ${palette.ring}`,
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <svg
            viewBox="0 0 220 220"
            className="h-44 w-44 sm:h-48 sm:w-48"
            role="img"
            aria-label={`Avatar asistente en estado ${palette.label}`}
          >
            <defs>
              <radialGradient id="avatarBg" cx="50%" cy="40%" r="60%">
                <stop offset="0%" stopColor="#1e293b" />
                <stop offset="100%" stopColor="#0f172a" />
              </radialGradient>
              <linearGradient id="faceGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#334155" />
                <stop offset="100%" stopColor="#1e293b" />
              </linearGradient>
            </defs>

            <circle
              cx="110"
              cy="110"
              r={auraRadius}
              fill="none"
              stroke={palette.ring}
              strokeOpacity={0.28 + clampedLevel * 0.45}
              strokeWidth={2 + clampedLevel * 3}
            />

            <circle
              cx="110"
              cy="110"
              r="80"
              fill="url(#avatarBg)"
              stroke={palette.ring}
              strokeWidth="2.5"
              strokeOpacity="0.85"
            />

            <rect
              x="56"
              y="50"
              width="108"
              height="118"
              rx="46"
              fill="url(#faceGrad)"
              stroke="#475569"
              strokeWidth="1.5"
            />

            <path
              d="M 86 64 Q 110 58 134 64"
              fill="none"
              stroke={palette.ring}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeOpacity="0.7"
            />

            <path
              d={`M 76 ${88 + browOffsetY} Q 88 ${83 + browOffsetY} 99 ${87 + browOffsetY}`}
              fill="none"
              stroke="#cbd5e1"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <path
              d={`M 121 ${87 + browOffsetY} Q 132 ${83 + browOffsetY} 144 ${88 + browOffsetY}`}
              fill="none"
              stroke="#cbd5e1"
              strokeWidth="3"
              strokeLinecap="round"
            />

            <g transform={`translate(88 103) scale(1 ${eyeScaleY})`}>
              <ellipse cx="0" cy="0" rx="8.5" ry="9.5" fill="#0f172a" />
              <circle cx="0" cy={pupilOffsetY} r="4.5" fill={palette.ring} />
              <circle cx="2" cy={pupilOffsetY - 2} r="1.6" fill="#f8fafc" />
            </g>
            <g transform={`translate(132 103) scale(1 ${eyeScaleY})`}>
              <ellipse cx="0" cy="0" rx="8.5" ry="9.5" fill="#0f172a" />
              <circle cx="0" cy={pupilOffsetY} r="4.5" fill={palette.ring} />
              <circle cx="2" cy={pupilOffsetY - 2} r="1.6" fill="#f8fafc" />
            </g>

            {state === 'speaking' ? (
              <rect
                x={110 - mouthWidth / 2}
                y={136 - mouthOpen / 2}
                width={mouthWidth}
                height={Math.max(4, mouthOpen)}
                rx={Math.max(2, mouthOpen / 2)}
                fill="#0f172a"
                stroke={palette.ring}
                strokeWidth="2"
              />
            ) : state === 'planning' ? (
              <path
                d="M 98 138 L 122 136"
                fill="none"
                stroke="#cbd5e1"
                strokeWidth="3"
                strokeLinecap="round"
              />
            ) : (
              <path
                d={
                  emotion === 'happy' || state === 'listening'
                    ? 'M 94 134 Q 110 146 126 134'
                    : 'M 96 136 Q 110 142 124 136'
                }
                fill="none"
                stroke="#cbd5e1"
                strokeWidth="3"
                strokeLinecap="round"
              />
            )}
          </svg>
        )}
      </div>

      {/* Status pill + Avatar image upload/reset controls */}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        <span
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium tracking-wide ${palette.badge}`}
        >
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: palette.ring }}
            aria-hidden="true"
          />
          {palette.label}
        </span>

        {onUploadImage && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-200"
            >
              <ImagePlus className="h-3 w-3" aria-hidden="true" />
              <span>{customImageUrl ? 'Cambiar foto' : 'Subir foto'}</span>
            </button>
          </>
        )}

        {customImageUrl && onResetImage && (
          <button
            type="button"
            onClick={onResetImage}
            aria-label="Volver al avatar SVG por defecto"
            className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>SVG</span>
          </button>
        )}
      </div>
    </div>
  );
}
