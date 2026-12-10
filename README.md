# Excalidraw for Dopame OS

Excalidraw 是一款用于画图、草绘和记录的白板应用。这个版本在 Dopame OS 中运行，默认使用本机协作和只读分享服务，并可选连接独立共享服务以跨机器协作。

## 原项目

- Excalidraw 固定在提交 `6515c7d22aae3a65a3d2906e35896a0e7ad61672`。[原项目](https://github.com/excalidraw/excalidraw)
- 协作中继固定在提交 `03ff435860b508d7cd9e005cfc90f7977ae2a593`。[excalidraw-room](https://github.com/excalidraw/excalidraw-room)
- 两个上游项目均使用 MIT 许可证。[LICENSE](LICENSE)

## 改了什么

- `patches/0001-noble-aes-gcm.patch` 将浏览器 Web Crypto AES-GCM 调用接到 `@noble/ciphers`，保留 Excalidraw 原有的 JWK 链接密钥格式。
- `patches/0002-local-storage-api.patch` 将房间场景、图片和只读分享改为访问自有 HTTP API，替代 Firebase 和外部分享后端。
- `patches/0003-remove-pwa-and-cloud-export.patch` 移除 PWA 注册和旧版 Service Worker 文件，并停用 Excalidraw+ 云端导出接入。
- `patches/0004-dopame-window-flows.patch` 接入本地 Socket.IO 中继，支持应用窗口打开链接及停止协作前的页面确认。
- `patches/0005-original-layout-link-entry.patch` 把链接入口放在 Excalidraw 原版汉堡菜单中，并使用原版菜单项打开链接对话框，保留原工具栏布局。
- `patches/0006-network-collaboration.patch` 让 Socket.IO、协作场景、图片和只读分享使用同一个服务地址。房间和分享链接会携带远端服务来源。
- `patches/0007-bundle-built-in-fonts.patch` 从应用包加载上游内置字体，避免默认字体预加载依赖 CDN。
- `patches/0008-select-collaboration-fields.patch` 支持单击选中房间链接及双击全选协作姓名。
- `patches/0009-expose-collaboration-actions.patch` 将现有的协作与只读分享流程接到 Dopame 总管 Actions。
- `patches/0010-accessible-main-menu.patch` 为汉堡菜单按钮添加本地化的可访问名称，方便总管按控件名称打开链接入口。
- `patches/0011-semantic-canvas-actions.patch` 在主菜单加入“插入矩形”和“插入本地图片”语义控件，提供单击创建矩形和打开图片浏览器的入口。
- `patches/0012-expose-image-insertion-api.patch` 将 Excalidraw 的 `insertImages` 接到应用接口，复用上游图片校验、缩放和场景保存流程。
- `patches/0013-accessible-image-browser.patch` 在应用内列出 Pictures 目录和子文件夹中的图片，通过 `acde:fs` 读取并插入所选文件。
- `patches/0014-local-canvas-checkpoints.patch` 为本地画布接入命名检查点。
- `patches/0015-collaboration-room-history.patch` 接入协作房间的加密历史与独立副本。
- `patches/0016-dopame-modal-hit-testing.patch` 修正 1209 镜像中弹窗遮罩拦截按钮点击的问题。

准备构建时，脚本将补丁应用到固定提交的源码副本。[应用架构](docs/superpowers/specs/2026-12-04-excalidraw-dopame-design.md)

## 服务

- 随包后端使用 Express 4.21.2 和 Socket.IO 4.7.2，通过 Dopame 同源路由接收 HTTP 和 WebSocket 请求。
- 每个窗口的 HTTP 前端监听自身的 `$ACDE_APP_SOCKETS/9001.sock`。Linux 窗口通过共享的 `service/excalidraw.sock` 转发 HTTP 和 Socket.IO 请求，并把协作数据保存到同一用户的 `$XDG_DATA_HOME/acde/storage/app-excalidraw/collaboration`。这让同一台 Dopame OS 上隔离运行的窗口共用协作服务和数据。浏览器端先使用 AES-GCM 加密，服务只保存密文。加密密钥保留在链接片段中。
- 可选的独立 Node.js 共享服务复用同一套 Express API、文件存储和 Socket.IO 中继。共享服务设置允许来源列表，默认监听 `127.0.0.1:9001`；使用其他机器连接时，按网络环境设置监听地址和防火墙，并把允许来源设为 `http://acde.local`。服务数据目录与 Dopame 包内数据目录相互独立。
- 普通本地画布沿用 Excalidraw 的本地存储。

留空共享服务设置时使用本机服务。需要跨机器时，在 Excalidraw 汉堡菜单打开“打开链接 / 加入房间”，填写服务来源并点击“使用此服务器”。之后创建的房间和分享链接会携带该来源。打开来自他人的远端房间或只读分享链接时，应用也会自动连接链接中的服务。地址优先级为链接中的 `server`、构建时的 `VITE_EXCALIDRAW_SERVER_URL`、本机应用来源。构建前设置 VITE_EXCALIDRAW_SERVER_URL 可指定应用包的默认服务。输入框留空并点击“使用此服务器”会清除构建时的远端默认值，切回本机服务。

## 运行跨机器共享服务

在网络可达的 Linux 主机上，用 acdev 1.2.3 准备 SDK、用 Bun 1.4.5 安装依赖，再用 Node.js 24 启动共享服务。

```sh
acdev sdk update
bun install --frozen-lockfile
export EXCALIDRAW_DATA_DIR=/var/lib/excalidraw-collaboration
export EXCALIDRAW_HOST=0.0.0.0
export EXCALIDRAW_PORT=9001
export EXCALIDRAW_ORIGINS=http://acde.local
node src/backend/standalone.js
```

共享服务默认只绑定回环地址 `127.0.0.1`。跨机器测试时将其改为该网络可达主机的接口地址或 `0.0.0.0`，并让 VM 能访问该端口。多个页面来源用逗号分隔。服务限制浏览器来源，但不提供用户认证，适用于受信任网络。公网部署还需通过支持 WebSocket upgrade 的 HTTPS 反向代理和访问控制保护服务。服务只保存 AES-GCM 密文，链接密钥保留在 URL 片段中。

可通过 `bun run collab:server` 启动；该命令使用相同的环境变量。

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
2. 在主菜单点击“插入本地图片”，从 Pictures 文件夹或子文件夹选择图片插入协作画布。另一窗口应加载该图片。
3. 复制协作链接，或在“打开链接 / 加入房间”中选择“记住此房间”，然后关闭全部窗口。重开 Excalidraw，从同一对话框粘贴原链接或点击“重新加入上次房间”。房间场景和图片应恢复。房间链接单击可全选，协作姓名双击可全选后替换。
4. 在本地画布绘图并插入图片，点击“分享”并导出只读链接。清空画布后，从汉堡菜单打开刚复制的链接。原图和图片应恢复，绘图工具不再显示。通过同一个入口可返回本地画布。
5. 两个窗口在同一房间时，在其中一个窗口点击“结束会话”，再点击确认。该窗口应保留当前场景，另一个窗口继续保持在房间中。前一窗口之后的绘图不再同步给仍处于房间的窗口。

自动化回归测试可在开发运行时运行。

```sh
node --test "tests/*.test.mjs"
acdev test tests/excalidraw.e2e.ts --workers 1
```

### 已有验证证据

2026-12-10 在 Dopame OS 1209 镜像的 VM 中，用鼠标验证了开始会话、在另一窗口打开房间，以及从历史创建房间副本。副本恢复矩形和 PNG，编辑副本后源房间仍为空白。[1209 安装镜像](https://dl.0x00.community/iso/dopameos-20261209-1-x86_64.iso)

同次测试修复了弹窗遮罩拦截「开始会话」的问题。提交 `b84406a` 的 66 项 Node.js 测试、9 项 acdev E2E 和两分支 Linux CI 均通过。acdev E2E 和比赛构建使用 1.2.3。[main CI](https://github.com/0x00-Migration/app-excalidraw-EricEvans-e/actions/runs/48344402916) · [迁移分支 CI](https://github.com/0x00-Migration/app-excalidraw-EricEvans-e/actions/runs/48344402845)

2026-12-10 随后的完整复测使用 Dopame OS 1209 和 GitHub `main` 提交 `eb881463b9073b95c25c1900f5cf2eabf96d6657` 的 Linux CI 包，ZIP SHA-256 为 `7db52c14cea6019765cc349bfcefa2dca10605ba8272910f59e8f29e166a5f1d`。复测检查了默认 800×600 与宽屏布局、核心功能、工具栏、导入导出和视觉表现。66 项 Node.js 回归及 9 项 acdev 1.2.3 E2E（338 个断言）通过。[main 构建与安装包](https://github.com/0x00-Migration/app-excalidraw-EricEvans-e/actions/runs/48353119456)。

该包还在两台独立的 1209 VM 上连接同一共享服务。两端 Socket.IO 握手均为 `101`，场景与图片请求成功。一个窗口通过应用菜单插入矩形后，两台静态画布的可见像素校验一致。随后 Dopa 总管用 SiliconFlow 的 `deepseek-ai/DeepSeek-V4.1-Flash` 按控件名称在主端插入矩形，对端也显示相同画面。这个复测直接覆盖了总管跨 VM 操作及实时同步。

本轮总管 Actions 中，`join_room`、`create_readonly_share` 和 `open_readonly_share` 实测成功。`stop_collaboration` 触发了标为 `destructive` 的 Dopame 系统确认，但总管调用在确认完成前超时，未取得批准结果，也未完成本轮的批准后编辑隔离复测。该确认目前已不在待处理列表。总管相关加分仍由赛事分别评审，本地结果不代表官方认定。

视觉复测记录了 650×510 小窗欢迎说明与 Logo 重叠、部分新增菜单和协作界面的中英文混用，以及 Mermaid 对话框在矮窗口需要滚动的问题。完整项目外报告列出通过、未确认和未覆盖项。

2026-12-05 使用赛事稳定版 Dopame OS 和 acdev 1.2.3 在两台独立 VM 完成跨机器流程验证。两端的 Socket.IO、场景、图片和分享请求到达 WSL 宿主机的同一个共享服务。第二台 VM 通过房间链接加入并读取加密场景和图片。一个客户端更新图形后，另一客户端收到该元素且服务端修订号增加。指针事件进入另一端的协作者状态。只读分享恢复了 7 个图片元素并处于只读模式。关闭两台 VM 的全部 Excalidraw 窗口后重开，场景和图片均恢复。停止一端协作后，该端修改没有传到另一端，服务端修订号保持不变。

两台 VM 的画布和指针事件由 Excalidraw 页面 API 触发。

Node.js 回归测试覆盖 AES-GCM 格式、房间与分享存储、并发修订、Socket.IO 广播和内置字体路径。acdev E2E 覆盖语义菜单插入矩形、本地图片浏览与协作上传、只读分享和停止协作确认。GitHub Actions 在推送时检查 Linux 配置、构建并上传应用包。

### 人工验收记录

用户确认在 1205 镜像的 Dopame 桌面使用真实鼠标和键盘通过以下五项功能。

1. 两个窗口加入同一房间，用鼠标拖出图形并移动指针，确认另一窗口实时显示。
2. 通过应用的图片插入流程选择本地图片，确认另一窗口显示图片。
3. 关闭所有 Excalidraw 窗口后重开应用，用同一房间链接加入，确认图形和图片恢复。
4. 生成只读分享链接，清空当前画布，再从“打开链接 / 加入房间”入口打开链接，确认原图和图片恢复且不能编辑。
5. 在一个窗口停止协作并确认，确认该窗口保留画面，另一窗口看不到该窗口之后的修改。

## 新功能

### 记住并重新加入上次房间

固定的上游版本通过房间链接加入协作。Dopame 版新增一条本机房间记录。重新打开应用后可以直接回到上次主动保存的房间，省去再次查找房间链接。

1. 开始实时协作，在画布上添加一个图形和一张测试图片。在“菜单 → 打开链接 / 加入房间”里点击“记住此房间”，确认出现“已记住此房间”。
2. 关闭所有 Excalidraw 窗口后重新打开应用。进入同一个对话框并点击“重新加入上次房间”，确认回到原房间，图形和图片都恢复。此步骤不需要剪贴板。
3. 再次打开对话框并点击“忘记上次房间”。选择“保留房间记录”可取消。选择“确认忘记”会移除应用私有目录中保存的房间链接及密钥，当前连接、画布和服务器上的房间都会保留。

2026-12-07 已在 12 月 5 日版 Dopame OS 用总管实测关窗重开后恢复原房间、图形和两张图片。自动化回归名为 `remembers and rejoins a room through the menu after reload`。

### 本地画布检查点

上游会自动保存当前本地画布，也支持导入和导出文件。Dopame 版新增应用内的命名检查点，可以保留同一画布的多个阶段。每条检查点连同内嵌图片保存到应用私有目录，离线也可恢复。

1. 在本地画布绘制图形并插入图片。打开“菜单 → 画布检查点”，填写名称并点击“保存检查点”。
2. 修改或清空画布，退出并重新打开应用。在检查点列表中点击对应的“恢复”，再点“确认恢复”。图形和图片应一起恢复。使用画布的“撤销”可回到恢复前的画面。
3. 在检查点列表中点击“删除”，再点“确认删除”。该检查点应从列表中消失。

实时协作和只读分享画布不会显示这个入口。可在 acdev 1.2.3 运行回归 `restores a named local checkpoint with an embedded image after reload`，验证重新加载后的恢复、取消、撤销和删除。

### 从协作房间历史创建副本

上游协作重入读取房间的当前场景。Dopame 版在当前场景之外为每个房间保留最多 20 个有变化的旧版本。历史文件上限为 16 MiB。内容相同的周期性保存不会重复入档。创建副本时，客户端读取所选场景及图片，用新房间的独立密钥重新加密。副本获得自己的协作链接，原房间保持不变，成员可以继续编辑。

1. 开始实时协作，绘制矩形并插入一张 PNG。等待约 25 秒，让协作自动保存。
2. 清空测试画布，再等待约 25 秒。在“菜单 → 打开链接 / 加入房间 → 查看房间历史”中查看早先保存的版本。
3. 选择清空前的版本并点击“创建协作副本”。先点“取消”，确认原房间画布仍为空。再次选择同一版本并确认。
4. 点击“在新窗口打开副本”，或复制链接后加入新房间。图形和图片应在新房间恢复且仍可编辑。原房间保持空白。
5. 在新窗口中编辑副本并等待保存。用副本链接重新加入，确认新编辑仍在。回到源房间确认画布仍为空白。

房间有了后续的内容变更时，服务才会把前一个场景存入历史。跨机器协作时，独立共享服务也要更新到支持历史 API 的版本。

### 其他迁移改进

- “打开链接 / 加入房间”位于 Excalidraw 汉堡菜单中，可打开 `excalidraw://room/…` 房间链接和 `excalidraw://share/…` 只读分享链接。
- 活跃协作房间可以在另一个 Excalidraw 窗口打开。
- 可选连接独立网络协作服务，让不同 Dopame OS 机器共享房间和只读分享。

## 总管

总管能从语义树找到“打开链接 / 加入房间”菜单项、“房间链接或只读分享链接”输入框及“打开”按钮。可以让总管从汉堡菜单打开链接对话框，输入准备好的分享链接，检查只读画布是否出现。

总管可以从主菜单点击“插入矩形”，在当前视口中央创建一个可撤销的矩形。将测试图片放到 Dopame 的“图片”（Pictures）目录，再让总管打开“插入本地图片”并按文件名选择，例如“插入图片 Excalidraw-Test.png”。在协作房间中导入的图片会加密上传。只读分享画布隐藏这两个编辑入口。

总管也可以直接调用四个 Actions。测试前在画布绘制一个矩形并插入一张本地图片，开启协作并复制完整房间链接。

| Action | 自然语言示例 | 测试数据与预期结果 |
| --- | --- | --- |
| `join_room` | 用给定链接重新加入 Excalidraw 房间 | 输入保存过场景和图片的完整房间链接。应用连接房间并恢复内容，返回房间 ID、元素数和图片数。 |
| `create_readonly_share` | 把这张 Excalidraw 画布连同图片生成只读链接 | 用含矩形和一张图片的画布。返回完整的 `excalidraw://share/…` 链接。 |
| `open_readonly_share` | 在 Excalidraw 打开刚生成的只读分享 | 输入上一项返回的完整链接。画布进入只读模式，返回分享 ID、元素数和图片数。 |
| `stop_collaboration` | 停止这个窗口的 Excalidraw 协作，保留现在的画面 | 在已有两个客户端的同一房间调用。确认系统提示后，当前窗口保留画面，后续本地修改不再同步给另一端。房间继续存在。此动作会覆盖此前的本地画布。 |

加入房间和打开只读分享需从未在协作的窗口调用。在开发者模式的 Dopame VM 中，可用 acdev 1.2.3 的直接调用命令复测。把示例中的链接占位符替换为上面准备的链接。

```sh
acdev action excalidraw join_room '{"url":"<房间链接>"}' --session vm
acdev action excalidraw create_readonly_share '{}' --session vm
acdev action excalidraw stop_collaboration '{}' --session vm
acdev action excalidraw open_readonly_share '{"url":"<只读分享链接>"}' --session vm
```

2026-12-06 在稳定版 Dopame OS 测试 VM 安装 `271460f` 的 Linux 包，用 DeepSeek V3.2 向 Dopa 总管发出自然语言指令。总管调用两个只读分享 Action，恢复一个矩形并返回 `readOnly: true`。总管随后调用 `join_room` 加入空测试房间，并在系统收到一次性批准后调用 `stop_collaboration`，返回 `stopped: true`。带图片的场景恢复由 acdev 回归覆盖。

2026-12-07 在 12 月 5 日版 Dopame OS（acdev 1.2.3）中，用 DeepSeek V3.2 实测 Dopa 总管的语义界面操作。以下流程使用应用界面，未调用 Excalidraw Actions。

- 总管打开第二个窗口加入同一房间，在 A 窗插入矩形、悬停画布并按文件名插图。B 窗显示协作者指针，图形和图片更新后两窗画布像素一致。新图片在 A 窗上传返回 `204`，在 B 窗读取返回 `200`。
- 总管在 A 窗确认结束会话，A 保留原画面。随后在 A 插入的矩形只改变了 A 的画布。B 仍在房间，画布保持原样。
- 在另一轮恢复验证中，总管主动记住含图形和两张图片的测试房间，关掉所有应用窗口，重开后点击“重新加入上次房间”。房间身份和画布像素与关窗前一致，场景及两张图片都返回 `200`。
- 总管在含图形和两张图片的测试画布上点击“导出链接”和“复制链接”，再通过“重置画布”清空画面。画布确认清空后，总管在同一窗口通过“打开链接 / 加入房间”粘贴并打开分享链接。两张图片上传均为 `204`，场景与两张图片读取均为 `200`。恢复后的画布像素与清空前一致，编辑工具栏已隐藏。

以上为五项核心功能的语义操作自测记录。赛事加分仍以正式评审为准。

## 已知问题

旧版包在稳定版 Dopame VM 中预加载 Excalifont 时收到 CDN HTTP 403。现有构建改用包内字体。1209 VM 已检查应用菜单、中文弹窗和协作界面。全应用字体排版尚未系统复测。Vite 构建仍报告部分代码分块超过 500 KB。

## AI 工具

- OpenAI Codex 用于迁移实现、测试和文档整理。
