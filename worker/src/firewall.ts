import { getStorage } from './storage';
import type { Env } from './types';

export const DEFAULT_LIVE_MODEL_CHAIN = [
  'gemini-live-1',
  'gemini-3.8-live',
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-latest',
  'gemini-4-live',
] as const;

export function getLiveModelChain(env: Env): string[] {
  const primary = env.GEMINI_LIVE_MODEL || 'gemini-live-1';
  return Array.from(new Set([primary, ...DEFAULT_LIVE_MODEL_CHAIN]));
}

function utcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

interface FirewallState {
  trippedUntil: number;
  reason: string;
  recentVoiceTs: number[];
  recentApiTs: number[];
  recentErrorsTs: number[];
}

const DEFAULT_FIREWALL_STATE: FirewallState = {
  trippedUntil: 0,
  reason: '',
  recentVoiceTs: [],
  recentApiTs: [],
  recentErrorsTs: [],
};

// Burst limits (per 60-second sliding window) to prevent quota drain / reconnect storms
const WINDOW_MS = 60_000;
const MAX_VOICE_OPENS_PER_MIN = 12;
const MAX_API_CALLS_PER_MIN = 28;
const MAX_UPSTREAM_ERRORS_PER_MIN = 6;
const DEFAULT_COOLDOWN_MS = 3 * 60_000; // 3 minutes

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

async function readFirewallState(env: Env): Promise<FirewallState> {
  if (!env.DB) return { ...DEFAULT_FIREWALL_STATE };
  try {
    const raw = await getStorage(env, 'owner').getGlobalSetting('firewall_state_v1');
    if (!raw) return { ...DEFAULT_FIREWALL_STATE };
    const parsed = JSON.parse(raw) as Partial<FirewallState>;
    const now = Date.now();
    return {
      trippedUntil: typeof parsed.trippedUntil === 'number' ? parsed.trippedUntil : 0,
      reason: typeof parsed.reason === 'string' ? parsed.reason : '',
      recentVoiceTs: Array.isArray(parsed.recentVoiceTs)
        ? parsed.recentVoiceTs.filter((t) => typeof t === 'number' && now - t < WINDOW_MS)
        : [],
      recentApiTs: Array.isArray(parsed.recentApiTs)
        ? parsed.recentApiTs.filter((t) => typeof t === 'number' && now - t < WINDOW_MS)
        : [],
      recentErrorsTs: Array.isArray(parsed.recentErrorsTs)
        ? parsed.recentErrorsTs.filter((t) => typeof t === 'number' && now - t < WINDOW_MS)
        : [],
    };
  } catch {
    return { ...DEFAULT_FIREWALL_STATE };
  }
}

async function writeFirewallState(env: Env, state: FirewallState): Promise<void> {
  if (!env.DB) return;
  try {
    await getStorage(env, 'owner').setSetting('firewall_state_v1', JSON.stringify(state));
  } catch {
    // non-fatal
  }
}

export async function getExhaustedModelsToday(env: Env): Promise<string[]> {
  if (!env.DB) return [];
  try {
    const raw = await getStorage(env, 'owner').getGlobalSetting(`live_exhausted:${utcDayKey()}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function markModelExhaustedToday(env: Env, modelName: string): Promise<string[]> {
  const existing = await getExhaustedModelsToday(env);
  if (existing.includes(modelName)) return existing;
  const next = [...existing, modelName];
  if (env.DB) {
    try {
      await getStorage(env, 'owner').setSetting(
        `live_exhausted:${utcDayKey()}`,
        JSON.stringify(next),
      );
    } catch {
      // non-fatal
    }
  }
  return next;
}

export async function tripFirewall(
  env: Env,
  reason: string,
  durationMs = DEFAULT_COOLDOWN_MS,
): Promise<FirewallState> {
  const state = await readFirewallState(env);
  state.trippedUntil = Math.max(state.trippedUntil, Date.now() + durationMs);
  state.reason = reason;
  await writeFirewallState(env, state);
  return state;
}

export async function resetFirewall(env: Env): Promise<void> {
  await writeFirewallState(env, { ...DEFAULT_FIREWALL_STATE });
}

export async function recordUpstreamErrorAndCheck(
  env: Env,
): Promise<{ tripped: boolean; reason?: string; remainingSec?: number }> {
  const state = await readFirewallState(env);
  const now = Date.now();
  if (state.trippedUntil > now) {
    return {
      tripped: true,
      reason: state.reason || 'Cortafuegos activo por seguridad.',
      remainingSec: Math.ceil((state.trippedUntil - now) / 1000),
    };
  }
  state.recentErrorsTs.push(now);
  if (state.recentErrorsTs.length >= MAX_UPSTREAM_ERRORS_PER_MIN) {
    state.trippedUntil = now + DEFAULT_COOLDOWN_MS;
    state.reason =
      'Demasiados errores seguidos de reconexión. Pausa automática de 3 min para proteger tu cuota gratuita.';
    await writeFirewallState(env, state);
    return {
      tripped: true,
      reason: state.reason,
      remainingSec: Math.ceil(DEFAULT_COOLDOWN_MS / 1000),
    };
  }
  await writeFirewallState(env, state);
  return { tripped: false };
}

export async function checkAndRecordRequest(
  env: Env,
  kind: 'voice' | 'api',
): Promise<{ allowed: boolean; reason?: string; remainingSec?: number }> {
  const state = await readFirewallState(env);
  const now = Date.now();

  if (state.trippedUntil > now) {
    return {
      allowed: false,
      reason: state.reason || 'Cortafuegos activo temporalmente para proteger tu cuota gratuita.',
      remainingSec: Math.ceil((state.trippedUntil - now) / 1000),
    };
  }

  if (kind === 'voice') {
    state.recentVoiceTs.push(now);
    if (state.recentVoiceTs.length > MAX_VOICE_OPENS_PER_MIN) {
      state.trippedUntil = now + DEFAULT_COOLDOWN_MS;
      state.reason =
        'Actividad inusual detectada (demasiadas reconexiones de voz en 1 min). Cortafuegos activo por 3 min para cuidar tu cuota.';
      await writeFirewallState(env, state);
      return {
        allowed: false,
        reason: state.reason,
        remainingSec: Math.ceil(DEFAULT_COOLDOWN_MS / 1000),
      };
    }
  } else {
    state.recentApiTs.push(now);
    if (state.recentApiTs.length > MAX_API_CALLS_PER_MIN) {
      state.trippedUntil = now + DEFAULT_COOLDOWN_MS;
      state.reason =
        'Ráfaga sospechosa de solicitudes detectada. Cortafuegos activo por 3 min para proteger tu cuota gratuita.';
      await writeFirewallState(env, state);
      return {
        allowed: false,
        reason: state.reason,
        remainingSec: Math.ceil(DEFAULT_COOLDOWN_MS / 1000),
      };
    }
  }

  await writeFirewallState(env, state);
  return { allowed: true };
}

export async function getCapacitySnapshot(env: Env): Promise<CapacitySnapshot> {
  const chain = getLiveModelChain(env);
  const exhausted = await getExhaustedModelsToday(env);
  const exhaustedSet = new Set(exhausted);
  const available = chain.filter((m) => !exhaustedSet.has(m));
  const state = await readFirewallState(env);
  const now = Date.now();
  const firewallActive = state.trippedUntil > now;
  const remainingSec = firewallActive ? Math.ceil((state.trippedUntil - now) / 1000) : 0;

  return {
    total_models: chain.length,
    available_models: available,
    exhausted_models: chain.filter((m) => exhaustedSet.has(m)),
    capacity_pct: chain.length > 0 ? Math.round((available.length / chain.length) * 100) : 0,
    recommended_model: available[0] ?? null,
    firewall_active: firewallActive,
    firewall_reason: firewallActive ? state.reason || 'Cortafuegos activo' : null,
    firewall_until: firewallActive ? state.trippedUntil : null,
    firewall_remaining_sec: remainingSec,
    voice_opens_last_min: state.recentVoiceTs.length,
    day_utc: utcDayKey(),
  };
}
