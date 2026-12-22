<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Box, Minus, PersonStanding, Plus, RotateCcw, X } from 'lucide-vue-next';
import type { Amiibo } from '../types';
import AmiiboImage from './AmiiboImage.vue';
import CollectorBox from './CollectorBox.vue';
import { getZhName } from '../services/rewards';

const props = defineProps<{
  open: boolean;
  amiibo: Amiibo | null;
  view: 'figure' | 'box';
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'update:view', view: 'figure' | 'box'): void;
}>();

const MIN_SCALE = 1;
const MAX_SCALE = 2.5;

const scale = ref(1);
const tx = ref(0);
const ty = ref(0);
const dragging = ref(false);
let pointerId: number | null = null;
let startX = 0;
let startY = 0;
let startTx = 0;
let startTy = 0;
let prevOverflow = '';

const zhName = computed(() => (props.amiibo ? getZhName(props.amiibo) : ''));
const scaleLabel = computed(() => `${scale.value.toFixed(1)}x`);

function clampScale(value: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(value * 100) / 100));
}

function reset(): void {
  scale.value = 1;
  tx.value = 0;
  ty.value = 0;
  dragging.value = false;
  pointerId = null;
}

function setScale(next: number): void {
  scale.value = clampScale(next);
  if (scale.value <= 1) {
    tx.value = 0;
    ty.value = 0;
  }
}

function zoomBy(delta: number): void {
  setScale(scale.value + delta);
}

function onWheel(event: WheelEvent): void {
  if (!props.open) return;
  event.preventDefault();
  zoomBy(event.deltaY < 0 ? 0.15 : -0.15);
}

function onPointerDown(event: PointerEvent): void {
  if (scale.value <= 1) return;
  if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;
  dragging.value = true;
  pointerId = event.pointerId;
  startX = event.clientX;
  startY = event.clientY;
  startTx = tx.value;
  startTy = ty.value;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging.value || event.pointerId !== pointerId) return;
  tx.value = startTx + (event.clientX - startX);
  ty.value = startTy + (event.clientY - startY);
}

function onPointerUp(event: PointerEvent): void {
  if (event.pointerId !== pointerId) return;
  dragging.value = false;
  pointerId = null;
}

function setView(view: 'figure' | 'box'): void {
  if (props.view === view) return;
  emit('update:view', view);
  reset();
}

function close(): void {
  if (!props.open) return;
  emit('close');
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open) {
    event.stopPropagation();
    close();
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      reset();
    } else if (document.body.style.overflow === 'hidden') {
      document.body.style.overflow = prevOverflow;
    }
  },
);

// Reset zoom when switching card while open.
watch(
  () => props.amiibo?.key,
  () => reset(),
);

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (props.open && document.body.style.overflow === 'hidden') document.body.style.overflow = prevOverflow;
});
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="open && amiibo"
        class="lightbox-root fixed inset-0 z-[90] flex items-center justify-center"
        role="dialog"
        aria-modal="true"
        aria-label="大图预览"
      >
        <div class="absolute inset-0 bg-black/85 backdrop-blur-md" aria-hidden="true" />

        <!-- Close button pinned to top-right of viewport -->
        <button type="button" class="lightbox-close fixed right-4 top-4 z-20 sm:right-6 sm:top-6" aria-label="关闭大图预览" title="关闭 (Esc)" @click="close">
          <X :size="22" />
        </button>

        <!-- Full-viewport centered canvas: blank area click closes; wheel zooms; drag pans when zoomed -->
        <div
          class="lightbox-canvas relative z-[1] flex h-full w-full items-center justify-center overflow-hidden p-4 sm:p-10"
          :style="{ touchAction: 'none', cursor: scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'default' }"
          @mousedown.self="close"
          @wheel.prevent="onWheel"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        >
          <div
            class="lightbox-content"
            :class="{ 'is-dragging': dragging }"
            :style="{ transform: `translate3d(${tx}px, ${ty}px, 0) scale(${scale})` }"
            @mousedown.stop
          >
            <div v-if="view === 'figure'" class="lightbox-figure">
              <div class="lightbox-glow" aria-hidden="true" />
              <AmiiboImage :webp="amiibo.imgwebp" :png="amiibo.image" :alt="zhName" eager class="lightbox-art" />
            </div>
            <div v-else class="lightbox-box">
              <div class="lightbox-glow" aria-hidden="true" />
              <CollectorBox :amiibo="amiibo" uid="lightbox" />
            </div>
          </div>
        </div>

        <!-- Floating control bar -->
        <div class="lightbox-bar fixed bottom-4 left-1/2 z-20 -translate-x-1/2 sm:bottom-6" @mousedown.stop>
          <div class="lightbox-seg" role="group" aria-label="预览视图">
            <button
              type="button"
              class="lightbox-btn"
              :class="{ 'is-active': view === 'figure' }"
              :aria-pressed="view === 'figure'"
              aria-label="手办立绘"
              title="手办立绘"
              @click="setView('figure')"
            >
              <PersonStanding :size="15" />
              <span>手办立绘</span>
            </button>
            <button
              type="button"
              class="lightbox-btn"
              :class="{ 'is-active': view === 'box' }"
              :aria-pressed="view === 'box'"
              aria-label="收藏盒"
              title="虚拟收藏盒"
              @click="setView('box')"
            >
              <Box :size="15" />
              <span>收藏盒</span>
            </button>
          </div>
          <span class="lightbox-sep" aria-hidden="true" />
          <div class="lightbox-zoom" role="group" aria-label="缩放">
            <button type="button" class="lightbox-iconbtn" aria-label="缩小" title="缩小" :disabled="scale <= MIN_SCALE" @click="zoomBy(-0.25)">
              <Minus :size="16" />
            </button>
            <span class="lightbox-zoom-label font-mono" aria-live="polite">{{ scaleLabel }}</span>
            <button type="button" class="lightbox-iconbtn" aria-label="放大" title="放大" :disabled="scale >= MAX_SCALE" @click="zoomBy(0.25)">
              <Plus :size="16" />
            </button>
          </div>
          <span class="lightbox-sep" aria-hidden="true" />
          <button type="button" class="lightbox-btn" aria-label="复位缩放与位置" title="复位（1.0x）" @click="reset">
            <RotateCcw :size="14" />
            <span>复位</span>
          </button>
        </div>

        <p class="lightbox-hint pointer-events-none fixed left-1/2 top-4 z-10 hidden -translate-x-1/2 text-[11px] sm:block">
          {{ zhName }} · 滚轮缩放 · 放大后可拖拽平移 · Esc 关闭
        </p>
      </div>
    </Transition>
  </Teleport>
</template>
