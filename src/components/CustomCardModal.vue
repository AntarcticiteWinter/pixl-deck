<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileUp,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next';
import type { Amiibo } from '../types';
import BaseModal from './BaseModal.vue';
import { catalogState } from '../stores/catalog';
import { addCustomCard, exportCustomCardsJson, findCatalogCard, importCustomCardsJson, removeCustomCard } from '../stores/custom';
import { buildCustomAmiibo } from '../services/amiibo/custom';
import { parseAmiiboIdFromDump } from '../services/amiibo/keyGenerator';
import { normalizeAmiiboId } from '../services/amiibo/normalize';
import { getZhName } from '../services/rewards';
import { downloadBlob } from '../utils/download';
import { formatBytes } from '../utils/format';
import { pushToast } from '../stores/toasts';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'preview', card: Amiibo): void;
  (e: 'jump', card: Amiibo): void;
  (e: 'saved', card: Amiibo): void;
  (e: 'bind-existing', payload: { card: Amiibo; file: File }): void;
}>();

const tab = ref<'bin' | 'manual'>('bin');
const binDragging = ref(false);
const binBusy = ref(false);
const binError = ref('');
const binFile = ref<File | null>(null);
const binRecognized = ref<{ head: string; tail: string; variant?: string; key: string } | null>(null);
const duplicate = ref<{ existing: Amiibo; key: string; file: File } | null>(null);

const form = reactive({
  head: '',
  tail: '',
  variant: '',
  name: '',
  amiiboSeries: '',
  type: 'Figure',
  imageUrl: '',
});
const manualError = ref('');
const saving = ref(false);

const importInput = ref<HTMLInputElement | null>(null);

const customCards = computed(() => catalogState.custom);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    tab.value = 'bin';
    binError.value = '';
    binFile.value = null;
    binRecognized.value = null;
    duplicate.value = null;
    manualError.value = '';
    Object.assign(form, { head: '', tail: '', variant: '', name: '', amiiboSeries: '', type: 'Figure', imageUrl: '' });
  },
);

function close(): void {
  if (saving.value) return;
  emit('close');
}

async function processBin(file: File | null): Promise<void> {
  binError.value = '';
  duplicate.value = null;
  binRecognized.value = null;
  binFile.value = null;
  if (!file) return;
  if (!/\.bin$/i.test(file.name)) {
    binError.value = '请选择 .bin 文件（Amiibo NTAG215 卡片转储）';
    return;
  }
  binBusy.value = true;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length < 0x60) {
      binError.value = `文件过短（${bytes.length}B），无法读取 0x54–0x5F 的 Amiibo ID 区域`;
      return;
    }
    const id = parseAmiiboIdFromDump(bytes);
    if (!id) {
      binError.value = '无法从 0x54–0x5F 读取到有效 Amiibo ID（head/tail 均为 0）';
      return;
    }
    const key = normalizeAmiiboId(id.head, id.tail, id.variant);
    binFile.value = file;
    binRecognized.value = { ...id, key };
    const existing = findCatalogCard(key);
    if (existing) {
      // Jump to the existing card immediately, then ask whether to bind/upload.
      duplicate.value = { existing, key, file };
      emit('preview', existing);
      return;
    }
    // New ID: prefill manual form and focus it.
    Object.assign(form, {
      head: id.head,
      tail: id.tail,
      variant: id.variant ?? '',
      name: file.name.replace(/\.bin$/i, '').trim() || '自定义卡',
      amiiboSeries: '',
      type: 'Figure',
      imageUrl: '',
    });
    manualError.value = '';
    tab.value = 'manual';
    pushToast('success', '已识别 Amiibo ID', `${id.head} · ${id.tail}${id.variant ? ` · ${id.variant}` : ''}，请补全信息后保存`, 5000);
  } catch (err) {
    binError.value = `读取 .bin 失败：${err instanceof Error ? err.message : String(err)}`;
  } finally {
    binBusy.value = false;
  }
}

function onBinInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  input.value = '';
  void processBin(file);
}

function onBinDrop(event: DragEvent): void {
  binDragging.value = false;
  void processBin(event.dataTransfer?.files?.[0] ?? null);
}

function clearDuplicate(): void {
  duplicate.value = null;
  binFile.value = null;
  binRecognized.value = null;
}

function onBindExisting(): void {
  if (!duplicate.value) return;
  emit('bind-existing', { card: duplicate.value.existing, file: duplicate.value.file });
}

function onJumpExisting(): void {
  if (!duplicate.value) return;
  emit('jump', duplicate.value.existing);
}

async function onManualSubmit(): Promise<void> {
  manualError.value = '';
  if (saving.value) return;
  saving.value = true;
  try {
    // Validate first via the shared builder so error messages are precise.
    const built = buildCustomAmiibo({
      head: form.head,
      tail: form.tail,
      variant: form.variant,
      name: form.name,
      amiiboSeries: form.amiiboSeries,
      type: form.type,
      imageUrl: form.imageUrl,
    });
    const existing = findCatalogCard(built.key);
    if (existing) {
      const message = `该卡片已存在：${getZhName(existing)}（${existing.key}），已为你跳转，未重复创建`;
      manualError.value = message;
      pushToast('info', '卡片已存在', message, 5500);
      emit('preview', existing);
      emit('jump', existing);
      return;
    }
    const saved = await addCustomCard({
      head: form.head,
      tail: form.tail,
      variant: form.variant,
      name: form.name,
      amiiboSeries: form.amiiboSeries,
      type: form.type,
      imageUrl: form.imageUrl,
    });
    pushToast('success', '已添加自定义卡', `${saved.name} · ${saved.key}（保存在本机 IndexedDB）`, 5000);
    emit('saved', saved);
    emit('jump', saved);
  } catch (err) {
    manualError.value = err instanceof Error ? err.message : String(err);
  } finally {
    saving.value = false;
  }
}

function onDelete(card: Amiibo): void {
  if (!window.confirm(`确定删除自定义卡「${card.name}」吗？\n仅删除本机自定义图鉴条目，不会删除设备上的 .bin 或刷卡进度。`)) return;
  void (async () => {
    try {
      await removeCustomCard(card.key);
      pushToast('success', '已删除自定义卡', `${card.name} · ${card.key}`);
      if (duplicate.value?.key === card.key) clearDuplicate();
    } catch (err) {
      pushToast('error', '删除失败', err instanceof Error ? err.message : String(err));
    }
  })();
}

function onExport(): void {
  if (customCards.value.length === 0) {
    pushToast('info', '暂无可导出的自定义卡', '请先添加至少一张自定义卡。');
    return;
  }
  const blob = new Blob([exportCustomCardsJson()], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, 'custom_amiibos.json');
  pushToast('success', '已导出 custom_amiibos.json', `包含 ${customCards.value.length} 张自定义卡`);
}

async function onImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  input.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const result = await importCustomCardsJson(text);
    pushToast(
      'success',
      '已导入 custom_amiibos.json',
      `新增 ${result.added} · 更新 ${result.updated} · 无效跳过 ${result.invalid} · 去重 ${result.duplicates}`,
      6500,
    );
  } catch (err) {
    pushToast('error', '导入失败', err instanceof Error ? err.message : String(err), 7500);
  }
}

function onPickImport(): void {
  importInput.value?.click();
}
</script>

<template>
  <BaseModal
    :open="open"
    title="自定义卡"
    subtitle="本地优先 · 保存在 IndexedDB custom_amiibos（刷新图鉴 / 清理远端缓存不会删除）"
    max-width="max-w-2xl"
    :closable="!saving && !binBusy"
    @close="close"
  >
    <div class="space-y-4">
      <!-- Entry method tabs -->
      <div class="flex items-center gap-1.5 rounded-xl border border-white/[0.07] bg-black/30 p-1" role="tablist" aria-label="添加方式">
        <button
          type="button"
          role="tab"
          class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition"
          :class="tab === 'bin' ? 'bg-accent text-[#05070a]' : 'text-zinc-400 hover:text-zinc-100'"
          :aria-selected="tab === 'bin'"
          @click="tab = 'bin'"
        >
          <Upload :size="13" />
          从 .bin 自动识别
        </button>
        <button
          type="button"
          role="tab"
          class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition"
          :class="tab === 'manual' ? 'bg-accent text-[#05070a]' : 'text-zinc-400 hover:text-zinc-100'"
          :aria-selected="tab === 'manual'"
          @click="tab = 'manual'"
        >
          <Plus :size="13" />
          手动录入
        </button>
      </div>

      <!-- TAB: .bin recognition -->
      <section v-if="tab === 'bin'" class="space-y-2.5">
        <label
          class="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center transition"
          :class="binDragging ? 'border-accent bg-accent/10' : 'border-white/[0.14] bg-black/25 hover:border-accent/45 hover:bg-accent/[0.04]'"
          @dragover.prevent="binDragging = true"
          @dragleave.prevent="binDragging = false"
          @drop.prevent="onBinDrop"
        >
          <input type="file" accept=".bin,application/octet-stream" class="sr-only" :disabled="binBusy" @change="onBinInput" />
          <FileUp :size="22" class="text-accent" />
          <span class="text-xs font-medium text-zinc-200">拖入或点击选择 .bin，自动识别 Amiibo ID</span>
          <span class="text-[11px] text-zinc-500">零密钥明文读取 0x54–0x57（head）、0x58–0x5B（tail）、0x5C–0x5F（非零作为 V3 variant）；文件只在本机读取</span>
        </label>

        <p v-if="binError" class="flex items-start gap-1.5 rounded-lg border border-rose-400/20 bg-rose-400/[0.06] px-2.5 py-2 text-[11px] leading-relaxed text-rose-300">
          <AlertTriangle :size="12" class="mt-0.5 shrink-0" />
          {{ binError }}
        </p>

        <!-- Duplicate found: jump + ask to bind/upload -->
        <div v-if="duplicate" class="rounded-xl border border-amber-400/30 bg-amber-400/[0.07] p-3.5">
          <div class="flex gap-2.5">
            <AlertTriangle :size="17" class="mt-0.5 shrink-0 text-amber-300" />
            <div class="min-w-0 flex-1">
              <p class="text-sm font-semibold text-amber-100">图鉴中已存在该卡片</p>
              <p class="mt-1 text-xs leading-relaxed text-amber-200/85">
                <span class="font-semibold text-zinc-100">{{ getZhName(duplicate.existing) }}</span>
                <span class="text-zinc-400">（{{ duplicate.existing.name }}）</span>
                <br />
                <span class="font-mono text-[11px] text-zinc-300">{{ duplicate.key }}</span>
                <span class="text-zinc-500"> · {{ duplicate.file.name }}（{{ formatBytes(duplicate.file.size) }}）</span>
              </p>
              <p class="mt-1.5 text-[11px] leading-relaxed text-zinc-400">已为你跳转到该卡片。是否现在把这份 .bin 绑定上传为固定卡？</p>
              <div class="mt-2.5 flex flex-wrap gap-2">
                <button type="button" class="btn-primary btn-xs" @click="onBindExisting">
                  <Upload :size="12" />
                  跳转并绑定上传
                </button>
                <button type="button" class="btn-soft btn-xs" @click="onJumpExisting">
                  <CheckCircle2 :size="12" />
                  仅跳转查看
                </button>
                <button type="button" class="btn-ghost btn-xs" @click="clearDuplicate">
                  <X :size="12" />
                  取消
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- TAB: manual form -->
      <section v-else class="space-y-3">
        <div v-if="binRecognized" class="flex items-start gap-2 rounded-xl border border-accent/25 bg-accent/[0.06] px-3 py-2 text-[11px] leading-relaxed text-zinc-300">
          <CheckCircle2 :size="13" class="mt-0.5 shrink-0 text-accent" />
          <span>
            已从 <span class="font-mono text-zinc-200">{{ binFile?.name }}</span> 识别 ID 并自动填入；请补全名称、系列后保存。
            <span class="font-mono text-accent">{{ binRecognized.key }}</span>
          </span>
        </div>

        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label class="block">
            <span class="mb-1 block text-[11px] text-zinc-400">head（8 位十六进制，必填）</span>
            <input v-model="form.head" class="input-dark font-mono text-xs" placeholder="例如 01000000" spellcheck="false" autocomplete="off" />
          </label>
          <label class="block">
            <span class="mb-1 block text-[11px] text-zinc-400">tail（8 位十六进制，必填）</span>
            <input v-model="form.tail" class="input-dark font-mono text-xs" placeholder="例如 03530902" spellcheck="false" autocomplete="off" />
          </label>
          <label class="block">
            <span class="mb-1 block text-[11px] text-zinc-400">variant（可选，V3 卡 8 位十六进制）</span>
            <input v-model="form.variant" class="input-dark font-mono text-xs" placeholder="留空表示普通卡" spellcheck="false" autocomplete="off" />
          </label>
          <label class="block">
            <span class="mb-1 block text-[11px] text-zinc-400">名称（必填）</span>
            <input v-model="form.name" class="input-dark text-xs" placeholder="例如 我的自定义 amiibo" maxlength="120" autocomplete="off" />
          </label>
          <label class="block">
            <span class="mb-1 block text-[11px] text-zinc-400">系列（amiiboSeries）</span>
            <input v-model="form.amiiboSeries" class="input-dark text-xs" placeholder="留空归入 Others" autocomplete="off" />
          </label>
          <label class="block">
            <span class="mb-1 block text-[11px] text-zinc-400">类型</span>
            <select v-model="form.type" class="select-dark w-full text-xs">
              <option value="Figure">Figure（手办）</option>
              <option value="Card">Card（卡片）</option>
              <option value="Yarn">Yarn（毛线）</option>
              <option value="Other">Other（其他）</option>
            </select>
          </label>
          <label class="block sm:col-span-2">
            <span class="mb-1 block text-[11px] text-zinc-400">图片 URL（可选，仅 http/https）</span>
            <input v-model="form.imageUrl" class="input-dark font-mono text-xs" placeholder="https://…（加载失败会自动显示内联 SVG 占位图）" spellcheck="false" autocomplete="off" />
          </label>
        </div>

        <p class="text-[11px] leading-relaxed text-zinc-500">
          ID 会归一化为 <span class="font-mono">head_tail</span>（或 <span class="font-mono">head_tail_variant</span>）并去重；自定义卡优先级高于远端 API 与 amiibo_extra.json。
          V3（含 variant）卡片生成请先实机测试兼容性。
        </p>
        <p v-if="manualError" class="flex items-start gap-1.5 rounded-lg border border-rose-400/20 bg-rose-400/[0.06] px-2.5 py-2 text-[11px] leading-relaxed text-rose-300">
          <AlertTriangle :size="12" class="mt-0.5 shrink-0" />
          {{ manualError }}
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" class="btn-primary text-xs" :disabled="saving" @click="onManualSubmit">
            <Plus :size="14" />
            {{ saving ? '保存中…' : '保存自定义卡' }}
          </button>
          <button type="button" class="btn-ghost btn-xs" :disabled="saving" @click="tab = 'bin'">返回 .bin 识别</button>
        </div>
      </section>

      <!-- Existing custom cards -->
      <section class="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3.5">
        <div class="flex flex-wrap items-center gap-2">
          <h4 class="text-sm font-semibold text-zinc-100">本机自定义卡</h4>
          <span class="font-mono text-[11px] text-zinc-500">{{ customCards.length }} 张</span>
          <div class="ml-auto flex flex-wrap items-center gap-1.5">
            <button type="button" class="btn-soft btn-xs" :disabled="customCards.length === 0" @click="onExport">
              <Download :size="12" />
              导出 JSON
            </button>
            <button type="button" class="btn-soft btn-xs" @click="onPickImport">
              <Upload :size="12" />
              导入 JSON
            </button>
            <input ref="importInput" type="file" accept=".json,application/json" class="sr-only" @change="onImportFile" />
          </div>
        </div>

        <div v-if="customCards.length > 0" class="mt-2.5 max-h-44 space-y-1 overflow-y-auto">
          <div
            v-for="card in customCards"
            :key="card.key"
            class="flex items-center gap-2 rounded-lg border border-white/[0.05] bg-black/25 px-2.5 py-2"
          >
            <div class="min-w-0 flex-1">
              <p class="truncate text-xs font-medium text-zinc-200">
                {{ card.name }}
                <span v-if="card.variant" class="ml-1 rounded-full border border-white/10 px-1.5 py-px font-mono text-[9px] text-zinc-400">V3</span>
              </p>
              <p class="truncate font-mono text-[10px] text-zinc-500">{{ card.key }} · {{ card.amiiboSeries }} · {{ card.type }}</p>
            </div>
            <button type="button" class="btn-ghost btn-xs" title="在展柜中查看" @click="emit('jump', card)">查看</button>
            <button
              type="button"
              class="icon-btn h-7 w-7 text-rose-300/80 hover:border-rose-400/50 hover:bg-rose-400/10 hover:text-rose-300"
              :title="`删除自定义卡 ${card.name}`"
              :aria-label="`删除自定义卡 ${card.name}`"
              @click="onDelete(card)"
            >
              <Trash2 :size="13" />
            </button>
          </div>
        </div>
        <p v-else class="mt-2 rounded-lg border border-dashed border-white/[0.08] px-3 py-4 text-center text-[11px] text-zinc-500">
          还没有自定义卡。可从 .bin 自动识别或手动录入。
        </p>

        <p class="mt-2 text-[10px] leading-relaxed text-zinc-500">
          JSON 格式：数组或 <span class="font-mono">{ "items": [...] }</span>，每条含 head / tail（必填）、variant / name / amiiboSeries / gameSeries / type / imgwebp / image。导入时校验格式、归一化 ID 并按键去重；删除仅支持在列表中手动单张删除。
        </p>
      </section>
    </div>

    <template #footer>
      <div class="flex items-center justify-between gap-3">
        <p class="min-w-0 flex-1 text-[11px] leading-snug text-zinc-500">自定义卡仅保存在当前浏览器；不会上传到任何服务器。</p>
        <button type="button" class="btn-soft btn-xs sm:text-sm" :disabled="saving || binBusy" @click="close">关闭</button>
      </div>
    </template>
  </BaseModal>
</template>
