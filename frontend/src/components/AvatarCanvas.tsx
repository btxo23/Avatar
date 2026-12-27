import { useEffect, useState } from 'react';

export type AvatarState = 'idle' | 'listening' | 'speaking' | 'planning';
export type AvatarEmotion = 'neutral' | 'happy' | 'focused' | 'curious';

export interface AvatarCanvasProps {
  state: AvatarState;
  audioLevel: number;
  emotion?: AvatarEmotion;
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
    glow: 'rgba(56, 189, 248, 0.35)',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    label: 'Hablando',
  },
  planning: {
    ring: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.30)',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    label: 'Planificando',
  },
};

/**
 * Decoupled 2D SVG Avatar component ($0 server cost).
 * Clean props interface (state, audioLevel, emotion) allows swapping this SVG
 * later for a Rive (.riv) or Three.js (.glb) renderer without touching parent code.
 */
export function AvatarCanvas({
  state,
  audioLevel,
  emotion = 'neutral',
  className = '',
}: AvatarCanvasProps) {
  const [blinking, setBlinking] = useState(false);

  // Natural periodic eye blink
  useEffect(() => {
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
  }, []);

  const clampedLevel = Math.max(0, Math.min(1, audioLevel));
  const palette = STATE_PALETTE[state];

  // Dynamic geometry driven by audioLevel and state
  const auraRadius = 86 + clampedLevel * 12;
  const eyeScaleY = blinking ? 0.12 : state === 'listening' ? 1.08 : 1;
  const pupilOffsetY = state === 'planning' ? -2.5 : state === 'listening' ? 0.5 : 0;
  const browOffsetY =
    state === 'listening' || emotion === 'curious'
      ? -3
      : state === 'planning' || emotion === 'focused'
        ? 1.5
        : 0;

  // Mouth animation: smooth vertical aperture synced to AnalyserNode audioLevel
  const mouthOpen = state === 'speaking' ? Math.max(3, clampedLevel * 24) : 0;
  const mouthWidth = state === 'speaking' ? 22 + clampedLevel * 10 : 24;

  return (
    <div className={`relative flex flex-col items-center justify-center select-none ${className}`}>
      <div
        className="relative flex items-center justify-center rounded-full transition-shadow duration-300"
        style={{
          boxShadow: `0 0 ${28 + clampedLevel * 34}px ${palette.glow}`,
        }}
      >
        <svg
          viewBox="0 0 220 220"
          className="h-44 w-44 sm:h-52 sm:w-52"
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

          {/* Outer audio-reactive ring */}
          <circle
            cx="110"
            cy="110"
            r={auraRadius}
            fill="none"
            stroke={palette.ring}
            strokeOpacity={0.28 + clampedLevel * 0.45}
            strokeWidth={2 + clampedLevel * 3}
          />

          {/* Main medallion */}
          <circle
            cx="110"
            cy="110"
            r="80"
            fill="url(#avatarBg)"
            stroke={palette.ring}
            strokeWidth="2.5"
            strokeOpacity="0.85"
          />

          {/* Stylized head silhouette */}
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

          {/* Subtle forehead accent visor */}
          <path
            d="M 86 64 Q 110 58 134 64"
            fill="none"
            stroke={palette.ring}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeOpacity="0.7"
          />

          {/* Eyebrows */}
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

          {/* Eyes */}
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

          {/* Mouth: dynamic audio-reactive aperture when speaking, expressive curve otherwise */}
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
      </div>

      <span
        className={`mt-3 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium tracking-wide ${palette.badge}`}
      >
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: palette.ring }}
          aria-hidden="true"
        />
        {palette.label}
      </span>
    </div>
  );
}
