import { ChangeEvent, useEffect, useRef, useState } from 'react';
import {
  X,
  Plus,
  Trash2,
  Download,
  Upload,
  Sparkles,
  Check,
  Box,
  Image as ImageIcon,
  Bot,
} from 'lucide-react';
import type { AvatarPreset3D, AvatarRecord, AvatarType } from '../lib/api';
import { GEMINI_LIVE_VOICES } from './VoiceControls';
import {
  Avatar3DCanvas,
  DEFAULT_PRESET_3D,
  exportProceduralAvatarToGlb,
} from './Avatar3DCanvas';
import { DEFAULT_MOUTH_CONFIG } from './AvatarCanvas';
import { deleteModelFile, loadModelFile, saveModelFile } from '../lib/modelStore';

interface AvatarStudioModalProps {
  avatars: AvatarRecord[];
  activeAvatarId: string | null;
  onSaveAvatar: (
    existingId: string | null,
    payload: Partial<AvatarRecord> & { name: string },
    pendingGlbBuffer?: ArrayBuffer | null,
  ) => Promise<void>;
  onActivateAvatar: (id: string) => Promise<void>;
  onDeleteAvatar: (id: string) => Promise<void>;
  onClose: () => void;
}

const SKIN_SWATCHES = ['#fde0c8', '#f1c29b', '#d99b6c', '#a96f45', '#6b4128'];
const HAIR_SWATCHES = ['#1a1615', '#4a3121', '#a1622e', '#d9b56c', '#c93838', '#38bdf8', '#a855f7'];
const SHIRT_SWATCHES = ['#0ea5e9', '#10b981', '#8b5cf6', '#f43f5e', '#f59e0b', '#334155'];

function compressPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato no soportado.'));
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const canvas = document.createElement('canvas');
        canvas.width = 384;
        canvas.height = 384;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas error'));
        ctx.drawImage(
          img,
          (img.width - side) / 2,
          (img.height - side) / 2,
          side,
          side,
          0,
          0,
          384,
          384,
        );
        let url = canvas.toDataURL('image/webp', 0.84);
        if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', 0.84);
        resolve(url);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function AvatarStudioModal({
  avatars,
  activeAvatarId,
  onSaveAvatar,
  onActivateAvatar,
  onDeleteAvatar,
  onClose,
}: AvatarStudioModalProps) {
  const initial = avatars.find((a) => a.id === activeAvatarId) ?? avatars[0] ?? null;
  const [editingId, setEditingId] = useState<string | null>(initial?.id ?? null);

  const [name, setName] = useState(initial?.name ?? 'Avatar 1');
  const [avatarType, setAvatarType] = useState<AvatarType>(initial?.avatar_type ?? '3d-custom');
  const [imageData, setImageData] = useState<string | null>(initial?.image_data ?? null);
  const [preset3d, setPreset3d] = useState<AvatarPreset3D>(
    initial?.preset_3d ?? DEFAULT_PRESET_3D,
  );
  const [voiceName, setVoiceName] = useState(initial?.voice_name ?? 'Aoede');
  const [voicePitch, setVoicePitch] = useState(initial?.voice_pitch ?? 1.0);
  const [personality, setPersonality] = useState(initial?.personality ?? '');

  const [glbBuffer, setGlbBuffer] = useState<ArrayBuffer | null>(null);
  const [glbName, setGlbName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewTalk, setPreviewTalk] = useState(0);

  const glbInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  // Subtle live talking preview inside Studio
  useEffect(() => {
    const id = window.setInterval(() => {
      setPreviewTalk(0.35 + Math.random() * 0.45);
    }, 160);
    return () => window.clearInterval(id);
  }, []);

  // Load existing avatar into editor
  function selectForEdit(av: AvatarRecord) {
    setEditingId(av.id);
    setName(av.name);
    setAvatarType(av.avatar_type);
    setImageData(av.image_data);
    setPreset3d(av.preset_3d ?? DEFAULT_PRESET_3D);
    setVoiceName(av.voice_name);
    setVoicePitch(av.voice_pitch);
    setPersonality(av.personality);
    setGlbName(av.avatar_type === '3d-file' ? 'Modelo guardado' : null);
    if (av.avatar_type === '3d-file') {
      void loadModelFile(av.id).then((buf) => setGlbBuffer(buf));
    } else {
      setGlbBuffer(null);
    }
  }

  function startNewAvatar() {
    setEditingId(null);
    setName(`Avatar ${avatars.length + 1}`);
    setAvatarType('3d-custom');
    setImageData(null);
    setPreset3d({
      ...DEFAULT_PRESET_3D,
      shirtColor: SHIRT_SWATCHES[avatars.length % SHIRT_SWATCHES.length],
    });
    setVoiceName(GEMINI_LIVE_VOICES[avatars.length % GEMINI_LIVE_VOICES.length].id);
    setVoicePitch(1.0);
    setPersonality('');
    setGlbBuffer(null);
    setGlbName(null);
  }

  async function handleGlbUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const buf = await file.arrayBuffer();
    setGlbBuffer(buf);
    setGlbName(file.name);
    setAvatarType('3d-file');
  }

  async function handlePhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dataUrl = await compressPhoto(file);
    setImageData(dataUrl);
    setAvatarType('image');
  }

  async function handleSave() {
    setSaving(true);
    try {
      await onSaveAvatar(
        editingId,
        {
          name: name.trim() || 'Avatar',
          avatar_type: avatarType,
          image_data: avatarType === 'image' ? imageData : null,
          mouth_config: avatarType === 'image' ? DEFAULT_MOUTH_CONFIG : null,
          preset_3d: avatarType === '3d-custom' ? preset3d : null,
          voice_name: voiceName,
          voice_pitch: voicePitch,
          personality,
          is_active: true,
        },
        avatarType === '3d-file' ? glbBuffer : null,
      );
      if (editingId && avatarType === '3d-file' && glbBuffer) {
        await saveModelFile(editingId, glbBuffer);
      }
      onClose();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    await deleteModelFile(id).catch(() => {});
    await onDeleteAvatar(id);
    const remaining = avatars.filter((a) => a.id !== id);
    if (remaining.length > 0) {
      selectForEdit(remaining[0]);
    } else {
      startNewAvatar();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="avatar-studio-title"
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <h2 id="avatar-studio-title" className="text-sm font-semibold text-slate-100">
              Estudio de Avatares y Oradores (3D · Foto · Voz)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar estudio"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Saved Avatars Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-800 bg-slate-950/50 px-5 py-2.5">
          {avatars.map((av, idx) => {
            const selected = editingId === av.id;
            return (
              <button
                key={av.id}
                type="button"
                onClick={() => selectForEdit(av)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  selected
                    ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                    : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
                }`}
              >
                <span className="font-mono text-[10px] opacity-70">#{idx + 1}</span>
                <span>{av.name}</span>
                {av.id === activeAvatarId && (
                  <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={startNewAvatar}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-dashed border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Nuevo avatar</span>
          </button>
        </div>

        {/* Body */}
        <div className="grid flex-1 gap-5 overflow-y-auto p-5 md:grid-cols-12">
          {/* Left: Live Preview + Appearance Type */}
          <div className="flex flex-col items-center gap-3 md:col-span-5">
            <div className="flex h-44 w-44 items-center justify-center overflow-hidden rounded-full border-2 border-cyan-500/60 bg-slate-950 shadow-lg">
              {avatarType === '3d-custom' || avatarType === '3d-file' ? (
                <Avatar3DCanvas
                  mode={avatarType}
                  preset3d={preset3d}
                  modelBuffer={glbBuffer}
                  state="speaking"
                  audioLevel={previewTalk}
                  sizeClass="h-44 w-44"
                />
              ) : avatarType === 'image' && imageData ? (
                <img src={imageData} alt={name} className="h-full w-full object-cover" />
              ) : (
                <Bot className="h-16 w-16 text-cyan-400" aria-hidden="true" />
              )}
            </div>

            {/* Type Switcher */}
            <div className="grid w-full grid-cols-2 gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setAvatarType('3d-custom')}
                className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 font-medium ${
                  avatarType === '3d-custom'
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                <Box className="h-3.5 w-3.5" />
                <span>Creador 3D</span>
              </button>
              <button
                type="button"
                onClick={() => glbInputRef.current?.click()}
                className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 font-medium ${
                  avatarType === '3d-file'
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Subir .glb/.vrm</span>
              </button>
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 font-medium ${
                  avatarType === 'image'
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                <ImageIcon className="h-3.5 w-3.5" />
                <span>Foto</span>
              </button>
              <button
                type="button"
                onClick={() => setAvatarType('svg')}
                className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 font-medium ${
                  avatarType === 'svg'
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                <Bot className="h-3.5 w-3.5" />
                <span>SVG 2D</span>
              </button>
            </div>

            <input
              ref={glbInputRef}
              type="file"
              accept=".glb,.vrm"
              onChange={(e) => void handleGlbUpload(e)}
              className="hidden"
            />
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handlePhotoUpload(e)}
              className="hidden"
            />

            {avatarType === '3d-custom' && (
              <button
                type="button"
                onClick={() => void exportProceduralAvatarToGlb(preset3d, name)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5 text-cyan-400" />
                <span>Descargar archivo .glb</span>
              </button>
            )}
            {avatarType === '3d-file' && glbName && (
              <p className="text-[11px] text-emerald-300">Archivo 3D: {glbName}</p>
            )}
          </div>

          {/* Right: Identity, Voice, Pitch, Personality & 3D Creator Controls */}
          <div className="space-y-3 text-xs md:col-span-7">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-slate-400">Nombre del orador</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej: Sofía, Mateo, Coach..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-cyan-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Voz nativa Gemini</label>
                <select
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-cyan-400"
                >
                  {GEMINI_LIVE_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Pitch / Speed Modulator ($0 in browser) */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>Tono / velocidad de voz (en vivo, $0)</span>
                <span className="font-mono text-cyan-300">
                  {voicePitch.toFixed(2)}x{' '}
                  {voicePitch > 1.12 ? '(agudo)' : voicePitch < 0.9 ? '(grave)' : '(normal)'}
                </span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.4}
                step={0.05}
                value={voicePitch}
                onChange={(e) => setVoicePitch(Number(e.target.value))}
                className="mt-1.5 w-full accent-cyan-400"
              />
            </div>

            <div>
              <label className="mb-1 block text-slate-400">
                Personalidad y estilo (opcional)
              </label>
              <textarea
                rows={2}
                value={personality}
                onChange={(e) => setPersonality(e.target.value)}
                placeholder="Ej: Compañero súper relajado y empático para conversar al final del día..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-cyan-400"
              />
            </div>

            {/* Built-in 3D Creator Controls */}
            {avatarType === '3d-custom' && (
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-[11px] font-semibold text-cyan-300">
                  Personalizar modelo 3D
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Piel</span>
                  <div className="flex gap-1.5">
                    {SKIN_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setPreset3d({ ...preset3d, skinColor: c })}
                        className={`h-5 w-5 rounded-full border-2 ${
                          preset3d.skinColor === c ? 'border-cyan-400 scale-110' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`Piel ${c}`}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Peinado</span>
                  <select
                    value={preset3d.hairStyle}
                    onChange={(e) =>
                      setPreset3d({
                        ...preset3d,
                        hairStyle: e.target.value as AvatarPreset3D['hairStyle'],
                      })
                    }
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                  >
                    <option value="short">Corto</option>
                    <option value="long">Largo</option>
                    <option value="bun">Moño</option>
                    <option value="curly">Rizado</option>
                    <option value="none">Sin pelo</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Color de pelo</span>
                  <div className="flex gap-1.5">
                    {HAIR_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setPreset3d({ ...preset3d, hairColor: c })}
                        className={`h-5 w-5 rounded-full border-2 ${
                          preset3d.hairColor === c ? 'border-cyan-400 scale-110' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`Pelo ${c}`}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Ropa</span>
                  <div className="flex gap-1.5">
                    {SHIRT_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setPreset3d({ ...preset3d, shirtColor: c })}
                        className={`h-5 w-5 rounded-full border-2 ${
                          preset3d.shirtColor === c ? 'border-cyan-400 scale-110' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`Ropa ${c}`}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Lentes / Audífonos</span>
                  <div className="flex items-center gap-2">
                    <select
                      value={preset3d.glasses}
                      onChange={(e) =>
                        setPreset3d({
                          ...preset3d,
                          glasses: e.target.value as AvatarPreset3D['glasses'],
                        })
                      }
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                    >
                      <option value="none">Sin lentes</option>
                      <option value="round">Redondos</option>
                      <option value="square">Cuadrados</option>
                    </select>
                    <label className="inline-flex items-center gap-1 text-[11px] text-slate-300">
                      <input
                        type="checkbox"
                        checked={preset3d.headphones}
                        onChange={(e) => setPreset3d({ ...preset3d, headphones: e.target.checked })}
                        className="accent-cyan-400"
                      />
                      <span>Audífonos</span>
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-5 py-3">
          <div>
            {editingId && avatars.length > 1 && (
              <button
                type="button"
                onClick={() => void handleDelete(editingId)}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Eliminar</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {editingId && editingId !== activeAvatarId && (
              <button
                type="button"
                onClick={async () => {
                  await onActivateAvatar(editingId);
                  onClose();
                }}
                className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Usar sin editar
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              {saving ? 'Guardando...' : 'Guardar y hablar con este'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
