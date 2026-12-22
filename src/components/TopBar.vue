<script setup lang="ts">
import { computed } from 'vue';
import {
  AlertTriangle,
  Archive,
  Bluetooth,
  CircleHelp,
  FlaskConical,
  Loader2,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Unplug,
  Zap,
} from 'lucide-vue-next';
import type { Component } from 'vue';
import type { ThemeKey } from '../types';
import type { DisplayMode } from '../types/settings';
import { settings, updateSettings } from '../stores/settings';
import {
  connectDemo,
  connectRealWithDevice,
  deviceState,
  disconnectDevice,
  setMode,
} from '../stores/device';
import { pushToast } from '../stores/toasts';
import { connectDirectWithDevice, disconnectDirect, directState } from '../stores/direct';
import { getWebBluetoothUnsupportedReason, isAmiibolinkDeviceName, requestSmartDevice } from '../services/ble/webBluetoothAdapter';

const emit = defineEmits<{
  (e: 'open-settings'): void;
  (e: 'open-backup'): void;
  (e: 'open-claim'): void;
  (e: 'open-direct'): void;
  (e: 'open-guide'): void;
}>();

const THEME_OPTIONS: Array<{ key: ThemeKey; label: string; glyph: string }> = [
  { key: 'zelda', label: '塞尔达传说', glyph: '塞' },
  { key: 'splatoon', label: '斯普拉遁', glyph: '喷' },
  { key: 'acnh', label: '动物森友会', glyph: '森' },
  { key: 'mario', label: '超级马力欧', glyph: '马' },
  { key: 'plain', label: '素色经典（纯色）', glyph: '素' },
];

const MODE_OPTIONS: Array<{ key: DisplayMode; label: string; title: string; icon: Component }> = [
  { key: 'dark', label: '深色', title: '深色展柜', icon: Moon },
  { key: 'light', label: '亮色', title: '亮色明快', icon: Sun },
];

const isConnected = computed(() => deviceState.status === 'connected');
const isConnecting = computed(() => deviceState.status === 'connecting');
const isDirectConnected = computed(() => directState.status === 'connected');
const isDirectConnecting = computed(() => directState.status === 'connecting');
const isDirectActive = computed(() => directState.status !== 'disconnected');

const statusText = computed(() => {
  if (directState.status === 'connecting') return '直刷连接中…';
  if (isDirectConnected.value) return directState.kind === 'demo' ? '直刷已连接（Demo）' : '直刷已连接';
  if (deviceState.status === 'connecting') return '连接中…';
  if (deviceState.status === 'connected') return deviceState.adapterKind === 'demo' ? 'Demo 已连接' : '蓝牙已连接';
  return '未连接';
});

const statusSub = computed(() => {
  if (isDirectConnected.value && directState.info) {
    return `AmiiboLink V${directState.info.protocol} · ${directState.info.firmware}`;
  }
  if (isDirectConnecting.value) return '请选择 amiibolink 设备';
  if (isConnected.value && deviceState.info) {
    return `v${deviceState.info.version || '?'} · ${deviceState.drive?.label ?? '?'}: · ${deviceState.info.maxChunkSize}B`;
  }
  return isConnecting.value ? '请选择 Pixl.js / amiibolink 设备' : '桌面 Chrome / Edge';
});

const statusDotClass = computed(() => {
  if (isDirectConnected.value) return 'bg-accent shadow-[0_0_10px_rgb(var(--accent-rgb))]';
  if (directState.status === 'connecting') return 'bg-amber-300 animate-pulse';
  if (deviceState.status === 'connected') return 'bg-accent shadow-[0_0_10px_rgb(var(--accent-rgb))]';
  if (deviceState.status === 'connecting') return 'bg-amber-300 animate-pulse';
  return 'bg-zinc-600';
});

function onConnectClick(): void {
  if (isConnecting.value || deviceState.busy || deviceState.status === 'connecting') return;
  if (deviceState.status === 'connected') {
    if (deviceState.busy) {
      pushToast('warning', '设备正在执行操作', '请等待当前写入 / 读取完成后再断开连接，避免中断传输。');
      return;
    }
    void disconnectDevice();
    return;
  }
  updateSettings({ demoMode: false });
  void smartConnectBle();
}

/**
 * Unified smart connect: one picker lists the device whether the OLED runs 文件传输
 * ("Pixl.js") or AmiiboLink ("amiibolink"); the advertised name routes the session to
 * the matching channel automatically. If a direct session is still open it is dropped
 * first — the device runs a single app at a time, so whichever button the user clicks
 * wins.
 */
async function smartConnectBle(): Promise<void> {
  const unsupported = getWebBluetoothUnsupportedReason();
  if (unsupported) {
    const detail =
      unsupported === 'insecure-context'
        ? 'Web Bluetooth 需要 HTTPS 或 localhost 安全上下文。请使用桌面版 Chrome / Edge 打开，或切换到 Demo 模式完整体验。'
        : '当前浏览器不支持 Web Bluetooth（Safari、Firefox、iOS 均不支持）。请使用桌面版 Chrome / Edge，或切换到 Demo 模式完整体验。';
    pushToast('warning', '当前环境无法使用 Web Bluetooth', detail, 9000);
    return;
  }
  if (isDirectActive.value) {
    // Fire-and-forget keeps requestDevice inside the click gesture.
    void disconnectDirect();
    pushToast('info', '已自动断开 AmiiboLink 直刷', '设备同一时间只运行一个应用：现在换连文件传输 / 自动识别通道。');
  }
  let device: BluetoothDevice;
  try {
    device = await requestSmartDevice();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') {
      pushToast('info', '已取消选择蓝牙设备');
    } else {
      pushToast('error', '蓝牙连接失败', err instanceof Error ? err.message : String(err), 8000);
    }
    return;
  }
  if (isAmiibolinkDeviceName(device.name)) {
    await connectDirectWithDevice(device);
  } else {
    await connectRealWithDevice(device);
  }
}

function onDemoClick(): void {
  if (isConnecting.value || deviceState.busy) return;
  if (isDirectActive.value) {
    // Demo needs no BLE gesture: drop the direct session, then connect.
    void disconnectDirect().then(() => {
      pushToast('info', '已自动断开 AmiiboLink 直刷', '现在切换到 Demo 文件传输模式。');
      if (deviceState.status === 'disconnected') {
        updateSettings({ demoMode: true });
        void connectDemo();
      }
    });
    return;
  }
  if (deviceState.status === 'connected') {
    if (deviceState.adapterKind === 'demo') {
      void disconnectDevice();
    } else {
      pushToast('info', '请先断开蓝牙连接', 'Demo 模式与真实 BLE 连接互斥；断开当前 Pixl.js 后即可切换到 Demo。');
    }
    return;
  }
  updateSettings({ demoMode: true });
  void connectDemo();
}

function onModeClick(mode: 'fixed' | 'temp'): void {
  if (deviceState.busy || isConnecting.value) return;
  setMode(mode);
}
</script>

<template>
  <header class="topbar-glass sticky top-0 z-30 border-b backdrop-blur-xl">
    <div class="mx-auto flex max-w-[1680px] flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:px-5">
      <!-- Brand -->
      <div class="flex min-w-0 items-center gap-2.5">
        <svg viewBox="0 0 40 40" class="h-9 w-9 shrink-0 drop-shadow-[0_0_10px_rgb(var(--accent-rgb)/0.45)]" aria-hidden="true">
          <rect x="2" y="2" width="36" height="36" rx="11" fill="#0b0b12" stroke="rgb(var(--accent-rgb) / 0.45)" />
          <path d="M20 7.5 32.5 20 20 32.5 7.5 20Z" fill="rgb(var(--accent-rgb) / 0.16)" stroke="rgb(var(--accent-rgb))" stroke-width="1.7" />
          <path d="M20 13.5 26.5 20 20 26.5 13.5 20Z" fill="rgb(var(--accent-rgb))" />
          <rect x="17" y="17" width="6" height="6" rx="1.2" fill="#050507" />
          <circle cx="31" cy="9" r="2.2" fill="rgb(var(--accent2-rgb))" />
        </svg>
        <div class="leading-none">
          <div class="flex items-baseline gap-1.5">
            <span class="text-[17px] font-extrabold tracking-tight text-white">PixlDeck</span>
          </div>
          <p class="mt-1 hidden text-[10px] text-zinc-500 md:block">Amiibo 图鉴 · Pixl.js (OLED) Web Bluetooth 遥控台</p>
        </div>
      </div>

      <!-- Connection status -->
      <div class="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5">
        <span class="h-2 w-2 shrink-0 rounded-full" :class="statusDotClass" />
        <div class="leading-tight">
          <div class="text-xs font-medium text-zinc-200">{{ statusText }}</div>
          <div class="font-mono text-[10px] text-zinc-500">{{ statusSub }}</div>
        </div>
      </div>

      <!-- Right controls -->
      <div class="ml-auto flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
        <!-- Connect / disconnect -->
        <button
          type="button"
          class="btn text-xs sm:text-sm"
          :class="isConnected ? 'btn-soft' : 'btn-primary'"
          :disabled="isConnecting"
          :title="isConnected ? '断开当前设备' : '智能连接：自动识别设备当前在「文件传输」还是 AmiiboLink 应用，连上哪个用哪个'"
          @click="onConnectClick"
        >
          <Loader2 v-if="isConnecting" :size="15" class="animate-spin" />
          <Unplug v-else-if="isConnected" :size="15" />
          <Bluetooth v-else :size="15" />
          <span>{{ isConnected ? '断开' : isConnecting ? '连接中' : '蓝牙连接' }}</span>
        </button>

        <!-- AmiiboLink direct push / usage modal -->
        <button
          type="button"
          class="btn text-xs sm:text-sm"
          :class="
            isDirectConnected
              ? 'border border-accent/50 bg-accent/15 text-accent shadow-accent-sm'
              : 'btn-soft'
          "
          :disabled="isConnecting || isDirectConnecting"
          aria-label="AmiiboLink 直刷 / 使用说明"
          title="AmiiboLink 直刷：把 OLED 切到 AmiiboLink 应用后点这里（设备在文件传输应用时会自动改连文件传输）"
          @click="emit('open-direct')"
        >
          <Loader2 v-if="isDirectConnecting" :size="14" class="animate-spin" />
          <Zap v-else :size="14" />
          <span class="hidden md:inline">{{ isDirectConnected ? '直刷已连' : '直刷' }}</span>
        </button>

        <!-- Demo toggle -->
        <button
          type="button"
          class="btn text-xs transition sm:text-sm"
          :class="
            isConnected && deviceState.adapterKind === 'demo'
              ? 'border border-accent/50 bg-accent/15 text-accent shadow-accent-sm'
              : 'btn-soft'
          "
          :disabled="isConnecting || deviceState.busy || (isConnected && deviceState.adapterKind !== 'demo')"
          title="无硬件 / 非 Chrome 环境也可完整体验 UI 与状态机"
          @click="onDemoClick"
        >
          <FlaskConical :size="14" />
          <span class="hidden sm:inline">Demo</span>
          <span class="sm:hidden">Demo</span>
        </button>

        <!-- Divider -->
        <span class="mx-0.5 hidden h-6 w-px bg-white/[0.08] sm:block" />

        <!-- Mode switch -->
        <div class="flex items-center rounded-xl border border-white/[0.08] bg-black/40 p-0.5" role="group" aria-label="卡片模式">
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-[10px] px-2 py-1.5 text-xs font-medium transition sm:px-2.5"
            :class="deviceState.mode === 'fixed' ? 'bg-accent on-accent shadow-accent-sm' : 'text-zinc-400 hover:text-zinc-100'"
            :disabled="deviceState.busy || isConnecting"
            title="固定卡：Pixl.js 设备内 /Fixed/<key>.bin，已存在绝不覆盖"
            @click="onModeClick('fixed')"
          >
            <ShieldCheck :size="14" />
            <span>固定卡</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-[10px] px-2 py-1.5 text-xs font-medium transition sm:px-2.5"
            :class="deviceState.mode === 'temp' ? 'bg-accent on-accent shadow-accent-sm' : 'text-zinc-400 hover:text-zinc-100'"
            :disabled="deviceState.busy || isConnecting"
            title="临时新卡：仅操作根目录 _temp_spin.bin，不触碰 Fixed"
            @click="onModeClick('temp')"
          >
            <Sparkles :size="14" />
            <span>临时新卡</span>
          </button>
        </div>

        <!-- Theme switcher -->
        <div class="flex items-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.025] px-2 py-1.5" role="group" aria-label="主题切换">
          <button
            v-for="theme in THEME_OPTIONS"
            :key="theme.key"
            type="button"
            class="theme-swatch flex items-center justify-center text-[9px] font-bold text-[#07070b]"
            :class="{ 'is-active': settings.theme === theme.key }"
            :data-theme="theme.key"
            :title="`主题：${theme.label}`"
            :aria-label="`切换到主题：${theme.label}`"
            :aria-pressed="settings.theme === theme.key"
            @click="updateSettings({ theme: theme.key })"
          >
            {{ theme.glyph }}
          </button>
        </div>

        <!-- Dark / Light display mode toggle -->
        <div class="mode-toggle flex items-center gap-0.5 rounded-xl border p-0.5" role="group" aria-label="深色 / 亮色模式">
          <button
            v-for="m in MODE_OPTIONS"
            :key="m.key"
            type="button"
            class="mode-btn inline-flex items-center gap-1 rounded-[10px] px-2 py-1.5 text-[11px] font-semibold"
            :class="{ 'is-active': settings.mode === m.key }"
            :aria-pressed="settings.mode === m.key"
            :aria-label="`切换到${m.title}模式`"
            :title="`${m.title}（Dark / Light）`"
            @click="updateSettings({ mode: m.key })"
          >
            <component :is="m.icon" :size="13" />
            <span class="hidden lg:inline">{{ m.label }}</span>
          </button>
        </div>

        <!-- Claim existing device .bin -->
        <button
          type="button"
          class="btn-soft text-xs"
          title="扫描 Pixl.js 现有 .bin 并认领绑定（读取明文 ID → 归档到 Fixed）"
          @click="emit('open-claim')"
        >
          <Search :size="14" />
          <span class="hidden md:inline">认领 .bin</span>
          <span class="md:hidden">认领</span>
        </button>

        <!-- Guide -->
        <button
          type="button"
          class="icon-btn"
          title="使用指引：AmiiboLink 模式设置 / 直刷步骤 / 固定卡与临时卡说明"
          aria-label="打开使用指引"
          @click="emit('open-guide')"
        >
          <CircleHelp :size="17" />
        </button>

        <!-- Backup / settings -->
        <button type="button" class="icon-btn" title="存档备份（单卡下载 / 批量 zip）" aria-label="打开备份弹窗" @click="emit('open-backup')">
          <Archive :size="17" />
        </button>
        <button type="button" class="icon-btn" title="设置（API 数据源 / 缓存 / 偏好 / 密钥）" aria-label="打开设置弹窗" @click="emit('open-settings')">
          <Settings :size="17" />
        </button>
      </div>
    </div>

    <!-- Device warning strip -->
    <div v-if="deviceState.warning" class="border-t border-amber-400/15 bg-amber-400/[0.06] px-4 py-1.5 text-center text-[11px] text-amber-200/90">
      <AlertTriangle :size="12" class="mr-1 inline-block align-[-2px]" />
      {{ deviceState.warning }}
    </div>

    <!-- Busy / progress strip -->
    <Transition name="fade">
      <div v-if="deviceState.busy" class="border-t border-accent/15 bg-accent/[0.05] px-4 py-1.5">
        <div class="mx-auto flex max-w-[1680px] items-center gap-3 text-[11px] text-accent">
          <Loader2 :size="12" class="shrink-0 animate-spin" />
          <span class="shrink-0 font-medium">{{ deviceState.busyLabel || '处理中…' }}</span>
          <div v-if="deviceState.progress" class="min-w-0 flex-1">
            <div class="h-1.5 overflow-hidden rounded-full bg-black/50">
              <div
                class="progress-stripe h-full rounded-full transition-[width] duration-150"
                :style="{
                  width: `${deviceState.progress.total > 0 ? Math.min(100, Math.round((deviceState.progress.done / deviceState.progress.total) * 100)) : 0}%`,
                }"
              />
            </div>
          </div>
          <span v-if="deviceState.progress" class="shrink-0 font-mono text-[10px] text-accent/85">
            {{ deviceState.progress.done }} / {{ deviceState.progress.total }} B
          </span>
        </div>
      </div>
    </Transition>

    <!-- AmiiboLink direct push progress strip -->
    <Transition name="fade">
      <div v-if="directState.busy" class="border-t border-accent/15 bg-accent/[0.05] px-4 py-1.5">
        <div class="mx-auto flex max-w-[1680px] items-center gap-3 text-[11px] text-accent">
          <Loader2 :size="12" class="shrink-0 animate-spin" />
          <span class="shrink-0 font-medium">{{ directState.busyLabel || '正在直刷…' }}</span>
          <div v-if="directState.progress" class="min-w-0 flex-1">
            <div class="h-1.5 overflow-hidden rounded-full bg-black/50">
              <div
                class="progress-stripe h-full rounded-full transition-[width] duration-150"
                :style="{
                  width: `${directState.progress.total > 0 ? Math.min(100, Math.round((directState.progress.sent / directState.progress.total) * 100)) : 0}%`,
                }"
              />
            </div>
          </div>
          <span v-if="directState.progress" class="shrink-0 font-mono text-[10px] text-accent/85">
            {{ directState.progress.sent }} / {{ directState.progress.total }} B
          </span>
        </div>
      </div>
    </Transition>
  </header>
</template>
