import type { Env, MemoryCategory, MemoryRecord, PlanRecord } from './types';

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
}

const VALID_CATEGORIES = new Set<MemoryCategory>([
  'personal',
  'emociones',
  'objetivos',
  'preferencias',
  'otro',
]);

export function normalizeCategory(raw?: string): MemoryCategory {
  const val = String(raw ?? '').toLowerCase().trim() as MemoryCategory;
  return VALID_CATEGORIES.has(val) ? val : 'personal';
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
}

/**
 * Decoupled storage factory. Currently backed by Cloudflare D1 (100% free tier),
 * and easily swappable for Supabase/PostgreSQL in the future without touching routes.
 */
export function getStorage(env: Env): StorageAdapter {
  return new D1StorageAdapter(env.DB);
}
