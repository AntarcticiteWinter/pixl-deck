<script setup lang="ts">
import { computed, ref } from 'vue';
import { AlertTriangle, CheckCircle2, KeyRound, Loader2, Trash2, Upload } from 'lucide-vue-next';
import { deviceState, readDeviceKey } from '../stores/device';
import {
  clearKeyRetail,
  importKeyRetailFile,
  keyRetailState,
  persistCurrentKey,
  unpersistCurrentKey,
} from '../stores/keyRetail';
import { settings, updateSettings } from '../stores/settings';
import { pushToast } from '../stores/toasts';
import { getCryptoSupport } from '../services/amiibo/keyGenerator';

withDefaults(defineProps<{ compact?: boolean }>(), { compact: false });

const cryptoSupport = computed(() => getCryptoSupport());

const reading = ref(false);
const importing = ref(false);
const dragging = ref(false);

const isConnected = computed(() => deviceState.status === 'connected');
const deviceKeyLabel = computed(() => {
  const label = deviceState.drive?.label ?? 'E';
  return `设备内 ${label}:/${deviceState.keyFile.name || 'key_retail.bin'}`;
});

async function onReadFromDevice(): Promise<void> {
  if (reading.value || deviceState.busy) return;
  reading.value = true;
  try {
    // User-triggered 0x14 re-read (the key is normally auto-read once on connect).
    await readDeviceKey();
  } finally {
    reading.value = false;
  }
}

async function importFile(file: File | null): Promise<void> {
  if (!file || importing.value) return;
  importing.value = true;
  try {
    const result = await importKeyRetailFile(file);
    if (result.ok) {
      pushToast(
        'success',
        'key_retail.bin 已载入（仅本机）',
        keyRetailState.persisted ? `${result.message} · 已按你的选择写入本机 IndexedDB` : `${result.message} · 仅保存在浏览器内存，关闭页面即清除`,
      );
    } else {
      pushToast('error', '密钥校验失败', result.message, 8000);
    }
  } catch (err) {
    pushToast('error', '读取密钥文件失败', err instanceof Error ? err.message : String(err));
  } finally {
    importing.value = false;
  }
}

function onManualFile(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  input.value = '';
  void importFile(file);
}

function onDrop(event: DragEvent): void {
  dragging.value = false;
  void importFile(event.dataTransfer?.files?.[0] ?? null);
}

async function onPersistToggle(event: Event): Promise<void> {
  const checked = (event.target as HTMLInputElement).checked;
  updateSettings({ keyRetailPersist: checked });
  if (checked) {
    if (keyRetailState.loaded) {
      const ok = await persistCurrentKey();
      pushToast(
        ok ? 'success' : 'warning',
        ok ? '已将当前密钥写入本机 IndexedDB' : '写入 IndexedDB 失败',
        ok ? '仅保存在当前浏览器，可随时立即清除。' : '当前密钥仍仅保存在内存中。',
      );
    }
  } else {
    await unpersistCurrentKey();
    pushToast('info', '已移除持久化的密钥副本', keyRetailState.loaded ? '当前会话内存中的密钥仍然可用，关闭页面后自动清除。' : '');
  }
}

async function onClear(): Promise<void> {
  await clearKeyRetail();
  pushToast('success', '已立即清除密钥', '内存与本机 IndexedDB 中的密钥副本均已删除。');
}
</script>

<template>
  <div class="space-y-2.5">
    <!-- Secure context / WebCrypto guard -->
    <div
      v-if="!cryptoSupport.ok"
      class="flex gap-2 rounded-xl border border-rose-400/30 bg-rose-400/[0.07] px-3 py-2.5 text-[11px] leading-relaxed text-rose-200"
    >
      <AlertTriangle :size="14" class="mt-0.5 shrink-0" />
      <p>
        <span class="font-semibold">当前环境无法使用本地签名加密：</span>{{ cryptoSupport.reason }}
        可先切换到 Demo 模式浏览界面，但不要期待在 http://192.168.x.x 这类地址上生成新卡或连接蓝牙。
      </p>
    </div>

    <!-- Loaded status -->
    <div
      v-if="keyRetailState.loaded"
      class="flex items-start gap-2.5 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.06] px-3 py-2.5"
    >
      <CheckCircle2 :size="16" class="mt-0.5 shrink-0 text-emerald-300" />
      <div class="min-w-0 flex-1 text-[11px] leading-relaxed">
        <p class="truncate font-medium text-zinc-100">已加载 160B 密钥 · {{ keyRetailState.sourceName }}</p>
        <p class="mt-0.5 break-all font-mono text-[10px] text-zinc-500">SHA-256 指纹前 8 字节：{{ keyRetailState.fingerprint }}</p>
        <p class="mt-0.5 text-zinc-400">
          {{ keyRetailState.persisted ? '已持久化到本机 IndexedDB' : '仅保存在当前会话内存，关闭页面即清除' }}
        </p>
      </div>
      <button type="button" class="btn-soft btn-xs shrink-0 text-rose-300" title="立即清除内存与 IndexedDB 中的密钥" @click="onClear">
        <Trash2 :size="12" />
        立即清除密钥
      </button>
    </div>

    <!-- Not loaded -->
    <template v-else>
      <div
        v-if="isConnected"
        class="rounded-xl border px-3 py-2.5"
        :class="deviceState.keyFile.exists ? 'border-accent/30 bg-accent/[0.06]' : 'border-white/[0.07] bg-white/[0.02]'"
      >
        <template v-if="deviceState.keyFile.exists">
          <p class="text-[11px] leading-relaxed text-zinc-300">
            在 Pixl.js 设备内检测到 <span class="font-mono text-accent">{{ deviceKeyLabel }}</span>
            <span class="text-zinc-500">（{{ deviceState.keyFile.size }}B）</span>
          </p>
          <button
            type="button"
            class="btn-primary btn-xs mt-2 w-full sm:w-auto"
            :disabled="deviceState.busy || reading"
            title="由你点击触发：0x16 确认存在 → 0x14 读取 160B → 仅保存在浏览器内存"
            @click="onReadFromDevice"
          >
            <Loader2 v-if="reading" :size="13" class="animate-spin" />
            <KeyRound v-else :size="13" />
            从 Pixl.js 重新读取密钥
          </button>
          <p class="mt-1.5 text-[10px] leading-relaxed text-zinc-500">
            连接设备时会自动读取一次（默认开启，可在下方关闭）；此按钮用于手动重新读取。密钥只留在本机浏览器，绝不上传网络。
          </p>
        </template>
        <p v-else-if="deviceState.keyFile.checked" class="text-[11px] leading-relaxed text-zinc-500">
          已检查设备根目录，未发现 key_retail.bin。你可以把合法获取的密钥放到设备根目录后重新连接，或使用下方手动导入。
        </p>
        <p v-else class="text-[11px] leading-relaxed text-zinc-500">尚未检查设备根目录的 key_retail.bin。</p>
      </div>
      <p v-else class="text-[11px] leading-relaxed text-zinc-500">
        连接 Pixl.js 后会自动检测并默认自动读取根目录的 key_retail.bin（可在下方关闭自动读取）；也可以直接手动导入本地文件。
      </p>

      <!-- Manual fallback: file picker + drag & drop -->
      <label
        class="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed px-3 py-2.5 text-center text-[11px] transition"
        :class="dragging ? 'border-accent bg-accent/10 text-accent' : 'border-white/[0.14] bg-black/25 text-zinc-300 hover:border-accent/45 hover:bg-accent/[0.04]'"
        @dragover.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="onDrop"
      >
        <input type="file" accept=".bin,application/octet-stream" class="sr-only" :disabled="importing" @change="onManualFile" />
        <Loader2 v-if="importing" :size="14" class="animate-spin text-accent" />
        <Upload v-else :size="14" class="text-accent" />
        手动选择 / 拖入 key_retail.bin（160B，兜底方式）
      </label>
    </template>

    <!-- Options -->
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[11px] text-zinc-400">
      <label class="inline-flex cursor-pointer items-center gap-1.5" title="连接真机后自动读取设备根目录的 key_retail.bin（160B，仅本机内存）">
        <input
          type="checkbox"
          class="h-3.5 w-3.5 accent-[rgb(var(--accent-rgb))]"
          :checked="settings.keyRetailAutoRead"
          @change="updateSettings({ keyRetailAutoRead: ($event.target as HTMLInputElement).checked })"
        />
        连接后自动读取设备密钥
      </label>
      <span class="text-zinc-500">默认开启，仅内存保存</span>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[11px] text-zinc-400">
      <label class="inline-flex cursor-pointer items-center gap-1.5">
        <input
          type="checkbox"
          class="h-3.5 w-3.5 accent-[rgb(var(--accent-rgb))]"
          :checked="settings.keyRetailPersist"
          @change="onPersistToggle"
        />
        记住到本机浏览器（IndexedDB）
      </label>
      <span class="text-zinc-500">默认关闭，仅内存保存</span>
    </div>

    <div class="flex gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] px-2.5 py-2 text-[10px] leading-relaxed text-amber-200/80">
      <AlertTriangle :size="12" class="mt-0.5 shrink-0" />
      <p>
        严格校验：文件长度必须为 <span class="font-mono">160</span> 字节（两组 80B 主密钥）；若误选 540B 卡片 <span class="font-mono">.bin</span> 会被拒绝。密钥含受版权保护材料，本站不提供、不托管、不外链任何密钥或 .bin 下载，也绝不上传网络。
      </p>
    </div>
  </div>
</template>
