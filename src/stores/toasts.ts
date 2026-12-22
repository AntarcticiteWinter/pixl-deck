import { reactive } from 'vue';

export type ToastKind = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
  createdAt: number;
}

export const toasts = reactive<ToastItem[]>([]);
let nextId = 1;

export function dismissToast(id: number): void {
  const index = toasts.findIndex((t) => t.id === id);
  if (index >= 0) toasts.splice(index, 1);
}

export function pushToast(kind: ToastKind, title: string, detail?: string, timeoutMs?: number): number {
  const id = nextId++;
  toasts.push({ id, kind, title, ...(detail ? { detail } : {}), createdAt: Date.now() });
  if (toasts.length > 5) toasts.shift();
  const ttl = timeoutMs ?? (kind === 'error' || kind === 'warning' ? 7500 : 4200);
  window.setTimeout(() => dismissToast(id), ttl);
  return id;
}
