# Excalidraw for Dopame OS 设计

## 目标

在 Dopame OS 中迁移 Excalidraw，并完成 Star Hunter 清单里的五项验收。应用保留 Excalidraw 的画布和主要编辑界面，支持默认本机协作及可选的跨机器共享服务，使用加密数据持久化和应用内分享链接入口。

## 上游基线

- Excalidraw 主仓库 `excalidraw/excalidraw` 使用 MIT 许可证。子模块固定在 `6515c7d22aae3a65a3d2906e35896a0e7ad61672`，包含 `excalidraw-app` 和 workspace packages。
- 协作服务：`excalidraw/excalidraw-room`，MIT。当前评估基线为 `03ff435860b508d7cd9e005cfc90f7977ae2a593`。
- 两个仓库作为 `upstream/` 下的 Git 子模块。迁移适配以 `patches/` 保存，上游文件保持原样。重新评估上游时更新子模块检查点并记录差异。
- 主要存储边界在 `excalidraw-app/collab/Collab.tsx`、`excalidraw-app/data/index.ts` 和 `excalidraw-app/data/firebase.ts`。客户端通过 Firebase 保存加密场景和图片，通过独立 JSON 服务保存分享 payload。
- AES-GCM 实现在 `packages/excalidraw/data/encryption.ts`。`ExcalidrawPlusIframeExport.tsx` 使用 RSA `crypto.subtle`。协作事件转发位于 `excalidraw-room/src/index.ts`。
- 比赛验收使用 acdev 1.2.3。项目 SDK、CI 和 README 的构建命令统一到此版本。
- 项目根使用 Bun 1.4.5 作为 Dopame 后端运行时。Excalidraw 上游 workspace 按其清单使用 pnpm 11.28.12 安装依赖并运行 Vite 所需的 package build。根目录使用 `framework: "script"` 和 `build: vite build --config vite.config.ts`，让 acdev 1.2.3 运行项目的 Vite build 并将 `dist/` 纳入应用包。Vite 配置加载上游 app 配置并把静态资源 base 指到 `/app/excalidraw/`。根构建依赖固定 `sass-embedded` 以满足上游 modern SCSS compiler。

## 迁移要求

卡片明确将画图和普通本地保存留在前端，后端负责协作房间中继、房间场景与图片文件保存、只读分享链接保存。迁移需将 `excalidraw-app` 和 `excalidraw-room` 合入一个应用后端。已知卡点是 `crypto.subtle` 缺失以及原版依赖 Firebase 和独立 JSON 后端；协作、分享和图片所用的 AES-GCM 改为纯 JavaScript 实现，存储服务自行实现。

官网的一般迁移规则还要求应用后端通过同源 API 提供服务，监听端口由运行时映射到私有 Unix socket。分享链接需要在应用内提供打开入口，按钮和状态使用可读名称及语义角色。README 要说明上游版本和许可证、改动、服务、逐项验收方法及 AI 工具。

## 验收范围

1. 两个应用窗口加入同一房间。任一窗口绘图或移动指针，另一窗口实时看到。
2. 在房间中插入本地图片，图片在另一窗口显示，并随场景保存。
3. 关闭所有窗口后重开应用，使用同一房间链接加入，画面和图片仍可恢复。
4. 生成只读分享链接。清空当前画布后，在应用的“打开链接”入口粘贴链接，原图和图片恢复，画布处于只读模式。
5. 一个窗口确认停止协作后保留当前画面并断开同步。该窗口后续的修改不再传到其他窗口。

官网列出的验收步骤要求两个窗口加入同一房间，没有明确要求使用两台机器。通用迁移指南也说明同一应用的多个窗口共用同一用户状态。此前 VM 记录覆盖同机窗口；2026-12-05 又增加并实测了可选跨机器服务模式。

上游生产版通过公开的 Socket.IO 中继和 Firebase 支持不同机器协作。迁移版保留同机多窗口本地模式，并加入可选独立网络服务模式。2026-12-05，两台稳定版 Dopame OS VM 验证了共享服务房间、图片、持久化、只读分享和停止同步。

## 结构

- `upstream/excalidraw/` 保存主应用和画布组件。
- `upstream/excalidraw-room/` 保存 Socket.IO 协作协议的上游实现。
- `patches/` 保存加密、存储边界和 Dopame 窗口适配补丁。
- `src/backend/server.js` 创建 Dopame 应用窗口的 HTTP server、挂载路由和 Socket.IO。
- `src/backend/standalone.js` 提供独立网络共享服务入口、允许来源列表和可配置监听地址。
- `src/backend/room-relay.js` 从上游 `excalidraw-room/src/index.ts` 移入房间中继逻辑，并附加到现有 HTTP server。
- `src/backend/routes.js` 和 `src/backend/storage.js` 实现同源数据接口及应用数据目录中的文件读写。
- 根目录 Vite 配置衔接上游 `excalidraw-app` 的构建配置，产物由 acdev 打入应用网页。
- `patches/0007-bundle-built-in-fonts.patch` 保留上游 Assistant 样式和字重。Vite 将内置字体打入应用包。启动页预加载使用 Vite base，画布加载使用已包含应用路径的构建后资源地址。
- `tests/` 保存加密格式、后端存储和应用流程的回归验证。

## 运行结构

应用配置为多窗口应用。Linux 本机模式下，每个窗口运行自己的 HTTP 前端，监听该窗口的应用私有套接字。前端把 HTTP 和 WebSocket upgrade 转发给应用数据目录下 Unix socket 对应的共享 Express 与 Socket.IO 服务。共享服务保存本机协作数据。Windows 预览由窗口后端直接承载 HTTP 与 Socket.IO。客户端远端模式使用配置的网络共享服务。

页面继续使用上游 Excalidraw 组件。运行时构建通过上游 app 的 Vite 配置和 workspace packages 完成。后端入口直接创建 `node:http` server，附加 Socket.IO，再调用 `server.listen(PORT)`。后端不用只有 `fetch` 导出的入口，因为该入口不能处理 Node 的 WebSocket upgrade。acdev 接管监听并将 HTTP 与 WebSocket 连接转给应用私有套接字。

将 `excalidraw-room/src/index.ts` 中约 150 行的 Socket.IO 房间中继改成可附加到现有 HTTP server 的模块。保留 `join-room`、`server-broadcast`、`server-volatile-broadcast`、`user-follow` 和用户进出房间等协议。HTTP API 与协作中继共用这个后端和监听器。

```mermaid
flowchart LR
    W1[窗口 A] -->|HTTP 与 Socket.IO| B[应用后端]
    W2[窗口 B] -->|HTTP 与 Socket.IO| B
    B -->|加密协作场景、图片和分享内容| FS[(应用数据目录)]
```

远端模式通过单独部署的共享服务连接多台机器：

```mermaid
flowchart LR
    A[Dopame VM A] -->|HTTP 与 Socket.IO| S[独立共享服务]
    B[Dopame VM B] -->|HTTP 与 Socket.IO| S
    S -->|加密数据| D[(共享数据目录)]
```

## 本地数据与并发

每个协作房间的当前场景继续使用现有 `scene.json` 格式。历史版本单独保存在同一房间目录的 `history.json`，避免升级后改写当前场景协议。内容未变的重复保存不会添加版本。每个房间最多保留 20 个历史场景，历史文件上限为 16 MiB。旧格式场景在下次保存时将内嵌历史转移到独立文件。

Excalidraw 原有的 `LocalData` 继续使用 IndexedDB 和 localStorage 保存普通本地画布。命名检查点及其图片通过 `acde:fs` 写入应用私有目录的 `canvas-checkpoints/`。用户主动记住的房间链接保存在同一私有目录的 `remembered-room.txt`。

Dopame Linux 桌面上的本机服务将协作场景、图片和只读分享写入跨窗口共享的 `storage/app-excalidraw/collaboration`。预览环境缺少该存储挂载时，后端使用 `ACDE_APP_DATA`。独立共享服务使用 `EXCALIDRAW_DATA_DIR`。服务使用版本化元数据文件和加密二进制文件保存数据。

默认本机模式通过同源接口读取服务。远端模式将下列同一批路径接到链接或构建配置提供的共享服务来源：

- `data/firebase.ts` 的房间场景读取和保存映射到 `GET /api/rooms/:roomId/scene` 与 `PUT /api/rooms/:roomId/scene`。保存携带期望修订号，冲突响应携带最新密文和修订号。
- `GET /api/rooms/:roomId/history` 返回历史修订清单，`GET /api/rooms/:roomId/history/:revision` 返回所选历史场景的密文。
- `loadFilesFromFirebase` 与 `saveFilesToFirebase` 映射到 `GET` 和 `PUT /api/rooms/:roomId/files/:fileId`。
- `data/index.ts` 的分享导入和导出映射到 `GET /api/shares/:shareId` 与 `POST /api/shares`。分享附件经 `PUT /api/shares/:shareId/files/:fileId` 上传，所有附件就绪后调用 `POST /api/shares/:shareId/publish` 发布链接。

目录按房间和分享 ID 隔离。房间元数据包含修订号和加密场景，图片文件保存客户端上传的密文。分享目录保存加密 payload 和关联图片。后端校验 ID 和请求大小，写文件时先写入同目录临时文件，再用原子重命名发布。本机房间链接为 `excalidraw://room/<roomId>#<roomKey>`。远端链接为 `excalidraw://room/<roomId>?server=<origin>#<roomKey>`。只读分享链接使用对应的 share 路径和同一个 server 参数。系统链接请求和“打开链接”输入框都可加入房间或打开分享。

Linux 上多个窗口的本机前端连接一个共享服务进程。首次请求的窗口后端会延迟启动该服务。服务所有者窗口退出后，仍打开的窗口会在下次请求时重新启动服务；最后一个窗口关闭后所有进程退出。每个房间的写入按序执行。场景保存使用修订号比较并交换：客户端读取当前修订、合并场景并提交期望修订；后端发现修订已变化时返回冲突和最新密文，客户端解密、合并后有限次数重试。这样同机并发窗口不会静默覆盖彼此的修改。

可选跨机器模式由独立 Node 服务监听网络接口。客户端从房间或分享链接的 server 参数读取服务来源，其次使用构建时配置 VITE_EXCALIDRAW_SERVER_URL，最后回落到应用当前来源。HTTP 场景、图片和分享请求与 Socket.IO 使用相同的服务来源。服务检查 CORS 来源，并通过同一个文件数据目录保存加密场景、图片与分享内容。本机模式是默认模式，不需要外部服务。链接设置里的服务器地址优先于构建配置；清空该设置会明确选择当前应用本机服务。

界面显示保存或错误状态。验收关窗恢复时，应先等待场景保存成功。停止协作时，应用先保存当前场景，再断开 Socket.IO。之后的本地编辑只作用于当前窗口。

## 加密与分享

上游 `packages/excalidraw/data/encryption.ts` 使用 Web Crypto AES-GCM。Dopame 当前运行时不支持 `crypto.subtle` 的密钥生成、导入、加密和解密。适配层使用 `@noble/ciphers` 的纯 JavaScript AES-GCM，保持 AES-128-GCM、12 字节 IV、128 位认证标签和原来的 JWK 密钥格式。随机 IV 使用 `crypto.getRandomValues`。SHA-1 文件标识继续使用运行时可用的 `crypto.subtle.digest`。

Excalidraw Plus iframe 导出包含 RSA `crypto.subtle` 校验，列为非验收功能并在迁移版隐藏或移除。移除 Firebase SDK、Sentry、PWA 插件和 Service Worker 注册。上游绘图、普通图片导入和本地协作功能保留。

分享记录只保存加密 payload 和关联图片。分享密钥只放在链接片段中，不进入 HTTP 请求。新分享链接使用应用声明的 `excalidraw` scheme，并由 `acde:window` 的系统链接请求打开。应用还提供可访问的“打开链接 / 加入房间”输入框，支持粘贴分享 URL 或房间链接。打开后将场景设为 Excalidraw 的 `viewModeEnabled`。用户能在另一个窗口创建分享、清空画布，再粘贴链接验证恢复。

客户端先创建暂存分享记录，再上传图片。服务核对全部附件均已写入后发布分享。发布成功后，界面显示可用链接。

## 比赛交付文档

README 按选手指南说明原项目链接、版本和 MIT 许可证，逐项列出迁移改动、文件存储方式、构建环境和五项核心功能的操作步骤与预期结果。README 还列出新增功能的验证方式和使用的 AI 工具。新增按钮、链接、输入框和状态均提供可访问名称与正确语义角色。

## 核心流程

### 加入协作房间

本机房间链接为 `excalidraw://room/<roomId>#<roomKey>`；远端链接增加 `server=<origin>`。应用从链接解析房间 ID、密钥和可选服务来源。`acde:open` 的 `open-room` 请求传递完整链接，窗口据此加入本机或远端房间。服务转发加密消息并保存密文场景。

### 加入本地图片

Excalidraw 在客户端压缩并加密用户选择的图片。房间服务成功保存图片密文后，场景才发布图片引用；同房间客户端从同一服务读取密文后解密并绘制。

### 关闭与重开

场景保存成功后关闭所有应用窗口。重新打开应用后提交原房间链接。应用优先使用链接中的 `server` 来源。没有该参数时，应用按配置选择构建默认服务器或本机服务。客户端从同一服务恢复场景和图片后加入房间。

### 创建并打开只读分享

客户端生成加密分享 payload 和随机密钥，并上传密文及图片。服务确认保存后才显示链接。本机链接为 `excalidraw://share/<shareId>#<key>`，远端链接还带 `server=<origin>`。打开后从对应服务读取数据，解密并以 view mode 显示。

### 停止协作

应用使用页面内可访问的确认对话框，不调用运行时不支持的 `confirm()`。输入框和对话框均使用页面内控件。确认后等待当前场景保存完成并断开当前窗口的 Socket.IO 连接。保留本地画面。其他窗口仍能协作；已停止窗口的后续修改不再发送给房间。

### 创建历史版本的协作副本

客户端使用现有房间密钥解密选中的历史场景和图片，生成新的房间 ID 及密钥，并用新密钥加密上传到新房间。数据完整保存后返回副本链接。源房间和其他成员的状态保持不变，新房间可独立编辑和协作。

## 错误处理

- 应用数据目录不可写或文件读写失败时，应用显示具体的保存或启动状态，避免把未保存内容标为已保存。
- 场景并发冲突由客户端按修订号重读并合并，超过重试上限时显示可恢复错误。
- Socket.IO 断开时保留画布并显示连接状态；重连后同步房间快照再继续广播。
- 远端服务不可达、来源不允许或请求失败时，显示可恢复错误并保留本机数据，不把远端保存误报为成功。
- 图片大小和分享内容按上游限制校验。非法 ID、损坏密文和缺失图片返回错误，不导致崩溃或白屏。
- 本机运行数据写入应用数据目录，独立共享服务数据写入 EXCALIDRAW_DATA_DIR。打开链接和确认流程使用页面内对话框，不依赖 prompt() 或 confirm()。

## 验证

### 2026-12-10 1209 镜像实测

使用已下载的 Dopame OS 1209 基础磁盘启动 VM，安装提交 `b84406a` 对应的 Linux 包。VM 管理使用 CES acdev 1.2.3-ces.11。鼠标实测开始会话、在另一窗口打开房间、查看历史和创建副本。带矩形及 PNG 的历史版本在新窗口中恢复并可独立编辑，源房间的两个窗口保持空白。[1209 安装镜像](https://dl.0x00.community/iso/dopameos-20261209-1-x86_64.iso)

提交 `b84406a` 通过 66 项 Node.js 测试和 9 项 Windows acdev E2E。两个分支的 Linux CI 均通过配置检查和构建。E2E 和 CI 使用 acdev 1.2.3。[main CI](https://github.com/0x00-Migration/app-excalidraw-EricEvans-e/actions/runs/48344402916)

### 2026-12-10 后续完整复测（main `eb88146`）

在 1209 VM 安装 GitHub Actions Linux 包（SHA-256 `7db52c14cea6019765cc349bfcefa2dca10605ba8272910f59e8f29e166a5f1d`）。检查默认和宽屏 UI、主要工具、场景文件导入导出及已有功能。Node.js 66 项回归、acdev 1.2.3 的 9 项 E2E（338 个断言）通过。

两台独立 1209 VM 连接同一共享服务。两端 Socket.IO 返回 101，读取场景和图片成功。应用菜单新增矩形、Dopa 总管按控件名称新增矩形后，两端静态画布的像素指纹均一致。总管选用 SiliconFlow 的 `deepseek-ai/DeepSeek-V4.1-Flash`。在本地画布中，总管直接调用 `create_readonly_share` 和 `open_readonly_share` 成功，后者返回 5 个元素、1 张图片和 `readOnly: true`；`join_room` 也成功。`stop_collaboration` 触发破坏性操作确认，但本轮调用超时且确认不再待处理，批准后的跨机隔离仍未在该镜像中验证。UI 检查发现窄窗欢迎说明重叠、局部中英文混用和矮窗 Mermaid 弹窗需要滚动。详细记录和截图保存在比赛工作区，未纳入仓库。

### 早期镜像与跨机器验证

2026-12-05 的跨机器验证使用 Dopame OS 镜像 `https://dl.0x00.community/iso/dopameos-20261203T125313Z-x86_64.iso`（SHA-256 `7273e08ad61ba97a13ecc64207938811a5db72be73e026a2fe38c249ac119fdd`）和 acdev 1.2.3。

提交 `04b4196` 的 GitHub Actions 在 `main` 和 `codex/excalidraw-migration` 均通过 56 项 Node 测试、固定上游准备、`acdev check` 和 Linux 构建。无界面 acdev 验证 Assistant 和 Excalifont 字体已加载，四个启动预加载地址均同源且返回 HTTP 200。Windows 预览构建仍报告部分代码分块超过 500 KB。[Linux 构建与产物](https://github.com/0x00-Migration/app-excalidraw-EricEvans-e/actions/runs/47625740193)

下载的 Linux ZIP 与 Actions 记录的 SHA-256 一致。已确认字体文件及发布包的 Firebase/PWA 清理。WSL 使用 ZIP 中的后端、acdev 监听预加载和两个不同的 Unix socket，验证 Socket.IO 场景与指针广播、图片存取、成员退出以及进程退出后重新加载场景、图片和分享密文。

2026-12-05，两台稳定版 Dopame OS VM 连接 WSL 宿主机上的同一个共享服务，验证了远端 Socket.IO、场景与图片读取、跨端场景更新、指针事件广播、只读分享与 7 个图片元素恢复、关闭两边全部应用窗口后重开房间恢复，以及停止一端后其修改不再传播。图形和指针事件由 Excalidraw 页面 API 触发。用户在后续 1205 镜像的单机双窗口环境中，用真实鼠标和键盘验完五项核心功能。

HTTP API 和 Socket.IO 有集成测试。跨机器实测时，两台 VM 的请求均指向共享服务的 `10.0.2.2:19001` 地址。

## 已确认的运行时依据

- acdev 1.2.3 支持 Bun 通过 Node HTTP API 监听；构建预加载接管 HTTP、Socket.IO WebSocket upgrade 和私有 Unix socket。本机窗口通过同源路径访问应用后端，远端客户端连接配置的共享服务。
- Linux 本机模式中，各窗口 HTTP 前端通过共享 Unix socket 访问本机协作服务。可选远端模式让多台机器连接 standalone 服务和同一持久化目录。
- 应用的 `multiple` 配置支持多个窗口。`acde:open` 可传递 `open-room` 请求。`schemes` 与 `acde:window` 请求事件可处理自定义分享链接。
- 上游 `viewModeEnabled` 支持只读画布。主应用还使用 `crypto.subtle` 做 Excalidraw Plus RSA 校验，该功能不属于验收范围。

## 风险与验证重点

- Dopame 应用后端使用私有 Unix socket；跨机器客户端连接 standalone 服务的网络监听。
- 旧版包在稳定版 VM 中出现 Excalifont CDN HTTP 403。内置字体已改用包内路径。1209 VM 的中文菜单和对话框显示可读，未对全应用字体排版作系统检查。
- 共享服务默认绑定回环地址。跨机器部署需设置可达网络监听地址、允许来源和共享数据目录。
