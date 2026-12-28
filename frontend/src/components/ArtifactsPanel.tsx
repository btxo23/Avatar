import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  FileText,
  Brain,
  Users,
  Copy,
  Check,
  Download,
  Square,
  Loader2,
  Sparkles,
  Clock,
  Trash2,
} from 'lucide-react';
import type { AvatarRecord, MemoryCategory, MemoryRecord } from '../lib/api';
import { MemoryPanel } from './MemoryPanel';
import { AvatarCreatorTab } from './AvatarCreatorTab';

export interface PlanArtifact {
  id: string;
  title: string;
  model: string;
  markdown: string;
  status: 'streaming' | 'done' | 'cancelled' | 'error';
  errorMessage?: string;
  createdAt: string;
}

export type RightPanelTab = 'plans' | 'memory' | 'avatars';

interface ArtifactsPanelProps {
  activeTab: RightPanelTab;
  onChangeTab: (tab: RightPanelTab) => void;
  plans: PlanArtifact[];
  activePlanId: string | null;
  memories: MemoryRecord[];
  avatars: AvatarRecord[];
  activeAvatarId: string | null;
  incognito: boolean;
  liveModel: string;
  chatModel: string;
  isLiveConnected: boolean;
  onSelectPlan: (id: string) => void;
  onCancelPlan: (id: string) => void;
  onDeletePlan: (id: string) => Promise<void>;
  onAddMemory: (category: MemoryCategory, content: string) => Promise<void>;
  onUpdateMemory: (id: string, category: MemoryCategory, content: string) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onSaveAvatar: (
    existingId: string | null,
    payload: Partial<AvatarRecord> & { name: string },
    pendingGlbBuffer?: ArrayBuffer | null,
  ) => Promise<void>;
  onActivateAvatar: (id: string) => Promise<void>;
  onDeleteAvatar: (id: string) => Promise<void>;
  onUseAvatarNow?: () => void;
  onOpenGallery?: () => void;
  hideTabs?: boolean;
}

function slugifyFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'plan-estructurado'
  );
}

export function ArtifactsPanel({
  activeTab,
  onChangeTab,
  plans,
  activePlanId,
  memories,
  avatars,
  activeAvatarId,
  incognito,
  liveModel,
  chatModel,
  isLiveConnected,
  onSelectPlan,
  onCancelPlan,
  onDeletePlan,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onSaveAvatar,
  onActivateAvatar,
  onDeleteAvatar,
  onUseAvatarNow,
  onOpenGallery,
  hideTabs = false,
}: ArtifactsPanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activePlan =
    plans.find((p) => p.id === activePlanId) ?? plans[0] ?? null;

  async function handleCopy(plan: PlanArtifact) {
    try {
      await navigator.clipboard.writeText(plan.markdown);
      setCopiedId(plan.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === plan.id ? null : prev)), 2000);
    } catch {
      // clipboard blocked
    }
  }

  function handleDownload(plan: PlanArtifact) {
    const blob = new Blob([plan.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugifyFilename(plan.title)}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <section
      aria-label="Panel de Artefactos, Memoria y Creador de Avatares"
      className="flex h-full flex-col rounded-2xl border border-slate-800 bg-slate-900/70"
    >
      {/* Top Tabs or Clean Mode Header + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5">
        {hideTabs ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            {activeTab === 'plans' && (
              <>
                <FileText className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                <span>Planes estructurados{plans.length > 0 ? ` (${plans.length})` : ''}</span>
              </>
            )}
            {activeTab === 'memory' && (
              <>
                <Brain className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                <span>Memoria persistente{memories.length > 0 ? ` (${memories.length})` : ''}</span>
              </>
            )}
            {activeTab === 'avatars' && (
              <>
                <Users className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                <span>Estudio de Avatares{avatars.length > 0 ? ` (${avatars.length})` : ''}</span>
              </>
            )}
          </div>
        ) : (
          <div role="tablist" aria-label="Vistas del panel derecho" className="flex items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'plans'}
              onClick={() => onChangeTab('plans')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'plans'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Planes{plans.length > 0 ? ` (${plans.length})` : ''}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'memory'}
              onClick={() => onChangeTab('memory')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'memory'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              <Brain className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Memoria{memories.length > 0 ? ` (${memories.length})` : ''}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'avatars'}
              onClick={() => onChangeTab('avatars')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'avatars'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Avatares{avatars.length > 0 ? ` (${avatars.length})` : ''}</span>
            </button>
          </div>
        )}

        {activeTab === 'plans' && activePlan && (
          <div className="flex items-center gap-1.5">
            {activePlan.status === 'streaming' && (
              <button
                type="button"
                onClick={() => onCancelPlan(activePlan.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-200 transition hover:bg-rose-500/25"
              >
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>Cancelar</span>
              </button>
            )}
            <button
              type="button"
              disabled={!activePlan.markdown}
              onClick={() => void handleCopy(activePlan)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
            >
              {copiedId === activePlan.id ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span>Copiado</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copiar</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={!activePlan.markdown}
              onClick={() => handleDownload(activePlan)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>.md</span>
            </button>
            {activePlan.status !== 'streaming' && (
              <button
                type="button"
                onClick={() => void onDeletePlan(activePlan.id)}
                aria-label="Eliminar plan"
                className="rounded-lg border border-slate-800 p-1.5 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Tab Body */}
      {activeTab === 'avatars' ? (
        <AvatarCreatorTab
          avatars={avatars}
          activeAvatarId={activeAvatarId}
          onSaveAvatar={onSaveAvatar}
          onActivateAvatar={onActivateAvatar}
          onDeleteAvatar={onDeleteAvatar}
          onUseNow={onUseAvatarNow}
          onOpenGallery={onOpenGallery}
        />
      ) : activeTab === 'memory' ? (
        <MemoryPanel
          memories={memories}
          incognito={incognito}
          onAddMemory={onAddMemory}
          onUpdateMemory={onUpdateMemory}
          onDeleteMemory={onDeleteMemory}
        />
      ) : (
        <>
          {/* Plan History Strip */}
          {plans.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-800/80 bg-slate-950/40 px-4 py-2">
              <Clock className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
              {plans.map((p) => {
                const isSelected = activePlan?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectPlan(p.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${
                      isSelected
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {p.status === 'streaming' && (
                      <Loader2 className="h-3 w-3 animate-spin text-amber-400" aria-hidden="true" />
                    )}
                    <span className="max-w-44 truncate">{p.title}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Plan Content */}
          <div className="flex-1 overflow-y-auto p-5">
            {activePlan ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-950/70 px-2 py-0.5 font-mono text-cyan-300">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    {activePlan.model}
                  </span>
                  <span>
                    {activePlan.status === 'cancelled'
                      ? 'Cancelado por el usuario'
                      : activePlan.status === 'error'
                        ? 'Error en generación'
                        : activePlan.createdAt}
                  </span>
                </div>

                {activePlan.status === 'error' && activePlan.errorMessage && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
                  >
                    {activePlan.errorMessage}
                  </div>
                )}

                {activePlan.markdown ? (
                  <article className="space-y-3 text-sm leading-relaxed text-slate-200">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        h1: ({ children }) => (
                          <h1 className="border-b border-slate-800 pb-2 text-lg font-bold text-slate-50">
                            {children}
                          </h1>
                        ),
                        h2: ({ children }) => (
                          <h2 className="mt-5 text-base font-semibold text-cyan-300">{children}</h2>
                        ),
                        h3: ({ children }) => (
                          <h3 className="mt-4 text-sm font-semibold text-slate-100">{children}</h3>
                        ),
                        p: ({ children }) => <p className="text-slate-200">{children}</p>,
                        ul: ({ children }) => (
                          <ul className="list-disc space-y-1 pl-5 text-slate-200">{children}</ul>
                        ),
                        ol: ({ children }) => (
                          <ol className="list-decimal space-y-1 pl-5 text-slate-200">{children}</ol>
                        ),
                        li: ({ children }) => <li className="leading-relaxed">{children}</li>,
                        strong: ({ children }) => (
                          <strong className="font-semibold text-white">{children}</strong>
                        ),
                        blockquote: ({ children }) => (
                          <blockquote className="border-l-2 border-cyan-500/60 pl-3 text-slate-300 italic">
                            {children}
                          </blockquote>
                        ),
                        code: ({ children }) => (
                          <code className="rounded bg-slate-950 px-1.5 py-0.5 font-mono text-xs text-cyan-300">
                            {children}
                          </code>
                        ),
                        pre: ({ children }) => (
                          <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs">
                            {children}
                          </pre>
                        ),
                        table: ({ children }) => (
                          <div className="overflow-x-auto rounded-xl border border-slate-800">
                            <table className="w-full border-collapse text-left text-xs">
                              {children}
                            </table>
                          </div>
                        ),
                        thead: ({ children }) => (
                          <thead className="bg-slate-950/90 text-slate-300">{children}</thead>
                        ),
                        th: ({ children }) => (
                          <th className="border-b border-slate-800 px-3 py-2 font-semibold">
                            {children}
                          </th>
                        ),
                        td: ({ children }) => (
                          <td className="border-b border-slate-800/60 px-3 py-2 text-slate-200">
                            {children}
                          </td>
                        ),
                      }}
                    >
                      {activePlan.markdown}
                    </ReactMarkdown>
                  </article>
                ) : activePlan.status === 'streaming' ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300">
                    <Loader2 className="h-4 w-4 animate-spin text-amber-400" aria-hidden="true" />
                    <span>
                      Estructurando <strong>{activePlan.title}</strong> en segundo plano sin
                      interrumpir tu conversación...
                    </span>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Compañero personal + Planes en la nube
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    Conversa libremente sobre tu día, ideas o emociones, o pide un plan estructurado
                    cuando quieras organizar algo. Tus planes y recuerdos se guardan en la nube (salvo
                    que actives <strong>Modo Incógnito</strong> arriba).
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 text-xs text-slate-400">
                    <div className="font-semibold text-cyan-300">Voz + Chat rápido</div>
                    <p className="mt-1 font-mono text-slate-200">{liveModel}</p>
                    <p className="font-mono text-slate-300">{chatModel}</p>
                    <p className="mt-1 text-[11px]">
                      Estado WS:{' '}
                      <span className={isLiveConnected ? 'text-emerald-400' : 'text-slate-500'}>
                        {isLiveConnected ? 'Conectado' : 'En espera'}
                      </span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 text-xs text-slate-400">
                    <div className="font-semibold text-emerald-300">Memoria en la nube</div>
                    <p className="mt-1 text-slate-200">{memories.length} recuerdos guardados</p>
                    <p className="mt-1 text-[11px]">
                      Persistencia activa en Cloudflare D1 · Editable en la pestaña Memoria.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
