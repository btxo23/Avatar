import { useState } from 'react';
import { Calendar, Mail, CheckSquare, X, Loader2, ExternalLink, CheckCircle2 } from 'lucide-react';
import {
  createCalendarEvent,
  createGoogleTask,
  sendGmailMessage,
} from '../services/googleAuth';

export interface PendingWorkspaceAction {
  actionId: string;
  name: 'agendar_evento_calendar' | 'preparar_correo_gmail' | 'crear_tarea_google';
  args: Record<string, unknown>;
}

interface WorkspaceConfirmModalProps {
  action: PendingWorkspaceAction;
  googleClientId: string | null;
  onComplete: (result: { status: 'ok' | 'cancelled' | 'error'; detail: string }) => void;
}

export function WorkspaceConfirmModal({
  action,
  googleClientId,
  onComplete,
}: WorkspaceConfirmModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Editable fields so user can tweak before confirming
  const [title, setTitle] = useState(String(action.args.titulo ?? ''));
  const [startIso, setStartIso] = useState(String(action.args.inicio_iso ?? ''));
  const [endIso, setEndIso] = useState(String(action.args.fin_iso ?? ''));
  const [description, setDescription] = useState(
    String(action.args.descripcion ?? action.args.notas ?? ''),
  );
  const [to, setTo] = useState(String(action.args.para ?? ''));
  const [subject, setSubject] = useState(String(action.args.asunto ?? ''));
  const [bodyText, setBodyText] = useState(String(action.args.cuerpo ?? ''));
  const [dueIso, setDueIso] = useState(String(action.args.fecha_limite_iso ?? ''));

  const meta =
    action.name === 'agendar_evento_calendar'
      ? { label: 'Crear evento en Google Calendar', icon: Calendar, accent: 'text-cyan-300' }
      : action.name === 'preparar_correo_gmail'
        ? { label: 'Enviar correo por Gmail', icon: Mail, accent: 'text-rose-300' }
        : { label: 'Crear tarea en Google Tasks', icon: CheckSquare, accent: 'text-emerald-300' };

  const Icon = meta.icon;

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);
    try {
      if (action.name === 'agendar_evento_calendar') {
        const res = await createCalendarEvent(
          { title, startIso, endIso, description },
          googleClientId,
        );
        onComplete({
          status: 'ok',
          detail: `Evento "${title}" agendado en Google Calendar.${res.htmlLink ? ` (${res.htmlLink})` : ''}`,
        });
      } else if (action.name === 'preparar_correo_gmail') {
        await sendGmailMessage({ to, subject, bodyText }, googleClientId);
        onComplete({
          status: 'ok',
          detail: `Correo enviado a ${to} con asunto "${subject}".`,
        });
      } else {
        await createGoogleTask(
          { title, notes: description, dueIso: dueIso || undefined },
          googleClientId,
        );
        onComplete({
          status: 'ok',
          detail: `Tarea "${title}" creada en Google Tasks.`,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error ejecutando acción en Google Workspace.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="workspace-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Icon className={`h-5 w-5 shrink-0 ${meta.accent}`} aria-hidden="true" />
            <div>
              <h2 id="workspace-modal-title" className="text-sm font-semibold text-slate-100">
                {meta.label}
              </h2>
              <p className="text-[11px] text-slate-400">
                1 elemento afectado · Revisa antes de confirmar
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onComplete({ status: 'cancelled', detail: 'Cancelado por el usuario.' })}
            aria-label="Cerrar"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          {action.name === 'agendar_evento_calendar' && (
            <>
              <div>
                <label className="mb-1 block text-slate-400">Título</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-slate-400">Inicio (ISO)</label>
                  <input
                    value={startIso}
                    onChange={(e) => setStartIso(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-[11px] text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">Fin (ISO)</label>
                  <input
                    value={endIso}
                    onChange={(e) => setEndIso(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-[11px] text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Descripción</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
            </>
          )}

          {action.name === 'preparar_correo_gmail' && (
            <>
              <div>
                <label className="mb-1 block text-slate-400">Para</label>
                <input
                  type="email"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Asunto</label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Mensaje</label>
                <textarea
                  rows={4}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
            </>
          )}

          {action.name === 'crear_tarea_google' && (
            <>
              <div>
                <label className="mb-1 block text-slate-400">Título de la tarea</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Notas</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Fecha límite (opcional ISO)</label>
                <input
                  value={dueIso}
                  onChange={(e) => setDueIso(e.target.value)}
                  placeholder="2026-12-30T18:00:00Z"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-100"
                />
              </div>
            </>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-200"
            >
              {error}
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => onComplete({ status: 'cancelled', detail: 'Cancelado por el usuario.' })}
            className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            <span>Confirmar</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface WorkspaceConnectModalProps {
  googleClientId: string | null;
  connected: boolean;
  onSaveClientId: (clientId: string) => Promise<void>;
  onAuthorize: () => Promise<void>;
  onDisconnect: () => void;
  onClose: () => void;
}

export function WorkspaceConnectModal({
  googleClientId,
  connected,
  onSaveClientId,
  onAuthorize,
  onDisconnect,
  onClose,
}: WorkspaceConnectModalProps) {
  const [draftClientId, setDraftClientId] = useState(googleClientId ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  async function handleSaveAndConnect() {
    setBusy(true);
    setErr(null);
    try {
      const clean = draftClientId.trim();
      if (clean && clean !== (googleClientId ?? '')) {
        await onSaveClientId(clean);
      }
      await onAuthorize();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo conectar Google Workspace.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ws-connect-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="ws-connect-title" className="text-sm font-semibold text-slate-100">
            Conexión Google Workspace (Gratis)
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-slate-400">
          Permite que tu asistente agende eventos en <strong>Google Calendar</strong>, envíe correos
          por <strong>Gmail</strong> y cree <strong>Google Tasks</strong> (siempre pidiéndote
          confirmación en pantalla antes de ejecutar nada).
        </p>

        {connected ? (
          <div className="mt-4 space-y-3">
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Google Workspace conectado en esta sesión (Calendar, Gmail y Tasks).</span>
            </div>
            <button
              type="button"
              onClick={() => {
                onDisconnect();
                onClose();
              }}
              className="w-full rounded-xl border border-rose-500/40 bg-rose-500/10 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
            >
              Desconectar Google Workspace
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div>
              <label htmlFor="google-cid-input" className="mb-1 block text-xs font-medium text-slate-300">
                Google OAuth Web Client ID (público)
              </label>
              <input
                id="google-cid-input"
                type="text"
                value={draftClientId}
                onChange={(e) => setDraftClientId(e.target.value)}
                placeholder="123456789-xxxx.apps.googleusercontent.com"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-cyan-400"
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                En{' '}
                <a
                  href="https://console.cloud.google.com/auth/clients?project=gen-lang-client-0336105432&utm_source=antigravity"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-cyan-300 underline"
                >
                  Google Cloud Clients <ExternalLink className="h-3 w-3" />
                </a>{' '}
                crea un <em>Web application client</em> con origen autorizado{' '}
                <code className="rounded bg-slate-950 px-1 text-slate-200">{origin}</code> y
                agrégalo en{' '}
                <a
                  href="https://console.cloud.google.com/auth/audience?project=gen-lang-client-0336105432&utm_source=antigravity"
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-300 underline"
                >
                  Audience (Test Users)
                </a>
                .
              </p>
            </div>

            {err && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200"
              >
                {err}
              </div>
            )}

            <button
              type="button"
              disabled={busy || !draftClientId.trim()}
              onClick={() => void handleSaveAndConnect()}
              className="gsi-material-button flex w-full items-center justify-center gap-3 rounded-xl border border-neutral-600 bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-neutral-800 disabled:opacity-40"
            >
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="h-5 w-5 shrink-0"
                aria-hidden="true"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l7.98 6.19C12.43 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>{busy ? 'Conectando...' : 'Autorizar Google Workspace'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
