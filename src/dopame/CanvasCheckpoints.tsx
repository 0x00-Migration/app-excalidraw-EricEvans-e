import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import { randomId } from "../../.cache/upstream/excalidraw/packages/common/src/random";
import { Dialog } from "../../.cache/upstream/excalidraw/packages/excalidraw/components/Dialog";
import { loadFromBlob } from "../../.cache/upstream/excalidraw/packages/excalidraw/data/blob";
import { serializeAsJSON } from "../../.cache/upstream/excalidraw/packages/excalidraw/data/json";
import { CaptureUpdateAction } from "../../.cache/upstream/excalidraw/packages/excalidraw/index";
import type { ExcalidrawImperativeAPI } from "../../.cache/upstream/excalidraw/packages/excalidraw/types";

import "./canvas-checkpoints.css";

const DIRECTORY = "canvas-checkpoints";
const NAME_LIMIT = 40;
const FILE_NAME = /^(\d+)\.[\w-]+\.([A-Za-z0-9_-]+)\.excalidraw$/;

type Checkpoint = { file: string; name: string; savedAt: number };
type Selection = { checkpoint: Checkpoint; action: "restore" | "delete" };

function hasErrorCode(error: unknown, code: string) {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function checkpointFromFile(file: string): Checkpoint | null {
  const match = FILE_NAME.exec(file);
  if (!match) return null;
  try {
    const nameBytes = atob(match[2].replace(/-/g, "+").replace(/_/g, "/"));
    const name = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(nameBytes, (character) => character.charCodeAt(0)),
    );
    const savedAt = Number(match[1]);
    return name && name.length <= NAME_LIMIT && Number.isFinite(new Date(savedAt).getTime())
      ? { file, name, savedAt }
      : null;
  } catch {
    return null;
  }
}

function createCheckpoint(name: string): Checkpoint {
  const savedAt = Date.now();
  const nameBytes = new TextEncoder().encode(name);
  const encodedName = btoa(String.fromCharCode(...nameBytes))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { name, savedAt, file: [savedAt, randomId(), encodedName, "excalidraw"].join(".") };
}

export function CanvasCheckpoints({
  api,
  canEdit,
  onClose,
}: {
  api: ExcalidrawImperativeAPI;
  canEdit: () => boolean;
  onClose: () => void;
}) {
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [name, setName] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let disposed = false;
    void import("acde:fs").then(async ({ fs }) => {
      const { entries } = await fs.list("private", DIRECTORY);
      if (disposed) return;
      setCheckpoints(entries.flatMap((entry) => {
        const checkpoint = entry.kind === "file" ? checkpointFromFile(entry.name) : null;
        return checkpoint ? [checkpoint] : [];
      }).sort((a, b) => b.savedAt - a.savedAt));
    }).catch((cause: unknown) => {
      if (!disposed && !hasErrorCode(cause, "ENOENT")) setError("无法读取本机检查点。");
    }).finally(() => {
      if (!disposed) setBusy(false);
    });
    return () => { disposed = true; };
  }, []);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = name.trim();
    if (busy || !title || !canEdit()) return;

    const elements = api.getSceneElements();
    const files = api.getFiles();
    setStatus("");
    setError("");
    if (!elements.length) {
      setError("请先在画布中添加内容。");
      return;
    }
    if (elements.some((element) => element.type === "image" &&
        (!element.fileId || !files[element.fileId]?.dataURL))) {
      setError("有图片尚未载入。请等待载入完成，或移除缺失的图片后重试。");
      return;
    }

    setBusy(true);
    try {
      const checkpoint = createCheckpoint(title);
      const scene = serializeAsJSON(elements, api.getAppState(), files, "local");
      const { fs } = await import("acde:fs");
      await fs.writeFile("private", DIRECTORY + "/" + checkpoint.file, scene, {
        create: "new",
        mkdirs: true,
      });
      setCheckpoints((current) => [checkpoint, ...current]);
      setName("");
      setStatus("已保存检查点。");
    } catch (cause) {
      setError(hasErrorCode(cause, "EFBIG")
        ? "此画布超过检查点文件大小上限（64 MiB）。"
        : "无法保存检查点，请重试。");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (busy || !selection || !canEdit()) return;
    const { checkpoint, action } = selection;
    const path = DIRECTORY + "/" + checkpoint.file;
    setError("");
    setBusy(true);
    try {
      const { fs } = await import("acde:fs");
      if (action === "delete") {
        await fs.delete("private", path).catch((cause: unknown) => {
          if (!hasErrorCode(cause, "ENOENT")) throw cause;
        });
        setCheckpoints((current) => current.filter((item) => item.file !== checkpoint.file));
        setSelection(null);
        setStatus("已删除检查点。");
        return;
      }

      const { text } = await fs.readText("private", path);
      const scene = await loadFromBlob(
        new Blob([text]),
        api.getAppState(),
        api.getSceneElementsIncludingDeleted(),
      );
      if (scene.elements.some((element) => !element.isDeleted && element.type === "image" &&
          (!element.fileId || !scene.files[element.fileId]?.dataURL))) {
        setError("此检查点缺少嵌入图片。");
        return;
      }
      if (!canEdit()) return;

      api.updateScene({
        elements: scene.elements,
        appState: { ...scene.appState, selectedElementIds: {}, selectedGroupIds: {} },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      api.addFiles(Object.values(scene.files));
      onClose();
    } catch (cause) {
      if (hasErrorCode(cause, "ENOENT")) {
        setCheckpoints((current) => current.filter((item) => item.file !== checkpoint.file));
        setSelection(null);
        setError("此检查点已被移除。");
      } else {
        setError(action === "restore" ? "无法读取或恢复此检查点。" : "无法删除此检查点。");
      }
    } finally {
      setBusy(false);
    }
  };

  if (selection) {
    const restoring = selection.action === "restore";
    const cancel = () => {
      if (busy) return;
      setSelection(null);
      setError("");
    };
    return (
      <Dialog key="confirm" onCloseRequest={cancel} size="small" title={restoring ? "恢复检查点？" : "删除检查点？"}>
        <div className="dopame-checkpoints">
          <p>
            {restoring
              ? <>“{selection.checkpoint.name}”将替换当前画布。恢复后可使用撤销。</>
              : <>将永久删除本机的“{selection.checkpoint.name}”检查点。</>}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="dopame-checkpoints__actions">
            <button type="button" disabled={busy} onClick={cancel}>取消</button>
            <button type="button" disabled={busy} onClick={() => void confirm()}>
              {restoring ? "确认恢复" : "确认删除"}
            </button>
          </div>
        </div>
      </Dialog>
    );
  }

  const select = (checkpoint: Checkpoint, action: Selection["action"]) => {
    setError("");
    setStatus("");
    setSelection({ checkpoint, action });
  };

  return (
    <Dialog key="list" onCloseRequest={() => { if (!busy) onClose(); }} size="small" title="画布检查点">
      <div className="dopame-checkpoints">
        <form onSubmit={(event) => void save(event)}>
          <label htmlFor="dopame-checkpoint-name">检查点名称</label>
          <div className="dopame-checkpoints__save">
            <input
              id="dopame-checkpoint-name"
              maxLength={NAME_LIMIT}
              onChange={(event) => setName(event.target.value)}
              value={name}
            />
            <button type="submit" disabled={busy || !name.trim()}>保存检查点</button>
          </div>
        </form>
        {status && <p role="status">{status}</p>}
        {error && <p role="alert">{error}</p>}
        {!busy && !error && !checkpoints.length && <p>此设备还没有画布检查点。</p>}
        {checkpoints.length > 0 && (
          <ul className="dopame-checkpoints__list" aria-label="本机画布检查点">
            {checkpoints.map((checkpoint) => (
              <li key={checkpoint.file}>
                <div>
                  <strong>{checkpoint.name}</strong>
                  <time dateTime={new Date(checkpoint.savedAt).toISOString()}>
                    {new Date(checkpoint.savedAt).toLocaleString()}
                  </time>
                </div>
                <div className="dopame-checkpoints__actions">
                  <button type="button" disabled={busy} aria-label={"恢复 " + checkpoint.name}
                    onClick={() => select(checkpoint, "restore")}>恢复</button>
                  <button type="button" disabled={busy} aria-label={"删除 " + checkpoint.name}
                    onClick={() => select(checkpoint, "delete")}>删除</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="dopame-checkpoints__actions">
          <button type="button" onClick={onClose} disabled={busy}>完成</button>
        </div>
      </div>
    </Dialog>
  );
}
