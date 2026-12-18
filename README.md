# 水平交通临时占道综合管理系统 · 移动端

按设计稿逐页还原的 Vue 3 移动端实现，面向厂区水平交通临时占道的「劳务提报 → 场保部审批 / 协调会 → 占道总图 → 现场投诉」闭环。

页面数据全部来自配套后端 `D:\HBuilderProjects\roadOccupyServer`（Spring Boot + MySQL），前端只保留界面状态与草稿，不再有任何演示种子数据。**同一局域网内的手机与电脑用 IP 即可打开**。

## 技术栈

- Vue 3.5 `<script setup lang="ts">` + TypeScript（strict，`vue-tsc --noEmit` 零错误）
- Pinia 3（setup store）+ vue-router 4（hash 模式，静态部署 / 主屏独立窗口刷新不 404）
- Vite 7 + vite-plugin-pwa 2（Workbox 预缓存 + 手动注册 SW + 更新提示）
- 图标与 iOS 启动图为「云构智策」品牌套件（与 `xycDigitalMap` 项目一致），由品牌母图 `scripts/assets/app-icon-1024.png` 经 `scripts/render-icons.py`（需 Pillow）重出；旧版蓝色道路图标脚本 `scripts/generate-icons.mjs` 已停用保护，默认不覆盖。

## 快速开始

先起后端（默认 `127.0.0.1:8080`），再起前端：

```bash
npm install
npm run dev        # http://localhost:5178（已监听 0.0.0.0，手机可直接访问）
npm run build      # 先做类型检查，再产出 dist（含 sw.js / manifest.webmanifest）
npm run preview    # 预览构建产物：http://<本机IP>:4178，PWA 只在构建产物下生效
npm run typecheck  # 仅类型检查
npm run icons      # 已停用保护（图标为品牌套件，运行只提示不覆盖）
```

### 用 IP 访问（手机 / 同事电脑）

`vite.config.ts` 里 `server.host` 与 `preview.host` 都是 `0.0.0.0`，`allowedHosts: true`，所以：

1. 查本机 IPv4：`ipconfig`，例如 `192.168.8.54`；
2. 手机与电脑连同一 Wi-Fi，访问 `http://192.168.8.54:5178/`（构建产物预览用 `:4178`）；
3. 后端不用动：前端所有请求都走同源 `/api`，由 Vite 代理转发到 `127.0.0.1:8080`。

> 代理里做了两件必要的事：`changeOrigin` + 在 `proxyReq` 中 `removeHeader('origin'|'referer')`。
> 后端 CORS 白名单只允许固定域名，如果带着 `Origin: http://192.168.x.x:5178` 直连会被判 `403 Invalid CORS request`；
> 去掉后按普通服务端请求处理，换任何局域网 IP、任何端口都不用改后端配置。

### 环境变量

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `VITE_API_PROXY` | `http://127.0.0.1:8080` | dev / preview 代理目标。后端不在本机时改这里，例如 `VITE_API_PROXY=http://10.0.0.8:8080 npm run dev` |
| `VITE_API_BASE` | `/api` | 请求前缀。仅当不走代理、由独立网关统一转发（如 `http://ip:8080/api`）时覆盖 |

演示账号（密码均为 `1`）：

| 角色 | 账号 | 姓名 / 单位 | 登录后首页 |
| --- | --- | --- | --- |
| 劳务分包 | `1` | 张伟 · 中建三局劳务 | 占道申请列表 |
| 项目管理人员 | `2` | 鲍铸 · 场保部 | 审批工作台 |

其余劳务账号见后端 `V3__seed_demo.sql`（`liqiang`、`wanglei`、`zhouning` 等）。

## 页面与路由

| 路由 | 页面 | 说明 |
| --- | --- | --- |
| `/` | 登录 | 角色切换、记住密码，真实调用 `/api/auth/login` |
| `/labor` | 占道申请 | 搜索、全部 / 待提交 / 审批中、按占道类型与日期筛选 |
| `/labor/new`、`/labor/edit/:id` | 新建 / 修改后重提 | 表单单页，草稿存 sessionStorage |
| `/labor/pick` | 选择占道位置 | 地图点选道路 + 全占 / 半占 |
| `/labor/app/:id` | 申请详情 | 审批结果、现场投诉、处理记录 |
| `/labor/complaints`、`/labor/complaint/:id`、`/labor/complaint-record/:id` | 投诉列表 / 提交 / 详情 | 拍照或相册，最多 3 张，canvas 压缩后上传 |
| `/manager` | 审批工作台 | 待审批 / 冲突统计、状态分页、跳转协调会 |
| `/manager/app/:id` | 审批详情 | 地图「只占本案 / 叠加冲突单」、通过 / 驳回 / 修改后通过 |
| `/manager/edit/:id` | 编辑本单 | 带变更说明的修改，可保存或直接通过 |
| `/manager/conflict/:featureId` | 冲突对比 | 同一路段冲突申请对照 |
| `/manager/meeting` | 次日协调会 | 按路段归并冲突、快捷保留首单、全部确认 |
| `/manager/complaints` | 投诉处理 | 待回复 / 已回复，回复回写单据历史 |
| `/map` | 占道总图 | 日期 + 时段筛选、道路着色、气泡清单、路段弹层、分享成图 |
| `/mine` | 我的 | 个人信息、管理员入口、刷新基础数据、退出 |

路由守卫按 `meta.role` 区分角色，越权访问自动回到本人首页；每次进入受保护路由前先 `auth.restore()` 校验令牌，再并行预热地图与字典（预热失败不拦路由，页面自己兜底）。

## 目录结构

```
src/
├─ api/
│  ├─ http.ts      # fetch 封装：令牌、401 自动刷新重放、超时中断、ApiError
│  ├─ vo.ts        # 后端 VO 原样类型（与接口文档一一对应）
│  ├─ mappers.ts   # VO → 页面模型（含表单 → 保存请求）
│  ├─ service.ts   # 各接口的薄封装，一个函数对应一个端点
│  └─ map.ts       # 站点地图：GET /api/map/site → 要素 + SVG 底图
├─ components/
│  ├─ form/        # OccupyForm（申请表单）、SegmentPicker（选段 + 里程双滑块）
│  ├─ map/         # SiteMapView（SVG 地图：平移缩放、命中、气泡、图例）、车辆图例
│  ├─ shell/       # AppShell（顶栏 + 安全区）、TabBar、Toast、UpdateBanner
│  └─ ui/          # AppIcon、BottomSheet、DualRange、StatusPill、ApplyFields、StateView
├─ router/         # 路由表 + 角色守卫 + 标题
├─ stores/         # auth / occupy / complaint / map / meta / ui
├─ styles/         # base.css（设计稿版式）+ app.css（移动端补充层）
├─ utils/          # 时间、格式化、几何、冲突规则、图片压缩、表单校验、分享出图、PWA
└─ views/          # labor / manager 两个角色 + Login + Mine
```

## 接口对接

后端接口文档在 `../roadOccupyServer/docs/03-接口文档.md`，前端按「VO → 映射 → store → 视图」四层落地，视图层不直接写 `fetch`：

- **`api/http.ts`**：统一 `{code,message,data,traceId,timestamp}` 外壳拆包；`code !== 'OK'` 抛 `ApiError`（带 `code` / `status` / `data`），`data` 里若有字段级错误由 `firstFieldError` 取第一条可读文案。
- **令牌**：`accessToken` 30 分钟、`refreshToken` 7 天且每次轮换。收到 401 时先尝试 `/api/auth/refresh`（并发请求只刷一次），成功则重放原请求；刷新也失败才清令牌并回登录页（`main.ts` 注入的 401 处理器）。默认超时 20s，`AbortController` 中断。
- **`api/vo.ts`**：完全照抄后端 VO，不做字段裁剪，方便对照文档排查。
- **`api/mappers.ts`**：后端字段 → 页面字段。列表摘要不含 `segments`，用后端已拼好的 `occupyText` / `roadNamesText` / `slotText` 兜底展示；详情才带分段。表单提交走 `toSaveRequest`，劳务端「作业内容」在表单里不展示（设计稿如此），按用途补一个可读默认值避免必填报 400。
- **`api/service.ts`**：Auth / Meta / Map / Application / Manager / Complaint 全部端点各一个函数，改接口只改这一层。
- **选段与冲突**：审批详情、编辑本单、总图都要「同一天所有申请」，但接口是分页列表，因此 `stores/occupy.ts` 用 `loadList` + `ensureDayDetails(date)` 补齐当天详情，冲突列表与地图着色都用同一份合并结果；冲突标记优先用后端返回的 `conflict` / `conflictSeverity` / `actions`。

### 加载、空数据与失败态

- 列表、详情、总图、协调会、投诉均走 `components/ui/StateView.vue`：`loading`（骨架转圈）/ `error`（文案 + 「重新加载」）/ `empty`（提示语 + 可选行动）。
- 失败文案来自 `ApiError.message`，网络层失败统一成「无法连接服务器，请检查网络或后端服务」；进入页面时的后台失败不阻断已渲染内容，只做局部提示。
- 写操作（提交、审批、驳回、撤回、回复、确认协调会）按钮进入 `busy` 态并禁用，避免重复提交；成功后以服务端返回结果覆盖本地状态。
- 冲突类 409（如「确认协调会」时仍有未处理冲突）不静默失败：`CONFLICT_EXISTS` 会弹二次确认，让用户决定是否强制确认。

## 数据与持久化

前端只存三类本地状态，业务数据一律以服务端为准：

| 键 | 位置 | 内容 |
| --- | --- | --- |
| `hz-occupy-token-v1` | localStorage | `accessToken` / `refreshToken` / `expiresAt`（提前 30s 视为过期） |
| `hz-occupy-auth-v1` | localStorage | 仅缓存 `{ user }`，刷新页面先用它渲染，再用 `/api/auth/me` 校正 |
| `hz-occupy-draft-v1` | sessionStorage | 新建 / 编辑中的表单草稿，提交成功后清除 |

「我的 → 刷新基础数据」不再重置演示数据，而是重新拉取地图、字典与列表，用于后台改完数据后同步。

## 与配套后端的关系

| 项 | 说明 |
| --- | --- |
| 服务 | 同级目录 `../roadOccupyServer`，Spring Boot 2.7 + MySQL，`/api` 前缀，JWT 无状态鉴权 |
| 跨域 | 后端 `app.cors.allowed-origins` 是白名单；本仓库靠 Vite 同源代理绕开，无需改后端 |
| 照片存储 | 一期不做对象存储，投诉照片以压缩后的 data URL 存库。后端 `complaint_photo.photo_url` 早期是 `VARCHAR(1000)`，装不下 data URL，带图投诉会 409；已由后端 `V4__widen_photo_url.sql` 放宽为 `MEDIUMTEXT`（前端同时把单张压到 ≤400K 字符，超限时提示「照片过大，已跳过」而不是提交畸形请求） |
| 迁移 | 后端用 Flyway，`V1` 建表、`V2/V3` 种子、`V4` 放宽照片字段 |

## 业务规则落点

- **提报截止**：原「当日 15:30 后不可再提交次日申请」的限制已取消（前端 `isPastDeadline`、后端 `OCCUPY_DEADLINE_PASSED` 均已移除），当天任意时间都可提交次日申请；`app.occupy.deadline` 配置项与 `/api/meta` 的 `deadline` 字段保留未启用，便于日后恢复。
- **一段一单**：劳务侧一次只能选一段路（提交前拦截）；场保部侧一条申请最多 3 段。
- **冲突判定**：同日 + 道路要素有交集 + 时间重叠 ≥ 30 分钟即冲突，双方都全占记为严重。列表与审批详情以服务端 `conflict` 为准，编辑态与总图预览用 `utils/conflict.ts#detectFormConflicts` 本地实时算。
- **道路着色**：全占红、半占黄、不占绿、冲突紫（`types.ts#ROAD_HEX`），总图与详情共用一套 `colorMap`。
- **变更留痕**：管理员改单用 `utils/form.ts#diffForm` 生成字段级变更记录，写入单据历史。
- **表单校验定位**：`utils/form.ts#step1Issue / step2Issue` 返回「字段 + 文案」，视图调用 `utils/fieldFocus.ts` 滚到该行并短暂高亮（模板行上标 `data-field`）；劳务新建按「基本信息 → 占道位置 → 安全措施」从上到下报错。

## 地图数据

底图与要素来自 `GET /api/map/site`：后端返回要素集合（道路折线、地块、出入口、里程属性 `length`）与底图 SVG 内容，前端在 `stores/map.ts` 里组装成 `MapGeneratorOutput`。

- **数据来源**：优先取「武汉楚能二期项目 v6」源系统的实时地图（后端用加密凭据登录源系统，投影成 SVG 后返回）；源系统不可用时回退后端 `site_map` / `road` 表里的设计稿底图，前端无感知。快照同步时会把源系统道路一并写入 `road` 表，申请单的路段外键才指向得到。
- **取景**：后端按「厂房地块」定取景（厂区外的大区块与高速不参与，避免把厂区压成一小团），再按 `1.4` 的宽高比补齐，输出 `0 0 400 286`；前端容器同比例（`aspect-ratio: 400/286`），画面正好铺满不留白边。
- **配色**：底图直接沿用源系统的填充 / 边框 / 线色（浅灰地坪、白厂房、`#9AE59D` 路网），纯白填充视为「未设填充」按透明处理，否则大区块会盖住整个厂区；只有「需要着色」的路段（全占 / 半占 / 冲突 / 选中）才画在底图之上，不占道的路交给底图自己的浅绿路网。
- **视口**：`SiteMapView` 从 `map.viewBox` 读取尺寸，字号 / 角标 / 气泡按 `w/400` 换算，命中与气泡边界也随视口变化，不再写死坐标。
- **道路名**：底图由后端带出建筑名，路段名只在选中时以白底小标签叠加显示（源系统有 40+ 条路，全量标注会糊成一片）；历史单据的路段名走接口返回的 `segment.roadName`，即便地图里已没有该几何也能正常显示。

## PWA

- `manifest.webmanifest`：`id` / `scope` / `start_url=/?from=homescreen` / `display: standalone` + `display_override` / `orientation: portrait` / 192、512 与 maskable 图标 / 三档 iOS 专用尺寸。
- `sw.js` 由 vite-plugin-pwa 生成（`injectRegister: null`，在 `utils/pwa.ts` 手动注册，`updateViaCache: 'none'`）：预缓存应用外壳（构建产物 47 条），图片走 CacheFirst；`navigateFallback` 指向 `index.html`，离线可直接打开。**接口请求不进缓存**，离线只保证外壳可打开。
- 发现新版本时前台弹「有新版本」横条（`components/shell/UpdateBanner.vue`），后台标签页自动刷新；每小时与页面重新可见时主动 `reg.update()`。
- `index.html` 内置 `#boot` 启动骨架 + 10 张 `apple-touch-startup-image`，iOS 从主屏启动不会白屏。
- 图标与启动图为「云构智策」品牌套件：`public/` 下 7 张图标（favicon / 152 / 167 / 180 / 192 / 512 / maskable）与 `public/startup/` 10 张启动图均从母图 `scripts/assets/app-icon-1024.png` 生成；启动骨架 `#boot`、iOS 启动图与 manifest `background_color` 统一为品牌深蓝 `#0b1a2b`，启动全链路无浅色闪屏。重出图标运行 `python scripts/render-icons.py`（需 Pillow），旧道路图标脚本 `scripts/generate-icons.mjs` 已停用保护（仅 `--force-legacy` 才执行）。

## 移动端适配

- `viewport-fit=cover` + 全局 `env(safe-area-inset-*)`：顶栏、底部 tab、操作条、选路段条、弹层底部都留出刘海与 Home 条空间。
- `100dvh` 布局，避免移动浏览器地址栏收起时的高度跳变；`overscroll-behavior: none` 去掉橡皮筋。
- 输入框统一 16px 字号（防 iOS 聚焦缩放）、`-webkit-tap-highlight-color: transparent` + `:active` 缩放反馈。
- 地图支持单指平移、双指缩放、双击放大、滚轮 / 触控板以指针为锚点缩放、缩放控件（可长按连续缩放）与复位按钮，缩放范围 1–4 倍，拖拽带惯性且不会拖出白边。
- 占道总图常态只画「N 单」角标，点路段展开该段气泡，再点气泡打开详情弹层；点没有占道的路段直接给空态。
- 桌面打开时按 390×844 的手机外壳居中展示（`styles/base.css` 的媒体查询），方便评审截图。

## 已知取舍

- 投诉照片以 data URL 直接存 MySQL 文本字段，适合厂区内网小规模使用；接入 OSS 后只需把前端改成传文件地址，表结构不用再动。
- 分享总图优先调用系统分享面板（手机可直接发微信），不支持时退化为下载 PNG。
- 冲突不阻断劳务提交，符合设计稿「由场保部在协调会上统一处理」的流程。
