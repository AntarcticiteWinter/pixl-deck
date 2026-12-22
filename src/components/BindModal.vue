<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  HardDrive,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-vue-next';
import type { Amiibo, DeviceMode } from '../types';
import BaseModal from './BaseModal.vue';
import KeyImportPanel from './KeyImportPanel.vue';
import type { DeviceBinCandidate, TempWriteResult, UploadFixedResult } from '../services/ble/library';
import { isFirmwareBelow } from '../services/ble/library';
import { COMMON_NTAG215_SIZES } from '../services/ble/protocol';
import { getZhName } from '../services/rewards';
import { progressState } from '../stores/progress';
import { keyRetailState } from '../stores/keyRetail';
import {
  bindFixedCard,
  checkFixedFile,
  deviceState,
  fixedPathHint,
  generateFixedFromKey,
  generateTempFromKey,
  scanDeviceBins,
  tempPathHint,
  writeTempCard,
  type BinSource,
} from '../stores/device';
import { pushToast } from '../stores/toasts';
import { formatBytes } from '../utils/format';

const props = withDefaults(
  defineProps<{
    open: boolean;
    card: Amiibo | null;
    mode: DeviceMode;
    /** Optional .bin chosen from the custom-card flow; prefilled into the local source tab. */
    initialFile?: File | null;
  }>(),
  { initialFile: null },
);

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'bound', payload: UploadFixedResult): void;
  (e: 'temp-written', payload: { card: Amiibo; result: TempWriteResult }): void;
  (e: 'use-existing', payload: { card: Amiibo; path: string; size?: number }): void;
  (e: 'open-claim'): void;
}>();

const tab = ref<'local' | 'device'>('local');
const localFile = ref<File | null>(null);
const localError = ref('');
const dragging = ref(false);
const deviceCandidates = ref<DeviceBinCandidate[]>([]);
const selectedDevicePath = ref('');
const scannedOnce = ref(false);
const scanning = ref(false);
const checking = ref(false);
const genBusy = ref(false);
const existsBlocked = ref<{ name: string; size: number; path: string } | null>(null);

const zhName = computed(() => (props.card ? getZhName(props.card) : ''));
const targetPath = computed(() => {
  if (!props.card) return '';
  return props.mode === 'fixed' ? fixedPathHint(props.card.key) : tempPathHint();
});
const isTemp = computed(() => props.mode === 'temp');

const alreadyBound = computed(() => {
  if (props.mode !== 'fixed' || !props.card) return null;
  return progressState.bindings[props.card.key] ?? null;
});

const existsInfo = computed(() => {
  if (existsBlocked.value) return existsBlocked.value;
  if (alreadyBound.value && props.card) {
    return { name: alreadyBound.value.fileName, size: alreadyBound.value.size, path: fixedPathHint(props.card.key) };
  }
  return null;
});
const fixedBlocked = computed(() => !isTemp.value && Boolean(existsInfo.value));

const selectedCandidate = computed(() => deviceCandidates.value.find((c) => c.path === selectedDevicePath.value) ?? null);
const selectedName = computed(() => (tab.value === 'local' ? localFile.value?.name ?? '' : selectedCandidate.value?.name ?? ''));
const selectedSize = computed(() => (tab.value === 'local' ? localFile.value?.size ?? 0 : selectedCandidate.value?.size ?? 0));
const uncommonSize = computed(
  () => selectedSize.value > 0 && !(COMMON_NTAG215_SIZES as readonly number[]).includes(selectedSize.value),
);

const source = computed<BinSource | null>(() => {
  if (tab.value === 'local') {
    return localFile.value ? { kind: 'local', file: localFile.value } : null;
  }
  const c = selectedCandidate.value;
  return c ? { kind: 'device', path: c.path, name: c.name, size: c.size } : null;
});

const variantBlocked = computed(() => {
  const card = props.card;
  if (!card?.variant) return false;
  const version = deviceState.info?.version;
  return Boolean(version) && isFirmwareBelow(version, '2.16.0');
});

const busyAction = computed(() => checking.value || genBusy.value || deviceState.busy);
const canSubmit = computed(() => Boolean(source.value) && !busyAction.value && !variantBlocked.value);
const progressPercent = computed(() => {
  const p = deviceState.progress;
  if (!p || p.total <= 0) return 0;
  return Math.min(100, Math.round((p.done / p.total) * 100));
});
const submitLabel = computed(() => {
  if (isTemp.value) return '写入 _temp_spin.bin';
  return checking.value ? '正在检查…' : '检查并写入 Fixed';
});
const footerHint = computed(() =>
  isTemp.value ? '临时文件会被覆盖写入；不会触碰 Fixed 目录。' : '写入前会重新用 0x16 检查文件是否存在（大小写不敏感）。',
);

function resetState(): void {
  tab.value = 'local';
  localFile.value = null;
  localError.value = '';
  dragging.value = false;
  deviceCandidates.value = [];
  selectedDevicePath.value = '';
  scannedOnce.value = false;
  scanning.value = false;
  checking.value = false;
  genBusy.value = false;
  existsBlocked.value = null;
}

watch(
  () => [props.open, props.card?.key, props.mode] as const,
  ([open]) => {
    if (!open) return;
    resetState();
    if (props.initialFile) {
      tab.value = 'local';
      setLocalFile(props.initialFile);
    }
  },
);

function setLocalFile(file: File | null): void {
  existsBlocked.value = null;
  localError.value = '';
  if (!file) {
    localFile.value = null;
    return;
  }
  if (!/\.bin$/i.test(file.name)) {
    localError.value = '仅支持 .bin 文件（NTAG215 dump）';
    localFile.value = null;
    return;
  }
  if (file.size === 0) {
    localError.value = '所选文件为空（0 字节）';
    localFile.value = null;
    return;
  }
  localFile.value = file;
}

function onFileInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  setLocalFile(input.files?.[0] ?? null);
  input.value = '';
}

function onDrop(event: DragEvent): void {
  dragging.value = false;
  setLocalFile(event.dataTransfer?.files?.[0] ?? null);
}

async function scan(): Promise<void> {
  if (scanning.value || deviceState.busy) return;
  scanning.value = true;
  try {
    deviceCandidates.value = await scanDeviceBins();
    scannedOnce.value = true;
    selectedDevicePath.value = '';
    if (deviceCandidates.value.length === 0) {
      pushToast('info', '未找到设备上的 .bin 文件', '已扫描根目录、/amiibo 与 /Fixed。');
    }
  } finally {
    scanning.value = false;
  }
}

function onUseExisting(): void {
  if (!props.card) return;
  const size = existsInfo.value?.size;
  emit('use-existing', {
    card: props.card,
    path: fixedPathHint(props.card.key),
    ...(typeof size === 'number' && size > 0 ? { size } : {}),
  });
}

async function onPrimary(): Promise<void> {
  const card = props.card;
  const binSource = source.value;
  if (!card || !binSource || !canSubmit.value) return;

  if (isTemp.value) {
    const outcome = await writeTempCard(card, binSource);
    if (outcome.ok) emit('temp-written', { card, result: outcome.result });
    return;
  }

  // Fixed mode: always perform a FRESH 0x16 existence check right before uploading.
  checking.value = true;
  let presence = null;
  try {
    presence = await checkFixedFile(card);
  } finally {
    checking.value = false;
  }
  if (!presence) return;
  if (presence.listed && presence.exists) {
    existsBlocked.value = {
      name: presence.entry?.name ?? `${card.key}.bin`,
      size: presence.entry?.size ?? 0,
      path: fixedPathHint(card.key),
    };
    pushToast('warning', '固定卡已存在，已禁止覆盖', '原文件未做任何修改，请直接使用该卡片或查看使用步骤。', 7000);
    return;
  }

  const outcome = await bindFixedCard(card, binSource);
  if (outcome.ok) {
    emit('bound', outcome.result);
  } else if (outcome.reason === 'exists') {
    existsBlocked.value = {
      name: `${card.key}.bin`,
      size: existsInfo.value?.size ?? 0,
      path: fixedPathHint(card.key),
    };
  }
}

async function onGenerate(): Promise<void> {
  const card = props.card;
  if (!card || !keyRetailState.loaded || busyAction.value || variantBlocked.value) return;
  genBusy.value = true;
  existsBlocked.value = null;
  try {
    if (isTemp.value) {
      const outcome = await generateTempFromKey(card);
      if (outcome.ok) emit('temp-written', { card, result: outcome.result });
      return;
    }
    const outcome = await generateFixedFromKey(card);
    if (outcome.ok) {
      emit('bound', outcome.result);
    } else if (outcome.reason === 'exists') {
      existsBlocked.value = {
        name: `${card.key}.bin`,
        size: existsInfo.value?.size ?? deviceState.fixedPresence[card.key]?.size ?? 0,
        path: fixedPathHint(card.key),
      };
    }
  } finally {
    genBusy.value = false;
  }
}

function close(): void {
  if (busyAction.value) return;
  emit('close');
}
</script>

<template>
  <BaseModal
    :open="open"
    :title="isTemp ? '写入临时新卡' : '绑定固定卡'"
    :subtitle="card ? `${zhName} · ${card.name}` : ''"
    max-width="max-w-xl"
    :closable="!busyAction"
    @close="close"
  >
    <div v-if="card" class="space-y-3.5">
      <!-- Target path -->
      <div class="rounded-xl border border-white/[0.07] bg-black/35 p-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[10px] uppercase tracking-[0.18em] text-zinc-500">目标路径</span>
          <span class="chip" :class="isTemp ? 'border-amber-400/30 bg-amber-400/10 text-amber-200' : 'border-accent/30 bg-accent/10 text-accent'">
            {{ isTemp ? '临时新卡' : '固定卡' }}
          </span>
        </div>
        <p class="mt-1.5 break-all font-mono text-xs text-accent">{{ targetPath }}</p>
        <p class="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
          {{
            isTemp
              ? '仅写入根目录 _temp_spin.bin（允许覆盖）；绝不读取或修改 Fixed 目录。'
              : '写入前用 0x16 检查该文件是否存在（大小写不敏感）；若已存在，绝不覆盖原存档。'
          }}
        </p>
      </div>

      <!-- Variant gate -->
      <div v-if="variantBlocked" class="flex gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] p-3 text-xs leading-relaxed text-amber-200/90">
        <AlertTriangle :size="15" class="mt-0.5 shrink-0" />
        <p>当前固件 {{ deviceState.info?.version }} 低于 2.16.0，不支持带 variant 的 Amiibo V3 卡片，请先升级 Pixl.js 固件。</p>
      </div>

      <!-- Claim existing device .bin: prominent entry -->
      <button
        type="button"
        class="btn-soft w-full text-xs"
        :disabled="busyAction"
        title="扫描 Pixl.js 现有 .bin，读取 0x54–0x5F 明文 ID 后一键认领并归档绑定"
        @click="emit('open-claim')"
      >
        <Search :size="14" />
        扫描 Pixl.js 现有 .bin 认领绑定
      </button>

      <!-- Fixed file exists / already bound: HARD STOP -->
      <template v-if="fixedBlocked">
        <div class="rounded-xl border border-amber-400/30 bg-amber-400/[0.07] p-3.5">
          <div class="flex gap-2.5">
            <ShieldCheck :size="18" class="mt-0.5 shrink-0 text-amber-300" />
            <div class="min-w-0">
              <p class="text-sm font-semibold text-amber-100">固定卡文件已存在，禁止覆盖</p>
              <p class="mt-1 text-xs leading-relaxed text-amber-200/85">
                <span class="font-mono text-zinc-200">{{ existsInfo?.name }}</span>
                <span v-if="existsInfo?.size">（{{ formatBytes(existsInfo.size) }}）</span>
                已在设备上。本次不会发送任何写入指令，原存档保持原样。
              </p>
              <button type="button" class="btn-outline btn-xs mt-2.5" @click="onUseExisting">
                <ShieldCheck :size="12" />
                查看使用步骤
              </button>
            </div>
          </div>
        </div>
        <p class="text-[11px] leading-relaxed text-zinc-500">
          本工具不提供删除或覆盖固定卡的功能。若该卡片已不再需要，请在实体设备上自行处理后再重新绑定。
        </p>
      </template>

      <!-- Source picker -->
      <template v-else>
        <div class="flex items-center gap-1.5 rounded-xl border border-white/[0.07] bg-black/30 p-1" role="tablist" aria-label="选择 .bin 来源">
          <button
            type="button"
            role="tab"
            class="flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition"
            :class="tab === 'local' ? 'bg-accent text-[#05070a]' : 'text-zinc-400 hover:text-zinc-100'"
            :aria-selected="tab === 'local'"
            @click="tab = 'local'; existsBlocked = null"
          >
            本地 .bin 文件
          </button>
          <button
            type="button"
            role="tab"
            class="flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition"
            :class="tab === 'device' ? 'bg-accent text-[#05070a]' : 'text-zinc-400 hover:text-zinc-100'"
            :aria-selected="tab === 'device'"
            @click="tab = 'device'; existsBlocked = null"
          >
            设备已有 .bin
          </button>
        </div>

        <!-- Local source -->
        <div v-if="tab === 'local'">
          <label
            class="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center transition"
            :class="dragging ? 'border-accent bg-accent/10' : 'border-white/[0.14] bg-black/25 hover:border-accent/45 hover:bg-accent/[0.04]'"
            @dragover.prevent="dragging = true"
            @dragleave.prevent="dragging = false"
            @drop.prevent="onDrop"
          >
            <input type="file" accept=".bin,application/octet-stream" class="sr-only" @change="onFileInput" />
            <Upload :size="20" class="text-accent" />
            <span class="text-xs font-medium text-zinc-200">点击选择，或把 .bin 拖到这里</span>
            <span class="text-[11px] text-zinc-500">仅在本机浏览器读取并写入你的 Pixl.js，绝不上传服务器</span>
          </label>
          <p v-if="localError" class="mt-2 flex items-center gap-1.5 text-[11px] text-rose-300">
            <AlertTriangle :size="12" />
            {{ localError }}
          </p>
        </div>

        <!-- Device source -->
        <div v-else class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <p class="text-[11px] leading-relaxed text-zinc-500">扫描根目录、/amiibo 与 /Fixed 中已有的 .bin 文件（通过 0x16 列出）。</p>
            <button type="button" class="btn-soft btn-xs shrink-0" :disabled="scanning || deviceState.busy" @click="scan">
              <Loader2 v-if="scanning" :size="12" class="animate-spin" />
              <RefreshCw v-else :size="12" />
              {{ scannedOnce ? '重新扫描' : '扫描设备' }}
            </button>
          </div>
          <div v-if="deviceCandidates.length > 0" class="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-white/[0.06] bg-black/30 p-1.5">
            <button
              v-for="candidate in deviceCandidates"
              :key="candidate.path"
              type="button"
              class="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition"
              :class="selectedDevicePath === candidate.path ? 'bg-accent/15 ring-1 ring-accent/40' : 'hover:bg-white/[0.05]'"
              @click="selectedDevicePath = candidate.path"
            >
              <HardDrive :size="13" class="shrink-0" :class="selectedDevicePath === candidate.path ? 'text-accent' : 'text-zinc-500'" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-mono text-[11px] text-zinc-200">{{ candidate.name }}</span>
                <span class="block truncate font-mono text-[10px] text-zinc-500">{{ candidate.path }}</span>
              </span>
              <span class="shrink-0 font-mono text-[10px] text-zinc-400">{{ formatBytes(candidate.size) }}</span>
              <CheckCircle2 v-if="selectedDevicePath === candidate.path" :size="14" class="shrink-0 text-accent" />
            </button>
          </div>
          <p v-else-if="scannedOnce && !scanning" class="rounded-xl border border-white/[0.06] bg-black/25 px-3 py-4 text-center text-[11px] text-zinc-500">
            设备上未找到 .bin 文件，请改用「本地 .bin 文件」。
          </p>
        </div>

        <!-- Selected file summary -->
        <div v-if="selectedName" class="rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2.5">
          <div class="flex items-center justify-between gap-3">
            <span class="min-w-0 truncate font-mono text-xs text-zinc-200">{{ selectedName }}</span>
            <span class="shrink-0 font-mono text-[11px] text-zinc-400">{{ formatBytes(selectedSize) }}</span>
          </div>
          <p v-if="uncommonSize" class="mt-1.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-300/90">
            <AlertTriangle :size="12" class="mt-0.5 shrink-0" />
            不是常见 NTAG215 dump 大小（532 / 540 / 572B），仍可尝试，但写入后 Switch 可能无法识别。
          </p>
        </div>

        <!-- Progress -->
        <div v-if="busyAction" class="rounded-xl border border-accent/20 bg-accent/[0.05] px-3 py-2.5">
          <div class="flex items-center gap-2 text-[11px] text-accent">
            <Loader2 :size="12" class="animate-spin" />
            <span class="font-medium">{{ deviceState.busyLabel || (checking ? '正在检查固定卡文件…' : '处理中…') }}</span>
            <span v-if="deviceState.progress" class="ml-auto font-mono text-[10px]">{{ progressPercent }}%</span>
          </div>
          <div v-if="deviceState.progress" class="mt-2 h-1.5 overflow-hidden rounded-full bg-black/50">
            <div class="progress-stripe h-full rounded-full transition-[width] duration-150" :style="{ width: `${progressPercent}%` }" />
          </div>
        </div>

        <!-- Key-based local generation (optional, requires valid 160B key_retail.bin) -->
        <div class="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
          <div class="mb-2 flex items-center gap-2">
            <KeyRound :size="14" class="text-accent" />
            <span class="text-xs font-semibold text-zinc-100">
              {{ keyRetailState.loaded ? '用本机 160B 密钥直接签发新卡' : '加载 key_retail.bin（可选）' }}
            </span>
          </div>
          <template v-if="keyRetailState.loaded">
            <div class="space-y-2">
              <p class="text-[11px] leading-relaxed text-zinc-400">
                已加载 160B 密钥。无需准备 .bin：随机生成 0x04 开头 UID、计算 BCC0/BCC1、写入 head/tail，通过 AES-128-CTR + HMAC-SHA256 输出 540B，并复用同一防覆盖上传流程。
              </p>
              <p v-if="card.variant" class="text-[11px] leading-relaxed text-amber-300/90">
                V3 卡片生成请先实机测试兼容性（含 variant，当前输出 540B NTAG215 格式）。
              </p>
              <button
                type="button"
                class="btn-outline w-full text-xs"
                :disabled="busyAction || variantBlocked"
                :title="isTemp ? '生成全新随机 UID 覆盖写入 _temp_spin.bin' : '生成并永久写入 Fixed；已存在绝不覆盖'"
                @click="onGenerate"
              >
                <Loader2 v-if="genBusy" :size="14" class="animate-spin" />
                <Sparkles v-else :size="14" />
                {{ isTemp ? '生成全新随机 UID 写入 _temp_spin.bin' : '生成并永久写入 Fixed' }}
              </button>
              <p class="text-[10px] leading-relaxed text-zinc-500">
                {{
                  isTemp
                    ? '每次生成全新 UID；仅覆盖 _temp_spin.bin，绝不触碰 Fixed 目录。'
                    : '写入前仍先用 0x16 检查 Fixed/<key>.bin（大小写不敏感）；若已存在，绝不覆盖也不写入。'
                }}
              </p>
            </div>
          </template>
          <KeyImportPanel v-else compact />
        </div>
      </template>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <p class="min-w-0 flex-1 text-[11px] leading-snug text-zinc-500">{{ footerHint }}</p>
        <div class="flex shrink-0 items-center gap-2">
          <button type="button" class="btn-soft btn-xs sm:text-sm" :disabled="busyAction" @click="close">取消</button>
          <button v-if="fixedBlocked" type="button" class="btn-primary btn-xs sm:text-sm" @click="onUseExisting">
            <ShieldCheck :size="14" />
            查看使用步骤
          </button>
          <button v-else type="button" class="btn-primary btn-xs sm:text-sm" :disabled="!canSubmit" @click="onPrimary">
            <Loader2 v-if="busyAction" :size="14" class="animate-spin" />
            <ShieldCheck v-else-if="!isTemp" :size="14" />
            <Upload v-else :size="14" />
            {{ submitLabel }}
          </button>
        </div>
      </div>
    </template>
  </BaseModal>
</template>
