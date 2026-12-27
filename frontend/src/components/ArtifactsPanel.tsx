import { FileText, Brain, ShieldCheck, Cpu } from 'lucide-react';

interface ArtifactsPanelProps {
  liveModel: string;
  chatModel: string;
  isLiveConnected: boolean;
}

export function ArtifactsPanel({
  liveModel,
  chatModel,
  isLiveConnected,
}: ArtifactsPanelProps) {
  return (
    <section
      aria-label="Panel de Artefactos"
      className="flex h-full flex-col rounded-2xl border border-slate-800 bg-slate-900/70"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <FileText className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          <span>Panel de Artefactos</span>
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[11px] text-slate-300">
          Hito 1
        </span>
      </div>

      <div className="flex flex-1 flex-col justify-between gap-4 overflow-y-auto p-5">
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <h2 className="text-sm font-semibold text-slate-100">
              Núcleo de Voz y Chat listo
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              En este <strong>Hito 1</strong> ya puedes validar el candado personal, la voz
              bidireccional en tiempo real con interrupciones (<em>barge-in</em>), la
              sincronización labial del avatar y el chat rápido con costo mínimo.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-cyan-300">
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Modelos activos</span>
              </div>
              <dl className="mt-2 space-y-1 text-xs text-slate-400">
                <div className="flex justify-between gap-2">
                  <dt>Voz Live:</dt>
                  <dd className="font-mono text-slate-200">{liveModel}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Chat rápido:</dt>
                  <dd className="font-mono text-slate-200">{chatModel}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Estado WS:</dt>
                  <dd className={isLiveConnected ? 'text-emerald-400' : 'text-slate-400'}>
                    {isLiveConnected ? 'Conectado' : 'En espera'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Protección activa</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                Sesión autenticada con cookie <code className="font-mono">HttpOnly</code> firmada.
                REST y WebSockets bloquean accesos no autorizados antes de llamar a Gemini.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/30 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
              <Brain className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>Próximos hitos en este panel</span>
            </div>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-400">
              <li>
                • <strong>Hito 2:</strong> Planes estructurados en Markdown en segundo plano con{' '}
                <code className="font-mono">gemini-4-neon</code> /{' '}
                <code className="font-mono">gemini-4-carbon</code>, descarga{' '}
                <code className="font-mono">.md</code> y cancelación en vivo.
              </li>
              <li>
                • <strong>Hito 3:</strong> Pestaña de Memoria persistente en Supabase (PostgreSQL) y
                Modo Incógnito.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
