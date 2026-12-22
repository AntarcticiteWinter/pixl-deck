<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  Trash2,
} from 'lucide-vue-next';
import BaseModal from './BaseModal.vue';
import { settings, updateSettings } from '../stores/settings';
import { catalogState, clearCatalogCacheAction, refreshCatalog, sourceLabel } from '../stores/catalog';
import { formatDateTime } from '../utils/format';
import { pushToast } from '../stores/toasts';
import { DEFAULT_API_URL } from '../services/settings';
import {
  clearKeyRetail,
  importKeyRetailFile,
  keyRetailState,
  persistCurrentKey,
  unpersistCurrentKey,
} from '../stores/keyRetail';
import { amiiboBinGenerator } from '../services/amiibo/keyGenerator';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const apiDraft = ref(settings.apiUrl);
const apiError = ref('');
const keyBusy = ref(false);

const cache = computed(() => catalogState.cache);
const cacheCount = computed(() => cache.value?.items.length ?? 0);

watch(
  () => props.open,
  (open) => {
    if (open) {
      apiDraft.value = settings.apiUrl;
      apiError.value = '';
    }
  },
);

function normalizeApiUrl(input: string): string | null {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

async function onSaveAndRefresh(): Promise<void> {
  const normalized = normalizeApiUrl(apiDraft.value);
  if (!normalized) {
    apiError.value = '请输入合法的 http(s) URL（例如 https://amiiboapi.org/api/amiibo/）';
    return;
  }
  apiError.value = '';
  apiDraft.value = normalized;
  const changed = normalized !== settings.apiUrl;
  if (changed) updateSettings({ apiUrl: normalized });
  void (async () => {
    let ok = await refreshCatalog();
    // If an older in-flight request for the previous URL was shared, run once more for the new URL.
    if (!ok && settings.apiUrl === normalized && catalogState.sourceUrl !== normalized) {
      ok = await refreshCatalog();
    }
    if (ok && settings.apiUrl === normalized) {
      pushToast('success', changed ? '已切换数据源并刷新图鉴' : '图鉴已刷新', `${catalogState.items.length} 条 · ${sourceLabel(catalogState.source)}`);
    }
  })();
}

function onResetApi(): void {
  apiDraft.value = DEFAULT_API_URL;
  void onSaveAndRefresh();
}

async function onClearCache(): Promise<void> {
  await clearCatalogCacheAction();
  pushToast('success', '已清除 IndexedDB 图鉴缓存', '当前页面仍保留内存中的图鉴；下次刷新会重新从数据源拉取。');
}

async function onPersistChange(event: Event): Promise<void> {
  const checked = (event.target as HTMLInputElement).checked;
  updateSettings({ keyRetailPersist: checked });
  if (checked) {
    if (keyRetailState.loaded) {
      const ok = await persistCurrentKey();
      pushToast(
        ok ? 'success' : 'warning',
        ok ? '已将当前密钥写入本机 IndexedDB' : '写入 IndexedDB 失败',
        ok ? '仅保存在当前浏览器，可随时在本页清除。' : '当前密钥仍仅保存在内存中。',
      );
    }
  } else {
    await unpersistCurrentKey();
    pushToast(
      'info',
      '已移除持久化的密钥副本',
      keyRetailState.loaded ? '当前会话内存中的密钥仍然可用，关闭页面后自动清除。' : '',
    );
  }
}

async function onKeyFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  input.value = '';
  if (!file) return;
  keyBusy.value = true;
  try {
    const result = await importKeyRetailFile(file);
    if (result.ok) {
      pushToast(
        'success',
        'key_retail.bin 已载入（仅本机）',
        keyRetailState.persisted ? `${result.message} · 已按你的选择写入本机 IndexedDB` : `${result.message} · 仅保存在浏览器内存，关闭页面即清除`,
      );
    } else {
      pushToast('error', '密钥文件无效', result.message);
    }
  } catch (err) {
    pushToast('error', '读取密钥文件失败', err instanceof Error ? err.message : String(err));
  } finally {
    keyBusy.value = false;
  }
}

async function onClearKey(): Promise<void> {
  await clearKeyRetail();
  pushToast('success', '已清除内存与本机 IndexedDB 中的密钥');
}
</script>

<template>
  <BaseModal :open="open" title="设置" subtitle="数据源、缓存、计数偏好与本地密钥" max-width="max-w-2xl" @close="emit('close')">
    <div class="space-y-4">
      <!-- API source -->
      <section class="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
        <div class="flex items-center gap-2">
          <Database :size="15" class="text-accent" />
          <h4 class="text-sm font-semibold text-zinc-100">图鉴数据源</h4>
          <span class="chip-accent ml-auto">{{ sourceLabel(catalogState.source) }}</span>
        </div>
        <p class="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
          冷启动先渲染本地 IndexedDB 缓存或离线兜底，再后台静默拉取更新；请求使用 15 秒 AbortController 超时与并发去重。可切换为自定义镜像地址。
        </p>
        <div class="mt-2.5 flex flex-col gap-2 sm:flex-row">
          <input
            v-model="apiDraft"
            type="url"
            class="input-dark min-w-0 flex-1 font-mono text-xs"
            placeholder="https://amiiboapi.org/api/amiibo/"
            spellcheck="false"
            autocomplete="off"
            aria-label="自定义 API 数据源 URL"
            @keydown.enter.prevent="onSaveAndRefresh"
          />
          <div class="flex shrink-0 gap-2">
            <button type="button" class="btn-primary btn-xs flex-1 sm:flex-none sm:text-sm" :disabled="catalogState.loading" @click="onSaveAndRefresh">
              <Loader2 v-if="catalogState.loading" :size="13" class="animate-spin" />
              <RefreshCw v-else :size="13" />
              保存并刷新
            </button>
            <button type="button" class="btn-soft btn-xs sm:text-sm" title="恢复默认数据源并刷新" @click="onResetApi">恢复默认</button>
          </div>
        </div>
        <p v-if="apiError" class="mt-1.5 flex items-center gap-1.5 text-[11px] text-rose-300">
          <AlertTriangle :size="12" />
          {{ apiError }}
        </p>
        <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
          <span>默认源：<span class="break-all font-mono text-zinc-400">{{ DEFAULT_API_URL }}</span></span>
          <span v-if="catalogState.sourceUrl" class="break-all">当前：<span class="font-mono text-zinc-400">{{ catalogState.sourceUrl }}</span></span>
        </div>
        <p v-if="catalogState.error" class="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-200/90">
          <AlertTriangle :size="12" class="mt-0.5 shrink-0" />
          <span>{{ catalogState.error }}</span>
        </p>
      </section>

      <!-- Cache -->
      <section class="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
        <div class="flex items-center gap-2">
          <h4 class="text-sm font-semibold text-zinc-100">全量图鉴缓存（IndexedDB）</h4>
          <span class="ml-auto font-mono text-[11px] text-zinc-500">{{ cacheCount }} 条</span>
        </div>
        <p class="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
          全量图鉴只存放在 IndexedDB（记录 fetchedAt 与 sourceUrl）；localStorage 仅保存主题、API 地址与偏好开关等极小配置。
        </p>
        <div v-if="cache" class="mt-2 space-y-1 rounded-xl border border-white/[0.05] bg-black/30 px-3 py-2.5 text-[11px]">
          <p class="text-zinc-400">拉取时间：<span class="font-mono text-zinc-300">{{ formatDateTime(cache.fetchedAt) }}</span></p>
          <p class="break-all text-zinc-400">来源：<span class="font-mono text-zinc-300">{{ cache.sourceUrl }}</span></p>
        </div>
        <p v-else class="mt-2 rounded-xl border border-white/[0.05] bg-black/30 px-3 py-2.5 text-[11px] text-zinc-500">尚无缓存，当前使用离线兜底 / 在线数据。</p>
        <div class="mt-2.5 flex flex-wrap gap-2">
          <button type="button" class="btn-soft btn-xs" :disabled="catalogState.loading" @click="refreshCatalog()">
            <Loader2 v-if="catalogState.loading" :size="12" class="animate-spin" />
            <RefreshCw v-else :size="12" />
            刷新图鉴
          </button>
          <button type="button" class="btn-soft btn-xs" :disabled="!cache || catalogState.loading" @click="onClearCache">
            <Trash2 :size="12" />
            清除缓存
          </button>
        </div>
      </section>

      <!-- Counter preference -->
      <section class="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <h4 class="text-sm font-semibold text-zinc-100">切换卡片时自动 +1</h4>
            <p class="mt-1 text-[11px] leading-relaxed text-zinc-500">
              默认关闭：点选卡片不等于已在 Switch 上刷卡，请在展柜中手动点击「+1 已刷卡」校准。开启后每次切换选中卡片会自动累计 1 次。
            </p>
          </div>
          <button
            type="button"
            role="switch"
            :aria-checked="settings.autoIncrementOnSelect"
            aria-label="切换卡片时自动 +1"
            class="relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition"
            :class="settings.autoIncrementOnSelect ? 'border-accent/60 bg-accent/80' : 'border-white/10 bg-white/[0.06]'"
            @click="updateSettings({ autoIncrementOnSelect: !settings.autoIncrementOnSelect })"
          >
            <span
              class="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all"
              :class="settings.autoIncrementOnSelect ? 'left-[22px]' : 'left-0.5'"
            />
          </button>
        </div>
      </section>

      <!-- key_retail.bin (optional advanced) -->
      <section class="rounded-2xl border border-amber-400/15 bg-amber-400/[0.025] p-4">
        <div class="flex items-center gap-2">
          <KeyRound :size="15" class="text-amber-300" />
          <h4 class="text-sm font-semibold text-zinc-100">高级（可选）：本地 key_retail.bin</h4>
          <span class="chip ml-auto border-amber-400/25 bg-amber-400/10 text-amber-200">仅本机</span>
        </div>
        <div class="mt-2 flex gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-2.5 text-[11px] leading-relaxed text-amber-200/85">
          <AlertTriangle :size="13" class="mt-0.5 shrink-0" />
          <p>
            <span class="font-semibold">风险提示：</span>key_retail.bin 含受版权保护的零售密钥，本项目不附带、不提交、不上传任何密钥或 .bin 文件。请仅使用你合法获取的文件。默认只保存在浏览器内存；勾选持久化后才会写入本机 IndexedDB（共用电脑存在泄露风险）。
          </p>
        </div>

        <div class="mt-2.5 flex flex-wrap items-center gap-2">
          <label class="btn-soft btn-xs cursor-pointer">
            <input type="file" accept=".bin,application/octet-stream" class="sr-only" :disabled="keyBusy" @change="onKeyFileChange" />
            <Loader2 v-if="keyBusy" :size="12" class="animate-spin" />
            <KeyRound v-else :size="12" />
            选择 key_retail.bin
          </label>
          <button v-if="keyRetailState.loaded" type="button" class="btn-soft btn-xs text-rose-300" :disabled="keyBusy" @click="onClearKey">
            <Trash2 :size="12" />
            清除密钥
          </button>
          <label class="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-400">
            <input
              type="checkbox"
              class="h-3.5 w-3.5 accent-[rgb(var(--accent-rgb))]"
              :checked="settings.keyRetailPersist"
              @change="onPersistChange"
            />
            允许持久化到本机 IndexedDB
          </label>
        </div>

        <div v-if="keyRetailState.loaded" class="mt-2.5 flex items-start gap-2.5 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-2.5">
          <CheckCircle2 :size="15" class="mt-0.5 shrink-0 text-emerald-300" />
          <div class="min-w-0 text-[11px] leading-relaxed">
            <p class="truncate text-zinc-200">{{ keyRetailState.sourceName }} · {{ keyRetailState.byteLength }}B</p>
            <p class="mt-0.5 break-all font-mono text-[10px] text-zinc-500">SHA-256 指纹前 8 字节：{{ keyRetailState.fingerprint }}</p>
            <p class="mt-0.5 text-zinc-400">{{ keyRetailState.persisted ? '已持久化到本机 IndexedDB' : '仅保存在当前会话内存，关闭页面即清除' }}</p>
          </div>
        </div>
        <p v-else class="mt-2 text-[11px] text-zinc-500">尚未载入密钥文件。</p>

        <div class="mt-2.5 rounded-xl border border-white/[0.06] bg-black/30 px-3 py-2.5">
          <div class="flex items-center gap-2 text-[11px]">
            <Lock :size="12" :class="amiiboBinGenerator.available ? 'text-emerald-300' : 'text-zinc-500'" />
            <span class="font-medium text-zinc-300">前端按 head+tail 生成 .bin 引擎</span>
            <span class="chip ml-auto" :class="amiiboBinGenerator.available ? 'border-emerald-400/30 text-emerald-300' : 'text-zinc-400'">
              {{ amiiboBinGenerator.available ? '已启用' : '未启用（接口已预留）' }}
            </span>
          </div>
          <p class="mt-1.5 text-[11px] leading-relaxed text-zinc-500">{{ amiiboBinGenerator.reason }}</p>
          <p class="mt-1 text-[11px] leading-relaxed text-zinc-500">
            当前绑定固定卡 / 临时新卡请使用「上传已有合法 .bin」；密钥导入不会自动启用生成，也不会绕过任何签名校验。
          </p>
        </div>
      </section>

      <!-- About -->
      <section class="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4 text-[11px] leading-relaxed text-zinc-500">
        <h4 class="text-sm font-semibold text-zinc-100">关于与来源</h4>
        <p class="mt-1.5">
          PixlDeck（像素卡组）是爱好者非官方工具，与任天堂无关。协议实现基于
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://github.com/solosky/pixl.js" target="_blank" rel="noopener noreferrer">pixl.js <ExternalLink :size="10" /></a>
          源码核查；BLE 传输与 MTU 探测部分改编自
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://github.com/tasken/Mochi" target="_blank" rel="noopener noreferrer">Mochi（MIT）<ExternalLink :size="10" /></a>，
          版权声明见 <span class="font-mono text-zinc-400">THIRD_PARTY_NOTICES.md</span>；图鉴数据来自
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://amiiboapi.org/" target="_blank" rel="noopener noreferrer">AmiiboAPI <ExternalLink :size="10" /></a>。
        </p>
        <p class="mt-1.5">v1.0.0 · 纯静态前端，无后端、无账号、无遥测；所有绑定与计数仅保存在当前浏览器 IndexedDB。</p>
      </section>
    </div>
  </BaseModal>
</template>
