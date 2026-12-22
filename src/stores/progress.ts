import { reactive } from 'vue';
import type { BindingRecord, ProgressRecord } from '../types';
import { getAllBindings, getAllProgress, putProgress, putBinding, deleteBinding, replaceBindings } from '../services/db';

export const progressState = reactive({
  loaded: false,
  bindings: {} as Record<string, BindingRecord>,
  progress: {} as Record<string, ProgressRecord>,
});

export function localDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function freshProgress(key: string): ProgressRecord {
  return {
    key,
    count: 0,
    favorite: false,
    dailyDate: localDateString(),
    dailyCount: 0,
    lastScanAt: null,
  };
}

export function getProgress(key: string): ProgressRecord {
  return progressState.progress[key] ?? freshProgress(key);
}

export async function loadProgressStore(): Promise<void> {
  try {
    const [bindings, progress] = await Promise.all([getAllBindings(), getAllProgress()]);
    const bMap: Record<string, BindingRecord> = {};
    for (const b of bindings) bMap[b.key] = b;
    const pMap: Record<string, ProgressRecord> = {};
    for (const p of progress) pMap[p.key] = p;
    progressState.bindings = bMap;
    progressState.progress = pMap;
  } catch (err) {
    console.warn('[progress] load failed', err);
  } finally {
    progressState.loaded = true;
  }
}

/* ----------------------------- bindings ----------------------------- */

export async function addBindingRecord(record: BindingRecord): Promise<void> {
  progressState.bindings[record.key] = record;
  await putBinding(record);
}

export async function removeBindingRecord(key: string): Promise<void> {
  delete progressState.bindings[key];
  await deleteBinding(key);
}

export async function syncBindingRecords(records: BindingRecord[]): Promise<void> {
  const map: Record<string, BindingRecord> = {};
  for (const record of records) map[record.key] = record;
  progressState.bindings = map;
  await replaceBindings(records);
}

/* ----------------------------- progress ----------------------------- */

async function persistProgress(record: ProgressRecord): Promise<void> {
  progressState.progress[record.key] = record;
  await putProgress(record);
}

export async function incrementCount(key: string): Promise<ProgressRecord> {
  const today = localDateString();
  const current = getProgress(key);
  const next: ProgressRecord = {
    ...current,
    count: current.count + 1,
    dailyDate: today,
    dailyCount: (current.dailyDate === today ? current.dailyCount : 0) + 1,
    lastScanAt: Date.now(),
  };
  await persistProgress(next);
  return next;
}

export async function decrementCount(key: string): Promise<ProgressRecord> {
  const today = localDateString();
  const current = getProgress(key);
  const next: ProgressRecord = {
    ...current,
    count: Math.max(0, current.count - 1),
    dailyCount: current.dailyDate === today ? Math.max(0, current.dailyCount - 1) : 0,
  };
  await persistProgress(next);
  return next;
}

export async function resetCount(key: string): Promise<ProgressRecord> {
  const current = getProgress(key);
  const next: ProgressRecord = {
    ...current,
    count: 0,
    dailyDate: localDateString(),
    dailyCount: 0,
    lastScanAt: null,
  };
  await persistProgress(next);
  return next;
}

export async function toggleFavorite(key: string): Promise<ProgressRecord> {
  const current = getProgress(key);
  const next: ProgressRecord = { ...current, favorite: !current.favorite };
  await persistProgress(next);
  return next;
}
