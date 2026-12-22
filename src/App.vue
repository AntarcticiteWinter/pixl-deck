<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ChevronDown, ListChecks, SearchX, Sparkles } from 'lucide-vue-next';
import TopBar from './components/TopBar.vue';
import ThemePattern from './components/ThemePattern.vue';
import CatalogFilters from './components/CatalogFilters.vue';
import AmiiboCard from './components/AmiiboCard.vue';
import DetailPanel from './components/DetailPanel.vue';
import BindModal from './components/BindModal.vue';
import SettingsModal from './components/SettingsModal.vue';
import BackupModal from './components/BackupModal.vue';
import GuidanceModal from './components/GuidanceModal.vue';
import CustomCardModal from './components/CustomCardModal.vue';
import ClaimModal, { type ClaimOutcome } from './components/ClaimModal.vue';
import BatchWriteModal from './components/BatchWriteModal.vue';
import UseCardModal from './components/UseCardModal.vue';
import OnboardingGuideModal from './components/OnboardingGuideModal.vue';
import Toasts from './components/Toasts.vue';
import type { Amiibo, DeviceMode } from './types';
import type { TempWriteResult, UploadFixedResult } from './services/ble/library';
import type { BatchRunResult } from './services/ble/batch';
import { catalogState, initCatalog, refreshCatalog, sourceLabel } from './stores/catalog';
import { settings, updateSettings } from './stores/settings';
import { getZhName, getZhSeries } from './services/rewards';
import { sortAmiibos } from './services/amiibo/sort';
import type { AmiiboSortKey } from './types';
import { incrementCount, loadProgressStore, progressState, toggleFavorite } from './stores/progress';
import {
  checkFixedFile,
  connectDemo,
  deviceState,
  fixedPathHint,
  generateFixedFromKey,
  generateTempFromKey,
} from './stores/device';
import { restoreKeyRetail } from './stores/keyRetail';
import { pushToast } from './stores/toasts';
import { getCryptoSupport } from './services/amiibo/keyGenerator';

/* ------------------------------ catalog state ----------------------------- */

const items = computed(() => catalogState.items);

/** Keys present on the connected device anywhere: Fixed bindings + inventory scan results. */
const ownedKeys = computed(
  () => new Set<string>([...Object.keys(progressState.bindings), ...Object.keys(deviceState.deviceCards)]),
);
function isOwned(key: string): boolean {
  return ownedKeys.value.has(key);
}

const search = ref('');
const seriesFilter = ref('all');
const gameFilter = ref('all');
const statusFilter = ref('all');
/** 排序方式持久化在 settings（localStorage: pixldeck:settings:v1）。 */
const sortBy = computed<AmiiboSortKey>({
  get: () => settings.sortBy,
  set: (value) => updateSettings({ sortBy: value }),
});
const visibleLimit = ref(120);

const selectedKey = ref<string | null>(null);
const mobileDetailOpen = ref(false);
const settingsOpen = ref(false);
const backupOpen = ref(false);
const customModalOpen = ref(false);
const claimModalOpen = ref(false);
const useCardOpen = ref(false);
const guideOpen = ref(false);
const guideFirstRun = ref(false);

/* ------------------------------ batch selection --------------------------- */
const batchMode = ref(false);
const batchModalOpen = ref(false);
const selectedBatchKeys = ref<Set<string>>(new Set());
const QUICK_SERIES_ORDER = ['Legend Of Zelda', 'Splatoon', 'Animal Crossing', 'Super Smash Bros.', 'Super Mario Bros.', 'Super Mario'];

const batchCards = computed(() => items.value.filter((item) => selectedBatchKeys.value.has(item.key)));
const unownedFiltered = computed(() => filtered.value.filter((a) => !isOwned(a.key)));
const unownedFilteredCount = computed(() => unownedFiltered.value.length);
const quickSeries = computed(() => {
  const counts = new Map<string, number>();
  for (const a of items.value) {
    if (isOwned(a.key)) continue;
    counts.set(a.amiiboSeries, (counts.get(a.amiiboSeries) ?? 0) + 1);
  }
  const out: Array<{ value: string; label: string; count: number }> = [];
  for (const value of QUICK_SERIES_ORDER) {
    if (counts.has(value)) out.push({ value, label: getZhSeries(value), count: counts.get(value) ?? 0 });
  }
  return out;
});

function isChecked(key: string): boolean {
  return selectedBatchKeys.value.has(key);
}

function toggleBatchMode(): void {
  batchMode.value = !batchMode.value;
  if (!batchMode.value) {
    selectedBatchKeys.value = new Set();
    batchModalOpen.value = false;
  }
}

function toggleCheck(amiibo: Amiibo): void {
  if (isOwned(amiibo.key)) return;
  const next = new Set(selectedBatchKeys.value);
  if (next.has(amiibo.key)) next.delete(amiibo.key);
  else next.add(amiibo.key);
  selectedBatchKeys.value = next;
}

function selectUnownedInFilter(): void {
  const next = new Set(selectedBatchKeys.value);
  for (const a of unownedFiltered.value) next.add(a.key);
  selectedBatchKeys.value = next;
  if (unownedFiltered.value.length === 0) {
    pushToast('info', '当前筛选下没有未拥有的卡片', '试试放宽筛选条件，或将绑定状态切换为「未拥有 / 未绑定」。');
  }
}

function selectUnownedBySeries(series: string): void {
  const next = new Set(selectedBatchKeys.value);
  let added = 0;
  for (const a of items.value) {
    if (a.amiiboSeries !== series || isOwned(a.key)) continue;
    if (!next.has(a.key)) {
      next.add(a.key);
      added += 1;
    }
  }
  selectedBatchKeys.value = next;
  if (added === 0) {
    pushToast('info', '该系列没有更多未拥有卡片', `${getZhSeries(series)} 系列的未拥有卡片已全部勾选。`);
  }
}

function clearSelection(): void {
  selectedBatchKeys.value = new Set();
}

function openBatchModal(): void {
  if (batchCards.value.length === 0) {
    pushToast('warning', '尚未选择卡片', '请先勾选至少一张未拥有的卡片，或使用「一键写入未拥有」。');
    return;
  }
  batchModalOpen.value = true;
}

function onWriteUnowned(): void {
  batchMode.value = true;
  selectedBatchKeys.value = new Set(unownedFiltered.value.map((a) => a.key));
  if (unownedFiltered.value.length === 0) {
    pushToast('info', '当前筛选下没有未拥有的卡片', '已开启批量选择，请调整筛选或按系列勾选。');
    return;
  }
  batchModalOpen.value = true;
}

function onBatchDone(_result: BatchRunResult): void {
  // Newly bound keys are pruned from the selection by the bindings watcher below;
  // the modal keeps its own snapshot for "retry failed" / "resume remaining".
}

// Prune cards that became owned (Fixed binding / inventory / batch) from the selection.
watch(
  () => [...Object.keys(progressState.bindings), ...Object.keys(deviceState.deviceCards)],
  (keys) => {
    if (selectedBatchKeys.value.size === 0) return;
    const owned = new Set(keys);
    const next = new Set([...selectedBatchKeys.value].filter((key) => !owned.has(key)));
    if (next.size !== selectedBatchKeys.value.size) selectedBatchKeys.value = next;
  },
);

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
  const matched = items.value.filter((a) => {
    if (seriesFilter.value !== 'all' && a.amiiboSeries !== seriesFilter.value) return false;
    if (gameFilter.value !== 'all' && a.gameSeries !== gameFilter.value) return false;
    const bound = Boolean(progressState.bindings[a.key]);
    const owned = isOwned(a.key);
    const favorite = Boolean(progressState.progress[a.key]?.favorite);
    if (status === 'bound' && !bound) return false;
    if (status === 'owned' && !owned) return false;
    if (status === 'unbound' && owned) return false;
    if (status === 'favorite' && !favorite) return false;
    if (status === 'custom' && a.source !== 'custom') return false;
    if (q) {
      const haystack = `${a.name}\n${getZhName(a)}\n${a.key}\n${a.head}\n${a.tail}\n${a.amiiboSeries}\n${getZhSeries(a.amiiboSeries)}\n${a.character}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
  return sortAmiibos(matched, sortBy.value, {
    bindings: progressState.bindings,
    progress: progressState.progress,
  });
});

const visibleItems = computed(() => filtered.value.slice(0, visibleLimit.value));
const remaining = computed(() => Math.max(0, filtered.value.length - visibleItems.value.length));

watch([search, seriesFilter, gameFilter, statusFilter, sortBy], () => {
  visibleLimit.value = 120;
});

function resetFilters(): void {
  search.value = '';
  seriesFilter.value = 'all';
  gameFilter.value = 'all';
  statusFilter.value = 'all';
  sortBy.value = 'recommended';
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

function openUseCard(card: Amiibo | null = selected.value): void {
  if (card && selectedKey.value !== card.key) selectedKey.value = card.key;
  useCardOpen.value = true;
}

function onSelect(amiibo: Amiibo): void {
  const changed = selectedKey.value !== amiibo.key;
  selectedKey.value = amiibo.key;
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1279px)').matches) {
    mobileDetailOpen.value = true;
  }
  if (changed && settings.autoIncrementOnSelect) {
    void incrementCount(amiibo.key);
  }
  // Clicking a card opens the clear "use this card" dialog (direct push / fixed / temp + steps).
  useCardOpen.value = true;
}

function onUseModalBind(card: Amiibo, mode: DeviceMode): void {
  useCardOpen.value = false;
  openBind(card, mode);
}

function onUseModalUseFixed(card: Amiibo): void {
  useCardOpen.value = false;
  void onUseFixed(card);
}

function openGuide(firstRun = false): void {
  guideFirstRun.value = firstRun;
  guideOpen.value = true;
}

function closeGuide(): void {
  guideOpen.value = false;
  guideFirstRun.value = false;
  if (!settings.guideSeen) updateSettings({ guideSeen: true });
}

function onUseModalOpenGuide(): void {
  useCardOpen.value = false;
  openGuide(false);
}

function onSettingsOpenGuide(): void {
  settingsOpen.value = false;
  openGuide(false);
}

function onToggleFavorite(amiibo: Amiibo): void {
  void toggleFavorite(amiibo.key);
}

/* -------------------------------- modals ---------------------------------- */

const bindModal = reactive({
  open: false,
  card: null as Amiibo | null,
  mode: 'fixed' as DeviceMode,
  initialFile: null as File | null,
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

function openBind(card: Amiibo, mode: DeviceMode, initialFile: File | null = null): void {
  if (!ensureConnected()) return;
  bindModal.card = card;
  bindModal.mode = mode;
  bindModal.initialFile = initialFile;
  bindModal.open = true;
}

function closeBindModal(): void {
  bindModal.open = false;
  bindModal.initialFile = null;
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
  closeBindModal();
}

function onTempWritten(payload: { card: Amiibo; result: TempWriteResult }): void {
  closeBindModal();
  showTempGuidance(payload.card, payload.result);
}

function onUseExistingFromBind(payload: { card: Amiibo; path: string; size?: number }): void {
  closeBindModal();
  showFixedExistsGuidance(payload.card, payload.path, payload.size);
}

/* --------------------------- local key generation ------------------------- */

async function onGenerateFixed(card: Amiibo): Promise<void> {
  if (!ensureConnected()) return;
  const outcome = await generateFixedFromKey(card);
  if (outcome.ok) return; // success toast (UID/BCC/path) already emitted by store
  if (outcome.reason === 'exists') {
    const presence = deviceState.fixedPresence[card.key];
    const size = presence?.size ?? progressState.bindings[card.key]?.size;
    showFixedExistsGuidance(card, actualFixedPath(card.key, presence?.name), size);
  }
}

async function onGenerateTemp(card: Amiibo): Promise<void> {
  if (!ensureConnected()) return;
  const outcome = await generateTempFromKey(card);
  if (outcome.ok) showTempGuidance(card, outcome.result);
}

/* ------------------------------ custom cards ------------------------------ */

function onCustomPreview(card: Amiibo): void {
  selectedKey.value = card.key;
}

function onCustomSaved(card: Amiibo): void {
  selectedKey.value = card.key;
}

function onCustomJump(card: Amiibo): void {
  selectedKey.value = card.key;
  customModalOpen.value = false;
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1279px)').matches) {
    mobileDetailOpen.value = true;
  }
}

function onCustomBindExisting(payload: { card: Amiibo; file: File }): void {
  const { card, file } = payload;
  customModalOpen.value = false;
  selectedKey.value = card.key;
  if (!ensureConnected()) return;
  if (progressState.bindings[card.key]) {
    void onUseFixed(card);
    return;
  }
  bindModal.card = card;
  bindModal.mode = 'fixed';
  bindModal.initialFile = file;
  bindModal.open = true;
}

/* -------------------------------- claiming -------------------------------- */

function openClaimModal(): void {
  if (!ensureConnected()) return;
  claimModalOpen.value = true;
}

function onBindOpenClaim(): void {
  closeBindModal();
  claimModalOpen.value = true;
}

function onClaimDone(payload: { card: Amiibo; outcome: ClaimOutcome; path?: string }): void {
  claimModalOpen.value = false;
  const card = payload.card;
  selectedKey.value = card.key;
  const presence = deviceState.fixedPresence[card.key];
  const size = presence?.size ?? progressState.bindings[card.key]?.size;
  const path = payload.path ?? actualFixedPath(card.key, presence?.name);
  showFixedExistsGuidance(card, path, size);
}

/* --------------------------------- mount ---------------------------------- */

onMounted(() => {
  void initCatalog();
  // First visit: explain the AmiiboLink setup + usage steps before anything else gets confusing.
  if (!settings.guideSeen) {
    window.setTimeout(() => {
      if (!settings.guideSeen && !useCardOpen.value) openGuide(true);
    }, 550);
  }
  const cryptoSupport = getCryptoSupport();
  if (!cryptoSupport.ok) {
    pushToast('warning', '当前为非安全上下文', cryptoSupport.reason, 10000);
  }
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
    <div class="stage-backdrop" aria-hidden="true">
      <ThemePattern uid="page-bg" variant="page" />
    </div>

    <div class="relative z-10">
      <TopBar
        @open-settings="settingsOpen = true"
        @open-backup="backupOpen = true"
        @open-claim="openClaimModal"
        @open-direct="openUseCard(selected)"
        @open-guide="openGuide(false)"
      />

      <main class="mx-auto w-full max-w-[1680px] px-3 pt-4 sm:px-5" :class="batchMode ? 'pb-44' : 'pb-24'">
        <div class="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_400px] 2xl:grid-cols-[minmax(0,1fr)_440px]">
          <!-- Collection -->
          <section class="min-w-0 space-y-3">
            <CatalogFilters
              v-model:search="search"
              v-model:series="seriesFilter"
              v-model:game="gameFilter"
              v-model:status="statusFilter"
              v-model:sort="sortBy"
              :series-options="seriesOptions"
              :game-options="gameOptions"
              :result-count="filtered.length"
              :total-count="items.length"
              :source-label="sourceLabel(catalogState.source)"
              :fetched-at="catalogState.fetchedAt"
              :loading="catalogState.loading"
              :error="catalogState.error"
              :batch-mode="batchMode"
              :unowned-count="unownedFilteredCount"
              :selected-count="selectedBatchKeys.size"
              :quick-series="quickSeries"
              @refresh="onRefresh"
              @reset="resetFilters"
              @add-custom="customModalOpen = true"
              @toggle-batch="toggleBatchMode"
              @select-unowned="selectUnownedInFilter"
              @select-series="selectUnownedBySeries"
              @clear-selection="clearSelection"
              @write-unowned="onWriteUnowned"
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
                :owned="Boolean(deviceState.deviceCards[item.key])"
                :favorite="Boolean(progressState.progress[item.key]?.favorite)"
                :count="progressState.progress[item.key]?.count ?? 0"
                :batch-mode="batchMode"
                :checked="isChecked(item.key)"
                @select="onSelect"
                @toggle-favorite="onToggleFavorite"
                @toggle-check="toggleCheck"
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
                @generate-fixed="onGenerateFixed"
                @generate-temp="onGenerateTemp"
                @direct-push="openUseCard($event)"
              />
            </div>
          </aside>
        </div>
      </main>

      <footer class="relative z-10 px-4 pb-6 pt-1 text-center text-[10px] leading-relaxed text-zinc-600">
        © 2026 AntarcticiteWinter · 非商业项目（<a
          href="https://polyformproject.org/licenses/noncommercial/1.0.0"
          target="_blank"
          rel="noopener noreferrer"
          class="transition hover:text-zinc-400"
        >PolyForm Noncommercial 1.0.0</a>）
      </footer>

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
          class="drawer-surface fixed right-0 top-0 z-40 h-full w-full max-w-md overflow-y-auto border-l shadow-2xl xl:hidden"
        >
          <DetailPanel
            :amiibo="selected"
            mobile
            @close="mobileDetailOpen = false"
            @bind-fixed="openBind($event, 'fixed')"
            @write-temp="openBind($event, 'temp')"
            @use-fixed="onUseFixed"
            @generate-fixed="onGenerateFixed"
            @generate-temp="onGenerateTemp"
            @direct-push="openUseCard($event)"
          />
        </div>
      </Transition>

      <!-- Modals -->
      <SettingsModal :open="settingsOpen" @close="settingsOpen = false" @open-guide="onSettingsOpenGuide" />
      <BackupModal :open="backupOpen" @close="backupOpen = false" />
      <BindModal
        :open="bindModal.open"
        :card="bindModal.card"
        :mode="bindModal.mode"
        :initial-file="bindModal.initialFile"
        @close="closeBindModal"
        @bound="onBound"
        @temp-written="onTempWritten"
        @use-existing="onUseExistingFromBind"
        @open-claim="onBindOpenClaim"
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
      <CustomCardModal
        :open="customModalOpen"
        @close="customModalOpen = false"
        @preview="onCustomPreview"
        @jump="onCustomJump"
        @saved="onCustomSaved"
        @bind-existing="onCustomBindExisting"
      />
      <ClaimModal :open="claimModalOpen" @close="claimModalOpen = false" @done="onClaimDone" />

      <!-- Floating batch action bar -->
      <Transition name="fade">
        <div
          v-if="batchMode"
          class="batch-bar fixed inset-x-0 bottom-4 z-30 mx-auto flex w-[min(46rem,calc(100vw-1.5rem))] flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-3 backdrop-blur-xl"
        >
          <span class="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-100">
            <ListChecks :size="16" class="text-accent" />
            已选 {{ batchCards.length }} 张
          </span>
          <span class="font-mono text-[11px] text-zinc-400">预计占用 ≈ {{ batchCards.length * 4 }} KB</span>
          <span class="hidden text-[10px] text-zinc-500 sm:inline">4 KB 簇保守估算 · 已绑定 / V3 写入时自动跳过</span>
          <div class="ml-auto flex items-center gap-2">
            <button type="button" class="btn-soft btn-xs" :disabled="batchCards.length === 0" @click="clearSelection">清空</button>
            <button type="button" class="btn-primary btn-xs sm:text-sm" :disabled="batchCards.length === 0" @click="openBatchModal">
              <Sparkles :size="14" />
              批量生成并写入 Pixl.js
            </button>
          </div>
        </div>
      </Transition>

      <BatchWriteModal :open="batchModalOpen" :cards="batchCards" @close="batchModalOpen = false" @done="onBatchDone" />

      <UseCardModal
        :open="useCardOpen"
        :card="selected"
        @close="useCardOpen = false"
        @bind="onUseModalBind"
        @use-fixed="onUseModalUseFixed"
        @open-guide="onUseModalOpenGuide"
      />
      <OnboardingGuideModal :open="guideOpen" :first-run="guideFirstRun" @close="closeGuide" />

      <Toasts />
    </div>
  </div>
</template>
