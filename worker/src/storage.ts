import type {
  AvatarPreset3D,
  AvatarRecord,
  AvatarType,
  Env,
  MemoryCategory,
  MemoryRecord,
  PlanRecord,
} from './types';

export interface AvatarInput {
  name: string;
  avatar_type?: AvatarType;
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
  const val = String(raw ?? '').toLowerCase().trim() as MemoryCategory;
  return VALID_CATEGORIES.has(val) ? val : 'personal';
}

export function normalizeVoice(raw?: string): string {
  const v = String(raw ?? '').trim();
  return VALID_VOICES.has(v) ? v : 'Aoede';
}

function clampPitch(raw?: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 1.0;
  return Math.round(Math.max(0.75, Math.min(1.4, n)) * 100) / 100;
}

interface RawAvatarRow {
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

function hydrateAvatar(row: RawAvatarRow): AvatarRecord {
  let mouth = null;
  if (row.mouth_config) {
    try {
      mouth = JSON.parse(row.mouth_config);
    } catch {
      mouth = null;
    }
  }
  let preset3d = null;
  if (row.preset_3d) {
    try {
      preset3d = JSON.parse(row.preset_3d);
    } catch {
      preset3d = null;
    }
  }
  const t = VALID_AVATAR_TYPES.has(row.avatar_type as AvatarType)
    ? (row.avatar_type as AvatarType)
    : 'svg';
  return {
    id: row.id,
    name: row.name,
    avatar_type: t,
    image_data: row.image_data,
    mouth_config: mouth,
    preset_3d: preset3d,
    voice_name: normalizeVoice(row.voice_name),
    voice_pitch: clampPitch(row.voice_pitch),
    personality: row.personality || '',
    is_active: row.is_active === 1,
    created_at: row.created_at,
  };
}

class D1StorageAdapter implements StorageAdapter {
  constructor(private readonly db: D1Database) {}

  async listMemories(limit = 100): Promise<MemoryRecord[]> {
    const res = await this.db
      .prepare(
        'SELECT id, category, content, created_at, updated_at FROM memories ORDER BY updated_at DESC LIMIT ?',
      )
      .bind(limit)
      .all<MemoryRecord>();
    return res.results ?? [];
  }

  async createMemory(category: MemoryCategory, content: string): Promise<MemoryRecord> {
    const now = new Date().toISOString();
    const id = `mem-${crypto.randomUUID()}`;
    const cat = normalizeCategory(category);
    const clean = content.trim().slice(0, 600);
    await this.db
      .prepare(
        'INSERT INTO memories (id, category, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(id, cat, clean, now, now)
      .run();
    return { id, category: cat, content: clean, created_at: now, updated_at: now };
  }

  async updateMemory(
    id: string,
    category: MemoryCategory,
    content: string,
  ): Promise<MemoryRecord | null> {
    const now = new Date().toISOString();
    const cat = normalizeCategory(category);
    const clean = content.trim().slice(0, 600);
    const res = await this.db
      .prepare('UPDATE memories SET category = ?, content = ?, updated_at = ? WHERE id = ?')
      .bind(cat, clean, now, id)
      .run();
    if (!res.meta.changes) return null;
    const row = await this.db
      .prepare('SELECT id, category, content, created_at, updated_at FROM memories WHERE id = ?')
      .bind(id)
      .first<MemoryRecord>();
    return row ?? null;
  }

  async deleteMemory(id: string): Promise<boolean> {
    const res = await this.db.prepare('DELETE FROM memories WHERE id = ?').bind(id).run();
    return Boolean(res.meta.changes);
  }

  async listPlans(limit = 30): Promise<PlanRecord[]> {
    const res = await this.db
      .prepare(
        'SELECT id, title, model, markdown, created_at FROM plans ORDER BY created_at DESC LIMIT ?',
      )
      .bind(limit)
      .all<PlanRecord>();
    return res.results ?? [];
  }

  async savePlan(plan: PlanRecord): Promise<PlanRecord> {
    await this.db
      .prepare(
        'INSERT OR REPLACE INTO plans (id, title, model, markdown, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(plan.id, plan.title.slice(0, 200), plan.model, plan.markdown, plan.created_at)
      .run();
    return plan;
  }

  async deletePlan(id: string): Promise<boolean> {
    const res = await this.db.prepare('DELETE FROM plans WHERE id = ?').bind(id).run();
    return Boolean(res.meta.changes);
  }

  async getSetting(key: string): Promise<string | null> {
    const row = await this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
      .bind(key, value, now)
      .run();
  }

  async deleteSetting(key: string): Promise<void> {
    await this.db.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
  }

  async listAvatars(): Promise<AvatarRecord[]> {
    const res = await this.db
      .prepare(
        'SELECT id, name, avatar_type, image_data, mouth_config, preset_3d, voice_name, voice_pitch, personality, is_active, created_at FROM avatars ORDER BY created_at ASC LIMIT 20',
      )
      .all<RawAvatarRow>();
    return (res.results ?? []).map(hydrateAvatar);
  }

  async createAvatar(input: AvatarInput): Promise<AvatarRecord> {
    const now = new Date().toISOString();
    const id = `av-${crypto.randomUUID()}`;
    const name = String(input.name || 'Avatar').trim().slice(0, 50) || 'Avatar';
    const avatarType: AvatarType = VALID_AVATAR_TYPES.has(input.avatar_type as AvatarType)
      ? (input.avatar_type as AvatarType)
      : 'svg';
    const imageData =
      input.image_data && input.image_data.startsWith('data:image/') && input.image_data.length <= 400_000
        ? input.image_data
        : null;
    const mouthJson = input.mouth_config ? JSON.stringify(input.mouth_config) : null;
    const presetJson = input.preset_3d ? JSON.stringify(input.preset_3d) : null;
    const voiceName = normalizeVoice(input.voice_name);
    const voicePitch = clampPitch(input.voice_pitch);
    const personality = String(input.personality ?? '').trim().slice(0, 2000);

    if (input.is_active) {
      await this.db.prepare('UPDATE avatars SET is_active = 0').run();
    }

    await this.db
      .prepare(
        'INSERT INTO avatars (id, name, avatar_type, image_data, mouth_config, preset_3d, voice_name, voice_pitch, personality, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        id,
        name,
        avatarType,
        imageData,
        mouthJson,
        presetJson,
        voiceName,
        voicePitch,
        personality,
        input.is_active ? 1 : 0,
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
      is_active: Boolean(input.is_active),
      created_at: now,
    };
  }

  async updateAvatar(id: string, patch: Partial<AvatarInput>): Promise<AvatarRecord | null> {
    const existingRow = await this.db
      .prepare(
        'SELECT id, name, avatar_type, image_data, mouth_config, preset_3d, voice_name, voice_pitch, personality, is_active, created_at FROM avatars WHERE id = ?',
      )
      .bind(id)
      .first<RawAvatarRow>();
    if (!existingRow) return null;
    const current = hydrateAvatar(existingRow);

    const name =
      patch.name !== undefined
        ? String(patch.name).trim().slice(0, 50) || current.name
        : current.name;
    const avatarType: AvatarType =
      patch.avatar_type !== undefined && VALID_AVATAR_TYPES.has(patch.avatar_type)
        ? patch.avatar_type
        : current.avatar_type;
    const imageData =
      patch.image_data !== undefined
        ? patch.image_data &&
          patch.image_data.startsWith('data:image/') &&
          patch.image_data.length <= 400_000
          ? patch.image_data
          : null
        : current.image_data;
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
        'UPDATE avatars SET name = ?, avatar_type = ?, image_data = ?, mouth_config = ?, preset_3d = ?, voice_name = ?, voice_pitch = ?, personality = ? WHERE id = ?',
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
    await this.clearModelChunks(id).catch(() => {});
    const res = await this.db.prepare('DELETE FROM avatars WHERE id = ?').bind(id).run();
    return Boolean(res.meta.changes);
  }

  async setActiveAvatar(id: string): Promise<boolean> {
    const exists = await this.db
      .prepare('SELECT id FROM avatars WHERE id = ?')
      .bind(id)
      .first<{ id: string }>();
    if (!exists) return false;
    await this.db.prepare('UPDATE avatars SET is_active = 0').run();
    await this.db.prepare('UPDATE avatars SET is_active = 1 WHERE id = ?').bind(id).run();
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
      .prepare(
        'SELECT total_chunks, COUNT(*) as cnt FROM avatar_model_chunks WHERE avatar_id = ?',
      )
      .bind(avatarId)
      .first<{ total_chunks: number | null; cnt: number }>();
    if (!row || !row.total_chunks || row.cnt < row.total_chunks) return 0;
    return row.total_chunks;
  }

  async getModelChunk(avatarId: string, chunkIndex: number): Promise<string | null> {
    const row = await this.db
      .prepare(
        'SELECT data_b64 FROM avatar_model_chunks WHERE avatar_id = ? AND chunk_index = ?',
      )
      .bind(avatarId, chunkIndex)
      .first<{ data_b64: string }>();
    return row?.data_b64 ?? null;
  }
}

export function getStorage(env: Env): StorageAdapter {
  return new D1StorageAdapter(env.DB);
}
