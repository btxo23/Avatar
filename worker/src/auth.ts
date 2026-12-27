import type { Env, SessionUser } from './types';

export const SESSION_COOKIE_NAME = 'avatar_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(str: string): string {
  const bytes = encoder.encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64: string): string | null {
  try {
    const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function signHmac(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return toHex(new Uint8Array(sig));
}

function getEffectiveSecret(env: Env): string {
  return (
    env.SESSION_SECRET ||
    env.APP_ACCESS_KEY ||
    env.GOOGLE_CLIENT_SECRET ||
    'avatar-fallback-secret-v2'
  );
}

export function verifyAccessKey(provided: string, env: Env): boolean {
  const expected = (env.APP_ACCESS_KEY ?? '').trim();
  const actual = provided.trim();
  if (!expected || !actual) return false;
  return constantTimeEqual(actual, expected);
}

export async function createSessionToken(
  env: Env,
  user: SessionUser = { uid: 'owner' },
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payloadObj = {
    uid: user.uid || 'owner',
    email: user.email || undefined,
    name: user.name || undefined,
    picture: user.picture || undefined,
    exp,
  };
  const payloadB64 = toBase64Url(JSON.stringify(payloadObj));
  const sig = await signHmac(payloadB64, getEffectiveSecret(env));
  return `v2.${payloadB64}.${sig}`;
}

export async function getSessionUser(
  token: string | null,
  env: Env,
): Promise<SessionUser | null> {
  if (!token) return null;
  const secret = getEffectiveSecret(env);

  // New v2 multi-user token: v2.<payloadB64>.<sig>
  if (token.startsWith('v2.')) {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, payloadB64, sig] = parts;
    const expected = await signHmac(payloadB64, secret);
    if (!constantTimeEqual(sig, expected)) return null;
    const jsonStr = fromBase64Url(payloadB64);
    if (!jsonStr) return null;
    try {
      const parsed = JSON.parse(jsonStr) as SessionUser & { exp?: number };
      if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
      if (!parsed.uid) return null;
      return {
        uid: String(parsed.uid),
        email: parsed.email ? String(parsed.email) : undefined,
        name: parsed.name ? String(parsed.name) : undefined,
        picture: parsed.picture ? String(parsed.picture) : undefined,
      };
    } catch {
      return null;
    }
  }

  // Legacy v1 owner token: <expiresAt>.<nonce>.<sig>
  if (!env.APP_ACCESS_KEY) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [expiresRaw, nonce, sig] = parts;
  const expiresAt = Number.parseInt(expiresRaw, 10);
  if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) {
    return null;
  }
  const expected = await signHmac(`${expiresRaw}.${nonce}`, `${env.APP_ACCESS_KEY}:avatar-session-v1`);
  if (!constantTimeEqual(sig, expected)) return null;
  return { uid: 'owner' };
}

export async function verifySessionToken(token: string | null, env: Env): Promise<boolean> {
  return Boolean(await getSessionUser(token, env));
}

export function extractTokenFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get('cookie') ?? '';
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${SESSION_COOKIE_NAME}=`)) {
      return decodeURIComponent(trimmed.slice(SESSION_COOKIE_NAME.length + 1));
    }
  }
  const authHeader = request.headers.get('authorization') ?? '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const url = new URL(request.url);
  const queryToken = url.searchParams.get('token');
  return queryToken || null;
}

export function buildSetCookieHeader(token: string, request: Request): string {
  const isHttps = new URL(request.url).protocol === 'https:';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    `Max-Age=${SESSION_TTL_SECONDS}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearCookieHeader(request: Request): string {
  const isHttps = new URL(request.url).protocol === 'https:';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Max-Age=0',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}
