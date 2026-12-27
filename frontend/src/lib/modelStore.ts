/**
 * Hybrid IndexedDB + Cloud (Cloudflare D1 chunked) store for 3D avatar files (.glb / .vrm).
 * - Local IndexedDB provides instant 0 ms loading on the same device.
 * - Cloud D1 chunked sync ensures any uploaded .vrm/.glb automatically loads
 *   when signing in from another PC or phone ($0 free tier).
 */

import { getApiBaseUrl } from './api';

const DB_NAME = 'avatar_3d_models_v1';
const STORE_NAME = 'models';
const CHUNK_BYTES = 384 * 1024; // 384 KB binary -> ~512 KB base64 (well under D1 1 MB limit)

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB error'));
  });
}

async function saveLocalModel(avatarId: string, data: ArrayBuffer): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(data, avatarId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save 3D model locally'));
  });
}

async function loadLocalModel(avatarId: string): Promise<ArrayBuffer | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(avatarId);
    req.onsuccess = () => resolve((req.result as ArrayBuffer | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Failed to load 3D model locally'));
  });
}

async function deleteLocalModel(avatarId: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(avatarId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete 3D model locally'));
  });
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

async function uploadCloudModel(avatarId: string, data: ArrayBuffer): Promise<void> {
  const base = getApiBaseUrl();
  const id = encodeURIComponent(avatarId);

  // Clear any old chunks first
  await fetch(`${base}/api/avatars/${id}/model`, {
    method: 'DELETE',
    credentials: 'include',
  }).catch(() => {});

  const bytes = new Uint8Array(data);
  const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));

  // Upload in small parallel batches of 3 for speed without overloading D1
  for (let i = 0; i < totalChunks; i += 3) {
    const batch: Promise<void>[] = [];
    for (let j = i; j < Math.min(i + 3, totalChunks); j++) {
      const slice = bytes.subarray(j * CHUNK_BYTES, Math.min((j + 1) * CHUNK_BYTES, bytes.length));
      const dataB64 = uint8ToBase64(slice);
      batch.push(
        fetch(`${base}/api/avatars/${id}/model/chunk`, {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chunk_index: j,
            total_chunks: totalChunks,
            data_b64: dataB64,
          }),
        }).then((res) => {
          if (!res.ok) throw new Error(`Error al subir parte ${j + 1}/${totalChunks}`);
        }),
      );
    }
    await Promise.all(batch);
  }
}

async function downloadCloudModel(avatarId: string): Promise<ArrayBuffer | null> {
  const base = getApiBaseUrl();
  const res = await fetch(`${base}/api/avatars/${encodeURIComponent(avatarId)}/model`, {
    credentials: 'include',
  });
  if (!res.ok) return null;
  return res.arrayBuffer();
}

export async function saveModelFile(avatarId: string, data: ArrayBuffer): Promise<void> {
  await saveLocalModel(avatarId, data);
  // Sync to cloud D1 so other devices automatically load this VRM/GLB
  await uploadCloudModel(avatarId, data);
}

export async function loadModelFile(avatarId: string): Promise<ArrayBuffer | null> {
  const local = await loadLocalModel(avatarId).catch(() => null);
  if (local && local.byteLength > 0) return local;

  const remote = await downloadCloudModel(avatarId).catch(() => null);
  if (remote && remote.byteLength > 0) {
    await saveLocalModel(avatarId, remote).catch(() => {});
    return remote;
  }
  return null;
}

export async function deleteModelFile(avatarId: string): Promise<void> {
  await deleteLocalModel(avatarId).catch(() => {});
  const base = getApiBaseUrl();
  await fetch(`${base}/api/avatars/${encodeURIComponent(avatarId)}/model`, {
    method: 'DELETE',
    credentials: 'include',
  }).catch(() => {});
}
