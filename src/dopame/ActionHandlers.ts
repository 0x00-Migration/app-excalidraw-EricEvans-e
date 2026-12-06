import type { ActionHandler } from "@acde/api/app";
import { getCollaborationServerUrl } from "./collaboration-server.js";
import { parseDopameLink } from "./links.js";

type LinkKind = "room" | "share";
type SceneCounts = { elements: number; images: number };

type ActionsContext = {
  isCollaborating(): boolean;
  isRoomConnected(): boolean;
  loadExternalScene(): Promise<{ imagesLoaded: boolean } | null>;
  getSceneCounts(): SceneCounts;
  publishSnapshot(): Promise<string | undefined>;
  stopCollaboration(): Promise<boolean>;
};

const error = (code: string, message: string) => ({ error: { code, message } });

export function registerExcalidrawActions(context: ActionsContext) {
  const openLink = (kind: LinkKind): ActionHandler => async (args, { signal }) => {
    const link = parseDopameLink(typeof args.url === "string" ? args.url.trim() : null);
    if (link?.kind !== kind) return error("invalid_link", `请输入完整的 excalidraw://${kind}/ 链接。`);
    if (context.isCollaborating()) return error("active_room", "请先停止当前窗口的协作，再打开其他链接。");

    const previous = window.location.href;
    const next = new URL(previous);
    next.searchParams.set("server", getCollaborationServerUrl(link.serverUrl ?? null));
    next.hash = link.hash;
    signal.throwIfAborted();
    window.history.pushState({}, "", next.href);
    const scene = await context.loadExternalScene();
    if (!scene) {
      window.history.replaceState({}, "", previous);
      return error("scene_unavailable", "无法读取链接对应的画布，请检查地址和密钥。");
    }
    if (kind === "room" && !context.isRoomConnected()) {
      return error("room_unreachable", "尚未连接到协作房间的中继服务。");
    }
    if (!scene.imagesLoaded) return error("images_unavailable", "场景已打开，部分图片未能读取。");
    return { ok: true, output: { id: link.id, readOnly: kind === "share", ...context.getSceneCounts() } };
  };

  const handlers: Record<string, ActionHandler> = {
    join_room: openLink("room"),
    open_readonly_share: openLink("share"),
    create_readonly_share: async (_args, { signal }) => {
      signal.throwIfAborted();
      const url = await context.publishSnapshot();
      return url
        ? { ok: true, output: { url, readOnly: true } }
        : error("share_failed", "未能创建只读分享。");
    },
    stop_collaboration: async (_args, { signal }) => {
      if (!context.isCollaborating()) return error("no_active_room", "当前窗口未在协作房间中。");
      signal.throwIfAborted();
      if (!(await context.stopCollaboration())) return error("stop_failed", "未能保存并结束协作。");
      return { ok: true, output: { stopped: true, ...context.getSceneCounts() } };
    },
  };

  let disposed = false;
  let running = false;
  const unregister: (() => boolean)[] = [];
  void import("acde:actions").then(({ actions }) => {
    if (disposed) return;
    for (const [name, handle] of Object.entries(handlers)) {
      unregister.push(actions.handle(name, async (args, call) => {
        if (running) return error("action_in_progress", "当前窗口正在执行另一项操作。");
        running = true;
        try {
          return await handle(args, call);
        } catch (cause) {
          if (call.signal.aborted) return error("cancelled", "调用已取消。");
          return error("action_failed", cause instanceof Error ? cause.message : "操作失败。");
        } finally {
          running = false;
        }
      }));
    }
  }).catch((cause) => console.error("Could not register Excalidraw actions:", cause));
  return () => {
    disposed = true;
    unregister.forEach((remove) => remove());
  };
}
