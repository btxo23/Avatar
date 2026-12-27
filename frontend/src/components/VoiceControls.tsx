import { Mic, MicOff, PhoneOff, Radio, Sparkles, Volume2 } from 'lucide-react';

export type SelectedModel = 'flash-lite' | 'neon' | 'carbon';
export type ConnectionStatus = 'disconnected' | 'connecting' | 'ready' | 'reconnecting' | 'error';

export const GEMINI_LIVE_VOICES: { id: string; label: string }[] = [
  { id: 'Aoede', label: 'Aoede — Cálida (F)' },
  { id: 'Kore', label: 'Kore — Clara y firme (F)' },
  { id: 'Leda', label: 'Leda — Suave (F)' },
  { id: 'Zephyr', label: 'Zephyr — Enérgica (F)' },
  { id: 'Puck', label: 'Puck — Cercano y animado (M)' },
  { id: 'Charon', label: 'Charon — Sereno (M)' },
  { id: 'Fenrir', label: 'Fenrir — Expresivo (M)' },
  { id: 'Orus', label: 'Orus — Directo (M)' },
];

interface VoiceControlsProps {
  connectionStatus: ConnectionStatus;
  muted: boolean;
  selectedModel: SelectedModel;
  liveVoice: string;
  statusDetail: string | null;
  onToggleVoice: () => void;
  onToggleMute: () => void;
  onSelectModel: (model: SelectedModel) => void;
  onSelectVoice: (voice: string) => void;
}

const MODELS: { id: SelectedModel; label: string; desc: string }[] = [
  { id: 'flash-lite', label: 'Flash-Lite', desc: 'Chat rápido' },
  { id: 'neon', label: 'Neon', desc: 'Plan estándar' },
  { id: 'carbon', label: 'Carbon', desc: 'Plan profundo' },
];

export function VoiceControls({
  connectionStatus,
  muted,
  selectedModel,
  liveVoice,
  statusDetail,
  onToggleVoice,
  onToggleMute,
  onSelectModel,
  onSelectVoice,
}: VoiceControlsProps) {
  const isLive =
    connectionStatus === 'ready' ||
    connectionStatus === 'connecting' ||
    connectionStatus === 'reconnecting';

  const activePlannerLabel = selectedModel === 'carbon' ? 'gemini-4-carbon' : 'gemini-4-neon';

  return (
    <div className="space-y-3">
      {/* Primary Voice Controls */}
      <div className="flex items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={onToggleVoice}
          className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 ${
            isLive
              ? 'bg-rose-500/90 text-white hover:bg-rose-500'
              : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
          }`}
        >
          {isLive ? (
            <>
              <PhoneOff className="h-4 w-4" aria-hidden="true" />
              <span>Terminar voz</span>
            </>
          ) : (
            <>
              <Radio className="h-4 w-4" aria-hidden="true" />
              <span>Hablar en vivo</span>
            </>
          )}
        </button>

        {isLive && (
          <button
            type="button"
            onClick={onToggleMute}
            aria-pressed={muted}
            aria-label={muted ? 'Reactivar micrófono' : 'Silenciar micrófono'}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-sm font-medium transition ${
              muted
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
            }`}
          >
            {muted ? (
              <>
                <MicOff className="h-4 w-4" aria-hidden="true" />
                <span>Silenciado</span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <span>Mic activo</span>
              </>
            )}
          </button>
        )}
      </div>

      {statusDetail && (
        <p className="text-center text-xs text-slate-400" role="status" aria-live="polite">
          {statusDetail}
        </p>
      )}

      {/* Native Gemini Live Voice Selector */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
        <label
          htmlFor="live-voice-select"
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400"
        >
          <Volume2 className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
          <span>Voz Gemini</span>
        </label>
        <select
          id="live-voice-select"
          value={liveVoice}
          onChange={(e) => onSelectVoice(e.target.value)}
          disabled={isLive}
          title={isLive ? 'Termina la llamada actual para cambiar de voz' : 'Elige la voz nativa de Gemini Live'}
          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-100 outline-none focus:border-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {GEMINI_LIVE_VOICES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </div>

      {/* Model Selector (Flash-Lite chat + Neon/Carbon planner) */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2">
        <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-slate-400">
          <span className="inline-flex items-center gap-1">
            <Sparkles className="h-3 w-3 text-cyan-400" aria-hidden="true" />
            Selector de modelo
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            Plan: {activePlannerLabel}
          </span>
        </div>
        <div
          className="grid grid-cols-3 gap-1.5"
          role="radiogroup"
          aria-label="Modelo de texto y planificación"
        >
          {MODELS.map((m) => {
            const active = selectedModel === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onSelectModel(m.id)}
                className={`rounded-lg border px-2 py-1.5 text-left transition ${
                  active
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="text-xs font-semibold">{m.label}</div>
                <div className="truncate text-[10px] opacity-80">{m.desc}</div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
