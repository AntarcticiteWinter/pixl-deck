<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    count: number;
    max?: number;
    /** 0-based index of the diamond that should play the lit-up burst animation. */
    pulseIndex?: number | null;
    /** Increment to replay the burst animation. */
    pulseToken?: number;
  }>(),
  { max: 12, pulseIndex: null, pulseToken: 0 },
);

const cells = computed(() =>
  Array.from({ length: props.max }, (_, index) => ({
    index,
    filled: index < props.count,
    hot: index === props.count - 1 && props.count > 0,
  })),
);
</script>

<template>
  <!-- Double-layer glowing diamonds drawn as inline SVG (no Unicode diamond glyphs). -->
  <div class="flex flex-wrap items-center gap-1.5" role="img" :aria-label="`累计有效刷卡 ${count} 次`">
    <svg
      v-for="cell in cells"
      :key="cell.index"
      viewBox="0 0 24 24"
      class="h-5 w-5 shrink-0 overflow-visible sm:h-[22px] sm:w-[22px]"
      :class="cell.filled ? 'diamond-on' : 'diamond-off'"
      aria-hidden="true"
    >
      <path class="diamond-outer" d="M12 1.6 22.4 12 12 22.4 1.6 12Z" />
      <path class="diamond-inner" :class="{ 'diamond-pulse': cell.hot }" d="M12 6.4 17.6 12 12 17.6 6.4 12Z" />
      <circle
        v-if="cell.filled && pulseIndex === cell.index && pulseToken > 0"
        :key="pulseToken"
        class="diamond-burst-ring"
        cx="12"
        cy="12"
        r="8.5"
      />
    </svg>
    <span v-if="count > max" class="ml-1 font-mono text-xs font-semibold text-accent">+{{ count - max }}</span>
  </div>
</template>
