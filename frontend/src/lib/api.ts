/**
 * API helper using relative paths by default (unified Worker/Cloud Run deploy)
 * with optional VITE_API_URL support for future frontend/backend separation.
 */

const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

export function getApiBaseUrl(): string {
  return API_BASE;
}

export type MemoryCategory = 'personal' | 'emociones' | 'objetivos' | 'preferencias' | 'otro';

export interface MemoryRecord {
  id: string;
  category: MemoryCategory;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface PersistedPlanRecord {
  id: string;
  title: string;
  model: string;
  markdown: string;
  created_at: string;
}

export interface AuthUser {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface AuthStatus {
  authenticated: boolean;
  configured: boolean;
  google_client_id?: string | null;
  google_oauth_enabled?: boolean;
  workspace_connected?: boolean;
  user?: AuthUser | null;
  live_model: string;
  chat_model: string;
}

export interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

export interface ChatReply {
  reply: string;
  model: string;
}

export interface PlanSseEvent {
  type: 'plan_started' | 'plan_chunk' | 'plan_complete' | 'plan_cancelled' | 'plan_error';
  planId?: string;
  title?: string;
  model?: string;
  delta?: string;
  markdown?: string;
  message?: string;
}

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export function getLiveWebSocketUrl(
  plannerModel: 'neon' | 'carbon' = 'neon',
  incognito = false,
  voice = 'Aoede',
  avatarId?: string | null,
): string {
  const params = new URLSearchParams({
    planner: plannerModel,
    voice,
    ...(incognito ? { incognito: '1' } : {}),
    ...(avatarId ? { avatarId } : {}),
  });
  const query = `?${params.toString()}`;
  if (API_BASE) {
    const parsed = new URL(API_BASE);
    const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${parsed.host}/ws/live${query}`;
  }
  const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProtocol}//${window.location.host}/ws/live${query}`;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch(apiUrl('/api/auth/status'), {
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error('No se pudo verificar el estado de sesión.');
  }
  return res.json();
}

export async function loginWithGoogleToken(
  accessToken: string,
  expiresIn = 3500,
): Promise<{ authenticated: boolean; user?: AuthUser }> {
  const res = await fetch(apiUrl('/api/auth/google/token'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_token: accessToken, expires_in: expiresIn }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || 'No se pudo iniciar sesión con Google.');
  }
  return res.json();
}

export async function fetchWorkspaceToken(): Promise<{
  connected: boolean;
  access_token?: string;
  expires_in?: number;
}> {
  const res = await fetch(apiUrl('/api/workspace/token'), {
    credentials: 'include',
  });
  if (!res.ok) return { connected: false };
  return res.json();
}

export async function disconnectWorkspaceBackend(): Promise<void> {
  await fetch(apiUrl('/api/workspace/disconnect'), {
    method: 'POST',
    credentials: 'include',
  }).catch(() => {});
}

export async function loginWithAccessKey(accessKey: string): Promise<void> {
  const res = await fetch(apiUrl('/api/auth/login'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_key: accessKey }),
  });
  if (!res.ok) {
    let detail = 'Clave de acceso incorrecta.';
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') detail = body.detail;
    } catch {
      // keep default
    }
    throw new Error(detail);
  }
}

export async function logoutSession(): Promise<void> {
  await fetch(apiUrl('/api/auth/logout'), {
    method: 'POST',
    credentials: 'include',
  });
}

export async function sendFastChat(messages: ChatTurn[], incognito = false): Promise<ChatReply> {
  const res = await fetch(apiUrl('/api/chat'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, incognito }),
  });
  if (res.status === 401) {
    throw new Error('UNAUTHORIZED');
  }
  if (!res.ok) {
    let detail = 'Error al comunicarse con el asistente.';
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') detail = body.detail;
    } catch {
      // keep default
    }
    throw new Error(detail);
  }
  return res.json();
}

export async function streamStructuredPlanRequest(
  params: { titulo?: string; objetivo: string; model: 'neon' | 'carbon'; incognito?: boolean },
  onEvent: (event: PlanSseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(apiUrl('/api/plan'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal,
  });

  if (res.status === 401) {
    throw new Error('UNAUTHORIZED');
  }
  if (!res.ok || !res.body) {
    let detail = 'Error al iniciar la planificación.';
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') detail = body.detail;
    } catch {
      // keep default
    }
    throw new Error(detail);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() ?? '';

      for (const chunk of chunks) {
        for (const line of chunk.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload) continue;
          try {
            onEvent(JSON.parse(payload) as PlanSseEvent);
          } catch {
            // ignore malformed chunk
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// --- Hito 3: Persistent Plans & Memories ---

export async function fetchSavedPlans(): Promise<PersistedPlanRecord[]> {
  const res = await fetch(apiUrl('/api/plans'), { credentials: 'include' });
  if (!res.ok) return [];
  const data = (await res.json()) as { plans?: PersistedPlanRecord[] };
  return data.plans ?? [];
}

export async function deleteSavedPlan(planId: string): Promise<void> {
  await fetch(apiUrl(`/api/plans/${encodeURIComponent(planId)}`), {
    method: 'DELETE',
    credentials: 'include',
  });
}

export async function fetchMemories(): Promise<MemoryRecord[]> {
  const res = await fetch(apiUrl('/api/memories'), { credentials: 'include' });
  if (!res.ok) return [];
  const data = (await res.json()) as { memories?: MemoryRecord[] };
  return data.memories ?? [];
}

export async function createMemory(
  category: MemoryCategory,
  content: string,
): Promise<MemoryRecord> {
  const res = await fetch(apiUrl('/api/memories'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, content }),
  });
  if (!res.ok) {
    throw new Error('No se pudo guardar el recuerdo.');
  }
  const data = (await res.json()) as { memory: MemoryRecord };
  return data.memory;
}

export async function updateMemory(
  id: string,
  category: MemoryCategory,
  content: string,
): Promise<MemoryRecord> {
  const res = await fetch(apiUrl(`/api/memories/${encodeURIComponent(id)}`), {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, content }),
  });
  if (!res.ok) {
    throw new Error('No se pudo actualizar el recuerdo.');
  }
  const data = (await res.json()) as { memory: MemoryRecord };
  return data.memory;
}

export async function deleteMemory(id: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/memories/${encodeURIComponent(id)}`), {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error('No se pudo eliminar el recuerdo.');
  }
}

export async function extractMemories(
  messages: ChatTurn[],
  incognito = false,
): Promise<{ saved: MemoryRecord[]; skippedReason?: string }> {
  const res = await fetch(apiUrl('/api/memories/extract'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, incognito }),
  });
  if (!res.ok) {
    throw new Error('No se pudieron extraer recuerdos de la conversación.');
  }
  return res.json();
}

export interface AvatarMouthConfig {
  x: number;
  y: number;
  width: number;
  mode: 'jaw' | 'cartoon';
}

export interface UserSettings {
  avatar_image: string | null;
  avatar_mouth: AvatarMouthConfig | null;
  google_client_id: string | null;
  live_voice: string;
}

export async function fetchSettings(): Promise<UserSettings> {
  const res = await fetch(apiUrl('/api/settings'), { credentials: 'include' });
  if (!res.ok) {
    return {
      avatar_image: null,
      avatar_mouth: null,
      google_client_id: null,
      live_voice: 'Aoede',
    };
  }
  return res.json();
}

export async function saveSettings(
  patch: Partial<UserSettings>,
): Promise<void> {
  const res = await fetch(apiUrl('/api/settings'), {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    let detail = 'No se pudo guardar la configuración.';
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') detail = body.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
}

// --- Multi-Avatar / Speaker Profiles ---

export type AvatarType = 'svg' | 'image' | '3d-custom' | '3d-file';

export type AvatarSpecies =
  | 'human'
  | 'elf'
  | 'cat'
  | 'fox'
  | 'robot'
  | 'alien'
  | 'demon'
  | 'spirit';

export interface AvatarPreset3D {
  species?: AvatarSpecies;
  skinColor: string;
  secondaryColor?: string;
  headWidth?: number;
  eyeSize?: number;
  eyeStyle?: 'normal' | 'anime' | 'cat' | 'visor' | 'star';
  eyeColor: string;
  blush?: boolean;
  hairStyle: 'short' | 'long' | 'bun' | 'curly' | 'spiky' | 'mohawk' | 'none';
  hairColor: string;
  headgear?: 'none' | 'horns' | 'halo' | 'crown' | 'antennae';
  glasses: 'none' | 'round' | 'square' | 'cyber';
  shirtColor: string;
  headphones: boolean;
  camera?: {
    zoom: number;
    offsetY: number;
    rotY: number;
    rotX: number;
  };
}

export interface AvatarRecord {
  id: string;
  name: string;
  avatar_type: AvatarType;
  image_data: string | null;
  mouth_config: AvatarMouthConfig | null;
  preset_3d: AvatarPreset3D | null;
  voice_name: string;
  voice_pitch: number;
  personality: string;
  is_active: boolean;
  created_at: string;
}

export async function fetchAvatars(): Promise<AvatarRecord[]> {
  const res = await fetch(apiUrl('/api/avatars'), { credentials: 'include' });
  if (!res.ok) return [];
  const data = (await res.json()) as { avatars?: AvatarRecord[] };
  return data.avatars ?? [];
}

export async function createAvatar(
  payload: Partial<AvatarRecord> & { name: string },
): Promise<AvatarRecord> {
  const res = await fetch(apiUrl('/api/avatars'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('No se pudo crear el avatar.');
  const data = (await res.json()) as { avatar: AvatarRecord };
  return data.avatar;
}

export async function updateAvatar(
  id: string,
  patch: Partial<AvatarRecord>,
): Promise<AvatarRecord> {
  const res = await fetch(apiUrl(`/api/avatars/${encodeURIComponent(id)}`), {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('No se pudo actualizar el avatar.');
  const data = (await res.json()) as { avatar: AvatarRecord };
  return data.avatar;
}

export async function activateAvatar(id: string): Promise<void> {
  await fetch(apiUrl(`/api/avatars/${encodeURIComponent(id)}/activate`), {
    method: 'POST',
    credentials: 'include',
  });
}

export async function deleteAvatar(id: string): Promise<void> {
  await fetch(apiUrl(`/api/avatars/${encodeURIComponent(id)}`), {
    method: 'DELETE',
    credentials: 'include',
  });
}

// --- Capacity & Firewall Status ---

export interface CapacitySnapshot {
  total_models: number;
  available_models: string[];
  exhausted_models: string[];
  capacity_pct: number;
  recommended_model: string | null;
  firewall_active: boolean;
  firewall_reason: string | null;
  firewall_until: number | null;
  firewall_remaining_sec: number;
  voice_opens_last_min: number;
  day_utc: string;
}

export async function fetchCapacityStatus(): Promise<CapacitySnapshot | null> {
  try {
    const res = await fetch(apiUrl('/api/system/capacity'), {
      credentials: 'include',
    });
    if (!res.ok) return null;
    return (await res.json()) as CapacitySnapshot;
  } catch {
    return null;
  }
}

export async function resetFirewallStatus(): Promise<CapacitySnapshot | null> {
  const res = await fetch(apiUrl('/api/system/firewall/reset'), {
    method: 'POST',
    credentials: 'include',
  });
  if (!res.ok) return null;
  return (await res.json()) as CapacitySnapshot;
}

