import { ChangeEvent, useEffect, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Download,
  Upload,
  Dices,
  Check,
  Image as ImageIcon,
  Volume2,
  VolumeX,
  Play,
  Loader2,
} from 'lucide-react';
import type { AvatarPreset3D, AvatarRecord, AvatarSpecies, AvatarType } from '../lib/api';
import { GEMINI_LIVE_VOICES } from './VoiceControls';
import { playVoicePreview } from '../lib/voicePreview';
import {
  Avatar3DCanvas,
  DEFAULT_PRESET_3D,
  SPECIES_PRESETS,
  exportProceduralAvatarToGlb,
} from './Avatar3DCanvas';
import { DEFAULT_MOUTH_CONFIG } from './AvatarCanvas';
import { deleteModelFile, loadModelFile, saveModelFile } from '../lib/modelStore';

interface AvatarCreatorTabProps {
  avatars: AvatarRecord[];
  activeAvatarId: string | null;
  onSaveAvatar: (
    existingId: string | null,
    payload: Partial<AvatarRecord> & { name: string },
    pendingGlbBuffer?: ArrayBuffer | null,
  ) => Promise<void>;
  onActivateAvatar: (id: string) => Promise<void>;
  onDeleteAvatar: (id: string) => Promise<void>;
}

type CreatorCategory = 'raza' | 'rostro' | 'pelo' | 'estilo' | 'voz' | 'comportamiento';

const SPECIES_LIST: { id: AvatarSpecies; label: string; emoji: string; desc: string }[] = [
  { id: 'human', label: 'Humano', emoji: '🧑', desc: 'Clásico personalizable' },
  { id: 'elf', label: 'Elfo', emoji: '🧝', desc: 'Orejas puntiagudas' },
  { id: 'cat', label: 'Gato', emoji: '🐱', desc: 'Orejas, hocico y bigotes' },
  { id: 'fox', label: 'Zorro', emoji: '🦊', desc: 'Orejas largas y kitsune' },
  { id: 'robot', label: 'Robot', emoji: '🤖', desc: 'Metal y visor LED' },
  { id: 'alien', label: 'Alien', emoji: '👽', desc: 'Antenas y ojos cósmicos' },
  { id: 'demon', label: 'Demonio', emoji: '😈', desc: 'Cuernos y ojos rasgados' },
  { id: 'spirit', label: 'Espíritu', emoji: '👻', desc: 'Translúcido flotante' },
];

const SKIN_SWATCHES = [
  '#fde0c8', '#f1c29b', '#d99b6c', '#a96f45', '#6b4128',
  '#f59e0b', '#ea580c', '#94a3b8', '#4ade80', '#dc2626', '#a5f3fc', '#c084fc',
];
const HAIR_SWATCHES = [
  '#1a1615', '#4a3121', '#a1622e', '#d9b56c', '#e2e8f0', '#dc2626', '#38bdf8', '#a855f7', '#10b981',
];
const EYE_SWATCHES = ['#2563eb', '#10b981', '#facc15', '#f43f5e', '#c084fc', '#38bdf8', '#1e293b'];
const SHIRT_SWATCHES = ['#0ea5e9', '#10b981', '#8b5cf6', '#f43f5e', '#f59e0b', '#334155', '#ec4899'];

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

export function AvatarCreatorTab({
  avatars,
  activeAvatarId,
  onSaveAvatar,
  onActivateAvatar,
  onDeleteAvatar,
}: AvatarCreatorTabProps) {
  const initial = avatars.find((a) => a.id === activeAvatarId) ?? avatars[0] ?? null;
  const [editingId, setEditingId] = useState<string | null>(initial?.id ?? null);
  const [subTab, setSubTab] = useState<CreatorCategory>('raza');

  const [name, setName] = useState(initial?.name ?? 'Avatar 1');
  const [avatarType, setAvatarType] = useState<AvatarType>(initial?.avatar_type ?? '3d-custom');
  const [imageData, setImageData] = useState<string | null>(initial?.image_data ?? null);
  const [preset3d, setPreset3d] = useState<AvatarPreset3D>({
    ...DEFAULT_PRESET_3D,
    ...(initial?.preset_3d ?? {}),
  });
  const [voiceName, setVoiceName] = useState(initial?.voice_name ?? 'Aoede');
  const [voicePitch, setVoicePitch] = useState(initial?.voice_pitch ?? 1.0);
  const [personality, setPersonality] = useState(initial?.personality ?? '');

  const [glbBuffer, setGlbBuffer] = useState<ArrayBuffer | null>(null);
  const [glbName, setGlbName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [talkPreviewOn, setTalkPreviewOn] = useState(true);
  const [previewTalk, setPreviewTalk] = useState(0);

  const glbInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!talkPreviewOn) {
      setPreviewTalk(0);
      return;
    }
    const id = window.setInterval(() => {
      setPreviewTalk(0.25 + Math.random() * 0.55);
    }, 150);
    return () => window.clearInterval(id);
  }, [talkPreviewOn]);

  function selectForEdit(av: AvatarRecord) {
    setEditingId(av.id);
    setName(av.name);
    setAvatarType(av.avatar_type);
    setImageData(av.image_data);
    setPreset3d({ ...DEFAULT_PRESET_3D, ...(av.preset_3d ?? {}) });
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
    setSubTab('raza');
  }

  function applySpecies(sp: AvatarSpecies) {
    setAvatarType('3d-custom');
    setPreset3d((prev) => ({
      ...prev,
      ...SPECIES_PRESETS[sp],
      species: sp,
    }));
  }

  function randomizeAvatar() {
    const sp = SPECIES_LIST[Math.floor(Math.random() * SPECIES_LIST.length)].id;
    const hairStyles: AvatarPreset3D['hairStyle'][] = [
      'short', 'long', 'bun', 'curly', 'spiky', 'mohawk', 'none',
    ];
    const headgears: NonNullable<AvatarPreset3D['headgear']>[] = [
      'none', 'horns', 'halo', 'crown', 'antennae',
    ];
    const glassesList: AvatarPreset3D['glasses'][] = ['none', 'round', 'square', 'cyber'];
    setAvatarType('3d-custom');
    setPreset3d({
      ...DEFAULT_PRESET_3D,
      ...SPECIES_PRESETS[sp],
      species: sp,
      headWidth: Number((0.9 + Math.random() * 0.22).toFixed(2)),
      eyeSize: Number((0.88 + Math.random() * 0.3).toFixed(2)),
      eyeColor: EYE_SWATCHES[Math.floor(Math.random() * EYE_SWATCHES.length)],
      hairStyle: hairStyles[Math.floor(Math.random() * hairStyles.length)],
      hairColor: HAIR_SWATCHES[Math.floor(Math.random() * HAIR_SWATCHES.length)],
      headgear:
        SPECIES_PRESETS[sp].headgear && SPECIES_PRESETS[sp].headgear !== 'none'
          ? SPECIES_PRESETS[sp].headgear
          : headgears[Math.floor(Math.random() * headgears.length)],
      glasses: glassesList[Math.floor(Math.random() * glassesList.length)],
      shirtColor: SHIRT_SWATCHES[Math.floor(Math.random() * SHIRT_SWATCHES.length)],
      headphones: Math.random() > 0.65,
    });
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
      const existing = avatars.find((a) => a.id === editingId);
      await onSaveAvatar(
        editingId,
        {
          name: name.trim() || 'Avatar',
          avatar_type: avatarType,
          image_data: avatarType === 'image' ? imageData : null,
          mouth_config:
            avatarType === 'image' ? (existing?.mouth_config ?? DEFAULT_MOUTH_CONFIG) : null,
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
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2500);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    await deleteModelFile(id).catch(() => {});
    await onDeleteAvatar(id);
    const remaining = avatars.filter((a) => a.id !== id);
    if (remaining.length > 0) selectForEdit(remaining[0]);
    else startNewAvatar();
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Saved Speakers Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/40 px-4 py-2">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {avatars.map((av, idx) => (
            <button
              key={av.id}
              type="button"
              onClick={() => selectForEdit(av)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                editingId === av.id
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
          ))}
          <button
            type="button"
            onClick={startNewAvatar}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-dashed border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Nuevo</span>
          </button>
        </div>

        <button
          type="button"
          onClick={randomizeAvatar}
          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
        >
          <Dices className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sorpréndeme</span>
        </button>
      </div>

      {/* Main Split Creator Layout */}
      <div className="grid flex-1 gap-4 overflow-y-auto p-4 xl:grid-cols-12">
        {/* Left: 3D Interactive Stage (drag 360°) */}
        <div className="flex flex-col items-center gap-3 xl:col-span-5">
          <div className="relative flex h-56 w-56 items-center justify-center overflow-hidden rounded-full border-2 border-cyan-500/60 bg-gradient-to-b from-slate-900 to-slate-950 shadow-xl">
            {avatarType === '3d-custom' || avatarType === '3d-file' ? (
              <Avatar3DCanvas
                mode={avatarType}
                preset3d={preset3d}
                modelBuffer={glbBuffer}
                state={talkPreviewOn ? 'speaking' : 'idle'}
                audioLevel={previewTalk}
                sizeClass="h-56 w-56"
                interactive
              />
            ) : avatarType === 'image' && imageData ? (
              <img src={imageData} alt={name} className="h-full w-full object-cover" />
            ) : (
              <span className="text-xs text-slate-400">Vista SVG en el panel izquierdo</span>
            )}
          </div>

          <p className="text-center text-[11px] text-slate-400">
            {avatarType === '3d-custom' || avatarType === '3d-file'
              ? 'Arrastra el avatar para rotarlo 360°'
              : 'Para ajustar la boca de la foto, guárdala y pulsa "Ajustar boca" a la izquierda.'}
          </p>

          <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setTalkPreviewOn((p) => !p)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
            >
              {talkPreviewOn ? <Volume2 className="h-3 w-3 text-cyan-400" /> : <VolumeX className="h-3 w-3" />}
              <span>{talkPreviewOn ? 'Boca activa' : 'Boca quieta'}</span>
            </button>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
            >
              <ImageIcon className="h-3 w-3 text-emerald-400" />
              <span>Usar foto</span>
            </button>
            <button
              type="button"
              onClick={() => glbInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
            >
              <Upload className="h-3 w-3 text-amber-400" />
              <span>Subir .glb/.vrm</span>
            </button>
            {avatarType === '3d-custom' && (
              <button
                type="button"
                onClick={() => void exportProceduralAvatarToGlb(preset3d, name)}
                className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-cyan-200 hover:bg-cyan-500/20"
              >
                <Download className="h-3 w-3" />
                <span>.glb</span>
              </button>
            )}
          </div>

          {avatarType === '3d-file' && glbName && (
            <span className="text-[11px] text-emerald-300">Modelo 3D: {glbName}</span>
          )}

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
        </div>

        {/* Right: Game-style Category Sub-Tabs */}
        <div className="flex flex-col gap-3 xl:col-span-7">
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1 text-[11px] sm:grid-cols-6">
            {(
              [
                ['raza', 'Raza'],
                ['rostro', 'Rostro'],
                ['pelo', 'Pelo'],
                ['estilo', 'Estilo'],
                ['voz', 'Voz'],
                ['comportamiento', 'Comportamiento'],
              ] as [CreatorCategory, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`rounded-lg px-1 py-1.5 font-semibold transition ${
                  subTab === id
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Sub-tab content */}
          <div className="flex-1 space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 text-xs">
            {subTab === 'raza' && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {SPECIES_LIST.map((sp) => {
                  const selected = avatarType === '3d-custom' && (preset3d.species ?? 'human') === sp.id;
                  return (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => applySpecies(sp.id)}
                      className={`flex flex-col items-center rounded-xl border p-2.5 text-center transition ${
                        selected
                          ? 'border-cyan-500/70 bg-cyan-500/15 text-cyan-100'
                          : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="text-xl">{sp.emoji}</span>
                      <span className="mt-1 text-xs font-semibold">{sp.label}</span>
                      <span className="mt-0.5 text-[10px] text-slate-400">{sp.desc}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {subTab === 'rostro' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 text-[11px] text-slate-300">
                    <span>Ancho cabeza ({(preset3d.headWidth ?? 1).toFixed(2)})</span>
                    <input
                      type="range"
                      min={0.85}
                      max={1.2}
                      step={0.02}
                      value={preset3d.headWidth ?? 1}
                      onChange={(e) =>
                        setPreset3d({ ...preset3d, headWidth: Number(e.target.value) })
                      }
                      className="w-full accent-cyan-400"
                    />
                  </label>
                  <label className="space-y-1 text-[11px] text-slate-300">
                    <span>Tamaño ojos ({(preset3d.eyeSize ?? 1).toFixed(2)})</span>
                    <input
                      type="range"
                      min={0.78}
                      max={1.35}
                      step={0.03}
                      value={preset3d.eyeSize ?? 1}
                      onChange={(e) =>
                        setPreset3d({ ...preset3d, eyeSize: Number(e.target.value) })
                      }
                      className="w-full accent-cyan-400"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Estilo de ojos</span>
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        ['anime', 'Anime'],
                        ['normal', 'Normal'],
                        ['cat', 'Felino'],
                        ['visor', 'Visor'],
                        ['star', 'Estrella'],
                      ] as [NonNullable<AvatarPreset3D['eyeStyle']>, string][]
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setPreset3d({ ...preset3d, eyeStyle: id })}
                        className={`rounded-lg border px-2 py-1 text-[11px] ${
                          (preset3d.eyeStyle ?? 'anime') === id
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                    <span>Color de piel / pelaje / metal</span>
                    <input
                      type="color"
                      value={preset3d.skinColor}
                      onChange={(e) => setPreset3d({ ...preset3d, skinColor: e.target.value })}
                      className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {SKIN_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setPreset3d({ ...preset3d, skinColor: c })}
                        className={`h-5 w-5 rounded-full border-2 ${
                          preset3d.skinColor === c ? 'border-cyan-400 scale-110' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`Color ${c}`}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Color de ojos</span>
                  <div className="flex items-center gap-1.5">
                    {EYE_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setPreset3d({ ...preset3d, eyeColor: c })}
                        className={`h-5 w-5 rounded-full border-2 ${
                          preset3d.eyeColor === c ? 'border-cyan-400 scale-110' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`Ojos ${c}`}
                      />
                    ))}
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={Boolean(preset3d.blush)}
                    onChange={(e) => setPreset3d({ ...preset3d, blush: e.target.checked })}
                    className="accent-cyan-400"
                  />
                  <span>Rubor en mejillas</span>
                </label>
              </div>
            )}

            {subTab === 'pelo' && (
              <div className="space-y-3">
                <div>
                  <span className="mb-1.5 block text-[11px] text-slate-400">Peinado</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['short', 'Corto'],
                        ['long', 'Largo'],
                        ['bun', 'Moño'],
                        ['curly', 'Rizado'],
                        ['spiky', 'Puntas'],
                        ['mohawk', 'Mohawk'],
                        ['none', 'Sin pelo'],
                      ] as [AvatarPreset3D['hairStyle'], string][]
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setPreset3d({ ...preset3d, hairStyle: id })}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                          preset3d.hairStyle === id
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                    <span>Color de pelo</span>
                    <input
                      type="color"
                      value={preset3d.hairColor}
                      onChange={(e) => setPreset3d({ ...preset3d, hairColor: e.target.value })}
                      className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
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

                <div>
                  <span className="mb-1.5 block text-[11px] text-slate-400">
                    Rasgos de cabeza (fantasía / sci-fi)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['none', 'Ninguno'],
                        ['horns', 'Cuernos'],
                        ['halo', 'Halo'],
                        ['crown', 'Corona'],
                        ['antennae', 'Antenas'],
                      ] as [NonNullable<AvatarPreset3D['headgear']>, string][]
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setPreset3d({ ...preset3d, headgear: id })}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                          (preset3d.headgear ?? 'none') === id
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {subTab === 'estilo' && (
              <div className="space-y-3">
                <div>
                  <span className="mb-1.5 block text-[11px] text-slate-400">Lentes / Visor</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['none', 'Sin lentes'],
                        ['round', 'Redondos'],
                        ['square', 'Cuadrados'],
                        ['cyber', 'Visor Cyber'],
                      ] as [AvatarPreset3D['glasses'], string][]
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setPreset3d({ ...preset3d, glasses: id })}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                          preset3d.glasses === id
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                    <span>Color de ropa / cuerpo</span>
                    <input
                      type="color"
                      value={preset3d.shirtColor}
                      onChange={(e) => setPreset3d({ ...preset3d, shirtColor: e.target.value })}
                      className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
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

                <label className="inline-flex items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={preset3d.headphones}
                    onChange={(e) => setPreset3d({ ...preset3d, headphones: e.target.checked })}
                    className="accent-cyan-400"
                  />
                  <span>Audífonos puestos</span>
                </label>
              </div>
            )}

            {subTab === 'voz' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">Nombre del orador</label>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ej: Kitsu, Nova, Sofía..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">Voz nativa Gemini</label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={voiceName}
                        onChange={(e) => setVoiceName(e.target.value)}
                        className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-cyan-400"
                      >
                        {GEMINI_LIVE_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={previewingVoice}
                        onClick={async () => {
                          setPreviewingVoice(true);
                          try {
                            await playVoicePreview(voiceName, voicePitch);
                          } catch {
                            // ignore
                          } finally {
                            setPreviewingVoice(false);
                          }
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-medium text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
                      >
                        {previewingVoice ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                        )}
                        <span>Escuchar</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-300">
                    <span>Tono / velocidad en vivo ($0)</span>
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
              </div>
            )}

            {subTab === 'comportamiento' && (
              <div className="space-y-3">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[11px] font-medium text-cyan-200">
                      Instrucciones de comportamiento (Prompt del avatar)
                    </label>
                    <span className="text-[10px] text-slate-500">{personality.length}/2000</span>
                  </div>
                  <textarea
                    rows={6}
                    maxLength={2000}
                    value={personality}
                    onChange={(e) => setPersonality(e.target.value)}
                    placeholder="Define exactamente cómo debe comportarse este avatar por voz y chat. Ej: Habla en chileno relajado, actúa como socio técnico de Check Labs, sé directo y ayúdame a pensar..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
                  />
                  <p className="mt-1 text-[10px] text-slate-400">
                    Se aplica automáticamente tanto en las llamadas de voz en vivo como en el chat de texto.
                  </p>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] text-slate-400">
                    Plantillas rápidas (toca para rellenar)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      {
                        label: 'Compañero cercano',
                        text: 'Eres un compañero cercano y empático. Habla en español de Chile natural, escucha activamente, pregunta cómo me siento y conversa sin apuro.',
                      },
                      {
                        label: 'Socio Check Labs',
                        text: 'Actúa como mi socio técnico y estratégico en Check Labs. Habla en español de Chile claro y directo, ayúdame a priorizar proyectos, detectar riesgos y destrabar decisiones rápido.',
                      },
                      {
                        label: 'Coach directo',
                        text: 'Sé un coach directo, práctico y motivador. Dame respuestas breves, acciones concretas y recuérdame enfocarme en lo más importante del día.',
                      },
                    ].map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => setPersonality(tpl.text)}
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-200"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Save / Activate / Delete Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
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
              {savedNotice && (
                <span className="text-xs font-medium text-emerald-300" role="status">
                  ¡Guardado y activo!
                </span>
              )}
              {editingId && editingId !== activeAvatarId && (
                <button
                  type="button"
                  onClick={() => void onActivateAvatar(editingId)}
                  className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  Activar
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="rounded-xl bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                {saving ? 'Guardando...' : 'Guardar y usar'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
