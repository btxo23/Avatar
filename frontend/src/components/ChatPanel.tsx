import { FormEvent, useEffect, useRef, useState } from 'react';
import { Send, MessageSquare, AudioLines, Sparkles, Loader2 } from 'lucide-react';

export interface TimelineMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  source: 'chat' | 'voice';
  speakerName?: string;
}

interface ChatPanelProps {
  messages: TimelineMessage[];
  sending: boolean;
  isLiveConnected: boolean;
  incognito: boolean;
  extractingMemories: boolean;
  memoryToast: string | null;
  onSendMessage: (text: string) => void;
  onSaveLearnings: () => void;
}

export function ChatPanel({
  messages,
  sending,
  isLiveConnected,
  incognito,
  extractingMemories,
  memoryToast,
  onSendMessage,
  onSaveLearnings,
}: ChatPanelProps) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    onSendMessage(trimmed);
    setDraft('');
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
          <MessageSquare className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
          <span>Conversación</span>
        </div>

        <div className="flex items-center gap-2">
          {memoryToast && (
            <span className="text-[11px] font-medium text-emerald-300" role="status">
              {memoryToast}
            </span>
          )}
          <button
            type="button"
            onClick={onSaveLearnings}
            disabled={incognito || extractingMemories || messages.length === 0}
            title={
              incognito
                ? 'Desactiva Modo Incógnito para guardar aprendizajes'
                : 'Extraer y guardar recuerdos importantes de esta conversación'
            }
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-cyan-500/40 hover:text-cyan-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {extractingMemories ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3 w-3 text-cyan-400" aria-hidden="true" />
            )}
            <span>Guardar aprendizajes</span>
          </button>
        </div>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-y-contain p-4">
        {messages.length === 0 ? (
          <div className="flex h-full min-h-28 flex-col items-center justify-center text-center text-xs text-slate-500">
            <p>Pulsa &ldquo;Hablar en vivo&rdquo; para conversar de lo que quieras</p>
            <p className="mt-1">o escribe abajo para chatear con tu avatar.</p>
          </div>
        ) : (
          messages.map((msg) => {
            const label =
              msg.role === 'user' ? 'Tú' : msg.speakerName?.trim() || 'Asistente';
            return (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'border border-cyan-500/30 bg-cyan-500/20 text-cyan-50'
                      : 'border border-slate-700/60 bg-slate-800/90 text-slate-100'
                  }`}
                >
                  <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold tracking-wide">
                    <span
                      className={
                        msg.role === 'user' ? 'text-cyan-200' : 'text-cyan-300'
                      }
                    >
                      {label}
                    </span>
                    {msg.source === 'voice' && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-medium uppercase tracking-wider text-slate-400">
                        <AudioLines className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>Voz</span>
                      </span>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                </div>
              </div>
            );
          })
        )}
      </div>

      <form onSubmit={handleSubmit} className="border-t border-slate-800 p-3">
        <div className="flex items-center gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Escribe un mensaje
          </label>
          <input
            id="chat-input"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              isLiveConnected
                ? 'Escribe un mensaje a la sesión en vivo...'
                : 'Cuéntame cómo va tu día o pide un plan...'
            }
            disabled={sending}
            className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-slate-100 placeholder-slate-500 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/20 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="Enviar mensaje"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500 text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}
