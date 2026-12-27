/**
 * Client-side Google Identity Services (GSI) OAuth 2.0 token manager
 * & least-privilege Google Workspace API helpers (Calendar, Gmail, Tasks).
 *
 * Security invariants:
 * - In-memory token cache ONLY (never localStorage, sessionStorage, or IndexedDB).
 * - Public Client ID only (no client secret).
 * - Least-privilege scopes: calendar.events, gmail.send, tasks.
 */

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (res: {
              access_token?: string;
              expires_in?: number;
              error?: string;
              error_description?: string;
            }) => void;
            error_callback?: (err: { type: string; message?: string }) => void;
          }) => { requestAccessToken: (cfg?: { prompt?: string }) => void };
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export const SCOPES: string[] = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/tasks',
];

const DEFAULT_EXPIRY_S = 3599;
const EXPIRY_BUFFER_S = 300;
const AUTH_TIMEOUT_MS = 60_000;

let tokenClient: { requestAccessToken: (cfg?: { prompt?: string }) => void } | null = null;
let inFlightRequest: Promise<string> | null = null;
let authInitialized = false;
let activeClientId = '';
let activeScope = '';

// In-memory only: NEVER localStorage, sessionStorage, or IndexedDB.
let cachedAccessToken: string | null = null;
let tokenExpiryTime: number | null = null;
let pendingResolve: ((token: string) => void) | null = null;
let pendingReject: ((err: Error) => void) | null = null;

export function resolveGoogleClientId(overrideClientId?: string | null): string {
  const fromOverride = (overrideClientId ?? '').trim();
  if (fromOverride) return fromOverride;
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
}

export function setAccessToken(token: string, expiresInSeconds = DEFAULT_EXPIRY_S): void {
  cachedAccessToken = token;
  tokenExpiryTime = Date.now() + (expiresInSeconds - EXPIRY_BUFFER_S) * 1000;
}

export function initGoogleAuth(
  clientId = resolveGoogleClientId(),
  scopeOverride?: string,
): boolean {
  if (typeof window === 'undefined' || !window.google?.accounts?.oauth2) return false;
  const cleanId = clientId.trim();
  if (!cleanId) return false;
  const targetScope = (scopeOverride || SCOPES.join(' ')).trim();
  if (authInitialized && activeClientId === cleanId && activeScope === targetScope && tokenClient) {
    return true;
  }

  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: cleanId,
    scope: targetScope,
    callback: (res) => {
      const [resolve, reject] = [pendingResolve, pendingReject];
      pendingResolve = pendingReject = null;
      if (res.error) return reject?.(new Error(res.error_description || res.error));
      if (!res.access_token) return reject?.(new Error('No access_token returned by GSI.'));
      if (!resolve) return;
      setAccessToken(res.access_token, res.expires_in || DEFAULT_EXPIRY_S);
      resolve(res.access_token);
    },
    error_callback: (err) => {
      const reject = pendingReject;
      pendingResolve = pendingReject = null;
      reject?.(new Error(err.message || err.type || 'popup_closed_or_blocked'));
    },
  });
  activeClientId = cleanId;
  activeScope = targetScope;
  authInitialized = true;
  return true;
}

export function hasValidAccessToken(): boolean {
  return Boolean(cachedAccessToken && tokenExpiryTime && Date.now() < tokenExpiryTime);
}

export function clearAccessToken(): void {
  cachedAccessToken = tokenExpiryTime = null;
  const reject = pendingReject;
  pendingResolve = pendingReject = inFlightRequest = null;
  reject?.(new Error('Authentication cleared'));
}

export function revokeAccessToken(): void {
  const token = cachedAccessToken;
  clearAccessToken();
  if (token && typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
    window.google.accounts.oauth2.revoke(token, () => {});
  }
}

export async function getAccessToken(
  options: {
    interactive?: boolean;
    prompt?: string;
    clientId?: string | null;
    scopeOverride?: string;
  } = {
    interactive: true,
  },
): Promise<string> {
  const targetScope = (options.scopeOverride || SCOPES.join(' ')).trim();
  if (!options.scopeOverride && hasValidAccessToken() && cachedAccessToken) {
    return cachedAccessToken;
  }
  if (!options.interactive) throw new Error('Not authenticated');

  const cid = resolveGoogleClientId(options.clientId);
  if (!cid) {
    throw new Error('Configura primero tu Google OAuth Client ID en la conexión de Google Workspace.');
  }

  if (!authInitialized || activeClientId !== cid || activeScope !== targetScope) {
    initGoogleAuth(cid, options.scopeOverride);
  }
  if (!tokenClient) {
    throw new Error('El script de Google Identity Services aún no terminó de cargar. Reintenta.');
  }
  if (inFlightRequest) return inFlightRequest;

  const client = tokenClient;
  inFlightRequest = new Promise<string>((resolve, reject) => {
    const tid = window.setTimeout(() => {
      if (!pendingReject) return;
      pendingResolve = pendingReject = inFlightRequest = null;
      reject(new Error('timeout: La ventana de autorización de Google expiró.'));
    }, AUTH_TIMEOUT_MS);

    pendingResolve = (t) => {
      window.clearTimeout(tid);
      inFlightRequest = null;
      resolve(t);
    };
    pendingReject = (e) => {
      window.clearTimeout(tid);
      inFlightRequest = null;
      reject(e);
    };
    try {
      client.requestAccessToken(options.prompt !== undefined ? { prompt: options.prompt } : {});
    } catch (err) {
      window.clearTimeout(tid);
      pendingResolve = pendingReject = inFlightRequest = null;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
  return inFlightRequest;
}

export async function fetchWorkspaceApi<T = unknown>(
  url: string,
  init: RequestInit = {},
  options: { interactive?: boolean; clientId?: string | null } = { interactive: true },
): Promise<T> {
  const token = await getAccessToken({
    interactive: options.interactive,
    clientId: options.clientId,
  });
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearAccessToken();
    throw new Error('401 Unauthorized: Tu sesión de Google Workspace expiró. Vuelve a autorizar.');
  }
  if (!res.ok) {
    throw new Error(`Google Workspace API (${res.status}): ${(await res.text()) || res.statusText}`);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

// --- High-level Workspace actions (called ONLY after explicit user confirmation) ---

export function encodeRfc2822ToBase64Url(p: {
  to: string;
  subject: string;
  bodyText: string;
}): string {
  const mime = [
    `To: ${p.to}`,
    `Subject: =?UTF-8?B?${btoa(unescape(encodeURIComponent(p.subject)))}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    p.bodyText,
  ].join('\r\n');
  let bin = '';
  for (const b of new TextEncoder().encode(mime)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function createCalendarEvent(
  params: { title: string; startIso: string; endIso: string; description?: string },
  clientId?: string | null,
): Promise<{ htmlLink?: string; summary?: string }> {
  return fetchWorkspaceApi(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    {
      method: 'POST',
      body: JSON.stringify({
        summary: params.title,
        description: params.description || '',
        start: { dateTime: params.startIso, timeZone: 'America/Santiago' },
        end: { dateTime: params.endIso, timeZone: 'America/Santiago' },
      }),
    },
    { interactive: true, clientId },
  );
}

export async function sendGmailMessage(
  params: { to: string; subject: string; bodyText: string },
  clientId?: string | null,
): Promise<{ id?: string }> {
  const raw = encodeRfc2822ToBase64Url(params);
  return fetchWorkspaceApi(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      body: JSON.stringify({ raw }),
    },
    { interactive: true, clientId },
  );
}

export async function createGoogleTask(
  params: { title: string; notes?: string; dueIso?: string },
  clientId?: string | null,
): Promise<{ id?: string; title?: string }> {
  return fetchWorkspaceApi(
    'https://tasks.googleapis.com/tasks/v1/lists/@default/tasks',
    {
      method: 'POST',
      body: JSON.stringify({
        title: params.title,
        notes: params.notes || '',
        ...(params.dueIso ? { due: params.dueIso } : {}),
      }),
    },
    { interactive: true, clientId },
  );
}
