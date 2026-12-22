import { reactive } from 'vue';
import { getStoredKeyRetail, removeStoredKeyRetail, storeKeyRetail } from '../services/db';
import {
  fingerprintBuffer,
  validateKeyRetailBuffer,
  type KeyRetailStatus,
} from '../services/amiibo/keyGenerator';
import { settings } from './settings';

export const keyRetailState = reactive<KeyRetailStatus>({
  loaded: false,
  sourceName: '',
  byteLength: 0,
  fingerprint: '',
  persisted: false,
  loadedAt: null,
});

/** Session-memory copy only. Never logged, never uploaded. */
let memoryKey: ArrayBuffer | null = null;

export function hasKeyMaterial(): boolean {
  return memoryKey !== null;
}

export function getKeyMaterial(): ArrayBuffer | null {
  return memoryKey;
}

export async function restoreKeyRetail(): Promise<void> {
  if (!settings.keyRetailPersist) return;
  const stored = await getStoredKeyRetail();
  if (!stored) return;
  const check = validateKeyRetailBuffer(stored);
  if (!check.ok) {
    await removeStoredKeyRetail();
    return;
  }
  memoryKey = stored;
  Object.assign(keyRetailState, {
    loaded: true,
    sourceName: 'IndexedDB（已加密钥持久化）',
    byteLength: stored.byteLength,
    fingerprint: await fingerprintBuffer(stored),
    persisted: true,
    loadedAt: Date.now(),
  });
}

export async function importKeyRetailFile(file: File): Promise<{ ok: boolean; message: string }> {
  const buffer = await file.arrayBuffer();
  const check = validateKeyRetailBuffer(buffer);
  if (!check.ok) return check;
  memoryKey = buffer;
  let persisted = false;
  if (settings.keyRetailPersist) {
    try {
      await storeKeyRetail(buffer.slice(0));
      persisted = true;
    } catch (err) {
      console.warn('[key] persist failed', err);
    }
  }
  Object.assign(keyRetailState, {
    loaded: true,
    sourceName: file.name,
    byteLength: buffer.byteLength,
    fingerprint: await fingerprintBuffer(buffer),
    persisted,
    loadedAt: Date.now(),
  });
  return { ok: true, message: check.message };
}

/** Persist the already-imported key into IndexedDB after the user opts in. */
export async function persistCurrentKey(): Promise<boolean> {
  if (!memoryKey) return false;
  try {
    await storeKeyRetail(memoryKey.slice(0));
    keyRetailState.persisted = true;
    return true;
  } catch (err) {
    console.warn('[key] persist failed', err);
    return false;
  }
}

/** Remove the persisted copy from IndexedDB while keeping the in-memory copy. */
export async function unpersistCurrentKey(): Promise<void> {
  await removeStoredKeyRetail();
  keyRetailState.persisted = false;
}

export async function clearKeyRetail(): Promise<void> {
  memoryKey = null;
  await removeStoredKeyRetail();
  Object.assign(keyRetailState, {
    loaded: false,
    sourceName: '',
    byteLength: 0,
    fingerprint: '',
    persisted: false,
    loadedAt: null,
  });
}
