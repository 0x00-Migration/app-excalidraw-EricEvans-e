import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { parseDopameLink } from "./links.js";
import "./link-controls.css";

type Collaboration = {
  getActiveRoomLink(): string | null;
  isCollaborating(): boolean;
  saveBeforeClose(): Promise<boolean>;
  stopCollaboration(): Promise<boolean>;
};

export function LinkControls({
  collabAPI,
  isCollaborating,
  readOnlyShare,
  setErrorMessage,
}: {
  collabAPI: Collaboration | null;
  isCollaborating: boolean;
  readOnlyShare: boolean;
  setErrorMessage: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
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
      setOpen(false);
      setValue("");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "打开链接失败。");
    }
  }, [collabAPI, setErrorMessage]);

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
      setOpen(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "打开另一个窗口失败。");
    }
  };

  return (
    <div className="dopame-link-control">
      <button
        aria-expanded={open}
        aria-controls="dopame-link-panel"
        onClick={() => setOpen((current) => !current)}
        type="button"
      >
        打开链接 / 加入房间
      </button>
      {open && (
        <section
          aria-label="打开 Excalidraw 链接"
          className="dopame-link-control__panel"
          id="dopame-link-panel"
        >
          <form onSubmit={submit}>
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
                    setOpen(false);
                    setValue("");
                  }}
                  type="button"
                >
                  返回本地画布
                </button>
              )}
              <button onClick={() => setOpen(false)} type="button">
                关闭
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
