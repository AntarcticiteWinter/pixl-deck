<script setup lang="ts">
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  Gamepad2,
  HardDrive,
  KeyRound,
  SlidersHorizontal,
  Smartphone,
  Zap,
} from 'lucide-vue-next';
import BaseModal from './BaseModal.vue';

const props = defineProps<{ open: boolean; firstRun?: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

function close(): void {
  emit('close');
}
</script>

<template>
  <BaseModal
    :open="props.open"
    title="使用指引 · 让 Pixl.js 进入 AmiiboLink 模式"
    :subtitle="props.firstRun ? '首次使用先看这里：4 步就能让 Switch 刷到网页直刷的卡' : 'AmiiboLink 直刷 / 固定卡 / 临时新卡的关系与操作说明'"
    max-width="max-w-2xl"
    @close="close"
  >
    <div class="space-y-3">
      <div
        v-if="props.firstRun"
        class="flex items-start gap-2 rounded-xl border border-accent/30 bg-accent/[0.07] px-3 py-2.5 text-[12px] leading-relaxed text-zinc-200"
      >
        <Zap :size="15" class="mt-0.5 shrink-0 text-accent" />
        <p>
          <span class="font-semibold text-accent">关键一步：</span>不是开「文件传输」，而是把 Pixl.js OLED 切到
          <span class="font-semibold text-white">AmiiboLink</span> 应用。开好之后，网页点一下就能立刻替换设备当前模拟的卡，
          不用再去 OLED 列表里翻文件。
        </p>
      </div>

      <!-- Step 1 -->
      <section class="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3.5">
        <div class="flex items-center gap-2">
          <span class="guide-step">1</span>
          <Smartphone :size="15" class="shrink-0 text-accent" />
          <h4 class="text-sm font-semibold text-zinc-100">在 Pixl.js OLED 打开「AmiiboLink」应用</h4>
        </div>
        <p class="mt-2 pl-8 text-[12px] leading-relaxed text-zinc-400">
          用顶部两侧按键在主菜单里找到 <span class="font-semibold text-zinc-200">AmiiboLink</span>（图标是风车/四叶形），
          按中键进入，屏幕会显示当前模拟的 amiibo 名称与 UID。此时设备蓝牙广播名变为
          <span class="font-mono text-accent">amiibolink</span>，保持亮屏停在这个界面即可。
        </p>
      </section>

      <!-- Step 2 -->
      <section class="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3.5">
        <div class="flex items-center gap-2">
          <span class="guide-step">2</span>
          <SlidersHorizontal :size="15" class="shrink-0 text-accent" />
          <h4 class="text-sm font-semibold text-zinc-100">兼容模式选 V1 或 V2（不要选 AmiLoop）</h4>
        </div>
        <p class="mt-2 pl-8 text-[12px] leading-relaxed text-zinc-400">
          在 AmiiboLink 主界面按中键 → 菜单 → <span class="text-zinc-200">「兼容模式」</span>：选
          <span class="font-semibold text-zinc-200">V1（历史版本，出厂默认）</span> 或
          <span class="font-semibold text-zinc-200">V2（最新版本）</span> 都可以，网页会自动识别并适配；
          <span class="text-amber-200">不要选 AmiLoop</span>（另一种协议，本页不支持，会连接超时）。
          「模式」保持任意即可 —— 网页直刷时会自动通过蓝牙切到「读写模式」。
        </p>
      </section>

      <!-- Step 3 -->
      <section class="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3.5">
        <div class="flex items-center gap-2">
          <span class="guide-step">3</span>
          <Bluetooth :size="15" class="shrink-0 text-accent" />
          <h4 class="text-sm font-semibold text-zinc-100">回网页连接「AmiiboLink 直刷」并点一下</h4>
        </div>
        <div class="mt-2 space-y-1.5 pl-8 text-[12px] leading-relaxed text-zinc-400">
          <p>
            点顶栏 <span class="text-zinc-200">「蓝牙连接」</span> 或任意卡片弹窗里的
            <span class="text-zinc-200">「连接 AmiiboLink 并直刷」</span> → 在浏览器蓝牙弹窗中选你的设备。
            网页会按广播名自动识别设备当前在哪个应用：显示 <span class="font-mono text-zinc-200">amiibolink</span> 就连直刷，
            显示 <span class="font-mono text-zinc-200">Pixl.js</span> 就连文件传输——连上哪个用哪个，不用手动切换。
            连上直刷后自动切读写模式并写入当前卡，约 1 秒完成。
          </p>
          <p class="flex items-start gap-1.5">
            <KeyRound :size="12" class="mt-0.5 shrink-0 text-amber-300" />
            <span>
              若提示缺少 540B 卡数据：导入你合法持有的 160B
              <span class="font-mono">key_retail.bin</span>（仅本机，可只用内存）即可本地签发；或先在「文件传输」模式绑定 / 认领一次该卡，系统会自动缓存 540B 数据供直刷。
            </span>
          </p>
          <p>
            直刷成功后，把 Switch 手柄贴近 Pixl.js，OLED 应显示该卡片名称，即可正常读取。
          </p>
        </div>
      </section>

      <!-- Step 4 -->
      <section class="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3.5">
        <div class="flex items-center gap-2">
          <span class="guide-step">4</span>
          <HardDrive :size="15" class="shrink-0 text-accent2" />
          <h4 class="text-sm font-semibold text-zinc-100">固定卡 / 临时新卡怎么办？</h4>
        </div>
        <div class="mt-2 space-y-1.5 pl-8 text-[12px] leading-relaxed text-zinc-400">
          <p>
            直刷只替换 AmiiboLink 自己的读写槽 <span class="font-mono text-zinc-300">/amiibolink/99.bin</span>，
            <span class="text-zinc-200">不会删除、读取或改写</span> <span class="font-mono text-zinc-300">Fixed/</span> 里的固定卡与根目录
            <span class="font-mono text-zinc-300">_temp_spin.bin</span> —— 它们仍安全保存在设备里。只是设备同一时间只能开一个应用：
          </p>
          <ul class="space-y-1">
            <li class="flex gap-1.5">
              <Gamepad2 :size="12" class="mt-1 shrink-0 text-accent" />
              <span>
                要继续刷 <span class="text-zinc-200">固定卡 / 临时新卡</span>：在 OLED 主菜单切回
                <span class="text-zinc-200">「Amiibo 模拟器」</span> 应用，选中对应文件即可（本网页写入/生成流程仍是
                <span class="text-zinc-200">「蓝牙连接」文件传输模式</span>，或点顶栏 Demo 体验）。
              </span>
            </li>
            <li class="flex gap-1.5">
              <Gamepad2 :size="12" class="mt-1 shrink-0 text-accent" />
              <span>
                <span class="text-zinc-200">《斯普拉遁 3》《大乱斗》等会回写进度的游戏请用固定卡</span>；直刷适合《塞尔达》每日掉落等只读场景
                （可勾选「每次重新签发全新 UID」）。直刷产生的游戏回写只保存在设备
                <span class="font-mono text-zinc-400">/amiibolink/99.bin</span>，不会同步回网页缓存。
              </span>
            </li>
          </ul>
        </div>
      </section>

      <div class="grid gap-2 sm:grid-cols-2">
        <div class="flex items-start gap-2 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2.5 text-[11px] leading-relaxed text-zinc-400">
          <CheckCircle2 :size="13" class="mt-0.5 shrink-0 text-emerald-300" />
          <p>
            <span class="text-zinc-200">连接后显示大量「未拥有」？</span>
            连接文件传输模式后会自动扫描 <span class="font-mono">/Fixed</span>、
            <span class="font-mono">/amiibo/data</span>（内置 Amiibo 数据库）、
            <span class="font-mono">/amiibolink</span> 等目录，识别到的卡都会标记为已拥有
            （<span class="font-mono">/Fixed</span> 按文件名识别，不读取内容）。
            要把固定卡数据带进 AmiiboLink 直刷：打开该卡的「使用卡片」弹窗，点
            <span class="text-zinc-200">「继承设备固定卡」</span>，即可用同一 UID 直刷。
          </p>
        </div>
        <div class="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] px-3 py-2.5 text-[11px] leading-relaxed text-amber-200/85">
          <AlertTriangle :size="13" class="mt-0.5 shrink-0" />
          <p>
            <span class="font-semibold">Windows 提示：</span>浏览器弹窗若只有「配对」且配对失败，是 Windows 系统配对限制
            （Pixl.js 不支持系统配对）。不要在 Windows 设置里配对；换安卓手机 Chrome、macOS，或使用兼容 BLE 适配器的电脑。
            必须用 Chrome / Edge，并通过 <span class="font-mono">https://</span> 或 <span class="font-mono">localhost</span> 打开。
          </p>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-[11px] text-zinc-500">之后可随时点顶栏「使用指引」图标重新查看本文。</p>
        <button type="button" class="btn-primary text-xs" @click="close">
          <Zap :size="14" />
          知道了，开始使用
        </button>
      </div>
    </template>
  </BaseModal>
</template>

