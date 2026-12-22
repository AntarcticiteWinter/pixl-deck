<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  Database,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  Trash2,
} from 'lucide-vue-next';
import BaseModal from './BaseModal.vue';
import KeyImportPanel from './KeyImportPanel.vue';
import { settings, updateSettings } from '../stores/settings';
import { catalogState, clearCatalogCacheAction, refreshCatalog, sourceLabel } from '../stores/catalog';
import { formatDateTime } from '../utils/format';
import { pushToast } from '../stores/toasts';
import { DEFAULT_API_URL } from '../services/settings';
import { amiiboBinGenerator } from '../services/amiibo/keyGenerator';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'open-guide'): void }>();

const apiDraft = ref(settings.apiUrl);
const apiError = ref('');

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
  pushToast('success', '已清除 IndexedDB 图鉴缓存', '当前页面仍保留内存中的图鉴；图鉴有变动时会在 24 小时后静默刷新。你的自定义卡、绑定与刷卡进度不受影响。');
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
            <span class="font-semibold">风险提示：</span>key_retail.bin 含受版权保护的零售密钥，本项目不提供、不托管、不外链任何密钥或 .bin 下载，也不提交任何密钥文件。请仅使用你合法获取的文件。自动读取需你点击确认（仅 0x14 读入浏览器内存）；勾选持久化后才会写入本机 IndexedDB（共用电脑存在泄露风险）。
          </p>
        </div>

        <div class="mt-2.5">
          <KeyImportPanel />
        </div>

        <div class="mt-2.5 rounded-xl border border-white/[0.06] bg-black/30 px-3 py-2.5">
          <div class="flex items-center gap-2 text-[11px]">
            <Lock :size="12" :class="amiiboBinGenerator.available ? 'text-emerald-300' : 'text-zinc-500'" />
            <span class="font-medium text-zinc-300">前端按 head+tail 生成 .bin 引擎（纯本地 NTAG215 签名加密）</span>
            <span class="chip ml-auto" :class="amiiboBinGenerator.available ? 'border-emerald-400/30 text-emerald-300' : 'text-zinc-400'">
              {{ amiiboBinGenerator.available ? '已启用' : '未启用' }}
            </span>
          </div>
          <p class="mt-1.5 text-[11px] leading-relaxed text-zinc-500">{{ amiiboBinGenerator.reason }}</p>
          <p class="mt-1 text-[11px] leading-relaxed text-zinc-500">
            算法：随机 7 字节 UID（首字节 0x04）+ BCC0/BCC1 → 写入 head/tail（variant 写为 V3 字段）→ 两轮 HMAC-SHA256 DRBG 派生密钥 → AES-128-CTR 加密 0x188 字节载荷 → HMAC-SHA256 签名 data/tag → 540B 输出并做解密往返自检。
            仅在加载有效 160B 密钥后可一键「生成并永久写入 Fixed」或「生成全新随机 UID 写入 _temp_spin.bin」；固定卡已存在时仍绝不覆盖。V3 卡片生成请先实机测试兼容性。
          </p>
        </div>
      </section>

      <!-- About -->
      <section class="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4 text-[11px] leading-relaxed text-zinc-500">
        <h4 class="text-sm font-semibold text-zinc-100">关于与来源</h4>
        <p class="mt-1.5">
          PixlDeck 是爱好者非官方工具，与任天堂无关。协议实现基于
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://github.com/solosky/pixl.js" target="_blank" rel="noopener noreferrer">pixl.js <ExternalLink :size="10" /></a>
          源码核查；BLE 传输与 MTU 探测部分改编自
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://github.com/tasken/Mochi" target="_blank" rel="noopener noreferrer">Mochi（MIT）<ExternalLink :size="10" /></a>，
          版权声明见 <span class="font-mono text-zinc-400">THIRD_PARTY_NOTICES.md</span>；图鉴数据来自
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://amiiboapi.org/" target="_blank" rel="noopener noreferrer">AmiiboAPI <ExternalLink :size="10" /></a>。
          NTAG215 签发算法（AES-128-CTR + HMAC-SHA256 + 密钥派生）基于
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://github.com/Entrivax/maboii.js" target="_blank" rel="noopener noreferrer">maboii.js（MIT）<ExternalLink :size="10" /></a> 与 amiitool 的公开算法，使用 WebCrypto 在浏览器本地实现。
        </p>
        <p class="mt-1.5">
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://github.com/solosky/pixl.js/releases" target="_blank" rel="noopener noreferrer">Pixl.js 固件发布页 <ExternalLink :size="10" /></a>
          提示：Pixl.js <span class="text-zinc-300">v2.11.0+</span> 已内置 <span class="font-mono text-zinc-300">Read-only</span> 防误随机选项（模拟卡高级设置中可开启，避免 Switch 误改 UID）；
          带 variant 的 <span class="text-zinc-300">V3 新卡需固件 ≥ v2.16.0</span>，且前端生成的 V3 卡片请先实机测试兼容性。
        </p>
        <p class="mt-1.5">
          <span class="text-zinc-300">合规声明：</span>本站为纯静态工具，<span class="text-zinc-300">不提供、不托管、不外链任何 .bin 卡片转储与 key_retail.bin 下载</span>；不附带、不提交、不上传任何密钥或受版权保护的卡片数据。请仅使用你合法获取的文件，并遵守当地法律法规。
        </p>
        <p class="mt-1.5">
          <span class="text-zinc-300">访问环境：</span>WebCrypto（本地签发新卡）与 Web Bluetooth 均要求 <span class="text-zinc-300">HTTPS（如 GitHub Pages）或 localhost</span> 安全上下文；在局域网 <span class="font-mono text-zinc-400">http://192.168.x.x</span> 等地址打开会提示不可用。桌面端请使用 Chrome / Edge，并可通过地址栏「安装 PixlDeck」安装为 PWA 独立应用。
        </p>
        <p class="mt-1.5">
          <span class="text-zinc-300">AmiiboLink 直刷（方案 A）：</span>让 Pixl.js OLED 停在 <span class="text-zinc-300">AmiiboLink</span> 应用（兼容模式选 V1 或 V2，不要选 AmiLoop），网页顶栏「直刷」连接广播名 <span class="font-mono text-zinc-400">amiibolink</span> 后，点一下即可把当前卡写入设备读写槽 <span class="font-mono text-zinc-400">/amiibolink/99.bin</span>，Switch 贴近即可读取。直刷不会读写或修改 <span class="font-mono text-zinc-400">Fixed/</span> 与 <span class="font-mono text-zinc-400">_temp_spin.bin</span>；写进度游戏（斯普拉遁 3 / 大乱斗）请切回「Amiibo 模拟器」+ 固定卡。
        </p>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" class="btn-soft btn-xs" @click="emit('open-guide')">
            查看完整使用指引（首次设置 / 模式说明）
          </button>
        </div>
        <p class="mt-1.5">v1.3.0 · 纯静态前端，无后端、无账号、无遥测；图鉴缓存、自定义卡、绑定、计数与 540B 直刷缓存均保存在当前浏览器 IndexedDB。</p>
        <p class="mt-2 border-t border-white/[0.06] pt-2 text-zinc-300">© 2026 AntarcticiteWinter · 非商业项目（PolyForm Noncommercial 1.0.0）</p>
        <p class="mt-1">
          原创代码与整体作品采用
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://polyformproject.org/licenses/noncommercial/1.0.0" target="_blank" rel="noopener noreferrer">PolyForm Noncommercial 1.0.0 <ExternalLink :size="10" /></a>
          （见仓库 <span class="font-mono text-zinc-400">LICENSE</span>）：非商业个人学习 / 自用免费，禁止未经授权商业使用；如需商业授权请通过
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://github.com/AntarcticiteWinter" target="_blank" rel="noopener noreferrer">GitHub <ExternalLink :size="10" /></a>
          联系作者。第三方组件（Mochi / maboii.js 等）仍按原 MIT 协议授权；
          <span class="font-mono text-zinc-400">rewards_zh.json</span> 中文整理内容另适用
          <a class="inline-flex items-center gap-0.5 text-accent hover:underline" href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener noreferrer">CC BY-NC-SA 4.0 <ExternalLink :size="10" /></a>。
        </p>
      </section>
    </div>
  </BaseModal>
</template>
