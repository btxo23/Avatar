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
import { extractAndSaveMemories, type ConversationTurn } from './memory';
import { handlePlanSseRequest } from './planner';
import { getStorage, normalizeCategory } from './storage';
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
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      Vary: 'Origin',
    };
  }
  return {};
}

async function requireSession(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  const token = extractTokenFromRequest(request);
  if (!(await verifySessionToken(token, env))) {
    return Response.json(
      { detail: 'Sesión no autenticada. Ingresa tu clave personal.' },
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
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      return handleChatRequest(request, env, corsHeaders);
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
        'gateway.pinata.cloud',
        'cloudflare-ipfs.com',
      ]);
      const host = parsed.hostname.toLowerCase();
      const hostAllowed =
        allowedHosts.has(host) ||
        host.endsWith('.arweave.net') ||
        host.endsWith('.ar-io.dev');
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
      const plans = await getStorage(env).listPlans(30);
      return Response.json({ plans }, { headers: corsHeaders });
    }

    if (url.pathname.startsWith('/api/plans/') && request.method === 'DELETE') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const planId = decodeURIComponent(url.pathname.slice('/api/plans/'.length));
      const deleted = await getStorage(env).deletePlan(planId);
      return Response.json({ deleted }, { status: deleted ? 200 : 404, headers: corsHeaders });
    }

    // 5b. Protected Settings (custom avatar image, mouth config, live voice, & public Google OAuth Client ID)
    if (url.pathname === '/api/settings' && request.method === 'GET') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const storage = getStorage(env);
      const [avatarImage, googleClientId, liveVoice, avatarMouthRaw] = await Promise.all([
        storage.getSetting('avatar_image'),
        storage.getSetting('google_client_id'),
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
      const storage = getStorage(env);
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
      const memories = await getStorage(env).listMemories(100);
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
      const created = await getStorage(env).createMemory(normalizeCategory(body.category), content);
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
        const result = await extractAndSaveMemories(body.messages ?? [], env);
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
        const updated = await getStorage(env).updateMemory(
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
        const deleted = await getStorage(env).deleteMemory(memoryId);
        return Response.json({ deleted }, { status: deleted ? 200 : 404, headers: corsHeaders });
      }
    }

    // 6b. Protected Multi-Avatar CRUD (Hito 4)
    if (url.pathname === '/api/avatars' && request.method === 'GET') {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const avatars = await getStorage(env).listAvatars();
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
      const created = await getStorage(env).createAvatar(body as unknown as Parameters<ReturnType<typeof getStorage>['createAvatar']>[0]);
      return Response.json({ avatar: created }, { status: 201, headers: corsHeaders });
    }

    if (url.pathname.startsWith('/api/avatars/')) {
      const denied = await requireSession(request, env, corsHeaders);
      if (denied) return denied;
      const rest = url.pathname.slice('/api/avatars/'.length);

      if (rest.endsWith('/activate') && request.method === 'POST') {
        const avatarId = decodeURIComponent(rest.slice(0, -'/activate'.length));
        const ok = await getStorage(env).setActiveAvatar(avatarId);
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
        if (
          !Number.isInteger(idx) ||
          !Number.isInteger(total) ||
          idx < 0 ||
          total < 1 ||
          total > 160 ||
          idx >= total ||
          !b64 ||
          b64.length > 750_000
        ) {
          return Response.json(
            { detail: 'Chunk de modelo inválido o demasiado grande.' },
            { status: 400, headers: corsHeaders },
          );
        }
        await getStorage(env).saveModelChunk(avatarId, idx, total, b64);
        return Response.json({ ok: true, chunk_index: idx }, { headers: corsHeaders });
      }

      if (rest.endsWith('/model') && request.method === 'DELETE') {
        const avatarId = decodeURIComponent(rest.slice(0, -'/model'.length));
        await getStorage(env).clearModelChunks(avatarId);
        return Response.json({ ok: true }, { headers: corsHeaders });
      }

      if (rest.endsWith('/model') && request.method === 'GET') {
        const avatarId = decodeURIComponent(rest.slice(0, -'/model'.length));
        const storage = getStorage(env);
        const total = await storage.getModelTotalChunks(avatarId);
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
                const b64 = await storage.getModelChunk(avatarId, i);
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
        const updated = await getStorage(env).updateAvatar(avatarId, body);
        if (!updated) {
          return Response.json({ detail: 'Avatar no encontrado.' }, { status: 404, headers: corsHeaders });
        }
        return Response.json({ avatar: updated }, { headers: corsHeaders });
      }

      if (request.method === 'DELETE') {
        const deleted = await getStorage(env).deleteAvatar(avatarId);
        return Response.json({ deleted }, { status: deleted ? 200 : 404, headers: corsHeaders });
      }
    }

    // 7. Protected Live WebSocket (reject BEFORE upgrading if unauthenticated)
    if (url.pathname === '/ws/live') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }
      const token = extractTokenFromRequest(request);
      if (!(await verifySessionToken(token, env))) {
        return new Response('Unauthorized', { status: 401 });
      }
      const plannerParam = url.searchParams.get('planner');
      const incognito = url.searchParams.get('incognito') === '1';
      const voiceParam = url.searchParams.get('voice');
      const avatarIdParam = url.searchParams.get('avatarId');
      return handleLiveWebSocket(env, plannerParam, incognito, voiceParam, avatarIdParam);
    }

    // 8. Static frontend SPA (Vite build)
    return env.ASSETS.fetch(request);
  },
};
