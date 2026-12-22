# PixlDeck

纯静态前端 Amiibo 图鉴 + **Pixl.js（OLED 版）** Web Bluetooth 遥控台。零后端、零密钥上传，可直接托管在 GitHub Pages，通过桌面版 Chrome / Edge 连接 Pixl.js：既可用 **AmiiboLink 读写模式一键直刷**让 Switch 立刻能读，也可管理固定卡、临时新卡与存档备份。

> 非官方爱好者工具，与任天堂无关。Amiibo 为任天堂商标。
>
> 许可证：原创代码与整体作品采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)，仅限非商业使用（详见 [License](#license)）。第三方 MIT 组件仍按原 MIT 协议授权。

## 功能

- **图鉴**：954+ 条 Amiibo，支持搜索（原名 / 中文译名 / 编号）、系列 / 游戏筛选、绑定状态与收藏筛选；图片按 `imgwebp → image → 内联 SVG 占位图` 逐级降级并懒加载。卡片与详情对 `nameZh === name` 的条目只显示一行主标题，系列胶囊相同去重，`head_tail` 编号仅保留舞台左下角一处胶囊。
- **中文译名**：`rewards_zh.json` 的 `zhNames`（754 条）、`zhNamesBySeries`（同名跨系列消歧，例如 Animal Crossing 的 `Diana` = 倪家莉，而 Pragmata 的 `Diana` = 戴安娜）与「角色 - 运动 / 版本」组合规则共同解析 **855 / 865** 个唯一名称（98.8%）。Animal Crossing 475 条村民 / 特别角色及装束变体取自 Nookipedia 记录的官方简体中文游戏内名称；Monster Hunter、Splatoon / 涂击队、Metroid、Kirby Air Riders、Super Mario Bros. Wonder 等对照任天堂香港简中官网与 Capcom 简中官网补全。剩余 10 个（Power Pros 6 个原创角色、Skylanders 2 个联动角色、`Qbby`、`Super Mario Cereal`）暂无官方简体中文译名，保留英文原名并在详情区标注「暂无官方中文名」，不机器翻译、不编造官方译名。运行 `node scripts/zh-coverage.mjs` 可复查覆盖率与缺失名单。
- **排序（8 种，持久化到 localStorage）**：`推荐热门`（默认，本地静态权重：策展角色热度 + 系列权重 + 核心奖励加成 + 本地收藏 / 刷卡偏好，并在前 48 位做系列均衡，避免被单一系列刷屏；**不含任何全网实时热度数字**）、`最新发售` / `最早发售`（`jp → na → eu → au`，缺失排末尾）、`刷卡次数最多`、`已绑定优先`、`已收藏优先`、`名称 A–Z / 拼音`（`zh-Hans-CN`）、`编号升序`；与搜索 / 系列 / 状态 / 批量多选联动，切换排序不会改变当前右侧展柜选中卡片，「重置筛选」恢复默认推荐排序。纯函数实现在 `src/services/amiibo/sort.ts`，兼容无 `release` 的自定义卡。
- **数据体验**：先渲染 IndexedDB 缓存或本地 `amiibo_fallback.json`（68 条四大系列兜底），再后台静默拉取远端 API（15 秒 `AbortController` 超时、并发去重）。**缓存超过 24 小时**才会自动静默刷新；对比更新前后的归一化主键集合，有新增时弹出轻量 Toast「已同步最新图鉴（新增 X 张）」。`amiibo_extra.json` 本地增量补丁与用户自定义卡优先级更高。
- **自定义卡**：IndexedDB `custom_amiibos` 表（高于远端 API 与 `amiibo_extra.json`，刷新 / 清理远端缓存不会删除）。「+ 自定义卡」支持拖入 `.bin` 零密钥明文识别 `0x54–0x5F`（head / tail / 非零 variant）、手动录入、导入 / 导出 `custom_amiibos.json`（校验 + ID 归一化去重）、单张手动删除。
- **认领设备现有 `.bin`**：顶栏「认领 .bin」与绑定弹窗内的明显入口，默认扫描根目录 / `/Fixed` / `/amiibo/data` / `/amiibo` / `/amiidb` / `/amiibolink`，也可多选常见目录或输入自定义目录（自动规范前导 / 尾随斜杠并校验固件文件夹路径上限）；读取明文 ID 后一键归档到 Fixed（已存在绝不覆盖）；图鉴没有的 ID 自动建为自定义卡。
- **多选与批量写入 Fixed**（需已加载有效 160B `key_retail.bin`）：
  - 筛选区提供「批量选择」开关与「一键写入未拥有」快捷按钮；支持逐张勾选、全选当前筛选中的未拥有卡片、按系列快捷勾选未拥有卡片、清空选择；已绑定卡片置灰不可选（写入时也自动跳过）。
  - 底部悬浮操作栏显示 `已选 X 张` + `预计占用 ≈ Y KB`（按 4 KB/张保守估算）+「批量生成并写入 Pixl.js」。
  - 安全弹窗：未连接设备时提示连接（Demo 可完整跑通）；未加载密钥时内嵌自动读取 / 手动导入；**空间预检**按每张 4096 字节与 `0x10` 的 `free_bytes` 对比并预留 **128 KB**，不足时阻止开始并说明差额；提供默认勾选的「跳过含 variant 的 V3 卡片」选项。
  - 通过 `SerialMutex` + `uploadFixedBin` 逐张串行生成写入，每张写前 `0x16` 大小写不敏感查重、已存在绝不覆盖；实时显示进度条、当前卡片、成功 / 跳过 / 失败计数与「安全停止」（当前卡片正常 `0x13` 关闭句柄后才停）；结束汇总并支持「仅重试失败项 / 继续写入未完成」，随后自动 `reconcileFixed` 对账绑定态。
- **本地签发新卡（需用户自备 160B `key_retail.bin`）**：
  - 连接后用 `0x16` 检测根目录是否存在 `key_retail.bin`（大小写不敏感）；仅在你点击「从 Pixl.js 自动读取密钥（仅留浏览器内存）」后才会通过 `0x14` 读取字节，绝不后台静默读取。
  - 严格校验长度 `=== 160` 字节（两组 80B 主密钥）；540B 卡片 `.bin` 会被拒绝并给出明确提示。默认仅保存在内存，可选择记住到本机 IndexedDB，并支持「立即清除密钥」；保留手动选择 / 拖拽导入兜底。
  - 纯浏览器 WebCrypto 实现 NTAG215 签发：随机 7 字节 UID（首字节 `0x04`）+ `BCC0 = 0x88 ^ u0 ^ u1 ^ u2` / `BCC1 = u3 ^ u4 ^ u5 ^ u6`，写入 head/tail（V3 variant 标注「V3 卡片生成请先实机测试兼容性」），经两轮 HMAC-SHA256 DRBG、AES-128-CTR 与 data/tag HMAC-SHA256 输出完整 **540B** 并做解密往返自检。
  - 已加载有效密钥后可一键「生成并永久写入 Fixed」（不存在才生成，严格复用 `uploadFixedBin` 防覆盖 / 写后校验 / 可选 `0x1A`）与「生成全新随机 UID 写入 `_temp_spin.bin`」（绝不触碰 `Fixed/`）。
  - 当页面处于非安全上下文（如局域网 `http://192.168.x.x`）或缺少 `crypto.subtle` 时，会明确提示 **WebCrypto 加密与 Web Bluetooth 均要求 HTTPS（如 GitHub Pages）或 localhost 访问**，不会静默失败。
- **AmiiboLink 直刷（方案 A）+ 首次使用指引**：
  - **首次打开自动弹出「使用指引」**（`OnboardingGuideModal.vue`），4 步说明：Pixl.js OLED 打开 AmiiboLink 应用 → 兼容模式选 V1 / V2 → 网页点「直刷」→ 固定卡 / 临时新卡如何共存；之后可随时点顶栏 **「使用指引」问号图标**、任意卡片弹窗的「打开完整使用指引」或设置页按钮重看（关闭后写入 `settings.guideSeen`，不再自动打扰）。
  - **点击任意卡片**即弹出 `UseCardModal`（不再藏在右侧长页面底部）：显示卡片信息与本地 / 设备数据状态，并提供 **「连接 AmiiboLink 并直刷」/「立即直刷到 Pixl.js」**、Demo 模拟直刷，以及固定卡 / 临时新卡入口与 OLED 操作步骤；右侧展柜详情默认显示**虚拟收藏盒**（可切手办立绘）。
  - **连接方式（智能识别）**：Pixl.js OLED 主菜单进入 `AmiiboLink` 应用（广播名 `amiibolink`，与文件传输 `Pixl.js` 不同的应用/广播）。**兼容模式**选 `V1(历史版本)` 或 `V2(最新版本)` 均可由网页自动探测并适配；**不要选 `AmiLoop`**（另一种协议，不支持会超时）。网页每次直刷自动通过 BLE 切到「读写模式」，无需手动改模式。**顶栏「蓝牙连接」与卡片弹窗「连接 AmiiboLink 并直刷」共用同一智能选择器**（同时接受两种广播名），连上后按广播名自动路由到对应通道；设备在文件传输应用时点直刷会自动改连文件传输，反之亦然，另一条通道还开着时也会自动断开切换（同一时间设备只运行一个应用，网页只保留一条通道）。
  - **写入槽位**：只通过 AmiiboLink 协议把 540B 卡写入设备读写槽 `/amiibolink/99.bin` 并提交 `ntag_emu_set_tag`，OLED 立即显示该卡、Switch 贴近即可读取。**不读写、不修改 `Fixed/*.bin`、`_temp_spin.bin`、绑定与刷卡计数。**
  - **540B 数据来源**：优先使用 IndexedDB `direct_dumps` 缓存（连接文件传输时绑定 / 生成 / 批量写入 / 认领 / 设备库存扫描都会自动缓存）；无缓存但已加载 160B `key_retail.bin` 时本地签发生成（可选「每次重新签发全新随机 UID」，适合《塞尔达》每日一刷等只读场景）；两者都缺时提示先在弹窗内导入密钥或绑定一次。支持清除本卡缓存。
  - **固定卡数据继承到直刷**：设备库存扫描对 `/Fixed` 只按文件名识别已拥有（不读取内容），避免大目录慢扫描；要把某张固定卡的数据（同一 UID + 游戏回写）用于 AmiiboLink 直刷，连接文件传输后在卡片弹窗点「继承设备固定卡」（读取 `Fixed/<key>.bin` → 校验 540B + ID 匹配 → 缓存为 `device` 来源，设备文件只读不改）；已缓存时同按钮变为「从设备覆盖更新」，可把设备上的最新回写同步回浏览器缓存。
  - **再次使用同一数据 / 备份**：不勾选「重新签发全新 UID」时，同一浏览器每次直刷都会复用同一份缓存的 540B（同一 UID），下次可继续被游戏识别为同一张 amiibo；该选项每次打开弹窗/切换卡片都会自动复位为关闭，避免误换 UID。直刷缓存仅存于当前浏览器的 IndexedDB，清除站点数据或更换浏览器会丢失该 UID；卡片弹窗提供 **「备份直刷 .bin」/「导入 .bin 备份」**（严格校验 540B 且 0x54–0x5F 的 Amiibo ID 必须与当前卡片匹配，只影响浏览器直刷缓存）；顶栏「存档备份」新增 **「本机直刷缓存」** 分页，可把全部缓存打包为 `.zip`（含 `manifest.json` + `dumps/<key>.bin`）并批量导入 `.zip` 或多个 `.bin`，换浏览器或清数据后可恢复同一 UID。写进度游戏（会回写卡片数据）请使用固定卡模式，数据由设备 `/Fixed/<key>.bin` 持久保存，可在「存档备份」中导出。
  - **协议支持**：V1 明文；V2 为 `[key1, key2, cipherLen, plainLen] + AES-128-ECB(零填充)`（WebCrypto 无 ECB，采用零 IV 单块 AES-CBC 等价实现并与 OpenSSL ECB 交叉验证）；数据分片 150B 起按 `150 → 120 → 90 → 60 → 36 → 20 → 12 → 8` 逐级降级适配小 ATT MTU；全程 `SerialMutex` 串行。
  - **固定卡 / 临时新卡如何共存**：设备同一时间只运行一个应用 —— 停在 AmiiboLink 时刷的是直刷槽；`Fixed/` 与 `_temp_spin.bin` 仍安全保存在 Flash 中，只要在 OLED 主菜单切回 **「Amiibo 模拟器」** 应用选对应文件即可继续使用（上传 / 生成 / 备份仍走顶栏「蓝牙连接」文件传输模式）。**会回写进度的游戏（斯普拉遁 3 / 大乱斗等）请用固定卡**；直刷产生的游戏回写只保存在设备 `/amiibolink/99.bin`，不会同步回网页缓存。
  - **设备库存识别（修正「已连接却全部显示未拥有」）**：连接文件传输后自动扫描 `/Fixed`（按 `<key>.bin` 文件名）+ `/amiibo/data`（内置 Amiibo 数据库 `00.bin…`，需读文件解析 `0x54–0x5F` ID）+ `/amiibo`、`/amiidb`、`/mycards`、`/amiibolink`，识别到的卡标记为已拥有（卡片「设备 / 固定」角标、筛选「已拥有 / 未拥有」、批量「一键写入未拥有」与系列快选均以设备实际库存为准），同时把读到的 540B 卡缓存到 `direct_dumps` 供后续直刷。认领 .bin 的默认目录也新增 `/amiibo/data` 与 `/amiibolink`。
  - **Windows 提示**：若 Chrome 蓝牙弹窗只出现「配对」并失败，是 Windows 系统配对限制（Pixl.js 固件拒绝配对）；不要先在 Windows 设置里配对，可换安卓 Chrome、macOS 或兼容 BLE 适配器的电脑。
- **PWA 可安装**：通过 `vite-plugin-pwa` 生成 `manifest.webmanifest`（名称 `PixlDeck`、主题 / 背景 `#050507`、`display: standalone`、192/512 + maskable 真实 PNG 图标）与 Service Worker。SW 仅预缓存应用壳静态资源（JS / CSS / HTML / 本地资源），**不缓存 `amiiboapi.org` API 响应**（图鉴仍由 IndexedDB + 24h 刷新管理）；`raw.githubusercontent.com` 角色图片使用有上限的 `StaleWhileRevalidate` 运行时缓存（最多 400 条、30 天）；检测到新版本时弹出带「立即刷新」按钮的 Toast。
- **主题与深浅双模式**：`zelda` / `splatoon` / `acnh` / `mario` 四大主题 + **`plain` 素色经典主题**，每个主题都有独立的深色展柜 / 亮色明快配色与全屏内联 SVG 底纹（零外链、零绝对路径）：塞尔达佐纳乌 / 希卡同心漩涡、斯普拉遁墨溅 + 斜向网点、动森叶脉 + 编织斜纹、马力欧斜纹 + 虚线圈 / 星芒 / 砖块、素色主题为纯色无底纹；顶栏主题圆点旁提供紧凑的深色 / 亮色切换（持久化）。
- **玻璃展柜主舞台**：无边框沉浸式 `DetailPanel` 舞台，主题底纹 + 大立绘（约放大 35%，水平垂直居中）；**点击卡片后默认显示虚拟收藏盒**，可通过「手办立绘 ↔ 虚拟收藏盒」双缩略图切换（收藏盒为纯 CSS/SVG 绘制：角色主视觉背卡、飞机挂孔、透明吸塑罩高光与官方风格红标 + 彩色 amiibo 字标底条，零外链盒照、全 954 张可用）；渐隐菱形分割线、双层发光菱形次数条（Zelda 希卡青 `#28ecff`，其余主题高对比发光色，内联 SVG 无 Unicode 菱形）、`+1` 时新点亮菱形播放光晕脉冲。
- **全屏灯箱**：点击舞台 / 放大镜按钮打开，`<Teleport to="body">` + `fixed inset-0 flex items-center justify-center` 全视口正居中；`×` 固定右上角，点遮罩或 `Esc` 关闭；底部悬浮条支持手办 / 收藏盒切换、`- / 缩放比例 / +`（1.0x–2.5x）、滚轮缩放、放大后拖拽平移与复位。
- **卡片与微交互**：立体玻璃 / 亚克力卡片（主题渐变玻璃底、顶部 1px 内发光、128° 镜面反光、主题色聚光、落地接触阴影、选中双层发光描边）；桌面精细指针下左侧卡片 ±4° 3D 倾角 + 跟随鼠标的玻璃高光，右侧舞台 ±7° 分层视差（背景光晕 / 背卡底纹 / 手办 / 吸塑罩错层），手办 6s 呼吸微浮，按钮按压缩放；全部动画适配 `prefers-reduced-motion`，触屏自动降级。
- **展柜奖励**：结构化掉落 / 解锁内容、累计解锁规则与里程碑、`+1 已刷卡 / -1 / 重置` 校准与本地 00:00 每日计数（中文译名、概率池与里程碑均为本地展示玩法，仅供参考；未核验概率不填数字）。
- **BLE 双轨**：真实 Web Bluetooth 适配器 + 内存 Demo 设备；无 Web Bluetooth 环境（Safari / Firefox / iOS / 非安全上下文）会给出明确引导。
- **防丢存档**：
  - 固定卡只写 `${DRIVE}/Fixed/${amiiboKey}.bin`；写入前用 `0x16` 做**大小写不敏感**存在性检查，**已存在绝不覆盖**。
  - 连接后自动对账 `Fixed/`：仅当 `0x16` 返回 status 0 时才更新绑定态；文件缺失只解除绑定，**不删除累计次数、每日记录与收藏**。
  - 临时新卡模式只操作根目录 `${DRIVE}/_temp_spin.bin`，绝不触碰 `Fixed/`。
  - 写后校验大小，兼容 532 / 540 / 572 字节 NTAG215 dump；`0x1A` 写入 head/tail 元信息失败只记警告。
  - 存档备份：单卡 `.bin` 下载、`Fixed/` 全量 `jszip` 打包导出。
- **设置**：自定义 API 地址与恢复默认、缓存状态与清理、切卡自动 +1 开关（默认关闭）、本地 `key_retail.bin` 高级入口（自动读取 / 手动导入 / 立即清除 / 持久化可选项）与签发引擎状态、Pixl.js 固件发布页与合规声明。
- **固件提示**：Pixl.js [v2.11.0+](https://github.com/solosky/pixl.js/releases) 已内置 `Read-only` 防误随机选项；带 variant 的 V3 新卡需固件 ≥ `v2.16.0`。

## 技术栈

Vue 3 + TypeScript + Vite 5 + Tailwind CSS 3.4（postcss + autoprefixer）+ idb + lucide-vue-next + jszip + vite-plugin-pwa。`vite.config.ts` 使用 `base: './'`，无 Vue Router（纯状态切换），所有资源与接口请求均为相对路径或完整绝对 URL，不使用站内根路径请求。

### PWA 安装（桌面 / 手机）

- **Chrome / Edge 桌面端**：用 HTTPS（GitHub Pages）或 `http://localhost` 打开站点，地址栏右侧会出现「安装 PixlDeck」图标（或菜单 →「安装 PixlDeck…」/「应用 → 将此站点作为应用安装」），点击即可作为独立窗口应用运行。
- **Android Chrome**：菜单 →「添加到主屏幕 / 安装应用」；**iOS Safari**：分享 →「添加到主屏幕」（Web Bluetooth 在 iOS 仍不可用，仅可浏览图鉴与 Demo）。
- 更新机制：新构建部署后，再次打开页面会弹出「发现 PixlDeck 新版本 · 立即刷新」Toast，点击后激活新 Service Worker 并重载。
- 提示：PWA 安装与 Service Worker 同样要求 **HTTPS 或 localhost**；SW 不缓存 `amiiboapi.org` API 响应，图鉴更新仍由 IndexedDB 与 24h 静默刷新负责。

## 已知使用提醒（务必阅读）

1. **HTTPS / localhost 要求**：WebCrypto（`crypto.subtle`，本地签发新卡）与 Web Bluetooth 都只在安全上下文可用。请通过 GitHub Pages HTTPS 地址或 `http://localhost` 访问；在局域网 `http://192.168.x.x` 等非安全上下文打开时，页面会弹出明确提示，且无法生成新卡或连接蓝牙（Demo 仍可体验 UI）。桌面端仅 Chrome / Edge 支持 Web Bluetooth；Safari / Firefox / iOS 不支持。
2. **AmiiboLink 直刷使用顺序**：① OLED 主菜单进入 **AmiiboLink** 应用并保持亮屏（广播名 `amiibolink`）；② 兼容模式选 **V1 或 V2**（不要选 AmiLoop），模式任意（直刷自动切读写模式）；③ 网页点顶栏「蓝牙连接」或卡片弹窗中的「连接 AmiiboLink 并直刷」，在浏览器弹窗选你的设备即可；④ 成功后 Switch 贴近读取。**智能连接**：网页按广播名自动识别设备当前在哪个应用——`amiibolink` 连直刷、`Pixl.js` 连文件传输，连上哪个用哪个；若另一条通道还开着会自动断开切换，无需手动断开。用完后若要刷固定卡，请在 OLED 切回 **「Amiibo 模拟器」** 应用选 `Fixed/` 文件；若浏览器只弹出「配对」按钮并失败，是 Windows 系统配对限制，请换安卓 Chrome / macOS 或兼容 BLE 适配器。
3. **V3 卡片兼容性**：含 `variant` 的 Amiibo V3 新卡需要 Pixl.js 固件 **≥ v2.16.0**；前端生成的 V3 卡片与批量写入中的 V3 卡片请先在实机上**单张测试兼容性**，批量弹窗默认勾选「跳过含 variant 的 V3 卡片」。
4. **防丢档**：切换卡片或模式前，请等待 Switch 完成写入且 Pixl.js 回写落盘；《斯普拉遁》《大乱斗》等写进度游戏请使用固定卡模式，避免临时覆盖导致丢档。Pixl.js v2.11.0+ 可在模拟卡高级设置中开启 `Read-only` 防误随机。

## 本地调试

```bash
npm install
npm run dev        # http://localhost:5173
# 或调试生产构建
npm run build
npm run preview
```

- **真实设备**：使用桌面版 Chrome / Edge，打开 `http://localhost:5173`（或 HTTPS 部署地址），点击「蓝牙连接」，在弹窗中选择 `Pixl.js`。Safari / Firefox / iOS 不支持 Web Bluetooth。
- **无硬件体验**：点击顶部「Demo」按钮，或保持 `Demo` 开启，应用会在内存中模拟 Pixl.js 2.16.0（含 `E:/Fixed`、`E:/amiibo/demo_*.bin` 与 `E:/amiibo/data/00.bin / 01.bin` 占位转储、只有合成全 0 字节的占位 `key_retail.bin` 与分片写入进度）。Demo 中的密钥与生成结果均为**合成演示数据**，不可用于真实设备；真实签发请使用你自己合法获取的 160B `key_retail.bin`。
- **BLE 协议自测**（不影响 `vue-tsc` 与 `vite build`，`scripts/` 不在 `tsconfig.json` 的 `include` 内）：

```bash
# BLE 安全逻辑 + 批量写入自测（防覆盖 / 对账 / 元信息 / 临时隔离 / 4KB 空间预检 / 跳过已存在 / V3 选项 / 安全停止）
npx esbuild scripts/ble-selftest.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/ble-selftest.mjs
node node_modules/.cache/ble-selftest.mjs

# NTAG215 签发加解密往返自测（仅使用全 0 与脚本内构造的假密钥，不含真实密钥）
npx esbuild scripts/keygen-selftest.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/keygen-selftest.mjs
node node_modules/.cache/keygen-selftest.mjs

# AmiiboLink 直刷协议自测（V1/V2 帧、AES-ECB 对照 Node OpenSSL、540B 模拟设备状态机、MTU 降级）
npx esbuild scripts/amiibolink-selftest.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/amiibolink-selftest.mjs
node node_modules/.cache/amiibolink-selftest.mjs

# 开发期可选：导入本地下载的 MrCheeze/botw-tools 原始文本（amiibo.txt / all_drops.txt），
# 输出含精确概率的标准化 JSON 片段；脚本不联网、不打包进 dist、无任何密钥依赖。
npx esbuild scripts/import-botw-drops.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/import-botw-drops.mjs
node node_modules/.cache/import-botw-drops.mjs ./amiibo.txt --out=./botw-amiibo-drops.json
node node_modules/.cache/import-botw-drops.mjs ./all_drops.txt --out=./botw-all-drops.json --table=Honeyvore_Bear
```

> `scripts/keygen-selftest.ts` 验证：160B 严格校验与 540B 拒绝、UID/BCC0/BCC1 公式、`pack → unpack → pack` 字节级往返一致、篡改密文被拒、variant 字段解析。另在开发期用同一假密钥与 maboii.js 参考实现逐字节比对 `pack` 输出完全一致。
>
> `scripts/import-botw-drops.ts` 输出格式为 `botw-drops/v1`（`entries[].sections[].drops[]` 含 `nameEn`、`rate`、`rarity`），核对无误后再把 `rate` 合并进 `src/data/rewards_zh.json` 并设置 `verified: true`。**前端内置数据不会编造精确百分比**：当前所有手写条目均为 `verified: false` 且不含 `rate`，待核验清单（Zelda 各卡具体掉率与部分独家物品、Splatoon 3 各角色装备场次/2 代存档规则、ACNH 特别角色海报条件、马力欧系列奖励）需按上述脚本或官方源逐条确认后升级。

## 奖励数据（`src/data/rewards_zh.json` v2）

- `rewards.<theme>`：主题级 `game`、`unlockType`、`condition`、`source`、`verified`、`drops[]`（`nameZh` / `rarity` / 可选 `rate`）、展示用 `rules` 与本地里程碑 `milestones`。
- `cardRewards.<normalizeAmiiboId>`：核心卡的卡片级覆盖（52 条，含 Zelda 主要角色卡、斯普拉遁 3 偶像 / 章鱼 / 鱿鱼卡、动森主要村民与特别角色卡）；UI 右侧展柜优先显示卡片级内容，`drops` 未填 `rate` 时显示「待核验」且不渲染百分比条。
- 兼容层：`src/services/rewards.ts` 提供 `getCardRewardSet()` / `getUnlockTypeLabel()` / `hasCompleteRates()`，旧有主题分类、中文名与里程碑保持可用。

## 图鉴快照每周同步（GitHub Actions）

- 工作流：`.github/workflows/sync-amiibo.yml`（`cron: '0 4 * * 1'` 每周一 04:00 UTC + 手动 `workflow_dispatch`）。
- 脚本：`scripts/sync-amiibo.mjs` 请求 `https://amiiboapi.org/api/amiibo/`，严格校验 HTTP 200、`Array.isArray(json.amiibo)` 且有效条数 `>= 900`，按统一字段精简后仅写入 `src/data/amiibo_fallback.json`；**绝不修改** `rewards_zh.json` 与 `amiibo_extra.json`。
- 仅当内容有变化时才 commit 到 `main`；由于 GitHub 默认禁止 `GITHUB_TOKEN` 推送触发其他 workflow，`sync-amiibo.yml` 在快照变化时**直接内置 `deploy` job**（`npm ci` + `npm run build` + Pages 部署），无需额外 PAT。
- 启用前请在仓库 **Settings → Actions → General → Workflow permissions** 选择 **Read and write permissions**（保存），并确认 **Settings → Pages → Source** 已设为 **GitHub Actions**。

```mermaid
flowchart LR
  cron[每周一 04:00 UTC] --> fetch[拉取 amiiboapi.org]
  fetch --> validate{HTTP 200 & >=900 条?}
  validate -- 否 --> fail[失败退出，不改快照]
  validate -- 是 --> diff{fallback 有变化?}
  diff -- 否 --> done[结束]
  diff -- 是 --> commit[仅提交 amiibo_fallback.json]
  commit --> deploy[同工作流内构建并部署 Pages]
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
| AmiiboLink 直刷 | 设备 OLED 进入 `AmiiboLink` 应用后广播名 `amiibolink`，复用同一 NUS 服务；V1 明文 / V2 AES-128-ECB 包裹；`a1 b1 03` 切换读写模式 → `a0 b0` → `ac ac …` → `ab ab …` → 分片 `dd aa 00 <len> + data + seq`（≤150B）→ `bc bc` → `cc dd` 提交；读写槽 `/amiibolink/99.bin`（`%02d.bin` 槽位），默认固件兼容模式 V1 |
| 设备库存目录 | 内置 Amiibo 数据库保存到 `${DRIVE}/amiibo/data/%02d.bin`（固件 `amiidb_api_slot.c`，540B `ntag.data`）；AmiiboLink 槽位 `${DRIVE}/amiibolink/%02d.bin`；Fixed 为 `${DRIVE}/Fixed/<key>.bin` |

## 目录结构

```
.github/workflows/deploy.yml         GitHub Pages 部署（deploy job concurrency: pages / cancel-in-progress: false）
.github/workflows/sync-amiibo.yml    每周图鉴快照同步（变化时内置部署，deploy job 同 concurrency: pages）
public/favicon.svg
public/icons/                        icon-192.png / icon-512.png / icon-maskable-512.png / apple-touch-icon.png
scripts/ble-selftest.ts              BLE + 批量写入 + 设备库存扫描安全逻辑自测（不参与构建）
scripts/keygen-selftest.ts           NTAG215 加解密往返自测（假密钥，不参与构建）
scripts/amiibolink-selftest.ts       AmiiboLink V1/V2 直刷协议与模拟设备自测（不参与构建）
scripts/sync-amiibo.mjs              每周快照抓取 / 严格校验脚本
scripts/import-botw-drops.ts         开发期 botw-tools 掉率文本导入脚本（不联网、不进 dist）
scripts/zh-coverage.mjs              中文译名覆盖率报告（只读，不修改文件）
src/
  App.vue                            主舞台（筛选、排序、网格、详情、批量选择、弹窗编排）
  pwa.ts                             Service Worker 注册与更新提示 Toast
  components/                        TopBar / CatalogFilters / AmiiboCard / AmiiboImage /
                                     DetailPanel / DiamondCounter / CollectorBox / ThemePattern /
                                     ImageLightbox / BaseModal / Toasts /
                                     BindModal / SettingsModal / BackupModal / GuidanceModal /
                                     KeyImportPanel / CustomCardModal / ClaimModal / BatchWriteModal /
                                     UseCardModal / OnboardingGuideModal
  data/                              amiibo_fallback.json / amiibo_extra.json / rewards_zh.json
  services/
    amiibo/                          normalize.ts / catalog.ts / custom.ts / keyGenerator.ts / sort.ts / dumpCache.ts
    ble/                             protocol.ts / pixlClient.ts / webBluetoothAdapter.ts /
                                     demoAdapter.ts / library.ts / mutex.ts / types.ts / batch.ts /
                                     amiibolink.ts / amiibolinkClient.ts
    db.ts / settings.ts / rewards.ts
  stores/                            catalog / custom / settings / progress / device /
                                     direct / keyRetail / toasts
  types/                             index.ts / settings.ts
  utils/                             format.ts / download.ts
THIRD_PARTY_NOTICES.md               Mochi / maboii.js / amiitool 等第三方声明
LICENSE                              PolyForm Noncommercial License 1.0.0 官方全文 + Required Notice
```

## 数据与合规

- 图鉴源：`https://amiiboapi.org/api/amiibo/`（活跃仓库 `8bitDream/AmiiboAPI`，MIT），可在设置页切换自定义镜像。
- **合规声明**：本站为纯静态工具，**不提供、不托管、不外链任何 `.bin` 卡片转储与 `key_retail.bin` 下载**；不内置、不提交、不上传任何密钥或受版权保护的卡片数据。密钥只来自用户合法获取并在本机导入 / 由用户点击从自己设备读取的文件，仅保存在浏览器内存（或用户显式勾选后的本机 IndexedDB）。请遵守当地法律法规。
- `.gitignore` 忽略 `*.bin`、`key_retail.bin`、`_ref_mochi/`、`_ref_pixl/`、`_ref_maboii/`、`.tmp/`。
- 图鉴 / 奖励数据来源：AmiiboAPI（`8bitDream/AmiiboAPI`，MIT）、Zelda Wiki、Inkipedia、Nookipedia 与 `MrCheeze/botw-tools`（仅作为来源参考与导入脚本目标；不随仓库分发其原始文本）。所有手写奖励条目均标记 `verified: false` 并省略精确概率，详见上文「奖励数据」。
- BLE 传输与 MTU 探测部分改编自 [Mochi](https://github.com/tasken/Mochi)（MIT）；NTAG215 签发算法基于 [maboii.js](https://github.com/Entrivax/maboii.js)（MIT）与 amiitool 公开算法并用 WebCrypto 重写，声明见 `THIRD_PARTY_NOTICES.md`。
- AmiiboLink 直刷协议（命令字节、V1/V2 帧、读写槽位）依据 pixl.js 公开协议文档与固件行为规格独立用 TypeScript 实现（`src/services/ble/amiibolink.ts`），未复制 GPL 固件源码。
- 两个 Pages 部署 job（`deploy.yml` 的 `deploy` 与 `sync-amiibo.yml` 的 `deploy`）使用完全一致的 `concurrency: { group: pages, cancel-in-progress: false }`，避免每周快照同步与普通推送同时部署 Pages 时互相取消或争抢环境。

## License

- **PixlDeck 原创代码与整体作品**：采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)（官方全文：https://polyformproject.org/licenses/noncommercial/1.0.0 ；文件末尾附 `Required Notice: Copyright 2026 AntarcticiteWinter (https://github.com/AntarcticiteWinter/pixl-deck)`）。
- **非商业个人学习 / 自用免费**；**禁止未经授权的商业使用**（包括但不限于销售、付费分发、将本作品集成进商业产品或商业服务等）。**如需商业授权，请通过 GitHub（https://github.com/AntarcticiteWinter）联系 AntarcticiteWinter。** 本许可证不属于 OSI 认可的开源许可证。
- **第三方组件仍按原协议授权**：Mochi、maboii.js、amiitool 组件等为 MIT 协议（完整声明见 `THIRD_PARTY_NOTICES.md`）；npm 依赖各自遵循原有许可证（如 Vue / Vite / Tailwind 等为 MIT）。PolyForm 非商业条款不改变、不限制第三方组件依其原许可证享有的权利。本项目的协议实现仅参考 pixl.js 的协议规格独立编写，未复制其 GPL-2.0 源码。
- **中文整理内容**：`src/data/rewards_zh.json` 中的中文译名、机制整理与奖励数据另适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)（署名-非商业性使用-相同方式共享）。
- 本工具为爱好者非官方作品，**与任天堂无关**，不提供、不托管、不外链任何 `.bin` 卡片转储与 `key_retail.bin`；Amiibo 为任天堂商标。本许可证不授予任何任天堂知识产权或商标的使用权。

## 校验

```bash
npx vue-tsc --noEmit
npm run build
npm ci --dry-run
# 以及上文三个 Node 自测（ble-selftest / keygen-selftest / amiibolink-selftest）
```
