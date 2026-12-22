import { reactive } from 'vue';

export type ToastKind = 'info' | 'success' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
  createdAt: number;
  action?: ToastAction;
}

export const toasts = reactive<ToastItem[]>([]);
let nextId = 1;

export function dismissToast(id: number): void {
  const index = toasts.findIndex((t) => t.id === id);
  if (index >= 0) toasts.splice(index, 1);
}

/**
 * Push a toast. `timeoutMs === 0` keeps it until dismissed / action clicked (used for PWA update).
 */
export function pushToast(
  kind: ToastKind,
  title: string,
  detail?: string,
  timeoutMs?: number,
  action?: ToastAction,
): number {
  const id = nextId++;
  toasts.push({ id, kind, title, ...(detail ? { detail } : {}), createdAt: Date.now(), ...(action ? { action } : {}) });
  if (toasts.length > 5) toasts.shift();
  const ttl = timeoutMs ?? (kind === 'error' || kind === 'warning' ? 7500 : 4200);
  if (ttl > 0) window.setTimeout(() => dismissToast(id), ttl);
  return id;
}
