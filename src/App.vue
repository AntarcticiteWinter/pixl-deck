<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ChevronDown, SearchX } from 'lucide-vue-next';
import TopBar from './components/TopBar.vue';
import CatalogFilters from './components/CatalogFilters.vue';
import AmiiboCard from './components/AmiiboCard.vue';
import DetailPanel from './components/DetailPanel.vue';
import BindModal from './components/BindModal.vue';
import SettingsModal from './components/SettingsModal.vue';
import BackupModal from './components/BackupModal.vue';
import GuidanceModal from './components/GuidanceModal.vue';
import Toasts from './components/Toasts.vue';
import type { Amiibo, DeviceMode } from './types';
import type { TempWriteResult, UploadFixedResult } from './services/ble/library';
import { catalogState, initCatalog, refreshCatalog, sourceLabel } from './stores/catalog';
import { settings } from './stores/settings';
import { getZhName, getZhSeries } from './services/rewards';
import { incrementCount, loadProgressStore, progressState, toggleFavorite } from './stores/progress';
import { checkFixedFile, connectDemo, deviceState, fixedPathHint } from './stores/device';
import { restoreKeyRetail } from './stores/keyRetail';
import { pushToast } from './stores/toasts';

/* ------------------------------ catalog state ----------------------------- */

const items = computed(() => catalogState.items);

const search = ref('');
const seriesFilter = ref('all');
const gameFilter = ref('all');
const statusFilter = ref('all');
const visibleLimit = ref(120);

const selectedKey = ref<string | null>(null);
const mobileDetailOpen = ref(false);
const settingsOpen = ref(false);
const backupOpen = ref(false);

const selected = computed(() => items.value.find((item) => item.key === selectedKey.value) ?? null);

watch(
  items,
  (list) => {
    if (list.length === 0) return;
    if (!selectedKey.value || !list.some((item) => item.key === selectedKey.value)) {
      selectedKey.value = list[0].key;
    }
  },
  { immediate: true },
);

const seriesOptions = computed(() => {
  const counts = new Map<string, number>();
  for (const a of items.value) counts.set(a.amiiboSeries, (counts.get(a.amiiboSeries) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, count]) => {
      const zh = getZhSeries(value);
      return { value, label: `${zh === value ? value : zh} · ${count}` };
    });
});

const gameOptions = computed(() => {
  const counts = new Map<string, number>();
  for (const a of items.value) counts.set(a.gameSeries, (counts.get(a.gameSeries) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, count]) => {
      const zh = getZhSeries(value);
      return { value, label: `${zh === value ? value : zh} · ${count}` };
    });
});

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  const status = statusFilter.value;
  return items.value.filter((a) => {
    if (seriesFilter.value !== 'all' && a.amiiboSeries !== seriesFilter.value) return false;
    if (gameFilter.value !== 'all' && a.gameSeries !== gameFilter.value) return false;
    const bound = Boolean(progressState.bindings[a.key]);
    const favorite = Boolean(progressState.progress[a.key]?.favorite);
    if (status === 'bound' && !bound) return false;
    if (status === 'unbound' && bound) return false;
    if (status === 'favorite' && !favorite) return false;
    if (q) {
      const haystack = `${a.name}\n${getZhName(a)}\n${a.key}\n${a.head}\n${a.tail}\n${a.amiiboSeries}\n${getZhSeries(a.amiiboSeries)}\n${a.character}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
});

const visibleItems = computed(() => filtered.value.slice(0, visibleLimit.value));
const remaining = computed(() => Math.max(0, filtered.value.length - visibleItems.value.length));

watch([search, seriesFilter, gameFilter, statusFilter], () => {
  visibleLimit.value = 120;
});

function resetFilters(): void {
  search.value = '';
  seriesFilter.value = 'all';
  gameFilter.value = 'all';
  statusFilter.value = 'all';
}

async function onRefresh(): Promise<void> {
  const ok = await refreshCatalog();
  if (ok) {
    pushToast('success', '图鉴已刷新', `${catalogState.items.length} 条 · ${sourceLabel(catalogState.source)}`);
  }
}

function loadMore(): void {
  visibleLimit.value += 120;
}

/* ------------------------------ selection etc. ---------------------------- */

function onSelect(amiibo: Amiibo): void {
  const changed = selectedKey.value !== amiibo.key;
  selectedKey.value = amiibo.key;
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1279px)').matches) {
    mobileDetailOpen.value = true;
  }
  if (changed && settings.autoIncrementOnSelect) {
    void incrementCount(amiibo.key);
  }
}

function onToggleFavorite(amiibo: Amiibo): void {
  void toggleFavorite(amiibo.key);
}

/* -------------------------------- modals ---------------------------------- */

const bindModal = reactive({
  open: false,
  card: null as Amiibo | null,
  mode: 'fixed' as DeviceMode,
});

const guidance = reactive({
  open: false,
  tone: 'info' as 'info' | 'warn' | 'success',
  title: '',
  subtitle: '',
  path: '',
  steps: [] as string[],
});

function showGuidance(patch: { tone: 'info' | 'warn' | 'success'; title: string; subtitle?: string; path?: string; steps: string[] }): void {
  guidance.tone = patch.tone;
  guidance.title = patch.title;
  guidance.subtitle = patch.subtitle ?? '';
  guidance.path = patch.path ?? '';
  guidance.steps = patch.steps;
  guidance.open = true;
}

function ensureConnected(): boolean {
  if (deviceState.status === 'connected') return true;
  pushToast('warning', '尚未连接设备', '请先连接 Pixl.js（蓝牙）或启用 Demo 模式。');
  return false;
}

function openBind(card: Amiibo, mode: DeviceMode): void {
  if (!ensureConnected()) return;
  bindModal.card = card;
  bindModal.mode = mode;
  bindModal.open = true;
}

function actualFixedPath(key: string, entryName?: string): string {
  const base = fixedPathHint(key);
  if (!entryName) return base;
  const index = base.lastIndexOf('/');
  return index >= 0 ? `${base.slice(0, index + 1)}${entryName}` : base;
}

function showFixedExistsGuidance(card: Amiibo, path: string, size?: number): void {
  showGuidance({
    tone: 'warn',
    title: '固定卡已存在 · 请在 OLED 上使用',
    subtitle: `${getZhName(card)}${size ? ` · ${size}B` : ''}`,
    path,
    steps: [
      '原文件未做任何修改：检测到同名文件后，本工具不会发送任何写入指令。',
      '在 Pixl.js OLED 上打开文件列表，选中该路径对应的卡片 / 文件。',
      '确认已关闭 Auto Rand. / Auto Randomize（自动随机化），保持固定 UID。',
      '《斯普拉遁》《大乱斗》等写进度游戏请直接使用这张卡；切卡前等待 Switch 完成写入及 Pixl.js 回写落盘。',
    ],
  });
}

function showTempGuidance(card: Amiibo, result: TempWriteResult): void {
  showGuidance({
    tone: 'success',
    title: '临时新卡已写入',
    subtitle: `${getZhName(card)} · ${result.size}B`,
    path: result.path,
    steps: [
      '仅写入根目录 _temp_spin.bin，未触碰 Fixed 目录，也未修改任何固定卡绑定。',
      ...(result.sizeNote ? [result.sizeNote] : []),
      '《塞尔达》突破每日一次限制：请在 Pixl.js OLED 上选中该文件并开启 Auto Rand.（自动随机 UUID）。',
      '《斯普拉遁》《大乱斗》等写进度游戏请使用固定卡模式，避免临时覆盖导致丢档。',
      '使用后请等待 Switch 完成写入及 Pixl.js 回写落盘，再切换其他卡片或模式。',
    ],
  });
}

async function onUseFixed(card: Amiibo): Promise<void> {
  if (!ensureConnected()) return;
  const res = await checkFixedFile(card);
  if (!res) return;
  if (!res.listed) {
    showGuidance({
      tone: 'info',
      title: '尚未取得 Fixed 目录列表',
      subtitle: `${getZhName(card)} · 未作任何绑定变更`,
      steps: [
        '0x16 未返回目录列表（设备上可能尚无 Fixed 目录，或设备未正常响应）。',
        '本地绑定状态、累计刷卡次数、每日记录与收藏均保持不变。',
        '首次使用固定卡：请点击「绑定固定卡」上传合法 .bin，网页会自动用 0x17 创建 Fixed 目录。',
      ],
    });
    return;
  }
  if (res.exists && res.entry) {
    showFixedExistsGuidance(card, actualFixedPath(card.key, res.entry.name), res.entry.size);
    return;
  }
  showGuidance({
    tone: 'warn',
    title: '设备上已找不到固定卡文件',
    subtitle: getZhName(card),
    steps: [
      '已根据 0x16 实际目录解除该卡的固定绑定（bound = false）。',
      '本地累计刷卡次数、每日记录与收藏状态完整保留，未被删除。',
      '请重新选择合法 .bin 并点击「绑定固定卡」，重新上传到 Fixed 路径。',
    ],
  });
}

function onBound(_result: UploadFixedResult): void {
  bindModal.open = false;
}

function onTempWritten(payload: { card: Amiibo; result: TempWriteResult }): void {
  bindModal.open = false;
  showTempGuidance(payload.card, payload.result);
}

function onUseExistingFromBind(payload: { card: Amiibo; path: string; size?: number }): void {
  bindModal.open = false;
  showFixedExistsGuidance(payload.card, payload.path, payload.size);
}

/* --------------------------------- mount ---------------------------------- */

onMounted(() => {
  void initCatalog();
  void (async () => {
    await loadProgressStore();
    await restoreKeyRetail();
    if (settings.demoMode && deviceState.status === 'disconnected') {
      void connectDemo();
    }
  })();
});
</script>

<template>
  <div class="relative min-h-screen">
    <div class="stage-backdrop" aria-hidden="true" />

    <div class="relative z-10">
      <TopBar @open-settings="settingsOpen = true" @open-backup="backupOpen = true" />

      <main class="mx-auto w-full max-w-[1680px] px-3 pb-24 pt-4 sm:px-5">
        <div class="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_400px] 2xl:grid-cols-[minmax(0,1fr)_440px]">
          <!-- Collection -->
          <section class="min-w-0 space-y-3">
            <CatalogFilters
              v-model:search="search"
              v-model:series="seriesFilter"
              v-model:game="gameFilter"
              v-model:status="statusFilter"
              :series-options="seriesOptions"
              :game-options="gameOptions"
              :result-count="filtered.length"
              :total-count="items.length"
              :source-label="sourceLabel(catalogState.source)"
              :fetched-at="catalogState.fetchedAt"
              :loading="catalogState.loading"
              :error="catalogState.error"
              @refresh="onRefresh"
              @reset="resetFilters"
            />

            <div
              v-if="visibleItems.length > 0"
              class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6"
            >
              <AmiiboCard
                v-for="item in visibleItems"
                :key="item.key"
                :amiibo="item"
                :selected="selectedKey === item.key"
                :bound="Boolean(progressState.bindings[item.key])"
                :favorite="Boolean(progressState.progress[item.key]?.favorite)"
                :count="progressState.progress[item.key]?.count ?? 0"
                @select="onSelect"
                @toggle-favorite="onToggleFavorite"
              />
            </div>

            <div v-else class="panel flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
              <SearchX :size="30" class="text-zinc-600" />
              <p class="text-sm font-medium text-zinc-300">没有匹配的 amiibo</p>
              <p class="text-xs text-zinc-500">试试清空搜索词或放宽筛选条件。</p>
              <button type="button" class="btn-outline btn-xs mt-1" @click="resetFilters">重置筛选</button>
            </div>

            <div v-if="remaining > 0" class="flex justify-center pt-1">
              <button type="button" class="btn-soft text-xs" @click="loadMore">
                <ChevronDown :size="14" />
                显示更多（剩余 {{ remaining }} 张）
              </button>
            </div>

            <p v-if="visibleItems.length > 0" class="pt-1 text-center text-[11px] text-zinc-600">
              已显示 {{ visibleItems.length }} / {{ filtered.length }} 张 · 图鉴共 {{ items.length }} 条 · 图片懒加载并逐级降级
            </p>
          </section>

          <!-- Desktop showcase detail -->
          <aside class="hidden xl:block">
            <div class="sticky top-[76px] max-h-[calc(100vh-92px)] overflow-y-auto overflow-x-hidden rounded-2xl">
              <DetailPanel
                :amiibo="selected"
                @bind-fixed="openBind($event, 'fixed')"
                @write-temp="openBind($event, 'temp')"
                @use-fixed="onUseFixed"
              />
            </div>
          </aside>
        </div>
      </main>

      <!-- Mobile / tablet detail drawer -->
      <Transition name="fade">
        <div
          v-if="mobileDetailOpen"
          class="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm xl:hidden"
          aria-hidden="true"
          @click="mobileDetailOpen = false"
        />
      </Transition>
      <Transition name="drawer">
        <div
          v-if="mobileDetailOpen"
          class="fixed right-0 top-0 z-40 h-full w-full max-w-md overflow-y-auto border-l border-white/[0.08] bg-[#07070c] shadow-2xl xl:hidden"
        >
          <DetailPanel
            :amiibo="selected"
            mobile
            @close="mobileDetailOpen = false"
            @bind-fixed="openBind($event, 'fixed')"
            @write-temp="openBind($event, 'temp')"
            @use-fixed="onUseFixed"
          />
        </div>
      </Transition>

      <!-- Modals -->
      <SettingsModal :open="settingsOpen" @close="settingsOpen = false" />
      <BackupModal :open="backupOpen" @close="backupOpen = false" />
      <BindModal
        :open="bindModal.open"
        :card="bindModal.card"
        :mode="bindModal.mode"
        @close="bindModal.open = false"
        @bound="onBound"
        @temp-written="onTempWritten"
        @use-existing="onUseExistingFromBind"
      />
      <GuidanceModal
        :open="guidance.open"
        :tone="guidance.tone"
        :title="guidance.title"
        :subtitle="guidance.subtitle"
        :path="guidance.path"
        :steps="guidance.steps"
        @close="guidance.open = false"
      />

      <Toasts />
    </div>
  </div>
</template>
