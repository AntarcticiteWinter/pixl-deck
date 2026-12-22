<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import JSZip from 'jszip';
import { Archive, Download, HardDrive, Loader2, RefreshCw, Upload } from 'lucide-vue-next';
import BaseModal from './BaseModal.vue';
import type { DirectDumpSource } from '../types';
import { deviceState, downloadFixedCard, exportBackupZip, refreshBackupFiles } from '../stores/device';
import { cacheDirectDump, directState, readCachedDump } from '../stores/direct';
import { catalogState } from '../stores/catalog';
import { pushToast } from '../stores/toasts';
import { dumpMatchesCard, listCachedDumps, type CachedDumpRecord } from '../services/amiibo/dumpCache';
import { parseAmiiboIdFromDump } from '../services/amiibo/keyGenerator';
import { normalizeAmiiboId, parseAmiiboKey } from '../services/amiibo/normalize';
import { getZhName } from '../services/rewards';
import { downloadBlob, timestampForFile } from '../utils/download';
import { formatBytes, formatDateTime } from '../utils/format';

type BackupTab = 'fixed' | 'direct';

interface DirectBackupManifest {
  format: 'pixldeck-direct-dumps';
  version: 1;
  exportedAt: string;
  count: number;
  dumps: Array<{ key: string; file: string; size: number; source: DirectDumpSource; savedAt: number }>;
}

interface ImportTask {
  key: string;
  bytes: Uint8Array;
  source: DirectDumpSource;
}

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const tab = ref<BackupTab>('fixed');

/* ------------------------------ fixed backups ------------------------------ */

const files = computed(() => deviceState.backupFiles);
const totalBytes = computed(() => files.value.reduce((sum, file) => sum + file.size, 0));
const isConnected = computed(() => deviceState.status === 'connected');
const busy = computed(() => deviceState.busy);

/* ------------------------------ direct backups ----------------------------- */

const directDumps = ref<CachedDumpRecord[]>([]);
const directTotalBytes = computed(() => directDumps.value.reduce((sum, d) => sum + d.size, 0));
const directBusy = ref(false);
const loadingDirect = ref(false);
const importInput = ref<HTMLInputElement | null>(null);

const dumpSourceLabel: Record<DirectDumpSource, string> = {
  generated: '本地签发',
  uploaded: '本地上传',
  device: '设备读取',
};

const nameByKey = computed(() => {
  const map = new Map<string, string>();
  for (const card of catalogState.items) map.set(card.key, getZhName(card));
  return map;
});

const subtitle = computed(() =>
  tab.value === 'fixed'
    ? 'Pixl.js 设备内 /Fixed/ · 单卡下载或批量打包 .zip'
    : '本机浏览器直刷缓存 · 批量导出 / 导入 .zip 或 .bin',
);

async function refreshDirectDumps(): Promise<void> {
  loadingDirect.value = true;
  try {
    directDumps.value = await listCachedDumps();
  } finally {
    loadingDirect.value = false;
  }
}

function normalizeSource(value: unknown): DirectDumpSource {
  return value === 'generated' || value === 'device' || value === 'uploaded' ? value : 'uploaded';
}

/** For raw .bin files without a manifest: find the canonical card key for this dump. */
function resolveRawDumpKey(bytes: Uint8Array): string | null {
  if (bytes.length !== 540) return null;
  const id = parseAmiiboIdFromDump(bytes);
  if (!id) return null;
  const base = normalizeAmiiboId(id.head, id.tail);
  const full = id.variant ? normalizeAmiiboId(id.head, id.tail, id.variant) : base;
  const matches = catalogState.items.filter((card) => dumpMatchesCard(bytes, card.key));
  const exact = matches.find((card) => card.key === full);
  if (exact) return exact.key;
  const plain = matches.find((card) => parseAmiiboKey(card.key)?.variant === undefined);
  if (plain) return plain.key;
  if (matches.length) return matches[0].key;
  return full;
}

async function exportDirectZip(): Promise<void> {
  if (directBusy.value) return;
  directBusy.value = true;
  try {
    const records = await listCachedDumps();
    if (!records.length) {
      directDumps.value = [];
      pushToast('info', '没有可导出的直刷缓存', '先直刷一张卡、绑定上传或导入备份后再试。');
      return;
    }
    const zip = new JSZip();
    const manifestDumps: DirectBackupManifest['dumps'] = [];
    for (const record of records) {
      const file = `dumps/${record.key}.bin`;
      zip.file(file, record.bytes);
      manifestDumps.push({
        key: record.key,
        file,
        size: record.bytes.length,
        source: record.source,
        savedAt: record.savedAt,
      });
    }
    const manifest: DirectBackupManifest = {
      format: 'pixldeck-direct-dumps',
      version: 1,
      exportedAt: new Date().toISOString(),
      count: records.length,
      dumps: manifestDumps,
    };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const fileName = `pixldeck-direct-backup-${timestampForFile()}.zip`;
    downloadBlob(blob, fileName);
    directDumps.value = records;
    pushToast(
      'success',
      `已导出 ${records.length} 张直刷缓存`,
      `${fileName}；压缩包含卡片数据与 UID，请自行妥善保管，不要公开分享。`,
      8500,
    );
  } catch (err) {
    pushToast('error', '打包直刷备份失败', err instanceof Error ? err.message : String(err));
  } finally {
    directBusy.value = false;
  }
}

async function exportSingleDump(record: CachedDumpRecord): Promise<void> {
  if (directBusy.value) return;
  const bytes = await readCachedDump(record.key);
  if (!bytes || bytes.length !== 540) {
    pushToast('warning', '读取直刷缓存失败', '请刷新列表后重试。');
    await refreshDirectDumps();
    return;
  }
  downloadBlob(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }), `${record.key}.bin`);
  pushToast('success', '已导出单卡直刷备份', `${record.key}.bin（540B，保留原 UID）；含卡片数据，请妥善保管。`, 7500);
}

function pickDirectImport(): void {
  if (directBusy.value) return;
  importInput.value?.click();
}

async function importDirectFiles(fileList: File[]): Promise<void> {
  directBusy.value = true;
  const tasks: ImportTask[] = [];
  let failed = 0;
  let mismatched = 0;

  const addTask = (keyRaw: string | null, bytes: Uint8Array, source: DirectDumpSource): boolean => {
    if (bytes.length !== 540) {
      failed += 1;
      return false;
    }
    const parsed = keyRaw ? parseAmiiboKey(keyRaw) : null;
    const key = parsed?.key ?? resolveRawDumpKey(bytes);
    if (!key || !dumpMatchesCard(bytes, key)) {
      mismatched += 1;
      return false;
    }
    tasks.push({ key, bytes, source });
    return true;
  };

  try {
    for (const file of fileList) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip') || file.type.includes('zip')) {
        let zip: JSZip;
        try {
          zip = await JSZip.loadAsync(file);
        } catch {
          failed += 1;
          continue;
        }
        const seen = new Set<string>();
        const manifestFile = zip.file('manifest.json');
        let manifestDumps: unknown = null;
        if (manifestFile) {
          try {
            const parsedManifest = JSON.parse(await manifestFile.async('string')) as Partial<DirectBackupManifest>;
            if (parsedManifest?.format === 'pixldeck-direct-dumps' && Array.isArray(parsedManifest.dumps)) {
              manifestDumps = parsedManifest.dumps;
            }
          } catch {
            // Ignore a malformed manifest and fall through to raw .bin scanning.
          }
        }
        if (Array.isArray(manifestDumps)) {
          for (const rawEntry of manifestDumps) {
            const entry = (rawEntry ?? {}) as Partial<DirectBackupManifest['dumps'][number]>;
            const parsedKey = typeof entry.key === 'string' ? parseAmiiboKey(entry.key) : null;
            const rel = typeof entry.file === 'string' ? entry.file.replace(/\\/g, '/').replace(/^\/+/, '') : '';
            const path = rel || (parsedKey ? `dumps/${parsedKey.key}.bin` : '');
            const entryFile = path ? zip.file(path) : null;
            if (!entryFile || !parsedKey) {
              failed += 1;
              continue;
            }
            seen.add(path);
            try {
              const bytes = await entryFile.async('uint8array');
              addTask(parsedKey.key, bytes, normalizeSource(entry.source));
            } catch {
              failed += 1;
            }
          }
        }
        const binEntries = Object.values(zip.files).filter(
          (entry) => !entry.dir && entry.name.toLowerCase().endsWith('.bin') && !seen.has(entry.name),
        );
        for (const entry of binEntries) {
          try {
            const bytes = await entry.async('uint8array');
            addTask(null, bytes, 'uploaded');
          } catch {
            failed += 1;
          }
        }
      } else if (lower.endsWith('.bin')) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          addTask(null, bytes, 'uploaded');
        } catch {
          failed += 1;
        }
      } else {
        failed += 1;
      }
    }

    const imported: ImportTask[] = [];
    for (const task of tasks) {
      const ok = await cacheDirectDump(task.key, task.bytes, task.source);
      if (ok) imported.push(task);
      else failed += 1;
    }
    await refreshDirectDumps();

    const extras: string[] = [];
    if (failed) extras.push(`${failed} 个文件无效或读取失败`);
    if (mismatched) extras.push(`${mismatched} 个文件 540B 校验 / Amiibo ID 不匹配`);
    if (imported.length > 0) {
      pushToast(
        'success',
        `已导入 ${imported.length} 张直刷缓存`,
        `${extras.length ? `${extras.join('，')}；` : ''}只恢复当前浏览器的直刷缓存，不会写入 Pixl.js 设备。`,
        8500,
      );
    } else {
      pushToast(
        'warning',
        '没有导入任何直刷缓存',
        extras.length ? extras.join('，') : '请选择本页导出的 .zip 或 540B .bin 文件。',
        8000,
      );
    }
  } catch (err) {
    pushToast('error', '导入直刷备份失败', err instanceof Error ? err.message : String(err));
    await refreshDirectDumps();
  } finally {
    directBusy.value = false;
  }
}

async function onImportChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const picked = input.files ? Array.from(input.files) : [];
  input.value = '';
  if (!picked.length) return;
  await importDirectFiles(picked);
}

/* ---------------------------------- shared --------------------------------- */

watch(
  () => props.open,
  (open) => {
    if (open) tab.value = 'fixed';
  },
);

watch(
  () => [props.open, tab.value, directState.revision, isConnected.value] as const,
  ([open, current]) => {
    if (!open) return;
    if (current === 'fixed') {
      if (isConnected.value) void refreshBackupFiles();
    } else {
      void refreshDirectDumps();
    }
  },
  { immediate: true },
);

function close(): void {
  if (busy.value || directBusy.value) return;
  emit('close');
}
</script>

<template>
  <BaseModal
    :open="open"
    title="存档备份"
    :subtitle="subtitle"
    max-width="max-w-xl"
    :closable="!busy && !directBusy"
    @close="close"
  >
    <div class="mb-3 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.06] bg-black/25 p-1 text-xs">
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 transition"
        :class="tab === 'fixed' ? 'bg-accent/15 text-accent ring-1 ring-accent/30' : 'text-zinc-400 hover:text-zinc-100'"
        :disabled="busy || directBusy"
        @click="tab = 'fixed'"
      >
        <HardDrive :size="13" />
        设备固定卡
      </button>
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 transition"
        :class="tab === 'direct' ? 'bg-accent/15 text-accent ring-1 ring-accent/30' : 'text-zinc-400 hover:text-zinc-100'"
        :disabled="busy || directBusy"
        @click="tab = 'direct'"
      >
        <Archive :size="13" />
        本机直刷缓存
        <span class="font-mono text-[10px] opacity-80">{{ directDumps.length }}</span>
      </button>
    </div>

    <!-- Fixed cards on Pixl.js -->
    <template v-if="tab === 'fixed'">
      <div v-if="!isConnected" class="rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-6 text-center text-xs leading-relaxed text-zinc-400">
        请先连接 Pixl.js 或启用 Demo 模式。<br />
        连接后可只读列出 <span class="font-mono text-zinc-300">设备内 /Fixed/</span> 中的 .bin 存档，并导出到本地。
        <p class="mx-auto mt-2 max-w-sm text-[10px] leading-relaxed text-zinc-500">
          /Fixed/ 是 Pixl.js 设备内部存储（固件虚拟盘 E:），不是你手机或电脑上的文件夹。
        </p>
      </div>

      <div v-else class="space-y-3">
        <div class="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
          <div class="flex items-center gap-2 text-xs text-zinc-300" title="Pixl.js 固件内部路径（虚拟盘 E:），不是本机目录">
            <HardDrive :size="14" class="text-accent" />
            <span>设备内 <span class="font-mono">/Fixed/</span></span>
          </div>
          <span class="ml-auto font-mono text-[11px] text-zinc-500">{{ files.length }} 个文件 · {{ formatBytes(totalBytes) }}</span>
          <button type="button" class="btn-soft btn-xs" :disabled="busy" title="重新读取 Fixed 文件列表" @click="refreshBackupFiles">
            <RefreshCw :size="12" />
            刷新列表
          </button>
        </div>

        <div v-if="busy" class="rounded-xl border border-accent/20 bg-accent/[0.05] px-3 py-2.5">
          <div class="flex items-center gap-2 text-[11px] text-accent">
            <Loader2 :size="12" class="animate-spin" />
            <span>{{ deviceState.busyLabel || '处理中…' }}</span>
            <span v-if="deviceState.progress" class="ml-auto font-mono text-[10px]">
              {{ deviceState.progress.done }} / {{ deviceState.progress.total }}
            </span>
          </div>
          <div v-if="deviceState.progress" class="mt-2 h-1.5 overflow-hidden rounded-full bg-black/50">
            <div
              class="progress-stripe h-full rounded-full transition-[width] duration-150"
              :style="{
                width: `${deviceState.progress.total > 0 ? Math.min(100, Math.round((deviceState.progress.done / deviceState.progress.total) * 100)) : 0}%`,
              }"
            />
          </div>
        </div>

        <div v-if="files.length > 0" class="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-white/[0.06] bg-black/25 p-1.5">
          <div
            v-for="file in files"
            :key="file.name"
            class="flex items-center gap-2 rounded-lg px-2.5 py-2 transition hover:bg-white/[0.04]"
          >
            <svg viewBox="0 0 24 24" class="h-3.5 w-3.5 shrink-0 text-accent/80" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
              <path d="M14 3v5h5" />
            </svg>
            <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-200" :title="file.name">{{ file.name }}</span>
            <span class="shrink-0 font-mono text-[10px] text-zinc-500">{{ formatBytes(file.size) }}</span>
            <button
              type="button"
              class="icon-btn h-8 w-8"
              :disabled="busy"
              :title="`下载 ${file.name}`"
              :aria-label="`下载 ${file.name}`"
              @click="downloadFixedCard(file.name)"
            >
              <Download :size="14" />
            </button>
          </div>
        </div>
        <div v-else class="rounded-xl border border-dashed border-white/[0.08] px-4 py-7 text-center text-xs text-zinc-500">
          Fixed 目录中没有可备份的文件。
        </div>

        <p class="text-[11px] leading-relaxed text-zinc-500">
          备份内容是你设备上的合法 .bin 存档，可能包含受版权保护的数据；仅保存在你的本地下载目录，请勿公开传播或提交到仓库。导出过程只读取设备，不会修改或删除任何文件。
        </p>
      </div>
    </template>

    <!-- AmiiboLink direct-push cache in this browser -->
    <template v-else>
      <div class="space-y-3">
        <p class="text-[11px] leading-relaxed text-zinc-400">
          这里备份的是保存在当前浏览器 IndexedDB 里的
          <span class="text-zinc-200">AmiiboLink 直刷 540B 数据</span>（含同一 UID），不在 Pixl.js 设备上。
          可一键打包全部为 <span class="font-mono">.zip</span>；换浏览器或清站点数据后，导入备份即可恢复同一 UID。
        </p>

        <div class="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
          <div class="flex items-center gap-2 text-xs text-zinc-300">
            <HardDrive :size="14" class="text-accent" />
            <span>本机浏览器直刷缓存</span>
          </div>
          <span class="ml-auto font-mono text-[11px] text-zinc-500">{{ directDumps.length }} 张 · {{ formatBytes(directTotalBytes) }}</span>
          <button type="button" class="btn-soft btn-xs" :disabled="directBusy" title="重新读取浏览器中的直刷缓存" @click="refreshDirectDumps">
            <RefreshCw :size="12" :class="loadingDirect ? 'animate-spin' : ''" />
            刷新列表
          </button>
        </div>

        <div v-if="loadingDirect && directDumps.length === 0" class="rounded-xl border border-white/[0.06] bg-black/25 px-4 py-7 text-center text-xs text-zinc-500">
          正在读取直刷缓存…
        </div>
        <div v-else-if="directDumps.length > 0" class="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-white/[0.06] bg-black/25 p-1.5">
          <div
            v-for="record in directDumps"
            :key="record.key"
            class="flex items-center gap-2 rounded-lg px-2.5 py-2 transition hover:bg-white/[0.04]"
          >
            <Archive :size="14" class="shrink-0 text-accent/80" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[11px] text-zinc-200">{{ nameByKey.get(record.key) || record.key }}</span>
              <span class="block truncate font-mono text-[10px] text-zinc-500">
                {{ record.key }} · {{ dumpSourceLabel[record.source] }} · {{ formatDateTime(record.savedAt) }}
              </span>
            </span>
            <span class="shrink-0 font-mono text-[10px] text-zinc-500">{{ formatBytes(record.size) }}</span>
            <button
              type="button"
              class="icon-btn h-8 w-8"
              :disabled="directBusy"
              :title="`下载 ${record.key}.bin`"
              :aria-label="`下载 ${record.key}.bin`"
              @click="exportSingleDump(record)"
            >
              <Download :size="14" />
            </button>
          </div>
        </div>
        <div v-else class="rounded-xl border border-dashed border-white/[0.08] px-4 py-7 text-center text-xs leading-relaxed text-zinc-500">
          本机还没有直刷缓存。<br />
          直刷一次、绑定上传，或点下方「导入 .zip / .bin」恢复备份后会出现在这里。
        </div>

        <p class="text-[11px] leading-relaxed text-zinc-500">
          导出的 .zip / .bin 含卡片数据与 UID，请自行妥善保管，不要公开分享或提交到仓库。导入只恢复浏览器直刷缓存，不会修改设备上的 Fixed / 临时卡文件。
        </p>
      </div>

      <input
        ref="importInput"
        type="file"
        class="hidden"
        multiple
        accept=".zip,.bin,application/zip,application/octet-stream"
        @change="onImportChange"
      />
    </template>

    <template #footer>
      <div v-if="tab === 'fixed'" class="flex items-center justify-between gap-3">
        <p class="min-w-0 flex-1 text-[11px] text-zinc-500">zip 将包含设备内 Fixed 目录下全部文件。</p>
        <div class="flex shrink-0 items-center gap-2">
          <button type="button" class="btn-soft btn-xs sm:text-sm" :disabled="busy" @click="close">关闭</button>
          <button
            type="button"
            class="btn-primary btn-xs sm:text-sm"
            :disabled="!isConnected || files.length === 0 || busy"
            title="读取 Fixed 下全部文件并打包为 .zip 下载"
            @click="exportBackupZip"
          >
            <Loader2 v-if="busy" :size="14" class="animate-spin" />
            <Archive v-else :size="14" />
            打包导出 .zip
          </button>
        </div>
      </div>

      <div v-else class="flex flex-wrap items-center justify-between gap-2">
        <p class="min-w-0 flex-1 text-[11px] text-zinc-500">
          zip 含 manifest.json 与全部 540B 直刷数据；导入不会写入设备。
        </p>
        <div class="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <button type="button" class="btn-soft btn-xs sm:text-sm" :disabled="directBusy" @click="close">关闭</button>
          <button
            type="button"
            class="btn-soft btn-xs sm:text-sm"
            :disabled="directBusy"
            title="导入本页导出的 .zip 或单个 540B .bin 备份（可多选）"
            @click="pickDirectImport"
          >
            <Loader2 v-if="directBusy" :size="14" class="animate-spin" />
            <Upload v-else :size="14" />
            导入 .zip / .bin
          </button>
          <button
            type="button"
            class="btn-primary btn-xs sm:text-sm"
            :disabled="directDumps.length === 0 || directBusy"
            title="把本机全部直刷缓存打包为 .zip 下载"
            @click="exportDirectZip"
          >
            <Loader2 v-if="directBusy" :size="14" class="animate-spin" />
            <Archive v-else :size="14" />
            导出全部 .zip
          </button>
        </div>
      </div>
    </template>
  </BaseModal>
</template>
