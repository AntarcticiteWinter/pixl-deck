<script setup lang="ts">
import { computed, ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    webp?: string;
    png?: string;
    alt: string;
    eager?: boolean;
    imgClass?: string;
  }>(),
  { webp: '', png: '', eager: false, imgClass: '' },
);

type Stage = 'webp' | 'png' | 'placeholder';

const stage = ref<Stage>(props.webp ? 'webp' : props.png ? 'png' : 'placeholder');

watch(
  () => [props.webp, props.png],
  () => {
    stage.value = props.webp ? 'webp' : props.png ? 'png' : 'placeholder';
  },
);

const src = computed(() => (stage.value === 'webp' ? props.webp : stage.value === 'png' ? props.png : ''));

function onError(): void {
  // Degradation chain: imgwebp -> image -> inline SVG placeholder
  if (stage.value === 'webp') {
    stage.value = props.png ? 'png' : 'placeholder';
  } else if (stage.value === 'png') {
    stage.value = 'placeholder';
  }
}
</script>

<template>
  <img
    v-if="stage !== 'placeholder' && src"
    :key="stage"
    :src="src"
    :alt="alt"
    :loading="eager ? 'eager' : 'lazy'"
    decoding="async"
    draggable="false"
    referrerpolicy="no-referrer"
    class="image-fade-in h-full w-full object-contain"
    :class="imgClass"
    @error="onError"
  />
  <div
    v-else
    class="flex h-full w-full flex-col items-center justify-center gap-1.5 text-accent/70"
    role="img"
    :aria-label="`${alt}（占位图）`"
  >
    <svg viewBox="0 0 96 96" class="h-1/2 w-1/2 max-h-24 max-w-24" fill="none" aria-hidden="true">
      <rect x="14" y="18" width="68" height="60" rx="14" stroke="currentColor" stroke-opacity=".45" stroke-width="2.5" />
      <path d="M14 42h68" stroke="currentColor" stroke-opacity=".25" stroke-width="2" />
      <rect x="28" y="52" width="12" height="12" rx="3" fill="currentColor" fill-opacity=".55" />
      <rect x="56" y="52" width="12" height="12" rx="3" fill="currentColor" fill-opacity=".55" />
      <path d="M34 30h28" stroke="currentColor" stroke-opacity=".65" stroke-width="3" stroke-linecap="round" />
      <circle cx="48" cy="8" r="2.5" fill="currentColor" />
    </svg>
    <span class="text-[10px] tracking-[0.18em] text-zinc-600">NO IMAGE</span>
  </div>
</template>
