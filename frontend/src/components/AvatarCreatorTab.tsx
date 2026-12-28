import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Download,
  Upload,
  Check,
  Image as ImageIcon,
  Volume2,
  VolumeX,
  Play,
  Loader2,
  Search,
  Sparkles,
  Bot,
  MessageCircle,
  Camera,
  RotateCcw,
} from 'lucide-react';
import {
  getApiBaseUrl,
  type AvatarPreset3D,
  type AvatarRecord,
  type AvatarType,
} from '../lib/api';
import { GEMINI_LIVE_VOICES } from './VoiceControls';
import { playVoicePreview } from '../lib/voicePreview';
import {
  Avatar3DCanvas,
  DEFAULT_CAMERA_CONFIG,
  DEFAULT_PRESET_3D,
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
  onUseNow?: () => void;
}

type StudioTab = 'catalogo' | 'robot' | 'voz' | 'comportamiento';

interface OsaCollection {
  id: string;
  name: string;
  license?: string;
  avatar_data_file: string;
}

interface OsaAvatarItem {
  id: string;
  name: string;
  description?: string;
  thumbnail_url?: string;
  model_file_url?: string;
  format?: string;
}

const OSA_RAW_BASE = 'https://raw.githubusercontent.com/ToxSam/open-source-avatars/main/data';

const CHASSIS_SWATCHES = ['#94a3b8', '#e2e8f0', '#475569', '#1e293b', '#38bdf8', '#a78bfa', '#f59e0b', '#ef4444'];
const LED_SWATCHES = ['#38bdf8', '#22d3ee', '#34d399', '#a855f7', '#f43f5e', '#facc15', '#fb923c', '#ffffff'];
const ARMOR_SWATCHES = ['#0f172a', '#1e293b', '#0ea5e9', '#6366f1', '#10b981', '#dc2626', '#d97706', '#f8fafc'];

function compressImageToDataUrl(file: File, maxSize = 384): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagen no soportado.'));
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = maxSize;
        canvas.height = maxSize;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas error'));
        ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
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
  onUseNow,
}: AvatarCreatorTabProps) {
  const initial = avatars.find((a) => a.id === activeAvatarId) ?? avatars[0] ?? null;
  const [editingId, setEditingId] = useState<string | null>(initial?.id ?? null);
  const [subTab, setSubTab] = useState<StudioTab>('catalogo');

  const [name, setName] = useState(initial?.name ?? 'Avatar 1');
  const [avatarType, setAvatarType] = useState<AvatarType>(initial?.avatar_type ?? '3d-custom');
  const [imageData, setImageData] = useState<string | null>(initial?.image_data ?? null);
  const [preset3d, setPreset3d] = useState<AvatarPreset3D>({
    ...DEFAULT_PRESET_3D,
    ...(initial?.preset_3d ?? {}),
    species: 'robot',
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

  // Open Source Avatars (CC0 / Open-Source VRM) Catalog state
  const [collections, setCollections] = useState<OsaCollection[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<string>('100avatars-r1');
  const [catalogItems, setCatalogItems] = useState<OsaAvatarItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(24);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [selectedCatalogId, setSelectedCatalogId] = useState<string | null>(null);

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

  useEffect(() => {
    if (editingId && avatarType === '3d-file' && !glbBuffer) {
      void loadModelFile(editingId).then((buf) => {
        if (buf) setGlbBuffer(buf);
      });
    }
  }, [editingId, avatarType, glbBuffer]);

  // Load Open Source Avatars collections list once
  useEffect(() => {
    let cancelled = false;
    fetch(`${OSA_RAW_BASE}/projects.json`)
      .then((r) => {
        if (!r.ok) throw new Error('No se pudo cargar el catálogo 3D.');
        return r.json() as Promise<OsaCollection[]>;
      })
      .then((list) => {
        if (cancelled) return;
        const valid = list.filter((c) => Boolean(c.avatar_data_file));
        setCollections(valid);
        if (valid.length > 0 && !valid.some((c) => c.id === activeCollectionId)) {
          setActiveCollectionId(valid[0].id);
        }
      })
      .catch(() => {
        if (!cancelled) setCatalogError('No se pudo conectar con Open Source Avatars.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load avatars for the active collection
  useEffect(() => {
    const col = collections.find((c) => c.id === activeCollectionId);
    if (!col) return;
    let cancelled = false;
    setCatalogLoading(true);
    setCatalogError(null);
    setVisibleCount(24);
    fetch(`${OSA_RAW_BASE}/${col.avatar_data_file}`)
      .then((r) => {
        if (!r.ok) throw new Error('Error al cargar colección.');
        return r.json() as Promise<OsaAvatarItem[]>;
      })
      .then((items) => {
        if (cancelled) return;
        const vrms = items.filter(
          (it) =>
            Boolean(it.model_file_url) &&
            (!it.format || it.format.toUpperCase() === 'VRM' || it.model_file_url!.endsWith('.vrm')),
        );
        setCatalogItems(vrms);
      })
      .catch(() => {
        if (!cancelled) setCatalogError('No se pudo cargar esta colección.');
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [collections, activeCollectionId]);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return catalogItems;
    return catalogItems.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        (it.description && it.description.toLowerCase().includes(q)),
    );
  }, [catalogItems, catalogSearch]);

  function loadAvatarIntoEditor(av: AvatarRecord) {
    setEditingId(av.id);
    setName(av.name);
    setAvatarType(av.avatar_type === 'svg' ? '3d-custom' : av.avatar_type);
    setImageData(av.image_data);
    setPreset3d({ ...DEFAULT_PRESET_3D, ...(av.preset_3d ?? {}), species: 'robot' });
    setVoiceName(av.voice_name);
    setVoicePitch(av.voice_pitch);
    setPersonality(av.personality);
    setGlbBuffer(null);
    setGlbName(null);
    setSelectedCatalogId(null);
  }

  function startNewAvatar() {
    setEditingId(null);
    setName(`Avatar ${avatars.length + 1}`);
    setAvatarType('3d-custom');
    setImageData(null);
    setPreset3d({ ...DEFAULT_PRESET_3D });
    setVoiceName('Aoede');
    setVoicePitch(1.0);
    setPersonality('');
    setGlbBuffer(null);
    setGlbName(null);
    setSelectedCatalogId(null);
    setSubTab('catalogo');
  }

  async function handleSelectCatalogVrm(item: OsaAvatarItem) {
    if (!item.model_file_url || downloadingId) return;
    setDownloadingId(item.id);
    setCatalogError(null);
    try {
      const base = getApiBaseUrl();
      const res = await fetch(
        `${base}/api/vrm-proxy?url=${encodeURIComponent(item.model_file_url)}`,
        { credentials: 'include' },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      setGlbBuffer(buf);
      setGlbName(`${item.name}.vrm`);
      setAvatarType('3d-file');
      setSelectedCatalogId(item.id);
      if (!editingId || name.startsWith('Avatar ')) {
        setName(item.name);
      }
    } catch {
      setCatalogError(`No se pudo descargar "${item.name}". Prueba otro modelo del catálogo.`);
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleGlbUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const buf = await file.arrayBuffer();
    setGlbBuffer(buf);
    setGlbName(file.name);
    setAvatarType('3d-file');
    setSelectedCatalogId(null);
  }

  async function handlePhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dataUrl = await compressImageToDataUrl(file);
    setImageData(dataUrl);
    setAvatarType('image');
    setSelectedCatalogId(null);
  }

  async function handleSave(andUseNow: boolean) {
    setSaving(true);
    try {
      const existingMouth =
        avatars.find((a) => a.id === editingId)?.mouth_config ?? DEFAULT_MOUTH_CONFIG;
      await onSaveAvatar(
        editingId,
        {
          name: name.trim() || 'Mi Avatar',
          avatar_type: avatarType,
          image_data: avatarType === 'image' ? imageData : null,
          mouth_config: existingMouth,
          preset_3d:
            avatarType === '3d-custom' || avatarType === '3d-file'
              ? { ...preset3d, species: 'robot' }
              : null,
          voice_name: voiceName,
          voice_pitch: voicePitch,
          personality: personality.trim(),
          is_active: true,
        },
        avatarType === '3d-file' ? glbBuffer : null,
      );
      if (editingId && avatarType === '3d-file' && glbBuffer) {
        await saveModelFile(editingId, glbBuffer);
      }
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 1800);
      if (andUseNow && onUseNow) {
        onUseNow();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    await deleteModelFile(id).catch(() => {});
    await onDeleteAvatar(id);
    const remaining = avatars.filter((a) => a.id !== id);
    if (remaining[0]) loadAvatarIntoEditor(remaining[0]);
    else startNewAvatar();
  }

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3 sm:p-4">
      {/* Top Bar: Saved Speakers Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {avatars.map((av, idx) => {
            const isSelected = editingId === av.id;
            const isActive = activeAvatarId === av.id;
            return (
              <button
                key={av.id}
                type="button"
                onClick={() => {
                  loadAvatarIntoEditor(av);
                  void onActivateAvatar(av.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                  isSelected
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
                }`}
              >
                <span className="font-mono text-[10px] opacity-70">#{idx + 1}</span>
                <span className="max-w-28 truncate">{av.name}</span>
                {isActive && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" title="Activo" />
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={startNewAvatar}
            className={`inline-flex items-center gap-1 rounded-full border border-dashed px-3 py-1 text-xs font-medium transition ${
              editingId === null
                ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 text-slate-400 hover:border-cyan-500/50 hover:text-cyan-200'
            }`}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Nuevo avatar</span>
          </button>
        </div>
      </div>

      {/* Main Studio Area: Live 360° Stage (Left) + Spacious RPG Catalog / Robot / Voice / Behavior (Right) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Interactive 360° Stage + Live Camera Distance/Angle Controls */}
        <div className="flex flex-col items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-950 p-3.5 lg:col-span-4">
          <div className="flex w-full items-center justify-between text-[11px] text-slate-400">
            <span className="truncate font-medium text-slate-200">{name || 'Vista previa'}</span>
            <button
              type="button"
              onClick={() => setTalkPreviewOn((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                talkPreviewOn
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-700 bg-slate-900 text-slate-400'
              }`}
            >
              {talkPreviewOn ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
              <span>{talkPreviewOn ? 'Probando boca' : 'Boca quieta'}</span>
            </button>
          </div>

          <div className="relative my-1 flex items-center justify-center">
            {downloadingId && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-full bg-slate-950/80 backdrop-blur-sm">
                <Loader2 className="h-7 w-7 animate-spin text-cyan-400" />
                <span className="text-[11px] font-medium text-cyan-200">Cargando VRM 3D...</span>
              </div>
            )}

            {avatarType === 'image' && imageData ? (
              <img
                src={imageData}
                alt={name}
                className="h-52 w-52 rounded-full border-2 border-cyan-500/50 object-cover shadow-lg shadow-cyan-500/10"
              />
            ) : (
              <div className="rounded-full border-2 border-cyan-500/40 bg-slate-950 shadow-xl shadow-cyan-500/10">
                <Avatar3DCanvas
                  mode={avatarType === '3d-file' ? '3d-file' : '3d-custom'}
                  preset3d={preset3d}
                  modelBuffer={glbBuffer}
                  state={talkPreviewOn ? 'speaking' : 'idle'}
                  audioLevel={previewTalk}
                  sizeClass="h-52 w-52 sm:h-56 sm:w-56"
                  interactive
                  onCameraChange={(cam) =>
                    setPreset3d((prev) => ({
                      ...prev,
                      camera: cam,
                    }))
                  }
                />
              </div>
            )}
          </div>

          {/* Live Camera Distance, Height & Angle Controls (saved with avatar!) */}
          {avatarType !== 'image' && (
            <div className="w-full space-y-2 rounded-xl border border-slate-800/90 bg-slate-900/70 p-2.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 font-semibold text-cyan-200">
                  <Camera className="h-3 w-3" aria-hidden="true" />
                  <span>Cámara y encuadre</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPreset3d((prev) => ({
                      ...prev,
                      camera: { ...DEFAULT_CAMERA_CONFIG },
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200"
                >
                  <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>Centrar cara</span>
                </button>
              </div>

              <label className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
                <span className="w-16 shrink-0">Distancia</span>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={preset3d.camera?.zoom ?? 1.0}
                  onChange={(e) =>
                    setPreset3d((prev) => ({
                      ...prev,
                      camera: {
                        ...(prev.camera ?? DEFAULT_CAMERA_CONFIG),
                        zoom: Number(e.target.value),
                      },
                    }))
                  }
                  className="flex-1 accent-cyan-400"
                />
                <span className="w-9 text-right font-mono text-cyan-300">
                  {(preset3d.camera?.zoom ?? 1.0).toFixed(1)}x
                </span>
              </label>

              <label className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
                <span className="w-16 shrink-0">Altura</span>
                <input
                  type="range"
                  min={-0.35}
                  max={0.35}
                  step={0.02}
                  value={preset3d.camera?.offsetY ?? 0}
                  onChange={(e) =>
                    setPreset3d((prev) => ({
                      ...prev,
                      camera: {
                        ...(prev.camera ?? DEFAULT_CAMERA_CONFIG),
                        offsetY: Number(e.target.value),
                      },
                    }))
                  }
                  className="flex-1 accent-cyan-400"
                />
                <span className="w-9 text-right font-mono text-cyan-300">
                  {((preset3d.camera?.offsetY ?? 0) * 100).toFixed(0)}
                </span>
              </label>

              <label className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
                <span className="w-16 shrink-0">Ángulo</span>
                <input
                  type="range"
                  min={-3.14}
                  max={3.14}
                  step={0.05}
                  value={preset3d.camera?.rotY ?? 0}
                  onChange={(e) =>
                    setPreset3d((prev) => ({
                      ...prev,
                      camera: {
                        ...(prev.camera ?? DEFAULT_CAMERA_CONFIG),
                        rotY: Number(e.target.value),
                      },
                    }))
                  }
                  className="flex-1 accent-cyan-400"
                />
                <span className="w-9 text-right font-mono text-cyan-300">
                  {Math.round(((preset3d.camera?.rotY ?? 0) * 180) / Math.PI)}°
                </span>
              </label>
              <p className="text-[9px] text-slate-500">
                Arrastra o usa la rueda para ajustar. Al guardar, este ángulo queda fijo.
              </p>
            </div>
          )}

          {/* Upload / Export Actions */}
          <div className="grid w-full grid-cols-2 gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => glbInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Subir .vrm / .glb</span>
            </button>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200"
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Subir foto</span>
            </button>
            {avatarType === '3d-custom' && (
              <button
                type="button"
                onClick={() => void exportProceduralAvatarToGlb(preset3d, name)}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 font-medium text-emerald-200 hover:bg-emerald-500/20"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Descargar Robot como .glb</span>
              </button>
            )}
          </div>

          {glbName && avatarType === '3d-file' && (
            <p className="truncate text-[10px] text-emerald-300">
              Modelo listo: {glbName} (se sincroniza en la nube al guardar)
            </p>
          )}

          <input
            ref={glbInputRef}
            type="file"
            accept=".glb,.vrm,.gltf"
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

        {/* Right: 4 Clean Sub-Tabs (Catálogo 3D RPG, Robot Clásico, Voz, Comportamiento) */}
        <div className="flex min-h-0 flex-col gap-3 lg:col-span-8">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1 text-[11px] sm:grid-cols-4">
            {(
              [
                ['catalogo', 'Catálogo 3D'],
                ['robot', 'Robot'],
                ['voz', 'Voz'],
                ['comportamiento', 'Comportamiento'],
              ] as [StudioTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`rounded-lg px-2 py-1.5 font-semibold transition ${
                  subTab === id
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 text-xs">
            {/* TAB 1: REAL 3D VRM CATALOG (Open Source Avatars CC0/Open-Source) */}
            {subTab === 'catalogo' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-cyan-200">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Modelos 3D VRM reales (Open Source, $0)</span>
                  </div>
                  <div className="relative flex-1 sm:max-w-52">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                      placeholder="Buscar: cyber, devil, cat..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 py-1 pr-2.5 pl-8 text-[11px] text-slate-100 outline-none focus:border-cyan-400"
                    />
                  </div>
                </div>

                {/* Collection Pills */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {collections.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setActiveCollectionId(c.id)}
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-medium transition ${
                        activeCollectionId === c.id
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>

                {catalogError && (
                  <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                    {catalogError}
                  </p>
                )}

                {catalogLoading ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                    <span>Cargando galería 3D...</span>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                      {filteredCatalog.slice(0, visibleCount).map((item) => {
                        const isPicked = selectedCatalogId === item.id;
                        const isBusy = downloadingId === item.id;
                        const rawThumb = item.thumbnail_url || '';
                        const ipfsAlt = rawThumb.includes('dweb.link/ipfs/')
                          ? rawThumb.replace('https://dweb.link/ipfs/', 'https://ipfs.io/ipfs/')
                          : rawThumb;
                        const primaryThumb = rawThumb
                          ? `https://wsrv.nl/?url=${encodeURIComponent(ipfsAlt)}&w=240&h=240&fit=cover&output=webp&q=75`
                          : '';
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={Boolean(downloadingId)}
                            onClick={() => void handleSelectCatalogVrm(item)}
                            className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition ${
                              isPicked
                                ? 'border-cyan-400 bg-cyan-500/15 ring-1 ring-cyan-400/50'
                                : 'border-slate-800 bg-slate-900/90 hover:border-cyan-500/50'
                            }`}
                          >
                            <div className="relative aspect-square w-full overflow-hidden bg-slate-900">
                              {primaryThumb ? (
                                <img
                                  src={primaryThumb}
                                  data-step="0"
                                  onError={(e) => {
                                    const img = e.currentTarget;
                                    const step = Number(img.dataset.step || '0');
                                    if (step === 0 && ipfsAlt) {
                                      img.dataset.step = '1';
                                      img.src = ipfsAlt;
                                    } else if (step === 1 && rawThumb && rawThumb !== ipfsAlt) {
                                      img.dataset.step = '2';
                                      img.src = rawThumb;
                                    } else {
                                      img.style.display = 'none';
                                    }
                                  }}
                                  alt={item.name}
                                  loading="lazy"
                                  decoding="async"
                                  className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-slate-600">
                                  <Bot className="h-8 w-8" />
                                </div>
                              )}
                              {isBusy && (
                                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/75">
                                  <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
                                </div>
                              )}
                            </div>
                            <div className="px-2 py-1.5">
                              <div className="truncate text-[11px] font-semibold text-slate-100">
                                {item.name}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {filteredCatalog.length > visibleCount && (
                      <button
                        type="button"
                        onClick={() => setVisibleCount((c) => c + 24)}
                        className="w-full rounded-lg border border-slate-800 bg-slate-900 py-1.5 text-[11px] font-medium text-slate-300 hover:border-slate-700 hover:text-white"
                      >
                        Ver más modelos ({filteredCatalog.length - visibleCount} restantes)
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {/* TAB 2: BUILT-IN ROBOT (User's Favorite Preset) */}
            {subTab === 'robot' && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2">
                  <div className="flex items-center gap-2 text-cyan-100">
                    <Bot className="h-4 w-4 text-cyan-300" />
                    <span className="font-semibold">Robot 3D Clásico</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAvatarType('3d-custom');
                      setSelectedCatalogId(null);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      avatarType === '3d-custom'
                        ? 'bg-cyan-500 text-slate-950'
                        : 'border border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/20'
                    }`}
                  >
                    {avatarType === '3d-custom' ? 'Seleccionado' : 'Usar Robot'}
                  </button>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] text-slate-400">Color del chasis</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {CHASSIS_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setAvatarType('3d-custom');
                          setPreset3d({ ...preset3d, skinColor: c });
                        }}
                        className={`h-6 w-6 rounded-full border-2 ${
                          preset3d.skinColor === c ? 'scale-110 border-cyan-400' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`Chasis ${c}`}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] text-slate-400">
                    Color LED (ojos y boca ecualizador)
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {LED_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setAvatarType('3d-custom');
                          setPreset3d({ ...preset3d, eyeColor: c });
                        }}
                        className={`h-6 w-6 rounded-full border-2 ${
                          preset3d.eyeColor === c ? 'scale-110 border-cyan-400' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`LED ${c}`}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] text-slate-400">Color de armadura</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ARMOR_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setAvatarType('3d-custom');
                          setPreset3d({ ...preset3d, shirtColor: c });
                        }}
                        className={`h-6 w-6 rounded-full border-2 ${
                          preset3d.shirtColor === c ? 'scale-110 border-cyan-400' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`Armadura ${c}`}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] text-slate-400">Accesorio superior</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['antennae', 'Antenas'],
                        ['halo', 'Aureola LED'],
                        ['crown', 'Corona'],
                        ['horns', 'Cuernos'],
                        ['none', 'Ninguno'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setAvatarType('3d-custom');
                          setPreset3d({ ...preset3d, headgear: id });
                        }}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                          preset3d.headgear === id
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                            : 'border-slate-800 bg-slate-900 text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={Boolean(preset3d.headphones)}
                    onChange={(e) => {
                      setAvatarType('3d-custom');
                      setPreset3d({ ...preset3d, headphones: e.target.checked });
                    }}
                    className="accent-cyan-400"
                  />
                  <span>Diadema / Audífonos puestos</span>
                </label>
              </div>
            )}

            {/* TAB 3: VOZ */}
            {subTab === 'voz' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">Nombre del orador</label>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ej: Nova, Atlas, Sofía..."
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

            {/* TAB 4: COMPORTAMIENTO */}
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

          {/* Footer: Delete + Save + Save & Use Now */}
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
            <div className="flex flex-wrap items-center gap-2">
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
                  <Check className="h-3.5 w-3.5" /> Guardado
                </span>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(false)}
                className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:text-white disabled:opacity-50"
              >
                {saving ? 'Guardando...' : 'Solo guardar'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
              >
                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{saving ? 'Sincronizando...' : 'Guardar y usar ahora'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
