<script setup lang="ts">
import { computed } from 'vue';
import { AlertTriangle, ArrowUpDown, Database, ListChecks, Loader2, Plus, RefreshCw, RotateCcw, Search, X, Zap } from 'lucide-vue-next';
import type { AmiiboSortKey } from '../types';
import { AMIIBO_SORT_OPTIONS } from '../services/amiibo/sort';
import { formatDateTime } from '../utils/format';

interface Option {
  value: string;
  label: string;
}

interface QuickSeries {
  value: string;
  label: string;
  count: number;
}

const search = defineModel<string>('search', { required: true });
const series = defineModel<string>('series', { required: true });
const game = defineModel<string>('game', { required: true });
const status = defineModel<string>('status', { required: true });
const sort = defineModel<AmiiboSortKey>('sort', { required: true });

defineProps<{
  seriesOptions: Option[];
  gameOptions: Option[];
  resultCount: number;
  totalCount: number;
  sourceLabel: string;
  fetchedAt: number;
  loading: boolean;
  error: string;
  batchMode: boolean;
  unownedCount: number;
  selectedCount: number;
  quickSeries: QuickSeries[];
}>();

const emit = defineEmits<{
  (e: 'refresh'): void;
  (e: 'reset'): void;
  (e: 'add-custom'): void;
  (e: 'toggle-batch'): void;
  (e: 'select-unowned'): void;
  (e: 'select-series', series: string): void;
  (e: 'clear-selection'): void;
  (e: 'write-unowned'): void;
}>();

const hasActiveFilter = computed(
  () =>
    Boolean(search.value.trim()) ||
    series.value !== 'all' ||
    game.value !== 'all' ||
    status.value !== 'all' ||
    sort.value !== 'recommended',
);

const sortHint = computed(() => AMIIBO_SORT_OPTIONS.find((opt) => opt.value === sort.value)?.hint ?? '');

const STATUS_OPTIONS: Option[] = [
  { value: 'all', label: '全部状态' },
  { value: 'bound', label: '已绑定固定卡（Fixed）' },
  { value: 'owned', label: '已拥有（设备上已有）' },
  { value: 'unbound', label: '未拥有（设备上找不到）' },
  { value: 'favorite', label: '已收藏' },
  { value: 'custom', label: '我的自定义卡' },
];
</script>

<template>
  <section class="panel px-3 py-3 sm:px-4">
    <div class="flex flex-col gap-2.5">
      <div class="flex flex-col gap-2 lg:flex-row lg:items-center">
        <!-- Search -->
        <label class="relative min-w-0 flex-1">
          <Search :size="15" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input
            v-model="search"
            type="search"
            class="input-dark py-2 pl-9 pr-8"
            placeholder="搜索名称 / 中文译名 / 编号（如 link、林克、0000000000340102）"
            autocomplete="off"
            spellcheck="false"
            aria-label="搜索 amiibo"
          />
          <button
            v-if="search"
            type="button"
            class="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200"
            aria-label="清空搜索"
            @click="search = ''"
          >
            <X :size="14" />
          </button>
        </label>

        <!-- Filters -->
        <div class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <select v-model="series" class="select-dark min-w-0 sm:w-36" aria-label="按系列筛选">
            <option value="all">全部系列</option>
            <option v-for="opt in seriesOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <select v-model="game" class="select-dark min-w-0 sm:w-32" aria-label="按游戏系列筛选">
            <option value="all">全部游戏</option>
            <option v-for="opt in gameOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <select v-model="status" class="select-dark min-w-0 sm:w-48" aria-label="按拥有 / 绑定 / 收藏状态筛选">
            <option v-for="opt in STATUS_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <label class="relative min-w-0 sm:w-36" :title="sortHint">
            <ArrowUpDown :size="12" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
            <select
              v-model="sort"
              class="select-dark w-full !pl-7"
              aria-label="排序方式"
              :title="sortHint"
            >
              <option v-for="opt in AMIIBO_SORT_OPTIONS" :key="opt.value" :value="opt.value" :title="opt.hint">
                {{ opt.label }}
              </option>
            </select>
          </label>
          <button
            v-if="hasActiveFilter"
            type="button"
            class="btn-soft btn-xs col-span-2 sm:col-span-1"
            title="清空全部筛选条件并恢复默认排序（推荐热门）"
            @click="emit('reset')"
          >
            <RotateCcw :size="12" />
            重置筛选
          </button>
        </div>
      </div>

      <!-- Status line -->
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
        <span class="inline-flex items-center gap-1.5">
          <span class="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent/[0.07] px-2 py-0.5 text-accent">
            <Database :size="10" />
            {{ sourceLabel }}
            <Loader2 v-if="loading" :size="10" class="animate-spin" />
          </span>
          <span v-if="fetchedAt">更新于 {{ formatDateTime(fetchedAt) }}</span>
          <span v-else-if="loading">正在后台拉取全量图鉴…</span>
        </span>
        <span class="font-mono text-zinc-400">{{ resultCount }} / {{ totalCount }}</span>
        <span v-if="error" class="inline-flex min-w-0 items-center gap-1 text-amber-300/90">
          <AlertTriangle :size="11" class="shrink-0" />
          <span class="truncate">{{ error }}</span>
        </span>
        <div class="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition"
            :class="
              batchMode
                ? 'border-accent/60 bg-accent/15 text-accent shadow-accent-sm'
                : 'border-white/[0.09] bg-white/[0.03] text-zinc-300 hover:border-accent/40 hover:text-accent'
            "
            :aria-pressed="batchMode"
            title="批量选择未拥有卡片，逐个生成并写入 Fixed（已存在绝不覆盖）"
            @click="emit('toggle-batch')"
          >
            <ListChecks :size="12" />
            批量选择{{ batchMode ? '（开）' : '' }}
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-lg border border-accent/35 bg-accent/[0.08] px-2 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/[0.16] disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="unownedCount === 0"
            :title="unownedCount === 0 ? '当前筛选下没有未拥有的卡片' : `勾选当前筛选中的 ${unownedCount} 张未拥有卡片并打开批量写入弹窗`"
            @click="emit('write-unowned')"
          >
            <Zap :size="12" />
            一键写入未拥有（{{ unownedCount }}）
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/[0.07] px-2 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/[0.14]"
            title="添加本机自定义卡：从 .bin 自动识别或手动录入，支持导入 / 导出 custom_amiibos.json"
            @click="emit('add-custom')"
          >
            <Plus :size="12" />
            自定义卡
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-zinc-400 transition hover:bg-white/5 hover:text-accent disabled:opacity-50"
            :disabled="loading"
            title="重新拉取图鉴（15s 超时，先显示缓存）"
            @click="emit('refresh')"
          >
            <RefreshCw :size="11" :class="{ 'animate-spin': loading }" />
            刷新图鉴
          </button>
        </div>
      </div>

      <!-- Batch selection toolbar -->
      <div
        v-if="batchMode"
        class="flex flex-col gap-2 rounded-xl border border-accent/20 bg-accent/[0.04] px-3 py-2.5 sm:flex-row sm:items-center"
      >
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="inline-flex items-center gap-1.5 pr-1 text-[11px] font-semibold text-accent">
            <ListChecks :size="13" />
            批量选择
          </span>
          <button
            type="button"
            class="btn-soft btn-xs"
            :disabled="unownedCount === 0"
            title="勾选当前筛选结果中所有未拥有的卡片"
            @click="emit('select-unowned')"
          >
            全选当前筛选未拥有（{{ unownedCount }}）
          </button>
          <button
            v-if="selectedCount > 0"
            type="button"
            class="btn-soft btn-xs text-rose-300"
            @click="emit('clear-selection')"
          >
            <X :size="11" />
            清空选择（{{ selectedCount }}）
          </button>
        </div>
        <div class="flex min-w-0 flex-wrap items-center gap-1.5 sm:ml-auto">
          <span class="shrink-0 text-[10px] text-zinc-500">按系列快捷勾选未拥有：</span>
          <button
            v-for="item in quickSeries"
            :key="item.value"
            type="button"
            class="rounded-full border border-white/[0.10] bg-black/30 px-2 py-0.5 text-[10px] text-zinc-300 transition hover:border-accent/50 hover:text-accent disabled:opacity-40"
            :disabled="item.count === 0"
            :title="`勾选 ${item.label} 系列中未拥有的 ${item.count} 张卡片（已存在的自动跳过）`"
            @click="emit('select-series', item.value)"
          >
            {{ item.label }} · {{ item.count }}
          </button>
        </div>
      </div>
      <p v-if="batchMode" class="text-[10px] leading-relaxed text-zinc-500">
        多选模式下点击未绑定卡片即可勾选；已绑定卡片已置灰不可选，写入时也会自动跳过。可按搜索词 / 系列 / 状态叠加筛选后全选。
      </p>
    </div>
  </section>
</template>
