import { useCallback, useEffect, useRef, useState } from 'react';
import { LogOut, AlertTriangle, Bot, FileText } from 'lucide-react';
import {
  AuthStatus,
  fetchAuthStatus,
  getLiveWebSocketUrl,
  logoutSession,
  sendFastChat,
  streamStructuredPlanRequest,
} from './lib/api';
import { LiveAudioManager } from './lib/audio';
import { AuthGate } from './components/AuthGate';
import { AvatarCanvas, AvatarState } from './components/AvatarCanvas';
import {
  ConnectionStatus,
  SelectedModel,
  VoiceControls,
} from './components/VoiceControls';
import { ChatPanel, TimelineMessage } from './components/ChatPanel';
import { ArtifactsPanel, PlanArtifact } from './components/ArtifactsPanel';

const PLANS_STORAGE_KEY = 'avatar_hito2_plans';
const TAB_STORAGE_KEY = 'avatar_mobile_tab';

function loadSavedPlans(): PlanArtifact[] {
  try {
    const raw = sessionStorage.getItem(PLANS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PlanArtifact[];
    return Array.isArray(parsed)
      ? parsed.map((p) => (p.status === 'streaming' ? { ...p, status: 'done' } : p))
      : [];
  } catch {
    return [];
  }
}

export function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [auth, setAuth] = useState<AuthStatus>({
    authenticated: false,
    configured: true,
    live_model: 'gemini-live-1',
    chat_model: 'gemini-3.5-flash-lite',
  });

  // Voice & Avatar state
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('disconnected');
  const [statusDetail, setStatusDetail] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [outputAudioLevel, setOutputAudioLevel] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [selectedModel, setSelectedModel] = useState<SelectedModel>('flash-lite');

  // Chat, Plans & mobile tabs (reload-safe)
  const [messages, setMessages] = useState<TimelineMessage[]>([]);
  const [sendingChat, setSendingChat] = useState(false);
  const [plans, setPlans] = useState<PlanArtifact[]>(loadSavedPlans);
  const [activePlanId, setActivePlanId] = useState<string | null>(() => {
    const saved = loadSavedPlans();
    return saved.length > 0 ? saved[saved.length - 1].id : null;
  });
  const [mobileTab, setMobileTab] = useState<'assistant' | 'artifacts'>(() => {
    const saved = sessionStorage.getItem(TAB_STORAGE_KEY);
    return saved === 'artifacts' ? 'artifacts' : 'assistant';
  });

  const wsRef = useRef<WebSocket | null>(null);
  const audioRef = useRef<LiveAudioManager | null>(null);
  const pingIntervalRef = useRef<number | null>(null);
  const intentionalCloseRef = useRef(false);
  const restPlanAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(PLANS_STORAGE_KEY, JSON.stringify(plans.slice(-15)));
    } catch {
      // ignore storage quota
    }
  }, [plans]);

  useEffect(() => {
    try {
      sessionStorage.setItem(TAB_STORAGE_KEY, mobileTab);
    } catch {
      // ignore
    }
  }, [mobileTab]);

  const loadAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    try {
      const status = await fetchAuthStatus();
      setAuth(status);
    } catch {
      setAuth((prev) => ({ ...prev, authenticated: false }));
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  const stopVoiceSession = useCallback(async () => {
    intentionalCloseRef.current = true;
    if (pingIntervalRef.current !== null) {
      window.clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close(1000, 'User ended session');
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (audioRef.current) {
      await audioRef.current.stop();
      audioRef.current = null;
    }
    setConnectionStatus('disconnected');
    setStatusDetail(null);
    setIsSpeaking(false);
    setOutputAudioLevel(0);
    setMicLevel(0);
    setMuted(false);
  }, []);

  useEffect(() => {
    return () => {
      void stopVoiceSession();
      restPlanAbortRef.current?.abort();
    };
  }, [stopVoiceSession]);

  const appendOrUpdateVoiceTranscript = useCallback(
    (role: 'user' | 'model', text: string, finished: boolean) => {
      const clean = text.trim();
      if (!clean) return;
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.source === 'voice' && last.role === role && !last.id.endsWith(':done')) {
          const updated: TimelineMessage = {
            ...last,
            id: finished ? `${last.id}:done` : last.id,
            text: `${last.text}${last.text.endsWith(' ') ? '' : ' '}${clean}`.trim(),
          };
          return [...prev.slice(0, -1), updated];
        }
        return [
          ...prev,
          {
            id: `voice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}${finished ? ':done' : ''}`,
            role,
            text: clean,
            source: 'voice',
          },
        ];
      });
    },
    [],
  );

  const handlePlanEvent = useCallback(
    (msg: {
      type: string;
      planId?: string;
      title?: string;
      model?: string;
      delta?: string;
      markdown?: string;
      message?: string;
    }) => {
      const id = msg.planId || `plan-${Date.now()}`;
      if (msg.type === 'plan_started') {
        const newPlan: PlanArtifact = {
          id,
          title: msg.title || 'Plan estructurado',
          model: msg.model || 'gemini-4-neon',
          markdown: '',
          status: 'streaming',
          createdAt: new Date().toLocaleTimeString('es-CL', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        };
        setPlans((prev) => [...prev, newPlan]);
        setActivePlanId(id);
      } else if (msg.type === 'plan_chunk' && msg.delta) {
        setPlans((prev) =>
          prev.map((p) => (p.id === id ? { ...p, markdown: p.markdown + msg.delta } : p)),
        );
      } else if (msg.type === 'plan_complete') {
        setPlans((prev) =>
          prev.map((p) =>
            p.id === id
              ? {
                  ...p,
                  title: msg.title || p.title,
                  model: msg.model || p.model,
                  markdown: msg.markdown ?? p.markdown,
                  status: 'done',
                }
              : p,
          ),
        );
      } else if (msg.type === 'plan_cancelled') {
        setPlans((prev) =>
          prev.map((p) => (p.id === id ? { ...p, status: 'cancelled' } : p)),
        );
      } else if (msg.type === 'plan_error') {
        setPlans((prev) =>
          prev.map((p) =>
            p.id === id
              ? { ...p, status: 'error', errorMessage: msg.message || 'Error generando el plan.' }
              : p,
          ),
        );
      }
    },
    [],
  );

  const startVoiceSession = useCallback(async () => {
    setErrorBanner(null);
    intentionalCloseRef.current = false;
    setConnectionStatus('connecting');
    setStatusDetail('Solicitando acceso al micrófono...');

    try {
      // 1. Initialize mic & AudioWorklet FIRST (prevents WS race while user accepts mic popup)
      const audio = new LiveAudioManager({
        onPcmChunk: (pcmBuffer) => {
          const ws = wsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(pcmBuffer);
          }
        },
        onOutputLevel: (level) => setOutputAudioLevel(level),
        onMicLevel: (level) => setMicLevel(level),
        onSpeakingChange: (speaking) => setIsSpeaking(speaking),
      });
      audioRef.current = audio;
      await audio.start();

      // 2. Open WebSocket AFTER mic is ready and attach all listeners synchronously
      setStatusDetail('Conectando con Gemini Live...');
      const plannerChoice = selectedModel === 'carbon' ? 'carbon' : 'neon';
      const ws = new WebSocket(getLiveWebSocketUrl(plannerChoice));
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        setStatusDetail('Conectado. Preparando sesión de voz...');
        pingIntervalRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          audioRef.current?.enqueuePcm24k(event.data);
          return;
        }
        if (typeof event.data !== 'string') return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'status') {
            if (msg.status === 'ready') {
              setConnectionStatus('ready');
              setStatusDetail(
                msg.resumed
                  ? 'Sesión renovada sin cortes. Habla cuando quieras.'
                  : 'Listo. Habla cuando quieras (puedes interrumpir o pedir planes complejos).',
              );
            } else if (msg.status === 'reconnecting') {
              setConnectionStatus('reconnecting');
              setStatusDetail(msg.detail || 'Reconectando sesión...');
            }
          } else if (msg.type === 'interrupted') {
            audioRef.current?.interrupt();
          } else if (msg.type === 'transcript') {
            const role = msg.role === 'user' ? 'user' : 'model';
            appendOrUpdateVoiceTranscript(role, msg.text || '', Boolean(msg.finished));
          } else if (
            msg.type === 'plan_started' ||
            msg.type === 'plan_chunk' ||
            msg.type === 'plan_complete' ||
            msg.type === 'plan_cancelled' ||
            msg.type === 'plan_error'
          ) {
            handlePlanEvent(msg);
          } else if (msg.type === 'error') {
            setErrorBanner(msg.message || 'Error en la sesión de voz.');
            setConnectionStatus('error');
          }
        } catch {
          // ignore malformed control message
        }
      };

      ws.onerror = () => {
        if (!intentionalCloseRef.current) {
          setErrorBanner('No se pudo conectar al WebSocket de voz. Intenta nuevamente.');
        }
      };

      ws.onclose = (ev) => {
        if (!intentionalCloseRef.current && (ev.code === 1008 || ev.code === 4401)) {
          setErrorBanner('Tu sesión expiró. Vuelve a ingresar tu clave.');
          setAuth((prev) => ({ ...prev, authenticated: false }));
        }
        void stopVoiceSession();
      };
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Permiso de micrófono denegado. Habilítalo en tu navegador para hablar.'
          : err instanceof Error
            ? err.message
            : 'No se pudo iniciar la sesión de voz.';
      setErrorBanner(message);
      await stopVoiceSession();
    }
  }, [appendOrUpdateVoiceTranscript, handlePlanEvent, selectedModel, stopVoiceSession]);

  const handleToggleVoice = useCallback(() => {
    if (
      connectionStatus === 'ready' ||
      connectionStatus === 'connecting' ||
      connectionStatus === 'reconnecting'
    ) {
      void stopVoiceSession();
    } else {
      void startVoiceSession();
    }
  }, [connectionStatus, startVoiceSession, stopVoiceSession]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      audioRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleSelectModel = useCallback((model: SelectedModel) => {
    setSelectedModel(model);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const plannerChoice = model === 'carbon' ? 'carbon' : 'neon';
      wsRef.current.send(JSON.stringify({ type: 'set_planner_model', model: plannerChoice }));
    }
  }, []);

  const handleCancelPlan = useCallback((planId: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'cancel_plan', planId }));
    }
    if (restPlanAbortRef.current) {
      restPlanAbortRef.current.abort();
      restPlanAbortRef.current = null;
    }
    setPlans((prev) => prev.map((p) => (p.id === planId ? { ...p, status: 'cancelled' } : p)));
  }, []);

  const handleSendMessage = useCallback(
    async (text: string) => {
      setErrorBanner(null);

      // 1. If Live WebSocket is open, send text directly into the live session
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        setMessages((prev) => [
          ...prev,
          { id: `user-${Date.now()}`, role: 'user', text, source: 'voice' },
        ]);
        wsRef.current.send(JSON.stringify({ type: 'text', text }));
        return;
      }

      // 2. If Neon or Carbon is selected in text mode, stream a structured plan to ArtifactsPanel!
      if (selectedModel === 'neon' || selectedModel === 'carbon') {
        const planId = `rest-plan-${Date.now()}`;
        const title = text.length > 58 ? `${text.slice(0, 55)}...` : text;
        setMessages((prev) => [
          ...prev,
          { id: `chat-u-${Date.now()}`, role: 'user', text, source: 'chat' },
          {
            id: `chat-m-${Date.now() + 1}`,
            role: 'model',
            text: `Generando plan estructurado con ${selectedModel === 'carbon' ? 'Gemini 4 Carbon' : 'Gemini 4 Neon'} en el Panel de Artefactos...`,
            source: 'chat',
          },
        ]);
        setMobileTab('artifacts');

        restPlanAbortRef.current?.abort();
        const controller = new AbortController();
        restPlanAbortRef.current = controller;

        handlePlanEvent({
          type: 'plan_started',
          planId,
          title,
          model: selectedModel === 'carbon' ? 'gemini-4-carbon' : 'gemini-4-neon',
        });

        try {
          await streamStructuredPlanRequest(
            { titulo: title, objetivo: text, model: selectedModel },
            (ev) => {
              if (ev.type === 'plan_started') return; // already initialized with planId
              handlePlanEvent({ ...ev, planId });
            },
            controller.signal,
          );
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            handlePlanEvent({ type: 'plan_cancelled', planId });
          } else if (err instanceof Error && err.message === 'UNAUTHORIZED') {
            setAuth((prev) => ({ ...prev, authenticated: false }));
          } else {
            handlePlanEvent({
              type: 'plan_error',
              planId,
              message: err instanceof Error ? err.message : 'Error generando el plan.',
            });
          }
        } finally {
          if (restPlanAbortRef.current === controller) {
            restPlanAbortRef.current = null;
          }
        }
        return;
      }

      // 3. Otherwise use stateless fast text chat (gemini-3.5-flash-lite)
      const userMsg: TimelineMessage = {
        id: `chat-u-${Date.now()}`,
        role: 'user',
        text,
        source: 'chat',
      };
      const nextMessages = [...messages, userMsg];
      setMessages(nextMessages);
      setSendingChat(true);

      try {
        const history = nextMessages.slice(-20).map((m) => ({
          role: m.role,
          text: m.text,
        }));
        const res = await sendFastChat(history);
        setMessages((prev) => [
          ...prev,
          {
            id: `chat-m-${Date.now()}`,
            role: 'model',
            text: res.reply,
            source: 'chat',
          },
        ]);
      } catch (err) {
        if (err instanceof Error && err.message === 'UNAUTHORIZED') {
          setAuth((prev) => ({ ...prev, authenticated: false }));
          return;
        }
        setErrorBanner(err instanceof Error ? err.message : 'Error al enviar mensaje.');
      } finally {
        setSendingChat(false);
      }
    },
    [handlePlanEvent, messages, selectedModel],
  );

  const handleLogout = useCallback(async () => {
    await stopVoiceSession();
    restPlanAbortRef.current?.abort();
    await logoutSession();
    setAuth((prev) => ({ ...prev, authenticated: false }));
    setMessages([]);
  }, [stopVoiceSession]);

  if (authLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-950 text-sm text-slate-400">
        Cargando asistente...
      </div>
    );
  }

  if (!auth.authenticated) {
    return <AuthGate configured={auth.configured} onAuthenticated={() => void loadAuthStatus()} />;
  }

  const isLiveConnected = connectionStatus === 'ready';
  const isPlanning = plans.some((p) => p.status === 'streaming');
  const avatarState: AvatarState = isSpeaking
    ? 'speaking'
    : isPlanning
      ? 'planning'
      : isLiveConnected && !muted
        ? 'listening'
        : 'idle';
  const avatarAudioLevel = isSpeaking ? outputAudioLevel : isLiveConnected ? micLevel * 0.45 : 0;

  return (
    <div className="flex h-dvh flex-col bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-950/90 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
            <Bot className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-sm font-semibold leading-tight text-slate-100">
              Avatar Personal
            </h1>
            <p className="text-[11px] text-slate-400">
              Gemini Live · Flash-Lite · Neon / Carbon
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleLogout()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Bloquear</span>
        </button>
      </header>

      {/* Error banner */}
      {errorBanner && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-300 underline hover:text-rose-100"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div
        role="tablist"
        aria-label="Secciones"
        className="mx-4 mt-3 grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 lg:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'assistant'}
          onClick={() => setMobileTab('assistant')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
            mobileTab === 'assistant'
              ? 'bg-cyan-500/20 text-cyan-200'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Bot className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Asistente</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'artifacts'}
          onClick={() => setMobileTab('artifacts')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
            mobileTab === 'artifacts'
              ? 'bg-cyan-500/20 text-cyan-200'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            Artefactos{plans.length > 0 ? ` (${plans.length})` : ''}
          </span>
        </button>
      </div>

      {/* Main Responsive Workspace (2 columns on desktop, tabs on mobile) */}
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        {/* Left Column: Avatar + Controls + Chat */}
        <section
          aria-label="Avatar y conversación"
          className={`min-h-0 flex-col gap-4 lg:col-span-5 lg:flex ${
            mobileTab === 'assistant' ? 'flex' : 'hidden'
          }`}
        >
          <div className="shrink-0 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <AvatarCanvas
              state={avatarState}
              audioLevel={avatarAudioLevel}
              emotion={
                isSpeaking
                  ? 'happy'
                  : isPlanning
                    ? 'focused'
                    : isLiveConnected
                      ? 'curious'
                      : 'neutral'
              }
            />
            <div className="mt-4">
              <VoiceControls
                connectionStatus={connectionStatus}
                muted={muted}
                selectedModel={selectedModel}
                statusDetail={statusDetail}
                onToggleVoice={handleToggleVoice}
                onToggleMute={handleToggleMute}
                onSelectModel={handleSelectModel}
              />
            </div>
          </div>

          <ChatPanel
            messages={messages}
            sending={sendingChat}
            isLiveConnected={isLiveConnected}
            onSendMessage={(text) => void handleSendMessage(text)}
          />
        </section>

        {/* Right Column: Artifacts Panel */}
        <div
          className={`min-h-0 lg:col-span-7 lg:block ${
            mobileTab === 'artifacts' ? 'block' : 'hidden'
          }`}
        >
          <ArtifactsPanel
            plans={plans}
            activePlanId={activePlanId}
            liveModel={auth.live_model}
            chatModel={auth.chat_model}
            isLiveConnected={isLiveConnected}
            onSelectPlan={setActivePlanId}
            onCancelPlan={handleCancelPlan}
          />
        </div>
      </main>
    </div>
  );
}

export default App;
