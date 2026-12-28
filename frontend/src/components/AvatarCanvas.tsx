import { ChangeEvent, PointerEvent, useEffect, useRef, useState } from 'react';
import { ImagePlus, RotateCcw, SlidersHorizontal, Check } from 'lucide-react';
import type { AvatarMouthConfig, AvatarPreset3D, AvatarType } from '../lib/api';
import { Avatar3DCanvas, type AvatarCameraConfig, DEFAULT_PRESET_3D } from './Avatar3DCanvas';

export type AvatarState = 'idle' | 'listening' | 'speaking' | 'planning';
export type AvatarEmotion = 'neutral' | 'happy' | 'focused' | 'curious';

export const DEFAULT_MOUTH_CONFIG: AvatarMouthConfig = {
  x: 0.5,
  y: 0.68,
  width: 0.24,
  mode: 'jaw',
};

export interface AvatarCanvasProps {
  state: AvatarState;
  audioLevel: number;
  emotion?: AvatarEmotion;
  avatarType?: AvatarType;
  customImageUrl?: string | null;
  mouthConfig?: AvatarMouthConfig;
  preset3d?: AvatarPreset3D | null;
  modelBuffer?: ArrayBuffer | null;
  onUploadImage?: (compressedDataUrl: string) => void;
  onResetImage?: () => void;
  onChangeMouthConfig?: (config: AvatarMouthConfig) => void;
  onCameraChange?: (cam: AvatarCameraConfig) => void;
  size?: 'default' | 'hero' | 'immersive';
  interactive3d?: boolean;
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

const CANVAS_SIZE = 384;

function compressImageToDataUrl(file: File, maxSize = CANVAS_SIZE): Promise<string> {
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
        let dataUrl = canvas.toDataURL('image/webp', 0.84);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Draws the user-uploaded photo onto a 2D canvas with real-time 60 FPS mouth animation:
 * - 'jaw' mode: shifts a feathered lower-lip/chin region downward proportional to audioLevel
 *   over a soft dark mouth cavity (best for real photos & portraits).
 * - 'cartoon' mode: renders a crisp expressive mouth aperture over the image when speaking
 *   (best for illustrations, anime, or 2D characters).
 */
function renderPhotoWithLipSync(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  mouth: AvatarMouthConfig,
  level: number,
  calibrating: boolean,
  ringColor: string,
) {
  const S = CANVAS_SIZE;
  ctx.clearRect(0, 0, S, S);
  ctx.drawImage(img, 0, 0, S, S);

  const mx = mouth.x * S;
  const my = mouth.y * S;
  const rx = (mouth.width * S) / 2;
  const effectiveOpen = Math.max(0, Math.min(1, level));

  if (effectiveOpen > 0.025) {
    if (mouth.mode === 'jaw') {
      const openPx = Math.max(2, effectiveOpen * rx * 0.78);

      // 1. Soft dark mouth cavity behind the moving jaw
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(mx, my + openPx * 0.35, rx * 0.88, openPx * 0.65 + 2, 0, 0, Math.PI * 2);
      const cavityGrad = ctx.createRadialGradient(
        mx,
        my + openPx * 0.35,
        1,
        mx,
        my + openPx * 0.35,
        rx,
      );
      cavityGrad.addColorStop(0, 'rgba(24, 10, 14, 0.92)');
      cavityGrad.addColorStop(0.68, 'rgba(38, 16, 20, 0.72)');
      cavityGrad.addColorStop(1, 'rgba(38, 16, 20, 0)');
      ctx.fillStyle = cavityGrad;
      ctx.fill();
      ctx.restore();

      // 2. Feathered lower-lip & chin slice shifted downward
      const jawHeight = rx * 1.45;
      const jawWidth = rx * 1.45;
      const offscreen = document.createElement('canvas');
      offscreen.width = S;
      offscreen.height = S;
      const octx = offscreen.getContext('2d');
      if (octx) {
        octx.drawImage(img, 0, 0, S, S);
        octx.globalCompositeOperation = 'destination-in';
        const maskGrad = octx.createRadialGradient(
          mx,
          my + jawHeight * 0.45,
          rx * 0.15,
          mx,
          my + jawHeight * 0.45,
          jawWidth,
        );
        maskGrad.addColorStop(0, 'rgba(0,0,0,1)');
        maskGrad.addColorStop(0.62, 'rgba(0,0,0,0.9)');
        maskGrad.addColorStop(1, 'rgba(0,0,0,0)');
        octx.fillStyle = maskGrad;
        octx.fillRect(mx - jawWidth, my - 1, jawWidth * 2, jawHeight * 1.6);

        // Clip cleanly so only pixels at/below mouth line move down
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, my + openPx * 0.45, S, S - (my + openPx * 0.45));
        ctx.clip();
        ctx.drawImage(offscreen, 0, openPx);
        ctx.restore();
      }
    } else {
      // 'cartoon' mode: expressive stylized open mouth synced to audioLevel
      const openRy = Math.max(4, effectiveOpen * rx * 0.72);
      const openRx = rx * (0.78 + effectiveOpen * 0.25);

      ctx.save();
      ctx.beginPath();
      ctx.ellipse(mx, my + openRy * 0.25, openRx, openRy, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#230d14';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.75)';
      ctx.stroke();

      // Subtle tongue highlight inside mouth
      if (openRy > 8) {
        ctx.save();
        ctx.clip();
        ctx.beginPath();
        ctx.ellipse(mx, my + openRy * 0.95, openRx * 0.65, openRy * 0.55, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#e1647d';
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }
  }

  // Calibration guide overlay when user is positioning the mouth
  if (calibrating) {
    ctx.save();
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.ellipse(mx, my, rx, Math.max(10, rx * 0.42), 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = ringColor;
    ctx.beginPath();
    ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Decoupled Avatar component ($0 server cost).
 * Supports BOTH the default 2D SVG avatar and ANY user-uploaded image
 * with real-time 60 FPS Canvas lip-sync, customizable mouth position, and aura glow.
 */
export function AvatarCanvas({
  state,
  audioLevel,
  emotion = 'neutral',
  avatarType,
  customImageUrl = null,
  mouthConfig = DEFAULT_MOUTH_CONFIG,
  preset3d = null,
  modelBuffer = null,
  onUploadImage,
  onResetImage,
  onChangeMouthConfig,
  onCameraChange,
  size = 'default',
  interactive3d = false,
  className = '',
}: AvatarCanvasProps) {
  const is3D = avatarType === '3d-custom' || avatarType === '3d-file';
  const showPhoto = !is3D && Boolean(customImageUrl);
  const isImmersive = size === 'immersive';
  const [blinking, setBlinking] = useState(false);
  const [calibrating, setCalibrating] = useState(false);
  const [previewPhase, setPreviewPhase] = useState(0);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef(false);

  // Load uploaded image into HTMLImageElement for fast 60 FPS Canvas redraws
  useEffect(() => {
    if (!customImageUrl) {
      setLoadedImg(null);
      setCalibrating(false);
      return;
    }
    const img = new Image();
    img.onload = () => setLoadedImg(img);
    img.src = customImageUrl;
  }, [customImageUrl]);

  // Animated test pulse while user is calibrating mouth placement
  useEffect(() => {
    if (!calibrating) {
      setPreviewPhase(0);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const loop = (now: number) => {
      const t = (now - start) / 180;
      setPreviewPhase(0.45 + 0.4 * Math.sin(t));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [calibrating]);

  // Natural periodic eye blink for SVG mode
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

  const clampedLevel = Math.max(0, Math.min(1, audioLevel));
  const palette = STATE_PALETTE[state];
  const effectiveMouthLevel = calibrating
    ? previewPhase
    : state === 'speaking'
      ? clampedLevel
      : 0;

  // Render uploaded photo + real-time lip-sync onto Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !loadedImg) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderPhotoWithLipSync(
      ctx,
      loadedImg,
      mouthConfig,
      effectiveMouthLevel,
      calibrating,
      palette.ring,
    );
  }, [loadedImg, mouthConfig, effectiveMouthLevel, calibrating, palette.ring]);

  function updateMouthFromPointer(e: PointerEvent<HTMLCanvasElement>) {
    if (!calibrating || !onChangeMouthConfig || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = Math.max(0.15, Math.min(0.85, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0.2, Math.min(0.88, (e.clientY - rect.top) / rect.height));
    onChangeMouthConfig({ ...mouthConfig, x, y });
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadImage) return;
    try {
      const compressed = await compressImageToDataUrl(file);
      onUploadImage(compressed);
      setCalibrating(true);
    } catch {
      // ignore invalid image
    }
  }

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

  const dimClass =
    size === 'immersive'
      ? is3D
        ? 'h-full w-full'
        : 'h-[62vmin] w-[62vmin] max-h-[540px] max-w-[540px]'
      : size === 'hero'
        ? 'h-56 w-56 sm:h-64 sm:w-64 lg:h-72 lg:w-72'
        : 'h-44 w-44 sm:h-48 sm:w-48';

  if (isImmersive && is3D) {
    return (
      <div className={`relative h-full w-full select-none ${className}`}>
        <Avatar3DCanvas
          mode={avatarType === '3d-file' ? '3d-file' : '3d-custom'}
          preset3d={preset3d ?? DEFAULT_PRESET_3D}
          modelBuffer={modelBuffer}
          state={state}
          audioLevel={clampedLevel}
          sizeClass="h-full w-full"
          interactive={interactive3d}
          frameless
          onCameraChange={onCameraChange}
        />
      </div>
    );
  }

  return (
    <div className={`relative flex flex-col items-center justify-center select-none ${className}`}>
      <div
        className="relative flex items-center justify-center rounded-full transition-transform duration-75"
        style={{
          boxShadow: `0 0 ${(isImmersive ? 48 : 26) + clampedLevel * (isImmersive ? 70 : 40)}px ${palette.glow}`,
          transform: customImageUrl && !calibrating ? `scale(${1 + clampedLevel * 0.03})` : undefined,
        }}
      >
        {is3D ? (
          <div
            className={`relative ${dimClass} overflow-hidden rounded-full border-[3px] bg-slate-950`}
            style={{ borderColor: palette.ring }}
          >
            <Avatar3DCanvas
              mode={avatarType === '3d-file' ? '3d-file' : '3d-custom'}
              preset3d={preset3d ?? DEFAULT_PRESET_3D}
              modelBuffer={modelBuffer}
              state={state}
              audioLevel={clampedLevel}
              sizeClass="h-full w-full"
              interactive={interactive3d}
              onCameraChange={onCameraChange}
            />
          </div>
        ) : showPhoto ? (
          <div
            className={`relative ${dimClass} overflow-hidden rounded-full border-[3px] bg-slate-900`}
            style={{ borderColor: palette.ring }}
          >
            <canvas
              ref={canvasRef}
              width={CANVAS_SIZE}
              height={CANVAS_SIZE}
              onPointerDown={(e) => {
                if (!calibrating) return;
                draggingRef.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                updateMouthFromPointer(e);
              }}
              onPointerMove={(e) => {
                if (!draggingRef.current) return;
                updateMouthFromPointer(e);
              }}
              onPointerUp={() => {
                draggingRef.current = false;
              }}
              className={`h-full w-full touch-none ${calibrating ? 'cursor-crosshair' : ''}`}
              aria-label={`Avatar personalizado en estado ${palette.label}`}
            />
          </div>
        ) : (
          <svg
            viewBox="0 0 220 220"
            className={dimClass}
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

      {/* Status pill + Avatar image upload / mouth calibration controls */}
      {/* Status Pill + Quick Photo Actions (hidden in immersive mode) */}
      {!isImmersive && (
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

        {showPhoto && onChangeMouthConfig && (
          <button
            type="button"
            onClick={() => setCalibrating((prev) => !prev)}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
              calibrating
                ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200'
            }`}
          >
            {calibrating ? (
              <>
                <Check className="h-3 w-3" aria-hidden="true" />
                <span>Listo</span>
              </>
            ) : (
              <>
                <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                <span>Ajustar boca</span>
              </>
            )}
          </button>
        )}

        {showPhoto && onResetImage && (
          <button
            type="button"
            onClick={onResetImage}
            aria-label="Volver al avatar por defecto"
            className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>SVG</span>
          </button>
        )}
      </div>
      )}

      {/* Inline Mouth Calibration Controls */}
      {!isImmersive && showPhoto && calibrating && onChangeMouthConfig && (
        <div className="mt-3 w-full max-w-xs space-y-2 rounded-xl border border-cyan-500/30 bg-slate-950/80 p-3 text-xs">
          <p className="text-[11px] text-cyan-200">
            Toca o arrastra sobre la foto para ubicar la boca.
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onChangeMouthConfig({ ...mouthConfig, mode: 'jaw' })}
              className={`rounded-lg border py-1 text-[11px] font-medium transition ${
                mouthConfig.mode === 'jaw'
                  ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-slate-900 text-slate-400'
              }`}
            >
              Mandíbula (foto)
            </button>
            <button
              type="button"
              onClick={() => onChangeMouthConfig({ ...mouthConfig, mode: 'cartoon' })}
              className={`rounded-lg border py-1 text-[11px] font-medium transition ${
                mouthConfig.mode === 'cartoon'
                  ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-slate-900 text-slate-400'
              }`}
            >
              Boca animada (dibujo)
            </button>
          </div>
          <label className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
            <span>Ancho</span>
            <input
              type="range"
              min={0.12}
              max={0.44}
              step={0.01}
              value={mouthConfig.width}
              onChange={(e) =>
                onChangeMouthConfig({ ...mouthConfig, width: Number(e.target.value) })
              }
              className="w-36 accent-cyan-400"
            />
          </label>
        </div>
      )}
    </div>
  );
}
