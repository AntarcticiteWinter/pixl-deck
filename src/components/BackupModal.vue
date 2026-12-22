<script setup lang="ts">
import { computed, watch } from 'vue';
import { Archive, Download, HardDrive, Loader2, RefreshCw } from 'lucide-vue-next';
import BaseModal from './BaseModal.vue';
import { deviceState, downloadFixedCard, exportBackupZip, refreshBackupFiles } from '../stores/device';
import { formatBytes } from '../utils/format';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const files = computed(() => deviceState.backupFiles);
const totalBytes = computed(() => files.value.reduce((sum, file) => sum + file.size, 0));
const isConnected = computed(() => deviceState.status === 'connected');
const busy = computed(() => deviceState.busy);

watch(
  () => props.open,
  (open) => {
    if (open && isConnected.value) void refreshBackupFiles();
  },
);

function close(): void {
  if (busy.value) return;
  emit('close');
}
</script>

<template>
  <BaseModal
    :open="open"
    title="存档备份"
    subtitle="Pixl.js 设备内 /Fixed/ · 单卡下载或批量打包 .zip"
    max-width="max-w-xl"
    :closable="!busy"
    @close="close"
  >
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

    <template #footer>
      <div class="flex items-center justify-between gap-3">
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
    </template>
  </BaseModal>
</template>
