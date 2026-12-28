import type {
  AvatarPreset3D,
  AvatarRecord,
  AvatarType,
  Env,
  MemoryCategory,
  MemoryRecord,
  PlanRecord,
  UserRecord,
} from './types';

export interface AvatarInput {
  name: string;
  avatar_type: AvatarType;
  image_data?: string | null;
  mouth_config?: { x: number; y: number; width: number; mode: 'jaw' | 'cartoon' } | null;
  preset_3d?: AvatarPreset3D | null;
  voice_name?: string;
  voice_pitch?: number;
  personality?: string;
  is_active?: boolean;
}

export interface StorageAdapter {
  listMemories(limit?: number): Promise<MemoryRecord[]>;
  createMemory(category: MemoryCategory, content: string): Promise<MemoryRecord>;
  updateMemory(id: string, category: MemoryCategory, content: string): Promise<MemoryRecord | null>;
  deleteMemory(id: string): Promise<boolean>;

  listPlans(limit?: number): Promise<PlanRecord[]>;
  savePlan(plan: PlanRecord): Promise<PlanRecord>;
  deletePlan(id: string): Promise<boolean>;

  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  deleteSetting(key: string): Promise<void>;
  getGlobalSetting(key: string): Promise<string | null>;

  listAvatars(): Promise<AvatarRecord[]>;
  createAvatar(input: AvatarInput): Promise<AvatarRecord>;
  updateAvatar(id: string, patch: Partial<AvatarInput>): Promise<AvatarRecord | null>;
  deleteAvatar(id: string): Promise<boolean>;
  setActiveAvatar(id: string): Promise<boolean>;

  clearModelChunks(avatarId: string): Promise<void>;
  saveModelChunk(
    avatarId: string,
    chunkIndex: number,
    totalChunks: number,
    dataB64: string,
  ): Promise<void>;
  getModelTotalChunks(avatarId: string): Promise<number>;
  getModelChunk(avatarId: string, chunkIndex: number): Promise<string | null>;

  upsertUser(input: {
    id: string;
    email: string;
    name: string;
    picture?: string | null;
    google_refresh_token?: string | null;
    google_access_token?: string | null;
    google_token_expires_at?: number | null;
  }): Promise<UserRecord>;
  getUser(id: string): Promise<UserRecord | null>;
  saveUserGoogleTokens(
    id: string,
    tokens: {
      refresh_token?: string | null;
      access_token: string;
      expires_at: number;
    },
  ): Promise<void>;
  clearUserGoogleTokens(id: string): Promise<void>;

  checkAndIncrementUsage(
    metric: 'chat' | 'voice',
    dailyLimit: number,
  ): Promise<{ allowed: boolean; count: number; limit: number }>;
  getDailyUsage(): Promise<{ chat: number; voice: number; date: string }>;
}

const VALID_CATEGORIES = new Set<MemoryCategory>([
  'personal',
  'emociones',
  'objetivos',
  'preferencias',
  'otro',
]);

const VALID_AVATAR_TYPES = new Set<AvatarType>(['svg', 'image', '3d-custom', '3d-file']);

const VALID_VOICES = new Set([
  'Aoede',
  'Kore',
  'Leda',
  'Zephyr',
  'Puck',
  'Charon',
  'Fenrir',
  'Orus',
]);

export function normalizeCategory(raw?: string): MemoryCategory {
  const clean = (raw ?? '').trim().toLowerCase() as MemoryCategory;
  return VALID_CATEGORIES.has(clean) ? clean : 'otro';
}

function normalizeAvatarType(raw?: string): AvatarType {
  const clean = (raw ?? '').trim() as AvatarType;
  return VALID_AVATAR_TYPES.has(clean) ? clean : '3d-custom';
}

function normalizeVoice(raw?: string): string {
  const clean = (raw ?? '').trim();
  return VALID_VOICES.has(clean) ? clean : 'Aoede';
}

function clampPitch(raw?: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 1.0;
  return Math.max(0.75, Math.min(1.4, Math.round(n * 100) / 100));
}

interface AvatarRow {
  id: string;
  name: string;
  avatar_type: string;
  image_data: string | null;
  mouth_config: string | null;
  preset_3d: string | null;
  voice_name: string;
  voice_pitch: number;
  personality: string;
  is_active: number;
  created_at: string;
}

function rowToAvatar(row: AvatarRow): AvatarRecord {
  let mouthConfig: AvatarRecord['mouth_config'] = null;
  if (row.mouth_config) {
    try {
      mouthConfig = JSON.parse(row.mouth_config);
    } catch {
      mouthConfig = null;
    }
  }
  let preset3d: AvatarPreset3D | null = null;
  if (row.preset_3d) {
    try {
      preset3d = JSON.parse(row.preset_3d);
    } catch {
      preset3d = null;
    }
  }
  return {
    id: row.id,
    name: row.name,
    avatar_type: normalizeAvatarType(row.avatar_type),
    image_data: row.image_data,
    mouth_config: mouthConfig,
    preset_3d: preset3d,
    voice_name: normalizeVoice(row.voice_name),
    voice_pitch: clampPitch(row.voice_pitch),
    personality: row.personality || '',
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
  };
}

let schemaMigrated = false;

class D1StorageAdapter implements StorageAdapter {
  constructor(
    private readonly db: D1Database,
    private readonly userId: string = 'owner',
  ) {}

  private async ensureMultiUserSchema(): Promise<void> {
    if (schemaMigrated) return;
    await this.db
      .prepare(
        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          name TEXT NOT NULL,
          picture TEXT,
          google_refresh_token TEXT,
          google_access_token TEXT,
          google_token_expires_at INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      )
      .run();

    for (const stmt of [
      "ALTER TABLE memories ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner'",
      "ALTER TABLE avatars ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner'",
      "ALTER TABLE plans ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner'",
    ]) {
      try {
        await this.db.prepare(stmt).run();
      } catch {
        // Column already exists
      }
    }
    schemaMigrated = true;
  }

  private scopedKey(key: string): string {
    return this.userId === 'owner' ? key : `${this.userId}:${key}`;
  }

  async listMemories(limit = 40): Promise<MemoryRecord[]> {
    await this.ensureMultiUserSchema();
    const { results } = await this.db
      .prepare(
        'SELECT id, category, content, created_at, updated_at FROM memories WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?',
      )
      .bind(this.userId, limit)
      .all<MemoryRecord>();
    return results ?? [];
  }

  async createMemory(category: MemoryCategory, content: string): Promise<MemoryRecord> {
    await this.ensureMultiUserSchema();
    const now = new Date().toISOString();
    const id = `mem-${crypto.randomUUID()}`;
    const cat = normalizeCategory(category);
    const trimmed = content.trim().slice(0, 600);

    await this.db
      .prepare(
        'INSERT INTO memories (id, user_id, category, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(id, this.userId, cat, trimmed, now, now)
      .run();

    return { id, category: cat, content: trimmed, created_at: now, updated_at: now };
  }

  async updateMemory(
    id: string,
    category: MemoryCategory,
    content: string,
  ): Promise<MemoryRecord | null> {
    await this.ensureMultiUserSchema();
    const existing = await this.db
      .prepare('SELECT id, created_at FROM memories WHERE id = ? AND user_id = ?')
      .bind(id, this.userId)
      .first<{ id: string; created_at: string }>();
    if (!existing) return null;

    const now = new Date().toISOString();
    const cat = normalizeCategory(category);
    const trimmed = content.trim().slice(0, 600);

    await this.db
      .prepare(
        'UPDATE memories SET category = ?, content = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      )
      .bind(cat, trimmed, now, id, this.userId)
      .run();

    return {
      id,
      category: cat,
      content: trimmed,
      created_at: existing.created_at,
      updated_at: now,
    };
  }

  async deleteMemory(id: string): Promise<boolean> {
    await this.ensureMultiUserSchema();
    const res = await this.db
      .prepare('DELETE FROM memories WHERE id = ? AND user_id = ?')
      .bind(id, this.userId)
      .run();
    return Boolean(res.meta.changes);
  }

  async listPlans(limit = 20): Promise<PlanRecord[]> {
    await this.ensureMultiUserSchema();
    const { results } = await this.db
      .prepare(
        'SELECT id, title, model, markdown, created_at FROM plans WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .bind(this.userId, limit)
      .all<PlanRecord>();
    return results ?? [];
  }

  async savePlan(plan: PlanRecord): Promise<PlanRecord> {
    await this.ensureMultiUserSchema();
    const now = plan.created_at || new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO plans (id, user_id, title, model, markdown, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           model = excluded.model,
           markdown = excluded.markdown`,
      )
      .bind(plan.id, this.userId, plan.title, plan.model, plan.markdown, now)
      .run();
    return { ...plan, created_at: now };
  }

  async deletePlan(id: string): Promise<boolean> {
    await this.ensureMultiUserSchema();
    const res = await this.db
      .prepare('DELETE FROM plans WHERE id = ? AND user_id = ?')
      .bind(id, this.userId)
      .run();
    return Boolean(res.meta.changes);
  }

  async getGlobalSetting(key: string): Promise<string | null> {
    const row = await this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? null;
  }

  async getSetting(key: string): Promise<string | null> {
    const row = await this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .bind(this.scopedKey(key))
      .first<{ value: string }>();
    return row?.value ?? null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .bind(this.scopedKey(key), value, now)
      .run();
  }

  async deleteSetting(key: string): Promise<void> {
    await this.db
      .prepare('DELETE FROM settings WHERE key = ?')
      .bind(this.scopedKey(key))
      .run();
  }

  async listAvatars(): Promise<AvatarRecord[]> {
    await this.ensureMultiUserSchema();
    const { results } = await this.db
      .prepare(
        'SELECT id, name, avatar_type, image_data, mouth_config, preset_3d, voice_name, voice_pitch, personality, is_active, created_at FROM avatars WHERE user_id = ? ORDER BY created_at ASC LIMIT 20',
      )
      .bind(this.userId)
      .all<AvatarRow>();
    const list = (results ?? []).map(rowToAvatar);
    if (list.length > 0) return list;

    // Seed default starter avatars (COOLFRIES + Zephyr, Rose + Aoede) once for brand-new users
    const alreadySeeded = await this.getSetting('defaults_seeded');
    if (alreadySeeded) return list;

    await this.setSetting('defaults_seeded', '1');
    const basePreset = {
      species: 'robot' as const,
      skinColor: '#94a3b8',
      eyeColor: '#38bdf8',
      hairStyle: 'none' as const,
      hairColor: '#1e293b',
      glasses: 'none' as const,
      shirtColor: '#0f172a',
      headphones: false,
    };
    const coolfries = await this.createAvatar({
      name: 'COOLFRIES',
      avatar_type: '3d-file',
      voice_name: 'Zephyr',
      voice_pitch: 1.0,
      personality: '',
      is_active: true,
      preset_3d: {
        ...basePreset,
        sharedModelId: 'av-19662ec5-2640-4778-bf4f-3d3256cf5b6e',
      },
    });
    const rose = await this.createAvatar({
      name: 'Rose',
      avatar_type: '3d-file',
      voice_name: 'Aoede',
      voice_pitch: 1.0,
      personality: '',
      is_active: false,
      preset_3d: {
        ...basePreset,
        sharedModelId: 'av-318ccd2e-9488-49ca-b5a1-5b0165670ae6',
      },
    });
    return [coolfries, rose];
  }

  async createAvatar(input: AvatarInput): Promise<AvatarRecord> {
    await this.ensureMultiUserSchema();
    const now = new Date().toISOString();
    const id = `av-${crypto.randomUUID()}`;
    const name = String(input.name || 'Avatar').trim().slice(0, 48) || 'Avatar';
    const avatarType = normalizeAvatarType(input.avatar_type);
    const imageData = input.image_data ?? null;
    const mouthJson = input.mouth_config ? JSON.stringify(input.mouth_config) : null;
    const presetJson = input.preset_3d ? JSON.stringify(input.preset_3d) : null;
    const voiceName = normalizeVoice(input.voice_name);
    const voicePitch = clampPitch(input.voice_pitch);
    const personality = String(input.personality ?? '').trim().slice(0, 2000);

    if (input.is_active) {
      await this.db
        .prepare('UPDATE avatars SET is_active = 0 WHERE user_id = ?')
        .bind(this.userId)
        .run();
    }

    const isActiveNum = input.is_active ? 1 : 0;
    await this.db
      .prepare(
        'INSERT INTO avatars (id, user_id, name, avatar_type, image_data, mouth_config, preset_3d, voice_name, voice_pitch, personality, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        id,
        this.userId,
        name,
        avatarType,
        imageData,
        mouthJson,
        presetJson,
        voiceName,
        voicePitch,
        personality,
        isActiveNum,
        now,
      )
      .run();

    return {
      id,
      name,
      avatar_type: avatarType,
      image_data: imageData,
      mouth_config: input.mouth_config ?? null,
      preset_3d: input.preset_3d ?? null,
      voice_name: voiceName,
      voice_pitch: voicePitch,
      personality,
      is_active: Boolean(isActiveNum),
      created_at: now,
    };
  }

  async updateAvatar(id: string, patch: Partial<AvatarInput>): Promise<AvatarRecord | null> {
    await this.ensureMultiUserSchema();
    const existing = await this.db
      .prepare(
        'SELECT id, name, avatar_type, image_data, mouth_config, preset_3d, voice_name, voice_pitch, personality, is_active, created_at FROM avatars WHERE id = ? AND user_id = ?',
      )
      .bind(id, this.userId)
      .first<AvatarRow>();
    if (!existing) return null;

    const current = rowToAvatar(existing);
    const name =
      patch.name !== undefined
        ? String(patch.name).trim().slice(0, 48) || current.name
        : current.name;
    const avatarType =
      patch.avatar_type !== undefined
        ? normalizeAvatarType(patch.avatar_type)
        : current.avatar_type;
    const imageData = patch.image_data !== undefined ? patch.image_data : current.image_data;
    const mouthConfig =
      patch.mouth_config !== undefined ? patch.mouth_config : current.mouth_config;
    const preset3d = patch.preset_3d !== undefined ? patch.preset_3d : current.preset_3d;
    const voiceName =
      patch.voice_name !== undefined ? normalizeVoice(patch.voice_name) : current.voice_name;
    const voicePitch =
      patch.voice_pitch !== undefined ? clampPitch(patch.voice_pitch) : current.voice_pitch;
    const personality =
      patch.personality !== undefined
        ? String(patch.personality).trim().slice(0, 2000)
        : current.personality;

    await this.db
      .prepare(
        'UPDATE avatars SET name = ?, avatar_type = ?, image_data = ?, mouth_config = ?, preset_3d = ?, voice_name = ?, voice_pitch = ?, personality = ? WHERE id = ? AND user_id = ?',
      )
      .bind(
        name,
        avatarType,
        imageData,
        mouthConfig ? JSON.stringify(mouthConfig) : null,
        preset3d ? JSON.stringify(preset3d) : null,
        voiceName,
        voicePitch,
        personality,
        id,
        this.userId,
      )
      .run();

    return {
      ...current,
      name,
      avatar_type: avatarType,
      image_data: imageData,
      mouth_config: mouthConfig,
      preset_3d: preset3d,
      voice_name: voiceName,
      voice_pitch: voicePitch,
      personality,
    };
  }

  async deleteAvatar(id: string): Promise<boolean> {
    await this.ensureMultiUserSchema();
    const existing = await this.db
      .prepare('SELECT id FROM avatars WHERE id = ? AND user_id = ?')
      .bind(id, this.userId)
      .first<{ id: string }>();
    if (!existing) return false;
    await this.clearModelChunks(id).catch(() => {});
    const res = await this.db
      .prepare('DELETE FROM avatars WHERE id = ? AND user_id = ?')
      .bind(id, this.userId)
      .run();
    return Boolean(res.meta.changes);
  }

  async setActiveAvatar(id: string): Promise<boolean> {
    await this.ensureMultiUserSchema();
    const exists = await this.db
      .prepare('SELECT id FROM avatars WHERE id = ? AND user_id = ?')
      .bind(id, this.userId)
      .first<{ id: string }>();
    if (!exists) return false;
    await this.db
      .prepare('UPDATE avatars SET is_active = 0 WHERE user_id = ?')
      .bind(this.userId)
      .run();
    await this.db
      .prepare('UPDATE avatars SET is_active = 1 WHERE id = ? AND user_id = ?')
      .bind(id, this.userId)
      .run();
    return true;
  }

  private async ensureModelChunksTable(): Promise<void> {
    await this.db
      .prepare(
        `CREATE TABLE IF NOT EXISTS avatar_model_chunks (
          avatar_id TEXT NOT NULL,
          chunk_index INTEGER NOT NULL,
          total_chunks INTEGER NOT NULL,
          data_b64 TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (avatar_id, chunk_index)
        )`,
      )
      .run();
  }

  async clearModelChunks(avatarId: string): Promise<void> {
    await this.ensureModelChunksTable();
    await this.db
      .prepare('DELETE FROM avatar_model_chunks WHERE avatar_id = ?')
      .bind(avatarId)
      .run();
  }

  async saveModelChunk(
    avatarId: string,
    chunkIndex: number,
    totalChunks: number,
    dataB64: string,
  ): Promise<void> {
    await this.ensureModelChunksTable();
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO avatar_model_chunks (avatar_id, chunk_index, total_chunks, data_b64, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(avatarId, chunkIndex, totalChunks, dataB64, now)
      .run();
  }

  async getModelTotalChunks(avatarId: string): Promise<number> {
    await this.ensureModelChunksTable();
    const row = await this.db
      .prepare('SELECT total_chunks, COUNT(*) as cnt FROM avatar_model_chunks WHERE avatar_id = ?')
      .bind(avatarId)
      .first<{ total_chunks: number | null; cnt: number }>();
    if (!row || !row.total_chunks || row.cnt < row.total_chunks) return 0;
    return row.total_chunks;
  }

  async getModelChunk(avatarId: string, chunkIndex: number): Promise<string | null> {
    const row = await this.db
      .prepare('SELECT data_b64 FROM avatar_model_chunks WHERE avatar_id = ? AND chunk_index = ?')
      .bind(avatarId, chunkIndex)
      .first<{ data_b64: string }>();
    return row?.data_b64 ?? null;
  }

  async upsertUser(input: {
    id: string;
    email: string;
    name: string;
    picture?: string | null;
    google_refresh_token?: string | null;
    google_access_token?: string | null;
    google_token_expires_at?: number | null;
  }): Promise<UserRecord> {
    await this.ensureMultiUserSchema();
    const now = new Date().toISOString();
    const existing = await this.getUser(input.id);

    const refreshToken =
      input.google_refresh_token !== undefined && input.google_refresh_token !== null
        ? input.google_refresh_token
        : existing?.google_refresh_token ?? null;
    const accessToken =
      input.google_access_token !== undefined
        ? input.google_access_token
        : existing?.google_access_token ?? null;
    const expiresAt =
      input.google_token_expires_at !== undefined
        ? input.google_token_expires_at
        : existing?.google_token_expires_at ?? null;

    await this.db
      .prepare(
        `INSERT INTO users (id, email, name, picture, google_refresh_token, google_access_token, google_token_expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           email = excluded.email,
           name = excluded.name,
           picture = excluded.picture,
           google_refresh_token = COALESCE(excluded.google_refresh_token, users.google_refresh_token),
           google_access_token = COALESCE(excluded.google_access_token, users.google_access_token),
           google_token_expires_at = COALESCE(excluded.google_token_expires_at, users.google_token_expires_at),
           updated_at = excluded.updated_at`,
      )
      .bind(
        input.id,
        input.email,
        input.name,
        input.picture ?? null,
        refreshToken,
        accessToken,
        expiresAt,
        existing?.created_at ?? now,
        now,
      )
      .run();

    return {
      id: input.id,
      email: input.email,
      name: input.name,
      picture: input.picture ?? null,
      google_refresh_token: refreshToken,
      google_access_token: accessToken,
      google_token_expires_at: expiresAt,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
  }

  async getUser(id: string): Promise<UserRecord | null> {
    await this.ensureMultiUserSchema();
    const row = await this.db
      .prepare(
        'SELECT id, email, name, picture, google_refresh_token, google_access_token, google_token_expires_at, created_at, updated_at FROM users WHERE id = ?',
      )
      .bind(id)
      .first<UserRecord>();
    return row ?? null;
  }

  async saveUserGoogleTokens(
    id: string,
    tokens: {
      refresh_token?: string | null;
      access_token: string;
      expires_at: number;
    },
  ): Promise<void> {
    await this.ensureMultiUserSchema();
    const now = new Date().toISOString();
    const existing = await this.getUser(id);
    if (!existing) {
      await this.upsertUser({
        id,
        email: id === 'owner' ? 'vicenterojasgatica@gmail.com' : `${id}@google`,
        name: id === 'owner' ? 'Propietario' : 'Usuario',
        google_refresh_token: tokens.refresh_token ?? null,
        google_access_token: tokens.access_token,
        google_token_expires_at: tokens.expires_at,
      });
      return;
    }
    await this.db
      .prepare(
        `UPDATE users
         SET google_refresh_token = COALESCE(?, google_refresh_token),
             google_access_token = ?,
             google_token_expires_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(tokens.refresh_token ?? null, tokens.access_token, tokens.expires_at, now, id)
      .run();
  }

  async clearUserGoogleTokens(id: string): Promise<void> {
    await this.ensureMultiUserSchema();
    const now = new Date().toISOString();
    await this.db
      .prepare(
        'UPDATE users SET google_refresh_token = NULL, google_access_token = NULL, google_token_expires_at = NULL, updated_at = ? WHERE id = ?',
      )
      .bind(now, id)
      .run();
  }

  private async ensureUsageTable(): Promise<void> {
    await this.db
      .prepare(
        `CREATE TABLE IF NOT EXISTS usage_daily (
          user_id TEXT NOT NULL,
          day TEXT NOT NULL,
          metric TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (user_id, day, metric)
        )`,
      )
      .run();
  }

  private todayKey(): string {
    return new Date().toISOString().slice(0, 10);
  }

  async getDailyUsage(): Promise<{ chat: number; voice: number; date: string }> {
    await this.ensureUsageTable();
    const day = this.todayKey();
    const { results } = await this.db
      .prepare('SELECT metric, count FROM usage_daily WHERE user_id = ? AND day = ?')
      .bind(this.userId, day)
      .all<{ metric: string; count: number }>();
    let chat = 0;
    let voice = 0;
    for (const r of results ?? []) {
      if (r.metric === 'chat') chat = r.count;
      if (r.metric === 'voice') voice = r.count;
    }
    return { chat, voice, date: day };
  }

  async checkAndIncrementUsage(
    metric: 'chat' | 'voice',
    dailyLimit: number,
  ): Promise<{ allowed: boolean; count: number; limit: number }> {
    // Owner is never rate-limited
    if (this.userId === 'owner') {
      return { allowed: true, count: 0, limit: -1 };
    }
    await this.ensureUsageTable();
    const day = this.todayKey();
    const row = await this.db
      .prepare('SELECT count FROM usage_daily WHERE user_id = ? AND day = ? AND metric = ?')
      .bind(this.userId, day, metric)
      .first<{ count: number }>();
    const current = row?.count ?? 0;
    if (current >= dailyLimit) {
      return { allowed: false, count: current, limit: dailyLimit };
    }
    const next = current + 1;
    await this.db
      .prepare(
        `INSERT INTO usage_daily (user_id, day, metric, count)
         VALUES (?, ?, ?, 1)
         ON CONFLICT(user_id, day, metric) DO UPDATE SET count = count + 1`,
      )
      .bind(this.userId, day, metric)
      .run();
    return { allowed: true, count: next, limit: dailyLimit };
  }
}

export function getStorage(env: Env, userId = 'owner'): StorageAdapter {
  return new D1StorageAdapter(env.DB, userId);
}
