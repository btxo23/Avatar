import { getStorage, normalizeCategory } from './storage';
import type { Env, MemoryCategory, MemoryRecord } from './types';

export interface ConversationTurn {
  role: 'user' | 'model';
  text: string;
}

interface ExtractedItem {
  category?: string;
  content?: string;
}

const EXTRACTOR_PROMPT = `Eres un extractor silencioso de memoria personal a largo plazo.
Analiza la conversación entre el usuario y su asistente personal y extrae SOLO hechos duraderos, valiosos y concretos que valga la pena recordar en futuras sesiones:
- Datos personales o de contexto de vida (category: "personal")
- Estados emocionales recurrentes, temas sensibles o cosas que le importan/preocupan (category: "emociones")
- Objetivos, proyectos o metas en curso (category: "objetivos")
- Preferencias de comunicación, gustos o hábitos (category: "preferencias")
- Otros datos relevantes (category: "otro")

Reglas estrictas:
- NO incluyas saludos, charla trivial ni información pasajera sin valor futuro.
- NO repitas hechos que ya estén en la lista de "Recuerdos ya guardados".
- Cada recuerdo debe ser una frase breve, clara y en tercera persona (ej: "Le gusta conversar de forma relajada antes de dormir", "Está preparando un proyecto personal de asistente de voz").
- Si no hay nada nuevo relevante que guardar, devuelve una lista vacía: [].
- Devuelve EXCLUSIVAMENTE un JSON válido con formato: [{"category": "...", "content": "..."}].`;

export function formatMemoriesForPrompt(memories: MemoryRecord[]): string {
  if (!memories.length) return '';
  const lines = memories
    .slice(0, 35)
    .map((m) => `- [${m.category}] ${m.content}`)
    .join('\n');
  return `\n\nRecuerdos personales del usuario (úsalos con naturalidad y discreción, sin enumerarlos mecánicamente):\n${lines}`;
}

export async function extractAndSaveMemories(
  turns: ConversationTurn[],
  env: Env,
  userId = 'owner',
): Promise<{ saved: MemoryRecord[]; skippedReason?: string }> {
  if (!env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY no está configurada en el servidor.');
  }

  const meaningfulTurns = turns
    .map((t) => ({ role: t.role, text: String(t.text ?? '').trim() }))
    .filter((t) => t.text.length > 0);

  if (meaningfulTurns.length === 0) {
    return { saved: [], skippedReason: 'No hay conversación para analizar.' };
  }

  const storage = getStorage(env, userId);
  const existing = await storage.listMemories(60);

  const existingBlock = existing.length
    ? existing.map((m) => `- [${m.category}] ${m.content}`).join('\n')
    : '(ninguno todavía)';

  const transcriptBlock = meaningfulTurns
    .slice(-40)
    .map((t) => `${t.role === 'user' ? 'Usuario' : 'Asistente'}: ${t.text}`)
    .join('\n');

  const model = env.GEMINI_CHAT_MODEL || 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;

  const payload = {
    systemInstruction: {
      parts: [{ text: EXTRACTOR_PROMPT }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `Recuerdos ya guardados:\n${existingBlock}\n\nConversación reciente:\n${transcriptBlock}`,
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: 'MINIMAL',
      },
    },
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    let msg = `Error HTTP ${res.status} al extraer recuerdos.`;
    try {
      const err = (await res.json()) as { error?: { message?: string } };
      if (err.error?.message) msg = err.error.message;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  const rawText =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim() || '[]';

  let parsed: ExtractedItem[] = [];
  try {
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const json = JSON.parse(cleaned);
    if (Array.isArray(json)) parsed = json as ExtractedItem[];
  } catch {
    return { saved: [] };
  }

  const existingNormalized = new Set(existing.map((m) => m.content.toLowerCase().trim()));
  const saved: MemoryRecord[] = [];

  for (const item of parsed.slice(0, 8)) {
    const content = String(item.content ?? '').trim();
    if (content.length < 4) continue;
    const key = content.toLowerCase();
    if (existingNormalized.has(key)) continue;
    existingNormalized.add(key);

    const category: MemoryCategory = normalizeCategory(item.category);
    const created = await storage.createMemory(category, content);
    saved.push(created);
  }

  return { saved };
}
