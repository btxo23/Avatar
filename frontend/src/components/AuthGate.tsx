import { FormEvent, useRef, useState } from 'react';
import { Lock, ArrowRight, AlertCircle, Sparkles, KeyRound } from 'lucide-react';
import { getApiBaseUrl, loginWithAccessKey, loginWithGoogleToken } from '../lib/api';
import { getAccessToken } from '../services/googleAuth';

interface AuthGateProps {
  configured: boolean;
  googleClientId?: string | null;
  googleOauthEnabled?: boolean;
  onAuthenticated: () => void;
}

export function AuthGate({
  configured,
  googleClientId,
  googleOauthEnabled,
  onAuthenticated,
}: AuthGateProps) {
  const [accessKey, setAccessKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showKeyForm, setShowKeyForm] = useState(!googleClientId);
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleGoogleLogin() {
    setError(null);
    // 1. Full OAuth 2.0 Authorization Code flow (permanent offline refresh_token across all devices)
    if (googleOauthEnabled) {
      setGoogleLoading(true);
      window.location.href = `${getApiBaseUrl()}/api/auth/google/start`;
      return;
    }

    // 2. Fallback: GIS popup login (connects Google account + Workspace in 1 click)
    if (!googleClientId) {
      setError('Falta configurar el Client ID de Google.');
      return;
    }
    setGoogleLoading(true);
    try {
      const token = await getAccessToken({
        interactive: true,
        clientId: googleClientId,
        scopeOverride: 'openid email profile',
      });
      await loginWithGoogleToken(token, 3500);
      onAuthenticated();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo iniciar sesión con Google. Revisa los permisos de pop-up.',
      );
    } finally {
      setGoogleLoading(false);
    }
  }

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
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-lg font-semibold text-slate-100">Avatar Personal</h1>
          <p className="mt-1 text-xs text-slate-400">
            Inicia sesión con tu cuenta de Google para cargar tus avatares, recuerdos y conectar tu
            Google Workspace automáticamente.
          </p>
        </div>

        {!configured && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Falta configurar el acceso en el backend (<code className="font-mono">APP_ACCESS_KEY</code> o Google OAuth).
            </span>
          </div>
        )}

        {error && (
          <p
            id="access-key-error"
            role="alert"
            className="mb-4 flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}

        {/* Primary: Sign in with Google (+ Automatic Google Workspace connection) */}
        {googleClientId && (
          <div className="space-y-3">
            <button
              type="button"
              disabled={googleLoading}
              onClick={() => void handleGoogleLogin()}
              className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 shadow transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29A11.99 11.99 0 0 0 0 12c0 1.92.46 3.74 1.29 5.38l3.98-3.09z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
              <span>{googleLoading ? 'Conectando con Google...' : 'Continuar con Google'}</span>
            </button>
            <p className="text-center text-[11px] text-slate-500">
              {googleOauthEnabled
                ? 'Tu sesión y Google Workspace quedan conectados automáticamente en todos tus dispositivos.'
                : 'Cada usuario tiene sus propios avatares, recuerdos y Google Workspace privado.'}
            </p>
          </div>
        )}

        {/* Secondary: Personal Access Key fallback */}
        <div className={googleClientId ? 'mt-5 border-t border-slate-800 pt-4' : ''}>
          {googleClientId && !showKeyForm ? (
            <button
              type="button"
              onClick={() => setShowKeyForm(true)}
              className="flex w-full items-center justify-center gap-1.5 text-xs font-medium text-slate-400 transition hover:text-slate-200"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Entrar con clave personal</span>
            </button>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-3">
              <div>
                <label
                  htmlFor="access-key-input"
                  className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300"
                >
                  <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <span>Clave personal de acceso</span>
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
          )}
        </div>
      </div>
    </main>
  );
}
