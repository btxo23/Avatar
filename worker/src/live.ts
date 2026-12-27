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

interface GeminiLiveMessage {
  setupComplete?: Record<string, unknown>;
  goAway?: { timeLeft?: string };
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean };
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
 * Bidirectional WebSocket bridge between the browser and Gemini Live API (gemini-live-1).
 * Handles PCM 16kHz in -> 24kHz out, barge-in interruptions, live transcripts,
 * and seamless GoAway session resumption.
 */
export async function handleLiveWebSocket(env: Env): Promise<Response> {
  if (!env.GEMINI_API_KEY) {
    return Response.json(
      { detail: 'GEMINI_API_KEY no está configurada en el servidor.' },
      { status: 503 },
    );
  }

  const pair = new WebSocketPair();
  const [clientWs, serverWs] = Object.values(pair);
  serverWs.accept();

  const liveModel = env.GEMINI_LIVE_MODEL || 'gemini-live-1';
  const liveVoice = env.GEMINI_LIVE_VOICE || 'Aoede';

  let upstreamWs: WebSocket | null = null;
  let upstreamReady = false;
  let resumptionHandle: string | null = null;
  let browserClosed = false;
  let reconnecting = false;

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
          parts: [{ text: VOICE_SYSTEM_INSTRUCTION }],
        },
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
        const msg = JSON.parse(event.data) as { type?: string; text?: string };
        if (msg.type === 'ping') {
          safeSendJson(serverWs, { type: 'pong' });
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
    try {
      upstreamWs?.close(1000, 'Client disconnected');
    } catch {
      // ignore
    }
  });

  // Start Gemini Live connection immediately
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
