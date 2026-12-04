import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Dialog } from "../../.cache/upstream/excalidraw/packages/excalidraw/components/Dialog";
import { parseDopameLink } from "./links.js";
import "./link-controls.css";

type Collaboration = {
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

  const openLink = useCallback(async (url: string) => {
    const parsed = parseDopameLink(url.trim());
    if (!parsed) {
      setErrorMessage("请输入有效的 Excalidraw 房间或只读分享链接。");
      return;
    }

    try {
      if (window.location.hash !== parsed.hash) {
        if (collabAPI?.isCollaborating() && !(await collabAPI.stopCollaboration())) {
          return;
        }
        window.location.hash = parsed.hash;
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

  if (!open) return null;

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
        <div className="dopame-link-control__actions">
          <button type="submit">打开</button>
          {isCollaborating && (
            <button onClick={openAnotherWindow} type="button">
              在另一窗口打开房间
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
      </form>
    </Dialog>
  );
}
