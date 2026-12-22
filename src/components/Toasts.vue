<script setup lang="ts">
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-vue-next';
import { dismissToast, toasts, type ToastKind } from '../stores/toasts';

const icons: Record<ToastKind, typeof Info> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
};

const toneClass: Record<ToastKind, string> = {
  info: 'border-accent/30 text-accent',
  success: 'border-emerald-400/30 text-emerald-300',
  warning: 'border-amber-400/35 text-amber-300',
  error: 'border-rose-400/35 text-rose-300',
};
</script>

<template>
  <Teleport to="body">
    <div class="pointer-events-none fixed bottom-4 right-3 z-[70] flex w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-2 sm:right-5" aria-live="polite">
      <TransitionGroup name="toast">
        <div
          v-for="toast in toasts"
          :key="toast.id"
          class="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#0d0d15]/95 px-3.5 py-3 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur-xl"
          role="status"
        >
          <component :is="icons[toast.kind]" :size="17" class="mt-0.5 shrink-0" :class="toneClass[toast.kind]" />
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium leading-snug text-zinc-100">{{ toast.title }}</p>
            <p v-if="toast.detail" class="mt-0.5 whitespace-pre-line break-words text-xs leading-relaxed text-zinc-400">{{ toast.detail }}</p>
          </div>
          <div v-if="toast.action" class="mt-1.5">
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded-lg border border-accent/35 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/20"
              @click="toast.action.run(); dismissToast(toast.id)"
            >
              {{ toast.action.label }}
            </button>
          </div>
          <button type="button" class="-mr-1 -mt-1 rounded-lg p-1 text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200" aria-label="关闭提示" @click="dismissToast(toast.id)">
            <X :size="14" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>
