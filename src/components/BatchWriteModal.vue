<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  CircleSlash,
  HardDrive,
  Info,
  ListChecks,
  Loader2,
  ShieldCheck,
  Sparkles,
  StopCircle,
  XCircle,
} from 'lucide-vue-next';
import type { Amiibo } from '../types';
import BaseModal from './BaseModal.vue';
import KeyImportPanel from './KeyImportPanel.vue';
import { keyRetailState } from '../stores/keyRetail';
import { progressState } from '../stores/progress';
import {
  batchState,
  deviceState,
  requestBatchStop,
  resetBatchView,
  runBatchWriteFixed,
} from '../stores/device';
import { pushToast } from '../stores/toasts';
import {
  FIXED_CLUSTER_BYTES,
  formatKb,
  planBatchWrite,
  toBatchInput,
  type BatchRunResult,
} from '../services/ble/batch';
import { formatBytes } from '../utils/format';

const props = defineProps<{ open: boolean; cards: Amiibo[] }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'done', result: BatchRunResult): void }>();

const skipV3 = ref(true);
const initialCards = ref<Amiibo[]>([]);
/** Cards for the current (or next retry) batch — used for the space pre-check. */
const targetCards = ref<Amiibo[]>([]);

const isConnected = computed(() => deviceState.status === 'connected');
const keyLoaded = computed(() => keyRetailState.loaded);
const running = computed(() => batchState.running);
const cancelling = computed(() => running.value && deviceState.busyLabel.includes('安全停止'));
const freeBytes = computed(() => deviceState.drive?.freeBytes ?? 0);

const knownBoundKeys = computed(() => {
  const keys = new Set<string>(Object.keys(progressState.bindings));
  for (const [key, presence] of Object.entries(deviceState.fixedPresence)) {
    if (presence.exists) keys.add(key);
  }
  return keys;
});

const plan = computed(() =>
  planBatchWrite({
    cards: targetCards.value.map((card) => toBatchInput(card)),
    skipV3: skipV3.value,
    knownBoundKeys: knownBoundKeys.value,
    freeBytes: freeBytes.value,
  }),
);

const selectedCount = computed(() => initialCards.value.length);
const selectedBytes = computed(() => selectedCount.value * FIXED_CLUSTER_BYTES);
const progressPercent = computed(() =>
  batchState.total > 0 ? Math.round((Math.min(batchState.completed, batchState.total) / batchState.total) * 100) : 0,
);
const hasResult = computed(() => batchState.done && batchState.items.length > 0);
const failedItems = computed(() => batchState.items.filter((i) => i.status === 'failed'));
const remainingCards = computed(() =>
  targetCards.value.filter((card) => {
    const item = batchState.items.find((i) => i.key === card.key);
    return !item || item.status === 'failed' || item.status === 'not-run' || item.status === 'pending';
  }),
);
const failedCards = computed(() =>
  targetCards.value.filter((card) => failedItems.value.some((item) => item.key === card.key)),
);
const canStart = computed(
  () => isConnected.value && keyLoaded.value && !running.value && plan.value.ok && targetCards.value.length > 0,
);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    skipV3.value = true;
    initialCards.value = [...props.cards];
    targetCards.value = [...props.cards];
    resetBatchView();
  },
);

function statusLabel(status: string): string {
  switch (status) {
    case 'written':
      return '已写入';
    case 'skipped-exists':
      return '已存在·跳过';
    case 'skipped-v3':
      return 'V3·跳过';
    case 'failed':
      return '失败';
    case 'not-run':
      return '未执行';
    default:
      return '待处理';
  }
}

function statusClass(status: string): string {
  if (status === 'written') return 'text-emerald-300';
  if (status === 'skipped-exists' || status === 'skipped-v3') return 'text-amber-200/90';
  if (status === 'failed') return 'text-rose-300';
  return 'text-zinc-500';
}

async function run(cards: Amiibo[]): Promise<void> {
  if (running.value) return;
  if (!isConnected.value) {
    pushToast('warning', '尚未连接设备', '请先关闭弹窗并连接 Pixl.js，或启用 Demo 模式。');
    return;
  }
  if (!keyLoaded.value) {
    pushToast('warning', '尚未加载 key_retail.bin', '请先在本弹窗内自动读取或手动导入合法获取的 160B 密钥。');
    return;
  }
  if (cards.length === 0) return;
  targetCards.value = [...cards];
  const outcome = await runBatchWriteFixed(cards, { skipV3: skipV3.value });
  if (outcome.ok) emit('done', outcome.result);
  else if (!outcome.blocked) pushToast('error', '批量写入未执行', outcome.message, 8000);
}

function onStart(): void {
  void run(targetCards.value);
}

function onRetryFailed(): void {
  void run(failedCards.value);
}

function onResumeRemaining(): void {
  void run(remainingCards.value);
}

function onStop(): void {
  requestBatchStop();
  pushToast('info', '已请求安全停止', '当前卡片会完成写入并正常关闭文件句柄后再停止，不会留下半截文件。', 5200);
}

function close(): void {
  if (running.value) return;
  emit('close');
}
</script>

<template>
  <BaseModal
    :open="open"
    title="批量生成并写入 Fixed"
    subtitle="逐张串行 · 写前 0x16 查重 · 已存在绝不覆盖 · 4KB 簇空间预检"
    max-width="max-w-2xl"
    :closable="!running"
    @close="close"
  >
    <div class="space-y-3">
      <!-- Connection requirement -->
      <div
        v-if="!isConnected"
        class="flex gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-3 py-2.5 text-[11px] leading-relaxed text-amber-200/90"
      >
        <AlertTriangle :size="14" class="mt-0.5 shrink-0" />
        <p>
          尚未连接 Pixl.js。请先关闭本弹窗，在顶栏点击「蓝牙连接」或启用「Demo」模式（Demo 可完整跑通批量模拟）后再回来开始。
        </p>
      </div>

      <!-- Key requirement -->
      <section v-if="!keyLoaded && !running" class="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
        <p class="mb-2 text-xs font-semibold text-zinc-200">加载 160B key_retail.bin（纯本地签发新卡）</p>
        <KeyImportPanel />
      </section>
      <div
        v-else-if="keyLoaded"
        class="flex items-center gap-2 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-2 text-[11px] text-emerald-200/90"
      >
        <ShieldCheck :size="14" class="shrink-0" />
        <span>已加载 160B 密钥 · 每张卡都会在浏览器本机生成全新随机 UID（0x04 开头 + BCC0/BCC1）并完成 NTAG215 签名加密，密钥不会上传。</span>
      </div>

      <!-- Summary -->
      <section class="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span class="inline-flex items-center gap-1.5 font-medium text-zinc-200">
            <ListChecks :size="14" class="text-accent" />
            已选 {{ selectedCount }} 张
          </span>
          <span class="font-mono text-[11px] text-zinc-400">预计占用 ≈ {{ formatBytes(selectedBytes) }}（{{ selectedCount }} × 4 KB）</span>
          <span v-if="deviceState.drive" class="ml-auto font-mono text-[11px] text-zinc-500">
            {{ deviceState.drive.label }}: 剩余 {{ formatBytes(freeBytes) }}
          </span>
        </div>
        <div v-if="!hasResult" class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-400">
          <span>本次待写入 <span class="font-mono text-accent">{{ plan.planned.length }}</span> 张（≈ {{ formatBytes(plan.space.neededBytes) }}）</span>
          <span>已绑定跳过 <span class="font-mono text-amber-200/90">{{ plan.skippedKnownBound.length }}</span></span>
          <span>V3 跳过 <span class="font-mono text-amber-200/90">{{ plan.skippedV3.length }}</span></span>
        </div>
        <label class="mt-2.5 flex cursor-pointer items-start gap-2 text-[11px] leading-relaxed text-zinc-300">
          <input v-model="skipV3" type="checkbox" class="mt-0.5 h-3.5 w-3.5 accent-[rgb(var(--accent-rgb))]" :disabled="running || hasResult" />
          <span>跳过含 <span class="font-mono">variant</span> 的 V3 卡片（建议实机先测单张）</span>
        </label>
      </section>

      <!-- Space pre-check -->
      <section
        v-if="!hasResult"
        class="rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed"
        :class="
          plan.ok
            ? 'border-emerald-400/20 bg-emerald-400/[0.05] text-emerald-200/90'
            : 'border-rose-400/30 bg-rose-400/[0.07] text-rose-200'
        "
      >
        <div class="flex items-start gap-2">
          <component :is="plan.ok ? CheckCircle2 : AlertTriangle" :size="14" class="mt-0.5 shrink-0" />
          <div class="min-w-0">
            <p class="font-medium">空间预检：{{ plan.ok ? '通过' : '空间不足，已阻止开始' }}</p>
            <p class="mt-0.5 text-zinc-400">
              计算方式：每张按 4 KB 簇保守估算，设备剩余 {{ formatKb(plan.space.freeBytes) }} − 预留 {{ formatKb(plan.space.reservedBytes) }}（_temp_spin.bin 与文件系统）= 可用 {{ formatKb(plan.space.usableBytes) }}；本次需要 {{ formatKb(plan.space.neededBytes) }}。
            </p>
            <p v-if="!plan.ok" class="mt-0.5">{{ plan.error }}</p>
          </div>
        </div>
      </section>

      <!-- Progress / running -->
      <section v-if="running" class="rounded-xl border border-accent/25 bg-accent/[0.05] p-3">
        <div class="flex items-center gap-2 text-xs text-accent">
          <Loader2 :size="14" class="shrink-0 animate-spin" />
          <span class="font-medium">批量写入中 {{ Math.min(batchState.completed + 1, batchState.total) }} / {{ batchState.total }}</span>
          <span class="ml-auto font-mono text-[11px]">{{ progressPercent }}%</span>
        </div>
        <p class="mt-1.5 truncate text-[11px] text-zinc-300">
          当前：{{ batchState.currentName || '准备下一张…' }}
          <span class="ml-1 font-mono text-[10px] text-zinc-500">{{ batchState.currentKey }}</span>
        </p>
        <div class="mt-2 h-2 overflow-hidden rounded-full bg-black/50">
          <div class="progress-stripe h-full rounded-full transition-[width] duration-150" :style="{ width: `${progressPercent}%` }" />
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <span class="text-emerald-300">成功 {{ batchState.written }}</span>
          <span class="text-amber-200/90">跳过 {{ batchState.skipped }}</span>
          <span class="text-rose-300">失败 {{ batchState.failed }}</span>
          <span class="text-zinc-500">未执行 {{ batchState.remaining }}</span>
          <button type="button" class="btn-danger btn-xs ml-auto" :disabled="cancelling" @click="onStop">
            <Loader2 v-if="cancelling" :size="12" class="animate-spin" />
            <StopCircle v-else :size="12" />
            {{ cancelling ? '正在安全停止…' : '安全停止' }}
          </button>
        </div>
        <p class="mt-2 text-[10px] leading-relaxed text-zinc-500">
          安全停止只会在当前卡片完成写入并通过 0x13 关闭文件句柄后生效，不会损坏半截文件。批量期间请尽量保持 Pixl.js 亮屏、勿远离电脑。
        </p>
      </section>

      <!-- Result summary -->
      <section v-if="hasResult && !running" class="rounded-xl border border-white/[0.07] bg-black/25 p-3">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span class="inline-flex items-center gap-1.5 font-medium text-zinc-200">
            <component :is="batchState.aborted ? XCircle : CircleSlash" :size="14" :class="batchState.aborted ? 'text-rose-300' : 'text-accent'" />
            {{ batchState.aborted ? '批量已中止' : batchState.stopped ? '已安全停止' : '批量写入完成' }}
          </span>
          <span class="ml-auto flex flex-wrap gap-x-3 font-mono text-[11px]">
            <span class="text-emerald-300">成功 {{ batchState.written }}</span>
            <span class="text-amber-200/90">跳过 {{ batchState.skipped }}</span>
            <span class="text-rose-300">失败 {{ batchState.failed }}</span>
            <span class="text-zinc-500">未执行 {{ batchState.remaining }}</span>
          </span>
        </div>
        <p v-if="batchState.stopped" class="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
          已安全停止：已写入的 {{ batchState.written }} 张已保留在设备中，当前卡片已正常关闭文件句柄。下次重新点击即可自动跳过已存在卡片续传。
        </p>
        <p v-if="batchState.aborted" class="mt-1.5 text-[11px] leading-relaxed text-rose-200/90">
          已写入的 {{ batchState.written }} 张已保留在设备中，下次重新点击即可自动跳过续传。{{ batchState.abortMessage ? `原因：${batchState.abortMessage}` : '' }}
        </p>

        <div v-if="batchState.items.length > 0" class="mt-2.5 max-h-52 space-y-1 overflow-y-auto rounded-lg border border-white/[0.05] bg-black/25 p-1.5">
          <div
            v-for="item in batchState.items"
            :key="item.key"
            class="flex items-start gap-2 rounded-lg px-2 py-1.5 text-[11px]"
            :class="item.status === 'written' ? 'bg-emerald-400/[0.04]' : 'bg-transparent'"
          >
            <div class="min-w-0 flex-1">
              <p class="truncate text-zinc-200">{{ item.name }} <span class="font-mono text-[10px] text-zinc-500">{{ item.key }}</span></p>
              <p v-if="item.message" class="mt-0.5 break-words text-[10px] leading-relaxed text-zinc-500">{{ item.message }}</p>
              <p v-if="item.metaWarning" class="mt-0.5 break-words text-[10px] leading-relaxed text-amber-300/80">{{ item.metaWarning }}</p>
            </div>
            <span class="shrink-0 text-[10px] font-medium" :class="statusClass(item.status)">
              {{ statusLabel(item.status) }}<template v-if="item.size"> · {{ item.size }}B</template>
            </span>
          </div>
        </div>
      </section>

      <div class="flex items-start gap-2 rounded-xl border border-white/[0.05] bg-white/[0.015] px-3 py-2 text-[10px] leading-relaxed text-zinc-500">
        <Info :size="12" class="mt-0.5 shrink-0" />
        <span>
          逐张串行执行：0x16 大小写不敏感查重（已存在绝不覆盖，记为跳过）→ 本地签发 540B → 0x12/0x15/0x13 写入 → 0x16 写后大小校验 → 可选 0x1A。结束时自动对账 Fixed 目录并记住绑定态。
          写入完成后请等待 Switch 完成写入及 Pixl.js 回写落盘再切卡；V3 卡片请先实机测试单张。
        </span>
      </div>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <p class="min-w-0 flex-1 text-[11px] leading-snug text-zinc-500">
          <template v-if="running">正在写入，请保持设备亮屏与连接。</template>
          <template v-else-if="hasResult && remainingCards.length > 0">已写入卡片受防覆盖保护；可继续处理未完成项或关闭。</template>
          <template v-else-if="hasResult">本次批量已结束，绑定态已与设备对账。</template>
          <template v-else-if="!isConnected">请先连接设备（或启用 Demo）后开始。</template>
          <template v-else-if="!keyLoaded">请先加载 160B key_retail.bin。</template>
          <template v-else-if="!plan.ok">空间不足，请减少勾选或换选单个系列。</template>
          <template v-else>将逐张生成并写入 Fixed，已存在卡片会自动跳过。</template>
        </p>
        <div class="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <button type="button" class="btn-soft btn-xs sm:text-sm" :disabled="running" @click="close">关闭</button>
          <template v-if="!hasResult">
            <button type="button" class="btn-primary btn-xs sm:text-sm" :disabled="!canStart" @click="onStart">
              <Loader2 v-if="running" :size="14" class="animate-spin" />
              <Sparkles v-else :size="14" />
              开始批量写入（{{ plan.planned.length }} 张）
            </button>
          </template>
          <template v-else>
            <button
              v-if="remainingCards.length > 0"
              type="button"
              class="btn-soft btn-xs sm:text-sm"
              :disabled="running || !isConnected || !keyLoaded"
              @click="onResumeRemaining"
            >
              <HardDrive :size="13" />
              继续写入未完成（{{ remainingCards.length }} 张）
            </button>
            <button
              v-if="failedCards.length > 0"
              type="button"
              class="btn-primary btn-xs sm:text-sm"
              :disabled="running || !isConnected || !keyLoaded"
              @click="onRetryFailed"
            >
              <Sparkles :size="13" />
              仅重试失败项（{{ failedCards.length }} 张）
            </button>
          </template>
        </div>
      </div>
    </template>
  </BaseModal>
</template>
