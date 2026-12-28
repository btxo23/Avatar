import { formatMemoriesForPrompt } from './memory';
import { getStorage } from './storage';
import { CHAT_SYSTEM_INSTRUCTION, type Env } from './types';

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function handleChatRequest(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
  userId = 'owner',
): Promise<Response> {
  if (!env.GEMINI_API_KEY) {
    return Response.json(
      { detail: 'GEMINI_API_KEY no está configurada en el servidor.' },
      { status: 503, headers: corsHeaders },
    );
  }

  let body: { messages?: ChatMessage[]; incognito?: boolean };
  try {
    body = (await request.json()) as { messages?: ChatMessage[]; incognito?: boolean };
  } catch {
    return Response.json({ detail: 'JSON inválido.' }, { status: 400, headers: corsHeaders });
  }

  const messages = body.messages;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 40) {
    return Response.json(
      { detail: 'Se requiere al menos 1 mensaje.' },
      { status: 400, headers: corsHeaders },
    );
  }

  let systemInstruction = CHAT_SYSTEM_INSTRUCTION;
  if (env.DB) {
    try {
      const storage = getStorage(env, userId);
      const allAvatars = await storage.listAvatars();
      const activeAvatar = allAvatars.find((a) => a.is_active) ?? allAvatars[0] ?? null;
      if (activeAvatar) {
        systemInstruction += `\n\nTu identidad actual: te llamas "${activeAvatar.name}". Si el usuario te pregunta cómo te llamas o quién eres, responde con naturalidad que eres ${activeAvatar.name} (asistente de IA).`;
        if (activeAvatar.personality) {
          systemInstruction += `\n\nINSTRUCCIONES DE COMPORTAMIENTO DEFINIDAS POR EL USUARIO PARA "${activeAvatar.name}" (síguelas con prioridad en tu tono, rol, estilo y respuestas):\n${activeAvatar.personality}`;
        }
      }
      if (!body.incognito) {
        const memories = await storage.listMemories(35);
        systemInstruction += formatMemoriesForPrompt(memories);
      }
    } catch {
      // non-fatal if DB read fails
    }
  }

  const model = env.GEMINI_CHAT_MODEL || 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;

  const payload = {
    systemInstruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: messages.map((m) => ({
      role: m.role === 'model' ? 'model' : 'user',
      parts: [{ text: String(m.text ?? '').slice(0, 8000) }],
    })),
    generationConfig: {
      temperature: 0.7,
      thinkingConfig: {
        thinkingLevel: 'MINIMAL',
      },
    },
  };

  const maxRetries = 3;
  let lastStatus = 502;
  let lastError = 'Error al consultar Gemini.';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      const data = (await res.json()) as GeminiResponse;
      const reply =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? '')
          .join('')
          .trim() || 'No recibí texto de respuesta. ¿Puedes reformularlo?';
      return Response.json({ reply, model }, { status: 200, headers: corsHeaders });
    }

    lastStatus = res.status;
    try {
      const errBody = (await res.json()) as GeminiResponse;
      lastError = errBody.error?.message || `Error HTTP ${res.status} de Gemini`;
    } catch {
      lastError = `Error HTTP ${res.status} de Gemini`;
    }

    if (res.status === 429 && attempt < maxRetries) {
      const delayMs = 800 * 2 ** attempt + Math.floor(Math.random() * 400);
      await sleep(delayMs);
      continue;
    }
    break;
  }

  return Response.json(
    { detail: lastError },
    { status: lastStatus === 429 ? 429 : 502, headers: corsHeaders },
  );
}
