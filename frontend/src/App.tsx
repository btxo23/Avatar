import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LogOut,
  AlertTriangle,
  Bot,
  EyeOff,
  Eye,
  Calendar,
  Users,
  Brain,
  Maximize2,
  Minimize2,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Sparkles,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import {
  AuthStatus,
  AvatarMouthConfig,
  AvatarRecord,
  CapacitySnapshot,
  MemoryCategory,
  MemoryRecord,
  activateAvatar,
  createAvatar,
  createMemory,
  deleteAvatar,
  deleteMemory,
  deleteSavedPlan,
  disconnectWorkspaceBackend,
  extractMemories,
  fetchAuthStatus,
  fetchAvatars,
  fetchCapacityStatus,
  fetchMemories,
  fetchSavedPlans,
  fetchSettings,
  fetchWorkspaceToken,
  getApiBaseUrl,
  getLiveWebSocketUrl,
  loginWithGoogleToken,
  logoutSession,
  resetFirewallStatus,
  saveSettings,
  sendFastChat,
  streamStructuredPlanRequest,
  updateAvatar,
  updateMemory,
} from './lib/api';
import { LiveAudioManager } from './lib/audio';
import { loadModelFile, saveModelFile } from './lib/modelStore';
import {
  clearAccessToken,
  getAccessToken,
  hasValidAccessToken,
  resolveGoogleClientId,
  revokeAccessToken,
  setAccessToken,
} from './services/googleAuth';
import { AuthGate } from './components/AuthGate';
import {
  AvatarCanvas,
  AvatarState,
  DEFAULT_MOUTH_CONFIG,
} from './components/AvatarCanvas';
import { type AvatarCameraConfig, DEFAULT_PRESET_3D } from './components/Avatar3DCanvas';
import {
  ConnectionStatus,
  SelectedModel,
  VoiceControls,
} from './components/VoiceControls';
import { ChatPanel, TimelineMessage } from './components/ChatPanel';
import { ArtifactsPanel, PlanArtifact } from './components/ArtifactsPanel';
import { GalleryTab } from './components/GalleryTab';
import {
  PendingWorkspaceAction,
  WorkspaceConfirmModal,
  WorkspaceConnectModal,
} from './components/WorkspaceModal';

type AppMode = 'talk' | 'avatars' | 'gallery' | 'memory';
const APP_MODE_STORAGE_KEY = 'avatar_app_mode';
const INCOGNITO_STORAGE_KEY = 'avatar_incognito';

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('es-CL', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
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

  // Custom Avatar, Multi-Speaker Studio, Voice & Google Workspace state
  const [avatars, setAvatars] = useState<AvatarRecord[]>([]);
  const [activeAvatarId, setActiveAvatarId] = useState<string | null>(null);
  const [activeModelBuffer, setActiveModelBuffer] = useState<ArrayBuffer | null>(null);

  const [customAvatarUrl, setCustomAvatarUrl] = useState<string | null>(null);
  const [avatarMouth, setAvatarMouth] = useState<AvatarMouthConfig>(DEFAULT_MOUTH_CONFIG);
  const [liveVoice, setLiveVoice] = useState<string>('Aoede');
  const [googleClientId, setGoogleClientId] = useState<string | null>(() =>
    resolveGoogleClientId() || null,
  );
  const [workspaceConnected, setWorkspaceConnected] = useState<boolean>(() =>
    hasValidAccessToken(),
  );
  const [showWorkspaceConnect, setShowWorkspaceConnect] = useState(false);
  const [pendingWorkspaceAction, setPendingWorkspaceAction] =
    useState<PendingWorkspaceAction | null>(null);

  // Hito 3: Persistent Memories, Plans & Incognito Mode
  const [incognito, setIncognito] = useState<boolean>(
    () => sessionStorage.getItem(INCOGNITO_STORAGE_KEY) === '1',
  );
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [extractingMemories, setExtractingMemories] = useState(false);
  const [memoryToast, setMemoryToast] = useState<string | null>(null);

  const [messages, setMessages] = useState<TimelineMessage[]>([]);
  const [sendingChat, setSendingChat] = useState(false);
  const [plans, setPlans] = useState<PlanArtifact[]>([]);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<AppMode>(() => {
    const saved = sessionStorage.getItem(APP_MODE_STORAGE_KEY);
    if (saved === 'avatars' || saved === 'gallery' || saved === 'memory') return saved;
    return 'talk';
  });
  const [immersiveMode, setImmersiveMode] = useState(false);
  const [showChatInTalk, setShowChatInTalk] = useState(true);
  const [capacity, setCapacity] = useState<CapacitySnapshot | null>(null);
  const [showCapacityPopover, setShowCapacityPopover] = useState(false);
  const [activeLiveModelName, setActiveLiveModelName] = useState<string | null>(null);
  const [resettingFirewall, setResettingFirewall] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const audioRef = useRef<LiveAudioManager | null>(null);
  const pingIntervalRef = useRef<number | null>(null);
  const intentionalCloseRef = useRef(false);
  const restPlanAbortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<TimelineMessage[]>([]);
  const incognitoRef = useRef(incognito);
  const avatarsRef = useRef<AvatarRecord[]>([]);
  const activeAvatarIdRef = useRef<string | null>(null);
  const activeAvatarNameRef = useRef<string>('Asistente');
  const pendingSwitchAvatarRef = useRef<{ id: string; name: string; requestedAt: number } | null>(
    null,
  );
  const pendingSwitchTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const swappingWsRef = useRef(false);
  const wasEverReadyRef = useRef(false);
  const autoReconnectAttemptsRef = useRef(0);
  const recentDropTsRef = useRef<number[]>([]);
  const openLiveWsRef = useRef<((overrideAvatarId?: string | null) => void) | null>(null);

  const activeAvatar =
    avatars.find((a) => a.id === activeAvatarId) ??
    avatars.find((a) => a.is_active) ??
    avatars[0] ??
    null;

  useEffect(() => {
    avatarsRef.current = avatars;
  }, [avatars]);

  useEffect(() => {
    activeAvatarIdRef.current = activeAvatar?.id ?? null;
    activeAvatarNameRef.current = activeAvatar?.name || 'Asistente';
  }, [activeAvatar?.id, activeAvatar?.name]);

  useEffect(() => {
    if (activeAvatar?.avatar_type === '3d-file') {
      void loadModelFile(activeAvatar.id).then((buf) => setActiveModelBuffer(buf));
    } else {
      setActiveModelBuffer(null);
    }
  }, [activeAvatar?.id, activeAvatar?.avatar_type]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    incognitoRef.current = incognito;
    try {
      sessionStorage.setItem(INCOGNITO_STORAGE_KEY, incognito ? '1' : '0');
    } catch {
      // ignore
    }
  }, [incognito]);

  useEffect(() => {
    try {
      sessionStorage.setItem(APP_MODE_STORAGE_KEY, activeMode);
    } catch {
      // ignore
    }
  }, [activeMode]);

  useEffect(() => {
    if (!immersiveMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setImmersiveMode(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
      }
    };
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        // Keep immersive overlay if user only exited browser fullscreen or exit smoothly
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [immersiveMode]);

  const enterImmersive = useCallback(() => {
    setImmersiveMode(true);
    try {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        void document.documentElement.requestFullscreen().catch(() => {});
      }
    } catch {
      // Fullscreen API optional (e.g. iOS Safari)
    }
  }, []);

  const exitImmersive = useCallback(() => {
    setImmersiveMode(false);
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshCapacity = useCallback(async () => {
    const snap = await fetchCapacityStatus();
    if (snap) setCapacity(snap);
  }, []);

  const handleResetFirewall = useCallback(async () => {
    setResettingFirewall(true);
    try {
      const snap = await resetFirewallStatus();
      if (snap) {
        setCapacity(snap);
        setErrorBanner(null);
      }
    } finally {
      setResettingFirewall(false);
    }
  }, []);

  const loadCloudData = useCallback(async () => {
    const [mems, savedPlans, settings, savedAvatars, cap] = await Promise.all([
      fetchMemories(),
      fetchSavedPlans(),
      fetchSettings(),
      fetchAvatars(),
      fetchCapacityStatus(),
    ]);
    if (cap) setCapacity(cap);
    setMemories(mems);
    setAvatars(savedAvatars);
    const current = savedAvatars.find((a) => a.is_active) ?? savedAvatars[0] ?? null;
    if (current) {
      setActiveAvatarId(current.id);
      setLiveVoice(current.voice_name);
    } else if (settings.live_voice) {
      setLiveVoice(settings.live_voice);
    }
    setCustomAvatarUrl(settings.avatar_image);
    if (settings.avatar_mouth) {
      setAvatarMouth(settings.avatar_mouth);
    }
    if (settings.google_client_id) {
      setGoogleClientId(settings.google_client_id);
    }
    setPlans(
      savedPlans.map((p) => ({
        id: p.id,
        title: p.title,
        model: p.model,
        markdown: p.markdown,
        status: 'done',
        createdAt: formatShortDate(p.created_at),
      })),
    );
    if (savedPlans.length > 0) {
      setActivePlanId((prev) => prev ?? savedPlans[0].id);
    }
  }, []);

  const loadAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    try {
      const status = await fetchAuthStatus();
      setAuth(status);
      if (status.google_client_id) {
        setGoogleClientId(status.google_client_id);
      }
      if (status.authenticated) {
        void loadCloudData();
        // Silently hydrate / auto-refresh Google Workspace token across all devices
        void fetchWorkspaceToken().then((wt) => {
          if (wt.connected && wt.access_token) {
            setAccessToken(wt.access_token, wt.expires_in ?? 3500);
            setWorkspaceConnected(true);
          }
        });
      }
    } catch {
      setAuth((prev) => ({ ...prev, authenticated: false }));
    } finally {
      setAuthLoading(false);
    }
  }, [loadCloudData]);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  const showMemoryToast = useCallback((text: string) => {
    setMemoryToast(text);
    window.setTimeout(() => {
      setMemoryToast((prev) => (prev === text ? null : prev));
    }, 4000);
  }, []);

  const runMemoryExtraction = useCallback(
    async (silentIfEmpty = false) => {
      if (incognitoRef.current) return;
      const turns = messagesRef.current.map((m) => ({ role: m.role, text: m.text }));
      if (turns.length === 0) return;

      setExtractingMemories(true);
      try {
        const result = await extractMemories(turns, false);
        if (result.saved.length > 0) {
          setMemories((prev) => [...result.saved, ...prev]);
          showMemoryToast(
            result.saved.length === 1
              ? '1 recuerdo guardado'
              : `${result.saved.length} recuerdos guardados`,
          );
        } else if (!silentIfEmpty) {
          showMemoryToast('Sin nuevos recuerdos que agregar');
        }
      } catch (err) {
        if (!silentIfEmpty) {
          setErrorBanner(
            err instanceof Error ? err.message : 'No se pudieron guardar los aprendizajes.',
          );
        }
      } finally {
        setExtractingMemories(false);
      }
    },
    [showMemoryToast],
  );

  const stopVoiceSession = useCallback(
    async (shouldExtract = false) => {
      intentionalCloseRef.current = true;
      swappingWsRef.current = false;
      pendingSwitchAvatarRef.current = null;
      if (pendingSwitchTimerRef.current !== null) {
        window.clearTimeout(pendingSwitchTimerRef.current);
        pendingSwitchTimerRef.current = null;
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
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

      if (shouldExtract && !incognitoRef.current && messagesRef.current.length >= 2) {
        void runMemoryExtraction(true);
      }
    },
    [runMemoryExtraction],
  );

  useEffect(() => {
    return () => {
      void stopVoiceSession(false);
      restPlanAbortRef.current?.abort();
    };
  }, [stopVoiceSession]);

  const appendOrUpdateVoiceTranscript = useCallback(
    (role: 'user' | 'model', text: string, finished: boolean) => {
      const clean = text.trim();
      if (!clean) return;
      const speaker = role === 'user' ? 'Tú' : activeAvatarNameRef.current;
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (
          last &&
          last.source === 'voice' &&
          last.role === role &&
          last.speakerName === speaker &&
          !last.id.endsWith(':done')
        ) {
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
            speakerName: speaker,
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
          createdAt: formatShortDate(new Date().toISOString()),
        };
        setPlans((prev) => [newPlan, ...prev]);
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

  const openLiveWebSocket = useCallback(
    (overrideAvatarId?: string | null) => {
      if (intentionalCloseRef.current || !audioRef.current) return;

      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (pingIntervalRef.current !== null) {
        window.clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = null;
      }

      // Close previous WS cleanly without stopping the live microphone or AudioContext
      if (wsRef.current) {
        swappingWsRef.current = true;
        try {
          wsRef.current.close(1000, 'Hot-swap reconnect');
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      const targetId = overrideAvatarId ?? activeAvatarIdRef.current;
      const targetAv =
        avatarsRef.current.find((a) => a.id === targetId) ??
        avatarsRef.current.find((a) => a.is_active) ??
        avatarsRef.current[0] ??
        null;

      if (targetAv) {
        audioRef.current.setPlaybackRate(targetAv.voice_pitch ?? 1.0);
      }

      const plannerChoice = selectedModel === 'carbon' ? 'carbon' : 'neon';
      const voiceToUse = targetAv?.voice_name || liveVoice;
      const ws = new WebSocket(
        getLiveWebSocketUrl(plannerChoice, incognitoRef.current, voiceToUse, targetAv?.id),
      );
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;
      swappingWsRef.current = false;

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        setStatusDetail(
          targetAv ? `Conectando con ${targetAv.name}...` : 'Preparando sesión de voz...',
        );
        pingIntervalRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 12000);
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        if (event.data instanceof ArrayBuffer) {
          audioRef.current?.enqueuePcm24k(event.data);
          return;
        }
        if (typeof event.data !== 'string') return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'status') {
            if (msg.status === 'ready') {
              wasEverReadyRef.current = true;
              autoReconnectAttemptsRef.current = 0;
              recentDropTsRef.current = [];
              setActiveLiveModelName(typeof msg.model === 'string' ? msg.model : null);
              void refreshCapacity();
              setErrorBanner(null);
              setConnectionStatus('ready');
              const speakerLabel =
                (typeof msg.avatarName === 'string' && msg.avatarName) ||
                activeAvatarNameRef.current ||
                targetAv?.name;
              setStatusDetail(
                incognitoRef.current
                  ? 'Listo en Modo Incógnito (no se guardarán recuerdos).'
                  : msg.resumed
                    ? 'Conexión continua activa. Habla cuando quieras.'
                    : `Listo${speakerLabel ? ` · Hablando con ${speakerLabel}` : ''}. Habla cuando quieras.`,
              );
            } else if (msg.status === 'reconnecting') {
              setConnectionStatus('reconnecting');
              setStatusDetail(msg.detail || 'Manteniendo conexión de voz...');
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
          } else if (msg.type === 'switch_avatar' && msg.avatarId) {
            const nextId = String(msg.avatarId);
            const nextName = String(msg.name || 'nuevo avatar');
            pendingSwitchAvatarRef.current = {
              id: nextId,
              name: nextName,
              requestedAt: Date.now(),
            };
            showMemoryToast(`Al terminar, pasaremos con ${nextName}...`);
            if (pendingSwitchTimerRef.current !== null) {
              window.clearTimeout(pendingSwitchTimerRef.current);
            }
            pendingSwitchTimerRef.current = window.setTimeout(() => {
              const p = pendingSwitchAvatarRef.current;
              if (!p) return;
              pendingSwitchAvatarRef.current = null;
              setActiveAvatarId(p.id);
              activeAvatarIdRef.current = p.id;
              activeAvatarNameRef.current = p.name;
              setAvatars((prev) => prev.map((a) => ({ ...a, is_active: a.id === p.id })));
              showMemoryToast(`Ahora hablando con ${p.name}`);
              const target = avatarsRef.current.find((a) => a.id === p.id);
              audioRef.current?.setPlaybackRate(target?.voice_pitch ?? 1.0);
              audioRef.current?.interrupt();
              if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                setStatusDetail(`Cambiando a ${p.name}...`);
                wsRef.current.send(
                  JSON.stringify({
                    type: 'switch_avatar',
                    avatarId: p.id,
                    voiceName: target?.voice_name,
                  }),
                );
              } else {
                openLiveWsRef.current?.(p.id);
              }
            }, 4200);
          } else if (msg.type === 'workspace_action') {
            setPendingWorkspaceAction({
              actionId: String(msg.actionId || ''),
              name: msg.name,
              args: (msg.args ?? {}) as Record<string, unknown>,
            });
          } else if (msg.type === 'capacity_update') {
            void refreshCapacity();
          } else if (msg.type === 'error') {
            if (msg.code === 'FIREWALL_ACTIVE') {
              setErrorBanner(msg.message || 'Cortafuegos activo: pausa temporal de solicitudes de voz.');
              void refreshCapacity();
            } else if (msg.code === 'QUOTA_EXCEEDED') {
              setErrorBanner(
                msg.message ||
                  'Se alcanzó el límite gratuito temporal de Gemini Live. Espera ~1 minuto o usa el chat de texto.',
              );
              void refreshCapacity();
            } else {
              // Only show status hint; server/client auto-recover
              setStatusDetail(msg.message || 'Reconectando sesión de voz...');
            }
          }
        } catch {
          // ignore malformed control message
        }
      };

      ws.onerror = () => {
        // Handled cleanly by onclose auto-reconnect
      };

      ws.onclose = (ev) => {
        // Ignore stale or intentionally swapped sockets
        if (wsRef.current !== ws || swappingWsRef.current || intentionalCloseRef.current) {
          return;
        }
        if (pingIntervalRef.current !== null) {
          window.clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }
        wsRef.current = null;

        if (ev.code === 4401) {
          setErrorBanner('Tu sesión expiró. Vuelve a iniciar sesión.');
          setAuth((prev) => ({ ...prev, authenticated: false }));
          void stopVoiceSession(false);
          return;
        }

        if (ev.code === 4429) {
          setErrorBanner(
            (prev) =>
              prev ||
              'Se alcanzó el límite gratuito temporal de voz de Gemini Live. Espera unos minutos o usa el chat de texto.',
          );
          void refreshCapacity();
          void stopVoiceSession(false);
          return;
        }

        // Local fuse: too many unexpected drops in 60s -> pause instead of looping
        const nowTs = Date.now();
        recentDropTsRef.current = [...recentDropTsRef.current.filter((t) => nowTs - t < 60000), nowTs];
        if (recentDropTsRef.current.length >= 6) {
          recentDropTsRef.current = [];
          setErrorBanner('Pausa de seguridad: demasiados cortes seguidos. Espera un momento y vuelve a iniciar la voz.');
          void refreshCapacity();
          void stopVoiceSession(false);
          return;
        }

        // Keep microphone alive & auto-reconnect continuously until the user explicitly stops
        if (audioRef.current && !intentionalCloseRef.current) {
          autoReconnectAttemptsRef.current += 1;
          const delay = Math.min(4000, 350 * autoReconnectAttemptsRef.current);
          setConnectionStatus('reconnecting');
          setStatusDetail('Manteniendo conexión continua...');
          reconnectTimerRef.current = window.setTimeout(() => {
            openLiveWsRef.current?.();
          }, delay);
          return;
        }

        void stopVoiceSession(false);
      };
    },
    [appendOrUpdateVoiceTranscript, handlePlanEvent, liveVoice, refreshCapacity, selectedModel, showMemoryToast, stopVoiceSession],
  );

  useEffect(() => {
    if (!auth.authenticated) return;
    const id = window.setInterval(() => {
      void refreshCapacity();
    }, 25000);
    return () => window.clearInterval(id);
  }, [auth.authenticated, refreshCapacity]);

  useEffect(() => {
    openLiveWsRef.current = openLiveWebSocket;
  }, [openLiveWebSocket]);

  // Immediately recover WebSocket if network blipped or mobile tab returned from background
  useEffect(() => {
    const wakeIfNeeded = () => {
      if (intentionalCloseRef.current || !audioRef.current) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        autoReconnectAttemptsRef.current = 0;
        openLiveWsRef.current?.();
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') wakeIfNeeded();
    };
    window.addEventListener('online', wakeIfNeeded);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('online', wakeIfNeeded);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const switchActiveSpeakerOnLiveWs = useCallback(
    (targetId: string, overrideVoice?: string) => {
      if (intentionalCloseRef.current || !audioRef.current) return;
      const targetAv = avatarsRef.current.find((a) => a.id === targetId) ?? null;
      audioRef.current.setPlaybackRate(targetAv?.voice_pitch ?? 1.0);
      audioRef.current.interrupt();
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        setStatusDetail(
          targetAv ? `Cambiando a ${targetAv.name}...` : 'Cambiando de orador...',
        );
        ws.send(
          JSON.stringify({
            type: 'switch_avatar',
            avatarId: targetId,
            voiceName: overrideVoice || targetAv?.voice_name,
          }),
        );
      } else {
        openLiveWsRef.current?.(targetId);
      }
    },
    [],
  );

  const executePendingAvatarSwitch = useCallback(() => {
    const pending = pendingSwitchAvatarRef.current;
    if (!pending) return;
    pendingSwitchAvatarRef.current = null;
    if (pendingSwitchTimerRef.current !== null) {
      window.clearTimeout(pendingSwitchTimerRef.current);
      pendingSwitchTimerRef.current = null;
    }
    setActiveAvatarId(pending.id);
    activeAvatarIdRef.current = pending.id;
    activeAvatarNameRef.current = pending.name;
    setAvatars((prev) => prev.map((a) => ({ ...a, is_active: a.id === pending.id })));
    showMemoryToast(`Ahora hablando con ${pending.name}`);
    // Switch speaker OVER the same persistent WebSocket (zero disconnect, mic stays live!)
    switchActiveSpeakerOnLiveWs(pending.id);
  }, [showMemoryToast, switchActiveSpeakerOnLiveWs]);

  const startVoiceSession = useCallback(async () => {
    setErrorBanner(null);
    intentionalCloseRef.current = false;
    wasEverReadyRef.current = false;
    autoReconnectAttemptsRef.current = 0;
    pendingSwitchAvatarRef.current = null;
    if (pendingSwitchTimerRef.current !== null) {
      window.clearTimeout(pendingSwitchTimerRef.current);
      pendingSwitchTimerRef.current = null;
    }
    setConnectionStatus('connecting');
    setStatusDetail('Solicitando acceso al micrófono...');

    try {
      if (!audioRef.current) {
        const audio = new LiveAudioManager({
          onPcmChunk: (pcmBuffer) => {
            const ws = wsRef.current;
            if (ws && ws.readyState === WebSocket.OPEN) {
              ws.send(pcmBuffer);
            }
          },
          onOutputLevel: (level) => setOutputAudioLevel(level),
          onMicLevel: (level) => setMicLevel(level),
          onSpeakingChange: (speaking) => {
            setIsSpeaking(speaking);
            // Polite handoff: once Avatar 1 finishes speaking, hot-swap immediately to Avatar 2
            if (!speaking && pendingSwitchAvatarRef.current) {
              const elapsed = Date.now() - pendingSwitchAvatarRef.current.requestedAt;
              if (elapsed >= 350) {
                window.setTimeout(() => executePendingAvatarSwitch(), 180);
              }
            }
          },
        });
        audio.setPlaybackRate(activeAvatar?.voice_pitch ?? 1.0);
        audioRef.current = audio;
        await audio.start();
      }

      setStatusDetail('Conectando con Gemini Live...');
      openLiveWebSocket(activeAvatar?.id);
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Permiso de micrófono denegado. Habilítalo en tu navegador para hablar.'
          : err instanceof Error
            ? err.message
            : 'No se pudo iniciar la sesión de voz.';
      setErrorBanner(message);
      await stopVoiceSession(false);
    }
  }, [activeAvatar, executePendingAvatarSwitch, openLiveWebSocket, stopVoiceSession]);

  const handleSelectVoice = useCallback(
    (voice: string) => {
      setLiveVoice(voice);
      if (activeAvatar) {
        setAvatars((prev) =>
          prev.map((a) => (a.id === activeAvatar.id ? { ...a, voice_name: voice } : a)),
        );
        void updateAvatar(activeAvatar.id, { voice_name: voice }).catch(() => {});
        if (audioRef.current && !intentionalCloseRef.current) {
          switchActiveSpeakerOnLiveWs(activeAvatar.id, voice);
        }
      }
      void saveSettings({ live_voice: voice }).catch(() => {});
    },
    [activeAvatar, switchActiveSpeakerOnLiveWs],
  );

  const handleToggleVoice = useCallback(() => {
    if (
      connectionStatus === 'ready' ||
      connectionStatus === 'connecting' ||
      connectionStatus === 'reconnecting'
    ) {
      void stopVoiceSession(true);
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

  const handleDeletePlan = useCallback(async (planId: string) => {
    setPlans((prev) => prev.filter((p) => p.id !== planId));
    setActivePlanId((prev) => (prev === planId ? null : prev));
    await deleteSavedPlan(planId).catch(() => {});
  }, []);

  const handleAddMemory = useCallback(async (category: MemoryCategory, content: string) => {
    const created = await createMemory(category, content);
    setMemories((prev) => [created, ...prev]);
  }, []);

  const handleUpdateMemory = useCallback(
    async (id: string, category: MemoryCategory, content: string) => {
      const updated = await updateMemory(id, category, content);
      setMemories((prev) => prev.map((m) => (m.id === id ? updated : m)));
    },
    [],
  );

  const handleDeleteMemory = useCallback(async (id: string) => {
    await deleteMemory(id);
    setMemories((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const handleSendMessage = useCallback(
    async (text: string) => {
      setErrorBanner(null);

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        setMessages((prev) => [
          ...prev,
          { id: `user-${Date.now()}`, role: 'user', text, source: 'voice' },
        ]);
        wsRef.current.send(JSON.stringify({ type: 'text', text }));
        return;
      }

      if (selectedModel === 'neon' || selectedModel === 'carbon') {
        let activeId = `rest-plan-${Date.now()}`;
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
        restPlanAbortRef.current?.abort();
        const controller = new AbortController();
        restPlanAbortRef.current = controller;

        try {
          await streamStructuredPlanRequest(
            { titulo: title, objetivo: text, model: selectedModel, incognito: incognitoRef.current },
            (ev) => {
              if (ev.type === 'plan_started') {
                activeId = ev.planId || activeId;
                handlePlanEvent({ ...ev, planId: activeId });
              } else {
                handlePlanEvent({ ...ev, planId: ev.planId || activeId });
              }
            },
            controller.signal,
          );
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            handlePlanEvent({ type: 'plan_cancelled', planId: activeId });
          } else if (err instanceof Error && err.message === 'UNAUTHORIZED') {
            setAuth((prev) => ({ ...prev, authenticated: false }));
          } else {
            handlePlanEvent({
              type: 'plan_error',
              planId: activeId,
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

      const userMsg: TimelineMessage = {
        id: `chat-u-${Date.now()}`,
        role: 'user',
        text,
        source: 'chat',
        speakerName: 'Tú',
      };
      const nextMessages = [...messages, userMsg];
      setMessages(nextMessages);
      setSendingChat(true);

      try {
        const history = nextMessages.slice(-20).map((m) => ({
          role: m.role,
          text: m.text,
        }));
        const res = await sendFastChat(history, incognitoRef.current);
        setMessages((prev) => [
          ...prev,
          {
            id: `chat-m-${Date.now()}`,
            role: 'model',
            text: res.reply,
            source: 'chat',
            speakerName: activeAvatarNameRef.current,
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

  const handleUploadAvatar = useCallback(
    async (compressedDataUrl: string) => {
      setCustomAvatarUrl(compressedDataUrl);
      try {
        if (activeAvatar) {
          const nextMouth = activeAvatar.mouth_config ?? avatarMouth ?? DEFAULT_MOUTH_CONFIG;
          setAvatars((prev) =>
            prev.map((a) =>
              a.id === activeAvatar.id
                ? {
                    ...a,
                    avatar_type: 'image',
                    image_data: compressedDataUrl,
                    mouth_config: nextMouth,
                  }
                : a,
            ),
          );
          await updateAvatar(activeAvatar.id, {
            avatar_type: 'image',
            image_data: compressedDataUrl,
            mouth_config: nextMouth,
          });
        } else {
          await saveSettings({ avatar_image: compressedDataUrl });
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'No se pudo guardar la imagen.');
      }
    },
    [activeAvatar, avatarMouth],
  );

  const mouthSaveTimerRef = useRef<number | null>(null);
  const handleChangeMouthConfig = useCallback(
    (cfg: AvatarMouthConfig) => {
      setAvatarMouth(cfg);
      const targetAvatarId = activeAvatar?.id ?? null;
      if (targetAvatarId) {
        setAvatars((prev) =>
          prev.map((a) => (a.id === targetAvatarId ? { ...a, mouth_config: cfg } : a)),
        );
      }
      if (mouthSaveTimerRef.current !== null) {
        window.clearTimeout(mouthSaveTimerRef.current);
      }
      mouthSaveTimerRef.current = window.setTimeout(() => {
        if (targetAvatarId) {
          void updateAvatar(targetAvatarId, { mouth_config: cfg }).catch(() => {});
        } else {
          void saveSettings({ avatar_mouth: cfg }).catch(() => {});
        }
      }, 350);
    },
    [activeAvatar?.id],
  );

  const handleResetAvatar = useCallback(async () => {
    setCustomAvatarUrl(null);
    if (activeAvatar) {
      setAvatars((prev) =>
        prev.map((a) =>
          a.id === activeAvatar.id ? { ...a, avatar_type: 'svg', image_data: null } : a,
        ),
      );
      await updateAvatar(activeAvatar.id, { avatar_type: 'svg', image_data: null }).catch(() => {});
    } else {
      await saveSettings({ avatar_image: null }).catch(() => {});
    }
  }, [activeAvatar]);

  const handleSaveGoogleClientId = useCallback(async (cid: string) => {
    setGoogleClientId(cid);
    await saveSettings({ google_client_id: cid });
  }, []);

  const handleAuthorizeWorkspace = useCallback(async () => {
    if (auth.google_oauth_enabled) {
      window.location.href = `${getApiBaseUrl()}/api/auth/google/start?workspace=1`;
      return;
    }
    const token = await getAccessToken({ interactive: true, clientId: googleClientId });
    await loginWithGoogleToken(token, 3500).catch(() => {});
    setWorkspaceConnected(true);
    setShowWorkspaceConnect(false);
  }, [auth.google_oauth_enabled, googleClientId]);

  const handleWorkspaceActionComplete = useCallback(
    (result: { status: 'ok' | 'cancelled' | 'error'; detail: string }) => {
      const action = pendingWorkspaceAction;
      setPendingWorkspaceAction(null);
      if (action && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'workspace_action_result',
            actionId: action.actionId,
            name: action.name,
            status: result.status,
            detail: result.detail,
          }),
        );
      }
      if (result.status === 'ok') {
        showMemoryToast(result.detail.slice(0, 60));
      }
    },
    [pendingWorkspaceAction, showMemoryToast],
  );

  const cameraSaveTimerRef = useRef<number | null>(null);
  const handleChangeCameraConfig = useCallback((cam: AvatarCameraConfig) => {
    const targetId = activeAvatarIdRef.current;
    if (!targetId) return;
    let nextPreset: AvatarRecord['preset_3d'] = null;
    setAvatars((prev) =>
      prev.map((a) => {
        if (a.id !== targetId) return a;
        const merged = {
          ...DEFAULT_PRESET_3D,
          ...(a.preset_3d ?? {}),
          camera: cam,
        };
        nextPreset = merged;
        return { ...a, preset_3d: merged };
      }),
    );
    if (cameraSaveTimerRef.current !== null) {
      window.clearTimeout(cameraSaveTimerRef.current);
    }
    cameraSaveTimerRef.current = window.setTimeout(() => {
      const currentAv = avatarsRef.current.find((a) => a.id === targetId);
      const presetToSave = nextPreset ?? {
        ...DEFAULT_PRESET_3D,
        ...(currentAv?.preset_3d ?? {}),
        camera: cam,
      };
      void updateAvatar(targetId, { preset_3d: presetToSave }).catch(() => {});
    }, 450);
  }, []);

  const handleSaveAvatar = useCallback(
    async (
      existingId: string | null,
      payload: Partial<AvatarRecord> & { name: string },
      pendingGlbBuffer?: ArrayBuffer | null,
    ) => {
      let saved: AvatarRecord;
      if (existingId) {
        saved = await updateAvatar(existingId, payload);
        await activateAvatar(saved.id);
        setAvatars((prev) =>
          prev.map((a) =>
            a.id === saved.id ? { ...saved, is_active: true } : { ...a, is_active: false },
          ),
        );
      } else {
        saved = await createAvatar({ ...payload, is_active: true });
        setAvatars((prev) => [
          ...prev.map((a) => ({ ...a, is_active: false })),
          { ...saved, is_active: true },
        ]);
      }
      if (pendingGlbBuffer) {
        await saveModelFile(saved.id, pendingGlbBuffer);
        setActiveModelBuffer(pendingGlbBuffer);
      }
      setActiveAvatarId(saved.id);
      activeAvatarIdRef.current = saved.id;
      activeAvatarNameRef.current = saved.name;
      setLiveVoice(saved.voice_name);
      if (audioRef.current && !intentionalCloseRef.current) {
        switchActiveSpeakerOnLiveWs(saved.id, saved.voice_name);
      }
    },
    [switchActiveSpeakerOnLiveWs],
  );

  const handleApplyFromGallery = useCallback(
    async (mode: 'new' | 'replace', itemName: string, vrmBuffer: ArrayBuffer) => {
      if (mode === 'replace' && activeAvatar) {
        await handleSaveAvatar(
          activeAvatar.id,
          {
            name: activeAvatar.name,
            avatar_type: '3d-file',
            image_data: null,
            preset_3d: {
              ...DEFAULT_PRESET_3D,
              ...(activeAvatar.preset_3d ?? {}),
              species: 'robot',
            },
            voice_name: activeAvatar.voice_name,
            voice_pitch: activeAvatar.voice_pitch,
            personality: activeAvatar.personality,
            is_active: true,
          },
          vrmBuffer,
        );
      } else {
        await handleSaveAvatar(
          null,
          {
            name: itemName,
            avatar_type: '3d-file',
            image_data: null,
            preset_3d: { ...DEFAULT_PRESET_3D, species: 'robot' },
            voice_name: 'Aoede',
            voice_pitch: 1.0,
            personality: '',
            is_active: true,
          },
          vrmBuffer,
        );
      }
      setActiveMode('talk');
    },
    [activeAvatar, handleSaveAvatar],
  );

  const handleActivateAvatar = useCallback(
    async (id: string) => {
      setActiveAvatarId(id);
      activeAvatarIdRef.current = id;
      let targetVoice: string | undefined;
      setAvatars((prev) => {
        const target = prev.find((a) => a.id === id);
        if (target) {
          targetVoice = target.voice_name;
          setLiveVoice(target.voice_name);
          activeAvatarNameRef.current = target.name;
        }
        return prev.map((a) => ({ ...a, is_active: a.id === id }));
      });
      await activateAvatar(id).catch(() => {});
      // Switch speaker OVER the same persistent WebSocket — zero disconnect, mic stays live!
      if (audioRef.current && !intentionalCloseRef.current) {
        switchActiveSpeakerOnLiveWs(id, targetVoice);
      }
    },
    [switchActiveSpeakerOnLiveWs],
  );

  const handleDeleteAvatar = useCallback(async (id: string) => {
    await deleteAvatar(id);
    setAvatars((prev) => {
      const next = prev.filter((a) => a.id !== id);
      if (activeAvatarId === id) {
        setActiveAvatarId(next[0]?.id ?? null);
      }
      return next;
    });
  }, [activeAvatarId]);

  const handleLogout = useCallback(async () => {
    await stopVoiceSession(false);
    restPlanAbortRef.current?.abort();
    clearAccessToken();
    setWorkspaceConnected(false);
    await logoutSession();
    setAuth((prev) => ({ ...prev, authenticated: false }));
    setMessages([]);
    setPlans([]);
    setMemories([]);
  }, [stopVoiceSession]);

  if (authLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-950 text-sm text-slate-400">
        Cargando asistente...
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <AuthGate
        configured={auth.configured}
        googleClientId={auth.google_client_id || googleClientId}
        googleOauthEnabled={auth.google_oauth_enabled}
        onAuthenticated={() => void loadAuthStatus()}
      />
    );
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

  const avatarEmotion = isSpeaking
    ? 'happy'
    : isPlanning
      ? 'focused'
      : isLiveConnected
        ? 'curious'
        : 'neutral';

  const navItems: Array<{
    id: AppMode;
    label: string;
    icon: typeof Bot;
    badge?: number | 'dot';
  }> = [
    { id: 'talk', label: 'Hablar', icon: Bot },
    { id: 'avatars', label: 'Avatares', icon: Users, badge: avatars.length || undefined },
    { id: 'gallery', label: 'Galería', icon: Sparkles },
    { id: 'memory', label: 'Memoria', icon: Brain, badge: memories.length || undefined },
  ];

  return (
    <div className="flex h-dvh overflow-hidden overscroll-none bg-slate-950 text-slate-100">
      {/* Hidden trigger used by voice-driven switch_avatar to reconnect cleanly */}
      <button
        id="voice-reconnect-trigger"
        type="button"
        onClick={() => void startVoiceSession()}
        className="hidden"
        aria-hidden="true"
      />

      {/* Desktop Navigation Rail (Option A: 4 clean top-level modes, zero nested tabs) */}
      <aside
        aria-label="Navegación principal"
        className="hidden w-20 shrink-0 flex-col items-center justify-between border-r border-slate-800/80 bg-slate-950/95 py-4 lg:flex"
      >
        <div className="flex flex-col items-center gap-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-300 shadow-sm shadow-cyan-500/10">
            <Bot className="h-5 w-5" aria-hidden="true" />
          </div>

          <nav className="flex flex-col items-center gap-2">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveMode(item.id)}
                  className={`relative flex w-16 flex-col items-center gap-1 rounded-xl px-1 py-2.5 text-[11px] font-medium transition ${
                    isActive
                      ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-500/40'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.badge === 'dot' ? (
                    <span className="absolute top-2 right-2.5 h-2 w-2 animate-pulse rounded-full bg-amber-400" />
                  ) : typeof item.badge === 'number' && item.badge > 0 ? (
                    <span className="absolute top-1.5 right-1.5 rounded-full bg-slate-800 px-1.5 text-[9px] font-semibold text-slate-300">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={enterImmersive}
            title="Modo inmersivo (solo avatar en pantalla completa)"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-200"
          >
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            title="Bloquear sesión"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-400 transition hover:border-rose-500/40 hover:text-rose-200"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal, Whisper-Quiet Top Bar */}
        <header className="relative z-[60] flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/70 bg-slate-950/90 px-4 py-2.5 backdrop-blur">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate text-sm font-semibold text-slate-100">
              {activeAvatar?.name || 'Avatar Personal'}
            </span>
            {isLiveConnected && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                En vivo
              </span>
            )}
            {incognito && (
              <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
                <EyeOff className="h-2.5 w-2.5" aria-hidden="true" />
                Incógnito
              </span>
            )}
          </div>

          {capacity && (
            <div className="relative flex min-w-0 flex-1 justify-center">
              <button
                type="button"
                onClick={() => {
                  setShowCapacityPopover((v) => !v);
                  void refreshCapacity();
                }}
                className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                  capacity.firewall_active
                    ? 'border-red-500/50 bg-red-500/15 text-red-200'
                    : capacity.capacity_pct < 40
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                }`}
                aria-label="Capacidad de voz gratuita"
              >
                {capacity.firewall_active ? (
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-800 sm:w-24">
                  <span
                    className={`block h-full rounded-full ${
                      capacity.firewall_active ? 'bg-red-400' : capacity.capacity_pct < 40 ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                    style={{ width: `${capacity.firewall_active ? 100 : capacity.capacity_pct}%` }}
                  />
                </span>
                <span>
                  {capacity.firewall_active
                    ? `Pausa ${capacity.firewall_remaining_sec}s`
                    : `${capacity.available_models.length}/${capacity.total_models}`}
                </span>
              </button>
              {showCapacityPopover && (
                <div className="absolute top-full z-[70] mt-2 w-72 max-w-[90vw] rounded-xl border border-slate-700 bg-slate-900 p-3 text-xs text-slate-200 shadow-xl">
                  <p className="mb-1 font-semibold">
                    Voz gratuita: {capacity.available_models.length} de {capacity.total_models} motores ({capacity.capacity_pct}%)
                  </p>
                  {activeLiveModelName && <p className="text-cyan-300">En uso: {activeLiveModelName}</p>}
                  {capacity.recommended_model && (
                    <p className="text-slate-400">Siguiente: {capacity.recommended_model}</p>
                  )}
                  {capacity.exhausted_models.length > 0 && (
                    <p className="mt-1 text-amber-300">Agotados hoy: {capacity.exhausted_models.join(', ')}</p>
                  )}
                  <p className="mt-1 text-slate-400">Conexiones de voz último minuto: {capacity.voice_opens_last_min}</p>
                  {capacity.firewall_active ? (
                    <div className="mt-2 rounded-lg border border-red-500/40 bg-red-500/10 p-2 text-red-200">
                      <p>Cortafuegos activo: {capacity.firewall_reason || 'actividad inusual'}.</p>
                      <button
                        type="button"
                        disabled={resettingFirewall}
                        onClick={() => void handleResetFirewall()}
                        className="mt-1.5 rounded-md border border-red-400/50 px-2 py-1 font-medium hover:bg-red-500/20 disabled:opacity-50"
                      >
                        {resettingFirewall ? 'Reiniciando…' : 'Reiniciar cortafuegos'}
                      </button>
                    </div>
                  ) : (
                    <p className="mt-2 text-emerald-300">Cortafuegos: todo normal.</p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={enterImmersive}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/20"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Inmersivo</span>
            </button>

            <button
              type="button"
              onClick={() => setShowWorkspaceConnect(true)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                workspaceConnected
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">
                {workspaceConnected ? 'Google OK' : 'Google'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-xs text-slate-400 transition hover:border-slate-700 hover:text-white lg:hidden"
              aria-label="Bloquear sesión"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Error banner */}
        {errorBanner && (
          <div
            role="alert"
            className="mx-4 mt-3 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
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

        {/* Active Mode Workspace */}
        <main className="min-h-0 flex-1 overflow-y-auto p-3 pb-20 lg:overflow-hidden lg:p-4 lg:pb-4">
          {/* MODE 1: HABLAR (Avatar Protagonist + Optional Collapsible Chat) */}
          {activeMode === 'talk' && (
            <div
              className={`flex flex-col gap-4 lg:grid lg:h-full lg:min-h-0 ${
                showChatInTalk ? 'lg:grid-cols-12' : 'lg:grid-cols-1'
              }`}
            >
              {/* Avatar Protagonist Stage */}
              <section
                aria-label="Escenario del Avatar"
                className={`relative flex shrink-0 flex-col justify-between rounded-2xl border border-slate-800/90 bg-gradient-to-b from-slate-900/90 via-slate-950 to-slate-950 p-4 lg:min-h-0 ${
                  showChatInTalk ? 'lg:col-span-7' : 'mx-auto w-full max-w-4xl'
                }`}
              >
                {/* Top Strip: Speaker Switcher + Stage Toggles */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto pb-1">
                    {avatars.map((av, idx) => {
                      const isAct = activeAvatar?.id === av.id;
                      return (
                        <button
                          key={av.id}
                          type="button"
                          onClick={() => void handleActivateAvatar(av.id)}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                            isAct
                              ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                              : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                          }`}
                        >
                          <span className="font-mono text-[10px] opacity-70">#{idx + 1}</span>
                          <span className="max-w-24 truncate">{av.name}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowChatInTalk((v) => !v)}
                      title={showChatInTalk ? 'Ocultar chat' : 'Mostrar chat'}
                      className={`hidden items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition lg:inline-flex ${
                        showChatInTalk
                          ? 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                          : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      }`}
                    >
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{showChatInTalk ? 'Ocultar chat' : 'Mostrar chat'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={enterImmersive}
                      title="Solo Avatar en pantalla completa"
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-200 transition hover:bg-cyan-500/25"
                    >
                      <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Solo Avatar</span>
                    </button>
                  </div>
                </div>

                {/* Center Hero Avatar */}
                <div className="my-auto flex flex-col items-center justify-center py-4">
                  <AvatarCanvas
                    size="hero"
                    interactive3d
                    state={avatarState}
                    audioLevel={avatarAudioLevel}
                    avatarType={
                      activeAvatar ? activeAvatar.avatar_type : customAvatarUrl ? 'image' : 'svg'
                    }
                    customImageUrl={activeAvatar ? activeAvatar.image_data : customAvatarUrl}
                    mouthConfig={activeAvatar?.mouth_config ?? avatarMouth}
                    preset3d={activeAvatar?.preset_3d ?? null}
                    modelBuffer={activeModelBuffer}
                    onUploadImage={(dataUrl) => void handleUploadAvatar(dataUrl)}
                    onResetImage={() => void handleResetAvatar()}
                    onChangeMouthConfig={handleChangeMouthConfig}
                    onCameraChange={handleChangeCameraConfig}
                    emotion={avatarEmotion}
                  />
                </div>

                {/* Bottom Voice Controls Dock */}
                <div className="shrink-0">
                  <VoiceControls
                    connectionStatus={connectionStatus}
                    muted={muted}
                    selectedModel={selectedModel}
                    liveVoice={activeAvatar?.voice_name || liveVoice}
                    statusDetail={statusDetail}
                    onToggleVoice={handleToggleVoice}
                    onToggleMute={handleToggleMute}
                    onSelectModel={handleSelectModel}
                    onSelectVoice={handleSelectVoice}
                  />
                </div>
              </section>

              {/* Companion Chat Panel */}
              {showChatInTalk && (
                <section
                  aria-label="Chat de texto"
                  className="flex min-h-[340px] flex-col lg:col-span-5 lg:min-h-0"
                >
                  <ChatPanel
                    messages={messages}
                    sending={sendingChat}
                    isLiveConnected={isLiveConnected}
                    incognito={incognito}
                    extractingMemories={extractingMemories}
                    memoryToast={memoryToast}
                    onSendMessage={(text) => void handleSendMessage(text)}
                    onSaveLearnings={() => void runMemoryExtraction(false)}
                  />
                </section>
              )}
            </div>
          )}

          {/* MODE 2: ESTUDIO DE AVATARES (Voice, Behavior, Camera Angle & Robot Customizer) */}
          {activeMode === 'avatars' && (
            <div className="h-full min-h-0">
              <ArtifactsPanel
                activeTab="avatars"
                hideTabs
                onChangeTab={() => {}}
                plans={plans}
                activePlanId={activePlanId}
                memories={memories}
                avatars={avatars}
                activeAvatarId={activeAvatar?.id ?? null}
                incognito={incognito}
                liveModel={auth.live_model}
                chatModel={auth.chat_model}
                isLiveConnected={isLiveConnected}
                onSelectPlan={setActivePlanId}
                onCancelPlan={handleCancelPlan}
                onDeletePlan={handleDeletePlan}
                onAddMemory={handleAddMemory}
                onUpdateMemory={handleUpdateMemory}
                onDeleteMemory={handleDeleteMemory}
                onSaveAvatar={handleSaveAvatar}
                onActivateAvatar={handleActivateAvatar}
                onDeleteAvatar={handleDeleteAvatar}
                onUseAvatarNow={() => setActiveMode('talk')}
                onOpenGallery={() => setActiveMode('gallery')}
              />
            </div>
          )}

          {/* MODE 3: GALERÍA 3D DEDICADA (Full-Screen Open Source VRM Catalog) */}
          {activeMode === 'gallery' && (
            <div className="h-full min-h-0">
              <GalleryTab
                activeAvatar={activeAvatar}
                onApplyFromGallery={handleApplyFromGallery}
              />
            </div>
          )}

          {/* MODE 4: MEMORIA Y AJUSTES (Privacy, Workspace & Cloud Memories) */}
          {activeMode === 'memory' && (
            <div className="flex h-full min-h-0 flex-col gap-4">
              {/* Compact Settings & Connections Bar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-3">
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
                    Privacidad y conexiones
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Controla el modo incógnito y tu integración gratuita con Google Workspace.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={incognito}
                    onClick={() => setIncognito((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      incognito
                        ? 'border-violet-500/50 bg-violet-500/20 text-violet-200'
                        : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {incognito ? (
                      <EyeOff className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{incognito ? 'Modo Incógnito: ON' : 'Modo Incógnito: OFF'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowWorkspaceConnect(true)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      workspaceConnected
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {workspaceConnected ? 'Google Workspace conectado' : 'Conectar Google Workspace'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1">
                <ArtifactsPanel
                  activeTab="memory"
                  hideTabs
                  onChangeTab={() => {}}
                  plans={plans}
                  activePlanId={activePlanId}
                  memories={memories}
                  avatars={avatars}
                  activeAvatarId={activeAvatar?.id ?? null}
                  incognito={incognito}
                  liveModel={auth.live_model}
                  chatModel={auth.chat_model}
                  isLiveConnected={isLiveConnected}
                  onSelectPlan={setActivePlanId}
                  onCancelPlan={handleCancelPlan}
                  onDeletePlan={handleDeletePlan}
                  onAddMemory={handleAddMemory}
                  onUpdateMemory={handleUpdateMemory}
                  onDeleteMemory={handleDeleteMemory}
                  onSaveAvatar={handleSaveAvatar}
                  onActivateAvatar={handleActivateAvatar}
                  onDeleteAvatar={handleDeleteAvatar}
                />
              </div>
            </div>
          )}
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav
          aria-label="Navegación móvil"
          className="fixed right-0 bottom-0 left-0 z-30 grid grid-cols-4 border-t border-slate-800/90 bg-slate-950/95 px-2 py-1.5 backdrop-blur lg:hidden"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveMode(item.id)}
                className={`relative flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium transition ${
                  isActive ? 'text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span>{item.label}</span>
                {item.badge === 'dot' && (
                  <span className="absolute top-1.5 right-6 h-2 w-2 animate-pulse rounded-full bg-amber-400" />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* FULL-SCREEN IMMERSIVE MODE (Solo Avatar en pantalla completa) */}
      {immersiveMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Modo inmersivo solo avatar"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-slate-950"
        >
          {/* Ambient reactive aura backdrop */}
          <div
            className="pointer-events-none absolute inset-0 transition-opacity duration-150"
            style={{
              background: `radial-gradient(circle at 50% 45%, ${
                avatarState === 'speaking'
                  ? 'rgba(56, 189, 248, 0.22)'
                  : avatarState === 'listening'
                    ? 'rgba(16, 185, 129, 0.16)'
                    : 'rgba(99, 102, 241, 0.14)'
              }, rgba(2, 6, 23, 0.98) 70%)`,
            }}
          />

          {/* Full-screen Avatar Canvas */}
          <div className="relative flex h-full w-full items-center justify-center">
            <AvatarCanvas
              size="immersive"
              interactive3d
              state={avatarState}
              audioLevel={avatarAudioLevel}
              avatarType={
                activeAvatar ? activeAvatar.avatar_type : customAvatarUrl ? 'image' : 'svg'
              }
              customImageUrl={activeAvatar ? activeAvatar.image_data : customAvatarUrl}
              mouthConfig={activeAvatar?.mouth_config ?? avatarMouth}
              preset3d={activeAvatar?.preset_3d ?? null}
              modelBuffer={activeModelBuffer}
              onCameraChange={handleChangeCameraConfig}
              emotion={avatarEmotion}
            />
          </div>

          {/* Ultra-discreet Floating Bottom Controls Pill */}
          <div className="fixed bottom-6 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-slate-700/60 bg-slate-950/70 px-3 py-2 shadow-2xl backdrop-blur-md">
            <button
              type="button"
              onClick={handleToggleVoice}
              disabled={connectionStatus === 'connecting'}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition ${
                isLiveConnected
                  ? 'bg-rose-500/90 text-white hover:bg-rose-500'
                  : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
              }`}
            >
              {isLiveConnected ? (
                <>
                  <PhoneOff className="h-4 w-4" aria-hidden="true" />
                  <span>Colgar</span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>{connectionStatus === 'connecting' ? 'Conectando...' : 'Hablar'}</span>
                </>
              )}
            </button>

            {isLiveConnected && (
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? 'Activar micrófono' : 'Silenciar micrófono'}
                className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                  muted
                    ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700 bg-slate-900/80 text-slate-200 hover:border-slate-500'
                }`}
              >
                {muted ? (
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Mic className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={exitImmersive}
              aria-label="Salir de pantalla completa"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
            >
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Salir</span>
            </button>
          </div>
        </div>
      )}

      {showWorkspaceConnect && (
        <WorkspaceConnectModal
          googleClientId={googleClientId}
          connected={workspaceConnected}
          onSaveClientId={handleSaveGoogleClientId}
          onAuthorize={handleAuthorizeWorkspace}
          onDisconnect={() => {
            revokeAccessToken();
            void disconnectWorkspaceBackend();
            setWorkspaceConnected(false);
          }}
          onClose={() => setShowWorkspaceConnect(false)}
        />
      )}

      {pendingWorkspaceAction && (
        <WorkspaceConfirmModal
          action={pendingWorkspaceAction}
          googleClientId={googleClientId}
          onComplete={handleWorkspaceActionComplete}
        />
      )}
    </div>
  );
}

export default App;
