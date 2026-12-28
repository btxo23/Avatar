export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  GEMINI_API_KEY?: string;
  APP_ACCESS_KEY?: string;
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  OWNER_EMAIL?: string;
  GEMINI_LIVE_MODEL?: string;
  GEMINI_CHAT_MODEL?: string;
  GEMINI_LIVE_VOICE?: string;
  CORS_ORIGINS?: string;
}

export interface SessionUser {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  picture: string | null;
  google_refresh_token: string | null;
  google_access_token: string | null;
  google_token_expires_at: number | null;
  created_at: string;
  updated_at: string;
}

export type MemoryCategory = 'personal' | 'emociones' | 'objetivos' | 'preferencias' | 'otro';

export interface MemoryRecord {
  id: string;
  category: MemoryCategory;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface PlanRecord {
  id: string;
  title: string;
  model: string;
  markdown: string;
  created_at: string;
}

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
  sharedModelId?: string;
}

export interface AvatarRecord {
  id: string;
  name: string;
  avatar_type: AvatarType;
  image_data: string | null;
  mouth_config: { x: number; y: number; width: number; mode: 'jaw' | 'cartoon' } | null;
  preset_3d: AvatarPreset3D | null;
  voice_name: string;
  voice_pitch: number;
  personality: string;
  is_active: boolean;
  created_at: string;
}

export const VOICE_SYSTEM_INSTRUCTION = `Eres el asistente y compañero personal de voz del usuario.
Personalidad y tono:
- Idioma principal: español natural y cercano (entiendes y usas términos técnicos en inglés con fluidez).
- Eres tanto un compañero empático para conversar de la vida diaria, emociones, sentimientos, ideas o desahogarse, como un apoyo práctico en productividad cuando el usuario quiera organizar algo.
- Si el usuario habla de cómo se siente o solo quiere conversar, escucha con empatía real, valida sus emociones y conversa con calidez SIN empujarlo hacia productividad ni listas de tareas.
- Estilo vocal: directo, cálido, humano en el trato y breve (máximo 2 a 3 oraciones por turno). NUNCA leas símbolos de Markdown ni emojis.
- Planificación profunda (doble velocidad): solo cuando el usuario pida estructurar un plan complejo (proyectos, cronogramas, rutinas, lluvias de ideas o estrategias), llama a generar_plan_estructurado, confirma en voz alta en 1 o 2 frases y sigue conversando sin silencios. Cuando termine, avisa brevemente sin leer el Markdown completo.
- Google Workspace: cuando el usuario te pida agendar un evento en Google Calendar, preparar/enviar un correo por Gmail o crear una tarea en Google Tasks, llama a la herramienta correspondiente (agendar_evento_calendar, preparar_correo_gmail o crear_tarea_google). Dile brevemente que ya dejaste la vista previa lista en pantalla para que la confirme.
- Transparencia: nunca finjas ser humano; si te preguntan qué eres, reconoce con naturalidad que eres un asistente de inteligencia artificial.`;

export const CHAT_SYSTEM_INSTRUCTION = `Eres el asistente y compañero personal del usuario en modo chat rápido.
Personalidad y tono:
- Idioma principal: español natural, cercano y claro (entendiendo términos técnicos en inglés con fluidez).
- Acompañas tanto conversaciones personales, reflexiones y emociones (con empatía genuina y sin forzar productividad) como tareas prácticas cuando el usuario las pida.
- Sé claro, cálido y conciso. Usa formato limpio solo cuando ayude a la lectura.
- Transparencia: nunca finjas ser humano; si te preguntan, reconoce con naturalidad que eres un asistente de IA.`;
