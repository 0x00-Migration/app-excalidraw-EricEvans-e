import { useEffect, useState } from "react";
import type { AcdeFs, FinderEntry, FinderRoot } from "@acde/api/app";
import { Dialog } from "../../.cache/upstream/excalidraw/packages/excalidraw/components/Dialog";
import "./local-image-picker.css";

const IMAGE_MIME_TYPES = new Map([
  ["avif", "image/avif"],
  ["bmp", "image/bmp"],
  ["gif", "image/gif"],
  ["ico", "image/x-icon"],
  ["jfif", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["png", "image/png"],
  ["svg", "image/svg+xml"],
  ["webp", "image/webp"],
]);
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

function isImageEntry(entry: FinderEntry) {
  const extension = entry.name.split(".").at(-1)?.toLowerCase();
  return entry.kind === "file" && !!extension && IMAGE_MIME_TYPES.has(extension);
}

function joinPath(directory: string, name: string) {
  return directory ? `${directory}/${name}` : name;
}

export function LocalImagePicker({
  open,
  onClose,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  onInsert: (file: File) => Promise<void>;
}) {
  const [fs, setFs] = useState<AcdeFs | null>(null);
  const [roots, setRoots] = useState<FinderRoot[]>([]);
  const [rootId, setRootId] = useState("pictures");
  const [directory, setDirectory] = useState("");
  const [entries, setEntries] = useState<FinderEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;

    let disposed = false;
    setLoading(true);
    setFs(null);
    setRoots([]);
    setEntries([]);
    setDirectory("");
    setError("");
    void import("acde:fs").then(async ({ fs: fileSystem }) => {
      const availableRoots = (await fileSystem.roots()).filter(
        (root) => root.exists && root.mode !== "unavailable" &&
          (root.id === "pictures" || root.source === "granted"),
      );
      if (disposed) return;
      setFs(fileSystem);
      setRoots(availableRoots);
      if (availableRoots.length === 0) {
        setError("当前系统没有可访问的 Pictures 图片文件夹。");
        setLoading(false);
      }
      setRootId((current) => {
        if (availableRoots.some((root) => root.id === current)) return current;
        return availableRoots.find((root) => root.id === "pictures")?.id ??
          availableRoots[0]?.id ??
          "pictures";
      });
    }).catch((cause: unknown) => {
      if (!disposed) {
        setError(cause instanceof Error ? cause.message : "无法读取图片文件夹。");
        setLoading(false);
      }
    });

    return () => {
      disposed = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !fs || !roots.some((root) => root.id === rootId)) return;

    let disposed = false;
    setLoading(true);
    setError("");
    void fs.list(rootId, directory).then(({ entries: nextEntries }) => {
      if (disposed) return;
      setEntries(
        nextEntries.filter(
          (entry) => entry.kind === "directory" || isImageEntry(entry),
        ),
      );
    }).catch((cause: unknown) => {
      if (!disposed) {
        setEntries([]);
        setError(cause instanceof Error ? cause.message : "无法读取这个文件夹。");
      }
    }).finally(() => {
      if (!disposed) setLoading(false);
    });

    return () => {
      disposed = true;
    };
  }, [directory, fs, open, rootId, roots]);

  const openDirectory = (entry: FinderEntry) => {
    setDirectory(joinPath(directory, entry.name));
  };

  const goToParent = () => {
    setDirectory((current) => {
      const separator = current.lastIndexOf("/");
      return separator === -1 ? "" : current.slice(0, separator);
    });
  };

  const insertImage = async (entry: FinderEntry) => {
    if (!fs || busyPath) return;
    const path = joinPath(directory, entry.name);
    if (entry.size > MAX_IMAGE_BYTES) {
      setError("图片超过 64 MiB，请选择较小的文件。");
      return;
    }

    setBusyPath(path);
    setError("");
    try {
      const { data } = await fs.readBytes(rootId, path);
      const bytes = new Uint8Array(data);
      const extension = entry.name.split(".").at(-1)?.toLowerCase() ?? "";
      const mimeType = IMAGE_MIME_TYPES.get(extension);
      if (!mimeType) throw new Error("无法识别图片格式。");
      const file = new File([bytes.buffer], entry.name, {
        type: mimeType,
      });
      await onInsert(file);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "插入图片失败。");
    } finally {
      setBusyPath(null);
    }
  };

  if (!open) return null;

  const folders = entries.filter((entry) => entry.kind === "directory");
  const images = entries.filter(isImageEntry);
  const activeRoot = roots.find((root) => root.id === rootId);

  return (
    <Dialog onCloseRequest={() => { if (!busyPath) onClose(); }} size="small" title="插入本地图片">
      <section className="dopame-image-picker" aria-label="本地图片">
        <div className="dopame-image-picker__location">
          <label htmlFor="dopame-image-root">图片位置</label>
          <select
            id="dopame-image-root"
            disabled={loading || !!busyPath || roots.length === 0}
            value={rootId}
            onChange={(event) => {
              setRootId(event.target.value);
              setDirectory("");
            }}
          >
            {roots.map((root) => (
              <option key={root.id} value={root.id}>{root.label}</option>
            ))}
          </select>
        </div>

        <div className="dopame-image-picker__path" aria-live="polite">
          {activeRoot?.label ?? "图片"}{directory ? ` / ${directory}` : ""}
        </div>

        {directory && (
          <button type="button" disabled={loading || !!busyPath} onClick={goToParent}>
            返回上一级
          </button>
        )}

        {loading && <p role="status">正在读取图片…</p>}
        {!loading && error && <p className="dopame-image-picker__error" role="alert">{error}</p>}
        {!loading && !error && folders.length === 0 && images.length === 0 && (
          <p role="status">此文件夹中没有可插入的图片。</p>
        )}

        {!loading && (
          <ul className="dopame-image-picker__entries" aria-label="文件和图片">
            {folders.map((entry) => (
              <li key={entry.name}>
                <button type="button" disabled={!!busyPath} onClick={() => openDirectory(entry)}>
                  文件夹 {entry.name}
                </button>
              </li>
            ))}
            {images.map((entry) => {
              const path = joinPath(directory, entry.name);
              return (
                <li key={path}>
                  <button
                    type="button"
                    disabled={busyPath !== null}
                    onClick={() => void insertImage(entry)}
                  >
                    {busyPath === path ? "正在插入 " : "插入图片 "}{entry.name}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="dopame-image-picker__actions">
          <button type="button" onClick={onClose} disabled={!!busyPath}>取消</button>
        </div>
      </section>
    </Dialog>
  );
}
