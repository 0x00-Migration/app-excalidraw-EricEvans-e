# Excalidraw for Dopame OS

Excalidraw 是一款用于画图、草绘和记录的白板应用。这个版本在 Dopame OS 中运行，并通过随包后端支持本机协作和只读分享。

## 原项目

- Excalidraw 固定在提交 `6515c7d22aae3a65a3d2906e35896a0e7ad61672`。[原项目](https://github.com/excalidraw/excalidraw)
- 协作中继固定在提交 `03ff435860b508d7cd9e005cfc90f7977ae2a593`。[excalidraw-room](https://github.com/excalidraw/excalidraw-room)
- 两个上游项目均使用 MIT 许可证。[LICENSE](LICENSE)

## 改了什么

- `patches/0001-noble-aes-gcm.patch` 将浏览器 Web Crypto AES-GCM 调用接到 `@noble/ciphers`，保留 Excalidraw 原有的 JWK 链接密钥格式。
- `patches/0002-local-storage-api.patch` 将房间场景、图片和只读分享改为访问应用后端的同源接口，替代 Firebase 和外部分享后端。
- `patches/0003-remove-pwa-and-cloud-export.patch` 停用 PWA 和 Excalidraw+ 云端导出接入。
- `patches/0004-dopame-window-flows.patch` 接入本地 Socket.IO 中继，支持应用窗口打开链接及停止协作前的页面确认。
- `patches/0005-original-layout-link-entry.patch` 把链接入口放在 Excalidraw 原版汉堡菜单中，并使用原版菜单项打开链接对话框，保留原工具栏布局。

准备构建时，脚本将补丁应用到固定提交的源码副本。

## 服务

- 随包后端使用 Express 4.21.2 和 Socket.IO 4.7.2，通过 Dopame 同源路由接收 HTTP 和 WebSocket 请求。
- 每个窗口的 HTTP 前端监听自身的 `$ACDE_APP_SOCKETS/9001.sock`。Linux 窗口通过共享的 `service/excalidraw.sock` 转发 HTTP 和 Socket.IO 请求，并把协作数据保存到同一用户的 `$XDG_DATA_HOME/acde/storage/app-excalidraw/collaboration`。这让同一台 Dopame OS 上隔离运行的窗口共用协作服务和数据。浏览器端先使用 AES-GCM 加密，服务只保存密文。加密密钥保留在链接片段中。
- 普通本地画布沿用 Excalidraw 的本地存储。
- 无需 Firebase 或外部协作服务。

当前版本支持同一台 Dopame OS 上的多个窗口加入同一房间。不同机器各自使用本机服务和存储，不能共享房间。上游原版使用公开 Socket.IO 中继和 Firebase 保存加密场景及图片，因此支持网络可达的跨机器协作。迁移版尚未恢复这一能力。

## 核心功能怎么验

使用 acdev 1.2.3、Node.js 24 和 Bun 1.4.5，克隆时带上 Git 子模块。

```sh
git clone --recurse-submodules https://github.com/0x00-Migration/app-excalidraw-EricEvans-e.git
cd app-excalidraw-EricEvans-e
acdev sdk update
bun install --frozen-lockfile
bun run prepare:upstream
acdev check --platform linux
acdev build
```

在 Dopame OS 中安装 `.acde/` 构建包并打开 Excalidraw，用桌面窗口进行以下验收。

1. 点击右上角“分享”，开始实时协作。在汉堡菜单打开“打开链接 / 加入房间”，选择“在另一窗口打开房间”。在一个窗口绘图并移动指针，另一窗口应实时看到画面和协作者指针。
2. 把本地图片插入协作画布。另一窗口应加载该图片。
3. 复制协作链接，关闭两个窗口。重开 Excalidraw，在汉堡菜单打开“打开链接 / 加入房间”并粘贴同一房间链接。房间场景应恢复，图片文件请求应成功。
4. 在本地画布绘图并插入图片，点击“分享”并导出只读链接。清空画布后，从汉堡菜单打开刚复制的链接。原图和图片应恢复，绘图工具不再显示。通过同一个入口可返回本地画布。
5. 两个窗口在同一房间时，在其中一个窗口点击“结束会话”，再点击确认。该窗口应保留当前场景，另一个窗口继续保持在房间中。前一窗口之后的绘图不再同步给仍处于房间的窗口。

自动化回归测试可在开发运行时运行。

```sh
node --test "tests/*.test.mjs"
acdev test tests/excalidraw.e2e.ts
```

在配有赛事稳定版 Dopame VM 的 Linux 环境运行两窗口验收：

启动稳定版 Dopame OS 并安装构建包后，按上面的第 1、2、3 和 5 步打开窗口、绘图、插入图片、关闭窗口并重新加入房间。重开后，应看到原场景，图片文件 API 返回成功。

这项 VM 验收是在同一台 VM 中打开两个应用窗口。它验证了窗口间协作和本机持久化，不代表两台机器可以共享房间。

## 新功能

- “打开链接 / 加入房间”位于 Excalidraw 汉堡菜单中，可打开 `excalidraw://room/…` 房间链接和 `excalidraw://share/…` 只读分享链接。
- 活跃协作房间可以在另一个 Excalidraw 窗口打开。

## 总管

链接对话框提供可通过语义树定位的菜单项、输入标签和操作按钮。应用 actions 暂未声明。

## AI 工具

- OpenAI Codex 用于迁移实现、测试和文档整理。
