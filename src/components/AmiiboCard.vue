<script setup lang="ts">
import { computed } from 'vue';
import { ShieldCheck, Star } from 'lucide-vue-next';
import type { Amiibo } from '../types';
import AmiiboImage from './AmiiboImage.vue';
import { getZhName, getZhSeries } from '../services/rewards';

const props = defineProps<{
  amiibo: Amiibo;
  selected: boolean;
  bound: boolean;
  favorite: boolean;
  count: number;
}>();

const emit = defineEmits<{
  (e: 'select', amiibo: Amiibo): void;
  (e: 'toggle-favorite', amiibo: Amiibo): void;
}>();

const zhName = computed(() => getZhName(props.amiibo));
const zhSeries = computed(() => getZhSeries(props.amiibo.amiiboSeries));
</script>

<template>
  <div class="group relative">
    <button
      type="button"
      class="block w-full overflow-hidden rounded-2xl border text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      :class="
        selected
          ? '-translate-y-0.5 border-accent/70 bg-accent/[0.07] shadow-accent'
          : 'border-white/[0.06] bg-[#0c0c13]/80 hover:-translate-y-0.5 hover:border-accent/35 hover:bg-[#101019] hover:shadow-[0_10px_30px_rgba(0,0,0,0.45)]'
      "
      :aria-pressed="selected"
      :aria-label="`${zhName}（${amiibo.name}）`"
      @click="emit('select', amiibo)"
    >
      <div class="relative aspect-square w-full overflow-hidden">
        <div class="card-glow pointer-events-none absolute inset-0 opacity-50 transition duration-300 group-hover:opacity-100" />
        <div class="absolute inset-0 p-3 sm:p-3.5">
          <AmiiboImage :webp="amiibo.imgwebp" :png="amiibo.image" :alt="zhName" />
        </div>

        <span
          v-if="bound"
          class="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full border border-accent/35 bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-accent backdrop-blur"
          title="已绑定为固定卡"
        >
          <ShieldCheck :size="10" />
          固定
        </span>

        <span
          v-if="count > 0"
          class="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full border border-accent-2/25 bg-black/65 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-2 backdrop-blur"
          title="累计有效刷卡次数"
        >
          ×{{ count }}
        </span>

        <span
          v-if="amiibo.variant"
          class="absolute bottom-2 right-2 rounded-full border border-white/10 bg-black/65 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300 backdrop-blur"
          title="Amiibo V3（含 variant）"
        >
          V3
        </span>
      </div>

      <div class="border-t border-white/[0.05] px-2.5 py-2">
        <p class="truncate text-[13px] font-semibold leading-snug text-zinc-100">{{ zhName }}</p>
        <p class="mt-0.5 truncate text-[10px] leading-snug text-zinc-500">{{ amiibo.name }}</p>
        <div class="mt-1.5 flex items-center justify-between gap-1.5">
          <span class="truncate text-[10px] text-zinc-500">{{ zhSeries }}</span>
          <span class="shrink-0 text-[9px] uppercase tracking-wider text-zinc-600">{{ amiibo.type }}</span>
        </div>
      </div>
    </button>

    <button
      type="button"
      class="absolute right-2 top-2 z-10 inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.09] bg-black/55 backdrop-blur transition hover:border-accent-2/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      :class="favorite ? 'text-accent-2' : 'text-zinc-400 hover:text-accent-2'"
      :aria-label="favorite ? `取消收藏 ${zhName}` : `收藏 ${zhName}`"
      :title="favorite ? '取消收藏' : '收藏'"
      @click.stop="emit('toggle-favorite', amiibo)"
    >
      <Star :size="14" :fill="favorite ? 'currentColor' : 'none'" />
    </button>
  </div>
</template>
