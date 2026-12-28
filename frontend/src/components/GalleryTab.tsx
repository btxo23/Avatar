import { useEffect, useMemo, useState } from 'react';
import { Bot, Check, Loader2, Plus, RefreshCw, Search, Sparkles } from 'lucide-react';
import { getApiBaseUrl, type AvatarRecord } from '../lib/api';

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

interface GalleryTabProps {
  activeAvatar: AvatarRecord | null;
  onApplyFromGallery: (
    mode: 'new' | 'replace',
    itemName: string,
    vrmBuffer: ArrayBuffer,
  ) => Promise<void>;
}

export function GalleryTab({ activeAvatar, onApplyFromGallery }: GalleryTabProps) {
  const [collections, setCollections] = useState<OsaCollection[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<string>('100avatars-r1');
  const [catalogItems, setCatalogItems] = useState<OsaAvatarItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(30);

  const [selectedItem, setSelectedItem] = useState<OsaAvatarItem | null>(null);
  const [busyMode, setBusyMode] = useState<'new' | 'replace' | null>(null);
  const [doneNotice, setDoneNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${OSA_RAW_BASE}/projects.json`)
      .then((r) => {
        if (!r.ok) throw new Error('No se pudo cargar la galería 3D.');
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
        if (!cancelled) setError('No se pudo conectar con Open Source Avatars.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const col = collections.find((c) => c.id === activeCollectionId);
    if (!col) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setVisibleCount(30);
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
        if (!cancelled) setError('No se pudo cargar esta colección.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [collections, activeCollectionId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return catalogItems;
    return catalogItems.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        (it.description && it.description.toLowerCase().includes(q)),
    );
  }, [catalogItems, search]);

  async function handleDownloadAndApply(mode: 'new' | 'replace') {
    if (!selectedItem?.model_file_url || busyMode) return;
    setBusyMode(mode);
    setError(null);
    try {
      const base = getApiBaseUrl();
      const res = await fetch(
        `${base}/api/vrm-proxy?url=${encodeURIComponent(selectedItem.model_file_url)}`,
        { credentials: 'include' },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      await onApplyFromGallery(mode, selectedItem.name, buf);
      setDoneNotice(
        mode === 'new'
          ? `Avatar "${selectedItem.name}" creado y listo.`
          : `Modelo aplicado a "${activeAvatar?.name || 'tu avatar'}".`,
      );
      window.setTimeout(() => setDoneNotice(null), 2600);
    } catch {
      setError(`No se pudo descargar "${selectedItem.name}". Prueba otro modelo de la galería.`);
    } finally {
      setBusyMode(null);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/40 p-3 sm:p-4">
      {/* Header & Search */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Sparkles className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <span>Galería 3D de Avatares (Open Source, $0)</span>
          </h2>
          <p className="text-[11px] text-slate-400">
            Explora miles de modelos VRM con movimiento de boca, parpadeo y física. Selecciona uno para usarlo al instante.
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar: cyber, cat, knight, anime..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 py-1.5 pr-3 pl-9 text-xs text-slate-100 outline-none focus:border-cyan-400"
          />
        </div>
      </div>

      {/* Collection Pills */}
      <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto pb-1">
        {collections.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setActiveCollectionId(c.id)}
            className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
              activeCollectionId === c.id
                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            {c.name}
          </button>
        ))}
      </div>

      {/* Selected Model Action Bar */}
      {selectedItem && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-cyan-100">
              Seleccionado: {selectedItem.name}
            </div>
            <p className="text-[10px] text-cyan-200/80">
              Se descargará el modelo VRM y quedará sincronizado en tu cuenta.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busyMode)}
              onClick={() => void handleDownloadAndApply('new')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              {busyMode === 'new' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              <span>Crear nuevo avatar y usar</span>
            </button>

            {activeAvatar && (
              <button
                type="button"
                disabled={Boolean(busyMode)}
                onClick={() => void handleDownloadAndApply('replace')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-cyan-100 transition hover:bg-slate-900 disabled:opacity-50"
              >
                {busyMode === 'replace' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>Aplicar a «{activeAvatar.name}»</span>
              </button>
            )}
          </div>
        </div>
      )}

      {doneNotice && (
        <div className="flex shrink-0 items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
          <Check className="h-4 w-4 shrink-0" />
          <span>{doneNotice}</span>
        </div>
      )}

      {error && (
        <div className="shrink-0 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Spacious Full-Screen Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 py-16 text-sm text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
            <span>Cargando modelos 3D...</span>
          </div>
        ) : (
          <div className="space-y-4 pb-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {filtered.slice(0, visibleCount).map((item) => {
                const isPicked = selectedItem?.id === item.id;
                const rawThumb = item.thumbnail_url || '';
                const ipfsAlt = rawThumb.includes('dweb.link/ipfs/')
                  ? rawThumb.replace('https://dweb.link/ipfs/', 'https://ipfs.io/ipfs/')
                  : rawThumb;
                const primaryThumb = rawThumb
                  ? `https://wsrv.nl/?url=${encodeURIComponent(ipfsAlt)}&w=280&h=280&fit=cover&output=webp&q=78`
                  : '';

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedItem(item)}
                    className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition ${
                      isPicked
                        ? 'border-cyan-400 bg-cyan-500/15 ring-2 ring-cyan-400/50'
                        : 'border-slate-800 bg-slate-900/90 hover:border-cyan-500/50'
                    }`}
                  >
                    <div className="relative aspect-square w-full overflow-hidden bg-slate-950">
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
                          <Bot className="h-10 w-10" />
                        </div>
                      )}
                      {isPicked && (
                        <div className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-cyan-400 text-slate-950 shadow">
                          <Check className="h-3.5 w-3.5" />
                        </div>
                      )}
                    </div>
                    <div className="px-2.5 py-2">
                      <div className="truncate text-xs font-semibold text-slate-100">
                        {item.name}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {filtered.length > visibleCount && (
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + 30)}
                className="w-full rounded-xl border border-slate-800 bg-slate-900 py-2 text-xs font-medium text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
              >
                Cargar más modelos ({filtered.length - visibleCount} restantes)
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
