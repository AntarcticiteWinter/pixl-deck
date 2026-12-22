<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  HardDrive,
  Info,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from 'lucide-vue-next';
import type { Amiibo, DeviceMode } from '../types';
import BaseModal from './BaseModal.vue';
import AmiiboImage from './AmiiboImage.vue';
import KeyImportPanel from './KeyImportPanel.vue';
import { progressState } from '../stores/progress';
import { deviceState, readFixedDumpBytes } from '../stores/device';
import { keyRetailState } from '../stores/keyRetail';
import { pushToast } from '../stores/toasts';
import {
  cacheDirectDump,
  clearCachedDump,
  connectDirect,
  connectDirectDemo,
  directState,
  disconnectDirect,
  pushCardDirect,
  readCachedDump,
  readCachedDumpMeta,
} from '../stores/direct';
import { dumpMatchesCard, type CachedDumpMeta } from '../services/amiibo/dumpCache';
import { armAutoClaim } from '../stores/autoClaim';
import { getZhName } from '../services/rewards';
import { isFirmwareBelow } from '../services/ble/library';
import { downloadBlob } from '../utils/download';
import { formatDateTime } from '../utils/format';

const props = defineProps<{ open: boolean; card: Amiibo | null }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'bind', card: Amiibo, mode: DeviceMode): void;
  (e: 'use-fixed', card: Amiibo): void;
  (e: 'open-guide'): void;
}>();

const freshUid = ref(false);
const dumpMeta = ref<CachedDumpMeta | null>(null);
const refreshing = ref(false);
const dumpBusy = ref(false);
const dumpFileInput = ref<HTMLInputElement | null>(null);

const zhName = computed(() => (props.card ? getZhName(props.card) : ''));
const showSubName = computed(() => {
  const card = props.card;
  if (!card) return false;
  const zh = zhName.value.trim().toLowerCase();
  const en = (card.name || '').trim().toLowerCase();
  return Boolean(en) && en !== zh;
});
const binding = computed(() => (props.card ? progressState.bindings[props.card.key] ?? null : null));
const deviceCard = computed(() => (props.card ? deviceState.deviceCards[props.card.key] ?? null : null));

const vfsConnected = computed(() => deviceState.status === 'connected');
const vfsBusy = computed(() => deviceState.busy || deviceState.status === 'connecting');
const directConnected = computed(() => directState.status === 'connected');
const directConnecting = computed(() => directState.status === 'connecting');
const directIsDemo = computed(() => directState.kind === 'demo');
const vfsBlocks = computed(() => deviceState.status !== 'disconnected');

const busy = computed(() => directState.busy || directConnecting.value);
const progressPercent = computed(() => {
  const p = directState.progress;
  if (!p || p.total <= 0) return 0;
  return Math.min(100, Math.round((p.sent / p.total) * 100));
});

const directLabel = computed(() => {
  if (directState.busy) return '正在直刷…';
  if (directConnecting.value) return '连接中…';
  if (directConnected.value) {
    return directIsDemo.value ? '立即直刷到 Demo 模拟槽' : '立即直刷到 Pixl.js';
  }
  return '连接 AmiiboLink 并直刷';
});

const directDisabled = computed(() => {
  // Connecting always stays clickable: picking a channel auto-drops the other one.
  return !props.card || busy.value || deviceState.busy;
});

const demoDisabled = computed(() => {
  if (!props.card || busy.value || deviceState.busy) return true;
  if (directConnected.value) return !directIsDemo.value;
  return false;
});

const variantBlocked = computed(() => {
  const card = props.card;
  if (!card?.variant) return false;
  const version = deviceState.info?.version;
  return Boolean(version) && isFirmwareBelow(version, '2.16.0');
});

const lastForCard = computed(() => {
  const last = directState.lastPushed;
  if (!last || !props.card || last.key !== props.card.key) return null;
  return last;
});

const dumpSourceLabel: Record<CachedDumpMeta['source'], string> = {
  generated: '本地签发',
  uploaded: '本地上传',
  device: '设备读取',
};

async function refreshDumpMeta(): Promise<void> {
  const card = props.card;
  if (!card) {
    dumpMeta.value = null;
    return;
  }
  refreshing.value = true;
  try {
    dumpMeta.value = await readCachedDumpMeta(card.key);
  } finally {
    refreshing.value = false;
  }
}

watch(
  () => [props.open, props.card?.key, directState.revision, directState.lastPushed?.at] as const,
  ([open, key]) => {
    if (!open) return;
    if (!key) {
      dumpMeta.value = null;
      return;
    }
    void refreshDumpMeta();
  },
  { immediate: true },
);

// The "fresh UID every push" option must never stick across openings/cards:
// accidentally leaving it on would silently replace a saved amiibo's identity.
watch(
  () => [props.open, props.card?.key] as const,
  () => {
    freshUid.value = false;
  },
);

async function onDirectAction(): Promise<void> {
  const card = props.card;
  if (!card || busy.value) return;
  // Auto-claim: no data anywhere and the file-transfer channel is live — read the card
  // from device storage without any manual claim step. Reading requires the 文件传输
  // app, so we stop after claiming and let the user switch the OLED back to AmiiboLink.
  if (!dumpMeta.value && !keyRetailState.loaded && deviceState.status === 'connected') {
    const claimed = await claimFromDevice();
    await refreshDumpMeta();
    if (claimed) {
      pushToast(
        'info',
        '还差最后一步',
        '540B 数据已自动认领缓存。把 OLED 切到 AmiiboLink 应用，再点一次「立即直刷」（蓝牙会自动切换通道）。',
        10000,
      );
    }
    return;
  }
  if (directState.status === 'connected') {
    await pushCardDirect(card, { freshUid: freshUid.value && keyRetailState.loaded });
    await refreshDumpMeta();
    return;
  }
  // connectDirect() auto-drops the file-transfer/demo connection first (no await before
  // requestDevice), so we can connect even while the other channel is still open.
  const ok = await connectDirect();
  if (!ok) return;
  await pushCardDirect(card, { freshUid: freshUid.value && keyRetailState.loaded });
  await refreshDumpMeta();
}

async function onDemoDirect(): Promise<void> {
  const card = props.card;
  if (!card || busy.value) return;
  if (directState.status === 'connected') {
    if (directState.kind !== 'demo') {
      await disconnectDirect();
    } else {
      await pushCardDirect(card, { freshUid: freshUid.value && keyRetailState.loaded });
      await refreshDumpMeta();
      return;
    }
  }
  const ok = await connectDirectDemo();
  if (!ok) return;
  await pushCardDirect(card, { freshUid: freshUid.value && keyRetailState.loaded });
  await refreshDumpMeta();
}

async function onDisconnect(): Promise<void> {
  if (busy.value) return;
  await disconnectDirect();
}

async function onClearCached(): Promise<void> {
  const card = props.card;
  if (!card || busy.value) return;
  await clearCachedDump(card.key);
  await refreshDumpMeta();
  pushToast(
    'info',
    '已清除本卡直刷缓存',
    '只删除了浏览器 IndexedDB 中的 540B 副本，设备上的文件未被触碰；若这是唯一副本，下次签发会得到新 UID。',
  );
}

async function onExportCached(): Promise<void> {
  const card = props.card;
  if (!card || dumpBusy.value) return;
  dumpBusy.value = true;
  try {
    const bytes = await readCachedDump(card.key);
    if (!bytes || bytes.length !== 540) {
      pushToast('warning', '没有可备份的直刷缓存', '请先直刷一次或绑定 / 导入该卡的 540B 数据。');
      await refreshDumpMeta();
      return;
    }
    downloadBlob(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }), `${card.key}.bin`);
    pushToast(
      'success',
      '已备份直刷缓存',
      `${card.key}.bin（540B，保留原 UID）；文件含卡片数据，请自行妥善保管，不要公开分享。`,
      8000,
    );
  } finally {
    dumpBusy.value = false;
  }
}

function onPickDump(): void {
  if (busy.value || dumpBusy.value) return;
  dumpFileInput.value?.click();
}

/**
 * Reads the fixed card's 540B dump (same UID + game writeback) from device
 * `Fixed/<key>.bin` into the browser direct-push cache. Read-only on device.
 * Returns true when the cache now holds valid data.
 */
async function claimFromDevice(): Promise<boolean> {
  const card = props.card;
  if (!card || busy.value || dumpBusy.value || vfsBusy.value) return false;
  const hadCache = Boolean(dumpMeta.value);
  dumpBusy.value = true;
  try {
    const bytes = await readFixedDumpBytes(card.key);
    if (bytes.length !== 540) {
      pushToast('warning', '文件不是 540B 卡数据', `设备内 ${card.key}.bin 为 ${bytes.length}B，未导入直刷缓存。`);
      return false;
    }
    if (!dumpMatchesCard(bytes, card.key)) {
      pushToast('warning', '与当前卡片不匹配', `设备内 ${card.key}.bin 的 Amiibo ID 与这张卡不一致，未导入。`);
      return false;
    }
    const ok = await cacheDirectDump(card.key, bytes, 'device');
    if (!ok) {
      pushToast('error', '写入直刷缓存失败', '浏览器 IndexedDB 写入失败，请检查存储权限或剩余空间。');
      return false;
    }
    await refreshDumpMeta();
    pushToast(
      'success',
      hadCache ? '已从设备固定卡更新直刷缓存' : '已继承设备固定卡数据',
      `下次直刷将使用设备内 ${card.key}.bin 的同一份数据（同一 UID${hadCache ? '及最新回写' : ''}）。`,
      8000,
    );
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    pushToast(
      'warning',
      `未能读取 ${card.key}.bin`,
      `${message}；请确认该卡已写入设备 Fixed，或改用「导入 .bin 备份」。`,
      8500,
    );
    return false;
  } finally {
    dumpBusy.value = false;
  }
}

async function onReadDeviceDump(): Promise<void> {
  await claimFromDevice();
}

/**
 * One-click auto-claim: if the file-transfer channel is live, claim immediately;
 * otherwise arm the claim so it runs automatically right after the next connect.
 */
async function onAutoClaim(): Promise<void> {
  const card = props.card;
  if (!card || busy.value || dumpBusy.value || vfsBusy.value) return;
  if (deviceState.status === 'connected') {
    const claimed = await claimFromDevice();
    await refreshDumpMeta();
    if (claimed) {
      pushToast('info', '已认领', '把 OLED 切到 AmiiboLink 应用，点「立即直刷」即可。', 8000);
    }
    return;
  }
  armAutoClaim(card.key);
  pushToast(
    'info',
    '已备好自动认领',
    '把 Pixl.js OLED 切到「文件传输」应用 → 点顶栏「蓝牙连接」选 Pixl.js：连上后会自动读取该卡并缓存，无需手动认领。之后切回 AmiiboLink 即可直刷。',
    12000,
  );
}

async function onImportDump(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  input.value = '';
  const card = props.card;
  if (!file || !card || busy.value || dumpBusy.value) return;
  dumpBusy.value = true;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== 540) {
      pushToast('warning', '无法导入 .bin', `需要 540B 的 NTAG215 转储（AmiiboLink 直刷备份），当前文件为 ${bytes.length}B。`);
      return;
    }
    if (!dumpMatchesCard(bytes, card.key)) {
      pushToast('warning', '备份与当前卡片不匹配', '文件内 0x54–0x5F 的 Amiibo ID 与这张卡不一致，未导入。');
      return;
    }
    const ok = await cacheDirectDump(card.key, bytes, 'uploaded');
    if (!ok) {
      pushToast('error', '导入直刷缓存失败', '写入浏览器 IndexedDB 失败，请检查存储权限或剩余空间。');
      return;
    }
    await refreshDumpMeta();
    pushToast('success', '已从备份恢复直刷缓存', `下次直刷会复用这份 540B（原 UID）；来源文件 ${file.name}。`, 7500);
  } catch (err) {
    pushToast('error', '读取备份文件失败', err instanceof Error ? err.message : String(err));
  } finally {
    dumpBusy.value = false;
  }
}

function onUseFixed(): void {
  if (!props.card) return;
  if (binding.value) emit('use-fixed', props.card);
  else emit('bind', props.card, 'fixed');
}
function onBindTemp(): void {
  if (props.card) emit('bind', props.card, 'temp');
}
</script>

<template>
  <BaseModal
    :open="open"
    title="使用卡片"
    :subtitle="card ? `${zhName} · ${card.key}` : '选择一张卡片后查看直刷与写入方式'"
    max-width="max-w-2xl"
    :closable="!directState.busy"
    @close="emit('close')"
  >
    <div v-if="!card" class="rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-8 text-center text-xs leading-relaxed text-zinc-400">
      请先在左侧图鉴网格中选择一张卡片。<br />
      点击卡片会打开本窗口，里面有「AmiiboLink 直刷」和「固定卡 / 临时新卡」两种使用方式与操作说明。
    </div>

    <div v-else class="space-y-3">
      <!-- Card strip -->
      <div class="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3">
        <div class="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-black/30">
          <AmiiboImage :webp="card.imgwebp" :png="card.image" :alt="zhName" eager />
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <h4 class="truncate text-base font-bold text-white">{{ zhName }}</h4>
            <span v-if="card.variant" class="chip font-mono text-[10px] text-amber-300">V3</span>
            <span v-if="binding" class="chip-accent"><ShieldCheck :size="10" /> 已绑定固定卡</span>
            <span v-else-if="deviceCard" class="chip border-sky-400/25 bg-sky-400/10 text-[10px] text-sky-300">
              设备已有 · {{ deviceCard.dir }}
            </span>
            <span v-if="card.source === 'custom'" class="chip text-[10px] text-accent-2">自定义卡</span>
          </div>
          <p v-if="showSubName" class="mt-0.5 truncate text-[11px] text-zinc-500">{{ card.name }}</p>
          <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500">
            <span class="font-mono">{{ card.key }}</span>
            <span>·</span>
            <span v-if="dumpMeta" class="text-emerald-300">已缓存 540B（{{ dumpSourceLabel[dumpMeta.source] }}）</span>
            <span v-else-if="keyRetailState.loaded" class="text-accent">未缓存 · 可用密钥本地签发 540B</span>
            <span v-else class="text-amber-300">未缓存 540B 且未加载密钥</span>
          </div>
        </div>
      </div>

      <!-- Direct push -->
      <section class="rounded-2xl border border-accent/25 bg-accent/[0.045] p-3.5">
        <div class="flex flex-wrap items-center gap-2">
          <Zap :size="15" class="shrink-0 text-accent" />
          <h4 class="text-sm font-semibold text-zinc-100">方式一：AmiiboLink 直刷（最快，点一下就能刷）</h4>
          <span
            class="chip ml-auto"
            :class="
              directConnected
                ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
                : directConnecting
                  ? 'border-amber-400/30 bg-amber-400/10 text-amber-200'
                  : 'text-zinc-400'
            "
          >
            {{ directConnected ? `已连接${directIsDemo ? '（Demo）' : ''} · 协议 V${directState.info?.protocol ?? 1}` : directConnecting ? '连接中…' : '未连接' }}
          </span>
        </div>
        <p class="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
          把 Pixl.js OLED 切到 <span class="text-zinc-200">AmiiboLink</span> 应用（广播名
          <span class="font-mono text-zinc-300">amiibolink</span>）。网页通过蓝牙把你的卡写入设备的读写槽
          <span class="font-mono text-zinc-300">/amiibolink/99.bin</span>，成功后 Switch 贴近即可读取。
          设备若还停在「文件传输」应用，点直刷会自动改连文件传输通道；反之亦然——连上哪个用哪个。
        </p>

        <div v-if="vfsBlocks && !directConnected" class="mt-2.5 flex gap-2 rounded-xl border border-sky-400/25 bg-sky-400/[0.06] p-2.5 text-[11px] leading-relaxed text-sky-200/90">
          <Info :size="13" class="mt-0.5 shrink-0" />
          <p>
            当前连着<span class="font-semibold">文件传输通道</span>（或 Demo）。两条通道不用手动断开：
            直接点上方「连接 AmiiboLink 并直刷」，网页会自动断开旧通道再连直刷；
            点顶栏「蓝牙连接」也会自动识别设备当前在哪个应用并连对应通道。
          </p>
        </div>

        <div class="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="btn-primary text-xs sm:text-sm"
            :disabled="directDisabled"
            :title="
              vfsBlocks && !directConnected
                ? '点击后自动断开当前文件传输 / Demo 连接，再连 AmiiboLink 直刷'
                : '连接 / 使用 AmiiboLink 直刷并写入当前卡片'
            "
            @click="onDirectAction"
          >
            <Loader2 v-if="busy" :size="14" class="animate-spin" />
            <Zap v-else :size="14" />
            {{ directLabel }}
          </button>
          <button
            type="button"
            class="btn-soft text-xs"
            :disabled="demoDisabled"
            title="无需硬件：在 Demo 模式模拟 AmiiboLink 直刷流程"
            @click="onDemoDirect"
          >
            <HardDrive :size="14" />
            Demo 模拟直刷
          </button>
          <button
            v-if="directConnected"
            type="button"
            class="btn-soft btn-xs ml-auto"
            :disabled="busy"
            @click="onDisconnect"
          >
            断开直刷
          </button>
        </div>

        <!-- Progress -->
        <div v-if="directState.busy || directState.progress" class="mt-2.5 rounded-xl border border-accent/20 bg-black/25 px-3 py-2">
          <div class="flex items-center gap-2 text-[11px] text-accent">
            <Loader2 :size="12" class="animate-spin" />
            <span class="font-medium">{{ directState.busyLabel || '正在直刷…' }}</span>
            <span class="ml-auto font-mono text-[10px]">
              {{ directState.progress ? `${directState.progress.sent} / ${directState.progress.total} B` : '' }}
            </span>
          </div>
          <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/50">
            <div class="progress-stripe h-full rounded-full transition-[width] duration-150" :style="{ width: `${progressPercent}%` }" />
          </div>
        </div>

        <!-- Success -->
        <div v-if="lastForCard" class="mt-2.5 flex items-start gap-2 rounded-xl border border-emerald-400/30 bg-emerald-400/[0.07] px-3 py-2.5 text-[11px] leading-relaxed">
          <CheckCircle2 :size="15" class="mt-0.5 shrink-0 text-emerald-300" />
          <div class="min-w-0">
            <p class="font-semibold text-emerald-200">
              已直刷 {{ lastForCard.zhName }}{{ lastForCard.demo ? '（Demo 模拟）' : '' }}
              <span class="font-normal text-emerald-300/80">· {{ formatDateTime(lastForCard.at) }}</span>
            </p>
            <p class="mt-0.5 break-all font-mono text-[10px] text-zinc-400">
              UID {{ lastForCard.uid }} · {{ lastForCard.size }}B{{ lastForCard.freshUid ? ' · 全新 UID' : '' }}
            </p>
            <p class="mt-0.5 text-emerald-100/80">
              现在把 Switch 贴近 Pixl.js 即可读取{{ lastForCard.demo ? '（Demo 仅模拟，不连接真实设备）' : '，OLED 应显示该卡片名称' }}。
            </p>
          </div>
        </div>

        <!-- Fresh UID option -->
        <div class="mt-2.5 space-y-2">
          <label
            class="inline-flex items-start gap-2 text-[11px] leading-relaxed"
            :class="keyRetailState.loaded ? 'cursor-pointer text-zinc-300' : 'cursor-not-allowed text-zinc-500'"
          >
            <input
              v-model="freshUid"
              type="checkbox"
              class="mt-0.5 h-3.5 w-3.5 accent-[rgb(var(--accent-rgb))]"
              :disabled="!keyRetailState.loaded || busy"
            />
            <span>
              每次直刷重新签发全新随机 UID（需已加载 160B 密钥）
              <span class="text-zinc-500">— 适合《塞尔达》每日一刷等只读场景；写进度游戏请用固定卡。</span>
            </span>
          </label>

          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-zinc-500">
            <span v-if="refreshing">正在检查本地缓存…</span>
            <template v-else-if="dumpMeta">
              本地缓存：540B · {{ dumpSourceLabel[dumpMeta.source] }} · {{ formatDateTime(dumpMeta.savedAt) }}
              <button type="button" class="inline-flex items-center gap-1 rounded px-1 py-0.5 text-rose-300/85 transition hover:bg-white/5" :disabled="busy" @click="onClearCached">
                <Trash2 :size="10" /> 清除本卡缓存
              </button>
            </template>
            <template v-else>
              尚无本地 540B 缓存
              <button type="button" class="inline-flex items-center gap-1 rounded px-1 py-0.5 text-zinc-400 transition hover:bg-white/5 hover:text-accent" @click="refreshDumpMeta">
                <RefreshCw :size="10" /> 重新检查
              </button>
            </template>
          </div>

          <p class="text-[10px] leading-relaxed text-zinc-500">
            同一浏览器再次直刷会复用这份 540B（同一 UID），游戏会认作同一张 amiibo。之前用固定卡刷过的卡：连接文件传输后点「继承设备固定卡」即可把同一 UID（含游戏回写）带进直刷；也可导出 .bin 备份，换浏览器或清站点数据后导入恢复。写进度游戏请用下方固定卡。
          </p>

          <div class="flex flex-wrap items-center gap-1.5">
            <button
              v-if="vfsConnected"
              type="button"
              class="btn-soft btn-xs"
              :disabled="busy || dumpBusy || vfsBusy"
              :title="
                dumpMeta
                  ? '重新读取设备 Fixed 里的同名文件，用设备上的最新数据（含游戏回写）覆盖本机直刷缓存'
                  : '读取设备 Fixed 里的同名文件，把固定卡数据（同一 UID）继承到本机直刷缓存'
              "
              @click="onReadDeviceDump"
            >
              <HardDrive :size="11" />
              {{ dumpMeta ? '从设备覆盖更新' : '继承设备固定卡' }}
            </button>
            <button
              v-if="dumpMeta"
              type="button"
              class="btn-soft btn-xs"
              :disabled="busy || dumpBusy"
              title="把当前卡片的 540B 直刷数据（含 UID）下载为 .bin 备份"
              @click="onExportCached"
            >
              <Download :size="11" />
              备份直刷 .bin
            </button>
            <button
              type="button"
              class="btn-soft btn-xs"
              :disabled="busy || dumpBusy"
              title="从之前导出的 540B .bin 恢复同一 UID 到本机直刷缓存（文件 ID 必须匹配当前卡片）"
              @click="onPickDump"
            >
              <Upload :size="11" />
              导入 .bin 备份
            </button>
            <input
              ref="dumpFileInput"
              type="file"
              class="hidden"
              accept=".bin,application/octet-stream"
              @change="onImportDump"
            />
          </div>

          <p v-if="card.variant" class="flex gap-1.5 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-2.5 py-2 text-[10px] leading-relaxed text-amber-200/90">
            <AlertTriangle :size="12" class="mt-0.5 shrink-0" />
            <span>V3 卡片生成 / 直刷请先实机测试兼容性（含 variant 的 Amiibo V3 新卡需固件 ≥ v2.16.0）。</span>
          </p>

          <!-- Need key / data -->
          <div class="rounded-xl border border-white/[0.07] bg-black/20 p-2.5">
            <p v-if="!keyRetailState.loaded && !dumpMeta" class="mb-2 flex items-center gap-1.5 text-[11px] leading-relaxed text-zinc-400">
              <KeyRound :size="12" class="shrink-0 text-amber-300" />
              <span>还没有该卡的 540B 数据。可以从设备自动认领（若这张卡已写入设备），或导入 .bin 备份 / 160B 密钥本地签发。</span>
            </p>
            <button
              v-if="!dumpMeta"
              type="button"
              class="btn-soft btn-xs mb-2"
              :disabled="busy || dumpBusy || vfsBusy"
              :title="deviceState.status === 'connected' ? '立即从设备 Fixed/ 读取这张卡并缓存' : '连接文件传输通道后自动读取这张卡'"
              @click="onAutoClaim"
            >
              <RefreshCw :size="11" :class="{ 'animate-spin': dumpBusy }" />
              从设备自动认领这张卡
            </button>
            <p v-else-if="!keyRetailState.loaded" class="mb-2 flex items-center gap-1.5 text-[11px] leading-relaxed text-zinc-400">
              <KeyRound :size="12" class="shrink-0 text-amber-300" />
              <span>已缓存的数据可直接直刷；如需重新签发或每次新 UID，可在下方导入密钥（仅本机）。</span>
            </p>
            <KeyImportPanel compact />
          </div>
        </div>
      </section>

      <!-- Fixed / temp -->
      <section class="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3.5">
        <div class="flex flex-wrap items-center gap-2">
          <ShieldCheck :size="15" class="shrink-0 text-accent2" />
          <h4 class="text-sm font-semibold text-zinc-100">方式二：固定卡 / 临时新卡（文件传输连接）</h4>
          <span class="chip ml-auto" :class="vfsConnected ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'text-zinc-400'">
            {{ vfsConnected ? `已连接${deviceState.adapterKind === 'demo' ? '（Demo）' : ''}` : '未连接' }}
          </span>
        </div>
        <p class="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
          需要顶栏 <span class="text-zinc-300">「蓝牙连接」</span> 进入 Pixl.js
          <span class="text-zinc-300">文件传输</span> 应用（或顶栏 Demo）。固定卡写入
          <span class="font-mono text-zinc-400">Fixed/&lt;key&gt;.bin</span>（已存在绝不覆盖）；临时新卡只写根目录
          <span class="font-mono text-zinc-400">_temp_spin.bin</span>。
        </p>
        <div v-if="variantBlocked" class="mt-2 flex gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] p-2.5 text-[11px] leading-relaxed text-amber-200/90">
          <AlertTriangle :size="13" class="mt-0.5 shrink-0" />
          <span>当前固件 {{ deviceState.info?.version }} 低于 2.16.0，不支持带 variant 的 Amiibo V3 卡片；请先升级 Pixl.js 固件。</span>
        </div>
        <div class="mt-2.5 flex flex-wrap gap-2">
          <button
            type="button"
            class="btn-outline text-xs"
            :disabled="!vfsConnected || vfsBusy || variantBlocked || busy"
            :title="vfsConnected ? '核对 / 绑定 Fixed 文件' : '请先在顶栏连接文件传输（蓝牙连接 / Demo）'"
            @click="onUseFixed"
          >
            <ShieldCheck :size="14" />
            {{ binding ? '使用固定卡（核对 Fixed 文件）' : '绑定固定卡 / 上传 .bin…' }}
          </button>
          <button
            type="button"
            class="btn-soft text-xs"
            :disabled="!vfsConnected || vfsBusy || variantBlocked || busy"
            :title="vfsConnected ? '只写根目录 _temp_spin.bin，不触碰 Fixed' : '请先在顶栏连接文件传输（蓝牙连接 / Demo）'"
            @click="onBindTemp"
          >
            <Sparkles :size="14" />
            临时新卡 / 写入 _temp_spin.bin…
          </button>
        </div>
        <p v-if="!vfsConnected" class="mt-2 text-[10px] leading-relaxed text-zinc-500">
          需要先连接 Pixl.js 的「文件传输」应用：顶栏点「蓝牙连接」并选择 <span class="font-mono">Pixl.js</span>，或点「Demo」模拟。
        </p>
        <p v-else class="mt-2 text-[10px] leading-relaxed text-zinc-500">
          固定卡 / 临时卡写入后，请在 Pixl.js OLED 主菜单打开 <span class="text-zinc-300">「Amiibo 模拟器」</span> 应用选中对应文件，
          并关闭 Auto Rand.（自动随机）。切卡前等待 Switch 写入完成与设备回写落盘。
        </p>
      </section>

      <!-- Switching app explanation (answers: fixed/temp when in AmiiboLink mode) -->
      <div class="flex items-start gap-2 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2.5 text-[11px] leading-relaxed text-zinc-400">
        <Info :size="13" class="mt-0.5 shrink-0 text-accent" />
        <p>
          <span class="font-semibold text-zinc-200">切到 AmiiboLink 后，原来的固定卡 / 临时卡会怎样？</span>
          它们<span class="text-zinc-200">仍在设备 Flash 中且不会被修改或删除</span>，只是设备同一时间只运行一个应用：开 AmiiboLink 时刷的是直刷槽
          <span class="font-mono text-zinc-400">/amiibolink/99.bin</span>；要刷 <span class="font-mono text-zinc-400">Fixed/</span> 固定卡或
          <span class="font-mono text-zinc-400">_temp_spin.bin</span> 时，请在 OLED 主菜单切回
          <span class="text-zinc-200">「Amiibo 模拟器」</span> 应用选卡；要上传 / 备份 Fixed，再切到「文件传输」应用连接网页。
        </p>
      </div>

      <!-- Quick steps + guide link -->
      <div class="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 text-[11px] leading-relaxed text-zinc-400">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-semibold text-zinc-200">速查步骤</span>
          <button type="button" class="inline-flex items-center gap-1 text-accent transition hover:underline" @click="emit('open-guide')">
            打开完整使用指引 <ExternalLink :size="11" />
          </button>
        </div>
        <ol class="mt-1.5 list-decimal space-y-1 pl-4 text-[11px] text-zinc-500">
          <li>Pixl.js OLED：主菜单 → <span class="text-zinc-300">AmiiboLink</span> → 进入应用（广播名 <span class="font-mono">amiibolink</span>），保持亮屏。</li>
          <li>可选：应用内菜单 →「兼容模式」选 <span class="text-zinc-300">V1</span> 或 <span class="text-zinc-300">V2</span>（不要选 AmiLoop）；模式任意，直刷会自动切读写模式。</li>
          <li>点上面「连接 AmiiboLink 并直刷」→ 浏览器弹窗选 <span class="font-mono">amiibolink</span> → 自动写入 → Switch 贴近读取。</li>
          <li>会回写进度的游戏（斯普拉遁 3 / 大乱斗等）请切回「Amiibo 模拟器 + 固定卡」；直刷适合塞尔达每日掉落等只读卡。</li>
        </ol>
        <p class="mt-1.5 text-[10px] text-zinc-600">
          Web Bluetooth 需 Chrome / Edge + HTTPS 或 localhost；Windows 若弹窗只有「配对」且失败，请换安卓 Chrome / macOS（详见使用指引）。
        </p>
      </div>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-[11px] text-zinc-500">直刷不会改写 Fixed / _temp_spin.bin，也不会删除绑定与刷卡计数。</span>
        <div class="flex items-center gap-2">
          <button type="button" class="btn-soft text-xs" :disabled="directState.busy" @click="emit('close')">
            关闭
          </button>
        </div>
      </div>
    </template>
  </BaseModal>
</template>
