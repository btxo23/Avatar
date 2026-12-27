/**
 * API helper using relative paths by default (unified Cloud Run deploy)
 * with optional VITE_API_URL support for future Cloudflare Pages separation.
 */

const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

export interface AuthStatus {
  authenticated: boolean;
  configured: boolean;
  live_model: string;
  chat_model: string;
}

export interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

export interface ChatReply {
  reply: string;
  model: string;
}

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export function getLiveWebSocketUrl(): string {
  if (API_BASE) {
    const parsed = new URL(API_BASE);
    const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${parsed.host}/ws/live`;
  }
  const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProtocol}//${window.location.host}/ws/live`;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch(apiUrl('/api/auth/status'), {
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error('No se pudo verificar el estado de sesión.');
  }
  return res.json();
}

export async function loginWithAccessKey(accessKey: string): Promise<void> {
  const res = await fetch(apiUrl('/api/auth/login'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_key: accessKey }),
  });
  if (!res.ok) {
    let detail = 'Clave de acceso incorrecta.';
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') detail = body.detail;
    } catch {
      // keep default
    }
    throw new Error(detail);
  }
}

export async function logoutSession(): Promise<void> {
  await fetch(apiUrl('/api/auth/logout'), {
    method: 'POST',
    credentials: 'include',
  });
}

export async function sendFastChat(messages: ChatTurn[]): Promise<ChatReply> {
  const res = await fetch(apiUrl('/api/chat'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages }),
  });
  if (res.status === 401) {
    throw new Error('UNAUTHORIZED');
  }
  if (!res.ok) {
    let detail = 'Error al comunicarse con el asistente.';
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') detail = body.detail;
    } catch {
      // keep default
    }
    throw new Error(detail);
  }
  return res.json();
}
