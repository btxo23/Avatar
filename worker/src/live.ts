import {
  getExhaustedModelsToday,
  getLiveModelChain,
  markModelExhaustedToday,
  recordUpstreamErrorAndCheck,
} from './firewall';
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
            titulo: { type: 'STRING', description: 'Título corto y claro del plan' },
            objetivo: { type: 'STRING', description: 'Objetivo detallado y contexto del usuario' },
            tipo: {
              type: 'STRING',
              description: 'proyecto | cronograma | rutina | lluvia_de_ideas | estrategia',
            },
          },
          required: ['titulo', 'objetivo'],
        },
      },
      {
        name: 'agendar_evento_calendar',
        description: 'Abre confirmación en pantalla para agendar un evento en Google Calendar.',
        parameters: {
          type: 'OBJECT',
          properties: {
            titulo: { type: 'STRING', description: 'Título del evento' },
            inicio_iso: {
              type: 'STRING',
              description: 'Fecha/hora inicio ISO 8601 con zona horaria (ej. 2026-12-28T10:00:00-03:00)',
            },
            fin_iso: {
              type: 'STRING',
              description: 'Fecha/hora fin ISO 8601 con zona horaria',
            },
            descripcion: { type: 'STRING', description: 'Notas opcionales del evento' },
          },
          required: ['titulo', 'inicio_iso', 'fin_iso'],
        },
      },
      {
        name: 'preparar_correo_gmail',
        description: 'Abre confirmación en pantalla para enviar un correo por Gmail.',
        parameters: {
          type: 'OBJECT',
          properties: {
            para: { type: 'STRING', description: 'Dirección de correo destinatario' },
            asunto: { type: 'STRING', description: 'Asunto del correo' },
            cuerpo: { type: 'STRING', description: 'Texto completo del correo' },
          },
          required: ['para', 'asunto', 'cuerpo'],
        },
      },
      {
        name: 'crear_tarea_google',
        description: 'Abre confirmación en pantalla para crear una tarea en Google Tasks.',
        parameters: {
          type: 'OBJECT',
          properties: {
            titulo: { type: 'STRING', description: 'Título de la tarea' },
            notas: { type: 'STRING', description: 'Detalles opcionales' },
            fecha_limite_iso: { type: 'STRING', description: 'Fecha límite opcional ISO 8601' },
          },
          required: ['titulo'],
        },
      },
      {
        name: 'cambiar_avatar',
        description:
          'Cambia el avatar/orador activo cuando el usuario pide hablar con otro avatar por nombre o número (ej. "avatar 2", "Mateo").',
        parameters: {
          type: 'OBJECT',
          properties: {
            objetivo: {
              type: 'STRING',
              description: 'Nombre o número del avatar solicitado (ej. "2", "Avatar 2", "Mateo")',
            },
          },
          required: ['objetivo'],
        },
      },
    ],
  },
];

const ALLOWED_LIVE_VOICES = new Set([
  'Aoede',
  'Kore',
  'Leda',
  'Zephyr',
  'Puck',
  'Charon',
  'Fenrir',
  'Orus',
]);

export async function handleLiveWebSocket(
  env: Env,
  initialPlannerChoice?: string | null,
  incognito = false,
  voiceChoice?: string | null,
  avatarId?: string | null,
  userId = 'owner',
): Promise<Response> {
  if (!env.GEMINI_API_KEY) {
    return Response.json(
      { detail: 'GEMINI_API_KEY no está configurada en el servidor.' },
      { status: 503 },
    );
  }

  let effectiveVoiceInstruction = '';
  let allAvatars: import('./types').AvatarRecord[] = [];
  let cachedMemoriesPrompt = '';
  let memoriesLoaded = false;

  const allLiveModels = getLiveModelChain(env);
  const exhaustedToday = new Set(await getExhaustedModelsToday(env));
  const availableLiveModels = allLiveModels.filter((m) => !exhaustedToday.has(m));
  const liveModelChain = availableLiveModels.length > 0 ? availableLiveModels : allLiveModels;
  let liveModelIndex = 0;
  const currentLiveModel = () => liveModelChain[liveModelIndex] || allLiveModels[0];

  let liveVoice = ALLOWED_LIVE_VOICES.has((voiceChoice || env.GEMINI_LIVE_VOICE || 'Aoede').trim())
    ? (voiceChoice || env.GEMINI_LIVE_VOICE || 'Aoede').trim()
    : 'Aoede';
  let currentAvatarName = 'Asistente';

  const loadAvatarProfile = async (
    targetAvatarId?: string | null,
    targetVoice?: string | null,
  ): Promise<void> => {
    const chileNow = new Date().toLocaleString('es-CL', {
      timeZone: 'America/Santiago',
      dateStyle: 'full',
      timeStyle: 'short',
    });
    let instruction = `${VOICE_SYSTEM_INSTRUCTION}\n\nFecha y hora actual en Chile (America/Santiago): ${chileNow}.`;
    let savedVoice: string | null = null;

    if (env.DB) {
      try {
        const storage = getStorage(env, userId);
        allAvatars = await storage.listAvatars();
        const activeAvatar =
          (targetAvatarId ? allAvatars.find((a) => a.id === targetAvatarId) : null) ??
          allAvatars.find((a) => a.is_active) ??
          allAvatars[0] ??
          null;

        if (activeAvatar) {
          savedVoice = activeAvatar.voice_name;
          currentAvatarName = activeAvatar.name;
          instruction += `\n\nTu identidad de orador actual: te llamas "${activeAvatar.name}". Si el usuario te pregunta cómo te llamas o quién eres, responde con naturalidad que eres ${activeAvatar.name} (asistente de IA).`;
          if (activeAvatar.personality) {
            instruction += `\n\nINSTRUCCIONES DE COMPORTAMIENTO DEFINIDAS POR EL USUARIO PARA "${activeAvatar.name}" (síguelas con prioridad en tu tono, rol, estilo y acciones):\n${activeAvatar.personality}`;
          }
        } else {
          savedVoice = await storage.getSetting('live_voice');
        }

        if (allAvatars.length > 1) {
          const roster = allAvatars
            .map((a, idx) => `#${idx + 1} ${a.name} (voz ${a.voice_name})`)
            .join(', ');
          instruction += `\nOradores disponibles si el usuario pide cambiar de avatar (usa cambiar_avatar): ${roster}.`;
        }

        if (!incognito) {
          if (!memoriesLoaded) {
            const memories = await storage.listMemories(35);
            cachedMemoriesPrompt = formatMemoriesForPrompt(memories);
            memoriesLoaded = true;
          }
          instruction += cachedMemoriesPrompt;
        }
      } catch {
        // non-fatal
      }
    }

    effectiveVoiceInstruction = instruction;
    const requestedVoice = (targetVoice || savedVoice || env.GEMINI_LIVE_VOICE || 'Aoede').trim();
    liveVoice = ALLOWED_LIVE_VOICES.has(requestedVoice) ? requestedVoice : 'Aoede';
  };

  await loadAvatarProfile(avatarId, voiceChoice);

  const pair = new WebSocketPair();
  const [clientWs, serverWs] = Object.values(pair);
  serverWs.accept();

  let plannerModel: PlannerModelId = resolvePlannerModel(initialPlannerChoice ?? undefined);
  let upstreamWs: WebSocket | null = null;
  let upstreamReady = false;
  let resumptionHandle: string | null = null;
  let browserClosed = false;
  let upstreamRetries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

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
            await getStorage(env, userId).savePlan({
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

    const activeLiveModel = currentLiveModel();
    const setupPayload: Record<string, unknown> = {
      setup: {
        model: `models/${activeLiveModel}`,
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
      if (upstreamWs !== ws) return;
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
          upstreamRetries = 0;
          clearRetryTimer();
          safeSendJson(serverWs, {
            type: 'status',
            status: 'ready',
            model: activeLiveModel,
            planner_model: plannerModel,
            avatarName: currentAvatarName,
            voice: liveVoice,
            resumed: isResume,
          });
          return;
        }

        if (msg.sessionResumptionUpdate?.newHandle) {
          resumptionHandle = msg.sessionResumptionUpdate.newHandle;
        }

        if (msg.goAway && !browserClosed) {
          upstreamWs = null;
          upstreamReady = false;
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

        // Hito 2 & 4: Tool calls from Gemini Live
        if (msg.toolCall?.functionCalls?.length) {
          for (const call of msg.toolCall.functionCalls) {
            if (call.name === 'generar_plan_estructurado') {
              runNonBlockingPlan(call);
            } else if (call.name === 'cambiar_avatar') {
              const targetRaw = String(call.args?.objetivo ?? '').toLowerCase().trim();
              const numMatch = targetRaw.match(/(\d+)/);
              let found = null;
              if (numMatch) {
                const idx = Number.parseInt(numMatch[1], 10) - 1;
                if (idx >= 0 && idx < allAvatars.length) {
                  found = allAvatars[idx];
                }
              }
              if (!found && targetRaw) {
                found =
                  allAvatars.find((a) => a.name.toLowerCase().includes(targetRaw)) ??
                  allAvatars.find((a) => targetRaw.includes(a.name.toLowerCase())) ??
                  null;
              }
              if (found) {
                if (env.DB) {
                  await getStorage(env, userId).setActiveAvatar(found.id).catch(() => {});
                }
                safeSendJson(serverWs, {
                  type: 'switch_avatar',
                  avatarId: found.id,
                  name: found.name,
                });
                safeSendJson(ws, {
                  toolResponse: {
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: { status: 'ok', nuevo_avatar: found.name },
                      },
                    ],
                  },
                });
              } else {
                safeSendJson(ws, {
                  toolResponse: {
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: {
                          status: 'not_found',
                          disponibles: allAvatars.map((a, i) => `#${i + 1} ${a.name}`),
                        },
                      },
                    ],
                  },
                });
              }
            } else if (
              call.name === 'agendar_evento_calendar' ||
              call.name === 'preparar_correo_gmail' ||
              call.name === 'crear_tarea_google'
            ) {
              safeSendJson(serverWs, {
                type: 'workspace_action',
                actionId: call.id,
                name: call.name,
                args: call.args ?? {},
              });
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
      // Only ignore stale close events from a previous upstream socket replaced by switch_avatar or goAway
      if (upstreamWs !== ws || browserClosed) return;
      upstreamWs = null;
      upstreamReady = false;

      const reasonLower = (ev.reason || '').toLowerCase();
      const isQuotaExceeded =
        reasonLower.includes('quota') ||
        reasonLower.includes('exceeded') ||
        reasonLower.includes('resource_exhausted') ||
        reasonLower.includes('rate limit');

      if (isQuotaExceeded) {
        void markModelExhaustedToday(env, activeLiveModel).then(() => {
          if (!browserClosed) {
            safeSendJson(serverWs, { type: 'capacity_update' });
          }
        });

        // Automatically fail over to the next available free Gemini Live model in the chain!
        if (liveModelIndex + 1 < liveModelChain.length) {
          liveModelIndex += 1;
          resumptionHandle = null;
          upstreamRetries = 0;
          safeSendJson(serverWs, {
            type: 'status',
            status: 'reconnecting',
            detail: `Cambiando a motor de voz disponible (${currentLiveModel()})...`,
          });
          clearRetryTimer();
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!browserClosed) {
              void connectUpstream(false).catch(() => {
                try {
                  serverWs.close(1011, 'Fallback model failed');
                } catch {
                  // ignore
                }
              });
            }
          }, 150);
          return;
        }

        clearRetryTimer();
        safeSendJson(serverWs, {
          type: 'error',
          code: 'QUOTA_EXCEEDED',
          message:
            'Se alcanzó el límite gratuito diario de todos los modelos de voz Gemini Live. Usa el chat de texto o vuelve mañana.',
        });
        try {
          serverWs.close(4429, 'Gemini Live quota exceeded');
        } catch {
          // ignore
        }
        return;
      }

      // Transparent server-side recovery with circuit-breaker firewall protection
      const isFatalAuth = ev.code === 4401;
      if (!isFatalAuth && upstreamRetries < 4) {
        upstreamRetries += 1;
        if (ev.code === 1008 || upstreamRetries >= 2) {
          resumptionHandle = null;
        }
        void (async () => {
          const fw = await recordUpstreamErrorAndCheck(env);
          if (browserClosed) return;
          if (fw.tripped) {
            clearRetryTimer();
            safeSendJson(serverWs, { type: 'capacity_update' });
            safeSendJson(serverWs, {
              type: 'error',
              code: 'FIREWALL_ACTIVE',
              message:
                fw.reason ||
                'Cortafuegos activado por demasiados errores seguidos. Pausa temporal para cuidar tu cuota.',
            });
            try {
              serverWs.close(4429, 'Firewall active');
            } catch {
              // ignore
            }
            return;
          }
          safeSendJson(serverWs, {
            type: 'status',
            status: 'reconnecting',
            detail: 'Manteniendo conexión de voz...',
          });
          const delay = Math.min(2500, 450 * upstreamRetries);
          clearRetryTimer();
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (browserClosed) return;
            void connectUpstream(Boolean(resumptionHandle)).catch(() => {
              try {
                serverWs.close(1011, 'Upstream reconnect failed');
              } catch {
                // ignore
              }
            });
          }, delay);
        })();
        return;
      }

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
      // Let close handler transparently auto-reconnect without alarming the user
      if (upstreamWs !== ws || browserClosed) return;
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
          actionId?: string;
          name?: string;
          status?: string;
          detail?: string;
          avatarId?: string;
          voiceName?: string;
        };
        if (msg.type === 'ping') {
          safeSendJson(serverWs, { type: 'pong' });
          return;
        }
        if (msg.type === 'switch_avatar') {
          void (async () => {
            if (browserClosed) return;
            clearRetryTimer();
            upstreamReady = false;
            resumptionHandle = null;
            upstreamRetries = 0;
            const prevWs = upstreamWs;
            upstreamWs = null;
            if (prevWs) {
              try {
                prevWs.close(1000, 'Switch avatar');
              } catch {
                // ignore
              }
            }
            await loadAvatarProfile(msg.avatarId ?? null, msg.voiceName ?? null);
            if (!browserClosed) {
              await connectUpstream(false);
            }
          })().catch(() => {
            // ignore
          });
          return;
        }
        if (msg.type === 'set_planner_model' && msg.model) {
          plannerModel = resolvePlannerModel(msg.model);
          return;
        }
        if (msg.type === 'workspace_action_result' && msg.actionId && msg.name && upstreamWs && upstreamReady) {
          safeSendJson(upstreamWs, {
            toolResponse: {
              functionResponses: [
                {
                  id: msg.actionId,
                  name: msg.name,
                  response: {
                    status: msg.status || 'ok',
                    detalle: msg.detail || '',
                  },
                },
              ],
            },
          });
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
