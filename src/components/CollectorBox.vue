<script setup lang="ts">
import { computed } from 'vue';
import type { Amiibo } from '../types';
import AmiiboImage from './AmiiboImage.vue';
import ThemePattern from './ThemePattern.vue';
import { getZhName, getZhSeries, resolveRewardTheme } from '../services/rewards';

const props = defineProps<{ amiibo: Amiibo; uid: string }>();

const zhName = computed(() => getZhName(props.amiibo));
const zhSeries = computed(() => getZhSeries(props.amiibo.amiiboSeries));
const seriesLabel = computed(() =>
  zhSeries.value === props.amiibo.amiiboSeries ? zhSeries.value : `${zhSeries.value} · ${props.amiibo.amiiboSeries}`,
);
const latinName = computed(() => props.amiibo.name.trim().toUpperCase());
const brand = computed(() => {
  const theme = resolveRewardTheme(props.amiibo);
  switch (theme) {
    case 'zelda':
      return { top: 'THE LEGEND OF', main: 'ZELDA' };
    case 'splatoon':
      return { top: 'SPLATOON', main: 'SERIES' };
    case 'acnh':
      return { top: 'ANIMAL CROSSING', main: 'NEW HORIZONS' };
    case 'mario':
      return { top: 'SUPER MARIO', main: 'BROS.' };
    default:
      return { top: 'amiibo', main: 'COLLECTION' };
  }
});
</script>

<template>
  <div class="collector-box" role="img" :aria-label="`${zhName} 虚拟收藏盒`">
    <div class="collector-backcard">
      <!-- hero artwork on the cardboard back card -->
      <div class="collector-bg-art" aria-hidden="true">
        <AmiiboImage :webp="amiibo.imgwebp" :png="amiibo.image" :alt="''" eager />
      </div>
      <div class="collector-bg-tint" aria-hidden="true" />
      <ThemePattern :uid="uid" variant="box" />

      <!-- airplane hang-tab slot -->
      <div class="collector-hang" aria-hidden="true"><span /></div>

      <!-- top-left game logo & age mark -->
      <div class="collector-header" aria-hidden="true">
        <div class="collector-game-logo">
          <span class="collector-game-top">{{ brand.top }}</span>
          <span class="collector-game-main">{{ brand.main }}</span>
        </div>
        <span class="collector-age">6+</span>
      </div>
      <div class="collector-name-block" aria-hidden="true">
        <span class="collector-name">{{ latinName }}</span>
        <span class="collector-series">{{ seriesLabel }}</span>
      </div>

      <!-- transparent blister shell with figure inside -->
      <div class="collector-blister">
        <div class="collector-blister-art">
          <AmiiboImage :webp="amiibo.imgwebp" :png="amiibo.image" :alt="zhName" eager />
        </div>
        <span class="collector-blister-glint" aria-hidden="true" />
        <span class="collector-blister-glint secondary" aria-hidden="true" />
        <span class="collector-blister-rim" aria-hidden="true" />
      </div>

      <span class="collector-key" aria-hidden="true">{{ amiibo.key }}</span>

      <!-- official-style bottom strip: red tag + colorful amiibo wordmark -->
      <div class="collector-plaque" aria-hidden="true">
        <span class="collector-redtag">PixlDeck</span>
        <div class="collector-wordmark">
          <span class="collector-dots">
            <i class="dot d1" /><i class="dot d2" /><i class="dot d3" /><i class="dot d4" /><i class="dot d5" />
          </span>
          <span class="collector-amiibo">amiibo</span>
        </div>
      </div>
    </div>
  </div>
</template>
