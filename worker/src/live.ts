import { formatMemoriesForPrompt } from './memory';
import { resolvePlannerModel, streamStructuredPlan, type PlannerModelId } from './planner';
import { getStorage } from './storage';
import { VOICE_SYSTEM_INSTRUCTION, type Env } from './types';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

interface LiveFunctionCall {
  id: string;
  name: string;
  args?: Record<string, unknown>;
}

interface GeminiLiveMessage {
  setupComplete?: Record<string, unknown>;
  goAway?: { timeLeft?: string };
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean };
  toolCall?: {
    functionCalls?: LiveFunctionCall[];
  };
  toolCallCancellation?: {
    ids?: string[];
  };
  serverContent?: {
    interrupted?: boolean;
    turnComplete?: boolean;
    inputTranscription?: { text?: string; finished?: boolean };
    outputTranscription?: { text?: string; finished?: boolean };
    modelTurn?: {
      parts?: Array<{
        inlineData?: { mimeType?: string; data?: string };
        text?: string;
      }>;
    };
  };
}

function safeSendJson(ws: WebSocket, data: unknown): void {
  try {
    ws.send(JSON.stringify(data));
  } catch {
    // closed
  }
}

/**
 * Compact non-blocking tool schema (minimal fields to avoid 1008 errors on Live API).
 */
const LIVE_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'generar_plan_estructurado',
        behavior: 'NON_BLOCKING',
        description:
          'Genera en segundo plano un plan estructurado detallado en Markdown (proyecto, cronograma, rutina, lluvia de ideas o estrategia) y lo muestra en el Panel de Artefactos.',
        parameters: {
          type: 'OBJECT',
          properties: {
            titulo: {
              type: 'STRING',
              description: 'Título corto y claro del plan',
            },
            objetivo: {
              type: 'STRING',
              description: 'Objetivo detallado, contexto y restricciones del usuario',
            },
            tipo: {
              type: 'STRING',
              description: 'proyecto | cronograma | rutina | lluvia_de_ideas | estrategia',
            },
          },
          required: ['titulo', 'objetivo'],
        },
      },
    ],
  },
];

/**
 * Bidirectional WebSocket bridge between the browser and Gemini Live API (gemini-live-1).
 * Hito 2: adds non-blocking background delegation to gemini-4-neon / gemini-4-carbon
 * with live Markdown streaming, WHEN_IDLE tool responses, and instant cancellation.
 */
export async function handleLiveWebSocket(
  env: Env,
  initialPlannerChoice?: string | null,
  incognito = false,
): Promise<Response> {
  if (!env.GEMINI_API_KEY) {
    return Response.json(
      { detail: 'GEMINI_API_KEY no está configurada en el servidor.' },
      { status: 503 },
    );
  }

  let effectiveVoiceInstruction = VOICE_SYSTEM_INSTRUCTION;
  if (!incognito && env.DB) {
    try {
      const memories = await getStorage(env).listMemories(35);
      effectiveVoiceInstruction += formatMemoriesForPrompt(memories);
    } catch {
      // non-fatal
    }
  }

  const pair = new WebSocketPair();
  const [clientWs, serverWs] = Object.values(pair);
  serverWs.accept();

  const liveModel = env.GEMINI_LIVE_MODEL || 'gemini-live-1';
  const liveVoice = env.GEMINI_LIVE_VOICE || 'Aoede';

  let plannerModel: PlannerModelId = resolvePlannerModel(initialPlannerChoice ?? undefined);
  let upstreamWs: WebSocket | null = null;
  let upstreamReady = false;
  let resumptionHandle: string | null = null;
  let browserClosed = false;
  let reconnecting = false;

  const activePlans = new Map<string, AbortController>();

  const runNonBlockingPlan = (call: LiveFunctionCall) => {
    const planId = call.id || `plan-${crypto.randomUUID()}`;
    const args = call.args ?? {};
    const titulo = String(args.titulo ?? 'Plan estructurado').trim() || 'Plan estructurado';
    const objetivo = String(args.objetivo ?? titulo).trim();
    const tipo = typeof args.tipo === 'string' ? args.tipo : undefined;
    const model = plannerModel;

    const controller = new AbortController();
    activePlans.set(planId, controller);

    safeSendJson(serverWs, {
      type: 'plan_started',
      planId,
      title: titulo,
      model,
    });

    void (async () => {
      try {
        const result = await streamStructuredPlan(
          { titulo, objetivo, tipo, model },
          env,
          (delta) => {
            if (!browserClosed) {
              safeSendJson(serverWs, {
                type: 'plan_chunk',
                planId,
                delta,
              });
            }
          },
          controller.signal,
        );

        activePlans.delete(planId);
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
            // non-fatal
          }
        }
        if (!browserClosed) {
          safeSendJson(serverWs, {
            type: 'plan_complete',
            planId,
            title: titulo,
            model: result.effectiveModel,
            markdown: result.markdown,
          });
        }

        // Notify Gemini Live with WHEN_IDLE so it never interrupts the user mid-sentence
        if (upstreamWs && upstreamReady) {
          safeSendJson(upstreamWs, {
            toolResponse: {
              functionResponses: [
                {
                  id: call.id,
                  name: call.name,
                  response: {
                    status: 'ok',
                    titulo,
                    modelo: result.effectiveModel,
                    resumen: `Plan "${titulo}" completado y visible en el Panel de Artefactos (${result.markdown.length} caracteres).`,
                  },
                  scheduling: 'WHEN_IDLE',
                },
              ],
            },
          });
        }
      } catch (err) {
        activePlans.delete(planId);
        const cancelled = err instanceof DOMException && err.name === 'AbortError';
        if (!browserClosed) {
          if (cancelled) {
            safeSendJson(serverWs, { type: 'plan_cancelled', planId });
          } else {
            safeSendJson(serverWs, {
              type: 'plan_error',
              planId,
              message: err instanceof Error ? err.message : 'Error generando el plan.',
            });
          }
        }

        if (upstreamWs && upstreamReady) {
          safeSendJson(upstreamWs, {
            toolResponse: {
              functionResponses: [
                {
                  id: call.id,
                  name: call.name,
                  response: cancelled
                    ? { status: 'cancelled', detalle: 'El usuario canceló la generación del plan.' }
                    : {
                        status: 'error',
                        detalle: err instanceof Error ? err.message : 'Error generando el plan.',
                      },
                  scheduling: 'WHEN_IDLE',
                },
              ],
            },
          });
        }
      }
    })();
  };

  const connectUpstream = async (isResume: boolean): Promise<void> => {
    upstreamReady = false;
    const upstreamUrl = `https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(env.GEMINI_API_KEY!)}`;

    const resp = await fetch(upstreamUrl, {
      headers: { Upgrade: 'websocket' },
    });

    const ws = resp.webSocket;
    if (!ws) {
      safeSendJson(serverWs, {
        type: 'error',
        message: `No se pudo abrir WebSocket con Gemini Live (HTTP ${resp.status}).`,
      });
      serverWs.close(1011, 'Upstream WebSocket failed');
      return;
    }

    ws.accept();
    upstreamWs = ws;

    const setupPayload: Record<string, unknown> = {
      setup: {
        model: `models/${liveModel}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: liveVoice },
            },
          },
        },
        systemInstruction: {
          parts: [{ text: effectiveVoiceInstruction }],
        },
        tools: LIVE_TOOLS,
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        sessionResumption: resumptionHandle ? { handle: resumptionHandle } : {},
        contextWindowCompression: {
          slidingWindow: {},
        },
      },
    };
    ws.send(JSON.stringify(setupPayload));

    ws.addEventListener('message', async (event: MessageEvent) => {
      try {
        const raw =
          typeof event.data === 'string'
            ? event.data
            : event.data instanceof ArrayBuffer
              ? new TextDecoder().decode(event.data)
              : '';
        if (!raw) return;

        const msg = JSON.parse(raw) as GeminiLiveMessage;

        if (msg.setupComplete) {
          upstreamReady = true;
          reconnecting = false;
          safeSendJson(serverWs, {
            type: 'status',
            status: 'ready',
            model: liveModel,
            planner_model: plannerModel,
            resumed: isResume,
          });
          return;
        }

        if (msg.sessionResumptionUpdate?.newHandle) {
          resumptionHandle = msg.sessionResumptionUpdate.newHandle;
        }

        if (msg.goAway && !reconnecting && !browserClosed) {
          reconnecting = true;
          safeSendJson(serverWs, {
            type: 'status',
            status: 'reconnecting',
            detail: 'Renovando sesión de voz sin interrupciones...',
          });
          try {
            ws.close(1000, 'GoAway reconnect');
          } catch {
            // ignore
          }
          await connectUpstream(true);
          return;
        }

        // Hito 2: Non-blocking tool calls from Gemini Live
        if (msg.toolCall?.functionCalls?.length) {
          for (const call of msg.toolCall.functionCalls) {
            if (call.name === 'generar_plan_estructurado') {
              runNonBlockingPlan(call);
            }
          }
        }

        if (msg.toolCallCancellation?.ids?.length) {
          for (const id of msg.toolCallCancellation.ids) {
            const ctrl = activePlans.get(id);
            if (ctrl) {
              ctrl.abort();
              activePlans.delete(id);
            }
          }
        }

        const sc = msg.serverContent;
        if (!sc) return;

        if (sc.interrupted) {
          safeSendJson(serverWs, { type: 'interrupted' });
        }

        if (sc.inputTranscription?.text) {
          safeSendJson(serverWs, {
            type: 'transcript',
            role: 'user',
            text: sc.inputTranscription.text,
            finished: Boolean(sc.inputTranscription.finished),
          });
        }

        if (sc.outputTranscription?.text) {
          safeSendJson(serverWs, {
            type: 'transcript',
            role: 'assistant',
            text: sc.outputTranscription.text,
            finished: Boolean(sc.outputTranscription.finished),
          });
        }

        if (sc.modelTurn?.parts) {
          for (const part of sc.modelTurn.parts) {
            if (part.inlineData?.data) {
              const pcmBytes = base64ToUint8Array(part.inlineData.data);
              try {
                serverWs.send(pcmBytes);
              } catch {
                // browser closed
              }
            }
          }
        }

        if (sc.turnComplete) {
          safeSendJson(serverWs, { type: 'turn_complete' });
        }
      } catch {
        // ignore malformed frame
      }
    });

    ws.addEventListener('close', (ev: CloseEvent) => {
      if (reconnecting || browserClosed) return;
      if (ev.code !== 1000) {
        safeSendJson(serverWs, {
          type: 'error',
          message: `Sesión Gemini Live cerrada (código ${ev.code}${ev.reason ? `: ${ev.reason}` : ''}).`,
        });
      }
      try {
        serverWs.close(1000, 'Upstream closed');
      } catch {
        // ignore
      }
    });

    ws.addEventListener('error', () => {
      if (reconnecting || browserClosed) return;
      safeSendJson(serverWs, {
        type: 'error',
        message: 'Error de conexión con Gemini Live API.',
      });
    });
  };

  serverWs.addEventListener('message', (event: MessageEvent) => {
    if (event.data instanceof ArrayBuffer) {
      if (upstreamWs && upstreamReady) {
        const b64 = arrayBufferToBase64(event.data);
        try {
          upstreamWs.send(
            JSON.stringify({
              realtimeInput: {
                audio: {
                  mimeType: 'audio/pcm;rate=16000',
                  data: b64,
                },
              },
            }),
          );
        } catch {
          // ignore if reconnecting
        }
      }
      return;
    }

    if (typeof event.data === 'string') {
      try {
        const msg = JSON.parse(event.data) as {
          type?: string;
          text?: string;
          model?: string;
          planId?: string;
        };
        if (msg.type === 'ping') {
          safeSendJson(serverWs, { type: 'pong' });
          return;
        }
        if (msg.type === 'set_planner_model' && msg.model) {
          plannerModel = resolvePlannerModel(msg.model);
          return;
        }
        if (msg.type === 'cancel_plan') {
          if (msg.planId && activePlans.has(msg.planId)) {
            activePlans.get(msg.planId)?.abort();
            activePlans.delete(msg.planId);
          } else {
            for (const ctrl of activePlans.values()) {
              ctrl.abort();
            }
            activePlans.clear();
          }
          return;
        }
        if (msg.type === 'text' && msg.text && upstreamWs && upstreamReady) {
          upstreamWs.send(
            JSON.stringify({
              clientContent: {
                turns: [{ role: 'user', parts: [{ text: msg.text }] }],
                turnComplete: true,
              },
            }),
          );
        }
      } catch {
        // ignore
      }
    }
  });

  serverWs.addEventListener('close', () => {
    browserClosed = true;
    for (const ctrl of activePlans.values()) {
      ctrl.abort();
    }
    activePlans.clear();
    try {
      upstreamWs?.close(1000, 'Client disconnected');
    } catch {
      // ignore
    }
  });

  void connectUpstream(false).catch((err) => {
    safeSendJson(serverWs, {
      type: 'error',
      message: `Error iniciando Gemini Live: ${err instanceof Error ? err.message : String(err)}`,
    });
    try {
      serverWs.close(1011, 'Init failed');
    } catch {
      // ignore
    }
  });

  return new Response(null, { status: 101, webSocket: clientWs });
}
