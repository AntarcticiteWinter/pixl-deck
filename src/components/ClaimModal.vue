<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AlertTriangle, CheckCircle2, HardDrive, Loader2, Moon, RefreshCw, ShieldCheck, Upload } from 'lucide-vue-next';
import type { Amiibo } from '../types';
import BaseModal from './BaseModal.vue';
import {
  bindFixedCard,
  deviceState,
  fixedPathHint,
  readDeviceFile,
  reconcileNow,
  rememberDeviceCard,
  scanDeviceBins,
} from '../stores/device';
import type { DeviceBinCandidate } from '../services/ble/library';
import { resolveScanPrefix } from '../services/ble/library';
import { addCustomCard, findCatalogCard } from '../stores/custom';
import { parseAmiiboIdFromDump } from '../services/amiibo/keyGenerator';
import { saveCachedDump } from '../services/amiibo/dumpCache';
import { normalizeAmiiboId } from '../services/amiibo/normalize';
import { getZhName } from '../services/rewards';
import { formatBytes } from '../utils/format';
import { pushToast } from '../stores/toasts';

export type ClaimOutcome = 'already-fixed' | 'uploaded' | 'exists';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'done', payload: { card: Amiibo; outcome: ClaimOutcome; path?: string }): void;
}>();

const scanning = ref(false);
const scanned = ref(false);
const candidates = ref<DeviceBinCandidate[]>([]);
const selectedPath = ref('');
const reading = ref(false);
const busyAction = ref(false);
const claimingAll = ref(false);
const claimAllProgress = ref('');
const claimAllSummary = ref('');
const error = ref('');
const recognized = ref<Amiibo | null>(null);
const createdCustom = ref(false);

const COMMON_DIRS = [
  { prefix: '/', label: '根目录 /' },
  { prefix: '/Fixed', label: '/Fixed' },
  { prefix: '/amiibo/data', label: '/amiibo/data（内置数据库）' },
  { prefix: '/amiibo', label: '/amiibo' },
  { prefix: '/amiidb', label: '/amiidb' },
  { prefix: '/amiibolink', label: '/amiibolink' },
];
const selectedPrefixes = ref<string[]>(COMMON_DIRS.map((d) => d.prefix));
const customDir = ref('');
const dirError = ref('');
const scannedDirs = ref<string[]>([]);

const isConnected = computed(() => deviceState.status === 'connected');
const driveLabel = computed(() => deviceState.drive?.label ?? 'E');
const selectedCandidate = computed(() => candidates.value.find((c) => c.path === selectedPath.value) ?? null);
const targetPath = computed(() => (recognized.value ? fixedPathHint(recognized.value.key) : ''));
const candidateIsTarget = computed(() => {
  const c = selectedCandidate.value;
  const t = targetPath.value;
  return Boolean(c && t && c.path.toLowerCase() === t.toLowerCase());
});
const busy = computed(() => scanning.value || reading.value || busyAction.value || claimingAll.value || deviceState.busy);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    candidates.value = [];
    scanned.value = false;
    selectedPath.value = '';
    recognized.value = null;
    createdCustom.value = false;
    error.value = '';
    claimAllSummary.value = '';
    selectedPrefixes.value = COMMON_DIRS.map((d) => d.prefix);
    customDir.value = '';
    dirError.value = '';
    scannedDirs.value = [];
    if (isConnected.value) void scan();
  },
);

function buildScanPrefixes(): string[] | null {
  const list = [...selectedPrefixes.value];
  const rawCustom = customDir.value.trim();
  if (rawCustom) {
    const resolved = resolveScanPrefix(rawCustom, driveLabel.value);
    if (!resolved.ok) {
      dirError.value = resolved.message;
      return null;
    }
    dirError.value = '';
    list.push(resolved.dir.prefix || '/');
  }
  if (list.length === 0) {
    dirError.value = '请至少勾选一个目录，或填写自定义扫描目录';
    return null;
  }
  return list;
}

function togglePrefix(prefix: string): void {
  if (busy.value) return;
  if (selectedPrefixes.value.includes(prefix)) {
    selectedPrefixes.value = selectedPrefixes.value.filter((p) => p !== prefix);
  } else {
    selectedPrefixes.value = [...selectedPrefixes.value, prefix];
  }
  scanned.value = false;
  dirError.value = '';
}

function resetIdentification(): void {
  recognized.value = null;
  createdCustom.value = false;
  error.value = '';
}

async function scan(): Promise<void> {
  if (!isConnected.value || scanning.value) return;
  const prefixes = buildScanPrefixes();
  if (!prefixes) {
    scanned.value = false;
    scannedDirs.value = [];
    return;
  }
  scanning.value = true;
  error.value = '';
  dirError.value = '';
  try {
    candidates.value = await scanDeviceBins(prefixes);
    scanned.value = true;
    scannedDirs.value = prefixes;
  } finally {
    scanning.value = false;
  }
}

function selectCandidate(path: string): void {
  if (busy.value) return;
  selectedPath.value = path;
  resetIdentification();
}

/** Reads one candidate, resolves its catalog/custom card and caches the dump. */
async function readCandidateCard(
  candidate: DeviceBinCandidate,
): Promise<{ card: Amiibo; madeCustom: boolean } | null> {
  const bytes = await readDeviceFile(candidate.path);
  if (!bytes) return null;
  const id = parseAmiiboIdFromDump(bytes);
  if (!id) return null;
  const key = normalizeAmiiboId(id.head, id.tail, id.variant);
  let card = findCatalogCard(key);
  let madeCustom = false;
  if (!card) {
    const fallbackName = candidate.name.replace(/\.bin$/i, '').trim() || '设备卡片';
    card = await addCustomCard({
      head: id.head,
      tail: id.tail,
      variant: id.variant,
      name: fallbackName,
      amiiboSeries: 'Others',
      type: 'Figure',
    });
    madeCustom = true;
    pushToast('info', '图鉴中未找到该 ID', `已自动创建自定义卡「${fallbackName}」，可在之后补全信息。`, 6000);
  }
  // Cache the 540B dump for AmiiboLink direct push (when it matches the card ID).
  await saveCachedDump(card.key, bytes, 'device');
  rememberDeviceCard({
    key: card.key,
    path: candidate.path,
    name: candidate.name,
    size: bytes.length,
    dir: candidate.dir,
  });
  return { card, madeCustom };
}

async function identify(): Promise<void> {
  const candidate = selectedCandidate.value;
  if (!candidate || reading.value) return;
  reading.value = true;
  error.value = '';
  try {
    const found = await readCandidateCard(candidate);
    if (!found) {
      error.value = '无法从该文件 0x54–0x5F 读取 Amiibo ID（可能不是标准 amiibo .bin）。';
      return;
    }
    recognized.value = found.card;
    createdCustom.value = found.madeCustom;
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    reading.value = false;
  }
}

/** One-click batch claim: identify + archive every scanned candidate, no manual picking. */
async function claimAll(): Promise<void> {
  if (!isConnected.value || claimingAll.value || candidates.value.length === 0) return;
  claimingAll.value = true;
  error.value = '';
  claimAllSummary.value = '';
  let claimed = 0;
  let existed = 0;
  let skipped = 0;
  try {
    for (let i = 0; i < candidates.value.length; i += 1) {
      const candidate = candidates.value[i];
      claimAllProgress.value = `正在认领 ${i + 1}/${candidates.value.length}：${candidate.name}`;
      try {
        const found = await readCandidateCard(candidate);
        if (!found) {
          skipped += 1;
          continue;
        }
        if (candidate.path.toLowerCase() === fixedPathHint(found.card.key).toLowerCase()) {
          // Already archived at the target path; the final reconcile adopts the binding.
          claimed += 1;
          continue;
        }
        const outcome = await bindFixedCard(found.card, {
          kind: 'device',
          path: candidate.path,
          name: candidate.name,
          ...(candidate.size ? { size: candidate.size } : {}),
        });
        if (outcome.ok) claimed += 1;
        else if (outcome.reason === 'exists') existed += 1;
        else skipped += 1;
      } catch {
        skipped += 1;
      }
    }
    await reconcileNow();
    const parts = [`认领归档 ${claimed} 张`];
    if (existed) parts.push(`已存在跳过 ${existed} 张`);
    if (skipped) parts.push(`无法识别 / 失败 ${skipped} 张`);
    claimAllSummary.value = `${parts.join('，')}。全部数据已缓存，可用于 AmiiboLink 直刷。`;
    pushToast('success', '批量认领完成', claimAllSummary.value, 10000);
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    claimingAll.value = false;
    claimAllProgress.value = '';
  }
}

async function claim(): Promise<void> {
  const card = recognized.value;
  const candidate = selectedCandidate.value;
  if (!card || !candidate || busyAction.value) return;
  busyAction.value = true;
  error.value = '';
  try {
    if (candidateIsTarget.value) {
      // Already at ${DRIVE}/Fixed/<key>.bin — just reconcile/adopt the binding (0x16), never rewrite.
      await reconcileNow();
      emit('done', { card, outcome: 'already-fixed', path: candidate.path });
      return;
    }
    // Copy to Fixed/<key>.bin through the anti-overwrite upload pipeline.
    const outcome = await bindFixedCard(card, {
      kind: 'device',
      path: candidate.path,
      name: candidate.name,
      ...(candidate.size ? { size: candidate.size } : {}),
    });
    if (outcome.ok) {
      emit('done', { card, outcome: 'uploaded', path: fixedPathHint(card.key) });
    } else if (outcome.reason === 'exists') {
      emit('done', { card, outcome: 'exists', path: fixedPathHint(card.key) });
    } else {
      error.value = outcome.message;
    }
  } finally {
    busyAction.value = false;
  }
}

function onPrimary(): void {
  if (busy.value) return;
  if (!selectedCandidate.value) return;
  if (!recognized.value) void identify();
  else void claim();
}

function close(): void {
  if (busy.value) return;
  emit('close');
}
</script>

<template>
  <BaseModal
    :open="open"
    title="认领设备上的 .bin"
    subtitle="扫描 Pixl.js 现有 .bin → 读取明文 ID → 归档绑定到 Fixed（已存在绝不覆盖）"
    max-width="max-w-xl"
    :closable="!busy"
    @close="close"
  >
    <div v-if="!isConnected" class="rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-6 text-center text-xs leading-relaxed text-zinc-400">
      请先连接 Pixl.js 或启用 Demo 模式。<br />
      连接后可扫描设备根目录、<span class="font-mono text-zinc-300">/amiibo</span>、
      <span class="font-mono text-zinc-300">/Fixed</span> 与
      <span class="font-mono text-zinc-300">/amiidb</span> 等目录（支持自定义目录）中已有的 .bin，读取 0x54–0x5F 的 Amiibo ID 并一键认领归档。
    </div>

    <div v-else class="space-y-3">
      <div class="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
        <HardDrive :size="14" class="text-accent" />
        <span class="text-xs text-zinc-300">Pixl.js 设备内存储（虚拟盘 <span class="font-mono">{{ driveLabel }}:</span>）上的 .bin</span>
        <span class="ml-auto font-mono text-[11px] text-zinc-500">{{ candidates.length }} 个候选</span>
        <button type="button" class="btn-soft btn-xs" :disabled="busy" @click="scan">
          <Loader2 v-if="scanning" :size="12" class="animate-spin" />
          <RefreshCw v-else :size="12" />
          {{ scanned ? '重新扫描' : '扫描' }}
        </button>
      </div>

      <!-- Scan directories -->
      <div class="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
        <p class="text-[11px] font-medium text-zinc-300">扫描目录（可多选 / 自定义）</p>
        <div class="mt-2 flex flex-wrap items-center gap-1.5">
          <label
            v-for="dir in COMMON_DIRS"
            :key="dir.prefix"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition"
            :class="
              selectedPrefixes.includes(dir.prefix)
                ? 'border-accent/40 bg-accent/10 text-accent'
                : 'border-white/10 bg-black/25 text-zinc-400 hover:border-white/20'
            "
          >
            <input
              type="checkbox"
              class="h-3 w-3 accent-[rgb(var(--accent-rgb))]"
              :checked="selectedPrefixes.includes(dir.prefix)"
              :disabled="busy"
              @change="togglePrefix(dir.prefix)"
            />
            <span class="font-mono">{{ dir.label }}</span>
          </label>
        </div>
        <div class="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            v-model="customDir"
            type="text"
            class="input-dark min-w-0 flex-1 font-mono text-[11px]"
            placeholder="自定义目录，如 /mycards 或 /amiidb/"
            spellcheck="false"
            autocomplete="off"
            aria-label="自定义扫描目录"
            :disabled="busy"
            @keydown.enter.prevent="scan"
          />
          <button type="button" class="btn-soft btn-xs shrink-0" :disabled="busy" @click="scan">
            <Loader2 v-if="scanning" :size="12" class="animate-spin" />
            <RefreshCw v-else :size="12" />
            按所选目录扫描
          </button>
        </div>
        <p class="mt-1.5 text-[10px] leading-relaxed text-zinc-500">
          自动规范前导 / 尾随斜杠（支持 <span class="font-mono">amiidb</span>、<span class="font-mono">/amiidb/</span> 等写法）并校验固件文件夹路径长度上限；路径均指 Pixl.js 设备内部，不是本机目录。
        </p>
        <p class="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-2.5 py-2 text-[10px] leading-relaxed text-amber-300/90">
          <Moon :size="12" class="mt-0.5 shrink-0" />
          <span>
            注意：设备的自动休眠只被按键和 NFC 读卡重置，蓝牙传输不算活动。批量读取前请在设备「设置 → 休眠时间（Sleep Timer）」里调大或关掉，否则几分钟就会中断。中断也不丢进度——已读的文件下次自动跳过。
          </span>
        </p>
        <p v-if="dirError" class="mt-1 text-[10px] text-rose-300">{{ dirError }}</p>
      </div>

      <div v-if="candidates.length > 0" class="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-white/[0.06] bg-black/25 p-1.5">
        <button
          v-for="candidate in candidates"
          :key="candidate.path"
          type="button"
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition"
          :class="selectedPath === candidate.path ? 'bg-accent/15 ring-1 ring-accent/40' : 'hover:bg-white/[0.05]'"
          :disabled="busy"
          @click="selectCandidate(candidate.path)"
        >
          <HardDrive :size="13" class="shrink-0" :class="selectedPath === candidate.path ? 'text-accent' : 'text-zinc-500'" />
          <span class="min-w-0 flex-1">
            <span class="block truncate font-mono text-[11px] text-zinc-200">{{ candidate.name }}</span>
            <span class="block truncate font-mono text-[10px] text-zinc-500">{{ candidate.path }}</span>
          </span>
          <span class="shrink-0 font-mono text-[10px] text-zinc-400">{{ formatBytes(candidate.size) }}</span>
          <CheckCircle2 v-if="selectedPath === candidate.path" :size="14" class="shrink-0 text-accent" />
        </button>
      </div>
      <p v-else-if="scanned && !scanning" class="rounded-xl border border-dashed border-white/[0.08] px-4 py-6 text-center text-[11px] leading-relaxed text-zinc-500">
        所选目录（<span class="font-mono">{{ scannedDirs.join('、') || '—' }}</span>）中未找到 .bin 文件。<br />
        你可以勾选 <span class="font-mono">/amiidb</span> 或填写自定义目录后重新扫描，也可先在 Pixl.js 内置 Amiibo Database 中保存卡片再回来扫描。
      </p>
      <p v-else-if="scanning" class="rounded-xl border border-white/[0.06] bg-black/25 px-4 py-6 text-center text-[11px] text-zinc-500">
        正在通过 0x16 扫描设备目录…
      </p>

      <!-- Recognized card summary -->
      <div v-if="recognized && selectedCandidate" class="rounded-xl border border-accent/25 bg-accent/[0.05] p-3">
        <div class="flex gap-2.5">
          <ShieldCheck :size="17" class="mt-0.5 shrink-0 text-accent" />
          <div class="min-w-0 flex-1 text-[11px] leading-relaxed">
            <p class="text-sm font-semibold text-zinc-100">
              {{ getZhName(recognized) }}
              <span class="ml-1 text-[11px] font-normal text-zinc-400">{{ recognized.name }}</span>
            </p>
            <p class="mt-0.5 break-all font-mono text-[10px] text-zinc-400">{{ recognized.key }}</p>
            <p class="mt-1.5 text-zinc-400">
              源文件：<span class="font-mono text-zinc-200">{{ selectedCandidate.path }}</span>
            </p>
            <p class="mt-0.5 text-zinc-400">
              <template v-if="candidateIsTarget">
                该文件已位于目标路径，认领只会执行 0x16 对账并写入本地绑定，不会重写文件。
              </template>
              <template v-else>
                将复制到 <span class="font-mono text-accent">{{ targetPath }}</span>；写入前会再次用 0x16 检查，若已存在则绝不覆盖。
              </template>
            </p>
            <p v-if="createdCustom" class="mt-1 text-zinc-500">图鉴中原本没有此 ID，已自动创建本机自定义卡；可在「自定义卡」中补全名称与系列。</p>
          </div>
        </div>
      </div>

      <p v-if="error" class="flex items-start gap-1.5 rounded-lg border border-rose-400/20 bg-rose-400/[0.06] px-2.5 py-2 text-[11px] leading-relaxed text-rose-300">
        <AlertTriangle :size="12" class="mt-0.5 shrink-0" />
        {{ error }}
      </p>

      <p class="text-[11px] leading-relaxed text-zinc-500">
        适用场景：先在 Pixl.js 内置 Amiibo Database 应用里把卡片保存到设备（根目录、/amiibo、/Fixed、/amiidb 或自定义目录），再在这里一键识别 ID 并归档为固定卡。
        读取与写入只在本机浏览器与你的设备之间进行。
      </p>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <p class="min-w-0 flex-1 text-[11px] leading-snug text-zinc-500">
          <template v-if="claimingAll">{{ claimAllProgress }}</template>
          <template v-else-if="claimAllSummary">{{ claimAllSummary }}</template>
          <template v-else>
            {{ selectedCandidate ? (recognized ? '确认后将归档到 Fixed 并更新本地绑定' : '下一步将读取该 .bin 的 0x54–0x5F 明文 ID') : '先扫描并选择一个 .bin 文件' }}
          </template>
        </p>
        <div class="flex shrink-0 items-center gap-2">
          <button type="button" class="btn-soft btn-xs sm:text-sm" :disabled="busy" @click="close">关闭</button>
          <button
            v-if="candidates.length > 0"
            type="button"
            class="btn-soft btn-xs sm:text-sm"
            :disabled="busy"
            :title="`自动识别并归档全部 ${candidates.length} 个候选文件，无需逐个选择`"
            @click="claimAll"
          >
            <Loader2 v-if="claimingAll" :size="14" class="animate-spin" />
            <CheckCircle2 v-else :size="14" />
            全部认领（{{ candidates.length }} 张）
          </button>
          <button
            type="button"
            class="btn-primary btn-xs sm:text-sm"
            :disabled="!selectedCandidate || busy"
            @click="onPrimary"
          >
            <Loader2 v-if="busy" :size="14" class="animate-spin" />
            <ShieldCheck v-else-if="recognized" :size="14" />
            <Upload v-else :size="14" />
            {{ !selectedCandidate ? '读取并识别' : !recognized ? (reading ? '读取中…' : '读取并识别') : candidateIsTarget ? '认领绑定' : '归档为固定卡并绑定' }}
          </button>
        </div>
      </div>
    </template>
  </BaseModal>
</template>
