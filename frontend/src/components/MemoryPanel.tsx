import { FormEvent, useState } from 'react';
import { Brain, Plus, Pencil, Trash2, Check, X, EyeOff } from 'lucide-react';
import type { MemoryCategory, MemoryRecord } from '../lib/api';

interface MemoryPanelProps {
  memories: MemoryRecord[];
  incognito: boolean;
  onAddMemory: (category: MemoryCategory, content: string) => Promise<void>;
  onUpdateMemory: (id: string, category: MemoryCategory, content: string) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
}

const CATEGORY_META: Record<MemoryCategory, { label: string; badge: string }> = {
  personal: {
    label: 'Personal',
    badge: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200',
  },
  emociones: {
    label: 'Emociones',
    badge: 'border-rose-500/35 bg-rose-500/10 text-rose-200',
  },
  objetivos: {
    label: 'Objetivos',
    badge: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
  },
  preferencias: {
    label: 'Preferencias',
    badge: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200',
  },
  otro: {
    label: 'Otro',
    badge: 'border-slate-600 bg-slate-800 text-slate-300',
  },
};

const CATEGORIES: MemoryCategory[] = ['personal', 'emociones', 'objetivos', 'preferencias', 'otro'];

export function MemoryPanel({
  memories,
  incognito,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
}: MemoryPanelProps) {
  const [newCategory, setNewCategory] = useState<MemoryCategory>('personal');
  const [newContent, setNewContent] = useState('');
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<MemoryCategory>('personal');
  const [editContent, setEditContent] = useState('');

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const trimmed = newContent.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await onAddMemory(newCategory, trimmed);
      setNewContent('');
    } finally {
      setSaving(false);
    }
  }

  function startEdit(m: MemoryRecord) {
    setEditingId(m.id);
    setEditCategory(m.category);
    setEditContent(m.content);
  }

  async function handleSaveEdit(id: string) {
    const trimmed = editContent.trim();
    if (!trimmed) return;
    await onUpdateMemory(id, editCategory, trimmed);
    setEditingId(null);
  }

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
      {incognito && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-violet-500/40 bg-violet-500/10 p-3 text-xs text-violet-200"
        >
          <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
          <span>
            <strong>Modo Incógnito activo:</strong> el asistente no está leyendo tus recuerdos ni
            guardará nada de esta conversación.
          </span>
        </div>
      )}

      {/* Manual add form */}
      <form
        onSubmit={handleCreate}
        className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="new-memory-input" className="text-xs font-semibold text-slate-200">
            Añadir recuerdo manualmente
          </label>
          <select
            aria-label="Categoría del recuerdo"
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 outline-none focus:border-cyan-400"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_META[c].label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex gap-2">
          <input
            id="new-memory-input"
            type="text"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            placeholder="Ej: Me gusta hablar relajado en la noche, estoy aprendiendo..."
            className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-cyan-400"
          />
          <button
            type="submit"
            disabled={saving || !newContent.trim()}
            className="inline-flex items-center gap-1 rounded-xl bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Agregar</span>
          </button>
        </div>
      </form>

      {/* Memory list */}
      {memories.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 p-8 text-center">
          <Brain className="mb-2 h-6 w-6 text-slate-600" aria-hidden="true" />
          <p className="text-xs font-medium text-slate-300">Todavía no hay recuerdos guardados</p>
          <p className="mt-1 max-w-xs text-[11px] text-slate-500">
            Al terminar una conversación o pulsar &ldquo;Guardar aprendizajes&rdquo;, el asistente
            destilará aquí los hechos, preferencias y emociones importantes.
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {memories.map((m) => {
            const meta = CATEGORY_META[m.category] ?? CATEGORY_META.otro;
            const isEditing = editingId === m.id;
            return (
              <li
                key={m.id}
                className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 transition hover:border-slate-700"
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <select
                        aria-label="Editar categoría"
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 outline-none"
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {CATEGORY_META[c].label}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(m.id)}
                          aria-label="Guardar cambio"
                          className="rounded-lg bg-emerald-500/20 p-1.5 text-emerald-300 hover:bg-emerald-500/30"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancelar edición"
                          className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-slate-200"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <textarea
                      rows={2}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
                    />
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <span
                        className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-medium ${meta.badge}`}
                      >
                        {meta.label}
                      </span>
                      <p className="text-xs leading-relaxed text-slate-200">{m.content}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => startEdit(m)}
                        aria-label="Editar recuerdo"
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteMemory(m.id)}
                        aria-label="Borrar recuerdo"
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
