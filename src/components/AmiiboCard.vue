<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, HardDrive, ShieldCheck, Star } from 'lucide-vue-next';
import type { Amiibo } from '../types';
import AmiiboImage from './AmiiboImage.vue';
import { getZhName, getZhSeries } from '../services/rewards';

const props = defineProps<{
  amiibo: Amiibo;
  selected: boolean;
  bound: boolean;
  /** Card exists on the device outside /Fixed (e.g. /amiibo/data built-in database or /amiibolink). */
  owned: boolean;
  favorite: boolean;
  count: number;
  batchMode: boolean;
  checked: boolean;
}>();

const emit = defineEmits<{
  (e: 'select', amiibo: Amiibo): void;
  (e: 'toggle-favorite', amiibo: Amiibo): void;
  (e: 'toggle-check', amiibo: Amiibo): void;
}>();

const cardEl = ref<HTMLElement | null>(null);

const zhName = computed(() => getZhName(props.amiibo));
const isOwned = computed(() => props.bound || props.owned);
const zhSeries = computed(() => getZhSeries(props.amiibo.amiiboSeries));
const showSubName = computed(() => {
  const zh = zhName.value.trim().toLowerCase();
  const en = props.amiibo.name.trim().toLowerCase();
  return Boolean(en) && en !== zh;
});

function onCardClick(): void {
  if (props.batchMode) {
    if (!isOwned.value) emit('toggle-check', props.amiibo);
    return;
  }
  emit('select', props.amiibo);
}

function canTilt(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return (
    window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function onPointerMove(event: PointerEvent): void {
  const el = cardEl.value;
  if (!el || event.pointerType === 'touch' || !canTilt()) return;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  const rx = (0.5 - y) * 8; // ±4deg
  const ry = (x - 0.5) * 8; // ±4deg
  el.classList.add('is-tilting');
  el.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
  el.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
  el.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(-3px)`;
}

function onPointerLeave(): void {
  const el = cardEl.value;
  if (!el) return;
  el.classList.remove('is-tilting');
  el.style.transform = '';
}
</script>

<template>
  <div
    ref="cardEl"
    class="amiibo-card group relative"
    :class="{
      'is-bound-dim': batchMode && isOwned,
      'is-bound': batchMode && isOwned,
      'is-selected': !batchMode && selected,
      'is-checked': batchMode && checked,
    }"
    @pointermove="onPointerMove"
    @pointerleave="onPointerLeave"
  >
    <button
      type="button"
      class="amiibo-card-btn focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      :aria-pressed="batchMode ? checked : selected"
      :disabled="batchMode && isOwned"
      :aria-label="
        batchMode
          ? `${zhName}（${amiibo.name}）${isOwned ? '设备已有，写入时自动跳过' : checked ? '已选择' : '未选择'}`
          : `${zhName}（${amiibo.name}）`
      "
      :title="batchMode && isOwned ? '设备上已有该卡，写入时自动跳过' : undefined"
      @click="onCardClick"
    >
      <div class="card-art-zone">
        <div class="card-spotlight" aria-hidden="true" />
        <div class="card-contact-shadow" aria-hidden="true" />
        <div class="card-art-holder">
          <AmiiboImage :webp="amiibo.imgwebp" :png="amiibo.image" :alt="zhName" />
        </div>

        <!-- Batch selection indicator -->
        <template v-if="batchMode">
          <span v-if="bound" class="card-badge absolute left-2 top-2 z-[5]">
            <ShieldCheck :size="10" />
            已存在 · 跳过
          </span>
          <span v-else-if="owned" class="card-badge absolute left-2 top-2 z-[5]">
            <HardDrive :size="10" />
            设备已有 · 跳过
          </span>
          <span v-else class="card-checkbox absolute left-2 top-2 z-[5]" :class="{ 'is-checked': checked }" aria-hidden="true">
            <Check :size="15" :stroke-width="3.2" />
          </span>
          <span v-if="amiibo.variant" class="card-badge absolute bottom-2 right-2 z-[5] font-mono" title="Amiibo V3（含 variant）">V3</span>
        </template>
        <template v-else>
          <span v-if="bound" class="card-badge card-badge-accent absolute left-2 top-2 z-[5]" title="已绑定为固定卡">
            <ShieldCheck :size="10" />
            固定
          </span>
          <span
            v-else-if="owned"
            class="card-badge absolute left-2 top-2 z-[5] border border-sky-400/30 bg-slate-950/75 text-sky-200"
            title="设备上已有该卡（内置数据库 / AmiiboLink 等目录，不占用 Fixed 固定卡）"
          >
            <HardDrive :size="10" />
            设备
          </span>
          <span
            v-if="count > 0"
            class="card-badge absolute bottom-2 left-2 z-[5] font-mono"
            title="累计有效刷卡次数"
          >
            ×{{ count }}
          </span>
          <span
            v-if="amiibo.variant"
            class="card-badge absolute bottom-2 right-2 z-[5] font-mono"
            title="Amiibo V3（含 variant）"
          >
            V3
          </span>
        </template>
      </div>

      <div class="card-footer">
        <p class="card-title truncate">{{ zhName }}</p>
        <p v-if="showSubName" class="card-subtitle mt-0.5 truncate">{{ amiibo.name }}</p>
        <div class="mt-1.5 flex items-center justify-between gap-1.5">
          <span class="card-meta truncate">{{ zhSeries }}</span>
          <span class="card-meta shrink-0 text-[9px] uppercase tracking-wider opacity-80">{{ amiibo.type }}</span>
        </div>
      </div>
    </button>

    <button
      v-if="!batchMode"
      type="button"
      class="card-fav-btn focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      :class="{ 'is-fav': favorite }"
      :aria-label="favorite ? `取消收藏 ${zhName}` : `收藏 ${zhName}`"
      :title="favorite ? '取消收藏' : '收藏'"
      @click.stop="emit('toggle-favorite', amiibo)"
    >
      <Star :size="14" :fill="favorite ? 'currentColor' : 'none'" />
    </button>
  </div>
</template>
