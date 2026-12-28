import {
  buildClearCookieHeader,
  buildSetCookieHeader,
  createSessionToken,
  extractTokenFromRequest,
  getSessionUser,
  verifyAccessKey,
} from './auth';
import { handleChatRequest } from './chat';
import {
  checkAndRecordRequest,
  getCapacitySnapshot,
  resetFirewall,
} from './firewall';
import { handleLiveWebSocket } from './live';
import { extractAndSaveMemories, type ConversationTurn } from './memory';
import { handlePlanSseRequest } from './planner';
import { getStorage, normalizeCategory } from './storage';
import type { Env, SessionUser } from './types';

const GOOGLE_LOGIN_SCOPES = 'openid email profile';

const GOOGLE_WORKSPACE_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/tasks',
].join(' ');

const GUEST_LIMITS = {
  chatPerDay: 30,
  voicePerDay: 5,
  maxAvatars: 3,
  maxMemories: 20,
  maxModelChunks: 42, // ~16 MB max VRM/GLB for non-owner users
};

function getCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('origin');
  if (!origin) return {};
  const allowed = (env.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.includes(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      Vary: 'Origin',
    };
  }
  return {};
}

async function resolveGoogleClientId(env: Env): Promise<string | null> {
  if (env.GOOGLE_CLIENT_ID?.trim()) return env.GOOGLE_CLIENT_ID.trim();
  if (env.DB) {
    try {
      const saved = await getStorage(env, 'owner').getGlobalSetting('google_client_id');
      if (saved?.trim()) return saved.trim();
    } catch {
      // ignore
    }
  }
  return null;
}

function resolveUserIdForEmail(email: string, sub: string, env: Env): string {
  const ownerEmail = (env.OWNER_EMAIL || 'vicenterojasgatica@gmail.com').trim().toLowerCase();
  if (email.trim().toLowerCase() === ownerEmail) {
    return 'owner';
  }
  return `g-${sub}`;
}

async function authenticateRequest(
  request: Request,
  env: Env,
): Promise<SessionUser | null> {
  const token = extractTokenFromRequest(request);
  return getSessionUser(token, env);
}

async function requireSession(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  const user = await authenticateRequest(request, env);
  if (!user) {
    return Response.json(
      { detail: 'Sesión no autenticada. Inicia sesión con Google o tu clave personal.' },
      { status: 401, headers: corsHeaders },
    );
  }
  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const corsHeaders = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // 1. Public health check
    if (url.pathname === '/api/health' && request.method === 'GET') {
      return Response.json({ status: 'ok' }, { headers: corsHeaders });
    }

    // 2. Auth endpoints
    if (url.pathname === '/api/auth/status' && request.method === 'GET') {
      const sessionUser = await authenticateRequest(request, env);
      const googleClientId = await resolveGoogleClientId(env);
      const googleOauthEnabled = Boolean(googleClientId && env.GOOGLE_CLIENT_SECRET);
      let workspaceConnected = false;

      if (sessionUser && env.DB) {
        try {
          const u = await getStorage(env, sessionUser.uid).getUser(sessionUser.uid);
          if (u) {
            const hasRefresh = Boolean(u.google_refresh_token && env.GOOGLE_CLIENT_SECRET);
            const hasValidAccess = Boolean(
              u.google_access_token &&
                u.google_token_expires_at &&
                u.google_token_expires_at > Date.now() + 30_000,
            );
            workspaceConnected = hasRefresh || hasValidAccess;
          }
        } catch {
          // non-fatal
        }
      }

      return Response.json(
        {
          authenticated: Boolean(sessionUser),
          configured: Boolean(env.APP_ACCESS_KEY || googleClientId),
          is_owner: sessionUser?.uid === 'owner',
          google_client_id: googleClientId,
          google_oauth_enabled: googleOauthEnabled,
          workspace_connected: workspaceConnected,
          user: sessionUser,
          live_model: env.GEMINI_LIVE_MODEL || 'gemini-live-1',
          chat_model: env.GEMINI_CHAT_MODEL || 'gemini-3.5-flash-lite',
        },
        { headers: corsHeaders },
      );
    }

    if (url.pathname === '/api/auth/login' && request.method === 'POST') {
      if (!env.APP_ACCESS_KEY) {
        return Response.json(
          { detail: 'APP_ACCESS_KEY no está configurada en el servidor.' },
          { status: 503, headers: corsHeaders },
        );
      }
      let body: { access_key?: string };
      try {
        body = (await request.json()) as { access_key?: string };
      } catch {
        return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
      }
      if (!verifyAccessKey(String(body.access_key ?? ''), env)) {
        return Response.json(
          { detail: 'Clave de acceso incorrecta.' },
          { status: 401, headers: corsHeaders },
        );
      }
      const token = await createSessionToken(env, { uid: 'owner', name: 'Propietario' });
      return Response.json(
        { authenticated: true },
        {
          headers: {
            ...corsHeaders,
            'Set-Cookie': buildSetCookieHeader(token, request),
          },
        },
      );
    }

    // 2b. Full OAuth 2.0 Authorization Code flow (Incremental: login only by default, ?workspace=1 adds Workspace)
    if (url.pathname === '/api/auth/google/start' && request.method === 'GET') {
      const clientId = await resolveGoogleClientId(env);
      if (!clientId || !env.GOOGLE_CLIENT_SECRET) {
        return Response.redirect(`${url.origin}/?auth_error=google_secret_missing`, 302);
      }
      const wantsWorkspace = url.searchParams.get('workspace') === '1';
      const redirectUri = `${url.origin}/api/auth/google/callback`;
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set(
        'scope',
        wantsWorkspace ? GOOGLE_WORKSPACE_SCOPES : GOOGLE_LOGIN_SCOPES,
      );
      authUrl.searchParams.set('include_granted_scopes', 'true');
      if (wantsWorkspace) {
        authUrl.searchParams.set('access_type', 'offline');
        authUrl.searchParams.set('prompt', 'consent select_account');
      } else {
        authUrl.searchParams.set('prompt', 'select_account');
      }
      return Response.redirect(authUrl.toString(), 302);
    }

    if (url.pathname === '/api/auth/google/callback' && request.method === 'GET') {
      const code = url.searchParams.get('code');
      const errParam = url.searchParams.get('error');
      if (errParam || !code) {
        return Response.redirect(
          `${url.origin}/?auth_error=${encodeURIComponent(errParam || 'cancelled')}`,
          302,
        );
      }
      const clientId = await resolveGoogleClientId(env);
      if (!clientId || !env.GOOGLE_CLIENT_SECRET) {
        return Response.redirect(`${url.origin}/?auth_error=google_secret_missing`, 302);
      }

      const redirectUri = `${url.origin}/api/auth/google/callback`;
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      if (!tokenRes.ok) {
        return Response.redirect(`${url.origin}/?auth_error=token_exchange_failed`, 302);
      }
      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!tokenData.access_token) {
        return Response.redirect(`${url.origin}/?auth_error=no_access_token`, 302);
      }

      const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (!profileRes.ok) {
        return Response.redirect(`${url.origin}/?auth_error=userinfo_failed`, 302);
      }
      const profile = (await profileRes.json()) as {
        sub?: string;
        email?: string;
        name?: string;
        picture?: string;
      };
      if (!profile.sub || !profile.email) {
        return Response.redirect(`${url.origin}/?auth_error=invalid_profile`, 302);
      }

      const uid = resolveUserIdForEmail(profile.email, profile.sub, env);
      const expiresAt = Date.now() + Math.max(300, Number(tokenData.expires_in || 3600)) * 1000;

      if (env.DB) {
        await getStorage(env, uid).upsertUser({
          id: uid,
          email: profile.email,
          name: profile.name || profile.email.split('@')[0],
          picture: profile.picture ?? null,
          google_refresh_token: tokenData.refresh_token ?? null,
          google_access_token: tokenData.access_token,
          google_token_expires_at: expiresAt,
        });
      }

      const sessionToken = await createSessionToken(env, {
        uid,
        email: profile.email,
        name: profile.name || profile.email.split('@')[0],
        picture: profile.picture,
      });

      return new Response(null, {
        status: 302,
        headers: {
          Location: `${url.origin}/`,
          'Set-Cookie': buildSetCookieHeader(sessionToken, request),
        },
      });
    }

    // 2c. GIS Client-Side Access Token Login (works even without GOOGLE_CLIENT_SECRET)
    if (url.pathname === '/api/auth/google/token' && request.method === 'POST') {
      let body: { access_token?: string; expires_in?: number };
      try {
        body = (await request.json()) as { access_token?: string; expires_in?: number };
      } catch {
        return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
      }
      const accessToken = String(body.access_token || '').trim();
      if (!accessToken) {
        return Response.json({ detail: 'Falta access_token.' }, { status: 400, headers: corsHeaders });
      }
      const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!profileRes.ok) {
        return Response.json(
          { detail: 'Token de Google inválido o expirado.' },
          { status: 401, headers: corsHeaders },
        );
      }
      const profile = (await profileRes.json()) as {
        sub?: string;
        email?: string;
        name?: string;
        picture?: string;
      };
      if (!profile.sub || !profile.email) {
        return Response.json(
          { detail: 'No se pudo obtener el perfil de Google.' },
          { status: 401, headers: corsHeaders },
        );
      }

      const uid = resolveUserIdForEmail(profile.email, profile.sub, env);
      const expiresAt = Date.now() + Math.max(300, Number(body.expires_in || 3500)) * 1000;
      const displayName = profile.name || profile.email.split('@')[0];

      if (env.DB) {
        await getStorage(env, uid).upsertUser({
          id: uid,
          email: profile.email,
          name: displayName,
          picture: profile.picture ?? null,
          google_access_token: accessToken,
          google_token_expires_at: expiresAt,
        });
      }

      const sessionToken = await createSessionToken(env, {
        uid,
        email: profile.email,
        name: displayName,
        picture: profile.picture,
      });

      return Response.json(
        {
          authenticated: true,
          user: { uid, email: profile.email, name: displayName, picture: profile.picture },
        },
        {
          headers: {
            ...corsHeaders,
            'Set-Cookie': buildSetCookieHeader(sessionToken, request),
          },
        },
      );
    }

    // 2d. Automatic Workspace Access Token (silently refreshes via stored refresh_token across all devices!)
    if (url.pathname === '/api/workspace/token' && request.method === 'GET') {
      const sessionUser = await authenticateRequest(request, env);
      if (!sessionUser) {
        return Response.json({ detail: 'No autenticado.' }, { status: 401, headers: corsHeaders });
      }
      const storage = getStorage(env, sessionUser.uid);
      const userRec = await storage.getUser(sessionUser.uid);
      if (!userRec) {
        return Response.json({ connected: false }, { headers: corsHeaders });
      }

      // Return cached valid access token if still fresh (>60s remaining)
      if (
        userRec.google_access_token &&
        userRec.google_token_expires_at &&
        userRec.google_token_expires_at > Date.now() + 60_000
      ) {
        return Response.json(
          {
            connected: true,
            access_token: userRec.google_access_token,
            expires_in: Math.floor((userRec.google_token_expires_at - Date.now()) / 1000),
          },
          { headers: corsHeaders },
        );
      }

      // Silently refresh using stored refresh_token if available
      const clientId = await resolveGoogleClientId(env);
      if (userRec.google_refresh_token && clientId && env.GOOGLE_CLIENT_SECRET) {
        const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            refresh_token: userRec.google_refresh_token,
            grant_type: 'refresh_token',
          }),
        });
        if (refreshRes.ok) {
          const data = (await refreshRes.json()) as {
            access_token?: string;
            expires_in?: number;
          };
          if (data.access_token) {
            const expiresIn = Math.max(300, Number(data.expires_in || 3600));
            const expiresAt = Date.now() + expiresIn * 1000;
            await storage.saveUserGoogleTokens(sessionUser.uid, {
              access_token: data.access_token,
              expires_at: expiresAt,
            });
            return Response.json(
              { connected: true, access_token: data.access_token, expires_in: expiresIn },
              { headers: corsHeaders },
            );
          }
        }
      }

      return Response.json({ connected: false }, { headers: corsHeaders });
    }

    if (url.pathname === '/api/workspace/disconnect' && request.method === 'POST') {
      const sessionUser = await authenticateRequest(request, env);
      if (!sessionUser) {
        return Response.json({ detail: 'No autenticado.' }, { status: 401, headers: corsHeaders });
      }
      if (env.DB) {
        await getStorage(env, sessionUser.uid).clearUserGoogleTokens(sessionUser.uid);
      }
      return Response.json({ connected: false }, { headers: corsHeaders });
    }

    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      return Response.json(
        { authenticated: false },
        {
          headers: {
            ...corsHeaders,
            'Set-Cookie': buildClearCookieHeader(request),
          },
        },
      );
    }

    // 2d. Capacity & Firewall status (for top-center indicator bar)
    if (url.pathname === '/api/system/capacity' && request.method === 'GET') {
      const sessionUser = await authenticateRequest(request, env);
      if (!sessionUser) {
        return Response.json({ detail: 'No autenticado.' }, { status: 401, headers: corsHeaders });
      }
      const snapshot = await getCapacitySnapshot(env);
      return Response.json(snapshot, { headers: corsHeaders });
    }

    if (url.pathname === '/api/system/firewall/reset' && request.method === 'POST') {
      const sessionUser = await authenticateRequest(request, env);
      if (!sessionUser || sessionUser.uid !== 'owner') {
        return Response.json(
          { detail: 'Solo el propietario puede reiniciar el cortafuegos.' },
          { status: 403, headers: corsHeaders },
        );
      }
      await resetFirewall(env);
      const snapshot = await getCapacitySnapshot(env);
      return Response.json(snapshot, { headers: corsHeaders });
    }

    // 3. Protected fast text chat (gemini-3.5-flash-lite)
    if (url.pathname === '/api/chat' && request.method === 'POST') {
      const sessionUser = await authenticateRequest(request, env);
      if (!sessionUser) {
        return Response.json({ detail: 'No autenticado.' }, { status: 401, headers: corsHeaders });
      }
      const fw = await checkAndRecordRequest(env, 'api');
      if (!fw.allowed) {
        return Response.json(
          {
            detail:
              fw.reason ||
              'Cortafuegos activo temporalmente para proteger tu cuota gratuita. Intenta en unos minutos.',
          },
          { status: 503, headers: corsHeaders },
        );
      }
      if (env.DB) {
        const quota = await getStorage(env, sessionUser.uid).checkAndIncrementUsage(
          'chat',
          GUEST_LIMITS.chatPerDay,
        );
        if (!quota.allowed) {
          return Response.json(
            {
              detail: `Alcanzaste tu límite diario de ${quota.limit} mensajes de chat. Vuelve mañana.`,
            },
            { status: 429, headers: corsHeaders },
          );
        }
      }
      return handleChatRequest(request, env, corsHeaders, sessionUser.uid);
    }

    // 3b. Protected native Gemini voice preview (audio/wav via gemini-2.5-flash-preview-tts)
    if (url.pathname === '/api/voice-preview' && request.method === 'GET') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      if (!env.GEMINI_API_KEY) {
        return Response.json(
          { detail: 'GEMINI_API_KEY no configurada.' },
          { status: 503, headers: corsHeaders },
        );
      }
      const allowedVoices = new Set([
        'Aoede',
        'Kore',
        'Leda',
        'Zephyr',
        'Puck',
        'Charon',
        'Fenrir',
        'Orus',
      ]);
      const rawVoice = url.searchParams.get('voice') || 'Aoede';
      const voice = allowedVoices.has(rawVoice) ? rawVoice : 'Aoede';
      const ttsUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const ttsRes = await fetch(ttsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Di exactamente en español natural y cercano: "Hola, soy ${voice}. Así suena mi voz para conversar contigo."`,
                },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
            },
          },
        }),
      });
      if (!ttsRes.ok) {
        return Response.json(
          { detail: `No se pudo generar la muestra de voz (${ttsRes.status}).` },
          { status: 502, headers: corsHeaders },
        );
      }
      const ttsJson = (await ttsRes.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
        }>;
      };
      const inline = ttsJson.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (!inline?.data) {
        return Response.json(
          { detail: 'Gemini no devolvió audio de muestra.' },
          { status: 502, headers: corsHeaders },
        );
      }
      const bin = atob(inline.data);
      const pcm = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) pcm[i] = bin.charCodeAt(i);

      // Wrap 24kHz 16-bit mono PCM in a standard 44-byte RIFF WAV header
      const sampleRate = 24000;
      const wav = new ArrayBuffer(44 + pcm.byteLength);
      const view = new DataView(wav);
      const writeStr = (off: number, s: string) => {
        for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + pcm.byteLength, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true); // PCM
      view.setUint16(22, 1, true); // mono
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, 'data');
      view.setUint32(40, pcm.byteLength, true);
      new Uint8Array(wav, 44).set(pcm);

      return new Response(wav, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'audio/wav',
          'Cache-Control': 'private, max-age=86400',
        },
      });
    }

    // 3c. Protected CORS-safe proxy for open-source VRM catalog files (allowlisted hosts only)
    if (url.pathname === '/api/vrm-proxy' && request.method === 'GET') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const rawUrl = url.searchParams.get('url') || '';
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return Response.json({ detail: 'URL inválida.' }, { status: 400, headers: corsHeaders });
      }
      const allowedHosts = new Set([
        'arweave.net',
        'ar-io.dev',
        'raw.githubusercontent.com',
        'github.com',
        'objects.githubusercontent.com',
        'ipfs.io',
        'dweb.link',
        'w3s.link',
        'nftstorage.link',
        'gateway.pinata.cloud',
        'cloudflare-ipfs.com',
      ]);
      const host = parsed.hostname.toLowerCase();
      const hostAllowed =
        allowedHosts.has(host) ||
        host.endsWith('.arweave.net') ||
        host.endsWith('.ar-io.dev') ||
        host.endsWith('.ipfs.dweb.link') ||
        host.endsWith('.ipfs.w3s.link');
      if (parsed.protocol !== 'https:' || !hostAllowed) {
        return Response.json(
          { detail: 'Host no permitido para descarga de VRM.' },
          { status: 403, headers: corsHeaders },
        );
      }
      const upstream = await fetch(parsed.toString(), {
        headers: { 'User-Agent': 'AvatarPersonal/1.0' },
        redirect: 'follow',
      });
      if (!upstream.ok || !upstream.body) {
        return Response.json(
          { detail: `No se pudo descargar el modelo (${upstream.status}).` },
          { status: 502, headers: corsHeaders },
        );
      }
      return new Response(upstream.body, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'model/gltf-binary',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }

    const currentUser = await authenticateRequest(request, env);
    const uid = currentUser?.uid ?? 'owner';

    // 4. Protected structured planner SSE endpoint (gemini-4-neon / gemini-4-carbon + Free fallback)
    if (url.pathname === '/api/plan' && request.method === 'POST') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      return handlePlanSseRequest(request, env, corsHeaders);
    }

    // 5. Protected Plans persistence (Hito 3)
    if (url.pathname === '/api/plans' && request.method === 'GET') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const plans = await getStorage(env, uid).listPlans(30);
      return Response.json({ plans }, { headers: corsHeaders });
    }

    if (url.pathname.startsWith('/api/plans/') && request.method === 'DELETE') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const planId = decodeURIComponent(url.pathname.slice('/api/plans/'.length));
      const deleted = await getStorage(env, uid).deletePlan(planId);
      return Response.json({ deleted }, { status: deleted ? 200 : 404, headers: corsHeaders });
    }

    // 5b. Protected Settings (custom avatar image, mouth config, live voice, & public Google OAuth Client ID)
    if (url.pathname === '/api/settings' && request.method === 'GET') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const storage = getStorage(env, uid);
      const [avatarImage, googleClientId, liveVoice, avatarMouthRaw] = await Promise.all([
        storage.getSetting('avatar_image'),
        resolveGoogleClientId(env),
        storage.getSetting('live_voice'),
        storage.getSetting('avatar_mouth'),
      ]);
      let avatarMouth = null;
      if (avatarMouthRaw) {
        try {
          avatarMouth = JSON.parse(avatarMouthRaw);
        } catch {
          avatarMouth = null;
        }
      }
      return Response.json(
        {
          avatar_image: avatarImage,
          avatar_mouth: avatarMouth,
          google_client_id: googleClientId,
          live_voice: liveVoice || env.GEMINI_LIVE_VOICE || 'Aoede',
        },
        { headers: corsHeaders },
      );
    }

    if (url.pathname === '/api/settings' && request.method === 'PUT') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      let body: {
        avatar_image?: string | null;
        avatar_mouth?: { x: number; y: number; width: number; mode: 'jaw' | 'cartoon' } | null;
        google_client_id?: string | null;
        live_voice?: string | null;
      };
      try {
        body = (await request.json()) as {
          avatar_image?: string | null;
          avatar_mouth?: { x: number; y: number; width: number; mode: 'jaw' | 'cartoon' } | null;
          google_client_id?: string | null;
          live_voice?: string | null;
        };
      } catch {
        return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
      }
      const storage = getStorage(env, uid);
      if ('avatar_image' in body) {
        if (!body.avatar_image) {
          await storage.deleteSetting('avatar_image');
        } else {
          if (
            !body.avatar_image.startsWith('data:image/') ||
            body.avatar_image.length > 400_000
          ) {
            return Response.json(
              { detail: 'Imagen inválida o demasiado grande (máx. ~300 KB comprimida).' },
              { status: 400, headers: corsHeaders },
            );
          }
          await storage.setSetting('avatar_image', body.avatar_image);
        }
      }
      if ('avatar_mouth' in body) {
        if (!body.avatar_mouth) {
          await storage.deleteSetting('avatar_mouth');
        } else {
          const m = body.avatar_mouth;
          const sanitized = {
            x: Math.max(0.1, Math.min(0.9, Number(m.x) || 0.5)),
            y: Math.max(0.15, Math.min(0.9, Number(m.y) || 0.68)),
            width: Math.max(0.1, Math.min(0.5, Number(m.width) || 0.24)),
            mode: m.mode === 'cartoon' ? 'cartoon' : 'jaw',
          };
          await storage.setSetting('avatar_mouth', JSON.stringify(sanitized));
        }
      }
      if ('google_client_id' in body) {
        const cid = String(body.google_client_id ?? '').trim();
        if (!cid) {
          await storage.deleteSetting('google_client_id');
        } else {
          await storage.setSetting('google_client_id', cid.slice(0, 200));
        }
      }
      if ('live_voice' in body) {
        const allowedVoices = new Set([
          'Aoede',
          'Kore',
          'Leda',
          'Zephyr',
          'Puck',
          'Charon',
          'Fenrir',
          'Orus',
        ]);
        const v = String(body.live_voice ?? '').trim();
        if (allowedVoices.has(v)) {
          await storage.setSetting('live_voice', v);
        }
      }
      return Response.json({ ok: true }, { headers: corsHeaders });
    }

    // 6. Protected Memory CRUD + Extractor (Hito 3)
    if (url.pathname === '/api/memories' && request.method === 'GET') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const memories = await getStorage(env, uid).listMemories(100);
      return Response.json({ memories }, { headers: corsHeaders });
    }

    if (url.pathname === '/api/memories' && request.method === 'POST') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      let body: { category?: string; content?: string };
      try {
        body = (await request.json()) as { category?: string; content?: string };
      } catch {
        return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
      }
      const content = String(body.content ?? '').trim();
      if (content.length < 2) {
        return Response.json(
          { detail: 'El recuerdo no puede estar vacío.' },
          { status: 400, headers: corsHeaders },
        );
      }
      if (uid !== 'owner') {
        const existingMems = await getStorage(env, uid).listMemories(GUEST_LIMITS.maxMemories + 1);
        if (existingMems.length >= GUEST_LIMITS.maxMemories) {
          return Response.json(
            {
              detail: `Límite de ${GUEST_LIMITS.maxMemories} recuerdos alcanzado. Elimina alguno para agregar nuevos.`,
            },
            { status: 429, headers: corsHeaders },
          );
        }
      }
      const created = await getStorage(env, uid).createMemory(normalizeCategory(body.category), content);
      return Response.json({ memory: created }, { status: 201, headers: corsHeaders });
    }

    if (url.pathname === '/api/memories/extract' && request.method === 'POST') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      let body: { messages?: ConversationTurn[]; incognito?: boolean };
      try {
        body = (await request.json()) as { messages?: ConversationTurn[]; incognito?: boolean };
      } catch {
        return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
      }
      if (body.incognito) {
        return Response.json(
          { saved: [], skippedReason: 'Modo Incógnito activo: no se guardan recuerdos.' },
          { headers: corsHeaders },
        );
      }
      try {
        const result = await extractAndSaveMemories(body.messages ?? [], env, uid);
        return Response.json(result, { headers: corsHeaders });
      } catch (err) {
        return Response.json(
          { detail: err instanceof Error ? err.message : 'Error al extraer recuerdos.' },
          { status: 502, headers: corsHeaders },
        );
      }
    }

    if (url.pathname.startsWith('/api/memories/')) {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const memoryId = decodeURIComponent(url.pathname.slice('/api/memories/'.length));

      if (request.method === 'PUT') {
        let body: { category?: string; content?: string };
        try {
          body = (await request.json()) as { category?: string; content?: string };
        } catch {
          return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
        }
        const content = String(body.content ?? '').trim();
        if (content.length < 2) {
          return Response.json(
            { detail: 'El recuerdo no puede estar vacío.' },
            { status: 400, headers: corsHeaders },
          );
        }
        const updated = await getStorage(env, uid).updateMemory(
          memoryId,
          normalizeCategory(body.category),
          content,
        );
        if (!updated) {
          return Response.json(
            { detail: 'Recuerdo no encontrado.' },
            { status: 404, headers: corsHeaders },
          );
        }
        return Response.json({ memory: updated }, { headers: corsHeaders });
      }

      if (request.method === 'DELETE') {
        const deleted = await getStorage(env, uid).deleteMemory(memoryId);
        return Response.json({ deleted }, { status: deleted ? 200 : 404, headers: corsHeaders });
      }
    }

    // 6b. Protected Multi-Avatar CRUD (Hito 4)
    if (url.pathname === '/api/avatars' && request.method === 'GET') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const avatars = await getStorage(env, uid).listAvatars();
      return Response.json({ avatars }, { headers: corsHeaders });
    }

    if (url.pathname === '/api/avatars' && request.method === 'POST') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
      }
      if (uid !== 'owner') {
        const existingAvs = await getStorage(env, uid).listAvatars();
        if (existingAvs.length >= GUEST_LIMITS.maxAvatars) {
          return Response.json(
            {
              detail: `Puedes guardar hasta ${GUEST_LIMITS.maxAvatars} avatares en tu cuenta. Edita o elimina uno existente.`,
            },
            { status: 429, headers: corsHeaders },
          );
        }
      }
      const created = await getStorage(env, uid).createAvatar(body as unknown as Parameters<ReturnType<typeof getStorage>['createAvatar']>[0]);
      return Response.json({ avatar: created }, { status: 201, headers: corsHeaders });
    }

    if (url.pathname.startsWith('/api/avatars/')) {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const rest = url.pathname.slice('/api/avatars/'.length);

      if (rest.endsWith('/activate') && request.method === 'POST') {
        const avatarId = decodeURIComponent(rest.slice(0, -'/activate'.length));
        const ok = await getStorage(env, uid).setActiveAvatar(avatarId);
        return Response.json({ ok }, { status: ok ? 200 : 404, headers: corsHeaders });
      }

      if (rest.endsWith('/model/chunk') && request.method === 'PUT') {
        const avatarId = decodeURIComponent(rest.slice(0, -'/model/chunk'.length));
        let body: { chunk_index?: number; total_chunks?: number; data_b64?: string };
        try {
          body = (await request.json()) as {
            chunk_index?: number;
            total_chunks?: number;
            data_b64?: string;
          };
        } catch {
          return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
        }
        const idx = Number(body.chunk_index);
        const total = Number(body.total_chunks);
        const b64 = String(body.data_b64 ?? '');
        const maxChunks = uid === 'owner' ? 160 : GUEST_LIMITS.maxModelChunks;
        if (
          !Number.isInteger(idx) ||
          !Number.isInteger(total) ||
          idx < 0 ||
          total < 1 ||
          total > maxChunks ||
          idx >= total ||
          !b64 ||
          b64.length > 750_000
        ) {
          return Response.json(
            { detail: 'Chunk de modelo inválido o demasiado grande.' },
            { status: 400, headers: corsHeaders },
          );
        }
        await getStorage(env, uid).saveModelChunk(avatarId, idx, total, b64);
        return Response.json({ ok: true, chunk_index: idx }, { headers: corsHeaders });
      }

      if (rest.endsWith('/model') && request.method === 'DELETE') {
        const avatarId = decodeURIComponent(rest.slice(0, -'/model'.length));
        await getStorage(env, uid).clearModelChunks(avatarId);
        return Response.json({ ok: true }, { headers: corsHeaders });
      }

      if (rest.endsWith('/model') && request.method === 'GET') {
        const avatarId = decodeURIComponent(rest.slice(0, -'/model'.length));
        const storage = getStorage(env, uid);
        let sourceModelId = avatarId;
        let total = await storage.getModelTotalChunks(sourceModelId);

        if (total <= 0) {
          const allAvs = await storage.listAvatars();
          const av = allAvs.find((a) => a.id === avatarId);
          const sharedId =
            typeof av?.preset_3d?.sharedModelId === 'string' ? av.preset_3d.sharedModelId : null;
          const allowedShared = new Set([
            'av-19662ec5-2640-4778-bf4f-3d3256cf5b6e',
            'av-318ccd2e-9488-49ca-b5a1-5b0165670ae6',
          ]);
          if (sharedId && allowedShared.has(sharedId)) {
            sourceModelId = sharedId;
            total = await storage.getModelTotalChunks(sourceModelId);
          }
        }

        if (total <= 0) {
          return Response.json(
            { detail: 'No hay modelo 3D sincronizado en la nube para este avatar.' },
            { status: 404, headers: corsHeaders },
          );
        }

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            try {
              for (let i = 0; i < total; i++) {
                const b64 = await storage.getModelChunk(sourceModelId, i);
                if (!b64) {
                  controller.error(new Error(`Falta chunk ${i}`));
                  return;
                }
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let j = 0; j < bin.length; j++) {
                  bytes[j] = bin.charCodeAt(j);
                }
                controller.enqueue(bytes);
              }
              controller.close();
            } catch (err) {
              controller.error(err);
            }
          },
        });

        return new Response(stream, {
          status: 200,
          headers: {
            ...corsHeaders,
            'Content-Type': 'model/gltf-binary',
            'Cache-Control': 'private, max-age=3600',
          },
        });
      }

      const avatarId = decodeURIComponent(rest);
      if (request.method === 'PUT') {
        let body: Record<string, unknown>;
        try {
          body = (await request.json()) as Record<string, unknown>;
        } catch {
          return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
        }
        const updated = await getStorage(env, uid).updateAvatar(avatarId, body);
        if (!updated) {
          return Response.json({ detail: 'Avatar no encontrado.' }, { status: 404, headers: corsHeaders });
        }
        return Response.json({ avatar: updated }, { headers: corsHeaders });
      }

      if (request.method === 'DELETE') {
        const deleted = await getStorage(env, uid).deleteAvatar(avatarId);
        return Response.json({ deleted }, { status: deleted ? 200 : 404, headers: corsHeaders });
      }
    }

    // 7. Protected Live WebSocket (reject BEFORE upgrading if unauthenticated)
    if (url.pathname === '/ws/live') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }
      if (!currentUser) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (env.DB) {
        const voiceQuota = await getStorage(env, currentUser.uid).checkAndIncrementUsage(
          'voice',
          GUEST_LIMITS.voicePerDay,
        );
        if (!voiceQuota.allowed) {
          return new Response(
            `Límite diario de ${voiceQuota.limit} sesiones de voz alcanzado. Vuelve mañana.`,
            { status: 429 },
          );
        }
      }
      const fw = await checkAndRecordRequest(env, 'voice');
      if (!fw.allowed) {
        const pair = new WebSocketPair();
        const [clientWs, serverWs] = Object.values(pair);
        serverWs.accept();
        try {
          serverWs.send(
            JSON.stringify({
              type: 'error',
              code: 'FIREWALL_ACTIVE',
              message:
                fw.reason ||
                'Cortafuegos activo temporalmente para proteger tu cuota gratuita.',
            }),
          );
          serverWs.close(4429, 'Firewall active');
        } catch {
          // ignore
        }
        return new Response(null, { status: 101, webSocket: clientWs });
      }
      const plannerParam = url.searchParams.get('planner');
      const incognito = url.searchParams.get('incognito') === '1';
      const voiceParam = url.searchParams.get('voice');
      const avatarIdParam = url.searchParams.get('avatarId');
      return handleLiveWebSocket(
        env,
        plannerParam,
        incognito,
        voiceParam,
        avatarIdParam,
        currentUser.uid,
      );
    }

    // 8. Static frontend SPA (Vite build)
    return env.ASSETS.fetch(request);
  },
};
