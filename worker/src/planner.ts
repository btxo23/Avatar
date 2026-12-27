import { getStorage } from './storage';
import type { Env } from './types';

export type PlannerModelId = 'gemini-4-neon' | 'gemini-4-carbon';

export interface PlanRequestParams {
  titulo: string;
  objetivo: string;
  tipo?: string;
  model: PlannerModelId;
}

export interface PlanStreamResult {
  markdown: string;
  effectiveModel: string;
  usedFreeFallback: boolean;
}

const FREE_TIER_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

const PLANNER_SYSTEM_INSTRUCTION = `Eres un arquitecto de planificación estratégica personal de alto nivel.
Tu tarea es generar planes estructurados, accionables y claros en español (usando términos técnicos en inglés cuando sean naturales).

Formato obligatorio en Markdown limpio:
- Título principal (#)
- **Resumen ejecutivo** (2–3 líneas)
- **Objetivos clave** (lista con viñetas)
- **Plan paso a paso / Fases** (con tablas o checklists \`- [ ]\` cuando aporte claridad, tiempos estimados y entregables)
- **Riesgos y mitigaciones** (breve y práctico)
- **Primer paso inmediato** (qué hacer en los próximos 15 minutos)

Sé concreto, evita relleno genérico y prioriza la claridad ejecutable.`;

export function resolvePlannerModel(choice?: string): PlannerModelId {
  if (choice === 'carbon' || choice === 'gemini-4-carbon') {
    return 'gemini-4-carbon';
  }
  return 'gemini-4-neon';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isFreeTierZeroLimit(status: number, errorMessage: string): boolean {
  return (
    status === 429 &&
    (errorMessage.includes('limit: 0') ||
      errorMessage.includes('free_tier_requests') ||
      errorMessage.includes('Free Tier'))
  );
}

async function openGeminiPlanStream(
  model: string,
  userPrompt: string,
  apiKey: string,
  useHighThinking: boolean,
  signal?: AbortSignal,
): Promise<{ ok: true; response: Response } | { ok: false; status: number; message: string }> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

  const generationConfig: Record<string, unknown> = {
    temperature: 0.4,
  };
  if (useHighThinking) {
    generationConfig.thinkingConfig = { thinkingLevel: 'HIGH' };
  }

  const payload = {
    systemInstruction: {
      parts: [{ text: PLANNER_SYSTEM_INSTRUCTION }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userPrompt }],
      },
    ],
    generationConfig,
  };

  const maxRetries = 2;
  let lastStatus = 502;
  let lastError = 'Error al generar el plan.';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Planificación cancelada.', 'AbortError');
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });

    if (res.ok && res.body) {
      return { ok: true, response: res };
    }

    lastStatus = res.status;
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      lastError = errJson.error?.message || `Error HTTP ${res.status} de Gemini`;
    } catch {
      lastError = `Error HTTP ${res.status} de Gemini`;
    }

    // Do NOT waste retries when Free Tier quota is explicitly limit: 0
    if (isFreeTierZeroLimit(res.status, lastError)) {
      return { ok: false, status: res.status, message: lastError };
    }

    if (res.status === 429 && attempt < maxRetries) {
      await sleep(1000 * 2 ** attempt + Math.floor(Math.random() * 400));
      continue;
    }
    return { ok: false, status: res.status, message: lastError };
  }

  return { ok: false, status: lastStatus, message: lastError };
}

/**
 * Streams a structured Markdown plan from gemini-4-neon or gemini-4-carbon using SSE.
 * If the user's API key is on Google AI Studio Free Tier (limit: 0 for Gemini 4),
 * automatically falls back to gemini-3.5-flash-lite with thinkingLevel=HIGH ($0)
 * and transparently reports the effective model.
 */
export async function streamStructuredPlan(
  params: PlanRequestParams,
  env: Env,
  onChunk: (delta: string) => void,
  signal?: AbortSignal,
  onModelResolved?: (effectiveModel: string, usedFallback: boolean) => void,
): Promise<PlanStreamResult> {
  if (!env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY no está configurada en el servidor.');
  }

  const userPrompt = [
    `Título solicitado: ${params.titulo}`,
    params.tipo ? `Categoría: ${params.tipo}` : null,
    `Objetivo y contexto:\n${params.objetivo}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  let effectiveModel: string = params.model;
  let usedFreeFallback = false;

  let streamAttempt = await openGeminiPlanStream(
    params.model,
    userPrompt,
    env.GEMINI_API_KEY,
    false,
    signal,
  );

  if (!streamAttempt.ok && isFreeTierZeroLimit(streamAttempt.status, streamAttempt.message)) {
    usedFreeFallback = true;
    effectiveModel = `${FREE_TIER_FALLBACK_MODEL} (Free · HIGH)`;
    onModelResolved?.(effectiveModel, true);
    streamAttempt = await openGeminiPlanStream(
      FREE_TIER_FALLBACK_MODEL,
      userPrompt,
      env.GEMINI_API_KEY,
      true,
      signal,
    );
  }

  if (!streamAttempt.ok) {
    throw new Error(streamAttempt.message);
  }

  const response = streamAttempt.response;
  if (!response.body) {
    throw new Error('Respuesta vacía de Gemini.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullMarkdown = '';

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel();
        throw new DOMException('Planificación cancelada.', 'AbortError');
      }

      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') continue;

        try {
          const parsed = JSON.parse(jsonStr) as {
            candidates?: Array<{
              content?: {
                parts?: Array<{ text?: string; thought?: boolean }>;
              };
            }>;
          };
          const parts = parsed.candidates?.[0]?.content?.parts;
          if (!parts) continue;
          for (const part of parts) {
            if (part.thought) continue;
            if (part.text) {
              fullMarkdown += part.text;
              onChunk(part.text);
            }
          }
        } catch {
          // ignore partial SSE JSON
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return {
    markdown: fullMarkdown.trim(),
    effectiveModel,
    usedFreeFallback,
  };
}

/**
 * Direct SSE HTTP endpoint (/api/plan) so users can also trigger Neon/Carbon plans
 * directly from text mode when voice is off.
 */
export async function handlePlanSseRequest(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  let body: {
    titulo?: string;
    objetivo?: string;
    tipo?: string;
    model?: string;
    incognito?: boolean;
  };
  try {
    body = (await request.json()) as {
      titulo?: string;
      objetivo?: string;
      tipo?: string;
      model?: string;
      incognito?: boolean;
    };
  } catch {
    return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
  }

  const objetivo = String(body.objetivo ?? '').trim();
  if (!objetivo) {
    return Response.json(
      { detail: 'Describe qué deseas planificar.' },
      { status: 400, headers: corsHeaders },
    );
  }
  const titulo = String(body.titulo ?? '').trim() || objetivo.slice(0, 60);
  const model = resolvePlannerModel(body.model);
  const incognito = Boolean(body.incognito);
  const planId = `plan-${crypto.randomUUID()}`;

  const encoder = new TextEncoder();
  const abortController = new AbortController();

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };

      sendEvent({ type: 'plan_started', planId, title: titulo, model });
      try {
        const result = await streamStructuredPlan(
          { titulo, objetivo, tipo: body.tipo, model },
          env,
          (delta) => sendEvent({ type: 'plan_chunk', planId, delta }),
          abortController.signal,
        );
        if (!incognito && env.DB && result.markdown) {
          try {
            await getStorage(env).savePlan({
              id: planId,
              title: titulo,
              model: result.effectiveModel,
              markdown: result.markdown,
              created_at: new Date().toISOString(),
            });
          } catch {
            // non-fatal persistence error
          }
        }
        sendEvent({
          type: 'plan_complete',
          planId,
          title: titulo,
          model: result.effectiveModel,
          markdown: result.markdown,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          sendEvent({ type: 'plan_cancelled', planId });
        } else {
          sendEvent({
            type: 'plan_error',
            planId,
            message: err instanceof Error ? err.message : 'Error generando plan.',
          });
        }
      } finally {
        controller.close();
      }
    },
    cancel() {
      abortController.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
}
