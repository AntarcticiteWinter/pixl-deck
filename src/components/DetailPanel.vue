<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Download,
  HardDrive,
  Info,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Upload,
  X,
  Zap,
  ZoomIn,
} from 'lucide-vue-next';
import type { Amiibo, RewardDrop } from '../types';
import AmiiboImage from './AmiiboImage.vue';
import DiamondCounter from './DiamondCounter.vue';
import KeyImportPanel from './KeyImportPanel.vue';
import CollectorBox from './CollectorBox.vue';
import ThemePattern from './ThemePattern.vue';
import ImageLightbox from './ImageLightbox.vue';
import { keyRetailState } from '../stores/keyRetail';
import { directState } from '../stores/direct';
import {
  getCardRewardSet,
  getDailyLimit,
  getDailyNote,
  getRewardSet,
  getThemeConfig,
  getUnlockTypeLabel,
  getZhName,
  getZhSeries,
  containsCjk,
  hasCompleteRates,
  resolveRewardTheme,
  sumRates,
} from '../services/rewards';
import {
  decrementCount,
  incrementCount,
  localDateString,
  progressState,
  resetCount,
  toggleFavorite,
} from '../stores/progress';
import { deviceState, downloadFixedCard, fixedPathHint, tempPathHint } from '../stores/device';
import { isFirmwareBelow } from '../services/ble/library';
import { formatDateTime, formatPercent, formatRelease } from '../utils/format';
import { pushToast } from '../stores/toasts';

const props = withDefaults(defineProps<{ amiibo: Amiibo | null; mobile?: boolean }>(), { mobile: false });

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'bind-fixed', amiibo: Amiibo): void;
  (e: 'use-fixed', amiibo: Amiibo): void;
  (e: 'write-temp', amiibo: Amiibo): void;
  (e: 'generate-fixed', amiibo: Amiibo): void;
  (e: 'generate-temp', amiibo: Amiibo): void;
  (e: 'direct-push', amiibo: Amiibo): void;
}>();

const keyLoaded = computed(() => keyRetailState.loaded);

const copied = ref(false);
const viewMode = ref<'figure' | 'box'>('box');
const lightboxOpen = ref(false);
const stageEl = ref<HTMLElement | null>(null);
const stageTilting = ref(false);
const pulseIndex = ref<number | null>(null);
const pulseToken = ref(0);

watch(
  () => props.amiibo?.key,
  () => {
    viewMode.value = 'box';
    lightboxOpen.value = false;
    pulseIndex.value = null;
    stageTilting.value = false;
  },
);

const zhName = computed(() => (props.amiibo ? getZhName(props.amiibo) : ''));
const showSubName = computed(() => {
  const card = props.amiibo;
  if (!card) return false;
  const zh = zhName.value.trim().toLowerCase();
  const en = card.name.trim().toLowerCase();
  return Boolean(en) && en !== zh;
});
const showMissingZh = computed(() => !containsCjk(zhName.value));
const zhSeries = computed(() => (props.amiibo ? getZhSeries(props.amiibo.amiiboSeries) : ''));
const seriesLabel = computed(() => {
  const card = props.amiibo;
  if (!card) return '';
  return zhSeries.value === card.amiiboSeries ? zhSeries.value : `${zhSeries.value} · ${card.amiiboSeries}`;
});
const release = computed(() => (props.amiibo ? formatRelease(props.amiibo.release) : null));

const rewardTheme = computed(() => (props.amiibo ? resolveRewardTheme(props.amiibo) : 'generic'));
const rewardSet = computed(() => (props.amiibo ? getCardRewardSet(props.amiibo) : getRewardSet('generic')));
const themeConfig = computed(() => getThemeConfig(rewardTheme.value));
const themeTagLabel = computed(() => themeConfig.value?.label ?? '其他系列');
const ratesComplete = computed(() => hasCompleteRates(rewardSet.value.drops));
const ratesTotal = computed(() => sumRates(rewardSet.value.drops));
const rewardVerified = computed(() => rewardSet.value.verified === true);
const unlockLabel = computed(() => getUnlockTypeLabel(rewardSet.value.unlockType));

const binding = computed(() => (props.amiibo ? progressState.bindings[props.amiibo.key] ?? null : null));
const deviceCard = computed(() => (props.amiibo ? deviceState.deviceCards[props.amiibo.key] ?? null : null));
const directConnected = computed(() => directState.status === 'connected');
const progress = computed(() => (props.amiibo ? progressState.progress[props.amiibo.key] ?? null : null));
const count = computed(() => progress.value?.count ?? 0);
const favorite = computed(() => progress.value?.favorite ?? false);

const today = computed(() => localDateString());
const dailyCount = computed(() => {
  const p = progress.value;
  if (!p) return 0;
  return p.dailyDate === today.value ? p.dailyCount : 0;
});
const dailyLimit = computed(() => getDailyLimit(rewardTheme.value));
const dailyReached = computed(() => dailyLimit.value !== null && dailyCount.value >= dailyLimit.value);
const dailyNote = computed(() => getDailyNote(rewardTheme.value));

const milestones = computed(() => rewardSet.value.milestones);
const nextMilestone = computed(() => milestones.value.find((m) => m.count > count.value) ?? null);
const diamondMax = computed(() => {
  const next = nextMilestone.value;
  const last = milestones.value[milestones.value.length - 1];
  const target = next ? next.count : last?.count ?? 5;
  return Math.min(12, Math.max(5, target));
});

const isConnected = computed(() => deviceState.status === 'connected');
const isTemp = computed(() => deviceState.mode === 'temp');
const fixedPath = computed(() => (props.amiibo ? fixedPathHint(props.amiibo.key) : ''));
const tempPath = computed(() => tempPathHint());
const currentPath = computed(() => (isTemp.value ? tempPath.value : fixedPath.value));

const variantBlocked = computed(() => {
  const card = props.amiibo;
  if (!card?.variant) return false;
  const version = deviceState.info?.version;
  return Boolean(version) && isFirmwareBelow(version, '2.16.0');
});

const tempLast = computed(() => {
  const r = deviceState.lastTempResult;
  if (!r || !props.amiibo) return null;
  return r.cardKey === props.amiibo.key ? r : null;
});

const RARITY_META: Record<RewardDrop['rarity'], { label: string; bar: string; chip: string }> = {
  common: { label: '普通', bar: 'from-sky-400/70 to-cyan-300/85', chip: 'border-sky-400/25 bg-sky-400/10 text-sky-300' },
  rare: { label: '稀有', bar: 'from-violet-400/80 to-fuchsia-400/90', chip: 'border-fuchsia-400/25 bg-fuchsia-400/10 text-fuchsia-300' },
  epic: { label: '史诗', bar: 'from-amber-300/90 to-orange-400', chip: 'border-amber-300/30 bg-amber-300/10 text-amber-200' },
};

/* --------------------------- stage subtle parallax ------------------------ */
function canStageTilt(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return (
    window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function onStageMove(event: PointerEvent): void {
  if (event.pointerType === 'touch' || !canStageTilt()) return;
  const el = stageEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  // ±7deg layered parallax
  el.style.setProperty('--stage-rx', `${((0.5 - y) * 14).toFixed(2)}deg`);
  el.style.setProperty('--stage-ry', `${((x - 0.5) * 14).toFixed(2)}deg`);
  stageTilting.value = true;
}

function onStageLeave(): void {
  const el = stageEl.value;
  if (el) {
    el.style.setProperty('--stage-rx', '0deg');
    el.style.setProperty('--stage-ry', '0deg');
  }
  stageTilting.value = false;
}

function openLightbox(): void {
  lightboxOpen.value = true;
}

/* ------------------------------- actions ---------------------------------- */
function onIncrement(): void {
  if (!props.amiibo) return;
  pulseIndex.value = count.value;
  pulseToken.value += 1;
  void incrementCount(props.amiibo.key);
}
function onDecrement(): void {
  pulseIndex.value = null;
  if (props.amiibo) void decrementCount(props.amiibo.key);
}
function onReset(): void {
  pulseIndex.value = null;
  if (props.amiibo) void resetCount(props.amiibo.key);
}
function onToggleFavorite(): void {
  if (props.amiibo) void toggleFavorite(props.amiibo.key);
}
function onExportBinding(): void {
  if (binding.value) void downloadFixedCard(binding.value.fileName);
}
function onPrimaryFixed(): void {
  if (!props.amiibo) return;
  if (binding.value) emit('use-fixed', props.amiibo);
  else emit('bind-fixed', props.amiibo);
}
async function onCopyPath(): Promise<void> {
  try {
    await navigator.clipboard.writeText(currentPath.value);
    copied.value = true;
    window.setTimeout(() => (copied.value = false), 1600);
  } catch {
    pushToast('warning', '复制失败', '请手动选择路径文本复制。');
  }
}
</script>

<template>
  <aside class="panel relative flex flex-col overflow-hidden">
    <!-- Mobile header -->
    <div v-if="mobile" class="flex items-center justify-between border-b border-white/[0.06] px-4 py-3 xl:hidden">
      <span class="text-sm font-semibold text-zinc-200">展柜详情</span>
      <button type="button" class="icon-btn h-8 w-8" aria-label="关闭详情" @click="emit('close')">
        <X :size="16" />
      </button>
    </div>

    <!-- Empty state -->
    <div v-if="!amiibo" class="flex min-h-[480px] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div class="relative flex h-24 w-24 items-center justify-center">
        <div class="detail-halo absolute inset-0 rounded-full opacity-60" />
        <svg viewBox="0 0 64 64" class="relative h-16 w-16 text-accent" fill="none" aria-hidden="true">
          <rect x="10" y="14" width="44" height="36" rx="9" stroke="currentColor" stroke-opacity=".5" stroke-width="2" />
          <path d="M32 22 42 32 32 42 22 32Z" fill="rgb(var(--accent-rgb) / 0.18)" stroke="currentColor" stroke-width="1.6" />
          <circle cx="32" cy="32" r="3" fill="currentColor" />
        </svg>
      </div>
      <p class="text-sm font-semibold text-zinc-200">从图鉴中选择一张卡片</p>
      <p class="max-w-xs text-xs leading-relaxed text-zinc-500">
        展柜会展示主题沉浸舞台、虚拟收藏盒、掉落 / 解锁内容与本地累计里程碑，以及固定卡 / 临时新卡的设备写入操作。
      </p>
    </div>

    <template v-else>
      <!-- Immersive center stage -->
      <div
        ref="stageEl"
        class="detail-stage mx-3 mt-3 h-[330px] sm:mx-4 sm:h-[378px]"
        @pointermove="onStageMove"
        @pointerleave="onStageLeave"
      >
        <ThemePattern uid="detail-stage" variant="stage" />
        <div class="stage-scene">
          <button
            type="button"
            class="stage-parallax"
            :class="{ 'is-tilting': stageTilting }"
            :aria-label="`${zhName} 大图预览`"
            title="点击打开全屏大图"
            @click="openLightbox"
          >
            <div class="detail-stage-halo" aria-hidden="true" />
            <div class="detail-stage-ring" aria-hidden="true" />
            <div v-if="viewMode === 'figure'" class="stage-figure">
              <div class="stage-float h-full w-full">
                <AmiiboImage :webp="amiibo.imgwebp" :png="amiibo.image" :alt="zhName" eager />
              </div>
            </div>
            <div v-else class="stage-box-wrap">
              <div class="stage-float h-full w-full">
                <CollectorBox :amiibo="amiibo" uid="detail-box" />
              </div>
            </div>
          </button>
        </div>

        <span class="stage-key-pill" title="Amiibo 归一化编号（head_tail）">{{ amiibo.key }}</span>

        <button type="button" class="stage-zoom-btn" aria-label="放大查看" title="放大查看" @click.stop="openLightbox">
          <ZoomIn :size="18" />
        </button>
      </div>

      <!-- Figure / collector box thumbnails -->
      <div class="mt-3 flex items-center justify-center gap-3">
        <button
          type="button"
          class="stage-thumb"
          :class="{ 'is-active': viewMode === 'figure' }"
          :aria-pressed="viewMode === 'figure'"
          aria-label="手办立绘视图"
          title="手办立绘"
          @click="viewMode = 'figure'"
        >
          <div class="h-full w-full p-1.5">
            <AmiiboImage :webp="amiibo.imgwebp" :png="amiibo.image" :alt="zhName" eager />
          </div>
        </button>
        <button
          type="button"
          class="stage-thumb"
          :class="{ 'is-active': viewMode === 'box' }"
          :aria-pressed="viewMode === 'box'"
          aria-label="虚拟收藏盒视图"
          title="虚拟收藏盒"
          @click="viewMode = 'box'"
        >
          <span class="stage-thumb-box" aria-hidden="true" />
        </button>
        <span class="ml-1 hidden text-[10px] leading-tight text-zinc-500 sm:block">
          立绘 / 收藏盒<br />点击舞台放大
        </span>
      </div>

      <!-- Title block -->
      <div class="px-4 pt-4 sm:px-5">
        <div class="flex items-center gap-1.5">
          <span class="chip-accent">
            <Sparkles :size="10" />
            {{ themeTagLabel }}
          </span>
          <span v-if="amiibo.variant" class="chip font-mono">V3</span>
          <span
            v-if="amiibo.source !== 'remote'"
            class="chip"
            :class="amiibo.source === 'custom' ? 'border-accent-2/40 bg-accent-2/10 text-accent-2' : ''"
          >
            {{ amiibo.source === 'custom' ? '自定义卡' : amiibo.source === 'extra' ? '本地补丁' : amiibo.source === 'cache' ? '本地缓存' : '离线兜底' }}
          </span>
          <button
            type="button"
            class="ml-auto inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition"
            :class="
              favorite
                ? 'border-accent-2/50 bg-accent-2/10 text-accent-2'
                : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:border-accent-2/40 hover:text-accent-2'
            "
            :aria-pressed="favorite"
            @click="onToggleFavorite"
          >
            <Star :size="13" :fill="favorite ? 'currentColor' : 'none'" />
            {{ favorite ? '已收藏' : '收藏' }}
          </button>
        </div>

        <h2 class="mt-2.5 text-center text-[28px] font-black leading-tight tracking-tight text-white">{{ zhName }}</h2>
        <p v-if="showSubName" class="mt-0.5 text-center text-xs text-zinc-500">{{ amiibo.name }}</p>

        <div class="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
          <span class="chip" :title="seriesLabel">{{ seriesLabel }}</span>
          <span class="chip">{{ amiibo.type }}</span>
          <span v-if="release" class="chip">
            <Clock :size="10" />
            {{ release.date }}（{{ release.region }}）
          </span>
          <span
            v-if="showMissingZh"
            class="chip border-amber-400/25 bg-amber-400/10 text-amber-200"
            title="当前显示英文原名；官方中文译名尚未收录，可在本地自定义卡中使用中文名，或由维护者补充到 rewards_zh.json 的 zhNames"
          >
            暂无官方中文名
          </span>
        </div>
      </div>

      <!-- Fading decorative divider -->
      <div class="stage-divider mx-5 mt-3.5" aria-hidden="true">
        <svg viewBox="0 0 10 10" class="h-2 w-2 shrink-0"><path d="M10 1 3 5l7 4Z" fill="currentColor" /></svg>
        <span class="stage-divider-line" />
        <svg viewBox="0 0 14 14" class="h-3 w-3 shrink-0"><path d="M7 0.8 13.2 7 7 13.2 0.8 7Z" fill="currentColor" /></svg>
        <span class="stage-divider-line" />
        <svg viewBox="0 0 10 10" class="h-2 w-2 shrink-0"><path d="M0 1l7 4-7 4Z" fill="currentColor" /></svg>
      </div>

      <!-- Counter block -->
      <div class="detail-card mx-4 mt-3.5 p-4 sm:mx-5">
        <div class="flex items-center justify-between gap-2">
          <span class="section-label">刷卡累计</span>
          <span class="font-mono text-xs text-zinc-400">
            累计 <span class="text-xl font-black text-accent">{{ count }}</span> 次
          </span>
        </div>

        <div class="mt-3 rounded-2xl border border-white/[0.05] bg-black/25 px-3 py-3">
          <DiamondCounter :count="count" :max="diamondMax" :pulse-index="pulseIndex" :pulse-token="pulseToken" />
          <p class="mt-2.5 text-[11px] leading-relaxed text-zinc-400">
            <template v-if="nextMilestone">
              距离下一里程碑「{{ nextMilestone.title }}」还差
              <span class="font-mono font-semibold text-accent">{{ nextMilestone.count - count }}</span> 次
            </template>
            <template v-else>
              <span class="text-accent">已达成全部累计里程碑</span>
            </template>
          </p>
        </div>

        <div class="mt-3 flex flex-wrap items-center gap-1.5">
          <button type="button" class="btn-primary btn-xs" title="实际在 Switch 上完成一次有效刷卡后手动 +1" @click="onIncrement">
            <Plus :size="13" />
            +1 已刷卡
          </button>
          <button type="button" class="btn-soft btn-xs" title="误记时减 1" @click="onDecrement">
            <Minus :size="13" />
            -1
          </button>
          <button type="button" class="btn-soft btn-xs" title="只清零本地手动记录的刷卡计数（收藏保留）；不会改变卡片编号 / UID / 设备数据" @click="onReset">
            <RotateCcw :size="12" />
            重置
          </button>
          <span class="ml-auto text-[10px] text-zinc-600">默认不把点选卡片当作已刷</span>
        </div>

        <div class="mt-3 space-y-1.5 text-[11px] leading-relaxed">
          <p class="text-zinc-500">
            <span class="text-zinc-300">「重置」只清零上面这个本地手动计数</span>，不会改变卡片编号、UID 或设备里的数据。
            想让 Switch 把它当作一张全新卡，请打开卡片弹窗，在直刷区勾选「重新签发全新随机 UID」（需 160B 密钥）。
          </p>
          <p v-if="dailyLimit !== null" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-zinc-400">
            <span class="chip" :class="dailyReached ? 'border-amber-400/40 bg-amber-400/10 text-amber-200' : ''">
              <Clock :size="10" />
              今日 {{ dailyCount }} / {{ dailyLimit }}
            </span>
            <span class="text-zinc-500">按本地时区 00:00 重置</span>
          </p>
          <p v-else class="text-zinc-500">该系列无每日次数上限，可反复读取。</p>
          <p v-if="dailyReached" class="rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-2.5 py-1.5 text-amber-200/90">
            今日已达上限。{{ rewardTheme === 'zelda' ? '可切换「临时新卡」模式突破每日一次限制。' : '可等待本地 00:00 重置，或使用临时新卡模式。' }}
          </p>
          <p class="text-zinc-500">{{ dailyNote }}</p>
        </div>
      </div>

      <!-- Drops -->
      <div class="detail-card mx-4 mt-3 p-4 sm:mx-5">
        <div class="flex items-center justify-between">
          <span class="section-label">掉落 / 解锁内容</span>
          <span class="font-mono text-[10px] text-zinc-500">
            {{ ratesComplete ? `合计 ${formatPercent(ratesTotal)}` : `共 ${rewardSet.drops.length} 项 · 概率待核验` }}
          </span>
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-1.5">
          <span v-if="rewardSet.game" class="chip">{{ rewardSet.game }}</span>
          <span class="chip">{{ unlockLabel }}</span>
          <span
            class="chip"
            :class="rewardVerified ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-amber-400/30 bg-amber-400/10 text-amber-200'"
          >
            {{ rewardVerified ? '已核验' : '社区整理 / 待核验' }}
          </span>
        </div>
        <p v-if="rewardSet.condition" class="mt-2 text-[11px] leading-relaxed text-zinc-400">
          {{ rewardSet.condition }}
        </p>
        <ul class="mt-2.5 space-y-2.5">
          <li v-for="drop in rewardSet.drops" :key="drop.id">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="flex min-w-0 items-center gap-2">
                <span class="truncate text-zinc-200" :title="drop.nameZh">{{ drop.nameZh }}</span>
                <span class="shrink-0 rounded-full border px-1.5 py-px text-[9px] font-medium" :class="RARITY_META[drop.rarity].chip">
                  {{ RARITY_META[drop.rarity].label }}
                </span>
              </span>
              <span v-if="typeof drop.rate === 'number'" class="shrink-0 font-mono text-[11px] text-accent">{{ formatPercent(drop.rate) }}</span>
              <span v-else class="shrink-0 text-[10px] text-zinc-600">待核验</span>
            </div>
            <div v-if="typeof drop.rate === 'number'" class="mt-1 h-1.5 overflow-hidden rounded-full bg-black/55">
              <div
                class="h-full rounded-full bg-gradient-to-r transition-[width] duration-500"
                :class="RARITY_META[drop.rarity].bar"
                :style="{ width: `${Math.max(2, Math.min(100, drop.rate))}%` }"
              />
            </div>
          </li>
        </ul>
        <p v-if="rewardSet.source" class="mt-2.5 flex items-start gap-1 text-[10px] leading-relaxed text-zinc-500">
          <Info :size="11" class="mt-0.5 shrink-0" />
          <span>
            来源：
            <a
              v-if="rewardSet.sourceUrl"
              :href="rewardSet.sourceUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="text-accent hover:underline"
            >{{ rewardSet.source }}</a>
            <template v-else>{{ rewardSet.source }}</template>
            <template v-if="!rewardVerified"> · 未填精确概率的条目仅作机制参考，不代表官方数值</template>
          </span>
        </p>
      </div>

      <!-- Rules & milestones -->
      <div class="detail-card mx-4 mt-3 p-4 sm:mx-5">
        <span class="section-label">累计解锁规则</span>
        <ul class="mt-2 space-y-1.5 text-[11px] leading-relaxed text-zinc-400">
          <li v-for="(rule, index) in rewardSet.rules" :key="index" class="flex gap-2">
            <span class="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent/70" />
            <span>{{ rule }}</span>
          </li>
        </ul>

        <span class="section-label mt-4 block">里程碑（本地展柜玩法）</span>
        <ol class="relative mt-2.5 space-y-2.5 border-l border-white/[0.08] pl-4">
          <li v-for="milestone in milestones" :key="milestone.count" class="relative">
            <span
              class="absolute -left-[22px] top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border"
              :class="
                count >= milestone.count
                  ? 'border-accent bg-accent on-accent shadow-accent-sm'
                  : 'border-white/15 bg-[#0c0c13] text-transparent'
              "
            >
              <Check :size="9" :stroke-width="3.2" />
            </span>
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span class="font-mono text-[10px] text-accent">{{ milestone.count }} 次</span>
              <span class="text-xs font-semibold" :class="count >= milestone.count ? 'text-zinc-100' : 'text-zinc-400'">
                {{ milestone.title }}
              </span>
              <span class="text-[10px] text-zinc-500">· {{ milestone.reward }}</span>
            </div>
            <p class="mt-0.5 text-[11px] leading-relaxed text-zinc-500">{{ milestone.description }}</p>
          </li>
        </ol>
      </div>

      <!-- Device block -->
      <div class="detail-card mx-4 my-4 p-4 sm:mx-5">
        <div class="flex flex-wrap items-center gap-2">
          <HardDrive :size="14" class="text-accent" />
          <span class="text-xs font-semibold text-zinc-200">设备写入</span>
          <span class="chip" :class="isTemp ? 'border-amber-400/30 bg-amber-400/10 text-amber-200' : 'border-accent/30 bg-accent/10 text-accent'">
            {{ isTemp ? '临时新卡' : '固定卡' }}
          </span>
          <span v-if="isTemp && tempLast" class="chip font-mono text-[10px] text-emerald-300">
            上次写入 {{ tempLast.size }}B
          </span>
          <span v-else-if="!isTemp && binding" class="chip-accent">
            <ShieldCheck :size="10" />
            已绑定 · {{ binding.size }}B
          </span>
          <span
            v-if="deviceCard && !binding"
            class="chip border-sky-400/25 bg-sky-400/10 text-[10px] text-sky-300"
            :title="'设备上已有该卡：' + deviceCard.path"
          >
            设备已有 · {{ deviceCard.dir }}
          </span>
        </div>

        <!-- Target path -->
        <div class="mt-2.5 rounded-xl border border-white/[0.06] bg-black/25 px-2.5 py-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] uppercase tracking-wider text-zinc-500">目标路径</span>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-zinc-400 transition hover:bg-white/5 hover:text-accent"
              :title="'复制路径 ' + currentPath"
              @click="onCopyPath"
            >
              <Check v-if="copied" :size="11" class="text-accent" />
              <Copy v-else :size="11" />
              {{ copied ? '已复制' : '复制' }}
            </button>
          </div>
          <p class="mt-1 break-all font-mono text-[11px] leading-relaxed text-accent">{{ currentPath }}</p>
        </div>

        <!-- AmiiboLink direct push -->
        <div class="mt-2.5 rounded-xl border border-accent/20 bg-accent/[0.04] p-2.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <Zap :size="12" class="shrink-0 text-accent" />
            <span class="text-[11px] font-semibold text-zinc-200">AmiiboLink 立即直刷</span>
            <span
              class="chip ml-auto"
              :class="directConnected ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'text-zinc-400'"
            >
              {{ directConnected ? '直刷已连接' : '直刷未连接' }}
            </span>
          </div>
          <p class="mt-1 text-[10px] leading-relaxed text-zinc-500">
            点一下把这张卡写入设备 AmiiboLink 读写槽 <span class="font-mono text-zinc-400">/amiibolink/99.bin</span>，OLED 立刻显示、Switch 可直接读取；
            适合塞尔达每日掉落等只读场景。不会改动 Fixed 或 _temp_spin.bin。
          </p>
          <button
            type="button"
            class="btn-outline mt-2 w-full text-xs"
            title="打开使用弹窗：连接 AmiiboLink 直刷，或查看固定卡 / 临时新卡操作说明"
            @click="emit('direct-push', amiibo)"
          >
            <Zap :size="14" />
            直刷 / 查看使用方式…
          </button>
        </div>

        <!-- Variant firmware gate -->
        <div v-if="variantBlocked" class="mt-2.5 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] p-2.5 text-[11px] leading-relaxed text-amber-200/90">
          <AlertTriangle :size="12" class="mr-1 inline-block align-[-2px]" />
          当前固件 {{ deviceState.info?.version }} 低于 2.16.0，不支持带 variant 的 Amiibo V3 卡片；请先升级 Pixl.js 固件。
        </div>

        <!-- Fixed mode -->
        <template v-if="!isTemp">
          <div v-if="binding" class="mt-2.5 space-y-2">
            <p class="text-[11px] text-zinc-500">
              最近核对：{{ formatDateTime(binding.lastVerifiedAt) }} · 文件大小 {{ binding.size }}B
              <span v-if="!binding.metaUpdated" class="text-amber-300/90">· 0x1A 元信息未写入（不影响使用）</span>
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class="btn-outline flex-1 text-xs"
                :disabled="!isConnected || deviceState.busy"
                :title="isConnected ? '用 0x16 重新核对设备文件并查看 OLED 操作指引' : '请先连接 Pixl.js 或启用 Demo'"
                @click="onPrimaryFixed"
              >
                <ShieldCheck :size="14" />
                使用固定卡（核对文件）
              </button>
              <button
                type="button"
                class="btn-soft text-xs"
                :disabled="!isConnected || deviceState.busy"
                title="从设备读取该 .bin 并下载到本地"
                @click="onExportBinding"
              >
                <Download :size="14" />
                导出
              </button>
            </div>
          </div>

          <div v-else class="mt-2.5 space-y-2.5">
            <div class="flex gap-2 rounded-xl border border-accent/20 bg-accent/[0.05] p-2.5 text-[11px] leading-relaxed text-zinc-400">
              <Lock :size="13" class="mt-0.5 shrink-0 text-accent" />
              <p>
                首次绑定会把合法 <span class="font-mono text-zinc-300">.bin</span> 上传到
                <span class="font-mono text-zinc-300">Fixed/{{ amiibo.key }}.bin</span>。上传前会检查设备是否已存在同名文件（大小写不敏感），
                <span class="text-accent">已存在绝不覆盖</span>。
              </p>
            </div>

            <!-- Local key generation (only available with a valid 160B key_retail.bin) -->
            <div v-if="keyLoaded" class="rounded-xl border border-accent/25 bg-accent/[0.06] p-2.5">
              <p class="flex items-center gap-1.5 text-[11px] leading-relaxed text-zinc-300">
                <Sparkles :size="12" class="shrink-0 text-accent" />
                <span><span class="font-semibold text-accent">已加载 160B 密钥</span> · 可纯本地签发新卡（随机 0x04 UID + BCC + NTAG215 签名加密 540B）</span>
              </p>
              <p v-if="amiibo.variant" class="mt-1 text-[10px] leading-relaxed text-amber-300/90">
                V3 卡片生成请先实机测试兼容性（含 variant，当前输出 540B NTAG215 格式）。
              </p>
              <button
                type="button"
                class="btn-outline mt-2 w-full text-xs"
                :disabled="!isConnected || deviceState.busy || variantBlocked"
                title="使用本机密钥生成全新 UID 并永久写入 Fixed；0x16 发现已存在则绝不覆盖"
                @click="emit('generate-fixed', amiibo)"
              >
                <Sparkles :size="14" />
                生成并永久写入 Fixed
              </button>
              <p class="mt-1 text-[10px] leading-relaxed text-zinc-500">
                生成后仍复用防覆盖上传：0x16 检查 Fixed/{{ amiibo.key }}.bin → 0x15 分片 → 0x13 关闭 → 0x16 大小校验 → 可选 0x1A 元信息。
              </p>
            </div>
            <KeyImportPanel v-else compact />

            <button
              type="button"
              class="w-full text-xs"
              :class="keyLoaded ? 'btn-soft' : 'btn-primary'"
              :disabled="!isConnected || deviceState.busy || variantBlocked"
              :title="isConnected ? '选择本地或设备上的 .bin 并绑定为固定卡' : '请先连接 Pixl.js 或启用 Demo 模式'"
              @click="emit('bind-fixed', amiibo)"
            >
              <Upload :size="14" />
              {{ keyLoaded ? '上传已有 .bin 绑定固定卡…' : '绑定固定卡…' }}
            </button>
            <p v-if="!isConnected" class="text-[11px] text-zinc-500">连接 Pixl.js 或启用 Demo 模式后即可绑定 / 使用 / 生成。</p>
          </div>
        </template>

        <!-- Temp mode -->
        <template v-else>
          <div class="mt-2.5 space-y-2.5">
            <div class="flex gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-2.5 text-[11px] leading-relaxed text-amber-200/85">
              <AlertTriangle :size="13" class="mt-0.5 shrink-0" />
              <p>
                临时模式仅写入根目录 <span class="font-mono">_temp_spin.bin</span>，<span class="font-semibold">绝不触碰 Fixed 目录</span>。
                适合《塞尔达》突破每日一次限制。
              </p>
            </div>

            <div v-if="keyLoaded" class="rounded-xl border border-accent/25 bg-accent/[0.06] p-2.5">
              <p class="flex items-center gap-1.5 text-[11px] leading-relaxed text-zinc-300">
                <Sparkles :size="12" class="shrink-0 text-accent" />
                <span><span class="font-semibold text-accent">已加载 160B 密钥</span> · 每次生成全新随机 UID（0x04 开头，BCC0/BCC1 校验）</span>
              </p>
              <p v-if="amiibo.variant" class="mt-1 text-[10px] leading-relaxed text-amber-300/90">
                V3 卡片生成请先实机测试兼容性（含 variant，当前输出 540B NTAG215 格式）。
              </p>
              <button
                type="button"
                class="btn-outline mt-2 w-full text-xs"
                :disabled="!isConnected || deviceState.busy || variantBlocked"
                title="纯本地生成全新 UID 并覆盖写入 _temp_spin.bin；绝不触碰 Fixed"
                @click="emit('generate-temp', amiibo)"
              >
                <Sparkles :size="14" />
                生成全新随机 UID 写入 _temp_spin.bin
              </button>
            </div>
            <KeyImportPanel v-else compact />

            <button
              type="button"
              class="w-full text-xs"
              :class="keyLoaded ? 'btn-soft' : 'btn-primary'"
              :disabled="!isConnected || deviceState.busy || variantBlocked"
              :title="isConnected ? '选择 .bin 并覆盖写入 _temp_spin.bin' : '请先连接 Pixl.js 或启用 Demo 模式'"
              @click="emit('write-temp', amiibo)"
            >
              <Upload :size="14" />
              {{ keyLoaded ? '上传已有 .bin 写入临时新卡…' : '写入临时新卡…' }}
            </button>
            <p v-if="!isConnected" class="text-[11px] text-zinc-500">连接 Pixl.js 或启用 Demo 模式后即可写入。</p>
          </div>
        </template>

        <p class="mt-3 flex items-start gap-1.5 text-[10px] leading-relaxed text-zinc-500">
          <Info :size="11" class="mt-0.5 shrink-0" />
          <span>切卡提醒：切换卡片或模式前，请等待 Switch 完成写入及 Pixl.js 回写落盘，降低《斯普拉遁》《大乱斗》等写进度游戏的丢档风险。</span>
        </p>
      </div>

      <p class="px-4 pb-4 text-center text-[10px] leading-relaxed text-zinc-600 sm:px-5">
        本工具为爱好者非官方作品，与任天堂无关。中文译名、掉落池与里程碑为本地展示玩法，仅供参考。
      </p>
    </template>

    <!-- Fullscreen centered lightbox (Teleported to body) -->
    <ImageLightbox
      :open="lightboxOpen"
      :amiibo="amiibo"
      :view="viewMode"
      @update:view="viewMode = $event"
      @close="lightboxOpen = false"
    />
  </aside>
</template>
