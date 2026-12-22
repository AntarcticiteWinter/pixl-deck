<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue';
import { X } from 'lucide-vue-next';

const props = withDefaults(
  defineProps<{
    open: boolean;
    title?: string;
    subtitle?: string;
    maxWidth?: string;
    closable?: boolean;
  }>(),
  { title: '', subtitle: '', maxWidth: 'max-w-lg', closable: true },
);

const emit = defineEmits<{ (e: 'close'): void }>();

function requestClose(): void {
  if (props.closable) emit('close');
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open) requestClose();
}

watch(
  () => props.open,
  (open) => {
    document.body.style.overflow = open ? 'hidden' : '';
  },
  { immediate: true },
);

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (props.open) document.body.style.overflow = '';
});
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
        @mousedown.self="requestClose"
      >
        <div class="modal-card" :class="maxWidth" role="dialog" aria-modal="true" :aria-label="title">
          <header class="flex items-start justify-between gap-3 border-b border-white/[0.06] px-5 py-4 sm:px-6">
            <div class="min-w-0">
              <h3 class="truncate text-base font-semibold text-white">
                <slot name="title">{{ title }}</slot>
              </h3>
              <p v-if="subtitle" class="mt-1 truncate text-xs text-zinc-500">{{ subtitle }}</p>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <slot name="header-extra" />
              <button
                v-if="closable"
                type="button"
                class="icon-btn h-8 w-8"
                aria-label="关闭弹窗"
                @click="requestClose"
              >
                <X :size="16" />
              </button>
            </div>
          </header>
          <div class="modal-scroll">
            <slot />
          </div>
          <footer v-if="$slots.footer" class="border-t border-white/[0.06] bg-black/25 px-5 py-3.5 sm:px-6">
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
