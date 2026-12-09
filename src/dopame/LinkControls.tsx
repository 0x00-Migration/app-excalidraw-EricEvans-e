import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Dialog } from "../../.cache/upstream/excalidraw/packages/excalidraw/components/Dialog";
import { getCollaborationServerUrl, normalizeCollaborationServerUrl } from "./collaboration-server.js";
import { parseDopameLink } from "./links.js";
import { RoomHistory } from "./RoomHistory";
import type { RoomHistoryCollaboration } from "./RoomHistory";
import "./link-controls.css";

const REMEMBERED_ROOM_FILE = "remembered-room.txt";

function isMissingFile(error: unknown) {
  return typeof error === "object" && error !== null &&
    "code" in error && error.code === "ENOENT";
}

type Collaboration = RoomHistoryCollaboration & {
  getActiveRoomLink(): string | null;
  isCollaborating(): boolean;
  saveBeforeClose(): Promise<boolean>;
  stopCollaboration(): Promise<boolean>;
};

export function LinkControls({
  open,
  onClose,
  collabAPI,
  isCollaborating,
  readOnlyShare,
  setErrorMessage,
}: {
  open: boolean;
  onClose: () => void;
  collabAPI: Collaboration | null;
  isCollaborating: boolean;
  readOnlyShare: boolean;
  setErrorMessage: (message: string) => void;
}) {
  const [value, setValue] = useState("");
  const [server, setServer] = useState("");
  const [rememberedRoom, setRememberedRoom] = useState<string | null>(null);
  const [roomStatus, setRoomStatus] = useState("");
  const [roomStorageBusy, setRoomStorageBusy] = useState(false);
  const [confirmingForget, setConfirmingForget] = useState(false);
  const [showRoomHistory, setShowRoomHistory] = useState(false);

  useEffect(() => {
    if (!open) return;
    const serverUrl = getCollaborationServerUrl();
    setServer(serverUrl === window.location.origin ? "" : serverUrl);
    setRoomStatus("");
    setRememberedRoom(null);
    setRoomStorageBusy(true);
    let cancelled = false;
    void (async () => {
      try {
        const { fs } = await import("acde:fs");
        const { text } = await fs.readText("private", REMEMBERED_ROOM_FILE);
        if (!cancelled && parseDopameLink(text)?.kind === "room") {
          setRememberedRoom(text);
        }
      } catch (error) {
        if (!cancelled && !isMissingFile(error)) setRoomStatus("无法读取上次房间。");
      } finally {
        if (!cancelled) setRoomStorageBusy(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  const openLink = useCallback(async (url: string, useAppServerForLocalLink = false) => {
    const parsed = parseDopameLink(url.trim());
    if (!parsed) {
      setErrorMessage("请输入有效的 Excalidraw 房间或只读分享链接。");
      return;
    }

    try {
      const current = new URL(window.location.href);
      const nextServer = getCollaborationServerUrl(
        parsed.serverUrl ?? (useAppServerForLocalLink ? current.origin : null),
      );
      if (current.hash !== parsed.hash || current.searchParams.get("server") !== nextServer) {
        if (collabAPI?.isCollaborating() && !(await collabAPI.stopCollaboration())) {
          return;
        }
        const next = new URL(window.location.href);
        next.searchParams.set("server", nextServer);
        next.hash = parsed.hash;
        window.history.pushState({}, "", next.href);
        window.dispatchEvent(new Event("hashchange"));
      }
      onClose();
      setValue("");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "打开链接失败。");
    }
  }, [collabAPI, onClose, setErrorMessage]);

  useEffect(() => {
    if (!collabAPI) return;

    let disposed = false;
    let unsubscribe = () => {};
    void import("acde:window").then(({ window: appWindow }) => {
      if (disposed) return;
      const stopRequests = appWindow.on("request", (request) => {
        if (
          (request.kind === "open-link" || request.kind === "open-room") &&
          typeof request.url === "string"
        ) {
          void openLink(request.url);
        }
      });
      const stopClose = appWindow.on("beforeclose", () => collabAPI.saveBeforeClose());
      unsubscribe = () => {
        stopRequests();
        stopClose();
      };
    }).catch((error: unknown) => {
      console.error("Could not register Excalidraw window events:", error);
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [collabAPI, openLink]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void openLink(value);
  };

  const rememberRoom = async () => {
    const link = collabAPI?.getActiveRoomLink();
    if (!link || parseDopameLink(link)?.kind !== "room") {
      setRoomStatus("房间尚未连接，请稍后重试。");
      return;
    }
    setRoomStorageBusy(true);
    try {
      const { fs } = await import("acde:fs");
      await fs.writeFile("private", REMEMBERED_ROOM_FILE, link);
      setRememberedRoom(link);
      setRoomStatus("已记住此房间。");
    } catch {
      setRoomStatus("无法记住房间，请复制房间链接。");
    } finally {
      setRoomStorageBusy(false);
    }
  };

  const forgetRoom = async () => {
    if (roomStorageBusy) return;
    setRoomStorageBusy(true);
    try {
      const { fs } = await import("acde:fs");
      await fs.delete("private", REMEMBERED_ROOM_FILE).catch((error: unknown) => {
        if (!isMissingFile(error)) throw error;
      });
      setRememberedRoom(null);
      setRoomStatus("已忘记上次房间。");
    } catch {
      setRoomStatus("无法忘记上次房间。");
    } finally {
      setRoomStorageBusy(false);
      setConfirmingForget(false);
    }
  };

  const openAnotherWindow = async () => {
    const url = collabAPI?.getActiveRoomLink();
    if (!url) return;
    try {
      const { open: openApp } = await import("acde:open");
      await openApp("excalidraw", { kind: "open-room", url }, { newWindow: true });
      onClose();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "打开另一个窗口失败。");
    }
  };

  const applyServer = () => {
    try {
      const url = new URL(window.location.href);
      const serverUrl = server.trim()
        ? normalizeCollaborationServerUrl(server.trim())
        : normalizeCollaborationServerUrl(url.origin);
      url.searchParams.set("server", serverUrl);
      window.history.replaceState({}, "", url.href);
      onClose();
    } catch {
      setErrorMessage("请输入 HTTP 或 HTTPS 协作服务器地址，地址只能包含主机和端口。");
    }
  };

  if (!open) return null;

  if (showRoomHistory && isCollaborating && collabAPI) {
    return <RoomHistory collaboration={collabAPI} onClose={() => setShowRoomHistory(false)} />;
  }

  if (confirmingForget) {
    const keepRoom = () => {
      if (!roomStorageBusy) setConfirmingForget(false);
    };
    return (
      <Dialog autofocus={false} onCloseRequest={keepRoom} size="small" title="忘记上次房间？">
        <div className="dopame-link-control">
          <p>这会移除本机保存的房间链接。房间、画布和当前连接都会保留。</p>
          <div className="dopame-link-control__actions">
            <button autoFocus disabled={roomStorageBusy} onClick={keepRoom} type="button">
              保留房间记录
            </button>
            <button disabled={roomStorageBusy} onClick={() => void forgetRoom()} type="button">
              确认忘记
            </button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog onCloseRequest={onClose} size="small" title="打开链接 / 加入房间">
      <form className="dopame-link-control" onSubmit={submit}>
        <label htmlFor="dopame-link-input">房间链接或只读分享链接</label>
        <input
          autoComplete="off"
          id="dopame-link-input"
          onChange={(event) => setValue(event.target.value)}
          placeholder="excalidraw://room/… 或 excalidraw://share/…"
          spellCheck={false}
          type="text"
          value={value}
        />
        <label htmlFor="dopame-collaboration-server">协作服务器（可选）</label>
        <input
          disabled={isCollaborating || readOnlyShare}
          id="dopame-collaboration-server"
          onChange={(event) => setServer(event.target.value)}
          placeholder="留空使用本机"
          type="text"
          value={server}
        />
        <div className="dopame-link-control__actions">
          <button type="submit">打开</button>
          <button disabled={isCollaborating || readOnlyShare} onClick={applyServer} type="button">使用此服务器</button>
          {isCollaborating && (
            <button onClick={openAnotherWindow} type="button">
              在另一窗口打开房间
            </button>
          )}
          {isCollaborating && collabAPI && (
            <button onClick={() => setShowRoomHistory(true)} type="button">
              查看房间历史
            </button>
          )}
          {isCollaborating && (
            <button disabled={roomStorageBusy} onClick={() => void rememberRoom()} type="button">
              记住此房间
            </button>
          )}
          {!isCollaborating && rememberedRoom && (
            <button disabled={roomStorageBusy} onClick={() => void openLink(rememberedRoom, true)} type="button">
              重新加入上次房间
            </button>
          )}
          {rememberedRoom && (
            <button disabled={roomStorageBusy} onClick={() => setConfirmingForget(true)} type="button">
              忘记上次房间
            </button>
          )}
          {readOnlyShare && (
            <button
              onClick={() => {
                window.location.hash = "#local";
                onClose();
                setValue("");
              }}
              type="button"
            >
              返回本地画布
            </button>
          )}
          <button onClick={onClose} type="button">取消</button>
        </div>
        {roomStatus && <div role="status">{roomStatus}</div>}
      </form>
    </Dialog>
  );
}
