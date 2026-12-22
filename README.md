# PixlDeck（像素卡组）

纯静态前端 Amiibo 图鉴 + **Pixl.js（OLED 版）** Web Bluetooth 遥控台。零后端、零密钥上传，可直接托管在 GitHub Pages，通过桌面版 Chrome / Edge 连接 Pixl.js 管理固定卡、临时新卡与存档备份。

> 非官方爱好者工具，与任天堂无关。Amiibo 为任天堂商标。

## 功能

- **图鉴**：954+ 条 Amiibo，支持搜索（原名 / 中文译名 / 编号）、系列 / 游戏筛选、绑定状态与收藏筛选；图片按 `imgwebp → image → 内联 SVG 占位图` 逐级降级并懒加载。
- **数据体验**：先渲染 IndexedDB 缓存或本地 `amiibo_fallback.json`（68 条四大系列兜底），再后台静默拉取远端 API（15 秒 `AbortController` 超时、并发去重）；`amiibo_extra.json` 本地增量补丁优先级最高。
- **四大主题**：`zelda` / `splatoon` / `acnh` / `mario` 通过 CSS 变量切换背景光晕、强调色与发光阴影；纯黑 `#050507` 展柜舞台，桌面右侧常驻详情、移动端抽屉。
- **展柜**：中文译名、掉落概率池、累计解锁规则与里程碑、双层发光菱形次数条（内联 SVG，不依赖 Unicode 菱形字符，适配 `prefers-reduced-motion`）、`+1 已刷卡 / -1 / 重置` 校准与本地 00:00 每日计数。
- **BLE 双轨**：真实 Web Bluetooth 适配器 + 内存 Demo 设备；无 Web Bluetooth 环境（Safari / Firefox / iOS / 非安全上下文）会给出明确引导。
- **防丢存档**：
  - 固定卡只写 `${DRIVE}/Fixed/${amiiboKey}.bin`；写入前用 `0x16` 做**大小写不敏感**存在性检查，**已存在绝不覆盖**。
  - 连接后自动对账 `Fixed/`：仅当 `0x16` 返回 status 0 时才更新绑定态；文件缺失只解除绑定，**不删除累计次数、每日记录与收藏**。
  - 临时新卡模式只操作根目录 `${DRIVE}/_temp_spin.bin`，绝不触碰 `Fixed/`。
  - 写后校验大小，兼容 532 / 540 / 572 字节 NTAG215 dump；`0x1A` 写入 head/tail 元信息失败只记警告。
  - 存档备份：单卡 `.bin` 下载、`Fixed/` 全量 `jszip` 打包导出。
- **设置**：自定义 API 地址与恢复默认、缓存状态与清理、切卡自动 +1 开关（默认关闭）、可选本地 `key_retail.bin` 高级入口（默认仅内存；生成引擎只预留接口，不提供伪加密实现）。

## 技术栈

Vue 3 + TypeScript + Vite 5 + Tailwind CSS 3.4（postcss + autoprefixer）+ idb + lucide-vue-next + jszip。`vite.config.ts` 使用 `base: './'`，无 Vue Router（纯状态切换），所有资源与接口请求均为相对路径或完整绝对 URL，不使用站内根路径请求。

## 本地调试

```bash
npm install
npm run dev        # http://localhost:5173
# 或调试生产构建
npm run build
npm run preview
```

- **真实设备**：使用桌面版 Chrome / Edge，打开 `http://localhost:5173`（或 HTTPS 部署地址），点击「蓝牙连接」，在弹窗中选择 `Pixl.js`。Safari / Firefox / iOS 不支持 Web Bluetooth。
- **无硬件体验**：点击顶部「Demo」按钮，或保持 `Demo` 开启，应用会在内存中模拟 Pixl.js 2.16.0（含 `E:/Fixed`、`E:/amiibo/demo_*.bin`、分片写入进度）。
- **BLE 协议自测**（不影响 `vue-tsc` 与 `vite build`，`scripts/` 不在 `tsconfig.json` 的 `include` 内）：

```bash
npx esbuild scripts/ble-selftest.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/ble-selftest.mjs
node node_modules/.cache/ble-selftest.mjs
```

## GitHub Pages 部署（3 步）

1. 把本仓库推送到 GitHub（默认分支 `main`；`.github/workflows/deploy.yml` 已就绪）。
2. 打开仓库 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
3. 打开 **Actions → Deploy to GitHub Pages**，等待 `build` + `deploy` 完成（或在 Pages 设置后重新 push / 手动 Run workflow），站点地址为 `https://<用户名>.github.io/pixl-deck/`。

> 工作流使用 Node 20、`npm ci`、`npm run build`，权限为 `contents: read / pages: write / id-token: write`，通过 `actions/configure-pages`、`actions/upload-pages-artifact`、`actions/deploy-pages` 部署 `dist/`。

## 协议适配结论（以 `solosky/pixl.js` 源码为准）

| 项目 | 实现 |
|---|---|
| Service / TX / RX | `6e400001-…` / `6e400002-…`（write / writeWithoutResponse）/ `6e400003-…`（notify） |
| 帧格式 | `[cmd(1), status(1), chunk(2 LE)]` + 载荷；MTU 250，单帧上限 247B，单包载荷 243B，`chunk & 0x8000` 表示后续还有分片 |
| 命令字 | `0x01` 版本、`0x02` DFU、`0x10` 盘符列表、`0x11` 格式化、`0x12` 打开、`0x13` 关闭、`0x14` 读、`0x15` 写、`0x16` 列目录、`0x17` 建目录、`0x18` 删除、`0x19` 重命名、`0x1A` 更新元信息 |
| `0x12` flags | `vfs.h`：`APPEND=0x01, TRUNC=0x02, CREATE=0x04, READONLY=0x08, WRITEONLY=0x10`；读 `0x08`，写 `CREATE|TRUNC|WRITEONLY = 0x16`；固件按 LE u32 读取，因此发送完整 4 字节 |
| `0x15` 写 | 每片独立请求/响应：`[fileId u8][data ≤ 242B]`，chunk 字段为 0；`0x12 → 循环 0x15 → 0x13`，分片上限按 `0x70` 探测取 `242 / 177 / 15` |
| `0x16` 列目录 | 条目 `[name u16+UTF8][size u32][type u8][metaSize u8][TLV]`；目录不存在（`open_dir` 失败）返回 `DF_STATUS_ERR = 1`；`0x17` 建目录前先 `0x16`，失败后再 `0x17` 并复查 |
| `0x19` 重命名 | 实际命令字为 `0x19`（文档 0x19 章节表格误写为 `0x18`） |
| `0x1A` 元信息 | `路径 + [metaSize][TLV…]`；`type=3` 无 length 字节：`[0x09][0x03][head u32 LE][tail u32 LE]`（与 `vfs_meta.c`、`pixl.proto.js` 一致）；`type=2` flags 的 `bit0 = 0b0000_0001` 为隐藏 |
| 路径限制 | 全路径 ≤ 63 字节（不含 `E:`），文件名 ≤ 47 字节 |
| 扩展命令 | 固件仅注册 `0x01/0x02/0x10~0x1A`；**不存在**按 head+tail 生成、远程切换/加载、远程读写 Auto Randomize 的命令；剩余空间可由 `0x10` 的 `total/free` 得出 |
| `0x70` 探测 | 未注册命令由默认处理器回显 `status=255`，视为合法探测响应；写失败/超时则逐级降级 `242 → 177 → 15` |
| 固件版本 | 低于 `2.16.0` 且卡片含 `variant`（Amiibo V3）时阻止绑定并提示升级 |

## 目录结构

```
.github/workflows/deploy.yml   GitHub Pages 部署
public/favicon.svg
scripts/ble-selftest.ts        BLE 安全逻辑无头自测（不参与构建）
src/
  App.vue                      主舞台（筛选、网格、详情、弹窗编排）
  components/                  TopBar / CatalogFilters / AmiiboCard / AmiiboImage /
                               DetailPanel / DiamondCounter / BindModal / SettingsModal /
                               BackupModal / GuidanceModal / BaseModal / Toasts
  data/                        amiibo_fallback.json / amiibo_extra.json / rewards_zh.json
  services/
    amiibo/                    normalize.ts / catalog.ts / keyGenerator.ts
    ble/                       protocol.ts / pixlClient.ts / webBluetoothAdapter.ts /
                               demoAdapter.ts / library.ts / mutex.ts / types.ts
    db.ts / settings.ts / rewards.ts
  stores/                      catalog / settings / progress / device / keyRetail / toasts
  types/                       index.ts / settings.ts
  utils/                       format.ts / download.ts
THIRD_PARTY_NOTICES.md         Mochi（MIT）等第三方声明
```

## 数据与合规

- 图鉴源：`https://amiiboapi.org/api/amiibo/`（活跃仓库 `8bitDream/AmiiboAPI`，MIT），可在设置页切换自定义镜像。
- 不内置、不提交、不上传任何 `key_retail.bin` 或受版权保护的 `.bin` 转储；`.gitignore` 忽略 `*.bin`、`_ref_mochi/`、`_ref_pixl/`。
- BLE 传输与 MTU 探测部分改编自 [Mochi](https://github.com/tasken/Mochi)（MIT），声明见 `THIRD_PARTY_NOTICES.md`。

## 校验

```bash
npx vue-tsc --noEmit
npm run build
```
