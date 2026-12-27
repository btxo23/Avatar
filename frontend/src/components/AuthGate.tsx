import { FormEvent, useRef, useState } from 'react';
import { Lock, ArrowRight, AlertCircle } from 'lucide-react';
import { loginWithAccessKey } from '../lib/api';

interface AuthGateProps {
  configured: boolean;
  onAuthenticated: () => void;
}

export function AuthGate({ configured, onAuthenticated }: AuthGateProps) {
  const [accessKey, setAccessKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!accessKey.trim()) {
      setError('Ingresa tu clave personal de acceso.');
      inputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await loginWithAccessKey(accessKey);
      setAccessKey('');
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
      inputRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-950 px-4 py-12">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-2xl backdrop-blur">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-lg font-semibold text-slate-100">Asistente Personal</h1>
          <p className="mt-1 text-sm text-slate-400">
            Acceso privado protegido por clave personal.
          </p>
        </div>

        {!configured && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Falta configurar <code className="font-mono">APP_ACCESS_KEY</code> en el backend.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label
              htmlFor="access-key-input"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Clave de acceso
            </label>
            <input
              ref={inputRef}
              id="access-key-input"
              type="password"
              autoComplete="current-password"
              required
              value={accessKey}
              onChange={(e) => {
                setAccessKey(e.target.value);
                if (error) setError(null);
              }}
              aria-invalid={error ? 'true' : 'false'}
              aria-describedby={error ? 'access-key-error' : undefined}
              placeholder="Ingresa tu clave..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/20"
            />
            {error && (
              <p
                id="access-key-error"
                role="alert"
                className="mt-2 flex items-center gap-1.5 text-xs text-rose-400"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || !configured}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>{submitting ? 'Verificando...' : 'Desbloquear'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </main>
  );
}
