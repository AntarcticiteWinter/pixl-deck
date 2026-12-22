<script setup lang="ts">
import { computed } from 'vue';
import { AlertTriangle, Database, Loader2, RefreshCw, RotateCcw, Search, X } from 'lucide-vue-next';
import { formatDateTime } from '../utils/format';

interface Option {
  value: string;
  label: string;
}

const search = defineModel<string>('search', { required: true });
const series = defineModel<string>('series', { required: true });
const game = defineModel<string>('game', { required: true });
const status = defineModel<string>('status', { required: true });

defineProps<{
  seriesOptions: Option[];
  gameOptions: Option[];
  resultCount: number;
  totalCount: number;
  sourceLabel: string;
  fetchedAt: number;
  loading: boolean;
  error: string;
}>();

const emit = defineEmits<{ (e: 'refresh'): void; (e: 'reset'): void }>();

const hasActiveFilter = computed(
  () => Boolean(search.value.trim()) || series.value !== 'all' || game.value !== 'all' || status.value !== 'all',
);

const STATUS_OPTIONS: Option[] = [
  { value: 'all', label: '全部状态' },
  { value: 'bound', label: '已绑定固定卡' },
  { value: 'unbound', label: '未绑定' },
  { value: 'favorite', label: '已收藏' },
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
          <select v-model="series" class="select-dark min-w-0 sm:w-40" aria-label="按系列筛选">
            <option value="all">全部系列</option>
            <option v-for="opt in seriesOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <select v-model="game" class="select-dark min-w-0 sm:w-36" aria-label="按游戏系列筛选">
            <option value="all">全部游戏</option>
            <option v-for="opt in gameOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <select v-model="status" class="select-dark col-span-2 min-w-0 sm:col-span-1 sm:w-36" aria-label="按绑定 / 收藏状态筛选">
            <option v-for="opt in STATUS_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <button
            v-if="hasActiveFilter"
            type="button"
            class="btn-soft btn-xs col-span-2 sm:col-span-1"
            title="清空全部筛选条件"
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
        <button
          type="button"
          class="ml-auto inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-zinc-400 transition hover:bg-white/5 hover:text-accent disabled:opacity-50"
          :disabled="loading"
          title="重新拉取图鉴（15s 超时，先显示缓存）"
          @click="emit('refresh')"
        >
          <RefreshCw :size="11" :class="{ 'animate-spin': loading }" />
          刷新图鉴
        </button>
      </div>
    </div>
  </section>
</template>
