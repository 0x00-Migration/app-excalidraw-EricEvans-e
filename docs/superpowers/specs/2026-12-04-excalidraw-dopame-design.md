# Excalidraw for Dopame OS 设计

## 目标

在 Dopame OS 中迁移 Excalidraw，并完成 Star Hunter 清单里的五项验收。应用保留 Excalidraw 的画布和主要编辑界面，增加本机协作、加密数据持久化及应用内分享链接入口。上游原版支持跨机器协作，当前迁移版尚未保留该能力。

## 上游基线

- Excalidraw 主仓库：`excalidraw/excalidraw`，MIT。当前评估基线为 `6515c7d22aae3a65a3d2906e35896a0e7ad61672`，包含 `excalidraw-app` 和 workspace packages。官网卡片标记 A 档 30 分，项目总分为 7 分，数据层计 0 分。
- 协作服务：`excalidraw/excalidraw-room`，MIT。当前评估基线为 `03ff435860b508d7cd9e005cfc90f7977ae2a593`。
- 两个仓库作为 `upstream/` 下的 Git 子模块。迁移适配以 `patches/` 保存，上游文件保持原样。重新评估上游时更新子模块检查点并记录差异。
- 主要存储边界在 `excalidraw-app/collab/Collab.tsx`、`excalidraw-app/data/index.ts` 和 `excalidraw-app/data/firebase.ts`。客户端通过 Firebase 保存加密场景和图片，通过独立 JSON 服务保存分享 payload。
- AES-GCM 实现在 `packages/excalidraw/data/encryption.ts`。`ExcalidrawPlusIframeExport.tsx` 使用 RSA `crypto.subtle`。协作事件转发位于 `excalidraw-room/src/index.ts`。
- 比赛验收使用 acdev 1.2.3。项目 SDK、CI 和 README 的构建命令统一到此版本。
- 项目根使用 Bun 1.4.5 作为 Dopame 后端运行时。Excalidraw 上游 workspace 按其清单使用 pnpm 11.28.12 安装依赖并运行 Vite 所需的 package build。根目录使用 `framework: "script"` 和 `build: vite build --config vite.config.ts`，让 acdev 1.2.3 运行项目的 Vite build 并将 `dist/` 纳入应用包。Vite 配置加载上游 app 配置并把静态资源 base 指到 `/app/excalidraw/`。根构建依赖固定 `sass-embedded` 以满足上游 modern SCSS compiler。

## 官网项目要求与评分

官网项目卡片标为 A 档 30 分、136,656 颗星。项目评分为 7 分：后端形态 1、数据层 0、外部程序 0、进程与实时 1、页面 2、界面 0、功能改造 1、规模 2。

卡片明确将画图和普通本地保存留在前端，后端负责协作房间中继、房间场景与图片文件保存、只读分享链接保存。迁移需将 `excalidraw-app` 和 `excalidraw-room` 合入一个应用后端。已知卡点是 `crypto.subtle` 缺失以及原版依赖 Firebase 和独立 JSON 后端；协作、分享和图片所用的 AES-GCM 改为纯 JavaScript 实现，存储服务自行实现。

官网的一般迁移规则还要求应用后端通过同源 API 提供服务，监听端口由运行时映射到私有 Unix socket。分享链接需要在应用内提供打开入口，按钮和状态使用可读名称及语义角色。README 要说明上游版本和许可证、改动、服务、逐项验收方法及 AI 工具。

## 验收范围

1. 两个应用窗口加入同一房间。任一窗口绘图或移动指针，另一窗口实时看到。
2. 在房间中插入本地图片，图片在另一窗口显示，并随场景保存。
3. 关闭所有窗口后重开应用，使用同一房间链接加入，画面和图片仍可恢复。
4. 生成只读分享链接。清空当前画布后，在应用的“打开链接”入口粘贴链接，原图和图片恢复，画布处于只读模式。
5. 一个窗口确认停止协作后保留当前画面并断开同步。该窗口后续的修改不再传到其他窗口。

官网列出的验收步骤要求两个窗口加入同一房间，没有明确要求使用两台机器。通用迁移指南也说明同一应用的多个窗口共用同一用户状态。当前迁移实现和记录的 VM 测试覆盖同一台 Dopame OS 上的窗口。

上游生产版通过公开的 Socket.IO 中继和 Firebase 支持不同机器协作。迁移版把这些连接改为同源 API、本机 Unix socket 和本地文件存储，因此尚不支持跨机器。2026-12-05，用户要求优先尝试跨机器协作，无法实现时至少保留跨窗口协作。跨机器实现计划保存在 docs/superpowers/plans/2026-12-05-excalidraw-shared-collaboration.md。实现完成前不声称支持跨机器。

## 结构

- `upstream/excalidraw/` 保存主应用和画布组件。
- `upstream/excalidraw-room/` 保存 Socket.IO 协作协议的上游实现。
- `patches/` 保存加密、存储边界和 Dopame 窗口适配补丁。
- `src/backend/server.js` 创建 HTTP server、挂载路由和 Socket.IO。
- `src/backend/room-relay.js` 从上游 `excalidraw-room/src/index.ts` 移入房间中继逻辑，并附加到现有 HTTP server。
- `src/backend/routes.js` 和 `src/backend/storage.js` 实现同源数据接口及应用数据目录中的文件读写。
- 根目录 Vite 配置衔接上游 `excalidraw-app` 的构建配置，产物由 acdev 打入应用网页。
- `tests/` 保存加密格式、后端存储和应用流程的回归验证。

## 运行结构

应用配置为多窗口应用。Linux 上每个窗口运行自己的 HTTP 前端，监听该窗口的应用私有套接字。前端把 HTTP 和 WebSocket upgrade 转发给应用数据目录下 Unix socket 对应的共享 Express 与 Socket.IO 服务。共享服务保存本机协作数据。Windows 预览由窗口后端直接承载 HTTP 与 Socket.IO。浏览器页面通过同源请求访问当前机器的服务，不直接访问 Firebase、JSON 服务或公网协作服务器。

页面继续使用上游 Excalidraw 组件。运行时构建通过上游 app 的 Vite 配置和 workspace packages 完成。后端入口直接创建 `node:http` server，附加 Socket.IO，再调用 `server.listen(PORT)`。后端不用只有 `fetch` 导出的入口，因为该入口不能处理 Node 的 WebSocket upgrade。acdev 接管监听并将 HTTP 与 WebSocket 连接转给应用私有套接字。

将 `excalidraw-room/src/index.ts` 中约 150 行的 Socket.IO 房间中继改成可附加到现有 HTTP server 的模块。保留 `join-room`、`server-broadcast`、`server-volatile-broadcast`、`user-follow` 和用户进出房间等协议。HTTP API 与协作中继共用这个后端和监听器。

```mermaid
flowchart LR
    W1[窗口 A] -->|HTTP 与 Socket.IO| B[应用后端]
    W2[窗口 B] -->|HTTP 与 Socket.IO| B
    B -->|加密协作场景、图片和分享内容| FS[(应用数据目录)]
```

## 本地数据与并发

Excalidraw 原有的 `LocalData` 继续在前端使用 IndexedDB 和 localStorage 保存普通本地画布。后端只持久化协作房间快照、协作图片和只读分享数据，全部写入 `ACDE_APP_DATA`。数据文件使用版本化 JSON 元数据与加密二进制文件，不引入数据库或外部存储服务。

适配层按上游读写点提供同源接口：

- `data/firebase.ts` 的房间场景读取和保存映射到 `GET /api/rooms/:roomId/scene` 与 `PUT /api/rooms/:roomId/scene`。保存携带期望修订号，冲突响应携带最新密文和修订号。
- `loadFilesFromFirebase` 与 `saveFilesToFirebase` 映射到 `GET` 和 `PUT /api/rooms/:roomId/files/:fileId`。
- `data/index.ts` 的分享导入和导出映射到 `GET /api/shares/:shareId` 与 `POST /api/shares`。分享附件经 `PUT /api/shares/:shareId/files/:fileId` 上传，所有附件就绪后调用 `POST /api/shares/:shareId/publish` 发布链接。
目录按房间和分享 ID 隔离。房间元数据包含修订号和加密场景，图片文件保存客户端上传的密文。分享目录保存加密 payload 和关联图片。后端校验 ID 和请求大小，写文件时先写入同目录临时文件，再用原子重命名发布。房间场景链接采用 `excalidraw://room/<roomId>#<roomKey>`，系统链接请求和“打开链接”输入框都可加入该房间。

Linux 上多个窗口的本机前端连接一个共享服务进程。首次请求的窗口后端会延迟启动该服务。服务所有者窗口退出后，仍打开的窗口会在下次请求时重新启动服务；最后一个窗口关闭后所有进程退出。每个房间的写入按序执行。场景保存使用修订号比较并交换：客户端读取当前修订、合并场景并提交期望修订；后端发现修订已变化时返回冲突和最新密文，客户端解密、合并后有限次数重试。这样同机并发窗口不会静默覆盖彼此的修改。

跨机器模式使用可选的独立共享服务。客户端优先从链接的 server 参数读取服务源，其次读取构建配置，均未设置时继续访问当前应用后端。Socket.IO 中继、房间场景和图片 API、只读分享 API 共用同一服务与持久化目录。远端服务通过独立 Node 入口监听网络地址，并限制允许的页面来源；Dopame 包内后端仍通过私有 Unix socket 运行。本机模式是默认模式，不需要外部服务。两台 Dopame VM 共用宿主机服务作为跨机器验收环境。

所有持久化操作在 UI 中有明确完成或错误状态。关闭窗口前等待待保存操作结束。停止协作时先完成当前场景保存，再断开 Socket.IO；后续本地编辑只作用于当前窗口。


## 加密与分享

上游 `packages/excalidraw/data/encryption.ts` 使用 Web Crypto AES-GCM。Dopame 当前运行时不支持 `crypto.subtle` 的密钥生成、导入、加密和解密。适配层使用 `@noble/ciphers` 的纯 JavaScript AES-GCM，保持 AES-128-GCM、12 字节 IV、128 位认证标签和原来的 JWK 密钥格式。随机 IV 使用 `crypto.getRandomValues`。SHA-1 文件标识继续使用运行时可用的 `crypto.subtle.digest`。

Excalidraw Plus iframe 导出包含 RSA `crypto.subtle` 校验，列为非验收功能并在迁移版隐藏或移除。移除 Firebase SDK、Sentry、PWA 插件和 Service Worker 注册。上游绘图、普通图片导入和本地协作功能保留。

分享记录只保存加密 payload 和关联图片。分享密钥只放在链接片段中，不进入 HTTP 请求。新分享链接使用应用声明的 `excalidraw` scheme，并由 `acde:window` 的系统链接请求打开。应用还提供可访问的“打开链接 / 加入房间”输入框，支持粘贴分享 URL 或房间链接。打开后将场景设为 Excalidraw 的 `viewModeEnabled`。用户能在另一个窗口创建分享、清空画布，再粘贴链接验证恢复。

分享图片先持久化，再创建分享记录。全部数据提交成功后才向界面显示链接。失败时显示错误，不产生可用的半成品链接。

## 比赛交付文档

README 按选手指南说明原项目链接、版本和 MIT 许可证，逐项列出迁移改动、文件存储方式、构建环境和五项核心功能的操作步骤与预期结果。README 还列出新增功能的验证方式和使用的 AI 工具。新增按钮、链接、输入框和状态均提供可访问名称与正确语义角色。

## 核心流程

### 加入协作房间

房间链接为 `excalidraw://room/<roomId>#<roomKey>`。应用从链接中解析房间 ID 和密钥。窗口通过 `acde:open` 的 `open-room` 请求创建或聚焦第二个应用窗口，并将房间 ID 交给目标窗口。每个窗口连接同一个后端房间。后端只转发加密消息，场景快照和文件通过本地 HTTP API 保存。

### 加入本地图片

Excalidraw 读取用户选择的图片，在客户端按上游格式压缩和加密。图片密文成功写入房间文件后，场景才发布对该图片的引用。加入同一房间的其他窗口取得密文后在客户端解密并绘制图片。

### 关闭与重开

场景保存成功后，关闭应用的全部窗口。应用重新打开后通过“打开链接”入口提交同一个房间链接。后端返回最近保存的加密场景和图片，客户端恢复后继续加入 Socket.IO 房间。

### 创建并打开只读分享

客户端生成加密分享 payload 和随机分享密钥，上传密文及图片，待后端确认持久化后显示 `excalidraw://share/<shareId>#<key>`。分享链接请求或粘贴入口加载数据，客户端解密并以 view mode 显示。分享接收者不能修改场景。

### 停止协作

应用使用页面内可访问的确认对话框，不调用运行时不支持的 `confirm()`。输入框和对话框均使用页面内控件。确认后等待当前场景保存完成并断开当前窗口的 Socket.IO 连接。保留本地画面。其他窗口仍能协作；已停止窗口的后续修改不再发送给房间。

## 错误处理

- 应用数据目录不可写或文件读写失败时，应用显示具体的保存或启动状态，避免把未保存内容标为已保存。
- 场景并发冲突由客户端按修订号重读并合并，超过重试上限时显示可恢复错误。
- Socket.IO 断开时保留当前画布，并显示连接状态；重连后先同步房间快照，再继续广播。
- 图片大小和分享内容按上游限制校验。非法 ID、损坏密文和缺失图片均返回错误状态，不崩溃或白屏。
- 所有运行时数据写入都位于应用数据目录，不写入安装目录。打开链接与确认流程使用页面内对话框，不依赖 `prompt()` 或 `confirm()`。

## 验证

验收环境使用 Dopame OS 稳定镜像 `https://dl.0x00.community/iso/dopameos-20261203T125313Z-x86_64.iso`（SHA-256 `7273e08ad61ba97a13ecc64207938811a5db72be73e026a2fe38c249ac119fdd`）和 acdev 1.2.3。本地和 CI 使用 acdev 1.2.3 运行 `acdev check`、`acdev build`。单窗口自动化覆盖启动、绘图、图片加载、密文存储、分享链接解析和只读模式。后端验证覆盖持久化重启、文件缺失、并发保存冲突和原子文件写入恢复。

现有证据分布在不同环境。Windows E2E 覆盖只读分享、图片恢复和停止协作确认；稳定版 Dopame OS VM 覆盖双窗口实时同步、图片传输、停止协作，以及关闭全部窗口后重开房间恢复。尚无两台独立机器共用服务的验证。自动化选择可访问名称与语义角色，不用屏幕坐标。

## 已确认的运行时依据

- acdev 1.2.3 支持 Bun 后端通过 Node HTTP API 监听；构建预加载会接管 HTTP、Socket.IO 所需 WebSocket 和私有 Unix socket。窗口通过同源路径或 `localhost` 访问应用后端。
- 当前 Linux 实现为各窗口提供独立 HTTP 前端，并通过共享 Unix socket 访问一个本机协作服务。首次发起请求的窗口后端持有服务进程；该窗口关闭后，其他窗口会在下次请求时重新启动服务。最后一个窗口关闭后所有进程退出，数据保存在共用的应用存储目录。
- 应用的 `multiple` 配置支持多个窗口。`acde:open` 可传递 `open-room` 请求。`schemes` 与 `acde:window` 请求事件可处理自定义分享链接。
- 上游 `viewModeEnabled` 支持只读画布。主应用还使用 `crypto.subtle` 做 Excalidraw Plus RSA 校验，该功能不属于验收范围。

## 风险与验证重点

- 协作服务仓库最后一次提交早于当前 Excalidraw 主仓库。实现时以当前客户端实际事件为准，并在启动两个窗口的测试中确认事件名、payload 和连接生命周期兼容。
- `http.createServer`、Socket.IO WebSocket 升级与 acdev 私有套接字组合必须在 acdev 单窗口运行和 Dopame 桌面 VM 中验证。
- 上游 Excalidraw 使用 Canvas 2D。迁移需对常用绘图、文字、图片缩放与拖动进行桌面实测，并排查 acdev 页面错误日志。
- 当前分享链接指向本机安装的数据，不提供互联网访问或跨设备存储。后续只有在不同机器连接同一个网络服务并通过完整功能验收后，才能声称支持跨机器。
