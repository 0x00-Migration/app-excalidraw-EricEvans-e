import { useCallback, useEffect, useState } from "react";

import { Dialog } from "../../.cache/upstream/excalidraw/packages/excalidraw/components/Dialog";

import "./room-history.css";

type RoomHistoryRevision = {
  revision: number;
  sceneVersion: number;
  savedAt: number;
};

export type RoomHistoryCollaboration = {
  getRoomHistory(): Promise<RoomHistoryRevision[]>;
  copyRoomRevision(revision: number): Promise<string>;
};

export function RoomHistory({
  collaboration,
  onClose,
}: {
  collaboration: RoomHistoryCollaboration;
  onClose: () => void;
}) {
  const [revisions, setRevisions] = useState<RoomHistoryRevision[]>([]);
  const [selectedRevision, setSelectedRevision] = useState<RoomHistoryRevision | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copyLink, setCopyLink] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setRevisions(await collaboration.getRoomHistory());
    } catch {
      setError("无法读取房间历史。请检查网络连接后重试。");
    } finally {
      setLoading(false);
    }
  }, [collaboration]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const createCopy = async () => {
    if (!selectedRevision || busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      setCopyLink(await collaboration.copyRoomRevision(selectedRevision.revision));
      setSelectedRevision(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法创建协作副本，请重试。");
    } finally {
      setBusy(false);
    }
  };

  const copyToClipboard = async () => {
    setError("");
    try {
      await navigator.clipboard.writeText(copyLink);
      setStatus("已复制副本链接。");
    } catch {
      setError("无法写入剪贴板。请选中链接并使用快捷键复制。");
    }
  };

  const openCopy = async () => {
    setError("");
    setBusy(true);
    try {
      const { open } = await import("acde:open");
      await open("excalidraw", { kind: "open-room", url: copyLink }, { newWindow: true });
      onClose();
    } catch {
      setError("无法打开新窗口。可以复制副本链接，稍后从应用中加入。");
    } finally {
      setBusy(false);
    }
  };

  if (copyLink) {
    return (
      <Dialog
        key="copy"
        onCloseRequest={() => { if (!busy) onClose(); }}
        size="small"
        title="协作副本已创建"
      >
        <div className="dopame-room-history dopame-link-control">
          <label htmlFor="dopame-room-copy-link">协作副本链接</label>
          <input
            id="dopame-room-copy-link"
            value={copyLink}
            readOnly
            onClick={(event) => event.currentTarget.select()}
          />
          {status && <p role="status">{status}</p>}
          {error && <p role="alert">{error}</p>}
          <div className="dopame-room-history__actions">
            <button type="button" disabled={busy} onClick={() => void copyToClipboard()}>复制链接</button>
            <button type="button" disabled={busy} onClick={() => void openCopy()}>在新窗口打开副本</button>
            <button type="button" disabled={busy} onClick={onClose}>返回</button>
          </div>
        </div>
      </Dialog>
    );
  }

  if (selectedRevision) {
    return (
      <Dialog
        key="confirm"
        onCloseRequest={() => { if (!busy) setSelectedRevision(null); }}
        size="small"
        title="从历史版本创建协作副本？"
      >
        <div className="dopame-room-history">
          <p>
            版本 {selectedRevision.revision} 的图形和图片将保存到一个新房间。
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="dopame-room-history__actions">
            <button type="button" disabled={busy} onClick={() => setSelectedRevision(null)}>取消</button>
            <button type="button" disabled={busy} onClick={() => void createCopy()}>创建协作副本</button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog onCloseRequest={() => { if (!busy) onClose(); }} size="small" title="房间历史">
      <div className="dopame-room-history">
        <p>每个房间最多保留 20 条加密历史版本，合计最多 16 MiB。</p>
        {loading && <p role="status">正在读取房间历史…</p>}
        {error && <p role="alert">{error}</p>}
        {!loading && !error && revisions.length === 0 && (
          <p role="status">还没有历史版本。再次保存后，可以在这里查看先前的版本。</p>
        )}
        {!loading && revisions.length > 0 && (
          <ul className="dopame-room-history__list" aria-label="房间历史版本">
            {revisions.map((revision) => (
              <li key={revision.revision}>
                <div>
                  <strong>版本 {revision.revision}</strong>
                  <time dateTime={new Date(revision.savedAt).toISOString()}>
                    {new Date(revision.savedAt).toLocaleString()}
                  </time>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={"复制版本 " + revision.revision}
                  onClick={() => {
                    setError("");
                    setSelectedRevision(revision);
                  }}
                >
                  创建副本
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="dopame-room-history__actions">
          <button type="button" disabled={busy || loading} onClick={() => void loadHistory()}>刷新</button>
          <button type="button" disabled={busy} onClick={onClose}>返回</button>
        </div>
      </div>
    </Dialog>
  );
}
