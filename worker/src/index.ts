import {
  buildClearCookieHeader,
  buildSetCookieHeader,
  createSessionToken,
  extractTokenFromRequest,
  verifyAccessKey,
  verifySessionToken,
} from './auth';
import { handleChatRequest } from './chat';
import { handleLiveWebSocket } from './live';
import { handlePlanSseRequest } from './planner';
import type { Env } from './types';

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
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      Vary: 'Origin',
    };
  }
  return {};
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
      const token = extractTokenFromRequest(request);
      const authenticated = await verifySessionToken(token, env);
      return Response.json(
        {
          authenticated,
          configured: Boolean(env.APP_ACCESS_KEY),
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
      const token = await createSessionToken(env);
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

    // 3. Protected fast text chat (gemini-3.5-flash-lite)
    if (url.pathname === '/api/chat' && request.method === 'POST') {
      const token = extractTokenFromRequest(request);
      if (!(await verifySessionToken(token, env))) {
        return Response.json(
          { detail: 'Sesión no autenticada. Ingresa tu clave personal.' },
          { status: 401, headers: corsHeaders },
        );
      }
      return handleChatRequest(request, env, corsHeaders);
    }

    // 4. Protected structured planner SSE endpoint (gemini-4-neon / gemini-4-carbon)
    if (url.pathname === '/api/plan' && request.method === 'POST') {
      const token = extractTokenFromRequest(request);
      if (!(await verifySessionToken(token, env))) {
        return Response.json(
          { detail: 'Sesión no autenticada. Ingresa tu clave personal.' },
          { status: 401, headers: corsHeaders },
        );
      }
      return handlePlanSseRequest(request, env, corsHeaders);
    }

    // 5. Protected Live WebSocket (reject BEFORE upgrading if unauthenticated)
    if (url.pathname === '/ws/live') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }
      const token = extractTokenFromRequest(request);
      if (!(await verifySessionToken(token, env))) {
        return new Response('Unauthorized', { status: 401 });
      }
      const plannerParam = url.searchParams.get('planner');
      return handleLiveWebSocket(env, plannerParam);
    }

    // 6. Static frontend SPA (Vite build)
    return env.ASSETS.fetch(request);
  },
};
