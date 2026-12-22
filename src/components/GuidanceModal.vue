<script setup lang="ts">
import { ref } from 'vue';
import { Check, Copy } from 'lucide-vue-next';
import BaseModal from './BaseModal.vue';
import { pushToast } from '../stores/toasts';

const props = withDefaults(
  defineProps<{
    open: boolean;
    tone?: 'info' | 'warn' | 'success';
    title: string;
    subtitle?: string;
    path?: string;
    steps: string[];
  }>(),
  { tone: 'info', subtitle: '', path: '' },
);

const emit = defineEmits<{ (e: 'close'): void }>();

const copied = ref(false);

async function copyPath(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.path);
    copied.value = true;
    window.setTimeout(() => (copied.value = false), 1600);
  } catch {
    pushToast('warning', '复制失败', '请手动选择路径文本复制。');
  }
}

const TONE_CLASS: Record<'info' | 'warn' | 'success', string> = {
  info: 'border-accent/25 bg-accent/[0.06] text-accent',
  warn: 'border-amber-400/25 bg-amber-400/[0.06] text-amber-300',
  success: 'border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-300',
};
</script>

<template>
  <BaseModal :open="open" :title="title" :subtitle="subtitle" max-width="max-w-lg" @close="emit('close')">
    <div class="space-y-4">
      <div v-if="path" class="rounded-xl border p-3" :class="TONE_CLASS[tone]">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[10px] uppercase tracking-[0.18em] opacity-80">设备路径</span>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] transition hover:bg-white/10"
            @click="copyPath"
          >
            <Check v-if="copied" :size="11" />
            <Copy v-else :size="11" />
            {{ copied ? '已复制' : '复制路径' }}
          </button>
        </div>
        <p class="mt-1 break-all font-mono text-xs text-zinc-100">{{ path }}</p>
      </div>

      <ol class="space-y-2.5">
        <li v-for="(step, index) in steps" :key="index" class="flex gap-2.5 text-xs leading-relaxed text-zinc-300">
          <span
            class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/10 font-mono text-[10px] font-semibold text-accent"
          >
            {{ index + 1 }}
          </span>
          <span>{{ step }}</span>
        </li>
      </ol>
    </div>

    <template #footer>
      <div class="flex justify-end">
        <button type="button" class="btn-primary text-xs sm:text-sm" @click="emit('close')">知道了</button>
      </div>
    </template>
  </BaseModal>
</template>
